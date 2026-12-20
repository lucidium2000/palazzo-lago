import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  STROKE,
  chordShape,
  downTime,
  fretAt,
  fretDist,
  groove,
  handFret,
  keysNote,
  keysVoicing,
  lookAt,
  newGroove,
  newStroke,
  newStrumHand,
  pedal,
  stroke,
  strokeHeight,
  strumAt,
  strumPlan,
  type GrooveStyle,
} from '../src/client/party/bandmotion';

/** Samples `f` every millisecond over [a, b] and returns the time of its lowest value. */
function argmin(f: (t: number) => number, a: number, b: number): number {
  let best = Infinity,
    at = a;
  for (let t = a; t <= b + 1e-9; t += 0.001) {
    const v = f(t);
    if (v < best) {
      best = v;
      at = t;
    }
  }
  return at;
}

describe('drum strokes: lift, downstroke, strike on the onset, rebound', () => {
  // Eighths at 120 BPM, a fill of sixteenths, a rest, an accent.
  const hits = Float32Array.from([1.0, 1.25, 1.5, 1.75, 2.0, 2.125, 2.25, 2.375, 2.5, 4.5, 5.0]);
  const acc = Float32Array.from([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1, 0.5]);
  const s = newStroke();
  const h = (t: number) => stroke(hits, acc, t, s).h;

  it('the tip is on the head exactly at each onset, and every strike moment is within ±30 ms of its onset', () => {
    for (let i = 0; i < hits.length; i++) {
      expect(h(hits[i])).toBeCloseTo(0, 6);
      const lo = i > 0 ? (hits[i - 1] + hits[i]) / 2 : hits[i] - 0.3;
      const hi = i + 1 < hits.length ? (hits[i] + hits[i + 1]) / 2 : hits[i] + 0.3;
      expect(Math.abs(argmin(h, lo, hi) - hits[i])).toBeLessThanOrEqual(0.03);
    }
  });

  it('is up between strikes, highest just before the downstroke, and comes down fast whatever the tempo', () => {
    for (let i = 0; i + 1 < hits.length; i++) {
      const a = hits[i],
        b = hits[i + 1];
      const mid = h((a + b) / 2);
      expect(mid).toBeGreaterThan(0.02);
      // The downstroke never takes more than ~0.11 s: 0.12 s before a strike half a second off, it's still at the top.
      const D = downTime(b - a);
      expect(D).toBeLessThanOrEqual(STROKE.downMax);
      if (b - a >= 0.4) expect(h(b - D - 0.01)).toBeGreaterThan(0.9 * strokeHeight(acc[i + 1], b - a));
      // Coming down: speed into the head is the highest just before contact.
      const vNear = stroke(hits, acc, b - 0.004, s).v;
      const vEarly = stroke(hits, acc, b - D * 0.7, s).v;
      expect(vNear).toBeGreaterThan(vEarly);
      expect(vNear).toBeGreaterThan(0.5);
    }
  });

  it('rebounds straight up after a strike (moving up right after contact)', () => {
    const v = stroke(hits, acc, 1.0 + 0.01, s).v;
    expect(v).toBeLessThan(0);
    expect(h(1.0 + 0.06)).toBeGreaterThan(0.03);
  });

  it('accents start higher; fast notes lower; a long rest hovers', () => {
    expect(strokeHeight(1, 0.5)).toBeGreaterThan(strokeHeight(0.5, 0.5));
    expect(strokeHeight(0.5, 0.125)).toBeLessThan(strokeHeight(0.5, 0.5));
    expect(strokeHeight(0, 0.5)).toBeLessThan(strokeHeight(0.5, 0.5));
    // 2.5 → 4.5: hovering in the middle of the rest.
    expect(h(3.5)).toBeCloseTo(STROKE.idle, 5);
    // The accent at 4.5 goes up higher than a plain stroke at the same gap would.
    expect(h(4.5 - downTime(2) - 0.005)).toBeGreaterThan(STROKE.normal);
    // Before any strike: hovering.
    expect(h(0.1)).toBeCloseTo(STROKE.idle, 5);
  });

  it('travels to the next drum while up, arriving before the downstroke', () => {
    stroke(hits, acc, 1.01, s);
    expect(s.travel).toBeLessThan(0.1);
    stroke(hits, acc, 1.25 - downTime(0.25) + 0.001, s);
    expect(s.travel).toBeGreaterThan(0.95);
  });

  it('the kick pedal is down on each kick and up between', () => {
    const kicks = Float32Array.from([1, 1.5, 2]);
    const o = newStroke();
    expect(pedal(kicks, 1.5, o)).toBeCloseTo(1, 5);
    expect(pedal(kicks, 1.25, o)).toBeLessThan(0.5);
    const at = argmin((t) => -pedal(kicks, t, o), 1.3, 1.7);
    expect(Math.abs(at - 1.5)).toBeLessThanOrEqual(0.03);
  });

  it('allocates nothing per call', () => {
    // (A smoke check: a million calls with one output object stay well inside the heap.)
    // (A real collection before each reading, or the heap's garbage makes the number noise.)
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let k = 0; k < 200000; k++) stroke(hits, acc, (k % 6000) / 1000, s);
    gc();
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(8e6);
  });
});

