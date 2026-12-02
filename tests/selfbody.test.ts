import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assets, mergeCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { SelfBody } from '../src/client/selfbody';
import { MOVE_MARGIN, KeepBehind, makeHull, reachAlong } from '../src/client/behind';
import { AVATARS } from '../src/client/net/avatars';

/**
 * Your own body in VR while you glide on the stick, posed from the real
 * characters and clips: nothing of it (arms aside: they follow your real
 * hands) may be drawn more than 5 cm ahead of your eyes along the way you go.
 * Measured on the skinned mesh itself, every vertex.
 */
const LIMIT = 0.05;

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

const ARMS = /Arm|Wrist|Hand|Thumb|Index|Middle|Ring|Pinky|Head|Neck/;

/** The furthest any vertex of the body (arms, head and neck aside) reaches along `dir` past `eye`, metres. */
function bodyAhead(sb: SelfBody, eye: THREE.Vector3, dir: THREE.Vector3): { most: number; bone: string } {
  const fig = sb.figure as unknown as { root: THREE.Object3D; mesh: THREE.SkinnedMesh };
  const m = fig.mesh;
  fig.root.updateMatrixWorld(true);
  const pos = m.geometry.attributes.position,
    si = m.geometry.attributes.skinIndex,
    sw = m.geometry.attributes.skinWeight;
  const names = m.skeleton.bones.map((b) => b.name);
  const v = new THREE.Vector3();
  let most = -Infinity,
    bone = '';
  for (let i = 0; i < pos.count; i++) {
    let wm = -1,
      bi = 0;
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j);
      if (w > wm) {
        wm = w;
        bi = si.getComponent(i, j);
      }
    }
    if (ARMS.test(names[bi])) continue;
    m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
    const a = (v.x - eye.x) * dir.x + (v.z - eye.z) * dir.z;
    if (a > most) {
      most = a;
      bone = names[bi];
    }
  }
  return { most, bone };
}

const OPEN: [number, number, number, number, number] = [0, 0, 0, 0, 0];

/** Glides `frames` frames at `speed` along `move` (world), the head pitched `pitch` (radians, down negative) and turned `yaw`; returns the worst frame after the first second. */
function glide(avatar: number, o: { speed: number; move: THREE.Vector3; pitch?: number; yaw?: number; hz?: number; frames?: number; check?: (sb: SelfBody, eye: THREE.Vector3, k: number) => void }) {
  const scene = new THREE.Scene();
  const sb = new SelfBody(scene);
  sb.setAvatar(avatar);
  const hz = o.hz ?? 72,
    dt = 1 / hz;
  const head = new THREE.Vector3(0, 1.65, 0);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.pitch ?? 0, o.yaw ?? 0, 0, 'YXZ'));
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const move = o.move.clone().normalize();
  let worst = { most: -Infinity, bone: '' };
  const frames = o.frames ?? hz * 3;
  // Standing a moment first (the body turns to face where you look).
  for (let k = 0; k < hz; k++) sb.update(dt, { on: true, head, dir, up, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed: 0 });
  for (let k = 0; k < frames; k++) {
    // Speed eases in as the player's does.
    const speed = o.speed * Math.min(1, k / (hz * 0.4));
    head.addScaledVector(move, speed * dt);
    sb.update(dt, { on: true, head, dir, up, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed, move });
    if (o.check) o.check(sb, head, k);
    if (k >= hz && k % 3 === 0) {
      const r = bodyAhead(sb, head, move);
      if (r.most > worst.most) worst = r;
    }
  }
  return worst;
}

const fwdOf = (yaw: number) => new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
const rightOf = (yaw: number) => new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

