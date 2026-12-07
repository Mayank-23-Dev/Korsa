import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAvailableGeminiModels,
  streamGeminiTurn,
  testAiConnection,
} from '../aiStreamClient';
import type { AgyStreamPayload, AiProviderConfig } from '@/types/study';

const baseConfig: AiProviderConfig = {
  activeEngine: 'gemini',
  geminiApiKey: 'AIza-test-key',
  geminiModel: 'gemini-2.5-flash',
  openaiBaseUrl: 'https://api.groq.com/openai/v1',
  openaiApiKey: '',
  openaiModel: 'llama-3.3-70b-versatile',
  shareKeysWithPhone: true,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aiStreamClient Gemini model discovery & streaming', () => {
  it('returns all usable generateContent Gemini models across pages without truncating at 15', async () => {
    const page1Models = Array.from({ length: 18 }, (_, i) => ({
      name: `models/gemini-2.5-test-${i + 1}`,
      displayName: `Gemini 2.5 Test ${i + 1}`,
      supportedGenerationMethods: ['generateContent', 'countTokens'],
    }));
    const page2Models = [
      {
        name: 'models/gemini-embedding-001',
        displayName: 'Gemini Embedding',
        supportedGenerationMethods: ['embedContent'],
      },
      {
        name: 'models/gemini-2.5-flash-preview-tts',
        displayName: 'Gemini 2.5 Flash TTS',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro',
        supportedGenerationMethods: ['generateContent'],
      },
    ];

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ models: page1Models, nextPageToken: 'p2' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ models: page2Models }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await testAiConnection(baseConfig);
    expect(res.ok).toBe(true);
    expect(res.models).toBeDefined();
    // 18 test models + gemini-2.5-pro = 19 (embedding & tts filtered out, not truncated to 15)
    expect(res.models?.length).toBe(19);
    expect(res.models).toContain('gemini-2.5-pro');
    expect(res.models).not.toContain('gemini-embedding-001');
    expect(res.models).not.toContain('gemini-2.5-flash-preview-tts');
    expect(res.modelDetails?.length).toBe(19);
  });

  it('extracts clean API error message when Gemini test connection fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }),
          { status: 400 },
        ),
      ),
    );

    const res = await testAiConnection({ ...baseConfig, geminiApiKey: 'bad-key' });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('API key not valid');
  });

  it('caches fetched models unless forceRefresh is passed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await fetchAvailableGeminiModels('AIza-cache-key', { forceRefresh: true });
    await fetchAvailableGeminiModels('AIza-cache-key');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('emits agent_response stepType and uppercase SUCCESS status on Gemini stream', async () => {
    const ssePayload = [
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Hello ' }] } }],
      })}\n\n`,
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'world!' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
      })}\n\n`,
    ].join('');

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(ssePayload));
        controller.close();
      },
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })));

    const events: AgyStreamPayload[] = [];
    await streamGeminiTurn({
      sessionId: 's1',
      prompt: 'Hi',
      config: baseConfig,
      onEvent: (ev) => events.push(ev),
    });

    const stepUpdates = events.filter((e) => e.event === 'step_update');
    expect(stepUpdates.length).toBe(2);
    expect(stepUpdates.every((e) => e.stepType === 'agent_response')).toBe(true);
    const result = events.find((e) => e.event === 'result');
    expect(result?.status).toBe('SUCCESS');
    expect(result?.response).toBe('Hello world!');
  });
});
