import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { room, type Machine, type Room } from './helpers/sessionnet';
import { Anger, FIGHT_AT, temperament } from '../src/client/fight/anger';

/**
 * More of the shared world on real Sessions over a simulated network: what a
 * player does to a guest shows on every machine (net/npcsync.ts `npr`), the
 * piano is heard and its keys go down for everyone (net/pianosync.ts), and
 * the elevators carry friends together (net/liftsync.ts, the real Elevators).
 */

beforeAll(() => installFakeDom());

const run = (r: Room, frames: number, each?: (dt: number) => void) => {
  for (let i = 0; i < frames; i++) {
    r.step(1);
    each?.(1 / 60);
  }
};

describe('guests react the same for everyone (npcsync npr)', () => {
  /** A guest as every machine has them (same uid and role: crowd numbering is shared). */
  const guest = () =>
    ({ uid: 7, role: 'wander', pos: new THREE.Vector3(2, 0, 3), driven: false, gaspT: 0, attendUntil: 0, angry: 0, seated: false }) as unknown as import('../src/client/people').Person;

  async function setup(shape: 'mesh' | 'star') {
    const { NpcSync } = await import('../src/client/net/npcsync');
    const r = await room(
      [
        { x: 0, z: 3 },
        { x: 4, z: 3 },
        { x: 2, z: 6 },
      ],
      shape,
    );
    const ms = r.ms.map((m: Machine) => {
      const p = guest();
      const shoves: { ux: number; uz: number; dist: number }[] = [];
      const angered: { kind: string; power: number }[] = [];
      const splashes: number[] = [];
      const sync = new NpcSync({
        session: m.session,
        dialogue: { onSpeak: null, hear: () => 0 } as never,
        crowd: { people: [p], now: 0 } as never,
        bodies: { shove: (_p: unknown, ux: number, uz: number, dist: number) => shoves.push({ ux, uz, dist }) } as never,
        sound: anything(),
        feet: () => m.player.feet(),
        fights: { provokedByFriend: (_p, kind, power) => angered.push({ kind, power }) },
        splash: () => splashes.push(1),
      });
      return { m, p, sync, shoves, angered, splashes };
    });
    return { r, ms };
  }

  for (const shape of ['mesh', 'star'] as const)
    it(`a shove, a soaking and a thrown thing on one machine: the guest takes it on all of them (${shape})`, async () => {
      const { r, ms } = await setup(shape);
      const [a, b, c] = ms;
      // A (standing west of them) shoves the guest: fights.provoke → onProvoke → npr.
      a.sync.provoked(a.p, 'pushed', 0.8);
      run(r, 20);
      for (const x of [b, c]) {
        expect(x.angered).toEqual([{ kind: 'pushed', power: 0.8 }]);
        // Stumbles away from A (A is at x 0, they're at x 2: pushed toward +x).
        expect(x.shoves.length).toBe(1);
        expect(x.shoves[0].ux).toBeGreaterThan(0.9);
        expect(x.sync.provokedLog.at(-1)).toMatchObject({ kind: 'pushed', uid: 7, from: 'p0' });
      }
      expect(a.angered.length).toBe(0);
      // B soaks them: a flinch and a splash everywhere else.
      b.sync.provoked(b.p, 'doused', 0.5);
      run(r, 20);
      for (const x of [a, c]) {
        expect(x.p.gaspT).toBeGreaterThan(0.5);
        expect(x.splashes.length).toBe(1);
        expect(x.angered.at(-1)).toEqual({ kind: 'doused', power: 0.5 });
      }
      // C hits them with a thrown bottle.
      c.sync.provoked(c.p, 'hit', 0.4);
      run(r, 20);
      for (const x of [a, b]) expect(x.angered.at(-1)).toEqual({ kind: 'hit', power: 0.4 });
    });

  it("a friend's provocations wind a guest up here too, but only the machine that tips them over starts the fight", () => {
    const a = new Anger(temperament('sal'));
    for (let i = 0; i < 10; i++) a.addQuiet('pushed', 1);
    expect(a.level).toBeLessThan(FIGHT_AT);
    expect(a.level).toBeGreaterThan(0.9);
    // Then one more of yours, here: that's the one that boils over.
    expect(a.add('pushed', 1)).toBe(true);
    // The crew never get wound up.
    const crew = new Anger(temperament('crew'));
    crew.addQuiet('punched', 1);
    expect(crew.level).toBe(0);
  });
});

