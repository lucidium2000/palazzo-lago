import * as THREE from 'three';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import { describe, expect, it } from 'vitest';
import { ArrivalGuide, currentObjective, OBJECTIVES, objectiveForZone, readProgress, VALET_SPEAKER, VALET_WELCOME, type ObjectiveId, type ValetLike } from '../src/client/arrival';
import { STALE_MS } from '../src/client/keycard';
import { elVoice } from '../src/client/cast';
import { lineId } from '../src/client/speech';

/** Arriving at the curb (the valet's welcome) and the night's objectives (arrival.ts). */

const ids = (...x: ObjectiveId[]) => new Set<ObjectiveId>(x);

describe('the night’s objectives', () => {
  it('go in order: check in, your room (optional), the casino, the pool party', () => {
    expect(OBJECTIVES.map((o) => o.id)).toEqual(['checkin', 'room', 'casino', 'pool']);
    expect(currentObjective(ids())?.id).toBe('checkin');
    expect(currentObjective(ids('checkin'))?.id).toBe('room');
    expect(currentObjective(ids('checkin', 'room'))?.id).toBe('casino');
    // Your room is optional: straight to the casino skips it.
    expect(currentObjective(ids('checkin', 'casino'))?.id).toBe('pool');
    // Checking in isn't: the casino first still leaves it to do.
    expect(currentObjective(ids('casino'))?.id).toBe('checkin');
    expect(currentObjective(ids('checkin', 'casino', 'pool'))).toBeNull();
    for (const o of OBJECTIVES) expect(o.watch.length).toBeLessThanOrEqual(20);
  });

  it('tick off by where you get to', () => {
    expect(objectiveForZone('suite')).toBe('room');
    expect(objectiveForZone('casino')).toBe('casino');
    expect(objectiveForZone('pool')).toBe('pool');
    expect(objectiveForZone('entrance')).toBeNull();
  });

  it('are kept for the night, like the key card', () => {
    const now = 1_800_000_000_000;
    const raw = JSON.stringify({ done: ['checkin', 'casino', 'bogus'], at: now - 3600_000 });
    expect(readProgress(raw, now)).toEqual(['checkin', 'casino']);
    expect(readProgress(raw, now + STALE_MS)).toEqual([]);
    expect(readProgress('not json', now)).toEqual([]);
    expect(readProgress(null, now)).toEqual([]);
  });
});

function guide(o: { has?: boolean; feet?: THREE.Vector3; started?: boolean } = {}) {
  const key = { has: !!o.has };
  const feet = o.feet ?? new THREE.Vector3(302, 0, 5.95);
  const valet: ValetLike = { pos: new THREE.Vector3(304.6, 0, 5.95), yaw: Math.PI / 2, seated: false, look: { height: 1.74 }, waveT: 0, attendUntil: 0, faceYou: null };
  const said: string[] = [];
  const toasts: string[] = [];
  const vr: string[] = [];
  const obj: { label: string | null; watch: string | null } = { label: null, watch: null };
  let zone = 'entrance';
  let started = o.started ?? true;
  let presenting = false;
  const g = new ArrivalGuide({
    keyCard: key,
    feet: () => feet,
    zone: () => zone,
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
    setZone: (z: string) => (zone = z),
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

  it('the objective shows once in the VR strip, then lives on the watch; each ticks off by itself', () => {
    const e = guide();
    e.vrOn();
    e.run(6);
    expect(e.vr).toEqual(['Objective: Check in at the front desk']);
    e.run(5);
    expect(e.vr.length).toBe(1);
    // The key card's issued.
    e.key.has = true;
    e.run(0.1);
    expect(e.toasts.at(-1)).toBe('✓ Checked in · Next: Head up to your room (optional)');
    expect(e.obj.label).toBe('Head up to your room (optional)');
    // Straight to the casino (your room skipped), then the pool.
    e.setZone('casino');
    e.run(1);
    expect(e.obj.label).toBe('Find the pool party');
    e.setZone('pool');
    e.run(1);
    expect(e.obj.label).toBeNull();
    expect(e.toasts.at(-1)).toMatch(/The night is yours/);
    // (The toasts said what's next: nothing more in the strip.)
    expect(e.vr.length).toBe(1);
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
