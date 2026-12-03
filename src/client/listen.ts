/**
 * Listening to you (voice replies to the people you talk to, and proximity
 * listening: nearlisten.ts). Two engines:
 * - the browser's own speech recognition (Web Speech) where it exists and
 *   works: desktop Chrome and Edge;
 * - Vosk, an offline recognizer running in the page (its small English model,
 *   ~40 MB, Apache-2.0, is fetched once): the Quest's browser, and inside an
 *   immersive VR session on any headset, where Web Speech is missing,
 *   blocked or silent.
 *
 * Web Speech can fail without saying so: in some browsers `start()` returns
 * and then nothing ever happens (no start event, no audio, no error), and on
 * Android it beeps on every start and stops after every phrase. So the engine
 * is checked, not trusted: a session that never starts (no start/audiostart
 * event within a few seconds), a fatal error (network, not-allowed,
 * service-not-allowed, audio-capture...) or a run of sessions that end at
 * once without hearing anything marks it failed, and Vosk takes over for the
 * rest of the visit. Background (quiet) listening on a headset and anything
 * inside an immersive session uses Vosk first (`chooseEngine`).
 *
 * Vosk listens one of two ways:
 * - freely (`free`: proximity listening): no grammar, the model's whole
 *   vocabulary and its language model, so ordinary talk gets through instead
 *   of being thrown away as "[unk]". Measured with this model on 281 recorded
 *   lines in the game's own voices (the player's replies and short lines from
 *   twenty-odd characters, decoded in Node by vosk-browser's own worker), the
 *   words were 13% wrong listening freely, 32% with the big grammar and 80%
 *   with the old ~140-word keyword grammar; the intent read from what was
 *   heard matched the intent of the real words 87%, 69% and 24% of the time.
 *   A big flat grammar loses the language model's sense of what follows what
 *   and drops short words ("not really" heard as "really"). Free listening is
 *   about three times the work (0.49 x real time there, the big grammar
 *   0.16): where the device falls behind the mic (`LISTEN.maxLag`), background
 *   listening switches to the big grammar (`asrWords`: every word the game
 *   understands, ~2,700, all in the model's lexicon);
 *   Light pink noise mixed in changed little (14% / 34% / 79% wrong; 87% /
 *   65% / 26% same intent). Answers too: on the 188 recorded reply labels,
 *   free listening picked the right reply 97% of the time against 93% with
 *   the reply's own small grammar (95% vs 92% with noise), so conversations
 *   and menus listen freely as well;
 * - with a small grammar (a conversation's replies, a menu: the words that
 *   matter, plus "[unk]" for anything else), checked to be plain lowercase
 *   words the model knows (`voskGrammar` with asrvocab.json): an answer
 *   where free listening is too slow. (This build of Vosk skips a grammar
 *   word it doesn't know with a warning rather than refusing the grammar,
 *   but such a word could never be heard, so they're left out.) If the
 *   recognizer rejects a grammar anyway it listens freely from then on (the
 *   matching downstream copes with anything). A listen resolves with the final
 * result, or the last partial one if no final came before time ran out.
 *
 * The mic reaches Vosk through an AudioWorklet (a ScriptProcessor where there
 * are none): a ScriptProcessor runs on the main thread and loses audio while
 * the page is busy rendering VR, which left the recognizer hearing nothing.
 *
 * Every step can be traced (`debug`): tests/listen.test.ts and the `?debug=near`
 * overlay use it.
 */

const MODEL_URL = 'asr/vosk-model-small-en-us-0.15.tar.gz';

export type Engine = 'browser' | 'vosk' | 'whisper' | 'none';

/** Whisper, once it's loaded and proved fast enough here (hearing.ts). */
export interface WhisperLike {
  readonly ready: boolean;
  /** 16 kHz mono → text ('' for noise), or null when it can't (it then hands back to Vosk). */
  transcribe(audio: Float32Array, speechSeconds: number): Promise<{ text: string; ms: number } | null>;
}

/** The mic's samples as they come (`rate` Hz), until `close()`. */
export interface MicTap {
  rate: number;
  close(): void;
}

