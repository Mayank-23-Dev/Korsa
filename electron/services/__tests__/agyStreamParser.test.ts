import { describe, it, expect } from 'vitest';
import {
  isSyntheticProviderConversationId,
  parseAgyModelsOutput,
  parseAgyNdjsonLine,
} from '../agyManager';

describe('agyManager parsers', () => {
  it('parses tab-separated agy models output', () => {
    const raw = `Fetching available models...\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\n`;
    expect(parseAgyModelsOutput(raw)).toEqual([
      { slug: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
      { slug: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' },
    ]);
  });

  it('parses init, step_update deltas, tool updates, and result events', () => {
    const initEvt = parseAgyNdjsonLine(
      's1',
      JSON.stringify({ event: 'init', conversation_id: 'conv-123' }),
    );
    expect(initEvt).toEqual({ sessionId: 's1', event: 'init', conversationId: 'conv-123' });

    const deltaEvt = parseAgyNdjsonLine(
      's1',
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'conv-123',
          step_index: 2,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: 'Think about ',
        },
      }),
    );
    expect(deltaEvt?.textDelta).toBe('Think about ');
    expect(deltaEvt?.state).toBe('ACTIVE');

    const resultEvt = parseAgyNdjsonLine(
      's1',
      JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'conv-123',
          status: 'SUCCESS',
          response: 'Think about states.',
          usage: { total_tokens: 420 },
        },
      }),
    );
    expect(resultEvt?.status).toBe('SUCCESS');
    expect(resultEvt?.response).toBe('Think about states.');
  });

  it('ignores synthetic OpenAI/Gemini conversation IDs when switching back to agy CLI', () => {
    expect(isSyntheticProviderConversationId('oai-openai/gpt-oss-20b')).toBe(true);
    expect(isSyntheticProviderConversationId('gemini-2.5-flash')).toBe(true);
    expect(isSyntheticProviderConversationId('gem-flash')).toBe(true);
    expect(isSyntheticProviderConversationId('07c4b3ef-fd93-4bfd-bf8b-7bd80ee8dce5')).toBe(false);
    expect(isSyntheticProviderConversationId(undefined)).toBe(false);
  });
});
