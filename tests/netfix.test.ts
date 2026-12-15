import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crowdLimit, ROOM_SHARE } from '../src/client/people';
import { MAX_PLAYERS } from '../src/client/net/party';
import { roomPeerId, succession, yieldsTo } from '../src/client/net/star';
import { anything, installFakeDom } from './helpers/fakedom';
import { fakePerson, room, type Machine, type Opts, type Room } from './helpers/sessionnet';
import { peerRoom, settle, type PeerMachine, type PeerRoom } from './helpers/peernet';

/**
 * Bugs from a night with three friends on v287 (the WebRTC star):
 *
 *  - The third player in was invisible: the crowd kept room for one friend's
 *    body (plus their crew), so the second friend's avatar never got one.
 *  - The elevators said "busy" forever once the host had gone: a guest's
 *    floor press waited for a host that would never answer.
 *  - The room ended with its host: now the others elect a new one (lowest
 *    slot), it re-opens the room, everyone reconnects and carries on; a guest
 *    whose line blinks comes back in the same slot.
 */

beforeAll(() => installFakeDom());

// ---------------------------------------------------------------------------
// A crowd as full as the real one gets (the venue's people up to its own capacity)
// ---------------------------------------------------------------------------

/** The venue's own people (staff, guests): what a real game's crowd holds before anyone joins (v287: 97 of 101 on 'mobile'). */
const VENUE = 95;

/** A crowd with the real one's limits (people.ts crowdLimit), already full of the venue's people, your crew, the guards and the limo driver. */
function fullCrowd() {
  const max = VENUE + ROOM_SHARE;
  const people: unknown[] = [];
  const crowd = {
    people,
    add(role: string, _l: unknown, p: THREE.Vector3, y: number) {
      if (people.length >= crowdLimit(role as never, false, max, 0)) return null;
      const x = fakePerson(p, y);
      people.push(x);
      return x;
    },
    setLook() {},
    react() {},
  };
  for (let i = 0; i < VENUE; i++) crowd.add('watch', null, new THREE.Vector3(), 0);
  for (let i = 0; i < 3; i++) crowd.add('buddy', null, new THREE.Vector3(), 0);
  for (let i = 0; i < 2; i++) crowd.add('guard', null, new THREE.Vector3(), 0);
  // The opening's limo driver (his own place in the room's share).
  if (people.length < crowdLimit('watch', false, max, 0, true)) people.push(fakePerson(new THREE.Vector3(), 0));
  return crowd;
}

/** Every machine sees every other player: a body (an avatar in the crowd) where they stand. */
function expectAllVisible(ms: Machine[]) {
  for (const m of ms) {
    const fr = m.session.friendList();
    const others = ms.filter((o) => o !== m);
    expect(fr.map((f) => f.id).sort(), `${m.id} sees`).toEqual(others.map((o) => o.id).sort());
    for (const o of others) {
      const f = fr.find((x) => x.id === o.id)!;
      expect(f.person, `${m.id} has a body for ${o.id}`).not.toBeNull();
      expect(Number(f.state.x)).toBeCloseTo(o.player.feet().x, 1);
      expect(Number(f.state.z)).toBeCloseTo(o.player.feet().z, 1);
    }
  }
}

