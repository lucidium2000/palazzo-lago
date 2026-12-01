/**
 * The offline recognizer's lexicon: every word its model can output (the
 * output symbol table embedded in graph/Gr.fst inside the model's tarball,
 * an OpenFst file). scripts/asr-vocab.ts keeps the game's listening
 * vocabulary inside it; tests/talk.test.ts checks it stays there.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const MODEL = 'public/asr/vosk-model-small-en-us-0.15.tar.gz';

export function lexicon(): Set<string> {
  const tar = gunzipSync(readFileSync(MODEL));
  const text = new TextDecoder();
  const field = (o: number, n: number) => text.decode(tar.subarray(o, o + n)).replace(/\0.*$/s, '').trim();
  let off = 0;
  let fst: Uint8Array | null = null;
  while (off + 512 <= tar.length) {
    const name = field(off, 100);
    if (!name) break;
    const size = parseInt(field(off + 124, 12) || '0', 8);
    if (name.endsWith('graph/Gr.fst')) fst = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  if (!fst) throw new Error('graph/Gr.fst not found in ' + MODEL);
  const f = fst;
  const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
  let o = 0;
  const i32 = () => ((o += 4), dv.getInt32(o - 4, true));
  const i64 = () => ((o += 8), Number(dv.getBigInt64(o - 8, true)));
  const str = () => {
    const n = i32();
    o += n;
    return text.decode(f.subarray(o - n, o));
  };
  if (i32() !== 2125659606) throw new Error('not an OpenFst file');
  str(); // fst type
  str(); // arc type
  i32(); // version
  const flags = i32();
  i64(); // properties
  i64(); // start
  i64(); // states
  i64(); // arcs
  const table = () => {
    if (i32() !== 2125658996) throw new Error('bad symbol table');
    str();
    i64();
    const n = i64();
    const out: string[] = [];
    for (let k = 0; k < n; k++) {
      out.push(str());
      i64();
    }
    return out;
  };
  if (flags & 1) table();
  if (!(flags & 2)) throw new Error('no output symbols');
  return new Set(table());
}
