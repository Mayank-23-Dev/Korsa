import type {
  AgyModelInfo,
  AgyStreamPayload,
  AiProviderConfig,
  FileNode,
  SourceIndex,
  SpeechEventPayload,
  StudyTopicNode,
} from '@/types/study';
import type { StudyAPI } from '../../electron/preload';
import type { AppGlobalState, ProjectSessionState } from '../../electron/services/projectStore';
import {
  GEMINI_PRESET_MODELS,
  streamGeminiTurn,
  streamOpenAiCompatTurn,
  testAiConnection,
  type AiTurnAttachment,
} from './aiStreamClient';
import {
  buildConfiguredAiVoiceList,
  requestEngagingScriptFromRestApis,
  synthesizeGeminiTts,
  synthesizeGroqOrpheusTts,
} from './aiTtsHelpers';
import { buildFallbackEngagingScript } from '@/utils/interactiveReadAloud';
import {
  deleteMobileProject,
  getMobileAiConfig,
  getMobileAppState,
  getMobilePairConnection,
  getMobileProjectMeta,
  listMobileCourseFiles,
  listMobileProjects,
  readMobileFileByPath,
  readMobileSession,
  saveMobileAiConfig,
  saveMobileAppState,
  saveMobileSession,
  saveMobileSourceIndex,
  updateMobileProject,
  type MobilePairConnection,
} from './mobileVault';

type StreamCb = (payload: AgyStreamPayload) => void;
type SpeechCb = (payload: SpeechEventPayload) => void;

const streamListeners = new Set<StreamCb>();
const speechListeners = new Set<SpeechCb>();
const activeControllers = new Map<string, AbortController>();
const activeEventSources = new Map<string, EventSource>();
const mobileUploadedPhotos = new Map<string, { mimeType: string; base64: string; name: string }>();

let activeSpeechRec: { stop: () => void; abort: () => void } | null = null;
let cachedReachableUrl: { url: string; checkedAt: number } | null = null;

function emitStream(payload: AgyStreamPayload): void {
  for (const cb of streamListeners) cb(payload);
}

function emitSpeech(payload: SpeechEventPayload): void {
  for (const cb of speechListeners) cb(payload);
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.studyAPI);
}

export async function resolveReachableLaptopUrl(
  conn: MobilePairConnection | null,
): Promise<string | null> {
  if (!conn) return null;
  if (cachedReachableUrl && Date.now() - cachedReachableUrl.checkedAt < 8000) {
    return cachedReachableUrl.url;
  }

  const candidates = Array.from(new Set([conn.activeUrl, ...conn.urls].filter(Boolean)));
  for (const url of candidates) {
    try {
      const ac = new AbortController();
      const t = window.setTimeout(() => ac.abort(), 1400);
      const res = await fetch(`${url}/api/ping`, { signal: ac.signal });
      window.clearTimeout(t);
      if (res.ok) {
        cachedReachableUrl = { url, checkedAt: Date.now() };
        return url;
      }
    } catch {
      // try next interface URL
    }
  }
  return null;
}

/**
 * Builds rich grounded study excerpts from offline IndexedDB course storage
 * (sourceIndex headings, PDF page summaries, OCR text, diagrams, and Markdown notes)
 * so Gemini / Groq / OpenRouter works seamlessly on Android even when laptop is OFF!
 */
