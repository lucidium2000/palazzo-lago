import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { room, type Machine } from './helpers/sessionnet';
import { ENT_CARS } from '../src/client/areas/entranceplan';
import { DEPTH, HALF, insideCab, type LandingId } from '../src/client/areas/liftlogic';
import { guest, guestPose, LIFT_SECS, LINES, liftArrival, liftOf } from '../src/client/areas/lobbyplan';
import { World } from '../src/client/world';

/**
 * Nobody walks through the Lobby's elevators. The guests who check in at the
 * front desk head for the lifts and take one up the way you do: walk to the
 * call button and press it (it lights), wait beside the doors, step in once
 * the car's there with its doors open, press their floor and ride up; they
 * never walk into (or vanish into) shut doors. And shut doors are solid for
 * everyone walking about; open, they're not.
 */

beforeAll(() => installFakeDom());

const LANDINGS = [
  { id: 'casino' as const, doorX: 42, zs: [2.2, 4.75, 7.25, 9.8] },
  { id: 'suite' as const, doorX: 600, zs: [3.4] },
  { id: 'promenade' as const, doorX: -600, zs: [-1.3, 1.3] },
  { id: 'entrance' as const, doorX: ENT_CARS.doorX, zs: ENT_CARS.zs },
  { id: 'bowling' as const, doorX: -281, zs: [-1.3, 1.3] },
];

function fakePlayer(at: THREE.Vector3) {
  const rig = new THREE.Group();
  rig.position.copy(at);
  return { rig, feet: () => rig.position.clone(), inXR: false, crouch: { drop: 0 }, current: null as unknown };
}

async function lobby(feet: THREE.Vector3, m?: Machine) {
  const { Elevators } = await import('../src/client/areas/elevators');
  const { LiftSync } = await import('../src/client/net/liftsync');
  const { NpcLifts } = await import('../src/client/npclifts');
  const { FrontDesk } = await import('../src/client/areas/lobbydesk');
  const { Person } = await import('../src/client/people');
  const std = () => new THREE.MeshStandardMaterial();
  const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
  const player = (m?.player as ReturnType<typeof fakePlayer> | undefined) ?? fakePlayer(feet);
  const lifts = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, anything(), player as never, () => {}, LANDINGS);
  // (Shared with the room, as main.ts does: net/liftsync.ts.)
  if (m) new LiftSync(m.session, lifts);
  const world = new World();
  // (The lobby's floor up to its east wall, the lifts' landing: as entrance.ts registers it.)
  world.addWalkable(289.3, ENT_CARS.doorX - 0.05, -14, -0.32);
  lifts.registerWorld(world);
  let T = 1796096380;
  let uid = 100;
  const people: InstanceType<typeof Person>[] = [];
  const crowd = {
    now: 0,
    time: 0,
    people,
    add: (_k: string, look: never, pos: THREE.Vector3) => {
      const p = new Person('watch', look);
      p.pos.copy(pos);
      p.uid = uid++;
      people.push(p);
      return p;
    },
    speak() {},
  };
  const riders = new NpcLifts({ crowd: crowd as never, lifts, world, players: () => [player.feet(), ...lifts.others()] });
  lifts.passengers = () => people;
  lifts.holders = () => riders.inTransit();
  lifts.boarders = (car) => riders.boarding(car);
  // Wired as main.ts does.
  const deskLifts = {
    ride: (p: never, i: number, dest: LandingId, done: () => void) => {
      const car = lifts.cars.find((c) => c.landing === 'entrance' && c.index === i);
      return !!car && riders.ride(p, car.slot, dest, done);
    },
    riding: (p: never) => riders.riding(p),
    aboard: (p: never) => riders.aboard(p),
    cancel: (p: never) => riders.cancel(p),
  };
  const desk = new FrontDesk(
    {
      crowd: crowd as never,
      player: player as never,
      interaction: { register: () => {} } as never,
      now: () => T,
      ding() {},
      keyCard: { has: true, room: '3201', give() {} },
      lifts: () => deskLifts,
    },
    new THREE.Group(),
  );
  desk.populate();
  const guests = [...desk.pools.main, ...desk.pools.vip];
  const at = { lobby: true };
  const step = (dt: number) => {
    T += dt;
    crowd.now += dt;
    crowd.time += dt;
    // (As entrance.ts: the desk runs while you're in the lobby; leaving it puts its people away, but for anyone going up in a car.)
    const here = player.feet().x > 200 && player.feet().x < 500;
    if (here) desk.update(dt, player.feet(), true);
    else if (at.lobby) desk.away();
    at.lobby = here;
    for (const p of people) p.onUpdate?.(p, dt);
    riders.update(dt);
    lifts.update(dt);
  };
  return { lifts, riders, desk, guests, step, player, world, now: () => T };
}

