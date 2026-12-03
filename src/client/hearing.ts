/**
 * Better hearing: Whisper speech recognition in the browser (transformers.js
 * in a worker, whisperworker.ts), local, no server. It takes over from Vosk
 * (listen.ts) once it has loaded and proved fast enough on this device; until
 * then, and wherever it can't run, Vosk (and Web Speech where it works) carry
 * on exactly as before.
 *
 *  - The model per device (`pickWhisper`): desktop whisper-base.en, headsets
 *    (Quest 3, Android XR glasses) and Quest 2 whisper-tiny.en, phones
 *    tiny.en only with 4 GB or more; WebGPU where the browser has it (encoder
 *    fp32, decoder 4-bit), else WebAssembly with int8 weights.
 *  - Loaded lazily after the game has started (main.ts), from the Hugging Face
 *    CDN, kept in the browser's Cache API by transformers.js (second visits
 *    load from disk).
 *  - Proved before use (`bench`): a warm-up run, then a timed transcription of
 *    a few seconds of audio forced to a typical sentence's length. Over the
 *    device's budget, base.en steps down to tiny.en, and tiny.en hands back to
 *    Vosk. Real utterances keep being timed: three slow ones in a row do the
 *    same (`Hearing.record`).
 *  - Only speech is transcribed: a voice activity detector (`Vad`: energy over
 *    an adaptive noise floor, with a pre-roll and a hang-over) cuts the mic
 *    into utterances; Whisper runs once per utterance.
 *  - Whisper's known inventions on noise ("Thank you.", "[Music]", "Thanks for
 *    watching!") are dropped (`hallucination`).
 */

import type { TierName } from './quality';

// ---------------------------------------------------------------------------
// Which model
// ---------------------------------------------------------------------------

export type WhisperModel = 'Xenova/whisper-tiny.en' | 'Xenova/whisper-base.en';
export type WhisperDevice = 'webgpu' | 'wasm';

export interface WhisperChoice {
  model: WhisperModel;
  device: WhisperDevice;
  /** transformers.js dtype: one for both, or per file. */
  dtype: string | Record<string, string>;
  /** Transcription time (ms) it must beat on this device, end of speech to text minus the VAD's hang-over. */
  budgetMs: number;
}

/** End of speech to text on a headset should stay under ~1.2 s: the hang-over (0.45 s) leaves this for Whisper. */
export const HEADSET_BUDGET_MS = 750;
export const DESKTOP_BUDGET_MS = 900;

export function dtypeFor(device: WhisperDevice): WhisperChoice['dtype'] {
  return device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8';
}

/**
 * The model to try first here, or why not to (a phone without the memory).
 * `step`: after a slow bench, the next one down (null: none, back to Vosk).
 */
export function pickWhisper(o: { tier: TierName; webgpu: boolean; deviceMemory?: number; standalone?: boolean }): WhisperChoice | { skip: string } {
  const device: WhisperDevice = o.webgpu ? 'webgpu' : 'wasm';
  if (o.tier === 'mobile' && !o.standalone && (o.deviceMemory ?? 4) < 4) return { skip: `${o.deviceMemory} GB of memory: offline recognizer kept` };
  const headset = o.tier === 'quest3' || o.tier === 'quest2' || o.tier === 'mobile' || !!o.standalone;
  const model: WhisperModel = headset ? 'Xenova/whisper-tiny.en' : 'Xenova/whisper-base.en';
  return { model, device, dtype: dtypeFor(device), budgetMs: headset ? HEADSET_BUDGET_MS : DESKTOP_BUDGET_MS };
}

/** The next model down after a slow one: base → tiny (same device), WebGPU tiny → WASM tiny? no: tiny → none. */
export function stepDown(c: WhisperChoice): WhisperChoice | null {
  if (c.model === 'Xenova/whisper-base.en') return { ...c, model: 'Xenova/whisper-tiny.en' };
  return null;
}

// ---------------------------------------------------------------------------
// Voice activity
// ---------------------------------------------------------------------------

export const VAD = {
  /** Frame length (s) at 16 kHz: 320 samples. */
  frame: 0.02,
  /** Speech starts this far over the noise floor (dB)... */
  startDb: 10,
  /** ...and stays speech while above floor + this (dB). */
  stayDb: 6,
  /** Quieter than this (dBFS) is never speech. */
  minDb: -55,
  /** The first frames (200 ms) only learn the room's level. */
  learnFrames: 10,
  /** This many speech frames in a row start an utterance (80 ms). */
  startFrames: 4,
  /** Audio kept from before the start (s): the first consonant. */
  preroll: 0.3,
  /** This much quiet ends it (s). */
  hangover: 0.45,
  /** Kept after the last speech frame (s). */
  tail: 0.15,
  /** Shorter speech than this (s) is a cough or a clink: dropped. */
  minSpeech: 0.25,
  /** Longer than this (s) is cut and transcribed anyway. */
  maxSpeech: 12,
};

