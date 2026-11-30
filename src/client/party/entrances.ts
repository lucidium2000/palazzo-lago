import * as THREE from "three";

/**
 * Where her concert crowd comes in from (and goes back out to): two real
 * doors off the pool deck, one on each side.
 *
 *   west  a pair of glass doors in one of the casino building's arched bays,
 *         right by her stage (through a gap in the hedge, between two lit
 *         stone piers);
 *   east  a pair of glass doors in the hotel tower's facade at the deck's
 *         north-east corner (they come out of the hotel and down the east
 *         side of the deck, past the hot tub and the DJ's floor).
 *
 * Behind each is a little lit vestibule (areas/pooldoors.ts): people wait
 * round its corner, out of sight of the deck, walk up to the doors (which
 * slide open as someone comes near: party/doorway.ts), out onto the deck and
 * along fixed waypoints clear of the hedges, planters, loungers, the bar and
 * the hot tub, to the lane behind her audience (LANE_Z), then straight to
 * their place. Leaving after her set they walk the same way back in and are
 * gone. Everything here is fixed geometry and pure functions of it, so every
 * machine in a room walks the same people through the same door at the same
 * moment (audience.ts and backcrowd.ts time it all off the shared night clock).
 *
 * Pure (three.js maths only): tests/doors.test.ts.
 */

export type Side = "west" | "east";

export interface Door {
  side: Side;
  /** The middle of the opening, on the wall's face (m). */
  x: number;
  z: number;
  /** Which way is out of the building onto the deck (unit, x/z). */
  out: [number, number];
  /** The opening: width and height (m). */
  w: number;
  h: number;
}

/** The casino's east face (x 21.9) and the front of the hotel tower's stone base (its north face is at z 0). */
export const CASINO_FACE_X = 21.9;
export const HOTEL_FACE_Z = -0.35;

export const DOORS: Record<Side, Door> = {
  // (z -29: one of the casino face's painted arched bays, so the doors sit in an arch.)
  west: { side: "west", x: CASINO_FACE_X, z: -29, out: [1, 0], w: 1.5, h: 2.5 },
  // (x 55: one of the tower's window columns.)
  east: { side: "east", x: 55, z: HOTEL_FACE_Z, out: [0, -1], w: 1.5, h: 2.5 },
};

/** The vestibule behind each door (x0..x1, z0..z1): inside the building, off the deck. */
export const VESTIBULE: Record<
  Side,
  { x0: number; x1: number; z0: number; z1: number }
> = {
  west: { x0: 20.0, x1: CASINO_FACE_X, z0: -33.6, z1: -28.0 },
  east: { x0: 51.4, x1: 56.0, z0: HOTEL_FACE_Z, z1: 1.9 },
};

/** The gap in the west hedge in front of the casino door (z0..z1). */
export const HEDGE_GAP = { z0: -30.3, z1: -27.7 };

/** The lane behind her audience they all come along to their places (and leave by). */
export const LANE_Z = -29.3;

type P = [number, number];

/** Round the vestibule's corner (out of sight of the deck), up to the doors, through them. */
const INSIDE: Record<Side, P[]> = {
  west: [
    [20.95, -33.0],
    [20.95, -29.0],
  ],
  east: [
    [52.1, 0.95],
    [55.0, 0.95],
  ],
};

/** From just outside the door to the lane behind her audience, clear of everything on the deck. */
const DECK_WAY: Record<Side, P[]> = {
  west: [
    [22.7, -29.0],
    [24.6, -29.3],
    [31.5, LANE_Z],
  ],
  east: [
    [55.0, -0.9],
    [54.4, -5.0],
    [53.2, -8.5],
    [51.6, -11.5],
    [51.3, -14.85],
    [51.1, -20.0],
    [50.9, -25.3],
    [50.0, -28.6],
    [48.6, LANE_Z],
  ],
};

