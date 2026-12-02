import * as THREE from 'three';

/**
 * Every frame a body is posed from its clips, then turned on top of them (a
 * gaze, a dance's lean, a band member's sway, a drunk's waist, a punch's
 * recoil). three.js's AnimationMixer only writes a bone when the clips' value
 * for it CHANGES (PropertyMixer.apply): the people's idle clips hold the
 * Abdomen, Torso and Neck (and in some clips the Chest) perfectly still, so
 * the mixer leaves those bones alone and whatever was turned onto them last
 * frame stays, and this frame's turn goes on top: a torso that twists a bit
 * further every frame, round and round (measured: the band's necks and
 * waists wandered 100-180° from their pose within a minute).
 *
 * So each full pose starts from the clips' own pose: put back what the mixer
 * last produced (restoreClipPose, before mixer.update), remember what it
 * produces now (saveClipPose, after), and every turn applied after that is on
 * this frame's clip pose, never on last frame's result. Then, as a backstop,
 * the trunk and head are kept within a natural reach of the clip pose
 * (limitTwist): no procedural layer may wring a spine round.
 */

interface ClipPose {
  bones: THREE.Object3D[];
  q: THREE.Quaternion[];
  p: THREE.Vector3[];
  /** Bones limited by limitTwist, with their index in `bones` and the most they may turn (rad). */
  limits: { i: number; max: number }[];
}

/** The most (rad) a bone may be turned away from what the clips gave it this frame. */
export const TWIST_MAX: Record<string, number> = {
  Hips: 0.5,
  Abdomen: 0.75,
  Torso: 0.75,
  Chest: 0.75,
  Spine: 0.75,
  Neck: 0.7,
  Head: 1.5,
};

/**
 * The longest step (s) one full pose may take: someone posed after a while out
 * of view (people.ts) catches the clips up by at most this. Their clips loop,
 * so the phase they land on hardly matters; blends and eases mustn't jump.
 */
export const MAX_POSE_STEP = 0.5;

const poses = new WeakMap<THREE.Object3D, ClipPose>();

function poseOf(root: THREE.Object3D): ClipPose {
  let c = poses.get(root);
  if (!c) {
    const bones: THREE.Object3D[] = [];
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.push(o);
    });
    const limits: ClipPose['limits'] = [];
    bones.forEach((b, i) => {
      const max = TWIST_MAX[b.name.replace(/\./g, '')];
      if (max !== undefined) limits.push({ i, max });
    });
    c = { bones, q: [], p: [], limits };
    poses.set(root, c);
  }
  return c;
}

/**
 * Before mixer.update: the bones back to the clips' pose from the last update (a no-op the first time),
 * their turns and their places: the feet hang off the root, placed by the clips, and a seat, a crouch or a
 * dance moves them; left there, a walk the mixer only partly rewrites dragged them along pinned.
 */
export function restoreClipPose(root: THREE.Object3D) {
  const c = poseOf(root);
  for (let i = 0; i < c.q.length; i++) {
    c.bones[i].quaternion.copy(c.q[i]);
    c.bones[i].position.copy(c.p[i]);
  }
}

/** After mixer.update: remember the clips' pose (what every procedural turn this frame starts from). */
export function saveClipPose(root: THREE.Object3D) {
  const c = poseOf(root);
  for (let i = 0; i < c.bones.length; i++) {
    (c.q[i] ??= new THREE.Quaternion()).copy(c.bones[i].quaternion);
    (c.p[i] ??= new THREE.Vector3()).copy(c.bones[i].position);
  }
}

const _q = new THREE.Quaternion();
/**
 * After the procedural layers: the hips, spine, neck and head no further than
 * TWIST_MAX from the clips' pose (scaled by `k`, e.g. more room in a fight).
 * Returns how many bones it had to pull back.
 */
export function limitTwist(root: THREE.Object3D, k = 1): number {
  const c = poses.get(root);
  if (!c || c.q.length === 0) return 0;
  let n = 0;
  for (const { i, max } of c.limits) {
    const b = c.bones[i],
      base = c.q[i];
    const m = max * k;
    if (b.quaternion.angleTo(base) <= m) continue;
    _q.copy(b.quaternion);
    b.quaternion.copy(base).rotateTowards(_q, m);
    n++;
  }
  return n;
}

/** The angle (rad) a bone is turned from the clips' pose this frame (for the tests and the curious; -1: unknown). */
export function twistOf(root: THREE.Object3D, bone: THREE.Object3D): number {
  const c = poses.get(root);
  const i = c ? c.bones.indexOf(bone) : -1;
  if (!c || i < 0 || !c.q[i]) return -1;
  return bone.quaternion.angleTo(c.q[i]);
}
