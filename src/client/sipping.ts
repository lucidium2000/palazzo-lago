import * as THREE from 'three';

/**
 * Drinking from a glass, a bottle or a cup held to your mouth (VR, both
 * controllers and hand tracking). Your lips are a little below and in front of
 * your eyes; a glass whose rim is there, tipped toward you past ~35°, is being
 * drunk from: the level goes down at a sip's pace and nothing spills. Tip it
 * anywhere else and it pours as before (and over your own head, it still runs
 * down your face).
 *
 * The emptier the glass, the further you tip it to drink (the drink has to
 * reach the rim): ~35° full, ~80° nearly empty.
 */

/** Lips below and ahead of the eyes (m): the headset's position is between your eyes. */
export const LIPS_DOWN = 0.085;
export const LIPS_AHEAD = 0.07;
/** The rim this close to your lips counts as at your mouth (m): the headset's visor and the controller are in the way of the real thing. */
export const AT_LIPS = 0.16;
/** Tilt (from upright) a full glass needs to drink from, and a nearly empty one. */
export const TILT_FULL = (35 * Math.PI) / 180;
export const TILT_EMPTY = (80 * Math.PI) / 180;
/** How fast a sip goes down (glass-fulls a second) at the least tilt that drinks, and tipped right back. */
export const SIP_RATE = 0.09;
export const GULP_RATE = 0.22;
/** A shot goes down in one: its rate. */
export const SHOT_RATE = 0.9;

const tmpF = new THREE.Vector3();

/** Where your lips are: from the headset (eyes) and which way it faces. */
export function lipsAt(head: THREE.Vector3, headQ: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  const fwd = tmpF.set(0, 0, -1).applyQuaternion(headQ);
  // Ahead along where you face (level), down along the world (looking down doesn't bring your chin up to your eyes).
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1).applyQuaternion(headQ);
  fwd.normalize();
  return out.copy(head).addScaledVector(fwd, LIPS_AHEAD).add(new THREE.Vector3(0, -LIPS_DOWN, 0));
}

/** The tilt needed to drink at this level (0..1 full). */
export function tiltToDrink(level: number): number {
  const l = Math.min(1, Math.max(0, level));
  return TILT_EMPTY + (TILT_FULL - TILT_EMPTY) * l;
}

/**
 * Is this glass being drunk from? `rim`: the middle of its rim (world);
 * `up`: its axis (world, unit); `level`: how full; `lips`: lipsAt().
 * Returns the sip rate (glass-fulls/s), or 0 when it isn't.
 */
export function drinkingRate(rim: THREE.Vector3, up: THREE.Vector3, level: number, lips: THREE.Vector3, o: { shot?: boolean; reach?: number } = {}): number {
  if (level <= 0.001) return 0;
  if (rim.distanceTo(lips) > (o.reach ?? AT_LIPS)) return 0;
  const tilt = Math.acos(Math.min(1, Math.max(-1, up.y)));
  const need = tiltToDrink(level);
  if (tilt < need) return 0;
  if (o.shot) return SHOT_RATE;
  // Tipped further than it needs: a gulp more than a sip.
  const more = Math.min(1, (tilt - need) / (Math.PI / 4));
  return SIP_RATE + (GULP_RATE - SIP_RATE) * more;
}

/**
 * One frame of drinking: how much goes down (glass-fulls) for a rate over `dt`,
 * never more than is left (an empty glass stays empty).
 */
export function swallow(level: number, rate: number, dt: number): number {
  if (rate <= 0 || level <= 0 || dt <= 0) return 0;
  return Math.min(level, rate * dt);
}

/** Your own glass this close to your eyes (m) is at your face: you see the glass, not a wall of drink. */
export const FACE_NEAR = 0.17;

/** Is a glass (its middle, world) up at your face? */
export function atFace(glassMid: THREE.Vector3, eye: THREE.Vector3): boolean {
  return glassMid.distanceTo(eye) < FACE_NEAR;
}

/**
 * Your own glass held up around your mouth (rim near your lips, not up over
 * your head): it never pours, tipped or not. You're drinking, or about to, and
 * a stray stream there would land in your eyes.
 */
export const MOUTH_ZONE = 0.24;
export function atMouth(rim: THREE.Vector3, eye: THREE.Vector3, lips: THREE.Vector3): boolean {
  return rim.distanceTo(lips) < MOUTH_ZONE && rim.y < eye.y + 0.04;
}
