import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { installFakeDom } from './helpers/fakedom';
import { assets, mergeCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { SelfBody } from '../src/client/selfbody';
import { AVATARS } from '../src/client/net/avatars';
import type { FingerPose } from '../src/client/fingers';
import type { Watch as WatchT } from '../src/client/watch';

/**
 * Your watch is worn on your forearm (watch.ts fitWatch), not on your hand:
 * bend your wrist any way (flex, extend, tilt it toward the thumb or the
 * little finger) or turn your palm, and it stays on the arm as your body
 * draws it, just behind the wrist, its strap along the forearm. Measured on
 * the real characters' skinned arms (selfbody.ts, armik.ts).
 */
async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(ab, '');
}

let Watch: typeof WatchT;
beforeAll(async () => {
  installFakeDom();
  Watch = (await import('../src/client/watch')).Watch;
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

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const OPEN: FingerPose = [0, 0, 0, 0, 0];
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;

/** A tracked left wrist (WebXR joint frame: -Z toward the fingers, -Y out of the palm). */
function wrist(p: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
  const z = fingers.clone().normalize().negate();
  const y = palm.clone().normalize().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return { p, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)) };
}
/** The hand bent at the wrist (in its own frame: about X flexes (-) or extends (+) it, about Y tilts it (+ toward the little finger, left hand palm down)). */
function bend(w: ReturnType<typeof wrist>, axis: 'x' | 'y', d: number) {
  const a = axis === 'x' ? V(1, 0, 0) : V(0, 1, 0);
  return { p: w.p, q: w.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(a, rad(d))) };
}

// Someone with their eyes at (0, 1.65, 0) looking along -Z (their left is -X); left wrist joint positions.
const FWD = V(0, 0, -1), DOWN = V(0, -1, 0), UP = V(0, 1, 0), RIGHT = V(1, 0, 0);
const ahead = wrist(V(-0.16, 1.15, -0.36), FWD, DOWN);
/** Raised across the chest to read it: fingers to the right, the back of the wrist up toward your eyes. */
const look = wrist(V(-0.03, 1.33, -0.3), V(1, 0.1, -0.25), V(0, -1, -0.45));
export const WATCH_POSES: Record<string, { w: ReturnType<typeof wrist>; looking?: boolean }> = {
  'wrist neutral (palm down)': { w: ahead },
  'flexed 60°': { w: bend(ahead, 'x', -60) },
  'extended 60°': { w: bend(ahead, 'x', 60) },
  'radial deviation 25°': { w: bend(ahead, 'y', -25) },
  'ulnar deviation 25°': { w: bend(ahead, 'y', 25) },
  'palm in (thumb up)': { w: wrist(ahead.p, FWD, RIGHT) },
  'supinated (palm up)': { w: wrist(ahead.p, FWD, UP) },
  'raised to look at the watch': { w: look, looking: true },
  'raised to look, wrist flexed 45°': { w: bend(look, 'x', -45), looking: true },
  'raised to look, wrist extended 45°': { w: bend(look, 'x', 45), looking: true },
};

const EYE = V(0, 1.65, 0);
// (The body starts out facing +Z: the poses are turned to face it, as in armik.test.ts.)
const TURN = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI);
const turned = (w: { p: THREE.Vector3; q: THREE.Quaternion }) => ({ p: w.p.clone().applyQuaternion(TURN), q: TURN.clone().multiply(w.q) });

