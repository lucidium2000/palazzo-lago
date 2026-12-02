import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { room, type Machine, type Room } from './helpers/sessionnet';
import {
  addStop,
  bitsHall,
  boards,
  callButtonAt,
  hallAfterOpen,
  hallBits,
  hallButtons,
  headingFor,
  litRows,
  nextStop,
  panelButtonAt,
  plateButtonAt,
  PLATE,
  readDispatch,
  serveOrder,
} from '../src/client/areas/liftdispatch';
import { insideCab, readSnapshot, type LandingId } from '../src/client/areas/liftlogic';
import { newRide, npcStep, REACH_SECS, type CarView, type NpcPhase } from '../src/client/npcride';
import { NO_KEY } from '../src/client/keycard';

beforeAll(() => installFakeDom());

describe('dispatch: calls, the order floors are served in, the lights', () => {
  it('call buttons: only up at the lobby, only down at the top, both between; a press on the plate picks the button under it', () => {
    expect(hallButtons('entrance')).toEqual({ up: true, down: false });
    expect(hallButtons('suite')).toEqual({ up: false, down: true });
    for (const l of ['casino', 'pool', 'promenade', 'bowling'] as const) expect(hallButtons(l)).toEqual({ up: true, down: true });
    expect(plateButtonAt('casino', 0.05)).toBe('up');
    expect(plateButtonAt('casino', PLATE.h - 0.05)).toBe('down');
    expect(plateButtonAt('entrance', PLATE.h - 0.05)).toBe('up');
    expect(plateButtonAt('suite', 0.02)).toBe('down');
    const car = { x: 42, z: 2.2 };
    expect(callButtonAt(car, 'casino', 'up').y).toBeGreaterThan(callButtonAt(car, 'casino', 'down').y);
  });

  it('serves floors in travel order: on the way first, then back', () => {
    // Going up from the casino with the Promenade, your room and the lobby asked for.
    expect(serveOrder('casino', 'up', ['suite', 'entrance', 'promenade'])).toEqual(['promenade', 'suite', 'entrance']);
    // Going down from the lanes: the casino floor, then the lobby, and only then back up.
    expect(serveOrder('bowling', 'down', ['suite', 'entrance', 'casino'])).toEqual(['casino', 'entrance', 'suite']);
    // Standing: the nearest first.
    expect(nextStop('promenade', null, ['suite', 'casino'])).toBe('casino');
    expect(nextStop('casino', null, ['bowling', 'entrance'])).toBe('entrance');
    expect(nextStop('casino', 'up', [])).toBeNull();
    expect(headingFor('casino', null, ['promenade'])).toBe('up');
  });

  it('a floor goes on the list once, never this floor; lit rows follow the list (the pool deck is the casino button)', () => {
    let stops: LandingId[] = [];
    stops = addStop(stops, 'casino', 'promenade')!;
    expect(stops).toEqual(['promenade']);
    expect(addStop(stops, 'casino', 'promenade')).toBeNull();
    expect(addStop(stops, 'casino', 'casino')).toBeNull();
    expect(addStop(stops, 'casino', 'pool')).toBeNull();
    stops = addStop(stops, 'casino', 'bowling')!;
    expect(litRows(stops)).toEqual(['bowling', 'promenade']);
    expect(litRows(['pool'])).toEqual(['casino']);
    // Served: off the list, dark.
    expect(litRows(stops.filter((s) => s !== 'promenade'))).toEqual(['bowling']);
  });

  it('a call goes dark when the car opens going its way (both when it goes nowhere yet); boarding only a car going your way', () => {
    const both = { up: true, down: true };
    expect(hallAfterOpen(both, 'up')).toEqual({ up: false, down: true });
    expect(hallAfterOpen(both, 'down')).toEqual({ up: true, down: false });
    expect(hallAfterOpen(both, null)).toEqual({ up: false, down: false });
    expect(bitsHall(hallBits({ up: true, down: false }))).toEqual({ up: true, down: false });
    expect(boards('up', 'up', ['bowling'])).toBe(true);
    expect(boards('up', 'down', ['entrance'])).toBe(false);
    expect(boards('down', null, [])).toBe(true);
  });

  it('the panel buttons sit on the panel, in the cab, top to bottom', () => {
    const car = { x: 42, z: 2.2 };
    const top = panelButtonAt(car, 'suite'),
      low = panelButtonAt(car, 'entrance');
    expect(top.y).toBeGreaterThan(low.y);
    expect(insideCab(car, { x: top.x, z: top.z - 0.1 })).toBe(true);
  });
});

/** A stand-in car for one guest's ride: doors that open and shut, a ride that ends at the floor pressed. */
function fakeCar(landing: LandingId): CarView & { want: number } {
  return { x: 42, z: 2.2, landing, open: 0, want: 0, hall: { up: false, down: false }, stops: [], heading: null, busy: false, exiting: 0 };
}

