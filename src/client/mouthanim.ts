import * as THREE from 'three';
import type { MouthAnim } from './mouthreact';

/**
 * What someone's body does when something's put in their mouth (mouthplay.ts),
 * laid over their pose after the clips, the look-at and a hit's head snap
 * (people.ts calls mouthPose):
 *
 *  - recoil: the head jerks back, the body leans away, the right hand swats
 *    across the face;
 *  - push: head turned aside, both hands up and out, shoving yours off;
 *  - chew: the jaw working (faces.ts chewOpen) and a little nod with it;
 *  - lean: leaning back from what's offered, a shake of the head;
 *  - sip: the head tips back as they drink, a swallow at the end;
 *  - cough: doubled over in bursts, a hand to the mouth;
 *  - spit: head forward to spit, turned aside, the back of the hand across the mouth;
 *  - laugh: a little toss of the head back (their recorded laugh does the rest).
 *
 * Arm moves are turns in the body's own frame (like people.ts swingForward),
 * so they work on every character model whatever its bones' local axes.
 */

export interface MouthAct {
  kind: MouthAnim;
  /** Seconds in, and how long it lasts. */
  t: number;
  dur: number;
}

/** How long each lasts (s); a sip runs as long as they're drinking (mouthplay.ts extends it). */
export const ACT_DUR: Record<MouthAnim, number> = { recoil: 1.1, push: 1.2, chew: 2.2, lean: 1.4, sip: 1.6, cough: 1.7, spit: 1.3, laugh: 0.9 };

/** Chewing lasts this long after a bite (s). */
export const CHEW_S = 2.2;
/** A face wet from a drink poured down it stays wet this long (s). */
export const WET_S = 8;

interface MouthBody {
  mouthAct: MouthAct | null;
  chewT: number;
  wetT: number;
  yaw: number;
  seed: number;
}

/** Start one (it replaces whatever they were doing with their mouth). */
export function startAct(p: MouthBody, kind: MouthAnim, dur = ACT_DUR[kind]) {
  p.mouthAct = { kind, t: 0, dur };
  if (kind === 'chew') p.chewT = Math.max(p.chewT, CHEW_S);
}

/** Each frame (people.ts Crowd.update): the clock, and it's over when it's over. */
export function stepMouth(p: MouthBody, dt: number) {
  if (p.mouthAct) {
    p.mouthAct.t += dt;
    if (p.mouthAct.t >= p.mouthAct.dur) p.mouthAct = null;
  }
  p.chewT = Math.max(0, p.chewT - dt);
  p.wetT = Math.max(0, p.wetT - dt);
}

/** How far in and back out (0..1..0): quick in over `a` of it, held, out over the last `b`. */
export function inOut(u: number, a = 0.15, b = 0.35): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < a) return u / a;
  if (u > 1 - b) return (1 - u) / b;
  return 1;
}

/** A jolt: sharp in, a slower settle (0..1..0 over u 0..1). */
export function jolt(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  return u < 0.12 ? u / 0.12 : Math.pow(1 - (u - 0.12) / 0.88, 1.6);
}

/** The jaw while chewing (0..~0.3 of fully open), `t` their clock: a chew every ~0.7 s. */
export function chewOpen(chewT: number, t: number): number {
  if (chewT <= 0) return 0;
  const fade = Math.min(1, chewT * 2);
  return (0.06 + 0.22 * Math.max(0, Math.sin(t * 9))) * fade;
}

const _pq = new THREE.Quaternion();
const _pi = new THREE.Quaternion();
const _r = new THREE.Quaternion();
const SIDE = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Turns a bone by `a` about a world axis, from wherever it is (the same as people.ts swingForward). */
function turn(bone: THREE.Object3D | undefined, axis: THREE.Vector3, a: number) {
  if (!bone?.parent || Math.abs(a) < 1e-4) return;
  bone.parent.getWorldQuaternion(_pq);
  _pi.copy(_pq).invert();
  _r.setFromAxisAngle(axis, a);
  bone.quaternion.premultiply(_pi.multiply(_r).multiply(_pq)).normalize();
  bone.updateMatrixWorld(true);
}
/** Forward (up in front) about their side axis. */
const fwd = (bone: THREE.Object3D | undefined, a: number) => turn(bone, SIDE, -a);
/** Across: + toward their left (the right arm across the chest), about the vertical. */
const across = (bone: THREE.Object3D | undefined, a: number) => turn(bone, UP, a);

