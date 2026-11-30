import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { World } from '../src/client/world';
import { deskLieView, GetUpIntent, GETUP_AFTER, LIE_DWELL, LIE_FLAT, LieTrigger, lieSpot, lieWire, readLie, SUITE_BED, vrLieDrop } from '../src/client/bed';

/**
 * Lying down on the suite's bed: on a screen the camera lies back on the
 * pillow looking at the ceiling; in VR the rig (never your head) is turned
 * and lowered so your eyes are at the pillow, behind a fade; walking gets you
 * up beside the bed. Your own body and your avatar on friends' machines lie
 * flat on the mattress.
 */

type Handler = (e: { code: string; target: unknown; preventDefault(): void }) => void;
const listeners: Record<string, Handler[]> = {};
const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener ??= (type: string, fn: Handler) => (listeners[type] ??= []).push(fn);
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
g.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
const key = (type: 'keydown' | 'keyup', code: string) => (listeners[type] ?? []).forEach((fn) => fn({ code, target: null, preventDefault() {} }));

const DT = 1 / 60;

describe('bed.ts: where you lie and how you get up', () => {
  it('lies you on the pillow nearest where you got on, hips down the bed, getting up on that side', () => {
    const left = lieSpot(SUITE_BED, { x: 592.65, z: 3.25 });
    const right = lieSpot(SUITE_BED, { x: 593.75, z: 4.3 });
    expect(left.head).toEqual(SUITE_BED.pillows[0].head);
    expect(right.head).toEqual(SUITE_BED.pillows[1].head);
    // Feet toward the foot of the bed (-z, away from the headboard).
    expect(left.hips.z).toBeLessThan(left.head.z);
    expect(left.eyeY).toBeGreaterThan(SUITE_BED.pillowTop);
    expect(left.out.x).toBeLessThan(592.1); // beside the bed, off the mattress
    expect(right.out.x).toBeGreaterThan(594.3);
  });

  it('on a screen the camera looks up at the ceiling, the foot of the bed at the bottom of the view', () => {
    const s = lieSpot(SUITE_BED, { x: 592.6, z: 4 });
    const v = deskLieView(s);
    const cam = new THREE.PerspectiveCamera();
    cam.rotation.set(v.pitch, v.yaw, 0, 'YXZ');
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(dir.y).toBeGreaterThan(0.9);
    expect(dir.z).toBeLessThan(0); // tipped a little down the bed
    expect(up.z).toBeGreaterThan(0.9); // the top of the view is toward the headboard
    expect(v.eye).toBeCloseTo(s.eyeY);
  });

  it('VR: the world comes up to put your eyes at the pillow, standing or sitting up', () => {
    const s = lieSpot(SUITE_BED, { x: 592.6, z: 4 });
    expect(1.65 - vrLieDrop(1.65, s)).toBeCloseTo(s.eyeY);
    expect(1.1 - vrLieDrop(1.1, s)).toBeCloseTo(s.eyeY);
  });

  it('the wire: [heading, mattress top], anything malformed is not lying', () => {
    const s = lieSpot(SUITE_BED, { x: 592.6, z: 4 });
    expect(readLie(lieWire(s))).toEqual({ yaw: Math.round(Math.PI * 100) / 100, top: 0.61 });
    for (const bad of [undefined, null, 3, [1], ['a', 1], [1, 9], [1, -1]]) expect(readLie(bad)).toBeNull();
  });

  it('getting up takes letting go of the walk you lay down with, then a push, and not at once', () => {
    const gi = new GetUpIntent();
    expect(gi.update(DT, true)).toBe(false); // still holding W from walking onto the bed
    expect(gi.update(1, true)).toBe(false);
    expect(gi.update(DT, false)).toBe(false);
    expect(gi.update(DT, true)).toBe(true);
    gi.reset();
    expect(gi.update(DT, false)).toBe(false);
    expect(gi.update(GETUP_AFTER / 2, true)).toBe(false);
  });

  it('lies you down once you stop on the bed (walking across it does not)', () => {
    const t = new LieTrigger();
    let got = null;
    for (let i = 0; i < 60; i++) got ??= t.update(DT, { lying: false, onBed: { x: 592.65, z: 3.25 }, speed: 1.2 });
    expect(got).toBeNull();
    for (let i = 0; i < Math.ceil(LIE_DWELL / DT) + 2; i++) got ??= t.update(DT, { lying: false, onBed: { x: 592.65, z: 3.25 }, speed: 0 });
    expect(got?.head).toEqual(SUITE_BED.pillows[0].head);
    expect(t.update(1, { lying: true, onBed: { x: 592.65, z: 3.25 }, speed: 0 })).toBeNull();
  });
});

// --- The real player ------------------------------------------------------------

const { Player } = await import('../src/client/player');
const { registerSuite } = await import('../src/client/areas/suite');