interface SpeechAltLike {
  transcript: string;
}
interface SpeechResultLike extends ArrayLike<SpeechAltLike> {
  isFinal?: boolean;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { resultIndex?: number; results: ArrayLike<SpeechResultLike> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onstart?: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** The bits of vosk-browser's KaldiRecognizer used here. */
export interface VoskRecLike {
  on(event: 'result' | 'partialresult' | 'error', cb: (m: { result?: { text?: string; partial?: string }; error?: string }) => void): void;
  retrieveFinalResult(): void;
  remove(): void;
}

/** An open Vosk recognizer fed by the mic; `close()` stops feeding it and removes it. */
export interface VoskSession {
  rec: VoskRecLike;
  close(): void;
  /** Audio fed to it so far (s): with the results back, how far behind it is. */
  fedSeconds?(): number;
  /** Seconds of audio in one chunk (each chunk gets one result back). */
  chunkSeconds?: number;
}

/** Why a Vosk session couldn't open: no model here, no mic, audio that won't run, or the grammar refused. */
export type VoskFail = 'model' | 'mic' | 'audio' | 'grammar';

/** What the listener needs from the browser (real by default; faked in tests). */
export interface ListenerEnv {
  browserApi(): (new () => SpeechRecognitionLike) | null;
  /** In an immersive WebXR session now. */
  immersive(): boolean;
  userAgent: string;
  openVosk(grammar: string | null): Promise<VoskSession | VoskFail>;
  /** Whisper, when there is one (hearing.ts; null: Vosk as before). */
  whisper(): WhisperLike | null;
  /** The mic, chunk by chunk (Whisper listens through it). */
  openTap(onChunk: (d: Float32Array) => void): Promise<MicTap | VoskFail>;
}

/** Web Speech errors that mean it won't work here (as opposed to "nothing was said"). */
export const BROWSER_FATAL = new Set(['network', 'not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'bad-grammar']);

export const LISTEN = {
  /** No start/audiostart event this long after `start()`: Web Speech is dead here (s). */
  browserStartTimeout: 3,
  /** A Web Speech session that ended this soon without hearing a thing (s)... */
  browserQuickEnd: 0.8,
  /** ...this many times in a row: dead too. */
  browserDeadStreak: 3,
  /** After a final result, wait this long for more before answering (s). */
  settle: 0.6,
  /** When time's up, wait this long for Vosk's final result (s). */
  finalWait: 0.4,
  /** The AudioContext must be running within this long (s). */
  resumeTimeout: 1.5,
  /** Listening freely and this far behind the mic (s): this device is too slow for it, use the big grammar. */
  maxLag: 2.5,
};

/** A headset or phone browser (Quest Browser, Android: Android XR's Chrome, a phone). */
export function isHeadsetUA(ua: string): boolean {
  return /OculusBrowser|Quest|Android|Pico|Wolvic/i.test(ua);
}

/**
 * Which engine to use for one listen.
 * - Vosk when there's no Web Speech or it failed here.
 * - Vosk inside an immersive session (Web Speech is unreliable or blocked
 *   there on Quest Browser and Android XR).
 * - Vosk for background listening on a headset/phone (Android's recognizer
 *   beeps on every start and stops after every phrase).
 * - Web Speech otherwise. If Vosk can't load, Web Speech (when it hasn't failed).
 */
export function chooseEngine(o: { hasBrowser: boolean; browserFailed: boolean; voskFailed: boolean; immersive: boolean; quiet: boolean; ua: string; whisper?: boolean }): Engine {
  const e = chooseOffline(o);
  // Whisper, when it's ready, wherever the offline recognizer would listen (or nothing would).
  return o.whisper && (e === 'vosk' || e === 'none') ? 'whisper' : e;
}

function chooseOffline(o: { hasBrowser: boolean; browserFailed: boolean; voskFailed: boolean; immersive: boolean; quiet: boolean; ua: string }): Engine {
  const browserOk = o.hasBrowser && !o.browserFailed;
  if (o.voskFailed) return browserOk ? 'browser' : 'none';
  if (!browserOk) return 'vosk';
  if (o.immersive) return 'vosk';
  if (o.quiet && isHeadsetUA(o.ua)) return 'vosk';
  return 'browser';
}

/**
 * Vosk's grammar for `vocab`: a JSON list of plain lowercase words (phrases
 * split into words; anything with characters the model has no words for
 * dropped), plus "[unk]" for everything else. With `known` (the model's words:
 * asrvocab.json), only words the model knows: one it doesn't would make Kaldi
 * refuse the whole grammar. Null (listen freely) when nothing is left.
 */
export function voskGrammar(vocab: readonly string[], known?: ReadonlySet<string> | null): string | null {
  const set = new Set<string>();
  for (const v of vocab)
    for (const w of v
      .toLowerCase()
      .replace(/[^a-z' ]+/g, ' ')
      .split(/\s+/)) {
      const t = w.replace(/^'+|'+$/g, '');
      if (t && /^[a-z]+('[a-z]+)?$/.test(t) && (!known || known.has(t))) set.add(t);
    }
  return set.size ? JSON.stringify([...set, '[unk]']) : null;
}

let asr: Promise<{ words: Set<string>; list: string[] } | null> | null = null;
/** The words once loaded (null until then: the first grammar goes unchecked, as it always did). */
let asrNow: { words: Set<string>; list: string[] } | null = null;
/**
 * The words the offline model knows that the game listens for (asrvocab.json,
 * written by scripts/asr-vocab.ts; about 2,600, all in the model's lexicon),
 * loaded on first use (its own small chunk).
 */
export function asrWords(): Promise<{ words: Set<string>; list: string[] } | null> {
  return (asr ??= import('./asrvocab.json').then(
    (m) => {
      const list = (m.default as { words: string[] }).words;
      return (asrNow = { words: new Set(list), list });
    },
    () => null,
  ));
}

/** Vosk's text without its "[unk]"s. */
const clean = (s: string | undefined) => (s ?? '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();

export class Listener {
  private engine: Engine | null = null;
  private browserFailed = false;
  private browserDead = 0;
  private voskFailed = false;
  /** The grammar was refused: listen freely from now on. */
  private grammarOff = false;
  /** Listening freely fell behind the mic here (a slow device): background listening uses the big grammar instead. */
  private freeSlow = false;
  private vosk: Promise<import('vosk-browser').Model | null> | null = null;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private active: (() => void) | null = null;
  /** Bumped by every listen and stop: a listen that was overtaken (still loading) gives up. */
  private gen = 0;
  private env: ListenerEnv;
  /**
   * Called with what was heard before a listen resolves (meaning.ts `prepare`:
   * the utterance's vector, a few tens of ms, capped), so everything that
   * reads it afterwards can stay synchronous.
   */
  beforeResolve: ((heard: string) => Promise<unknown>) | null = null;
  /** The last Whisper utterance: end of speech to text (ms), and Whisper's own time (debugging, the help panel). */
  lastWhisper: { text: string; latencyMs: number; whisperMs: number } | null = null;
  /** Shown while listening (e.g. a "listening…" badge). */
  onState: ((s: 'idle' | 'loading' | 'listening') => void) | null = null;
  /** Each step, for debugging (`?debug=near`, tests). */
  debug: ((msg: string) => void) | null = null;
  /** Your voice-replies setting (the help panel / VR menu switch), whatever mode you're in. */
  pref = true;
  /**
   * Only in VR (main.ts sets it): on a screen (a phone, a desktop browser) the mic is never opened and nothing
   * listens, so no recognizer starting over and over (a phone chimes each time); conversations show reply buttons.
   */
  vrOnly = false;
  /** May it listen right now: your setting, and (vrOnly) you're in VR. */
  get enabled(): boolean {
    return this.pref && (!this.vrOnly || this.env.immersive());
  }
  set enabled(on: boolean) {
    this.pref = on;
  }
  /** What it's doing now (the VR reply strip lights its mic while listening). */
  state: 'idle' | 'loading' | 'listening' = 'idle';

  /** When it last heard speech going on (s, performance clock): someone's mid-sentence. */
  private speechAt = -1e9;
  private speaking = false;
  /** The mic has worked here before (a stream opened, or the browser's recognizer heard something). */
  private hadMic = false;
  private granted: { at: number; ok: boolean } | null = null;

  /** Is someone talking into it right now (mid-answer)? Holds a moment after the last sound of speech. */
  get hearing() {
    return this.state === 'listening' && (this.speaking || performance.now() / 1000 - this.speechAt < 0.8);
  }

  private heardSpeech(on = true) {
    this.speaking = on;
    this.speechAt = performance.now() / 1000;
  }

  private dbg(msg: string) {
    this.debug?.(msg);
  }

  /**
   * Is the mic already allowed here (without asking)? The browser's permission
   * state where it says (re-checked every few seconds), else whether the mic
   * has worked before in this visit. Never prompts.
   */
  micAllowed(): boolean {
    const t = performance.now() / 1000;
    if (!this.granted || t - this.granted.at > 5) {
      const prev = this.granted?.ok ?? this.hadMic;
      this.granted = { at: t, ok: prev };
      try {
        const q = (navigator as Navigator & { permissions?: { query(d: { name: string }): Promise<{ state: string }> } }).permissions?.query({ name: 'microphone' });
        if (q)
          void q.then(
            (st) => (this.granted = { at: performance.now() / 1000, ok: st.state === 'granted' || (st.state === 'prompt' && this.hadMic) }),
            () => (this.granted = { at: performance.now() / 1000, ok: this.hadMic }),
          );
        else this.granted.ok = this.hadMic;
      } catch {
        this.granted.ok = this.hadMic;
      }
    }
    return this.granted.ok || this.hadMic;
  }

  /** The listening going on now is a quiet one (no "listening…" badge or toast: background listening). */
  private quiet = false;

  private setState(s: 'idle' | 'loading' | 'listening') {
    this.state = s;
    if (!this.quiet || s === 'idle') this.onState?.(s);
  }

  constructor(env?: Partial<ListenerEnv>) {
    this.env = {
      browserApi: () => {
        const w = globalThis as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
        return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
      },
      immersive: () => false,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      openVosk: (g) => this.openVoskReal(g),
      whisper: () => null,
      openTap: (cb) => this.openTapReal(cb),
      ...env,
    };
    try {
      this.enabled = localStorage.getItem('palazzo-lago.voiceReplies') !== 'off';
    } catch {
      /* private mode */
    }
  }

  /** Tell it how to know you're in an immersive session (main.ts: renderer.xr.isPresenting). */
  setImmersive(f: () => boolean) {
    this.env.immersive = f;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.stop();
    try {
      localStorage.setItem('palazzo-lago.voiceReplies', on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
  }

  /** Let go of the mic altogether (leaving VR): stop listening and close the stream, so nothing holds it open. */
  releaseMic() {
    this.stop();
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch {
      /* already gone */
    }
    this.stream = null;
  }

  /** Stop listening now. */
  stop() {
    this.gen++;
    this.active?.();
    this.active = null;
    this.setState('idle');
  }

  /** Which engine the next listen would use (debugging, tests). */
  nextEngine(quiet: boolean, noWhisper = false): Engine {
    return chooseEngine({
      hasBrowser: !!this.env.browserApi(),
      browserFailed: this.browserFailed,
      voskFailed: this.voskFailed,
      immersive: this.env.immersive(),
      quiet,
      ua: this.env.userAgent,
      whisper: !noWhisper && !!this.env.whisper()?.ready,
    });
  }

  /** Plug in Whisper (hearing.ts): used once it's ready, Vosk until then and if it drops out. */
  setWhisper(w: WhisperLike | null) {
    this.env.whisper = () => w;
  }

  /**
   * Listens for one short answer (up to `seconds`). Resolves with what was
   * heard ('' for silence), or null if listening isn't possible here.
   * `quiet`: no "listening…" badge or toast (listening in the background).
   * `free`: Vosk listens with no grammar (its whole vocabulary and its language
   * model: nothing anyone says is thrown away as "[unk]"), or, where that's too
   * slow, with the big grammar (every word the game understands, ~2,600);
   * otherwise it listens with `vocab` (a small grammar: a conversation's
   * replies, a menu), checked against the model's words.
   */
  async listen(vocab: string[], seconds = 7, opts: { quiet?: boolean; free?: boolean } = {}): Promise<string | null> {
    const heard = await this.listenRaw(vocab, seconds, opts);
    if (heard && this.beforeResolve) await this.beforeResolve(heard).catch(() => {});
    return heard;
  }

  private async listenRaw(vocab: string[], seconds: number, opts: { quiet?: boolean; free?: boolean }): Promise<string | null> {
    if (!this.enabled) return null;
    this.stop();
    const gen = this.gen;
    this.quiet = !!opts.quiet;
    let engine = this.nextEngine(this.quiet);
    this.dbg(`start ${engine}${this.quiet ? ' (quiet)' : ''}`);
    if (engine === 'whisper') {
      const heard = await this.listenWhisper(seconds, gen);
      if (heard !== null || gen !== this.gen) return heard ?? '';
      // Whisper dropped out (or the mic wouldn't open for it): the next engine down.
      engine = this.nextEngine(this.quiet, true);
      this.dbg(`whisper unavailable → ${engine}`);
    }
    if (engine === 'browser') {
      const Api = this.env.browserApi()!;
      const heard = await this.listenBrowser(Api, seconds);
      if (heard !== null) return heard;
      if (gen !== this.gen) return '';
      engine = this.nextEngine(this.quiet);
      if (engine !== 'vosk') return null;
      this.dbg('falling back to vosk');
    }
    if (engine === 'vosk') {
      const heard = await this.listenVosk(vocab, seconds, gen, !!opts.free);
      if (heard !== null || gen !== this.gen) return heard ?? '';
      // Vosk can't run here (no model): Web Speech if it's still worth a try.
      if (this.voskFailed && this.nextEngine(this.quiet) === 'browser') return this.listenBrowser(this.env.browserApi()!, seconds);
      return null;
    }
    this.engine = 'none';
    return null;
  }

  private listenBrowser(Api: new () => SpeechRecognitionLike, seconds: number): Promise<string | null> {
    return new Promise((resolve) => {
      let done = false;
      let alive = false;
      let heardAny = false;
      let partial = '';
      const t0 = performance.now() / 1000;
      let rec: SpeechRecognitionLike;
      try {
        rec = new Api();
      } catch {
        this.browserFailed = true;
        this.dbg('browser: no recognizer');
        resolve(null);
        return;
      }
      const fail = (why: string) => {
        this.browserFailed = true;
        this.dbg(`browser failed: ${why} → vosk from now on`);
        finish(null);
      };
      const finish = (v: string | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(watchdog);
        if (this.active === stopMe) this.active = null;
        this.speaking = false;
        this.setState('idle');
        try {
          rec.abort();
        } catch {
          /* already stopped */
        }
        resolve(v);
      };
      const stopMe = () => finish(partial);
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.continuous = false;
      rec.onstart = () => (alive = true);
      rec.onaudiostart = () => (alive = true);
      rec.onspeechstart = () => {
        alive = heardAny = true;
        this.heardSpeech(true);
      };
      rec.onspeechend = () => this.heardSpeech(false);
      rec.onresult = (e) => {
        alive = heardAny = true;
        this.hadMic = true;
        this.browserDead = 0;
        for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
          const alts = e.results[i];
          if (!alts || !alts.length) continue;
          const text = Array.from({ length: alts.length }, (_, k) => alts[k].transcript.trim())
            .filter(Boolean)
            .join(' | ');
          // Chrome marks the last one final; some browsers never set isFinal (undefined: take it as final).
          if (alts.isFinal === false) {
            partial = alts[0].transcript.trim();
            this.dbg(`partial "${partial}"`);
          } else {
            this.dbg(`final "${text}"`);
            finish(text);
            return;
          }
        }
      };
      rec.onerror = (e) => {
        this.dbg(`browser error: ${e.error}`);
        if (BROWSER_FATAL.has(e.error)) fail(e.error);
        else finish(partial);
      };
      rec.onend = () => {
        if (done) return;
        const quick = performance.now() / 1000 - t0 < LISTEN.browserQuickEnd;
        if (!heardAny && !partial && quick) {
          // Ended at once, hearing nothing: once is a hiccup, a run of them means it doesn't work here.
          if (++this.browserDead >= LISTEN.browserDeadStreak) return fail('ends at once');
        } else this.browserDead = 0;
        this.dbg(`browser end${partial ? ` (partial "${partial}")` : ''}`);
        finish(partial);
      };
      const timer = setTimeout(() => finish(partial), seconds * 1000);
      // start() that returns and then nothing happens (no start event, no audio, no error): dead.
      const watchdog = setTimeout(() => {
        if (!alive) fail('never started');
      }, LISTEN.browserStartTimeout * 1000);
      this.active = stopMe;
      try {
        rec.start();
        this.engine = 'browser';
        this.setState('listening');
      } catch (err) {
        fail(`start threw (${(err as Error)?.name ?? err})`);
      }
    });
  }

  /**
   * The mic stream (echo cancelled), for a level meter (attention.ts: you
   * starting to talk to someone), only if the mic is already allowed: never asks.
   */
  meterStream(): Promise<MediaStream | null> | null {
    if (!this.enabled || !this.micAllowed() || !navigator.mediaDevices?.getUserMedia) return null;
    return this.micStream().catch(() => null);
  }

  private async micStream() {
    if (this.stream && this.stream.getAudioTracks().some((t) => t.readyState === 'live')) return this.stream;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    this.hadMic = true;
    return this.stream;
  }

  private loadVosk() {
    void asrWords();
    return (this.vosk ??= (async () => {
      try {
        const url = new URL(MODEL_URL, document.baseURI).href;
        const head = await fetch(url, { method: 'HEAD' });
        if (!head.ok) return null;
        const { createModel } = await import('vosk-browser');
        this.dbg('vosk: loading model');
        const m = await createModel(url, -1);
        this.dbg('vosk: model ready');
        return m;
      } catch {
        return null;
      }
    })());
  }

  /** The real thing: the model, the mic, an AudioContext feeding a recognizer. */
  private async openVoskReal(grammar: string | null): Promise<VoskSession | VoskFail> {
    const model = await this.loadVosk();
    if (!model) return 'model';
    let stream: MediaStream;
    try {
      stream = await this.micStream();
    } catch {
      return 'mic';
    }
    this.ctx ??= new AudioContext();
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      // (resume() can stay pending forever without a user gesture: don't wait on it for ever.)
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, LISTEN.resumeTimeout * 1000))]);
      if ((ctx.state as string) !== 'running') return 'audio';
    }
    let rec: import('vosk-browser').KaldiRecognizer;
    try {
      rec = grammar ? new model.KaldiRecognizer(ctx.sampleRate, grammar) : new model.KaldiRecognizer(ctx.sampleRate);
    } catch {
      return grammar ? 'grammar' : 'model';
    }
    const src = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    let chunks = 0,
      peak = 0,
      fed = 0;
    const feed = (d: Float32Array) => {
      fed += d.length / ctx.sampleRate;
      try {
        rec.acceptWaveformFloat(d, ctx.sampleRate);
      } catch {
        /* recognizer gone */
      }
      if (this.debug) {
        // (Debugging: is any sound reaching it at all?)
        for (let i = 0; i < d.length; i += 16) peak = Math.max(peak, Math.abs(d[i]));
        if (++chunks % 24 === 1) {
          this.dbg(`vosk audio: ${chunks} chunks, peak ${peak.toFixed(3)}`);
          peak = 0;
        }
      }
    };
    // The mic's samples off the audio thread: an AudioWorklet (its messages queue up, so a busy main thread
    // rendering VR loses no audio), else a ScriptProcessor (older browsers; it drops audio when the page is busy).
    let node: AudioNode;
    const worklet = await this.micWorklet(ctx);
    if (worklet) {
      const w = new AudioWorkletNode(ctx, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      w.port.onmessage = (e) => feed(e.data as Float32Array);
      node = w;
    } else {
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e) => feed(e.inputBuffer.getChannelData(0).slice());
      node = sp;
    }
    this.dbg(`vosk audio via ${worklet ? 'AudioWorklet' : 'ScriptProcessor'}`);
    src.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    return {
      rec: rec as unknown as VoskRecLike,
      fedSeconds: () => fed,
      chunkSeconds: 4096 / ctx.sampleRate,
      close: () => {
        try {
          if (node instanceof AudioWorkletNode) node.port.onmessage = null;
          else (node as ScriptProcessorNode).onaudioprocess = null;
          src.disconnect();
          node.disconnect();
          sink.disconnect();
          rec.remove();
        } catch {
          /* gone */
        }
      },
    };
  }

  private workletReady: Promise<boolean> | null = null;
  /** Loads the tiny "mic-tap" worklet (once): it hands the main thread 4096-sample chunks. False where there are no worklets. */
  private micWorklet(ctx: AudioContext): Promise<boolean> {
    return (this.workletReady ??= (async () => {
      try {
        if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
        const code = `class MicTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) { this.buf[this.n++] = ch[i]; if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(4096); this.n = 0; } }
    return true;
  }
}
registerProcessor('mic-tap', MicTap);`;
        const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        return true;
      } catch {
        return false;
      }
    })());
  }

  /** The mic through the "mic-tap" worklet (or a ScriptProcessor), chunk by chunk. */
  private async openTapReal(onChunk: (d: Float32Array) => void): Promise<MicTap | VoskFail> {
    let stream: MediaStream;
    try {
      stream = await this.micStream();
    } catch {
      return 'mic';
    }
    this.ctx ??= new AudioContext();
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, LISTEN.resumeTimeout * 1000))]);
      if ((ctx.state as string) !== 'running') return 'audio';
    }
    const src = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    let node: AudioNode;
    if (await this.micWorklet(ctx)) {
      const w = new AudioWorkletNode(ctx, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      w.port.onmessage = (e) => onChunk(e.data as Float32Array);
      node = w;
    } else {
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e) => onChunk(e.inputBuffer.getChannelData(0).slice());
      node = sp;
    }
    src.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    return {
      rate: ctx.sampleRate,
      close: () => {
        try {
          if (node instanceof AudioWorkletNode) node.port.onmessage = null;
          else (node as ScriptProcessorNode).onaudioprocess = null;
          src.disconnect();
          node.disconnect();
          sink.disconnect();
        } catch {
          /* gone */
        }
      },
    };
  }

