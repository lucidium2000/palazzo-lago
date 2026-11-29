import { describe, expect, it } from 'vitest';
import { PA_VOICE, PA_VOL, STACKS, buildPaChain, stageImpulse } from '../src/client/party/pachain';

/** A stand-in audio context: nodes that remember their settings and what they're wired to. */
class Param {
  constructor(public value = 0) {}
}
class Node {
  out: Node[] = [];
  disconnected = false;
  constructor(public kind: string) {}
  connect(n: Node) {
    this.out.push(n);
    return n;
  }
  disconnect() {
    this.out = [];
    this.disconnected = true;
  }
}
class Gain extends Node {
  gain = new Param(1);
}
class Biquad extends Node {
  type = 'lowpass';
  frequency = new Param(350);
  gain = new Param(0);
  Q = new Param(1);
}
class Comp extends Node {
  threshold = new Param(-24);
  knee = new Param(30);
  ratio = new Param(12);
  attack = new Param(0.003);
  release = new Param(0.25);
}
class Delay extends Node {
  delayTime = new Param(0);
}
class Conv extends Node {
  buffer: FakeBuffer | null = null;
}
class Analyser extends Node {
  fftSize = 2048;
}
class FakeBuffer {
  data: Float32Array[];
  constructor(
    public numberOfChannels: number,
    public length: number,
    public sampleRate: number,
  ) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(c: number) {
    return this.data[c];
  }
}
class Ctx {
  sampleRate = 48000;
  made: Node[] = [];
  private mk<T extends Node>(n: T): T {
    this.made.push(n);
    return n;
  }
  createGain() {
    return this.mk(new Gain('gain'));
  }
  createBiquadFilter() {
    return this.mk(new Biquad('biquad'));
  }
  createDynamicsCompressor() {
    return this.mk(new Comp('comp'));
  }
  createDelay() {
    return this.mk(new Delay('delay'));
  }
  createConvolver() {
    return this.mk(new Conv('conv'));
  }
  createAnalyser() {
    return this.mk(new Analyser('analyser'));
  }
  createBuffer(ch: number, len: number, sr: number) {
    return new FakeBuffer(ch, len, sr);
  }
}

const build = (self = false) => {
  const ctx = new Ctx();
  const chain = buildPaChain(ctx as unknown as BaseAudioContext, { self }) as unknown as { input: Node; output: Node; vad: Node; meter: Node; dispose(): void };
  return { ctx, chain };
};

/** Every path from `a` to `b` (as node lists), not following a node twice (feedback loops). */
function paths(a: Node, b: Node, seen: Node[] = []): Node[][] {
  if (a === b) return [[...seen, a]];
  if (seen.includes(a)) return [];
  return a.out.flatMap((n) => paths(n, b, [...seen, a]));
}

