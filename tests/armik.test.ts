import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assets, mergeCharacter, spawnCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { ARM_INTO_HAND, SelfBody } from '../src/client/selfbody';
import { ARM, armsOf } from '../src/client/armik';
import { AVATARS } from '../src/client/net/avatars';
import type { FingerPose } from '../src/client/fingers';

/**
 * Your own arms in VR (selfbody.ts, armik.ts), posed from the real characters:
 * the forearm always ends in the rendered hand (no gap, at any reach), the
 * elbow bends down and out (never up through your chest or into your face),
 * and the bones stretch only a little.
 */
async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(ab, '');
}

beforeAll(async () => {
  await MeshoptDecoder.ready;
  const kinds = [...new Set(AVATARS.map((a) => a.kind))];
  const [anims, ...g] = await Promise.all([load('anims.glb'), ...kinds.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of anims.animations) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  kinds.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  assets.people = { models, clips };
}, 120000);

const OPEN: FingerPose = [0, 0, 0, 0, 0];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A tracked wrist (WebXR joint frame: -Z toward the fingers, -Y out of the palm). */
function wrist(p: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
  const z = fingers.clone().normalize().negate();
  const y = palm.clone().normalize().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return { p, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)) };
}

/**
 * Poses for someone standing with their eyes at (0, 1.65, 0) looking along -Z
 * (their right is +X). Hand positions are the wrist joint, as a 1.8 m person's would be.
 */
type Pose = { l: ReturnType<typeof wrist> | null; r: ReturnType<typeof wrist> | null; close?: boolean };
const UP = V(0, 1, 0), DOWN = V(0, -1, 0), FWD = V(0, 0, -1), BACK = V(0, 0, 1), RIGHT = V(1, 0, 0), LEFT = V(-1, 0, 0);
export const POSES: Record<string, Pose> = {
  'hands at chest': { l: wrist(V(-0.1, 1.27, -0.2), V(0.6, 0.3, -0.5), V(0.3, -0.2, -0.3).add(RIGHT)), r: wrist(V(0.1, 1.27, -0.2), V(-0.6, 0.3, -0.5), V(-1.3, -0.2, -0.3)), close: true },
  'hands together before face': { l: wrist(V(-0.035, 1.5, -0.24), V(0, 1, -0.25), RIGHT), r: wrist(V(0.035, 1.5, -0.24), V(0, 1, -0.25), LEFT), close: true },
  'drinking (right hand at mouth)': { l: wrist(V(-0.22, 0.95, 0.02), DOWN, RIGHT), r: wrist(V(0.06, 1.46, -0.14), V(-0.6, 0.5, -0.4), LEFT), close: true },
  'hands on the chest': { l: wrist(V(-0.08, 1.3, -0.07), V(1, 0.3, 0), BACK), r: wrist(V(0.08, 1.3, -0.07), V(-1, 0.3, 0), BACK), close: true },
  'arms out in front': { l: wrist(V(-0.18, 1.4, -0.48), FWD, DOWN), r: wrist(V(0.18, 1.4, -0.48), FWD, DOWN) },
  'arms out to the sides': { l: wrist(V(-0.7, 1.4, 0.04), LEFT, DOWN), r: wrist(V(0.7, 1.4, 0.04), RIGHT, DOWN) },
  'hands overhead': { l: wrist(V(-0.2, 1.97, -0.05), UP, FWD), r: wrist(V(0.2, 1.97, -0.05), UP, FWD) },
  'hands down at the sides, a little behind': { l: wrist(V(-0.24, 0.9, 0.1), DOWN, RIGHT), r: wrist(V(0.24, 0.9, 0.1), DOWN, LEFT) },
  'hands at the table': { l: wrist(V(-0.18, 1.02, -0.3), V(0.2, -0.3, -1), DOWN), r: wrist(V(0.18, 1.02, -0.3), V(-0.2, -0.3, -1), DOWN) },
};

const EYE = V(0, 1.65, 0);
// (The body starts out facing +Z and only turns once you look 35° away: the poses are turned to face +Z.)
const DIR = V(0, 0, 1);
const TURN = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI);
const turned = (w: Pose['l']) => (w ? { p: w.p.clone().applyQuaternion(TURN), q: TURN.clone().multiply(w.q) } : null);