describe('everyone sees everyone (the third player was invisible)', () => {
  it("the crowd keeps a body for every friend who can join, and their crew, on top of the venue's people", () => {
    const max = VENUE + ROOM_SHARE;
    // The venue's own never eat into the room's share...
    expect(crowdLimit('watch', false, max, 0)).toBe(VENUE);
    expect(crowdLimit('watch', true, max, 0)).toBe(VENUE);
    // ...which is your crew (3), the guards (2), and 7 friends with their crews (7 × 4).
    // (+ 1: the opening's limo driver.)
    expect(ROOM_SHARE).toBe(3 + 2 + 1 + (MAX_PLAYERS - 1) * 4);
    const c = fullCrowd();
    for (let i = 0; i < (MAX_PLAYERS - 1) * 4; i++) expect(c.add('buddy', null, new THREE.Vector3(), 0)).not.toBeNull();
    expect(c.add('buddy', null, new THREE.Vector3(), 0)).toBeNull();
  });

  const crowded: Opts = { crowd: () => fullCrowd() };
  const far = [
    { x: 0, z: 0 },
    { x: 150, z: 20 },
    { x: -60, z: 40 },
    { x: 200, z: -80 },
  ];
  for (const shape of ['star', 'mesh'] as const)
    for (const n of [3, 4])
      it(`${n} players (${shape}), in a full crowd, some far apart: each sees all the others`, async () => {
        const r = await room(far.slice(0, n), shape, crowded);
        r.step(120);
        expectAllVisible(r.ms);
      });

  it('a late joiner while the others are far apart (star), and a friend who leaves gives their body to the next one in', async () => {
    const r = await room(far.slice(0, 3), 'star', crowded);
    r.step(60);
    const late = await r.join({ x: 30, z: -30 });
    r.step(120);
    expectAllVisible(r.ms);
    // Two come and go, over and over: bodies are reused, never run out.
    for (let k = 0; k < 6; k++) {
      r.leave(r.ms[r.ms.length - 1]);
      r.step(30);
      await r.join({ x: 10 * k, z: 5 });
      r.step(60);
    }
    expectAllVisible(r.ms);
    expect(r.ms.includes(late)).toBe(false);
  });

  it('a friend who came in while the crowd was full gets a body as soon as there is room', async () => {
    let room1 = 1;
    const tight: Opts = {
      crowd: () => ({
        add: (_k: string, _l: unknown, p: THREE.Vector3, y: number) => (room1-- > 0 ? fakePerson(p, y) : null),
        setLook() {},
      }),
    };
    const r = await room([{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 6, z: 0 }], 'star', tight);
    r.step(30);
    expect(r.ms.some((m) => m.session.friendList().some((f) => !f.person))).toBe(true);
    room1 = 100;
    r.step(120);
    expectAllVisible(r.ms);
  });
});

// ---------------------------------------------------------------------------
// The real WebRTC star (net/star.ts) on an in-memory PeerJS
// ---------------------------------------------------------------------------

