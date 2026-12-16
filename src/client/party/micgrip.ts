import * as THREE from 'three';

/**
 * A handheld mic in a character's fist, worked out from the hand's own bones
 * (where the wrist, the knuckles and the thumb are in the world), never from
 * the bones' local axes: those differ between the six character models, and
 * a fixed offset in them puts a prop on the back of the hand on most of them.
 *
 * The rig (Quaternius): Wrist → Index1/Middle1/Ring1/Pinky1/Thumb1 (the
 * metacarpals, all starting just past the wrist) → *2 (the knuckles) → *3 → *4
 * (the finger segments). The palm frame:
 *
 *   fwd    wrist → middle knuckle (along the hand)
 *   across pinky knuckle → index knuckle (across the knuckles)
 *   palm   the palm's normal (out of the palm): fwd × across, flipped for the right hand
 *
 * The mic's handle lies across the palm at the base of the fingers, a little
 * diagonal (its head on the index/thumb side, tipped toward the fingers, as a
 * fist holds a stick), a handle's radius and the palm's flesh out from the
 * bones. Calibrated once per rig into the wrist's frame (`MicGrip.local`): the
 * mic is then a child of the wrist bone, so it moves with the hand whatever
 * the clips, the IK or the frame skipping do, rigidly, with no lag.
 *
 * Where she wants the mic (its head at her mouth, out to the crowd, back on
 * the stand), `MicGrip.wristFor` turns that into where her wrist goes and how
 * it's turned (the arm's IK reaches the wrist there), and `gripFingers` closes
 * her fingers round the handle.
 */

/** The mic mesh's own frame: +z runs handle → head; where the hand closes on the handle, and the head's centre. */
export const MIC = { grip: -0.07, head: 0.03 };

/** Hand geometry: how far along wrist → knuckles the handle sits, how far out of the palm (m), its tilt toward the fingers. */
export const GRIP = { along: 0.86, out: 0.027, tilt: 0.32 };

export type Bones = Record<string, THREE.Object3D | undefined>;

export interface PalmFrame {
  /** The grip point: the handle's axis at the centre of the fist (world). */
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  across: THREE.Vector3;
  palm: THREE.Vector3;
}

const _w = new THREE.Vector3(),
  _m = new THREE.Vector3(),
  _i = new THREE.Vector3(),
  _p = new THREE.Vector3();

