import { describe, expect, it } from 'vitest';
import { bagParts, defaultHand, gripOf, GRIP, pulledBag, stoodBag, WHEEL_R } from '../src/client/rollerbag';

/**
 * A rolling suitcase pulled along trails behind its owner on its wheels,
 * tipped TOWARD them, the handle rising up and forward into their hand (it
 * used to lean away from them); stood beside them, it's upright.
 */

const yaws = [0, 0.7, Math.PI / 2, 2.4, Math.PI, -Math.PI / 2, -1.1];

describe('a rolling suitcase', () => {
  it('pulled along: behind them, tipped toward them, its grip in their hand, for any way they face', () => {
    for (const yaw of yaws) {
      for (const height of [1.55, 1.7, 1.85, 1.95]) {
        const hand = defaultHand(height);
        const x = 3,
          z = -2;
        const b = pulledBag(x, z, yaw, hand);
        const fx = Math.sin(yaw),
          fz = Math.cos(yaw);
        // The wheels are behind them.
        const along = (b.x - x) * fx + (b.z - z) * fz;
        expect(along).toBeLessThan(-0.5);
        // Tipped toward them: its top is nearer them than its wheels (handle forward, not away).
        expect(b.tilt).toBeGreaterThan(0.3);
        expect(b.tilt).toBeLessThan(1.2);
        const g = gripOf(b);
        const gAlong = (g.x - x) * fx + (g.z - z) * fz;
        expect(gAlong).toBeGreaterThan(along + 0.4);
        // The grip is exactly where their hand is.
        const rx = -fz,
          rz = fx;
        expect(g.x).toBeCloseTo(x - fx * hand.back + rx * hand.side, 6);
        expect(g.z).toBeCloseTo(z - fz * hand.back + rz * hand.side, 6);
        expect(g.y).toBeCloseTo(hand.h, 6);
        // The handle side faces them.
        expect(Math.cos(b.yaw - yaw)).toBeCloseTo(1, 6);
      }
    }
  });

  it('stood beside them: upright at their right hand, its handle side toward them', () => {
    for (const yaw of yaws) {
      const b = stoodBag(0, 0, yaw);
      expect(b.tilt).toBe(0);
      const rx = -Math.cos(yaw),
        rz = Math.sin(yaw);
      expect(b.x * rx + b.z * rz).toBeGreaterThan(0.3);
      // +z of the bag (its handle side) points back at them.
      expect(Math.sin(b.yaw) * -b.x + Math.cos(b.yaw) * -b.z).toBeGreaterThan(0.3);
      expect(gripOf(b).y).toBeCloseTo(GRIP.y, 6);
    }
  });

  it('stands on its wheels: the wheels touch the floor at its origin, the handle is on the wheels side', () => {
    const { wheels, boxes } = bagParts();
    for (const [, y, z] of wheels) {
      expect(y).toBeCloseTo(WHEEL_R, 9);
      expect(z).toBe(0);
    }
    // Nothing below the floor, upright or pulled at the steepest.
    for (const tilt of [0, 0.9]) {
      for (const [, y, z, , h, d] of boxes) {
        for (const dz of [-d / 2, d / 2]) {
          const yy = (y - h / 2) * Math.cos(tilt) - (z + dz) * Math.sin(tilt);
          expect(yy).toBeGreaterThan(-1e-6);
        }
      }
    }
    expect(GRIP.z).toBeGreaterThan(0);
  });
});
