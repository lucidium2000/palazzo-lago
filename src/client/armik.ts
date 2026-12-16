import * as THREE from 'three';
import { PALM } from './net/embody';

/**
 * Arms that stay attached to tracked hands: your own body in VR (selfbody.ts)
 * and a friend's avatar (net/session.ts embody).
 *
 * The hand you see is the real one (posedhand.ts: on your controller, or your
 * tracked hand). The arm is fitted to it each frame, in the world's frame:
 *
 * - The forearm ends at the tracked wrist joint (`ARM_INTO_HAND` past it):
 *   the character's own hand is folded away into its wrist by a bone of its
 *   own (`HandHide`, added under the wrist), so only the hand is hidden, never
 *   the end of the forearm or the cuff (the old way, shrinking the whole wrist
 *   bone, pulled every vertex it touched into a cone: spikes of cuff and skin
 *   through the hand). The character's wrist bone turns with the real hand, so
 *   the end of the sleeve or the wrist bends and rolls with it, as skin does.
 * - Two-bone IK with the elbow chosen on its circle of possible places (its
 *   "swivel") by what a real arm can do there, from the hand's position and
 *   how it's turned (the controller's axis, or the tracked wrist):
 *     - the forearm turns its palm only so far from "thumb up" (supination,
 *       palm up, about 85°; pronation, palm down, about 75°): palm up brings
 *       the elbow in and down by your side, palm down lets it out (`ROLL`);
 *     - the wrist bends only so far (flexion 75°, extension 65°, toward the
 *       thumb 20°, toward the little finger 35°; `WRIST`), so the forearm
 *       lines up with the hand's long axis (the controller's grip);
 *     - elbows like to hang down and out, and go out to the side as the hand
 *       rises over the shoulder;
 *     - never inside the chest, never in front of your eyes, steady from one
 *       frame to the next (eased, and unwrapped so it never flips).
 * - The palm's turn is shared: `ARM.twist` of it along the forearm, the rest
 *   at the wrist (no candy-wrapped wrist).
 * - The collarbone helps: reaching far or up, the shoulder comes forward and
 *   up a little (`ARM.clavicle`) before the arm straightens.
 * - The character models' arms are shorter than a person's (shoulder to
 *   wrist about 0.42 m on a 1.8 m figure; a real arm is about 0.56 m), so the
 *   arm bones lengthen toward human proportions (`ARM.human`) and, as the hand
 *   goes further, stretch a little more (soft IK: no snap to straight), up to
 *   `ARM.maxStretch` in all. The stretch is along each bone only (the skin's
 *   bind matrix, not the bone's scale): sleeves keep their width and the
 *   bones below don't shear.
 *
 * Bone frames are read from the skin's bind pose (the character models' bone
 * axes differ: never a local rotateX). No allocation per frame.
 */
export const ARM = {
  /** Shoulder-to-wrist length the arm lengthens toward, as a share of the figure's height (a person's is ~0.31). */
  human: 0.31,
  /** The arm never lengthens past this many times the model's own (static and soft stretch together). */
  maxStretch: 1.75,
  /** The soft part of the reach (share of the arm's length): the last bit of straightening stretches instead. */
  soft: 0.1,
  /** At most this much more than the arm's (human-proportioned) length, from the soft stretch. */
  softMax: 1.3,
  /** Share of the palm's turn (pronation / supination) the forearm takes; the wrist takes the rest. */
  twist: 0.6,
  /** The forearm's own roll never goes past this (rad, each way). */
  maxRoll: 1.3,
  /** Past the stretch's cap the forearm alone may lengthen this much more (metres at the figure's size). */
  extra: 0.05,
  /** Elbow choices round its circle. */
  samples: 32,
  /** How quickly the elbow settles on a new place (1/s), and at most how fast it swings round its circle (rad/s). */
  rate: 18,
  swing: 5,
  /** The collarbone: at most this far round (rad), how far the reach must be (share of the arm) before it helps, and how fast it moves (1/s). */
  clavicle: { max: 0.3, from: 0.8, rate: 10 },
  /** At most this much stretch for an arm that keeps its own length (`ArmBody.own`). */
  ownStretch: 1.06,
};

/**
 * The forearm's turn from "thumb up" (rad; + toward palm up, supination):
 * free within `comfy`, more and more costly past it, and the hard limits.
 */
export const ROLL = { comfy: [-1.1, 0.9] as const, pro: -1.4, sup: 1.5 };
/** How far a wrist bends (rad): comfortable (no cost) and its limits, each way. */
export const WRIST = { comfy: { flex: 0.45, radial: 0.12, ulnar: 0.4 }, flex: 1.3, ext: 1.15, radial: 0.35, ulnar: 0.6 };

/** The forearm ends this far past the tracked wrist joint, into the hand (metres): its skin covers the hand model's open wrist. */
export const ARM_INTO_HAND = 0.012;

