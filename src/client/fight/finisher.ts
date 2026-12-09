/**
 * The uppercut finisher: an uppercut that knocks someone out (their health to
 * zero) sends them flying back about five feet in slow motion, lifted a little
 * off their feet, landing on their back in the knockout pose, to the owner's
 * recorded knockout hit (audio.ts 'uppercutKO').
 *
 * The flight is the opponent's only: never your camera, your view or your own
 * hands (VR comfort). It runs on real time with its own slow-motion easing (so
 * every machine plays it the same length), and each step goes through the
 * world's collision (World.move), so nobody flies through a wall or into the
 * furniture: they stop against it.
 *
 * On the wire, a knockout event (`fgk`) carries `u: 1` and the direction they
 * flew (`fx`, `fz`, horizontal unit) so everyone in the room plays it.
 */

/** How far they fly (m): about five feet. */
export const FLIGHT_M = 1.5;
/** How long the flight takes (real seconds): slow motion. */
export const FLIGHT_S = 1.4;
/** How high off their feet at the top of it (m). */
export const FLIGHT_LIFT = 0.22;
/** The part of the flight they're in the air (then a short skid on their back). */
const AIR = 0.72;
/** How long the people's clock runs slow for it (fight mode's slow-motion beat). */
export const FINISH_SLOW_S = 1.6;
/** Collision radius for the flight (as knock(): a fighter's). */
export const FLIGHT_R = 0.22;

/** Was this blow an uppercut that finished them (it knocked them out, and it wasn't blocked)? */
export function isUppercutFinish(blow: { uppercut?: boolean; slap?: boolean; blocked?: boolean }, result: { ko: boolean; blocked?: boolean }): boolean {
  return !!blow.uppercut && !blow.slap && !blow.blocked && !result.blocked && result.ko;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * A flight's shape: how long (real s), how high at the top (m) and starting
 * from how high (`h0`), the part of it in the air, how far through the
 * knockdown clip it starts and ends (`fall0`, `fall1`), and how much the body
 * arches back with its limbs flung out mid-air (`arch`: 0 none; the final
 * uppercut's launch, final.ts).
 */
export interface FlightShape {
  dur: number;
  lift: number;
  air: number;
  h0: number;
  fall0: number;
  fall1: number;
  arch: number;
}

/** The uppercut finisher's flight. */
export const FINISHER_SHAPE: FlightShape = { dur: FLIGHT_S, lift: FLIGHT_LIFT, air: AIR, h0: 0, fall0: 0.15, fall1: 0.95, arch: 0 };

/** Where they are `u` (0..1) through a flight of this shape (see flightAt); `arch` 0..1, how arched back mid-air. */
export function arcAt(u: number, sh: FlightShape): { s: number; h: number; fall: number; arch: number } {
  u = clamp01(u);
  const s = 1 - (1 - u) * (1 - u) * (1 - u * 0.35);
  const a = u / sh.air;
  const h = u < sh.air ? sh.h0 * (1 - a) + sh.lift * Math.sin(Math.PI * a) : 0;
  // Arched back fast off the punch, held through the air, let go as they land.
  const arch = sh.arch <= 0 ? 0 : sh.arch * Math.min(1, u / 0.08) * (u < sh.air ? 1 : Math.max(0, 1 - (u - sh.air) / (1 - sh.air)));
  return { s: clamp01(s), h, fall: sh.fall0 + (sh.fall1 - sh.fall0) * u, arch };
}

/**
 * Where they are `u` (0..1) through the flight: `s` the fraction of the
 * distance covered (eased: a launch that slows into the landing), `h` the
 * height off the floor (m), `fall` how far through the knockdown clip (0..1).
 */
export function flightAt(u: number): { s: number; h: number; fall: number } {
  const f = arcAt(u, FINISHER_SHAPE);
  return { s: f.s, h: f.h, fall: f.fall };
}

/** Something that moves a body from (x, z) by (dx, dz), stopping it at walls (World.move). */
export type MoveFn = (x: number, z: number, dx: number, dz: number, r: number, seats: boolean) => [number, number];

/** One flight in progress. `dx, dz`: the way they go (unit, horizontal; away from whoever hit them). */
export class Flight {
  t = 0;
  /** Metres covered so far (after walls). */
  went = 0;
  private sWas = 0;
  constructor(
    readonly dx: number,
    readonly dz: number,
    readonly baseY: number,
    readonly dist = FLIGHT_M,
    readonly shape: FlightShape = FINISHER_SHAPE,
  ) {}

  get u() {
    return clamp01(this.t / this.shape.dur);
  }

  get done() {
    return this.t >= this.shape.dur;
  }

  /** Where it is now (without moving anyone). */
  get at() {
    return arcAt(this.u, this.shape);
  }

  /**
   * Advance by `dt` real seconds: moves `pos` (x, z through `move`, y lifted
   * off `baseY`). Returns where it is in the flight.
   */
  step(dt: number, pos: { x: number; y: number; z: number }, move: MoveFn) {
    this.t = Math.min(this.shape.dur, this.t + Math.max(0, dt));
    const f = arcAt(this.u, this.shape);
    const ds = (f.s - this.sWas) * this.dist;
    this.sWas = f.s;
    if (ds > 0) {
      const [nx, nz] = move(pos.x, pos.z, this.dx * ds, this.dz * ds, FLIGHT_R, true);
      this.went += Math.hypot(nx - pos.x, nz - pos.z);
      pos.x = nx;
      pos.z = nz;
    }
    pos.y = this.baseY + f.h;
    return f;
  }
}

/** The direction away from the attacker (horizontal unit), from attacker and victim positions; the punch's way if they're on top of each other. */
export function awayFrom(ax: number, az: number, vx: number, vz: number, px = 0, pz = 0): { x: number; z: number } {
  let x = vx - ax,
    z = vz - az;
  let l = Math.hypot(x, z);
  if (l < 0.05) {
    x = px;
    z = pz;
    l = Math.hypot(x, z);
  }
  if (l < 1e-6) return { x: 0, z: 1 };
  return { x: x / l, z: z / l };
}

/** The knockout event's finisher fields. */
export function finisherWire(dir: { x: number; z: number }) {
  return { u: 1, fx: Math.round(dir.x * 1000) / 1000, fz: Math.round(dir.z * 1000) / 1000 };
}

/** Reads a knockout event's finisher (null: an ordinary knockout). */
export function readFinisher(d: Record<string, unknown>): { x: number; z: number } | null {
  if (d.u !== 1 && d.u !== true) return null;
  const x = Number(d.fx),
    z = Number(d.fz);
  const l = Math.hypot(x, z);
  if (!Number.isFinite(l) || l < 1e-3) return null;
  return { x: x / l, z: z / l };
}