/** In a car's shaft or cab (past its door line, the doors' own thickness included). */
const inFootprint = (car: { x: number; z: number }, p: { x: number; z: number }) => p.x > car.x - 0.05 && p.x < car.x + DEPTH + 0.2 && Math.abs(p.z - car.z) < HALF + 0.05;

describe('the check-in guests and the lifts (the schedule)', () => {
  it('walk off to beside the bank, not up to (or into) its doors, and the schedule gives them time to ride', () => {
    for (let k = 0; k < 40; k++) {
      const g = guest(LINES.main, k);
      expect(g.lift).toEqual(liftOf(k));
      expect(g.gone - g.atLift).toBeCloseTo(LIFT_SECS, 6);
      const [ax, az] = liftArrival(g.lift!.car);
      const end = guestPose(g, g.atLift + 1);
      expect(end.phase).toBe('lift');
      expect(Math.hypot(end.x - ax, end.z - az)).toBeLessThan(0.01);
      for (let t = g.done; t < g.gone; t += 0.25) {
        const p = guestPose(g, t);
        expect(p.x, `guest ${k} at ${t - g.done}s`).toBeLessThan(ENT_CARS.doorX - 1);
      }
    }
    // Diamond guests go out the front: no lift.
    expect(guest(LINES.vip, 3).lift).toBeNull();
  });
});

