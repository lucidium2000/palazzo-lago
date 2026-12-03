import { describe, expect, it } from 'vitest';
import { cleanTranscript, Hearing, HEADSET_BUDGET_MS, pickWhisper, Resampler, stepDown, Vad, VAD, type WhisperBackend, type WhisperChoice } from '../src/client/hearing';
import { chooseEngine, Listener, type MicTap, type WhisperLike } from '../src/client/listen';

const RATE = 16000;
/** Silence (a little noise), a voice-like burst (a 180 Hz buzz with a wobble), silence. */
function clip(pre: number, speech: number, post: number, level = 0.2, noise = 0.002): Float32Array {
  const n = Math.round((pre + speech + post) * RATE);
  const a = new Float32Array(n);
  let s = 7;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const t = i / RATE;
    const on = t >= pre && t < pre + speech;
    a[i] = ((s / 0x7fffffff) * 2 - 1) * noise + (on ? level * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t)) : 0);
  }
  return a;
}

describe('voice activity (hearing.ts Vad)', () => {
  it('cuts one utterance out of silence, with a little before and after', () => {
    const v = new Vad();
    const ev = [];
    const a = clip(1, 1.2, 1.5);
    for (let i = 0; i < a.length; i += 4096) ev.push(...v.push(a.subarray(i, i + 4096)));
    expect(ev.map((e) => e.type)).toEqual(['start', 'end']);
    const end = ev[1] as Extract<(typeof ev)[number], { type: 'end' }>;
    const secs = end.audio.length / RATE;
    expect(secs).toBeGreaterThan(1.2);
    expect(secs).toBeLessThan(1.2 + VAD.preroll + VAD.tail + 0.15);
    expect(end.speech).toBeGreaterThan(1.0);
  });

  it('ignores steady noise however loud (the floor follows the room) and short clicks', () => {
    const v = new Vad();
    const noisy = clip(4, 0, 0, 0, 0.05);
    expect(v.push(noisy).filter((e) => e.type === 'end')).toEqual([]);
    const click = clip(0.5, 0.1, 1);
    expect(new Vad().push(click).filter((e) => e.type === 'end')).toEqual([]);
  });

  it('hears speech over a noisy room', () => {
    const v = new Vad();
    v.push(clip(3, 0, 0, 0, 0.02));
    const ev = v.push(clip(0, 1, 1, 0.3, 0.02));
    expect(ev.some((e) => e.type === 'end')).toBe(true);
  });

  it('flushes what was said when time runs out mid-sentence', () => {
    const v = new Vad();
    v.push(clip(0.5, 0.8, 0));
    expect(v.speaking).toBe(true);
    expect(v.flush()!.length / RATE).toBeGreaterThan(0.8);
  });
});

describe('resampling to 16 kHz', () => {
  it('48 kHz in chunks: the right length and the tone kept', () => {
    const r = new Resampler(48000);
    const n = 48000;
    const x = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
    let out: number[] = [];
    for (let i = 0; i < n; i += 4096) out = out.concat([...r.push(x.subarray(i, i + 4096))]);
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(2);
    // Zero crossings: ~880 a second.
    let z = 0;
    for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 !== out[i] < 0) z++;
    expect(Math.abs(z - 880)).toBeLessThan(10);
  });
});

describe("Whisper's inventions", () => {
  it('drops the usual ones on a short noise, keeps real speech', () => {
    expect(cleanTranscript(' Thank you.', 0.4)).toBe('');
    expect(cleanTranscript('[Music]', 2)).toBe('');
    expect(cleanTranscript('Thanks for watching!', 3)).toBe('');
    expect(cleanTranscript('Thank you.', 1.2)).toBe('Thank you.');
    expect(cleanTranscript(" Where's the bar? (laughs)", 1.5)).toBe("Where's the bar?");
  });
});

