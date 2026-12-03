/**
 * The hotel's front desk in the Lobby (pure numbers, paths and the schedule,
 * no three.js, so tests can check them): the long reception desk across the
 * back of the lobby, its four clerks (three for check-in, one for Diamond
 * members), the check-in queue's switchback of stanchions and velvet ropes,
 * and the short Diamond lane.
 *
 *    z = -17   ══════════════ back wall: PALAZZO LAGO ══════════════
 *    z = -15      clerk(D)        clerk(1)    clerk(2)    clerk(3)
 *    z = -13.6 ═[ Diamond ]══════[ front desk: marble top, gilt trim ]══
 *    z = -13.1     guest           guest       guest       guest
 *                  ║   ║  aisle (z -12.5) ─────────────────────→ to the lifts
 *    z = -12.0     ║   ║            ┌──────── lane A (head at the west end) ──┐
 *    z = -10.9     ║ ↑ ║   in  ───→ │ ──────── lane B ──────────────────→ ↩   │
 *    z =  -9.8     ║   ║            └─────────────────────────────────────────┘
 *                Diamond             check-in queue               → lifts (east wall)
 *                  ↑ from the doors (revolving, sliding), past the urn
 *            x = 291   293            297.4                    302.4       307
 *
 * The line moves on the room clock (like the driveway, entrancetraffic.ts):
 * guest k of a line starts being served at k·A seconds, at station k mod n,
 * for S = n·A seconds, so the stations are never idle and never double
 * booked. Before that they wait L·A seconds in the queue, one slot nearer
 * the desk every A seconds (just as the guest ahead finishes and walks off
 * with their bag), and before that they walk in from the doors (a cab or the
 * valet just dropped them at the curb). Served, they head for the lifts and
 * take one up to their room like anyone (LIFT_SECS: the call button, the
 * wait, in when the doors open, up: npclifts.ts runs that part, on the real
 * cars), never through the doors; the Diamond guests go back out through the
 * revolving door to the valet's car.
 * Everything about guest k (door, speed, bag, lift) comes from a hash of k,
 * so every player in the room sees the same people in line.
 */

import { ENT_CARS, ENT_LOBBY, FACADE_Z, hash01, linePath, poseAt, REVOLVING, SLIDE_DOORS, type Path } from './entranceplan';
import type { LandingId } from './liftlogic';

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** The front desk: its footprint (front face at z1) and counter height. */
export const DESK = { x0: 291.2, x1: 304.9, z0: -14.45, z1: -13.6, h: 1.12 };
/** The back wall behind it (the lobby's north wall) and the back counter along it. */
export const DESK_WALL_Z = ENT_LOBBY.z0;
export const BACK_COUNTER = { z: DESK_WALL_Z + 0.35, d: 0.55, h: 0.95 };
/** Where the clerks stand (behind the desk) and where a guest stands to be served. */
export const CLERK_Z = -15.0;
export const SERVE_Z = -13.1;
/** The aisle in front of the desk (between the guests at the desk and the queue's front rope). */
export const AISLE_Z = -12.5;

export interface Station {
  x: number;
  /** The Diamond members' station (its own short lane). */
  vip: boolean;
}
/** The four stations along the desk, west to east: Diamond, then check-in 1, 2, 3. */
export const STATIONS: readonly Station[] = [
  { x: 292.8, vip: true },
  { x: 296.4, vip: false },
  { x: 299.6, vip: false },
  { x: 302.8, vip: false },
];

/** The check-in queue's switchback: two lanes between three ropes, open at the west end. */
export const MAZE = { x0: 297.4, x1: 302.4, front: -12.0, mid: -10.9, back: -9.8, laneA: -11.45, laneB: -10.35, turn: 301.3 };
/** The Diamond lane: between two ropes, open at both ends (the desk at its north end). */
export const VIP_LANE = { x: 292.8, half: 0.65, z0: -12.0, z1: -9.3 };

