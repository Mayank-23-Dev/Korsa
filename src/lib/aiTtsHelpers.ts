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
  wrapPcm16BytesAsWav,
} from '../utils/interactiveReadAloud';

export const EDGE_NEURAL_VOICES: TtsVoiceInfo[] = [
  {
    id: 'edge:en-US-AndrewMultilingualNeural',
    name: 'Andrew HD (Warm Mentor)',
    lang: 'en-US',
    gender: 'Male',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-US-EmmaMultilingualNeural',
    name: 'Emma HD (Clear & Lively)',
    lang: 'en-US',
    gender: 'Female',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-US-BrianMultilingualNeural',
    name: 'Brian HD (Podcast Host)',
    lang: 'en-US',
    gender: 'Male',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-US-AvaMultilingualNeural',
    name: 'Ava HD (Conversational)',
    lang: 'en-US',
    gender: 'Female',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-US-AriaNeural',
    name: 'Aria (Expressive)',
    lang: 'en-US',
    gender: 'Female',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-IN-NeerjaExpressiveNeural',
    name: 'Neerja Expressive (Indian)',
    lang: 'en-IN',
    gender: 'Female',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
  {
    id: 'edge:en-IN-PrabhatNeural',
    name: 'Prabhat (Indian)',
    lang: 'en-IN',
    gender: 'Male',
    provider: 'edge-neural',
    badge: 'Neural AI',
  },
];

export const GEMINI_TTS_VOICES: TtsVoiceInfo[] = [
  {
    id: 'gemini:Puck',
    name: 'Puck (Upbeat Mentor)',
    lang: 'en',
    gender: 'Male',
    provider: 'gemini-tts',
    badge: 'Gemini AI',
  },
  {
    id: 'gemini:Aoede',
    name: 'Aoede (Storyteller)',
    lang: 'en',
    gender: 'Female',
    provider: 'gemini-tts',
    badge: 'Gemini AI',
  },
  {
    id: 'gemini:Kore',
    name: 'Kore (Crisp Teacher)',
    lang: 'en',
    gender: 'Female',
    provider: 'gemini-tts',
    badge: 'Gemini AI',
  },
  {
    id: 'gemini:Zephyr',
    name: 'Zephyr (Bright & Warm)',
    lang: 'en',
    gender: 'Female',
    provider: 'gemini-tts',
    badge: 'Gemini AI',
  },
  {
    id: 'gemini:Charon',
    name: 'Charon (Calm Deep)',
    lang: 'en',
    gender: 'Male',
    provider: 'gemini-tts',
    badge: 'Gemini AI',
  },
];

export const GROQ_ORPHEUS_VOICES: TtsVoiceInfo[] = [
  {
    id: 'groq:troy',
    name: 'Troy (Warm Conversational)',
    lang: 'en',
    gender: 'Male',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
  {
    id: 'groq:hannah',
    name: 'Hannah (Expressive)',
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
    name: 'Diana (Friendly)',
    lang: 'en',
    gender: 'Female',
    provider: 'groq-orpheus',
    badge: 'Orpheus AI',
  },
];

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

export function buildConfiguredAiVoiceList(
  aiConfig: AiProviderConfig,
  includeEdgeVoices = true
): TtsVoiceInfo[] {
  const voices: TtsVoiceInfo[] = [];
  if (includeEdgeVoices) {
    voices.push(...EDGE_NEURAL_VOICES);
  }
  if (aiConfig.geminiApiKey.trim()) {
    voices.push(...GEMINI_TTS_VOICES);
  }
  if (aiConfig.openaiApiKey.trim() && /groq\.com/i.test(aiConfig.openaiBaseUrl)) {
    voices.push(...GROQ_ORPHEUS_VOICES);
  }
  return voices;
}

export async function synthesizeGeminiTts(
  text: string,
  voiceName: string,
  geminiApiKey: string
): Promise<TtsSpeakResult> {
  const key = geminiApiKey.trim();
  if (!key) {
    return { ok: false, error: 'Gemini API key is not configured.' };
  }
  const cleanVoice = voiceName.replace(/^gemini:/i, '') || 'Puck';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(key)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: cleanVoice,
            },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    return { ok: false, error: `Gemini TTS HTTP ${res.status}: ${err.slice(0, 160)}` };
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };
  const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    return { ok: false, error: 'Gemini TTS returned empty audio payload.' };
  }

  const rawBytes = base64ToUint8Array(inline.data);
  const mime = (inline.mimeType || 'audio/L16;codec=pcm;rate=24000').toLowerCase();
  let wavBytes: Uint8Array;
  let audioBase64: string;
  let outMime = 'audio/wav';

  if (mime.includes('wav')) {
    wavBytes = rawBytes;
    audioBase64 = inline.data;
  } else if (mime.includes('mpeg') || mime.includes('mp3')) {
    wavBytes = new Uint8Array(0);
    audioBase64 = inline.data;
    outMime = 'audio/mpeg';
  } else {
    const rateMatch = mime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    wavBytes = wrapPcm16BytesAsWav(rawBytes, sampleRate, 1, 16);
    audioBase64 = uint8ArrayToBase64(wavBytes);
  }

  const durationMs =
    wavBytes.byteLength > 44
      ? extractWavDurationMs(wavBytes)
      : Math.max(1200, text.split(/\s+/).length * 390);
  const cues = estimateWeightedWordCues(text, durationMs);

  return {
    ok: true,
    wavBase64: outMime === 'audio/wav' ? audioBase64 : undefined,
    audioBase64,
    mimeType: outMime,
    cues,
    provider: 'gemini-tts',
  };
}