function make(vr: boolean) {
  const w = new World();
  registerSuite(w);
  const cam = new THREE.PerspectiveCamera();
  const renderer = { xr: { isPresenting: vr, addEventListener() {} }, domElement: {} } as unknown as THREE.WebGLRenderer;
  const p = new Player(cam, renderer, w);
  if (vr) cam.position.set(0, 1.62, 0);
  const pads = [
    { handedness: 'left', gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })) } },
    { handedness: 'right', gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })) } },
  ];
  const ia = { gamepads: () => pads } as never;
  const trigger = new LieTrigger();
  const events: (string | null)[] = [];
  p.onLie = (s) => events.push(s ? 'lie' : 'up');
  const run = (secs: number) => {
    for (let t = 0; t < secs; t += DT) {
      p.update(DT, ia);
      const st = p.stool;
      const spot = trigger.update(DT, { lying: !!p.lying, onBed: st && st.kind === 'bed' ? st : null, speed: p.speed });
      if (spot) p.lieDown(spot);
    }
  };
  const head = () => {
    p.rig.updateMatrixWorld(true);
    return cam.getWorldPosition(new THREE.Vector3());
  };
  const look = () => new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  // Standing on the bed's near-left seat.
  p.place({ id: 'bed', label: '', position: new THREE.Vector3(592.65, 0, 3.25), yaw: Math.PI / 2, pitch: 0, eye: 1.65 });
  return { p, cam, pads, run, head, look, events };
}

describe('Player: lying down on the bed and getting up', () => {
  it('on a screen: walk onto the bed, the view lies back on the pillow looking at the ceiling; walk, and you stand beside the bed', () => {
    const r = make(false);
    r.run(2);
    expect(r.p.lying).not.toBeNull();
    expect(r.events).toEqual(['lie']);
    const h = r.head();
    const s = r.p.lying!;
    expect(h.x).toBeCloseTo(s.head.x, 2);
    expect(h.z).toBeCloseTo(s.head.z, 2);
    expect(h.y).toBeCloseTo(s.eyeY, 2);
    expect(r.look().y).toBeGreaterThan(0.9);
    // Nothing walks you off it by itself.
    r.run(2);
    expect(r.p.lying).not.toBeNull();
    // W: up, beside the bed (after a short fade), standing, facing away from it.
    key('keydown', 'KeyW');
    r.run(0.1);
    key('keyup', 'KeyW');
    r.run(1);
    expect(r.p.lying).toBeNull();
    expect(r.events).toEqual(['lie', 'up']);
    const up = r.head();
    expect(up.x).toBeLessThan(592.1);
    expect(up.y).toBeCloseTo(1.65, 1);
    expect(Math.abs(r.look().y)).toBeLessThan(0.1);
    expect(r.look().x).toBeLessThan(-0.5); // facing away from the bed (west)
    // Off the bed: you don't lie straight back down.
    r.run(2);
    expect(r.p.lying).toBeNull();
  });

  it('in VR: behind a fade the rig puts your eyes at the pillow, facing down the bed; your head is never rotated; the stick gets you up', () => {
    const r = make(true);
    const camQ = r.cam.quaternion.clone();
    r.run(2);
    expect(r.p.lying).not.toBeNull();
    const s = r.p.lying!;
    const h = r.head();
    expect(h.x).toBeCloseTo(s.head.x, 2);
    expect(h.z).toBeCloseTo(s.head.z, 2);
    expect(h.y).toBeCloseTo(s.eyeY, 2);
    // Looking down the bed toward your feet (-z), level: the rig turned, not your head.
    expect(r.look().z).toBeLessThan(-0.99);
    expect(r.cam.quaternion.angleTo(camQ)).toBeLessThan(1e-9);
    expect(r.cam.position.y).toBeCloseTo(1.62);
    // Lean on the headset: the view moves with you (nothing pins your head).
    r.cam.position.x += 0.1;
    expect(r.head().distanceTo(h)).toBeGreaterThan(0.09);
    r.cam.position.x -= 0.1;
    // Push the stick: up, beside the bed, standing at your real height.
    r.pads[0].gamepad.axes[3] = -0.9;
    r.run(0.2);
    r.pads[0].gamepad.axes[3] = 0;
    r.run(1);
    expect(r.p.lying).toBeNull();
    const up = r.head();
    expect(up.x).toBeCloseTo(s.out.x, 1);
    expect(up.z).toBeCloseTo(s.out.z, 1);
    expect(up.y).toBeCloseTo(1.62, 2);
    expect(r.p.seatDrop).toBe(0);
  });

  it('selecting the bed lies you down and selecting it again gets you up (hand tracking: no stick needed)', () => {
    const r = make(true);
    r.p.place({ id: 'by', label: '', position: new THREE.Vector3(591.4, 0, 3.5), yaw: -Math.PI / 2, pitch: 0, eye: 1.65 });
    r.p.lieDown(lieSpot(SUITE_BED, { x: 593.5, z: 3.8 }));
    r.run(0.8);
    expect(r.p.lying?.head).toEqual(SUITE_BED.pillows[1].head);
    r.p.getUp();
    r.run(0.8);
    expect(r.p.lying).toBeNull();
    expect(r.head().x).toBeGreaterThan(594.3);
  });

  it('jumping somewhere else (the menu) while lying: you are just standing there', () => {
    const r = make(false);
    r.run(2);
    expect(r.p.lying).not.toBeNull();
    r.p.place({ id: 'away', label: '', position: new THREE.Vector3(596, 0, 0), yaw: 0, pitch: 0, eye: 1.65 });
    expect(r.p.lying).toBeNull();
    r.run(0.5);
    expect(r.head().y).toBeCloseTo(1.65, 1);
  });
});

