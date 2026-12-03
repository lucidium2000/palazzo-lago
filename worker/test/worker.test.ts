/**
 * The Worker end to end with the real Anthropic SDK and a mocked fetch (no
 * network, no key): the request it sends to the Messages API, and what the
 * game gets back. Run in worker/: `npx vitest run`.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { handle, resetMemory, type Env } from '../src/handler';
import { makeCallModel } from '../src/model';
import { SYSTEM_PROMPT } from '../src/prompt';

const KEY = 'sk-ant-api03-FAKE-KEY-FOR-TESTS-ONLY';
const env: Env = { ANTHROPIC_API_KEY: KEY };

const request = {
  v: 1,
  speaker: { id: 'vinnie', name: 'Vinnie', role: 'regular', persona: 'A loud, generous high roller from New Jersey.' },
  mood: { value: 6, band: 'neutral' },
  place: 'the casino floor',
  turns: [{ who: 'player', text: 'hey' }],
  events: ['the player just won at craps (just now)'],
  utterance: 'how is your night going?',
  intent: 'how_are_you',
  candidates: [
    { id: 'c0', text: 'Big night tonight, I can feel it in my bones.', tone: 'neutral' },
    { id: 'c1', text: 'My friend! Good to see ya.', tone: 'happy' },
  ],
};

function post(body: unknown) {
  return new Request('https://brain.example.workers.dev/', { method: 'POST', headers: { origin: 'https://lucidium2000.github.io', 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9' }, body: JSON.stringify(body) });
}

function messagesResponse(text: string, stop = 'end_turn') {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 812, output_tokens: 24, cache_read_input_tokens: 1150, cache_creation_input_tokens: 0 },
  };
}

describe('brain Worker with the SDK and a mocked Anthropic API', () => {
  beforeEach(() => resetMemory());

  it('sends a small Haiku request (schema, no thinking, cached system prompt) and returns the validated reply', async () => {
    const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(messagesResponse('{"choice":"c0","caption":null,"gesture":"nod","moodDelta":0}')), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const res = await handle(post(request), env, makeCallModel(fake));
    expect(res.status).toBe(200);
    const out = (await res.json()) as Record<string, unknown>;
    expect(out).toMatchObject({ choice: 'c0', caption: null, gesture: 'nod', moodDelta: 0, usage: { input: 812, output: 24, cacheRead: 1150, cacheWrite: 0 } });
    expect(seen).toHaveLength(1);
    const s = seen[0];
    expect(s.url).toBe('https://api.anthropic.com/v1/messages');
    // (The key goes only to the Anthropic API: as x-api-key or a bearer token, depending on the SDK version.)
    expect(s.headers.get('x-api-key') === KEY || s.headers.get('authorization') === `Bearer ${KEY}`).toBe(true);
    expect(s.body.model).toBe('claude-haiku-5-5');
    expect(s.body.max_tokens).toBe(200);
    expect(s.body.thinking).toEqual({ type: 'disabled' });
    expect((s.body.output_config as Record<string, unknown>).effort).toBe('low');
    expect(((s.body.output_config as Record<string, unknown>).format as Record<string, unknown>).type).toBe('json_schema');
    expect(s.body.system).toEqual([{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
    const user = (s.body.messages as { content: string }[])[0].content;
    expect(user).toContain('Player says: "how is your night going?"');
    expect(user).toContain('c1 | happy | My friend! Good to see ya.');
    expect(JSON.stringify(out)).not.toContain(KEY);
  });

  it('upstream 401 (with the key in it), a refusal, junk JSON, a made-up id: a short error, never the key', async () => {
    const answers: (() => Response)[] = [
      () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }), { status: 401, headers: { 'content-type': 'application/json' } }),
      () => new Response(JSON.stringify(messagesResponse('', 'refusal')), { status: 200, headers: { 'content-type': 'application/json' } }),
      () => new Response(JSON.stringify(messagesResponse('not json')), { status: 200, headers: { 'content-type': 'application/json' } }),
      () => new Response(JSON.stringify(messagesResponse('{"choice":"c7","caption":null,"gesture":"nod","moodDelta":0}')), { status: 200, headers: { 'content-type': 'application/json' } }),
    ];
    for (const a of answers) {
      resetMemory();
      const res = await handle(post(request), env, makeCallModel((async () => a()) as typeof fetch));
      expect(res.status).toBe(502);
      expect(await res.text()).not.toContain(KEY);
    }
  });

  it('too slow: the SDK gives up within its budget (the game would have fallen back already)', async () => {
    const hang = ((_u: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
    const t0 = Date.now();
    const res = await handle(post(request), env, makeCallModel(hang));
    expect(res.status).toBe(502);
    expect(Date.now() - t0).toBeLessThan(4000);
  }, 10000);
});
