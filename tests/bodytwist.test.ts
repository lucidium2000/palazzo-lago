import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { installFakeDom } from './helpers/fakedom';
import { mergeCharacter, type PeopleLib } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { World } from '../src/client/world';
import { limitTwist, restoreClipPose, saveClipPose, TWIST_MAX } from '../src/client/clipbase';
import type { Person } from '../src/client/people';

/**
 * Bodies stay natural (people.ts poseRig, clipbase.ts): posed from the real
 * characters and clips, nobody's hips, spine or neck may wander off the pose
 * the clips give them, however long they play, dance or sway, near you or
 * far (posed every few frames), and a dancer posed every other frame mustn't
 * flicker between its dance and its plain heading.
 *
 * The bug: the idle clips hold the Abdomen, Torso and Neck still, and three's
 * mixer only writes a bone when its value changes, so the band's sway, nods
 * and breathing (and a drunk friend's sway) went on top of last frame's, a
 * random walk: 100-180° off within a minute, necks and waists wrung round.
 */

const KINDS = ['male_suit', 'female_casual', 'male_beach', 'female_formal', 'male_casual_2', 'female_suit'];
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
  const [anims, ...g] = await Promise.all([load('anims.glb'), ...KINDS.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of anims.animations) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  KINDS.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  lib = { models, clips } as PeopleLib;
}, 120000);

