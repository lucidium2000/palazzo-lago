/**
 * The wordless sounds of things in people's mouths (mouthplay.ts),
 * synthesized (nothing downloaded): a muffled "mmph!" behind a hand, a spit
 * ("ptoo"), a cough fit, a swallow, a mouthful being chewed.
 *
 *  - mmph: a hum through a closed mouth (a buzzing throat through the nose's
 *    low resonance), rising in protest, then a burst of air out of the nose;
 *  - spit: the lips' pop and a short wet spray;
 *  - cough: two or three rough bursts of air from the throat, voiced a little;
 *  - swallow: the throat's low "glk" and a wet click;
 *  - chew: two seconds of soft, wet, rhythmic chewing with the odd crunch.
 *
 * Each is a few variants (mono, rendered the first time they're wanted:
 * audio.ts plays them like its other effects, pitched per person by the
 * playback rate). If recordings ever replace them, the names stay.
 */

export const MOUTH_SFX = ['mmph', 'spit', 'cough', 'swallow', 'chew'] as const;
export type MouthSfx = (typeof MOUTH_SFX)[number];

/** A seeded noise source (the same sounds every session). */
function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

/** A two-pole resonant band-pass (RBJ, constant peak gain), stateful. */
function bandpass(sr: number, f: number, q: number) {
  const w = (2 * Math.PI * f) / sr,
    al = Math.sin(w) / (2 * q),
    c = Math.cos(w);
  const a0 = 1 + al;
  const b0 = al / a0,
    b2 = -al / a0,
    a1 = (-2 * c) / a0,
    a2 = (1 - al) / a0;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  return (x: number) => {
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function lowpass1(a: number) {
  let y = 0;
  return (x: number) => (y += a * (x - y));
}

const env = (t: number, a: number, d: number) => (t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / d));
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

function normalise(d: Float32Array, peak: number) {
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  // A few ms of fade at both ends: no clicks.
  const f = Math.min(64, d.length >> 2);
  for (let i = 0; i < f; i++) {
    d[i] *= i / f;
    d[d.length - 1 - i] *= i / f;
  }
  return d;
}

function render(sr: number, secs: number, fn: (t: number) => number, peak = 0.8) {
  const n = Math.floor(secs * sr);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = fn(i / sr);
  return normalise(d, peak);
}

/** A glottal pulse train at f0(t) (0..1 phase in, a sharp-ish pulse out). */
function glottis(sr: number, seed: number) {
  const rnd = noise(seed);
  let ph = 0;
  return (f0: number) => {
    ph += (f0 * (1 + 0.015 * rnd())) / sr;
    if (ph >= 1) ph -= 1;
    return ph < 0.45 ? Math.sin((Math.PI * ph) / 0.45) ** 2 - 0.3 : -0.3;
  };
}

export function renderMouthSfx(name: MouthSfx, sr: number): Float32Array[] {
  switch (name) {
    case 'mmph':
      // "Mm-MPH!": a hum through the nose that rises in protest, cut off by a puff of air.
      return [0, 1, 2].map((k) => {
        const g = glottis(sr, 11 + k);
        const nasal = bandpass(sr, 260 + k * 20, 3),
          n2 = bandpass(sr, 1050, 4),
          air = bandpass(sr, 1400, 1.1);
        const rnd = noise(21 + k);
        const len = 0.5 + k * 0.06;
        return render(sr, len + 0.18, (t) => {
          const f0 = (125 + k * 12) * (1 + 0.35 * ramp(t, 0.05, 0.22) - 0.2 * ramp(t, 0.3, len));
          const hum = g(f0) * (ramp(t, 0, 0.04) * (0.55 + 0.45 * ramp(t, 0.06, 0.2))) * (1 - ramp(t, len - 0.1, len));
          const v = nasal(hum) * 1.0 + n2(hum) * 0.18;
          // The puff out of the nose as it's cut off (and a little all along: straining).
          const puff = air(rnd()) * (env(t - (len - 0.06), 0.01, 0.07) * 0.9 + 0.05 * ramp(t, 0.05, 0.2) * (1 - ramp(t, len - 0.1, len)));
          return v + puff;
        });
      });
    case 'spit':
      // "Ptoo": the lips part with a pop, a short wet spray, a few droplets.
      return [0, 1, 2].map((k) => {
        const rnd = noise(31 + k);
        const pop = lowpass1(0.25),
          spray = bandpass(sr, 3200 + k * 500, 0.9),
          vow = bandpass(sr, 420, 4);
        const g = glottis(sr, 41 + k);
        const drops = Array.from({ length: 6 }, (_, i) => 0.06 + i * 0.025 + Math.abs(rnd()) * 0.02);
        return render(sr, 0.42, (t) => {
          const p = pop(rnd()) * env(t, 0.001, 0.008) * 4;
          const s = spray(rnd()) * env(t - 0.012, 0.006, 0.06) * 1.6;
          // A breath of "oo" behind it.
          const o = vow(g(150 + k * 20)) * env(t - 0.01, 0.015, 0.05) * 0.5;
          let d = 0;
          for (const at of drops) d += Math.sin(2 * Math.PI * (1800 + 400 * k) * (t - at)) * env(t - at, 0.0008, 0.006) * 0.25;
          return p + s + o + d;
        });
      });
    case 'cough':
      // A coughing fit: two or three rough bursts of air from the throat, the last one weaker.
      return [0, 1].map((k) => {
        const rnd = noise(51 + k);
        const g = glottis(sr, 61 + k);
        const f1 = bandpass(sr, 560 + k * 60, 2.2),
          f2 = bandpass(sr, 1500 + k * 120, 2.5),
          rasp = bandpass(sr, 2600, 1.3);
        const hits = k ? [0, 0.3, 0.52] : [0, 0.27];
        return render(sr, (hits[hits.length - 1] ?? 0) + 0.42, (t) => {
          let v = 0;
          hits.forEach((at, i) => {
            const u = t - at;
            if (u < 0 || u > 0.38) return;
            const e = env(u, 0.006, 0.09) * (1 - 0.22 * i);
            const x = rnd() * 1.2 + g(220 - u * 160) * 0.6 * env(u, 0.01, 0.05);
            v += (f1(x) * 0.9 + f2(x) * 0.45 + rasp(rnd()) * 0.35) * e;
          });
          return v;
        });
      });
    case 'swallow':
      // A swallow: the throat's low "glk" and a wet click.
      return [0, 1, 2].map((k) => {
        const rnd = noise(71 + k);
        const lp = lowpass1(0.06),
          click = bandpass(sr, 1900 + k * 300, 5);
        return render(sr, 0.32, (t) => {
          const glk = Math.sin(2 * Math.PI * (150 - 260 * t) * t) * env(t - 0.03, 0.01, 0.05);
          const wet = lp(rnd()) * env(t, 0.02, 0.08) * 1.5;
          const c = click(rnd()) * env(t - 0.11, 0.001, 0.012) * 2.2;
          return glk + wet + c;
        });
      });
    case 'chew':
    default:
      // Two seconds of chewing: soft wet squelches in rhythm, the odd crunch, mouth closed.
      return [0, 1].map((k) => {
        const rnd = noise(81 + k);
        const lp = lowpass1(0.09),
          wet = bandpass(sr, 900 + k * 200, 1.4),
          crack = bandpass(sr, 3500, 1.2);
        const rate = 3.6 + k * 0.4;
        return render(sr, 2.0, (t) => {
          const cyc = Math.max(0, Math.sin(2 * Math.PI * rate * t)) ** 3;
          const fade = 1 - ramp(t, 1.5, 2.0);
          const squelch = (lp(rnd()) * 2.2 + wet(rnd()) * 0.5) * cyc;
          const cr = crack(rnd()) * cyc * (Math.sin(t * 17 + k) > 0.7 ? 0.6 : 0.08);
          return (squelch + cr) * fade * ramp(t, 0, 0.05);
        }, 0.6);
      });
  }
}
