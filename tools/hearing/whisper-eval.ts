/**
 * Whisper on the test clips (tools/hearing/make-clips.ts), the same models and
 * weights the browser loads (hearing.ts), through transformers.js in Node.
 * Needs huggingface.co (the models download once into the transformers.js
 * cache). Node runs onnxruntime-node (native, multi-threaded): its times are
 * well under the browser's single-threaded WebAssembly; the browser's own
 * numbers come from tools/hearing/bench.html (Playwright: tools/hearing/bench.ts).
 *
 *   npx tsx tools/hearing/whisper-eval.ts /tmp/hear-clips [Xenova/whisper-tiny.en] [q8]
 *
 * Writes <clips>/whisper-<model>.json: {id: {text, ms}}. Score with tools/hearing/score.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from '@huggingface/transformers';

const dir = process.argv[2] ?? '/tmp/hear-clips';
const model = process.argv[3] ?? 'Xenova/whisper-tiny.en';
const dtype = process.argv[4] ?? 'q8';
const clips = JSON.parse(readFileSync(join(dir, 'clips.json'), 'utf8')) as { id: string; wav: string }[];

function readWav(p: string): Float32Array {
  const b = readFileSync(p);
  const pcm = new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) >> 1);
  return Float32Array.from(pcm, (s) => s / 32768);
}

const asr = await pipeline('automatic-speech-recognition', model, { dtype: dtype as never });
await asr(new Float32Array(16000));
const out: Record<string, { text: string; ms: number }> = {};
for (const c of clips) {
  const t0 = performance.now();
  const r = (await asr(readWav(c.wav), { max_new_tokens: 64 } as never)) as { text: string };
  out[c.id] = { text: r.text.trim(), ms: Math.round(performance.now() - t0) };
}
const name = `whisper-${model.split('/')[1]}.json`;
writeFileSync(join(dir, name), JSON.stringify(out, null, 1));
console.log(`${clips.length} clips → ${join(dir, name)}`);