/** A rope between two posts (x0, z0) → (x1, z1). */
export type Rope = [number, number, number, number];
export const ROPES: readonly Rope[] = [
  [MAZE.x0, MAZE.front, MAZE.x1, MAZE.front],
  [MAZE.x0, MAZE.mid, MAZE.turn, MAZE.mid],
  [MAZE.x0, MAZE.back, MAZE.x1, MAZE.back],
  [MAZE.x1, MAZE.front, MAZE.x1, MAZE.back],
  [VIP_LANE.x - VIP_LANE.half, VIP_LANE.z0, VIP_LANE.x - VIP_LANE.half, VIP_LANE.z1],
  [VIP_LANE.x + VIP_LANE.half, VIP_LANE.z0, VIP_LANE.x + VIP_LANE.half, VIP_LANE.z1],
];

/** The stanchions: one at each rope end and every ≤ 1.35 m along it (shared ends once). */
export function stanchions(): [number, number][] {
  const out: [number, number][] = [];
  const add = (x: number, z: number) => {
    if (!out.some(([a, b]) => Math.hypot(a - x, b - z) < 0.05)) out.push([x, z]);
  };
  for (const [x0, z0, x1, z1] of ROPES) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.35));
    for (let i = 0; i <= n; i++) add(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n);
  }
  return out;
}

/** The two signs on posts at the lanes' mouths: "Check-In" and "Diamond Members". */
export const SIGNS = {
  checkin: { x: MAZE.x0 + 0.5, z: MAZE.back + 0.35, text: 'Check-In' },
  vip: { x: VIP_LANE.x + VIP_LANE.half + 0.3, z: VIP_LANE.z1 + 0.25, text: 'Diamond Members' },
};

/** Brass bell carts parked by the desk's ends (and the luggage on them). */
export const DESK_CARTS: [number, number, number][] = [
  [290.1, -14.6, Math.PI / 2 - 0.1],
  [306.1, -14.6, Math.PI / 2 + 0.12],
];

/** The lobby floor you can walk on reaches the front of the desk (behind it is staff only). */
export const LOBBY_WALK_Z0 = DESK.z1 - 0.4;

// ---------------------------------------------------------------------------
// Routes: walks made of straight legs and arcs through the revolving door
// ---------------------------------------------------------------------------

/** How fast people walk through the revolving door's compartment (m/s along the arc). */
export const DOOR_WALK = 0.4;
/** The radius they keep inside the drum (the middle of a compartment). */
export const DOOR_RHO = 0.82;
/** The door's openings: toward the lobby (north, z < 0) and the street (south), as angles round its post. */
export const LOBBY_SIDE = Math.PI / 2;
export const STREET_SIDE = -Math.PI / 2;

export type Leg = { kind: 'line'; pts: [number, number][]; speed: number } | { kind: 'arc'; a0: number; a1: number; rho: number; speed: number };

interface Compiled {
  leg: Leg;
  t0: number;
  dur: number;
  len: number;
  path?: Path;
}

export interface Route {
  legs: Compiled[];
  dur: number;
  end: [number, number];
}

/** The point at angle a, radius rho round the revolving door's post (a = 0 east, π/2 the lobby side). */
export const doorPoint = (rho: number, a: number): [number, number] => [REVOLVING.x + rho * Math.cos(a), FACADE_Z - rho * Math.sin(a)];

export function route(legs: Leg[]): Route {
  const out: Compiled[] = [];
  let t = 0;
  let end: [number, number] = [0, 0];
  for (const leg of legs) {
    if (leg.kind === 'line') {
      const path = linePath(leg.pts);
      const dur = path.length / leg.speed;
      out.push({ leg, t0: t, dur, len: path.length, path });
      t += dur;
      end = leg.pts[leg.pts.length - 1];
    } else {
      const len = Math.abs(leg.a1 - leg.a0) * leg.rho;
      const dur = len / leg.speed;
      out.push({ leg, t0: t, dur, len });
      t += dur;
      end = doorPoint(leg.rho, leg.a1);
    }
  }
  return { legs: out, dur: t, end };
}

export interface WalkPose {
  x: number;
  z: number;
  yaw: number;
  /** Walking speed (m/s), 0 standing. */
  moving: number;
  /** In the revolving door: their angle round its post (the door keeps a compartment round them). */
  doorA: number | null;
}