// Scratch (no allocation in the solve).
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _s = new THREE.Vector3();
const S = new THREE.Vector3();
const T = new THREE.Vector3();
const C = new THREE.Vector3();
const DIR = new THREE.Vector3();
const E1 = new THREE.Vector3();
const E2 = new THREE.Vector3();
const OUT = new THREE.Vector3();
const PREF = new THREE.Vector3();
const FING = new THREE.Vector3();
const PALMW = new THREE.Vector3();
const E = new THREE.Vector3();
const P = new THREE.Vector3();
const D = new THREE.Vector3();
const U = new THREE.Vector3();
const F = new THREE.Vector3();
const N = new THREE.Vector3();
const PICK = new THREE.Vector3();
const PREV = new THREE.Vector3();
const HANDINV = new THREE.Quaternion();
const QU = new THREE.Quaternion();
const QL = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const NEG_Y = new THREE.Vector3(0, -1, 0);
const NEG_Z = new THREE.Vector3(0, 0, -1);

/** The body the arm hangs from (world): which way it faces, its side, the torso to keep clear of, and the eyes to keep clear of. */
export interface ArmBody {
  fwd: THREE.Vector3;
  /** The body's left (unit, level). */
  left: THREE.Vector3;
  /** The figure's scale (1 = the model's own size). */
  scale: number;
  /** The figure's height at scale 1 (metres). */
  height: number;
  /** Middle of the chest, and the torso's top and bottom (world y). */
  chest?: THREE.Vector3;
  top?: number;
  bottom?: number;
  /** The eyes (your own body: arms keep out of your face). */
  eye?: THREE.Vector3 | null;
  /**
   * Keep the model's own arm length (a character posed by code, like the band's players): no
   * lengthening toward a person's, only a touch of stretch (`ARM.ownStretch`) for a reach just out of range.
   */
  own?: boolean;
}

/** Bind-pose facts about one arm, from the skin. */
interface Bind {
  /** Upper arm's axis and its "forward" (the side the forearm bends to), in its own frame. */
  ua: THREE.Vector3;
  ub: THREE.Vector3;
  /** Forearm's rest frame relative to the upper arm's, and its axis in its own frame. */
  rel: THREE.Quaternion;
  la: THREE.Vector3;
  /** Palm normal in the forearm's frame (null: no hand bones). */
  palm: THREE.Vector3 | null;
  /** The wrist bone's rotation in the frame of a WebXR wrist joint laid over the character's hand (null: no hand bones). */
  wristOff: THREE.Quaternion | null;
  upperIdx: number;
  lowerIdx: number;
  upperInv: THREE.Matrix4;
  lowerInv: THREE.Matrix4;
  lowerPos: THREE.Vector3;
  endPos: THREE.Vector3;
}

export interface ArmSolve {
  /** Where the forearm ended (world). */
  end: THREE.Vector3;
  /** The bones' length over the model's own. */
  stretch: number;
}

/** One arm of one character (make it with `armsOf`). */
export class ArmIK {
  /** The bones' current length over the model's own (1 = as modelled). */
  stretch = 1;
  /** Where the elbow points from the shoulder → hand line (world, unit), last frame. */
  private elbowDir: THREE.Vector3 | null = null;
  /** The hand's roll from the forearm's (rad, unwrapped), last frame. */
  roll = 0;
  /** The forearm's turn from thumb-up the elbow was chosen for (rad, + supination), last frame. */
  pronation = 0;
  /** How far the wrist is bent this frame (rad): flexion (+) / extension (-), and toward the thumb (+) / little finger (-), as the hand is held (before the wrist's limits). */
  flex = 0;
  deviation = 0;
  private bind: Bind | null;
  /** The bone the character's own hand hangs from (scaled to nothing: hidden). */
  readonly hider: THREE.Bone | null;
  /** The collarbone (the upper arm's parent), its turn this frame, and the pose it had before we turned it. */
  private clav: THREE.Object3D | null;
  private clavAng = 0;
  private clavBase = new THREE.Quaternion();
  private clavSet = new THREE.Quaternion();
  private clavOn = false;
  private result: ArmSolve = { end: new THREE.Vector3(), stretch: 1 };

  constructor(
    private skin: THREE.SkinnedMesh | null,
    readonly upper: THREE.Bone,
    readonly lower: THREE.Bone,
    readonly end: THREE.Bone,
    readonly side: 'L' | 'R',
    bones: Record<string, THREE.Object3D | undefined>,
    hider: THREE.Bone | null = null,
  ) {
    this.bind = skin ? readBind(skin, upper, lower, end, side, bones) : null;
    this.hider = hider;
    const p = upper.parent;
    this.clav = p && /^Shoulder/.test(p.name) ? p : null;
  }

  /** Shows the character's own hand (true) or folds it away into the wrist (false: a real hand model is drawn there). */
  showHand(on: boolean) {
    if (this.hider) {
      this.hider.scale.setScalar(on ? 1 : 0.001);
      if (on) this.hider.position.set(0, 0, 0);
      this.end.scale.setScalar(1);
    } else this.end.scale.setScalar(on ? 1 : 0.001);
  }

  /**
   * The hand's frame as the character's wrist bone carries it this frame
   * (world; WebXR axes: -Z toward the fingers, -Y out of the palm), or null
   * (no hand bones). Matches the tracked hand within a wrist's range.
   */
  handFrame(out: THREE.Quaternion): THREE.Quaternion | null {
    const off = this.bind?.wristOff;
    if (!off) return null;
    this.end.getWorldQuaternion(out);
    return out.multiply(_q.copy(off).invert());
  }

