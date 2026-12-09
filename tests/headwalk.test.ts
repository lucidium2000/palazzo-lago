import { describe, expect, it } from 'vitest';
import { COURSE, Course, HeadWalk, bobLevel, headWalkSpeed } from '../src/client/headwalk';

const WALK = 1.45,
  RUN = 3.0;
const TAU = Math.PI * 2;
const deg = (d: number) => (d * Math.PI) / 180;

interface Pose {
  y: number;
  x?: number;
  z?: number;
  pitch?: number;
}

/** A seeded random number in [0, 1). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Opts {
  fps?: number;
  /** Uniform jitter on every axis (m). */
  noise?: number;
  /** Fraction of frames dropped. */
  drop?: number;
  strict?: boolean;
  seed?: number;
}

/** Feed a head trace (relative to standing at 1.65 m) and record the drive over time. */
function sim(trace: (t: number) => Pose, secs: number, o: Opts = {}) {
  const fps = o.fps ?? 72;
  const r = rng(o.seed ?? 7);
  const n = () => (o.noise ? (r() * 2 - 1) * o.noise : 0);
  const hw = new HeadWalk();
  const log: { t: number; drive: number; level: number; walking: boolean }[] = [];
  for (let i = 0; i / fps <= secs; i++) {
    const t = i / fps;
    if (o.drop && i > 0 && r() < o.drop) continue;
    const p = trace(t);
    hw.update({ t: 100 + t, x: (p.x ?? 0) + n(), y: 1.65 + p.y + n(), z: (p.z ?? 0) + n(), pitch: p.pitch ?? 0 }, o.strict);
    log.push({ t, drive: hw.drive, level: hw.level, walking: hw.walking });
  }
  const at = (t: number) => log.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  const first = (f: (e: (typeof log)[number]) => boolean) => log.find(f)?.t ?? Infinity;
  const maxDrive = (from = 0, to = Infinity) => Math.max(0, ...log.filter((e) => e.t >= from && e.t <= to).map((e) => e.drive));
  const speed = (t: number) => at(t).drive * headWalkSpeed(at(t).level, WALK, RUN);
  return { hw, log, at, first, maxDrive, speed };
}

/** Walking in place: a vertical bob (p2p, m) at f steps/s, the head's natural small pitch wobble and side sway. */
const bob =
  (f: number, p2p: number, from = 0, to = Infinity, phase = 0) =>
  (t: number): Pose => {
    if (t < from || t > to) return { y: 0 };
    const w = TAU * f * (t - from) + phase;
    return { y: (p2p / 2) * Math.sin(w), pitch: deg(1.5) * Math.sin(w + 0.5), x: 0.02 * Math.sin(w / 2) };
  };

