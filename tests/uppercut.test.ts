import { describe, expect, it } from 'vitest';
import { punchImpact, isUppercut } from '../src/client/fight/impact';
import { Anger, FIGHT_AT, temperament } from '../src/client/fight/anger';

describe('uppercuts', () => {
  it('a fist driving up into the head does double damage and counts as a crit', () => {
    const straight = punchImpact({ speed: 4.5, spot: 'head', dir: { x: 0, y: 0.1, z: -1 } });
    const upper = punchImpact({ speed: 4.5, spot: 'head', dir: { x: 0, y: 1, z: -0.4 } });
    expect(straight.uppercut).toBe(false);
    expect(upper.uppercut).toBe(true);
    expect(upper.crit).toBe(true);
    expect(upper.damage).toBeCloseTo(straight.damage * 2, 0);
  });
  it('not on the gloves, not to the body, not when slow', () => {
    expect(punchImpact({ speed: 5, spot: 'guard', dir: { x: 0, y: 1, z: 0 } }).uppercut).toBe(false);
    expect(punchImpact({ speed: 5, spot: 'body', dir: { x: 0, y: 1, z: 0 } }).uppercut).toBe(false);
    expect(isUppercut({ x: 0, y: 1, z: 0 }, 2)).toBe(false);
  });
});

describe('fuse', () => {
  it('takes 20% more provocation to start a fight', () => {
    expect(FIGHT_AT).toBeCloseTo(1.2);
    const a = new Anger(temperament('vinnie'));
    a.level = 1.1; // used to be past the old line (1.0)
    expect(a.boiling).toBe(false);
    a.level = 1.2;
    expect(a.boiling).toBe(true);
  });
});
