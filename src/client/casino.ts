import * as THREE from 'three';
import { registerSky } from './lastnight/sky';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { Quality } from './quality';
import { canvas, carpet, damask, floorTile, lakeReflection, marble, radial, toTexture, wood } from './textures';
import { buildCity } from './skyline';
import { textSign } from './panel';
import { bakeStatic, batchSprites } from './merge';
import { assets } from './assets';
import { buildCanopy, buildCeiling, buildPilasters } from './hall';
import { inArcade, onPromenade } from './areas/promenadeplan';
import { onEntrance } from './areas/entranceplan';
import { FOUL_X, onBowling } from './bowling/plan';

/**
 * The casino hall: an original resort interior in an Italian-lakeside style.
 * Static pieces are merged per material to keep draw calls low on Quest.
 */

export const HALL = { w: 36, d: 28, h: 6 };
/** The slot bank faces back toward the entrance, on a diagonal. */
export const SLOTS_YAW = -0.8;
const SLOTS_FWD = new THREE.Vector3(Math.sin(SLOTS_YAW), 0, Math.cos(SLOTS_YAW));

export const ROTUNDA = { x: 0, z: 2, r: 4.6, h: 8.5 };
/** The doorway in the west wall to the poker room (see pokerroom.ts). */
export const POKER_DOOR = { z0: -0.8, z1: 0.8, h: 2.6 };

export const POSITIONS = {
  start: new THREE.Vector3(0, 0, 12.6),
  roulette: new THREE.Vector3(-8.2, 0, 1.5),
  slots: new THREE.Vector3(8.8, 0, 4.4),
  craps: new THREE.Vector3(-7.5, 0, -7),
};

/** Collects static geometry by material and merges it into one mesh each. */
class Batcher {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m: THREE.Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(g);
  }
  build(parent: THREE.Object3D, shadows: boolean) {
    for (const [mat, geos] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.receiveShadow = shadows;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
  }
}

const M = (x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
    new THREE.Vector3(sx, sy, sz),
  );

export interface Casino {
  root: THREE.Group;
  floor: THREE.Mesh;
  columns: [number, number][];
  planters: [number, number][];
  doorsOpen(): number;
  fountainLevel(): number;
  fountainAnchor: THREE.Object3D;
  update(t: number, player?: THREE.Vector3): void;
  /** First light for the Last Night: 0 = deep night, 1 = dawn (outdoors and the suite). */
  setDawn(k: number): void;
  /**
   * Captures each area's own reflections (a cube render from inside it, prefiltered for PBR)
   * and uses them as the environment map there instead of the generic HDRI. One-time cost,
   * behind the loading screen; call again only if an area's lighting changes for good.
   * `setZone` must show/hide the resort's parts as the frame loop's zone culling would for a
   * viewer standing at that spot; `hide` are things never to reflect (people, your own body).
   */
  captureReflections(setZone: (feet: THREE.Vector3) => void, hide: THREE.Object3D[], only?: EnvZone, onProgress?: (i: number, n: number, zone: EnvZone) => void): Promise<number>;
}

/** The areas that get their own captured reflections. */
export type EnvZone = 'casino' | 'hotel' | 'terrace' | 'pool' | 'suite' | 'promenade' | 'entrance' | 'bowling';
/** Where each area's reflections are captured from (eye height). */
const ENV_PROBES: Record<EnvZone, THREE.Vector3> = {
  casino: new THREE.Vector3(0, 1.8, 7.5),
  hotel: new THREE.Vector3(36, 1.7, 6),
  terrace: new THREE.Vector3(0, 1.7, -16.4),
  pool: new THREE.Vector3(36, 1.6, -12),
  suite: new THREE.Vector3(594, 1.5, 0),
  // The middle of the concourse: the food court, the shop fronts and the skylights all round.
  promenade: new THREE.Vector3(-616, 1.7, -1.5),
  // Out front under the porte-cochère, between the doors and the cars at the curb.
  entrance: new THREE.Vector3(298, 1.7, 4.2),
  // Palazzo Lanes: on the approaches, looking down the lanes at the lit fascia (what the boards mirror).
  bowling: new THREE.Vector3(FOUL_X + 1.5, 1.2, 0),
};
export function envZoneAt(f: THREE.Vector3): EnvZone {
  if (onPromenade(f.x)) return 'promenade';
  if (onEntrance(f.x)) return 'entrance';
  if (onBowling(f.x)) return 'bowling';
  if (f.x > 500) return 'suite';
  if (f.x > 21 && f.z < -0.2) return 'pool';
  if (f.x > 17.5) return 'hotel';
  if (f.z < -14.2) return 'terrace';
  return 'casino';
}

/** The terrace sits at floor level outside the French doors; the lake is far below. */
export const TERRACE = { x0: -10, x1: 10, z0: -18.2, z1: -14 };
const LAKE_Y = -7;
const DOOR_H = 3.6;

/** Walkable areas, obstacles and floor surfaces of the hall itself. */
export function registerHall(world: import('./world').World, c: Casino) {
  world.addWalkable(-17.7, 17.7, -13.7, 13.7);
  world.addWalkable(-1.45, 1.45, -14.8, -13.2);
  world.addWalkable(TERRACE.x0 + 0.35, TERRACE.x1 - 0.35, TERRACE.z0 + 0.35, -14.35);
  // Columns stand on square marble plinths (0.95 m); planters are gilded urns.
  for (const [x, z] of c.columns) world.addBox(x, z, 0.95, 0.95, 0, 'column');
  for (const [x, z] of c.planters) world.addCircle(x, z, 0.45, 'planter');
  // The rotunda fountain (its basin's lip).
  world.addCircle(ROTUNDA.x, ROTUNDA.z, 1.55, 'fountain');
  // Window sills on the north wall (all but the middle bay, which is the doors).
  for (const wx of [-12, -6, 6, 12]) world.addBox(wx, -HALL.d / 2 + 0.38, 3.7, 0.2, 0, 'wall');
  // Lanterns either side of the terrace doors.
  for (const lx of [-2.4, 2.4]) world.addCircle(lx, TERRACE.z1 - 0.3, 0.12, 'lamp');
  world.addSurface('carpet', -12, -3, -11, 6);
  world.addSurface('carpet', 5.6, 13.6, -0.3, 8.7);
  world.addSurface('stone', -12, 12, -20, -14.05);
}

