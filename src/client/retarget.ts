import * as THREE from 'three';

/**
 * The people's clips (anims.glb, fight.glb, show.glb) were all made on one
 * skeleton: the men's (male_suit; male_beach and male_casual_2 share it
 * exactly). The women's skeleton is built differently: longer legs (thigh
 * 0.482 against 0.433, shin 0.535 against 0.511), hips 11 cm higher, a
 * shorter chest, longer forearms, and leg bones whose own axes point other
 * ways. Played as they are on a woman, the clips' bone offsets (position
 * tracks) and leg turns are the man's: her hips at his height, her longer
 * legs bent his way, so each shin ended 8 cm under the floor and 12 cm from
 * her foot (the foot hangs off the skeleton's root, placed by the clip), and
 * the ankle between them was dragged out of shape every step.
 *
 * So each clip is fitted to the skeleton it plays on, once (fitClip, cached):
 *  - every position track keeps its moves from the clip's own skeleton's rest,
 *    from this skeleton's rest (her bones keep their own lengths);
 *  - the hips and the feet move as the clip moves them, scaled by how much
 *    longer this skeleton's legs are (the same steps, her size);
 *  - the legs reach those feet (two-bone IK, the knees bent the way the clip
 *    bends them), so every shin ends exactly at its foot.
 * A skeleton the clips were made on gets the clips untouched.
 */

/** The model the clips were authored on (anims.glb's own skeleton is this one's). */
export const CLIP_SOURCE = 'male_suit';

const SIDES = ['L', 'R'] as const;

interface Rest {
  /** Local rest position and rotation by bone name ('.' stripped). */
  pos: Map<string, THREE.Vector3>;
  quat: Map<string, THREE.Quaternion>;
  /** Rest rotation in the Root bone's frame (the frame the hips and feet move in). */
  rootQ: Map<string, THREE.Quaternion>;
  /** The ankle (the foot bone's rest place) in each shin's own frame, by side. */
  ankle: Record<string, THREE.Vector3>;
  /** Hip joint height over the foot bone at rest (Root frame). */
  hipH: number;
  /** True when it has the legs this fitting needs. */
  legs: boolean;
}

const rests = new WeakMap<THREE.Object3D, Rest>();
const norm = (n: string) => n.replace(/\./g, '');

function restOf(model: THREE.Object3D): Rest {
  let r = rests.get(model);
  if (r) return r;
  const pos = new Map<string, THREE.Vector3>(),
    quat = new Map<string, THREE.Quaternion>(),
    rootQ = new Map<string, THREE.Quaternion>();
  const byName = new Map<string, THREE.Object3D>();
  let root: THREE.Object3D | null = null;
  model.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const n = norm(o.name);
    byName.set(n, o);
    pos.set(n, o.position.clone());
    quat.set(n, o.quaternion.clone());
    if (!root || (n === 'Root' && norm(root.name) !== 'Root')) root = o;
  });
  // The rest pose in the Root bone's frame, from the bones' own rest transforms (not wherever they're posed now).
  const restM = new Map<THREE.Object3D, THREE.Matrix4>();
  const restMatrix = (o: THREE.Object3D): THREE.Matrix4 => {
    let m = restM.get(o);
    if (m) return m;
    // (The Root bone's own frame is the one everything is measured in.)
    if (o === root || !o.parent || !(o.parent as THREE.Bone).isBone) m = new THREE.Matrix4();
    else m = restMatrix(o.parent).clone().multiply(new THREE.Matrix4().compose(pos.get(norm(o.name))!, quat.get(norm(o.name))!, new THREE.Vector3(1, 1, 1)));
    restM.set(o, m);
    return m;
  };
  const _p = new THREE.Vector3(),
    _s = new THREE.Vector3();
  for (const [n, o] of byName) {
    const q = new THREE.Quaternion();
    restMatrix(o).decompose(_p, q, _s);
    rootQ.set(n, q);
  }
  const ankle: Record<string, THREE.Vector3> = {};
  let legs = !!root && byName.has('Body');
  let hipH = 0;
  for (const s of SIDES) {
    const up = byName.get(`UpperLeg${s}`),
      low = byName.get(`LowerLeg${s}`),
      foot = byName.get(`Foot${s}`);
    if (!up || !low || !foot) {
      legs = false;
      continue;
    }
    const footAt = new THREE.Vector3().setFromMatrixPosition(restMatrix(foot));
    ankle[s] = footAt.clone().applyMatrix4(restMatrix(low).clone().invert());
    hipH += (new THREE.Vector3().setFromMatrixPosition(restMatrix(up)).y - footAt.y) / 2;
  }
  r = { pos, quat, rootQ, ankle, hipH, legs };
  rests.set(model, r);
  return r;
}