export type VadEvent = { type: 'start' } | { type: 'end'; audio: Float32Array; speech: number; endedAt: number };

/**
 * Cuts 16 kHz audio into utterances. Push any amount of audio; it answers
 * with 'start' when speech begins and 'end' (the utterance's audio, with a
 * little before and after) when it stops. The noise floor follows the room:
 * down fast, up slowly, and not at all while someone's talking.
 */
export class Vad {
  floor = -60;
  private buf: Float32Array[] = [];
  private frameBuf = new Float32Array(320);
  private fill = 0;
  private run = 0;
  private quiet = 0;
  private voiced = 0;
  private inSpeech = false;
  private seg: Float32Array[] = [];
  /** Samples pushed so far (for timing). */
  t = 0;
  private readonly preFrames = Math.round(VAD.preroll / VAD.frame);

  get speaking() {
    return this.inSpeech;
  }

  push(x: Float32Array): VadEvent[] {
    const out: VadEvent[] = [];
    let i = 0;
    while (i < x.length) {
      const n = Math.min(320 - this.fill, x.length - i);
      this.frameBuf.set(x.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill === 320) {
        this.fill = 0;
        const ev = this.frame(this.frameBuf.slice());
        if (ev) out.push(ev);
      }
    }
    this.t += x.length;
    return out;
  }

  /** Frames seen so far: the first few only learn the room (no start). */
  private seen = 0;

  private frame(f: Float32Array): VadEvent | null {
    let e = 0;
    for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    const db = 10 * Math.log10(e / f.length + 1e-12);
    // The first frames set the floor (the room as the mic opens): a quick running average of them.
    if (this.seen++ < VAD.learnFrames) {
      this.floor = this.seen === 1 ? db : this.floor + 0.3 * (db - this.floor);
      this.buf.push(f);
      if (this.buf.length > this.preFrames + VAD.startFrames) this.buf.shift();
      return null;
    }
    const loud = db > VAD.minDb && db > this.floor + VAD.startDb;
    if (!this.inSpeech) {
      this.buf.push(f);
      if (this.buf.length > this.preFrames + VAD.startFrames) this.buf.shift();
      this.run = loud ? this.run + 1 : 0;
      // The floor follows the room while nobody's talking (down fast, up slowly).
      if (!loud) this.floor += (db < this.floor ? 0.3 : 0.03) * (db - this.floor);
      this.floor = Math.max(-80, Math.min(-25, this.floor));
      if (this.run >= VAD.startFrames) {
        this.inSpeech = true;
        this.seg = [...this.buf];
        this.buf = [];
        this.voiced = this.run;
        this.quiet = 0;
        return { type: 'start' };
      }
      return null;
    }
    this.seg.push(f);
    const stay = db > VAD.minDb && db > this.floor + VAD.stayDb;
    if (stay) {
      this.voiced++;
      this.quiet = 0;
    } else this.quiet++;
    const hang = Math.round(VAD.hangover / VAD.frame);
    const long = this.seg.length * VAD.frame >= VAD.maxSpeech;
    if (this.quiet >= hang || long) {
      // Keep a little after the last speech frame, drop the rest of the quiet.
      const drop = long ? 0 : Math.max(0, this.quiet - Math.round(VAD.tail / VAD.frame));
      const frames = this.seg.slice(0, this.seg.length - drop);
      const speech = this.voiced * VAD.frame;
      this.inSpeech = false;
      this.seg = [];
      this.run = 0;
      this.quiet = 0;
      if (speech < VAD.minSpeech) return null;
      const audio = new Float32Array(frames.length * 320);
      frames.forEach((fr, k) => audio.set(fr, k * 320));
      return { type: 'end', audio, speech, endedAt: this.t };
    }
    return null;
  }

  /** Whatever's been said so far (time ran out mid-sentence), or null. */
  flush(): Float32Array | null {
    if (!this.inSpeech || this.voiced * VAD.frame < VAD.minSpeech) return null;
    const audio = new Float32Array(this.seg.length * 320);
    this.seg.forEach((fr, k) => audio.set(fr, k * 320));
    this.inSpeech = false;
    this.seg = [];
    return audio;
  }
}

/**
 * Any rate to 16 kHz: a moving average as the low-pass (as wide as the step),
 * then linear interpolation. Keeps state between calls (a running stream).
 */