  /** Back to the model's own arm length (when something else poses the arm). */
  reset() {
    this.setStretch(1);
    this.elbowDir = null;
    this.roll = 0;
    this.pronation = 0;
    this.restoreClavicle();
    this.clavAng = 0;
  }

  private setStretch(k: number, kl = k) {
    const b = this.bind;
    if (!b || !this.skin) return;
    this.stretch = k;
    this.lower.position.copy(b.lowerPos).multiplyScalar(k);
    this.end.position.copy(b.endPos).multiplyScalar(kl);
    // Along the bone only: the skin's bind matrix for the bone stretches its own vertices (in the bone's
    // frame, along its axis), and the bones below just move out to the new joint (no inherited scale).
    const inv = this.skin.skeleton.boneInverses;
    stretchAlong(b.ua, k, b.upperInv, inv[b.upperIdx]);
    stretchAlong(b.la, kl, b.lowerInv, inv[b.lowerIdx]);
  }

  /** The collarbone back to the pose it had (unless something else has posed it since). */
  private restoreClavicle() {
    const c = this.clav;
    if (!c || !this.clavOn) return;
    if (c.quaternion.equals(this.clavSet)) c.quaternion.copy(this.clavBase);
    this.clavOn = false;
  }

  /**
   * Reaching far or up: the collarbone turns the shoulder a little toward the
   * hand (forward and up), eased, at most `ARM.clavicle.max`.
   */
  private clavicle(target: THREE.Vector3, human: number, sc: number, dt: number) {
    const c = this.clav;
    if (!c) return;
    // (The clip may not have written it this frame: start from what it was before our turn.)
    if (this.clavOn && c.quaternion.equals(this.clavSet)) c.quaternion.copy(this.clavBase);
    this.clavBase.copy(c.quaternion);
    c.updateWorldMatrix(true, true);
    const J = _v.setFromMatrixPosition(c.matrixWorld);
    const A = _v2.setFromMatrixPosition(this.upper.matrixWorld);
    const toT = _v3.copy(target).sub(A);
    const far = THREE.MathUtils.smoothstep(toT.length() / human, ARM.clavicle.from, 1.05);
    const high = THREE.MathUtils.smoothstep((target.y - A.y) / sc, 0.05, 0.4);
    const want = ARM.clavicle.max * Math.max(far, 0.8 * high);
    this.clavAng = dt > 0 ? this.clavAng + (want - this.clavAng) * (1 - Math.exp(-dt * ARM.clavicle.rate)) : want;
    if (this.clavAng < 1e-4) {
      this.clavOn = false;
      return;
    }
    // Turn the collarbone (about its root) so the shoulder swings toward the hand.
    const a = A.sub(J);
    const b = toT.copy(target).sub(J);
    N.crossVectors(a, b);
    if (N.lengthSq() < 1e-10) {
      this.clavOn = false;
      return;
    }
    N.normalize();
    const ang = Math.min(this.clavAng, a.angleTo(b));
    _q.setFromAxisAngle(N, ang);
    c.getWorldQuaternion(_q2);
    setWorldQ(c, _q.multiply(_q2));
    this.clavSet.copy(c.quaternion);
    this.clavOn = true;
    c.updateWorldMatrix(false, true);
  }