/** Where along a route, `tau` seconds after setting off. */
export function routeAt(r: Route, tau: number): WalkPose {
  const tt = Math.max(0, Math.min(r.dur, tau));
  let c = r.legs[r.legs.length - 1];
  for (const l of r.legs) {
    if (tt <= l.t0 + l.dur) {
      c = l;
      break;
    }
  }
  const k = c.dur > 0 ? (tt - c.t0) / c.dur : 1;
  const moving = tau > 0 && tau < r.dur ? c.leg.speed : 0;
  if (c.leg.kind === 'line') {
    const p = poseAt(c.path!, k * c.len);
    return { x: p.x, z: p.z, yaw: p.yaw, moving, doorA: null };
  }
  const { a0, a1, rho } = c.leg;
  const a = a0 + (a1 - a0) * k;
  const [x, z] = doorPoint(rho, a);
  const s = Math.sign(a1 - a0);
  return { x, z, yaw: Math.atan2(-Math.sin(a) * s, -Math.cos(a) * s), moving, doorA: a };
}

// ---------------------------------------------------------------------------
// The two lines and their schedule
// ---------------------------------------------------------------------------

export type LineId = 'main' | 'vip';

export interface LineSpec {
  id: LineId;
  /** Seconds between guests (one finishes at the desk every A seconds). */
  A: number;
  /** How many wait in the queue. */
  L: number;
  /** The stations (STATIONS indices) it serves, in turn. */
  stations: readonly number[];
  /** The queue, from its head back (slot p is p·gap along it). */
  queue: Path;
  gap: number;
}

export const LINES: Record<LineId, LineSpec> = {
  main: {
    id: 'main',
    A: 17,
    L: 3,
    stations: [1, 2, 3],
    queue: linePath([
      [MAZE.x0 + 0.45, MAZE.laneA],
      [MAZE.turn + 0.55, MAZE.laneA],
      [MAZE.turn + 0.55, MAZE.laneB],
      [MAZE.x0 - 0.4, MAZE.laneB],
    ]),
    gap: 0.9,
  },
  vip: {
    id: 'vip',
    A: 60,
    L: 1,
    stations: [0],
    queue: linePath([
      [VIP_LANE.x, VIP_LANE.z0 + 0.25],
      [VIP_LANE.x, VIP_LANE.z1 + 0.4],
    ]),
    gap: 0.9,
  },
};

/** Seconds at the desk (n stations, one guest every A seconds: back to back). */
export const serveTime = (l: LineSpec) => l.A * l.stations.length;
/** How long a guest takes to shuffle up one slot. */
export const STEP = 1.6;

/** Slot p of a line's queue (p = 0 is the head). */
export function slotPos(l: LineSpec, p: number): [number, number] {
  const q = poseAt(l.queue, p * l.gap);
  return [q.x, q.z];
}

export type Door = 'revolving' | 'west' | 'east';

/** Everything about guest k of a line, the same on every machine. */
export interface Guest {
  line: LineId;
  k: number;
  station: number;
  door: Door;
  /** Pulling a rolling suitcase. */
  bag: boolean;
  /** Walk in from the curb (starts at `spawn`), wait, be served from `serve` to `done`, walk off to the lifts (`atLift`), ride up (gone by `gone`). */
  inRoute: Route;
  deskRoute: Route;
  outRoute: Route;
  spawn: number;
  join: number;
  serve: number;
  atDesk: number;
  done: number;
  /** At the lifts (check-in guests; Diamond guests are out the door then, atLift = gone). */
  atLift: number;
  gone: number;
  /** The lift up and the floor (check-in guests), null for Diamond guests. */
  lift: { car: number; dest: LandingId } | null;
  /** Which person of the line's pool plays them (k mod the pool size). */
  slot: number;
}

const doorIn = (door: Door, speed: number): Leg[] => {
  if (door === 'revolving') {
    const [ox, oz] = doorPoint(DOOR_RHO, STREET_SIDE),
      [ix, iz] = doorPoint(DOOR_RHO, LOBBY_SIDE);
    return [
      { kind: 'line', pts: [[REVOLVING.x - 0.6, 5.7], [REVOLVING.x, 2.4], [ox, oz]], speed },
      { kind: 'arc', a0: STREET_SIDE, a1: LOBBY_SIDE, rho: DOOR_RHO, speed: DOOR_WALK },
      { kind: 'line', pts: [[ix, iz], [REVOLVING.x, -1.9]], speed },
    ];
  }
  const d = SLIDE_DOORS[door === 'west' ? 0 : 1];
  return [{ kind: 'line', pts: [[d.x + (door === 'west' ? 0.6 : -0.6), 5.6], [d.x, 2.2], [d.x, -1.5]], speed }];
};