  /**
   * Whisper: the mic through the voice activity detector (hearing.ts `Vad`)
   * until one utterance ends (or `seconds` pass with nobody talking: ''), then
   * Whisper on just that. Null when Whisper can't (Vosk takes this listen).
   */
  private async listenWhisper(seconds: number, gen: number): Promise<string | null> {
    const w = this.env.whisper();
    if (!w?.ready) return null;
    this.setState('loading');
    const { Vad, Resampler, VAD } = await import('./hearing');
    const vad = new Vad();
    let resampler: InstanceType<typeof Resampler> | null = null;
    let utter: ((a: { audio: Float32Array; speech: number }) => void) | null = null;
    const tap = await this.env.openTap((d) => {
      if (!resampler || !utter) return;
      for (const ev of vad.push(resampler.push(d))) {
        if (ev.type === 'start') {
          this.heardSpeech(true);
          this.dbg('whisper: speech');
        } else {
          this.heardSpeech(false);
          utter({ audio: ev.audio, speech: ev.speech });
        }
      }
    });
    if (gen !== this.gen) {
      if (typeof tap !== 'string') tap.close();
      return '';
    }
    if (typeof tap === 'string') {
      this.dbg(`whisper: no mic (${tap})`);
      this.setState('idle');
      return null;
    }
    resampler = new Resampler(tap.rate);
    this.engine = 'whisper';
    this.hadMic = true;
    this.dbg('whisper listening');
    const got = await new Promise<{ audio: Float32Array; speech: number } | null>((resolve) => {
      let done = false;
      const finish = (v: { audio: Float32Array; speech: number } | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (this.active === stopMe) this.active = null;
        tap.close();
        resolve(v);
      };
      utter = (a) => finish(a);
      const stopMe = () => {
        const a = vad.flush();
        finish(a ? { audio: a, speech: a.length / 16000 } : null);
      };
      // Time's up: mid-sentence, give it a moment to finish; otherwise whatever was said, or nothing.
      const timer = setTimeout(() => {
        if (vad.speaking) setTimeout(stopMe, 3000);
        else stopMe();
      }, seconds * 1000);
      this.active = stopMe;
      this.setState('listening');
    });
    this.speaking = false;
    if (!got || gen !== this.gen) {
      // Nobody spoke (or it was stopped): silence, as with the other engines.
      if (gen === this.gen) this.setState('idle');
      return '';
    }
    const t0 = performance.now();
    const r = await w.transcribe(got.audio, got.speech);
    this.setState('idle');
    if (!r) return null;
    // End of speech to text: the VAD's hang-over (it waited that long to be sure) plus Whisper's time.
    this.lastWhisper = { text: r.text, latencyMs: Math.round(VAD.hangover * 1000 + (performance.now() - t0)), whisperMs: Math.round(r.ms) };
    this.dbg(`whisper: "${r.text}" (${this.lastWhisper.latencyMs} ms after speech)`);
    return r.text;
  }