describe('the WebRTC star, for real (net/star.ts on an in-memory broker)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const n of [3, 4])
    it(`${n} players join one after another, far apart: each sees all the others`, async () => {
      const r = await peerRoom([{ x: 0, z: 0 }, { x: 150, z: 20 }, { x: -60, z: 40 }, { x: 200, z: -80 }].slice(0, n), { crowd: () => fullCrowd() });
      await r.run(2);
      expectAllVisible(r.ms);
      // One batch per guest per tick from the host (the relay), not a packet per friend.
      for (const m of r.ms) expect(m.star.debug.role).toBe(m === r.ms[0] ? 'host' : 'guest');
    });

  it('a friend standing still in the lobby when the host steps in is still seen (packets heard before the session listened)', async () => {
    const r = await peerRoom([{ x: 0, z: 0 }, { x: 4, z: 0 }]);
    const { Star } = await import('../src/client/net/star');
    // A guest's transport opens: the host hears their state before... (here: a third, whose session starts late).
    const star = await settle(Star.open('TEST', false, r.broker.factory, { self: 'late' }));
    star.publish({ s: { name: 'Late', host: false, look: 0, x: 9, z: 9, yaw: 0, pitch: 0, moving: 0, seat: null, chips: 0 }, e: [] });
    await r.run(1);
    const heard: string[] = [];
    star.onRemote((id) => heard.push(id));
    expect(heard.sort()).toEqual(['p0', 'p1']);
    star.leave();
  });

  /** The room's host now (by the sessions). */
  const hostOf = (r: PeerRoom) => r.ms.filter((m) => m.session.host).map((m) => m.id);

  async function migrated(r: PeerRoom, leaving: PeerMachine, how: 'close' | 'vanish') {
    const slotsBefore = Object.fromEntries(r.ms.filter((m) => m !== leaving).map((m) => [m.id, m.session.slot]));
    if (how === 'close') r.close(leaving);
    else r.vanish(leaving);
    // Nobody vanishes from anyone's room meanwhile (a hiccup, not a goodbye)...
    for (let s = 0; s < 4; s++) {
      await r.run(0.5);
      for (const m of r.ms) for (const o of r.ms) if (o !== m) expect(m.session.friendList().some((f) => f.id === o.id)).toBe(true);
    }
    await r.run(how === 'close' ? 6 : 16);
    return slotsBefore;
  }

  for (const how of ['close', 'vanish'] as const)
    it(`the host ${how === 'close' ? 'closes the tab' : 'vanishes (asleep, network gone)'}: the lowest slot hosts, everyone reconnects, slots and the games' runner carry on`, async () => {
      const { TableAuthority } = await import('../src/client/net/authority');
      const r = await peerRoom([{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 150, z: 20 }, { x: -60, z: 40 }]);
      const auths = new Map(r.ms.map((m) => [m.id, new TableAuthority(m.session)]));
      for (const m of r.ms) m.tick.push((dt) => auths.get(m.id)!.update(dt));
      await r.run(1);
      for (const a of auths.values()) expect(a.id).toBe('p0');
      const [old] = r.ms;
      const slots = await migrated(r, old, how);
      expect(slots).toEqual({ p1: 1, p2: 2, p3: 3 });
      // p1 had the lowest slot: they host now; everyone else is their guest.
      expect(hostOf(r)).toEqual(['p1']);
      expect(r.ms.map((m) => m.star.debug.role)).toEqual(['host', 'guest', 'guest']);
      for (const m of r.ms) expect(m.star.debug.hostId).toBe('p1');
      // The old host is gone for everyone; the rest see each other where they are.
      await r.run(1);
      expectAllVisible(r.ms);
      // Colours stay (the new host keeps theirs too).
      for (const m of r.ms) expect(m.session.slot).toBe(slots[m.id as 'p1']);
      for (const m of r.ms) for (const f of m.session.friendList()) expect(f.color).toBe(r.ms.find((o) => o.id === f.id)!.session.color);
      // Told who left and who hosts now.
      expect(r.ms[1].log.toasts).toContain('P0 left: P1 is hosting now');
      expect(r.ms[0].log.toasts).toContain("P0 left: you're hosting now");
      expect(r.ms[1].log.toasts.filter((t) => t === 'P0 left the casino')).toEqual([]);
      // The games' runner went to the new host.
      for (const m of r.ms) expect(auths.get(m.id)!.id).toBe('p1');
      // Chat still reaches everyone (through the new hub).
      r.ms[2].session.say('still here');
      await r.run(1);
      for (const m of r.ms.slice(0, 2)) expect(m.log.said).toContain('P3: still here');
      if (how === 'close') {
        // The old host comes back (opens the game again with the code): a guest now.
        const back = await r.join({ x: 1, z: 1 }, 'p0');
        await r.run(2);
        expect(back.session.host).toBe(false);
        expect(back.star.debug.hostId).toBe('p1');
        expectAllVisible(r.ms);
        expect(hostOf(r)).toEqual(['p1']);
      }
    }, 120000);

  it('a host that went to sleep wakes up: it finds the room went on without it and joins as a guest', async () => {
    const r = await peerRoom([{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 10, z: 0 }]);
    const old = r.ms[0];
    await migrated(r, old, 'vanish');
    expect(hostOf(r)).toEqual(['p1']);
    // (Its id is still the broker's: the new host is on the successor id.)
    expect(r.broker.peers.get(roomPeerId('TEST', 0))).toBeDefined();
    // It wakes: network back, its game runs again.
    r.broker.cut.clear();
    r.ms.unshift(old);
    await r.run(20);
    expect(old.session.host).toBe(false);
    expect(old.star.debug.hostId).toBe('p1');
    expect(hostOf(r)).toEqual(['p1']);
    await r.run(2);
    expectAllVisible(r.ms);
  }, 120000);

  it("a guest's line blinks for a few seconds: they're back in the same slot, and nobody saw them leave", async () => {
    const r = await peerRoom([{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 10, z: 0 }]);
    const g = r.ms[2];
    const slot = g.session.slot;
    r.broker.blink((g.star as unknown as { peer: never }).peer, 3000);
    await r.run(12);
    expect(g.star.debug.role).toBe('guest');
    expect(g.session.slot).toBe(slot);
    expect(hostOf(r)).toEqual(['p0']);
    for (const m of r.ms) expect(m.log.toasts.some((t) => /left/.test(t))).toBe(false);
    expectAllVisible(r.ms);
    // A guest who leaves for good is gone for everyone at once (they said goodbye).
    r.close(g);
    await r.run(1);
    for (const m of r.ms) expect(m.session.friendList().map((f) => f.id)).not.toContain('p2');
  }, 120000);
});

