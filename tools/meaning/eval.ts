/**
 * The real model on the hearing eval (tests/heareval.ts): keyword matching
 * alone against keywords + the semantic vote (intents.ts `fuseSemantic`), per
 * topic, with a sweep of the vote's thresholds (`SEMANTIC`) to tune them, and
 * a look at the lines a few people would answer with. Writes the vectors it
 * used to tests/fixtures/meaning-eval.bin, so tests/meaning.test.ts checks the
 * same numbers offline.
 *
 *   npx tsx tools/meaning/eval.ts        (needs huggingface.co once: the model download)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pipeline } from '@huggingface/transformers';
import { CONFIDENT, SEMANTIC, classify, classifyWords } from '../../src/client/intents';
import { Meaning, understand } from '../../src/client/meaning';
import { EMBED_MODEL, encodeVectorFile, intentExamples, textKey } from '../../src/client/meaningcore';
import { talkPool } from '../../src/client/talkpool';
import { newMem } from '../../src/client/talk';
import { HEAR_EVAL } from '../../tests/heareval';

const extract = await pipeline('feature-extraction', EMBED_MODEL, { dtype: 'q8' });
const store = new Map<string, Float32Array>();
const embedder = {
  embed: async (texts: string[]) => {
    const keys = texts.map(textKey);
    const todo = keys.filter((k) => !store.has(k));
    if (todo.length) {
      const out = await extract(todo, { pooling: 'mean', normalize: true });
      const d = out.data as Float32Array;
      todo.forEach((k, i) => store.set(k, d.slice(i * 384, (i + 1) * 384)));
    }
    return keys.map((k) => store.get(k)!);
  },
};
const m = new Meaning(embedder);
const t0 = performance.now();
await m.start();
console.log(`${intentExamples().length} intent examples embedded in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
const u0 = performance.now();
for (const [t] of HEAR_EVAL) await m.prepare(t, 60000);
console.log(`utterances: ${((performance.now() - u0) / HEAR_EVAL.length).toFixed(1)} ms each (Node, native)`);

const ok = (got: string | null, want: string | null) => (want ?? 'null').split('/').includes(got ?? 'null');
const id = (h: ReturnType<typeof classify>) => (h && h.conf >= CONFIDENT ? h.id : null);
function score() {
  let kw = 0,
    sem = 0;
  const byTopic = new Map<string, [number, number, number]>();
  const misses: string[] = [];
  for (const [t, want, topic] of HEAR_EVAL) {
    const a = ok(id(classifyWords(t)), want),
      b = ok(id(classify(t)), want);
    kw += +a;
    sem += +b;
    const r = byTopic.get(topic) ?? [0, 0, 0];
    byTopic.set(topic, [r[0] + +a, r[1] + +b, r[2] + 1]);
    if (!b) misses.push(`  "${t}": want ${want}, got ${id(classify(t))} (top vote ${m.vote(t)?.ranked.slice(0, 2).map((v) => `${v.id} ${v.cos.toFixed(2)}`).join(', ')})`);
  }
  return { kw, sem, byTopic, misses };
}

const base = score();
console.log(`\nkeywords ${base.kw}/${HEAR_EVAL.length} (${((100 * base.kw) / HEAR_EVAL.length).toFixed(1)}%), keywords + meaning ${base.sem}/${HEAR_EVAL.length} (${((100 * base.sem) / HEAR_EVAL.length).toFixed(1)}%)`);
for (const [t, [a, b, n]] of base.byTopic) console.log(`  ${t.padEnd(11)} ${a}/${n} → ${b}/${n}`);
console.log('misses:\n' + base.misses.join('\n'));

// The thresholds: a small sweep (reported, not applied: change SEMANTIC in intents.ts by hand, and re-run).
const orig = { ...SEMANTIC };
let best = { sem: base.sem, cfg: { ...orig } };
for (const act of [0.5, 0.55, 0.6, 0.65, 0.7])
  for (const override of [0.68, 0.74, 0.8])
    for (const none of [0.25, 0.32, 0.38]) {
      Object.assign(SEMANTIC, { act, override, none });
      const s = score().sem;
      if (s > best.sem) best = { sem: s, cfg: { ...SEMANTIC } };
    }
Object.assign(SEMANTIC, orig);
console.log(`\nbest in the sweep: ${best.sem}/${HEAR_EVAL.length} with act ${best.cfg.act}, override ${best.cfg.override}, none ${best.cfg.none}`);

// What a few people would answer with.
for (const [who, said] of [
  ['vinnie', 'so what brings you to vegas'],
  ['dealer', 'how does this game work'],
  ['bartender', 'what would you recommend'],
  ['crew_rocco', 'where should we go next'],
]) {
  m.warm(talkPool(who));
  await new Promise((r) => setTimeout(r, 2000));
  const u = understand(said, { speaker: who, mem: newMem(), mood: 6 }, m);
  console.log(`\n${who} ← "${said}" (${u.intent?.id ?? '—'}):`);
  for (const c of u.candidates.slice(0, 3)) console.log(`  ${c.score.toFixed(2)} ${c.line}`);
}

mkdirSync('tests/fixtures', { recursive: true });
const keys = [...new Set([...intentExamples().map((e) => textKey(e.text)), ...HEAR_EVAL.map(([t]) => textKey(t))])];
writeFileSync('tests/fixtures/meaning-eval.bin', encodeVectorFile(EMBED_MODEL, keys, keys.map((k) => store.get(k)!)));
console.log('\nfixture → tests/fixtures/meaning-eval.bin');
