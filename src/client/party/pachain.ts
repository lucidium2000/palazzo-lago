/**
 * The stage PA's vocal chain, one per voice on the mic (yours, a friend's): a
 * big, warm, obviously-on-the-mic sound, outdoors.
 *
 *   in → high-pass 75 Hz → boom (low shelf +5 dB at 130 Hz) → mud cut (-2.5 dB at 380 Hz)
 *      → compressor (4:1 from -28 dB) → make-up → presence (+4.5 dB at 3.4 kHz) → air (+2 dB shelf at 9 kHz)
 *      ├─ dry ───────────────────────────────────────────────────────────────────────┐
 *      ├─ send → stage reverb (generated impulse: 25 ms pre-delay, early reflections, ~1.5 s tail) ┤
 *      └─ slapback off the buildings: 135 ms, low feedback, band-limited ─────────────┴→ limiter (-2 dB, 20:1) → level → out
 *
 * One convolver per voice (four at most: you and three friends), a short IR:
 * cheap enough for the Quest. The limiter keeps the hottest shout under 0 dBFS.
 *
 * Your own chain (`self`) has a quieter slapback: a ~135 ms echo of your own
 * voice in your ears is the delay that trips speech up (friends hear the full
 * one from theirs).
 *
 * `vad` taps the signal after the high-pass (what the voice-activity detector
 * and the ducking listen to, before any gain); `meter` taps the end of the chain.
 */

/** The chain's settings (tests read them; so does the README's sound section). */
export const PA_VOICE = {
  hpf: 75,
  boom: { freq: 130, gain: 5 },
  mud: { freq: 380, gain: -2.5, q: 1.1 },
  comp: { threshold: -28, ratio: 4, knee: 8, attack: 0.005, release: 0.16 },
  makeup: 2.6,
  presence: { freq: 3400, gain: 4.5, q: 0.9 },
  air: { freq: 9000, gain: 2 },
  reverb: { send: 0.42, rt60: 1.5, pre: 0.025 },
  slap: { time: 0.135, feedback: 0.22, level: 0.3, self: 0.1, lo: 250, hi: 2800 },
  limiter: { threshold: -2, ratio: 20 },
};

/**
 * The pool's speakers (the DJ booth's stacks for the decks, the line arrays at
 * her stage for her set and the stage mic): each one's level, and how it carries. Inverse distance from 6 m (full level
 * anywhere on the dance floor and in front of the stage), halving every
 * doubling past that, so the pool bar ~20 m off hears it ~10 dB down: a real
 * pool party, loud on the floor and still there across the deck. (Measured at
 * the listener with the house record: ~-15 dBFS RMS on the dance floor, peaks
 * under -3 dBFS; see README.)
 */
export const STACKS = { vol: 0.45, ref: 6, rolloff: 1, max: 200 };
/** The stage PA's voices at the stacks: a voice sits clearly over the music (it's ducked ~6 dB under you too). */
export const PA_VOL = STACKS.vol * 2;

export interface PaChain {
  readonly input: GainNode;
  /** The end of the chain (its gain is this voice's level on the PA). */
  readonly output: GainNode;
  readonly vad: AnalyserNode;
  readonly meter: AnalyserNode;
  dispose(): void;
}

const impulses = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/**
 * An outdoor stage's impulse response: `pre` seconds of silence (the sound
 * getting out to the first surfaces), a handful of early reflections (the
 * stage floor, the back wall, the truss, the cabanas: different in each ear),
 * then a dense noise tail decaying to -60 dB in `rt60` s, getting darker as
 * it decays (a one-pole low-pass closing over it), as air and distance soak up
 * the highs. Deterministic (seeded), shared per audio context.
 */
