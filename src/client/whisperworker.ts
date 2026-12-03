/**
 * Whisper's worker (hearing.ts): transformers.js automatic speech
 * recognition, English-only models, one utterance at a time (16 kHz mono in,
 * text out). Messages: `load` ({model, device, dtype}), `transcribe` ({audio,
 * minTokens?}: the bench forces a sentence's worth of tokens).
 */

import { pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { configure } from './modelenv';

let asr: AutomaticSpeechRecognitionPipeline | null = null;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data as { id: number; type: 'load' | 'transcribe'; model?: string; device?: 'webgpu' | 'wasm'; dtype?: string | Record<string, string>; local?: boolean; base?: string; audio?: Float32Array; minTokens?: number };
  try {
    if (m.type === 'load') {
      configure(m);
      asr = (await pipeline('automatic-speech-recognition', m.model!, { device: m.device, dtype: m.dtype as never })) as AutomaticSpeechRecognitionPipeline;
      (self as unknown as Worker).postMessage({ id: m.id, text: '' });
      return;
    }
    if (!asr) throw new Error('not loaded');
    const opts: Record<string, unknown> = { max_new_tokens: 64 };
    if (m.minTokens) opts.min_new_tokens = m.minTokens;
    const out = (await asr(m.audio!, opts as never)) as { text: string } | { text: string }[];
    const text = Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text;
    (self as unknown as Worker).postMessage({ id: m.id, text: text.trim() });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, error: String((err as Error)?.message ?? err) });
  }
};
