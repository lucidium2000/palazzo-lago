import { BLVD, CURB_LANE, THRU_LANE, linePath, poseAt, type Path } from '../areas/entranceplan';

/**
 * The limo's ride in the opening (pure numbers: no three.js, tested in
 * tests/cutscene.test.ts): west along the Strip in the boulevard's near lane
 * (the one the hotel's own traffic turns in from, free of the street's
 * through traffic), a long, gentle S off the boulevard down the ramp into the
 * porte-cochère, and along the through lane to a stop beside the valet stand.
 *
 * Built for a seated rider in VR (comfort first):
 *  - one constant speed all the way (no speeding up, no slowing for the
 *    turn), then a single soft stop (a cosine ease: no jolt at either end);
 *  - the S is wide (its tightest radius about 20 m) and eases in and out,
 *    so the car's yaw, the only way the view ever turns, stays under 10° a
 *    second and changes smoothly (no step in the turn rate anywhere);
 *  - the car never pitches or rolls (the ground's flat: y is fixed);
 *  - it's short: about a minute at a walking-to-jogging pace (2–3.6 m/s).
 *
 * The speed is chosen so the car comes to rest exactly when the script wants
 * it there (the stop beat: script.ts), from wherever along the route that
 * means starting (the start is out on the boulevard, faded in from black).
 */

/** Where it stops: the through lane, beside the valet stand (the arrival spots are on the sidewalk across the curb lane). */
export const STOP = { x: 301.5, z: THRU_LANE };
/** The route's furthest start, east on the Strip (still the entrance's part of the world: x < 500). */
const FAR_EAST = 495;

/** The ramp's S: from the Strip's near lane (east end) to the through lane (west end), over this run of x. */
export const S_CURVE = { east: 375, west: 333, from: BLVD.west[0], to: THRU_LANE };

/**
 * The route as points every half metre: the Strip's near westbound lane, the
 * ramp's S (z = from − A·(u − sin 2πu / 2π), u running 0..1 east to west: its
 * slope and its curvature both come to zero at either end, so the turn eases
 * in and out with no step in the yaw rate), the through lane to the stop.
 */
export function routePoints(): [number, number][] {
  const pts: [number, number][] = [];
  const { east, west, from, to } = S_CURVE;
  for (let x = FAR_EAST; x > east; x -= 0.5) pts.push([x, from]);
  const n = Math.round((east - west) / 0.25);
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    pts.push([east - (east - west) * u, from - (from - to) * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI))]);
  }
  for (let x = west - 0.5; x > STOP.x; x -= 0.5) pts.push([x, to]);
  pts.push([STOP.x, to]);
  return pts;
}

/** Cruising speed limits (m/s): a crawl in Strip traffic at most a jog. */
export const SPEED = { min: 2.0, max: 3.6, nominal: 2.8 };
/** The stop: a cosine ease from cruising to rest over this long (s). */
export const BRAKE_S = 6;
/** The heading is read across this much path either side (m): a smooth turn, never a step. */
const HEADING_SPAN = 4;
/** Ride height of the car's floor pan above the road (the cabin floor: limo.ts). */
export const CAR_Y = 0;

export interface CarPose {
  x: number;
  z: number;
  /** Heading (the person convention: atan2(dx, dz); −π/2 is west). */
  yaw: number;
  /** Speed now (m/s). */
  v: number;
}

let cached: Path | null = null;
/** The route (one shared, densely sampled path). */
export function routePath(): Path {
  return (cached ??= linePath(routePoints()));
}

/** The pose at a distance along the route, its heading smoothed across HEADING_SPAN. */
export function routePose(s: number, v = 0): CarPose {
  const p = routePath();
  const c = poseAt(p, s);
  const a = poseAt(p, s - HEADING_SPAN),
    b = poseAt(p, s + HEADING_SPAN);
  const dx = b.x - a.x,
    dz = b.z - a.z;
  return { x: c.x, z: c.z, yaw: Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : c.yaw, v };
}

