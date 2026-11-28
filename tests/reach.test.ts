import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { WAIST_HIGH, World } from '../src/client/world';
import { RADIUS, REACH_RADIUS } from '../src/client/player';
import { foldStride, STRIDE, tuckStride } from '../src/client/stride';
import { registerHall } from '../src/client/casino';
import { registerAreas } from '../src/client/areas';
import { COUNTER_FRONT, COUNTERS } from '../src/client/areas/promenadeplan';
import { DJ } from '../src/client/areas/pool';

/** Walks from (x, z) along (dx, dz) in small steps, as the player does, until it stops. */
function walk(w: World, x: number, z: number, dx: number, dz: number, r: number, lowR?: number, steps = 400) {
  const l = Math.hypot(dx, dz);
  for (let i = 0; i < steps; i++) [x, z] = w.move(x, z, (dx / l) * 0.02, (dz / l) * 0.02, r, false, lowR);
  return [x, z] as const;
}

describe('walking up to furniture (world.ts WAIST_HIGH, player.ts REACH_RADIUS)', () => {
  // A craps-sized table (3.75 x 1.7, rail at z = ±0.85) in a room whose walls are at x = ±6.
  const room = () => {
    const w = new World();
    w.addWalkable(-6, 6, -6, 6);
    w.addBox(0, 0, 3.75, 1.7, 0, 'table');
    w.addBox(4, 4, 0.95, 0.95, 0, 'column');
    w.addBox(-4, 4, 0.9, 0.8, 0, 'dj speaker');
    w.addCircle(-4, -4, 1, 'bar');
    return w;
  };

  it('your head comes within REACH_RADIUS of a table edge (your body against the rail)', () => {
    const [, z] = walk(room(), 0.5, 3, 0, -1, RADIUS, REACH_RADIUS);
    expect(z - 0.85).toBeCloseTo(REACH_RADIUS, 3);
    // Before: a whole body radius back.
    const [, z0] = walk(room(), 0.5, 3, 0, -1, RADIUS);
    expect(z0 - 0.85).toBeCloseTo(RADIUS, 3);
    expect(REACH_RADIUS).toBeLessThanOrEqual(0.08);
  });

  it('also round a bar counter (a circle), and diagonally at a corner', () => {
    const w = room();
    const [x, z] = walk(w, -4, -1, 0, -1, RADIUS, REACH_RADIUS);
    expect(Math.hypot(x + 4, z + 4) - 1).toBeCloseTo(REACH_RADIUS, 3);
    const [cx, cz] = walk(w, 3, 2, -1, -1, RADIUS, REACH_RADIUS);
    expect(Math.hypot(Math.max(Math.abs(cx) - 1.875, 0), Math.max(Math.abs(cz) - 0.85, 0))).toBeGreaterThanOrEqual(REACH_RADIUS - 1e-6);
  });

  it('walls, columns and tall things still keep the camera a body radius away', () => {
    const w = room();
    const [wx] = walk(w, 4, -3, 1, 0, RADIUS, REACH_RADIUS);
    expect(6 - wx).toBeGreaterThanOrEqual(RADIUS - 1e-6);
    const [, cz] = walk(w, 4, 5.7, 0, -1, RADIUS, REACH_RADIUS);
    expect(cz - (4 + 0.475)).toBeCloseTo(RADIUS, 3);
    const [, sz] = walk(w, -4, 5.7, 0, -1, RADIUS, REACH_RADIUS);
    expect(sz - (4 + 0.4)).toBeCloseTo(RADIUS, 3);
  });

  it("guests (no lowR) keep their own radius against tables", () => {
    const w = room();
    const [, z] = walk(w, 0.5, 3, 0, -1, 0.22);
    expect(z - 0.85).toBeCloseTo(0.22, 3);
    expect(w.isFree(0.5, 0.85 + 0.1, 0.22, true)).toBe(false);
    expect(w.isFree(0.5, 0.85 + 0.1, RADIUS, false, REACH_RADIUS)).toBe(true);
  });

  it('counts the casino tables, bars, counters and the DJ console as waist high, not walls or speakers', () => {
    for (const k of ['table', 'bar', 'counter', 'dj booth', 'cocktail table', 'shoe counter']) expect(WAIST_HIGH.has(k)).toBe(true);
    for (const k of ['wall', 'column', 'slot machine', 'dj speaker', 'bar back', 'piano', 'lift', 'arcade cabinet']) expect(WAIST_HIGH.has(k)).toBe(false);
  });
});

describe('the resort: up to the counters and the decks, not into the walls', () => {
  const resort = () => {
    const w = new World();
    registerHall(w, { columns: [], planters: [] } as never);
    registerAreas(w);
    return w;
  };
  const w = resort();

  it('walks you up to every food counter on the Promenade, body against its front', () => {
    for (const c of COUNTERS) {
      const [, z] = walk(w, c.x + 0.4, COUNTER_FRONT + 1.5, 0, -1, RADIUS, REACH_RADIUS);
      expect(z - COUNTER_FRONT).toBeCloseTo(REACH_RADIUS, 3);
      // Never into the kitchen.
      expect(w.isInside(c.x, COUNTER_FRONT - 0.3)).toBe(false);
    }
  });

  it('walks you up to the DJ console from behind, but the speaker stacks beside it stay a body radius off', () => {
    // The console (2.4 x 0.7 at DJ.z + 0.5): its back edge at DJ.z + 0.15.
    const [, z] = walk(w, DJ.x + 0.3, DJ.z - 1.2, 0, 1, RADIUS, REACH_RADIUS);
    expect(DJ.z + 0.15 - z).toBeCloseTo(REACH_RADIUS, 3);
    // A speaker stack (0.9 x 0.8 at DJ.x + 2.6, DJ.z - 0.5): its front at DJ.z - 0.1.
    const [, sz] = walk(w, DJ.x + 2.6, DJ.z + 0.9, 0, -1, RADIUS, REACH_RADIUS);
    expect(sz - (DJ.z - 0.1)).toBeCloseTo(RADIUS, 3);
  });
});

