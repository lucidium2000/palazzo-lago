import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assets, mergeCharacter, spawnCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { ARM_INTO_HAND, SelfBody } from '../src/client/selfbody';
import { ARM, WRIST, armsOf, type ArmBody } from '../src/client/armik';
import { AVATARS } from '../src/client/net/avatars';
import type { FingerPose } from '../src/client/fingers';

/**
 * How the arm follows the hand (armik.ts): the elbow's place on its circle
 * from the hand's position and how it's turned (the controller's axis or the
 * tracked wrist), as a real arm's: palm up brings the elbow in and down, palm
 * down lets it out, a hand over the shoulder lifts it out to the side; it
 * never flips; the forearm's end stays on the hand; the wrist bends only so
 * far; out of reach the collarbone helps and the arm straightens smoothly. A
 * friend's avatar is fitted the same way. Posed on the real characters.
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
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const FWD = V(0, 0, -1), DOWN = V(0, -1, 0), UP = V(0, 1, 0), LEFT = V(-1, 0, 0), BACK = V(0, 0, 1);

/** A tracked wrist (WebXR joint frame: -Z toward the fingers, -Y out of the palm). */
function wrist(p: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
  const z = fingers.clone().normalize().negate();
  const y = palm.clone().normalize().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return { p, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)) };
}
type W = ReturnType<typeof wrist>;

// Someone with their eyes at (0, 1.65, 0) looking along -Z (their right is +X); the body starts out
// facing +Z, so poses are written facing -Z and turned round (as in armik.test.ts).
const EYE = V(0, 1.65, 0);
const DIR = V(0, 0, 1);
const TURN = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI);
const turned = (w: W): W => ({ p: w.p.clone().applyQuaternion(TURN), q: TURN.clone().multiply(w.q) });
/** Back from the turned world to the pose's own frame (facing -Z, right +X). */
const unturn = (p: THREE.Vector3) => p.clone().applyQuaternion(TURN);

/** A body wearing avatar `i`, its right hand driven frame by frame. */
function body(i = 0) {
  const sb = new SelfBody(new THREE.Scene());
  sb.setAvatar(i);
  const fig = () => sb.figure as unknown as { root: THREE.Object3D; mesh: THREE.SkinnedMesh; bones: Record<string, THREE.Object3D> };
  const step = (r: W, dt = 1 / 72, l: W | null = null) => {
    const R = turned(r),
      L = l ? turned(l) : null;
    sb.update(dt, { on: true, head: EYE, dir: DIR, up: UP, floorY: 0, hands: { l: L?.p ?? null, r: R.p }, poses: { l: OPEN, r: OPEN }, wrists: { l: L, r: R }, speed: 0 });
    fig().root.updateMatrixWorld(true);
  };
  const hold = (r: W, frames = 72) => {
    for (let k = 0; k < frames; k++) step(r);
  };
  const P = (n: string) => unturn(fig().bones[n].getWorldPosition(new THREE.Vector3()));
  const arm = () => armsOf(fig())['R']!;
  return { sb, fig, step, hold, P, arm };
}

/** Where the forearm should end for a tracked wrist (pose frame). */
const endOf = (w: W) => w.p.clone().addScaledVector(V(0, 0, -1).applyQuaternion(w.q), ARM_INTO_HAND);

