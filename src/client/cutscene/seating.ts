import * as THREE from 'three';
import { reach } from '../net/embody';
import type { Person } from '../people';
import { footToShin } from '../sitpose';
import { FLOOR_Y, WHEEL, type Seat } from './limo';

const DEG = Math.PI / 180;
import { carPoint } from './shots';

/**
 * Sitting in the limo: everyone's pelvis on the cushion, thighs along it
 * (sloping 2° down to the knee: the hip a little past square), shins down
 * to feet flat on the cabin floor, the knees bent however far that takes
 * with this body's thigh and shin (kept within the seat's range: 92–108° on
 * the benches; the driver's 100–110°, his feet out at the pedals). The
 * crowd (people.ts) lowers a seated body's hips to `seatY` and runs its own
 * leg IK for stools (feet ~6 cm over the floor, knees wherever the shin
 * lands); `legs` replaces that in the car, from the body's own thigh and
 * shin lengths, so it fits every model and height (the foot goes as far
 * forward as the knee angle puts it). Upper-body gestures, gaze and head
 * turns are left as the crowd posed them.
 */

export const SIT = {
  /** Hip joints this far over the cushion (× the body's scale): the seat of the trousers on it, the thighs resting along it. */
  hipOver: 0.086,
  /** The hip joints are this far ahead of where a body stands (× scale). */
  hipAhead: 0.028,
  /** The foot bone is this far over the sole (× scale). */
  sole: 0.032,
  /** Feet this much wider apart than the hips (each side). */
  spread: 0.025,
} as const;

/** A body's size against the clips' skeleton (people.ts poseRig). */
export const bodyScale = (p: Person) => p.look.height / ((p.look.kind ?? '').startsWith('female') ? 1.72 : 1.82);

/** The car's pose (route.ts CarPose will do). */
export interface CarAt {
  x: number;
  z: number;
  yaw: number;
}

/** Sits `p` in a seat of the car (it's on the road: y 0): hips over the seat's spot, on its cushion, facing its way. */
export function seatIn(p: Person, car: CarAt, s: Seat) {
  const sc = bodyScale(p);
  const a = SIT.hipAhead * sc;
  const w = carPoint(car, s.x - Math.sin(s.yaw) * a, FLOOR_Y, s.z - Math.cos(s.yaw) * a);
  p.pos.set(w.x, FLOOR_Y, w.z);
  p.yaw = p.homeYaw = car.yaw + s.yaw;
  p.seated = true;
  p.keepSeat = true;
  p.placed = true;
  // (The crowd's seatY is a height in the world: the hip joints end up there.)
  p.seatY = s.top + SIT.hipOver * sc;
  p.moving = 0;
  p.away = false;
}

const _hip = new THREE.Vector3(),
  _knee = new THREE.Vector3(),
  _ank = new THREE.Vector3(),
  _t = new THREE.Vector3(),
  _pole = new THREE.Vector3();

/**
 * Where a foot goes (the ankle's distance out ahead of the hip, on its plane
 * `h` below the hip joint), for a thigh `T` and shin `S`: the thigh sloping
 * `pitch`° down (more if the seat's high for them), the shin down from the knee to the floor; if that bends the
 * knee outside [min, max]°, bent to the nearer instead (the thigh tilts).
 * Returns the distance and the knee's bend (degrees).
 */
export function footOut(T: number, S: number, h: number, pitch0: number, knee: readonly [number, number]): { out: number; knee: number } {
  // (A seat high for these legs: the thighs slope down a little more, enough for a shin all but upright to reach.)
  const need = Math.asin(THREE.MathUtils.clamp((h - S * Math.cos(4 * DEG)) / T, -1, 1)) / DEG;
  const pitch = Math.max(pitch0, Math.min(15, need));
  const drop = h - T * Math.sin(pitch * DEG);
  // (Too short to reach the floor that way: as straight as the range lets the knee go.)
  let want = knee[1];
  if (drop > 0 && drop <= S) {
    const b = Math.acos(drop / S) / DEG;
    const k = 90 + b + pitch;
    if (k >= knee[0] && k <= knee[1]) return { out: T * Math.cos(pitch * DEG) + S * Math.sin(b * DEG), knee: k };
    // Out of range: the nearer end of it, the thigh tilting to suit (law of cosines: hip to ankle).
    want = k < knee[0] ? knee[0] : knee[1];
  }
  const d2 = T * T + S * S - 2 * T * S * Math.cos(want * DEG);
  return { out: Math.sqrt(Math.max(0.0025, d2 - h * h)), knee: want };
}

