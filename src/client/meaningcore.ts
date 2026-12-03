/**
 * Matching by meaning: the pure part (no DOM, no workers, no model). Vectors
 * are sentence embeddings (all-MiniLM-L6-v2: 384 numbers, unit length, so a
 * dot product is the cosine); meaning.ts gets them from the model in a worker,
 * tests from a fixture or a stand-in embedder (tests/meaning.test.ts).
 *
 *  - `intentExamples`: every intent's example phrasings (intents.ts), slots
 *    filled with a typical value ("can I get a <drink>" → "can I get a
 *    margarita"), to embed once;
 *  - `voteIntents`: what was heard against them: each intent's closest example,
 *    best first (intents.ts `fuseSemantic` weighs that against the keywords);
 *  - `contextQuery`: what was heard, nudged toward the last few turns (so "and
 *    you?" after talk of the tables leans to the tables);
 *  - `rankLines`: their lines by how well each answers what was heard, with
 *    lines they've said lately pushed down;
 *  - `packVectors` / `unpackVectors`: the compact int8 file of precomputed
 *    vectors (public/meaning/vectors.bin: tools/meaning/embed.ts).
 */

import { INTENTS, type SemanticVote } from './intents';
import { normalize } from './understand';

export const DIMS = 384;
/** The model (Hugging Face id): the same one embeds at build time and in the browser. */
export const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';

export type Vec = Float32Array;

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

export function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

/** The key a text is stored under (what the recognizer's punctuation and case don't change). */
export function textKey(t: string): string {
  // (Stage directions like "[laughs]" and the "{name}" slot aren't words they say: the same key as the recorded take.)
  return normalize(t.replace(/\[[^\]]*\]|,?\s*\{[a-z]+\}/g, ' '))
    .replace(/ , /g, ' ')
    .replace(/,/g, '')
    .trim();
}

/** A typical value for each slot, to embed an example with its slot filled. */
const SLOT_FILL: Record<string, string> = {
  place: 'the bar',
  drink: 'margarita',
  game: 'craps',
  person: 'rocco',
  number: 'thirty',
  name: 'chris',
  from: 'ohio',
};

/** Every intent's examples, slots filled (one entry per distinct text). */
export function intentExamples(): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const d of INTENTS)
    for (const s of d.say.split('|')) {
      const text = s.trim().replace(/<([a-z]+)>/g, (_, k: string) => SLOT_FILL[k] ?? k);
      const key = d.id + '\u0000' + text;
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: d.id, text });
    }
  return out;
}

/** The examples as vectors: one row per example, with the intent each belongs to. */
export interface IntentTable {
  ids: string[];
  vecs: Float32Array[];
}

/** Each intent's closest example to `u` (its cosine), best first (top `n`). */
export function voteIntents(u: Vec, table: IntentTable, n = 6): SemanticVote {
  const best = new Map<string, number>();
  for (let i = 0; i < table.vecs.length; i++) {
    const c = dot(u, table.vecs[i]);
    const id = table.ids[i];
    if (c > (best.get(id) ?? -2)) best.set(id, c);
  }
  const ranked = [...best].map(([id, cos]) => ({ id, cos })).sort((x, y) => y.cos - x.cos);
  return { ranked: ranked.slice(0, n) };
}

/** What was heard, nudged toward the conversation so far (the latest turn weighs most). */
export function contextQuery(u: Vec, recent: readonly Vec[], weight = 0.25): Vec {
  if (!recent.length) return u;
  const q = new Float32Array(u.length);
  q.set(u);
  let w = weight;
  for (let k = recent.length - 1; k >= 0 && w > 0.02; k--, w *= 0.5) {
    const r = recent[k];
    for (let i = 0; i < q.length; i++) q[i] += w * r[i];
  }
  return unit(q);
}

export interface RankOpts {
  /** Lines they said lately: pushed down this much (default 0.15). */
  recent?: readonly string[];
  recentPenalty?: number;
  /** What was heard was a question: a line that's itself a question loses a little (an answer beats a question back). */
  question?: boolean;
}

