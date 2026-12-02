import * as THREE from 'three';
import type { Elevators } from './areas/elevators';
import { callSpot, dirTo, waitSpot, riderSlot, exitSpot, type XZ } from './areas/liftdispatch';
import { inDoorway, insideCab, type LandingId } from './areas/liftlogic';
import { stepAround } from './crewlift';
import { handTo } from './gestures';
import { getsOutHere, GIVE_UP_SECS, newRide, npcStep, type CarView, type NpcRide } from './npcride';
import type { Crowd, Person } from './people';
import { clearLine, type RouteWorld } from './routes';

/**
 * Guests taking the lifts between the floors they walk (the casino floor's
 * hotel lobby and pool deck, and the Promenade), like anyone would: they
 * walk up, press the call button (their hand goes out to it, and it lights),
 * wait beside the doors, let whoever's getting out out, step in, press their
 * floor, ride, and walk out at their floor (npcride.ts has the steps).
 * Follow one in and you ride with them: press your own floor and the car
 * stops at theirs first if it's on the way.
 *
 * The room's host decides who goes where (a few at a time, now and then, at
 * a bank someone is near), and everyone hears it (Elevators.assignNpc), so
 * the same guests ride for everyone; the buttons they press are the host's,
 * so the lights match too.
 */

/** Riders at a time (all lifts), and in one car. */
export const MAX_RIDERS = 4;
const PER_CAR = 3;
/** A new trip now and then (s). */
const EVERY = [16, 32] as const;
/** Only from a bank someone's near (m), and only guests this close to it (who can walk straight there). */
const NEAR_PLAYER = 32;
const NEAR_BANK = 15;

/** Where guests ride from, and to: the floors they walk (the Promenade, and the casino floor's two banks). */
const TRIPS: Partial<Record<LandingId, LandingId[]>> = {
  casino: ['promenade'],
  pool: ['promenade'],
  promenade: ['casino', 'casino', 'pool'],
};

interface Run {
  r: NpcRide;
  p: Person;
  /** The car they're standing in, or last stood in (slot). */
  at: number;
  /** The hand out to a button. */
  reachAt: THREE.Vector3;
  reachW: number;
  prevPose: Person['onPose'];
}

export interface NpcLiftDeps {
  crowd: Crowd;
  lifts: Elevators;
  world: RouteWorld;
  /** Where the players are (you and friends): trips start at banks someone can see. */
  players(): XZ[];
  /** Not to be sent anywhere (your crew, say). */
  keep?(p: Person): boolean;
  /** Fewer riders (phones and Quest 2). */
  max?: number;
}

export class NpcLifts {
  private runs = new Map<number, Run>();
  /** Trips over here that the host hasn't called over yet (not started again meanwhile). */
  private over = new Set<number>();
  private nextAt: number;
  private time = 0;
  private readonly max: number;

  constructor(private d: NpcLiftDeps) {
    this.max = d.max ?? MAX_RIDERS;
    this.nextAt = 8 + Math.random() * 8;
  }

  /** The riders under way (tests and tools). */
  get riders(): readonly { u: number; person: Person; phase: NpcRide['phase']; dest: LandingId }[] {
    return [...this.runs.values()].map((x) => ({ u: x.r.u, person: x.p, phase: x.r.phase, dest: x.r.dest }));
  }

  /** This machine decides (the host, or playing alone). */
  private get host() {
    return !this.d.lifts.net || this.d.lifts.net.host;
  }

  /** Riders walking in or out of a car (idle doors don't shut on them). */
  inTransit(): XZ[] {
    return [...this.runs.values()].filter((x) => x.r.phase === 'board' || x.r.phase === 'select' || x.r.phase === 'settle' || x.r.phase === 'exit').map((x) => x.p.pos);
  }

  /** Riders walking into `car` (its doors wait for them before it leaves). */
  boarding(car: XZ): XZ[] {
    const lifts = this.d.lifts;
    return [...this.runs.values()]
      .filter((x) => {
        const c = lifts.cars[x.r.car];
        return x.r.phase === 'board' && c.x === car.x && c.z === car.z && !insideCab(c, x.p.pos);
      })
      .map((x) => x.p.pos);
  }