describe('walking in place: detection', () => {
  it('1.6 steps/s, 2 cm bob: walking within a second, at a walking pace', () => {
    const s = sim(bob(1.6, 0.02), 4);
    const start = s.first((e) => e.drive > 0);
    expect(start).toBeLessThan(0.95);
    // Up to speed half a second later; then a steady walk between a stroll and WALK.
    expect(s.speed(1.15)).toBeGreaterThan(0.8);
    for (const t of [2, 3, 3.9]) {
      expect(s.at(t).drive).toBe(1);
      expect(s.speed(t)).toBeGreaterThan(0.9);
      expect(s.speed(t)).toBeLessThanOrEqual(WALK + 1e-9);
    }
  });

  it('starting from rest at any phase', () => {
    for (const phase of [0, 1, 2, 3, 4, 5]) {
      const s = sim(bob(1.7, 0.025, 0.5, Infinity, phase), 3);
      expect(s.first((e) => e.drive > 0)).toBeLessThan(0.5 + 1.25);
    }
  });

  it('2.8 steps/s, 4 cm: a run; 2 steps/s: a walk; 1.3: a stroll', () => {
    const run = sim(bob(2.8, 0.04), 3);
    expect(run.first((e) => e.drive > 0)).toBeLessThan(0.7);
    expect(run.speed(2.5)).toBeGreaterThan(RUN * 0.95);
    const walk = sim(bob(2, 0.03), 3);
    expect(walk.speed(2.5)).toBeCloseTo(WALK, 1);
    const stroll = sim(bob(1.3, 0.02), 4);
    expect(stroll.speed(3.5)).toBeGreaterThan(0.5);
    expect(stroll.speed(3.5)).toBeLessThan(0.9);
  });

  it('speeding up turns a walk into a run smoothly (no jumps)', () => {
    // Chirp 1.6 -> 2.9 steps/s over 4 s.
    const s = sim((t) => {
      const f0 = 1.6,
        f1 = 2.9,
        T = 4;
      const ph = TAU * (f0 * t + (f1 - f0) * (t < T ? (t * t) / (2 * T) : t - T / 2));
      return { y: 0.015 * Math.sin(ph) };
    }, 5);
    expect(s.speed(1.5)).toBeLessThan(WALK + 0.01);
    expect(s.speed(4.9)).toBeGreaterThan(RUN * 0.9);
    for (let i = 1; i < s.log.length; i++) if (s.log[i].t > 1.5) expect(Math.abs(s.log[i].level - s.log[i - 1].level)).toBeLessThan(0.05);
  });

  it('stops within 0.4 s of the bob stopping (a slow stroll: 0.5 s), easing down quickly', () => {
    for (const [f, p2p, within] of [
      [1.6, 0.02, 0.4],
      [2.8, 0.04, 0.4],
      [2, 0.03, 0.4],
      [1.25, 0.02, 0.5],
    ]) {
      // Ends after whole cycles, back at the baseline.
      const end = Math.round(3 * f) / f;
      const s = sim(bob(f, p2p, 0, end), end + 1.5);
      expect(s.at(end - 0.05).drive).toBe(1);
      expect(s.at(end + within).drive).toBe(0);
      // Eased: never more than a small step per frame.
      for (let i = 1; i < s.log.length; i++) expect(Math.abs(s.log[i].drive - s.log[i - 1].drive)).toBeLessThan(0.35);
    }
  });

  it('also stops when the bob stops mid-swing (head held up or down)', () => {
    const f = 1.6,
      end = 3.1;
    const s = sim((t) => bob(f, 0.03)(Math.min(t, end)), end + 1.5);
    expect(s.at(end + 0.5).drive).toBe(0);
  });

  it('a short pause in a long walk slows you, and walking on carries on', () => {
    const s = sim((t) => (t > 3 && t < 4 ? { y: 0 } : bob(1.8, 0.03)(t)), 6);
    expect(s.at(2.9).drive).toBe(1);
    expect(s.at(3.6).drive).toBe(0);
    expect(s.at(5.5).drive).toBe(1);
  });
});

