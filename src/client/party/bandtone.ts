/**
 * The band's instruments' sounds, synthesized (pure: no WebAudio; rendered
 * once, a piece a frame, when you come near the stage; tests/bandplay.test.ts):
 *
 * - The drum kit: a kick (a sine falling from 120 to 45 Hz and a beater's
 *   click), a snare (a short tone and its rattling wires, and a rimshot's
 *   crack), three toms, a closed and an open hi-hat and a crash and a ride
 *   (an 808's six detuned squares through a high-pass, with noise, the ride
 *   with a bell). How hard each is hit is the voice's gain and low-pass
 *   (bandsynth.ts), so one buffer each.
 * - The guitar: plucked strings (Karplus–Strong, with a pick position's comb
 *   and a slight damping), a buffer per note, made as notes are first needed.
 * - The keys: an electric piano (two-operator FM, a bell-ish attack fading to
 *   a round tone), one every three semitones, pitched in between.
 *
 * And the voice pool every instrument shares the shape of: a fixed number of
 * voices, a new note taking a free one, else the oldest.
 */

export const BAND_RATE = 32000;

/** A small deterministic noise source (no Math.random: the same sound every time). */
function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return (s / 4294967296) * 2 - 1;
  };
}

export type DrumSound = 'kick' | 'snare' | 'rim' | 'tom1' | 'tom2' | 'floor' | 'hatClosed' | 'hatOpen' | 'crash' | 'ride';
export const DRUM_SOUNDS: readonly DrumSound[] = ['kick', 'snare', 'rim', 'tom1', 'tom2', 'floor', 'hatClosed', 'hatOpen', 'crash', 'ride'];

const LEN: Record<DrumSound, number> = { kick: 0.55, snare: 0.42, rim: 0.3, tom1: 0.6, tom2: 0.7, floor: 0.85, hatClosed: 0.12, hatOpen: 0.9, crash: 2.4, ride: 2.6 };

/** The 808's metal: six square waves at these (inharmonic) frequencies. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];

function metal(out: Float32Array, rate: number, scale: number, decay: number, amp: number, hp: number, seed: number, noiseAmt: number) {
  const n = noise(seed);
  let prevIn = 0,
    prevOut = 0,
    prev2In = 0,
    prev2Out = 0;
  const a = Math.exp((-2 * Math.PI * hp) / rate);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let s = 0;
    for (const f of METAL) s += Math.sin(2 * Math.PI * f * scale * t) > 0 ? 1 : -1;
    s = s / 6 + n() * noiseAmt;
    // Two one-pole high-passes: the cymbal's sizzle, not its thud.
    const y1 = a * (prevOut + s - prevIn);
    prevIn = s;
    prevOut = y1;
    const y2 = a * (prev2Out + y1 - prev2In);
    prev2In = y1;
    prev2Out = y2;
    const env = Math.exp(-t / decay) * (t < 0.002 ? t / 0.002 : 1);
    out[i] += y2 * env * amp;
  }
}

function tom(out: Float32Array, rate: number, f0: number, f1: number, decay: number, seed: number) {
  const n = noise(seed);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const f = f1 + (f0 - f1) * Math.exp(-t / 0.06);
    ph += (2 * Math.PI * f) / rate;
    const env = Math.exp(-t / decay);
    out[i] = 0.85 * Math.sin(ph) * env + 0.3 * Math.sin(ph * 1.5) * Math.exp(-t / (decay * 0.4)) + n() * 0.25 * Math.exp(-t / 0.02);
  }
}

/** One drum sound at `rate` (mono, peak about 1). */
export function renderDrum(kind: DrumSound, rate = BAND_RATE): Float32Array {
  const out = new Float32Array(Math.ceil(LEN[kind] * rate));
  const n = noise(7 + DRUM_SOUNDS.indexOf(kind) * 131);
  switch (kind) {
    case 'kick': {
      let ph = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        const f = 45 + 75 * Math.exp(-t / 0.045);
        ph += (2 * Math.PI * f) / rate;
        out[i] = Math.sin(ph) * Math.exp(-t / 0.22) + n() * 0.5 * Math.exp(-t / 0.004);
      }
      break;
    }
    case 'snare':
    case 'rim': {
      let lp = 0,
        ph = 0;
      const crack = kind === 'rim';
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        ph += (2 * Math.PI * (crack ? 330 : 190) * (1 + 0.3 * Math.exp(-t / 0.01))) / rate;
        const wn = n();
        lp += 0.55 * (wn - lp);
        // The wires: bright noise; the shell: a short tone; a rimshot: louder crack, sharper.
        const wires = (wn - lp * 0.6) * Math.exp(-t / (crack ? 0.09 : 0.13));
        const shell = Math.sin(ph) * Math.exp(-t / (crack ? 0.03 : 0.05));
        const stick = crack ? Math.sin(2 * Math.PI * 1650 * t) * Math.exp(-t / 0.008) * 1.2 : 0;
        out[i] = 0.62 * wires + 0.55 * shell + stick;
      }
      break;
    }
    case 'tom1':
      tom(out, rate, 230, 165, 0.22, 11);
      break;
    case 'tom2':
      tom(out, rate, 185, 128, 0.26, 12);
      break;
    case 'floor':
      tom(out, rate, 125, 82, 0.34, 13);
      break;
    case 'hatClosed':
      metal(out, rate, 1, 0.025, 1.4, 6500, 21, 0.4);
      break;
    case 'hatOpen':
      metal(out, rate, 1, 0.3, 1.2, 6000, 22, 0.4);
      break;
    case 'crash':
      metal(out, rate, 1.18, 0.75, 1.1, 3500, 23, 0.9);
      break;
    case 'ride': {
      metal(out, rate, 0.86, 1.1, 0.55, 4200, 24, 0.35);
      // The bell's ping.
      for (let i = 0; i < out.length; i++) {
        const t = i / rate;
        out[i] += 0.35 * Math.sin(2 * Math.PI * 2350 * t) * Math.exp(-t / 0.5) + 0.2 * Math.sin(2 * Math.PI * 3720 * t) * Math.exp(-t / 0.25);
      }
      break;
    }
  }
  normalize(out, kind === 'hatClosed' ? 0.7 : 0.95);
  return out;
}