/** Lines ranked by how well they answer `q` (cosine, less a penalty for lines said lately); lines with no vector are left out. */
export function rankLines(q: Vec, lines: readonly string[], vecOf: (line: string) => Vec | undefined, o: RankOpts = {}): { line: string; score: number }[] {
  const pen = o.recentPenalty ?? 0.15;
  const out: { line: string; score: number }[] = [];
  for (const line of new Set(lines)) {
    const v = vecOf(line);
    if (!v) continue;
    let s = dot(q, v);
    if (o.recent?.includes(line)) s -= pen;
    if (o.question && /\?\s*$/.test(line)) s -= 0.04;
    out.push({ line, score: s });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * One line from a ranked list: the best usually, now and then one close behind
 * it (within `spread` of the best: people don't always say the same thing).
 */
export function pickRanked<T extends { score: number }>(ranked: readonly T[], r: () => number, spread = 0.03): T | null {
  if (!ranked.length) return null;
  const top = ranked[0].score;
  const close = ranked.filter((x) => top - x.score <= spread).slice(0, 3);
  return close[Math.min(close.length - 1, Math.floor(r() * close.length))];
}

// ---------------------------------------------------------------------------
// The vectors file: a JSON header (model, dims, texts) and int8 rows with a scale each
// ---------------------------------------------------------------------------

/** int8 rows (each scaled to its own largest value): a quarter of float32, cosines within ~0.005. */
export function packVectors(vecs: readonly Float32Array[], dims = DIMS): { data: Int8Array; scales: Float32Array } {
  const data = new Int8Array(vecs.length * dims);
  const scales = new Float32Array(vecs.length);
  vecs.forEach((v, r) => {
    let m = 0;
    for (let i = 0; i < dims; i++) m = Math.max(m, Math.abs(v[i]));
    const s = m / 127 || 1;
    scales[r] = s;
    for (let i = 0; i < dims; i++) data[r * dims + i] = Math.round(v[i] / s);
  });
  return { data, scales };
}

export function unpackVectors(data: Int8Array, scales: Float32Array, dims = DIMS): Float32Array[] {
  const out: Float32Array[] = [];
  for (let r = 0; r < scales.length; r++) {
    const v = new Float32Array(dims);
    for (let i = 0; i < dims; i++) v[i] = data[r * dims + i] * scales[r];
    out.push(unit(v));
  }
  return out;
}

/** The binary file: "NTV1", header length, JSON header, scales (float32), rows (int8). */
export function encodeVectorFile(model: string, texts: readonly string[], vecs: readonly Float32Array[], dims = DIMS): Uint8Array {
  const { data, scales } = packVectors(vecs, dims);
  const head = new TextEncoder().encode(JSON.stringify({ model, dims, texts }));
  const pad = (4 - ((8 + head.length) % 4)) % 4;
  const out = new Uint8Array(8 + head.length + pad + scales.byteLength + data.byteLength);
  out.set([78, 84, 86, 49], 0);
  new DataView(out.buffer).setUint32(4, head.length + pad, true);
  out.set(head, 8);
  out.fill(32, 8 + head.length, 8 + head.length + pad);
  out.set(new Uint8Array(scales.buffer), 8 + head.length + pad);
  out.set(new Uint8Array(data.buffer), 8 + head.length + pad + scales.byteLength);
  return out;
}

export function decodeVectorFile(buf: ArrayBuffer): { model: string; dims: number; texts: string[]; vecs: Float32Array[] } | null {
  const b = new Uint8Array(buf);
  if (b.length < 8 || b[0] !== 78 || b[1] !== 84 || b[2] !== 86 || b[3] !== 49) return null;
  const hl = new DataView(buf).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + hl))) as { model: string; dims: number; texts: string[] };
  const n = head.texts.length;
  const scales = new Float32Array(buf.slice(8 + hl, 8 + hl + n * 4));
  const data = new Int8Array(buf.slice(8 + hl + n * 4, 8 + hl + n * 4 + n * head.dims));
  return { ...head, vecs: unpackVectors(data, scales, head.dims) };
}
