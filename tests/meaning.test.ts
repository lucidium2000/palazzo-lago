import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { CONFIDENT, SEMANTIC, classify, classifyWords, setSemanticVote, type IntentHit } from '../src/client/intents';
import { Meaning, understand, type Embedder } from '../src/client/meaning';
import { contextQuery, decodeVectorFile, dot, encodeVectorFile, intentExamples, packVectors, pickRanked, rankLines, textKey, unit, unpackVectors, voteIntents, EMBED_MODEL } from '../src/client/meaningcore';
import { newMem, respond, type TalkIn } from '../src/client/talk';
import { toneOf } from '../src/client/tones';
import { talkPool } from '../src/client/talkpool';
import { HEAR_EVAL } from './heareval';
import { standin, standinVec } from './standin';

afterEach(() => setSemanticVote(null));

const judge = (hit: IntentHit | null, want: string | null) => {
  const got = hit && hit.conf >= CONFIDENT ? hit.id : null;
  return (want ?? 'null').split('/').includes(got ?? 'null');
};

describe('vectors (meaningcore.ts)', () => {
  it('int8 rows keep cosines within 0.01, and the file round-trips', () => {
    const a = standinVec('where is the bathroom'),
      b = standinVec('is there a restroom nearby');
    const [qa, qb] = unpackVectors(packVectors([a, b]).data, packVectors([a, b]).scales);
    expect(Math.abs(dot(qa, qb) - dot(a, b))).toBeLessThan(0.01);
    const f = decodeVectorFile(encodeVectorFile(EMBED_MODEL, ['x', 'y'], [a, b]).slice().buffer as ArrayBuffer)!;
    expect(f.model).toBe(EMBED_MODEL);
    expect(f.texts).toEqual(['x', 'y']);
    expect(dot(f.vecs[0], a)).toBeGreaterThan(0.99);
  });

  it('every intent has examples to embed, slots filled', () => {
    const ex = intentExamples();
    expect(ex.length).toBeGreaterThan(900);
    expect(ex.some((e) => e.id === 'order_drink' && e.text.includes('margarita'))).toBe(true);
    expect(ex.every((e) => !e.text.includes('<'))).toBe(true);
  });

  it('votes each intent by its closest example, best first', () => {
    const ids = ['a', 'a', 'b'];
    const vecs = [unit(Float32Array.from([1, 0, 0])), unit(Float32Array.from([0.6, 0.8, 0])), unit(Float32Array.from([0, 0, 1]))];
    const v = voteIntents(unit(Float32Array.from([0.9, 0.1, 0.1])), { ids, vecs });
    expect(v.ranked.map((r) => r.id)).toEqual(['a', 'b']);
    expect(v.ranked[0].cos).toBeGreaterThan(0.9);
  });

  it('context leans the query toward the last turns, the latest most', () => {
    const u = unit(Float32Array.from([1, 0, 0]));
    const q = contextQuery(u, [unit(Float32Array.from([0, 0, 1])), unit(Float32Array.from([0, 1, 0]))]);
    expect(q[0]).toBeGreaterThan(0.9);
    expect(q[1]).toBeGreaterThan(q[2]);
    expect(contextQuery(u, [])).toBe(u);
  });

  it('ranks lines by answer, lines said lately pushed down; picks the best or one close behind', () => {
    const vec = (l: string) => standinVec(l);
    const q = standinVec('how do i play craps');
    const lines = ['Craps? Bet the pass line and roll.', 'Nice shoes.', 'Craps is easy, just play the pass line.'];
    const r = rankLines(q, lines, vec);
    expect(r[r.length - 1].line).toBe('Nice shoes.');
    const r2 = rankLines(q, lines, vec, { recent: [r[0].line] });
    expect(r2[0].line).not.toBe(r[0].line);
    expect(pickRanked([{ score: 0.9 }, { score: 0.5 }], () => 0.99)!.score).toBe(0.9);
    expect(pickRanked([], () => 0)).toBeNull();
  });
});