/** The way in for someone headed for `spot`: round the corner inside, out through the door, along the deck, to it. */
export function entrancePath(
  side: Side,
  spot: THREE.Vector2,
  lateral = 0,
): THREE.Vector2[] {
  const pts = [...INSIDE[side], ...DECK_WAY[side]].map(
    ([x, z]) => new THREE.Vector2(x, z),
  );
  const last = pts[pts.length - 1];
  // Along the lane to where their place is, unless it's back the way they came.
  const toward = side === "west" ? spot.x > last.x : spot.x < last.x;
  if (toward) pts.push(new THREE.Vector2(spot.x, LANE_Z));
  // Side by side, not in single file: everyone a little to one side of the line (not where they end up).
  if (lateral) offsetPath(pts, lateral);
  pts.push(spot.clone());
  return pts;
}

/** Shifts a polyline sideways by `d` (left of the direction of travel), corner points along their bisectors. */
function offsetPath(pts: THREE.Vector2[], d: number) {
  const src = pts.map((p) => p.clone());
  for (let i = 0; i < src.length; i++) {
    const a = src[Math.max(0, i - 1)],
      b = src[Math.min(src.length - 1, i + 1)];
    const dx = b.x - a.x,
      dz = b.y - a.y;
    const L = Math.hypot(dx, dz) || 1;
    pts[i].set(src[i].x - (dz / L) * d, src[i].y + (dx / L) * d);
  }
}

/** Which door someone with a place at `spot` uses (the nearer side of her stage, give or take `bias` m). */
export function sideFor(spot: THREE.Vector2, mid: number, bias = 0): Side {
  return spot.x < mid + bias ? "west" : "east";
}

/** A polyline's length. */
export const pathLength = (pts: THREE.Vector2[]) =>
  pts.reduce((s, p, i) => (i ? s + p.distanceTo(pts[i - 1]) : 0), 0);

/** Along a path at distance `d` (clamped): the point (into `out`), and the heading there (atan2(dx, dz)). */
export function along(
  pts: THREE.Vector2[],
  d: number,
  out: THREE.Vector2,
): number {
  let left = Math.max(0, d);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i],
      b = pts[i + 1];
    const len = a.distanceTo(b);
    if (left <= len || i + 2 === pts.length) {
      const f = len > 0 ? Math.min(1, left / len) : 1;
      out.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
      return Math.atan2(b.x - a.x, b.y - a.y);
    }
    left -= len;
  }
  out.copy(pts[pts.length - 1]);
  return 0;
}

/** Is (x, z) inside the building (behind the door's wall)? */
export function indoors(side: Side, x: number, z: number): boolean {
  return side === "west" ? x < CASINO_FACE_X : z > HOTEL_FACE_Z;
}

/** How far through the doorway (x, z) is: 0 at the door, + out on the deck, − inside (m along `out`). */
export function throughDoor(door: Door, x: number, z: number): number {
  return (x - door.x) * door.out[0] + (z - door.z) * door.out[1];
}

/** Sideways from the door's middle (m, along the wall). */
export function acrossDoor(door: Door, x: number, z: number): number {
  return (x - door.x) * -door.out[1] + (z - door.z) * door.out[0];
}

/** How far along a path someone first steps out through the door (m from its start). */
export function doorDistance(pts: THREE.Vector2[], door: Door): number {
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i],
      b = pts[i + 1];
    const ta = throughDoor(door, a.x, a.y),
      tb = throughDoor(door, b.x, b.y);
    const len = a.distanceTo(b);
    if (ta <= 0 && tb > 0) return s + (len * -ta) / (tb - ta);
    s += len;
  }
  return 0;
}

/** How open a door should be (0..1) with people at `near` distances from its middle (m). */
export function doorWant(nearest: number): number {
  // Wide open within 1.6 m (either side), shut again beyond 2.6 m.
  return THREE.MathUtils.clamp((2.6 - nearest) / 1.0, 0, 1);
}