describe('walking in place: not walking', () => {
  const never = (trace: (t: number) => Pose, secs: number, o?: Opts) => {
    const s = sim(trace, secs, o);
    expect(s.maxDrive(), s.hw.describe()).toBe(0);
  };

  it('standing still with tracking jitter (±3 mm), at 72 and 90 Hz, with dropped frames', () => {
    never(() => ({ y: 0 }), 20, { noise: 0.003 });
    never(() => ({ y: 0 }), 20, { noise: 0.003, fps: 90, drop: 0.15, seed: 3 });
    // Gentle swaying while standing (posture), plus jitter.
    never((t) => ({ y: 0.004 * Math.sin(TAU * 0.3 * t), x: 0.03 * Math.sin(TAU * 0.2 * t) }), 20, { noise: 0.003 });
  });

  it('nodding (yes yes yes): pitch moves the eyes, not the body', () => {
    for (const [f, a] of [
      [1.5, 10],
      [2, 12],
      [2.5, 8],
      [3, 15],
    ]) {
      // Eyes ~9 cm in front of / ~10 cm above the neck pivot: a pitch moves them down and forward.
      never((t) => {
        const p = deg(a) * Math.max(0, Math.sin(TAU * f * t)) * -1;
        return { pitch: p, y: 0.09 * Math.sin(p) - 0.1 * (1 - Math.cos(p)), z: -0.09 * (1 - Math.cos(p)) + 0.1 * Math.sin(-p) };
      }, 5);
      never((t) => {
        const p = deg(a) * Math.sin(TAU * f * t);
        return { pitch: p, y: 0.09 * Math.sin(p), z: 0.1 * Math.sin(-p) * 0.5 };
      }, 5);
      // Nodding from lower in the neck (a longer lever), or a shorter one, than we assume.
      for (const lever of [0.05, 0.13, 0.16])
        never((t) => {
          const p = deg(a) * Math.sin(TAU * f * t);
          return { pitch: p, y: lever * Math.sin(p) - 0.12 * (1 - Math.cos(p)), z: 0.12 * Math.sin(-p) };
        }, 5, { noise: 0.002 });
    }
  });

  it('a single dip, or a single bounce', () => {
    never((t) => ({ y: t > 1 && t < 1.5 ? -0.03 * Math.sin((Math.PI * (t - 1)) / 0.5) : 0 }), 4);
    never((t) => ({ y: t > 1 && t < 1.6 ? -0.04 * Math.sin((TAU * (t - 1)) / 0.6) : 0 }), 4);
    // Two dips far apart.
    never((t) => ({ y: (t > 1 && t < 1.4) || (t > 3 && t < 3.4) ? -0.03 * Math.sin((Math.PI * ((t - 1) % 2)) / 0.4) : 0 }), 5);
  });

  it('sitting down and standing up (with a little bounce)', () => {
    const sit = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - 1) / 1)) - Math.min(1, Math.max(0, (t - 5) / 1.2));
      const settle = t > 2 && t < 2.8 ? 0.015 * Math.sin(TAU * 2.5 * (t - 2)) * (1 - (t - 2) / 0.8) : 0;
      return { y: -0.45 * (k * k * (3 - 2 * k)) + settle, pitch: -deg(10) * k, z: 0.15 * k };
    };
    never(sit, 8, { noise: 0.002 });
  });

  it('crouching down, staying low, standing up', () => {
    never((t) => {
      const k = Math.min(1, Math.max(0, (t - 1) / 0.6)) - Math.min(1, Math.max(0, (t - 3) / 0.6));
      return { y: -0.5 * k + (t > 1.6 && t < 3 ? 0.004 * Math.sin(TAU * 3 * t) : 0) };
    }, 5, { noise: 0.002 });
  });

  it('crouching while walking in place stops you', () => {
    const s = sim((t) => (t < 3 ? bob(1.8, 0.03)(t) : { y: -0.45 * Math.min(1, (t - 3) / 0.5) }), 5);
    expect(s.at(2.9).drive).toBe(1);
    expect(s.at(3.6).drive).toBe(0);
  });

  it('looking down at your watch (and back), a few times', () => {
    never((t) => {
      const c = t % 3;
      const k = c < 0.4 ? c / 0.4 : c < 2 ? 1 : c < 2.4 ? 1 - (c - 2) / 0.4 : 0;
      const p = -deg(40) * k;
      return { pitch: p, y: 0.09 * Math.sin(p) - 0.02 * k, z: 0.03 * k };
    }, 9, { noise: 0.002 });
  });

  it('talking: small, quick, irregular head motion', () => {
    never((t) => {
      const p = deg(3) * Math.sin(TAU * 3.1 * t) + deg(2) * Math.sin(TAU * 4.7 * t + 1) + deg(4) * Math.sin(TAU * 0.7 * t);
      return { pitch: p, y: 0.002 * Math.sin(TAU * 2.3 * t) + 0.09 * Math.sin(p) * 0.6, x: 0.01 * Math.sin(TAU * 0.9 * t) };
    }, 12, { noise: 0.002 });
  });

  it('leaning in over a table and back', () => {
    never((t) => {
      const k = Math.min(1, Math.max(0, (t - 1) / 0.8)) - Math.min(1, Math.max(0, (t - 3) / 0.8));
      return { y: -0.06 * k, z: -0.3 * k, pitch: -deg(20) * k };
    }, 5);
  });

  it('really walking around the room (the head travels): the rig already follows you', () => {
    for (const v of [0.4, 0.8, 1.2]) never((t) => ({ ...bob(1.8, 0.04)(t), z: -v * t }), 4);
    // Pacing back and forth in a small room.
    never((t) => ({ ...bob(1.8, 0.035)(t), x: 1.2 * Math.sin(TAU * 0.15 * t) }), 8);
  });

  it('walking around the room then stopping to walk in place: only the walking in place moves you', () => {
    const s = sim((t) => ({ ...bob(1.8, 0.035)(t), z: -0.8 * Math.min(t, 2) }), 5);
    expect(s.maxDrive(0, 2.2)).toBe(0);
    expect(s.at(4.5).drive).toBe(1);
  });
});

describe('walking in place: sensitive', () => {
  it('a small bob (1 cm) and a slow one (1 step/s) still walk', () => {
    const small = sim(bob(1.7, 0.01), 4);
    expect(small.maxDrive(2, 4), small.hw.describe()).toBe(1);
    expect(sim(bob(1.0, 0.02), 6).maxDrive(3, 6)).toBe(1);
  });
});

