/**
 * Precomputes the meaning model's vectors (meaning.ts) into
 * public/meaning/vectors.bin: every intent example (slots filled) and every
 * recorded line's words (tools/voices/*.json, stage directions dropped), with
 * the same model the browser runs (all-MiniLM-L6-v2, int8 weights), stored as
 * int8 rows (meaningcore.ts `encodeVectorFile`, ~390 bytes a line). With it
 * the browser embeds only what you say; without it, each person's lines are
 * embedded as you walk up to them and cached.
 *
 *   npx tsx tools/meaning/embed.ts        (needs huggingface.co once: the model download)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pipeline } from '@huggingface/transformers';
import { EMBED_MODEL, encodeVectorFile, intentExamples, textKey } from '../../src/client/meaningcore';

type Line = { text: string };
const lines = [...(JSON.parse(readFileSync('tools/voices/eleven-lines.json', 'utf8')) as Line[]), ...(JSON.parse(readFileSync('tools/voices/lines.json', 'utf8')) as Line[])];
const texts = [...new Set([...intentExamples().map((e) => textKey(e.text)), ...lines.map((l) => textKey(l.text))])].filter(Boolean);

const extract = await pipeline('feature-extraction', EMBED_MODEL, { dtype: 'q8' });
const vecs: Float32Array[] = [];
const t0 = performance.now();
for (let i = 0; i < texts.length; i += 64) {
  const out = await extract(texts.slice(i, i + 64), { pooling: 'mean', normalize: true });
  const d = out.data as Float32Array;
  const dims = out.dims[1];
  for (let k = 0; k < d.length / dims; k++) vecs.push(d.slice(k * dims, (k + 1) * dims));
}
mkdirSync('public/meaning', { recursive: true });
const file = encodeVectorFile(EMBED_MODEL, texts, vecs);
writeFileSync('public/meaning/vectors.bin', file);
console.log(`${texts.length} texts in ${((performance.now() - t0) / 1000).toFixed(1)} s → public/meaning/vectors.bin (${(file.length / 1e6).toFixed(2)} MB)`);