const close = (a: THREE.Vector3 | THREE.Quaternion | undefined, b: THREE.Vector3 | THREE.Quaternion | undefined) =>
  !!a && !!b && (a instanceof THREE.Vector3 ? a.distanceTo(b as THREE.Vector3) < 1e-4 : Math.abs((a as THREE.Quaternion).dot(b as THREE.Quaternion)) > 1 - 1e-7);

/** Whether `target` is built exactly like `source` (same bone offsets and leg axes): then the clips need no fitting. */
export function sameSkeleton(source: THREE.Object3D, target: THREE.Object3D): boolean {
  if (source === target) return true;
  const s = restOf(source),
    t = restOf(target);
  for (const [n, p] of s.pos) if (t.pos.has(n) && !close(p, t.pos.get(n))) return false;
  for (const n of ['Body', ...SIDES.flatMap((x) => [`UpperLeg${x}`, `LowerLeg${x}`, `Foot${x}`])]) if (s.rootQ.has(n) && !close(s.rootQ.get(n), t.rootQ.get(n))) return false;
  return true;
}

/** The ankle (where the foot bone sits at rest) in the `side` shin's own frame, for a model; null without legs. */
export function ankleOf(model: THREE.Object3D, side: 'L' | 'R'): THREE.Vector3 | null {
  const a = restOf(model).ankle[side];
  return a ? a.clone() : null;
}

/** How much longer the target's legs are than the source's (hip joint over the foot, at rest). */
export function legRatio(source: THREE.Object3D, target: THREE.Object3D): number {
  const s = restOf(source),
    t = restOf(target);
  return s.legs && t.legs && s.hipH > 0 ? t.hipH / s.hipH : 1;
}

const fitted = new WeakMap<THREE.AnimationClip, Map<THREE.Object3D, THREE.AnimationClip>>();

/**
 * The clip fitted to `target`'s skeleton (see the top of this file): the clip
 * itself when `target` is built like `source`. Cached per clip and model.
 */
export function fitClip(clip: THREE.AnimationClip, source: THREE.Object3D, target: THREE.Object3D): THREE.AnimationClip {
  if (sameSkeleton(source, target)) return clip;
  let m = fitted.get(clip);
  if (!m) fitted.set(clip, (m = new Map()));
  let c = m.get(target);
  if (!c) {
    c = refit(clip, restOf(source), restOf(target), legRatio(source, target));
    // (The mixer knows clips by uuid: one per clip and model, whatever Math.random does.)
    (c as { uuid: string }).uuid = `${clip.uuid}~${target.uuid}`;
    m.set(target, c);
  }
  return c;
}

/** A character rig's own model and the clips' source, for fitting clips added to it later (fights, the show). */
const rigs = new WeakMap<THREE.Object3D, { source: THREE.Object3D; model: THREE.Object3D }>();
export function bindRig(root: THREE.Object3D, source: THREE.Object3D, model: THREE.Object3D) {
  rigs.set(root, { source, model });
}
/** `clip` fitted to the rig whose root is `root` (as it is, for a rig spawned without bindRig). */
export function clipFor(root: THREE.Object3D, clip: THREE.AnimationClip): THREE.AnimationClip {
  const r = rigs.get(root);
  return r ? fitClip(clip, r.source, r.model) : clip;
}
/** How much longer this rig's legs are than the clips' skeleton's (its strides are this much longer). */
export function strideOf(root: THREE.Object3D): number {
  const r = rigs.get(root);
  return r ? legRatio(r.source, r.model) : 1;
}

type Track = THREE.KeyframeTrack;