/**
 * The legs of someone sitting (call after their pose, root placed and world
 * matrices current: Person.onPose): for each leg, the foot flat on the floor
 * at `floorY` straight ahead of the hip, as far out as the seat's thigh slope
 * and knee range put it (footOut) with this body's thigh and shin.
 */
export function legs(p: Person, seat: Pick<Seat, 'pitch' | 'knee'>, floorY: number) {
  const rig = p.rig;
  if (!rig) return;
  const b = rig.bones as Record<string, THREE.Object3D | undefined>;
  const sc = bodyScale(p);
  const fx = Math.sin(p.yaw),
    fz = Math.cos(p.yaw);
  const lx = Math.cos(p.yaw),
    lz = -Math.sin(p.yaw);
  for (const [s, dir] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const upper = b[`UpperLeg${s}`],
      lower = b[`LowerLeg${s}`],
      foot = b[`Foot${s}`];
    if (!upper || !lower || !foot) continue;
    if (!footToShin(lower, foot)) foot.position.copy((foot.userData.restPos ??= foot.position.clone()) as THREE.Vector3);
    foot.updateMatrixWorld(true);
    upper.getWorldPosition(_hip);
    lower.getWorldPosition(_knee);
    foot.getWorldPosition(_ank);
    const T = _hip.distanceTo(_knee),
      S = _knee.distanceTo(_ank);
    const ankleY = floorY + SIT.sole * sc;
    const h = _hip.y - ankleY;
    const { out } = footOut(T, S, h, seat.pitch, seat.knee);
    _t.set(_hip.x + fx * out + lx * dir * SIT.spread, ankleY, _hip.z + fz * out + lz * dir * SIT.spread);
    // Knees forward and up, a touch apart.
    _pole.set(_hip.x + fx + lx * dir * 0.12, _hip.y + 0.35, _hip.z + fz + lz * dir * 0.12);
    const end = reach(upper, lower, foot, _t, _pole, 1);
    if (end && foot.parent && foot.parent !== lower) {
      foot.parent.updateWorldMatrix(true, false);
      foot.position.copy(foot.parent.worldToLocal(end));
      foot.updateMatrixWorld(true);
    }
  }
}

/** The driver's hands on the wheel at ten to two (the right one free while he raises it: a wave). */
export function handsOnWheel(p: Person, car: CarAt) {
  const rig = p.rig;
  if (!rig) return;
  const b = rig.bones as Record<string, THREE.Object3D | undefined>;
  const up = { y: Math.cos(WHEEL.tilt), z: Math.sin(WHEEL.tilt) };
  for (const [s, dir] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    if (s === 'R' && p.waveT > 0) continue;
    const upper = b[`UpperArm${s}`],
      lower = b[`LowerArm${s}`],
      hand = b[`Wrist${s}`];
    if (!upper || !lower || !hand) continue;
    const gx = WHEEL.x + dir * WHEEL.r * 0.87,
      gy = WHEEL.y + WHEEL.r * 0.5 * up.y,
      gz = WHEEL.z + WHEEL.r * 0.5 * up.z - 0.03;
    const g = carPoint(car, gx, gy, gz);
    _t.set(g.x, g.y, g.z);
    // Elbows down and out.
    const sh = upper.getWorldPosition(_hip);
    const o = carPoint(car, dir * 0.3, 0, -0.1);
    _pole.set(sh.x + (o.x - car.x), sh.y - 0.45, sh.z + (o.z - car.z));
    reach(upper, lower, hand, _t, _pole, 1);
  }
}