export interface ArmMeasure {
  /** Forearm end (the character's wrist bone) to where it should end, inside the hand (m). */
  gap: number;
  /** Elbow below the straight line shoulder → hand (m, positive below). */
  elbowDrop: number;
  /** Angle between the forearm and the hand (rad): how far the wrist bends. */
  wristBend: number;
  /** Each bone's length over its own (1 = unstretched). */
  stretch: number;
  /** How deep the arm goes into the torso (m, 0 = clear). */
  intoTorso: number;
  /** Closest any arm bone comes to the eyes (m). */
  eyeClear: number;
  /** Shoulder to where the forearm should end (m). */
  reach: number;
  /** The hand's roll from the forearm's own (rad). */
  roll: number;
}

function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}

/** Poses avatar `i` in `pose` for a second and measures each arm. */
export function measure(i: number, pose0: Pose) {
  const pose = { l: turned(pose0.l), r: turned(pose0.r) };
  const scene = new THREE.Scene();
  const sb = new SelfBody(scene);
  sb.setAvatar(i);
  const dt = 1 / 72;
  const up = V(0, 1, 0);
  for (let k = 0; k < 72; k++)
    sb.update(dt, { on: true, head: EYE, dir: DIR, up, floorY: 0, hands: { l: pose.l?.p ?? null, r: pose.r?.p ?? null }, poses: { l: OPEN, r: OPEN }, wrists: { l: pose.l, r: pose.r }, speed: 0 });
  const fig = sb.figure!;
  fig.root.updateMatrixWorld(true);
  const b = fig.bones;
  const P = (n: string) => b[n]!.getWorldPosition(new THREE.Vector3());
  const sc = fig.root.scale.x;
  const out: Partial<Record<'l' | 'r', ArmMeasure>> = {};
  // The torso: an upright elliptic column round the spine from the hips to the base of the neck.
  const chest = P('Chest'), neck = P('Neck'), hips = P('Hips');
  const fwd = V(Math.sin(fig.root.rotation.y), 0, Math.cos(fig.root.rotation.y));
  const side = V(fwd.z, 0, -fwd.x);
  const intoTorso = (p: THREE.Vector3) => {
    if (p.y > neck.y || p.y < hips.y) return 0;
    const d = p.clone().sub(chest);
    const u = d.dot(side) / (0.13 * sc), v = d.dot(fwd) / (0.1 * sc);
    const r = Math.hypot(u, v);
    return r < 1 ? (1 - r) * 0.1 * sc : 0;
  };
  for (const [s, S] of [['l', 'L'], ['r', 'R']] as const) {
    const w = pose[s];
    if (!w) continue;
    const Sh = P(`UpperArm${S}`), E = P(`LowerArm${S}`), W = P(`Wrist${S}`);
    const hf = V(0, 0, -1).applyQuaternion(w.q);
    const T = w.p.clone().addScaledVector(hf, ARM_INTO_HAND);
    const line = T.clone().sub(Sh);
    const tt = THREE.MathUtils.clamp(E.clone().sub(Sh).dot(line) / line.lengthSq(), 0, 1);
    const onLine = Sh.clone().addScaledVector(line, tt);
    const rest = armsOf(fig as Parameters<typeof armsOf>[0])[S]?.stretch ?? 1;
    let into = 0;
    for (let k = 0; k <= 10; k++) {
      into = Math.max(into, intoTorso(Sh.clone().lerp(E, 0.3 + 0.07 * k)), intoTorso(E.clone().lerp(W, k / 10)));
    }
    out[s] = {
      gap: W.distanceTo(T),
      elbowDrop: onLine.y - E.y,
      wristBend: W.clone().sub(E).normalize().angleTo(hf),
      stretch: rest,
      intoTorso: into,
      eyeClear: Math.min(segDist(EYE, Sh, E), segDist(EYE, E, W)),
      reach: Sh.distanceTo(T),
      roll: armsOf(fig as Parameters<typeof armsOf>[0])[S]?.roll ?? 0,
    };
  }
  return out;
}