describe('the groove: after the beat, not on it, and different for each player', () => {
  const A: GrooveStyle = { lag: 0.06, tau: 0.12, nodLag: 0.04, weights: [1, 0.6, 0.85, 0.6], phase: 0, breath: 0.28 };
  const B: GrooveStyle = { lag: 0.09, tau: 0.16, nodLag: 0.05, weights: [0.8, 1, 0.7, 1], phase: 2.1, breath: 0.24 };
  it('the bob peaks a moment after each beat (the lag plus the bump), heavier on the 1', () => {
    const g = newGroove();
    const beat = 0.5;
    const bobAt = (st: GrooveStyle, t: number) => groove(t, beat, st, 0, g).bob;
    const peak = argmin((t) => -bobAt(A, t), 8.0, 8.45);
    expect(peak).toBeGreaterThan(8.0 + A.lag + 0.05);
    expect(peak).toBeLessThan(8.0 + A.lag + A.tau + 0.03);
    expect(bobAt(A, 8.0 + A.lag + A.tau)).toBeGreaterThan(bobAt(A, 8.5 + A.lag + A.tau));
    expect(bobAt(A, 8.0)).toBeLessThan(0.2);
  });
  it('two players never move as one', () => {
    const g = newGroove(),
      h = newGroove();
    let diff = 0;
    for (let t = 0; t < 8; t += 0.05) {
      groove(t, 0.5, A, t, g);
      groove(t, 0.5, B, t, h);
      diff += Math.abs(g.bob - h.bob) + Math.abs(g.sway - h.sway);
    }
    expect(diff / 160).toBeGreaterThan(0.2);
  });
});

describe('strumming: down on the eighths, up on the ands, through the strings on the sounding ones', () => {
  const beat = 0.5;
  // Onsets a little off the grid: the strum crosses the strings on them, not on the grid.
  const onsets = Float32Array.from([1.0, 1.27, 1.5, 2.0, 2.24]);
  const plan = strumPlan(onsets, beat, 4);
  const hand = newStrumHand();
  it('crosses the strings exactly on each sounding onset, in the right direction', () => {
    for (const o of onsets) {
      strumAt(plan, o, hand);
      expect(Math.abs(hand.y)).toBeLessThan(1e-3);
      expect(hand.sound).toBe(true);
      expect(hand.near).toBeGreaterThan(0.99);
      // On the beat: down; the "and": up.
      const k = Math.round(o / (beat / 2));
      expect(hand.down).toBe(k % 2 === 0);
      // Moving the right way through them.
      const y0 = strumAt(plan, o - 0.01, hand).y,
        y1 = strumAt(plan, o + 0.01, hand).y;
      expect(Math.sign(y1 - y0)).toBe(k % 2 === 0 ? -1 : 1);
    }
  });
  it('swings clear of the strings on the silent eighths', () => {
    strumAt(plan, 3.0, hand);
    expect(hand.sound).toBe(false);
    expect(hand.near).toBeLessThan(0.05);
  });
});

describe('the fretting hand and the keys', () => {
  it('open chords at the nut, barres where their root is on the low E or A string', () => {
    expect(chordShape(4, false).kind).toBe('open'); // E
    expect(chordShape(9, true).kind).toBe('open'); // Am
    const f = chordShape(5, false); // F: a barre at the 1st (E shape)
    expect(f.kind).toBe('E');
    expect(f.fret).toBe(1);
    const bb = chordShape(10, false); // B♭: A shape at the 1st
    expect(bb.kind).toBe('A');
    expect(bb.fret).toBe(1);
    expect(chordShape(11, true).fret).toBe(2); // Bm: A shape at the 2nd
    expect(handFret(f)).toBeGreaterThan(1);
  });
  it('fret places along the neck and back', () => {
    expect(fretDist(12)).toBeCloseTo(0.403, 3);
    for (const f of [0, 1, 3.5, 7, 12]) expect(fretAt(fretDist(f))).toBeCloseTo(f, 5);
  });
  it('the left hand’s triads move as little as they can (nearest inversion)', () => {
    const v = new Int16Array(3);
    keysVoicing(0, false, 55, v); // C near G3
    expect(Array.from(v).map((m) => m % 12).sort((a, b) => a - b)).toEqual([0, 4, 7]);
    const c = (v[0] + v[1] + v[2]) / 3;
    keysVoicing(5, false, c, v); // then F: an inversion near the C
    expect(Math.abs((v[0] + v[1] + v[2]) / 3 - c)).toBeLessThan(4);
    for (let n = 0; n < 12; n++) {
      const m = keysNote(9, true, n);
      expect([9, 0, 4]).toContain(m % 12);
      expect(m).toBeGreaterThanOrEqual(60);
      expect(m).toBeLessThanOrEqual(86);
    }
  });
  it('they look about: mostly their instrument and the crowd, at each other on a new section', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let b = 0; b < 400; b++) counts[lookAt(b * 2 + 0.5, 2, 3, 0.6, Infinity)]++;
    expect(counts[0] + counts[1]).toBeGreaterThan(counts[2] + counts[3] + counts[4]);
    for (const c of counts) expect(c).toBeGreaterThan(0);
    const at = lookAt(10.1, 2, 3, 0.6, 0.1);
    expect([2, 3]).toContain(at);
  });
});