async function buildOfflineMobileContext(projectRootOrId: string, prompt: string): Promise<string> {
  const projects = await listMobileProjects();
  const matched =
    projects.find((p) => p.id === projectRootOrId || p.rootPath === projectRootOrId) ?? projects[0];
  if (!matched) return '';

  const [meta, files] = await Promise.all([
    getMobileProjectMeta(matched.id),
    listMobileCourseFiles(matched.id),
  ]);

  const terms = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const chunks: string[] = [];
  const srcIndex = meta?.sourceIndex;

  if (srcIndex) {
    const scoredPages: Array<{ score: number; file: string; page: number; text: string }> = [];
    for (const f of srcIndex.files) {
      if (f.ocrText) {
        const hitScore = terms.reduce((s, t) => s + (f.ocrText!.toLowerCase().includes(t) ? 2 : 0), 0);
        if (hitScore > 0 || files.length <= 6) {
          scoredPages.push({
            score: hitScore + 1,
            file: f.relPath,
            page: 1,
            text: `OCR Text (${f.relPath}): ${f.ocrText.slice(0, 1200)}`,
          });
        }
      }
      for (const ps of f.pageSummaries ?? []) {
        const lower = ps.snippet.toLowerCase();
        const hitScore = terms.reduce((s, t) => s + (lower.includes(t) ? 2 : 0), 0);
        if (hitScore > 0) {
          scoredPages.push({
            score: hitScore,
            file: f.relPath,
            page: ps.page,
            text: `[${f.relPath} p.${ps.page}] ${ps.snippet}`,
          });
        }
      }
    }
    scoredPages.sort((a, b) => b.score - a.score);
    for (const p of scoredPages.slice(0, 14)) {
      chunks.push(p.text);
    }

    const diags = (srcIndex.diagrams ?? [])
      .filter((d) => terms.some((t) => d.caption.toLowerCase().includes(t) || d.figLabel.toLowerCase().includes(t)))
      .slice(0, 10)
      .map((d) => `- ${d.file} | page ${d.page ?? 1} | ${d.figLabel}: ${d.caption}`);
    if (diags.length > 0) {
      chunks.push(`RELEVANT INDEXED DIAGRAMS:\n${diags.join('\n')}`);
    }
  }

  // Include matching cached text/markdown notes
  for (const f of files) {
    if (!f.cachedText) continue;
    const lower = f.cachedText.toLowerCase();
    const score = terms.reduce((s, t) => s + (lower.includes(t) ? 1 : 0), 0);
    if (score > 0 || files.filter((x) => x.cachedText).length <= 3) {
      chunks.push(`FILE ${f.relPath}:\n${f.cachedText.slice(0, 5000)}`);
    }
    if (chunks.join('\n\n').length > 26000) break;
  }

  if (chunks.length === 0) return '';
  return `\n\nOFFLINE MOBILE COURSE EXCERPTS (extracted from phone vault):\n${chunks.join('\n\n---\n')}`;
}