describe('the piano for everyone (pianosync)', () => {
  function stubPiano() {
    const heard: { id: string; midi: number; vel: number; delay: number }[] = [];
    const pedal: boolean[] = [];
    const knocked: number[][] = [];
    const atBench = new Set<string>();
    const down = new Map<number, number>();
    return {
      heard,
      pedal,
      knocked,
      atBench,
      down,
      onNote: null as ((m: number, v: number) => void) | null,
      onPedal: null as ((on: boolean) => void) | null,
      onKnock: null as ((x: number, z: number, p: number) => void) | null,
      remote(id: string, midi: number, vel: number, delay: number) {
        heard.push({ id, midi, vel, delay });
        // The key goes down (and up) as Piano.remote holds it.
        down.set(midi, Math.max(0, (down.get(midi) ?? 0) + (vel > 0 ? 1 : -1)));
      },
      remotePedal: (_id: string, on: boolean) => pedal.push(on),
      knockedByFriend: (x: number, z: number, p: number) => knocked.push([x, z, p]),
      setFriendAt: (id: string, at: boolean) => (at ? atBench.add(id) : atBench.delete(id)),
      onBench: () => false,
      dropFriend(_id: string, notes: Iterable<number>) {
        for (const n of notes) down.set(n, 0);
      },
    };
  }

  for (const shape of ['mesh', 'star'] as const)
    it(`a chord played on one machine sounds on every other, in order, keys down while held (${shape})`, async () => {
      const { PianoSync } = await import('../src/client/net/pianosync');
      const r = await room(
        [
          { x: -8, z: 2 },
          { x: -7, z: 3 },
          { x: -6, z: 2 },
        ],
        shape,
      );
      const pianos = r.ms.map(() => stubPiano());
      const syncs = r.ms.map((m, i) => new PianoSync(m.session, pianos[i] as never));
      const each = (dt: number) => syncs.forEach((s) => s.update(dt));
      run(r, 10, each);
      const a = pianos[1];
      // B plays C-E-G with the pedal down, holds, then lets go.
      a.onPedal!(true);
      for (const [m, v] of [
        [60, 90],
        [64, 80],
        [67, 70],
      ])
        a.onNote!(m, v);
      run(r, 20, each);
      for (const k of [0, 2]) {
        const p = pianos[k];
        expect(p.heard.map((h) => [h.id, h.midi, h.vel])).toEqual([
          ['p1', 60, 90],
          ['p1', 64, 80],
          ['p1', 67, 70],
        ]);
        expect(p.pedal).toEqual([true]);
        expect([60, 64, 67].map((m) => p.down.get(m))).toEqual([1, 1, 1]);
        // Played a beat behind, in the same rhythm.
        for (const h of p.heard) expect(h.delay).toBeGreaterThanOrEqual(0);
      }
      for (const m of [60, 64, 67]) a.onNote!(m, 0);
      a.onPedal!(false);
      run(r, 20, each);
      for (const k of [0, 2]) expect([60, 64, 67].map((m) => pianos[k].down.get(m))).toEqual([0, 0, 0]);
      // A pushes the pianist off his bench: he's knocked off on every machine.
      pianos[0].onKnock!(0.6, 0.8, 0.7);
      run(r, 20, each);
      for (const k of [1, 2]) expect(pianos[k].knocked).toEqual([[0.6, 0.8, 0.7]]);
    });
});

describe('riding the elevator together (liftsync + the real Elevators)', () => {
  async function lifts(r: Room) {
    const { Elevators } = await import('../src/client/areas/elevators');
    const { LiftSync } = await import('../src/client/net/liftsync');
    const std = () => new THREE.MeshStandardMaterial();
    const mats = new Proxy({}, { get: (_t, k) => (k === 'glow' ? () => std() : std()) });
    return r.ms.map((m) => {
      const toasts: string[] = [];
      const e = new Elevators(new THREE.Scene(), {} as never, mats as never, { register: (x: unknown) => x } as never, anything(), m.player as never, (t) => toasts.push(t), [
        { id: 'casino', doorX: 42, zs: [2.2, 4.75] },
        { id: 'suite', doorX: 600, zs: [3.4] },
      ]);
      const sync = new LiftSync(m.session, e);
      return { m, e, sync, toasts };
    });
  }

  it('two friends in the cab ride it together; one waiting outside stays; a friend who walks in mid-ride sees it', async () => {
    const r = await room(
      [
        { x: 43.2, z: 2.0 },
        { x: 43.6, z: 2.5 },
        { x: 40.5, z: 3.5 },
      ],
      'star',
    );
    const ls = await lifts(r);
    let tick = 0;
    const each = (dt: number) => {
      ls.forEach((l) => l.e.update(dt));
      // (The host's welcome runs off a half-second timer in the game.)
      if (++tick % 30 === 0) ls.forEach((l) => l.sync.welcome());
    };
    run(r, 10, each);
    // C (outside) calls car 0: its doors open on every machine.
    ls[2].e.call(ls[2].e.cars[0]);
    run(r, 200, each);
    for (const l of ls) expect(l.e.cars[0].open).toBeGreaterThan(0.9);
    // B (a guest, inside) presses Room 3201: the host decides, and the same ride starts everywhere.
    ls[1].e.go(ls[1].e.cars[0], 'suite');
    run(r, 20, each);
    const rides = ls.map((l) => (l.e as unknown as { rides: { id: number; car: { slot: number } }[] }).rides.map((x) => [x.id, x.car.slot]));
    expect(rides[0]).toEqual([[1, 0]]);
    expect(rides[1]).toEqual(rides[0]);
    expect(rides[2]).toEqual(rides[0]);
    // Someone walks in while it's on its way: the host's snapshot has it.
    const late = await r.join({ x: 40, z: 6 });
    const lateLift = (await lifts({ ...r, ms: [late] }))[0];
    ls.push(lateLift);
    run(r, 60, each);
    expect((lateLift.e as unknown as { rides: { id: number }[] }).rides.map((x) => x.id)).toEqual([1]);
    run(r, 400, each);
    // A and B are up in the suite now (both machines moved their own player); C isn't.
    for (const k of [0, 1]) expect(ls[k].m.player.feet().x).toBeGreaterThan(600);
    expect(ls[2].m.player.feet().x).toBeLessThan(45);
    // And each sees the other there (their avatars follow their published state).
    const bOnA = ls[0].m.session.friendList().find((f) => f.id === 'p1')!;
    expect(Number(bOnA.state.x)).toBeGreaterThan(600);
    const aOnC = ls[2].m.session.friendList().find((f) => f.id === 'p0')!;
    expect(Number(aOnC.state.x)).toBeGreaterThan(600);
    // Every machine agrees the ride is over.
    for (const l of ls) expect((l.e as unknown as { rides: unknown[] }).rides.length).toBe(0);
  });
});
