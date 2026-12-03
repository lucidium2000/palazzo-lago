/**
 * The meaning model's worker (meaning.ts): all-MiniLM-L6-v2 (int8) through
 * transformers.js on WebAssembly, mean-pooled and normalized sentence
 * vectors. Kept off the GPU (that's the headset's frame budget) and off the
 * main thread. Messages: `load` (the model), `embed` (texts → one flat
 * Float32Array of 384 numbers per text).
 */

import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { configure } from './modelenv';

let extract: FeatureExtractionPipeline | null = null;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data as { id: number; type: 'load' | 'embed'; model?: string; local?: boolean; base?: string; texts?: string[] };
  try {
    if (m.type === 'load') {
      configure(m);
      extract ??= (await pipeline('feature-extraction', m.model!, { dtype: 'q8', device: 'wasm' })) as FeatureExtractionPipeline;
      (self as unknown as Worker).postMessage({ id: m.id, vecs: new Float32Array(0), dims: 384 });
      return;
    }
    if (!extract) throw new Error('not loaded');
    const out = await extract(m.texts!, { pooling: 'mean', normalize: true });
    const data = out.data as Float32Array;
    const dims = out.dims[out.dims.length - 1];
    const vecs = new Float32Array(data);
    (self as unknown as Worker).postMessage({ id: m.id, vecs, dims }, [vecs.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, error: String((err as Error)?.message ?? err) });
  }
};