function createMobileFallbackAPI(): StudyAPI {
  let currentProjectIdHint: string | undefined;

  return {
    getDroppedFilePath: () => '',
    dialog: {
      pickDirectory: async () => null,
      pickImages: async () => [],
    },
    projects: {
      list: () => listMobileProjects(),
      createOrOpen: async () => {
        throw new Error('Scan a Course QR code from your Korsa laptop to add a course on Android.');
      },
      update: async (projectId, patch) => updateMobileProject(projectId, patch),
      updateRoadmap: async (projectId, roadmap: StudyTopicNode[]) => {
        const updated = await updateMobileProject(projectId, { roadmap });
        const curSess = await readMobileSession(projectId);
        await saveMobileSession(projectId, curSess, true);
        return updated;
      },
      delete: (projectId) => deleteMobileProject(projectId),
      readSession: async (projectId) => {
        currentProjectIdHint = projectId;
        return readMobileSession(projectId);
      },
      saveSession: async (projectId, state: ProjectSessionState) => {
        currentProjectIdHint = projectId;
        await saveMobileSession(projectId, state, true);
      },
      readAppState: (): Promise<AppGlobalState> => getMobileAppState(),
      saveAppState: (state) => saveMobileAppState(state),
      logActivity: async () => {},
      getDataDir: async () => 'IndexedDB://korsa-mobile-vault',
      openDataDir: async () => '',
    },
    fs: {
      scanDirectory: async (rootPath: string): Promise<FileNode[]> => {
        const all = await listMobileProjects();
        const hit = all.find((p) => p.rootPath === rootPath || p.id === rootPath);
        if (!hit) return [];
        currentProjectIdHint = hit.id;
        const meta = await getMobileProjectMeta(hit.id);
        return meta?.tree ?? [];
      },
      readTextFile: async (absOrRel: string): Promise<string> => {
        const f = await readMobileFileByPath(absOrRel, currentProjectIdHint);
        if (!f) throw new Error(`File not cached offline: ${absOrRel}`);
        if (f.cachedText !== undefined) return f.cachedText;
        return new TextDecoder('utf-8').decode(f.buffer);
      },
      readBinaryFile: async (absOrRel: string): Promise<Uint8Array> => {
        const f = await readMobileFileByPath(absOrRel, currentProjectIdHint);
        if (!f) {
          throw new Error(
            'This PDF/image has not finished syncing to offline phone storage yet. Re-sync on Wi-Fi.',
          );
        }
        return new Uint8Array(f.buffer);
      },
      openExternalPath: async () => '',
      renameEntry: async () => {
        throw new Error('Renaming disk files is only available on Korsa Desktop.');
      },
      saveMarkdownExport: async (defaultFileName: string, content: string): Promise<string | null> => {
        try {
          const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = defaultFileName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          return defaultFileName;
        } catch {
          return null;
        }
      },
      ocrImage: async () => '(OCR extraction runs automatically on Korsa Desktop.)',
      saveScratchpadPng: async (dataUrl: string) => {
        const id = `mobile-sketch-${Date.now()}.png`;
        const b64 = dataUrl.replace(/^data:image\/[^;]+;base64,/, '');
        mobileUploadedPhotos.set(id, { mimeType: 'image/png', base64: b64, name: id });
        return id;
      },
      saveUploadedPhoto: async (payload) => {
        const id = `mobile-photo-${Date.now()}-${payload.name || 'photo.png'}`;
        const dataUrl = payload.base64DataUrl || '';
        const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
        const mimeType = mimeMatch?.[1] || 'image/png';
        const base64 = dataUrl.replace(/^data:image\/[^;]+;base64,/, '');
        mobileUploadedPhotos.set(id, {
          mimeType,
          base64,
          name: payload.name || 'photo.png',
        });
        return { absPath: id, name: payload.name || 'photo.png' };
      },
    },
    indexer: {
      getIndex: async (projectId: string): Promise<SourceIndex | null> => {
        currentProjectIdHint = projectId;
        const meta = await getMobileProjectMeta(projectId);
        return meta?.sourceIndex ?? null;
      },
      buildIndex: async (projectId: string): Promise<SourceIndex> => {
        const meta = await getMobileProjectMeta(projectId);
        if (meta?.sourceIndex) return meta.sourceIndex;
        return { rootPath: '', totalFiles: 0, totalDiagrams: 0, files: [], diagrams: [] };
      },
      saveIndex: async (projectId, idx) => saveMobileSourceIndex(projectId, idx),
    },
    agy: {
      listModels: async (): Promise<AgyModelInfo[]> => {
        const cfg = await getMobileAiConfig();
        const conn = await getMobilePairConnection();
        const onlineUrl = cfg.activeEngine === 'agy' ? await resolveReachableLaptopUrl(conn) : null;
        if (onlineUrl && conn) {
          try {
            const res = await fetch(`${onlineUrl}/api/ai/models`, {
              headers: { Authorization: `Bearer ${conn.deviceToken}` },
            });
            if (res.ok) {
              const data = (await res.json()) as { models?: AgyModelInfo[] };
              if (data.models?.length) return data.models;
            }
          } catch {
            // fallback cleanly below
          }
        }
        if (cfg.activeEngine === 'openai-compat') {
          return [{ slug: cfg.openaiModel, name: `${cfg.openaiModel} (Custom / Groq / OpenRouter)` }];
        }
        return GEMINI_PRESET_MODELS;
      },
      sendTurn: async (opts) => {
        const cfg = await getMobileAiConfig();
        const conn = await getMobilePairConnection();
        const projects = await listMobileProjects();
        const proj =
          projects.find((p) => p.rootPath === opts.projectRoot || p.id === opts.projectRoot) ??
          (currentProjectIdHint ? projects.find((p) => p.id === currentProjectIdHint) : undefined);

        // 1. If desktop agy engine selected AND laptop is reachable on LAN, stream via PC!
        if (cfg.activeEngine === 'agy' && conn && proj) {
          const onlineUrl = await resolveReachableLaptopUrl(conn);
          if (onlineUrl) {
            const sseUrl = `${onlineUrl}/api/ai/stream/${encodeURIComponent(opts.sessionId)}?token=${encodeURIComponent(
              conn.deviceToken,
            )}`;
            const es = new EventSource(sseUrl);
            activeEventSources.set(opts.sessionId, es);
            es.onmessage = (ev) => {
              try {
                const payload = JSON.parse(ev.data) as AgyStreamPayload;
                emitStream(payload);
                if (payload.event === 'result' || payload.event === 'error' || payload.event === 'exit') {
                  es.close();
                  activeEventSources.delete(opts.sessionId);
                }
              } catch {
                // ignore malformed SSE line
              }
            };

            const res = await fetch(`${onlineUrl}/api/ai/sendTurn`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${conn.deviceToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                sessionId: opts.sessionId,
                prompt: opts.prompt,
                projectId: proj.id,
                model: opts.model,
                resumeConversationId: opts.resumeConversationId,
              }),
            });
            if (!res.ok) {
              es.close();
              activeEventSources.delete(opts.sessionId);
              return { ok: false, error: `Desktop companion returned ${res.status}` };
            }
            return { ok: true };
          }
        }

        // 2. Laptop is OFF or direct Gemini/Groq/OpenRouter engine chosen: stream straight from Android!
        const effectiveCfg: AiProviderConfig =
          cfg.activeEngine === 'agy'
            ? {
                ...cfg,
                activeEngine: cfg.geminiApiKey.trim()
                  ? 'gemini'
                  : cfg.openaiApiKey.trim()
                    ? 'openai-compat'
                    : 'gemini',
              }
            : cfg;

        if (effectiveCfg.activeEngine === 'gemini' && !effectiveCfg.geminiApiKey.trim()) {
          return {
            ok: false,
            error:
              'Laptop is offline and no Gemini/Groq API key is saved on this phone. Tap the AI Engine button to add a key.',
          };
        }

        const ac = new AbortController();
        activeControllers.set(opts.sessionId, ac);

        const attachments: AiTurnAttachment[] = [];
        for (const m of opts.prompt.matchAll(/"(mobile-(?:photo|sketch)-[^"]+)"/g)) {
          const item = mobileUploadedPhotos.get(m[1]);
          if (item) attachments.push(item);
        }

        void (async () => {
          try {
            const offlineContext = await buildOfflineMobileContext(proj?.id ?? opts.projectRoot, opts.prompt);
            const fullPrompt = `${opts.prompt}${offlineContext}`;

            if (effectiveCfg.activeEngine === 'gemini') {
              await streamGeminiTurn({
                sessionId: opts.sessionId,
                prompt: fullPrompt,
                attachments,
                modelOverride: opts.model,
                config: effectiveCfg,
                signal: ac.signal,
                onEvent: emitStream,
              });
            } else {
              await streamOpenAiCompatTurn({
                sessionId: opts.sessionId,
                prompt: fullPrompt,
                attachments,
                modelOverride: opts.model,
                config: effectiveCfg,
                signal: ac.signal,
                onEvent: emitStream,
              });
            }
          } catch (err) {
            if ((err as { name?: string })?.name !== 'AbortError') {
              emitStream({
                sessionId: opts.sessionId,
                event: 'error',
                error: err instanceof Error ? err.message : String(err),
              });
            }
          } finally {
            activeControllers.delete(opts.sessionId);
          }
        })();

        return { ok: true };
      },
      stopSession: async (sessionId: string) => {
        const ac = activeControllers.get(sessionId);
        if (ac) {
          ac.abort();
          activeControllers.delete(sessionId);
        }
        const es = activeEventSources.get(sessionId);
        if (es) {
          es.close();
          activeEventSources.delete(sessionId);
        }
        const conn = await getMobilePairConnection();
        const onlineUrl = await resolveReachableLaptopUrl(conn);
        if (onlineUrl && conn) {
          fetch(`${onlineUrl}/api/ai/stopSession`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${conn.deviceToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ sessionId }),
          }).catch(() => {});
        }
      },
      onStreamEvent: (cb) => {
        streamListeners.add(cb);
        return () => {
          streamListeners.delete(cb);
        };
      },
    },
    speech: {
      start: async () => {
        type WebSpeechCtor = new () => {
          continuous: boolean;
          interimResults: boolean;
          lang: string;
          onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
          onerror: ((ev: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort: () => void;
        };
        const w = window as unknown as {
          SpeechRecognition?: WebSpeechCtor;
          webkitSpeechRecognition?: WebSpeechCtor;
        };
        const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
        if (!Rec) {
          return {
            ok: false,
            error: 'Use Android keyboard microphone button or Chrome Speech Recognition here.',
          };
        }
        const rec = new Rec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (ev) => {
          let interim = '';
          let finalTxt = '';
          for (let i = 0; i < ev.results.length; i++) {
            const r = ev.results[i];
            if (r.isFinal) finalTxt += r[0]?.transcript ?? '';
            else interim += r[0]?.transcript ?? '';
          }
          if (interim) emitSpeech({ type: 'interim', text: interim });
          if (finalTxt) emitSpeech({ type: 'final', text: finalTxt });
        };
        rec.onerror = (ev) => emitSpeech({ type: 'error', error: ev.error });
        rec.onend = () => emitSpeech({ type: 'stopped' });
        activeSpeechRec = rec;
        rec.start();
        emitSpeech({ type: 'ready', recognizer: 'android-web-speech' });
        return { ok: true, alreadyReady: true };
      },
      pushPcm: () => {},
      stop: async () => {
        try {
          activeSpeechRec?.stop();
        } catch {
          // ignore
        }
        activeSpeechRec = null;
        emitSpeech({ type: 'stopped' });
      },
      onEvent: (cb) => {
        speechListeners.add(cb);
        return () => {
          speechListeners.delete(cb);
        };
      },
    },
    tts: {
      listVoices: async () => {
        const cfg = await getMobileAiConfig();
        return buildConfiguredAiVoiceList(cfg, false);
      },
      speak: async (opts) => {
        const cfg = await getMobileAiConfig();
        const v = (opts.voice || '').trim();
        if (v.startsWith('gemini:') || (!v && cfg.geminiApiKey.trim() && cfg.activeEngine === 'gemini')) {
          const target = v.startsWith('gemini:') ? v : 'gemini:Puck';
          return synthesizeGeminiTts(opts.text, target, cfg.geminiApiKey).catch(() => ({
            ok: false,
            error: 'Use Web Speech fallback',
          }));
        }
        if (v.startsWith('groq:')) {
          return synthesizeGroqOrpheusTts(
            opts.text,
            v,
            cfg.openaiApiKey,
            cfg.openaiBaseUrl,
            { isHeading: opts.isHeading, styleMode: opts.styleMode },
          ).catch(() => ({
            ok: false,
            error: 'Use Web Speech fallback',
          }));
        }
        return { ok: false, error: 'Use Web Speech fallback' };
      },
      makeEngagingScript: async (opts) => {
        const cfg = await getMobileAiConfig();
        const apiRes = await requestEngagingScriptFromRestApis(opts.content, cfg);
        if (apiRes.ok) return apiRes;
        return {
          ok: true,
          script: buildFallbackEngagingScript(opts.content),
          engine: 'Offline Mentor',
        };
      },
    },
    windowControls: {
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      onMaximizedChange: () => () => {},
    },
    cliAccount: {
      getStatus: async () => ({
        installed: false,
        signedIn: false,
        modelCount: 0,
        message: 'CLI Account management is available on Korsa Desktop.',
      }),
      openLogin: async () => ({ ok: false, message: 'Desktop only' }),
      logout: async () => ({
        installed: false,
        signedIn: false,
        modelCount: 0,
      }),
      setLabel: async (label: string) => ({
        installed: false,
        signedIn: false,
        modelCount: 0,
        accountLabel: label,
      }),
    },
    aiSettings: {
      get: () => getMobileAiConfig(),
      save: async (patch) => {
        const cur = await getMobileAiConfig();
        const next = { ...cur, ...patch };
        await saveMobileAiConfig(next);
        return next;
      },
      test: (cfg) => testAiConnection(cfg),
    },
    companion: {
      getPairInfo: async () => {
        throw new Error('Desktop server hosting is only on Windows Korsa.');
      },
      setEnabled: async () => ({ enabled: false, port: 4789 }),
      revokeDevice: async () => [],
      revokeAll: async () => [],
    },
  };
}

let cachedMobileAPI: StudyAPI | null = null;

export function getStudyAPI(): StudyAPI {
  if (typeof window !== 'undefined' && window.studyAPI) {
    return window.studyAPI;
  }
  if (!cachedMobileAPI) {
    cachedMobileAPI = createMobileFallbackAPI();
  }
  return cachedMobileAPI;
}
