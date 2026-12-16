import * as THREE from 'three';
import { armsOf, type ArmBody, type ArmIK } from '../armik';
import { palmFrame, type Bones, type PalmFrame } from './micgrip';

/**
 * The band's players' limbs, posed by code on top of their clips (party/band.ts
 * says where, bandmotion.ts when):
 *
 * - Arms by armik.ts (the two-bone solve with the elbow chosen where a real
 *   arm puts it, the forearm sharing the hand's roll), at the model's own
 *   length (`ArmBody.own`). The hand is placed by its wrist and turned by
 *   what it holds: a stick's axis and the palm's way, a guitar neck, the
 *   keys. The hand's frame is measured from its bones (palmFrame: never a
 *   bone's own axes, which differ between the character models) once per
 *   rig, with the fingers at rest.
 * - A drumstick held in the fist: it runs diagonally across the palm from
 *   the heel of the hand out between the thumb and index finger
 *   (`STICK_GRIP`), the fulcrum at the fist's centre, a third of the way up
 *   from its butt. It's carried by the wrist: wherever the hand goes, the
 *   stick goes with it, at the same angle in the hand.
 * - Legs: a two-bone solve of hip, knee and ankle to a point (a pedal, or a
 *   foot kept planted while the body above it bobs), the knee toward a pole,
 *   the foot (in these rigs it hangs off the root, not the shin) carried to
 *   the shin's end and tipped at the ankle.
 *
 * No allocation per frame.
 */

export type Rig = { root: THREE.Object3D; mesh: THREE.SkinnedMesh | null; bones: Bones };
type Side = 'L' | 'R';

/** A drumstick in the hand: its angle across the palm from the knuckle line toward the fingers (rad), and where the fist holds it (m from the butt). */
export const STICK_GRIP = { across: 0.7, fulcrum: 0.11 };

const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _e = new THREE.Vector3(),
  _m1 = new THREE.Matrix4(),
  _m2 = new THREE.Matrix4(),
  _q1 = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _qp = new THREE.Quaternion(),
  _s = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** Rotation taking the frame (a1, b1) to (a2, b2): a1 exactly onto a2, b1 as near b2 as it can go (all unit; b's not along a's). */
export function alignQ(a1: THREE.Vector3, b1: THREE.Vector3, a2: THREE.Vector3, b2: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  frameOf(a1, b1, _m1);
  frameOf(a2, b2, _m2);
  // out = F2 · F1ᵀ
  _q1.setFromRotationMatrix(_m1).invert();
  return out.setFromRotationMatrix(_m2).multiply(_q1);
}

function frameOf(a: THREE.Vector3, b: THREE.Vector3, out: THREE.Matrix4) {
  _a.copy(a).normalize();
  _b.copy(b).addScaledVector(_a, -b.dot(_a));
  if (_b.lengthSq() < 1e-10) _b.set(_a.y, _a.z, _a.x).addScaledVector(_a, -_a.dot(_b));
  _b.normalize();
  _c.crossVectors(_a, _b);
  out.makeBasis(_a, _b, _c);
}

/** Sets a bone's world rotation (its parent as it is). */
function setWorldQ(bone: THREE.Object3D, q: THREE.Quaternion) {
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_qp).invert();
    bone.quaternion.copy(_qp).multiply(q).normalize();
  } else bone.quaternion.copy(q);
  bone.updateMatrixWorld(true);
}

/** A hand's frame as calibrated (in the wrist bone's world rotation's frame; world lengths). */
interface Cal {
  fwd: THREE.Vector3;
  palm: THREE.Vector3;
  across: THREE.Vector3;
  /** The fist's centre from the wrist joint. */
  fist: THREE.Vector3;
  /** A stick's axis in the hand. */
  stick: THREE.Vector3;
  /** ArmIK's hand frame (WebXR axes) from the wrist bone's rotation: hand = wrist · offInv. */
  offInv: THREE.Quaternion;
}

/** One player's limbs. */
export class Limbs {
  readonly arms: { L: ArmIK | null; R: ArmIK | null };
  readonly body: ArmBody;
  private cal: { L: Cal | null; R: Cal | null } = { L: null, R: null };
  private pf: PalmFrame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
  private chest = new THREE.Vector3();
  /** Feet kept planted (world), while the body above bobs. */
  private planted = { L: new THREE.Vector3(), R: new THREE.Vector3() };

