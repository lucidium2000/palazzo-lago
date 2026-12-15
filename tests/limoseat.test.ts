import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { installFakeDom } from './helpers/fakedom';
import { mergeCharacter, type PeopleLib } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import type { Person } from '../src/client/people';
import { World } from '../src/client/world';
import { BENCH, FLOOR_Y, HEADLINER, SEATS, WHEEL, type SeatName } from '../src/client/cutscene/limo';
import { footOut, handsOnWheel, legs, seatIn } from '../src/client/cutscene/seating';
import { carPoint } from '../src/client/cutscene/shots';

/**
 * Everyone in the limo sits properly (cutscene/seating.ts), measured on the
 * real characters (the crew's and the driver's models and heights) as the
 * crowd poses them in the car: the seat of the trousers and the thighs on the
 * cushion, feet flat on the cabin floor (not through it, not floating), knees
 * bent 90–110°, hips a little past square, legs clear of the seat's front,
 * heads under the headliner, the facing benches' knees well apart and their
 * feet clear of each other, and the driver's feet short of the firewall, his
 * knees under the wheel, his hands on it.
 */

const CAST: { seat: SeatName; kind: string; height: number }[] = [
  { seat: 'Rocco', kind: 'male_suit', height: 1.76 },
  { seat: 'Dev', kind: 'male_casual_2', height: 1.8 },
  { seat: 'Mikey', kind: 'male_suit', height: 1.84 },
  { seat: 'driver', kind: 'male_suit', height: 1.8 },
  // (Your seat: the boys' sizes, for the knees across from Rocco.)
  { seat: 'you', kind: 'male_casual_2', height: 1.84 },
];
const CAR = { x: 300, z: 11.3, yaw: -Math.PI / 2 };

let lib: PeopleLib;
async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}

type Shape = {
  /** Joints (car frame). */
  hip: THREE.Vector3[];
  knee: THREE.Vector3[];
  ankle: THREE.Vector3[];
  neck: THREE.Vector3;
  wrist: THREE.Vector3[];
  /** Skinned vertices by the bone that moves them most (car frame). */
  verts: Map<string, THREE.Vector3[]>;
};
const seated = new Map<SeatName, Shape>();

/** World to the car's frame. */
function toCar(v: THREE.Vector3): THREE.Vector3 {
  const dx = v.x - CAR.x,
    dz = v.z - CAR.z;
  const c = Math.cos(CAR.yaw),
    s = Math.sin(CAR.yaw);
  return new THREE.Vector3(dx * c - dz * s, v.y, dx * s + dz * c);
}

function measure(p: Person): Shape {
  const rig = p.rig!;
  rig.root.updateMatrixWorld(true);
  const b = rig.bones;
  const wp = (n: string) => toCar(b[n].getWorldPosition(new THREE.Vector3()));
  const mesh = rig.mesh!;
  const sk = mesh.skeleton;
  sk.update();
  const names = sk.bones.map((x) => x.name.replace(/\./g, ''));
  const pos = mesh.geometry.getAttribute('position');
  const si = mesh.geometry.getAttribute('skinIndex'),
    sw = mesh.geometry.getAttribute('skinWeight');
  const verts = new Map<string, THREE.Vector3[]>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let best = 0,
      bw = -1;
    for (let k = 0; k < 4; k++)
      if (sw.getComponent(i, k) > bw) {
        bw = sw.getComponent(i, k);
        best = si.getComponent(i, k);
      }
    mesh.getVertexPosition(i, v);
    const n = names[best];
    let list = verts.get(n);
    if (!list) verts.set(n, (list = []));
    list.push(toCar(v.clone().applyMatrix4(mesh.matrixWorld)));
  }
  return {
    hip: [wp('UpperLegL'), wp('UpperLegR')],
    knee: [wp('LowerLegL'), wp('LowerLegR')],
    ankle: [wp('FootL'), wp('FootR')],
    neck: wp('Neck'),
    wrist: [wp('WristL'), wp('WristR')],
    verts,
  };
}

const of = (s: Shape, ...bones: string[]) => bones.flatMap((n) => s.verts.get(n) ?? []);
const FEET = ['FootL', 'FootR', 'PTL', 'PTR'];
const deg = (r: number) => (r * 180) / Math.PI;

