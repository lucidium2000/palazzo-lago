/**
 * A guest taking the lift like anyone would (pure, no three.js: tested).
 * Walk up to the call plate and press the button for your way (unless it's
 * lit already), stand aside facing the doors, and when the car comes and its
 * doors open, let whoever's getting out out first; then step in, press your
 * floor on the panel (unless it's lit already), stand at the back facing the
 * doors and ride. At your floor, when the doors open, walk out.
 *
 * The elevators (elevators.ts) do the rest: the doors, the ride, and moving
 * whoever is in the cab to the car at the other end. npclifts.ts picks who
 * goes where and puts this on their body (the walk, the turn, the reach).
 */

import { waypoint } from './crewlift';
import { boards, callButtonAt, callSpot, exitSpot, panelButtonAt, panelSpot, riderSlot, waitSpot, type Dir, type XYZ, type XZ } from './areas/liftdispatch';
import { insideCab, type LandingId } from './areas/liftlogic';

export type NpcPhase = 'approach' | 'press' | 'wait' | 'board' | 'select' | 'settle' | 'ride' | 'exit' | 'done';

export interface NpcRide {
  /** Who (the guest's uid, the same on every machine). */
  u: number;
  from: LandingId;
  dest: LandingId;
  dir: Dir;
  /** The car they called (its slot). */
  car: number;
  /** Their place in the queue and the cab (spots don't overlap). */
  k: number;
  phase: NpcPhase;
  /** Seconds in this phase, and in all. */
  t: number;
  age: number;
  /** Pressed this phase's button already. */
  pressed: boolean;
}

/** What a rider can see of the car they're using (the one they called; once in, the one they're standing in). */
export interface CarView extends XZ {
  landing: LandingId;
  /** Doors 0 (shut) .. 1 (open). */
  open: number;
  hall: { up: boolean; down: boolean };
  stops: readonly LandingId[];
  heading: Dir | null;
  /** Part of a ride (leaving or arriving): not to be boarded. */
  busy: boolean;
  /** Riders still to get out here (wait for them). */
  exiting: number;
}

/** What to do this frame. */
export interface NpcAct {
  /** Walk toward (null: stand). */
  goTo: XZ | null;
  /** Turn to this heading (radians, the crowd's yaw: 0 faces +z, π/2 faces +x). */
  face: number | null;
  /** A hand out to a button: where, and how far out (0..1). */
  reach: { at: XYZ; w: number } | null;
  /** Press now. */
  press: 'call' | 'floor' | null;
}

/** Facing the doors from the landing (+x), and from in the cab (-x); facing the panel (+z). */
export const FACE_DOORS_OUT = Math.PI / 2;
export const FACE_DOORS_IN = -Math.PI / 2;
export const FACE_PANEL = 0;

/** How long a press takes (the hand out and back), and when in it the button goes. */
export const REACH_SECS = 1.1;
export const PRESS_AT = 0.55;
/** Close enough to a spot (m). */
const AT = 0.12;
/** Doors open enough to walk in. */
const OPEN = 0.85;
/** Given up after this long (s): something got in the way. */
export const GIVE_UP_SECS = 150;

export function newRide(u: number, car: number, from: LandingId, dest: LandingId, dir: Dir, k: number): NpcRide {
  return { u, car, from, dest, dir, k, phase: 'approach', t: 0, age: 0, pressed: false };
}

const near = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z) < AT;
/** The hand's weight through a press: out, a beat on the button, back. */
export function reachWeight(t: number): number {
  if (t <= 0 || t >= REACH_SECS) return 0;
  const k = Math.min(1, t / 0.4, (REACH_SECS - t) / 0.35);
  return k * k * (3 - 2 * k);
}

function go(r: NpcRide, phase: NpcPhase) {
  r.phase = phase;
  r.t = 0;
  r.pressed = false;
}

const stand = (face: number | null = null): NpcAct => ({ goTo: null, face, reach: null, press: null });

/**
 * One step of the ride. `pos`: their feet now; `car`: the car they called,
 * or once they're in, the one they're standing in. `presses`: this machine
 * presses the buttons (the room's host, or playing alone); elsewhere the
 * hand still goes out and the lights come from the host.
 */