  constructor(
    readonly rig: Rig,
    height: number,
    scale: number,
  ) {
    this.arms = armsOf(rig);
    this.body = { fwd: new THREE.Vector3(), left: new THREE.Vector3(), scale, height, chest: this.chest, own: true };
  }

  /** The body's frame for the arms this frame (facing `yaw`). Call after the torso is posed. */
  frame(yaw: number) {
    this.body.fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.body.left.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const b = this.rig.bones;
    b.Chest?.getWorldPosition(this.chest);
    this.body.top = b.Neck ? b.Neck.getWorldPosition(_a).y : undefined;
    this.body.bottom = b.Hips ? b.Hips.getWorldPosition(_a).y : undefined;
  }

  /** The hand's frame, measured once per rig with its fingers at rest (the caller has the rig posed and current). */
  calibrated(S: Side): Cal | null {
    const c = this.cal[S];
    if (c) return c;
    const b = this.rig.bones;
    const wrist = b[`Wrist${S}`],
      arm = this.arms[S];
    const f = palmFrame(b, S, this.pf);
    if (!wrist || !f || !arm) return null;
    const qi = wrist.getWorldQuaternion(_q1).invert();
    const w = wrist.getWorldPosition(_d);
    const cal: Cal = {
      fwd: f.fwd.clone().applyQuaternion(qi),
      palm: f.palm.clone().applyQuaternion(qi),
      across: f.across.clone().applyQuaternion(qi),
      fist: f.pos.clone().sub(w).applyQuaternion(qi),
      stick: new THREE.Vector3(),
      offInv: new THREE.Quaternion(),
    };
    cal.stick.copy(cal.across).multiplyScalar(Math.cos(STICK_GRIP.across)).addScaledVector(cal.fwd, Math.sin(STICK_GRIP.across)).normalize();
    // (ArmIK's own idea of the hand from this wrist: end · offInv.)
    if (!arm.handFrame(_q2)) return null;
    cal.offInv.copy(wrist.getWorldQuaternion(_qp).invert()).multiply(_q2);
    this.cal[S] = cal;
    return cal;
  }