beforeAll(async () => {
  installFakeDom();
  await MeshoptDecoder.ready;
  const kinds = [...new Set(CAST.map((c) => c.kind))];
  const [anims, ...g] = await Promise.all([load('anims.glb'), ...kinds.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of anims.animations) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  kinds.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  lib = { models, clips } as PeopleLib;
  // Seated in the car as the opening seats them, a second of frames (gaze and all).
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const { Crowd } = await import('../src/client/people');
  const world = new World();
  world.addWalkable(CAR.x - 20, CAR.x + 20, CAR.z - 20, CAR.z + 20);
  const crowd = new Crowd(new THREE.Scene(), { name: 'desktop', people: 30 } as never, world, lib);
  const people = CAST.map((c) => {
    const p = crowd.add('watch', { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short', height: c.height, kind: c.kind } as never, new THREE.Vector3(CAR.x, FLOOR_Y, CAR.z))!;
    const seat = SEATS[c.seat];
    p.onPose = (q) => {
      legs(q, seat, FLOOR_Y);
      if (c.seat === 'driver') handsOnWheel(q, CAR);
    };
    return p;
  });
  const eye = carPoint(CAR, SEATS.you.x, SEATS.you.eye, SEATS.you.eyeZ);
  const you = new THREE.Vector3(eye.x, 0, eye.z),
    head = new THREE.Vector3(eye.x, eye.y, eye.z);
  let t = 0;
  for (let f = 0; f < 60; f++) {
    CAST.forEach((c, i) => seatIn(people[i], CAR, SEATS[c.seat]));
    crowd.update(1 / 60, (t += 1 / 60), you, head);
  }
  CAST.forEach((c, i) => seated.set(c.seat, measure(people[i])));
}, 120000);
afterAll(() => vi.restoreAllMocks());

describe('sitting in the limo', () => {
  for (const c of CAST) {
    it(`${c.seat} (${c.kind}, ${c.height} m): on the cushion, feet flat on the floor, knees and hips bent right`, () => {
      const s = seated.get(c.seat)!;
      const seat = SEATS[c.seat];
      const f = Math.cos(seat.yaw); // which way is forward along z
      // The cushion: from its backrest to its front edge (the driver's: his seat's).
      const bench = c.seat === 'Rocco' || c.seat === 'Mikey' ? BENCH.facing : c.seat === 'driver' ? null : BENCH.rear;
      const front = bench ? bench.front : seat.z + 0.34;
      const back = bench ? bench.face : seat.z - 0.1;
      const overSeat = (v: THREE.Vector3) => Math.abs(v.x - seat.x) < 0.3 && (v.z - back) * f > 0 && (front - v.z) * f > 0;
      // The seat of the trousers and the thighs: on the cushion (within 3 cm: sunk into it, or resting on it).
      const sit = of(s, 'Hips', 'Body', 'UpperLegL', 'UpperLegR').filter(overSeat);
      expect(sit.length, 'pelvis over the cushion').toBeGreaterThan(20);
      const low = Math.min(...sit.map((v) => v.y));
      expect(Math.abs(low - seat.top), `pelvis ${low.toFixed(3)} on the cushion ${seat.top}`).toBeLessThanOrEqual(0.03);
      // Feet: flat on the floor (heel and toe), never through it.
      const feet = of(s, ...FEET);
      const fl = Math.min(...feet.map((v) => v.y));
      expect(fl, 'a foot through the floor').toBeGreaterThanOrEqual(FLOOR_Y - 0.01);
      expect(fl, 'feet on the floor').toBeLessThanOrEqual(FLOOR_Y + 0.03);
      for (const side of ['L', 'R']) {
        const one = of(s, `Foot${side}`, `PT${side}`);
        const along = one.map((v) => v.z * f);
        const lo = Math.min(...along),
          hi = Math.max(...along),
          len = hi - lo;
        const heel = Math.min(...one.filter((v) => v.z * f < lo + len * 0.3).map((v) => v.y));
        const toe = Math.min(...one.filter((v) => v.z * f > hi - len * 0.3).map((v) => v.y));
        expect(heel, `${side} heel down`).toBeLessThanOrEqual(FLOOR_Y + 0.03);
        expect(toe, `${side} toe down`).toBeLessThanOrEqual(FLOOR_Y + 0.03);
      }
      // Knees bent 90–110° (within the seat's range); hips a little past square (torso up, thighs along the seat).
      for (let i = 0; i < 2; i++) {
        const k = deg(s.hip[i].clone().sub(s.knee[i]).angleTo(s.ankle[i].clone().sub(s.knee[i])));
        expect(k, `knee ${i}`).toBeGreaterThanOrEqual(Math.max(90, seat.knee[0] - 1));
        expect(k, `knee ${i}`).toBeLessThanOrEqual(Math.min(110, seat.knee[1] + 1));
        const hip = deg(s.neck.clone().sub(s.hip[i]).angleTo(s.knee[i].clone().sub(s.hip[i])));
        expect(hip, `hip ${i}`).toBeGreaterThanOrEqual(85);
        expect(hip, `hip ${i}`).toBeLessThanOrEqual(105);
        // Knees ahead of the hips, feet ahead of the knees (or under them): no leg folded back under the seat.
        expect((s.knee[i].z - s.hip[i].z) * f, 'knee ahead').toBeGreaterThan(0.3);
        expect((s.ankle[i].z - s.knee[i].z) * f, 'foot ahead of the knee').toBeGreaterThan(-0.02);
      }
      // Shins and feet clear of the cushion's front (below its top they're out in front of it).
      if (c.seat !== 'driver') {
        const under = of(s, 'LowerLegL', 'LowerLegR', ...FEET).filter((v) => v.y < seat.top - 0.03 && Math.abs(v.x - seat.x) < 0.35);
        const into = Math.max(...under.map((v) => (front - v.z) * f));
        expect(into, 'shins into the seat').toBeLessThanOrEqual(0.02);
      }
      // Head under the headliner.
      const top = Math.max(...of(s, 'Head', 'Neck').map((v) => v.y));
      expect(top, 'head under the roof').toBeLessThan(HEADLINER - 0.01);
    });
  }

  it('the facing benches: knees at least 0.6 m apart, feet clear of each other', () => {
    for (const [a, b] of [
      ['you', 'Rocco'],
      ['Dev', 'Mikey'],
    ] as const) {
      const A = seated.get(a)!,
        B = seated.get(b)!;
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          const gap = Math.hypot(A.knee[i].x - B.knee[j].x, A.knee[i].z - B.knee[j].z);
          expect(gap, `${a}'s knee to ${b}'s`).toBeGreaterThanOrEqual(0.6);
        }
      // The legs' meshes: the nearest points of their knees, and their feet, don't meet.
      const reachA = Math.max(...of(A, 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR').filter((v) => v.y > SEATS[a].top).map((v) => v.z));
      const reachB = Math.min(...of(B, 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR').filter((v) => v.y > SEATS[b].top).map((v) => v.z));
      expect(reachB - reachA, `${a}'s knees to ${b}'s (the meshes)`).toBeGreaterThanOrEqual(0.5);
      const toeA = Math.max(...of(A, ...FEET).map((v) => v.z)),
        toeB = Math.min(...of(B, ...FEET).map((v) => v.z));
      expect(toeB - toeA, `${a}'s toes to ${b}'s`).toBeGreaterThan(0.03);
    }
    // The benches themselves: 1.6–2.0 m backrest to backrest, their cushions' fronts ~0.9 m apart.
    expect(BENCH.facing.face - BENCH.rear.face).toBeGreaterThanOrEqual(1.6);
    expect(BENCH.facing.face - BENCH.rear.face).toBeLessThanOrEqual(2.0);
    expect(BENCH.facing.front - BENCH.rear.front).toBeGreaterThan(0.8);
  });

  it('the driver: feet short of the firewall, knees under the wheel, hands on it', () => {
    const s = seated.get('driver')!;
    expect(Math.max(...of(s, ...FEET).map((v) => v.z))).toBeLessThan(2.44);
    const rimBottom = WHEEL.y - WHEEL.r * Math.cos(WHEEL.tilt) - 0.02;
    const kneeTop = Math.max(...of(s, 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR').filter((v) => Math.abs(v.z - (WHEEL.z - WHEEL.r * Math.sin(WHEEL.tilt))) < 0.08).map((v) => v.y));
    expect(kneeTop, 'knees under the wheel').toBeLessThan(rimBottom);
    const wheel = new THREE.Vector3(WHEEL.x, WHEEL.y, WHEEL.z);
    for (const w of s.wrist) expect(w.distanceTo(wheel), 'a hand at the wheel').toBeLessThan(WHEEL.r + 0.08);
  });

  it('feet go as far out as the knees need, within the seat range (footOut)', () => {
    const R = Math.PI / 180;
    // The thigh sloping 2° down, the shin down to the floor: the knee bends 90° + the shin's lean + the slope.
    const a = footOut(0.42, 0.49, 0.49, 2, [92, 108]);
    const b = Math.acos((0.49 - 0.42 * Math.sin(2 * R)) / 0.49) / R;
    expect(a.knee).toBeCloseTo(90 + b + 2, 6);
    expect(a.out).toBeCloseTo(0.42 * Math.cos(2 * R) + 0.49 * Math.sin(b * R), 6);
    // A long shin from a low seat: bent as far as the range allows, no further.
    expect(footOut(0.44, 0.52, 0.4, 2, [92, 108]).knee).toBe(108);
    // Whatever it picks, the leg closes: hip to ankle is what a knee bent that far spans.
    for (const [T, S, h] of [
      [0.42, 0.49, 0.45],
      [0.44, 0.51, 0.53],
      [0.43, 0.5, 0.48],
      [0.4, 0.47, 0.56],
    ])
      for (const knee of [[92, 108] as const, [100, 110] as const]) {
        const f = footOut(T, S, h, 2, knee);
        expect(f.knee).toBeGreaterThanOrEqual(knee[0] - 1e-9);
        expect(f.knee).toBeLessThanOrEqual(knee[1] + 1e-9);
        const d2 = f.out * f.out + h * h;
        expect(Math.acos((T * T + S * S - d2) / (2 * T * S)) / R).toBeCloseTo(f.knee, 4);
      }
  });
});
