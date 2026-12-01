import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../src/client/world';
import { registerHall } from '../src/client/casino';
import { registerAreas } from '../src/client/areas';
import { SeededRng } from '../src/rules/rng';

/**
 * World.pushOut skips obstacles too far off to touch the body and stops after
 * a pass that moved nothing (it runs for every walking guest, every frame):
 * it must land exactly where the plain version (every obstacle, three passes)
 * did. The plain version, as it was:
 */
type Obstacles = {
  circles: readonly { x: number; z: number; r: number; low?: boolean; station?: boolean }[];
  boxes: readonly { x: number; z: number; hw: number; hd: number; yaw: number; low?: boolean; soft?: boolean; station?: boolean }[];
  seats: readonly { x: number; z: number }[];
};
function pushCircle(x: number, z: number, r: number, cx: number, cz: number, cr: number): [number, number] {
  const dx = x - cx,
    dz = z - cz;
  const d = Math.hypot(dx, dz);
  const min = cr + r;
  if (d >= min) return [x, z];
  if (d <= 1e-6) return [cx + min, cz];
  return [cx + (dx / d) * min, cz + (dz / d) * min];
}
function plainPushOut(o: Obstacles, x: number, z: number, r0: number, seats = false, lowR = r0, onlyStations = false): [number, number] {
  for (let iter = 0; iter < 3; iter++) {
    for (const c of o.circles) if (!onlyStations || c.station) [x, z] = pushCircle(x, z, c.low ? lowR : r0, c.x, c.z, c.r);
    if (seats) for (const c of o.seats) [x, z] = pushCircle(x, z, r0, c.x, c.z, 0.2);
    for (const b of o.boxes) {
      if (b.soft && !seats) continue;
      if (onlyStations && !b.station) continue;
      const r = b.low ? lowR : r0;
      const cos = Math.cos(b.yaw),
        sin = Math.sin(b.yaw);
      const dx = x - b.x,
        dz = z - b.z;
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      const cx = THREE.MathUtils.clamp(lx, -b.hw, b.hw);
      const cz = THREE.MathUtils.clamp(lz, -b.hd, b.hd);
      let ex = lx - cx,
        ez = lz - cz;
      let d = Math.hypot(ex, ez);
      if (d >= r) continue;
      let nlx: number, nlz: number;
      if (d < 1e-6) {
        const px = b.hw - Math.abs(lx),
          pz = b.hd - Math.abs(lz);
        if (px < pz) {
          nlx = Math.sign(lx || 1) * (b.hw + r);
          nlz = lz;
        } else {
          nlx = lx;
          nlz = Math.sign(lz || 1) * (b.hd + r);
        }
      } else {
        ex /= d;
        ez /= d;
        d = r;
        nlx = cx + ex * d;
        nlz = cz + ez * d;
      }
      x = b.x + nlx * cos + nlz * sin;
      z = b.z - nlx * sin + nlz * cos;
    }
  }
  return [x, z];
}

describe('the world pushes a body out of obstacles the same, only quicker', () => {
  const w = new World();
  registerHall(w, { columns: [[-6, 4], [6, 4], [0, -7]], planters: [] } as never);
  registerAreas(w);
  // Some round things and stools on the floor too (the hall's tables and slot stools register at runtime).
  for (let k = 0; k < 40; k++) w.addCircle(-15 + (k % 8) * 4, -10 + Math.floor(k / 8) * 4.5, 0.3 + (k % 3) * 0.25, k % 2 ? 'table' : 'misc');
  for (let k = 0; k < 30; k++) w.addSeat(-14 + (k % 10) * 3, -12 + Math.floor(k / 10) * 9, 0.26, 0.7);
  for (let k = 0; k < 20; k++) w.addBox(-12 + (k % 5) * 6, -9 + Math.floor(k / 5) * 5, 1.2 + (k % 4) * 0.3, 0.6, k * 0.37, k % 3 ? 'slot machine' : 'wall');
  const moving = w.addBox(1e6, 1e6, 0, 0, 0, 'car');
  const o = w.colliders() as unknown as Obstacles;
  const push = (w as unknown as { pushOut(x: number, z: number, r: number, seats?: boolean, lowR?: number, only?: boolean): [number, number] }).pushOut.bind(w);

  it('lands exactly where every obstacle, three passes, landed', () => {
    const rng = new SeededRng(11);
    let pushed = 0;
    for (let i = 0; i < 6000; i++) {
      // The floor, the pool deck, the corridor, the lobby.
      const zone = i % 4;
      const x = zone === 0 ? -18 + rng.next() * 36 : zone === 1 ? 22 + rng.next() * 40 : zone === 2 ? 18 + rng.next() * 20 : 290 + rng.next() * 20;
      const z = zone === 0 ? -14 + rng.next() * 28 : zone === 1 ? -36 + rng.next() * 36 : zone === 2 ? -2 + rng.next() * 14 : -10 + rng.next() * 20;
      const r = [0.2, 0.22, 0.25, 0.3][i % 4];
      const seats = i % 3 === 0;
      const low = i % 5 === 0 ? 0.08 : r;
      const only = i % 17 === 0;
      if (i % 50 === 0) {
        // A car pulls up somewhere and turns (its box moves under the cache).
        moving.x = x + 0.3;
        moving.z = z - 0.2;
        moving.yaw = rng.next() * 6;
        moving.hw = 1;
        moving.hd = 2.2;
      }
      const want = plainPushOut(o, x, z, r, seats, low, only);
      const got = push(x, z, r, seats, low, only);
      if (want[0] !== x || want[1] !== z) pushed++;
      expect(got[0]).toBeCloseTo(want[0], 9);
      expect(got[1]).toBeCloseTo(want[1], 9);
    }
    // (Plenty of the points were in something.)
    expect(pushed).toBeGreaterThan(300);
  });
});