const TRUNK = ['Abdomen', 'Torso', 'Chest', 'Neck'];
const look = (k: number) => ({ dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short', height: 1.8, kind: KINDS[k % KINDS.length] }) as never;

/** The stage: her band (playing), three dancers in front, a friend who's had a few, a seated guest looking at you. */
async function stage(youAt: (STAGE: { x0: number; z1: number }) => THREE.Vector3) {
  const { Crowd } = await import('../src/client/people');
  const { Band } = await import('../src/client/party/band');
  const { Dancer } = await import('../src/client/party/dance');
  const { beatAt } = await import('../src/client/party/beat');
  const { BAND, STAGE } = await import('../src/client/areas/pool');
  const scene = new THREE.Scene();
  const world = new World();
  world.addWalkable(-200, 200, -200, 200);
  const crowd = new Crowd(scene, { name: 'desktop', people: 30 } as never, world, lib);
  const clock = { t: 0 };
  const band = BAND.map((b, k) => {
    const p = crowd.add('watch', look(k), new THREE.Vector3(b.x, STAGE.y + b.riser, b.z), b.yaw, { reserved: true })!;
    p.performer = 'band';
    return p;
  });
  const B = new Band(scene, band);
  const dancers = [0, 1, 2].map((k) => {
    const p = crowd.add('watch', look(k + 3), new THREE.Vector3(STAGE.x0 + 2 + k * 0.9, 0, STAGE.z1 + 4), 0)!;
    const d = new Dancer(k * 3.3 + 0.4);
    // (A spinner among them: dancers 0..2 get different favourite moves.)
    if (k === 0) d.style.moves = ['spin'];
    p.onPose = (q) => {
      const b = beatAt(clock.t);
      d.pose(q.rig!, { beat: b, dt: 1 / 60, amount: 1, move: d.moveFor(b), arms: true, scale: q.rig!.root.scale.x });
    };
    return p;
  });
  const drunk = crowd.add('watch', look(1), new THREE.Vector3(STAGE.x0 + 1, 0, STAGE.z1 + 2.5), 0.4)!;
  drunk.sway = 1;
  const seated = crowd.add('watch', look(2), new THREE.Vector3(STAGE.x0 + 3.5, 0, STAGE.z1 + 2.2), Math.PI)!;
  seated.seated = true;
  seated.seatY = 0.48;
  const you = youAt(STAGE);
  const run = (frames: number, each?: (f: number) => void) => {
    for (let f = 0; f < frames; f++) {
      clock.t += 1 / 60;
      B.update(1 / 60, beatAt(clock.t), true);
      seated.attendUntil = clock.t + 1;
      crowd.update(1 / 60, clock.t, you, you.clone().setY(1.65));
      each?.(f);
    }
  };
  return { crowd, band, dancers, drunk, seated, run, all: [...band, ...dancers, drunk, seated] };
}

/** How far (rad) each trunk bone of `p` is from where it was in `ref`. */
function drift(p: Person, ref: Map<string, THREE.Quaternion>) {
  let most = 0,
    which = '';
  for (const n of TRUNK) {
    const b = p.rig!.bones[n];
    const r = ref.get(n);
    if (!b || !r) continue;
    const a = b.quaternion.angleTo(r);
    if (a > most) [most, which] = [a, n];
  }
  return { most, which };
}
const snap = (p: Person) => new Map(TRUNK.flatMap((n) => (p.rig!.bones[n] ? [[n, p.rig!.bones[n].quaternion.clone()] as const] : [])));

describe('bodies stay natural (no twist piling up frame on frame)', () => {
  for (const [name, at] of [
    ['near the stage', (S: { x0: number; z1: number }) => new THREE.Vector3(S.x0 + 3, 0, S.z1 + 2)],
    ['across the deck (posed every few frames)', (S: { x0: number; z1: number }) => new THREE.Vector3(S.x0 + 3, 0, S.z1 + 14)],
  ] as const) {
    it(`the band, the dancers, a swaying friend and a seated guest, a minute and a half ${name}`, async () => {
      const s = await stage(at);
      s.run(30);
      const ref = s.all.map(snap);
      let worst = 0,
        who = '';
      s.run(60 * 90, (f) => {
        if (f % 30) return;
        s.all.forEach((p, i) => {
          const d = drift(p, ref[i]);
          if (d.most > worst) [worst, who] = [d.most, `${i} ${d.which}`];
        });
      });
      // The procedural layers sway, nod and lean a few degrees about the clips' pose; the bug wandered 100-180°.
      expect(worst, who).toBeLessThan(THREE.MathUtils.degToRad(25));
    }, 60000);
  }

  it("a dancer posed every other frame keeps its dance's turn between poses (no flicker back to its heading)", async () => {
    const s = await stage((S) => new THREE.Vector3(S.x0 + 3, 0, S.z1 + 14));
    const spinner = s.dancers[0];
    const hips = spinner.rig!.bones.Hips;
    const q = new THREE.Quaternion(),
      prev = new THREE.Quaternion();
    let most = 0;
    s.run(60, () => hips.getWorldQuaternion(prev));
    s.run(60 * 30, () => {
      hips.getWorldQuaternion(q);
      most = Math.max(most, q.angleTo(prev));
      prev.copy(q);
    });
    // A full turn in a bar and a half, posed every 2nd-3rd frame: a few tens of degrees a pose at most (was ~180°).
    expect(most).toBeLessThan(THREE.MathUtils.degToRad(45));
  }, 60000);
});

describe('clipbase', () => {
  /** A bone the clip holds perfectly still (as the idle clips hold the spine). */
  function heldStill() {
    const root = new THREE.Object3D();
    const bone = new THREE.Bone();
    bone.name = 'Torso';
    root.add(bone);
    const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0));
    const clip = new THREE.AnimationClip('Idle', 1, [new THREE.QuaternionKeyframeTrack('Torso.quaternion', [0, 1], [...rest.toArray(), ...rest.toArray()])]);
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(clip).play();
    return { root, bone, mixer, rest };
  }

  it("three's mixer leaves a still bone alone: a turn on top piles up without restoring the clip pose", () => {
    const { bone, mixer, rest } = heldStill();
    for (let f = 0; f < 120; f++) {
      mixer.update(1 / 60);
      bone.rotateY(0.02);
    }
    expect(bone.quaternion.angleTo(rest)).toBeGreaterThan(2);
  });

  it('restoring it first, each frame turns from the clip pose', () => {
    const { root, bone, mixer, rest } = heldStill();
    for (let f = 0; f < 120; f++) {
      restoreClipPose(root);
      mixer.update(1 / 60);
      saveClipPose(root);
      bone.rotateY(0.02);
    }
    expect(bone.quaternion.angleTo(rest)).toBeCloseTo(0.02, 5);
  });

  it('limitTwist keeps a bone within its natural reach of the clip pose', () => {
    const { root, bone, mixer, rest } = heldStill();
    restoreClipPose(root);
    mixer.update(1 / 60);
    saveClipPose(root);
    bone.rotateY(2.5);
    expect(limitTwist(root)).toBe(1);
    expect(bone.quaternion.angleTo(rest)).toBeCloseTo(TWIST_MAX.Torso, 5);
    // Within reach: left alone.
    bone.quaternion.copy(rest).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2));
    expect(limitTwist(root)).toBe(0);
  });
});
