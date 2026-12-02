import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import type { AgyModelInfo, AgyStreamPayload } from '../../src/types/study';

const execFileAsync = promisify(execFile);

interface ActiveSession {
  sessionId: string;
  proc: ChildProcessWithoutNullStreams;
  conversationId?: string;
  projectRoot: string;
  extraDirsKey: string;
  model?: string;
}

export function parseAgyModelsOutput(raw: string): AgyModelInfo[] {
  const models: AgyModelInfo[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]+)\t+(.+)$/i);
    if (match) {
      models.push({ slug: match[1].trim(), name: match[2].trim() });
    }
  }
  return models;
}

export function parseAgyNdjsonLine(sessionId: string, line: string): AgyStreamPayload | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const evt = parsed.event as string | undefined;

    if (evt === 'init') {
      return {
        sessionId,
        event: 'init',
        conversationId: typeof parsed.conversation_id === 'string' ? parsed.conversation_id : undefined,
      };
    }

    if (evt === 'step_update' && parsed.step_update && typeof parsed.step_update === 'object') {
      const su = parsed.step_update as Record<string, unknown>;
      const toolInfo = su.tool_info && typeof su.tool_info === 'object' ? (su.tool_info as Record<string, unknown>) : undefined;
      let toolSummary: string | undefined;
      if (toolInfo) {
        const params = toolInfo.parameters && typeof toolInfo.parameters === 'object'
          ? (toolInfo.parameters as Record<string, unknown>)
          : undefined;
        const target = params?.Path || params?.CommandLine || params?.query || '';
        toolSummary = target ? String(target).slice(0, 90) : String(toolInfo.name || su.tool_name || '');
      }

      return {
        sessionId,
        event: 'step_update',
        conversationId: typeof su.conversation_id === 'string' ? su.conversation_id : undefined,
        stepType: typeof su.step_type === 'string' ? su.step_type : undefined,
        state: su.state === 'ACTIVE' || su.state === 'DONE' ? su.state : undefined,
        stepIndex: typeof su.step_index === 'number' ? su.step_index : undefined,
        textDelta: typeof su.text_delta === 'string' ? su.text_delta : undefined,
        toolName: typeof su.tool_name === 'string' ? su.tool_name : undefined,
        toolSummary,
      };
    }

    if (evt === 'result' && parsed.result && typeof parsed.result === 'object') {
      const res = parsed.result as Record<string, unknown>;
      return {
        sessionId,
        event: 'result',
        conversationId: typeof res.conversation_id === 'string' ? res.conversation_id : undefined,
        status: typeof res.status === 'string' ? res.status : undefined,
        response: typeof res.response === 'string' ? res.response : undefined,
        error: typeof res.error === 'string' ? res.error : undefined,
        usage: res.usage as AgyStreamPayload['usage'],
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function isSyntheticProviderConversationId(id?: string): boolean {
  return Boolean(id && /^(?:oai-|gem-|gemini-)/i.test(id.trim()));
}

export class AgyManager {
  private sessions = new Map<string, ActiveSession>();
  private cachedModels: AgyModelInfo[] | null = null;

  async listModels(forceRefresh = false): Promise<AgyModelInfo[]> {
    if (this.cachedModels && !forceRefresh) return this.cachedModels;
    try {
      const { stdout } = await execFileAsync('agy', ['models'], {
        timeout: 15000,
        windowsHide: true,
      });
      const parsed = parseAgyModelsOutput(stdout);
      if (parsed.length > 0) {
        this.cachedModels = parsed;
      }
      return parsed;
    } catch {
      return this.cachedModels ?? [];
    }
  }

  startSession(
    opts: {
      sessionId: string;
      projectRoot: string;
      extraDirs?: string[];
      model?: string;
      resumeConversationId?: string;
    },
    onEvent: (payload: AgyStreamPayload) => void,
  ): { ok: boolean } {
    this.stopSession(opts.sessionId);

    const uniqueExtras = Array.from(new Set((opts.extraDirs ?? []).filter(Boolean))).slice(0, 10);
    const args = [
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--add-dir', opts.projectRoot,
      ...uniqueExtras.flatMap((d) => ['--add-dir', d]),
      '--disable-slash-commands',
    ];

    const validResumeId =
      opts.resumeConversationId && !isSyntheticProviderConversationId(opts.resumeConversationId)
        ? opts.resumeConversationId
        : undefined;

    if (opts.model) {
      args.push('--model', opts.model);
    }
    if (validResumeId) {
      args.push('--resume', validResumeId);
    }

    const proc = spawn('agy', args, {
      cwd: opts.projectRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const session: ActiveSession = {
      sessionId: opts.sessionId,
      proc,
      conversationId: validResumeId,
      projectRoot: opts.projectRoot,
      extraDirsKey: uniqueExtras.join('|'),
      model: opts.model,
    };
    this.sessions.set(opts.sessionId, session);

    let stdoutBuffer = '';
    proc.stdout.setEncoding('utf-8');
    proc.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      let nlIdx = stdoutBuffer.indexOf('\n');
      while (nlIdx !== -1) {
        const line = stdoutBuffer.slice(0, nlIdx);
        stdoutBuffer = stdoutBuffer.slice(nlIdx + 1);
        const payload = parseAgyNdjsonLine(opts.sessionId, line);
        if (payload) {
          if (payload.conversationId) {
            session.conversationId = payload.conversationId;
          }
          onEvent(payload);
        }
        nlIdx = stdoutBuffer.indexOf('\n');
      }
    });

    proc.stderr.setEncoding('utf-8');
    proc.stderr.on('data', (chunk: string) => {
      const text = chunk.trim();
      if (text) {
        onEvent({
          sessionId: opts.sessionId,
          event: 'stderr',
          error: text,
        });
      }
    });

    proc.on('error', (err) => {
      onEvent({
        sessionId: opts.sessionId,
        event: 'error',
        error: `Failed to launch agy CLI: ${err.message}`,
      });
    });

    proc.on('exit', (code) => {
      this.sessions.delete(opts.sessionId);
      onEvent({
        sessionId: opts.sessionId,
        event: 'exit',
        status: String(code ?? 0),
      });
    });

    return { ok: true };
  }

  sendTurn(
    opts: {
      sessionId: string;
      prompt: string;
      projectRoot: string;
      extraDirs?: string[];
      model?: string;
      resumeConversationId?: string;
    },
    onEvent: (payload: AgyStreamPayload) => void,
  ): { ok: boolean; error?: string } {
    let session = this.sessions.get(opts.sessionId);
    const nextExtrasKey = Array.from(new Set((opts.extraDirs ?? []).filter(Boolean))).slice(0, 10).join('|');

    const requestedResumeId =
      opts.resumeConversationId && !isSyntheticProviderConversationId(opts.resumeConversationId)
        ? opts.resumeConversationId
        : undefined;
    const cachedResumeId =
      session?.conversationId && !isSyntheticProviderConversationId(session.conversationId)
        ? session.conversationId
        : undefined;

    // Respawn if session wasn't started yet or if model/project/linked dirs changed
    if (
      !session ||
      session.proc.killed ||
      !session.proc.stdin.writable ||
      session.projectRoot !== opts.projectRoot ||
      session.extraDirsKey !== nextExtrasKey ||
      session.model !== opts.model
    ) {
      this.startSession(
        {
          sessionId: opts.sessionId,
          projectRoot: opts.projectRoot,
          extraDirs: opts.extraDirs,
          model: opts.model,
          resumeConversationId: requestedResumeId ?? cachedResumeId,
        },
        onEvent,
      );
      session = this.sessions.get(opts.sessionId);
    }

    if (!session || !session.proc.stdin.writable) {
      return { ok: false, error: 'agy session stdin is not writable' };
    }

    const message = JSON.stringify({
      event: 'user',
      message: { content: opts.prompt },
    });

    session.proc.stdin.write(message + '\n', 'utf-8');
    return { ok: true };
  }

  stopSession(sessionId: string): void {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    this.sessions.delete(sessionId);
    try {
      existing.proc.stdin.end();
      existing.proc.kill('SIGTERM');
    } catch {
      // Ignore already exited processes
    }
  }

  killAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.stopSession(sessionId);
    }
  }
}