export function stageImpulse(ctx: BaseAudioContext, rt60: number = PA_VOICE.reverb.rt60, pre: number = PA_VOICE.reverb.pre): AudioBuffer {
  const key = `${rt60}/${pre}`;
  let per = impulses.get(ctx);
  const cached = per?.get(key);
  if (cached) return cached;
  const sr = ctx.sampleRate;
  const p = Math.round(sr * pre);
  const n = p + Math.round(sr * rt60);
  const buf = ctx.createBuffer(2, n, sr);
  // Early reflections (ms after the pre-delay, level): left and right a little different.
  const early = [
    [
      [3, 0.55],
      [11, 0.38],
      [19, -0.3],
      [31, 0.24],
      [47, 0.17],
    ],
    [
      [5, 0.5],
      [13, -0.36],
      [23, 0.28],
      [37, 0.22],
      [53, 0.15],
    ],
  ];
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let seed = 0x9e3779b9 ^ (ch * 0x85ebca6b);
    let lp = 0;
    for (let i = p; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      const t = (i - p) / sr;
      // Brightness: the low-pass closes from ~10 kHz to ~1.5 kHz over the tail.
      const fc = 10000 * Math.pow(1500 / 10000, Math.min(1, t / rt60));
      const a = 1 - Math.exp((-2 * Math.PI * fc) / sr);
      lp += (noise - lp) * a;
      // The tail builds up over the first ~20 ms (after the early reflections start), then decays.
      const env = Math.pow(10, (-3 * t) / rt60) * Math.min(1, t / 0.02) * 0.55;
      d[i] = lp * env;
    }
    for (const [ms, g] of early[ch]) {
      const i = p + Math.round((ms / 1000) * sr);
      if (i < n) d[i] += g;
    }
  }
  if (!per) impulses.set(ctx, (per = new Map()));
  per.set(key, buf);
  return buf;
}

export interface PaChainOptions {
  /** Your own voice (the slapback quieter in your ears). */
  self?: boolean;
}

export function buildPaChain(ctx: BaseAudioContext, opts: PaChainOptions = {}): PaChain {
  const V = PA_VOICE;
  const nodes: AudioNode[] = [];
  const add = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const biquad = (type: BiquadFilterType, freq: number, gain = 0, q = 0.707) => {
    const f = add(ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = freq;
    f.gain.value = gain;
    f.Q.value = q;
    return f;
  };
  const gain = (g: number) => {
    const n = add(ctx.createGain());
    n.gain.value = g;
    return n;
  };
  const input = gain(1);
  const hpf = biquad('highpass', V.hpf);
  const boom = biquad('lowshelf', V.boom.freq, V.boom.gain);
  const mud = biquad('peaking', V.mud.freq, V.mud.gain, V.mud.q);
  const comp = add(ctx.createDynamicsCompressor());
  comp.threshold.value = V.comp.threshold;
  comp.knee.value = V.comp.knee;
  comp.ratio.value = V.comp.ratio;
  comp.attack.value = V.comp.attack;
  comp.release.value = V.comp.release;
  const makeup = gain(V.makeup);
  const presence = biquad('peaking', V.presence.freq, V.presence.gain, V.presence.q);
  const air = biquad('highshelf', V.air.freq, V.air.gain);
  const sum = gain(1);
  const dry = gain(1);
  const send = gain(V.reverb.send);
  const verb = add(ctx.createConvolver());
  verb.buffer = stageImpulse(ctx);
  const delay = add(ctx.createDelay(0.5));
  delay.delayTime.value = V.slap.time;
  const slapLo = biquad('highpass', V.slap.lo);
  const slapHi = biquad('lowpass', V.slap.hi);
  const fb = gain(V.slap.feedback);
  const slap = gain(opts.self ? V.slap.self : V.slap.level);
  const limiter = add(ctx.createDynamicsCompressor());
  limiter.threshold.value = V.limiter.threshold;
  limiter.knee.value = 0;
  limiter.ratio.value = V.limiter.ratio;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;
  const output = gain(1);
  const vad = add(ctx.createAnalyser());
  vad.fftSize = 1024;
  const meter = add(ctx.createAnalyser());
  meter.fftSize = 1024;

  input.connect(hpf);
  hpf.connect(vad);
  hpf.connect(boom);
  boom.connect(mud);
  mud.connect(comp);
  comp.connect(makeup);
  makeup.connect(presence);
  presence.connect(air);
  air.connect(dry);
  dry.connect(sum);
  air.connect(send);
  send.connect(verb);
  verb.connect(sum);
  air.connect(delay);
  delay.connect(slapLo);
  slapLo.connect(slapHi);
  slapHi.connect(fb);
  fb.connect(delay);
  slapHi.connect(slap);
  slap.connect(sum);
  sum.connect(limiter);
  limiter.connect(output);
  output.connect(meter);

  return {
    input,
    output,
    vad,
    meter,
    dispose() {
      for (const n of nodes) n.disconnect();
    },
  };
}