describe('the host election (net/star.ts)', () => {
  it('lowest slot first, ties and the unlisted by id; the old host never', () => {
    expect(succession({ a: 0, d: 3, b: 1, c: 2 }, 'a')).toEqual(['b', 'c', 'd']);
    expect(succession({ a: 0, z: 1 }, 'a', ['y'])).toEqual(['z', 'y']);
    expect(succession({}, null, ['q', 'p'])).toEqual(['p', 'q']);
  });
  it('two hosts: more guests keep the room, then the lower room id', () => {
    expect(yieldsTo({ n: 0, k: 0 }, { n: 2, k: 1 })).toBe(true);
    expect(yieldsTo({ n: 2, k: 1 }, { n: 0, k: 0 })).toBe(false);
    expect(yieldsTo({ n: 1, k: 1 }, { n: 1, k: 0 })).toBe(true);
    expect(roomPeerId('7K2F')).toBe('palazzo-lago-7k2f');
    expect(roomPeerId('7K2F', 2)).toBe('palazzo-lago-7k2f-2');
  });
});

// ---------------------------------------------------------------------------
// Elevators with no host to answer
// ---------------------------------------------------------------------------

describe('the elevators never stay "busy" for want of a host', () => {
  async function lifts(ms: Machine[]) {
    const { Elevators } = await import('../src/client/areas/elevators');
    const { LiftSync } = await import('../src/client/net/liftsync');
    const std = () => new THREE.MeshStandardMaterial();
    const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
    return ms.map((m) => {
      const toasts: string[] = [];
      const e = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, anything(), m.player as never, (t) => toasts.push(t), [
        { id: 'casino', doorX: 42, zs: [2.2, 4.75] },
        { id: 'suite', doorX: 600, zs: [3.4] },
      ]);
      const sync = new LiftSync(m.session, e);
      return { m, e, sync, toasts };
    });
  }
  const rides = (e: unknown) => (e as { rides: { id: number; car: { slot: number } }[] }).rides;
  const spots = [
    { x: 43.2, z: 2.0 },
    { x: 43.6, z: 2.5 },
    { x: 40.5, z: 3.5 },
  ];

  it("the host's game stalled (a headset asleep, a hidden tab) and still has a ride on: its refusal is stale, the guest goes anyway", async () => {
    const r: Room = await room(spots, 'star');
    const ls = await lifts(r.ms);
    let tick = 0;
    // The host's elevators don't run at all (its frames stopped); its network still answers.
    const each = () => {
      ls.slice(1).forEach((l) => l.e.update(1 / 60));
      if (++tick % 30 === 0) ls.forEach((l) => l.sync.welcome());
    };
    const run = (n: number) => {
      for (let i = 0; i < n; i++) {
        r.step(1);
        each();
      }
    };
    run(10);
    ls[2].e.call(ls[2].e.cars[0]);
    run(200);
    // B rides to the suite and back: done on B's and C's machines, stuck on the host's.
    ls[1].e.go(ls[1].e.cars[0], 'suite');
    run(700);
    expect(rides(ls[0].e).length).toBe(1);
    expect(rides(ls[1].e).length).toBe(0);
    expect(ls[1].m.player.feet().x).toBeGreaterThan(600);
    // C steps into a car (on its own machine) and presses: the host says no (its ride is "on"), C sees it's over and goes.
    const car = ls[2].e.cars[0];
    ls[2].e.call(car);
    run(200);
    ls[2].m.moveTo(car.x + 0.6, car.z);
    ls[2].e.go(car, 'suite');
    run(30);
    expect(rides(ls[2].e).map((x) => x.car.slot)).toEqual([0]);
    expect(ls[2].toasts.filter((t) => /busy/.test(t))).toEqual([]);
  });

  it('the host vanished (WebRTC star): a floor press waits a moment, then the guest runs the ride itself; with nobody hosting at all it goes at once', async () => {
    vi.useFakeTimers();
    try {
      const r = await peerRoom(spots);
      const ls = await lifts(r.ms);
      for (const l of ls) l.m.tick.push((dt) => l.e.update(dt));
      await r.run(0.5);
      ls[1].e.call(ls[1].e.cars[0]);
      await r.run(3);
      // The host vanishes. B, in the cab, presses a floor straight away: no answer comes...
      r.vanish(r.ms[0]);
      ls.shift();
      await r.run(0.2);
      ls[0].e.go(ls[0].e.cars[0], 'suite');
      await r.run(1);
      expect(rides(ls[0].e).length).toBe(0);
      // ...so within a few seconds B decides it, and the ride is on (and C sees it, once the room's back together).
      await r.run(2.5);
      expect(rides(ls[0].e).map((x) => x.car.slot)).toEqual([0]);
      expect(ls[0].toasts.filter((t) => /busy/.test(t))).toEqual([]);
      await r.run(20);
      expect(ls[0].m.player.feet().x).toBeGreaterThan(600);
      // The room's back with a host (B, lowest slot): rides go through it again.
      expect(r.ms[0].session.host).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  }, 120000);

  it('a mesh room whose host left: the next in line hosts, and the lifts answer to them', async () => {
    const r: Room = await room(spots, 'mesh');
    const ls = await lifts(r.ms);
    const run = (n: number) => {
      for (let i = 0; i < n; i++) {
        r.step(1);
        ls.forEach((l) => l.e.update(1 / 60));
      }
    };
    run(10);
    r.leave(r.ms[0]);
    ls.shift();
    run(30);
    // p1 (slot 1) hosts now, on every machine's say-so.
    expect(r.ms.map((m) => m.session.host)).toEqual([true, false]);
    expect(r.ms[1].log.toasts).toContain('P0 left: P1 is hosting now');
    ls[1].e.call(ls[1].e.cars[0]);
    run(200);
    ls[1].m.moveTo(ls[1].e.cars[0].x + 0.6, ls[1].e.cars[0].z);
    ls[1].e.go(ls[1].e.cars[0], 'suite');
    run(20);
    expect(rides(ls[1].e).length).toBe(1);
    expect(rides(ls[0].e).map((x) => x.id)).toEqual(rides(ls[1].e).map((x) => x.id));
    expect(rides(ls[1].e)[0].id).toBeLessThan(1e6);
  });
});