/** The walk in: from the curb through a door to the back of the line. */
function inLegs(l: LineSpec, door: Door, speed: number): Leg[] {
  const legs = doorIn(door, speed);
  const from = (legs[legs.length - 1] as { pts: [number, number][] }).pts.slice(-1)[0];
  const back = slotPos(l, l.L - 1);
  if (l.id === 'vip') {
    legs.push({ kind: 'line', pts: [from, [VIP_LANE.x + 1.6, -3.6], [VIP_LANE.x, VIP_LANE.z1 + 0.6], back], speed });
    return legs;
  }
  // Round the urn on its west side (or from the east door, south of it), into lane B, back along lane A.
  const lead: [number, number][] = door === 'east' ? [from, [300.8, -6.8], [MAZE.x0 - 0.5, -9.3]] : [from, [295.8, -3.4], [295.8, -9.2]];
  legs.push({ kind: 'line', pts: [...lead, [MAZE.x0 - 0.4, MAZE.laneB], [MAZE.turn + 0.55, MAZE.laneB], [MAZE.turn + 0.55, MAZE.laneA], back], speed });
  return legs;
}

/** From the head of the line to the station. */
function deskLegs(l: LineSpec, st: Station, speed: number): Leg[] {
  const head = slotPos(l, 0);
  if (l.id === 'vip') return [{ kind: 'line', pts: [head, [st.x, SERVE_Z]], speed }];
  return [{ kind: 'line', pts: [head, [MAZE.x0 - 0.5, MAZE.laneA], [MAZE.x0 - 0.5, AISLE_Z], [st.x, AISLE_Z], [st.x, SERVE_Z]], speed }];
}

/**
 * Up to the room: the lift a guest takes (index into ENT_CARS.zs) and the floor
 * they ride to (the hotel's floors above the lobby: the casino / pool floor,
 * where the corridor to the rooms is, mostly). Every machine works out the same.
 */
export function liftOf(k: number): { car: number; dest: LandingId } {
  return { car: hash01(k, 41) < 0.5 ? 0 : 1, dest: hash01(k, 43) < 0.75 ? 'casino' : 'promenade' };
}

/** Where a guest off to the lifts stops walking (a step short of the bank, off to the side of its doors): the ride takes over there. */
export function liftArrival(car: number): [number, number] {
  return [ENT_CARS.doorX - 1.45, ENT_CARS.zs[car] - 1.05];
}

/**
 * How long the schedule gives a guest at the lifts (s): the call, the wait
 * and the ride up out of sight. The real cars decide how long it takes
 * (npclifts.ts); the pool of people playing the guests is sized with this.
 */
export const LIFT_SECS = 40;

/** Off with the key: to the lifts (check-in), or back out through the revolving door to the valet's car (Diamond, off for the night). */
function outLegs(l: LineSpec, st: Station, k: number, speed: number): Leg[] {
  if (l.id === 'vip') {
    const [ix, iz] = doorPoint(DOOR_RHO, LOBBY_SIDE),
      [ox, oz] = doorPoint(DOOR_RHO, STREET_SIDE + Math.PI * 2);
    return [
      { kind: 'line', pts: [[st.x, SERVE_Z], [291.4, AISLE_Z], [291.4, -8.6], [296.4, -2.8], [REVOLVING.x, -1.9], [ix, iz]], speed },
      { kind: 'arc', a0: LOBBY_SIDE, a1: STREET_SIDE + Math.PI * 2, rho: DOOR_RHO, speed: DOOR_WALK },
      // Out to the curb, where the valet has their car waiting.
      { kind: 'line', pts: [[ox, oz], [REVOLVING.x, 2.4], [REVOLVING.x + 1.3, 5.7]], speed },
    ];
  }
  // (To beside the bank, not up to its doors: they call a car and wait for it like anyone.)
  const [ax, az] = liftArrival(liftOf(k).car);
  return [{ kind: 'line', pts: [[st.x, SERVE_Z], [st.x, AISLE_Z], [305.6, AISLE_Z], [ax, az]], speed }];
}

