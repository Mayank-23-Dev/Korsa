import fs from 'node:fs';
import path from 'node:path';
import type { AgyModelInfo, AgyStreamPayload } from '../../src/types/study';
import {
  fetchAvailableGeminiModels,
  GEMINI_PRESET_MODELS,
  streamGeminiTurn,
  streamOpenAiCompatTurn,
  type AiTurnAttachment,
  type GeminiToolDefinition,
} from '../../src/lib/aiStreamClient';
import type { AgyManager } from './agyManager';
import type { AiConfigStore } from './aiConfigStore';
import type { ProjectStore } from './projectStore';

const LOCAL_FILE_TOOLS: GeminiToolDefinition[] = [
  {
    name: 'list_project_files',
    description: 'List available course PDFs, Markdown notes, slides, and image files inside the current project.',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: 'Optional case-insensitive substring filter' },
      },
    },
  },
  {
    name: 'read_text_file',
    description: 'Read a Markdown, code, or plain-text file from the active project directory.',
    parameters: {
      type: 'object',
      properties: {
        relPath: { type: 'string', description: 'Relative path inside the project' },
        startLine: { type: 'number', description: 'Optional 1-based start line' },
        endLine: { type: 'number', description: 'Optional 1-based end line' },
      },
      required: ['relPath'],
    },
  },
  {
    name: 'search_course_index',
    description: 'Search indexed headings, PDF page summaries, OCR text, and diagrams across active files.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword or topic to search' },
      },
      required: ['query'],
    },
  },
];

function isPathInsideAllowedRoots(candidate: string, roots: string[]): boolean {
  const resolved = path.resolve(candidate).toLowerCase();
  return roots.some((root) => {
    const r = path.resolve(root).toLowerCase();
    return resolved === r || resolved.startsWith(`${r}${path.sep}`);
  });
}

