/**
 * The model call: Claude Haiku 5.5 through the Anthropic SDK, small and fast
 * (thinking off, low effort, a 200-token cap), answering in a fixed JSON
 * schema (structured outputs), with the system prompt cached.
 */

import Anthropic from '@anthropic-ai/sdk';
import { REPLY_SCHEMA } from '../../src/client/brain/wire';
import type { CallModel } from './handler';

/** The whole call's budget (ms): the game gives up at 2.5 s and says its own line. */
export const MODEL_TIMEOUT_MS = 2200;

export function makeCallModel(fetchImpl?: typeof fetch): CallModel {
  return async ({ system, user, model, apiKey }) => {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: MODEL_TIMEOUT_MS, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
    const msg = await client.messages.create({
      model,
      max_tokens: 200,
      thinking: { type: 'disabled' },
      output_config: { effort: 'low', format: { type: 'json_schema', schema: REPLY_SCHEMA as unknown as Record<string, unknown> } },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    });
    if (msg.stop_reason !== 'end_turn') throw new Error(`stop: ${msg.stop_reason}`);
    const block = msg.content.find((b) => b.type === 'text');
    if (!block || block.type !== 'text') throw new Error('no text');
    const u = msg.usage;
    return {
      json: JSON.parse(block.text) as unknown,
      usage: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
    };
  };
}