describe('the check-in guests and the lifts (the real cars, the desk, the riders)', () => {
  it('over minutes in the lobby: press the call button, wait, in only through open doors, ride up; never in a shaft otherwise, never gone at the doors', async () => {
    const L = await lobby(new THREE.Vector3(301.5, 0, -8.5));
    const entrance = L.lifts.cars.filter((c) => c.landing === 'entrance');
    const prev = new Map<unknown, { x: number; z: number; away: boolean; in: number }>();
    const bad: string[] = [];
    let wentUp = 0;
    let pressedSeen = 0;
    const rodeFrom = new Set<number>();
    const dt = 1 / 30;
    const MINUTES = 5;
    for (let f = 0; f < MINUTES * 60 * 30; f++) {
      L.step(dt);
      for (const c of entrance) if (c.hall.up) pressedSeen++;
      const riding = new Map(L.riders.riders.map((r) => [r.person, r]));
      // Whoever's on their way up is there to see, at the bank or in a car (not walking in from nowhere).
      for (const r of L.riders.riders) if (r.person.away || Math.hypot(r.person.pos.x - ENT_CARS.doorX, r.person.pos.z + 5) > 8) bad.push(`${r.u} riding (${r.phase}) from ${r.person.pos.x.toFixed(1)},${r.person.pos.z.toFixed(1)}`);
      for (const p of L.guests) {
        const was = prev.get(p);
        const carIn = p.away ? -1 : L.lifts.cars.findIndex((c) => inFootprint(c, p.pos));
        if (carIn >= 0) {
          const car = L.lifts.cars[carIn];
          const r = riding.get(p);
          if (!r || !['board', 'select', 'settle', 'ride', 'exit'].includes(r.phase)) bad.push(`${p.uid} in car ${carIn} not riding (${r?.phase}) at ${p.pos.x.toFixed(2)},${p.pos.z.toFixed(2)}`);
          // Stepped in this frame: only through open doors of a car that's there.
          if (was && !was.away && was.in !== carIn && (car.open < 0.6 || L.lifts.busy(car))) bad.push(`${p.uid} into car ${carIn} through doors ${car.open.toFixed(2)} open (busy ${L.lifts.busy(car)})`);
          if (r) rodeFrom.add(p.uid);
        }
        // Gone: only from inside a shut car (never at the doors, or anywhere in the lobby near the lifts).
        if (was && !was.away && p.away) {
          wentUp++;
          const shutIn = L.lifts.cars.some((c) => insideCab(c, was) && c.open < 0.05);
          if (was.x > ENT_CARS.doorX - 6 && was.z < 0 && !shutIn) bad.push(`${p.uid} vanished at ${was.x.toFixed(2)},${was.z.toFixed(2)} (not shut in a car)`);
        }
        prev.set(p, { x: p.pos.x, z: p.pos.z, away: p.away, in: carIn });
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    // Guests really did go up (a few a minute: one leaves the desk every 17 s), pressing the button (lit), through the cars.
    expect(wentUp).toBeGreaterThanOrEqual(MINUTES * 2);
    expect(rodeFrom.size).toBeGreaterThanOrEqual(MINUTES * 2);
    expect(pressedSeen).toBeGreaterThan(0);
  }, 120_000);

  it('a player in the doorway or standing by the call button: they wait for the doors and go round you, never through the shaft', async () => {
    // You stand right at the bank, by the first car's call button.
    const L = await lobby(new THREE.Vector3(ENT_CARS.doorX - 0.75, 0, ENT_CARS.zs[0] + 1.3));
    const bad: string[] = [];
    let near = 0;
    for (let f = 0; f < 3 * 60 * 30; f++) {
      L.step(1 / 30);
      const riding = new Map(L.riders.riders.map((r) => [r.person, r]));
      const you = L.player.feet();
      for (const p of L.guests) {
        if (p.away) continue;
        if (Math.hypot(p.pos.x - you.x, p.pos.z - you.z) < 0.5) near++;
        const c = L.lifts.cars.find((c) => inFootprint(c, p.pos));
        if (c && !riding.has(p)) bad.push(`${p.uid} in a car, not riding`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(near).toBe(0);
  }, 120_000);
});

describe('with friends (the room shares the cars; the host decides the rides)', () => {
  it("a friend in the lobby, the host upstairs: the guests there still call the shared cars, are sent up by the host's word, and never walk through them", async () => {
    const r = await room([
      { x: 36, z: 6 },
      { x: 301.5, z: -8.5 },
    ]);
    const [H, G] = await Promise.all(r.ms.map((m) => lobby(m.player.feet(), m)));
    const bad: string[] = [];
    let wentUp = 0;
    let hostSawOpen = 0;
    const prev = new Map<unknown, { x: number; z: number; away: boolean }>();
    for (let f = 0; f < 3 * 60 * 60; f++) {
      r.step(1);
      H.step(1 / 60);
      G.step(1 / 60);
      for (const c of H.lifts.cars) if (c.landing === 'entrance' && c.open > 0.9) hostSawOpen++;
      const riding = new Map(G.riders.riders.map((x) => [x.person, x]));
      for (const p of G.guests) {
        const was = prev.get(p);
        const c = p.away ? undefined : G.lifts.cars.find((c) => inFootprint(c, p.pos));
        if (c && !riding.has(p)) bad.push(`${p.uid} in a car, not riding`);
        if (c && was && !was.away && !inFootprint(c, was) && c.open < 0.6) bad.push(`${p.uid} in through shut doors`);
        if (was && !was.away && p.away) {
          wentUp++;
          if (was.x > ENT_CARS.doorX - 6 && was.z < 0 && !G.lifts.cars.some((c) => insideCab(c, was) && c.open < 0.05)) bad.push(`${p.uid} vanished at ${was.x.toFixed(2)},${was.z.toFixed(2)}`);
        }
        prev.set(p, { x: p.pos.x, z: p.pos.z, away: p.away });
      }
    }
    expect(bad.slice(0, 8)).toEqual([]);
    expect(wentUp).toBeGreaterThanOrEqual(4);
    // The host's cars opened for them too (the calls went through the room): the same cars for everyone.
    expect(hostSawOpen).toBeGreaterThan(0);
  }, 180_000);
});

describe('riding up with a guest from the lobby', () => {
  it('step into their car: they ride with you (not gone while you can see them), walk out at their floor, gone only once you are away', async () => {
    const L = await lobby(new THREE.Vector3(301.5, 0, -8.5));
    // The next guest off to the lifts: you go and stand in the car they'll take.
    let r = L.riders.riders[0];
    for (let i = 0; i < 60 * 30 && !r; i++) {
      L.step(1 / 30);
      r = L.riders.riders[0];
    }
    expect(r).toBeTruthy();
    const car = L.lifts.cars[r.car];
    const g = r.person;
    L.player.rig.position.set(car.x + 1.9, 0, car.z + 0.3);
    let rode = false;
    for (let i = 0; i < 90 * 30; i++) {
      L.step(1 / 30);
      const you = L.player.feet();
      // Never gone while they're beside you.
      expect(g.away && Math.hypot(g.pos.x - you.x, g.pos.z - you.z) < 4, `gone beside you (${L.riders.riders.find((x) => x.person === g)?.phase})`).toBe(false);
      if (you.x < 200) rode = true;
      if (rode && !L.riders.riding(g)) break;
      if (rode && L.riders.riders.find((x) => x.person === g)?.phase === 'done') break;
    }
    expect(rode).toBe(true);
    // Out at their floor, off the car, walking off (out of the cab, on the landing).
    for (let i = 0; i < 20 * 30; i++) L.step(1 / 30);
    expect(g.away).toBe(false);
    const there = L.lifts.cars.find((c) => c.landing === r.dest && Math.hypot(c.x - g.pos.x, c.z - g.pos.z) < 8)!;
    expect(there).toBeTruthy();
    expect(L.lifts.cars.some((c) => inFootprint(c, g.pos))).toBe(false);
    // You walk off: they're gone (put away for the desk's next guest).
    L.player.rig.position.set(0, 0, -30);
    for (let i = 0; i < 30; i++) L.step(1 / 30);
    expect(L.riders.riding(g)).toBe(false);
    expect(g.away).toBe(true);
  }, 120_000);
});

describe('shut elevator doors are solid for people walking about', () => {
  it('a guest walking about cannot step through a shut door (open: they can); you are kept on your side by the elevators themselves', async () => {
    const L = await lobby(new THREE.Vector3(290, 0, -10));
    const car = L.lifts.cars.find((c) => c.landing === 'entrance')!;
    const at = (dx: number) => L.world.isFree(car.x + dx, car.z, 0.22, true);
    expect(L.lifts.doorBlocks(car.slot)).toBe(true);
    expect(at(0.05)).toBe(false);
    expect(at(-0.25)).toBe(false);
    // (For you the shut doors aren't a world obstacle: soft; elevators.ts keeps you on your side.)
    expect(L.world.isFree(car.x + 0.05, car.z, 0.22, false)).toBe(true);
    L.lifts.call(car);
    for (let i = 0; i < 120; i++) L.lifts.update(1 / 30);
    expect(car.open).toBeGreaterThan(0.9);
    expect(L.lifts.doorBlocks(car.slot)).toBe(false);
    expect(at(0.05)).toBe(true);
    expect(at(0.9)).toBe(true);
    // A walker heading in from the landing with the doors shut stops at them (World.move with seats: guests).
    for (let i = 0; i < 600 && car.open > 0; i++) L.lifts.update(1 / 30);
    expect(car.open).toBe(0);
    let [x, z] = [car.x - 1.2, car.z];
    for (let i = 0; i < 200; i++) {
      const [nx, nz] = L.world.move(x, z, 0.02, 0, 0.22, true);
      if (!L.world.isFree(nx, nz, 0.22, true)) break;
      [x, z] = [nx, nz];
    }
    expect(x).toBeLessThan(car.x - 0.1);
  });
});
