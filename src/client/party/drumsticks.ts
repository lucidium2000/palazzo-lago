import * as THREE from 'three';

/**
 * A drumstick in your hand in VR (bandplay.ts plays the drums with it; tests in
 * tests/drumsticks.test.ts), held the way a drummer holds one (a matched
 * grip): the fulcrum between the thumb and the index finger, about a third of
 * the way up from the butt (`HELD.fulcrum`), the back fingers wrapped round
 * it, the stick running diagonally across the palm from the heel of the hand
 * and out between thumb and index, pointing on ahead of your knuckles and in
 * toward the middle (the sticks of two hands make a V).
 *
 * - A controller: its grip space is the hand round the handle (WebXR: the
 *   origin in the palm, -Z along the handle out of the top of the fist, the
 *   fingers wrapped round it pointing down and forward: hands.ts
 *   GRIP_HOLD), so the stick is along the handle tipped toward the fingers
 *   (`GRIP_STICK`).
 * - A tracked hand: from the wrist joint alone (WebXR: -Z toward the
 *   fingers, -Y out of the palm, the thumb on -X for a right hand and +X for
 *   a left one): the fingers can be loose, curled or jittering, the stick
 *   stays put in the hand (`WRIST_STICK`). Hold your hand in a loose fist,
 *   as if round a stick.
 *
 * Its tip, `HELD.len - HELD.fulcrum` past the fulcrum, is what hits the drums
 * (bandhit.ts strike: swept, so a fast stick can't pass through a head).
 */

export const HELD = {
  /** The stick's length (m), and where the hand holds it (m from the butt). */
  len: 0.4,
  fulcrum: 0.11,
};

/** On a controller (grip space): the stick's direction, and where the fulcrum is (the palm, a touch toward the thumb). */
export const GRIP_STICK = {
  dir: new THREE.Vector3(0, -0.45, -1).normalize(),
  at: new THREE.Vector3(0, 0, -0.01),
};

/**
 * On a tracked hand (the wrist joint's frame): the fulcrum this far toward
 * the fingers, out of the palm and toward the thumb (m), the stick this far
 * round from the thumb's side toward the fingers (rad) and tipped this much
 * toward the palm (rad).
 */
export const WRIST_STICK = { fwd: 0.075, palm: 0.03, thumb: 0.012, round: 1.0, tip: 0.1 };

export interface HeldStick {
  /** Where the hand holds it (world). */
  fulcrum: THREE.Vector3;
  /** Butt → tip (world, unit). */
  dir: THREE.Vector3;
}

export const newHeldStick = (): HeldStick => ({ fulcrum: new THREE.Vector3(), dir: new THREE.Vector3() });

/** The stick in a controller's hand: its grip's world position and rotation. */
export function stickFromGrip(pos: THREE.Vector3, q: THREE.Quaternion, out: HeldStick): HeldStick {
  out.fulcrum.copy(GRIP_STICK.at).applyQuaternion(q).add(pos);
  out.dir.copy(GRIP_STICK.dir).applyQuaternion(q);
  return out;
}

const _thumb = new THREE.Vector3(),
  _fing = new THREE.Vector3(),
  _palm = new THREE.Vector3();

/** The stick in a tracked hand: its wrist joint's world position and rotation, and which hand. */
export function stickFromWrist(pos: THREE.Vector3, q: THREE.Quaternion, side: 'left' | 'right', out: HeldStick): HeldStick {
  const W = WRIST_STICK;
  _fing.set(0, 0, -1).applyQuaternion(q);
  _palm.set(0, -1, 0).applyQuaternion(q);
  _thumb.set(side === 'right' ? -1 : 1, 0, 0).applyQuaternion(q);
  out.fulcrum.copy(pos).addScaledVector(_fing, W.fwd).addScaledVector(_palm, W.palm).addScaledVector(_thumb, W.thumb);
  out.dir
    .copy(_thumb)
    .multiplyScalar(Math.cos(W.round))
    .addScaledVector(_fing, Math.sin(W.round))
    .normalize()
    .multiplyScalar(Math.cos(W.tip))
    .addScaledVector(_palm, Math.sin(W.tip))
    .normalize();
  return out;
}

/** The tip (world) of a held stick, into `out`. */
export function tipOf(s: HeldStick, out: THREE.Vector3): THREE.Vector3 {
  return out.copy(s.fulcrum).addScaledVector(s.dir, HELD.len - HELD.fulcrum);
}

/** Where the sticks are: in your hands at the drums (`auto`), picked up off the snare (`picked`), or put down. */
export type StickState = 'down' | 'auto' | 'picked';

/**
 * Who holds each stick this frame (left, right): at the drums both hands
 * have one (unless a hand's holding something else), picked-up sticks stay
 * in the hand that took them until it lets go or you walk off with them
 * (`far`), and leaving the drums puts auto ones back on the snare.
 */
export function stickStates(prev: readonly StickState[], o: { atDrums: boolean; hand: readonly boolean[]; busy: readonly boolean[]; far: boolean }, out: StickState[]): StickState[] {
  for (let s = 0; s < 2; s++) {
    let st = prev[s];
    if (o.far || !o.hand[s]) st = 'down';
    else if (st === 'auto' && !o.atDrums) st = 'down';
    else if (st === 'down' && o.atDrums && !o.busy[s]) st = 'auto';
    out[s] = st;
  }
  return out;
}

/** Put a stick mesh (built along +y from its butt) in the hand. */
export function placeHeld(mesh: THREE.Object3D, s: HeldStick) {
  _palm.copy(s.fulcrum).addScaledVector(s.dir, -HELD.fulcrum);
  _q.setFromUnitVectors(Y, s.dir);
  mesh.matrix.compose(_palm, _q, ONE);
  mesh.matrixWorldNeedsUpdate = true;
  mesh.visible = true;
}
const _q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