  /** Start a trip (the host's pick, or what it told us): `u` rides from the car in `slot` to `dest`. */
  private begin(u: number, slot: number, dest: LandingId): Run | null {
    const lifts = this.d.lifts;
    const p = this.d.crowd.people.find((q) => q.uid === u);
    const car = lifts.cars[slot];
    const dir = car && dirTo(car.landing, dest);
    if (!p || !car || !dir) return null;
    const k = [...this.runs.values()].filter((x) => x.r.car === slot).length;
    const r = newRide(u, slot, car.landing, dest, dir, k);
    const run: Run = { r, p, at: slot, reachAt: new THREE.Vector3(), reachW: 0, prevPose: p.onPose };
    p.steered = true;
    p.route = [];
    p.pause = 0;
    p.chatWith = null;
    // Not near enough to walk straight up (it's a friend's machine: their guests wander differently): they're just there, waiting.
    const spot = callSpot(car);
    if (!this.host && (Math.hypot(p.pos.x - spot.x, p.pos.z - spot.z) > NEAR_BANK + 3 || !clearLine(this.d.world, p.pos.x, p.pos.z, spot.x, spot.z, 0.2))) {
      const w = waitSpot(car, k);
      p.pos.set(w.x, p.pos.y, w.z);
      r.phase = 'wait';
    }
    p.onPose = (q) => {
      run.prevPose?.(q);
      if (run.reachW > 0.001) handTo(q, 'R', run.reachAt, run.reachW);
    };
    this.runs.set(u, run);
    return run;
  }

  /** The trip's over (done, given up, or the host says so): back to wandering, from wherever they are. */
  private end(run: Run) {
    const { p } = run;
    // Still in a car (the host called it off): out on the landing.
    const c = this.d.lifts.cars.find((x) => insideCab(x, p.pos) || inDoorway(x, p.pos));
    if (c) {
      const e = exitSpot(c, run.r.k);
      p.pos.set(e.x, p.pos.y, e.z);
    }
    p.steered = false;
    p.onPose = run.prevPose;
    p.target = null;
    p.prev = null;
    p.route = [];
    p.pause = 1 + Math.random() * 2;
    this.runs.delete(run.r.u);
  }