export async function synthesizeGroqOrpheusTts(
  text: string,
  voiceName: string,
  apiKey: string,
  baseUrl: string,
  options?: { isHeading?: boolean; styleMode?: 'exact' | 'engaging' }
): Promise<TtsSpeakResult> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: 'Groq API key is not configured.' };
  }
  const cleanVoice = voiceName.replace(/^groq:/i, '').toLowerCase() || 'troy';
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/audio/speech`;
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

    const res = await fetch(endpoint, {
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

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, error: `Groq Orpheus HTTP ${res.status}: ${err.slice(0, 160)}` };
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

export const ENGAGING_MENTOR_SYSTEM_PROMPT = `Turn the following textbook answer into an engaging, warm, memorable 100-160 word spoken explanation as if an enthusiastic senior mentor is talking directly to a college student over coffee.
Rules:
- Open immediately with an intriguing real-world hook or vivid everyday analogy (1-2 short sentences).
- Walk through the core concept and key technical terms smoothly in natural spoken conversational English so they stick effortlessly.
- End with one punchy "Exam Trap" or quick memory trick sentence.
- Output ONLY clean plain spoken paragraphs with normal punctuation. Do NOT use Markdown, bullet points, asterisks, hashtags, emojis, or stage brackets like [laughs].`;

export async function requestEngagingScriptFromRestApis(
  content: string,
  aiConfig: AiProviderConfig
): Promise<TtsEngagingScriptResult> {
  const cleanSource = stripMarkdownForSpeech(content).slice(0, 3500);
  if (!cleanSource) return { ok: false, error: 'Nothing to summarize.' };

  const geminiKey = aiConfig.geminiApiKey.trim();
  const openaiKey = aiConfig.openaiApiKey.trim();
  const baseUrl = aiConfig.openaiBaseUrl.trim().replace(/\/+$/, '');

  const tryOpenAiCompat = async (): Promise<TtsEngagingScriptResult> => {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(openaiKey ? { Authorization: `Bearer ${openaiKey}` } : {}),
      },
      body: JSON.stringify({
        model: aiConfig.openaiModel || 'llama-3.3-70b-versatile',
        temperature: 0.65,
        messages: [
          { role: 'system', content: ENGAGING_MENTOR_SYSTEM_PROMPT },
          { role: 'user', content: cleanSource },
        ],
      }),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, error: `Chat API HTTP ${res.status}: ${err.slice(0, 140)}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const script = stripMarkdownForSpeech(json.choices?.[0]?.message?.content || '');
    if (!script) return { ok: false, error: 'Empty engaging script returned.' };
    return { ok: true, script, engine: aiConfig.openaiModel || 'OpenAI-Compat' };
  };

  const tryGemini = async (): Promise<TtsEngagingScriptResult> => {
    const model = aiConfig.geminiModel.trim() || 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${ENGAGING_MENTOR_SYSTEM_PROMPT}\n\nTEXTBOOK ANSWER:\n${cleanSource}` }],
            },
          ],
          generationConfig: { temperature: 0.65 },
        }),
      }
    );
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, error: `Gemini HTTP ${res.status}: ${err.slice(0, 140)}` };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text || '').join(' ');
    const script = stripMarkdownForSpeech(raw);
    if (!script) return { ok: false, error: 'Empty engaging script returned.' };
    return { ok: true, script, engine: model };
  };

  if (aiConfig.activeEngine === 'openai-compat' && (openaiKey || /127\.0\.0\.1|localhost/.test(baseUrl))) {
    const r = await tryOpenAiCompat().catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) return r;
  }
  if (geminiKey) {
    const r = await tryGemini().catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) return r;
  }
  if (openaiKey || /127\.0\.0\.1|localhost/.test(baseUrl)) {
    const r = await tryOpenAiCompat().catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) return r;
  }

  return { ok: false, error: 'No REST API key available' };
}
