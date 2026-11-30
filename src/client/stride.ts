import * as THREE from 'three';
import { reach } from './net/embody';

/**
 * Your own legs while you walk in VR (selfbody.ts): stepping under you, never
 * out in front.
 *
 * The Walk and Run clips have no root motion (the hips stay put over the
 * root), but their stride is a real one: at heel strike the front ankle lands
 * about 0.35 m ahead of the hips, which on your body (hung from your neck)
 * put the leading foot 0.25 m ahead of your eyes and its toes 0.44 m ahead.
 * Looking down while you glide forward, that reads as your body walking half
 * a step ahead of you, and at a table your feet seem to be under it before you
 * are. Smooth locomotion moves you, not your feet, so the stride doesn't need
 * its full length: the forward half of each step is folded in so the ankle
 * never passes `AHEAD` (where it rests when you stand still), and the back half
 * is shortened a little; the knees follow by IK.
 */

/**
 * Along your facing, relative to your neck's pivot (metres at an average
 * size): where your ankles rest standing still, and the furthest ahead one
 * goes while you walk.
 */
export const STRIDE: Stride = { rest: -0.04, ahead: 0.03, back: 0.7 };

/** Where an ankle rests, the furthest ahead it goes and how much of the back half of a step it keeps (see foldStride). */
export interface Stride {
  rest: number;
  ahead: number;
  back: number;
}

/**
 * Where an ankle `a` metres ahead of your neck (negative: behind) in the clip
 * goes instead: up to the resting spot unchanged; past it, eased in so it
 * approaches `ahead` and never reaches it; behind it, shortened by `back`.
 */
export function foldStride(a: number, s = STRIDE): number {
  const d = a - s.rest;
  if (d <= 0) return s.rest + d * s.back;
  const room = s.ahead - s.rest;
  return s.rest + room * (1 - Math.exp(-d / room));
}

type Bones = Record<string, THREE.Object3D | undefined>;
const _f = new THREE.Vector3();
const _t = new THREE.Vector3();
const _p = new THREE.Vector3();

/**
 * Folds the animated stride (after the mixer, with world matrices current):
 * each ankle moves back along `fwd` per foldStride, measured from `neck`, and
 * the leg reaches it by IK. `scale` is your size (the offsets are at an
 * average size); `weight` how much you're walking (0 leaves the legs alone);
 * `limits` the stride (measured from `neck`), or one per foot.
 */
export function tuckStride(b: Bones, neck: THREE.Vector3, fwd: THREE.Vector3, scale: number, weight: number, limits: Stride | ((side: 'L' | 'R') => Stride) = STRIDE) {
  if (weight <= 0.001) return;
  for (const s of ['L', 'R'] as const) {
    const upper = b[`UpperLeg${s}`],
      lower = b[`LowerLeg${s}`],
      foot = b[`Foot${s}`];
    if (!upper || !lower || !foot) continue;
    foot.getWorldPosition(_f);
    const a = ((_f.x - neck.x) * fwd.x + (_f.z - neck.z) * fwd.z) / scale;
    const shift = (foldStride(a, typeof limits === 'function' ? limits(s) : limits) - a) * scale;
    if (Math.abs(shift) < 1e-4) continue;
    _t.copy(_f).addScaledVector(fwd, shift);
    // Knees forward, as in the clip.
    upper.getWorldPosition(_p).addScaledVector(fwd, 1).add(new THREE.Vector3(0, 0.2, 0));
    const end = reach(upper, lower, foot, _t, _p, weight);
    // A root-parented foot (these rigs) is moved to the shin's new end; one under the shin went with it.
    let attached = false;
    for (let o = foot.parent; o; o = o.parent) if (o === lower) attached = true;
    if (end && !attached && foot.parent) {
      foot.parent.updateWorldMatrix(true, false);
      foot.position.copy(foot.parent.worldToLocal(end));
    }
    foot.updateMatrixWorld(true);
  }
}
