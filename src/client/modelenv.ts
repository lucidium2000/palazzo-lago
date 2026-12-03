/**
 * Where the in-browser models come from (meaningworker.ts, whisperworker.ts):
 * the Hugging Face CDN (https://huggingface.co/{model}/resolve/main/..., kept
 * in the browser's Cache API by transformers.js), or with `local` (the
 * `?models=local` address flag) public/models/{model}/... (testing offline).
 * The ONNX runtime's WebAssembly (with its WebGPU backend) is served with the
 * game (bundled by Vite, fetched only when a worker starts), not from a CDN.
 */

import { env } from '@huggingface/transformers';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

export function configure(o: { local?: boolean; base?: string }) {
  env.useBrowserCache = true;
  // (transformers.js points this at jsDelivr on import; the copy built with the game instead. Its glue code is bundled.)
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
  if (onnx.wasm) onnx.wasm.wasmPaths = { wasm: new URL(ortWasm, self.location.href).href };
  if (o.local && o.base) {
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    // (A path, not a URL: transformers.js only checks a local file's existence for paths.)
    env.localModelPath = o.base;
  } else env.allowLocalModels = false;
}
