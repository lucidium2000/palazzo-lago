import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MIC, MicGrip, gripAxis, gripFingers, palmFrame } from '../src/client/party/micgrip';

// The female_suit model's right hand at rest (world, m: the character faces +z, her right is -x).
const REST: Record<string, [number, number, number]> = {
  LowerArmR: [-0.223, 1.215, 0.043],
  WristR: [-0.213, 0.999, 0.136],
  Index2R: [-0.195, 0.866, 0.198],
  Index3R: [-0.192, 0.835, 0.206],
  Index4R: [-0.185, 0.808, 0.21],
  Middle2R: [-0.212, 0.857, 0.177],
  Middle3R: [-0.208, 0.819, 0.184],
  Middle4R: [-0.195, 0.782, 0.188],
  Ring2R: [-0.216, 0.854, 0.151],
  Ring3R: [-0.213, 0.821, 0.154],
  Ring4R: [-0.203, 0.791, 0.155],
  Pinky2R: [-0.223, 0.858, 0.128],
  Pinky3R: [-0.218, 0.833, 0.132],
  Pinky4R: [-0.208, 0.809, 0.136],
  Thumb2R: [-0.176, 0.926, 0.202],
  Thumb3R: [-0.169, 0.906, 0.225],
};
const PARENT: Record<string, string> = { WristR: 'LowerArmR', Thumb2R: 'WristR', Thumb3R: 'Thumb2R' };
for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
  PARENT[`${f}2R`] = 'WristR';
  PARENT[`${f}3R`] = `${f}2R`;
  PARENT[`${f}4R`] = `${f}3R`;
}

/**
 * A hand whose bones sit where the model's do, but each bone's own local axes
 * turned some arbitrary way (as the character models differ): `seed` picks the turns.
 */
function hand(seed: number) {
  let s = seed * 7919 + 13;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const scene = new THREE.Group();
  const bones: Record<string, THREE.Object3D> = {};
  const order = ['LowerArmR', 'WristR', ...Object.keys(REST).filter((k) => k !== 'LowerArmR' && k !== 'WristR')];
  for (const name of order) {
    const o = new THREE.Object3D();
    o.name = name;
    const parent = PARENT[name] ? bones[PARENT[name]] : scene;
    parent.add(o);
    parent.updateMatrixWorld(true);
    // World pose: at the rest position, turned arbitrarily.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI));
    const world = new THREE.Matrix4().compose(new THREE.Vector3(...REST[name]), q, new THREE.Vector3(1, 1, 1));
    const local = new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(world);
    local.decompose(o.position, o.quaternion, o.scale);
    bones[name] = o;
  }
  scene.updateMatrixWorld(true);
  return { scene, bones };
}

const micPoint = (mic: THREE.Object3D, z: number) => mic.localToWorld(new THREE.Vector3(0, 0, z));

