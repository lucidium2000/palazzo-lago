/**
 * Your crew and the elevators (pure, no three.js: tested). The boys don't
 * follow you around the resort; they come up in a lift only if they're with
 * you when you take it: step into a car with them close by (BOARD_M) and they
 * walk in after you, stand at the back of the cab, and ride. Whoever isn't in
 * the cab when it leaves stays on that floor. Leave the cab without riding and
 * they walk back out to where they were.
 *
 * And nobody else comes up to your room: guests and staff standing in a car
 * ride along to any public floor, never to Room 3201 (PRIVATE).
 */

import { DEPTH, HALF, type LandingId } from './areas/liftlogic';

export interface XZ {
  x: number;
  z: number;
}

/** A car as the crew sees it: its door line, and how open its doors are (0..1). */
export interface CabRef extends XZ {
  open: number;
}

/** Floors only you (and whoever rides up with you) reach: no guest or staff ever rides there. */
export const PRIVATE: readonly LandingId[] = ['suite'];

/** Do NPC passengers (guests, staff) standing in a cab ride along to `dest`? */
export const npcsRideTo = (dest: LandingId) => !PRIVATE.includes(dest);

/** A buddy this close to the car's doors when you're in it comes with you (m). */
export const BOARD_M = 8;
/** How fast they walk in (a brisk step: they've seen you in there). */
export const BOARD_SPEED = 1.9;
/** The doors of a car leaving with you wait at most this long for a buddy still walking in (s). */
export const HOLD_FOR_CREW_SECS = 4;

/** Feet inside a car's cab (as liftlogic.insideCab: past the door line). */
export function inCab(car: XZ, p: XZ): boolean {
  return p.x > car.x + 0.15 && p.x < car.x + DEPTH && Math.abs(p.z - car.z) < HALF;
}

/** Where buddy `i` stands in the cab (at the back and the sides, clear of you by the panel). */
export function cabSlot(car: XZ, i: number): XZ {
  const SLOTS: [number, number][] = [
    [1.75, -0.5],
    [1.75, 0.5],
    [1.2, -0.6],
    [1.25, 0.15],
  ];
  const [dx, dz] = SLOTS[i % SLOTS.length];
  return { x: car.x + dx, z: car.z + dz };
}

/** The spot just outside the car's doors (everyone goes in and out through it, not through the walls). */
export const doorFront = (car: XZ): XZ => ({ x: car.x - 0.7, z: car.z });

/** Close enough to the car (you're in it) to come along? */
export const withYou = (car: XZ, p: XZ) => Math.hypot(p.x - doorFront(car).x, p.z - doorFront(car).z) < BOARD_M || inCab(car, p);

/**
 * The next point to walk to, from `p`, to end up at `goal`, through the doors
 * of `car` (in or out). Null: the doors are shut in the way (wait at the
 * front, or in the cab).
 */
export function waypoint(car: CabRef, p: XZ, goal: XZ): XZ | null {
  const pIn = inCab(car, p) || (p.x > car.x - 0.35 && Math.abs(p.z - car.z) < 0.6);
  const gIn = inCab(car, goal);
  if (pIn === gIn) return goal;
  const front = doorFront(car);
  if (!pIn) {
    // On the landing, not yet lined up in front of the doorway: to the front first.
    const lined = p.x >= front.x - 0.15 && Math.abs(p.z - car.z) < 0.35;
    if (!lined) return front;
    // Through the doorway: only while the doors are open.
    return car.open < 0.6 ? null : goal;
  }
  // Coming out: the doors must be open; straight out to the front, then on to where they were.
  if (p.x > car.x - 0.05 && car.open < 0.6) return null;
  if (p.x > car.x - 0.3) return { x: front.x - 0.1, z: car.z };
  return goal;
}

/** Steps `p` toward `to` at `speed` (in place). Returns the distance still to go. */
export function stepToward(p: XZ, to: XZ, speed: number, dt: number): number {
  const dx = to.x - p.x,
    dz = to.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const s = Math.min(d, speed * dt);
  p.x += (dx / d) * s;
  p.z += (dz / d) * s;
  return d - s;
}

/** How close a guest walking to or from a lift comes to a player (m): never through you. */
export const SPACE = 0.55;

/**
 * Like stepToward, but giving `others` (players) room: a step that would bring
 * `p` inside SPACE of someone it's getting closer to slides around them instead,
 * or waits if there's no way round. Returns the distance still to go.
 */
export function stepAround(p: XZ, to: XZ, speed: number, dt: number, others: readonly XZ[]): number {
  const dx = to.x - p.x,
    dz = to.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const s = Math.min(d, speed * dt);
  const ok = (x: number, z: number) => others.every((o) => Math.hypot(x - o.x, z - o.z) >= SPACE || Math.hypot(x - o.x, z - o.z) >= Math.hypot(p.x - o.x, p.z - o.z));
  const ux = dx / d,
    uz = dz / d;
  // Swerve to the side away from whoever's nearest ahead (steady, so they don't dither), wider and wider.
  let side = 1;
  let near = Infinity;
  for (const o of others) {
    const ox = o.x - p.x,
      oz = o.z - p.z;
    const od = Math.hypot(ox, oz);
    if (od < near && ux * ox + uz * oz > 0) {
      near = od;
      side = ux * oz - uz * ox > 0 ? -1 : 1;
    }
  }
  for (const a of [0, 0.5 * side, 1 * side, 1.5 * side, 1.9 * side, -0.5 * side, -1 * side, -1.5 * side]) {
    const c = Math.cos(a),
      si = Math.sin(a);
    const vx = ux * c - uz * si,
      vz = ux * si + uz * c;
    const nx = p.x + vx * s,
      nz = p.z + vz * s;
    if (ok(nx, nz)) {
      p.x = nx;
      p.z = nz;
      return Math.hypot(to.x - p.x, to.z - p.z);
    }
  }
  return d; // Boxed in: wait for them to move.
}

/** Which of `people` ride a car that leaves from `car` (standing in its cab). */
export function ridersOf<T extends XZ>(car: XZ, people: readonly T[]): T[] {
  return people.filter((p) => inCab(car, p));
}

/**
 * Who shouldn't be on a private floor when you arrive: everyone `inArea`
 * except people driven by a player (friends, and the crews that rode up with
 * them, as their own machines place them) and `keep` (your crew who rode up
 * with you). Nobody else gets there (guests never ride up to your room), so
 * this is a safety net: whoever it finds is sent back downstairs.
 */
export function strangersIn<T extends { pos: XZ; driven: boolean }>(people: readonly T[], inArea: (p: XZ) => boolean, keep: readonly T[]): T[] {
  return people.filter((p) => !p.driven && !keep.includes(p) && inArea(p.pos));
}
