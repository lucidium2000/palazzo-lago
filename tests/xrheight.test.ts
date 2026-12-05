import { describe, expect, it } from 'vitest';
import { EASE, HeightCalibrator, RECHECK, SAMPLE_S, STAND_EYE, StandingHeight } from '../src/client/xrheight';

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
const maxStep = (o: number[]) => o.slice(1).reduce((m, v, i) => Math.max(m, Math.abs(v - o[i])), 0);

describe('HeightCalibrator', () => {
  it("everyone's standing eyes end level with the casino's people (STAND_EYE), tall or short; a crouch after that still lowers you", () => {
    for (const h of [1.45, 1.62, 1.9]) {
      const c = new HeightCalibrator();
      c.begin('local-floor');
      const offs = run(c, 20, (t) => (t > 8 && t < 11 ? h - 0.6 : bob(h)(t)));
      expect(c.settled).toBe(true);
      // Standing: eye ≈ STAND_EYE (the high percentile of a bob: within its swing).
      expect(Math.abs(c.measured + c.offset - STAND_EYE)).toBeLessThan(0.025);
      // Never more than EASE m/s; and once settled the crouch (8–11 s) didn't move the offset: you went down by it.
      expect(maxStep(offs)).toBeLessThanOrEqual(EASE * DT + 1e-9);
      const after = offs.slice(Math.ceil(5 * HZ));
      expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1e-9);
    }
  });

  it("no floor ('local': the origin at your head): your eyes at a standing height from the first frame, and then left alone", () => {
    const c = new HeightCalibrator();
    c.begin('local');
    // At the start your head is at the origin; you look around, bob, then crouch for a few seconds.
    const offs = run(c, 30, (t) => (t > 12 && t < 16 ? -0.7 : bob(0)(t)));
    expect(offs[0]).toBeCloseTo(STAND_EYE, 5);
    expect(c.settled).toBe(true);
    // Standing: eye height ≈ STAND_EYE (the high percentile of a bob: within its swing).
    expect(Math.abs(c.offset + 0.03 - STAND_EYE)).toBeLessThan(0.06);
    // Never more than EASE m/s from the first frame on, and nothing at all once settled (the crouch didn't move it).
    expect(maxStep(offs.slice(1))).toBeLessThanOrEqual(EASE * DT + 1e-9);
    const after = offs.slice(Math.ceil((SAMPLE_S + 1) * HZ) + Math.ceil(HZ * 0.3));
    expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1e-9);
  });

  it("a floor guessed wrong (eyes on the carpet or up in the air): settled to a standing height, slowly", () => {
    for (const h of [0.35, 2.6]) {
      const c = new HeightCalibrator();
      c.begin('local-floor');
      const offs = run(c, 15, bob(h));
      expect(c.settled).toBe(true);
      expect(h + c.offset).toBeGreaterThan(STAND_EYE - 0.06);
      expect(h + c.offset).toBeLessThan(STAND_EYE + 0.08);
      expect(maxStep(offs)).toBeLessThanOrEqual(EASE * DT + 1e-9);
    }
  });

  it("only samples you standing on your own feet (a stool, the crouch button, the water wait)", () => {
    const c = new HeightCalibrator();
    c.begin('local-floor');
    // Seated on a stool (head 1.15) for 10 s: nothing settles, nothing moves.
    run(c, 10, () => 1.15, () => false);
    expect(c.settled).toBe(false);
    expect(c.offset).toBe(0);
    run(c, 6, bob(1.7), () => true, 10);
    expect(c.settled).toBe(true);
    expect(c.measured).toBeGreaterThan(1.6);
    expect(Math.abs(c.measured + c.offset - STAND_EYE)).toBeLessThan(0.025);
  });

  it('sat through the sampling (a real chair) and then stood up: looked at again, eyes back level with everyone', () => {
    const c = new HeightCalibrator();
    c.begin('local-floor');
    run(c, 4, () => 1.1);
    expect(c.settled).toBe(true);
    expect(c.target).toBeCloseTo(STAND_EYE - 1.1, 5);
    // Up on your feet (1.72 m real eye height): too tall with the lift for RECHECK.secs, sampled again, the lift eased away.
    run(c, RECHECK.secs + SAMPLE_S + 6, bob(1.72), () => true, 4);
    expect(c.settled).toBe(true);
    expect(c.measured).toBeGreaterThan(1.65);
    expect(Math.abs(c.measured + c.offset - STAND_EYE)).toBeLessThan(0.025);
  });

  it('a recenter: no floor, the origin jumps to your head again: placed again at once', () => {
    const c = new HeightCalibrator();
    c.begin('local');
    run(c, 5, bob(0));
    // After the reset your head reads ~0 again, though it was at +0.3 (you'd stood up taller) just before.
    run(c, 2, () => 0.3, () => true, 5);
    c.recalibrate();
    const offs = run(c, 5, bob(0), () => true, 7);
    expect(offs[0] + bob(0)(7)).toBeCloseTo(STAND_EYE, 5);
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
  it('a glance down, a dance bob or a crouch does not shrink you; standing up straight is quick', () => {
    const s = new StandingHeight();
    for (let k = 0; k < HZ; k++) s.update(DT, 1.68);
    const before = s.eye;
    // Looking down at a table (head 25 cm lower) for 3 s, crouching (60 cm) for 2 s, bobbing for 5 s.
    for (let k = 0; k < HZ * 3; k++) s.update(DT, 1.43);
    for (let k = 0; k < HZ * 2; k++) s.update(DT, 1.08);
    for (let k = 0; k < HZ * 5; k++) s.update(DT, 1.68 - 0.06 * (0.5 + 0.5 * Math.sin(k * DT * 13)));
    expect(before - s.eye).toBeLessThan(0.12);
    // Taller again (straightened up): followed within half a second.
    for (let k = 0; k < HZ / 2; k++) s.update(DT, 1.74);
    expect(s.eye).toBeGreaterThan(1.72);
  });
});