describe('the elbow follows the hand as a real arm does (armik.ts)', () => {
  it('palm up brings the elbow in and down by your side; palm down lets it out', () => {
    for (const i of [0, 1, 4]) {
      const at = V(0.2, 1.18, -0.36);
      const up = body(i),
        down = body(i);
      up.hold(wrist(at, FWD, UP));
      down.hold(wrist(at, FWD, DOWN));
      const sU = up.P('UpperArmR'),
        eU = up.P('LowerArmR'),
        eD = down.P('LowerArmR');
      const who = AVATARS[i].kind;
      // (Out: to the right of the shoulder.)
      expect(eU.x - sU.x, `${who} palm up: elbow in`).toBeLessThan(eD.x - sU.x - 0.03);
      expect(eU.y, `${who} palm up: elbow no higher`).toBeLessThan(eD.y + 0.01);
      // Palm up turns the forearm toward supination, palm down toward pronation (+ is palm up).
      expect(up.arm().pronation, who).toBeGreaterThan(down.arm().pronation + 0.5);
    }
  });

  it('a hand raised over the shoulder lifts the elbow out to the side', () => {
    for (const i of [0, 1]) {
      const hi = body(i),
        mid = body(i);
      hi.hold(wrist(V(0.24, 1.78, -0.12), UP, FWD));
      mid.hold(wrist(V(0.22, 1.2, -0.3), FWD, LEFT));
      const s = hi.P('UpperArmR');
      const e = hi.P('LowerArmR');
      expect(e.x - s.x, AVATARS[i].kind).toBeGreaterThan(0.08);
      expect(e.y, AVATARS[i].kind).toBeGreaterThan(mid.P('LowerArmR').y + 0.15);
    }
  });

  it('hanging by your side the elbow tucks in behind, not out like a wing', () => {
    const b = body(0);
    b.hold(wrist(V(0.23, 0.93, 0.04), V(0, -1, 0.05), LEFT));
    const s = b.P('UpperArmR'),
      e = b.P('LowerArmR');
    // (Before: 15 cm out to the side, ahead of the shoulder.)
    expect(e.x - s.x).toBeLessThan(0.12);
    expect(e.z - s.z).toBeGreaterThan(0.03);
  });

  it('reaching across the body the elbow stays in front of the chest, below the hand', () => {
    for (const i of [0, 1]) {
      const b = body(i);
      const w = wrist(V(-0.14, 1.37, -0.24), V(-1, 0.3, -0.2), BACK);
      b.hold(w);
      const e = b.P('LowerArmR'),
        c = b.P('Chest');
      expect(c.z - e.z, AVATARS[i].kind).toBeGreaterThan(0.08);
      expect(e.y, AVATARS[i].kind).toBeLessThan(w.p.y);
      expect(b.P('WristR').distanceTo(endOf(w))).toBeLessThan(0.01);
    }
  });

  it('never flips: a hand wandering everywhere and turning right round moves the elbow smoothly', () => {
    const b = body(0);
    const dt = 1 / 72;
    let last: THREE.Vector3 | null = null,
      lastRoll = 0,
      worst = 0,
      worstRoll = 0;
    for (let k = 0; k < 72 * 12; k++) {
      const t = k * dt;
      // Out in front, up over the head, across the chest and down by the side, the palm turning ±150°.
      const p = V(0.12 + 0.2 * Math.sin(t * 0.9), 1.35 + 0.35 * Math.sin(t * 0.55), -0.3 + 0.15 * Math.cos(t * 0.7));
      const f = V(0.3 * Math.sin(t * 0.8), 0.6 * Math.sin(t * 0.55), -1).normalize();
      const palm = DOWN.clone().applyAxisAngle(f, rad(150) * Math.sin(t * 0.6));
      b.step(wrist(p, f, palm), dt);
      const e = b.P('LowerArmR');
      if (last && k > 72) {
        worst = Math.max(worst, e.distanceTo(last));
        worstRoll = Math.max(worstRoll, Math.abs(b.arm().pronation - lastRoll));
      }
      last = e;
      lastRoll = b.arm().pronation;
    }
    // The hand moves under 1.5 cm a frame: the elbow never jumps round its circle.
    expect(worst).toBeLessThan(0.025);
    expect(deg(worstRoll)).toBeLessThan(12);
  });

  it('the forearm ends on the hand (within 1 cm) wherever it can reach, on every body', () => {
    const spots: W[] = [
      wrist(V(0.2, 1.2, -0.35), FWD, DOWN),
      wrist(V(0.2, 1.2, -0.35), FWD, UP),
      wrist(V(0.3, 1.0, -0.15), V(0.2, -0.5, -1), LEFT),
      wrist(V(0.05, 1.45, -0.25), V(-0.6, 0.6, -0.4), LEFT),
      wrist(V(0.35, 1.55, -0.2), V(0.3, 0.5, -1), DOWN),
      wrist(V(0.22, 0.95, 0.05), DOWN, LEFT),
    ];
    for (let i = 0; i < AVATARS.length; i++)
      for (const w of spots) {
        const b = body(i);
        b.hold(w);
        expect(b.P('WristR').distanceTo(endOf(w)), `${AVATARS[i].kind} ${w.p.toArray()}`).toBeLessThan(0.01);
      }
  });

  it('the wrist bends only so far: the forearm lines up with the hand, the character\'s wrist within human range', () => {
    const base = wrist(V(0.2, 1.2, -0.36), FWD, DOWN);
    const bent = (axis: THREE.Vector3, d: number): W => ({ p: base.p, q: base.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, rad(d))) });
    for (const [axis, d] of [[V(1, 0, 0), -110], [V(1, 0, 0), 100], [V(0, 1, 0), 60], [V(0, 1, 0), -60], [V(1, 0, 0), -40]] as const) {
      const b = body(0);
      const w = bent(axis, d);
      b.hold(w);
      const arm = b.arm();
      b.fig().root.updateMatrixWorld(true);
      // The character's hand (as its wrist bone carries it) against the forearm.
      const F = b.P('WristR').sub(b.P('LowerArmR')).normalize();
      const fingers = V(0, 0, -1).applyQuaternion(arm.handFrame(new THREE.Quaternion())!.premultiply(TURN));
      const bend = deg(fingers.angleTo(F));
      expect(bend, `${d}° about ${axis.toArray()}`).toBeLessThan(deg(Math.max(WRIST.flex, WRIST.ext)) + 4);
      // Within the range the character's hand turns just as the real one does.
      if (Math.abs(d) <= 40) expect(deg(fingers.angleTo(V(0, 0, -1).applyQuaternion(w.q))), 'within range').toBeLessThan(3);
      // And the elbow has moved to straighten the wrist where it could: the real hand's bend from the forearm is less than it was asked.
      expect(deg(V(0, 0, -1).applyQuaternion(w.q).angleTo(F))).toBeLessThan(Math.abs(d) + 3);
    }
  });

  it('out of reach: the collarbone helps, then the arm straightens and stops smoothly (no snap, no jump)', () => {
    const b = body(0);
    const gaps: number[] = [];
    let near: THREE.Vector3 | null = null;
    for (let k = 0; k <= 60; k++) {
      const z = -0.3 - 0.7 * (k / 60);
      const w = wrist(V(0.22, 1.4, z), FWD, LEFT);
      b.hold(w, 8);
      if (k === 0) near = b.P('UpperArmR');
      gaps.push(b.P('WristR').distanceTo(endOf(w)));
    }
    const far = b.P('UpperArmR');
    // The shoulder came forward toward the hand (the collarbone), a few centimetres.
    expect(near!.z - far.z).toBeGreaterThan(0.015);
    expect(near!.distanceTo(far)).toBeLessThan(0.08);
    // On the hand while it can be, then falling behind it steadily, never in a jump.
    expect(Math.max(...gaps.slice(0, 20))).toBeLessThan(0.01);
    for (let k = 1; k < gaps.length; k++) expect(gaps[k] - gaps[k - 1]).toBeLessThan(0.02);
    expect(gaps[gaps.length - 1]).toBeGreaterThan(0.05);
  });

  it("a friend's avatar is fitted the same way (net/session.ts embody: armsOf + solve)", () => {
    const rig = spawnCharacter(assets.people!, 'female_casual');
    rig.root.position.set(0, 0, 0);
    rig.root.updateMatrixWorld(true);
    const arms = armsOf(rig);
    const arm = arms.R!;
    const b = rig.bones;
    const S = b.UpperArmR.getWorldPosition(new THREE.Vector3());
    // Facing +Z, their right is -X.
    const armBody: ArmBody = { fwd: V(0, 0, 1), left: V(1, 0, 0), scale: 1, height: 1.72, chest: b.Chest.getWorldPosition(new THREE.Vector3()), top: b.Neck.getWorldPosition(new THREE.Vector3()).y, bottom: b.Hips.getWorldPosition(new THREE.Vector3()).y };
    const handAt = S.clone().add(V(-0.05, -0.2, 0.3));
    const up = wrist(handAt, V(0, 0, 1), UP),
      down = wrist(handAt, V(0, 0, 1), DOWN);
    const elbow = (w: W) => {
      const T = w.p.clone().addScaledVector(V(0, 0, -1).applyQuaternion(w.q), ARM_INTO_HAND);
      for (let k = 0; k < 60; k++) arm.solve(T, w.q, armBody, 1 / 60);
      arm.showHand(false);
      expect(b.WristR.getWorldPosition(new THREE.Vector3()).distanceTo(T)).toBeLessThan(0.01);
      return b.LowerArmR.getWorldPosition(new THREE.Vector3());
    };
    const eU = elbow(up),
      eD = elbow(down);
    // (Out is -X for their right arm.)
    expect(-(eU.x - S.x)).toBeLessThan(-(eD.x - S.x) - 0.03);
  });

  it('small and allocation-free enough to run every frame (well under a millisecond an arm)', () => {
    const b = body(0);
    b.hold(wrist(V(0.2, 1.2, -0.36), FWD, DOWN), 10);
    const fig = b.fig();
    const arm = b.arm();
    const T = turned(wrist(V(0.2, 1.2, -0.36), FWD, DOWN));
    const armBody: ArmBody = { fwd: V(0, 0, 1), left: V(1, 0, 0), scale: 1, height: 1.82, chest: V(0, 1.3, 0), top: 1.5, bottom: 0.95, eye: EYE };
    const n = 400;
    const t0 = performance.now();
    for (let k = 0; k < n; k++) {
      T.p.x += k % 2 ? 0.002 : -0.002;
      arm.solve(T.p, T.q, armBody, 1 / 72);
    }
    const ms = (performance.now() - t0) / n;
    expect(ms).toBeLessThan(1);
    void fig;
    void ARM;
  });
});