const DOORS: Door[] = ['revolving', 'west', 'east'];
const mod = (k: number, n: number) => ((k % n) + n) % n;

/** Guest k without its pool slot (the pool's size comes from these). */
function guestCore(l: LineSpec, k: number): Omit<Guest, 'slot'> {
  const salt = l.id === 'vip' ? 2 : 1;
  const speed = 1.0 + 0.2 * hash01(k, salt, 5);
  // Half come in through the revolving door, the rest by the sliding doors. Diamond guests: revolving or west.
  const h = hash01(k, salt, 9);
  const door: Door = l.id === 'vip' ? (h < 0.6 ? 'revolving' : 'west') : h < 0.5 ? 'revolving' : DOORS[1 + Math.floor((h - 0.5) * 4)];
  const station = l.stations[mod(k, l.stations.length)];
  const st = STATIONS[station];
  const inRoute = route(inLegs(l, door, speed));
  const deskRoute = route(deskLegs(l, st, speed));
  const outRoute = route(outLegs(l, st, k, speed));
  const serve = k * l.A;
  const join = serve - l.L * l.A;
  const done = serve + serveTime(l);
  const atLift = done + outRoute.dur;
  const lift = l.id === 'vip' ? null : liftOf(k);
  return {
    line: l.id,
    k,
    station,
    door,
    bag: hash01(k, salt, 13) < 0.85,
    inRoute,
    deskRoute,
    outRoute,
    spawn: join - inRoute.dur,
    join,
    serve,
    atDesk: serve + deskRoute.dur,
    done,
    atLift,
    gone: atLift + (lift ? LIFT_SECS : 0),
    lift,
  };
}

/** Guest k of line l (any integer k; k·A is when they're called to the desk). */
export function guest(l: LineSpec, k: number): Guest {
  return { ...guestCore(l, k), slot: mod(k, poolSize(l)) };
}

const pools = new Map<LineId, number>();
/** How many people play a line's guests: enough that one is never needed twice at once. */
export function poolSize(l: LineSpec): number {
  let n = pools.get(l.id);
  if (n === undefined) {
    let life = 0;
    for (let k = 0; k < 240; k++) {
      const g = guestCore(l, k);
      life = Math.max(life, g.gone - g.spawn);
    }
    n = Math.ceil(life / l.A);
    pools.set(l.id, n);
  }
  return n;
}

/** The guests of a line who are about at time t (walking in, waiting, at the desk or walking off). */
export function guestsAt(l: LineSpec, t: number): Guest[] {
  const n = poolSize(l);
  const kHi = Math.floor(t / l.A) + l.L + 4;
  const out: Guest[] = [];
  for (let k = kHi - n - 4; k <= kHi; k++) {
    const g = guest(l, k);
    if (t >= g.spawn && t < g.gone) out.push(g);
  }
  return out;
}

/** Walking in, in the line, at the desk, walking off, at the lifts (npclifts.ts has them from there). */
export type Phase = 'in' | 'queue' | 'desk' | 'out' | 'lift';

export interface GuestPose extends WalkPose {
  phase: Phase;
  /** In the queue: their slot (0 = the head). */
  slot: number;
}

