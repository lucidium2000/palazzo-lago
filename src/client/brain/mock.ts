/**
 * A deterministic stand-in for the brain Worker (no network, no model): the
 * tests use it, and setting the endpoint to `mock` tries the whole path in
 * the game without deploying anything. It answers like the Worker does: the
 * first candidate that shares a word with what you said (else the first
 * one); a short caption when there are no candidates; a frown and -1 for an
 * insult, a smile and +1 for a kind word.
 */

import { validateRequest, type BrainRequest, type BrainResponse } from './wire';

const RUDE = /\b(idiot|stupid|shut up|loser|ugly|hate you|moron|get lost)\b/i;
const KIND = /\b(thanks|thank you|love|great|awesome|nice|beautiful|lovely)\b/i;

export function mockReply(req: BrainRequest): BrainResponse {
  const said = new Set(req.utterance.toLowerCase().match(/[a-z']{4,}/g) ?? []);
  const hit = req.candidates.find((c) => (c.text.toLowerCase().match(/[a-z']{4,}/g) ?? []).some((w) => said.has(w))) ?? req.candidates[0];
  const rude = RUDE.test(req.utterance);
  const kind = KIND.test(req.utterance);
  const gesture = rude || req.mood.band === 'unhappy' ? 'frown' : kind ? 'smile' : /\?\s*$/.test(req.utterance) ? 'shrug' : 'nod';
  const moodDelta = rude ? -1 : kind ? 1 : 0;
  if (hit) return { choice: hit.id, caption: null, gesture, moodDelta, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ms: 0 };
  return { choice: null, caption: req.mood.band === 'unhappy' ? 'Not now.' : 'Ha, sure. Good to see you.', gesture, moodDelta, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ms: 0 };
}

/** A fetch that answers as the mock brain (for `mock` endpoints and tests). `delay`: how long it takes (ms). */
export function mockFetch(delay = 0): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (delay > 0)
      await new Promise<void>((res, rej) => {
        const t = setTimeout(res, delay);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          rej(new DOMException('aborted', 'AbortError'));
        });
      });
    const req = validateRequest(JSON.parse(String(init?.body ?? 'null')));
    if (!req) return new Response('{"error":"bad request"}', { status: 400 });
    return new Response(JSON.stringify(mockReply(req)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}