describe("a guest's ride (npcride.ts)", () => {
  it('call, wait, the doors open, the one getting out goes first, in, their floor, ride, out', () => {
    const car = fakeCar('casino');
    const r = newRide(7, 0, 'casino', 'promenade', 'up', 0);
    const pos = { x: 36, z: 3 };
    const seen: NpcPhase[] = [];
    const pressed: string[] = [];
    let reached = 0;
    let rideT = -1;
    let arrived = false;
    const dt = 1 / 30;
    for (let i = 0; i < 30 * 60 && r.phase !== 'done'; i++) {
      const a = npcStep(r, pos, car, dt, true);
      if (seen.at(-1) !== r.phase) seen.push(r.phase);
      if (a.reach && a.reach.w > 0.9) reached++;
      if (a.press === 'call') {
        pressed.push('call');
        car.hall.up = true;
        // The car comes in two seconds, someone getting out.
        car.exiting = 1;
        setTimeout0(() => {
          car.want = 1;
          car.hall.up = false;
        }, 2);
      }
      if (a.press === 'floor') {
        pressed.push('floor');
        car.stops = ['promenade'];
        car.heading = 'up';
        rideT = 3;
      }
      if (a.goTo) {
        const dx = a.goTo.x - pos.x,
          dz = a.goTo.z - pos.z;
        const d = Math.hypot(dx, dz);
        const s = Math.min(d, 1.2 * dt);
        if (d > 1e-6) {
          pos.x += (dx / d) * s;
          pos.z += (dz / d) * s;
        }
      }
      // The doors, the one getting out (gone after a second of open doors), the ride.
      tickTimers(dt);
      car.open = Math.max(0, Math.min(1, car.open + Math.sign(car.want - car.open) * (dt / 1.1)));
      if (car.open > 0.99 && car.exiting && !arrived) setTimeout0(() => (car.exiting = 0), 1);
      if (car.exiting) expect(r.phase === 'board' || r.phase === 'select').toBe(false);
      if (rideT > 0) {
        rideT -= dt;
        if (rideT <= 0) {
          car.want = 0;
          car.busy = true;
        }
      } else if (car.busy && car.open === 0 && !arrived) {
        // Arrived: the car at the other end, where they stand, its doors opening.
        arrived = true;
        expect(insideCab(car, pos)).toBe(true);
        expect(r.phase).toBe('ride');
        car.landing = 'promenade';
        car.busy = false;
        car.stops = [];
        car.want = 1;
      }
    }
    expect(seen).toEqual(['approach', 'press', 'wait', 'board', 'select', 'settle', 'ride', 'exit', 'done']);
    expect(pressed).toEqual(['call', 'floor']);
    // The hand went all the way out, for both presses.
    expect(reached).toBeGreaterThan(2);
    expect(arrived).toBe(true);
    expect(insideCab(car, pos)).toBe(false);
    expect(pos.x).toBeLessThan(car.x - 1.5);
  });

  it('a lit button is not pressed again, nor a floor already lit; a car going the other way is not boarded', () => {
    const car = fakeCar('promenade');
    car.hall.down = true;
    const r = newRide(3, 0, 'promenade', 'casino', 'down', 1);
    const pos = { x: 41, z: 3.1 };
    for (let i = 0; i < 300; i++) {
      const a = npcStep(r, pos, car, 1 / 30, true);
      expect(a.press).toBeNull();
      if (a.goTo) Object.assign(pos, a.goTo);
    }
    expect(r.phase).toBe('wait');
    // The car opens going up (someone's floor above): they stay put.
    car.want = car.open = 1;
    car.stops = ['bowling'];
    car.heading = 'up';
    for (let i = 0; i < 60; i++) npcStep(r, pos, car, 1 / 30, true);
    expect(r.phase).toBe('wait');
    // Then one going down, their floor lit already: in, straight to the back (no press).
    car.stops = ['casino'];
    car.heading = 'down';
    for (let i = 0; i < 300; i++) {
      const a = npcStep(r, pos, car, 1 / 30, true);
      expect(a.press).toBeNull();
      if (a.goTo) Object.assign(pos, a.goTo);
    }
    expect(r.phase).toBe('ride');
    expect(REACH_SECS).toBeGreaterThan(0.5);
  });
});

// A tiny timer queue for the stand-in car (sim time, not wall time).
let timers: { left: number; fn: () => void }[] = [];
function setTimeout0(fn: () => void, secs: number) {
  timers.push({ left: secs, fn });
}
function tickTimers(dt: number) {
  for (const t of timers) t.left -= dt;
  const due = timers.filter((t) => t.left <= 0);
  timers = timers.filter((t) => t.left > 0);
  for (const t of due) t.fn();
}