/**
 * The pose for whatever they're doing with their mouth, on top of the rest
 * (`b`: their rig's bones by name; `time`: the crowd's clock).
 */
export function mouthPose(p: MouthBody, b: Record<string, THREE.Object3D | undefined>, time: number, seated = false) {
  SIDE.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
  const t = time + p.seed;
  // Chewing: the head works a little with the jaw.
  if (p.chewT > 0) b.Head?.rotateX(0.035 * Math.max(0, Math.sin(t * 9)) * Math.min(1, p.chewT * 2));
  const a = p.mouthAct;
  if (!a) return;
  const u = a.t / a.dur;
  const spine = b['Spine'] ?? b['Abdomen'];
  // (Seated, the body doesn't lean much: the arms and head do it.)
  const lean = seated ? 0.4 : 1;
  switch (a.kind) {
    case 'recoil': {
      const e = jolt(u);
      b.Head?.rotateX(-0.42 * e);
      b.Neck?.rotateX(-0.15 * e);
      fwd(spine, -0.2 * e * lean);
      // The swat: up and across the face fast, then down.
      const s = u < 0.18 ? u / 0.18 : Math.max(0, 1 - (u - 0.18) / 0.4);
      fwd(b['UpperArmR'], 1.35 * s);
      across(b['UpperArmR'], 0.55 * s);
      fwd(b['LowerArmR'], 0.7 * s);
      break;
    }
    case 'push': {
      const e = inOut(u, 0.12, 0.4);
      b.Head?.rotateY(0.4 * e);
      b.Head?.rotateX(-0.22 * e);
      fwd(spine, -0.12 * e * lean);
      for (const [s, k] of [['R', 1], ['L', -1]] as const) {
        fwd(b['UpperArm' + s], 1.25 * e);
        across(b['UpperArm' + s], 0.2 * k * e);
        fwd(b['LowerArm' + s], 0.25 * e);
      }
      break;
    }
    case 'lean': {
      const e = inOut(u, 0.2, 0.4);
      fwd(spine, -0.16 * e * lean);
      b.Head?.rotateX(-0.12 * e);
      // A "no" shake through the first part.
      if (u < 0.65) b.Head?.rotateY(0.22 * Math.sin(u * 30) * e);
      break;
    }
    case 'sip': {
      const e = inOut(u, 0.2, 0.25);
      b.Head?.rotateX(-0.36 * e);
      b.Neck?.rotateX(-0.14 * e);
      fwd(spine, -0.05 * e * lean);
      // The swallow as it ends: a little dip.
      if (u > 0.8) b.Head?.rotateX(0.1 * Math.sin(((u - 0.8) / 0.2) * Math.PI));
      break;
    }
    case 'cough': {
      const e = inOut(u, 0.08, 0.3);
      const burst = Math.abs(Math.sin(a.t * 11)) * e;
      fwd(spine, 0.22 * burst * lean);
      b.Head?.rotateX(0.18 * burst);
      // A hand to the mouth.
      fwd(b['UpperArmR'], 1.1 * e);
      across(b['UpperArmR'], 0.35 * e);
      fwd(b['LowerArmR'], 1.85 * e);
      break;
    }
    case 'spit': {
      // Forward to spit, turn aside, then the back of the hand across the mouth.
      const s1 = u < 0.3 ? Math.sin((u / 0.3) * Math.PI) : 0;
      b.Head?.rotateX(0.22 * s1);
      const aside = inOut(u, 0.25, 0.3);
      b.Head?.rotateY(-0.42 * aside);
      const w = u > 0.4 && u < 0.92 ? Math.sin(((u - 0.4) / 0.52) * Math.PI) : 0;
      fwd(b['UpperArmR'], 1.05 * w);
      across(b['UpperArmR'], (0.15 + 0.5 * ((u - 0.4) / 0.52)) * w);
      fwd(b['LowerArmR'], 1.7 * w);
      break;
    }
    case 'laugh': {
      const e = inOut(u, 0.15, 0.5);
      b.Head?.rotateX(-0.2 * e);
      break;
    }
    case 'chew':
      break;
  }
}
