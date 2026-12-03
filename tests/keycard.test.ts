import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { room, type Machine, type Room } from './helpers/sessionnet';
import { ARRIVAL_XS, arrivalSpot, CURB_Z, ENT_WALK, FACADE_Z, REVOLVING } from '../src/client/areas/entranceplan';
import { KeyCard, liftAllowed, NO_KEY, readKey, STALE_MS } from '../src/client/keycard';

/**
 * You arrive by taxi on the curb out front, check in at the front desk (your
 * turn in the line) for your key card, and only with it (or a friend with one
 * in the same elevator) does the elevator take you up to your room.
 */

beforeAll(() => {
  installFakeDom();
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage ??= {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

describe('arriving: on the curb, looking at the hotel', () => {
  it('starts on the sidewalk at the curb edge, facing the hotel doors', () => {
    for (let i = 0; i < ARRIVAL_XS.length; i++) {
      const a = arrivalSpot(i);
      expect(a.z).toBeLessThan(CURB_Z);
      expect(a.z).toBeGreaterThan(CURB_Z - 1.0);
      expect(a.x).toBeGreaterThan(ENT_WALK.x0);
      expect(a.x).toBeLessThan(ENT_WALK.x1);
      // The view (camera down −z at yaw 0) points at the revolving door: north, toward the facade.
      const dir = { x: -Math.sin(a.yaw), z: -Math.cos(a.yaw) };
      expect(dir.z).toBeLessThan(-0.6);
      const toDoor = { x: REVOLVING.x - a.x, z: FACADE_Z - a.z };
      const len = Math.hypot(toDoor.x, toDoor.z);
      expect(dir.x * (toDoor.x / len) + dir.z * (toDoor.z / len)).toBeCloseTo(1, 6);
    }
  });

  it('friends arriving together each get their own spot, a step apart', () => {
    const spots = Array.from({ length: 12 }, (_, i) => arrivalSpot(i));
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThan(0.8);
  });
});

describe('the key card', () => {
  it('without one, only the lobby and the casino / pool floor; with one (or a friend with one in the cab), anywhere', () => {
    for (const d of ['entrance', 'casino', 'pool'] as const) expect(liftAllowed(d, { mine: false, friendInCab: false })).toBe(true);
    for (const d of ['promenade', 'bowling', 'suite'] as const) {
      expect(liftAllowed(d, { mine: false, friendInCab: false })).toBe(false);
      expect(liftAllowed(d, { mine: true, friendInCab: false })).toBe(true);
      expect(liftAllowed(d, { mine: false, friendInCab: true })).toBe(true);
    }
    expect(NO_KEY).toBe('You need a room key card for that floor. Check in at the front desk.');
  });

  it('lasts the night in this game, but a reload starts without one', () => {
    const now = 1_800_000_000_000;
    expect(readKey(JSON.stringify({ room: '3201', at: now - 1000 }), now)).toEqual({ room: '3201', at: now - 1000 });
    expect(readKey(JSON.stringify({ room: '3201', at: now - STALE_MS - 1 }), now)).toBeNull();
    expect(readKey('nonsense', now)).toBeNull();
    expect(readKey(null, now)).toBeNull();
    let t = now;
    localStorage.removeItem('palazzo-lago.keycard');
    const k = new KeyCard(() => t);
    expect(k.has).toBe(false);
    k.give();
    expect(new KeyCard(() => t + 3600_000).has).toBe(false);
    t += 3600_000;
    expect(k.has).toBe(true);
    t += STALE_MS + 1;
    expect(k.has).toBe(false);
    expect(new KeyCard(() => t).has).toBe(false);
  });
});

async function liftsFor(ms: Machine[], keys: boolean[]) {
  const { Elevators } = await import('../src/client/areas/elevators');
  const { LiftSync } = await import('../src/client/net/liftsync');
  const std = () => new THREE.MeshStandardMaterial();
  const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
  return ms.map((m, i) => {
    const toasts: string[] = [];
    const sounds: string[] = [];
    const rest = anything() as Record<string, unknown>;
    const sound = new Proxy(
      {},
      {
        get: (_t, k) => (k === 'play' ? (s: string) => sounds.push(s) : rest[k as string]),
      },
    );
    const e = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, sound as never, m.player as never, (t) => toasts.push(t), [
      { id: 'casino', doorX: 42, zs: [2.2, 4.75] },
      { id: 'suite', doorX: 600, zs: [3.4] },
      { id: 'entrance', doorX: 307, zs: [-6.2] },
      { id: 'promenade', doorX: 900, zs: [0] },
      { id: 'bowling', doorX: -400, zs: [0] },
    ]);
    e.hasKey = () => keys[i];
    const sync = new LiftSync(m.session, e);
    return { m, e, sync, toasts, sounds };
  });
}

const run = (r: Room, frames: number, each?: (dt: number) => void) => {
  for (let i = 0; i < frames; i++) {
    r.step(1);
    each?.(1 / 60);
  }
};

describe('the elevator and your key card (the real Elevators)', () => {
  it('without one, Room 3201, the Promenade and the lanes refuse (a buzz and why); the lobby still goes', async () => {
    const r = await room([{ x: 40.6, z: 2.2 }], 'mesh');
    const [a] = await liftsFor(r.ms, [false]);
    const each = (dt: number) => a.e.update(dt);
    a.e.call(a.e.cars[0]);
    run(r, 200, each);
    r.ms[0].moveTo(43.0, 2.4);
    run(r, 5, each);
    a.e.go(a.e.cars[0], 'suite');
    expect(a.toasts.at(-1)).toBe(NO_KEY);
    expect(a.sounds).toContain('denied');
    run(r, 400, each);
    expect(r.ms[0].player.feet().x).toBeLessThan(50);
    // The Promenade and the lanes too (the same message); the lobby still goes.
    for (const d of ['promenade', 'bowling'] as const) {
      a.toasts.length = 0;
      a.e.go(a.e.cars[0], d);
      expect(a.toasts.at(-1)).toBe(NO_KEY);
    }
    a.e.go(a.e.cars[0], 'entrance');
    expect(a.toasts.at(-1)).not.toBe(NO_KEY);
  });

  it('with one, up you go', async () => {
    const r = await room([{ x: 40.6, z: 2.2 }], 'mesh');
    const [a] = await liftsFor(r.ms, [true]);
    const each = (dt: number) => a.e.update(dt);
    a.e.call(a.e.cars[0]);
    run(r, 200, each);
    r.ms[0].moveTo(43.0, 2.4);
    run(r, 5, each);
    a.e.go(a.e.cars[0], 'suite');
    expect(a.toasts.at(-1)).toBe('Going up to Room 3201');
    run(r, 600, each);
    expect(r.ms[0].player.feet().x).toBeGreaterThan(590);
  });

  it('a friend with a key card in the same car takes you both up; one outside it does not', async () => {
    const r = await room(
      [
        { x: 40.6, z: 2.2 },
        { x: 40.6, z: 3.2 },
      ],
      'mesh',
    );
    const [a, b] = await liftsFor(r.ms, [false, true]);
    const each = (dt: number) => {
      a.e.update(dt);
      b.e.update(dt);
    };
    a.e.call(a.e.cars[0]);
    run(r, 200, each);
    // You're in the car; your friend with the card is still out on the landing: no.
    r.ms[0].moveTo(43.0, 2.4);
    run(r, 30, each);
    a.e.go(a.e.cars[0], 'suite');
    expect(a.toasts.at(-1)).toBe(NO_KEY);
    // They step in too: now it goes, and you both ride.
    r.ms[1].moveTo(43.4, 2.0);
    run(r, 30, each);
    a.e.go(a.e.cars[0], 'suite');
    run(r, 900, each);
    expect(r.ms[0].player.feet().x).toBeGreaterThan(590);
    expect(r.ms[1].player.feet().x).toBeGreaterThan(590);
  });
});

describe('the key card comes from the front desk, on your turn in line (lobbydesk.ts)', () => {
  async function desk(at: [number, number]) {
    const { FrontDesk } = await import('../src/client/areas/lobbydesk');
    const { Person } = await import('../src/client/people');
    const { LINES } = await import('../src/client/areas/lobbyplan');
    let T = 1796096380;
    const feet = new THREE.Vector3(at[0], 0, at[1]);
    const crowd = {
      now: 0,
      add: (_k: string, look: never, pos: THREE.Vector3) => {
        const p = new Person('watch', look);
        p.pos.copy(pos);
        return p;
      },
      speak() {},
    };
    const toasts: string[] = [];
    const key = {
      has: false,
      room: '3201',
      give() {
        this.has = true;
      },
    };
    const d = new FrontDesk(
      {
        crowd: crowd as never,
        player: { feet: () => feet } as never,
        interaction: { register() {} } as never,
        now: () => T,
        ding() {},
        toast: (t) => toasts.push(t),
        keyCard: key,
      },
      new THREE.Group(),
    );
    d.populate();
    const step = (s: number) => {
      for (let i = 0; i < s * 60; i++) {
        T += 1 / 60;
        crowd.now += 1 / 60;
        d.update(1 / 60, feet, true);
      }
    };
    return { d, feet, key, toasts, step, head: LINES.main.queue };
  }

  it('walking straight up to the desk: please wait in line, no key', async () => {
    const { d, key, toasts, step } = await desk([299.6, -13.0]);
    step(1);
    d.checkIn();
    expect(key.has).toBe(false);
    expect(toasts.at(-1)).toMatch(/wait in the check-in line/);
  });

  it('wait at the front of the line, get called up, walk up: the key card', async () => {
    const { d, feet, key, toasts, step, head } = await desk([0, 0]);
    feet.set(head.xs[0] - 0.25, 0, head.zs[0]);
    for (let i = 0; i < 40 && !d.yourTurn; i++) step(1);
    expect(d.yourTurn).toBe(true);
    expect(toasts.some((t) => /front desk waves you up/.test(t))).toBe(true);
    // Up to the desk, and check in.
    feet.set(299.6, 0, -13.0);
    step(2);
    d.checkIn();
    // (The clerk checks on your room a moment first: "it's ready, here's your key card", then the card.)
    for (let i = 0; i < 16 && !key.has; i++) step(1);
    expect(key.has).toBe(true);
    expect(toasts.at(-1)).toMatch(/Key card for room 3201/);
  });
});
