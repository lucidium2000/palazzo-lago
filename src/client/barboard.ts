import * as THREE from 'three';
import { ABOVE, headBall, stackBase, type HeadPerson } from './abovehead';
import { CHEST_MIC } from './chestmic';
import { MARK } from './moodmark';

/**
 * Where the VR drink menu goes at a bar, so you can see the bartender's face.
 *
 * The menu board floats over her head, like a real bar's menu board: its
 * bottom edge sits above everything that floats over her head (abovehead.ts:
 * the listening ear, a mood mark; in VR her words go in the info strip, not a
 * bubble) as you see it from your eyes, wherever you stand, however tall you
 * are or if you're sitting. It hangs between you and her (a little over half
 * way), faces your eyes (tipped back toward you, never rolled), and is sized
 * for its distance so its words read the same size as the old panel on the
 * counter did (drink names 1.3° tall; nothing under the VR info text's 1.1°).
 *
 * It's up out of a fingertip's reach, so you point at it (laser, or a hand's
 * pinch ray) or use the order pad: a small strip on the counter top beside you
 * (to your right, along the counter, low), never between you and her face,
 * with ‹ › to step through the menu (the board lights the one you're on),
 * "Order" and a tip, all big enough to poke.
 */
export const BOARD = {
  /** Cap height of the drink names (degrees), as the old panel on the counter at arm's length (1.26°). */
  capDeg: 1.3,
  /** Cap height (canvas px) of the drink names' font (bar.ts buildVrMenu: 34px). */
  capPx: 24,
  /** The board's bottom edge this far (degrees) above the top of her ear/mood row as you see it. */
  clearDeg: 1.2,
  /** How far along the way to her head the board hangs (of your horizontal distance to her), and its limits (m, eye to its middle). */
  frac: 0.62,
  minDist: 0.8,
  maxDist: 1.2,
  /** Glides to where it should be at this rate (1/s), so it doesn't swim with every nod. */
  follow: 6,
};

/** The order pad on the counter top: across (m), how far to your right along the counter (m), how far in from the guest edge. */
export const PAD = { width: 0.46, side: 0.42 };

/**
 * The tallest row the ear and a mood mark make over a head `dist` m from your
 * eyes (m): the ear grows with distance (chestmic.ts) and pulses while it
 * hears you; a mood mark rises as it goes (moodmark.ts). Then the gap to what's above.
 */
export function rowReserve(dist: number): number {
  const grow = Math.min(CHEST_MIC.maxGrow, Math.max(1, dist / CHEST_MIC.growFrom));
  const ear = Math.max(CHEST_MIC.dot * grow * 1.08 * 1.08, CHEST_MIC.pillH * grow) + 2 * CHEST_MIC.bob;
  const mark = MARK.size + MARK.rise;
  return Math.max(ear, mark) + ABOVE.between;
}

const _base = new THREE.Vector3();
const _ball = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

/** Elevation (radians) of `p` seen from `eye`. */
export function elevation(eye: THREE.Vector3, p: THREE.Vector3): number {
  return Math.atan2(p.y - eye.y, Math.hypot(p.x - eye.x, p.z - eye.z));
}

export interface BoardPlace {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  /** Its size: metres per canvas pixel. */
  mpp: number;
  /** Elevations (degrees) from your eyes: the top of her ear/mood row, the board's bottom edge, its top edge. */
  stackDeg: number;
  bottomDeg: number;
  topDeg: number;
  /** Eye to the board's middle (m). */
  dist: number;
}

/**
 * Where the menu board (`pxW` × `pxH` canvas px) goes over `p` seen from
 * `eye`: its middle, its turn (facing your eyes, no roll) and its size (m a px).
 * `live`: the row over her head right now (abovehead.ts HeadStack), if taller than the reserve.
 */
export function placeBoard(p: HeadPerson, eye: THREE.Vector3, pxW: number, pxH: number, live = 0): BoardPlace {
  stackBase(p, eye, _base);
  // The top of the row over her head (stacked up from the base).
  const row = Math.max(rowReserve(_base.distanceTo(eye)), live > 0 ? live + ABOVE.between : 0);
  _base.y += row;
  const stack = elevation(eye, _base);
  const bottom = stack + THREE.MathUtils.degToRad(BOARD.clearDeg);
  // Toward her head, a little over half way.
  headBall(p, _ball);
  _dir.set(_ball.x - eye.x, 0, _ball.z - eye.z);
  const h = _dir.length();
  if (h > 1e-4) _dir.divideScalar(h);
  else _dir.set(0, 0, -1);
  const dist = THREE.MathUtils.clamp(h * BOARD.frac, BOARD.minDist, BOARD.maxDist);
  // Its size: the drink names `capDeg` tall at this distance.
  const mpp = (dist * Math.tan(THREE.MathUtils.degToRad(BOARD.capDeg))) / BOARD.capPx;
  const half = Math.atan((pxH * mpp) / 2 / dist);
  // Facing your eyes, its bottom edge at `bottom`: its middle `half` higher.
  const mid = Math.min(bottom + half, THREE.MathUtils.degToRad(85));
  const pos = eye.clone().addScaledVector(_dir, dist * Math.cos(mid)).addScaledVector(UP, dist * Math.sin(mid));
  // (A plane's front is +z: it looks at your eyes.)
  _m.lookAt(eye, pos, UP);
  const quat = new THREE.Quaternion().setFromRotationMatrix(_m);
  const deg = THREE.MathUtils.radToDeg;
  return { pos, quat, mpp, stackDeg: deg(stack), bottomDeg: deg(mid - half), topDeg: deg(mid + half), dist };
}

/**
 * Where the order pad (`w` × `h` m) stands at `at` on the counter top (its
 * bottom edge resting on it), facing your eyes, no roll.
 */
export function placePad(at: THREE.Vector3, eye: THREE.Vector3, h: number): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const pos = at.clone();
  // Tipped back to face your eyes: its middle is half its height up the slope.
  for (let i = 0; i < 2; i++) {
    const tilt = elevation(pos, eye);
    pos.y = at.y + 0.012 + (h / 2) * Math.cos(tilt);
  }
  _m.lookAt(eye, pos, UP);
  return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(_m) };
}
