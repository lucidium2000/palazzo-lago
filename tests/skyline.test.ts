import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';

beforeAll(() => installFakeDom());

const lake = async (detail: 'mobile' | 'quest3' | 'desktop' = 'mobile') => {
  const { buildCity } = await import('../src/client/skyline');
  return buildCity({ ground: -6.6, layout: 'lake', center: new THREE.Vector2(10, -20), seed: 7, hazeNear: 110, hazeFar: 400, mirrorY: -7, detail });
};
const kinds = (g: THREE.BufferGeometry) => {
  const a = g.getAttribute('aInfo') as THREE.BufferAttribute;
  return new Set(Array.from({ length: a.count }, (_, i) => a.getX(i)));
};
const tris = (m: THREE.Mesh) => (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;

describe('the lake skyline', () => {
  it('is three draws: the city with its landmarks, its reflection, the lights', async () => {
    const city = await lake();
    const meshes: THREE.Mesh[] = [];
    city.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    expect(meshes.map((m) => m.name).sort()).toEqual(['city', 'city-reflection', 'skyline-lights']);
    expect(meshes.some((m) => (m as THREE.InstancedMesh).isInstancedMesh)).toBe(false);
    const { KIND } = await import('../src/client/vegas');
    const k = kinds(meshes.find((m) => m.name === 'city')!.geometry);
    for (const want of [KIND.tower, KIND.ground, KIND.boulevard, KIND.sparkle, KIND.led, KIND.mountain]) expect(k.has(want)).toBe(true);
    // The window atlas: 2x anisotropic off desktop (the first city built sets the tier).
    const atlas = (meshes.find((m) => m.name === 'city')!.material as THREE.ShaderMaterial).uniforms.uAtlas.value as THREE.Texture;
    expect(atlas.anisotropy).toBe(2);
  });

  it('draws no floors under towers, and the ground only as its top (and its edge where the lake begins)', async () => {
    const { KIND } = await import('../src/client/vegas');
    const city = await lake();
    const g = (city.group.getObjectByName('city') as THREE.Mesh).geometry;
    const info = g.getAttribute('aInfo') as THREE.BufferAttribute,
      n = g.getAttribute('normal') as THREE.BufferAttribute,
      p = g.getAttribute('position') as THREE.BufferAttribute;
    let towerFloors = 0,
      groundSides = 0,
      shore = 0;
    for (let i = 0; i < info.count; i++) {
      const kind = info.getX(i);
      if (kind === KIND.tower && n.getY(i) < -0.5) towerFloors++;
      if (kind === KIND.ground && Math.abs(n.getY(i)) < 0.5) {
        groundSides++;
        // The far shore's edge, facing the hotel across the water.
        if (n.getZ(i) > 0.5 && Math.abs(p.getZ(i) + 164) < 0.01 && Math.abs(p.getX(i)) < 150) shore++;
      }
    }
    expect(towerFloors).toBe(0);
    expect(shore).toBeGreaterThan(0);
    // Edges only round the outside, not between the hundreds of tiles.
    const groundTops = Array.from({ length: info.count }, (_, i) => i).filter((i) => info.getX(i) === KIND.ground && n.getY(i) > 0.5).length;
    expect(groundSides).toBeLessThan(groundTops / 4);
  });

  it('mirrors only what stands up (never the ground, roads, ridges or black glass), single-sided, nearest surface only', async () => {
    const { KIND } = await import('../src/client/vegas');
    const city = await lake();
    const refl = city.group.getObjectByName('city-reflection') as THREE.Mesh;
    const k = kinds(refl.geometry);
    for (const no of [KIND.ground, KIND.boulevard, KIND.mountain, KIND.glass]) expect(k.has(no)).toBe(false);
    expect(k.has(KIND.tower)).toBe(true);
    const m = refl.material as THREE.ShaderMaterial;
    expect(m.side).toBe(THREE.BackSide);
    expect(m.depthWrite).toBe(true);
    expect(m.blending).toBe(THREE.AdditiveBlending);
    // Its bounds are the mirror image's: below the water.
    expect(refl.geometry.boundingSphere!.center.y).toBeLessThan(-7);
  });

  it('is lighter than it was: Mobile under 30k triangles all told, Quest 3 under 40k', async () => {
    const total = (c: Awaited<ReturnType<typeof lake>>) => {
      let t = 0;
      c.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) t += tris(o as THREE.Mesh);
      });
      return t;
    };
    // (Before: 35k on Mobile, 45k on Quest 3, in five draws.)
    expect(total(await lake('mobile'))).toBeLessThan(30000);
    expect(total(await lake('quest3'))).toBeLessThan(40000);
  });
});