/** The left forearm's skin as drawn (world triangles of the skin's forearm, sleeve and wrist). */
function armTriangles(sb: SelfBody): THREE.Triangle[] {
  const fig = sb.figure as unknown as { root: THREE.Object3D; mesh: THREE.SkinnedMesh };
  const m = fig.mesh;
  fig.root.updateMatrixWorld(true);
  const names = m.skeleton.bones.map((b) => b.name.replace(/\./g, ''));
  const g = m.geometry;
  const si = g.attributes.skinIndex,
    sw = g.attributes.skinWeight,
    pos = g.attributes.position;
  const ok: boolean[] = [];
  const P: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    let wm = -1,
      bi = 0;
    for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > wm) (wm = sw.getComponent(i, j)), (bi = si.getComponent(i, j));
    ok[i] = /^(LowerArmL|UpperArmL|WristL)$/.test(names[bi]);
  }
  const idx = g.index!;
  const out: THREE.Triangle[] = [];
  const at = (i: number) => (P[i] ??= m.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i)).applyMatrix4(m.matrixWorld));
  for (let f = 0; f < idx.count; f += 3) {
    const a = idx.getX(f),
      b = idx.getX(f + 1),
      c = idx.getX(f + 2);
    // (Any corner on the arm: the end of the sleeve or wrist reaches across to the folded-away hand.)
    if (ok[a] || ok[b] || ok[c]) out.push(new THREE.Triangle(at(a), at(b), at(c)));
  }
  return out;
}

interface Fit {
  /** Case back (under the dial's centre) to the nearest forearm skin (m). */
  gap: number;
  /** How far the case back is out from the skin along the face's normal (m; negative: sunk into the arm). */
  above: number;
  /** Strap's axis to the forearm's (deg). */
  angle: number;
  /** Along the forearm from the wrist joint's place on it back to the dial (m). */
  back: number;
}

function measureAt(tris: THREE.Triangle[], elbow: THREE.Vector3, end: THREE.Vector3, p: THREE.Vector3, q: THREE.Quaternion, wristP: THREE.Vector3): Fit {
  const F = end.clone().sub(elbow).normalize();
  const normal = V(0, 0, 1).applyQuaternion(q);
  const caseBack = p.clone().addScaledVector(normal, -0.004);
  let gap = Infinity;
  const c = new THREE.Vector3();
  for (const t of tris) gap = Math.min(gap, t.closestPointToPoint(caseBack, c).distanceTo(caseBack));
  // The skin's outermost surface under the dial: a ray out from the forearm's axis through the case back.
  const s = caseBack.clone().sub(elbow).dot(F);
  const A = elbow.clone().addScaledVector(F, s);
  const dir = caseBack.clone().sub(A);
  const h = dir.length();
  dir.normalize();
  const ray = new THREE.Ray(A, dir);
  let skin = 0;
  for (const t of tris) {
    const hit = ray.intersectTriangle(t.a, t.b, t.c, false, c);
    if (hit) skin = Math.max(skin, hit.distanceTo(A));
  }
  const band = V(0, 1, 0).applyQuaternion(q);
  return { gap, above: h - skin, angle: deg(Math.acos(THREE.MathUtils.clamp(Math.abs(band.dot(F)), -1, 1))), back: wristP.clone().sub(elbow).dot(F) - s };
}

/** Wears avatar `i`, holds the left hand at `w` for a second, the eyes at EYE looking at the hand. */
function wear(i: number, w0: { p: THREE.Vector3; q: THREE.Quaternion }, goals = false) {
  const w = turned(w0);
  const scene = new THREE.Scene();
  const sb = new SelfBody(scene);
  sb.setAvatar(i);
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(EYE);
  camera.lookAt(w.p);
  camera.updateMatrixWorld(true);
  const watch = new Watch({
    scene,
    camera,
    hands: { wristPose: () => ({ p: w.p.clone(), q: w.q.clone() }) } as never,
    interaction: { register() {} } as never,
    chips: () => 2000,
    friends: () => [],
    goals: goals ? () => ({ kind: 'arrival', title: 'Goals', done: 0, total: 0, sub: null, items: [], hiddenSecrets: 0, current: null }) : undefined,
    forearm: () => sb.forearm('l'),
    onTap() {},
  });
  const dt = 1 / 72;
  for (let k = 0; k < 72; k++) {
    sb.update(dt, { on: true, head: EYE, dir: V(0, 0, 1), up: V(0, 1, 0), floorY: 0, hands: { l: w.p, r: null }, poses: { l: OPEN, r: OPEN }, wrists: { l: w, r: null }, speed: 0 });
    watch.update(dt, true);
  }
  const fig = sb.figure!;
  fig.root.updateMatrixWorld(true);
  const elbow = fig.bones.LowerArmL!.getWorldPosition(new THREE.Vector3());
  const end = fig.bones.WristL!.getWorldPosition(new THREE.Vector3());
  const tris = armTriangles(sb);
  const now = measureAt(tris, elbow, end, watch.group.position, watch.group.quaternion, w.p);
  // Before: on the wrist joint's own frame (2.4 cm out of the back of the hand, 3.5 cm toward the elbow in the hand's frame).
  const bk = V(0, 1, 0).applyQuaternion(w.q),
    up = V(0, 0, 1).applyQuaternion(w.q);
  const oldP = w.p.clone().addScaledVector(bk, 0.024).addScaledVector(up, 0.035);
  const oldQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 0, -1).applyQuaternion(w.q).cross(bk).normalize(), V(0, 0, -1).applyQuaternion(w.q), bk));
  const before = measureAt(tris, elbow, end, oldP, oldQ, w.p);
  return { now, before, watch, clear: clearance(tris, elbow, end, watch) };
}