describe("the party's clock through a change of host (party/roomclock.ts)", () => {
  it('a guest who takes over keeps the room on the old host\'s time, and the others stay on it', async () => {
    const { RoomClock } = await import('../src/client/party/roomclock');
    // Wall clocks: the old host's is the room's; B runs 5 s ahead of it, C 2 s behind.
    let t = 1_000_000;
    const host = new RoomClock(() => t);
    const b = new RoomClock(() => t + 5000);
    const c = new RoomClock(() => t - 2000);
    /** One packet each way between a host clock and a guest clock (instant network). */
    const exchange = (h: InstanceType<typeof RoomClock>, hid: string, g: InstanceType<typeof RoomClock>, gid: string) => {
      for (let i = 0; i < 4; i++) {
        g.tick(0.5);
        h.tick(0.5);
        const gs = { ...g.fields(false) };
        h.hear([{ id: gid, state: gs }], hid, true);
        t += 20;
        const hs = { host: true, ...h.fields(true) };
        g.hear([{ id: hid, state: hs }], gid, false);
      }
    };
    for (let k = 0; k < 4; k++) {
      exchange(host, 'A', b, 'B');
      exchange(host, 'A', c, 'C');
    }
    expect(b.now()).toBeCloseTo(host.now(), -2);
    expect(c.now()).toBeCloseTo(host.now(), -2);
    // A leaves; B hosts. C keeps sampling, now against B: still the same room time.
    const before = c.offset;
    for (let k = 0; k < 6; k++) exchange(b, 'B', c, 'C');
    expect(Math.abs(c.offset - before)).toBeLessThan(100);
    expect(c.now()).toBeCloseTo(t, -2);
  });
});
