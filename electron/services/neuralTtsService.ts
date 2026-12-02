import { EdgeTTS } from '@andresaya/edge-tts';
import os from 'node:os';
import type {
  AiProviderConfig,
  TtsEngagingScriptResult,
  TtsSpeakResult,
  TtsVoiceInfo,
} from '../../src/types/study';
import {
  EDGE_NEURAL_VOICES,
  ENGAGING_MENTOR_SYSTEM_PROMPT,
  buildConfiguredAiVoiceList,
  requestEngagingScriptFromRestApis,
  synthesizeGeminiTts,
  synthesizeGroqOrpheusTts,
} from '../../src/lib/aiTtsHelpers';
import {
  buildFallbackEngagingScript,
  stripMarkdownForSpeech,
} from '../../src/utils/interactiveReadAloud';
import type { AgyManager } from './agyManager';

export interface OfflineSpeakParams {
  text: string;
  voice?: string;
  isHeading?: boolean;
}

export function mergeVoiceCatalog(
  aiConfig: AiProviderConfig,
  offlineVoices: TtsVoiceInfo[],
): TtsVoiceInfo[] {
  const aiVoices = buildConfiguredAiVoiceList(aiConfig, true);
  const taggedOffline: TtsVoiceInfo[] = offlineVoices.map((v) => ({
    ...v,
    id: `onecore:${v.name}`,
    name: `${v.name.replace(/^Microsoft\s+/i, '')} (Offline)`,
    provider: 'onecore',
    badge: 'Offline',
  }));
  return [...aiVoices, ...taggedOffline];
}

export async function synthesizeEdgeNeuralTts(
  text: string,
  voiceId: string,
  options?: { isHeading?: boolean; styleMode?: 'exact' | 'engaging' },
): Promise<TtsSpeakResult> {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  if (!cleanText) return { ok: false, error: 'Empty text' };

  const rawVoice = voiceId.replace(/^edge:/i, '') || 'en-US-AndrewMultilingualNeural';
  const tts = new EdgeTTS();

  const pitch = options?.isHeading
    ? '+5Hz'
    : options?.styleMode === 'engaging'
      ? '+2Hz'
      : '+1Hz';
  const rate = options?.isHeading
    ? '+1%'
    : options?.styleMode === 'engaging'
      ? '+5%'
      : '+3%';

  await tts.synthesize(cleanText, rawVoice, { pitch, rate });
  const audioBuf = tts.toBuffer();
  if (!audioBuf || audioBuf.length === 0) {
    return { ok: false, error: 'Edge Neural TTS returned empty audio buffer.' };
  }

  const rawBoundaries = tts.getWordBoundaries?.() ?? [];
  const cues = rawBoundaries.map((wb) => ({
    startMs: Math.round((Number(wb.offset) || 0) / 10000),
    text: String(wb.text || ''),
  }));

  const audioBase64 = audioBuf.toString('base64');
  return {
    ok: true,
    audioBase64,
    mimeType: 'audio/mpeg',
    cues,
    provider: 'edge-neural',
  };
}

export async function synthesizeMultiModelSpeech(
  opts: {
    text: string;
    voice?: string;
    isHeading?: boolean;
    styleMode?: 'exact' | 'engaging';
  },
  aiConfig: AiProviderConfig,
  speakOffline: (p: OfflineSpeakParams) => Promise<TtsSpeakResult>,
): Promise<TtsSpeakResult> {
  const text = (opts.text || '').trim();
  if (!text) return { ok: false, error: 'Empty text' };

  const requestedVoice = (opts.voice || EDGE_NEURAL_VOICES[0].id).trim();

  if (requestedVoice.startsWith('onecore:')) {
    const rawName = requestedVoice.replace(/^onecore:/i, '');
    return speakOffline({
      text,
      voice: rawName,
      isHeading: opts.isHeading,
    });
  }

  if (requestedVoice.startsWith('gemini:')) {
    try {
      const res = await synthesizeGeminiTts(text, requestedVoice, aiConfig.geminiApiKey);
      if (res.ok) return res;
    } catch {
      // fall through cleanly to Edge Neural -> OneCore
    }
  }

  if (requestedVoice.startsWith('groq:')) {
    try {
      const res = await synthesizeGroqOrpheusTts(
        text,
        requestedVoice,
        aiConfig.openaiApiKey,
        aiConfig.openaiBaseUrl,
        { isHeading: opts.isHeading, styleMode: opts.styleMode },
      );
      if (res.ok) return res;
    } catch {
      // fall through cleanly to Edge Neural -> OneCore
    }
  }

  // Edge Neural AI (default or fallback from optional paid API voice)
  const edgeTarget = requestedVoice.startsWith('edge:')
    ? requestedVoice
    : EDGE_NEURAL_VOICES[0].id;
  try {
    const edgeRes = await synthesizeEdgeNeuralTts(text, edgeTarget, {
      isHeading: opts.isHeading,
      styleMode: opts.styleMode,
    });
    if (edgeRes.ok) return edgeRes;
  } catch {
    // Offline or transient WebSocket failure -> fall back to local Windows OneCore
  }

  return speakOffline({
    text,
    voice: requestedVoice.startsWith('Microsoft ') ? requestedVoice : '',
    isHeading: opts.isHeading,
  });
}

export async function generateEngagingMentorScript(
  content: string,
  aiConfig: AiProviderConfig,
  agyManager?: AgyManager,
): Promise<TtsEngagingScriptResult> {
  const apiRes = await requestEngagingScriptFromRestApis(content, aiConfig);
  if (apiRes.ok && apiRes.script) {
    return apiRes;
  }

  // If user is purely on agy CLI without Gemini/Groq API keys, try a fast single-turn agy request
  if (agyManager) {
    const cleanSource = stripMarkdownForSpeech(content).slice(0, 3200);
    if (cleanSource) {
      const helperSessionId = `korsa_engaging_tts_${Date.now()}`;
      const prompt = `${ENGAGING_MENTOR_SYSTEM_PROMPT}\n\nTEXTBOOK ANSWER:\n${cleanSource}`;
      try {
        const agyScript = await new Promise<string | null>((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              agyManager.stopSession(helperSessionId);
              resolve(null);
            }
          }, 18000);

          const finish = (val: string | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            agyManager.stopSession(helperSessionId);
            resolve(val);
          };

          const launch = agyManager.sendTurn(
            {
              sessionId: helperSessionId,
              prompt,
              projectRoot: os.tmpdir(),
            },
            (ev) => {
              if (ev.event === 'result' && ev.response) {
                finish(stripMarkdownForSpeech(ev.response));
              } else if (ev.event === 'error' || ev.event === 'exit') {
                finish(null);
              }
            },
          );
          if (!launch.ok) finish(null);
        });

        if (agyScript && agyScript.length > 25) {
          return { ok: true, script: agyScript, engine: 'agy CLI' };
        }
      } catch {
        // fall through to clean offline mentor script
      }
    }
  }

  return {
    ok: true,
    script: buildFallbackEngagingScript(content),
    engine: 'Offline Mentor',
  };
}
