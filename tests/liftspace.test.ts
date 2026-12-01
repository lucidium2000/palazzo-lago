import { describe, expect, it } from 'vitest';
import { SPACE, stepAround } from '../src/client/crewlift';

describe('guests walking to and from a lift go around you, never through you', () => {
  it('slides around a player standing in the way and still gets there', () => {
    const p = { x: 0, z: 0 };
    const you = { x: 1.5, z: 0.05 };
    const goal = { x: 3, z: 0 };
    let closest = Infinity;
    for (let i = 0; i < 600; i++) {
      const left = stepAround(p, goal, 1, 1 / 60, [you]);
      closest = Math.min(closest, Math.hypot(p.x - you.x, p.z - you.z));
      if (left < 0.01) break;
    }
    expect(closest).toBeGreaterThan(SPACE - 0.02);
    expect(Math.hypot(p.x - goal.x, p.z - goal.z)).toBeLessThan(0.05);
  });

  it('boxed in (you stand on the spot they want): they wait beside you instead of walking into you', () => {
    const p = { x: 0, z: 0 };
    const you = { x: 1, z: 0 };
    for (let i = 0; i < 300; i++) stepAround(p, you, 1, 1 / 60, [you]);
    expect(Math.hypot(p.x - you.x, p.z - you.z)).toBeGreaterThan(SPACE - 0.02);
  });

  it('with nobody about it is a straight walk', () => {
    const p = { x: 0, z: 0 };
    stepAround(p, { x: 1, z: 0 }, 1, 0.5, []);
    expect(p).toEqual({ x: 0.5, z: 0 });
  });
});