describe('your body while you glide (selfbody.ts, behind.ts)', () => {
  for (const [label, speed] of [
    ['stroll', 0.8],
    ['walk', 1.45],
    ['run', 3.0],
    ['sprint', 3.75],
  ] as const) {
    for (const pitchDeg of [0, -30, -45, -60]) {
      it(`${label} (${speed} m/s) forward, looking ${pitchDeg ? `down ${-pitchDeg}°` : 'ahead'}: nothing ahead of the eyes`, () => {
        for (const avatar of [0, 3]) {
          const r = glide(avatar, { speed, move: fwdOf(0), pitch: (pitchDeg * Math.PI) / 180 });
          expect(r.most, `${AVATARS[avatar].kind}: ${r.bone}`).toBeLessThanOrEqual(LIMIT);
        }
      });
    }
  }

  it('strafing, diagonals and walking where you look while turned: nothing ahead along the way you go', () => {
    for (const avatar of [0, 3]) {
      for (const [move, speed, yaw] of [
        [rightOf(0), 1.45, 0],
        [rightOf(0).negate(), 3.0, 0],
        [fwdOf(0).add(rightOf(0)), 1.45, 0],
        [fwdOf(0).sub(rightOf(0)), 3.0, 0],
        [fwdOf(0.9), 1.45, 0.9],
      ] as const) {
        const r = glide(avatar, { speed, move, yaw, pitch: -0.5, hz: 90 });
        expect(r.most, `${AVATARS[avatar].kind} ${move.toArray()} at ${speed}: ${r.bone}`).toBeLessThanOrEqual(LIMIT);
      }
    }
  });

  it('walking backwards: the body never goes out in front of you to stay clear behind', () => {
    const r = glide(0, { speed: 1.45, move: fwdOf(0).negate() });
    expect(r.most).toBeGreaterThan(0.05); // your back is "ahead" (as it is standing)
    // ...but along your facing, nothing comes out past the eyes.
    let ahead = -Infinity;
    glide(0, { speed: 1.45, move: fwdOf(0).negate(), check: (sb, eye, k) => {
      if (k > 72 && k % 6 === 0) ahead = Math.max(ahead, bodyAhead(sb, eye, fwdOf(0)).most);
    } });
    expect(ahead).toBeLessThanOrEqual(LIMIT);
  });

  it('standing still, the body stands as it always did (the toes may show out front)', () => {
    const r = glide(0, { speed: 0, move: fwdOf(0) });
    expect(r.most).toBeGreaterThan(0.1);
  });

  it('starting and stopping, no part jumps between frames', () => {
    const scene = new THREE.Scene();
    const sb = new SelfBody(scene);
    sb.setAvatar(0);
    const hz = 72,
      dt = 1 / hz;
    const head = new THREE.Vector3(0, 1.65, 0);
    const dir = new THREE.Vector3(0, 0, -1),
      up = new THREE.Vector3(0, 1, 0);
    const move = fwdOf(0);
    let speed = 0;
    let last: THREE.Vector3[] | null = null;
    let worst = 0;
    const fig = sb.figure!;
    const parts = ['Hips', 'Chest', 'FootL', 'FootR', 'LowerLegL', 'LowerLegR'];
    for (let k = 0; k < hz * 7; k++) {
      // Stand a second, run for two, stop for two, walk for two (the player's speed eases at 5/s up, 8/s down).
      const want = k < hz ? 0 : k < hz * 3 ? 3 : k < hz * 5 ? 0 : 1.45;
      speed += (want - speed) * Math.min(1, dt * (want > speed ? 5 : 8));
      head.addScaledVector(move, speed * dt);
      sb.update(dt, { on: true, head, dir, up, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed, move });
      fig.root.updateMatrixWorld(true);
      const now = parts.map((n) => fig.bones[n]!.getWorldPosition(new THREE.Vector3()).sub(head));
      if (last) for (let i = 0; i < now.length; i++) worst = Math.max(worst, now[i].distanceTo(last[i]));
      last = now;
    }
    // A running stride moves a foot ~6 cm a frame at 72 Hz; a pop would be far more.
    expect(worst).toBeLessThan(0.08);
  });

  it('looking down, leaning in or crouching for real, your body stays your size (the knees bend instead)', () => {
    const sb = new SelfBody(new THREE.Scene());
    sb.setAvatar(0);
    const dt = 1 / 72;
    const head = new THREE.Vector3(0, 1.7, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const fig = sb.figure!;
    const pose = (y: number, secs: number, pitch = 0) => {
      const dir = new THREE.Vector3(0, Math.sin(pitch), -Math.cos(pitch));
      const u = up.clone().applyAxisAngle(new THREE.Vector3(1, 0, 0), pitch);
      for (let k = 0; k < secs * 72; k++) {
        head.y = y;
        sb.update(dt, { on: true, head, dir, up: u, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed: 0 });
      }
      fig.root.updateMatrixWorld(true);
      return { scale: fig.root.scale.x, hips: fig.bones.Hips!.getWorldPosition(new THREE.Vector3()).y };
    };
    const standing = pose(1.7, 1);
    // Bent over a table (head 30 cm down, looking down), then a real crouch (60 cm down).
    const leaning = pose(1.4, 2, -0.9);
    const crouched = pose(1.1, 2, -0.3);
    // (It used to scale with your head: 18% and 35% smaller.)
    expect(Math.abs(leaning.scale / standing.scale - 1)).toBeLessThan(0.02);
    expect(Math.abs(crouched.scale / standing.scale - 1)).toBeLessThan(0.03);
    expect(standing.hips - crouched.hips).toBeGreaterThan(0.35);
    // Up again: your size and hips as before.
    const again = pose(1.7, 1);
    expect(again.scale).toBeCloseTo(standing.scale, 2);
    expect(again.hips).toBeCloseTo(standing.hips, 2);
  });
});

describe('KeepBehind', () => {
  it('moves back at once, eases back slowly, and leaves a still body alone', () => {
    const scene = new THREE.Scene();
    const sb = new SelfBody(scene);
    sb.setAvatar(0);
    const fig = sb.figure as unknown as { root: THREE.Object3D; mesh: THREE.SkinnedMesh };
    fig.root.updateMatrixWorld(true);
    const hull = makeHull(fig.mesh);
    const root = new THREE.Group();
    const fwd = new THREE.Vector3(0, 0, 1);
    // The figure faces +z; an eye 5 cm behind its toes' tip.
    const eye = new THREE.Vector3(0, 1.6, reachAlong(hull, new THREE.Vector3(), fwd) - 0.05);
    const k = new KeepBehind();
    k.apply(hull, root, eye, fwd, fwd, 0, 1 / 72);
    expect(root.position.length()).toBe(0);
    k.apply(hull, root, eye, fwd, fwd, 1, 1 / 72);
    expect(k.held).toBeCloseTo(0.05 - MOVE_MARGIN, 3);
    expect(root.position.z).toBeCloseTo(-(0.05 - MOVE_MARGIN), 3);
    k.apply(hull, new THREE.Group(), eye, fwd, fwd, 0, 0.02);
    expect(k.held).toBeGreaterThan(0);
    expect(k.held).toBeLessThan(0.05 - MOVE_MARGIN);
  });
});