describe('which model (pickWhisper)', () => {
  it('desktop base.en, headsets tiny.en, WebGPU where there is one, low-memory phones none', () => {
    const d = pickWhisper({ tier: 'desktop', webgpu: true }) as WhisperChoice;
    expect(d.model).toBe('Xenova/whisper-base.en');
    expect(d.device).toBe('webgpu');
    const q = pickWhisper({ tier: 'quest3', webgpu: false }) as WhisperChoice;
    expect(q.model).toBe('Xenova/whisper-tiny.en');
    expect(q.dtype).toBe('q8');
    expect(q.budgetMs).toBe(HEADSET_BUDGET_MS);
    expect((pickWhisper({ tier: 'quest3', webgpu: true, standalone: true }) as WhisperChoice).model).toBe('Xenova/whisper-tiny.en');
    expect('skip' in pickWhisper({ tier: 'mobile', webgpu: false, deviceMemory: 2 })).toBe(true);
    expect((pickWhisper({ tier: 'mobile', webgpu: false, deviceMemory: 8 }) as WhisperChoice).model).toBe('Xenova/whisper-tiny.en');
    expect(stepDown(d)!.model).toBe('Xenova/whisper-tiny.en');
    expect(stepDown(q)).toBeNull();
  });
});

/** A fake Whisper: each transcription takes `ms` (fake time: performance.now advances). */
function fakeBackend(ms: Record<string, number>, fail: Partial<Record<string, boolean>> = {}, text = 'where is the bar'): () => Promise<WhisperBackend> {
  return async () => {
    let model = '';
    return {
      load: async (c) => {
        if (fail[`${c.model}:${c.device}`]) throw new Error('no');
        model = c.model;
      },
      transcribe: async () => {
        const end = performance.now() + (ms[model] ?? 10);
        while (performance.now() < end) {
          /* busy: the time it takes */
        }
        return text;
      },
      dispose: () => {},
    };
  };
}

describe('the engine (Hearing): bench, step down, hand back', () => {
  const desk = pickWhisper({ tier: 'desktop', webgpu: false }) as WhisperChoice;
  it('fast enough: ready', async () => {
    const h = new Hearing(fakeBackend({ 'Xenova/whisper-base.en': 5 }));
    expect(await h.start(desk)).toBe(true);
    expect(h.choice!.model).toBe('Xenova/whisper-base.en');
    expect((await h.transcribe(new Float32Array(16000), 1))!.text).toBe('where is the bar');
  });
  it('base too slow: tiny; tiny too slow too: back to the offline recognizer', async () => {
    const h = new Hearing(fakeBackend({ 'Xenova/whisper-base.en': desk.budgetMs + 60, 'Xenova/whisper-tiny.en': 5 }));
    expect(await h.start(desk)).toBe(true);
    expect(h.choice!.model).toBe('Xenova/whisper-tiny.en');
    const h2 = new Hearing(fakeBackend({ 'Xenova/whisper-base.en': desk.budgetMs + 60, 'Xenova/whisper-tiny.en': desk.budgetMs + 60 }));
    expect(await h2.start(desk)).toBe(false);
    expect(h2.state).toBe('slow');
  });
  it("WebGPU won't load it: the same model on WebAssembly", async () => {
    const gpu = pickWhisper({ tier: 'quest3', webgpu: true }) as WhisperChoice;
    const h = new Hearing(fakeBackend({}, { 'Xenova/whisper-tiny.en:webgpu': true }));
    expect(await h.start(gpu)).toBe(true);
    expect(h.choice!.device).toBe('wasm');
  });
  it('three slow utterances in a row on the smallest model: hands back', async () => {
    const q = pickWhisper({ tier: 'quest3', webgpu: false }) as WhisperChoice;
    const h = new Hearing(fakeBackend({ 'Xenova/whisper-tiny.en': 5 }));
    await h.start(q);
    for (let i = 0; i < 3; i++) h.record(q.budgetMs * 2);
    expect(h.ready).toBe(false);
    expect(h.state).toBe('slow');
  });
  it('a phone without the memory: skipped', async () => {
    const h = new Hearing(fakeBackend({}));
    expect(await h.start(pickWhisper({ tier: 'mobile', webgpu: false, deviceMemory: 2 }))).toBe(false);
    expect(h.state).toBe('skipped');
  });
});