function refit(clip: THREE.AnimationClip, S: Rest, T: Rest, k: number): THREE.AnimationClip {
  const byKey = new Map<string, Track>();
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.');
    byKey.set(`${norm(tr.name.slice(0, dot))}.${tr.name.slice(dot + 1)}`, tr);
  }
  const out = new Map<Track, Track>();
  // Bone offsets: the clip's moves from its own rest, from this skeleton's rest. The hips and feet: scaled to the legs.
  for (const tr of clip.tracks) {
    if (!tr.name.endsWith('.position')) continue;
    const n = norm(tr.name.slice(0, tr.name.lastIndexOf('.')));
    const rs = S.pos.get(n),
      rt = T.pos.get(n);
    if (!rs || !rt) continue;
    const scale = n === 'Body' || /^Foot[LR]$/.test(n) ? k : 1;
    const v = new Float32Array(tr.values.length);
    for (let i = 0; i < v.length; i += 3) for (let j = 0; j < 3; j++) v[i + j] = rt.getComponent(j) + (tr.values[i + j] - rs.getComponent(j)) * scale;
    out.set(tr, new THREE.VectorKeyframeTrack(tr.name, Array.from(tr.times), Array.from(v), tr.getInterpolation()));
  }
  // The hips' and feet's turns (children of the Root bone): the same turns from this skeleton's rest.
  for (const n of ['Body', 'FootL', 'FootR']) {
    const tr = byKey.get(`${n}.quaternion`);
    const qs = S.rootQ.get(n),
      qt = T.rootQ.get(n);
    if (!tr || !qs || !qt || close(qs, qt)) continue;
    const off = qs.clone().invert().multiply(qt);
    const v = Array.from(tr.values);
    const q = new THREE.Quaternion();
    for (let i = 0; i < v.length; i += 4) q.fromArray(v, i).multiply(off).toArray(v, i);
    out.set(tr, new THREE.QuaternionKeyframeTrack(tr.name, Array.from(tr.times), v));
  }
  if (S.legs && T.legs) for (const s of SIDES) legIK(byKey, out, S, T, k, s);
  const tracks = clip.tracks.map((tr) => out.get(tr) ?? tr);
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode);
}

const _v = new THREE.Vector3(),
  _w = new THREE.Vector3();

