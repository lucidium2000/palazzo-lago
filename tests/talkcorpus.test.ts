import { describe, expect, it } from 'vitest';
import { CONFIDENT, INTENTS, classify } from '../src/client/intents';
import { TALK_BLIND, TALK_CORPUS, TALK_HELDOUT } from './talkcorpus';

/** Is the hit what the corpus expects (an intent above the bar, or nothing confident)? */
function judge(text: string, want: string | null) {
  const h = classify(text);
  const got = h && h.conf >= CONFIDENT ? h.id : null;
  const ok = (want ?? 'null').split('/').includes(got ?? 'null');
  return { ok, got, conf: h?.conf ?? 0 };
}

describe('the talk corpus (intents.ts)', () => {
  it('has at least 400 utterances over most of the intents', () => {
    expect(TALK_CORPUS.length).toBeGreaterThanOrEqual(400);
    const ids = new Set(INTENTS.map((d) => d.id));
    for (const [, want] of TALK_CORPUS) for (const w of want?.split('/') ?? []) expect(ids.has(w), w).toBe(true);
    const covered = new Set(TALK_CORPUS.flatMap(([, w]) => w?.split('/') ?? []));
    expect(covered.size / ids.size).toBeGreaterThan(0.95);
  });

  it('reads at least 90% of it right', () => {
    const misses: string[] = [];
    let ok = 0;
    for (const [text, want] of TALK_CORPUS) {
      const r = judge(text, want);
      if (r.ok) ok++;
      else misses.push(`"${text}": want ${want}, got ${r.got} (${r.conf.toFixed(2)})`);
    }
    const acc = ok / TALK_CORPUS.length;
    console.log(`talk corpus: ${ok}/${TALK_CORPUS.length} = ${(acc * 100).toFixed(1)}%`);
    if (misses.length) console.log('misses:\n' + misses.join('\n'));
    expect(acc).toBeGreaterThanOrEqual(0.9);
  });

  it('reads at least 80% of the held-out phrasings right (other words than its examples)', () => {
    const misses: string[] = [];
    let ok = 0;
    for (const [text, want] of TALK_HELDOUT) {
      const r = judge(text, want);
      if (r.ok) ok++;
      else misses.push(`"${text}": want ${want}, got ${r.got} (${r.conf.toFixed(2)})`);
    }
    const acc = ok / TALK_HELDOUT.length;
    console.log(`held out: ${ok}/${TALK_HELDOUT.length} = ${(acc * 100).toFixed(1)}%`);
    if (misses.length) console.log('misses:\n' + misses.join('\n'));
    expect(acc).toBeGreaterThanOrEqual(0.8);
  });

  it('reads at least 75% of the blind set (scored once, never tuned on)', () => {
    const misses: string[] = [];
    let ok = 0;
    for (const [text, want] of TALK_BLIND) {
      const r = judge(text, want);
      if (r.ok) ok++;
      else misses.push(`"${text}": want ${want}, got ${r.got} (${r.conf.toFixed(2)})`);
    }
    const acc = ok / TALK_BLIND.length;
    console.log(`blind: ${ok}/${TALK_BLIND.length} = ${(acc * 100).toFixed(1)}%`);
    if (misses.length) console.log('misses:\n' + misses.join('\n'));
    expect(acc).toBeGreaterThanOrEqual(0.75);
  });

  it('is fast (well under 5 ms an utterance)', () => {
    for (const [t] of TALK_CORPUS) classify(t);
    const t0 = performance.now();
    for (const [t] of TALK_CORPUS) classify(t);
    const per = (performance.now() - t0) / TALK_CORPUS.length;
    console.log(`classify: ${per.toFixed(3)} ms per utterance`);
    expect(per).toBeLessThan(5);
  });
});