  /**
   * Reaches the forearm's end to `target` (world). `hand` is the tracked
   * hand's wrist frame (WebXR: -Z toward the fingers, -Y out of the palm), or
   * null for a bare point. `dt` 0: no easing (a jump).
   */
  solve(target: THREE.Vector3, hand: THREE.Quaternion | null, body: ArmBody, dt: number): ArmSolve {
    const b = this.bind;
    const { upper, lower, end } = this;
    const res = this.result;
    if (!b) {
      end.getWorldPosition(res.end);
      res.stretch = 1;
      return res;
    }
    const sc = body.scale;
    // Lengths: the model's own, lengthened toward a person's, then softly stretched toward the hand.
    upper.updateWorldMatrix(true, false);
    const ws = upper.getWorldScale(_s).x;
    const a0 = b.lowerPos.length() * ws;
    const b0 = b.endPos.length() * ws;
    const own = a0 + b0;
    const human = body.own ? own : Math.max(own, Math.min(own * ARM.maxStretch, ARM.human * body.height * sc));
    this.clavicle(target, human, sc, dt);
    upper.updateWorldMatrix(true, false);
    S.setFromMatrixPosition(upper.matrixWorld);
    const toT = DIR.copy(target).sub(S);
    const dist = toT.length();
    const soft = ARM.soft * human;
    let reach = dist;
    if (dist > human - soft) reach = human - soft + soft * (1 - Math.exp(-(dist - (human - soft)) / soft));
    let k = (human / own) * Math.max(1, dist / Math.max(1e-6, reach));
    k = Math.min(k, body.own ? ARM.ownStretch : (human / own) * ARM.softMax, ARM.maxStretch);
    const la = a0 * k;
    // Past the stretch's cap, the forearm alone may give a few centimetres more: never a gap at the wrist.
    const lb = b0 * k + THREE.MathUtils.clamp(dist - (a0 + b0) * k, 0, body.own ? 0 : ARM.extra * sc);
    const d = THREE.MathUtils.clamp(dist, Math.abs(la - lb) + 1e-4, la + lb - 1e-4);
    if (dist > 1e-6) DIR.divideScalar(dist);
    else DIR.set(0, -1, 0);
    const cosA = THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    T.copy(S).addScaledVector(DIR, d);
    // The elbow's circle: centre C, radius r, in the plane across the shoulder → hand line.
    C.copy(S).addScaledVector(DIR, la * cosA);
    const r = la * sinA;
    E1.set(0, -1, 0).addScaledVector(DIR, DIR.y);
    if (E1.lengthSq() < 1e-6) E1.copy(body.fwd).addScaledVector(DIR, -DIR.dot(body.fwd));
    E1.normalize();
    E2.crossVectors(DIR, E1);
    const sgn = this.side === 'L' ? 1 : -1;
    OUT.copy(body.left).multiplyScalar(sgn);
    // Where elbows like to hang: down, out to the side, a little back; out to the side as the hand rises over the shoulder.
    const high = THREE.MathUtils.smoothstep((target.y - S.y) / sc, -0.05, 0.3);
    // (Hanging low, back more than out: no chicken wings.)
    PREF.set(0, -1 + high, 0)
      .addScaledVector(OUT, 0.3 + 0.9 * high)
      .addScaledVector(body.fwd, -0.5 + 0.4 * high)
      .normalize();
    if (hand) {
      FING.copy(NEG_Z).applyQuaternion(hand);
      PALMW.copy(NEG_Y).applyQuaternion(hand);
      HANDINV.copy(hand).invert();
    }
    let best = Infinity;
    for (let i = 0; i < ARM.samples; i++) {
      const th = (i / ARM.samples) * Math.PI * 2;
      U.copy(E1).multiplyScalar(Math.cos(th)).addScaledVector(E2, Math.sin(th));
      E.copy(C).addScaledVector(U, r);
      let c = -U.dot(PREF);
      if (hand && lb > 1e-6) {
        F.copy(T).sub(E).normalize();
        c += this.wristCost(F);
        const roll = this.pronationAt(F, E, this.pronation);
        const lo = ROLL.comfy[0],
          hi = ROLL.comfy[1];
        const over = roll > hi ? roll - hi : roll < lo ? lo - roll : 0;
        const hard = Math.max(0, roll - ROLL.sup, ROLL.pro - roll);
        c += 2 * over * over + 20 * hard * hard;
      }
      c += this.clearance(E, body);
      if (this.elbowDir) c += 0.25 * (1 - U.dot(this.elbowDir));
      if (c < best) {
        best = c;
        PICK.copy(U);
      }
    }
    // Ease toward it (from where it was, on today's circle): no flicker between two near-equal choices.
    if (this.elbowDir && dt > 0) {
      PREV.copy(this.elbowDir).addScaledVector(DIR, -this.elbowDir.dot(DIR));
      if (PREV.lengthSq() > 1e-6) {
        PREV.normalize();
        const w = 1 - Math.exp(-dt * ARM.rate);
        // (Round the circle, not across it, and never faster than an elbow swings: no flip.)
        const ang = Math.atan2(_v.crossVectors(PREV, PICK).dot(DIR), PREV.dot(PICK));
        const lim = ARM.swing * dt;
        PICK.copy(PREV).applyAxisAngle(DIR, THREE.MathUtils.clamp(ang * w, -lim, lim));
      }
    }
    (this.elbowDir ??= new THREE.Vector3()).copy(PICK);
    this.setStretch(k, lb / b0);
    // Upper arm: its axis to the elbow, its bend side toward where the forearm goes.
    U.copy(DIR).multiplyScalar(cosA).addScaledVector(PICK, sinA).normalize();
    N.copy(DIR).multiplyScalar(sinA).addScaledVector(PICK, -cosA).normalize();
    frameQ(b.ua, b.ub, U, N, QU);
    setWorldQ(upper, QU);
    upper.updateWorldMatrix(false, true);
    // Forearm: the rest pose from the upper arm, bent as a hinge onto the hand...
    E.setFromMatrixPosition(lower.matrixWorld);
    F.copy(T).sub(E).normalize();
    QL.copy(QU).multiply(b.rel);
    _v.copy(b.la).applyQuaternion(QL);
    QL.premultiply(_q.setFromUnitVectors(_v, F));
    // ...then rolled its share of the way toward the hand's roll (the wrist takes the rest).
    if (hand && b.palm) {
      this.pronation = this.pronationAt(F, E, this.pronation);
      swungPalm(F, _v2);
      const have = _v3.copy(b.palm).applyQuaternion(QL);
      _v2.addScaledVector(F, -_v2.dot(F));
      have.addScaledVector(F, -have.dot(F));
      if (_v2.lengthSq() > 1e-6 && have.lengthSq() > 1e-6) {
        // (Unwrapped next to last frame's: a hand turned right round doesn't flip the forearm from one way to the other.)
        let ang = Math.atan2(_v.crossVectors(have, _v2).dot(F), have.dot(_v2));
        while (ang - this.roll > Math.PI) ang -= Math.PI * 2;
        while (ang - this.roll < -Math.PI) ang += Math.PI * 2;
        this.roll = THREE.MathUtils.clamp(ang, -ARM.maxRoll / ARM.twist, ARM.maxRoll / ARM.twist);
        QL.premultiply(_q.setFromAxisAngle(F, this.roll * ARM.twist));
      }
    }
    setWorldQ(lower, QL);
    lower.updateWorldMatrix(false, true);
    // The wrist bone turns with the real hand (within a wrist's reach): the end of the sleeve or the wrist bends and rolls with it.
    if (hand) this.wristCost(F);
    if (hand && b.wristOff) {
      this.wristLimited(F, hand, _q3);
      setWorldQ(end, _q3.multiply(b.wristOff));
      end.updateWorldMatrix(false, true);
    }
    // The hidden hand folds a little way back into the forearm (on its axis): never a cap of cuff or skin out round the real hand.
    if (hand && this.hider) {
      _v.setFromMatrixPosition(end.matrixWorld).addScaledVector(F, -FOLD_BACK * sc);
      this.hider.position.copy(_v.applyMatrix4(_m.copy(end.matrixWorld).invert()));
      this.hider.updateWorldMatrix(false, true);
    }
    end.getWorldPosition(res.end);
    res.stretch = k;
    return res;
  }