/** The outermost skin from the forearm's axis out through `p` (m), and how far `p` is out (m). */
function outFromAxis(tris: THREE.Triangle[], elbow: THREE.Vector3, F: THREE.Vector3, p: THREE.Vector3) {
  const A = elbow.clone().addScaledVector(F, p.clone().sub(elbow).dot(F));
  const dir = p.clone().sub(A);
  const r = dir.length();
  dir.normalize();
  const ray = new THREE.Ray(A, dir);
  const c = new THREE.Vector3();
  let skin = 0;
  for (const t of tris) {
    const hit = ray.intersectTriangle(t.a, t.b, t.c, false, c);
    if (hit) skin = Math.max(skin, hit.distanceTo(A));
  }
  return { r, skin };
}

/**
 * The strap all the way round and the case back all over, against the arm as drawn: how far each
 * point stands off the skin or sleeve under it (m; negative: inside the arm).
 */
function clearance(tris: THREE.Triangle[], elbow: THREE.Vector3, end: THREE.Vector3, watch: WatchT) {
  const F = end.clone().sub(elbow).normalize();
  watch.group.updateMatrixWorld(true);
  const strap: number[] = [];
  const pos = watch.band.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(watch.band.matrixWorld);
    const o = outFromAxis(tris, elbow, F, p);
    strap.push(o.r - o.skin);
  }
  const back: number[] = [];
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12) * Math.PI * 2,
      rr = k === 12 ? 0 : 0.019;
    const p = new THREE.Vector3(rr * Math.cos(a), rr * Math.sin(a), -0.004).applyMatrix4(watch.group.matrixWorld);
    const o = outFromAxis(tris, elbow, F, p);
    back.push(o.r - o.skin);
  }
  return { strapMin: Math.min(...strap), strapMax: Math.max(...strap), caseMin: Math.min(...back) };
}

