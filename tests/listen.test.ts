import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { KEYWORD_VOCAB } from '../src/client/keywords';
import { BROWSER_FATAL, LISTEN, Listener, chooseEngine, isHeadsetUA, voskGrammar, type SpeechRecognitionLike, type VoskRecLike, type VoskSession } from '../src/client/listen';

const QUEST = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0 Chrome/126.0 VR Safari/537.36';
const ANDROID_XR = 'Mozilla/5.0 (Linux; Android 14; XREAL Aura) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

describe('engine choice (listen.ts chooseEngine)', () => {
  const base = { hasBrowser: true, browserFailed: false, voskFailed: false, immersive: false, quiet: false, ua: DESKTOP };
  it('desktop Chrome: Web Speech, background or not', () => {
    expect(chooseEngine(base)).toBe('browser');
    expect(chooseEngine({ ...base, quiet: true })).toBe('browser');
  });
  it('inside an immersive session (Quest Browser, Android XR, anywhere): Vosk', () => {
    for (const ua of [QUEST, ANDROID_XR, DESKTOP]) {
      expect(chooseEngine({ ...base, ua, immersive: true }), ua).toBe('vosk');
      expect(chooseEngine({ ...base, ua, immersive: true, quiet: true }), ua).toBe('vosk');
    }
  });
  it('background listening on a headset browser (not immersive): Vosk (Android beeps and stops on every phrase)', () => {
    expect(isHeadsetUA(QUEST)).toBe(true);
    expect(isHeadsetUA(ANDROID_XR)).toBe(true);
    expect(isHeadsetUA(DESKTOP)).toBe(false);
    expect(chooseEngine({ ...base, ua: QUEST, quiet: true })).toBe('vosk');
    expect(chooseEngine({ ...base, ua: ANDROID_XR, quiet: true })).toBe('vosk');
    // A conversation's reply on the flat page: Web Speech is fine.
    expect(chooseEngine({ ...base, ua: ANDROID_XR })).toBe('browser');
  });
  it('no Web Speech (Quest Browser) or it failed: Vosk; Vosk missing too: Web Speech, else nothing', () => {
    expect(chooseEngine({ ...base, hasBrowser: false })).toBe('vosk');
    expect(chooseEngine({ ...base, browserFailed: true })).toBe('vosk');
    expect(chooseEngine({ ...base, immersive: true, voskFailed: true })).toBe('browser');
    expect(chooseEngine({ ...base, hasBrowser: false, voskFailed: true })).toBe('none');
  });
});

