import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assets, mergeCharacter, spawnCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { StickHold, STICK_GRIP_AT, stickAim } from '../src/client/craps/stickgrip';
import { makeCrapsStick, STICK_LEN } from '../src/client/craps/table';
import { palmFrame } from '../src/client/party/micgrip';

/**
 * The stickman's stick in his fist (craps/stickgrip.ts), on the real
 * character models: the stick's axis runs through the palm (the fist's
 * centre), the fingers curl round it (it's inside the hand, not on top of
 * it), and the hook ends up over the felt where he aims it, at rest and
 * through his push and pull on a roll. Every model (the dealers wear
 * male_suit and female_suit; the rest for good measure).
 */

const KINDS = ['male_suit', 'female_suit', 'male_casual_2', 'female_casual', 'female_formal', 'male_beach'];

async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(ab, '');
}

beforeAll(async () => {
  await MeshoptDecoder.ready;
  const [anims, ...g] = await Promise.all([load('anims.glb'), ...KINDS.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of anims.animations) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  KINDS.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  assets.people = { models, clips };
}, 120000);

const FELT = 0.72;
/** Table-ish frame: he stands at the origin facing +z (yaw 0) or turned, the table's middle 1.1 m in front. */
function stickman(kind: string, yaw: number, at = new THREE.Vector3(0.3, 0, -0.2)) {
  const ch = spawnCharacter(assets.people!, kind);
  const scene = new THREE.Scene();
  scene.add(ch.root);
  ch.root.position.copy(at);
  ch.root.rotation.y = yaw;
  const idle = ch.actions.Idle_Neutral ?? Object.values(ch.actions)[0];
  idle?.play();
  ch.mixer.update(0.7);
  scene.updateMatrixWorld(true);
  const stick = makeCrapsStick();
  const hold = new StickHold(stick, STICK_LEN - STICK_GRIP_AT);
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  const rx = -fz,
    rz = fx;
  const rig = { bones: ch.bones as Record<string, THREE.Object3D>, root: ch.root };
  const grip = new THREE.Vector3(),
    toward = new THREE.Vector3(),
    aim = new THREE.Vector3(),
    pole = new THREE.Vector3();
  /** Pose him as main.ts does, `act` 0 (rest) .. 1 (reached in to the dice). */
  const pose = (act: number) => {
    ch.mixer.update(1 / 60);
    scene.updateMatrixWorld(true);
    grip.set(at.x + fx * (0.28 + act * 0.1) + rx * 0.1, at.y + 1.06 - act * 0.05, at.z + fz * (0.28 + act * 0.1) + rz * 0.1);
    toward.set(at.x + fx * 1.1, 0, at.z + fz * 1.1).addScaledVector(new THREE.Vector3(fx, 0, fz), act * 0.3);
    stickAim(grip, toward, FELT + 0.055, STICK_LEN - STICK_GRIP_AT, aim);
    ch.bones.UpperArmR!.getWorldPosition(pole);
    pole.set(pole.x + rx * 0.35 - fx * 0.3, pole.y - 0.6, pole.z + rz * 0.35 - fz * 0.3);
    expect(hold.pose(rig, grip, aim, pole)).toBe(true);
    scene.updateMatrixWorld(true);
    return { grip: grip.clone(), aim: aim.clone() };
  };
  return { ch, scene, stick, hold, rig, pose };
}

/** The stick's axis (world): a point on it (its grip) and its direction (butt → hook). */
function axisOf(stick: THREE.Object3D) {
  const p0 = stick.localToWorld(new THREE.Vector3(0, STICK_GRIP_AT, 0));
  const p1 = stick.localToWorld(new THREE.Vector3(0, STICK_GRIP_AT + 1, 0));
  return { p: p0, d: p1.sub(p0).normalize() };
}
const distToAxis = (q: THREE.Vector3, a: { p: THREE.Vector3; d: THREE.Vector3 }) => {
  const v = q.clone().sub(a.p);
  return v.addScaledVector(a.d, -v.dot(a.d)).length();
};
const W = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());

