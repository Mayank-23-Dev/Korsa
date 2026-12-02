// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  alignCuesToDomWords,
  buildDomSpeechSegments,
  buildDomWordMap,
  buildFallbackEngagingScript,
  concatWavSegments,
  estimateWeightedWordCues,
  extractWavDurationMs,
  findWordIndexForCharOffset,
  isHeadingWord,
  prepareSpeakableSentence,
  wrapPcm16BytesAsWav,
} from '../interactiveReadAloud';
import {
  buildConfiguredAiVoiceList,
  isGroqKeyConfigured,
  splitTextIntoOrpheusChunks,
} from '@/lib/aiTtsHelpers';

describe('interactiveReadAloud word indexer', () => {
  it('indexes rendered words across headings, lists, bold text, and skips buttons/mathml', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <h3>Barriers Overview</h3>
      <p>Communication <strong>failure</strong> happens cleanly.</p>
      <ul>
        <li>Adjust language level.</li>
      </ul>
      <button type="button">View Diagram: Ignore Me</button>
      <span class="katex-mathml">R_T1 hidden mathml</span>
    `;

    const map = buildDomWordMap(container);
    const words = map.words.map((w) => w.word);

    expect(words).toEqual([
      'Barriers',
      'Overview',
      'Communication',
      'failure',
      'happens',
      'cleanly.',
      'Adjust',
      'language',
      'level.',
    ]);

    expect(map.sentences).toHaveLength(3);
    expect(map.sentences[0].text).toBe('Barriers Overview');
    expect(map.sentences[1].text).toBe('Communication failure happens cleanly.');
    expect(map.sentences[2].text).toBe('Adjust language level.');
  });

  it('maps boundary charIndex offsets accurately even when resumed mid-sentence', () => {
    const container = document.createElement('div');
    container.innerHTML = `<p>Alpha beta gamma delta.</p>`;
    const map = buildDomWordMap(container);
    const sentenceWords = map.words;

    // Utterance started at "gamma" (index 2), whose speechStart is 11
    const slice = sentenceWords.slice(2);
    const baseOffset = slice[0].speechStart;

    expect(findWordIndexForCharOffset(slice, baseOffset, 0)).toBe(2);
    expect(findWordIndexForCharOffset(slice, baseOffset, 6)).toBe(3); // "delta."
  });

  it('normalizes natural spoken phrases and aligns multi-word WinRT cues onto DOM words', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <h3>Barrier/Noise</h3>
      <p>Sender &amp; Receiver (e.g., email) — clear.</p>
    `;
    const map = buildDomWordMap(container);

    const headingSlice = map.words.slice(0, 1);
    expect(isHeadingWord(headingSlice[0])).toBe(true);
    expect(prepareSpeakableSentence(headingSlice)).toEqual({
      spokenText: 'Barrier or Noise',
      expectedCuesPerWord: [3],
    });

    const bodySlice = map.words.slice(1);
    expect(isHeadingWord(bodySlice[0])).toBe(false);
    const prepared = prepareSpeakableSentence(bodySlice);
    expect(prepared.spokenText).toBe('Sender and Receiver (for example email) clear.');

    const cues = [
      { startMs: 80, text: 'Sender' },
      { startMs: 260, text: 'and' },
      { startMs: 420, text: 'Receiver' },
      { startMs: 700, text: 'for' },
      { startMs: 820, text: 'example' },
      { startMs: 1120, text: 'email' },
      { startMs: 1580, text: 'clear' },
    ];
    const aligned = alignCuesToDomWords(bodySlice, cues);
    // Words: ["Sender", "&", "Receiver", "(e.g.,", "email)", "clear."]
    expect(aligned).toEqual([80, 260, 420, 700, 1120, 1580]);
  });

  it('wraps PCM16 WAV segments, concatenates cleanly, estimates weighted word cues, and chunks Orpheus text', () => {
    // 24000 Hz * 2 bytes * 0.5 sec = 24000 PCM bytes -> 500ms WAV
    const pcmHalfSec = new Uint8Array(24000);
    const wav1 = wrapPcm16BytesAsWav(pcmHalfSec, 24000, 1, 16);
    expect(extractWavDurationMs(wav1)).toBe(500);

    const combined = concatWavSegments([wav1, wav1]);
    expect(extractWavDurationMs(combined)).toBe(1000);

    const cues = estimateWeightedWordCues('Barrier causes failure.', 1000);
    expect(cues).toHaveLength(3);
    expect(cues[0].startMs).toBe(0);
    expect(cues[1].startMs).toBeGreaterThan(cues[0].startMs);
    expect(cues[2].startMs).toBeGreaterThan(cues[1].startMs);
    expect(cues[2].startMs).toBeLessThan(1000);

    const longText = Array.from({ length: 40 }, () => 'communication').join(' ');
    const chunks = splitTextIntoOrpheusChunks(longText, 185);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 185)).toBe(true);

    const story = buildFallbackEngagingScript('### Confidentiality\nKeeping secrets safe.\nNever share keys.');
    expect(story).toContain('Confidentiality');
    expect(story).toContain('Keeping secrets safe.');

    // Verify smart <=185 char segment batching & strict Groq key gating
    const batchDom = document.createElement('div');
    batchDom.innerHTML = `<p>First short sentence.</p><p>Second short sentence.</p><p>Third short sentence.</p>`;
    const batchMap = buildDomWordMap(batchDom);
    const segments = buildDomSpeechSegments(batchMap, 185);
    expect(segments).toHaveLength(1);
    expect(segments[0].startWordIndex).toBe(0);
    expect(segments[0].endWordIndex).toBe(8);

    const noGroqCfg = {
      activeEngine: 'agy' as const,
      geminiApiKey: 'AIzaTest',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'https://api.groq.com/openai/v1',
      openaiApiKey: '',
      openaiModel: 'openai/gpt-oss-20b',
      shareKeysWithPhone: true,
    };
    expect(isGroqKeyConfigured(noGroqCfg)).toBe(false);
    expect(buildConfiguredAiVoiceList(noGroqCfg)).toEqual([]);

    const withGroqCfg = { ...noGroqCfg, openaiApiKey: 'gsk_test_123' };
    expect(isGroqKeyConfigured(withGroqCfg)).toBe(true);
    expect(buildConfiguredAiVoiceList(withGroqCfg).every((v) => v.provider === 'groq-orpheus')).toBe(true);
  });
});
