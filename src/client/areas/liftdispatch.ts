/**
 * How the elevators take requests, like real ones (pure: no three.js, tested):
 *
 *  - Each landing has call buttons on the wall beside every car, up and down
 *    (only up at the lobby, only down at the top). A press lights its button;
 *    it goes dark when that car's doors open there going that way (or going
 *    nowhere yet).
 *  - Inside, every floor someone asked for is lit on the panel (yours and
 *    anyone else's) and goes dark when the car gets there.
 *  - The car serves its floors in travel order: on in the way it's going to
 *    the nearest one, and only then back the other way (the collective
 *    control every hotel lift has).
 *  - After a floor is pressed the doors stay open a moment (DWELL_SECS) so
 *    whoever is following can step in, and wait while anyone is in the
 *    doorway.
 *
 * Also here: where a guest stands to call a car, to wait, to press a floor
 * and to ride (npcride.ts walks them through it), and the extra state a
 * friend who walks in late needs (lit buttons, floors asked for, who rides).
 */

import { canSend, DEPTH, HALF, isLanding, LANDINGS, PANEL, PANEL_ROWS, panelRowY, type LandingId, type PanelRow } from './liftlogic';

export type Dir = 'up' | 'down';

/** The lit call buttons beside a car. */
export interface Hall {
  up: boolean;
  down: boolean;
}

/** Seconds the doors stay open after a floor is pressed (someone following you can still get in). */
export const DWELL_SECS = 2.5;
/** At a stop on the way: the doors stay open this long for whoever gets out (and in). */
export const STOP_DWELL_SECS = 3.5;
/** Pressed with the doors already shut (alone in the car): it goes almost at once. */
export const SHUT_DWELL_SECS = 0.5;
/** The doors never wait longer than this for someone dawdling in the doorway (s). */
export const MAX_HOLD_SECS = 10;

const floor = (l: LandingId) => LANDINGS[l].floor;

/** The floors on the panel (the tower's top and bottom are the last of them). */
const PANEL_FLOORS = PANEL_ROWS.filter((r) => r !== 'open').map((r) => floor(r as LandingId));
const TOP = Math.max(...PANEL_FLOORS);
const BOTTOM = Math.min(...PANEL_FLOORS);

/** Which call buttons the wall beside a car at `l` has: no up at the top, no down at the bottom. */
export function hallButtons(l: LandingId): Hall {
  const f = floor(l);
  return { up: f < TOP, down: f > BOTTOM };
}

/** The button a call at `l` presses when no way is given (up if there is one). */
export function defaultDir(l: LandingId): Dir {
  return hallButtons(l).up ? 'up' : 'down';
}

/** Which way from `here` to `to` (null: the same floor). */
export function dirTo(here: LandingId, to: LandingId | null): Dir | null {
  if (!to) return null;
  const a = floor(here),
    b = floor(to);
  return b > a ? 'up' : b < a ? 'down' : null;
}

/**
 * Where a car at `here` goes next with `stops` asked for, already going
 * `heading` (null: standing): on the way it's going to the nearest, else the
 * nearest the other way. Standing, simply the nearest (up on a tie).
 */
export function nextStop(here: LandingId, heading: Dir | null, stops: readonly LandingId[]): LandingId | null {
  const h = floor(here);
  const ups = stops.filter((s) => floor(s) > h).sort((a, b) => floor(a) - floor(b));
  const downs = stops.filter((s) => floor(s) < h).sort((a, b) => floor(b) - floor(a));
  if (heading === 'up') return ups[0] ?? downs[0] ?? null;
  if (heading === 'down') return downs[0] ?? ups[0] ?? null;
  const u = ups[0],
    d = downs[0];
  if (u && d) return floor(u) - h <= h - floor(d) ? u : d;
  return u ?? d ?? null;
}

/** Every stop in the order the car will make them (for tests, and the way it's going). */
export function serveOrder(here: LandingId, heading: Dir | null, stops: readonly LandingId[]): LandingId[] {
  const out: LandingId[] = [];
  let at = here,
    dir = heading,
    left = [...stops];
  for (;;) {
    const n = nextStop(at, dir, left);
    if (!n) return out;
    out.push(n);
    dir = dirTo(at, n) ?? dir;
    at = n;
    left = left.filter((s) => s !== n);
  }
}

/** The stops with `dest` added (a press inside a car at `here`), or null when it isn't a floor it can go to or is lit already. */
export function addStop(stops: readonly LandingId[], here: LandingId, dest: LandingId): LandingId[] | null {
  if (!canSend(here, dest) || stops.includes(dest)) return null;
  return [...stops, dest];
}

/** The way a car at `here` is going with these stops (the arrows on its indicator while its doors are open). */
export const headingFor = (here: LandingId, heading: Dir | null, stops: readonly LandingId[]): Dir | null => dirTo(here, nextStop(here, heading, stops));

/** The car's doors open at a landing going `heading`: the call that way goes dark (both, going nowhere yet). */
export function hallAfterOpen(hall: Hall, heading: Dir | null): Hall {
  if (!heading) return { up: false, down: false };
  return { ...hall, [heading]: false };
}

/** Can someone who wants to go `dir` get into a car going `heading` with these stops? (Not one going the other way.) */
export const boards = (dir: Dir, heading: Dir | null, stops: readonly LandingId[]) => !stops.length || heading === null || heading === dir;

/** The panel's lit rows for these stops (the pool deck is the panel's Casino / Pool button). */
export function litRows(stops: readonly LandingId[]): PanelRow[] {
  return PANEL_ROWS.filter((r) => r !== 'open' && stops.some((s) => (s === 'pool' ? 'casino' : s) === r));
}