function normalize(a: Float32Array, peak: number) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  if (m > 0) for (let i = 0; i < a.length; i++) a[i] *= peak / m;
}

export const midiFreq = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A plucked string (Karplus–Strong): `secs` long at `rate`. Deterministic. */
export function renderString(midi: number, rate = BAND_RATE, secs = 1.8): Float32Array {
  const out = new Float32Array(Math.ceil(secs * rate));
  const f = midiFreq(midi);
  const N = Math.max(2, Math.round(rate / f));
  const buf = new Float32Array(N);
  const n = noise(midi * 977 + 5);
  // The pick's burst: noise, a little low-passed (a plectrum, not a click), with the pick-position comb.
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp += 0.6 * (n() - lp);
    buf[i] = lp;
  }
  const pickAt = Math.max(1, Math.round(N * 0.18));
  for (let i = N - 1; i >= pickAt; i--) buf[i] -= buf[i - pickAt] * 0.6;
  // Higher strings lose their energy faster.
  const damp = 0.996 - Math.min(0.006, (f / 2000) * 0.004);
  let idx = 0;
  for (let i = 0; i < out.length; i++) {
    const a = buf[idx],
      b = buf[(idx + 1) % N];
    const y = damp * 0.5 * (a + b);
    buf[idx] = y;
    out[i] = a;
    idx = (idx + 1) % N;
  }
  normalize(out, 0.9);
  // A short fade at the end (no click when the buffer runs out).
  const fade = Math.min(out.length, Math.round(rate * 0.05));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** The electric piano's zones: one note rendered every three semitones from C2 to C7. */
export const KEY_ZONE_LOW = 36;
export const KEY_ZONE_HIGH = 96;
export const keyZones = (): number[] => {
  const z: number[] = [];
  for (let m = KEY_ZONE_LOW; m <= KEY_ZONE_HIGH; m += 3) z.push(m);
  return z;
};
export const keyZoneOf = (midi: number) => Math.max(KEY_ZONE_LOW, Math.min(KEY_ZONE_HIGH, KEY_ZONE_LOW + Math.round((midi - KEY_ZONE_LOW) / 3) * 3));

/** An electric piano note (FM: a tine's bell over a round body), `secs` long. */
export function renderEPiano(midi: number, rate = BAND_RATE, secs = 2.2): Float32Array {
  const out = new Float32Array(Math.ceil(secs * rate));
  const f = midiFreq(midi);
  const decay = 1.6 - Math.min(1.1, (midi - 36) / 60);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const index = 1.6 * Math.exp(-t / 0.12) + 0.25;
    const mod = Math.sin(2 * Math.PI * f * t) * index;
    const body = Math.sin(2 * Math.PI * f * t + mod);
    const tine = Math.sin(2 * Math.PI * f * 7.02 * t) * 0.18 * Math.exp(-t / 0.04);
    const env = Math.exp(-t / decay) * (t < 0.003 ? t / 0.003 : 1);
    out[i] = (body + tine) * env;
  }
  normalize(out, 0.85);
  const fade = Math.min(out.length, Math.round(rate * 0.05));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** A fixed set of voices: a new note takes a free one, else the oldest. Tracks what each is playing. */
export class VoicePool {
  readonly note: Int16Array;
  readonly start: Float64Array;
  constructor(readonly max: number) {
    this.note = new Int16Array(max).fill(-1);
    this.start = new Float64Array(max);
  }
  /** The voice for a new note (the caller stops what it was playing). */
  alloc(note: number, now: number): number {
    let pick = -1,
      oldest = Infinity;
    for (let i = 0; i < this.max; i++) {
      if (this.note[i] < 0) {
        pick = i;
        break;
      }
      if (this.start[i] < oldest) {
        oldest = this.start[i];
        pick = i;
      }
    }
    this.note[pick] = note;
    this.start[pick] = now;
    return pick;
  }
  free(i: number) {
    this.note[i] = -1;
  }
  /** Voices sounding. */
  get active() {
    let n = 0;
    for (let i = 0; i < this.max; i++) if (this.note[i] >= 0) n++;
    return n;
  }
}
