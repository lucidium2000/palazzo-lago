import * as THREE from 'three';
import { rotateWorld } from './net/embody';

/**
 * Your own body while you glide on the stick (selfbody.ts): never drawn ahead
 * of your eyes.
 *
 * Smooth locomotion moves your head; the body has to come along underneath
 * it. Measured in an emulated Quest 3 session (v296), moving forward drew it
 * ahead of you in three ways at once:
 *  - the frame was drawn from where your eyes were before you moved (the XR
 *    cameras were placed before the rig moved), the body from after: a run at
 *    72 Hz put everything 4 cm further ahead;
 *  - the Run clip lifts the knee 0.28 m ahead of your eyes and leans the chest
 *    and neck forward, under and past your chin;
 *  - the toes reach 0.15 m past the ankle, so even an ankle kept at its
 *    standing spot left the toes out in front.
 *
 * So while you move (and only then: standing still, the body is as it was):
 * the legs swing less, the torso stands upright, each ankle stays far enough
 * back for its toes to be behind your eyes, and finally the whole body is
 * moved back along the way you go until no part of it (arms aside: they
 * follow your real hands) is more than `MOVE_MARGIN` ahead of your eyes.
 */

/** Moving, nothing of your body (arms aside) is drawn more than this ahead of your eyes, along the way you go (metres). */
export const MOVE_MARGIN = 0.02;
/** How much of the Walk and Run clips' swing your legs keep while you glide (the rest is standing). */
export const GAIT_SWING = 0.45;
/** The body eases back to where it stands this fast once there's room (metres per second). */
const SETTLE = 0.35;

/** The bones whose shape counts (the arms follow your real hands; the head and neck are hidden). */
export const TRUNK = ['Hips', 'Abdomen', 'Torso', 'Chest', 'ShoulderL', 'ShoulderR', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR'];

type Bones = Record<string, THREE.Object3D | undefined>;

/** The outline of a body: for each bone, a few of its skin's outermost points, in the bone's own frame. */
export interface Hull {
  mesh: THREE.SkinnedMesh;
  parts: { name: string; bone: THREE.Object3D; pts: THREE.Vector3[] }[];
}

const DIRS: THREE.Vector3[] = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) DIRS.push(new THREE.Vector3(x, y, z).normalize());

/**
 * The outline of a skinned character (once, when it's put on): for each bone
 * in `names`, the vertices it mostly moves that reach furthest in each of 26
 * directions, kept in the bone's frame so they go wherever the bone goes.
 */
export function makeHull(mesh: THREE.SkinnedMesh, names = TRUNK): Hull {
  const g = mesh.geometry;
  const pos = g.attributes.position,
    si = g.attributes.skinIndex,
    sw = g.attributes.skinWeight;
  const bones = mesh.skeleton.bones;
  const want = new Map<number, string>();
  bones.forEach((b, i) => {
    const n = b.name.replace(/\./g, '');
    if (names.includes(n)) want.set(i, n);
  });
  const best = new Map<number, { d: number; p: THREE.Vector3 }[]>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let wm = 0,
      bi = -1;
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j);
      if (w > wm) {
        wm = w;
        bi = si.getComponent(i, j);
      }
    }
    if (wm < 0.5 || !want.has(bi)) continue;
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    let row = best.get(bi);
    if (!row) best.set(bi, (row = DIRS.map(() => ({ d: -Infinity, p: new THREE.Vector3() }))));
    for (let k = 0; k < DIRS.length; k++) {
      const d = v.dot(DIRS[k]);
      if (d > row[k].d) {
        row[k].d = d;
        row[k].p.copy(v);
      }
    }
  }
  const parts: Hull['parts'] = [];
  for (const [bi, row] of best) {
    const inv = mesh.skeleton.boneInverses[bi];
    const pts: THREE.Vector3[] = [];
    for (const r of row) {
      const p = r.p.clone().applyMatrix4(inv);
      if (!pts.some((q) => q.distanceToSquared(p) < 1e-6)) pts.push(p);
    }
    parts.push({ name: want.get(bi)!, bone: bones[bi], pts });
  }
  return { mesh, parts };
}

const _m = new THREE.Matrix4();
const _w = new THREE.Vector3();

/**
 * How far the body reaches along `dir` (a level unit vector) past `from`
 * (metres; negative: it's all behind). With world matrices current. `only`
 * limits it to some bones.
 */
export function reachAlong(h: Hull, from: THREE.Vector3, dir: THREE.Vector3, only?: (name: string) => boolean): number {
  let most = -Infinity;
  const base = _m.copy(h.mesh.matrixWorld).multiply(h.mesh.bindMatrixInverse);
  const m = new THREE.Matrix4();
  for (const part of h.parts) {
    if (only && !only(part.name)) continue;
    m.multiplyMatrices(base, part.bone.matrixWorld);
    for (const p of part.pts) {
      _w.copy(p).applyMatrix4(m);
      const a = (_w.x - from.x) * dir.x + (_w.z - from.z) * dir.z;
      if (a > most) most = a;
    }
  }
  return most;
}

/**
 * Stands the torso up (with world matrices current): the line from the hips to
 * the neck loses `weight` of its lean along `fwd`, turning at the first spine
 * bone (the Run clip leans the chest forward, under your chin).
 */
export function upright(b: Bones, fwd: THREE.Vector3, weight: number) {
  if (weight <= 0.001) return;
  const spine = b.Abdomen ?? b.Spine ?? b.Torso;
  const hips = b.Hips,
    neck = b.Neck ?? b.Head;
  if (!spine || !hips || !neck) return;
  const base = spine.getWorldPosition(new THREE.Vector3());
  const cur = neck.getWorldPosition(new THREE.Vector3()).sub(base);
  const lean = cur.x * fwd.x + cur.z * fwd.z;
  const want = cur.clone().addScaledVector(fwd, -lean * weight);
  rotateWorld(spine, cur, want);
}

/**
 * Keeps a moving body behind your eyes: call after it's posed (with world
 * matrices current), before the arms reach your hands. Moves `root` back along
 * `dir` (the way you're going, level unit) until nothing of it reaches more
 * than MOVE_MARGIN past `eye`, by `weight` (how much you're moving: 0 leaves
 * it alone). Walking backwards, it never moves the body out in front of you
 * (along `fwd`, your facing) to do so. It moves back at once and settles back
 * slowly (no stepping to and fro with each stride).
 */
export class KeepBehind {
  /** How far back the body is held now (metres). */
  held = 0;
  readonly shift = new THREE.Vector3();

  apply(h: Hull, root: THREE.Object3D, eye: THREE.Vector3, dir: THREE.Vector3, fwd: THREE.Vector3, weight: number, dt: number) {
    const over = weight > 0.001 ? Math.max(0, reachAlong(h, eye, dir) - MOVE_MARGIN) * weight : 0;
    this.held = Math.max(over, this.held - SETTLE * dt);
    this.shift.set(0, 0, 0);
    if (this.held < 1e-4) return;
    this.shift.copy(dir).multiplyScalar(-this.held);
    // Never out in front of you (walking backwards: your back is what's ahead).
    const toward = this.shift.x * fwd.x + this.shift.z * fwd.z;
    if (toward > 0) {
      const room = Math.max(0, MOVE_MARGIN - reachAlong(h, eye, fwd));
      if (toward > room) this.shift.addScaledVector(fwd, room - toward);
    }
    root.position.add(this.shift);
    root.updateMatrixWorld(true);
  }
}