  /** Host: now and then, someone near a bank someone can see heads up (or down) a floor. */
  private pick() {
    const lifts = this.d.lifts;
    if (this.runs.size >= this.max) return;
    const players = this.d.players();
    const banks = Object.keys(TRIPS) as LandingId[];
    const options: { p: Person; slot: number; dest: LandingId; d: number }[] = [];
    const busy = new Set([...this.runs.values()].map((x) => x.p));
    for (const landing of banks) {
      const cars = lifts.cars.filter((c) => c.landing === landing);
      if (!cars.length) continue;
      const mid = cars[Math.floor(cars.length / 2)];
      if (!players.some((q) => Math.hypot(q.x - mid.x, q.z - mid.z) < NEAR_PLAYER)) continue;
      for (const p of this.d.crowd.people) {
        if (!this.free(p) || busy.has(p)) continue;
        for (const car of cars) {
          const s = callSpot(car);
          const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z);
          if (d > NEAR_BANK || d < 1) continue;
          if (!clearLine(this.d.world, p.pos.x, p.pos.z, s.x, s.z, 0.2)) continue;
          const dests = TRIPS[landing]!.filter((l) => lifts.cars.some((c) => c.landing === l));
          if (!dests.length) continue;
          options.push({ p, slot: car.slot, dest: dests[Math.floor(Math.random() * dests.length)], d });
        }
      }
    }
    if (!options.length) return;
    const o = options[Math.floor(Math.random() * options.length)];
    // Someone already waiting at this bank going the same way: same car.
    const going = [...this.runs.values()].find((x) => lifts.cars[x.r.car].landing === lifts.cars[o.slot].landing && x.r.dest === o.dest && (x.r.phase === 'approach' || x.r.phase === 'press' || x.r.phase === 'wait'));
    const slot = going ? going.r.car : o.slot;
    if ([...this.runs.values()].filter((x) => x.r.car === slot).length >= PER_CAR) return;
    this.take(o.p, slot, o.dest);
    // Sometimes with a friend: someone else close by comes along.
    if (Math.random() < 0.4 && this.runs.size < this.max) {
      const mate = options.find((x) => x.p !== o.p && x.slot === o.slot && Math.hypot(x.p.pos.x - o.p.pos.x, x.p.pos.z - o.p.pos.z) < 6);
      if (mate) this.take(mate.p, slot, o.dest);
    }
  }

  /** Host: send this guest from the car in `slot` to `dest` (the trips it picks, and tests). */
  take(p: Person, slot: number, dest: LandingId) {
    if (this.begin(p.uid, slot, dest)) this.d.lifts.assignNpc(p.uid, slot, dest);
  }

  /** A guest who could take a lift now: on their feet, wandering on their own, not busy with anyone. */
  private free(p: Person): boolean {
    if (p.role !== 'wander' || p.uid < 0 || p.away || p.driven || p.steered || p.seated || p.fight || p.swimHead !== null) return false;
    if (p.talk || p.follow || p.chatWith || p.bag || p.photo || p.pause > 0 || this.d.keep?.(p)) return false;
    // (Talking with you right now: not walking off mid-sentence. The crowd's clock is its own.)
    if (p.attendUntil > (this.d.crowd as unknown as { time: number }).time) return false;
    // Someone walks beside them (a couple): not without them.
    return !this.d.crowd.people.some((o) => o.follow === p);
  }

  /** What `run` sees of the car it's using. */
  private view(run: Run): CarView {
    const lifts = this.d.lifts;
    const { r, p } = run;
    let car = lifts.cars[r.car];
    if (r.phase === 'board' || r.phase === 'select' || r.phase === 'settle' || r.phase === 'ride' || r.phase === 'exit') {
      const inside = lifts.cars.find((c) => insideCab(c, p.pos));
      if (inside) run.at = inside.slot;
      car = r.phase === 'board' ? car : lifts.cars[run.at];
    }
    let exiting = 0;
    for (const o of this.runs.values()) {
      if (o === run || o.at !== car.slot || !getsOutHere(o.r, car.landing)) continue;
      if (insideCab(car, o.p.pos) || inDoorway(car, o.p.pos)) exiting++;
    }
    return { x: car.x, z: car.z, landing: car.landing, open: car.open, hall: car.hall, stops: car.stops, heading: car.heading, busy: lifts.busy(car), exiting };
  }

  update(dt: number) {
    this.time += dt;
    const lifts = this.d.lifts;
    // In step with who the host says is riding.
    for (const u of this.over) if (!lifts.npcRides.has(u)) this.over.delete(u);
    for (const [u, a] of lifts.npcRides) {
      if (this.runs.has(u) || this.over.has(u) || this.begin(u, a.slot, a.dest)) continue;
      if (this.host) lifts.releaseNpc(u);
      else this.over.add(u);
    }
    for (const run of [...this.runs.values()]) if (!lifts.npcRides.has(run.r.u)) this.end(run);
    if (this.host && this.time >= this.nextAt) {
      this.nextAt = this.time + EVERY[0] + Math.random() * (EVERY[1] - EVERY[0]);
      this.pick();
    }
    for (const run of [...this.runs.values()]) this.step(run, dt);
  }

  private step(run: Run, dt: number) {
    const lifts = this.d.lifts;
    const { r, p } = run;
    // A friend's machine: the car left with them (on the host's machine they made it in) while ours was still outside: in they are (the doors are shut).
    const called = lifts.cars[r.car];
    if (!this.host && (r.phase === 'approach' || r.phase === 'press' || r.phase === 'wait' || r.phase === 'board') && lifts.busy(called) && called.open < 0.05 && called.stops.includes(r.dest) && !insideCab(called, p.pos)) {
      const s = riderSlot(called, r.k);
      p.pos.set(s.x, p.pos.y, s.z);
      run.at = called.slot;
      r.phase = 'ride';
      r.t = 0;
    }
    const view = this.view(run);
    const act = npcStep(r, p.pos, view, dt, this.host);
    if (act.press === 'call') lifts.call(called, false, r.dir);
    if (act.press === 'floor') lifts.npcStop(lifts.cars[run.at], r.dest);
    if (act.reach) {
      run.reachAt.set(act.reach.at.x, act.reach.at.y, act.reach.at.z);
      run.reachW = act.reach.w;
    } else run.reachW = 0;
    if (act.goTo) {
      // Around players, never through them (in the doorway, in the cab, at the call plate).
      const left = stepAround(p.pos, act.goTo, Math.max(0.8, p.speed) * 0.95, dt, this.d.players());
      p.moving += ((left > 0.01 ? Math.max(0.8, p.speed) * 0.95 : 0) - p.moving) * Math.min(1, dt * 6);
      p.walkPhase += p.moving * dt * 5.2;
      turn(p, Math.atan2(act.goTo.x - p.pos.x, act.goTo.z - p.pos.z), dt * 7);
    } else {
      p.moving += (0 - p.moving) * Math.min(1, dt * 6);
      if (act.face !== null) turn(p, act.face, dt * 4);
    }
    // Done (or stuck far too long: shut in a car nobody calls): back to wandering.
    if (r.phase === 'done' || r.age > GIVE_UP_SECS + 30) {
      if (this.host) lifts.releaseNpc(r.u);
      else this.over.add(r.u);
      this.end(run);
    }
  }
}

function turn(p: Person, to: number, k: number) {
  let dy = to - p.yaw;
  dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  p.yaw += dy * Math.min(1, k);
}