  /** The cost of the wrist's bend with the forearm along `fwd` (world, unit, toward the hand); sets `flex` / `deviation`. */
  private wristCost(fwd: THREE.Vector3): number {
    // The forearm (from the wrist toward the elbow) in the hand's own frame: straight along +Z.
    const dl = _v.copy(fwd).negate().applyQuaternion(HANDINV);
    // (Bent toward the palm, the forearm shows toward the back of the hand: flexion is -Y. +X is toward the
    // thumb on a left hand, the little finger on a right one; bent toward the thumb, the forearm shows the other way.)
    const flex = Math.atan2(-dl.y, dl.z);
    const dev = Math.atan2(dl.x, dl.z) * (this.side === 'L' ? 1 : -1);
    this.flex = flex;
    this.deviation = dev;
    // (A hand at rest sits a little toward the little finger.)
    const fo = Math.max(0, Math.abs(flex) - WRIST.comfy.flex),
      dv = Math.max(0, dev - WRIST.comfy.radial, -WRIST.comfy.ulnar - dev);
    const fh = Math.max(0, flex - WRIST.flex, -WRIST.ext - flex),
      dh = Math.max(0, dev - WRIST.radial, -WRIST.ulnar - dev);
    return 3 * (fo * fo + dv * dv) + 30 * (fh * fh + dh * dh);
  }

