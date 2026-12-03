/**
 * Your own roller bag (luggage.ts), as numbers: pure, no three.js, so tests
 * can check it.
 *
 * Pulled along, it hangs off your hand by its telescoped handle and trails
 * behind on its wheels: the wheels follow the hand like a trailer follows a
 * car (always the handle's reach away, on the line back from the hand to
 * where they were), so it swings round smoothly as you turn and lags behind
 * the way you've come. It's tipped toward you just so the grip is in your
 * hand: lower your hand and it tips further, raise it past the handle's
 * length and it lifts off the floor (a step, a kerb). Let go and it stands
 * up on its wheels where it is.
 *
 * It never moves you: walls and people only push the bag (round to a free
 * spot on its circle about your hand); if there's nowhere free, it goes
 * where the handle puts it rather than tugging at your hand.
 *
 * The bag's frame and its grip: rollerbag.ts (handle side +z, the origin
 * where its wheels touch the floor).
 */
import { GRIP, type BagPose } from './rollerbag';

/** The grip's distance from the wheels' contact, and its angle off the bag's axis. */
export const GRIP_R = Math.hypot(GRIP.y, GRIP.z);
export const GRIP_PHI = Math.atan2(GRIP.z, GRIP.y);
/** The bag's footprint (m): walls, furniture and people keep it this far. */
export const BAG_R = 0.2;
/** People (their middle) keep the bag this far off. */
export const PERSON_R = 0.42;
/** Tipped back at most this far (rad); and lifted at most this high (m). */
export const MAX_TILT = 1.25;
export const MAX_LIFT = 0.45;
/** Pulled along, it swings round behind you this fast as you walk (rad per metre the hand moves). */
export const STEER = 0.7;
/** Standing back up when let go: how fast (1/s). */
export const STAND_RATE = 7;
/** The grip this far from a hand: close enough to take hold of it (m). */
export const GRAB_R = 0.16;

export type BagMode = 'held' | 'parked' | 'home';

export interface BagState extends BagPose {
  /** The wheels' height (the floor, or above it lifted). */
  y: number;
  mode: BagMode;
}

export interface P3 {
  x: number;
  y: number;
  z: number;
}

export interface BagWorld {
  /** The floor's height under (x, z). */
  floor(x: number, z: number): number;
  /** Clear of walls and furniture for a body of radius r. */
  free(x: number, z: number, r: number): boolean;
  /** People standing about (the bag keeps PERSON_R off them). */
  people?: readonly { x: number; z: number }[];
}

/** A bag standing upright at (x, z). */
export function bagAt(x: number, z: number, yaw = 0, y = 0, mode: BagMode = 'parked'): BagState {
  return { x, z, y, yaw, tilt: 0, mode };
}

/** Where its grip is (world), lifted with it. */
export function gripAt(b: BagState): P3 {
  const c = Math.cos(b.tilt),
    s = Math.sin(b.tilt);
  const fwd = GRIP.y * s + GRIP.z * c;
  return { x: b.x + Math.sin(b.yaw) * fwd, y: b.y + GRIP.y * c - GRIP.z * s, z: b.z + Math.cos(b.yaw) * fwd };
}

/** How far a point is from its grip (m). */
export function gripDistance(b: BagState, p: P3): number {
  const g = gripAt(b);
  return Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z);
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function clearOf(w: BagWorld, x: number, z: number, people: boolean): boolean {
  if (!w.free(x, z, BAG_R)) return false;
  if (people && w.people) for (const p of w.people) if ((p.x - x) ** 2 + (p.z - z) ** 2 < PERSON_R * PERSON_R) return false;
  return true;
}

/**
 * Pulled along by a hand at `hand` (world): the wheels trail the hand at the
 * handle's reach (a trailer behind it), round anything in the way, and the
 * bag tips (or lifts) so its grip is in the hand. A new state.
 */