const deg = (r: number) => (r * 180) / Math.PI;
/** A bone's rest rotation (its local quaternion as the model has it). */
function restOf(b: THREE.Object3D) {
  const src = assets.people!.models.get('male_suit')!;
  let q: THREE.Quaternion | null = null;
  src.traverse((o) => {
    if (o.name === b.name) q = o.quaternion.clone();
  });
  return q ?? new THREE.Quaternion();
}
describe('your arms reach your hands (selfbody.ts, armik.ts)', () => {
  for (const [name, pose] of Object.entries(POSES))
    it(`${name}: the forearm ends in the hand, the elbow hangs naturally, clear of chest and eyes`, () => {
      for (let i = 0; i < AVATARS.length; i++) {
        const m = measure(i, pose);
        for (const s of ['l', 'r'] as const) {
          const a = m[s];
          if (!a) continue;
          const who = `${AVATARS[i].kind} ${s}`;
          // No gap and no overlap: the forearm's end is where it should be, inside the hand (before: up to 37 cm short).
          expect(a.gap, `${who} gap`).toBeLessThan(0.02);
          // The forearm lines up with the hand (a wrist bends only so far; before: up to 62°).
          expect(deg(a.wristBend), `${who} wrist bend`).toBeLessThan(45);
          // Hands close in: the elbow folds down (below the shoulder → hand line), not up or through you.
          if (pose.close && !(name.startsWith('drinking') && s === 'l')) expect(a.elbowDrop, `${who} elbow drop`).toBeGreaterThan(0.08);
          else expect(a.elbowDrop, `${who} elbow drop`).toBeGreaterThan(-0.03);
          expect(a.intoTorso, `${who} into the torso`).toBeLessThan(0.005);
          expect(a.eyeClear, `${who} clear of the eyes`).toBeGreaterThan(0.15);
          // Lengthened toward a person's arm and stretched a little: never past the cap.
          expect(a.stretch).toBeGreaterThanOrEqual(1);
          expect(a.stretch).toBeLessThanOrEqual(ARM.maxStretch + 1e-6);
        }
      }
    });

  it('a hand far out of reach: the arm straightens toward it, stretched only to the cap', () => {
    const far: Pose = { l: wrist(V(-0.3, 1.4, -1.6), FWD, DOWN), r: null };
    for (const i of [0, 1]) {
      const a = measure(i, far).l!;
      // Stretched as far as it goes (the soft stretch's cap over a person's arm length), no further.
      expect(a.stretch).toBeGreaterThan(1.45);
      expect(a.stretch).toBeLessThanOrEqual(ARM.maxStretch + 1e-6);
      expect(a.gap).toBeGreaterThan(0.3);
      // Straight at it: the elbow on the line.
      expect(Math.abs(a.elbowDrop)).toBeLessThan(0.02);
    }
  });

  it('the elbow holds steady while the hand moves a little (no flipping between solutions)', () => {
    const scene = new THREE.Scene();
    const sb = new SelfBody(scene);
    sb.setAvatar(0);
    const dt = 1 / 72;
    let last: THREE.Vector3 | null = null;
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      // The hand wanders through the space in front of the chest and face.
      const t = k * dt;
      const p = V(-0.1 + 0.12 * Math.sin(t * 2.1), 1.35 + 0.2 * Math.sin(t * 1.3), 0.25 + 0.12 * Math.cos(t * 1.7));
      const w = wrist(p, V(0.3 * Math.sin(t), 0.5, 1), V(1, -0.3, 0));
      sb.update(dt, { on: true, head: EYE, dir: DIR, up: V(0, 1, 0), floorY: 0, hands: { l: null, r: w.p }, poses: { l: OPEN, r: OPEN }, wrists: { l: null, r: w }, speed: 0 });
      const fig = sb.figure!;
      fig.root.updateMatrixWorld(true);
      const e = fig.bones.LowerArmR!.getWorldPosition(new THREE.Vector3());
      if (last && k > 72) worst = Math.max(worst, e.distanceTo(last));
      last = e;
    }
    // The hand moves under 1 cm a frame; the elbow never jumps.
    expect(worst).toBeLessThan(0.02);
  });

  it('the palm\'s turn is shared: the forearm takes ARM.twist of it, the wrist bone the rest (no candy-wrapped wrist)', () => {
    const at = (deg0: number) => {
      const q = new THREE.Quaternion().setFromAxisAngle(FWD, (deg0 * Math.PI) / 180);
      const pose: Pose = { l: null, r: wrist(V(0.18, 1.25, -0.4), FWD, DOWN.clone().applyQuaternion(q)) };
      const scene = new THREE.Scene();
      const sb = new SelfBody(scene);
      sb.setAvatar(0);
      const w = turned(pose.r)!;
      for (let k = 0; k < 72; k++) sb.update(1 / 72, { on: true, head: EYE, dir: DIR, up: V(0, 1, 0), floorY: 0, hands: { l: null, r: w.p }, poses: { l: OPEN, r: OPEN }, wrists: { l: null, r: w }, speed: 0 });
      const fig = sb.figure!;
      const arm = armsOf(fig as Parameters<typeof armsOf>[0]).R!;
      // The wrist bone's own roll from the forearm, about the forearm's axis (its local frame).
      const end = arm.end;
      const rest = (end.userData.restQ ??= restOf(end)) as THREE.Quaternion;
      const d = rest.clone().invert().multiply(end.quaternion);
      const ax = end.position.clone().normalize();
      const wristTwist = 2 * Math.atan2(V(d.x, d.y, d.z).dot(ax), d.w);
      return { roll: arm.roll, wristTwist };
    };
    const a = at(0);
    for (const turn of [-60, 60]) {
      const b = at(turn);
      const hand = b.roll - a.roll;
      const fore = hand * ARM.twist;
      const wr = b.wristTwist - a.wristTwist;
      // (Turned further toward palm down than a forearm likes, the elbow swings out and takes much of it, as a
      // real arm's does; toward thumb up the forearm and wrist take it all.)
      expect(Math.abs(deg(hand))).toBeGreaterThan(turn > 0 ? 40 : 4);
      // The forearm took its share, the wrist the rest.
      expect(Math.abs(wr) / (Math.abs(fore) + Math.abs(wr))).toBeGreaterThan(0.25);
      expect(Math.abs(wr) / (Math.abs(fore) + Math.abs(wr))).toBeLessThan(0.55);
      // Never more than a wrist can roll on its own.
      expect(Math.abs(deg(wr))).toBeLessThan(50);
    }
  });

  it("stretching one character's arms leaves every other copy of the model as it was (shared bind matrices)", () => {
    const a = spawnCharacter(assets.people!, 'male_suit');
    const b = spawnCharacter(assets.people!, 'male_suit');
    const before = b.mesh!.skeleton.boneInverses.map((m) => m.clone());
    a.root.updateMatrixWorld(true);
    const arm = armsOf(a).L!;
    const S = arm.upper.getWorldPosition(new THREE.Vector3());
    const body = { fwd: V(0, 0, 1), left: V(1, 0, 0), scale: 1, height: 1.82 };
    const r = arm.solve(S.clone().add(V(0.1, 0, 0.7)), null, body, 0);
    expect(r.stretch).toBeGreaterThan(1.3);
    b.mesh!.skeleton.boneInverses.forEach((m, i) => expect(m.equals(before[i])).toBe(true));
    // (This copy's skeleton has two more bones of its own after armsOf: the hand hiders.)
    expect(a.mesh!.skeleton.boneInverses[a.mesh!.skeleton.bones.indexOf(arm.upper)].equals(before[a.mesh!.skeleton.bones.indexOf(arm.upper)])).toBe(false);
    arm.reset();
    before.forEach((m, i) => expect(a.mesh!.skeleton.boneInverses[i].equals(m)).toBe(true));
  });

  it('report (before/after numbers)', () => {
    const f = (x: number, d = 3) => x.toFixed(d);
    const lines: string[] = [];
    for (let i = 0; i < AVATARS.length; i++)
      for (const [name, pose] of Object.entries(POSES)) {
        const m = measure(i, pose);
        for (const s of ['l', 'r'] as const) {
          const a = m[s];
          if (a) lines.push(`${AVATARS[i].kind.padEnd(14)} ${name.padEnd(42)} ${s} gap ${f(a.gap)} drop ${f(a.elbowDrop)} bend ${f(deg(a.wristBend), 0)}° stretch ${f(a.stretch, 2)} torso ${f(a.intoTorso)} eye ${f(a.eyeClear)} reach ${f(a.reach)} roll ${f(deg(a.roll), 0)}°`);
        }
      }
    // (ARM_REPORT=1 npx vitest run tests/armik.test.ts --silent=false: the table.)
    if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.ARM_REPORT) console.log(lines.join('\n'));
    expect(lines.length).toBeGreaterThan(0);
  });
});
