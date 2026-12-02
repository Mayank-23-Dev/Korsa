import type {
  AiProviderConfig,
  TtsEngagingScriptResult,
  TtsSpeakResult,
  TtsVoiceInfo,
} from '../../src/types/study';
import {
  buildConfiguredAiVoiceList,
  isGroqKeyConfigured,
  requestGroqEngagingScript,
  synthesizeGroqOrpheusTts,
} from '../../src/lib/aiTtsHelpers';

export function mergeVoiceCatalog(aiConfig: AiProviderConfig): TtsVoiceInfo[] {
  return buildConfiguredAiVoiceList(aiConfig);
}

export async function synthesizeMultiModelSpeech(
  opts: {
    text: string;
    voice?: string;
    isHeading?: boolean;
    styleMode?: 'exact' | 'engaging';
  },
  aiConfig: AiProviderConfig,
): Promise<TtsSpeakResult> {
  if (!isGroqKeyConfigured(aiConfig)) {
    return {
      ok: false,
      error: 'Add a Groq API key in AI Keys to activate Orpheus AI Read Aloud.',
    };
  }
  const text = (opts.text || '').trim();
  if (!text) return { ok: false, error: 'Empty text' };

  const requestedVoice = (opts.voice || 'groq:troy').trim();
  return synthesizeGroqOrpheusTts(text, requestedVoice, aiConfig, {
    isHeading: opts.isHeading,
    styleMode: opts.styleMode,
  });
}

export async function generateEngagingMentorScript(
  content: string,
  aiConfig: AiProviderConfig,
): Promise<TtsEngagingScriptResult> {
  if (!isGroqKeyConfigured(aiConfig)) {
    return {
      ok: false,
      error: 'Add a Groq API key in AI Keys to use Interesting Story.',
    };
  }
  return requestGroqEngagingScript(content, aiConfig);
}
