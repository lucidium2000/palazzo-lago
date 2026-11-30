import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { room, type Machine, type Room } from './helpers/sessionnet';
import { BOARD_M, cabSlot, doorFront, inCab, npcsRideTo, ridersOf, stepToward, strangersIn, waypoint, withYou } from '../src/client/crewlift';

/**
 * Nobody in your room unless they rode up with you: your crew walk into the
 * car after you (only those close by), and only the ones in the cab when it
 * leaves arrive; guests and staff never ride up to Room 3201; friends are
 * where they really are, and their crews only where they took them.
 */

beforeAll(() => installFakeDom());

const CAR = { x: 42, z: 2.2, open: 1 };

describe('crewlift: who walks in, the way in and out, who rides', () => {
  it('slots are inside the cab, the doorway is the only way through, shut doors stop them', () => {
    for (let i = 0; i < 4; i++) expect(inCab(CAR, cabSlot(CAR, i))).toBe(true);
    const outside = { x: 37, z: -1 };
    // On the landing: to the front of the doors first, then in.
    expect(waypoint(CAR, outside, cabSlot(CAR, 0))).toEqual(doorFront(CAR));
    expect(waypoint(CAR, doorFront(CAR), cabSlot(CAR, 0))).toEqual(cabSlot(CAR, 0));
    expect(waypoint({ ...CAR, open: 0 }, doorFront(CAR), cabSlot(CAR, 0))).toBeNull();
    // And out again, through the doors.
    const out = waypoint(CAR, cabSlot(CAR, 1), outside)!;
    expect(out.x).toBeLessThan(CAR.x - 0.6);
    expect(Math.abs(out.z - CAR.z)).toBeLessThan(0.01);
    expect(waypoint({ ...CAR, open: 0.2 }, cabSlot(CAR, 1), outside)).toBeNull();
  });

  it('only the boys close by come along', () => {
    expect(withYou(CAR, { x: 38, z: 2 })).toBe(true);
    expect(withYou(CAR, { x: CAR.x - 0.7 - BOARD_M - 0.5, z: 2.2 })).toBe(false);
    expect(withYou(CAR, { x: 600, z: 2 })).toBe(false);
    const p = { x: 0, z: 0 };
    expect(stepToward(p, { x: 3, z: 4 }, 1, 1)).toBeCloseTo(4);
    expect(p.x).toBeCloseTo(0.6);
  });

  it('who rides is who stands in the cab; guests never ride up to your room', () => {
    const people = [cabSlot(CAR, 0), { x: CAR.x - 0.6, z: CAR.z }, cabSlot(CAR, 2)];
    expect(ridersOf(CAR, people)).toEqual([people[0], people[2]]);
    expect(npcsRideTo('suite')).toBe(false);
    for (const l of ['casino', 'pool', 'promenade', 'entrance', 'bowling'] as const) expect(npcsRideTo(l)).toBe(true);
    const inSuite = (p: { x: number }) => p.x > 583;
    const mate = { pos: { x: 601, z: 3 }, driven: false };
    const friend = { pos: { x: 595, z: 0 }, driven: true };
    const stray = { pos: { x: 594, z: 1 }, driven: false };
    const downstairs = { pos: { x: 30, z: 1 }, driven: false };
    expect(strangersIn([mate, friend, stray, downstairs], inSuite, [mate])).toEqual([stray]);
  });
});

/** A stand-in crowd for one machine's crew (the boys are people it adds), stepped like the real one. */
function crewCrowd() {
  const people: { pos: THREE.Vector3; yaw: number; moving: number; walkPhase: number; speed: number; driven: boolean; onUpdate?: (p: unknown, dt: number) => void; cheer: number; look: unknown }[] = [];
  return {
    people,
    add: (_role: string, look: unknown, at: THREE.Vector3, yaw: number) => {
      const p = { pos: at.clone(), yaw, moving: 0, walkPhase: 0, speed: 1, driven: false, cheer: 0, look };
      people.push(p);
      return p;
    },
    setLook() {},
    step(dt: number) {
      for (const p of people) p.onUpdate?.(p, dt);
    },
  };
}