export function buildCasino(scene: THREE.Scene, renderer: THREE.WebGLRenderer, q: Quality): Casino {
  const root = new THREE.Group();
  root.name = 'casino';
  scene.add(root);
  const tex = q.texSize;
  const aniso = Math.min(q.anisotropy, renderer.capabilities.getMaxAnisotropy());

  // --- Lighting -----------------------------------------------------------------
  scene.background = new THREE.Color(0x120c08);
  // The generic HDRI lights the first capture of each area's own reflections (see captureReflections),
  // and stays as the fallback.
  let baseEnv: THREE.Texture | null = assets.envHdr ? hdrEnvironment(renderer, assets.envHdr) : warmEnvironment(renderer);
  scene.environment = baseEnv;
  const envs: Partial<Record<EnvZone, THREE.Texture>> = {};
  scene.environmentIntensity = 0.6;
  const hemi = new THREE.HemisphereLight(0xffdcae, 0x3a1810, 0.42);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffe6c4, 0.8);
  key.position.set(-4, 12, 6);
  key.target.position.set(-2, 0, 0);
  scene.add(key, key.target);
  if (q.shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -14;
    c.right = 14;
    c.top = 12;
    c.bottom = -12;
    c.near = 1;
    c.far = 30;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
  }
  const pools: [number, number][] = [
    [POSITIONS.roulette.x, POSITIONS.roulette.z - 1.2],
    [POSITIONS.slots.x + SLOTS_FWD.x * 1.2, POSITIONS.slots.z + SLOTS_FWD.z * 1.2],
    [ROTUNDA.x, ROTUNDA.z],
    [POSITIONS.craps.x, POSITIONS.craps.z - 1],
    [0, 10],
    [11, 8],
  ];
  pools.slice(0, q.pointLights).forEach(([x, z]) => {
    const l = new THREE.PointLight(0xffc98a, 16, 11, 1.6);
    l.position.set(x, 4.0, z);
    scene.add(l);
  });

  // --- Materials ------------------------------------------------------------------
  const floorTex = toTexture(floorTile(tex / 2, assets.image('marble')), { aniso });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(HALL.w / 2, HALL.d / 2);
  const floorMaps = assets.pbr('marble', [HALL.w / 2, HALL.d / 2]);
  const floorMat = new THREE.MeshPhysicalMaterial({
    map: floorTex,
    // Scanned marble relief and polish variation (Poly Haven), one per tile.
    normalMap: floorMaps?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: floorMaps?.roughnessMap ?? null,
    roughness: floorMaps ? 0.32 : 0.12,
    metalness: 0,
    clearcoat: q.name === 'desktop' ? 0.6 : 0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.3,
    // A touch darker than raw cream marble so light pools and reflections read.
    color: new THREE.Color(0.82, 0.8, 0.77),
  });
  const carpetTex = toTexture(carpet(tex / 2), { aniso });
  carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping;
  // Woven loop pile: a scanned carpet's relief and roughness (Poly Haven "Dirty Carpet", 60 cm per
  // repeat; carpet UVs are 2.4 m) under the drawn pattern, so it catches the light like real tufts.
  const pile = assets.pbr('carpetweave', 4) ?? assets.pbr('velvet', 7);
  const carpetMat = new THREE.MeshStandardMaterial({
    map: carpetTex,
    roughness: 1,
    roughnessMap: pile?.roughnessMap ?? null,
    envMapIntensity: 0.3,
    normalMap: pile?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.9, 0.9),
  });
  // Walls: warm plaster framing gilded panels of silk jacquard (Poly Haven "Floral Jacquard",
  // recoloured to champagne gold), over a raised-panel walnut wainscot. The panels and their
  // mouldings are real geometry, merged into the fabric, gold and walnut batches.
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf0e4ca, roughness: 0.82, envMapIntensity: 0.45 });
  const jac = assets.pbr('jacquard', 1);
  // Lifts the champagne silk so the panels don't darken the room.
  const FABRIC_TINT = new THREE.Color(1.4, 1.34, 1.24);
  const fabricMat = jac?.map
    ? q.name === 'desktop'
      ? new THREE.MeshPhysicalMaterial({ map: jac.map, color: FABRIC_TINT, roughnessMap: jac.roughnessMap, roughness: 0.9, envMapIntensity: 0.5, sheen: 0.55, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xffe6b8) })
      : new THREE.MeshStandardMaterial({ map: jac.map, color: FABRIC_TINT, roughnessMap: jac.roughnessMap, roughness: 0.85, envMapIntensity: 0.55 })
    : (() => {
        const t = toTexture(damask(1024), { aniso });
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
      })();
  const woodTex = toTexture(wood(512), { aniso });
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  const woodMat = assets.material('walnut', { repeat: [6, 1], rough: 0.7, envIntensity: 0.8, fallback: () => new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.4, envMapIntensity: 0.8 }) });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.28, envMapIntensity: 1.4 });
  const columnTex = toTexture(marble(tex / 4, 'cream', 9), { aniso });
  columnTex.wrapS = columnTex.wrapT = THREE.RepeatWrapping;
  columnTex.repeat.set(2, 3);
  const columnMat = assets.material('marble', { repeat: [1.5, 2.5], rough: 0.4, normal: 0.4, envIntensity: 1.1, fallback: () => new THREE.MeshStandardMaterial({ map: columnTex, roughness: 0.18, envMapIntensity: 1.1 }) });
  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0xe8d6b4, roughness: 0.7, emissive: 0x3a2410, emissiveIntensity: 0.45 });
  // Softly lit brass for the rails: the room glows a little at night.
  const goldGlow = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.3, emissive: 0xb07020, emissiveIntensity: 0.55 });
  const darkMarbleTex = toTexture(marble(256, 'dark', 4), { aniso });
  const darkMarble = assets.material('darkmarble', { repeat: 1, rough: 0.45, tint: 0x9a7a6a, envIntensity: 1.1, fallback: () => new THREE.MeshStandardMaterial({ map: darkMarbleTex, roughness: 0.2 }) });
  // Column plinths in polished honey marble (they read as black boxes in dark stone).
  const plinthMat = assets.material('marble', { repeat: [0.7, 0.45], rough: 0.3, normal: 0.3, tint: 0xcfae8c, envIntensity: 1.3, fallback: () => new THREE.MeshStandardMaterial({ map: toTexture(marble(256, 'honey', 6)), roughness: 0.2 }) });

  const batch = new Batcher();
  const box = new THREE.BoxGeometry(1, 1, 1);
  // Box UVs scaled per-face are not needed for these solids; textures are noisy enough.

  // --- Floor ----------------------------------------------------------------------
  // Polished marble mirrors the room (desktop): a planar reflection at quarter resolution
  // (soft, like real polished stone), faded by a mask so the carpets don't reflect.
  const mirror = q.name === 'desktop' ? marbleReflection(HALL.w, HALL.d) : null;
  if (mirror) root.add(mirror);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALL.w, HALL.d), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = q.shadows;
  floor.name = 'floor';
  root.add(floor);

  const carpetPatch = (x: number, z: number, w: number, d: number) => {
    const g = new THREE.PlaneGeometry(w, d);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / 2.4), uv.getY(i) * (d / 2.4));
    const mesh = new THREE.Mesh(g, carpetMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.004, z);
    mesh.receiveShadow = q.shadows;
    root.add(mesh);
    // Gold border strip.
    for (const [bx, bz, bw, bd] of [
      [x, z - d / 2, w + 0.12, 0.12],
      [x, z + d / 2, w + 0.12, 0.12],
      [x - w / 2, z, 0.12, d],
      [x + w / 2, z, 0.12, d],
    ]) {
      batch.add(box, gold, M(bx, 0.006, bz, 0, bw, 0.012, bd));
    }
  };
  carpetPatch(-7.5, -2.5, 9, 17);
  carpetPatch(9.6, 4.2, 8, 9);

  // --- Walls ----------------------------------------------------------------------
  const { w: W, d: D, h: H } = HALL;
  const wallPanel = (x: number, z: number, len: number, ry: number, y0 = 0, y1 = H) => {
    const h = y1 - y0;
    const g = new THREE.PlaneGeometry(len, h);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (len / 1.6), uv.getY(i) * (h / 1.6));
    batch.add(g, wallMat, M(x, y0 + h / 2, z, ry));
  };
  // Fabric panels in gilded frames between the pilasters, and raised walnut panels in the
  // wainscot below them. `along` is world x (ry 0 / π) or z (ry ±π/2); bays are `B` apart from
  // `o` (the pilaster spacing), clipped to the free stretches of wall.
  const bays = (ry: number, fixed: number, o: number, B: number, ranges: [number, number][], fabric: boolean, wainscot = true) => {
    const inward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    const alongX = Math.abs(inward.z) > 0.5;
    const at = (a: number, off: number): [number, number] => (alongX ? [a, fixed + inward.z * off] : [fixed + inward.x * off, a]);
    const hw = B / 2 - 0.45;
    // A rectangle frame of gilt moulding (or walnut) around a panel.
    const frame = (a: number, w: number, y0: number, y1: number, off: number, t: number, dep: number, mat: THREE.Material) => {
      const [cx, cz] = at(a, off);
      batch.add(box, mat, M(cx, y0 + t / 2, cz, ry, w + t, t, dep));
      batch.add(box, mat, M(cx, y1 - t / 2, cz, ry, w + t, t, dep));
      for (const sgn of [-1, 1]) {
        const [sx, sz] = at(a + (sgn * w) / 2, off);
        batch.add(box, mat, M(sx, (y0 + y1) / 2, sz, ry, t, y1 - y0, dep));
      }
    };
    for (let k = -1; o + k * B < 40; k++) {
      const c = o + (k + 0.5) * B;
      for (const [r0, r1] of ranges) {
        const a0 = Math.max(c - hw, r0 + 0.25),
          a1 = Math.min(c + hw, r1 - 0.25);
        if (a1 - a0 < 1) continue;
        const a = (a0 + a1) / 2,
          w = a1 - a0;
        if (fabric) {
          for (const [y0, y1] of [[1.38, 4.42], [4.72, 5.42]] as const) {
            const g = new THREE.PlaneGeometry(w, y1 - y0);
            const uv = g.attributes.uv as THREE.BufferAttribute;
            // 0.51 x 0.77 m per repeat of the scan (twice its real size: a bolder, palace-scale damask).
            for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - 0.5) * (w / 0.506), (uv.getY(i) * (y1 - y0) + y0) / 0.768);
            const [cx, cz] = at(a, 0.012);
            batch.add(g, fabricMat, M(cx, (y0 + y1) / 2, cz, ry));
            frame(a, w, y0 - 0.03, y1 + 0.03, 0.026, 0.05, 0.03, gold);
          }
        }
        if (!wainscot) continue;
        // Raised walnut panel in the wainscot, with a fine gilt bead.
        const [px, pz] = at(a, 0.112);
        batch.add(box, woodMat, M(px, 0.6, pz, ry, w, 0.56, 0.025));
        frame(a, w + 0.02, 0.31, 0.89, 0.123, 0.018, 0.014, gold);
      }
    }
  };
  // Wainscot + rails along a wall segment.
  const trim = (x: number, z: number, len: number, ry: number) => {
    const inward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    const at = (off: number) => [x + inward.x * off, z + inward.z * off] as const;
    const [wx, wz] = at(0.05);
    batch.add(box, woodMat, M(wx, 0.55, wz, ry, len, 1.1, 0.1));
    const [gx, gz] = at(0.11);
    batch.add(box, goldGlow, M(gx, 1.12, gz, ry, len, 0.05, 0.05));
    batch.add(box, gold, M(gx, 0.08, gz, ry, len, 0.16, 0.04));
    const [cx, cz] = at(0.12);
    batch.add(box, gold, M(cx, H - 0.25, cz, ry, len, 0.12, 0.2));
    batch.add(box, ceilingMat, M(cx, H - 0.1, cz, ry, len, 0.2, 0.26));
  };
  // South, east, west walls.
  wallPanel(0, D / 2, W, Math.PI);
  trim(0, D / 2, W, Math.PI);
  // West wall, with the doorway to the poker room.
  {
    const { z0, z1, h } = POKER_DOOR;
    wallPanel(-W / 2, (-D / 2 + z0) / 2, z0 + D / 2, Math.PI / 2);
    trim(-W / 2, (-D / 2 + z0) / 2, z0 + D / 2, Math.PI / 2);
    wallPanel(-W / 2, (z1 + D / 2) / 2, D / 2 - z1, Math.PI / 2);
    trim(-W / 2, (z1 + D / 2) / 2, D / 2 - z1, Math.PI / 2);
    wallPanel(-W / 2, (z0 + z1) / 2, z1 - z0, Math.PI / 2, h, H);
    batch.add(box, gold, M(-W / 2 + 0.12, H - 0.25, (z0 + z1) / 2, Math.PI / 2, z1 - z0, 0.12, 0.2));
    batch.add(box, ceilingMat, M(-W / 2 + 0.12, H - 0.1, (z0 + z1) / 2, Math.PI / 2, z1 - z0, 0.2, 0.26));
  }
  // East wall, with the grand opening to the hotel tower (corridor z 4.6–8.4, 4.2 m high).
  wallPanel(W / 2, (-D / 2 + 4.6) / 2, 4.6 + D / 2, -Math.PI / 2);
  trim(W / 2, (-D / 2 + 4.6) / 2, 4.6 + D / 2, -Math.PI / 2);
  wallPanel(W / 2, (8.4 + D / 2) / 2, D / 2 - 8.4, -Math.PI / 2);
  trim(W / 2, (8.4 + D / 2) / 2, D / 2 - 8.4, -Math.PI / 2);
  wallPanel(W / 2, 6.5, 3.8, -Math.PI / 2, 4.2, H);

  // North wall with five tall windows onto the lake.
  const windowsX = [-12, -6, 0, 6, 12];
  const winW = 3.4,
    winY0 = 1.1,
    winY1 = 5.3;
  const doorHalf = winW / 2;
  wallPanel((-W / 2 - doorHalf) / 2, -D / 2, W / 2 - doorHalf, 0, 0, winY0);
  wallPanel((W / 2 + doorHalf) / 2, -D / 2, W / 2 - doorHalf, 0, 0, winY0);
  wallPanel(0, -D / 2, W, 0, winY1, H);
  let edge = -W / 2;
  for (const wx of windowsX) {
    const l = wx - winW / 2;
    wallPanel((edge + l) / 2, -D / 2, l - edge, 0, winY0, winY1);
    edge = wx + winW / 2;
    const isDoor = wx === 0;
    // Gold frame + mullions (the door has a threshold instead of a sill).
    if (!isDoor) batch.add(box, gold, M(wx, winY0, -D / 2 + 0.06, 0, winW + 0.2, 0.12, 0.14));
    batch.add(box, gold, M(wx, winY1, -D / 2 + 0.06, 0, winW + 0.2, 0.12, 0.14));
    const y0 = isDoor ? 0 : winY0;
    batch.add(box, gold, M(wx - winW / 2, (y0 + winY1) / 2, -D / 2 + 0.06, 0, 0.12, winY1 - y0, 0.3));
    batch.add(box, gold, M(wx + winW / 2, (y0 + winY1) / 2, -D / 2 + 0.06, 0, 0.12, winY1 - y0, 0.3));
    if (isDoor) {
      batch.add(box, gold, M(wx, DOOR_H + 0.03, -D / 2, 0, winW, 0.08, 0.3));
      batch.add(box, darkMarble, M(wx, 0.004, -D / 2, 0, winW, 0.008, 0.5));
      continue;
    }
    batch.add(box, gold, M(wx, (winY0 + winY1) / 2, -D / 2 + 0.02, 0, 0.05, winY1 - winY0, 0.05));
    batch.add(box, gold, M(wx, winY0 + (winY1 - winY0) * 0.62, -D / 2 + 0.02, 0, winW, 0.05, 0.05));
    batch.add(box, darkMarble, M(wx, winY0 - 0.05, -D / 2 + 0.25, 0, winW + 0.3, 0.1, 0.4));
  }
  wallPanel((edge + W / 2) / 2, -D / 2, W / 2 - edge, 0, winY0, winY1);
  // Panelling: south (not round the entrance), west (not behind the bar), east (not at the
  // opening to the hotel), and the piers between the lake windows.
  bays(Math.PI, D / 2, -W / 2, 3, [[-W / 2, -3.2], [3.2, W / 2]], true);
  // (Not across the poker room's doorway: the damask used to hang over its top half.)
  bays(Math.PI / 2, -W / 2, -D / 2, 3.5, [[-D / 2, POKER_DOOR.z0 - 0.35], [POKER_DOOR.z1 + 0.35, 4.5]], true);
  bays(-Math.PI / 2, W / 2, -D / 2, 3.5, [[-D / 2, 3.9], [9.1, D / 2]], true);
  {
    const piers: [number, number][] = [];
    let e = -W / 2;
    for (const wx of windowsX) {
      piers.push([e, wx - winW / 2 - 0.1]);
      e = wx + winW / 2 + 0.1;
    }
    piers.push([e, W / 2]);
    bays(0, -D / 2, -W / 2 + 1.5, 3, piers, true, false);
    // The wainscot runs on under the windows (not across the doors).
    bays(0, -D / 2, -W / 2 + 1.5, 3, [[-W / 2, -doorHalf - 0.1], [doorHalf + 0.1, W / 2]], false);
  }
  trim((-W / 2 - doorHalf - 0.06) / 2, -D / 2, W / 2 - doorHalf - 0.06, 0);
  trim((W / 2 + doorHalf + 0.06) / 2, -D / 2, W / 2 - doorHalf - 0.06, 0);

  // Entrance doors on the south wall.
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x1b1410, metalness: 0.6, roughness: 0.15, envMapIntensity: 1.5 });
  for (const dx of [-1.3, 1.3]) {
    const door = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 3.4), doorMat);
    door.position.set(dx, 1.7, D / 2 - 0.13);
    door.rotation.y = Math.PI;
    root.add(door);
    batch.add(box, gold, M(dx, 3.45, D / 2 - 0.12, 0, 2.5, 0.12, 0.1));
    batch.add(box, gold, M(dx - 1.2, 1.7, D / 2 - 0.12, 0, 0.1, 3.5, 0.1));
    batch.add(box, gold, M(dx + 1.2, 1.7, D / 2 - 0.12, 0, 0.1, 3.5, 0.1));
  }

  // --- Ceiling: vaulted bays with gilded scrollwork, lit from hidden coves ------------
  root.add(buildCeiling({ w: W, d: D, h: H, rotunda: ROTUNDA }, q, gold));
  // Silk pavilions over the table games, as at the Bellagio.
  root.add(buildCanopy({ x: POSITIONS.roulette.x - 0.2, z: POSITIONS.roulette.z - 0.4, w: 6.2, d: 5.2, edge: 4.75, peak: 5.85, colors: ['#7a1424', '#b88a2e'] }, q));
  root.add(buildCanopy({ x: POSITIONS.craps.x, z: POSITIONS.craps.z, w: 6.6, d: 5.0, edge: 4.75, peak: 5.85, colors: ['#4a1a5e', '#b88a2e'] }, q));
  // Marble pilasters with sconces along the walls (not behind the bar).
  root.add(
    buildPilasters(
      [
        { from: [-W / 2, D / 2], to: [W / 2, D / 2], inward: [0, -1], every: 3, skip: (x) => Math.abs(x) < 3.2 },
        { from: [W / 2, -D / 2], to: [W / 2, D / 2], inward: [-1, 0], every: 3.5, skip: (_x, z) => z > 3.9 && z < 9.1 },
        { from: [-W / 2, -D / 2], to: [-W / 2, D / 2], inward: [1, 0], every: 3.5, skip: (_x, z) => z > 4.5 || (z > POKER_DOOR.z0 - 0.5 && z < POKER_DOOR.z1 + 0.5) },
      ],
      H,
      { marble: columnMat, gold },
    ),
  );
  // Rotunda: a ring beam and a glowing dome above the glass flowers.
  const ringGeo = new THREE.TorusGeometry(ROTUNDA.r + 0.4, 0.22, 10, 64);
  const ring = new THREE.Mesh(ringGeo, gold);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(ROTUNDA.x, H - 0.3, ROTUNDA.z);
  root.add(ring);
  // The dome glows from behind the glass flowers (bright enough to bloom).
  const domeTex = toTexture(radial(512, '#fff6e4', '#c98a44'));
  const domeMat = new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide });
  domeMat.color.setScalar(1.25);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(ROTUNDA.r + 0.6, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  dome.scale.y = (ROTUNDA.h - H) / (ROTUNDA.r + 0.6);
  dome.position.set(ROTUNDA.x, H - 0.05, ROTUNDA.z);
  root.add(dome);
  const drum = new THREE.Mesh(
    new THREE.CylinderGeometry(ROTUNDA.r + 0.6, ROTUNDA.r + 0.6, 0.6, 48, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf1e3c6, side: THREE.BackSide, roughness: 0.6 }),
  );
  drum.position.set(ROTUNDA.x, H - 0.05, ROTUNDA.z);
  root.add(drum);
  root.add(glassFlowers(q));
  // The rotunda's centrepiece under the glass flowers: a tiered marble fountain crowned with flowers.
  const centre = rotundaFountain(columnMat, darkMarble, gold);
  centre.position.set(ROTUNDA.x, 0, ROTUNDA.z);
  root.add(centre);

  // --- Columns ------------------------------------------------------------------
  const columnSpots: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    columnSpots.push([ROTUNDA.x + Math.cos(a) * (ROTUNDA.r + 0.6), ROTUNDA.z + Math.sin(a) * (ROTUNDA.r + 0.6)]);
  }
  columnSpots.push([-13, -7], [-13, 6], [14, -7], [14, 4], [3, -10]);
  const shaft = new THREE.CylinderGeometry(0.3, 0.34, H - 1.3, 24, 1);
  const capital = new THREE.CylinderGeometry(0.46, 0.3, 0.38, 24, 1);
  const baseRing = new THREE.CylinderGeometry(0.42, 0.46, 0.2, 24, 1);
  for (const [x, z] of columnSpots) {
    batch.add(box, plinthMat, M(x, 0.3, z, 0, 0.95, 0.6, 0.95));
    batch.add(box, gold, M(x, 0.61, z, 0, 0.99, 0.03, 0.99));
    batch.add(baseRing, gold, M(x, 0.7, z));
    batch.add(shaft, columnMat, M(x, 0.8 + (H - 1.3) / 2, z));
    batch.add(capital, gold, M(x, H - 0.69, z));
    batch.add(box, ceilingMat, M(x, H - 0.3, z, 0, 1, 0.3, 1));
  }

  // --- Planters with topiary (the conservatory touch) ------------------------------------
  const urn = new THREE.LatheGeometry(
    [
      [0.18, 0],
      [0.32, 0.08],
      [0.34, 0.3],
      [0.26, 0.55],
      [0.4, 0.75],
      [0.42, 0.8],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  );
  const planters: [number, number][] = [
    [-3.4, 11],
    [3.4, 11],
    [-16.5, -12.5],
    [16.5, -12.5],
    [16.5, 12.5],
    [3.2, -5],
    [-4.2, -12.8],
    [4.2, -12.8],
  ];
  const leafGeo = new THREE.IcosahedronGeometry(0.5, 1);
  const leaves = new THREE.InstancedMesh(
    leafGeo,
    new THREE.MeshStandardMaterial({ color: 0x2f5a2a, roughness: 0.9, flatShading: true }),
    planters.length * 3,
  );
  const blooms = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.06, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }),
    planters.length * 24,
  );
  let li = 0,
    bi = 0;
  const bloomColors = [0xf4a3b5, 0xffd27a, 0xffffff, 0xd96a8a];
  const tmp = new THREE.Object3D();
  for (const [x, z] of planters) {
    batch.add(urn, gold, M(x, 0, z));
    for (let k = 0; k < 3; k++) {
      tmp.position.set(x, 1.15 + k * 0.42, z);
      tmp.scale.setScalar(0.85 - k * 0.22);
      tmp.rotation.set(k, k * 2, 0);
      tmp.updateMatrix();
      leaves.setMatrixAt(li++, tmp.matrix);
    }
    for (let k = 0; k < 24; k++) {
      const a = k * 2.4,
        y = 0.9 + (k / 24) * 1.1;
      const r = 0.42 * (1 - (k / 24) * 0.55);
      tmp.position.set(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      blooms.setMatrixAt(bi, tmp.matrix);
      blooms.setColorAt(bi++, new THREE.Color(bloomColors[k % 4]));
    }
  }
  root.add(leaves, blooms);

  // --- Chandeliers ------------------------------------------------------------------
  const chandelierSpots: [number, number][] = [
    [POSITIONS.roulette.x, POSITIONS.roulette.z - 1.3],
    [POSITIONS.craps.x, POSITIONS.craps.z - 1],
    [POSITIONS.slots.x + SLOTS_FWD.x * 1.5, POSITIONS.slots.z + SLOTS_FWD.z * 1.5],
    [0, 9.5],
    [-12, 9],
    [12, -9],
    [-13, -1],
  ];
  const lights = chandeliers(chandelierSpots, q, gold);
  const sparkle = lights.userData.time as { value: number };
  root.add(lights);
  // Warm light falling from each chandelier onto the floor below, and its soft reflection
  // in the polished marble: what makes a casino floor glow instead of looking evenly lit.
  {
    const poolTex = toTexture(radial(128, 'rgba(255,196,120,0.42)', 'rgba(255,160,80,0)'));
    const coreTex = toTexture(radial(64, 'rgba(255,236,200,0.55)', 'rgba(255,200,140,0)'));
    const poolM = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const coreM = new THREE.MeshBasicMaterial({ map: coreTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    for (const [x, z] of chandelierSpots) {
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), poolM);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(x, 0.013, z);
      root.add(pool);
      const core = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), coreM);
      core.rotation.x = -Math.PI / 2;
      core.position.set(x, 0.014, z);
      root.add(core);
    }
  }

  // Cool moonlight falling in through the tall lake windows: soft blue pools on the floor
  // (one merged additive draw after baking), against the warm light of the room.
  {
    const [mc, mg] = (() => {
      const cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 128;
      return [cv, cv.getContext('2d')!] as const;
    })();
    const img = mg.createImageData(64, 128);
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 64; x++) {
        const u = Math.abs(x / 63 - 0.5) * 2,
          v = y / 127; // 0 at the wall
        const a = Math.pow(1 - v, 1.6) * (1 - Math.pow(u, 3)) * 0.5;
        const i = (y * 64 + x) * 4;
        img.data.set([150, 180, 255, a * 255], i);
      }
    mg.putImageData(img, 0, 0);
    const moonMat = new THREE.MeshBasicMaterial({ map: toTexture(mc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(0.55, 0.62, 0.8) });
    for (const wx of windowsX) {
      // The spill skews a little east, as if the moon were low over the lake to the west.
      const len = wx === 0 ? 4.2 : 3.6;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(winW + 0.6, len), moonMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(wx + 0.35, 0.011, -D / 2 + len / 2 + 0.05);
      root.add(m);
    }
  }

  // --- Lake view and fountains beyond the windows -------------------------------------
  // The Strip across the lake: real 3D towers, landmarks and boulevards (one draw, its reflection another),
  // so the view has parallax from the terrace, the windows and the pool deck.
  // It's its own top-level group: it stays drawn from the pool deck, where the casino is culled.
  const city = buildCity({ ground: LAKE_Y + 0.4, layout: 'lake', center: new THREE.Vector2(10, -20), seed: 7, hazeNear: 110, hazeFar: 400, mirrorY: LAKE_Y, detail: q.name });
  scene.add(city.group);
  // High anisotropy keeps the light streaks crisp at grazing angles (blurred, they read as a brown band).
  const reflTex = toTexture(lakeReflection(1024, 512), { aniso: Math.min(16, renderer.capabilities.getMaxAnisotropy()) });
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 150),
    // Unlit: the night lake is the city's light streaks on black water. (A glossy lit material
    // picked up a flat brown sheen at grazing angles that read as a floor, not water.)
    new THREE.MeshBasicMaterial({ map: reflTex, color: new THREE.Color(0xb8c8ff).multiplyScalar(0.4) }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, LAKE_Y, -D / 2 - 75);
  // Nothing lies under the lake, so it needn't write depth: the fountain jets' mirrored
  // reflections (drawn below the water line) then show through it.
  // Drawn after the other opaque things so the backdrop below the horizon can't paint over it.
  (water.material as THREE.Material).depthWrite = false;
  water.renderOrder = 1;
  root.add(water);
  const terraceParts = buildTerrace(root, batch, box, { gold, darkMarble, wallMat, q });
  const fountains = fountainShow();
  fountains.position.set(0, LAKE_Y, -D / 2 - 26);
  root.add(fountains);
  const doors = frenchDoors();
  root.add(doors.group);

  // --- Contact shadows (cheap baked look under objects) -----------------------------------
  const shadowTex = toTexture(radial(128, 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0)'));
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  const blob = (x: number, z: number, sx: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), shadowMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.008, z);
    root.add(m);
  };
  for (const [x, z] of columnSpots) blob(x, z, 1.8, 1.8);
  // Warm uplight pools around the column bases (one merged additive draw).
  const poolMat = new THREE.MeshBasicMaterial({ map: toTexture(radial(128, 'rgba(255,180,90,0.55)', 'rgba(255,140,60,0)')), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  for (const [x, z] of columnSpots) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), poolMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.01, z);
    root.add(m);
  }
  for (const [x, z] of planters) blob(x, z, 1.4, 1.4);

  // --- Signage ------------------------------------------------------------------
  const brand = textSign('Palazzo Lago', { width: 4.4, px: 150, sub: 'RESORT  ·  CASINO' });
  brand.position.set(0, 4.5, D / 2 - 0.2);
  brand.rotation.y = Math.PI;
  root.add(brand);
  const slotSign = textSign('Slots', { width: 2.6, px: 150, sub: 'DIAMOND SEVENS  ·  LAGO FORTUNA  ·  ROYAL CONSERVATORY', bg: 'rgba(16,10,8,0.85)' });
  slotSign.position.copy(POSITIONS.slots).addScaledVector(SLOTS_FWD, -0.5).setY(2.85);
  slotSign.rotation.y = SLOTS_YAW;
  root.add(slotSign);

  batch.build(root, q.shadows);
  fountains.userData.dynamic = true;
  doors.group.userData.dynamic = true;
  void terraceParts;
  // (The hall's static decor: materials alike but for colour share a draw.)
  bakeStatic(root, { shadows: q.shadows, byColor: true });
  // The chandeliers' and lanterns' glows: one draw each kind.
  batchSprites(root);

  // --- Mood: light the place you're in like it would be at night ----------------------------
  // Casino: warm and glowing. Hotel corridors: warm, a touch dimmer. Outdoors (terrace,
  // pool deck): moonlit night with cool fill, the warmth coming from fixtures. Suite: lamps.
  const MOODS = {
    casino: { exp: 0.68, hemi: 0.42, sky: new THREE.Color(0xffdcae), ground: new THREE.Color(0x3a1810), key: 0.8, keyC: new THREE.Color(0xffe6c4), env: 0.85 },
    hotel: { exp: 0.8, hemi: 0.36, sky: new THREE.Color(0xffd8a8), ground: new THREE.Color(0x30160c), key: 0.35, keyC: new THREE.Color(0xffe0b8), env: 0.7 },
    outside: { exp: 0.95, hemi: 0.2, sky: new THREE.Color(0x5a74a8), ground: new THREE.Color(0x1c140e), key: 0.38, keyC: new THREE.Color(0xa8bcff), env: 0.28 },
    suite: { exp: 0.9, hemi: 0.2, sky: new THREE.Color(0xffd0a0), ground: new THREE.Color(0x1a100a), key: 0.12, keyC: new THREE.Color(0xffe0c0), env: 0.45 },
    // The Promenade: warm and bright like a restaurant level at night, skylights overhead.
    promenade: { exp: 0.78, hemi: 0.46, sky: new THREE.Color(0xffe2bc), ground: new THREE.Color(0x3a2214), key: 0.3, keyC: new THREE.Color(0xffe8cc), env: 0.8 },
    // Out front at night: warm under the canopy's downlights, the city's cool glow beyond.
    entrance: { exp: 0.92, hemi: 0.3, sky: new THREE.Color(0xffd6a8), ground: new THREE.Color(0x2a1c12), key: 0.22, keyC: new THREE.Color(0xb4c0ff), env: 0.6 },
    // The ground-floor lobby inside the glass.
    entranceLobby: { exp: 0.8, hemi: 0.4, sky: new THREE.Color(0xffdcb0), ground: new THREE.Color(0x3a2214), key: 0.25, keyC: new THREE.Color(0xffe6c4), env: 0.75 },
    // Palazzo Lanes: a dim lounge, the neon and the lanes' lights doing the work.
    bowling: { exp: 1.0, hemi: 0.32, sky: new THREE.Color(0xe0c4ff), ground: new THREE.Color(0x3a1c12), key: 0.14, keyC: new THREE.Color(0xffd8b0), env: 0.7 },
    // Its arcade: dim, the neon and the screens doing the lighting.
    arcade: { exp: 0.95, hemi: 0.16, sky: new THREE.Color(0xb8a0ff), ground: new THREE.Color(0x200a2a), key: 0.05, keyC: new THREE.Color(0xc0a0ff), env: 0.4 },
  };
  // First light (the Last Night): outdoors and in the suite's windows the light warms toward dawn.
  const DAWN = { exp: 1.0, hemi: 0.5, sky: new THREE.Color(0xffc8a0), ground: new THREE.Color(0x3a2418), key: 0.7, keyC: new THREE.Color(0xffb27a), env: 0.6 };
  const DAWN_ZONES: ReadonlySet<keyof typeof MOODS> = new Set(['outside', 'entrance', 'suite']);
  let dawnK = 0;
  const blended = { exp: 0, hemi: 0, sky: new THREE.Color(), ground: new THREE.Color(), key: 0, keyC: new THREE.Color(), env: 0 };
  let lastT = -1;
  const MOOD_OF: Record<EnvZone, keyof typeof MOODS> = { casino: 'casino', hotel: 'hotel', terrace: 'outside', pool: 'outside', suite: 'suite', promenade: 'promenade', entrance: 'entrance', bowling: 'bowling' };
  const mood = (f: THREE.Vector3, t: number, now = false) => {
    const ez = envZoneAt(f);
    const mk = ez === 'promenade' && inArcade(f.x, f.z) ? 'arcade' : ez === 'entrance' && f.z < 0 ? 'entranceLobby' : MOOD_OF[ez];
    let m = MOODS[mk];
    if (dawnK > 0 && DAWN_ZONES.has(mk)) {
      const d = Math.pow(dawnK, 1.6);
      blended.exp = m.exp + (DAWN.exp - m.exp) * d;
      blended.hemi = m.hemi + (DAWN.hemi - m.hemi) * d;
      blended.sky.copy(m.sky).lerp(DAWN.sky, d);
      blended.ground.copy(m.ground).lerp(DAWN.ground, d);
      blended.key = m.key + (DAWN.key - m.key) * d;
      blended.keyC.copy(m.keyC).lerp(DAWN.keyC, d);
      blended.env = m.env + (DAWN.env - m.env) * d;
      m = blended;
    }
    // Each area reflects itself (swapping between captures of one size doesn't recompile shaders).
    const env = envs[ez] ?? baseEnv;
    if (env && scene.environment !== env) scene.environment = env;
    const dt = lastT < 0 ? 1 : Math.min(0.1, t - lastT);
    lastT = t;
    const k = now ? 1 : Math.min(1, dt * 2.5);
    hemi.intensity += (m.hemi - hemi.intensity) * k;
    hemi.color.lerp(m.sky, k);
    hemi.groundColor.lerp(m.ground, k);
    key.intensity += (m.key - key.intensity) * k;
    key.color.lerp(m.keyC, k);
    scene.environmentIntensity += (m.env - scene.environmentIntensity) * k;
    renderer.toneMappingExposure += (m.exp - renderer.toneMappingExposure) * k;
  };

  return {
    root,
    floor,
    columns: columnSpots,
    planters,
    doorsOpen: () => doors.open,
    fountainLevel: () => fountains.userData.level as number,
    fountainAnchor: fountains,
    async captureReflections(setZone, hide, only, onProgress) {
      const t0 = performance.now();
      const pmrem = new THREE.PMREMGenerator(renderer);
      // Same size as the HDRI's prefiltered map, so every swap keeps the compiled shaders.
      const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
      const cam = new THREE.CubeCamera(0.05, 400, cubeRT);
      const hidden = [...hide, ...(mirror ? [mirror] : [])].filter((o) => o.visible);
      for (const o of hidden) o.visible = false;
      const saved = { env: scene.environment, exp: renderer.toneMappingExposure, hemi: hemi.intensity, key: key.intensity };
      const sc = hemi.color.clone(),
        gc = hemi.groundColor.clone(),
        kc = key.color.clone();
      try {
        (fountains.userData.update as (t: number) => void)(4);
        const zones = (Object.keys(ENV_PROBES) as EnvZone[]).filter((z) => !only || z === only);
        for (const [i, zone] of zones.entries()) {
          onProgress?.(i, zones.length, zone);
          // Let the loading screen redraw between areas.
          await new Promise((r) => setTimeout(r, 0));
          const p = ENV_PROBES[zone];
          setZone(p);
          // Light the area as it is lit when you're there, reflecting the HDRI on the first bounce.
          mood(p, 0, true);
          scene.environment = envs[zone] ?? baseEnv;
          cam.position.copy(p);
          cam.updateMatrixWorld(true);
          // Compile this area's shaders off the main thread first (KHR_parallel_shader_compile), so the
          // loading screen keeps going; they'd otherwise compile in a hitch the first time you walk in.
          await renderer.compileAsync(scene, cam.children[0] as THREE.Camera);
          // The capture itself in one go (no frame in between). Off XR's cameras even mid-session.
          const xrOn = renderer.xr.enabled;
          renderer.xr.enabled = false;
          try {
            cam.update(renderer, scene);
            const prev = envs[zone];
            envs[zone] = pmrem.fromCubemap(cubeRT.texture).texture;
            prev?.dispose();
          } finally {
            renderer.xr.enabled = xrOn;
          }
        }
      } finally {
        pmrem.dispose();
        cubeRT.dispose();
        for (const o of hidden) o.visible = true;
      }
      // Every area has its own now: the HDRI's maps can go (a re-capture starts from the old capture).
      if ((!only || (Object.keys(ENV_PROBES) as EnvZone[]).every((z) => envs[z])) && baseEnv) {
        baseEnv.dispose();
        baseEnv = null;
        assets.envHdr?.dispose();
      }
      scene.environment = envs[envZoneAt(ENV_PROBES.casino)] ?? saved.env;
      renderer.toneMappingExposure = saved.exp;
      hemi.intensity = saved.hemi;
      key.intensity = saved.key;
      hemi.color.copy(sc);
      hemi.groundColor.copy(gc);
      key.color.copy(kc);
      lastT = -1;
      return performance.now() - t0;
    },
    setDawn(k: number) {
      dawnK = Math.max(0, Math.min(1, k));
    },
    update(t: number, player?: THREE.Vector3) {
      (fountains.userData.update as (t: number) => void)(t);
      (centre.userData.update as (t: number) => void)(t);
      city.update(t);
      sparkle.value = t;
      if (player) {
        doors.update(player);
        mood(player, t);
      }
    },
  };
}