describe('your stride stays under you (stride.ts)', () => {
  it('leaves feet behind the resting spot alone up to it, shortens the back swing, folds the front one in', () => {
    expect(foldStride(STRIDE.rest)).toBeCloseTo(STRIDE.rest, 9);
    expect(foldStride(STRIDE.rest - 0.4)).toBeCloseTo(STRIDE.rest - 0.4 * STRIDE.back, 9);
    let prev = -Infinity;
    for (let a = -0.8; a <= 0.8; a += 0.01) {
      const f = foldStride(a);
      expect(f).toBeLessThan(STRIDE.ahead);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
    // The Walk clip's heel strike (ankle 0.34 m ahead of the neck) lands within the limit.
    expect(foldStride(0.34)).toBeLessThan(STRIDE.ahead);
    expect(foldStride(0.34)).toBeGreaterThan(STRIDE.rest);
  });

  it('moves a striding root-parented foot back under you and keeps the shin attached (IK)', () => {
    // A leg like the Quaternius rigs': root > hip > upper > lower, foot parented to the root.
    const root = new THREE.Group();
    const hips = new THREE.Object3D();
    hips.position.set(0.1, 0.95, 0);
    const upper = new THREE.Object3D();
    const lower = new THREE.Object3D();
    const foot = new THREE.Object3D();
    root.add(hips);
    hips.add(upper);
    upper.add(lower);
    root.add(foot);
    // Thigh swung forward 30°, shin straight on: the ankle ends up ahead of the hip.
    upper.rotation.x = Math.PI - Math.PI / 6;
    lower.position.set(0, 0.45, 0);
    root.updateMatrixWorld(true);
    const ankle = lower.localToWorld(new THREE.Vector3(0, 0.45, 0));
    foot.position.copy(root.worldToLocal(ankle.clone()));
    root.updateMatrixWorld(true);
    const neck = new THREE.Vector3(0, 1.5, -0.05);
    const fwd = new THREE.Vector3(0, 0, 1);
    const before = foot.getWorldPosition(new THREE.Vector3());
    expect(before.z - neck.z).toBeGreaterThan(0.3);
    tuckStride({ UpperLegL: upper, LowerLegL: lower, FootL: foot }, neck, fwd, 1, 1);
    root.updateMatrixWorld(true);
    const after = foot.getWorldPosition(new THREE.Vector3());
    expect(after.z - neck.z).toBeLessThan(STRIDE.ahead + 1e-6);
    expect(after.z - neck.z).toBeCloseTo(foldStride(before.z - neck.z), 2);
    expect(after.y).toBeCloseTo(before.y, 2);
    // The shin's end is where the foot is (no gap at the ankle), and the bones kept their lengths.
    const shinEnd = lower.localToWorld(new THREE.Vector3(0, 0.45, 0));
    expect(shinEnd.distanceTo(after)).toBeLessThan(1e-3);
    expect(upper.getWorldPosition(new THREE.Vector3()).distanceTo(lower.getWorldPosition(new THREE.Vector3()))).toBeCloseTo(0.45, 5);
  });

  it('does nothing standing still (weight 0)', () => {
    const upper = new THREE.Object3D(),
      lower = new THREE.Object3D(),
      foot = new THREE.Object3D();
    foot.position.set(0, 0, 0.5);
    tuckStride({ UpperLegL: upper, LowerLegL: lower, FootL: foot }, new THREE.Vector3(), new THREE.Vector3(0, 0, 1), 1, 0);
    expect(foot.position.z).toBe(0.5);
  });
});

describe('the people clips (public/assets/people/anims.glb)', () => {
  it('have no root motion: Walk and Run keep the root and hips in place (the stride is all in the legs)', async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const doc = await io.read(decodeURIComponent(new URL('../public/assets/people/anims.glb', import.meta.url).pathname));
    const el: number[] = [];
    let checked = 0;
    for (const a of doc.getRoot().listAnimations()) {
      if (a.getName() !== 'Walk' && a.getName() !== 'Run') continue;
      for (const ch of a.listChannels()) {
        const name = ch.getTargetNode()?.getName() ?? '';
        if (ch.getTargetPath() !== 'translation' || !['Root', 'Body', 'Hips'].includes(name)) continue;
        const out = ch.getSampler()!.getOutput()!;
        let z0 = Infinity,
          z1 = -Infinity,
          x0 = Infinity,
          x1 = -Infinity;
        for (let i = 0; i < out.getCount(); i++) {
          out.getElement(i, el);
          z0 = Math.min(z0, el[2]);
          z1 = Math.max(z1, el[2]);
          x0 = Math.min(x0, el[0]);
          x1 = Math.max(x1, el[0]);
        }
        checked++;
        // Forward (z) never moves; a 2 cm side sway at most.
        expect(z1 - z0).toBeLessThan(0.005);
        expect(x1 - x0).toBeLessThan(0.05);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  }, 60000);
});
