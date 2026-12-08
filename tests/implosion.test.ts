import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';
import { IMPLOSION_TIMES, Implosion, type ImplosionDeps } from '../src/client/finale/implosion';
import { TOWER, gatherPlan, viewSpot } from '../src/client/finale/plan';

/**
 * The finale's implosion: its clock and callbacks, what it adds to the scene and takes away again,
 * how much it spends per quality tier, and that it never touches the camera.
 */

beforeAll(() => installFakeDom());

const STEP = 1 / 30;

function rig(name = 'desktop', extra: Partial<ImplosionDeps> = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 2000);
  // Your place on the police line across the boulevard (finale/plan.ts viewSpot), looking up at the tower.
  const v = viewSpot();
  camera.position.set(v.x, 1.65, v.z);
  camera.rotation.set(v.pitch, v.yaw, 0, 'YXZ');
  scene.add(camera);
  scene.updateMatrixWorld(true);
  const plays: string[] = [];
  const buzz: number[] = [];
  const d: ImplosionDeps = {
    scene,
    camera,
    quality: { name },
    inXR: () => false,
    sound: { play: (n: string) => plays.push(n) },
    haptic: (s: number) => buzz.push(s),
    ...extra,
  };
  return { scene, camera, plays, buzz, im: new Implosion(d) };
}

const run = (im: Implosion, seconds: number, each?: (t: number) => void) => {
  for (let t = 0; t < seconds; t += STEP) {
    im.update(STEP);
    each?.(t + STEP);
  }
};

describe('the sequence', () => {
  it("primed, its centre and reach are what the ending's plan assumes (the line is placed from them)", () => {
    const { im } = rig();
    im.prime();
    expect(im.center.x).toBeCloseTo(TOWER.center.x, 0);
    expect(im.center.z).toBeCloseTo(TOWER.center.z, 0);
    expect(Math.abs(im.center.y - TOWER.center.y)).toBeLessThan(2);
    expect(im.dangerRadius).toBe(TOWER.danger);
    expect(im.dustReach).toBe(TOWER.dustReach);
    const a = gatherPlan(im.center, im.dangerRadius),
      b = gatherPlan(TOWER.center, TOWER.danger);
    expect(a.spot).toEqual(b.spot);
    expect(a.lineZ).toBe(b.lineZ);
    expect(a.yaw).toBeCloseTo(b.yaw, 6);
    expect(a.pitch).toBeCloseTo(b.pitch, 2);
    im.dispose();
  });

  it('times add up, ~45-60 s in all', () => {
    const T = IMPLOSION_TIMES;
    expect(T.charges + T.collapse + T.dust).toBeCloseTo(T.total, 6);
    expect(T.total).toBeGreaterThanOrEqual(45);
    expect(T.total).toBeLessThanOrEqual(60);
  });

  it('goes idle, primed, charges, collapse, dust, done on time, each callback once', () => {
    const { im } = rig();
    expect(im.phase).toBe('idle');
    im.update(1);
    expect(im.phase).toBe('idle');
    im.prime();
    im.prime();
    expect(im.phase).toBe('primed');
    const calls = { charges: [] as number[], collapsed: [] as number[], settled: [] as number[] };
    let clock = 0;
    im.fire({ delay: 1, onCharges: () => calls.charges.push(clock), onCollapsed: () => calls.collapsed.push(clock), onSettled: () => calls.settled.push(clock) });
    // A second fire is ignored.
    im.fire({ onCharges: () => calls.charges.push(-1) });
    const seen: [string, number][] = [];
    let last = -1;
    run(im, 1 + IMPLOSION_TIMES.total + 5, (t) => {
      clock = t;
      if (!seen.length || seen[seen.length - 1][0] !== im.phase) seen.push([im.phase, t]);
      expect(im.progress).toBeGreaterThanOrEqual(last);
      last = im.progress;
    });
    expect(seen.map((s) => s[0])).toEqual(['primed', 'charges', 'collapse', 'dust', 'done']);
    const at = Object.fromEntries(seen.map(([p, t]) => [p, t]));
    const T = IMPLOSION_TIMES;
    expect(at.charges).toBeCloseTo(1, 1);
    expect(at.collapse).toBeCloseTo(1 + T.charges, 1);
    expect(at.dust).toBeCloseTo(1 + T.charges + T.collapse, 1);
    expect(at.done).toBeCloseTo(1 + T.total, 1);
    expect(calls.charges.length).toBe(1);
    expect(calls.collapsed.length).toBe(1);
    expect(calls.settled.length).toBe(1);
    expect(calls.collapsed[0]).toBeCloseTo(at.dust, 1);
    expect(calls.settled[0]).toBeCloseTo(at.done, 1);
    expect(im.progress).toBe(1);
  });

  it('fires without being primed first, and with no delay starts at once', () => {
    const { im } = rig('mobile');
    let n = 0;
    im.fire({ onCharges: () => n++ });
    expect(im.phase).toBe('charges');
    expect(n).toBe(1);
  });

  it('pops, glass and rumble play (the game samples standing in without WebAudio), the pad shakes', () => {
    const { im, plays, buzz } = rig();
    im.fire();
    run(im, IMPLOSION_TIMES.charges + IMPLOSION_TIMES.collapse);
    expect(plays.filter((p) => p === 'thunk').length).toBeGreaterThan(10);
    expect(plays).toContain('shatter');
    expect(buzz.length).toBeGreaterThan(10);
    expect(Math.max(...buzz)).toBeGreaterThan(0.8);
  });

  it('never moves or turns the camera', () => {
    const { im, camera } = rig();
    const before = camera.matrixWorld.clone();
    const p = camera.position.clone(),
      q = camera.quaternion.clone();
    im.fire();
    run(im, IMPLOSION_TIMES.total + 1, () => camera.updateMatrixWorld());
    expect(camera.position.equals(p)).toBe(true);
    expect(camera.quaternion.equals(q)).toBe(true);
    expect(camera.matrixWorld.equals(before)).toBe(true);
  });
});

