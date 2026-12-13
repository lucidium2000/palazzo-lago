import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { skipHiddenChildren } from '../src/client/hiddenmatrix';

describe('hidden bodies keep their last world matrices (hiddenmatrix.ts)', () => {
  const setup = () => {
    const scene = new THREE.Scene();
    const group = new THREE.Group();
    scene.add(group);
    skipHiddenChildren(group);
    const a = new THREE.Group();
    const b = new THREE.Group();
    const bone = new THREE.Bone();
    bone.position.set(0, 1, 0);
    b.add(bone);
    group.add(a, b);
    return { scene, group, a, b, bone };
  };

  it('a hidden child is worked out once, then left alone until shown, then brought up to date', () => {
    const { scene, a, b, bone } = setup();
    b.position.set(5, 0, 0);
    b.visible = false;
    scene.updateMatrixWorld();
    // Hidden from the start: still worked out the first time (nothing reads an identity).
    expect(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).toArray()).toEqual([5, 1, 0]);
    b.position.set(9, 0, 0);
    a.position.set(2, 0, 0);
    scene.updateMatrixWorld();
    expect(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).x).toBe(5);
    expect(new THREE.Vector3().setFromMatrixPosition(a.matrixWorld).x).toBe(2);
    // Asked for directly, it's right even while hidden.
    expect(bone.getWorldPosition(new THREE.Vector3()).x).toBe(9);
    b.position.set(12, 0, 0);
    b.visible = true;
    scene.updateMatrixWorld();
    expect(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).toArray()).toEqual([12, 1, 0]);
  });

  it('the group itself still follows its parent', () => {
    const { scene, group, a } = setup();
    group.position.set(0, 0, 3);
    scene.updateMatrixWorld();
    expect(new THREE.Vector3().setFromMatrixPosition(a.matrixWorld).z).toBe(3);
  });
});