/** A soft planar reflection over the marble (not the carpet patches). Desktop only. */
function marbleReflection(w: number, d: number): THREE.Object3D {
  const mask = document.createElement('canvas');
  mask.width = 512;
  mask.height = Math.round((512 * d) / w);
  const g = mask.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, mask.width, mask.height);
  g.fillStyle = '#000000';
  const toPx = (x: number, z: number) => [((x + w / 2) / w) * mask.width, ((z + d / 2) / d) * mask.height];
  for (const [cx, cz, cw, cd] of [[-7.5, -2.5, 9.3, 17.3], [9.6, 4.2, 8.3, 9.3]]) {
    const [x0, y0] = toPx(cx - cw / 2, cz - cd / 2);
    const [x1, y1] = toPx(cx + cw / 2, cz + cd / 2);
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  const maskTex = new THREE.CanvasTexture(mask);
  const refl = new Reflector(new THREE.PlaneGeometry(w, d), {
    textureWidth: 512,
    textureHeight: Math.round((512 * d) / w),
    clipBias: 0.003,
    shader: {
      name: 'MarbleReflection',
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tMask: { value: maskTex } },
      vertexShader: /* glsl */ `
        uniform mat4 textureMatrix;
        varying vec4 vUvR;
        varying vec2 vUv;
        varying vec3 vWorld;
        void main() {
          vUv = uv;
          vUvR = textureMatrix * vec4(position, 1.0);
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tMask;
        varying vec4 vUvR;
        varying vec2 vUv;
        varying vec3 vWorld;
        void main() {
          vec3 base = texture2DProj(tDiffuse, vUvR).rgb;
          // Cheap blur: a few taps around the projected coordinate.
          vec2 p = vUvR.xy / vUvR.w;
          vec3 b = base;
          b += texture2D(tDiffuse, p + vec2(0.004, 0.0)).rgb;
          b += texture2D(tDiffuse, p - vec2(0.004, 0.0)).rgb;
          b += texture2D(tDiffuse, p + vec2(0.0, 0.006)).rgb;
          b += texture2D(tDiffuse, p - vec2(0.0, 0.006)).rgb;
          b /= 5.0;
          float m = texture2D(tMask, vec2(vUv.x, 1.0 - vUv.y)).r;
          vec3 v = normalize(cameraPosition - vWorld);
          float fres = 0.12 + 0.5 * pow(1.0 - clamp(v.y, 0.0, 1.0), 3.0);
          gl_FragColor = vec4(b, m * fres);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  const mat = refl.material as THREE.ShaderMaterial;
  mat.transparent = true;
  mat.depthWrite = false;
  refl.rotation.x = -Math.PI / 2;
  refl.position.y = 0.003;
  refl.renderOrder = 1;
  refl.raycast = () => {};
  refl.userData.dynamic = true;
  return refl;
}

/** Reflections from the real ballroom HDRI (Poly Haven, CC0), prefiltered for PBR. */
function hdrEnvironment(renderer: THREE.WebGLRenderer, hdr: THREE.Texture): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(hdr);
  pmrem.dispose();
  return rt.texture;
}

/** A warm, bright environment map for reflections on gold, marble and lacquer. */
function warmEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(20, 8, 20),
    new THREE.MeshBasicMaterial({ color: 0x3a2318, side: THREE.BackSide }),
  );
  env.add(room);
  const panel = (x: number, y: number, z: number, w: number, d: number, color: number, intensity: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) }));
    m.position.set(x, y, z);
    m.rotation.x = Math.PI / 2;
    env.add(m);
  };
  for (let x = -6; x <= 6; x += 4) for (let z = -6; z <= 6; z += 4) panel(x, 3.9, z, 2.2, 2.2, 0xffd6a0, 3);
  panel(0, 3.95, 0, 5, 5, 0xfff1d8, 4);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial({ color: 0x5a2a1e }));
  floorM.rotation.x = -Math.PI / 2;
  floorM.position.y = -3.9;
  env.add(floorM);
  for (const [x, z, ry] of [[0, -9.9, 0], [0, 9.9, Math.PI], [9.9, 0, -Math.PI / 2], [-9.9, 0, Math.PI / 2]] as const) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(20, 3), new THREE.MeshBasicMaterial({ color: 0xc9a27a }));
    wall.position.set(x, 0, z);
    wall.rotation.y = ry;
    env.add(wall);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  return rt.texture;
}

/**
 * The rotunda's ceiling of hand-blown glass (an original piece in the spirit of
 * the Bellagio lobby): ruffled blossoms layered under the glowing dome, with
 * twisted, tapering horns hanging below. The glass shader lets colour glow
 * through thin edges and brightens at grazing angles, and the bloom pass
 * makes it shine.
 */
function glassFlowers(q: Quality): THREE.Group {
  const g = new THREE.Group();
  g.name = 'glass-flowers';
  // Headsets get the same flowers in fewer triangles (they hang 6 m up: the profile's in-between
  // rings don't show, the fluted rim does). Full detail they were 120k triangles on Mobile and
  // 340k on Quest 3 (900 blossoms), the most of anything on the floor.
  const lite = q.name !== 'desktop';
  // Ruffled blossom: a shallow bell with a strongly fluted, wavy rim.
  const profile = lite
    ? [[0.0, 0.02], [0.12, -0.03], [0.27, -0.17], [0.3, -0.28]]
    : [[0.0, 0.02], [0.05, 0.0], [0.12, -0.03], [0.2, -0.09], [0.27, -0.17], [0.31, -0.24], [0.3, -0.28]];
  const bloom = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    28,
  );
  {
    const pos = bloom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i),
        y = pos.getY(i);
      const a = Math.atan2(z, x);
      const edge = Math.min(1, -y * 4);
      const k = 1 + Math.sin(a * 7) * 0.12 * edge;
      pos.setXYZ(i, x * k, y + Math.sin(a * 7 + 1) * 0.05 * edge, z * k);
    }
    bloom.computeVertexNormals();
  }
  // Twisted horn: a tapering tube along a loose helix.
  const hornCurve = new THREE.CatmullRomCurve3(
    Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return new THREE.Vector3(Math.cos(t * 5) * 0.08 * (1 - t), -t * 0.9, Math.sin(t * 5) * 0.08 * (1 - t));
    }),
  );
  const hornRings = lite ? 12 : 24,
    hornSides = lite ? 6 : 8;
  const horn = new THREE.TubeGeometry(hornCurve, hornRings, 0.05, hornSides, false);
  {
    const pos = horn.attributes.position as THREE.BufferAttribute;
    const n = hornRings + 1;
    for (let i = 0; i < pos.count; i++) {
      const ring = Math.floor(i / (hornSides + 1));
      const t = ring / (n - 1);
      const p = hornCurve.getPoint(t);
      const taper = 1 - t * 0.85;
      pos.setXYZ(i, p.x + (pos.getX(i) - p.x) * taper, p.y + (pos.getY(i) - p.y) * taper, p.z + (pos.getZ(i) - p.z) * taper);
    }
    horn.computeVertexNormals();
  }
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.08, metalness: 0.0, envMapIntensity: 2.0 });
  mat.onBeforeCompile = (shader) => {
    // Glass scatters little light off its surface: most of the colour is light coming through.
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 0.72;');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      #ifdef USE_INSTANCING_COLOR
        float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
        float rim = 1.0 - facing;
        // Light passing through the glass: strongest through thin, face-on parts.
        totalEmissiveRadiance += vColor * (1.15 + 2.0 * facing * facing + 1.6 * rim * rim * rim);
      #endif`,
    );
  };
  const tmp = new THREE.Object3D();
  let s = 9;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const palette = [0xff6a1a, 0xffb020, 0xff3a4a, 0x7a3ad9, 0x1aa0e0, 0xffe040, 0xe8206a, 0x3ac45a, 0x20c8c0, 0xff8a30, 0xff9a20, 0xffc840, 0xff5a28, 0xd8304a];
  const colour = () => {
    const c = new THREE.Color(palette[Math.floor(rnd() * palette.length)]);
    c.offsetHSL((rnd() - 0.5) * 0.03, 0.1, (rnd() - 0.5) * 0.1);
    return c.multiplyScalar(0.6);
  };
  const nb = q.flowers;
  const blooms = new THREE.InstancedMesh(bloom, mat, nb);
  for (let i = 0; i < nb; i++) {
    const r = Math.sqrt(rnd()) * (ROTUNDA.r - 0.1);
    const a = rnd() * Math.PI * 2;
    const depth = (1 - (r / ROTUNDA.r) ** 2) * 1.5;
    tmp.position.set(ROTUNDA.x + Math.cos(a) * r, HALL.h + 0.55 + depth * 0.55 - rnd() * 0.55, ROTUNDA.z + Math.sin(a) * r);
    tmp.rotation.set((rnd() - 0.5) * 1.3, rnd() * Math.PI * 2, (rnd() - 0.5) * 1.3);
    tmp.scale.setScalar(0.55 + rnd() * 1.0);
    tmp.updateMatrix();
    blooms.setMatrixAt(i, tmp.matrix);
    blooms.setColorAt(i, colour());
  }
  const nh = Math.round(nb * 0.12);
  const horns = new THREE.InstancedMesh(horn, mat, nh);
  for (let i = 0; i < nh; i++) {
    const r = Math.sqrt(rnd()) * (ROTUNDA.r - 0.5);
    const a = rnd() * Math.PI * 2;
    tmp.position.set(ROTUNDA.x + Math.cos(a) * r, HALL.h + 0.25 - rnd() * 0.4, ROTUNDA.z + Math.sin(a) * r);
    tmp.rotation.set((rnd() - 0.5) * 0.5, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.5);
    tmp.scale.setScalar(0.7 + rnd() * 0.8);
    tmp.updateMatrix();
    horns.setMatrixAt(i, tmp.matrix);
    horns.setColorAt(i, colour());
  }
  g.add(blooms, horns);
  return g;
}

