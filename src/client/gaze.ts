import * as THREE from 'three';

/**
 * Where someone looks when they're paying attention to a person (you, or a
 * friend who's talking to them in a shared game): their head turns to the
 * other person's head (eye height aware: seated, short or tall, you crouching
 * or on a stool), and if that's well off to the side (more than about 60°)
 * the upper body turns too. The turn is quick (about 0.3 s) and eases back
 * slowly afterwards (people.ts).
 *
 * The bones are turned in the world's frame (about the world's up and the
 * body's side axis, like people.ts swingForward): the character models'
 * bone axes differ, so a local rotateX/rotateY tips most of them the wrong way.
 */

export const GAZE = {
  /** Beyond this (rad, ~60°) off the body's facing, the upper body turns as well. */
  torsoFrom: 1.05,
  /** At most this much (rad) of the turn in the upper body. */
  torsoMax: 0.6,
  /** The head turns at most this far (rad) from the shoulders. */
  headMax: 1.25,
  /** Up or down at most this far (rad). */
  pitchMax: 0.45,
  /** Easing rates (1/s): toward someone they attend (~95% in 0.3 s), and back afterwards. */
  turnRate: 10,
  backRate: 3,
};

export interface Gazer {
  pos: { x: number; y: number; z: number };
  seated: boolean;
  look: { height: number };
}

export interface Attender extends Gazer {
  yaw: number;
  attendUntil: number;
  /** Someone else they're attending to (a friend's avatar talking to them), instead of you. */
  attendTo: Gazer | null;
}

/** Eye height (world y) of a person: seated or standing, by their height. */
export function eyeY(p: Gazer): number {
  return p.pos.y + (p.seated ? 1.16 : 1.6) * (p.look.height / 1.8);
}

/**
 * Whose head they look at while attending (time < attendUntil): the friend
 * talking to them if there is one, else you (`you`: your head). Null when
 * they aren't attending anyone.
 */
export function gazeTarget(p: Attender, you: THREE.Vector3, time: number, out: THREE.Vector3): THREE.Vector3 | null {
  if (time >= p.attendUntil) return null;
  const o = p.attendTo;
  // (A friend who's walked off: you again.)
  if (o && Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < 5) return out.set(o.pos.x, eyeY(o), o.pos.z);
  return out.copy(you);
}

/**
 * The turn toward `target` from eyes at `eye` on a body facing `yaw`: the
 * upper body's share (only past ~60°), the head's (relative to the shoulders),
 * and the pitch (up positive).
 */
export function gazeAngles(eye: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }, yaw: number): { head: number; torso: number; pitch: number } {
  const dx = target.x - eye.x,
    dz = target.z - eye.z;
  let rel = Math.atan2(dx, dz) - yaw;
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  const torso = Math.sign(rel) * Math.min(GAZE.torsoMax, Math.max(0, Math.abs(rel) - GAZE.torsoFrom));
  const head = THREE.MathUtils.clamp(rel - torso, -GAZE.headMax, GAZE.headMax);
  const pitch = THREE.MathUtils.clamp(Math.atan2(target.y - eye.y, Math.max(0.3, Math.hypot(dx, dz))), -GAZE.pitchMax, GAZE.pitchMax);
  return { head, torso, pitch };
}

const UP = new THREE.Vector3(0, 1, 0);
const _side = new THREE.Vector3();
const _p = new THREE.Quaternion();
const _pi = new THREE.Quaternion();
const _r = new THREE.Quaternion();
const _q = new THREE.Quaternion();

/**
 * Turns a bone by `yaw` about the world's up and tips it by `pitch` (up
 * positive) about the side axis of a body facing `facing`: in the world's
 * frame, whatever the bone's own axes are.
 */
export function turnBone(bone: THREE.Object3D | undefined, yaw: number, pitch: number, facing: number) {
  if (!bone?.parent) return;
  // Never on top of last frame's turn: a bone nothing re-poses every frame (a seated or held pose)
  // would otherwise keep turning, round and round. If the bone still holds exactly what we left in it,
  // start again from the pose it had before; if something re-posed it since, that's the new base.
  const u = bone.userData as { gazeBase?: THREE.Quaternion; gazeLeft?: THREE.Quaternion };
  if (u.gazeLeft && u.gazeBase && bone.quaternion.equals(u.gazeLeft)) bone.quaternion.copy(u.gazeBase);
  (u.gazeBase ??= new THREE.Quaternion()).copy(bone.quaternion);
  if (yaw === 0 && pitch === 0) {
    (u.gazeLeft ??= new THREE.Quaternion()).copy(bone.quaternion);
    return;
  }
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_p);
  _pi.copy(_p).invert();
  // Pitch first about the shoulders' side axis, then the turn: the same as tipping about the turned head's side.
  _side.set(Math.cos(facing), 0, -Math.sin(facing));
  _r.setFromAxisAngle(UP, yaw).multiply(_q.setFromAxisAngle(_side, -pitch));
  // world' = R * world  =>  local' = parent^-1 * R * parent * local.
  bone.quaternion.premultiply(_pi.multiply(_r).multiply(_p)).normalize();
  (u.gazeLeft ??= new THREE.Quaternion()).copy(bone.quaternion);
}

/**
 * They pay attention to `who` (null: you) for `seconds` from `now` (crowd
 * time): look at them, and keep looking until then. A different person than
 * the one they were attending takes over at once.
 */
export function attend(p: Pick<Attender, 'attendUntil' | 'attendTo'>, now: number, seconds: number, who: Gazer | null = null) {
  if (p.attendTo !== who) {
    p.attendTo = who;
    p.attendUntil = Math.min(p.attendUntil, now);
  }
  p.attendUntil = Math.max(p.attendUntil, now + seconds);
}
