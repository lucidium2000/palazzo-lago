import * as THREE from 'three';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import { describe, expect, it } from 'vitest';
import { ArrivalGuide, VALET_SPEAKER, VALET_WELCOME, type ValetLike } from '../src/client/arrival';
import { elVoice } from '../src/client/cast';
import { lineId } from '../src/client/speech';

/** Arriving at the curb (the valet's welcome) and the check-in marker (arrival.ts; the night's list: lastnight.test.ts). */

function guide(o: { has?: boolean; feet?: THREE.Vector3; started?: boolean } = {}) {
  const key = { has: !!o.has };
  const feet = o.feet ?? new THREE.Vector3(302, 0, 5.95);
  const valet: ValetLike = { pos: new THREE.Vector3(304.6, 0, 5.95), yaw: Math.PI / 2, seated: false, look: { height: 1.74 }, waveT: 0, attendUntil: 0, faceYou: null };
  const said: string[] = [];
  let started = o.started ?? true;
  const scene = new THREE.Scene();
  const g = new ArrivalGuide({
    keyCard: key,
    feet: () => feet,
    onEntrance: (x) => x > 250 && x < 350,
    started: () => started,
    valets: () => [valet],
    crowdNow: () => 0,
    speak() {},
    say: (_p, t) => (said.push(t), 2),
    recorded: () => false,
    marker: { x: 297.9, z: -9.45 },
    scene,
  });
  return {
    g,
    key,
    feet,
    valet,
    said,
    marker: () => scene.getObjectByName('checkin-marker')!,
    start: () => (started = true),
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
  });

  it('a marker hangs over the check-in line until you have your key card (it is not a goal list of its own)', () => {
    const e = guide();
    e.run(3);
    expect(e.marker().visible).toBe(true);
    e.key.has = true;
    e.run(8);
    expect(e.marker().visible).toBe(false);
    expect((e.g as unknown as Record<string, unknown>).event).toBeUndefined();
    expect((e.g as unknown as Record<string, unknown>).state).toBeUndefined();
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
