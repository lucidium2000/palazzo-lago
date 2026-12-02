import * as THREE from 'three';
import { PALM } from './net/embody';

/**
 * Arms that stay attached to tracked hands: your own body in VR (selfbody.ts)
 * and a friend's avatar (net/session.ts embody).
 *
 * Each frame, in the world's frame, from the shoulder to where the forearm
 * should end (a little inside the rendered hand):
 *
 * - Two-bone IK with the elbow chosen on its circle of possible places: down,
 *   out and a little back as real elbows hang, the forearm lined up with the
 *   hand (a wrist only bends so far), never inside the chest, never in front
 *   of your eyes, and steady from one frame to the next. Hands close to the
 *   chest or the face fold the elbow down and out.
 * - The character models' arms are shorter than a person's (shoulder to
 *   wrist about 0.42 m on a 1.8 m figure; a real arm is about 0.56 m), so the
 *   arm bones lengthen toward human proportions (`ARM.human`) and, as the hand
 *   goes further, stretch a little more (soft IK: no snap to straight), up to
 *   `ARM.maxStretch` in all. The stretch is along each bone only (the skin's
 *   bind matrix, not the bone's scale): sleeves keep their width and the
 *   bones below don't shear.
 * - The upper arm's roll comes from the plane the elbow bends in (no
 *   unpredictable roll from shortest-arc turns), the forearm bends as a hinge
 *   from it, then rolls part of the way (`ARM.twist`) toward the hand's own
 *   roll (no candy-wrapped wrist).
 *
 * Bone frames are read from the skin's bind pose (the character models' bone
 * axes differ: never a local rotateX).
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
  /** Share of the hand's roll the forearm takes, and at most this much of it (rad). */
  twist: 0.5,
  maxRoll: 1.3,
  /** How far the wrist bends before the elbow moves to straighten it (rad). */
  wristFree: 0.35,
  /** Elbow choices round its circle. */
  samples: 32,
  /** How quickly the elbow settles on a new place (1/s). */
  rate: 18,
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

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
  private bind: Bind | null;

  constructor(
    private skin: THREE.SkinnedMesh | null,
    readonly upper: THREE.Bone,
    readonly lower: THREE.Bone,
    readonly end: THREE.Bone,
    readonly side: 'L' | 'R',
    bones: Record<string, THREE.Object3D | undefined>,
  ) {
    this.bind = skin ? readBind(skin, upper, lower, end, side, bones) : null;
  }

  /** Back to the model's own arm length (when something else poses the arm). */
  reset() {
    this.setStretch(1);
    this.elbowDir = null;
    this.roll = 0;
  }

  private setStretch(k: number) {
    const b = this.bind;
    if (!b || !this.skin) return;
    this.stretch = k;
    this.lower.position.copy(b.lowerPos).multiplyScalar(k);
    this.end.position.copy(b.endPos).multiplyScalar(k);
    // Along the bone only: the skin's bind matrix for the bone stretches its own vertices (in the bone's
    // frame, along its axis), and the bones below just move out to the new joint (no inherited scale).
    const inv = this.skin.skeleton.boneInverses;
    const sa = (axis: THREE.Vector3, base: THREE.Matrix4, out: THREE.Matrix4) => {
      // Scale by k along `axis` (unit, bone frame): I + (k-1) a aᵀ.
      const x = axis.x,
        y = axis.y,
        z = axis.z,
        e = k - 1;
      _m.set(1 + e * x * x, e * x * y, e * x * z, 0, e * y * x, 1 + e * y * y, e * y * z, 0, e * z * x, e * z * y, 1 + e * z * z, 0, 0, 0, 0, 1);
      out.multiplyMatrices(_m, base);
    };
    sa(b.ua, b.upperInv, inv[b.upperIdx]);
    sa(b.la, b.lowerInv, inv[b.lowerIdx]);
  }

  /**
   * Reaches the forearm's end to `target` (world). `hand` is the tracked
   * hand's wrist frame (WebXR: -Z toward the fingers, -Y out of the palm), or
   * null for a bare point. `dt` 0: no easing (a jump).
   */
  solve(target: THREE.Vector3, hand: THREE.Quaternion | null, body: ArmBody, dt: number): ArmSolve {
    const b = this.bind;
    const { upper, lower, end } = this;
    if (!b) return { end: end.getWorldPosition(new THREE.Vector3()), stretch: 1 };
    // Lengths: the model's own, lengthened toward a person's, then softly stretched toward the hand.
    upper.updateWorldMatrix(true, false);
    const S = upper.getWorldPosition(new THREE.Vector3());
    const ws = upper.getWorldScale(_s).x;
    const a0 = b.lowerPos.length() * ws;
    const b0 = b.endPos.length() * ws;
    const own = a0 + b0;
    const human = Math.max(own, Math.min(own * ARM.maxStretch, ARM.human * body.height * body.scale));
    const toT = target.clone().sub(S);
    const dist = toT.length();
    const soft = ARM.soft * human;
    let reach = dist;
    if (dist > human - soft) reach = human - soft + soft * (1 - Math.exp(-(dist - (human - soft)) / soft));
    let k = (human / own) * Math.max(1, dist / Math.max(1e-6, reach));
    k = Math.min(k, (human / own) * ARM.softMax, ARM.maxStretch);
    const la = a0 * k,
      lb = b0 * k;
    const d = THREE.MathUtils.clamp(dist, Math.abs(la - lb) + 1e-4, la + lb - 1e-4);
    const dir = dist > 1e-6 ? toT.divideScalar(dist) : new THREE.Vector3(0, -1, 0);
    const cosA = THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    const T = S.clone().addScaledVector(dir, d);
    // The elbow's circle: centre C, radius r, in the plane across the shoulder → hand line.
    const C = S.clone().addScaledVector(dir, la * cosA);
    const r = la * sinA;
    const e1 = new THREE.Vector3(0, -1, 0).addScaledVector(dir, dir.y);
    if (e1.lengthSq() < 1e-6) e1.copy(body.fwd).addScaledVector(dir, -dir.dot(body.fwd));
    e1.normalize();
    const e2 = new THREE.Vector3().crossVectors(dir, e1);
    const out = body.left.clone().multiplyScalar(this.side === 'L' ? 1 : -1);
    // Where elbows like to hang: down, out to the side, a little back.
    const pref = new THREE.Vector3(0, -1, 0).addScaledVector(out, 0.6).addScaledVector(body.fwd, -0.25).normalize();
    const fingers = hand ? new THREE.Vector3(0, 0, -1).applyQuaternion(hand) : null;
    const sc = body.scale;
    const E = new THREE.Vector3(),
      P = new THREE.Vector3(),
      D = new THREE.Vector3(),
      u = new THREE.Vector3();
    const torso = (p: THREE.Vector3) => {
      if (!body.chest || body.top === undefined || body.bottom === undefined || p.y > body.top || p.y < body.bottom) return 0;
      D.copy(p).sub(body.chest);
      const rr = Math.hypot(D.dot(body.left) / (0.15 * sc), D.dot(body.fwd) / (0.12 * sc));
      return rr < 1 ? 1 - rr : 0;
    };
    const cost = (uu: THREE.Vector3) => {
      E.copy(C).addScaledVector(uu, r);
      let c = -uu.dot(pref);
      if (fingers && lb > 1e-6) {
        const bend = Math.acos(THREE.MathUtils.clamp(_v.copy(T).sub(E).normalize().dot(fingers), -1, 1));
        c += 3 * Math.max(0, bend - ARM.wristFree) ** 2;
      }
      // Clear of the chest: the elbow and along both bones.
      let t = torso(E);
      for (let i = 1; i <= 4; i++) t = Math.max(t, torso(P.copy(S).lerp(E, 0.25 * i)), torso(_v.copy(E).lerp(T, 0.2 * i)));
      c += 12 * t;
      // Out of your face: the elbow and the forearm short of the hand.
      if (body.eye) {
        let near = Math.max(0, 0.16 * sc - E.distanceTo(body.eye));
        for (let i = 1; i <= 3; i++) near = Math.max(near, 0.12 * sc - _v.copy(E).lerp(T, 0.2 * i).distanceTo(body.eye));
        c += 60 * Math.max(0, near);
      }
      if (this.elbowDir) c += 0.25 * (1 - uu.dot(this.elbowDir));
      return c;
    };
    let best = Infinity;
    const pick = new THREE.Vector3();
    for (let i = 0; i < ARM.samples; i++) {
      const th = (i / ARM.samples) * Math.PI * 2;
      u.copy(e1).multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th));
      const c = cost(u);
      if (c < best) (best = c), pick.copy(u);
    }
    // Ease toward it (from where it was, on today's circle): no flicker between two near-equal choices.
    if (this.elbowDir && dt > 0) {
      const prev = this.elbowDir.clone().addScaledVector(dir, -this.elbowDir.dot(dir));
      if (prev.lengthSq() > 1e-6) {
        prev.normalize();
        const w = 1 - Math.exp(-dt * ARM.rate);
        // (Round the circle, not across it.)
        const ang = Math.atan2(_v.crossVectors(prev, pick).dot(dir), prev.dot(pick));
        pick.copy(prev).applyAxisAngle(dir, ang * w);
      }
    }
    (this.elbowDir ??= new THREE.Vector3()).copy(pick);
    this.setStretch(k);
    // Upper arm: its axis to the elbow, its bend side toward where the forearm goes.
    const U = new THREE.Vector3().copy(dir).multiplyScalar(cosA).addScaledVector(pick, sinA).normalize();
    const n = new THREE.Vector3().copy(dir).multiplyScalar(sinA).addScaledVector(pick, -cosA).normalize();
    const qu = frameQ(b.ua, b.ub, U, n);
    setWorldQ(upper, qu);
    upper.updateWorldMatrix(false, true);
    // Forearm: the rest pose from the upper arm, bent as a hinge onto the hand...
    const Ew = lower.getWorldPosition(new THREE.Vector3());
    const F = T.clone().sub(Ew).normalize();
    const ql = qu.clone().multiply(b.rel);
    _v.copy(b.la).applyQuaternion(ql);
    ql.premultiply(_q.setFromUnitVectors(_v, F));
    // ...then rolled part of the way toward the hand's roll.
    if (hand && b.palm) {
      const want = new THREE.Vector3(0, -1, 0).applyQuaternion(hand);
      const have = b.palm.clone().applyQuaternion(ql);
      want.addScaledVector(F, -want.dot(F));
      have.addScaledVector(F, -have.dot(F));
      if (want.lengthSq() > 1e-6 && have.lengthSq() > 1e-6) {
        // (Unwrapped next to last frame's: a hand turned right round doesn't flip the forearm from one way to the other.)
        let ang = Math.atan2(_v.crossVectors(have, want).dot(F), have.dot(want));
        while (ang - this.roll > Math.PI) ang -= Math.PI * 2;
        while (ang - this.roll < -Math.PI) ang += Math.PI * 2;
        this.roll = THREE.MathUtils.clamp(ang, -ARM.maxRoll / ARM.twist, ARM.maxRoll / ARM.twist);
        ql.premultiply(_q.setFromAxisAngle(F, this.roll * ARM.twist));
      }
    }
    setWorldQ(lower, ql);
    lower.updateWorldMatrix(false, true);
    return { end: end.getWorldPosition(new THREE.Vector3()), stretch: k };
  }
}

