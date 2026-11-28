import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { swingForward } from '../src/client/people';

/*
 * Guests flapping their arms on the casino floor: the talking hands (and the
 * drink and phone holds) turned the arm bones about their own local X axis.
 * On five of the six character models that axis points forward along the
 * body, so the "gesture" swung the arms out to the sides, back and forth: a
 * flap. swingForward turns a bone about the body's side-to-side axis instead,
 * the same on every model.
 */

/** A shoulder and an arm hanging down, with the bone's local axes rolled by `roll` (as the models' differ). */
function arm(yaw: number, roll: THREE.Euler) {
  const root = new THREE.Object3D();
  root.rotation.y = yaw;
  const shoulder = new THREE.Object3D();
  shoulder.position.set(0.2, 1.4, 0);
  root.add(shoulder);
  const upper = new THREE.Bone();
  upper.quaternion.setFromEuler(roll);
  shoulder.add(upper);
  const elbow = new THREE.Bone();
  // Down from the shoulder (world), whatever the bone's own axes.
  elbow.position.copy(new THREE.Vector3(0, -0.28, 0).applyQuaternion(upper.quaternion.clone().invert()));
  upper.add(elbow);
  root.updateMatrixWorld(true);
  return { root, upper, elbow };
}

describe('arm gestures (swingForward)', () => {
  const rolls = [new THREE.Euler(0, 0, 0), new THREE.Euler(0, Math.PI / 2, 0), new THREE.Euler(0.3, -Math.PI / 2, 1.2), new THREE.Euler(Math.PI, 0.4, -0.7)];
  for (const yaw of [0, 1.1, -2.5]) {
    it(`swings the arm forward, never sideways, on any bone axes (yaw ${yaw})`, () => {
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      for (const roll of rolls) {
        const { upper, elbow } = arm(yaw, roll);
        const a = elbow.getWorldPosition(new THREE.Vector3());
        swingForward(upper, side, 0.6);
        const d = elbow.getWorldPosition(new THREE.Vector3()).sub(a);
        expect(d.dot(fwd)).toBeCloseTo(0.28 * Math.sin(0.6), 4);
        expect(Math.abs(d.dot(side))).toBeLessThan(1e-6);
        // Up a little as it comes forward (a rotation, not a slide).
        expect(d.y).toBeGreaterThan(0);
      }
    });
  }

  it("a plain local rotateX (what the talking hands did) can swing the arm sideways", () => {
    // The trap this replaces: on a bone whose local X points forward, rotateX moves the elbow out to the side.
    const { upper, elbow } = arm(0, new THREE.Euler(0, Math.PI / 2, 0));
    const a = elbow.getWorldPosition(new THREE.Vector3());
    upper.rotateX(0.6);
    upper.updateMatrixWorld(true);
    const d = elbow.getWorldPosition(new THREE.Vector3()).sub(a);
    expect(Math.abs(d.x)).toBeGreaterThan(0.1);
    expect(Math.abs(d.z)).toBeLessThan(1e-6);
  });
});