// --- Where things are, round a car (doors on its west side at x, the cab to the east) ---------

export interface XZ {
  x: number;
  z: number;
}
export interface XYZ extends XZ {
  y: number;
}

/** The call plate on the landing wall beside each car: size, centre height, along the wall from the car's centre, out from the door line. */
export const PLATE = { w: 0.16, h: 0.22, y: 1.26, z: 1.12, face: 0.17 } as const;
/** The up and down buttons on it: their centres above and below the plate's middle (m), and their diameter. */
export const PLATE_BTN = { dy: 0.05, d: 0.055 } as const;

/** Which button on the plate a point `fromTop` metres below its top edge presses (a lone button fills the plate). */
export function plateButtonAt(l: LandingId, fromTop: number): Dir {
  const b = hallButtons(l);
  if (!b.up) return 'down';
  if (!b.down) return 'up';
  return fromTop < PLATE.h / 2 ? 'up' : 'down';
}

/** The centre of a call button (world). */
export function callButtonAt(car: XZ, l: LandingId, dir: Dir): XYZ {
  const b = hallButtons(l);
  const dy = b.up && b.down ? (dir === 'up' ? PLATE_BTN.dy : -PLATE_BTN.dy) : 0;
  return { x: car.x - PLATE.face - 0.005, y: PLATE.y + dy, z: car.z + PLATE.z };
}

/** The panel in the cab: its centre (world) and the centre of the button on row `row`. */
export const panelCentre = (car: XZ): XYZ => ({ x: car.x + 0.55, y: PANEL.y, z: car.z + HALF - 0.005 });
export function panelButtonAt(car: XZ, row: PanelRow): XYZ {
  const c = panelCentre(car);
  // (The plate is turned to face into the cab: its left edge is toward the back of the car.)
  return { x: c.x + PANEL.w / 2 - PANEL.buttonX, y: c.y + PANEL.h / 2 - panelRowY(PANEL_ROWS.indexOf(row)), z: c.z - 0.006 };
}

/** Where to stand to press the call button (arm's length in front of the plate). */
export const callSpot = (car: XZ): XZ => ({ x: car.x - PLATE.face - 0.5, z: car.z + PLATE.z - 0.12 });
/** Where to wait for the car: either side of the doors, a step back, the doorway left clear (`k`: the k-th waiting). */
export function waitSpot(car: XZ, k: number): XZ {
  const side = k % 2 ? -1 : 1;
  const row = Math.floor(k / 2) % 2;
  return { x: car.x - 1.05 - row * 0.55, z: car.z + side * (0.95 + row * 0.2) };
}
/** Where to stand inside to press a floor (by the panel, facing it). */
export const panelSpot = (car: XZ): XZ => ({ x: car.x + 0.62, z: car.z + HALF - 0.5 });
/** Where riders stand in the cab (at the back, round whoever came in with you; `k`: the k-th). */
export function riderSlot(car: XZ, k: number): XZ {
  const S: [number, number][] = [
    [1.55, -0.45],
    [1.55, 0.4],
    [1.0, -0.55],
    [1.9, 0],
  ];
  const [dx, dz] = S[k % S.length];
  return { x: car.x + Math.min(DEPTH - 0.3, dx), z: car.z + dz };
}
/** Where a rider walks to on getting out (out of the way of whoever's waiting). */
export const exitSpot = (car: XZ, k: number): XZ => ({ x: car.x - 2.3 - (k % 2) * 0.4, z: car.z + (k % 2 ? -0.35 : 0.35) });

// --- Sharing ------------------------------------------------------------------------------

/** Lit call buttons as bits on the wire (1 up, 2 down). */
export const hallBits = (h: Hall) => (h.up ? 1 : 0) | (h.down ? 2 : 0);
export const bitsHall = (n: number): Hall => ({ up: !!(n & 1), down: !!(n & 2) });

/** A guest riding a car: who (their uid), the car they called (slot) and where they're going. */
export type NpcRideRef = [number, number, LandingId];

/** The extra state a friend who walks in late gets (beside liftlogic's snapshot): per car the lit calls and floors, and who's riding. */
export interface DispatchSnapshot {
  hall: number[];
  stops: LandingId[][];
  npcs: NpcRideRef[];
}

/** Checks the extra state from the wire (null when it's missing or the wrong shape: an older build). */
export function readDispatch(d: unknown, nCars: number): DispatchSnapshot | null {
  if (!d || typeof d !== 'object') return null;
  const s = d as { hall?: unknown; stops?: unknown; npcs?: unknown };
  if (!Array.isArray(s.hall) || s.hall.length !== nCars || !Array.isArray(s.stops) || s.stops.length !== nCars) return null;
  const hall = s.hall.map((h) => (Number.isInteger(h) ? (h as number) & 3 : 0));
  const stops = s.stops.map((l) => (Array.isArray(l) ? [...new Set(l.filter(isLanding))].slice(0, PANEL_ROWS.length) : []));
  const npcs: NpcRideRef[] = [];
  for (const n of Array.isArray(s.npcs) ? s.npcs.slice(0, 16) : []) {
    if (!Array.isArray(n)) continue;
    const [u, c, dest] = n;
    if (Number.isInteger(u) && (u as number) >= 0 && Number.isInteger(c) && (c as number) >= 0 && (c as number) < nCars && isLanding(dest)) npcs.push([u as number, c as number, dest]);
  }
  return { hall, stops, npcs };
}
