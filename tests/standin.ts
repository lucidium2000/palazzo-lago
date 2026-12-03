/**
 * A stand-in sentence embedder for tests: hashed bags of word meanings
 * (understand.ts `canonOf`) and word pairs, unit length, 384 numbers. It has no
 * idea what anything means beyond shared (or synonymous) words; it exists so
 * meaning.ts's plumbing (vectors, votes, ranking, context, storage) runs fast
 * and offline. The real model's numbers come from tools/meaning/eval.ts and,
 * once that has been run, its fixture (tests/fixtures/meaning-eval.bin).
 */
import { canonOf, normalize } from '../src/client/understand';
import { DIMS, unit } from '../src/client/meaningcore';
import type { Embedder } from '../src/client/meaning';

const STOP = new Set('the a an i am is are was it to of and you me my we on in at for this that do so um uh'.split(' '));

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function standinVec(text: string): Float32Array {
  const v = new Float32Array(DIMS);
  const words = normalize(text)
    .split(' ')
    .filter((w) => w && w !== ',');
  const content = words.filter((w) => !STOP.has(w)).map(canonOf);
  const add = (k: string, w: number) => {
    const h = hash(k);
    v[h % DIMS] += (h & 1 ? 1 : -1) * w;
    v[(h >>> 9) % DIMS] += (h & 2 ? 1 : -1) * w * 0.5;
  };
  for (const w of content) add(w, 1);
  for (let i = 0; i + 1 < content.length; i++) add(content[i] + '_' + content[i + 1], 0.5);
  for (const w of words) if (STOP.has(w)) add(w, 0.15);
  if (!words.length) add('<empty>', 1);
  return unit(v);
}

export const standin: Embedder = { embed: async (texts) => texts.map(standinVec) };