/** Where guest g is at time t (t within [spawn, gone)). */
export function guestPose(g: Guest, t: number): GuestPose {
  const l = LINES[g.line];
  if (t < g.join) return { ...routeAt(g.inRoute, t - g.spawn), phase: 'in', slot: l.L - 1 };
  if (t < g.serve) {
    // u counts down the slots: one nearer every A seconds, a short shuffle forward each time.
    const u = (g.serve - t) / l.A;
    const c = Math.ceil(u - 1e-9);
    const p = Math.max(0, c - 1);
    const since = (c - u) * l.A;
    const from = Math.min(p + 1, l.L - 1);
    const k = from === p ? 1 : Math.min(1, since / STEP);
    const e = k * k * (3 - 2 * k);
    const [ax, az] = slotPos(l, from),
      [bx, bz] = slotPos(l, p);
    const x = ax + (bx - ax) * e,
      z = az + (bz - az) * e;
    // Facing the head of the line (along the queue toward slot 0).
    const ahead = poseAt(l.queue, Math.max(0, (p - 0.5) * l.gap));
    const dx = ahead.x - x,
      dz = ahead.z - z;
    const yaw = p === 0 && k >= 1 ? (l.id === 'vip' ? Math.PI : -Math.PI / 2) : Math.hypot(dx, dz) > 1e-3 ? Math.atan2(dx, dz) : Math.PI;
    return { x, z, yaw, moving: k < 1 ? 0.8 : 0, doorA: null, phase: 'queue', slot: p };
  }
  if (t < g.done) {
    const w = routeAt(g.deskRoute, t - g.serve);
    // At the desk: facing the clerk.
    if (t >= g.atDesk) w.yaw = Math.PI;
    return { ...w, phase: 'desk', slot: -1 };
  }
  if (t < g.atLift || !g.lift) return { ...routeAt(g.outRoute, t - g.done), phase: 'out', slot: -1 };
  // At the lifts: where the walk ended, facing the bank (the ride itself is the real cars': npclifts.ts).
  return { ...routeAt(g.outRoute, g.outRoute.dur), yaw: Math.PI / 2, moving: 0, phase: 'lift', slot: -1 };
}

/** The guest being served at station i at time t (null between guests: never, by design, once the line's running). */
export function servedAt(i: number, t: number): Guest | null {
  const l = STATIONS[i].vip ? LINES.vip : LINES.main;
  const j = l.stations.indexOf(i);
  const n = l.stations.length;
  // The latest k ≡ j (mod n) with k·A ≤ t.
  const k0 = Math.floor(t / l.A);
  const k = k0 - ((((k0 - j) % n) + n) % n);
  const g = guest(l, k);
  return t >= g.serve && t < g.done ? g : null;
}

/** What a clerk is doing for the guest at their station (deterministic, so friends see the same). */
export type ClerkAct = 'wave' | 'greet' | 'type' | 'card' | 'nod' | 'idle';

/** Seconds before the guest leaves that the key card goes across the desk (and the bell rings at its start). */
export const CARD = { from: 5.5, to: 2.5 };

export function clerkAct(i: number, t: number): { act: ClerkAct; guest: Guest | null; k: number } {
  const g = servedAt(i, t);
  if (!g) return { act: 'idle', guest: null, k: 0 };
  const left = g.done - t;
  if (t < g.atDesk) return { act: 'wave', guest: g, k: (t - g.serve) / Math.max(0.1, g.atDesk - g.serve) };
  if (t < g.atDesk + 3) return { act: 'greet', guest: g, k: (t - g.atDesk) / 3 };
  if (left > CARD.from) return { act: 'type', guest: g, k: 0 };
  if (left > CARD.to) return { act: 'card', guest: g, k: (CARD.from - left) / (CARD.from - CARD.to) };
  return { act: 'nod', guest: g, k: (CARD.to - left) / CARD.to };
}

/** The revolving door's lock: the angle (round its post) a guest in or near it wants a compartment centred on. */
export function doorWant(t: number): { a: number; rate: number } | null {
  let best: { a: number; rate: number; d: number } | null = null;
  for (const l of [LINES.main, LINES.vip]) {
    for (const g of guestsAt(l, t)) {
      const r = t < g.join ? g.inRoute : t >= g.done ? g.outRoute : null;
      const tau = t < g.join ? t - g.spawn : t - g.done;
      if (!r) continue;
      const arc = r.legs.find((c) => c.leg.kind === 'arc');
      if (!arc || arc.leg.kind !== 'arc') continue;
      // From a few seconds before they reach it until they're out.
      const lead = 4;
      if (tau < arc.t0 - lead || tau > arc.t0 + arc.dur) continue;
      const k = Math.max(0, Math.min(1, (tau - arc.t0) / arc.dur));
      const a = arc.leg.a0 + (arc.leg.a1 - arc.leg.a0) * k;
      const rate = tau < arc.t0 ? 0 : (arc.leg.a1 - arc.leg.a0) / arc.dur;
      const d = Math.abs(tau - arc.t0);
      if (!best || d < best.d) best = { a, rate, d };
    }
  }
  return best ? { a: best.a, rate: best.rate } : null;
}