export class Resampler {
  private pos = 0;
  private prev = 0;
  private hist: number[] = [];
  constructor(private readonly rate: number) {}
  push(x: Float32Array): Float32Array {
    if (this.rate === 16000) return x;
    const step = this.rate / 16000;
    const w = Math.max(1, Math.round(step));
    // Low-pass: average of the last `w` samples.
    const lp = new Float32Array(x.length);
    let sum = this.hist.reduce((a, b) => a + b, 0);
    const h = this.hist;
    for (let i = 0; i < x.length; i++) {
      h.push(x[i]);
      sum += x[i];
      if (h.length > w) sum -= h.shift()!;
      lp[i] = sum / h.length;
    }
    const out: number[] = [];
    let p = this.pos;
    while (p <= x.length - 1) {
      const i0 = Math.floor(p);
      const f = p - i0;
      const a = i0 < 0 ? this.prev : lp[i0];
      const b = i0 + 1 < x.length ? lp[i0 + 1] : a;
      out.push(a + (b - a) * f);
      p += step;
    }
    this.pos = p - x.length;
    this.prev = lp[x.length - 1] ?? this.prev;
    return Float32Array.from(out);
  }
}

/** Whisper's well-known inventions on noise and silence (the training data's subtitles). */
const HALLUCINATIONS = /^(thank you\.?|thanks\.?|thanks for watching!?|thank you for watching\.?|you|bye\.?|\.+|so\.?|okay\.?|oh\.?|um\.?|uh\.?|please subscribe.*|subtitles by.*|\(.*\)|\[.*\]|♪.*)$/i;

/** Text without stage directions ("[Music]", "(laughs)"), or '' when it's one of the usual inventions on a short noise. */
export function cleanTranscript(t: string, speechSeconds: number): string {
  const s = t
    .replace(/\[[^\]]*\]|\([^)]*\)|♪/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  // ("Thank you" can be real: only dropped when hardly anything was said.)
  if (HALLUCINATIONS.test(s) && speechSeconds < 0.7) return '';
  if (/thanks for watching|subscribe|subtitles by/i.test(s)) return '';
  return s;
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export type HearingState = 'off' | 'loading' | 'testing' | 'ready' | 'slow' | 'failed' | 'skipped';

/** What the worker does (whisperworker.ts; a fake in tests). */
export interface WhisperBackend {
  load(c: WhisperChoice): Promise<void>;
  /** 16 kHz mono → text. `minTokens`: force a sentence's length (the bench). */
  transcribe(audio: Float32Array, minTokens?: number): Promise<string>;
  dispose(): void;
}

export const HEARING = {
  /** Timed utterances before trusting the speed (the bench counts as one). */
  judgeAfter: 3,
  /** This many slow utterances in a row and it steps down. */
  slowRun: 3,
  /** The bench: this long a clip (s), forced to this many tokens. */
  benchSeconds: 3,
  benchTokens: 12,
};

export interface HearingStats {
  model: string;
  device: string;
  /** Transcription times (ms) of the bench and the last utterances. */
  ms: number[];
  loadMs: number;
}

export class Hearing {
  state: HearingState = 'off';
  detail = '';
  choice: WhisperChoice | null = null;
  stats: HearingStats = { model: '', device: '', ms: [], loadMs: 0 };
  private slowRun = 0;
  onState: ((s: HearingState, detail: string) => void) | null = null;

  constructor(private readonly backend: () => Promise<WhisperBackend>) {}
  private be: WhisperBackend | null = null;

  private set(s: HearingState, d: string) {
    this.state = s;
    this.detail = d;
    this.onState?.(s, d);
  }

  /** Usable now. */
  get ready() {
    return this.state === 'ready';
  }

  /** Load the first choice and bench it, stepping down while too slow. */
  async start(first: WhisperChoice | { skip: string }): Promise<boolean> {
    if (this.state !== 'off') return this.ready;
    if ('skip' in first) {
      this.set('skipped', first.skip);
      return false;
    }
    let c: WhisperChoice | null = first;
    while (c) {
      const ok = await this.tryChoice(c);
      if (ok === 'ready') return true;
      if (ok === 'failed' && c.device === 'webgpu') {
        // WebGPU wouldn't run it: the same model on WebAssembly.
        c = { ...c, device: 'wasm', dtype: dtypeFor('wasm') };
        continue;
      }
      c = ok === 'slow' ? stepDown(c) : null;
    }
    if ((this.state as HearingState) !== 'failed') this.set('slow', `too slow on this device (${this.timing()}): offline recognizer kept`);
    return false;
  }