// --- The bodies: yours and your avatar on a friend's machine --------------------

async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(ab, '');
}

describe('lying bodies', () => {
  beforeAll(async () => {
    const { assets, mergeCharacter } = await import('../src/client/assets');
    const { peopleMaterial } = await import('../src/client/peopleshade');
    await MeshoptDecoder.ready;
    const [anims, model] = await Promise.all([load('anims.glb'), load('male_suit.glb')]);
    const clips = new Map<string, THREE.AnimationClip>();
    for (const c of anims.animations) clips.set(c.name, c);
    assets.people = { models: new Map([['male_suit', mergeCharacter(model.scene, peopleMaterial())]]), clips };
  }, 120000);

  const s = lieSpot(SUITE_BED, { x: 592.6, z: 4 });
  const at = (b: THREE.Object3D | undefined) => b!.getWorldPosition(new THREE.Vector3());
  /** Flat on the back along the bed: head at the pillow end, feet at the foot, everything near mattress height. */
  function expectFlat(bones: Record<string, THREE.Object3D | undefined>) {
    const hips = at(bones.UpperLegL).add(at(bones.UpperLegR)).multiplyScalar(0.5);
    const neck = at(bones.Neck);
    const feet = at(bones.FootL).add(at(bones.FootR)).multiplyScalar(0.5);
    expect(hips.distanceTo(new THREE.Vector3(s.hips.x, s.hipY, s.hips.z))).toBeLessThan(0.15);
    // Head toward the headboard (+z), feet toward the foot (-z), all of it lying (not standing).
    expect(neck.z - hips.z).toBeGreaterThan(0.4);
    expect(hips.z - feet.z).toBeGreaterThan(0.6);
    for (const p of [hips, neck, feet]) {
      expect(p.y).toBeGreaterThan(SUITE_BED.top - 0.05);
      expect(p.y).toBeLessThan(SUITE_BED.top + 0.4);
    }
    // On the bed, not beside it.
    for (const p of [hips, neck, feet]) expect(Math.abs(p.x - s.head.x)).toBeLessThan(0.35);
  }

  it('your own body (VR) lies flat on the mattress, head at the pillow, under your eyes', async () => {
    const { SelfBody } = await import('../src/client/selfbody');
    const { OPEN } = await import('../src/client/fingers');
    const sb = new SelfBody(new THREE.Scene());
    sb.setAvatar(0);
    const head = new THREE.Vector3(s.head.x, s.eyeY, s.head.z);
    const dir = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 30; i++)
      sb.update(DT, { on: true, head, dir, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed: 0, eyeY: 1.65, lie: { hips: new THREE.Vector3(s.hips.x, s.hipY, s.hips.z), yaw: s.yaw, top: s.top } });
    const fig = sb.figure!;
    fig.root.updateMatrixWorld(true);
    expectFlat(fig.bones);
    expect(at(fig.bones.Neck).distanceTo(head)).toBeLessThan(0.45);
    // And standing again afterwards: upright.
    for (let i = 0; i < 30; i++) sb.update(DT, { on: true, head: new THREE.Vector3(591.5, 1.65, 3.55), dir, floorY: 0, hands: { l: null, r: null }, poses: { l: OPEN, r: OPEN }, speed: 0 });
    fig.root.updateMatrixWorld(true);
    expect(at(fig.bones.Neck).y - at(fig.bones.FootL).y).toBeGreaterThan(1.1);
  });

  it("your avatar on a friend's machine lies the same (session ly, people.ts recline)", async () => {
    const { Crowd, Person } = await import('../src/client/people');
    const { assets, spawnCharacter } = await import('../src/client/assets');
    const rig = spawnCharacter(assets.people!, 'male_suit');
    rig.root.rotation.order = 'YXZ';
    const p = new Person('buddy', { dress: false, main: 0x222222, second: 0xeeeeee, skin: 0xc08860, hair: 0x201810, hairStyle: 'short', height: 1.82, kind: 'male_suit' });
    p.rig = rig;
    // As net/session.ts sets a friend lying (their state: x, z = hips, ly = [heading, top]).
    const ly = readLie(lieWire(s))!;
    p.pos.set(s.hips.x, 0, s.hips.z);
    p.seated = true;
    p.lie = LIE_FLAT;
    p.yaw = ly.yaw;
    p.seatY = ly.top + 0.1;
    rig.root.position.copy(p.pos);
    rig.root.rotation.y = p.yaw;
    rig.root.position.y = p.seatY;
    rig.mixer.update(0.1);
    (Crowd.prototype as unknown as { recline(this: unknown, p: unknown): void }).recline.call({ hipV: [new THREE.Vector3(), new THREE.Vector3()] }, p);
    rig.root.updateMatrixWorld(true);
    expectFlat(rig.bones);
  });
});
