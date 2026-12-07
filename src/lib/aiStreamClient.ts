import type { AgyModelInfo, AgyStreamPayload, AiProviderConfig } from '@/types/study';

export interface AiTurnAttachment {
  mimeType: string;
  base64: string;
  name?: string;
}

export interface GeminiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type GeminiToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

export interface StreamTurnParams {
  sessionId: string;
  prompt: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: AiTurnAttachment[];
  modelOverride?: string;
  config: AiProviderConfig;
  signal?: AbortSignal;
  tools?: GeminiToolDefinition[];
  executeTool?: GeminiToolExecutor;
  onEvent: (payload: AgyStreamPayload) => void;
}

export const GEMINI_PRESET_MODELS: AgyModelInfo[] = [
  { slug: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash (Fast & Balanced)' },
  { slug: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (Deep Reasoning)' },
  { slug: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash-Lite (Ultra Fast)' },
  { slug: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' },
];

interface RawGeminiModelEntry {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

const NON_CHAT_GEMINI_MODEL_RE =
  /(?:embedding|imagen|veo|aqa|-tts\b|native-audio|image-generation|-image\b|robotics|computer-use)/i;

function isUsableGeminiChatModel(entry: RawGeminiModelEntry): boolean {
  const slug = (entry.name || '').replace(/^models\//, '').trim();
  if (!slug) return false;
  if (NON_CHAT_GEMINI_MODEL_RE.test(slug)) return false;
  const methods = entry.supportedGenerationMethods;
  if (Array.isArray(methods) && methods.length > 0) {
    return methods.includes('generateContent');
  }
  return slug.includes('gemini') || slug.includes('gemma');
}

function scoreGeminiModel(slug: string): number {
  let score = 0;
  if (slug.startsWith('gemini-')) score += 1000;
  if (/gemini-3/i.test(slug)) score += 300;
  else if (/gemini-2\.5/i.test(slug)) score += 250;
  else if (/gemini-2\.0/i.test(slug)) score += 200;
  else if (/gemini-1\.5/i.test(slug)) score += 100;
  if (/flash/i.test(slug)) score += 40;
  if (/pro/i.test(slug)) score += 30;
  if (/latest/i.test(slug)) score += 15;
  if (/exp|preview/i.test(slug)) score -= 10;
  return score;
}

function extractApiErrorMessage(raw: string, fallback: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // not JSON
  }
  return (raw || fallback).trim().slice(0, 260);
}

const geminiModelsCache = new Map<string, { fetchedAt: number; models: AgyModelInfo[] }>();

export async function fetchAvailableGeminiModels(
  apiKey: string,
  options?: { forceRefresh?: boolean; signal?: AbortSignal },
): Promise<AgyModelInfo[]> {
  const key = apiKey.trim();
  if (!key) return [];

  const cached = geminiModelsCache.get(key);
  if (!options?.forceRefresh && cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
    return cached.models;
  }

  const collected: RawGeminiModelEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page++) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('key', key);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetch(url.toString(), { signal: options?.signal });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`HTTP ${res.status}: ${extractApiErrorMessage(errText, res.statusText)}`);
    }

    const data = (await res.json()) as {
      models?: RawGeminiModelEntry[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.models)) {
      collected.push(...data.models);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  const seen = new Set<string>();
  const usable: AgyModelInfo[] = [];
  for (const entry of collected) {
    if (!isUsableGeminiChatModel(entry)) continue;
    const slug = (entry.name || '').replace(/^models\//, '').trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const display = entry.displayName?.trim();
    usable.push({
      slug,
      name: display && display.toLowerCase() !== slug.toLowerCase() ? `${display} (${slug})` : slug,
    });
  }

  usable.sort((a, b) => {
    const diff = scoreGeminiModel(b.slug) - scoreGeminiModel(a.slug);
    return diff !== 0 ? diff : a.slug.localeCompare(b.slug);
  });

  geminiModelsCache.set(key, { fetchedAt: Date.now(), models: usable });
  return usable;
}

export const OPENAI_COMPAT_PRESETS = [
  {
    id: 'groq',
    label: 'Groq (Free Tier / Fast)',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (Free & Paid Models)',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat-v3-0324:free',
  },
  {
    id: 'openai',
    label: 'OpenAI (Official)',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'ollama',
    label: 'Local Ollama (100% Free Offline)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
  },
];

async function readSseLines(
  body: ReadableStream<Uint8Array>,
  onDataLine: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nlIdx = buffer.indexOf('\n');
      while (nlIdx !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload && payload !== '[DONE]') {
            onDataLine(payload);
          }
        }
        nlIdx = buffer.indexOf('\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function streamGeminiTurn(params: StreamTurnParams): Promise<void> {
  const apiKey = params.config.geminiApiKey.trim();
  if (!apiKey) {
    params.onEvent({
      sessionId: params.sessionId,
      event: 'error',
      error: 'Gemini API key is empty. Add your key in AI Engine Settings.',
    });
    return;
  }

  let activeModel = (
    params.modelOverride && !params.modelOverride.includes('/')
      ? params.modelOverride
      : params.config.geminiModel || 'gemini-2.5-flash'
  )
    .replace(/^models\//, '')
    .trim();

  const conversationId = `gemini-${activeModel}`;
  params.onEvent({
    sessionId: params.sessionId,
    event: 'init',
    conversationId,
  });

  const contents: Array<Record<string, unknown>> = [];
  for (const h of params.history ?? []) {
    if (!h.content.trim()) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    });
  }

  const userParts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  for (const att of params.attachments ?? []) {
    userParts.push({
      inlineData: {
        mimeType: att.mimeType,
        data: att.base64,
      },
    });
  }
  contents.push({ role: 'user', parts: userParts });

  let stepIdx = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let finalText = '';

  // Allow up to 6 tool-calling rounds when local desktop tools are registered
  let retried404Fallback = false;
  for (let round = 0; round < 6; round++) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      activeModel,
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: 0.45,
      },
    };
    if (params.tools && params.tools.length > 0) {
      body.tools = [{ functionDeclarations: params.tools }];
    }

    let res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (res.status === 404 && !retried404Fallback) {
      retried404Fallback = true;
      try {
        const available = (
          await fetchAvailableGeminiModels(apiKey, { signal: params.signal })
        )
          .map((m) => m.slug)
          .filter((n) => n !== activeModel);
        const fallback =
          available.find((n) => /gemini-2\.5-flash|gemini-2\.0-flash/i.test(n)) || available[0];
        if (fallback) {
          activeModel = fallback;
          round -= 1;
          continue;
        }
      } catch {
        // Fall through to error reporting
      }
    }

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      params.onEvent({
        sessionId: params.sessionId,
        event: 'error',
        error: `Gemini API (${res.status}): ${extractApiErrorMessage(errText, res.statusText)}`,
      });
      return;
    }

    const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const modelPartsForRound: Array<Record<string, unknown>> = [];

    await readSseLines(res.body, (rawJson) => {
      try {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        const usage = parsed.usageMetadata as
          | { promptTokenCount?: number; candidatesTokenCount?: number }
          | undefined;
        if (usage) {
          totalInput = usage.promptTokenCount ?? totalInput;
          totalOutput = usage.candidatesTokenCount ?? totalOutput;
        }

        const candidates = parsed.candidates as Array<Record<string, unknown>> | undefined;
        const first = candidates?.[0];
        const content = first?.content as { parts?: Array<Record<string, unknown>> } | undefined;
        for (const part of content?.parts ?? []) {
          if (typeof part.text === 'string' && part.text.length > 0) {
            finalText += part.text;
            modelPartsForRound.push({ text: part.text });
            params.onEvent({
              sessionId: params.sessionId,
              event: 'step_update',
              conversationId,
              stepType: 'agent_response',
              stepIndex: stepIdx++,
              textDelta: part.text,
            });
          } else if (part.functionCall && typeof part.functionCall === 'object') {
            const fc = part.functionCall as { name?: string; args?: Record<string, unknown> };
            if (fc.name) {
              functionCalls.push({ name: fc.name, args: fc.args ?? {} });
              modelPartsForRound.push({ functionCall: fc });
            }
          }
        }
      } catch {
        // Ignore partial non-JSON chunks
      }
    });

    if (functionCalls.length === 0 || !params.executeTool) {
      break;
    }

    contents.push({ role: 'model', parts: modelPartsForRound });
    const responseParts: Array<Record<string, unknown>> = [];

    for (const fc of functionCalls) {
      const toolStep = stepIdx++;
      const summaryArg =
        fc.args.relPath || fc.args.query || Object.values(fc.args)[0] || '';
      params.onEvent({
        sessionId: params.sessionId,
        event: 'step_update',
        conversationId,
        stepType: 'tool',
        state: 'ACTIVE',
        stepIndex: toolStep,
        toolName: fc.name,
        toolSummary: String(summaryArg).slice(0, 90),
      });

      const toolResult = await params.executeTool(fc.name, fc.args);
      params.onEvent({
        sessionId: params.sessionId,
        event: 'step_update',
        conversationId,
        stepType: 'tool',
        state: 'DONE',
        stepIndex: toolStep,
        toolName: fc.name,
        toolSummary: String(summaryArg).slice(0, 90),
      });

      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: toolResult,
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  params.onEvent({
    sessionId: params.sessionId,
    event: 'result',
    conversationId,
    status: 'SUCCESS',
    response: finalText,
    usage: {
      input_tokens: totalInput,
      output_tokens: totalOutput,
      total_tokens: totalInput + totalOutput,
    },
  });
}

export async function streamOpenAiCompatTurn(params: StreamTurnParams): Promise<void> {
  const baseUrl = (params.config.openaiBaseUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    params.onEvent({
      sessionId: params.sessionId,
      event: 'error',
      error: 'Base URL is empty. Set an Ollama / Groq / OpenRouter URL in AI Engine Settings.',
    });
    return;
  }

  const chosenModel = params.modelOverride || params.config.openaiModel || 'llama-3.3-70b-versatile';
  const conversationId = `oai-${chosenModel}`;
  params.onEvent({
    sessionId: params.sessionId,
    event: 'init',
    conversationId,
  });

  const messages: Array<Record<string, unknown>> = [];
  for (const h of params.history ?? []) {
    if (!h.content.trim()) continue;
    messages.push({ role: h.role, content: h.content });
  }

  if (params.attachments && params.attachments.length > 0) {
    const contentParts: Array<Record<string, unknown>> = [
      { type: 'text', text: params.prompt },
      ...params.attachments.map((att) => ({
        type: 'image_url',
        image_url: { url: `data:${att.mimeType};base64,${att.base64}` },
      })),
    ];
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: params.prompt });
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.config.openaiApiKey.trim()) {
    headers.Authorization = `Bearer ${params.config.openaiApiKey.trim()}`;
  }

  let activeModel = chosenModel;
  let res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: activeModel,
      messages,
      stream: true,
    }),
    signal: params.signal,
  });

  // If the configured model slug is unavailable/404 on this API key, discover an available chat model and retry once
  if (res.status === 404) {
    try {
      const modelsRes = await fetch(`${baseUrl}/models`, {
        headers: params.config.openaiApiKey.trim()
          ? { Authorization: `Bearer ${params.config.openaiApiKey.trim()}` }
          : undefined,
        signal: params.signal,
      });
      if (modelsRes.ok) {
        const list = (await modelsRes.json()) as { data?: Array<{ id?: string }> };
        const candidates = (list.data ?? [])
          .map((m) => m.id || '')
          .filter(
            (id) =>
              id &&
              id !== activeModel &&
              !/whisper|tts|guard|embed|moderation|audio|image|dall-e|sora/i.test(id),
          );
        const preferred =
          candidates.find((id) => /llama-3\.3|llama-3\.1|qwen|gpt-4o|gpt-oss|deepseek|mixtral/i.test(id)) ||
          candidates[0];
        if (preferred) {
          activeModel = preferred;
          res = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: activeModel,
              messages,
              stream: true,
            }),
            signal: params.signal,
          });
        }
      }
    } catch {
      // Fall through to structured error below
    }
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    const hint =
      res.status === 404
        ? ' — Check your Engine, Base URL & Model in AI Keys (or switch to agy CLI / Gemini API).'
        : '';
    params.onEvent({
      sessionId: params.sessionId,
      event: 'error',
      error: `Provider API (${res.status}): ${errText.slice(0, 260)}${hint}`,
    });
    return;
  }

  let stepIdx = 0;
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  await readSseLines(res.body, (rawJson) => {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const usage = parsed.usage as
        | { prompt_tokens?: number; completion_tokens?: number }
        | undefined;
      if (usage) {
        inputTokens = usage.prompt_tokens ?? inputTokens;
        outputTokens = usage.completion_tokens ?? outputTokens;
      }
      const choices = parsed.choices as Array<{ delta?: { content?: string } }> | undefined;
      const delta = choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        fullText += delta;
        params.onEvent({
          sessionId: params.sessionId,
          event: 'step_update',
          conversationId,
          stepType: 'agent_response',
          stepIndex: stepIdx++,
          textDelta: delta,
        });
      }
    } catch {
      // Ignore partial chunks
    }
  });

  params.onEvent({
    sessionId: params.sessionId,
    event: 'result',
    conversationId,
    status: 'SUCCESS',
    response: fullText,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
    },
  });
}

