import type {
  AiProviderConfig,
  TtsEngagingScriptResult,
  TtsSpeakResult,
  TtsVoiceInfo,
} from '../types/study';
import {
  concatWavSegments,
  estimateWeightedWordCues,
  extractWavDurationMs,
  stripMarkdownForSpeech,
} from '../utils/interactiveReadAloud';

export const GROQ_ORPHEUS_VOICES: TtsVoiceInfo[] = [
  {
    id: 'groq:troy',
    name: 'Troy (Warm Mentor)',
    lang: 'en',
    gender: 'Male',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:hannah',
    name: 'Hannah (Clear & Expressive)',
    lang: 'en',
    gender: 'Female',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:daniel',
    name: 'Daniel (Engaging Tutor)',
    lang: 'en',
    gender: 'Male',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:diana',
    name: 'Diana (Friendly Storyteller)',
    lang: 'en',
    gender: 'Female',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:autumn',
    name: 'Autumn (Warm Conversational)',
    lang: 'en',
    gender: 'Female',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:austin',
    name: 'Austin (Crisp Presenter)',
    lang: 'en',
    gender: 'Male',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
];

export const ALLOWED_GROQ_CHAT_MODELS = [
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.6-27b',
  'groq/compound-mini',
];

export function isGroqKeyConfigured(aiConfig: AiProviderConfig): boolean {
  const key = (aiConfig.openaiApiKey || '').trim();
  if (!key) return false;
  return /groq\.com/i.test(aiConfig.openaiBaseUrl || '') || key.startsWith('gsk_');
}

export function resolveGroqBaseUrl(aiConfig: AiProviderConfig): string {
  const raw = (aiConfig.openaiBaseUrl || '').trim().replace(/\/+$/, '');
  if (/groq\.com/i.test(raw)) return raw;
  return 'https://api.groq.com/openai/v1';
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function splitTextIntoOrpheusChunks(text: string, maxLen = 185): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const words = clean.split(' ');
  const chunks: string[] = [];
  let current = '';

  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxLen) {
      current = `${current} ${w}`;
    } else {
      chunks.push(current);
      current = w;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function buildConfiguredAiVoiceList(aiConfig: AiProviderConfig): TtsVoiceInfo[] {
  if (!isGroqKeyConfigured(aiConfig)) return [];
  return GROQ_ORPHEUS_VOICES;
}

const waitMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function synthesizeGroqOrpheusTts(
  text: string,
  voiceName: string,
  aiConfig: AiProviderConfig,
  options?: { isHeading?: boolean; styleMode?: 'exact' | 'engaging' },
): Promise<TtsSpeakResult> {
  if (!isGroqKeyConfigured(aiConfig)) {
    return { ok: false, error: 'Add a Groq API key in AI Keys to activate Orpheus TTS.' };
  }

  const key = aiConfig.openaiApiKey.trim();
  const baseUrl = resolveGroqBaseUrl(aiConfig);
  const cleanVoice = voiceName.replace(/^groq:/i, '').toLowerCase() || 'troy';
  const endpoint = `${baseUrl}/audio/speech`;
  const chunks = splitTextIntoOrpheusChunks(text, 185);
  if (chunks.length === 0) return { ok: false, error: 'Empty text' };

  const wavSegments: Uint8Array[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const useCheerfulTag =
      i === 0 && (options?.isHeading || options?.styleMode === 'engaging');
    const chunkInput =
      useCheerfulTag && chunks[i].length + 11 <= 198
        ? `[cheerful] ${chunks[i]}`
        : chunks[i];

    const callOnce = () =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'canopylabs/orpheus-v1-english',
          voice: cleanVoice,
          input: chunkInput,
          response_format: 'wav',
        }),
      });

    let res = await callOnce();
    if (res.status === 429) {
      const retryAfterSec = Number(res.headers.get('retry-after') || '0');
      const backoffMs = Math.min(7500, Math.max(2000, retryAfterSec > 0 ? retryAfterSec * 1000 : 3500));
      await waitMs(backoffMs);
      res = await callOnce();
    }

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      const friendly =
        res.status === 429
          ? 'Groq Orpheus rate limit reached (10 req/min). Wait a few seconds and click Play.'
          : `Groq Orpheus HTTP ${res.status}: ${err.slice(0, 140)}`;
      return { ok: false, error: friendly };
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    wavSegments.push(buf);
  }

  const combined = concatWavSegments(wavSegments);
  const durationMs = extractWavDurationMs(combined);
  const cues = estimateWeightedWordCues(text, durationMs);
  const audioBase64 = uint8ArrayToBase64(combined);

  return {
    ok: true,
    wavBase64: audioBase64,
    audioBase64,
    mimeType: 'audio/wav',
    cues,
    provider: 'groq-orpheus',
  };
}

export const ENGAGING_MENTOR_SYSTEM_PROMPT = `Turn the following textbook answer into an engaging, energetic, memorable 80-115 word spoken explanation as if a brilliant senior mentor is helping a college student master it effortlessly.
Rules:
- Keep it concise (~80-115 words) so it plays smoothly without burning audio quota.
- Open with an intriguing real-world hook or vivid everyday analogy (1-2 short sentences).
- Explain the core idea and key exam terms in crisp conversational spoken English.
- End with one punchy exam-trap tip or memory trick.
- Output ONLY plain spoken sentences with normal punctuation. No Markdown, bullets, hashtags, emojis, or stage brackets.`;

export async function requestGroqEngagingScript(
  content: string,
  aiConfig: AiProviderConfig,
): Promise<TtsEngagingScriptResult> {
  if (!isGroqKeyConfigured(aiConfig)) {
    return { ok: false, error: 'Add a Groq API key in AI Keys to use Interesting Story.' };
  }
  const cleanSource = stripMarkdownForSpeech(content).slice(0, 3200);
  if (!cleanSource) return { ok: false, error: 'Nothing to explain.' };

  const key = aiConfig.openaiApiKey.trim();
  const baseUrl = resolveGroqBaseUrl(aiConfig);

  const configured = (aiConfig.openaiModel || '').trim();
  const isBlockedNonChat =
    !configured ||
    /llama-3\.3|orpheus|whisper|prompt-guard|safeguard/i.test(configured);
  const candidates = Array.from(
    new Set([
      ...(isBlockedNonChat ? [] : [configured]),
      ...ALLOWED_GROQ_CHAT_MODELS,
    ]),
  );

  let lastErr = 'Groq request failed';
  for (const model of candidates) {
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.65,
          max_tokens: 240,
          messages: [
            { role: 'system', content: ENGAGING_MENTOR_SYSTEM_PROMPT },
            { role: 'user', content: cleanSource },
          ],
        }),
      });
      if (!res.ok) {
        const err = await res.text().catch(() => res.statusText);
        lastErr = `Groq HTTP ${res.status} (${model}): ${err.slice(0, 120)}`;
        if (res.status === 400 || res.status === 404 || res.status === 403 || res.status === 429) {
          continue;
        }
        break;
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const script = stripMarkdownForSpeech(json.choices?.[0]?.message?.content || '');
      if (script) {
        return { ok: true, script, engine: model };
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, error: lastErr };
}