  private async tryChoice(c: WhisperChoice): Promise<'ready' | 'slow' | 'failed'> {
    const name = `${c.model.split('/')[1]} (${c.device === 'webgpu' ? 'WebGPU' : 'WebAssembly'})`;
    this.set('loading', `loading ${name}…`);
    const t0 = performance.now();
    try {
      this.be?.dispose();
      this.be = await this.backend();
      await this.be.load(c);
    } catch (err) {
      this.be?.dispose();
      this.be = null;
      this.set('failed', `couldn't load ${name} (${(err as Error)?.message ?? err})`);
      return 'failed';
    }
    this.stats = { model: c.model, device: c.device, ms: [], loadMs: performance.now() - t0 };
    this.choice = c;
    this.set('testing', `testing ${name}…`);
    try {
      // A warm-up (WebGPU compiles its shaders on the first run), then the timed one.
      const clip = benchClip(HEARING.benchSeconds);
      await this.be.transcribe(clip.subarray(0, 16000), 2);
      const t1 = performance.now();
      await this.be.transcribe(clip, HEARING.benchTokens);
      const ms = performance.now() - t1;
      this.stats.ms.push(ms);
      if (ms > c.budgetMs) {
        this.set('slow', `${name}: ${Math.round(ms)} ms per sentence, over ${c.budgetMs} ms`);
        return 'slow';
      }
    } catch (err) {
      this.set('failed', `${name} failed its test (${(err as Error)?.message ?? err})`);
      return 'failed';
    }
    this.slowRun = 0;
    this.set('ready', `${name}, ${this.timing()}`);
    return 'ready';
  }

  private timing() {
    const ms = this.stats.ms;
    return ms.length ? `~${Math.round(ms[ms.length - 1])} ms per sentence` : 'untimed';
  }

  /** Transcribe one utterance (16 kHz): its text ('' for noise), timed. Null when it can't. */
  async transcribe(audio: Float32Array, speechSeconds: number): Promise<{ text: string; ms: number } | null> {
    if (!this.ready || !this.be) return null;
    const t0 = performance.now();
    try {
      const raw = await this.be.transcribe(audio);
      const ms = performance.now() - t0;
      this.record(ms);
      return { text: cleanTranscript(raw, speechSeconds), ms };
    } catch (err) {
      this.set('failed', `stopped working (${(err as Error)?.message ?? err}): offline recognizer`);
      return null;
    }
  }

  /** Time of one real utterance: a run of slow ones steps down (or hands back to Vosk). */
  record(ms: number) {
    const c = this.choice;
    if (!c) return;
    this.stats.ms = [...this.stats.ms, ms].slice(-8);
    // (Longer utterances take longer: judged against the budget with a little slack.)
    this.slowRun = ms > c.budgetMs * 1.5 ? this.slowRun + 1 : 0;
    if (this.slowRun >= HEARING.slowRun) {
      const next = stepDown(c);
      this.slowRun = 0;
      if (next) {
        this.state = 'off';
        void this.start(next);
      } else this.set('slow', `too slow here (${this.timing()}): offline recognizer`);
    } else if (this.ready) this.detail = `${c.model.split('/')[1]} (${c.device === 'webgpu' ? 'WebGPU' : 'WebAssembly'}), ${this.timing()}`;
  }
}

/** A few seconds of quiet noise for the bench (the model's time hardly depends on what's in it: it's padded to 30 s). */
export function benchClip(seconds: number): Float32Array {
  const a = new Float32Array(Math.round(seconds * 16000));
  let s = 12345;
  for (let i = 0; i < a.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    a[i] = ((s / 0x7fffffff) * 2 - 1) * 0.01 * (1 + Math.sin(i / 40));
  }
  return a;
}

/** The real backend: whisperworker.ts. */
export async function workerBackend(): Promise<WhisperBackend> {
  const w = new Worker(new URL('./whisperworker.ts', import.meta.url), { type: 'module' });
  let seq = 0;
  const waiting = new Map<number, { ok: (v: string) => void; no: (e: Error) => void }>();
  w.onmessage = (e: MessageEvent) => {
    const m = e.data as { id: number; text?: string; error?: string };
    const p = waiting.get(m.id);
    if (!p) return;
    waiting.delete(m.id);
    if (m.error !== undefined) p.no(new Error(m.error));
    else p.ok(m.text ?? '');
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.no(new Error(e.message || 'worker error'));
    waiting.clear();
  };
  const call = (msg: object, transfer: Transferable[] = []) =>
    new Promise<string>((ok, no) => {
      const id = ++seq;
      waiting.set(id, { ok, no });
      w.postMessage({ ...msg, id }, transfer);
    });
  let local = false;
  try {
    local = new URLSearchParams(location.search).get('models') === 'local';
  } catch {
    /* no location */
  }
  const base = new URL('models/', document.baseURI).pathname;
  return {
    load: async (c) => void (await call({ type: 'load', model: c.model, device: c.device, dtype: c.dtype, local, base })),
    transcribe: (audio, minTokens) => {
      const a = audio.slice();
      return call({ type: 'transcribe', audio: a, minTokens }, [a.buffer]);
    },
    dispose: () => w.terminate(),
  };
}

/** WebGPU here (an adapter, not just the API)? */
export async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

/** The one in the game. */
export const hearing = new Hearing(workerBackend);
