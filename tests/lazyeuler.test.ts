import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { lazyEuler } from '../src/client/lazyeuler';

describe('bones work their Euler angles out only when asked (lazyeuler.ts)', () => {
  it('reads exactly what three would have, after any quaternion change', () => {
    const plain = new THREE.Bone();
    const lazy = new THREE.Bone();
    lazyEuler(lazy);
    const steps: ((o: THREE.Object3D) => void)[] = [
      (o) => o.quaternion.setFromAxisAngle(new THREE.Vector3(1, 2, 3).normalize(), 0.7),
      (o) => o.rotateX(0.3),
      (o) => o.quaternion.copy(new THREE.Quaternion(0.1, 0.2, 0.3, 0.9).normalize()),
      (o) => o.quaternion.fromArray([0, 0.38268343, 0, 0.92387953]),
      (o) => o.quaternion.slerp(new THREE.Quaternion(0.5, 0.5, 0.5, 0.5), 0.4),
    ];
    for (const s of steps) {
      s(plain);
      s(lazy);
      expect(lazy.rotation.x).toBeCloseTo(plain.rotation.x, 12);
      expect(lazy.rotation.y).toBeCloseTo(plain.rotation.y, 12);
      expect(lazy.rotation.z).toBeCloseTo(plain.rotation.z, 12);
    }
  });

  it('setting the angles still turns the quaternion; copying a bone still works', () => {
    const b = new THREE.Bone();
    lazyEuler(b);
    b.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1);
    b.rotation.x = 0.5;
    const ref = new THREE.Object3D();
    ref.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1);
    ref.rotation.x = 0.5;
    expect(b.quaternion.angleTo(ref.quaternion)).toBeLessThan(1e-6);
    b.rotation.set(0.1, 0.2, 0.3);
    expect(b.quaternion.angleTo(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.2, 0.3)))).toBeLessThan(1e-6);
    const c = new THREE.Bone().copy(b);
    expect(c.quaternion.angleTo(b.quaternion)).toBeLessThan(1e-6);
    expect(c.rotation.y).toBeCloseTo(0.2, 9);
  });
});