// --- The real Elevators, a stand-in crowd and the real guests' riders ---------------------------

function guest(uid: number, at: THREE.Vector3) {
  return {
    uid,
    pos: at.clone(),
    yaw: 0,
    moving: 0,
    walkPhase: 0,
    speed: 1,
    role: 'wander',
    away: false,
    driven: false,
    steered: false,
    seated: false,
    fight: null,
    swimHead: null,
    talk: null,
    follow: null,
    chatWith: null,
    bag: false,
    photo: false,
    pause: 0,
    attendUntil: 0,
    route: [] as number[],
    target: null as number | null,
    prev: null as number | null,
    onPose: undefined as unknown,
  };
}

const LANDINGS_AT = [
  { id: 'casino' as const, doorX: 42, zs: [2.2, 4.75] },
  { id: 'suite' as const, doorX: 600, zs: [3.4] },
  { id: 'promenade' as const, doorX: -600, zs: [-1.3, 1.3] },
  { id: 'entrance' as const, doorX: 307, zs: [-6.2] },
  { id: 'bowling' as const, doorX: -281, zs: [-1.3, 1.3] },
];

async function setUp(ms: Machine[], keys: boolean[]) {
  const { Elevators } = await import('../src/client/areas/elevators');
  const { LiftSync } = await import('../src/client/net/liftsync');
  const { NpcLifts } = await import('../src/client/npclifts');
  const std = () => new THREE.MeshStandardMaterial();
  const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
  return ms.map((m, i) => {
    const toasts: string[] = [];
    const e = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, anything(), m.player as never, (t) => toasts.push(t), LANDINGS_AT);
    e.hasKey = () => keys[i];
    const sync = new LiftSync(m.session, e);
    // The same guests on every machine (numbered alike), standing about the casino's lift lobby.
    const people = [guest(11, new THREE.Vector3(37, 0, 3.4)), guest(12, new THREE.Vector3(36.5, 0, 0.5))];
    const crowd = { people, time: 0 };
    const riders = new NpcLifts({ crowd: crowd as never, lifts: e, world: { isFree: () => true, waterAt: () => null }, players: () => [] });
    e.passengers = () => people;
    e.holders = () => riders.inTransit();
    e.boarders = (car) => riders.boarding(car);
    return { m, e, sync, riders, people, toasts };
  });
}

const run = (r: Room, frames: number, each?: (dt: number) => void) => {
  for (let i = 0; i < frames; i++) {
    r.step(1);
    each?.(1 / 60);
  }
};