  /** The wrist's world rotation for a hand whose fingers point along `fwd` and palm faces `palm` (world). */
  handQ(S: Side, fwd: THREE.Vector3, palm: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion | null {
    const c = this.calibrated(S);
    return c ? alignQ(c.fwd, c.palm, fwd, palm, out) : null;
  }

  /** The wrist's world rotation holding a stick along `axis` (world, butt → tip), the palm toward `palm` as near as it goes. */
  stickQ(S: Side, axis: THREE.Vector3, palm: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion | null {
    const c = this.calibrated(S);
    return c ? alignQ(c.stick, c.palm, axis, palm, out) : null;
  }

  /** The wrist's world rotation holding a stick along `axis` (world), the hand running on along `forearm` as near as it goes (a straight wrist). */
  stickAlong(S: Side, axis: THREE.Vector3, forearm: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion | null {
    const c = this.calibrated(S);
    return c ? alignQ(c.stick, c.fwd, axis, forearm, out) : null;
  }

  /** Where the wrist joint goes for the fist's centre at `fist` with the wrist turned `q`. */
  wristFor(S: Side, fist: THREE.Vector3, q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
    const c = this.cal[S];
    if (!c) return out.copy(fist);
    return out.copy(c.fist).applyQuaternion(q).multiplyScalar(-1).add(fist);
  }

  /** A point on the hand now (world) in the wrist's frame (world lengths), into `out`: put it back with `wristForPoint`. */
  onHand(S: Side, point: THREE.Vector3, out: THREE.Vector3): boolean {
    const wrist = this.rig.bones[`Wrist${S}`];
    if (!wrist) return false;
    wrist.updateWorldMatrix(true, false);
    wrist.matrixWorld.decompose(_e, _q1, _s);
    out.copy(point).sub(_e).applyQuaternion(_q1.invert());
    return true;
  }

  /** Where the wrist goes for a point on the hand (`local`, from `onHand`) to be at `at`, the wrist turned `q`. */
  wristForPoint(at: THREE.Vector3, local: THREE.Vector3, q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(local).applyQuaternion(q).multiplyScalar(-1).add(at);
  }

  /**
   * Reaches the arm's wrist to `wrist` (world): the elbow where an arm hangs
   * (armik.ts, the hand left out of its choice), then the wrist bone turned
   * `q` (world) if given. `dt` for the elbow's easing.
   */
  reach(S: Side, wrist: THREE.Vector3, q: THREE.Quaternion | null, dt: number) {
    const arm = this.arms[S],
      c = this.cal[S];
    if (!arm || !c) return;
    arm.solve(wrist, null, this.body, dt);
    // (The hand is the character's own here: it stays on the wrist, never folded back into the forearm.)
    if (arm.hider && arm.hider.position.lengthSq() > 0) {
      arm.hider.position.set(0, 0, 0);
      arm.hider.updateMatrixWorld(true);
    }
    if (q) setWorldQ(arm.end, q);
    // The forearm as it came out (elbow → wrist).
    arm.lower.getWorldPosition(_a);
    arm.end.getWorldPosition(_b);
    this.forearm[S].copy(_b).sub(_a).normalize();
    this.hasForearm[S] = true;
  }

  /** The forearm's direction as the last reach left it (elbow → wrist, world). */
  readonly forearm = { L: new THREE.Vector3(), R: new THREE.Vector3() };
  readonly hasForearm = { L: false, R: false };

  /** The fist's centre and the stick's axis as the hand holds it now (world), into `fist`, `axis`. */
  stickNow(S: Side, fist: THREE.Vector3, axis: THREE.Vector3): boolean {
    const c = this.cal[S];
    const wrist = this.rig.bones[`Wrist${S}`];
    if (!c || !wrist) return false;
    wrist.updateWorldMatrix(true, false);
    wrist.matrixWorld.decompose(_e, _q1, _s);
    fist.copy(c.fist).applyQuaternion(_q1).add(_e);
    axis.copy(c.stick).applyQuaternion(_q1);
    return true;
  }

  /**
   * A stick mesh (built along +y from its butt) placed in the hand now: its
   * fulcrum in the fist, pointing at `tip` (world) if given, the stick
   * pivoting in the fingers at most `pivot` rad from its own place in the
   * hand (a matched grip lets it), else as the hand holds it.
   */
  placeStick(S: Side, stick: THREE.Object3D, tip: THREE.Vector3 | null = null, pivot = 0.6): boolean {
    if (!this.stickNow(S, _d, _c)) return false;
    if (tip) {
      _a.copy(tip).sub(_d);
      if (_a.lengthSq() > 1e-8) {
        _a.normalize();
        const ang = Math.acos(THREE.MathUtils.clamp(_a.dot(_c), -1, 1));
        if (ang <= pivot) _c.copy(_a);
        else {
          _q1.setFromUnitVectors(_c, _a);
          _q2.identity().slerp(_q1, pivot / ang);
          _c.applyQuaternion(_q2);
        }
      }
    }
    _e.copy(_d).addScaledVector(_c, -STICK_GRIP.fulcrum);
    _q2.setFromUnitVectors(Y, _c);
    stick.matrix.compose(_e, _q2, _s.set(1, 1, 1));
    stick.matrixWorldNeedsUpdate = true;
    stick.visible = true;
    return true;
  }

  /** Remembers where the feet are now (world): `plantFeet` puts them back after the body moves. */
  holdFeet() {
    const b = this.rig.bones;
    b.FootL?.getWorldPosition(this.planted.L);
    b.FootR?.getWorldPosition(this.planted.R);
  }

  /** Back on the spots `holdFeet` kept, the legs bent to reach them (knees forward along `fwd`). */
  plantFeet(fwd: THREE.Vector3) {
    for (const S of SIDES) {
      const hip = this.rig.bones[`UpperLeg${S}`];
      if (!hip) continue;
      hip.getWorldPosition(_a);
      _b.copy(_a).addScaledVector(fwd, 1).setY(_a.y - 0.2);
      this.leg(S, this.planted[S], _b, 0);
    }
  }

  /**
   * One leg: the ankle to `ankle` (world), the knee toward `pole`, the foot
   * tipped `toe` rad toe-down (about the body's side) from its clip pose.
   */
  leg(S: Side, ankle: THREE.Vector3, pole: THREE.Vector3, toe: number, side?: THREE.Vector3) {
    const b = this.rig.bones;
    const upper = b[`UpperLeg${S}`],
      lower = b[`LowerLeg${S}`],
      foot = b[`Foot${S}`];
    if (!upper || !lower || !foot) return;
    const end = shinEnd(lower, foot, _e);
    if (!end) return;
    twoBone(upper, lower, end, ankle, pole);
    // The foot (off the root in these rigs): to the shin's end, tipped at the ankle.
    shinEnd(lower, foot, _e);
    if (foot.parent) {
      foot.parent.updateWorldMatrix(true, false);
      foot.position.copy(foot.parent.worldToLocal(_e));
    }
    foot.updateMatrixWorld(true);
    if (toe && side) {
      _q1.setFromAxisAngle(side, toe);
      foot.getWorldQuaternion(_q2).premultiply(_q1);
      setWorldQ(foot, _q2);
    }
  }
}

const SIDES: readonly Side[] = ['L', 'R'];

/** Where the shin ends (the ankle: kept in the shin's frame the first time, as the clip had the foot there). */
function shinEnd(lower: THREE.Object3D, foot: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 | null {
  const ud = lower.userData as { ankle?: THREE.Vector3 };
  if (!ud.ankle) {
    lower.updateWorldMatrix(true, false);
    foot.updateWorldMatrix(true, false);
    ud.ankle = lower.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
  }
  lower.updateWorldMatrix(true, false);
  return out.copy(ud.ankle).applyMatrix4(lower.matrixWorld);
}

const _S = new THREE.Vector3(),
  _E = new THREE.Vector3(),
  _T = new THREE.Vector3(),
  _D = new THREE.Vector3(),
  _P = new THREE.Vector3(),
  _E2 = new THREE.Vector3(),
  _from = new THREE.Vector3(),
  _to = new THREE.Vector3(),
  _qr = new THREE.Quaternion(),
  _qw = new THREE.Quaternion();

/** Turns `bone` (world) so its child direction `from` points along `to`. */
function swing(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return;
  _qr.setFromUnitVectors(from.normalize(), to.normalize());
  bone.getWorldQuaternion(_qw).premultiply(_qr);
  setWorldQ(bone, _qw);
}

/** Two-bone IK in the world's frame: `upper` and `lower` so the chain's end (now at `end`) reaches `target`, the middle joint toward `pole`. */
export function twoBone(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3) {
  upper.getWorldPosition(_S);
  lower.getWorldPosition(_E);
  const a = _S.distanceTo(_E),
    b = _E.distanceTo(end);
  _T.copy(target).sub(_S);
  const d = THREE.MathUtils.clamp(_T.length(), Math.abs(a - b) + 1e-4, a + b - 1e-4);
  _D.copy(_T).normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _P.copy(pole).sub(_S);
  _P.addScaledVector(_D, -_P.dot(_D));
  if (_P.lengthSq() < 1e-10) _P.set(0, 0, 1).addScaledVector(_D, -_D.z);
  _P.normalize();
  _E2.copy(_S).addScaledVector(_D, a * cosA).addScaledVector(_P, a * sinA);
  // The end's place in the lower bone's frame (it moves with it).
  lower.updateWorldMatrix(true, false);
  _m1.copy(lower.matrixWorld).invert();
  _to.copy(end).applyMatrix4(_m1);
  swing(upper, _from.copy(_E).sub(_S), _a.copy(_E2).sub(_S));
  lower.getWorldPosition(_E);
  _from.copy(_to).applyMatrix4(lower.matrixWorld).sub(_E);
  _b.copy(_S).addScaledVector(_D, d).sub(_E);
  swing(lower, _from, _b);
}

/** A critically damped follower (no overshoot): `x` toward `to` at rate `w` (1/s). */
export function follow(x: number, v: { v: number }, to: number, w: number, dt: number): number {
  // (Semi-implicit spring, stable for any dt.)
  const k = w * w,
    c = 2 * w;
  const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    v.v += (k * (to - x) - c * v.v) * h;
    x += v.v * h;
  }
  return x;
}
