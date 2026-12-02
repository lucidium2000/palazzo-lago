import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { installFakeDom } from './helpers/fakedom';
import { mergeCharacter, spawnCharacter, type PeopleLib } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { clipFor } from '../src/client/retarget';
import { World } from '../src/client/world';

/**
 * Feet stay on the legs (retarget.ts, clipbase.ts): the clips were made on the
 * men's skeleton, and played as they were on a woman's (longer legs, higher
 * hips) every shin ended 8 cm under the floor and 12 cm from its foot (the
 * foot bone hangs off the root, placed by the clip): her ankles stretched and
 * squashed every step. And anyone who had sat down (or crouched, or danced)
 * walked off with their feet pinned at the standing spot under the hips, the
 * legs swinging away from them: ankles stretched up to 80 cm.
 *
 * Measured from the real characters and clips: for every model and every
 * clip that walks, runs or steps, through whole cycles, the thigh and the shin
 * (knee to foot) keep their length, the foot stays at the end of its shin and
 * nobody's foot goes through the floor.
 */

const KINDS = ['male_suit', 'female_casual', 'male_beach', 'female_formal', 'male_casual_2', 'female_suit'];
/** The clips that move the feet over the floor (fight footwork: fight.glb). */
const GAITS = ['Idle', 'Idle_Neutral', 'Walk', 'Run', 'Box_GuardLegs', 'Box_ShuffleLegs', 'Box_SideLegs'];
let lib: PeopleLib;
async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}
beforeAll(async () => {
  installFakeDom();
  await MeshoptDecoder.ready;
  const [anims, fight, ...g] = await Promise.all([load('anims.glb'), load('fight.glb'), ...KINDS.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of [...anims.animations, ...fight.animations]) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  KINDS.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  lib = { models, clips } as PeopleLib;
}, 120000);

type Rig = ReturnType<typeof spawnCharacter>;
const SIDES = ['L', 'R'] as const;

/** A rig's leg measures from its skin's bind pose: thigh, shin (knee to foot) and the ankle in the shin's frame. */
function legsOf(rig: Rig) {
  const sk = rig.mesh!.skeleton;
  const bind = (n: string) => new THREE.Matrix4().copy(sk.boneInverses[sk.bones.findIndex((b) => b.name === n)]).invert();
  const at = (n: string) => new THREE.Vector3().setFromMatrixPosition(bind(n));
  return Object.fromEntries(
    SIDES.map((s) => [
      s,
      {
        thigh: at(`UpperLeg${s}`).distanceTo(at(`LowerLeg${s}`)),
        shin: at(`LowerLeg${s}`).distanceTo(at(`Foot${s}`)),
        ankle: at(`Foot${s}`).applyMatrix4(bind(`LowerLeg${s}`).invert()),
      },
    ]),
  ) as Record<(typeof SIDES)[number], { thigh: number; shin: number; ankle: THREE.Vector3 }>;
}

const wp = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

/** Worst stretch of each leg part over the clip's whole cycle (fractions of the rest lengths; gap and depth in metres). */
function measure(rig: Rig, clip: THREE.AnimationClip) {
  const L = legsOf(rig);
  for (const a of Object.values(rig.actions)) a.stop();
  const act = rig.mixer.clipAction(clipFor(rig.root, clip));
  act.reset().play();
  let thigh = 0,
    shin = 0,
    gap = 0,
    below = 0,
    footScale = 0;
  const N = 120;
  for (let f = 0; f <= N; f++) {
    rig.mixer.setTime((clip.duration * f) / N);
    rig.root.updateMatrixWorld(true);
    for (const s of SIDES) {
      const b = rig.bones;
      const hip = wp(b[`UpperLeg${s}`]),
        knee = wp(b[`LowerLeg${s}`]),
        foot = wp(b[`Foot${s}`]);
      const end = b[`LowerLeg${s}`].localToWorld(L[s].ankle.clone());
      thigh = Math.max(thigh, Math.abs(hip.distanceTo(knee) / L[s].thigh - 1));
      shin = Math.max(shin, Math.abs(knee.distanceTo(foot) / L[s].shin - 1));
      gap = Math.max(gap, end.distanceTo(foot));
      below = Math.max(below, -Math.min(foot.y, end.y));
      footScale = Math.max(footScale, Math.abs(b[`Foot${s}`].getWorldScale(new THREE.Vector3()).x - 1));
    }
  }
  act.stop();
  return { thigh, shin, gap, below, footScale, leg: L.L.thigh + L.L.shin };
}

describe("feet stay on the legs, every character's, every gait", () => {
  it('the men (the skeleton the clips were made on) play the clips untouched', () => {
    for (const k of ['male_suit', 'male_beach', 'male_casual_2']) {
      const rig = spawnCharacter(lib, k);
      for (const n of GAITS) expect(clipFor(rig.root, lib.clips.get(n)!), `${k} ${n}`).toBe(lib.clips.get(n));
    }
  });

  // How far the clips stretch the leg on their own skeleton (the run, as made, by a centimetre at most).
  const own = new Map<string, ReturnType<typeof measure>>();
  for (const kind of KINDS)
    for (const n of GAITS)
      it(`${kind}: ${n}`, () => {
        const rig = spawnCharacter(lib, kind);
        const m = measure(rig, lib.clips.get(n)!);
        if (kind === 'male_suit') own.set(n, m);
        const base = own.get(n);
        // Thigh and shin (knee to foot): constant within 2% (or the clip's own, as made, if more).
        expect(m.thigh, 'thigh').toBeLessThan(0.02);
        expect(m.shin, 'shin to foot').toBeLessThan(Math.max(0.02, (base?.shin ?? 0) + 0.005));
        // The foot at the end of its shin, within 2% of the leg; never through the floor; never scaled.
        expect(m.gap / m.leg, 'ankle gap').toBeLessThan(0.02);
        expect(m.below, 'under the floor').toBeLessThan(0.002);
        expect(m.footScale, 'foot scale').toBeLessThan(1e-4);
      });
});

describe('walking off after sitting down', () => {
  afterEach(() => vi.restoreAllMocks());
  for (const far of [false, true])
    it(`the feet go with the legs, every character (${far ? 'far off: posed every third frame' : 'close by'})`, async () => {
      const { Crowd } = await import('../src/client/people');
      // (Wanderers on their way, no dawdling.)
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      for (const kind of KINDS) {
        const world = new World();
        world.addWalkable(-100, 100, -100, 100);
        const crowd = new Crowd(new THREE.Scene(), { name: 'desktop', people: 30 } as never, world, lib);
        crowd.setGraph([0, 6, 12, 18, 24, 30, 36, 42].map((x) => [x, 0]));
        const p = crowd.add('wander', { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short', height: 1.75, kind } as never, new THREE.Vector3(0, 0, 0))!;
        const you = far ? new THREE.Vector3(-16, 0, 2) : new THREE.Vector3(5, 0, 3);
        const head = you.clone().setY(1.65);
        let t = 0;
        // Sat at a table a while (the IK puts the feet on the floor in front of the seat)...
        p.seated = true;
        p.seatY = 0.48;
        for (let f = 0; f < 40; f++) crowd.update(1 / 60, (t += 1 / 60), you, head);
        const rig = p.rig!;
        const L = legsOf(rig);
        rig.root.updateMatrixWorld(true);
        // ...the feet on the ends of the shins there too (the IK measured the shin to the standing spot)...
        for (const s of SIDES) {
          const end = rig.bones[`LowerLeg${s}`].localToWorld(L[s].ankle.clone());
          expect(end.distanceTo(wp(rig.bones[`Foot${s}`])) / rig.root.scale.x, `${kind} seated: foot off the end of the shin`).toBeLessThan(0.01);
        }
        // ...and hip joints at the same height over the seat whoever sits (her hips are higher standing).
        const hipY = (wp(rig.bones.UpperLegL).y + wp(rig.bones.UpperLegR).y) / 2;
        expect(hipY - p.seatY, `${kind} hips over the seat`).toBeGreaterThan(-0.08);
        expect(hipY - p.seatY, `${kind} hips over the seat`).toBeLessThan(0.0);
        // Up and off at a walk, then a run.
        p.seated = false;
        for (const speed of [1.1, 2.6]) {
          p.speed = speed;
          // (Wanderers stop now and then at a corner: only the frames on the move count, a few seconds of them.)
          let gap = 0,
            low = 1,
            walked = 0;
          for (let f = 0; f < 1200 && walked < 150; f++) {
            crowd.update(1 / 60, (t += 1 / 60), you, head);
            if (p.moving < speed * 0.8) continue;
            walked++;
            rig.root.updateMatrixWorld(true);
            for (const s of SIDES) {
              const end = rig.bones[`LowerLeg${s}`].localToWorld(L[s].ankle.clone());
              const foot = wp(rig.bones[`Foot${s}`]);
              gap = Math.max(gap, end.distanceTo(foot) / rig.root.scale.x);
              low = Math.min(low, foot.y);
            }
          }
          expect(walked, `${kind} on the move at ${speed} m/s`).toBe(150);
          expect(gap, `${kind} at ${speed} m/s: foot off the end of the shin`).toBeLessThan(0.01);
          // (The ankle bone sits 2 cm up at rest: through the floor would be below 0.)
          expect(low, `${kind} at ${speed} m/s: ankle through the floor`).toBeGreaterThan(0);
        }
      }
    }, 60000);
});