/** World rotation that takes the frame (a, b) to (A, B) (unit axes; b ⟂ a, B ⟂ A). */
function frameQ(a: THREE.Vector3, b: THREE.Vector3, A: THREE.Vector3, B: THREE.Vector3): THREE.Quaternion {
  const m0 = new THREE.Matrix4().makeBasis(a, b, new THREE.Vector3().crossVectors(a, b));
  const m1 = new THREE.Matrix4().makeBasis(A, B, new THREE.Vector3().crossVectors(A, B));
  return new THREE.Quaternion().setFromRotationMatrix(m1.multiply(m0.transpose()));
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
  const m = skin.skeleton.boneInverses[i].clone().invert();
  const p = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    s = new THREE.Vector3();
  m.decompose(p, q, s);
  return { i, p, q };
}

/** Each skeleton's own bind matrices, as modelled (the stretch starts from these). */
const owned = new WeakMap<THREE.Skeleton, THREE.Matrix4[]>();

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
  const m = bindOf(skin, bones[`Middle1${side}`]),
    ix = bindOf(skin, bones[`Index1${side}`]),
    pk = bindOf(skin, bones[`Pinky1${side}`]);
  if (m && ix && pk) {
    // (From the bones' directions, not their places: the knuckles all sit at one point in these rigs.)
    const Y = new THREE.Vector3(0, 1, 0);
    const f = Y.clone().applyQuaternion(m.q);
    const across = Y.clone().applyQuaternion(ix.q).sub(Y.clone().applyQuaternion(pk.q));
    palm = new THREE.Vector3().crossVectors(f, across).normalize().multiplyScalar(PALM.sign[side]).applyQuaternion(L.q.clone().invert());
  }
  return { ua, ub, rel, la, palm, upperIdx: U.i, lowerIdx: L.i, upperInv: orig[U.i], lowerInv: orig[L.i], lowerPos: lower.position.clone(), endPos: end.position.clone() };
}

const cache = new WeakMap<THREE.Object3D, { L: ArmIK | null; R: ArmIK | null }>();

/** The two arms of a character (made once per rig). */
export function armsOf(rig: { root: THREE.Object3D; mesh: THREE.SkinnedMesh | null; bones: Record<string, THREE.Object3D | undefined> }): { L: ArmIK | null; R: ArmIK | null } {
  let a = cache.get(rig.root);
  if (!a) {
    const b = rig.bones;
    const one = (S: 'L' | 'R') => {
      const up = b[`UpperArm${S}`] as THREE.Bone | undefined,
        lo = b[`LowerArm${S}`] as THREE.Bone | undefined,
        en = (b[`Wrist${S}`] ?? b[`Hand${S}`]) as THREE.Bone | undefined;
      return up && lo && en && en.parent === lo ? new ArmIK(rig.mesh, up, lo, en, S, b) : null;
    };
    a = { L: one('L'), R: one('R') };
    cache.set(rig.root, a);
  }
  return a;
}