async function liftsFor(ms: Machine[]) {
  const { Elevators } = await import('../src/client/areas/elevators');
  const { LiftSync } = await import('../src/client/net/liftsync');
  const { Crew } = await import('../src/client/crew');
  const std = () => new THREE.MeshStandardMaterial();
  const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
  return ms.map((m) => {
    const toasts: string[] = [];
    const e = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, anything(), m.player as never, (t) => toasts.push(t), [
      { id: 'casino', doorX: 42, zs: [2.2, 4.75] },
      { id: 'suite', doorX: 600, zs: [3.4] },
    ]);
    const sync = new LiftSync(m.session, e);
    const crowd = crewCrowd();
    const world = { settle: () => null };
    const crew = new Crew(crowd as never, world as never, m.player as never, anything(), anything(), () => ({}) as never);
    // (No chatter in a test: the boys' idle lines are far off.)
    (crew as unknown as { idleIn: number }).idleIn = 1e9;
    // Wired as main.ts does.
    e.holders = () => crew.inTransit();
    e.boarders = (car) => crew.boarding(car);
    crew.lift = () => e.carAt(m.player.feet());
    e.onRide = (_dest, info) => crew.rideAlong(info.from, info.to);
    crew.update(0);
    return { m, e, sync, crowd, crew, toasts };
  });
}

const run = (r: Room, frames: number, each?: (dt: number) => void) => {
  for (let i = 0; i < frames; i++) {
    r.step(1);
    each?.(1 / 60);
  }
};