export function pullBag(b: BagState, hand: P3, w: BagWorld, steer?: { yaw: number; moved: number }): BagState {
  // The line back from the hand to where the wheels were (straight behind, by its facing, if right under it).
  let dx = b.x - hand.x,
    dz = b.z - hand.z;
  let len = Math.hypot(dx, dz);
  if (len < 1e-4) {
    dx = -Math.sin(b.yaw);
    dz = -Math.cos(b.yaw);
    len = 1;
  }
  dx /= len;
  dz /= len;
  // Walking on, it comes round behind you (`steer`: the way you face, how far the hand went this step):
  // a turn of the line toward straight behind, STEER rad per metre, so it never stays pushed ahead or out to the side.
  if (steer && steer.moved > 0) {
    const bx = -Math.sin(steer.yaw),
      bz = -Math.cos(steer.yaw);
    const ang = Math.atan2(bx * dz - bz * dx, dx * bx + dz * bz);
    const turn = Math.sign(ang) * Math.min(Math.abs(ang), STEER * steer.moved);
    const c = Math.cos(turn),
      s = Math.sin(turn);
    [dx, dz] = [dx * c + dz * s, -dx * s + dz * c];
  }
  const floorY = w.floor(b.x, b.z);
  const h = hand.y - floorY;
  // Higher than the handle reaches standing on its wheels: it comes up off the floor.
  const top = GRIP_R * 0.985;
  const lift = clamp(h - top, 0, MAX_LIFT);
  const low = GRIP_R * Math.cos(MAX_TILT + GRIP_PHI);
  const hEff = clamp(h - lift, low, top);
  const reach = Math.sqrt(Math.max(0, GRIP_R * GRIP_R - hEff * hEff));
  // Round anything in the way: the nearest free spot on its circle about the hand (walls and people,
  // then walls only); nowhere free, where the handle puts it (the bag never tugs at you).
  let x = hand.x + dx * reach,
    z = hand.z + dz * reach;
  if (!clearOf(w, x, z, true)) {
    let found = false;
    for (const people of [true, false]) {
      for (let k = 1; k <= 8 && !found; k++) {
        for (const sgn of [1, -1]) {
          const a = sgn * k * (Math.PI / 16);
          const c = Math.cos(a),
            s = Math.sin(a);
          const rx = dx * c - dz * s,
            rz = dx * s + dz * c;
          const tx = hand.x + rx * reach,
            tz = hand.z + rz * reach;
          if (clearOf(w, tx, tz, people)) {
            x = tx;
            z = tz;
            found = true;
            break;
          }
        }
      }
      if (found || clearOf(w, x, z, false)) break;
    }
  }
  const D = Math.hypot(hand.x - x, hand.z - z);
  const yaw = D > 1e-4 ? Math.atan2(hand.x - x, hand.z - z) : b.yaw;
  const tilt = clamp(Math.atan2(D, hEff) - GRIP_PHI, 0, MAX_TILT);
  return { x, z, y: w.floor(x, z) + lift, yaw, tilt, mode: 'held' };
}

/** Let go of (or parked): it stands back up on its wheels where it is, down on the floor. */
export function standBag(b: BagState, w: Pick<BagWorld, 'floor'>, dt: number, mode: BagMode = b.mode === 'held' ? 'parked' : b.mode): BagState {
  const k = 1 - Math.exp(-STAND_RATE * dt);
  const fy = w.floor(b.x, b.z);
  const tilt = b.tilt * (1 - k);
  const y = b.y + (fy - b.y) * Math.min(1, k * 1.5);
  return { ...b, tilt: tilt < 1e-3 ? 0 : tilt, y: Math.abs(y - fy) < 1e-3 ? fy : y, mode };
}

/**
 * Without a tracked hand (on a screen, or a friend's avatar): where the hand
 * on the handle is, from where you stand and face (yaw: +z along (sin, cos)).
 * A little behind and to your right, at your hip.
 */
export function deskHand(x: number, z: number, yaw: number, floorY: number, height = 1.75): P3 {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  const side = 0.24 * (height / 1.75),
    back = 0.16;
  const h = clamp(0.5 * height, 0.75, 0.95);
  return { x: x - fx * back - fz * side, y: floorY + h, z: z - fz * back + fx * side };
}

/** Moved with you (an elevator ride, a jump to somewhere else): the same place relative to you. */
export function carryBag(b: BagState, dx: number, dz: number): BagState {
  return { ...b, x: b.x + dx, z: b.z + dz };
}

/** In Suite 3201 (areas/suite.ts SUITE: the room itself, not the lift's cab off its east wall). */
export const SUITE_ROOM = { x0: 588, x1: 600, z0: -6, z1: 6 };
export function inSuite(x: number, z: number): boolean {
  return x > SUITE_ROOM.x0 && x < SUITE_ROOM.x1 - 0.05 && z > SUITE_ROOM.z0 && z < SUITE_ROOM.z1;
}

/** Where it stays once it's up in your room: stood at the foot of the bed, by the bench. */
export const BAG_HOME = { x: 594.38, z: 2.3, yaw: Math.PI / 2 };

// --- The wire: your bag in your state (`bg`), for friends ------------------------------------

const MODES: readonly BagMode[] = ['held', 'parked', 'home'];

/** [x, z, y, yaw, tilt] × 100 and its mode (0 held, 1 parked, 2 home): a few numbers. */
export function packBag(b: BagState): number[] {
  return [Math.round(b.x * 100), Math.round(b.z * 100), Math.round(b.y * 100), Math.round(b.yaw * 100), Math.round(b.tilt * 100), MODES.indexOf(b.mode)];
}

/** A friend's `bg`, or null if it isn't one. */
export function unpackBag(a: unknown): BagState | null {
  if (!Array.isArray(a) || a.length < 6 || !a.slice(0, 6).every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const mode = MODES[a[5]];
  if (!mode) return null;
  return { x: a[0] / 100, z: a[1] / 100, y: a[2] / 100, yaw: a[3] / 100, tilt: clamp(a[4] / 100, 0, MAX_TILT), mode };
}
