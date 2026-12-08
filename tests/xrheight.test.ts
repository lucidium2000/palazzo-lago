import { describe, expect, it } from 'vitest';
import { EASE, HeightCalibrator, SAMPLE_S, STAND_EYE, StandingHeight } from '../src/client/xrheight';

/**
 * Your height in VR settles to a proper standing height and then stays put
 * (xrheight.ts): a trustworthy 'local-floor' height is kept as it is, a
 * session without a floor (or with a floor guessed wrong) is put at a standing
 * eye height once, eased in slowly; nothing follows your head frame to frame,
 * so bobbing, glancing down and crouching are yours. And your own body's size
 * comes from a steady standing height, not each frame's head.
 */

const HZ = 72,
  DT = 1 / HZ;

/** Runs `secs` of frames; `head(t)` is the headset's height over the reference floor, `standing(t)` whether you're on your feet. */
function run(c: HeightCalibrator, secs: number, head: (t: number) => number, standing: (t: number) => boolean = () => true, t0 = 0) {
  const offs: number[] = [];
  for (let k = 0; k < secs * HZ; k++) {
    const t = t0 + k * DT;
    offs.push(c.update(DT, head(t), standing(t)));
  }
  return offs;
}
const bob = (base: number) => (t: number) => base + 0.02 * Math.sin(t * 9) + 0.05 * Math.sin(t * 0.7);
/** Standing still: a few millimetres of sway. */
const still = (base: number) => (t: number) => base + 0.004 * Math.sin(t * 2.1);
const maxStep = (o: number[]) => o.slice(1).reduce((m, v, i) => Math.max(m, Math.abs(v - o[i])), 0);

describe('HeightCalibrator', () => {
  it("settles once, after you hold still SAMPLE_S, your standing eyes level with everyone (STAND_EYE), tall or short; then never again: crouching and leaning still lower you", () => {
    for (const h of [1.45, 1.62, 1.9]) {
      const c = new HeightCalibrator();
      c.begin('local-floor');
      // Still for 6 s, then a crouch (8–11 s), a lean over a table (13–16 s), bobbing about.
      const offs = run(c, 22, (t) => (t > 8 && t < 11 ? h - 0.6 : t > 13 && t < 16 ? h - 0.3 : t > 16 ? bob(h)(t) : still(h)(t)));
      expect(c.settled).toBe(true);
      expect(Math.abs(c.measured + c.offset - STAND_EYE)).toBeLessThan(0.015);
      expect(maxStep(offs)).toBeLessThanOrEqual(EASE * DT + 1e-9);
      // Once it's eased in (by 8 s), the offset never moves: the crouch and the lean were yours.
      const after = offs.slice(Math.ceil(8 * HZ));
      expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1e-9);
    }
  });

  it('waits for you to hold still: moving about (bobbing, leaning, looking down) never settles it', () => {
    const c = new HeightCalibrator();
    c.begin('local-floor');
    // Leaning in and back every 3 s, looking down now and then: never 5 s still.
    run(c, 20, (t) => 1.7 - (Math.floor(t / 3) % 2 ? 0 : 0.25) + 0.01 * Math.sin(t * 9));
    expect(c.settled).toBe(false);
    expect(c.offset).toBe(0);
    // A still moment, at last: settled 5 s later.
    run(c, SAMPLE_S - 0.5, still(1.7), () => true, 20);
    expect(c.settled).toBe(false);
    run(c, 1.2, still(1.7), () => true, 20 + SAMPLE_S - 0.5);
    expect(c.settled).toBe(true);
  });

  it("no floor ('local': the origin at your head): your eyes at a standing height from the first frame, and then left alone", () => {
    const c = new HeightCalibrator();
    c.begin('local');
    const offs = run(c, 30, (t) => (t > 12 && t < 16 ? -0.7 : t < 7 ? still(0)(t) : bob(0)(t)));
    expect(offs[0]).toBeCloseTo(STAND_EYE, 5);
    expect(c.settled).toBe(true);
    expect(Math.abs(c.offset - STAND_EYE)).toBeLessThan(0.015);
    expect(maxStep(offs.slice(1))).toBeLessThanOrEqual(EASE * DT + 1e-9);
    const after = offs.slice(Math.ceil(7 * HZ));
    expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1e-9);
  });

  it("a floor guessed wrong (eyes on the carpet or up in the air): settled to a standing height, slowly", () => {
    for (const h of [0.35, 2.6]) {
      const c = new HeightCalibrator();
      c.begin('local-floor');
      const offs = run(c, 15, still(h));
      expect(c.settled).toBe(true);
      expect(Math.abs(h + c.offset - STAND_EYE)).toBeLessThan(0.015);
      expect(maxStep(offs)).toBeLessThanOrEqual(EASE * DT + 1e-9);
    }
  });

  it("only samples you standing on your own feet (a stool, the crouch button, the water wait)", () => {
    const c = new HeightCalibrator();
    c.begin('local-floor');
    run(c, 10, () => 1.15, () => false);
    expect(c.settled).toBe(false);
    expect(c.offset).toBe(0);
    run(c, 6, still(1.7), () => true, 10);
    expect(c.settled).toBe(true);
    expect(Math.abs(c.measured + c.offset - STAND_EYE)).toBeLessThan(0.015);
  });

  it('a recenter with a real floor changes nothing; without one, placed again at once', () => {
    const f = new HeightCalibrator();
    f.begin('local-floor');
    run(f, 7, still(1.7));
    const off = f.offset;
    f.recalibrate();
    run(f, 7, still(1.4), () => true, 7);
    expect(f.offset).toBe(off);
    const c = new HeightCalibrator();
    c.begin('local');
    run(c, 7, still(0));
    c.recalibrate();
    const offs = run(c, 7, still(0), () => true, 7);
    expect(offs[0] + still(0)(7)).toBeCloseTo(STAND_EYE, 5);
    expect(c.settled).toBe(true);
  });

  it('untracked frames (no positional tracking) are never measured', () => {
    const c = new HeightCalibrator();
    c.begin('local-floor');
    for (let k = 0; k < HZ * 10; k++) c.update(DT, 0, true, false);
    expect(c.settled).toBe(false);
    expect(c.offset).toBe(0);
  });

  it('out of VR: no offset', () => {
    const c = new HeightCalibrator();
    c.begin('local');
    run(c, 1, () => 0);
    c.end();
    expect(c.update(DT, 0, true)).toBe(0);
  });
});

describe('StandingHeight (your own body\'s size)', () => {
  it('settles once you hold still, then never changes: a glance down, a crouch or standing tall leave your size alone', () => {
    const s = new StandingHeight();
    for (let k = 0; k < HZ * 6; k++) s.update(DT, still(1.68)(k * DT));
    expect(s.locked).toBe(true);
    const size = s.eye;
    expect(Math.abs(size - 1.68)).toBeLessThan(0.015);
    for (let k = 0; k < HZ * 3; k++) s.update(DT, 1.43);
    for (let k = 0; k < HZ * 2; k++) s.update(DT, 1.08);
    for (let k = 0; k < HZ; k++) s.update(DT, 1.8);
    expect(s.eye).toBe(size);
  });
});