describe('the tower comes down', () => {
  const standing = (scene: THREE.Scene) => {
    const mesh = scene.getObjectByName('implosion-tower') as THREE.InstancedMesh;
    const m = new THREE.Matrix4(),
      p = new THREE.Vector3(),
      q = new THREE.Quaternion(),
      s = new THREE.Vector3();
    let top = -Infinity,
      shown = 0;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (m.elements.slice(0, 11).every((e) => e === 0)) continue;
      m.decompose(p, q, s);
      shown++;
      top = Math.max(top, p.y);
    }
    return { top, shown, total: mesh.count };
  };

  it('stands whole when primed, and is rubble by the end of the collapse', () => {
    const { im, scene } = rig();
    im.prime();
    const up = standing(scene);
    expect(up.top).toBeGreaterThan(100);
    expect(up.shown).toBe(up.total);
    im.fire();
    run(im, IMPLOSION_TIMES.charges + 1);
    // A second in, it has started down but is still mostly standing.
    const going = standing(scene);
    expect(going.top).toBeLessThan(up.top);
    expect(going.top).toBeGreaterThan(80);
    run(im, IMPLOSION_TIMES.collapse);
    const down = standing(scene);
    expect(down.top).toBeLessThan(25);
    expect(down.shown).toBeLessThan(down.total);
    expect(im.center.y).toBeGreaterThan(20);
    expect(im.dangerRadius).toBeGreaterThan(40);
  });
});

describe('what it costs', () => {
  it('scales its particles and pieces with the quality tier', () => {
    const c = Object.fromEntries(['desktop', 'quest3', 'quest2', 'mobile'].map((n) => [n, rig(n).im.counts]));
    expect(c.desktop.puffs).toBeGreaterThan(c.quest3.puffs);
    expect(c.quest3.puffs).toBeGreaterThan(c.quest2.puffs);
    expect(c.desktop.puffs).toBeGreaterThanOrEqual(500);
    expect(c.quest2.puffs).toBeLessThanOrEqual(250);
    expect(c.desktop.motes).toBeGreaterThan(c.mobile.motes);
    expect(c.desktop.sparks).toBeGreaterThan(c.quest2.sparks);
  });

  it('fills its pool without going over, on every tier', () => {
    for (const n of ['desktop', 'quest3', 'quest2', 'mobile']) {
      const { im } = rig(n);
      im.fire();
      let peak = 0;
      run(im, IMPLOSION_TIMES.charges + IMPLOSION_TIMES.collapse + 6, () => (peak = Math.max(peak, im.counts.puffsLive)));
      expect(im.counts.chunks).toBeGreaterThan(30);
      expect(peak).toBeLessThanOrEqual(im.counts.puffs);
      expect(peak).toBeGreaterThan(im.counts.puffs * 0.5);
    }
  });

  it('a handful of draws: the tower, the rubble, dust, sparks, motes, the street, the sign', () => {
    const { im, scene } = rig();
    im.prime();
    const draws: THREE.Object3D[] = [];
    scene.getObjectByName('implosion')!.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) draws.push(o);
    });
    expect(draws.length).toBeLessThanOrEqual(8);
  });
});

