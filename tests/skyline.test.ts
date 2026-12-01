import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';

beforeAll(() => installFakeDom());

describe('the lake skyline', () => {
  it("the reflection draws only what stands up: no ground or road tiles (they'd be discarded pixel by pixel)", async () => {
    const { buildCity } = await import('../src/client/skyline');
    const { KIND } = await import('../src/client/vegas');
    const city = buildCity({ ground: -6.6, layout: 'lake', center: new THREE.Vector2(10, -20), seed: 7, hazeNear: 110, hazeFar: 400, mirrorY: -7, detail: 'mobile' });
    const mesh = city.group.getObjectByName('city') as THREE.InstancedMesh;
    const refl = city.group.getObjectByName('city-reflection') as THREE.InstancedMesh;
    const kinds = (m: THREE.InstancedMesh) => {
      const a = m.geometry.getAttribute('aInfo') as THREE.InstancedBufferAttribute;
      return Array.from({ length: m.count }, (_, i) => a.getX(i));
    };
    const flat = (k: number) => k === KIND.ground || k === KIND.boulevard;
    const all = kinds(mesh);
    expect(all.some(flat)).toBe(true);
    const mirrored = kinds(refl);
    expect(mirrored.some(flat)).toBe(false);
    expect(mirrored.length).toBe(all.filter((k) => !flat(k)).length);
    // Each mirrored instance is the same box as its original.
    const a = new THREE.Matrix4(),
      b = new THREE.Matrix4();
    const firstUp = all.findIndex((k) => !flat(k));
    mesh.getMatrixAt(firstUp, a);
    refl.getMatrixAt(0, b);
    expect(b.equals(a)).toBe(true);
  });
});