  private async listenVosk(vocab: string[], seconds: number, gen: number, free = false): Promise<string | null> {
    this.setState('loading');
    // Only words the model knows (asrvocab.json, loaded with the model: long before it's ready): one it doesn't
    // would get the whole grammar refused.
    void asrWords();
    const known = asrNow;
    // Too slow to listen freely here: background listening takes the big grammar, an answer its own small one.
    const grammar = this.grammarOff || (free && !this.freeSlow) ? null : free && this.quiet ? voskGrammar(known?.list ?? vocab, known?.words) : voskGrammar(vocab, known?.words);
    const freeNow = free && !grammar;
    let s = await this.env.openVosk(grammar);
    if (s === 'grammar') {
      this.grammarOff = true;
      this.dbg('vosk: grammar refused → listening freely');
      s = await this.env.openVosk(null);
    }
    if (gen !== this.gen) {
      // Stopped (or another listen started) while it was loading.
      if (typeof s !== 'string') s.close();
      return '';
    }
    if (typeof s === 'string') {
      this.dbg(`vosk unavailable: ${s}`);
      if (s === 'model') this.voskFailed = true;
      this.setState('idle');
      return null;
    }
    const sess = s;
    this.engine = 'vosk';
    this.hadMic = true;
    this.dbg(`vosk listening${grammar ? ` (grammar: ${JSON.parse(grammar).length - 1} words)` : ' (free)'}`);
    return new Promise((resolve) => {
      let done = false;
      let text = '';
      let partial = '';
      let settle: ReturnType<typeof setTimeout> | undefined;
      let tail: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(settle);
        clearTimeout(tail);
        if (this.active === finish) this.active = null;
        sess.close();
        this.speaking = false;
        this.setState('idle');
        // The final result; if none came before time ran out, the last partial one.
        const out = text.trim() || partial;
        if (!text.trim() && partial) this.dbg(`using partial "${partial}"`);
        resolve(out);
      };
      // Each chunk of audio gets a result back: listening freely and falling far behind the mic means this
      // device is too slow for it (background listening switches to the big grammar).
      let answered = 0;
      const behind = () => {
        answered++;
        if (!freeNow || this.freeSlow || !sess.fedSeconds || !sess.chunkSeconds) return;
        const lag = sess.fedSeconds() - answered * sess.chunkSeconds;
        if (lag > LISTEN.maxLag) {
          this.freeSlow = true;
          this.dbg(`vosk: ${lag.toFixed(1)} s behind listening freely → the big grammar from now on`);
        }
      };
      sess.rec.on('partialresult', (m) => {
        behind();
        const t = clean(m.result?.partial);
        if (t && t !== partial) this.dbg(`partial "${t}"`);
        if (t) {
          partial = t;
          this.heardSpeech(true);
        }
      });
      sess.rec.on('result', (m) => {
        behind();
        const raw = m.result?.text ?? '';
        const t = clean(raw);
        if (raw) this.dbg(`final "${raw}"`);
        this.heardSpeech(false);
        if (t) {
          text += ' ' + t;
          partial = '';
          // A short pause after an answer: done.
          clearTimeout(settle);
          settle = setTimeout(finish, LISTEN.settle * 1000);
        }
      });
      sess.rec.on('error', (m) => {
        this.dbg(`vosk error: ${m.error ?? '?'}`);
        if (grammar && !text && !partial) {
          // The grammar didn't take: listen freely from the next listen on.
          this.grammarOff = true;
          this.dbg('vosk: grammar off from now on');
        }
        finish();
      });
      const timer = setTimeout(() => {
        try {
          sess.rec.retrieveFinalResult();
        } catch {
          /* gone */
        }
        tail = setTimeout(finish, LISTEN.finalWait * 1000);
      }, seconds * 1000);
      this.active = finish;
      this.setState('listening');
    });
  }

  /** Which engine is in use (for the help text / debugging). */
  get using() {
    return this.engine;
  }

  /** Debug summary. */
  get status() {
    return { engine: this.engine, browserFailed: this.browserFailed, voskFailed: this.voskFailed, grammarOff: this.grammarOff, freeSlow: this.freeSlow, state: this.state, whisper: !!this.env.whisper()?.ready, lastWhisper: this.lastWhisper };
  }
}