describe('the mic in her hand', () => {
  it('the palm faces in toward her body on every set of bone axes', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { bones } = hand(seed);
      const f = palmFrame(bones, 'R')!;
      // Her right palm faces her middle (+x), the fingers hang down, the index is to the front.
      expect(f.palm.x).toBeGreaterThan(0.9);
      expect(f.fwd.y).toBeLessThan(-0.9);
      expect(f.across.z).toBeGreaterThan(0.85);
      // The grip point is out of the palm, past most of the hand.
      const w = new THREE.Vector3(...REST.WristR);
      expect(f.pos.clone().sub(w).dot(f.palm)).toBeGreaterThan(0.02);
      expect(f.pos.clone().sub(w).dot(f.fwd)).toBeGreaterThan(0.1);
    }
  });

  it('stays put in the palm (no lag, no drift) whatever the arm and hand do', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { scene, bones } = hand(seed);
      const grip = new MicGrip('R');
      expect(grip.calibrate(bones)).toBe(true);
      const mic = new THREE.Object3D();
      scene.add(mic);
      grip.attach(mic, bones.WristR);
      const f0 = palmFrame(bones, 'R')!;
      const axis0 = new THREE.Vector3();
      gripAxis(f0, axis0);
      // In the palm, its axis across the palm (head on the index side).
      expect(micPoint(mic, MIC.grip).distanceTo(f0.pos)).toBeLessThan(1e-4);
      const dir = micPoint(mic, 1).sub(micPoint(mic, 0));
      expect(dir.dot(axis0)).toBeGreaterThan(0.9999);
      // Its world size isn't the wrist's.
      expect(dir.length()).toBeCloseTo(1, 4);
      let worst = 0;
      const e = new THREE.Euler();
      for (let i = 0; i < 40; i++) {
        bones.LowerArmR.position.set(Math.sin(i) * 0.3, 1 + Math.cos(i * 1.3) * 0.2, i * 0.01);
        bones.LowerArmR.quaternion.setFromEuler(e.set(i * 0.37, i * 0.71, i * 1.13));
        bones.WristR.quaternion.multiply(new THREE.Quaternion().setFromEuler(e.set(0.2, -0.3, 0.1 * i)));
        scene.scale.setScalar(1 + 0.05 * Math.sin(i));
        scene.updateMatrixWorld(true);
        const f = palmFrame(bones, 'R')!;
        worst = Math.max(worst, micPoint(mic, MIC.grip).distanceTo(f.pos) / scene.scale.x);
        const a = gripAxis(f, new THREE.Vector3());
        const d = micPoint(mic, 1).sub(micPoint(mic, 0)).normalize();
        expect(d.dot(a)).toBeGreaterThan(0.9999);
      }
      expect(worst).toBeLessThan(1e-4);
    }
  });

  it('places her wrist so the mic is where she wants it (head at her mouth, aimed)', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { scene, bones } = hand(seed);
      const grip = new MicGrip('R');
      grip.calibrate(bones);
      const mic = new THREE.Object3D();
      scene.add(mic);
      grip.attach(mic, bones.WristR);
      const head = new THREE.Vector3(0.1, 1.55, 0.2);
      const axis = new THREE.Vector3(0.15, 0.85, -0.5).normalize();
      const along = new THREE.Vector3(0.3, 0.8, 0.4).normalize();
      const pos = new THREE.Vector3(),
        quat = new THREE.Quaternion();
      grip.wristFor(axis, along, head, 1, pos, quat);
      // Put the wrist there (world).
      const w = bones.WristR;
      const parentInv = new THREE.Matrix4().copy(w.parent!.matrixWorld).invert();
      const world = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
      new THREE.Matrix4().multiplyMatrices(parentInv, world).decompose(w.position, w.quaternion, w.scale);
      scene.updateMatrixWorld(true);
      expect(micPoint(mic, MIC.head).distanceTo(head)).toBeLessThan(1e-4);
      expect(micPoint(mic, 1).sub(micPoint(mic, 0)).dot(axis)).toBeGreaterThan(0.9999);
      // The hand runs on along the forearm as near as the grip allows (the same side of the mic).
      const f = palmFrame(bones, 'R')!;
      expect(f.fwd.dot(along.clone().addScaledVector(axis, -along.dot(axis)).normalize())).toBeGreaterThan(0.9);
      // And the mic's still in the palm.
      expect(micPoint(mic, MIC.grip).distanceTo(f.pos)).toBeLessThan(1e-4);
    }
  });

  it('closes the fingers round the handle on every set of bone axes, and opens them again', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { scene, bones } = hand(seed);
      const f = palmFrame(bones, 'R')!;
      const grip = f.pos.clone();
      const tip = (n: string) => bones[n].getWorldPosition(new THREE.Vector3());
      const open = ['Index4R', 'Middle4R', 'Ring4R', 'Pinky4R'].map(tip);
      const restQ = bones.Middle2R.quaternion.clone();
      gripFingers(bones, 'R', 1);
      scene.updateMatrixWorld(true);
      ['Index4R', 'Middle4R', 'Ring4R', 'Pinky4R'].forEach((n, i) => {
        // The last joint comes round the far side of the handle (in front of its axis, out of the palm)...
        const q = tip(n).sub(f.pos);
        expect(q.dot(f.palm)).toBeGreaterThan(0.012);
        expect(Math.abs(q.dot(f.fwd))).toBeLessThan(open[i].clone().sub(f.pos).dot(f.fwd) - 0.03);
        // ...wrapped round it, not through it (a 1.5 cm handle, a finger's thickness): 1.8-4 cm from its axis.
        const r = Math.hypot(q.dot(f.palm), q.dot(f.fwd));
        expect(r).toBeGreaterThan(0.018);
        expect(r).toBeLessThan(0.04);
      });
      // The knuckles don't move (the mic's grip is measured from them).
      expect(palmFrame(bones, 'R')!.pos.distanceTo(grip)).toBeLessThan(1e-6);
      gripFingers(bones, 'R', 0);
      expect(bones.Middle2R.quaternion.angleTo(restQ)).toBeLessThan(1e-6);
    }
  });
});