describe('walking in place: robustness', () => {
  it('±3 mm jitter, 72 and 90 Hz, dropped frames: still walks and runs', () => {
    for (const fps of [72, 90]) {
      for (const drop of [0, 0.1, 0.25]) {
        const w = sim(bob(1.6, 0.02), 4, { fps, drop, noise: 0.003, seed: fps + drop * 100 });
        expect(w.first((e) => e.drive > 0), `${fps} ${drop}`).toBeLessThan(1.5);
        expect(w.maxDrive(2.5, 4)).toBe(1);
        const r = sim(bob(2.8, 0.04), 3, { fps, drop, noise: 0.003, seed: fps + 1 });
        expect(r.speed(2.8)).toBeGreaterThan(RUN * 0.85);
      }
    }
  });

  it('a long tracking gap restarts detection', () => {
    const hw = new HeadWalk();
    let t = 0;
    for (; t < 3; t += 1 / 72) hw.update({ t, x: 0, y: 1.65 + 0.015 * Math.sin(TAU * 1.8 * t), z: 0, pitch: 0 });
    expect(hw.walking).toBe(true);
    hw.update({ t: t + 1, x: 0, y: 1.65, z: 0, pitch: 0 });
    expect(hw.walking).toBe(false);
    expect(hw.why).toBe('gap');
  });

  it('at a table (strict) it takes more steps to start', () => {
    const loose = sim(bob(1.8, 0.03), 3);
    const strict = sim(bob(1.8, 0.03), 3, { strict: true });
    expect(strict.first((e) => e.drive > 0)).toBeGreaterThan(loose.first((e) => e.drive > 0) + 0.6);
    expect(strict.at(2.9).drive).toBe(1);
  });

  it('bobLevel and headWalkSpeed', () => {
    expect(bobLevel(1.2, 0.02)).toBe(0);
    expect(bobLevel(1.9, 0.02)).toBe(0.5);
    expect(bobLevel(2.8, 0.02)).toBe(1);
    expect(bobLevel(1.9, 0.07)).toBe(1);
    expect(headWalkSpeed(0, WALK, RUN)).toBe(0.6);
    expect(headWalkSpeed(0.5, WALK, RUN)).toBe(WALK);
    expect(headWalkSpeed(1, WALK, RUN)).toBe(RUN);
  });
});

describe('walking in place: direction', () => {
  const run = (head: (t: number) => number, secs: number, moving = true) => {
    const c = new Course();
    const out: number[] = [];
    for (let t = 0; t <= secs; t += 1 / 72) out.push(c.update(1 / 72, head(t), moving));
    return { c, out, at: (t: number) => out[Math.round(t * 72)] };
  };

  it('follows your head while you stand still', () => {
    const r = run((t) => (t > 1 ? 1 : 0), 2, false);
    expect(r.at(2)).toBe(1);
  });

  it('brief glances keep your course: under 25 degrees, or bigger ones under 0.6 s', () => {
    // 20 degrees for 1.2 s.
    let r = run((t) => (t > 1 && t < 2.2 ? deg(20) : 0), 4);
    expect(Math.abs(r.at(2.2))).toBeLessThan(deg(6));
    expect(Math.abs(r.at(4))).toBeLessThan(deg(4.5));
    // 50 degrees for 0.5 s.
    r = run((t) => (t > 1 && t < 1.5 ? deg(50) : 0), 3);
    expect(Math.max(...r.out.map(Math.abs))).toBeLessThan(deg(1));
    // Looking around left and right quickly.
    r = run((t) => deg(60) * Math.sin(TAU * 1 * t), 4);
    expect(Math.max(...r.out.slice(10).map(Math.abs))).toBeLessThan(deg(25));
  });

  it('a lasting look turns your course to it, smoothly', () => {
    const r = run((t) => (t > 1 ? deg(70) : 0), 3);
    expect(r.at(1 + COURSE.dwell - 0.05)).toBe(0);
    expect(r.at(3)).toBeCloseTo(deg(70), 1);
    for (let i = 1; i < r.out.length; i++) expect(Math.abs(r.out[i] - r.out[i - 1])).toBeLessThan(deg(10));
  });

  it('wraps round ±180 degrees, and turns with the rig', () => {
    const r = run((t) => (t > 0.5 ? Math.PI - 0.1 : Math.PI - 0.1 - 0.0), 1);
    expect(r.at(1)).toBeCloseTo(Math.PI - 0.1, 3);
    const c = new Course();
    c.update(1 / 72, 3, true);
    c.turn(0.5);
    expect(c.yaw).toBeCloseTo(3.5 - Math.PI * 2, 5);
  });
});