export function npcStep(r: NpcRide, pos: XZ, car: CarView, dt: number, presses: boolean): NpcAct {
  r.t += dt;
  r.age += dt;
  if (r.phase !== 'done' && r.phase !== 'exit' && r.age > GIVE_UP_SECS) go(r, insideCab(car, pos) ? 'exit' : 'done');
  switch (r.phase) {
    case 'approach': {
      const spot = callSpot(car);
      if (!near(pos, spot)) return { goTo: spot, face: null, reach: null, press: null };
      // Lit already (someone pressed it), or the car's here going our way: no need.
      if (car.hall[r.dir] || (car.open > 0.5 && !car.busy && boards(r.dir, car.heading, car.stops))) go(r, 'wait');
      else go(r, 'press');
      return stand(FACE_DOORS_OUT);
    }
    case 'press': {
      const w = reachWeight(r.t);
      let press: NpcAct['press'] = null;
      if (!r.pressed && r.t >= PRESS_AT) {
        r.pressed = true;
        if (presses) press = 'call';
      }
      if (r.t >= REACH_SECS) go(r, 'wait');
      return { goTo: null, face: FACE_DOORS_OUT, reach: { at: callButtonAt(car, car.landing, r.dir), w }, press };
    }
    case 'wait': {
      if (car.open > OPEN && !car.busy && car.exiting === 0 && boards(r.dir, car.heading, car.stops)) {
        go(r, 'board');
        return stand(FACE_DOORS_OUT);
      }
      // Nobody's coming (the car came and went the other way, and the light is out): press again.
      if (r.t > 2 && car.open < 0.05 && !car.busy && !car.hall[r.dir] && !insideCab(car, pos)) {
        go(r, 'approach');
        return stand(FACE_DOORS_OUT);
      }
      const spot = waitSpot(car, r.k);
      if (!near(pos, spot)) return { goTo: spot, face: null, reach: null, press: null };
      return stand(FACE_DOORS_OUT);
    }
    case 'board': {
      // Our floor's lit already (someone pressed it): straight to the back; else by the panel first.
      const goal = car.stops.includes(r.dest) ? riderSlot(car, r.k) : panelSpot(car);
      const inside = insideCab(car, pos);
      if (!inside && (car.busy || car.open < 0.3)) {
        // The doors shut before we got in: back to waiting.
        go(r, 'wait');
        return stand(FACE_DOORS_OUT);
      }
      const to = waypoint(car, pos, goal);
      if (!to) return stand(FACE_DOORS_OUT);
      if (to === goal && near(pos, goal)) {
        go(r, car.stops.includes(r.dest) ? 'settle' : 'select');
        return stand();
      }
      return { goTo: to, face: null, reach: null, press: null };
    }
    case 'select': {
      // Someone else pressed it while we were stepping up: no need.
      if (!r.pressed && car.stops.includes(r.dest)) {
        go(r, 'settle');
        return stand(FACE_PANEL);
      }
      const w = reachWeight(r.t);
      let press: NpcAct['press'] = null;
      if (!r.pressed && r.t >= PRESS_AT) {
        r.pressed = true;
        if (presses) press = 'floor';
      }
      if (r.t >= REACH_SECS) go(r, 'settle');
      return { goTo: null, face: FACE_PANEL, reach: { at: panelButtonAt(car, r.dest === 'pool' ? 'casino' : (r.dest as Exclude<LandingId, 'pool'>)), w }, press };
    }
    case 'settle': {
      const slot = riderSlot(car, r.k);
      if (!near(pos, slot)) return { goTo: slot, face: null, reach: null, press: null };
      go(r, 'ride');
      return stand(FACE_DOORS_IN);
    }
    case 'ride': {
      // Our floor, doors open: out we go (the doors at other floors on the way are for other people).
      if (car.landing === r.dest && car.open > 0.6 && !car.busy) go(r, 'exit');
      // Stuck at the start for an age (nobody could send it): give up and get out.
      else if (car.landing === r.from && car.open > 0.6 && r.t > 45) go(r, 'exit');
      return stand(FACE_DOORS_IN);
    }
    case 'exit': {
      const goal = exitSpot(car, r.k);
      if (near(pos, goal)) {
        go(r, 'done');
        return stand();
      }
      const to = waypoint(car, pos, goal);
      return to ? { goTo: to, face: null, reach: null, press: null } : stand(FACE_DOORS_IN);
    }
    case 'done':
      return stand();
  }
}

/** Riding (or getting out) of `car` with it at their floor: the ones waiting there let them out first. */
export const getsOutHere = (r: NpcRide, carLanding: LandingId) => (r.phase === 'ride' || r.phase === 'exit') && r.dest === carLanding;