describe('up to Room 3201 (the real Elevators and Crew)', () => {
  it('your crew close by walk in after you (the doors wait for them) and ride; one far off stays; a guest in the car stays downstairs', async () => {
    const r = await room([{ x: 40.6, z: 2.2 }], 'mesh');
    const [a] = await liftsFor(r.ms);
    const [b0, b1, b2] = a.crew.buddies;
    a.crew.relocate(b0.person, new THREE.Vector3(38.5, 0, 2.2));
    a.crew.relocate(b1.person, new THREE.Vector3(38.5, 0, 2.2));
    // Rocco is over by the tables, nowhere near.
    a.crew.relocate(b2.person, new THREE.Vector3(10, 0, -6));
    // A guest has wandered into the car too.
    const guest = { pos: new THREE.Vector3(43.9, 0, 1.6) };
    a.e.passengers = () => [guest];
    const each = (dt: number) => {
      a.e.update(dt);
      a.crew.update(dt);
      a.crowd.step(dt);
    };
    a.e.call(a.e.cars[0]);
    run(r, 200, each);
    expect(a.e.cars[0].open).toBeGreaterThan(0.9);
    // Step in and press Room 3201 straight away: the boys are still on the landing.
    r.ms[0].moveTo(43.0, 2.4);
    run(r, 5, each);
    a.e.go(a.e.cars[0], 'suite');
    expect(a.toasts.at(-1)).toBe('Going up to Room 3201');
    for (const b of [b0, b1]) expect(inCab(a.e.cars[0], b.person.pos)).toBe(false);
    // The doors hold for them; they walk in; then the car goes.
    run(r, 60, each);
    expect(a.e.cars[0].open).toBeGreaterThan(0.5);
    run(r, 900, each);
    expect(r.ms[0].player.feet().x).toBeGreaterThan(600);
    // Dev and Mikey rode up (in the cab, then out after you once you step out); Rocco didn't; nor did the guest.
    for (const b of [b0, b1]) expect(b.person.pos.x).toBeGreaterThan(599);
    expect(b2.person.pos.x).toBeLessThan(20);
    expect(guest.pos.x).toBeLessThan(50);
    // You step out into the room: they follow you out and wait by the doors.
    r.ms[0].moveTo(596, 2);
    run(r, 400, each);
    for (const b of [b0, b1]) {
      expect(b.person.pos.x).toBeLessThan(600);
      expect(b.person.pos.x).toBeGreaterThan(595);
      expect(inCab(a.e.cars[2], b.person.pos)).toBe(false);
    }
  });

  it('step in and out again without riding: the boys walk back to where they were', async () => {
    const r = await room([{ x: 40.6, z: 2.2 }], 'mesh');
    const [a] = await liftsFor(r.ms);
    const b0 = a.crew.buddies[0];
    a.crew.relocate(b0.person, new THREE.Vector3(38, 0, 2.2));
    const home = b0.person.pos.clone();
    const each = (dt: number) => {
      a.e.update(dt);
      a.crew.update(dt);
      a.crowd.step(dt);
    };
    a.e.call(a.e.cars[0]);
    run(r, 200, each);
    r.ms[0].moveTo(43, 2.4);
    run(r, 300, each);
    expect(inCab(a.e.cars[0], b0.person.pos)).toBe(true);
    r.ms[0].moveTo(39, 4.5);
    run(r, 400, each);
    expect(b0.person.pos.distanceTo(home)).toBeLessThan(0.1);
  });

  it('across machines: friends who ride up together are there, with the crew that rode; nobody else is', async () => {
    const { CrewSync } = await import('../src/client/net/crewsync');
    // A (host) by car 0 with his crew; B (a friend) already in the cab; C over in the casino with his crew.
    const r = await room(
      [
        { x: 40.6, z: 2.2 },
        { x: 43.6, z: 1.8 },
        { x: 20, z: 5 },
      ],
      'star',
    );
    const ls = await liftsFor(r.ms);
    const [A, B, C] = ls;
    for (const b of A.crew.buddies) A.crew.relocate(b.person, new THREE.Vector3(38.5, 0, 2.2));
    for (const b of B.crew.buddies) B.crew.relocate(b.person, new THREE.Vector3(12, 0, -4)); // B came over alone
    for (const b of C.crew.buddies) C.crew.relocate(b.person, new THREE.Vector3(18, 0, 6));
    // Everyone's crew on everyone's machine (its own stand-in crowd for friends' boys).
    const shown = ls.map((l) => {
      const crowd = crewCrowd();
      return { crowd, sync: new CrewSync(l.m.session, l.crew as never, crowd as never) };
    });
    let tick = 0;
    const each = (dt: number) => {
      for (const l of ls) {
        l.e.update(dt);
        l.crew.update(dt);
        l.crowd.step(dt);
      }
      for (const s of shown) s.sync.update(dt);
      if (++tick % 30 === 0) ls.forEach((l) => l.sync.welcome());
    };
    run(r, 20, each);
    A.e.call(A.e.cars[0]);
    run(r, 200, each);
    r.ms[0].moveTo(43, 2.6);
    run(r, 240, each);
    A.e.go(A.e.cars[0], 'suite');
    run(r, 900, each);
    // A and B are up; C isn't.
    expect(r.ms[0].player.feet().x).toBeGreaterThan(600);
    expect(r.ms[1].player.feet().x).toBeGreaterThan(600);
    expect(r.ms[2].player.feet().x).toBeLessThan(45);
    // On every machine: A's boys are in the suite; B's and C's are still downstairs.
    const inSuite = (p: { x: number }) => p.x > 583;
    for (const b of A.crew.buddies) expect(inSuite(b.person.pos)).toBe(true);
    for (const l of [B, C]) for (const b of l.crew.buddies) expect(inSuite(b.person.pos)).toBe(false);
    for (const [k, s] of shown.entries()) {
      for (const [id, owner] of [
        ['p0', A],
        ['p1', B],
        ['p2', C],
      ] as const) {
        if (owner === ls[k]) continue;
        const boys = s.sync.buddiesOf(id);
        expect(boys.length).toBe(3);
        for (const p of boys) expect(inSuite(p.pos)).toBe(owner === A);
      }
    }
    // And B sees A up there (and A sees B): friends are where they really are.
    expect(Number(r.ms[1].session.friendList().find((f) => f.id === 'p0')!.state.x)).toBeGreaterThan(600);
    expect(Number(r.ms[0].session.friendList().find((f) => f.id === 'p1')!.state.x)).toBeGreaterThan(600);
  });
});