/** How each finger wraps the stick: how far round the axis it goes (rad) and how close it keeps (m). */
function wrap(bones: Record<string, THREE.Object3D | undefined>, a: { p: THREE.Vector3; d: THREE.Vector3 }, finger: string) {
  const segs = [2, 3, 4].map((s) => bones[`${finger}${s}R`]).filter(Boolean) as THREE.Object3D[];
  const pts = segs.map(W);
  // The fingertip: on past the last joint by about that segment's length.
  const last = pts[pts.length - 1],
    prev = pts[pts.length - 2];
  pts.push(last.clone().add(last.clone().sub(prev).multiplyScalar(0.85)));
  // Angles round the axis, in the plane square to it.
  const ref = pts[0].clone().sub(a.p);
  ref.addScaledVector(a.d, -ref.dot(a.d)).normalize();
  const side = new THREE.Vector3().crossVectors(a.d, ref);
  let sweep = 0,
    prevAng = 0,
    far = 0;
  for (const q of pts) {
    const v = q.clone().sub(a.p);
    v.addScaledVector(a.d, -v.dot(a.d));
    far = Math.max(far, v.length());
    const ang = Math.atan2(v.dot(side), v.dot(ref));
    let d = ang - prevAng;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    sweep += d;
    prevAng = ang;
  }
  return { sweep: Math.abs(sweep), far };
}

describe("the stick in the stickman's fist (every character model)", () => {
  for (const kind of KINDS) {
    it(`${kind}: the axis runs through the palm, the fingers wrap round it, the hook is over the felt, at rest and reaching in`, () => {
      for (const yaw of [Math.PI, 0.4]) {
        const s = stickman(kind, yaw);
        for (const act of [0, 0.5, 1, 0.3]) {
          const { grip, aim } = s.pose(act);
          const a = axisOf(s.stick);
          const pf = palmFrame(s.rig.bones, 'R')!;
          // Through the fist's centre (the grip point, a handle's radius out of the palm bones).
          expect(distToAxis(pf.pos, a), `${kind} yaw ${yaw} act ${act}: palm to axis`).toBeLessThan(0.015);
          // And where he aimed it: through his fist (where it was asked, or nearer his shoulder when out of reach).
          expect(distToAxis(s.hold.at, a)).toBeLessThan(0.015);
          expect(s.hold.at.distanceTo(grip)).toBeLessThan(0.12);
          expect(a.d.dot(s.hold.dir)).toBeGreaterThan(0.995);
          expect(a.d.dot(aim)).toBeGreaterThan(0.97);
          // Not on top of the hand: the knuckles (the palm's bones) on one side of the stick, a
          // handle's thickness away, and the fingers curled round it (more than half way round, close).
          const knuckles = ['Index2R', 'Middle2R', 'Ring2R', 'Pinky2R'].map((n) => W(s.rig.bones[n]!));
          for (const k of knuckles) {
            const d = distToAxis(k, a);
            expect(d, `${kind} knuckle to axis`).toBeGreaterThan(0.012);
            expect(d).toBeLessThan(0.05);
          }
          for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
            const w = wrap(s.rig.bones, a, f);
            expect(w.sweep, `${kind} yaw ${yaw} act ${act}: ${f} round the stick`).toBeGreaterThan(Math.PI * 0.85);
            expect(w.far, `${kind}: ${f} close round it`).toBeLessThan(0.06);
          }
          // The hook out over the felt, just above it.
          const hook = s.stick.localToWorld(new THREE.Vector3(0, STICK_LEN, 0));
          expect(hook.y).toBeGreaterThan(FELT + 0.03);
          expect(hook.y).toBeLessThan(FELT + 0.09);
          // Its foot (the L) lying nearly level just clear of the felt, never standing up in the air or through the felt.
          const footDir = s.stick.localToWorld(new THREE.Vector3(1, STICK_LEN, 0)).sub(hook).normalize();
          expect(Math.abs(footDir.y), `${kind}: foot level`).toBeLessThan(0.4);
          for (const [x, y] of [[0.0225, 0.024], [0.0975, 0.024], [0.0975, 0.036], [0.06, 0.03]]) {
            const corner = s.stick.localToWorld(new THREE.Vector3(x, STICK_LEN + y, 0));
            expect(corner.y, `${kind}: foot above the felt`).toBeGreaterThan(FELT + 0.002);
            expect(corner.y).toBeLessThan(FELT + 0.08);
          }
        }
      }
    });
  }

  it('stays in his fist from frame to frame (a child of his wrist: no lag)', () => {
    const s = stickman('male_suit', Math.PI);
    s.pose(0);
    expect(s.hold.holder.parent).toBe(s.rig.bones.WristR);
    const a0 = axisOf(s.stick);
    const pf0 = palmFrame(s.rig.bones, 'R')!.pos.clone();
    expect(distToAxis(pf0, a0)).toBeLessThan(0.015);
    // The clip moves on without a new pose: the stick moves with the hand.
    s.ch.mixer.update(0.4);
    s.scene.updateMatrixWorld(true);
    const pf1 = palmFrame(s.rig.bones, 'R')!.pos.clone();
    expect(distToAxis(pf1, axisOf(s.stick))).toBeLessThan(0.015);
  });
});
