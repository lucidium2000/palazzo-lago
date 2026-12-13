import * as THREE from 'three';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import { describe, expect, it } from 'vitest';
import { ArrivalGuide, VALET_SPEAKER, VALET_WELCOME, type ValetLike } from '../src/client/arrival';
import type { Mission } from '../src/client/missions';
import { elVoice } from '../src/client/cast';
import { lineId } from '../src/client/speech';

/** Arriving at the curb (the valet's welcome) and the night's missions (arrival.ts; the rules: missions.test.ts). */

function guide(o: { has?: boolean; feet?: THREE.Vector3; started?: boolean } = {}) {
  const key = { has: !!o.has };
  const feet = o.feet ?? new THREE.Vector3(302, 0, 5.95);
  const valet: ValetLike = { pos: new THREE.Vector3(304.6, 0, 5.95), yaw: Math.PI / 2, seated: false, look: { height: 1.74 }, waveT: 0, attendUntil: 0, faceYou: null };
  const said: string[] = [];
  const toasts: string[] = [];
  const vr: string[] = [];
  const obj: { label: string | null; watch: string | null } = { label: null, watch: null };
  const paid: [number, string][] = [];
  const parties: [string, number, string | null][] = [];
  let chainDone = 0;
  let live = false;
  let zone = 'entrance';
  let bagZone: string | null = 'entrance';
  let started = o.started ?? true;
  let presenting = false;
  const g = new ArrivalGuide({
    keyCard: key,
    feet: () => feet,
    zone: () => zone,
    bagZone: () => bagZone,
    onEntrance: (x) => x > 250 && x < 350,
    started: () => started,
    presenting: () => presenting,
    valets: () => [valet],
    crowdNow: () => 0,
    speak() {},
    say: (_p, t) => (said.push(t), 2),
    recorded: () => false,
    setObjective: (l, w) => Object.assign(obj, { label: l, watch: w }),
    toast: (t) => toasts.push(t),
    vrInfo: (t) => vr.push(t),
    concertLive: () => live,
    reward: (n, m) => paid.push([n, m.id]),
    celebrate: (m: Mission, n: number, next: Mission | null) => parties.push([m.id, n, next?.id ?? null]),
    chainDone: () => chainDone++,
    marker: { x: 297.9, z: -9.45 },
    scene: new THREE.Scene(),
  });
  return {
    g,
    key,
    feet,
    valet,
    said,
    toasts,
    vr,
    obj,
    paid,
    parties,
    chained: () => chainDone,
    setLive: (v: boolean) => (live = v),
    setZone: (z: string) => (zone = z),
    setBag: (z: string | null) => (bagZone = z),
    start: () => (started = true),
    vrOn: () => (presenting = true),
    run: (s: number) => {
      for (let i = 0; i < Math.round(s * 30); i++) g.update(1 / 30);
    },
  };
}