export async function testAiConnection(
  config: AiProviderConfig,
): Promise<{ ok: boolean; message: string; models?: string[]; modelDetails?: AgyModelInfo[] }> {
  try {
    if (config.activeEngine === 'gemini') {
      const key = config.geminiApiKey.trim();
      if (!key) return { ok: false, message: 'Enter a Gemini API key first.' };
      const available = await fetchAvailableGeminiModels(key, { forceRefresh: true });
      const names = available.map((m) => m.slug);
      if (names.length === 0) {
        return {
          ok: false,
          message: 'Connected to Gemini API, but no generateContent models were returned for this key.',
        };
      }
      return {
        ok: true,
        message: `Connected cleanly to Gemini API (${names.length} usable models available — choose one below).`,
        models: names,
        modelDetails: available,
      };
    }

    if (config.activeEngine === 'openai-compat') {
      const base = config.openaiBaseUrl.trim().replace(/\/+$/, '');
      if (!base) return { ok: false, message: 'Enter a Base URL (e.g. Ollama or Groq).' };
      const headers: Record<string, string> = {};
      if (config.openaiApiKey.trim()) {
        headers.Authorization = `Bearer ${config.openaiApiKey.trim()}`;
      }
      const res = await fetch(`${base}/models`, { headers });
      if (!res.ok) {
        const err = await res.text().catch(() => res.statusText);
        return { ok: false, message: `HTTP ${res.status}: ${extractApiErrorMessage(err, res.statusText)}` };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = Array.from(
        new Set((data.data ?? []).map((m) => (m.id || '').trim()).filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b));
      return {
        ok: true,
        message: `Connected cleanly to ${base} (${models.length} models listed — choose one below).`,
        models,
        modelDetails: models.map((slug) => ({ slug, name: slug })),
      };
    }

    return { ok: true, message: 'agy CLI selected as active desktop engine.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  config: AiProviderConfig;
  signal?: AbortSignal;
}): Promise<{ text: string; engine: string }> {
  const { audioBase64, mimeType, config, signal } = params;
  const geminiKey = config.geminiApiKey.trim();
  const openaiKey = config.openaiApiKey.trim();
  const baseUrl = config.openaiBaseUrl.trim().replace(/\/+$/, '');
  const isGroq = /groq\.com/i.test(baseUrl);
  const isOpenAiAudioCapable = Boolean(openaiKey) && (isGroq || /openai\.com/i.test(baseUrl));

  const tryOpenAiWhisper = async (): Promise<{ text: string; engine: string }> => {
    const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const ext = cleanMime.includes('mp4')
      ? 'm4a'
      : cleanMime.includes('ogg')
        ? 'ogg'
        : cleanMime.includes('wav')
          ? 'wav'
          : 'webm';
    const binary = atob(audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: cleanMime }), `voice.${ext}`);
    form.append('model', isGroq ? 'whisper-large-v3-turbo' : 'whisper-1');
    form.append('response_format', 'json');

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Speech API HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as { text?: string };
    return {
      text: (json.text || '').trim(),
      engine: isGroq ? 'Groq Whisper' : 'OpenAI Whisper',
    };
  };

  const tryGeminiAudio = async (): Promise<{ text: string; engine: string }> => {
    const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const baseCandidates = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
    const configured = config.geminiModel.trim();
    const candidates =
      configured && /flash/i.test(configured) && !baseCandidates.includes(configured)
        ? [configured, ...baseCandidates]
        : baseCandidates;

    const callWithModel = async (model: string): Promise<Response> => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Transcribe the spoken audio verbatim into clean punctuated English text. Preserve computer science, engineering, and mathematical terms cleanly. If no speech is audible, return an empty string. Output ONLY the transcript, with no quotes or preamble.',
                },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
          },
        }),
      });
    };

    let lastRes: Response | null = null;
    for (const model of candidates) {
      const res = await callWithModel(model);
      lastRes = res;
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = (data.candidates?.[0]?.content?.parts ?? [])
          .map((p) => p.text || '')
          .join(' ')
          .trim();
        return { text, engine: 'Gemini Voice' };
      }
      if (res.status !== 404) break;
    }

    // Dynamic model discovery if all preset Flash slugs 404'd
    if (lastRes?.status === 404) {
      const available = await fetchAvailableGeminiModels(geminiKey, { signal }).catch(() => []);
      const discovered = available.find((m) => /flash/i.test(m.slug))?.slug ?? available[0]?.slug;
      if (discovered) {
        const res = await callWithModel(discovered);
        lastRes = res;
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = (data.candidates?.[0]?.content?.parts ?? [])
            .map((p) => p.text || '')
            .join(' ')
            .trim();
          return { text, engine: 'Gemini Voice' };
        }
      }
    }

    const errText = lastRes ? await lastRes.text().catch(() => lastRes.statusText) : 'Request failed';
    throw new Error(`Gemini Voice HTTP ${lastRes?.status ?? 500}: ${errText.slice(0, 180)}`);
  };

  if (config.activeEngine === 'openai-compat' && isOpenAiAudioCapable) {
    return tryOpenAiWhisper();
  }
  if (geminiKey) {
    try {
      return await tryGeminiAudio();
    } catch (err) {
      if (isOpenAiAudioCapable) return tryOpenAiWhisper();
      throw err;
    }
  }
  if (isOpenAiAudioCapable) {
    return tryOpenAiWhisper();
  }
  throw new Error('No Gemini or Groq/OpenAI API key configured for cloud voice transcription.');
}
