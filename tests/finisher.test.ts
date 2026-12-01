import { describe, expect, it } from 'vitest';
import { awayFrom, Flight, flightAt, FLIGHT_M, FLIGHT_S, finisherWire, isUppercutFinish, readFinisher, type MoveFn } from '../src/client/fight/finisher';

const open: MoveFn = (x, z, dx, dz) => [x + dx, z + dz];
const fly = (move: MoveFn, dir = { x: 0, z: -1 }) => {
  const fl = new Flight(dir.x, dir.z, 0);
  const pos = { x: 0, y: 0, z: 0 };
  let top = 0;
  for (let i = 0; i < 200 && !fl.done; i++) {
    fl.step(1 / 72, pos, move);
    top = Math.max(top, pos.y);
  }
  return { fl, pos, top };
};

describe('uppercut finisher', () => {
  it('fires only for an uppercut that is the killing blow', () => {
    expect(isUppercutFinish({ uppercut: true }, { ko: true })).toBe(true);
    expect(isUppercutFinish({ uppercut: false }, { ko: true })).toBe(false);
    expect(isUppercutFinish({}, { ko: true })).toBe(false);
    expect(isUppercutFinish({ uppercut: true }, { ko: false })).toBe(false);
    expect(isUppercutFinish({ uppercut: true }, { ko: true, blocked: true })).toBe(false);
    expect(isUppercutFinish({ uppercut: true, slap: true }, { ko: true })).toBe(false);
  });

  it('flies about 1.5 m (five feet) over ~1.4 s, lifted off their feet, then lands', () => {
    expect(FLIGHT_M).toBeCloseTo(1.524, 1);
    expect(FLIGHT_S).toBeGreaterThanOrEqual(1.2);
    expect(FLIGHT_S).toBeLessThanOrEqual(1.6);
    const { fl, pos, top } = fly(open);
    expect(fl.done).toBe(true);
    expect(pos.z).toBeCloseTo(-1.5, 3);
    expect(fl.went).toBeCloseTo(1.5, 3);
    expect(top).toBeGreaterThan(0.15);
    expect(top).toBeLessThan(0.4);
    expect(pos.y).toBe(0);
    // Eased: it never goes backwards, and slows into the landing.
    let was = 0;
    for (let u = 0; u <= 1.0001; u += 0.05) {
      const s = flightAt(u).s;
      expect(s).toBeGreaterThanOrEqual(was);
      was = s;
    }
    expect(flightAt(0).s).toBe(0);
    expect(flightAt(1).s).toBe(1);
    expect(flightAt(0.95).s - flightAt(0.9).s).toBeLessThan(flightAt(0.1).s - flightAt(0.05).s);
  });

  it('a wall stops it (every step through the world’s collision)', () => {
    const wall: MoveFn = (x, z, dx, dz) => [x + dx, Math.max(-0.7, z + dz)];
    const { fl, pos } = fly(wall);
    expect(pos.z).toBeCloseTo(-0.7, 6);
    expect(fl.went).toBeLessThanOrEqual(0.7 + 1e-9);
    // A wall right there: they don't go anywhere.
    const { pos: p2 } = fly(() => [0, 0]);
    expect(p2.x).toBe(0);
    expect(p2.z).toBe(0);
  });

  it('flies directly away from whoever hit them', () => {
    const d = awayFrom(0, 0, 3, 4);
    expect(d.x).toBeCloseTo(0.6);
    expect(d.z).toBeCloseTo(0.8);
    // On top of each other: the punch's way.
    expect(awayFrom(1, 1, 1, 1, 0, -2)).toEqual({ x: 0, z: -1 });
  });

  it('the knockout event’s flag and direction round-trip', () => {
    const dir = awayFrom(0, 0, 1, -2);
    const wire = JSON.parse(JSON.stringify({ i: 3, w: 'n', ...finisherWire(dir), by: 'A' }));
    expect(wire.u).toBe(1);
    const back = readFinisher(wire)!;
    expect(back.x).toBeCloseTo(dir.x, 3);
    expect(back.z).toBeCloseTo(dir.z, 3);
    // An ordinary knockout (or an older build's) has none.
    expect(readFinisher({ i: 3, w: 'n' })).toBeNull();
    expect(readFinisher({ i: 3, w: 'n', u: 1 })).toBeNull();
  });
});
