/**
 * Where the in-browser models come from (meaningworker.ts, whisperworker.ts):
 * the Hugging Face CDN (https://huggingface.co/{model}/resolve/main/..., kept
 * in the browser's Cache API by transformers.js), or with `local` (the
 * `?models=local` address flag) public/models/{model}/... and the ONNX
 * runtime's WebAssembly from public/models/ort/ (testing offline).
 */

import { env } from '@huggingface/transformers';

export function configure(o: { local?: boolean; base?: string }) {
  env.useBrowserCache = true;
  if (o.local && o.base) {
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = o.base;
    const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
    if (onnx.wasm) onnx.wasm.wasmPaths = o.base + 'ort/';
  } else env.allowLocalModels = false;
}