describe('guests and you in the real elevators', () => {
  it('a guest calls the car (the button lights), waits, rides up and walks out; you follow them in and add your floor: theirs first, then yours', async () => {
    const r = await room([{ x: 39, z: 1.2 }], 'mesh');
    const [a] = await setUp(r.ms, [true]);
    const car = a.e.cars[0];
    const each = (dt: number) => {
      a.riders.update(dt);
      a.e.update(dt);
    };
    const g = a.people[0];
    a.riders.take(g as never, 0, 'promenade');
    // They walk up and press: the up button lights; the car isn't here yet.
    let litSeen = false;
    for (let i = 0; i < 600 && car.open < 0.5; i++) {
      run(r, 1, each);
      if (car.hall.up) litSeen = true;
    }
    expect(litSeen).toBe(true);
    // The doors open: the light's out. They step in and press the Promenade (lit on the panel).
    expect(car.hall.up).toBe(false);
    for (let i = 0; i < 600 && !car.stops.includes('promenade'); i++) run(r, 1, each);
    expect(car.stops).toEqual(['promenade']);
    expect(insideCab(car, g.pos)).toBe(true);
    // You walk in after them and press the lanes (two floors past theirs).
    r.ms[0].moveTo(43.2, 2.0);
    run(r, 5, each);
    a.e.go(car, 'bowling');
    expect(a.toasts.at(-1)).toBe('Going up to Palazzo Lanes');
    expect(car.stops).toEqual(['promenade', 'bowling']);
    // Off it goes: the Promenade first. The guest gets out there; you stay in.
    for (let i = 0; i < 1200 && r.ms[0].player.feet().x > -500; i++) run(r, 1, each);
    expect(r.ms[0].player.feet().x).toBeLessThan(-500);
    const promCar = a.e.cars.find((c) => c.landing === 'promenade' && insideCab(c, r.ms[0].player.feet()))!;
    expect(promCar).toBeTruthy();
    // The Promenade's light went out when it got there; the lanes are still lit.
    expect(promCar.stops).toEqual(['bowling']);
    for (let i = 0; i < 1200 && a.riders.riders.length; i++) run(r, 1, each);
    expect(a.riders.riders.length).toBe(0);
    expect(g.pos.x).toBeLessThan(-601);
    expect(g.steered).toBe(false);
    // And then on up to the lanes with you.
    for (let i = 0; i < 1200 && r.ms[0].player.feet().x < -290; i++) run(r, 1, each);
    expect(r.ms[0].player.feet().x).toBeGreaterThan(-290);
    expect(r.ms[0].player.feet().x).toBeLessThan(-270);
    for (const c of a.e.cars) expect(c.stops).toEqual([]);
  });

  it('without a key card your own press is refused (their floor does not badge you in); the lobby still lights', async () => {
    const r = await room([{ x: 39, z: 1.2 }], 'mesh');
    const [a] = await setUp(r.ms, [false]);
    const car = a.e.cars[0];
    const each = (dt: number) => {
      a.riders.update(dt);
      a.e.update(dt);
    };
    a.riders.take(a.people[0] as never, 0, 'promenade');
    for (let i = 0; i < 1200 && !car.stops.includes('promenade'); i++) run(r, 1, each);
    r.ms[0].moveTo(43.2, 2.0);
    run(r, 5, each);
    a.e.go(car, 'bowling');
    expect(a.toasts.at(-1)).toBe(NO_KEY);
    a.e.go(car, 'promenade');
    expect(a.toasts.at(-1)).toBe(NO_KEY);
    expect(car.stops).toEqual(['promenade']);
    a.e.go(car, 'entrance');
    expect(car.stops).toEqual(['promenade', 'entrance']);
  });

  it('two machines: the host sends the guest, and the friend sees the same lit buttons, floors and rider; a late friend gets them in the snapshot', async () => {
    const r = await room(
      [
        { x: 30, z: 1 },
        { x: 30, z: 2 },
      ],
      'star',
    );
    const ls = await setUp(r.ms, [true, true]);
    const [h, gst] = ls;
    expect(r.ms[0].session.host).toBe(true);
    let tick = 0;
    const each = (dt: number) => {
      for (const l of ls) {
        l.riders.update(dt);
        l.e.update(dt);
      }
      if (++tick % 30 === 0) ls.forEach((l) => l.sync.welcome());
    };
    run(r, 30, each);
    h.riders.take(h.people[0] as never, 0, 'promenade');
    run(r, 20, each);
    // The friend's machine has the same rider.
    expect(gst.e.npcRides.get(11)).toEqual({ slot: 0, dest: 'promenade' });
    expect(gst.riders.riders.map((x) => x.u)).toEqual([11]);
    // The call lights on both; then the floor.
    let both = false;
    for (let i = 0; i < 900 && !h.e.cars[0].stops.length; i++) {
      run(r, 1, each);
      if (h.e.cars[0].hall.up && gst.e.cars[0].hall.up) both = true;
    }
    expect(both).toBe(true);
    run(r, 10, each);
    expect(gst.e.cars[0].stops).toEqual(['promenade']);
    // The guest presses the lobby from in the car too: it goes to the host and comes back lit for both.
    r.ms[1].moveTo(43.4, 2.6);
    run(r, 5, each);
    gst.e.go(gst.e.cars[0], 'entrance');
    run(r, 20, each);
    expect(h.e.cars[0].stops).toEqual(['promenade', 'entrance']);
    expect(gst.e.cars[0].stops).toEqual(['promenade', 'entrance']);
    // The snapshot carries it all, and reads back the same.
    const snap = JSON.parse(JSON.stringify(h.e.snapshot()));
    expect(readSnapshot(snap, h.e.cars.length)).not.toBeNull();
    const x = readDispatch(snap, h.e.cars.length)!;
    expect(x.stops[0]).toEqual(['promenade', 'entrance']);
    expect(x.npcs).toEqual([[11, 0, 'promenade']]);
    expect(readDispatch({ hall: [9], stops: [['moon']] }, 1)).toEqual({ hall: [1], stops: [[]], npcs: [] });
    expect(readDispatch({ hall: [] }, 1)).toBeNull();
    // A machine that only gets the snapshot shows the same.
    const late = (await setUp([r.ms[1]], [true]))[0];
    late.e.applySnapshot(snap);
    expect(late.e.cars[0].stops).toEqual(['promenade', 'entrance']);
    expect(late.e.npcRides.get(11)).toEqual({ slot: 0, dest: 'promenade' });
    // Both ride: the guest's floor first (both machines move them), then the lobby.
    for (let i = 0; i < 1500 && r.ms[1].player.feet().x < 300; i++) run(r, 1, each);
    expect(r.ms[1].player.feet().x).toBeGreaterThan(300);
    for (const l of ls) expect(l.people[0].pos.x).toBeLessThan(-590);
  });
});