function chandeliers(spots: [number, number][], q: Quality, gold: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const crystalGeo = new THREE.OctahedronGeometry(0.035, 0);
  crystalGeo.scale(1, 1.8, 1);
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0xfff6e8,
    metalness: 0.1,
    roughness: 0.02,
    envMapIntensity: 2.6,
    emissive: 0x6a5030,
    flatShading: true,
  });
  // Sparkle: each cut crystal catches a passing glint now and then (no extra passes:
  // a few ALU ops per crystal fragment, seeded per instance).
  const time = { value: 0 };
  crystalMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vSeed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nvSeed = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);\n#else\nvSeed = 0.0;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vSeed;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 gDir = normalize(vec3(sin(uTime * 0.9 + vSeed * 31.0), 0.5, cos(uTime * 0.7 + vSeed * 17.0)));
        float glint = pow(max(0.0, dot(normal, gDir)), 40.0);
        float tw = pow(max(0.0, sin(uTime * (1.3 + vSeed * 2.2) + vSeed * 60.0)), 18.0);
        totalEmissiveRadiance += vec3(1.0, 0.93, 0.8) * (glint * 4.0 + tw * 1.6);`,
      );
  };
  const n = q.crystals;
  const crystals = new THREE.InstancedMesh(crystalGeo, crystalMat, spots.length * n);
  const glowTex = toTexture(radial(128, 'rgba(255,226,170,1)', 'rgba(255,190,110,0)'));
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 });
  const bulbGeo = new THREE.SphereGeometry(0.03, 8, 6);
  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0d0).multiplyScalar(1.6), toneMapped: false });
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, spots.length * 12);
  const tmp = new THREE.Object3D();
  let ci = 0,
    bi = 0;
  const ringA = new THREE.TorusGeometry(0.55, 0.025, 8, 40);
  const ringB = new THREE.TorusGeometry(0.32, 0.02, 8, 32);
  const rod = new THREE.CylinderGeometry(0.015, 0.015, 1.2, 6);
  const parts = new Batcher();
  for (const [x, z] of spots) {
    const y = 4.5;
    parts.add(ringA, gold, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)));
    parts.add(ringB, gold, new THREE.Matrix4().compose(new THREE.Vector3(x, y + 0.35, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)));
    parts.add(rod, gold, M(x, y + 0.9, z));
    for (let k = 0; k < n; k++) {
      const tier = k % 3;
      const a = (k / n) * Math.PI * 2 * 3 + tier;
      const r = [0.55, 0.42, 0.3][tier];
      const drop = [-0.18, -0.38, -0.56][tier] + ((k * 7) % 5) * -0.02;
      tmp.position.set(x + Math.cos(a) * r, y + drop, z + Math.sin(a) * r);
      tmp.rotation.set(0, a, 0);
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      crystals.setMatrixAt(ci++, tmp.matrix);
    }
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const r = k % 2 ? 0.55 : 0.32;
      tmp.position.set(x + Math.cos(a) * r, y + (k % 2 ? 0.06 : 0.41), z + Math.sin(a) * r);
      tmp.updateMatrix();
      bulbs.setMatrixAt(bi++, tmp.matrix);
    }
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(x, y + 0.1, z);
    glow.scale.setScalar(1.9);
    g.add(glow);
  }
  g.userData.time = time;
  crystals.count = ci;
  parts.build(g, false);
  g.add(crystals, bulbs);
  return g;
}

/**
 * The rotunda fountain: a marble basin with a gilt lip, two bowls on pedestals
 * spilling sheets of water (a streak texture scrolling down translucent
 * curtains), still glossy pools, and a crown of flowers on top. A handful of
 * draws; the static parts merge with the hall.
 */
function rotundaFountain(marble: THREE.Material, dark: THREE.Material, gold: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = 'rotunda-fountain';
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    g.add(m);
    return m;
  };
  const pool = new THREE.MeshStandardMaterial({ color: 0x0d3a4c, roughness: 0.04, metalness: 0.3, emissive: 0x0a3a4a, emissiveIntensity: 0.7, envMapIntensity: 1.6 });
  const ring = (r: number, y: number, t = 0.05) => {
    const m = add(new THREE.TorusGeometry(r, t, 8, 56), gold, y);
    m.rotation.x = Math.PI / 2;
  };
  // Step, basin, its lip and the water in it.
  add(new THREE.CylinderGeometry(1.62, 1.66, 0.08, 48), dark, 0.04);
  add(new THREE.CylinderGeometry(1.45, 1.5, 0.48, 48), marble, 0.32);
  ring(1.45, 0.56, 0.07);
  add(new THREE.CircleGeometry(1.36, 48).rotateX(-Math.PI / 2), pool, 0.53);
  // Pedestal, the wide lower bowl and its pool.
  add(new THREE.CylinderGeometry(0.2, 0.3, 1.0, 20), marble, 1.03);
  add(new THREE.CylinderGeometry(0.86, 0.32, 0.24, 40), marble, 1.6);
  ring(0.86, 1.72, 0.035);
  add(new THREE.CircleGeometry(0.8, 40).rotateX(-Math.PI / 2), pool, 1.7);
  // Upper pedestal, the small bowl and its pool.
  add(new THREE.CylinderGeometry(0.11, 0.16, 0.55, 16), marble, 1.98);
  add(new THREE.CylinderGeometry(0.46, 0.18, 0.16, 32), marble, 2.33);
  ring(0.46, 2.41, 0.025);
  add(new THREE.CircleGeometry(0.42, 32).rotateX(-Math.PI / 2), pool, 2.4);
  // A crown of flowers: a leafy dome with blooms over it (one instanced draw for the blooms).
  add(new THREE.SphereGeometry(0.3, 14, 10), new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 0.8 }), 2.62).scale.y = 0.8;
  const pal = [0xf4a3b5, 0xffd27a, 0xfff6ee, 0xd96a8a, 0xf2865a, 0xc8a0e8];
  const n = 46;
  const blooms = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.055, 0), new THREE.MeshStandardMaterial({ roughness: 0.6 }), n);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2,
      e = Math.acos(rnd() * 0.9);
    m4.makeTranslation(Math.cos(a) * Math.sin(e) * 0.31, 2.62 + Math.cos(e) * 0.25, Math.sin(a) * Math.sin(e) * 0.31);
    blooms.setMatrixAt(i, m4);
    blooms.setColorAt(i, new THREE.Color(pal[i % pal.length]));
  }
  g.add(blooms);
  // Falling water: curtains from each bowl's lip, a streak texture scrolling down them.
  const [c, x] = canvas(64, 256);
  x.fillStyle = '#000';
  x.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 90; i++) {
    const sx = rnd() * 64,
      len = 30 + rnd() * 90,
      y0 = rnd() * 256;
    const grd = x.createLinearGradient(0, y0, 0, y0 + len);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.5, `rgba(220,240,255,${0.35 + rnd() * 0.5})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = grd;
    x.fillRect(sx, y0, 1 + rnd() * 2, len);
    x.fillRect(sx, y0 - 256, 1 + rnd() * 2, len);
  }
  const streaks = toTexture(c);
  streaks.wrapS = streaks.wrapT = THREE.RepeatWrapping;
  streaks.repeat.set(6, 1);
  const waterMat = new THREE.MeshBasicMaterial({ map: streaks, color: 0xbfe6ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const sheets = [
    add(new THREE.CylinderGeometry(0.87, 1.12, 1.06, 40, 1, true), waterMat, 1.07),
    add(new THREE.CylinderGeometry(0.47, 0.66, 0.66, 32, 1, true), waterMat, 2.06),
  ];
  for (const sh of sheets) sh.userData.dynamic = true;
  g.userData.update = (t: number) => {
    streaks.offset.y = -((t * 0.9) % 1);
  };
  return g;
}

/** Choreographed fountain jets on the lake: additive glowing water columns. */
function fountainShow(): THREE.Group {
  const g = new THREE.Group();
  const [c, ctx] = (() => {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 256;
    return [cv, cv.getContext('2d')!] as const;
  })();
  // A water column: a dense, bright core near the nozzle that frays into streaks
  // and spray toward the top, where it blooms out and falls back.
  const img = ctx.createImageData(128, 256);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Vertical streak pattern: a few dozen threads of water with their own strength.
  const streak = new Float32Array(128);
  for (let k = 0; k < 40; k++) {
    const x0 = 64 + (rnd() - 0.5) * 70,
      w = 1 + rnd() * 3,
      a = 0.3 + rnd() * 0.7;
    for (let x = 0; x < 128; x++) streak[x] += a * Math.exp(-(((x - x0) / w) ** 2));
  }
  for (let y = 0; y < 256; y++) {
    const v = y / 255; // 0 top, 1 base
    const width = 0.2 + (1 - v) ** 1.5 * 0.4;
    for (let x = 0; x < 128; x++) {
      const u = (x - 63.5) / 64;
      const core = Math.exp(-((u / width) ** 2) * 2.4);
      const threads = Math.min(1, streak[Math.round(64 + (x - 64) * (0.25 + 0.75 * v * 0.3 + 0.2))] * 0.5);
      const spray = rnd() < 0.3 * (1 - v) ? 0.7 * rnd() : 0;
      const fade = Math.min(1, v * 3.5) * (0.5 + 0.5 * v);
      const body = core * (0.6 + 0.4 * v) * (0.6 + 0.4 * threads) + spray * core;
      const a = Math.min(1, body * fade + (v > 0.92 ? core * (v - 0.92) * 8 : 0));
      const i = (y * 128 + x) * 4;
      img.data[i] = 228;
      img.data[i + 1] = 238;
      img.data[i + 2] = 255;
      img.data[i + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  // Two crossed planes per jet, all jets in one instanced draw. The second half of the
  // instances are the jets' reflections in the lake: mirrored and dimmed via instance colour.
  const a = new THREE.PlaneGeometry(1, 1);
  const b = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2);
  const jetGeo = mergeGeometries([a, b])!;
  jetGeo.translate(0, 0.5, 0);
  const count = 56;
  const jets = new THREE.InstancedMesh(jetGeo, mat, count * 2);
  jets.frustumCulled = false;
  const bright = new THREE.Color(1.15, 1.12, 1.05),
    dim = new THREE.Color(0.28, 0.3, 0.36);
  for (let i = 0; i < count * 2; i++) jets.setColorAt(i, i < count ? bright : dim);
  g.add(jets);
  // Spray crowns at the top of each jet and mist hanging over the water at the base.
  const puffTex = toTexture(radial(128, 'rgba(235,242,255,0.3)', 'rgba(220,232,255,0)'));
  const puffMat = new THREE.MeshBasicMaterial({ map: puffTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const puffGeo = mergeGeometries([new THREE.PlaneGeometry(1, 1), new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2), new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2)])!;
  // Crowns and mists share one instanced draw: [0, count) crowns, [count, 2·count) mists.
  const puffs = new THREE.InstancedMesh(puffGeo, puffMat, count * 2);
  puffs.frustumCulled = false;
  g.add(puffs);
  // The lit water around the nozzles: a warm-white glow on the lake that swells with the show.
  const glowMat = new THREE.MeshBasicMaterial({ map: toTexture(radial(128, 'rgba(225,235,255,0.22)', 'rgba(200,220,255,0)')), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(110, 26), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(0, 0.05, -6);
  glow.frustumCulled = false;
  g.add(glow);
  const tmp = new THREE.Object3D();
  g.userData.level = 0;
  g.userData.update = (time: number) => {
    // A 80-second show: gentle wave, alternating bursts, a travelling sweep, swaying
    // "oarsmen", then the finale with the tall shooters.
    const cycle = time % 80;
    let total = 0;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      let h: number;
      let fan = 0;
      if (cycle < 16) h = 0.35 + 0.3 * Math.sin(time * 1.6 - t * 9);
      else if (cycle < 30) {
        h = Math.max(0, Math.sin((time * 1.4) % Math.PI)) * (i % 2 ? 0.9 : 0.5);
        fan = i % 2 ? 0.16 : -0.16;
      } else if (cycle < 46) h = 0.15 + 0.8 * Math.exp(-(((t - ((cycle - 30) / 16)) * 5) ** 2));
      else if (cycle < 60) {
        // Oarsmen: the whole line leans together, rowing back and forth.
        h = 0.45 + 0.1 * Math.sin(time * 2 + t * 6);
        fan = Math.sin(time * 1.3 + t * 2.5) * 0.45;
      } else if (cycle < 76) {
        const k = (cycle - 60) / 16;
        h = Math.min(1.25, 0.4 + k * 0.9) * (0.85 + 0.15 * Math.sin(time * 6 + i)) * (i % 4 === 0 ? 1.15 : 1);
        fan = Math.sin(i * 1.7) * 0.12;
      } else h = Math.max(0.05, 1 - (cycle - 76) / 4);
      total += Math.min(1, h);
      const jx = (t - 0.5) * 96,
        jz = Math.sin(t * Math.PI) * -12;
      const top = 4 + h * 28;
      const wid = 1.6 + h * 2.6;
      tmp.position.set(jx, 0, jz);
      tmp.rotation.set(0, 0, fan);
      tmp.scale.set(wid, top, wid);
      tmp.updateMatrix();
      jets.setMatrixAt(i, tmp.matrix);
      // Reflection: the same jet upside down under the water line, shorter (seen at a grazing angle).
      tmp.position.set(jx, -0.05, jz);
      tmp.rotation.set(0, 0, -fan);
      tmp.scale.set(wid * 1.1, -top * 0.55, wid * 1.1);
      tmp.updateMatrix();
      jets.setMatrixAt(count + i, tmp.matrix);
      tmp.rotation.set(0, time * 0.3 + i, 0);
      tmp.position.set(jx + Math.sin(fan) * -top, top * Math.cos(fan) - 1, jz);
      tmp.scale.set(1.2 + h * 2.8, 2 + h * 5.5, 1.2 + h * 2.8);
      tmp.updateMatrix();
      puffs.setMatrixAt(i, tmp.matrix);
      tmp.position.set(jx, 1.2, jz);
      tmp.scale.set(3 + h * 4.5, 1 + h * 1.8, 3 + h * 4.5);
      tmp.updateMatrix();
      puffs.setMatrixAt(count + i, tmp.matrix);
    }
    const level = total / count;
    g.userData.level = level;
    glowMat.opacity = 0.3 + level * 0.7;
    jets.instanceMatrix.needsUpdate = true;
    puffs.instanceMatrix.needsUpdate = true;
  };
  return g;
}

/** Stone terrace over the lake: balustrade, lanterns, the building's outer face, and the night sky. */
function buildTerrace(
  root: THREE.Object3D,
  batch: { add(g: THREE.BufferGeometry, m: THREE.Material, mat: THREE.Matrix4): void },
  box: THREE.BufferGeometry,
  m: { gold: THREE.Material; darkMarble: THREE.Material; wallMat: THREE.Material; q: Quality },
) {
  const { x0, x1, z0, z1 } = TERRACE;
  const w = x1 - x0,
    d = z1 - z0;
  const stoneGeo = new THREE.PlaneGeometry(w, d);
  const uv = stoneGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / 2), uv.getY(i) * (d / 2));
  // Honed limestone paving (Poly Haven "Floor Tiles 02", 4 m per repeat; UVs here are 2 m).
  const stone = assets.material('limestone', { repeat: 0.5, rough: 0.95, normal: 0.8, tint: 0xf4e8d6, envIntensity: 0.6, fallback: () => {
      const stoneTex = toTexture(marble(512, 'cream', 41));
      stoneTex.wrapS = stoneTex.wrapT = THREE.RepeatWrapping;
      return new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.55, color: 0xeee4d2 });
    } });
  // Lit a little from within so the paving and balustrade read in the moonlight.
  stone.emissive.set(0x1e160e);
  const floor = new THREE.Mesh(stoneGeo, stone);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((x0 + x1) / 2, 0.002, (z0 + z1) / 2);
  root.add(floor);
  // Stone blocks with UVs in real units (2 m per UV, like the paving) so the scan isn't smeared along rails.
  const sbox = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const uvs = geo.attributes.uv as THREE.BufferAttribute;
    // Faces in order +x, -x, +y, -y, +z, -z; four vertices each.
    const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let i = 0; i < uvs.count; i++) {
      const [du, dv] = dims[Math.floor(i / 4)];
      uvs.setXY(i, (uvs.getX(i) * du) / 2 + x * 0.37, (uvs.getY(i) * dv) / 2 + y * 0.29);
    }
    batch.add(geo, stone, M(x, y, z));
  };
  // Slab edge and the cliff of the building below it.
  sbox((x0 + x1) / 2, -0.25, z0 - 0.05, w + 0.3, 0.5, 0.2);
  sbox((x0 + x1) / 2, -3.6, z1 - 0.4, w + 6, 7.2, 0.8);
  // Balustrade: posts, rail, and end walls.
  for (let x = x0 + 0.2; x <= x1 - 0.2; x += 0.32) batch.add(new THREE.CylinderGeometry(0.045, 0.06, 0.78, 8), stone, M(x, 0.42, z0 + 0.15));
  sbox((x0 + x1) / 2, 0.06, z0 + 0.15, w, 0.12, 0.3);
  sbox((x0 + x1) / 2, 0.86, z0 + 0.15, w + 0.1, 0.12, 0.34);
  for (const x of [x0, x1]) {
    sbox(x, 0.5, (z0 + z1) / 2, 0.3, 1.0, d);
    sbox(x, 1.05, (z0 + z1) / 2, 0.36, 0.1, d);
  }
  // Lanterns on the corners and either side of the doors.
  const glowTex = toTexture(radial(128, 'rgba(255,214,150,1)', 'rgba(255,170,90,0)'));
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe2a8 });
  for (const [lx, lz] of [[x0 + 0.3, z0 + 0.3], [x1 - 0.3, z0 + 0.3], [-2.4, z1 - 0.3], [2.4, z1 - 0.3]]) {
    batch.add(new THREE.CylinderGeometry(0.04, 0.06, 2.2, 8), m.gold, M(lx, 1.1, lz));
    batch.add(new THREE.SphereGeometry(0.13, 12, 8), lampMat, M(lx, 2.3, lz));
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(lx, 2.3, lz);
    glow.scale.setScalar(1.8);
    root.add(glow);
  }
  // Outer face of the north wall, with openings for the windows and the doors.
  const face = new THREE.Shape();
  face.moveTo(-HALL.w / 2, 0);
  face.lineTo(HALL.w / 2, 0);
  face.lineTo(HALL.w / 2, HALL.h + 0.6);
  face.lineTo(-HALL.w / 2, HALL.h + 0.6);
  face.closePath();
  for (const wx of [-12, -6, 0, 6, 12]) {
    const y0 = wx === 0 ? 0.001 : 1.1;
    const hole = new THREE.Path();
    hole.moveTo(wx - 1.7, y0);
    hole.lineTo(wx + 1.7, y0);
    hole.lineTo(wx + 1.7, 5.3);
    hole.lineTo(wx - 1.7, 5.3);
    hole.closePath();
    face.holes.push(hole);
  }
  const facade = new THREE.Mesh(new THREE.ShapeGeometry(face), stone.clone());
  (facade.material as THREE.Material).side = THREE.DoubleSide;
  facade.rotation.y = Math.PI;
  facade.position.set(0, 0, -HALL.d / 2 - 0.12);
  facade.scale.x = -1;
  root.add(facade);
  // Window reveals so the openings have depth from outside.
  for (const wx of [-12, -6, 0, 6, 12]) {
    const y0 = wx === 0 ? 0 : 1.1;
    sbox(wx, 5.35, -HALL.d / 2 - 0.06, 3.6, 0.1, 0.14);
    for (const sx of [-1.75, 1.75]) sbox(wx + sx, (y0 + 5.3) / 2, -HALL.d / 2 - 0.06, 0.1, 5.3 - y0, 0.14);
  }
  batch.add(box, m.gold, M(0, HALL.h + 0.55, -HALL.d / 2 - 0.2, 0, HALL.w, 0.12, 0.2));
  // Night sky dome, seen from the terrace and through the windows.
  const sky = document.createElement('canvas');
  sky.width = 1024;
  sky.height = 512;
  const g = sky.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#02030a');
  grad.addColorStop(0.55, '#0b1230');
  grad.addColorStop(0.75, '#2a2a4a');
  grad.addColorStop(1, '#2a2a4a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 512);
  let seed = 5;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.7})`;
    const sz = r() < 0.95 ? 1 : 2;
    g.fillRect(r() * 1024, r() * 300, sz, sz);
  }
  const skyTex = new THREE.CanvasTexture(sky);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, toneMapped: false }));
  dome.position.set(0, 0, -40);
  dome.renderOrder = -1;
  // Kept out of the static bake: the Last Night puts dawn on it (lastnight/sky.ts).
  dome.userData.dynamic = true;
  registerSky(dome);
  root.add(dome);
  return { floor, facade };
}

/** Two glass doors that swing out onto the terrace as you approach. */
function frenchDoors() {
  const group = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.25 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.16, roughness: 0.02, metalness: 0.8, envMapIntensity: 2, depthWrite: false, side: THREE.DoubleSide });
  const leafW = 1.6;
  const leaves: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(side * 1.65, 0, -HALL.d / 2);
    const leaf = new THREE.Group();
    const cx = -side * leafW / 2;
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(leafW - 0.1, DOOR_H - 0.1), glass);
    pane.position.set(cx, DOOR_H / 2, 0);
    leaf.add(pane);
    const frame = (w: number, h: number, x: number, y: number) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), gold);
      b.position.set(x, y, 0);
      leaf.add(b);
    };
    frame(leafW, 0.06, cx, 0.03);
    frame(leafW, 0.06, cx, DOOR_H - 0.03);
    frame(0.06, DOOR_H, cx - leafW / 2 + 0.03, DOOR_H / 2);
    frame(0.06, DOOR_H, cx + leafW / 2 - 0.03, DOOR_H / 2);
    frame(leafW, 0.03, cx, DOOR_H * 0.62);
    frame(0.03, DOOR_H, cx, DOOR_H / 2);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), gold);
    handle.position.set(-side * (leafW - 0.15), 1.05, 0.05);
    leaf.add(handle);
    // The frame and handle as one mesh per leaf (they swing with it).
    bakeStatic(leaf);
    leaf.traverse((o) => (o.raycast = () => {}));
    hinge.add(leaf);
    group.add(hinge);
    leaves.push(hinge);
  }
  const state = { open: 0 };
  return {
    group,
    get open() {
      return state.open;
    },
    update(player: THREE.Vector3) {
      const near = Math.hypot(player.x, player.z + HALL.d / 2) < 3.2;
      const target = near ? 1 : 0;
      state.open += (target - state.open) * 0.06;
      // Doors swing outward onto the terrace.
      leaves[0].rotation.y = state.open * 1.45;
      leaves[1].rotation.y = -state.open * 1.45;
    },
  };
}