function resolveProjectFilePath(
  relOrAbs: string,
  projectRoot: string,
  extraDirs: string[],
): string | null {
  const cleaned = relOrAbs.replace(/\\/g, '/').replace(/^@linked\//, '');
  const roots = [projectRoot, ...extraDirs].filter(Boolean);

  if (path.isAbsolute(relOrAbs) && isPathInsideAllowedRoots(relOrAbs, roots)) {
    return fs.existsSync(relOrAbs) ? path.resolve(relOrAbs) : null;
  }

  for (const r of roots) {
    const joined = path.resolve(r, cleaned);
    if (isPathInsideAllowedRoots(joined, [r]) && fs.existsSync(joined)) {
      return joined;
    }
    const byName = path.resolve(r, relOrAbs.replace(/^@linked\/[^/]+\//, ''));
    if (isPathInsideAllowedRoots(byName, [r]) && fs.existsSync(byName)) {
      return byName;
    }
  }
  return null;
}

export class AiRouter {
  private abortControllers = new Map<string, AbortController>();
  private sessionHistories = new Map<string, Array<{ role: 'user' | 'assistant'; content: string }>>();

  constructor(
    private readonly agyManager: AgyManager,
    private readonly aiConfigStore: AiConfigStore,
    private readonly projectStore: ProjectStore,
  ) {}

  async listModels(forceRefresh = false): Promise<AgyModelInfo[]> {
    const cfg = this.aiConfigStore.readConfig();
    if (cfg.activeEngine === 'gemini') {
      if (cfg.geminiApiKey.trim()) {
        try {
          const live = await fetchAvailableGeminiModels(cfg.geminiApiKey, { forceRefresh });
          if (live.length > 0) {
            if (cfg.geminiModel && !live.some((m) => m.slug === cfg.geminiModel)) {
              return [{ slug: cfg.geminiModel, name: cfg.geminiModel }, ...live];
            }
            return live;
          }
        } catch {
          // fallback cleanly below
        }
      }
      return GEMINI_PRESET_MODELS;
    }
    if (cfg.activeEngine === 'openai-compat') {
      return [{ slug: cfg.openaiModel || 'default', name: `${cfg.openaiModel} (Custom / Local)` }];
    }
    return this.agyManager.listModels(forceRefresh);
  }

  stopSession(sessionId: string): void {
    this.agyManager.stopSession(sessionId);
    const ac = this.abortControllers.get(sessionId);
    if (ac) {
      ac.abort();
      this.abortControllers.delete(sessionId);
    }
  }

  async sendTurn(
    opts: {
      sessionId: string;
      prompt: string;
      projectRoot: string;
      extraDirs?: string[];
      model?: string;
      resumeConversationId?: string;
    },
    onEvent: (payload: AgyStreamPayload) => void,
  ): Promise<{ ok: boolean; error?: string }> {
    const cfg = this.aiConfigStore.readConfig();
    if (cfg.activeEngine === 'agy') {
      return this.agyManager.sendTurn(opts, onEvent);
    }

    this.stopSession(opts.sessionId);
    const controller = new AbortController();
    this.abortControllers.set(opts.sessionId, controller);

    const history = this.sessionHistories.get(opts.sessionId) ?? [];
    const scratchDir = this.projectStore.getScratchpadDir();
    const extraDirs = opts.extraDirs ?? [];

    // Extract any attached photo paths mentioned by MentorChatPane prompt
    const attachments: AiTurnAttachment[] = [];
    const photoMatches = opts.prompt.matchAll(/Uploaded photo at "([^"]+)"/g);
    for (const m of photoMatches) {
      const p = m[1];
      if (p && isPathInsideAllowedRoots(p, [scratchDir, opts.projectRoot, ...extraDirs]) && fs.existsSync(p)) {
        try {
          const ext = path.extname(p).toLowerCase();
          const mime =
            ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : ext === '.gif'
                  ? 'image/gif'
                  : 'image/jpeg';
          attachments.push({
            mimeType: mime,
            base64: fs.readFileSync(p).toString('base64'),
            name: path.basename(p),
          });
        } catch {
          // Ignore unreadable photo
        }
      }
    }

    // Find matching project to read sourceIndex safely
    const matchedProj = this.projectStore
      .listProjects()
      .find((p) => path.resolve(p.rootPath).toLowerCase() === path.resolve(opts.projectRoot).toLowerCase());
    const sourceIndex = matchedProj ? this.projectStore.readIndex(matchedProj.id) : null;

    const executeTool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      if (name === 'list_project_files') {
        const filter = String(args.filter || '').toLowerCase();
        const files = (sourceIndex?.files ?? [])
          .filter((f) => !filter || f.relPath.toLowerCase().includes(filter))
          .slice(0, 120)
          .map((f) => ({ relPath: f.relPath, ext: f.ext, pageCount: f.pageCount, diagrams: f.diagramCount }));
        return { files };
      }

      if (name === 'read_text_file') {
        const rel = String(args.relPath || '');
        const abs = resolveProjectFilePath(rel, opts.projectRoot, extraDirs);
        if (!abs) return { error: `File not found inside project: ${rel}` };
        const raw = fs.readFileSync(abs, 'utf-8');
        const lines = raw.split(/\r?\n/);
        const start = Math.max(1, Number(args.startLine || 1));
        const end = Math.min(lines.length, Number(args.endLine || start + 240));
        return {
          relPath: rel,
          startLine: start,
          endLine: end,
          totalLines: lines.length,
          content: lines.slice(start - 1, end).join('\n').slice(0, 24000),
        };
      }

      if (name === 'search_course_index') {
        const q = String(args.query || '').toLowerCase().trim();
        if (!sourceIndex || !q) return { matches: [], diagrams: [] };
        const terms = q.split(/\s+/).filter((t) => t.length >= 2);
        const matches: Array<{ file: string; page?: number; text: string }> = [];
        for (const f of sourceIndex.files) {
          for (const h of f.headings ?? []) {
            if (terms.some((t) => h.title.toLowerCase().includes(t))) {
              matches.push({ file: f.relPath, page: h.page, text: `Heading: ${h.title}` });
            }
          }
          for (const ps of f.pageSummaries ?? []) {
            if (terms.some((t) => ps.snippet.toLowerCase().includes(t))) {
              matches.push({ file: f.relPath, page: ps.page, text: ps.snippet.slice(0, 500) });
            }
          }
        }
        const diagrams = (sourceIndex.diagrams ?? [])
          .filter((d) => terms.some((t) => d.caption.toLowerCase().includes(t) || d.figLabel.toLowerCase().includes(t)))
          .slice(0, 15);
        return { matches: matches.slice(0, 25), diagrams };
      }

      return { error: `Unknown tool: ${name}` };
    };

    let accumulatedAssistant = '';
    const wrappedEmit = (payload: AgyStreamPayload) => {
      if (payload.event === 'result' && payload.response) {
        accumulatedAssistant = payload.response;
        const nextHist = [
          ...history,
          { role: 'user' as const, content: opts.prompt },
          { role: 'assistant' as const, content: accumulatedAssistant },
        ].slice(-16);
        this.sessionHistories.set(opts.sessionId, nextHist);
      }
      onEvent(payload);
    };

    const runPromise =
      cfg.activeEngine === 'gemini'
        ? streamGeminiTurn({
            sessionId: opts.sessionId,
            prompt: opts.prompt,
            history,
            attachments,
            modelOverride: opts.model,
            config: cfg,
            signal: controller.signal,
            tools: LOCAL_FILE_TOOLS,
            executeTool,
            onEvent: wrappedEmit,
          })
        : streamOpenAiCompatTurn({
            sessionId: opts.sessionId,
            prompt: opts.prompt,
            history,
            attachments,
            modelOverride: opts.model,
            config: cfg,
            signal: controller.signal,
            onEvent: wrappedEmit,
          });

    runPromise
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        onEvent({
          sessionId: opts.sessionId,
          event: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        this.abortControllers.delete(opts.sessionId);
      });

    return { ok: true };
  }
}