/** The ride: from `start` metres along the route at `speed`, coming to rest at the route's end after `duration` s. */
export interface Ride {
  start: number;
  speed: number;
  duration: number;
  /** When the braking begins (s from the start). */
  brakeAt: number;
}

/**
 * The ride that arrives (comes to rest) `t` seconds after it begins: the
 * nominal speed if the route is long enough, else faster (up to SPEED.max);
 * a long wait means slower (down to SPEED.min) and, past that, an early
 * arrival (it waits at the curb with its engine running).
 */
export function planRide(t: number): Ride {
  const L = routePath().length;
  const brakeD = (v: number) => (v * BRAKE_S) / 2;
  const span = (v: number) => (L - brakeD(v)) / v + BRAKE_S;
  let speed = SPEED.nominal;
  // Too long a wait for the route at the nominal speed: slower (the whole route).
  if (span(speed) < t) {
    let lo = SPEED.min,
      hi = SPEED.nominal;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (span(m) < t) hi = m;
      else lo = m;
    }
    speed = lo;
  }
  const cruise = Math.max(0, t - BRAKE_S);
  let start = Math.max(0, L - brakeD(speed) - cruise * speed);
  // Too short (a skip-length test, or shorter takes): never faster than the cap; it simply starts closer.
  if (speed > SPEED.max) speed = SPEED.max;
  const duration = Math.max(BRAKE_S, (L - start - brakeD(speed)) / speed + BRAKE_S);
  start = Math.max(0, L - brakeD(speed) - (duration - BRAKE_S) * speed);
  return { start, speed, duration, brakeAt: duration - BRAKE_S };
}

/** Distance along the route and speed `t` s into a ride. */
export function rideAt(r: Ride, t: number): { s: number; v: number } {
  const L = routePath().length;
  if (t <= r.brakeAt) return { s: r.start + Math.max(0, t) * r.speed, v: r.speed };
  const tau = Math.min(BRAKE_S, t - r.brakeAt);
  const k = tau / BRAKE_S;
  // v = speed · (1 + cos πk) / 2, integrated.
  const s = r.start + r.brakeAt * r.speed + r.speed * (tau / 2 + (BRAKE_S / (2 * Math.PI)) * Math.sin(Math.PI * k));
  return { s: Math.min(L, s), v: (r.speed * (1 + Math.cos(Math.PI * k))) / 2 };
}

/** The car's pose `t` s into a ride. */
export function carAt(r: Ride, t: number): CarPose {
  const { s, v } = rideAt(r, t);
  return routePose(s, v);
}

/** The worst of the ride for a seated rider (tests; tuning): peak yaw rate (°/s), yaw acceleration (°/s²), and acceleration (m/s²). */
export function rideComfort(r: Ride, step = 1 / 30): { yawRate: number; yawAccel: number; accel: number } {
  let prevYaw: number | null = null,
    prevRate: number | null = null,
    prevV: number | null = null;
  let yawRate = 0,
    yawAccel = 0,
    accel = 0;
  for (let t = 0; t <= r.duration + 1e-9; t += step) {
    const p = carAt(r, t);
    if (prevYaw !== null) {
      let d = p.yaw - prevYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const rate = (d / step) * (180 / Math.PI);
      yawRate = Math.max(yawRate, Math.abs(rate));
      if (prevRate !== null) yawAccel = Math.max(yawAccel, Math.abs(rate - prevRate) / step);
      prevRate = rate;
    }
    if (prevV !== null) accel = Math.max(accel, Math.abs(p.v - prevV) / step);
    prevYaw = p.yaw;
    prevV = p.v;
  }
  return { yawRate, yawAccel, accel };
}

/** (The curb lane, for the record: the parked taxis and the valet's car; the limo stops in the through lane beside them.) */
export const CURB_LANE_Z = CURB_LANE;