describe('the watch is worn on the forearm (watch.ts fitWatch)', () => {
  for (const [name, pose] of Object.entries(WATCH_POSES))
    it(`${name}: on the forearm just behind the wrist, the strap along it`, () => {
      for (let i = 0; i < AVATARS.length; i++) {
        const { now } = wear(i, pose.w);
        const who = `${AVATARS[i].kind}`;
        // On the skin (the case back within 1.5 cm of it; before: up to 6 cm off with the wrist bent)...
        expect(now.gap, `${who} gap`).toBeLessThan(0.015);
        // ...resting on it, not sunk into the arm or floating over it.
        expect(now.above, `${who} above the skin`).toBeGreaterThan(-0.004);
        // (Up to a little more where a flared cuff lifts one edge of the case.)
        expect(now.above, `${who} above the skin`).toBeLessThan(0.014);
        // Lined up with the forearm (before: as far off as the wrist was bent, 60°).
        expect(now.angle, `${who} strap angle`).toBeLessThan(10);
        // Just behind the wrist, as worn.
        expect(now.back, `${who} behind the wrist`).toBeGreaterThan(0.015);
        expect(now.back, `${who} behind the wrist`).toBeLessThan(0.06);
      }
    });

  it('fitted to every body: the strap round the arm and the case back all over clear it, never into it, never floating off', () => {
    for (let i = 0; i < AVATARS.length; i++)
      for (const [name, pose] of Object.entries(WATCH_POSES)) {
        const { clear } = wear(i, pose.w);
        const who = `${AVATARS[i].kind} ${name}`;
        // The strap: on the skin or sleeve all the way round (before: an ellipse, cutting up to 1.5 cm into some arms).
        expect(clear.strapMin, `${who} strap into the arm`).toBeGreaterThan(-0.001);
        // (At most an edge riding over the end of a flared cuff.)
        expect(clear.strapMax, `${who} strap off the arm`).toBeLessThan(0.016);
        // The case back: nowhere into the arm.
        expect(clear.caseMin, `${who} case into the arm`).toBeGreaterThan(-0.001);
      }
  });

  it('raise your wrist to read it and it wakes (the goals card beside it), wrist bent or not; held out ahead it sleeps', () => {
    for (const [name, pose] of Object.entries(WATCH_POSES)) {
      const { watch } = wear(0, pose.w, true);
      if (pose.looking) {
        expect(watch.lookedAt, name).toBe(true);
        expect(watch.goalsShown, name).toBe(true);
        // The card hangs off the dial (it moves with the watch).
        expect(watch.card.getWorldPosition(new THREE.Vector3()).distanceTo(watch.group.position), name).toBeLessThan(0.15);
      } else if (name.startsWith('supinated')) expect(watch.lookedAt, name).toBe(false);
    }
  });

  it("no body to wear it on: still on the forearm's line (guessed from your head), not turned by the bend at the wrist", async () => {
    const { fitWatch } = await import('../src/client/watch');
    const head = { p: EYE.clone(), q: new THREE.Quaternion() };
    for (const base of [ahead, look]) {
      const a = fitWatch(base, null, head);
      for (const [axis, d] of [['x', -60], ['x', 60], ['y', -25], ['y', 25]] as const) {
        const b = fitWatch(bend(base, axis, d), null, head);
        // Same line along the arm, same place (the bend at the wrist doesn't move it)...
        expect(deg(a.along.angleTo(b.along))).toBeLessThan(1);
        expect(a.p.distanceTo(b.p)).toBeLessThan(0.015);
        // ...the face still out of the back of the wrist (a tilt toward the thumb or little finger turns it a little, at most).
        expect(deg(a.back.angleTo(b.back))).toBeLessThan(26);
      }
      // A turn of the palm turns it with the hand.
      const turned = fitWatch({ p: base.p, q: base.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), rad(90))) }, null, head);
      expect(deg(a.back.angleTo(turned.back))).toBeGreaterThan(60);
    }
  });

  it('report (before/after numbers)', () => {
    const f = (x: number) => (x * 100).toFixed(1).padStart(5);
    const lines: string[] = [];
    for (let i = 0; i < AVATARS.length; i++)
      for (const [name, pose] of Object.entries(WATCH_POSES)) {
        const { now, before, clear } = wear(i, pose.w);
        lines.push(`${AVATARS[i].kind.padEnd(14)} ${name.padEnd(36)} before gap ${f(before.gap)} cm above ${f(before.above)} cm angle ${before.angle.toFixed(0).padStart(3)}° | after gap ${f(now.gap)} cm above ${f(now.above)} cm angle ${now.angle.toFixed(0).padStart(3)}° back ${f(now.back)} cm strap ${f(clear.strapMin)}..${f(clear.strapMax)} cm case ${f(clear.caseMin)} cm`);
      }
    // (WATCH_REPORT=1 npx vitest run tests/watchfit.test.ts --silent=false: the table.)
    if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.WATCH_REPORT) console.log(lines.join('\n'));
    expect(lines.length).toBeGreaterThan(0);
  });
});