/** Reads the model's word list (the symbol table inside graph/Gr.fst) from the tarball in public/asr. */
async function modelWords(): Promise<Set<string> | null> {
  let gz: Uint8Array;
  try {
    gz = readFileSync('public/asr/vosk-model-small-en-us-0.15.tar.gz');
  } catch {
    return null;
  }
  const tar = new Uint8Array(await new Response(new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const td = new TextDecoder();
  const str = (a: number, b: number) => td.decode(tar.subarray(a, b)).replace(/\0[\s\S]*$/, '');
  for (let off = 0; off + 512 <= tar.length; ) {
    const name = str(off, off + 100);
    const size = parseInt(str(off + 124, off + 136).trim() || '0', 8);
    if (!name) break;
    if (name.endsWith('graph/Gr.fst')) {
      const d = new DataView(tar.buffer, tar.byteOffset + off + 512, size);
      let p = 0;
      while (d.getInt32(p, true) !== 2125658996) p++;
      p += 4;
      p += 4 + d.getInt32(p, true);
      const count = Number(d.getBigInt64(p + 8, true));
      p += 16;
      const out = new Set<string>();
      for (let k = 0; k < count; k++) {
        const l = d.getInt32(p, true);
        out.add(td.decode(new Uint8Array(d.buffer, d.byteOffset + p + 4, l)));
        p += 4 + l + 8;
      }
      return out;
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}

describe('the Vosk grammar (voskGrammar)', () => {
  it('is a JSON list of plain lowercase words plus [unk]: phrases split, punctuation and odd tokens dropped', () => {
    const g = JSON.parse(voskGrammar(["What's up", 'Hello!', 'nice  outfit', '7', 'café', "'quoted'", ''])!);
    expect(g.at(-1)).toBe('[unk]');
    expect(g).toEqual(["what's", 'up', 'hello', 'nice', 'outfit', 'caf', 'quoted', '[unk]']);
    expect(voskGrammar([])).toBeNull();
    expect(voskGrammar(['!!', '42'])).toBeNull();
  });

  it('every keyword word is in the model’s own vocabulary (else Vosk can never hear it)', async () => {
    const words = await modelWords();
    if (!words) throw new Error('the Vosk model (public/asr) is missing');
    expect(words.size).toBeGreaterThan(100000);
    const g: string[] = JSON.parse(voskGrammar(KEYWORD_VOCAB)!);
    expect(g.filter((w) => w !== '[unk]' && !words.has(w))).toEqual([]);
  }, 60000);
});

/** A Web Speech recognizer that does what each test says. */
function fakeSpeech(script: (r: SpeechRecognitionLike) => void) {
  const made: SpeechRecognitionLike[] = [];
  class Rec implements SpeechRecognitionLike {
    lang = '';
    interimResults = false;
    maxAlternatives = 1;
    continuous = false;
    onresult: SpeechRecognitionLike['onresult'] = null;
    onerror: SpeechRecognitionLike['onerror'] = null;
    onstart: (() => void) | null = null;
    onaudiostart: (() => void) | null = null;
    onspeechstart: (() => void) | null = null;
    onspeechend: (() => void) | null = null;
    onend: (() => void) | null = null;
    start() {
      made.push(this);
      script(this);
    }
    stop() {}
    abort() {}
  }
  return { Api: Rec, made };
}

/** A Vosk session whose recognizer the test drives. */
function fakeVosk() {
  const opened: (string | null)[] = [];
  let handlers: Record<string, (m: { result?: { text?: string; partial?: string }; error?: string }) => void> = {};
  let finals = 0;
  let closed = 0;
  const rec: VoskRecLike = {
    on: (ev, cb) => (handlers[ev] = cb),
    retrieveFinalResult: () => finals++,
    remove: () => {},
  };
  const open = async (g: string | null): Promise<VoskSession | 'grammar'> => {
    opened.push(g);
    handlers = {};
    return { rec, close: () => closed++ };
  };
  return {
    open,
    opened,
    emit: (ev: string, m: { result?: { text?: string; partial?: string }; error?: string }) => handlers[ev]?.(m),
    get finals() {
      return finals;
    },
    get closed() {
      return closed;
    },
  };
}

describe('the recognizer (Listener)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => vi.useRealTimers());

  it('VR only: on a screen it never listens or opens the mic (no recognizer restarting, no phone chime); in VR it does', async () => {
    const sp = fakeSpeech((r) => setTimeout(() => r.onstart?.(), 10));
    const vk = fakeVosk();
    let inVR = false;
    const L = new Listener({ browserApi: () => sp.Api, userAgent: DESKTOP, openVosk: vk.open, immersive: () => inVR });
    L.vrOnly = true;
    expect(L.pref).toBe(true);
    expect(L.enabled).toBe(false);
    expect(await L.listen(['hey'], 8)).toBeNull();
    expect(L.meterStream()).toBeNull();
    expect(vk.opened.length).toBe(0);
    inVR = true;
    expect(L.enabled).toBe(true);
    L.enabled = false;
    expect(L.pref).toBe(false);
    expect(L.enabled).toBe(false);
  });

  it('Web Speech that never starts (start() returns, then nothing: headless Chromium, a blocked headset) → Vosk, and it stays on Vosk', async () => {
    const sp = fakeSpeech(() => {});
    const vk = fakeVosk();
    const L = new Listener({ browserApi: () => sp.Api, userAgent: DESKTOP, openVosk: vk.open });
    const log: string[] = [];
    L.debug = (m) => log.push(m);
    const got = L.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(LISTEN.browserStartTimeout * 1000 + 10);
    expect(vk.opened.length).toBe(1);
    expect(log.some((l) => /never started/.test(l))).toBe(true);
    vk.emit('result', { result: { text: 'hey' } });
    await vi.advanceTimersByTimeAsync(LISTEN.settle * 1000 + 10);
    expect(await got).toBe('hey');
    expect(L.nextEngine(false)).toBe('vosk');
  });

  it('a fatal Web Speech error (network, not-allowed, service-not-allowed...) → Vosk at once', async () => {
    for (const err of ['network', 'not-allowed', 'service-not-allowed']) {
      expect(BROWSER_FATAL.has(err)).toBe(true);
      const sp = fakeSpeech((r) => setTimeout(() => (r.onstart?.(), r.onerror?.({ error: err }), r.onend?.()), 50));
      const vk = fakeVosk();
      const L = new Listener({ browserApi: () => sp.Api, userAgent: DESKTOP, openVosk: vk.open });
      void L.listen(['hey'], 8);
      await vi.advanceTimersByTimeAsync(100);
      expect(vk.opened.length, err).toBe(1);
      L.stop();
    }
  });

  it('"no-speech" is just silence (Web Speech stays); a run of sessions that end at once hearing nothing → Vosk', async () => {
    const sp = fakeSpeech((r) => {
      setTimeout(() => r.onstart?.(), 50);
      setTimeout(() => (r.onerror?.({ error: 'no-speech' }), r.onend?.()), 5000);
    });
    const vk = fakeVosk();
    const L = new Listener({ browserApi: () => sp.Api, userAgent: DESKTOP, openVosk: vk.open });
    const a = L.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(5100);
    expect(await a).toBe('');
    expect(L.nextEngine(false)).toBe('browser');
    // Now it ends the moment it starts, every time.
    const sp2 = fakeSpeech((r) => setTimeout(() => (r.onstart?.(), r.onend?.()), 20));
    const L2 = new Listener({ browserApi: () => sp2.Api, userAgent: DESKTOP, openVosk: vk.open });
    for (let i = 0; i < LISTEN.browserDeadStreak - 1; i++) {
      const r = L2.listen(['hey'], 8);
      await vi.advanceTimersByTimeAsync(50);
      expect(await r).toBe('');
    }
    expect(L2.nextEngine(false)).toBe('browser');
    void L2.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(50);
    expect(L2.nextEngine(false)).toBe('vosk');
    expect(vk.opened.length).toBe(1);
  });

  it('Web Speech: final results go through (with alternatives); a phrase only ever partial is still used', async () => {
    const sp = fakeSpeech((r) =>
      setTimeout(() => {
        r.onstart?.();
        r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'hey' }], { isFinal: false })] });
        r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'hey there' }, { transcript: 'hay there' }], { isFinal: true })] });
      }, 100),
    );
    const L = new Listener({ browserApi: () => sp.Api, userAgent: DESKTOP, openVosk: fakeVosk().open });
    const a = L.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(200);
    expect(await a).toBe('hey there | hay there');
    // Only a partial, then it ended (Android does this).
    const sp2 = fakeSpeech((r) =>
      setTimeout(() => {
        r.onstart?.();
        r.onspeechstart?.();
        r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'cheers' }], { isFinal: false })] });
        r.onend?.();
      }, 1500),
    );
    const L2 = new Listener({ browserApi: () => sp2.Api, userAgent: DESKTOP, openVosk: fakeVosk().open });
    const b = L2.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(1600);
    expect(await b).toBe('cheers');
  });

  it('Vosk: the final result (without [unk]) answers; with no final before time runs out, the last partial does', async () => {
    const vk = fakeVosk();
    const L = new Listener({ browserApi: () => null, userAgent: QUEST, openVosk: vk.open });
    const a = L.listen(['hey', 'cheers'], 8, { quiet: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(JSON.parse(vk.opened[0]!)).toEqual(['hey', 'cheers', '[unk]']);
    vk.emit('partialresult', { result: { partial: '[unk] hey' } });
    vk.emit('result', { result: { text: '[unk] hey' } });
    await vi.advanceTimersByTimeAsync(LISTEN.settle * 1000 + 10);
    expect(await a).toBe('hey');
    expect(vk.closed).toBe(1);
    // Only partials (the casino never goes quiet enough to end the phrase): time's up → the partial.
    const b = L.listen(['hey', 'cheers'], 8, { quiet: true });
    await vi.advanceTimersByTimeAsync(10);
    vk.emit('partialresult', { result: { partial: 'cheers' } });
    await vi.advanceTimersByTimeAsync(8000);
    expect(vk.finals).toBe(1);
    await vi.advanceTimersByTimeAsync(LISTEN.finalWait * 1000 + 10);
    expect(await b).toBe('cheers');
    // Only [unk] (talk that isn't for anyone): nothing.
    const c = L.listen(['hey'], 8, { quiet: true });
    await vi.advanceTimersByTimeAsync(10);
    vk.emit('partialresult', { result: { partial: '[unk] [unk]' } });
    vk.emit('result', { result: { text: '[unk] [unk]' } });
    await vi.advanceTimersByTimeAsync(8000 + LISTEN.finalWait * 1000 + 10);
    expect(await c).toBe('');
  });

  it('Vosk: a grammar the recognizer refuses → it listens freely (now, and from then on)', async () => {
    const opened: (string | null)[] = [];
    const vk = fakeVosk();
    const L = new Listener({
      browserApi: () => null,
      userAgent: QUEST,
      openVosk: async (g) => {
        opened.push(g);
        return g ? 'grammar' : vk.open(null);
      },
    });
    void L.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(10);
    expect(opened).toEqual([voskGrammar(['hey']), null]);
    L.stop();
    void L.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(10);
    expect(opened.at(-1)).toBeNull();
    // A recognizer error before anything was heard: free from the next listen.
    const vk2 = fakeVosk();
    const L2 = new Listener({ browserApi: () => null, userAgent: QUEST, openVosk: vk2.open });
    const a = L2.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(10);
    vk2.emit('error', { error: 'bad grammar' });
    expect(await a).toBe('');
    void L2.listen(['hey'], 8);
    await vi.advanceTimersByTimeAsync(10);
    expect(vk2.opened).toEqual([voskGrammar(['hey']), null]);
  });

  it('Vosk without its model: null (the caller backs off); Web Speech still tried where it exists', async () => {
    const L = new Listener({ browserApi: () => null, userAgent: QUEST, openVosk: async () => 'model' });
    expect(await L.listen(['hey'], 8)).toBeNull();
    expect(L.nextEngine(true)).toBe('none');
    const sp = fakeSpeech((r) => setTimeout(() => (r.onstart?.(), r.onresult?.({ results: [[{ transcript: 'hello' }]] })), 100));
    const L2 = new Listener({ browserApi: () => sp.Api, userAgent: QUEST, immersive: () => true, openVosk: async () => 'model' });
    const a = L2.listen(['hello'], 8, { quiet: true });
    await vi.advanceTimersByTimeAsync(200);
    expect(await a).toBe('hello');
  });

  it('stopped while the model is still loading: gives up quietly (never listens to nobody)', async () => {
    let release: (s: VoskSession) => void = () => {};
    let closed = 0;
    const L = new Listener({ browserApi: () => null, userAgent: QUEST, openVosk: () => new Promise((r) => (release = r)) });
    const a = L.listen(['hey'], 8, { quiet: true });
    expect(L.state).toBe('loading');
    L.stop();
    release({ rec: { on() {}, retrieveFinalResult() {}, remove() {} }, close: () => closed++ });
    expect(await a).toBe('');
    expect(closed).toBe(1);
    expect(L.state).toBe('idle');
  });
});