/** The legs reach the (scaled) feet, knees bent as the clip bends them: new thigh and shin turns, keyed where the clip's are. */
function legIK(byKey: Map<string, Track>, out: Map<Track, Track>, S: Rest, T: Rest, k: number, s: string) {
  const upT = byKey.get(`UpperLeg${s}.quaternion`),
    lowT = byKey.get(`LowerLeg${s}.quaternion`),
    footT = byKey.get(`Foot${s}.position`);
  if (!upT || !lowT || !footT) return;
  const used = [upT, lowT, footT, byKey.get('Body.position'), byKey.get('Body.quaternion')].filter((x): x is Track => !!x);
  const keys = [...new Set(used.flatMap((x) => Array.from(x.times)))].sort((a, b) => a - b);
  // (Keyed twice as often as the clip: the reach is exact on each key, and between them the turns blend.)
  const times = keys.flatMap((t, i) => (i + 1 < keys.length ? [t, (t + keys[i + 1]) / 2] : [t]));
  const sample = (tr: Track | undefined, t: number, fallback: THREE.Vector3 | THREE.Quaternion) => {
    if (!tr) return fallback.clone();
    const r = (tr as Track & { createInterpolant(): THREE.Interpolant }).createInterpolant().evaluate(t) as ArrayLike<number>;
    return fallback instanceof THREE.Vector3 ? new THREE.Vector3(r[0], r[1], r[2]) : new THREE.Quaternion(r[0], r[1], r[2], r[3]).normalize();
  };
  const up = `UpperLeg${s}`,
    low = `LowerLeg${s}`;
  // The bones' axes, as turns from the clip's skeleton's rest to this one's (Root frame).
  const bindUp = S.rootQ.get(up)!.clone().invert(),
    bindLow = S.rootQ.get(low)!.clone().invert();
  const thighT = T.pos.get(low)!.length(),
    shinT = T.ankle[s].length();
  const kneeDirT = T.pos.get(low)!.clone().normalize(),
    ankleDirT = T.ankle[s].clone().normalize();
  const qU = new Float32Array(times.length * 4),
    qL = new Float32Array(times.length * 4),
    fP = new Float32Array(times.length * 3);
  times.forEach((t, i) => {
    // The clip's own leg (its skeleton), in the Root frame.
    const bodyPosS = sample(byKey.get('Body.position'), t, S.pos.get('Body')!) as THREE.Vector3;
    const bodyQS = sample(byKey.get('Body.quaternion'), t, S.quat.get('Body')!) as THREE.Quaternion;
    const qUs = bodyQS.clone().multiply(sample(upT, t, S.quat.get(up)!) as THREE.Quaternion);
    const qLs = qUs.clone().multiply(sample(lowT, t, S.quat.get(low)!) as THREE.Quaternion);
    const hipS = S.pos.get(up)!.clone().applyQuaternion(bodyQS).add(bodyPosS);
    const kneeS = S.pos.get(low)!.clone().applyQuaternion(qUs).add(hipS);
    const ankleS = S.ankle[s].clone().applyQuaternion(qLs).add(kneeS);
    // This skeleton: its hips and foot where the fitted tracks put them.
    const bodyPosT = T.pos.get('Body')!.clone().add(bodyPosS.clone().sub(S.pos.get('Body')!).multiplyScalar(k));
    const bodyQT = out.has(byKey.get('Body.quaternion')!)
      ? bodyQS.clone().multiply(S.rootQ.get('Body')!.clone().invert().multiply(T.rootQ.get('Body')!))
      : bodyQS;
    const footS = sample(footT, t, S.pos.get(`Foot${s}`)!) as THREE.Vector3;
    const ankleT = T.pos.get(`Foot${s}`)!.clone().add(footS.sub(S.pos.get(`Foot${s}`)!).multiplyScalar(k));
    const hipT = T.pos.get(up)!.clone().applyQuaternion(bodyQT).add(bodyPosT);
    // Two-bone IK: the knee in the plane the clip's knee bends in.
    const toAnkle = _v.copy(ankleT).sub(hipT);
    const d = THREE.MathUtils.clamp(toAnkle.length(), Math.abs(thighT - shinT) + 1e-4, (thighT + shinT) * 0.9999);
    const dir = toAnkle.normalize().clone();
    const bend = kneeS.clone().sub(hipS);
    const along = ankleS.clone().sub(hipS).normalize();
    bend.addScaledVector(along, -bend.dot(along));
    // (Straight leg in the clip: bend toward where its thigh points off the hip-ankle line, else forward.)
    if (bend.lengthSq() < 1e-10) bend.set(0, 0, 1);
    bend.addScaledVector(dir, -bend.dot(dir)).normalize();
    const x = (thighT * thighT + d * d - shinT * shinT) / (2 * d);
    const h = Math.sqrt(Math.max(0, thighT * thighT - x * x));
    const kneeT = hipT.clone().addScaledVector(dir, x).addScaledVector(bend, h);
    // (Where the leg reaches: the foot, unless the clip's step was further than this leg goes.)
    const ankleAt = hipT.clone().addScaledVector(dir, d);
    ankleAt.toArray(fP, i * 3);
    // Each bone: the clip's turn from its own rest, applied to this skeleton's rest, then swung onto the IK line.
    const rU = qUs.clone().multiply(bindUp).multiply(T.rootQ.get(up)!);
    rU.premultiply(new THREE.Quaternion().setFromUnitVectors(_w.copy(kneeDirT).applyQuaternion(rU), kneeT.clone().sub(hipT).normalize()));
    const rL = qLs.clone().multiply(bindLow).multiply(T.rootQ.get(low)!);
    rL.premultiply(new THREE.Quaternion().setFromUnitVectors(_w.copy(ankleDirT).applyQuaternion(rL), ankleAt.sub(kneeT).normalize()));
    bodyQT.clone().invert().multiply(rU).normalize().toArray(qU, i * 4);
    rU.clone().invert().multiply(rL).normalize().toArray(qL, i * 4);
  });
  // (Keep each keyframe on the same hemisphere as the one before, for smooth interpolation.)
  for (const q of [qU, qL])
    for (let i = 4; i < q.length; i += 4) {
      const dp = q[i] * q[i - 4] + q[i + 1] * q[i - 3] + q[i + 2] * q[i - 2] + q[i + 3] * q[i - 1];
      if (dp < 0) for (let j = 0; j < 4; j++) q[i + j] = -q[i + j];
    }
  out.set(upT, new THREE.QuaternionKeyframeTrack(upT.name, times, Array.from(qU)));
  out.set(lowT, new THREE.QuaternionKeyframeTrack(lowT.name, times, Array.from(qL)));
  out.set(footT, new THREE.VectorKeyframeTrack(footT.name, times, Array.from(fP)));
}