describe('the semantic vote in classify (intents.ts fuseSemantic)', () => {
  const vote = (ranked: { id: string; cos: number }[]) => setSemanticVote(() => ({ ranked }));

  it('without a vote, classify is the keywords alone', () => {
    for (const [t] of HEAR_EVAL.slice(0, 30)) expect(classify(t)?.id).toBe(classifyWords(t)?.id);
  });

  it('fills in when the keywords are unsure', () => {
    const t = 'is there somewhere i can wash my hands';
    expect((classifyWords(t)?.conf ?? 0) < CONFIDENT).toBe(true);
    vote([{ id: 'need_bathroom', cos: 0.71 }, { id: 'where', cos: 0.6 }]);
    const h = classify(t)!;
    expect(h.id).toBe('need_bathroom');
    expect(h.conf).toBeGreaterThanOrEqual(CONFIDENT);
    expect(h.semantic).toBeCloseTo(0.71);
  });

  it('a close runner-up of another intent, or a weak cosine, isn\'t enough', () => {
    const t = 'is there somewhere i can wash my hands';
    vote([{ id: 'need_bathroom', cos: 0.66 }, { id: 'where', cos: 0.65 }]);
    expect(classify(t)?.conf ?? 0).toBeLessThan(CONFIDENT);
    vote([{ id: 'need_bathroom', cos: SEMANTIC.act - 0.05 }]);
    expect(classify(t)?.conf ?? 0).toBeLessThan(CONFIDENT);
  });

  it('sure keywords stand unless the vote is much surer; keywords.ts rules always stand', () => {
    const t = 'you are kind of a jerk';
    const kw = classifyWords(t)!;
    expect(kw.id).toBe('compliment_person');
    vote([{ id: 'insult', cos: 0.66 }, { id: 'tease', cos: 0.5 }]);
    expect(classify(t)!.id).toBe('compliment_person');
    vote([{ id: 'insult', cos: 0.8 }, { id: 'tease', cos: 0.5 }]);
    expect(classify(t)!.id).toBe('insult');
    // "shut up" is a keywords.ts rule: it stays an insult whatever the vote.
    vote([{ id: 'compliment', cos: 0.9 }, { id: 'greet', cos: 0.3 }]);
    expect(classify('shut up')!.id).toBe('insult');
  });

  it('nothing like anything anyone says here: a half-sure keyword hit is dropped', () => {
    const t = 'testing one two three';
    expect(classifyWords(t)!.conf).toBeGreaterThanOrEqual(CONFIDENT);
    vote([{ id: 'i_won', cos: 0.2 }, { id: 'greet', cos: 0.15 }]);
    expect(classify(t)!.conf).toBeLessThan(CONFIDENT);
  });

  it('an intent that needs a slot is never picked without one', () => {
    vote([{ id: 'order_drink', cos: 0.9 }, { id: 'menu', cos: 0.5 }]);
    const h = classify('could you pour me something nice');
    expect(h?.id === 'order_drink' && h.conf >= CONFIDENT).toBe(false);
  });
});

/** A talk.ts input for a regular. */
function talkIn(over: Partial<TalkIn>): TalkIn {
  return { id: 'vinnie', heard: '', hit: null, addressed: true, mem: newMem(), now: 100, has: () => true, rand: () => 0, ...over };
}

describe('talk.ts with meaning', () => {
  it('picks the line in the tier that best answers what was said', () => {
    const hit = classify('how are you doing tonight');
    expect(hit?.id).toBe('how_are_you');
    const pool = new Map<string, number>();
    const out1 = respond(talkIn({ hit, heard: 'how are you doing tonight', fit: (l) => pool.get(l) ?? 0 }))!;
    expect(out1.line).toBeTruthy();
    // Whatever line it picked, make another one in the same tier the clear best: that one comes out.
    const others = respond(talkIn({ hit, heard: 'how are you doing tonight', rand: () => 0.99 }))!.line!;
    pool.set(others, 0.9);
    const out2 = respond(talkIn({ hit, heard: 'how are you doing tonight', fit: (l) => pool.get(l) ?? 0.1 }))!;
    expect(out2.line).toBe(others);
  });

  it('any line it can\'t score: the old random pick (no bias toward the scored ones)', () => {
    const hit = classify('how are you doing tonight');
    const a = respond(talkIn({ hit, heard: 'x', fit: () => undefined, rand: () => 0.99 }))!.line;
    const b = respond(talkIn({ hit, heard: 'x', rand: () => 0.99 }))!.line;
    expect(a).toBe(b);
  });

  it('no intent: their lines that answer it come before an acknowledgement', () => {
    const pool = talkPool('vinnie');
    expect(pool.length).toBeGreaterThan(3);
    const out = respond(talkIn({ heard: 'the purple elephant sings', answers: [pool[0]] }))!;
    expect(out.intent).toBeNull();
    expect(out.line).toBe(pool[0]);
  });

  it('mood still rules: unhappy says only unhappy lines, whatever answers best', () => {
    const pool = talkPool('vinnie');
    const happy = pool.find((l) => toneOf(l) !== 'unhappy')!;
    const out = respond(talkIn({ heard: 'tell me about yourself', mood: 2, answers: [happy], fit: (l) => (l === happy ? 1 : 0) }))!;
    if (out.line) expect(toneOf(out.line)).toBe('unhappy');
    const hit = classify('how are you doing tonight');
    const out2 = respond(talkIn({ hit, heard: 'how are you doing tonight', mood: 2, fit: () => 0.5 }))!;
    if (out2.line) expect(toneOf(out2.line)).toBe('unhappy');
  });
});