  /**
   * How far the forearm must turn from thumb-up (rad, + toward palm up) to
   * meet the hand, for an elbow at `elbow` and the forearm along `fwd`,
   * unwrapped next to `near`.
   */
  private pronationAt(fwd: THREE.Vector3, elbow: THREE.Vector3, near: number): number {
    // Palm up (supinated): the palm faces the upper arm's side of the forearm (as when you curl a weight).
    const sup = _v2.copy(S).sub(elbow);
    sup.addScaledVector(fwd, -sup.dot(fwd));
    if (sup.lengthSq() < 1e-10) sup.copy(UP).addScaledVector(fwd, -fwd.y);
    sup.normalize();
    // Thumb up: the palm faces in, across the elbow's hinge.
    const neutral = _v3.crossVectors(fwd, sup).multiplyScalar(this.side === 'L' ? 1 : -1);
    const palm = swungPalm(fwd, P);
    let a = Math.atan2(palm.dot(sup), palm.dot(neutral));
    while (a - near > Math.PI) a -= Math.PI * 2;
    while (a - near < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /** Keeps the elbow out of the torso and out of your face (cost). */
  private clearance(elbow: THREE.Vector3, body: ArmBody): number {
    const sc = body.scale;
    // Clear of the chest: the elbow and along both bones.
    let t = torsoAt(elbow, body);
    for (let i = 1; i <= 4; i++) t = Math.max(t, torsoAt(_v.copy(S).lerp(elbow, 0.25 * i), body), torsoAt(_v.copy(elbow).lerp(T, 0.2 * i), body));
    let c = 12 * t;
    // Out of your face: the elbow and the forearm short of the hand.
    if (body.eye) {
      let near = Math.max(0, 0.16 * sc - elbow.distanceTo(body.eye));
      for (let i = 1; i <= 3; i++) near = Math.max(near, 0.12 * sc - _v.copy(elbow).lerp(T, 0.2 * i).distanceTo(body.eye));
      c += 60 * Math.max(0, near);
    }
    return c;
  }

  /** The hand's orientation as the wrist bone may take it: its bend from the forearm (along `fwd`) held within a wrist's limits. */
  private wristLimited(fwd: THREE.Vector3, hand: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
    out.copy(hand);
    HANDINV.copy(hand).invert();
    const dl = _v.copy(fwd).negate().applyQuaternion(HANDINV);
    const flex = Math.atan2(-dl.y, dl.z);
    const ds = this.side === 'L' ? 1 : -1;
    const dev = Math.atan2(dl.x, dl.z) * ds;
    const f2 = THREE.MathUtils.clamp(flex, -WRIST.ext, WRIST.flex);
    const d2 = THREE.MathUtils.clamp(dev, -WRIST.ulnar, WRIST.radial);
    if (f2 === flex && d2 === dev && dl.z > 0) return out;
    // The forearm as it may appear from the hand, and the hand turned (in its own frame) to make it so.
    const want = _v2.set(Math.tan(d2 * ds), -Math.tan(f2), 1).normalize();
    dl.normalize();
    return out.multiply(_q2.setFromUnitVectors(want, dl));
  }
}

/** `out` = a scale by `k` along `axis` (unit, a bone's frame: I + (k-1) a aᵀ) after `base`. */
function stretchAlong(axis: THREE.Vector3, k: number, base: THREE.Matrix4, out: THREE.Matrix4) {
  const x = axis.x,
    y = axis.y,
    z = axis.z,
    e = k - 1;
  _m.set(1 + e * x * x, e * x * y, e * x * z, 0, e * y * x, 1 + e * y * y, e * y * z, 0, e * z * x, e * z * y, 1 + e * z * z, 0, 0, 0, 0, 1);
  out.multiplyMatrices(_m, base);
}

/** How deep a point is in the torso (0 outside, 1 on the spine): an upright elliptic column round the chest. */
function torsoAt(p: THREE.Vector3, body: ArmBody): number {
  if (!body.chest || body.top === undefined || body.bottom === undefined || p.y > body.top || p.y < body.bottom) return 0;
  const sc = body.scale;
  D.copy(p).sub(body.chest);
  const rr = Math.hypot(D.dot(body.left) / (0.15 * sc), D.dot(body.fwd) / (0.12 * sc));
  return rr < 1 ? 1 - rr : 0;
}

/** The hand's palm normal with its bend at the wrist taken out (turned the shortest way from the fingers to `fwd`), into `out`. */
function swungPalm(fwd: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  _q2.setFromUnitVectors(FING, fwd);
  return out.copy(PALMW).applyQuaternion(_q2);
}

/** World rotation that takes the frame (a, b) to (A, B) (unit axes; b ⟂ a, B ⟂ A), into `out`. */
function frameQ(a: THREE.Vector3, b: THREE.Vector3, A: THREE.Vector3, B: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _m.makeBasis(a, b, _v.crossVectors(a, b));
  _m2.makeBasis(A, B, _v.crossVectors(A, B));
  return out.setFromRotationMatrix(_m2.multiply(_m.transpose()));
}

/** Sets a bone's world rotation (its parent's left as it is). */
function setWorldQ(bone: THREE.Object3D, q: THREE.Quaternion) {
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(_q2);
    bone.quaternion.copy(_q2.invert().multiply(q)).normalize();
  } else bone.quaternion.copy(q);
}

function bindOf(skin: THREE.SkinnedMesh, bone: THREE.Object3D | undefined) {
  if (!bone) return null;
  const i = skin.skeleton.bones.indexOf(bone as THREE.Bone);
  if (i < 0) return null;
  const m = (owned.get(skin.skeleton)?.[i] ?? skin.skeleton.boneInverses[i]).clone().invert();
  const p = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    s = new THREE.Vector3();
  m.decompose(p, q, s);
  return { i, p, q };
}

/** Each skeleton's own bind matrices, as modelled (the stretch starts from these). */
const owned = new WeakMap<THREE.Skeleton, THREE.Matrix4[]>();

/** A bone's bind matrix inverse as modelled (before any stretch). */
export function bindInverse(skin: THREE.SkinnedMesh, i: number): THREE.Matrix4 {
  return owned.get(skin.skeleton)?.[i] ?? skin.skeleton.boneInverses[i];
}

function readBind(skin: THREE.SkinnedMesh, upper: THREE.Bone, lower: THREE.Bone, end: THREE.Bone, side: 'L' | 'R', bones: Record<string, THREE.Object3D | undefined>): Bind | null {
  const sk = skin.skeleton;
  // The skeleton's bind matrices are shared by every copy of the model: this one gets its own.
  let orig = owned.get(sk);
  if (!orig) {
    orig = sk.boneInverses.map((m) => m.clone());
    sk.boneInverses = orig.map((m) => m.clone());
    owned.set(sk, orig);
  }
  const U = bindOf(skin, upper),
    L = bindOf(skin, lower),
    W = bindOf(skin, end);
  const ul = bindOf(skin, bones.UpperArmL),
    ur = bindOf(skin, bones.UpperArmR),
    hips = bindOf(skin, bones.Hips),
    neck = bindOf(skin, bones.Neck);
  if (!U || !L || !W || !ul || !ur || !hips || !neck) return null;
  // The figure's forward in bind space: across the shoulders (left to right... ) crossed with up the spine.
  const up = neck.p.clone().sub(hips.p).normalize();
  const fwd = new THREE.Vector3().crossVectors(ul.p.clone().sub(ur.p), up).normalize();
  const ua = lower.position.clone().normalize();
  const la = end.position.clone().normalize();
  const ub = fwd.clone().applyQuaternion(U.q.clone().invert());
  ub.addScaledVector(ua, -ub.dot(ua)).normalize();
  const rel = U.q.clone().invert().multiply(L.q);
  let palm: THREE.Vector3 | null = null;
  let wristOff: THREE.Quaternion | null = null;
  const m = bindOf(skin, bones[`Middle1${side}`]),
    ix = bindOf(skin, bones[`Index1${side}`]),
    pk = bindOf(skin, bones[`Pinky1${side}`]);
  if (m && ix && pk) {
    // (From the bones' directions, not their places: the knuckles all sit at one point in these rigs.)
    const Y = new THREE.Vector3(0, 1, 0);
    const f = Y.clone().applyQuaternion(m.q);
    const across = Y.clone().applyQuaternion(ix.q).sub(Y.clone().applyQuaternion(pk.q));
    const pb = new THREE.Vector3().crossVectors(f, across).normalize().multiplyScalar(PALM.sign[side]);
    palm = pb.clone().applyQuaternion(L.q.clone().invert());
    // A WebXR wrist frame laid over the character's hand (bind space): -Z along the fingers, -Y out of the palm.
    const z = f.clone().negate().normalize();
    const y = pb.clone().negate();
    y.addScaledVector(z, -y.dot(z)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const qc = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    wristOff = qc.invert().multiply(W.q);
  }
  return { ua, ub, rel, la, palm, wristOff, upperIdx: U.i, lowerIdx: L.i, upperInv: orig[U.i], lowerInv: orig[L.i], lowerPos: lower.position.clone(), endPos: end.position.clone() };
}

/** Each model's hand-free skin (hand vertices moved onto the hiders, bare wrists narrowed to a real hand's), by the model's own attributes. */
const handless = new WeakMap<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, { si: THREE.BufferAttribute; pos: THREE.BufferAttribute }>();

/**
 * A bare wrist narrows to this (half-widths across and through, metres at the
 * model's size) where the real hand model meets it: just over the hand
 * model's own open wrist (2.6 by 1.9 cm, its back flat 1.6 cm over the joint), so the skin runs on into the hand
 * without a step. Sleeves and cuffs keep their size (the hand comes out of them).
 */
export const BARE_WRIST = { across: 0.027, through: 0.019 };
/** How far back into the forearm the hidden hand folds (metres at the model's size): its stub stays inside the sleeve or skin. */
const FOLD_BACK = 0.025;

/**
 * Gives a character's hands a bone of their own to hang from (`HandHide`,
 * under each wrist, the fingers moved under it): the vertices of the hand
 * (past the wrist joint, or on a finger) follow it instead of the wrist.
 * Scaled to nothing it folds the hand away and leaves the end of the
 * forearm, its cuff and the wrist as they are. Done once per rig; the
 * re-weighted skin is shared by every copy of a model.
 */
function addHandHiders(mesh: THREE.SkinnedMesh, bones: Record<string, THREE.Object3D | undefined>): { L: THREE.Bone | null; R: THREE.Bone | null } {
  const out: { L: THREE.Bone | null; R: THREE.Bone | null } = { L: null, R: null };
  const sk = mesh.skeleton;
  const list = [...sk.bones];
  const inv = sk.boneInverses.map((m) => m.clone());
  const sides: { S: 'L' | 'R'; wi: number; li: number; hi: number; fingers: Set<number> }[] = [];
  for (const S of ['L', 'R'] as const) {
    const w = bones[`Wrist${S}`] as THREE.Bone | undefined,
      lo = bones[`LowerArm${S}`] as THREE.Bone | undefined;
    const wi = w ? list.indexOf(w) : -1,
      li = lo ? list.indexOf(lo) : -1;
    if (!w || !lo || wi < 0 || li < 0 || w.parent !== lo) continue;
    const h = new THREE.Bone();
    h.name = `HandHide${S}`;
    for (const c of [...w.children]) if ((c as THREE.Bone).isBone) h.add(c);
    w.add(h);
    const fingers = new Set<number>();
    h.traverse((o) => {
      const k = list.indexOf(o as THREE.Bone);
      if (k >= 0) fingers.add(k);
    });
    list.push(h);
    inv.push(inv[wi].clone());
    sides.push({ S, wi, li, hi: list.length - 1, fingers });
    out[S] = h;
  }
  if (!sides.length) return out;
  const g = mesh.geometry;
  const si0 = g.attributes.skinIndex;
  let made = handless.get(si0);
  if (!made) {
    const sw = g.attributes.skinWeight,
      pos0 = g.attributes.position;
    // Which vertices are bare skin (peopleshade.ts regions, in the model's own colours' alpha).
    const base = (g.userData.base as THREE.BufferGeometry | undefined) ?? g;
    const col = base.attributes.color as THREE.BufferAttribute | undefined;
    const bare = (i: number) => !col || col.itemSize !== 4 || Math.round(col.getW(i) * 15) === 0;
    const n = si0.count;
    const arr = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) arr[i * 4 + j] = si0.getComponent(i, j);
    const pa = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pa.set([pos0.getX(i), pos0.getY(i), pos0.getZ(i)], i * 3);
    const v = new THREE.Vector3();
    const bindQ = (k: number) => new THREE.Quaternion().setFromRotationMatrix(_m.copy(sk.boneInverses[k]).invert());
    for (const s of sides) {
      // The forearm's bind frame: along it (1 at the wrist joint), across the wrist and through it (the palm's way).
      const toLocal = sk.boneInverses[s.li].clone().multiply(mesh.bindMatrix);
      const fromLocal = toLocal.clone().invert();
      const wb = list[s.wi];
      const L = wb.position.length();
      const ax = wb.position.clone().normalize();
      const fb = (nm: string) => bones[`${nm}${s.S}`] as THREE.Bone | undefined;
      const mi = list.indexOf(fb('Middle1')!),
        ii = list.indexOf(fb('Index1')!),
        pi = list.indexOf(fb('Pinky1')!);
      let thru: THREE.Vector3 | null = null;
      if (mi >= 0 && ii >= 0 && pi >= 0) {
        const Y = new THREE.Vector3(0, 1, 0);
        const f = Y.clone().applyQuaternion(bindQ(mi));
        const across = Y.clone().applyQuaternion(bindQ(ii)).sub(Y.clone().applyQuaternion(bindQ(pi)));
        thru = new THREE.Vector3().crossVectors(f, across).applyQuaternion(bindQ(s.li).invert());
        thru.addScaledVector(ax, -thru.dot(ax));
        thru = thru.lengthSq() > 1e-8 ? thru.normalize() : null;
      }
      const side = thru ? new THREE.Vector3().crossVectors(ax, thru) : null;
      const forearm = (i: number) => {
        let w = 0;
        for (let j = 0; j < 4; j++) {
          const b = arr[i * 4 + j];
          if (b === s.li || b === s.wi) w += sw.getComponent(i, j);
        }
        return w;
      };
      const tOf = new Float32Array(n).fill(-1);
      for (let i = 0; i < n; i++) {
        let onWrist = -1,
          onFinger = false;
        for (let j = 0; j < 4; j++) {
          if (sw.getComponent(i, j) <= 0) continue;
          const b = arr[i * 4 + j];
          if (b === s.wi) onWrist = j;
          else if (s.fingers.has(b)) onFinger = true;
        }
        const t = v.fromBufferAttribute(pos0, i).applyMatrix4(toLocal).dot(ax) / L;
        if (onWrist >= 0 && (onFinger || t > 1.03)) arr[i * 4 + onWrist] = s.hi;
        else tOf[i] = t;
      }
      if (!side || !thru) continue;
      // Bare skin toward the wrist eases in onto an ellipse of a real wrist's size (no wider than it already is).
      for (let i = 0; i < n; i++) {
        const t = tOf[i];
        if (t < 0.55 || t > 1.03 || !bare(i) || forearm(i) < 0.5) continue;
        v.fromBufferAttribute(pos0, i).applyMatrix4(toLocal);
        const x = v.dot(side),
          y = v.dot(thru);
        const e = Math.hypot(x / BARE_WRIST.across, y / BARE_WRIST.through);
        if (e <= 1) continue;
        const k = 1 - THREE.MathUtils.smoothstep(t, 0.55, 0.97) * (1 - 1 / e);
        v.addScaledVector(side, x * (k - 1)).addScaledVector(thru, y * (k - 1));
        v.applyMatrix4(fromLocal);
        pa.set([v.x, v.y, v.z], i * 3);
      }
    }
    made = { si: new THREE.BufferAttribute(arr, 4), pos: new THREE.BufferAttribute(pa, 3) };
    handless.set(si0, made);
  }
  // This copy's own geometry (sharing every buffer but the skin indices and places) and skeleton (with the hiders).
  const g2 = new THREE.BufferGeometry();
  g2.setIndex(g.index);
  for (const [k, a] of Object.entries(g.attributes)) g2.setAttribute(k, k === 'skinIndex' ? made.si : k === 'position' ? made.pos : a);
  Object.assign(g2.morphAttributes, g.morphAttributes);
  g2.boundingBox = g.boundingBox;
  g2.boundingSphere = g.boundingSphere;
  g2.userData = g.userData;
  mesh.geometry = g2;
  const old = sk;
  mesh.bind(new THREE.Skeleton(list, inv), mesh.bindMatrix);
  old.dispose();
  return out;
}

const cache = new WeakMap<THREE.Object3D, { L: ArmIK | null; R: ArmIK | null }>();

/** The two arms of a character (made once per rig). */
export function armsOf(rig: { root: THREE.Object3D; mesh: THREE.SkinnedMesh | null; bones: Record<string, THREE.Object3D | undefined> }): { L: ArmIK | null; R: ArmIK | null } {
  let a = cache.get(rig.root);
  if (!a) {
    const b = rig.bones;
    const hiders = rig.mesh ? addHandHiders(rig.mesh, b) : { L: null, R: null };
    const one = (S: 'L' | 'R') => {
      const up = b[`UpperArm${S}`] as THREE.Bone | undefined,
        lo = b[`LowerArm${S}`] as THREE.Bone | undefined,
        en = (b[`Wrist${S}`] ?? b[`Hand${S}`]) as THREE.Bone | undefined;
      return up && lo && en && en.parent === lo ? new ArmIK(rig.mesh, up, lo, en, S, b, hiders[S]) : null;
    };
    a = { L: one('L'), R: one('R') };
    cache.set(rig.root, a);
  }
  return a;
}

/**
 * Shows a character's own hand on one side, or folds it away (a real hand
 * model is drawn there instead). Through the arm's hand bone when it has one,
 * else the wrist (the whole hand shrinks into it).
 */
export function showOwnHand(rig: { root: THREE.Object3D; mesh: THREE.SkinnedMesh | null; bones: Record<string, THREE.Object3D | undefined> }, S: 'L' | 'R', on: boolean) {
  const arm = armsOf(rig)[S];
  if (arm) arm.showHand(on);
  else (rig.bones[`Wrist${S}`] ?? rig.bones[`Hand${S}`])?.scale.setScalar(on ? 1 : 0.001);
}