describe('arriving at the Palazzo Lago (ArrivalGuide)', () => {
  it('the valet near you turns, waves and welcomes you (once), and points you to check in', () => {
    const e = guide({ started: false });
    e.run(2);
    expect(e.said).toEqual([]);
    e.start();
    e.run(2);
    expect(e.said.length).toBe(1);
    expect(e.said[0]).toMatch(/^(Evening, and w|W)elcome to the Palazzo Lago!/);
    expect(e.said[0]).toMatch(/Check-in|front desk/);
    expect(e.valet.waveT).toBeGreaterThan(0);
    expect(e.valet.faceYou).not.toBeNull();
    e.run(10);
    expect(e.said.length).toBe(1);
    expect(e.obj.label).toBe('Check in at the front desk');
    expect(e.obj.watch).toContain('Check in');
  });

  it('the mission shows once in the VR strip, then lives on the watch; each done pays once and celebrates, then reveals the next', () => {
    const e = guide();
    e.vrOn();
    e.run(6);
    expect(e.vr).toEqual(['Mission: Check in at the front desk']);
    e.run(5);
    expect(e.vr.length).toBe(1);
    // The key card's issued.
    e.key.has = true;
    e.run(0.1);
    expect(e.parties).toEqual([['checkin', 50, 'room']]);
    expect(e.paid).toEqual([[50, 'checkin']]);
    expect(e.obj.label).toBe('Take your bag up to Suite 3201');
    // Walking onto the casino floor isn't a mission any more: a win is.
    e.setZone('casino');
    e.run(1);
    expect(e.obj.label).toBe('Take your bag up to Suite 3201');
    e.g.event({ kind: 'result', game: 'craps', staked: 10, returned: 20, profit: 10 });
    expect(e.parties.at(-1)).toEqual(['craps', 150, 'piggy']);
    // Your room is passed by (optional, something after it's done).
    expect(e.obj.label).toBe('Hit 5× your bet on Porkbelly Payday');
    // The same win again pays nothing more.
    e.g.event({ kind: 'result', game: 'craps', staked: 10, returned: 20, profit: 10 });
    expect(e.paid.filter(([, id]) => id === 'craps')).toHaveLength(1);
    // Counts show on the objective line (the $300 running total is the only count).
    e.g.event({ kind: 'result', game: 'blackjack', staked: 10, returned: 20 });
    expect(e.g.state.progress.winnings).toBe(30); // $10 + $10 at craps, $10 here
    // One winning hand is the whole blackjack mission.
    expect(e.g.done.has('blackjack')).toBe(true);
    expect(e.paid.filter(([, id]) => id === 'blackjack')).toHaveLength(1);
    // (The celebrations said what's next: nothing more in the strip.)
    expect(e.vr.length).toBe(1);
  });

  it('your room: only once your bag is inside the suite (walking up there without it is not it)', () => {
    const e = guide({ has: true });
    e.run(0.1);
    expect(e.g.current?.id).toBe('room');
    e.setZone('suite');
    e.run(2);
    expect(e.g.done.has('room')).toBe(false);
    e.setBag('suite');
    e.run(0.6);
    expect(e.g.done.has('room')).toBe(true);
    expect(e.parties.at(-1)).toEqual(['room', 50, 'craps']);
  });

  it("Nixie's set: a few seconds on the pool deck while she's on", () => {
    const e = guide({ has: true });
    e.setZone('pool');
    e.run(10);
    expect(e.g.done.has('pool')).toBe(false);
    e.setLive(true);
    e.run(7);
    expect(e.g.done.has('pool')).toBe(true);
  });

  it('every mission done: the chain-done hook goes once (the Last Night briefing)', () => {
    const e = guide({ has: true });
    e.run(0.1);
    for (const id of ['craps', 'piggy', 'blackjack', 'roulette', 'poker', 'winnings', 'pool'] as const) e.g.complete(id);
    e.run(1);
    expect(e.g.current).toBeNull();
    expect(e.obj.label).toBeNull();
    expect(e.chained()).toBe(1);
    e.run(5);
    expect(e.chained()).toBe(1);
  });

  it('a fresh night every load: nothing carried over', () => {
    const e = guide({ has: true });
    e.run(0.1);
    e.g.complete('craps');
    const f = guide();
    expect(f.g.state.done).toEqual([]);
    expect(f.g.current?.id).toBe('checkin');
  });

  it('nobody at the curb (started inside): no welcome', () => {
    const e = guide({ feet: new THREE.Vector3(0, 0, 0) });
    e.run(5);
    expect(e.said).toEqual([]);
  });

  it('the welcome is listed for recording in the valet voice', () => {
    const eleven = JSON.parse(elevenJson) as { id: string; voice: string }[];
    const have = new Set(eleven.map((l) => l.voice + '/' + l.id));
    const v = elVoice(VALET_SPEAKER);
    expect(VALET_WELCOME[0]).toBe('Welcome to the Palazzo Lago!');
    for (const t of VALET_WELCOME) expect(have.has(v + '/' + lineId(v, t)), t).toBe(true);
  });
});

describe('the loading screen tells the trip (intro.ts)', () => {
  it('four stages that move on with the real progress, then what to do first', async () => {
    const { TRIP, TRIP_NEXT, tripStage } = await import('../src/client/intro');
    expect(TRIP.map((t) => t.title)).toEqual(['Stage 1 · Flying to Vegas ✈', 'Stage 2 · Landing at the airport', 'Stage 3 · Getting a ride to the Strip', 'Stage 4 · Pulling up to the Palazzo Lago']);
    expect(TRIP_NEXT.title).toBe('Next: check in at the front desk');
    expect([0, 0.2, 0.3, 0.6, 0.8, 0.99, 1].map(tripStage)).toEqual([0, 0, 1, 2, 3, 3, 4]);
    // Never back: monotonic in p.
    let last = 0;
    for (let p = 0; p <= 1; p += 0.01) {
      expect(tripStage(p)).toBeGreaterThanOrEqual(last);
      last = tripStage(p);
    }
    // Each line says what the night holds: the key card, your room, the casino and the pool party, Nixie.
    const all = TRIP.map((t) => t.sub).join(' ');
    for (const w of [/key card/, /room/, /casino/, /pool party/, /Nixie/]) expect(all).toMatch(w);
  });
});