/** The hand's frame from its bones' world positions (null if the rig hasn't the bones). Bones' world matrices must be current. */
export function palmFrame(b: Bones, side: 'L' | 'R', out?: PalmFrame): PalmFrame | null {
  const N = HAND_NAMES[side];
  const wrist = b[N.wrist],
    mid = b[N.mid2],
    idx = b[N.idx2],
    pinky = b[N.pinky2];
  if (!wrist || !mid || !idx || !pinky) return null;
  const o = out ?? { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
  _w.setFromMatrixPosition(wrist.matrixWorld);
  _m.setFromMatrixPosition(mid.matrixWorld);
  _i.setFromMatrixPosition(idx.matrixWorld);
  _p.setFromMatrixPosition(pinky.matrixWorld);
  const len = _m.distanceTo(_w);
  if (len < 1e-5) return null;
  o.fwd.copy(_m).sub(_w).divideScalar(len);
  o.across.copy(_i).sub(_p);
  o.across.addScaledVector(o.fwd, -o.across.dot(o.fwd));
  if (o.across.lengthSq() < 1e-10) return null;
  o.across.normalize();
  o.palm.crossVectors(o.fwd, o.across).multiplyScalar(side === 'R' ? -1 : 1);
  // (Scaled with the hand: a bigger character's fist is bigger.)
  o.pos
    .copy(_w)
    .addScaledVector(o.fwd, len * GRIP.along)
    .addScaledVector(o.palm, GRIP.out * (len / 0.148));
  return o;
}

/** The hand's bone names per side (looked up without building strings every frame). */
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'] as const;
function names(S: 'L' | 'R') {
  return {
    wrist: `Wrist${S}`,
    mid2: `Middle2${S}`,
    idx2: `Index2${S}`,
    pinky2: `Pinky2${S}`,
    /** The palm's bones (Index1 .. Pinky1, Thumb1). */
    meta: [...FINGERS.map((f) => `${f}1${S}`), `Thumb1${S}`],
    /** Each finger's three segments (2, 3, 4). */
    segs: FINGERS.map((f) => [2, 3, 4].map((k) => `${f}${k}${S}`)),
    thumb: [`Thumb2${S}`, `Thumb3${S}`],
  };
}
const HAND_NAMES = { L: names('L'), R: names('R') };

const _f = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
const _x = new THREE.Vector3(),
  _y = new THREE.Vector3(),
  _z = new THREE.Vector3(),
  _mat = new THREE.Matrix4(),
  _mat2 = new THREE.Matrix4(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _v = new THREE.Vector3(),
  _s = new THREE.Vector3();

/** A rotation whose +z is `axis` and whose +x is `side` (made perpendicular to it). */
export function frameQuat(axis: THREE.Vector3, side: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _z.copy(axis).normalize();
  _x.copy(side).addScaledVector(_z, -side.dot(_z));
  if (_x.lengthSq() < 1e-8) _x.set(_z.y, _z.z, _z.x).addScaledVector(_z, -_z.dot(_x));
  _x.normalize();
  _y.crossVectors(_z, _x);
  return out.setFromRotationMatrix(_mat.makeBasis(_x, _y, _z));
}

/** The mic's head direction in a fist: across the palm toward the index, tipped toward the fingers. */
export function gripAxis(f: PalmFrame, out: THREE.Vector3): THREE.Vector3 {
  return out.copy(f.across).addScaledVector(f.fwd, GRIP.tilt).normalize();
}

/**
 * One character's grip on the mic: where the mic sits in the wrist bone's
 * frame (and, for aiming the hand, the mic's axis and the palm's normal in it).
 */
export class MicGrip {
  /** The mic's transform in the wrist's frame (scale undoes the wrist's, so the mic stays its own size). */
  readonly local = new THREE.Matrix4();
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly scale = new THREE.Vector3(1, 1, 1);
  /** In the wrist's frame: the mic's axis (handle → head), the palm's normal, the head's centre (a point). */
  readonly axisL = new THREE.Vector3();
  readonly palmL = new THREE.Vector3();
  /** The hand's own direction (wrist → knuckles) in the wrist's frame. */
  readonly fwdL = new THREE.Vector3();
  readonly headL = new THREE.Vector3();
  ok = false;

  constructor(readonly side: 'L' | 'R' = 'R') {}

  /** From the hand as it is now (its fingers at rest; world matrices current). */
  calibrate(b: Bones): boolean {
    const wrist = b[`Wrist${this.side}`];
    const f = palmFrame(b, this.side, _f);
    if (!wrist || !f) return (this.ok = false);
    const axis = gripAxis(f, _v);
    // The mic's world pose: its +z along the axis, +x out of the palm; the grip point on the handle at the palm's.
    frameQuat(axis, f.palm, _q);
    const origin = _s.copy(f.pos).addScaledVector(axis, -MIC.grip);
    _mat2.compose(origin, _q, _y.set(1, 1, 1));
    this.local.copy(wrist.matrixWorld).invert().multiply(_mat2);
    this.local.decompose(this.pos, this.quat, this.scale);
    // Directions in the wrist's frame (rotation only).
    wrist.matrixWorld.decompose(_x, _q2, _z);
    _q2.invert();
    this.axisL.copy(axis).applyQuaternion(_q2).normalize();
    this.palmL.copy(f.palm).applyQuaternion(_q2).normalize();
    this.fwdL.copy(f.fwd).applyQuaternion(_q2).normalize();
    this.headL.set(0, 0, MIC.head).applyMatrix4(this.local);
    return (this.ok = true);
  }

  /** Puts the mic in the hand: a child of the wrist, in the grip. */
  attach(mic: THREE.Object3D, wrist: THREE.Object3D) {
    if (mic.parent !== wrist) wrist.add(mic);
    mic.position.copy(this.pos);
    mic.quaternion.copy(this.quat);
    mic.scale.copy(this.scale);
    mic.updateMatrixWorld(true);
  }

  /**
   * Where the wrist goes (world position `pos`, world rotation `quat`) so the
   * mic in this grip has its axis along `axis` and its head's centre at
   * `head`, the hand turned about the mic so it runs on along `along` (the
   * forearm's direction: a straight wrist) as near as it can. `wristScale`:
   * the wrist's world scale (the character's size).
   */
  wristFor(axis: THREE.Vector3, along: THREE.Vector3, head: THREE.Vector3, wristScale: number, pos: THREE.Vector3, quat: THREE.Quaternion) {
    frameQuat(axis, along, quat);
    frameQuat(this.axisL, this.fwdL, _q2);
    quat.multiply(_q2.invert());
    pos.copy(this.headL).multiplyScalar(wristScale).applyQuaternion(quat);
    pos.subVectors(head, pos);
  }
}

const _qa = new THREE.Quaternion(),
  _qb = new THREE.Quaternion(),
  _qp = new THREE.Quaternion(),
  _u = new THREE.Vector3(),
  _a = new THREE.Vector3(),
  _b = new THREE.Vector3();

/** Curl per segment (radians) round the handle: knuckle, middle joint, tip; and the thumb's two. */
export const CURL = { fingers: [1.25, 1.15, 0.7], thumb: [0.45, 0.55] };

function rest(b: THREE.Object3D): THREE.Quaternion {
  return (b.userData.rest ??= b.quaternion.clone().normalize()) as THREE.Quaternion;
}

function restP(b: THREE.Object3D): THREE.Vector3 {
  return (b.userData.restP ??= b.position.clone()) as THREE.Vector3;
}

function turn(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  _qa.setFromAxisAngle(axis, angle);
  bone.getWorldQuaternion(_qb).premultiply(_qa);
  if (bone.parent) _qb.premultiply(bone.parent.getWorldQuaternion(_qp).invert());
  bone.quaternion.copy(_qb).normalize();
  bone.updateMatrixWorld(true);
}

/**
 * Closes a hand's fingers round a handle by `amount` (0 open: the fingers'
 * rest pose; 1 a fist round the mic). Each finger bends toward the palm about
 * the axis square to it and the palm's normal, measured from the bones'
 * world positions every frame, so it curls the right way on every model.
 * Starts from the hand's rest pose (the palm's bones and the fingers': the
 * hand's shape round the mic is ours, whatever a clip does with the fingers).
 */
export function gripFingers(b: Bones, side: 'L' | 'R', amount: number, per?: ArrayLike<number>) {
  const k = Math.max(0, Math.min(1, amount));
  const N = HAND_NAMES[side];
  // (The palm's bones too, so the knuckles hold still on the wrist: the grip is measured from them.)
  // (Their positions too: some clips carry translation tracks that shift the knuckles a few mm.)
  for (let i = 0; i < 5; i++) {
    const bone = b[N.meta[i]];
    if (bone) {
      bone.quaternion.copy(rest(bone));
      bone.position.copy(restP(bone));
    }
  }
  for (let f = 0; f < 4; f++)
    for (let s = 0; s < 3; s++) {
      const bone = b[N.segs[f][s]];
      if (!bone) continue;
      bone.quaternion.copy(rest(bone));
      if (s === 0) bone.position.copy(restP(bone));
    }
  for (let s = 0; s < 2; s++) {
    const bone = b[N.thumb[s]];
    if (bone) {
      bone.quaternion.copy(rest(bone));
      if (s === 0) bone.position.copy(restP(bone));
    }
  }
  const wrist = b[N.wrist];
  wrist?.updateMatrixWorld(true);
  if (k < 1e-3) return;
  const f = palmFrame(b, side, _f);
  if (!f) return;
  for (let fi = 0; fi < 4; fi++) {
    const segs = N.segs[fi];
    const s2 = b[segs[0]],
      s3 = b[segs[1]];
    if (!s2 || !s3) continue;
    // This finger's bend axis: square to its first segment and the palm's normal (tip toward the palm).
    _a.setFromMatrixPosition(s2.matrixWorld);
    _b.setFromMatrixPosition(s3.matrixWorld);
    _u.subVectors(_b, _a);
    _u.addScaledVector(f.palm, -_u.dot(f.palm));
    if (_u.lengthSq() < 1e-10) _u.copy(f.fwd);
    _u.normalize().cross(f.palm).normalize();
    // (u = dir × palm: turning about it by +θ swings dir toward the palm.)
    // (Each finger its own share of the curl, when given: index, middle, ring, pinky, thumb.)
    const kf = per ? k * per[fi] : k;
    for (let j = 0; j < 3; j++) {
      const bone = b[segs[j]];
      if (bone) turn(bone, _u, CURL.fingers[j] * kf);
    }
  }
  // The thumb: across the front of the fist.
  const t2 = b[N.thumb[0]],
    t3 = b[N.thumb[1]];
  if (t2 && t3) {
    _a.setFromMatrixPosition(t2.matrixWorld);
    _b.setFromMatrixPosition(t3.matrixWorld);
    _u.subVectors(_b, _a).normalize().cross(f.palm);
    if (_u.lengthSq() > 1e-8) {
      _u.normalize();
      const kt = per ? k * per[4] : k;
      turn(t2, _u, CURL.thumb[0] * kt);
      turn(t3, _u, CURL.thumb[1] * kt);
    }
  }
}