describe('the listener with Whisper (listen.ts)', () => {
  const QUEST = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0 Chrome/126.0 VR Safari/537.36';
  it('Whisper, when ready, wherever Vosk would listen; Web Speech keeps the desktop', () => {
    const base = { hasBrowser: false, browserFailed: false, voskFailed: false, immersive: false, quiet: true, ua: QUEST };
    expect(chooseEngine({ ...base, whisper: true })).toBe('whisper');
    expect(chooseEngine({ ...base, whisper: false })).toBe('vosk');
    expect(chooseEngine({ ...base, hasBrowser: true, ua: 'Windows Chrome', quiet: false, whisper: true })).toBe('browser');
    expect(chooseEngine({ ...base, hasBrowser: true, immersive: true, ua: 'Windows Chrome', whisper: true })).toBe('whisper');
    expect(chooseEngine({ ...base, voskFailed: true, whisper: true })).toBe('whisper');
  });

  /** A listener on a headset with a fake mic that plays `audio` (48 kHz) in 4096-sample chunks. */
  function rig(audio: Float32Array, w: WhisperLike, vosk = false) {
    const opened: string[] = [];
    const l = new Listener({
      browserApi: () => null,
      immersive: () => true,
      userAgent: QUEST,
      openVosk: async () => {
        opened.push('vosk');
        if (!vosk) return 'model';
        const handlers: Record<string, (m: { result?: { text?: string } }) => void> = {};
        setTimeout(() => handlers.result?.({ result: { text: 'vosk heard this' } }), 20);
        return { rec: { on: (ev: string, cb: never) => (handlers[ev] = cb), retrieveFinalResult: () => {}, remove: () => {} }, close: () => {} };
      },
      openTap: async (cb) => {
        opened.push('tap');
        let i = 0;
        const t = setInterval(() => {
          if (i >= audio.length) return clearInterval(t);
          cb(audio.subarray(i, i + 4096));
          i += 4096;
        }, 1);
        return { rate: 48000, close: () => clearInterval(t) } as MicTap;
      },
    });
    l.setWhisper(w);
    return { l, opened };
  }
  const at48k = (a16: Float32Array) => {
    const out = new Float32Array(a16.length * 3);
    for (let i = 0; i < out.length; i++) out[i] = a16[Math.floor(i / 3)];
    return out;
  };

  it('listens through the VAD, transcribes the utterance, prepares its meaning, then answers', async () => {
    const got: number[] = [];
    const w: WhisperLike = {
      ready: true,
      transcribe: async (a) => {
        got.push(a.length / 16000);
        return { text: 'where is the bar', ms: 120 };
      },
    };
    const { l, opened } = rig(at48k(clip(0.5, 1, 1)), w);
    const prepared: string[] = [];
    l.beforeResolve = async (t) => prepared.push(t);
    const heard = await l.listen(['bar'], 5, { free: true, quiet: true });
    expect(heard).toBe('where is the bar');
    expect(opened).toEqual(['tap']);
    expect(got[0]).toBeGreaterThan(1);
    expect(prepared).toEqual(['where is the bar']);
    expect(l.lastWhisper!.latencyMs).toBeGreaterThanOrEqual(VAD.hangover * 1000);
    expect(l.using).toBe('whisper');
  });

  it("nobody talks: '' when time's up (and Whisper never runs)", async () => {
    let calls = 0;
    const w: WhisperLike = { ready: true, transcribe: async () => (calls++, { text: 'x', ms: 1 }) };
    const { l } = rig(at48k(clip(2, 0, 0)), w);
    expect(await l.listen([], 0.3, { free: true })).toBe('');
    expect(calls).toBe(0);
  });

  it('Whisper drops out mid-listen: Vosk takes the listen', async () => {
    const w: WhisperLike = { ready: true, transcribe: async () => null };
    const { l, opened } = rig(at48k(clip(0.5, 1, 1)), w, true);
    expect(await l.listen([], 5, { free: true })).toBe('vosk heard this');
    expect(opened).toEqual(['tap', 'vosk']);
  });
});
