import { describe, expect, it } from 'vitest';
import { CUE_TIMES, FINAL_CHAIN_LIFT, FINAL_CHAIN_M, FINAL_LIFT, FINAL_M, FINAL_S, FINAL_SLOW, FINAL_WINDOW_S, FinalWindows, finalShape, finalWire, isFinalUppercut, readFinal } from '../src/client/fight/final';
import { arcAt, Flight, flightAt, FINISHER_SHAPE, type MoveFn } from '../src/client/fight/finisher';
import { isUppercut, UPPERCUT_SPEED } from '../src/client/fight/impact';

const open: MoveFn = (x, z, dx, dz) => [x + dx, z + dz];

describe('the final uppercut: the window', () => {
  it('opens on a knockout, lasts ~1.2–1.8 s, and takes one final uppercut', () => {
    expect(FINAL_WINDOW_S).toBeGreaterThanOrEqual(1.2);
    expect(FINAL_WINDOW_S).toBeLessThanOrEqual(1.8);
    const w = new FinalWindows<string>();
    expect(w.isOpen('sal', 0)).toBe(false);
    expect(w.take('sal', 0)).toBe(false);
    w.open('sal', 10);
    expect(w.isOpen('sal', 10)).toBe(true);
    expect(w.left('sal', 10.5)).toBeCloseTo(FINAL_WINDOW_S - 0.5);
    expect(w.isOpen('sal', 10 + FINAL_WINDOW_S - 0.01)).toBe(true);
    expect(w.isOpen('sal', 10 + FINAL_WINDOW_S + 0.01)).toBe(false);
    expect(w.isOpen('vinnie', 10.5)).toBe(false);
    // Once.
    expect(w.take('sal', 11)).toBe(true);
    expect(w.take('sal', 11.1)).toBe(false);
    expect(w.isOpen('sal', 11.1)).toBe(false);
    // A new knockout: a new window.
    w.open('sal', 30);
    expect(w.take('sal', 30.2)).toBe(true);
    // Closed after.
    w.open('dale', 40);
    expect(w.take('dale', 40 + FINAL_WINDOW_S + 0.2)).toBe(false);
    expect([...w.openNow(40.1)]).toEqual(['dale']);
    w.prune(100);
    expect([...w.openNow(100)]).toEqual([]);
  });

  it('is the same uppercut as ever (a fist up into the chin), never a slap', () => {
    expect(isFinalUppercut({ uppercut: true })).toBe(true);
    expect(isFinalUppercut({ uppercut: true, slap: true })).toBe(false);
    expect(isFinalUppercut({})).toBe(false);
    expect(isUppercut({ x: 0, y: 3, z: -1.2 }, 6)).toBe(true);
    expect(isUppercut({ x: 0, y: 0, z: -3 }, 6)).toBe(false);
    expect(isUppercut({ x: 0, y: 3, z: -1.2 }, UPPERCUT_SPEED * 0.8)).toBe(false);
  });

  it('the cue is for the first couple of times', () => {
    expect(CUE_TIMES).toBeGreaterThanOrEqual(1);
    expect(CUE_TIMES).toBeLessThanOrEqual(3);
  });
});

describe('the final uppercut: the launch', () => {
  const fly = (dist: number, sh: ReturnType<typeof finalShape>, baseY = 0) => {
    const fl = new Flight(0, -1, baseY, dist, sh);
    const pos = { x: 0, y: baseY + sh.h0, z: 0 };
    let top = 0,
      archMax = 0,
      n = 0;
    while (!fl.done && n < 2000) {
      const f = fl.step(1 / 72, pos, open);
      top = Math.max(top, pos.y - baseY);
      archMax = Math.max(archMax, f.arch);
      n++;
    }
    return { fl, pos, top, archMax, secs: n / 72 };
  };

  it('slow motion: the victim moves at ~0.3 speed, so ~2.5 s of real time', () => {
    expect(FINAL_SLOW).toBeGreaterThanOrEqual(0.25);
    expect(FINAL_SLOW).toBeLessThanOrEqual(0.35);
    expect(FINAL_S).toBeGreaterThan(2);
    expect(FINAL_S).toBeLessThan(3.2);
  });

  it('up and back ~2 m with a bit of air, arched back mid-air, landing flat on the floor', () => {
    expect(FINAL_M).toBeGreaterThanOrEqual(1.5);
    expect(FINAL_M).toBeLessThanOrEqual(2.5);
    const { fl, pos, top, archMax, secs } = fly(FINAL_M, finalShape(0, 0.3, false));
    expect(secs).toBeCloseTo(FINAL_S, 1);
    expect(fl.went).toBeCloseTo(FINAL_M, 3);
    expect(pos.z).toBeCloseTo(-FINAL_M, 3);
    expect(top).toBeGreaterThan(FINAL_LIFT * 0.9);
    expect(top).toBeLessThan(0.8);
    expect(pos.y).toBe(0);
    expect(archMax).toBeGreaterThan(0.9);
    // Let go as they land; most of the way down the knockdown by then.
    const end = arcAt(1, finalShape(0, 0.3, false));
    expect(end.arch).toBe(0);
    expect(end.fall).toBeGreaterThan(0.9);
    // Higher than the finisher's flight.
    expect(FINAL_LIFT).toBeGreaterThan(FINISHER_SHAPE.lift);
  });

  it('chained from mid-air: starts where they are, a bigger launch', () => {
    const sh = finalShape(0.18, 0.4, true);
    expect(arcAt(0, sh).h).toBeCloseTo(0.18, 6);
    expect(arcAt(0, sh).fall).toBeCloseTo(0.4, 6);
    const { pos, top } = fly(FINAL_CHAIN_M, sh, 0);
    expect(FINAL_CHAIN_M).toBeGreaterThan(FINAL_M);
    expect(FINAL_CHAIN_LIFT).toBeGreaterThan(FINAL_LIFT);
    expect(top).toBeGreaterThan(FINAL_CHAIN_LIFT * 0.9);
    expect(pos.z).toBeCloseTo(-FINAL_CHAIN_M, 3);
    expect(pos.y).toBe(0);
  });

  it('the finisher’s own flight is unchanged', () => {
    for (let u = 0; u <= 1; u += 0.1) {
      const a = arcAt(u, FINISHER_SHAPE),
        b = flightAt(u);
      expect(a.s).toBe(b.s);
      expect(a.h).toBe(b.h);
      expect(a.arch).toBe(0);
    }
  });

  it('a wall stops it', () => {
    const fl = new Flight(0, -1, 0, FINAL_M, finalShape(0, 0.3, false));
    const pos = { x: 0, y: 0, z: 0 };
    while (!fl.done) fl.step(1 / 72, pos, (x, z, dx, dz) => [x + dx, Math.max(-0.8, z + dz)]);
    expect(pos.z).toBeCloseTo(-0.8, 6);
  });

  it('the event round-trips', () => {
    const w = JSON.parse(JSON.stringify({ w: 'n', i: 2, ...finalWire({ x: 0.6, z: -0.8 }, 'A', true) }));
    expect(w.by).toBe('A');
    expect(w.c).toBe(1);
    const d = readFinal(w)!;
    expect(d.x).toBeCloseTo(0.6, 3);
    expect(d.z).toBeCloseTo(-0.8, 3);
    expect(readFinal({ w: 'n' })).toBeNull();
  });
});