describe('dispose', () => {
  it('takes away everything it added, and frees every material, geometry and texture', () => {
    const { im, scene } = rig();
    const before = scene.children.slice();
    im.fire();
    run(im, 8);
    const mats = new Set<THREE.Material>(),
      geos = new Set<THREE.BufferGeometry>(),
      texs = new Set<THREE.Texture>();
    scene.getObjectByName('implosion')!.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.material) return;
      geos.add(m.geometry);
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        mats.add(mat);
        for (const v of Object.values((mat as THREE.ShaderMaterial).uniforms ?? {})) if ((v.value as THREE.Texture)?.isTexture) texs.add(v.value as THREE.Texture);
        const map = (mat as THREE.MeshBasicMaterial).map;
        if (map) texs.add(map);
      }
    });
    expect(mats.size).toBeGreaterThanOrEqual(6);
    const freed = new Set<unknown>();
    for (const x of [...mats, ...geos, ...texs]) x.addEventListener('dispose', () => freed.add(x));
    im.dispose();
    expect(scene.children).toEqual(before);
    for (const x of [...mats, ...geos, ...texs]) expect(freed.has(x)).toBe(true);
    // Nothing happens after.
    im.update(1);
    im.fire();
    expect(scene.children).toEqual(before);
  });
});

describe('with the entrance city', () => {
  const strip = async () => {
    const { buildCity } = await import('../src/client/skyline');
    return buildCity({ ground: -0.08, layout: 'strip', center: new THREE.Vector2(300, 0), seed: 41, hazeNear: 70, hazeFar: 380, name: 'skyline-entrance', detail: 'mobile' });
  };

  it('the city tags its hotel tower, and the implosion swaps it for its own and back', async () => {
    const city = await strip();
    const tag = city.group.userData.hotelTower;
    expect(tag.boxes.length).toBeGreaterThanOrEqual(3);
    const main = tag.boxes[0];
    expect(main.x).toBe(300);
    expect(main.sy).toBe(118);
    const { scene, im } = rig('quest3');
    scene.add(city.group);
    const hole = tag.hole;
    expect(hole.min.x).toBeGreaterThan(hole.max.x);
    im.prime();
    // The hole takes the whole tower, every corner of it.
    expect(hole.min.x).toBeLessThan(main.x - main.sx / 2);
    expect(hole.max.x).toBeGreaterThan(main.x + main.sx / 2);
    expect(hole.max.y).toBeGreaterThan(main.y + main.sy / 2);
    expect(hole.min.y).toBeLessThan(main.y - main.sy / 2);
    // Only the hotel's own boxes (by their seeds), never half a neighbour's.
    expect([hole.seeds.x, hole.seeds.y, hole.seeds.z]).toEqual(expect.arrayContaining([main.seed]));
    expect(hole.seeds.w).toBe(-9);
    // Its pieces wear the city's own windows.
    const chunks = scene.getObjectByName('implosion-tower') as THREE.Mesh;
    const cityMat = (city.group.getObjectByName('city') as THREE.Mesh).material as THREE.ShaderMaterial;
    expect((chunks.material as THREE.ShaderMaterial).uniforms.uAtlas.value).toBe(cityMat.uniforms.uAtlas.value);
    // Put away before it fires: the city's tower is back.
    im.dispose();
    expect(hole.min.x).toBeGreaterThan(hole.max.x);
    expect(hole.seeds.x).toBe(-9);
  });

  it('once fired the tower stays gone after dispose; restore brings it back', async () => {
    const city = await strip();
    const { scene, im } = rig('mobile');
    scene.add(city.group);
    const hole = city.group.userData.hotelTower.hole;
    im.fire();
    run(im, 3);
    im.dispose();
    expect(hole.min.x).toBeLessThan(hole.max.x);
    im.restore();
    expect(hole.min.x).toBeGreaterThan(hole.max.x);
  });

  it("the city's shader drops what's inside the hole", async () => {
    const city = await strip();
    const mat = (city.group.getObjectByName('city') as THREE.Mesh).material as THREE.ShaderMaterial;
    expect(mat.vertexShader).toContain('uHoleMin');
    expect(mat.vertexShader).toContain('uHoleSeeds');
    expect(mat.uniforms.uHoleMin).toBeDefined();
  });
});