describe('meaning.ts (with the stand-in embedder)', () => {
  it('loads, votes, ranks, remembers turns; understand() gives text, intent and candidates', async () => {
    const m = new Meaning(standin);
    expect(await m.start()).toBe(true);
    expect(m.ready).toBe(true);
    await m.prepare('how do i play craps');
    expect(m.vote('how do i play craps')?.ranked[0].id).toBe('how_play');
    const mem = newMem();
    const pool = talkPool('dealer');
    m.warm(pool);
    await new Promise((r) => setTimeout(r, 200));
    const u = understand('how do i play craps', { speaker: 'dealer', mem, mood: 5 }, m);
    expect(u.text).toBe('how do i play craps');
    expect(u.intent?.id).toBe('how_play');
    expect(u.semantic).toBe(true);
    expect(u.candidates.length).toBeGreaterThan(0);
    expect(u.candidates[0].score).toBeGreaterThanOrEqual(u.candidates.at(-1)!.score);
    // Unhappy: only unhappy candidates.
    const cold = understand('how do i play craps', { speaker: 'dealer', mem, mood: 1 }, m);
    expect(cold.candidates.every((c) => c.tone === 'unhappy')).toBe(true);
    m.remember(mem, 'how do i play craps', u.candidates[0].line);
    expect(m.fitFor('and then what', mem)).toBeUndefined();
    await m.prepare('and then what');
    expect(m.fitFor('and then what', mem)!(u.candidates[0].line)).toBeTypeOf('number');
    // Paused (switched off in the help): nothing.
    m.paused = true;
    expect(m.ready).toBe(false);
    expect(understand('how do i play craps', { speaker: 'dealer' }, m).candidates).toEqual([]);
  });

  it('before it\'s loaded (or where it can\'t load): the keyword pipeline, unchanged', async () => {
    const m = new Meaning({ embed: async () => Promise.reject(new Error('offline')) });
    expect(await m.start()).toBe(false);
    expect(m.state).toBe('failed');
    expect(await m.prepare('hello')).toBe(false);
    expect(m.fitFor('hello')).toBeUndefined();
    const u = understand('where is the bar', { speaker: 'vinnie' }, m);
    expect(u.intent?.id).toBe('where');
    expect(u.candidates).toEqual([]);
    expect(classify('where is the bar')?.id).toBe('where');
  });

  it('skips where told to (a low-memory phone)', async () => {
    const m = new Meaning(standin);
    expect(await m.start({ skip: '2 GB' })).toBe(false);
    expect(m.state).toBe('skipped');
  });
});

/** The real model's vectors for the eval (tools/meaning/eval.ts writes them), if it has been run. */
function fixtureEmbedder(): Embedder | null {
  const p = 'tests/fixtures/meaning-eval.bin';
  if (!existsSync(p)) return null;
  const b = readFileSync(p);
  const f = decodeVectorFile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  if (!f) return null;
  const map = new Map(f.texts.map((t, i) => [t, f.vecs[i]]));
  return {
    embed: async (texts) =>
      texts.map((t) => {
        const v = map.get(textKey(t));
        if (!v) throw new Error(`not in the fixture: ${t}`);
        return v;
      }),
  };
}

describe('the hearing eval (tests/heareval.ts)', () => {
  it('has 150+ realistic utterances over every topic, with real intent ids', () => {
    expect(HEAR_EVAL.length).toBeGreaterThanOrEqual(150);
    const topics = new Set(HEAR_EVAL.map(([, , t]) => t));
    expect(topics.size).toBeGreaterThanOrEqual(12);
    const ids = new Set(intentExamples().map((e) => e.id));
    for (const [, w] of HEAR_EVAL) for (const id of w?.split('/') ?? []) expect(ids.has(id), id).toBe(true);
  });

  it('keyword matching alone: the baseline', () => {
    let ok = 0;
    for (const [t, w] of HEAR_EVAL) if (judge(classifyWords(t), w)) ok++;
    console.log(`hearing eval, keywords: ${ok}/${HEAR_EVAL.length} = ${((100 * ok) / HEAR_EVAL.length).toFixed(1)}%`);
    expect(ok / HEAR_EVAL.length).toBeGreaterThanOrEqual(0.72);
  });

  it('keywords + the real model\'s vote (the fixture, once tools/meaning/eval.ts has written it): no worse than keywords', async () => {
    const emb = fixtureEmbedder();
    if (!emb) {
      console.log('hearing eval, semantic: no fixture yet (run tools/meaning/eval.ts with network access to write tests/fixtures/meaning-eval.bin)');
      return;
    }
    const m = new Meaning(emb);
    expect(await m.start()).toBe(true);
    let ok = 0,
      base = 0;
    for (const [t, w] of HEAR_EVAL) {
      await m.prepare(t);
      if (judge(classify(t), w)) ok++;
      if (judge(classifyWords(t), w)) base++;
    }
    console.log(`hearing eval, keywords + meaning: ${ok}/${HEAR_EVAL.length} = ${((100 * ok) / HEAR_EVAL.length).toFixed(1)}% (keywords ${base})`);
    expect(ok).toBeGreaterThanOrEqual(base);
  });
});
