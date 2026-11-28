import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { handTrackPose } from '../src/client/fingers';

/** A fake tracked hand: wrist at the origin, fingers along -Z, curled by `bend` radians per joint. */
function hand(bend: number, opts: { metacarpals?: boolean } = {}) {
  const root = new THREE.Group() as THREE.Group & { joints: Record<string, THREE.Object3D> };
  root.joints = {};
  const put = (n: string, p: THREE.Vector3) => {
    const o = new THREE.Object3D();
    o.position.copy(p);
    root.add(o);
    root.joints[n] = o;
  };
  put('wrist', new THREE.Vector3());
  const thumb = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];
  thumb.forEach((n, i) => put(n, new THREE.Vector3(0.02 + i * 0.015, 0, -0.02 - i * 0.015)));
  for (const [k, f] of ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'].entries()) {
    const x = 0.02 - k * 0.015;
    const p = new THREE.Vector3(x, 0, -0.03);
    if (opts.metacarpals !== false) put(`${f}-metacarpal`, new THREE.Vector3(x, 0, -0.01));
    put(`${f}-phalanx-proximal`, p.clone().setZ(-0.08));
    // Knuckle onward: each bone turns `bend` further down toward the palm.
    let at = new THREE.Vector3(x, 0, -0.08);
    let ang = 0;
    for (const [n, len] of [['phalanx-intermediate', 0.04], ['phalanx-distal', 0.025], ['tip', 0.02]] as const) {
      ang += bend;
      at = at.clone().add(new THREE.Vector3(0, -Math.sin(ang) * len, -Math.cos(ang) * len));
      put(`${f}-${n}`, at);
    }
  }
  root.updateMatrixWorld(true);
  return root;
}
const avg = (p: number[]) => (p[1] + p[2] + p[3] + p[4]) / 4;

describe('hand-tracked fist', () => {
  it('an open hand is open, a fist is a fist', () => {
    expect(avg(handTrackPose(hand(0))!)).toBeLessThan(0.3);
    expect(avg(handTrackPose(hand(1.35))!)).toBeGreaterThan(0.6);
  });
  it('still reads a fist when the runtime leaves out the metacarpal joints', () => {
    expect(avg(handTrackPose(hand(1.35, { metacarpals: false }))!)).toBeGreaterThan(0.6);
    expect(avg(handTrackPose(hand(0, { metacarpals: false }))!)).toBeLessThan(0.3);
  });
});