describe('the stage PA vocal chain', () => {
  it('boom, compression, presence, then three ways to the limiter: dry, the stage reverb and the slapback', () => {
    const { ctx, chain } = build();
    const ps = paths(chain.input, chain.output);
    expect(ps.length).toBe(3);
    for (const p of ps) {
      // In order: high-pass, low shelf (the boom), the mud cut, the compressor, ..., the limiter last.
      const bq = p.filter((n): n is Biquad => n instanceof Biquad);
      expect(bq[0].type).toBe('highpass');
      expect(bq[0].frequency.value).toBeLessThan(100);
      expect(bq[1].type).toBe('lowshelf');
      expect(bq[1].frequency.value).toBeGreaterThanOrEqual(100);
      expect(bq[1].frequency.value).toBeLessThanOrEqual(150);
      expect(bq[1].gain.value).toBeGreaterThan(3);
      const comps = p.filter((n): n is Comp => n instanceof Comp);
      expect(comps.length).toBe(2);
      expect(comps[0].ratio.value).toBeGreaterThanOrEqual(3);
      expect(p.indexOf(comps[0])).toBeGreaterThan(p.indexOf(bq[1]));
      // Presence after the compressor.
      const pres = bq.find((f) => f.type === 'peaking' && f.frequency.value > 2000)!;
      expect(pres.gain.value).toBeGreaterThan(2);
      expect(p.indexOf(pres)).toBeGreaterThan(p.indexOf(comps[0]));
      // The limiter: the last thing before the level, never clipping.
      const lim = comps[1];
      expect(p[p.length - 2]).toBe(lim);
      expect(lim.threshold.value).toBeLessThan(0);
      expect(lim.ratio.value).toBeGreaterThanOrEqual(15);
    }
    // One path through a convolver (the reverb), one through the delay (the slapback), one dry.
    const conv = ps.filter((p) => p.some((n) => n instanceof Conv));
    const slap = ps.filter((p) => p.some((n) => n instanceof Delay));
    expect(conv.length).toBe(1);
    expect(slap.length).toBe(1);
    expect(ctx.made.filter((n) => n instanceof Conv).length).toBe(1);
  });

  it('the slapback comes back off the buildings once and dies away (stable feedback)', () => {
    const { ctx } = build();
    const d = ctx.made.find((n): n is Delay => n instanceof Delay)!;
    expect(d.delayTime.value).toBeGreaterThan(0.08);
    expect(d.delayTime.value).toBeLessThan(0.2);
    // The loop back into the delay: its gain well under 1.
    const loop = paths(d.out[0], d).filter((p) => p.length > 1)[0];
    expect(loop).toBeTruthy();
    const g = loop.filter((n): n is Gain => n instanceof Gain).reduce((a, n) => a * n.gain.value, 1);
    expect(g).toBeLessThan(0.4);
    // No reverb in the loop.
    expect(loop.some((n) => n instanceof Conv)).toBe(false);
  });

  it('your own voice comes back to you with a quieter slapback', () => {
    const slapLevel = (self: boolean) => {
      const { ctx, chain } = build(self);
      const p = paths(chain.input, chain.output).find((q) => q.some((n) => n instanceof Delay))!;
      void ctx;
      const after = p.slice(p.findIndex((n) => n instanceof Delay));
      return after.filter((n): n is Gain => n instanceof Gain && n !== chain.output).reduce((a, n) => a * n.gain.value, 1);
    };
    expect(slapLevel(true)).toBeLessThan(slapLevel(false) * 0.5);
  });

  it('meters before any gain (voice activity) and at the end', () => {
    const { chain } = build();
    const hpf = chain.input.out[0] as Biquad;
    expect(hpf.type).toBe('highpass');
    expect(hpf.out).toContain(chain.vad);
    expect(chain.output.out).toContain(chain.meter);
  });

  it('is louder on the PA than before, and torn down cleanly', () => {
    expect(PA_VOL).toBeGreaterThan(STACKS.vol * 1.6);
    expect(PA_VOICE.makeup).toBeGreaterThan(1.8);
    const { ctx, chain } = build();
    chain.dispose();
    expect(ctx.made.every((n) => n.disconnected)).toBe(true);
  });
});

describe('the stage reverb impulse', () => {
  const ir = () => stageImpulse(new Ctx() as unknown as BaseAudioContext) as unknown as FakeBuffer;
  it('an outdoor stage: a pre-delay, then a tail of about 1.5 s', () => {
    const b = ir();
    const sr = b.sampleRate;
    expect(b.numberOfChannels).toBe(2);
    expect(b.length / sr).toBeGreaterThan(1.2);
    expect(b.length / sr).toBeLessThan(1.9);
    const pre = Math.round(PA_VOICE.reverb.pre * sr);
    expect(PA_VOICE.reverb.pre).toBeGreaterThanOrEqual(0.015);
    for (const d of b.data) {
      // Silent through the pre-delay.
      expect(d.slice(0, pre).every((v) => v === 0)).toBe(true);
      // Decays: the last 100 ms some 40+ dB under the first 100 ms of the tail.
      const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
      const head = rms(d.slice(pre, pre + sr / 10)),
        tail = rms(d.slice(b.length - sr / 10));
      expect(20 * Math.log10(tail / head)).toBeLessThan(-40);
    }
    // The two ears differ (a wide, outdoor sound).
    expect(b.data[0].some((v, i) => v !== b.data[1][i])).toBe(true);
  });

  it('is made once per context', () => {
    const ctx = new Ctx() as unknown as BaseAudioContext;
    expect(stageImpulse(ctx)).toBe(stageImpulse(ctx));
  });
});
