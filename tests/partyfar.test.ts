import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { anything, installFakeDom } from './helpers/fakedom';

/**
 * Away from the pool deck the party's show runs every few frames (party/index.ts
 * FAR_EVERY), but the night itself (the room's clock and plan, the countdown,
 * the DJ's call, her set, the ovation) keeps every frame: two machines on the
 * same room clock, one out at the party the whole night and one off on the
 * casino floor until the end, are in the same state the moment the second
 * walks back out.
 */

beforeAll(() => {
  installFakeDom();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T21:00:00Z'));
});
afterAll(() => vi.useRealTimers());

async function makeParty() {
  const { Party } = await import('../src/client/party/index');
  const { Person } = await import('../src/client/people');
  const { DECK } = await import('../src/client/areas/pool');
  const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8 };
  const ctx = { currentTime: 0, state: 'suspended', outputLatency: 0, baseLatency: 0, createBiquadFilter: () => anything(), createGain: () => anything(), createPanner: () => anything() } as never;
  const listener = Object.assign(anything() as object, { context: ctx, getInput: () => anything() });
  const sound = Object.assign(anything() as object, { listener, musicOn: true, worldDuck: 1, musicReadyAt: -1, musicTime: () => null, play: () => null, ambientAt: () => anything() });
  const renderer = { xr: { isPresenting: false }, getDrawingBufferSize: (v: THREE.Vector2) => v.set(960, 540) };
  // Her audience: dancers on the DJ's floor.
  const dancers = Array.from({ length: 12 }, (_, k) => {
    const p = new Person('watch', look);
    p.pos.set(46 + (k % 4) * 1.2, 0, -27 + Math.floor(k / 4) * 1.2);
    p.uid = k + 1;
    return p;
  });
  // Her (backstage until her walk-on: the board's LIVE NOW waits for her).
  const singer = new Person('watch', { ...look, dress: true, height: 1.7 });
  singer.uid = 99;
  const crowd = { people: [...dancers, singer], tierPeople: 34, react() {}, add: () => null };
  const where = (p: THREE.Vector3) => (p.z < -0.5 && p.x > DECK.x0 - 1 ? 'pool' : p.x > 18 ? 'hotel' : 'casino');
  const party = new Party({
    scene: new THREE.Scene(),
    renderer: renderer as never,
    camera: new THREE.PerspectiveCamera(),
    sound: sound as never,
    crowd: crowd as never,
    dj: { x: 50, z: -32.5 },
    lights: anything(),
    poles: [
      [42, -34],
      [58, -34],
    ],
    dancers,
    performers: { dj: null, singer, band: [], extras: [] },
    where,
    toast: () => {},
  });
  return { party, dancers };
}

const POOL = new THREE.Vector3(45, 0, -22);
const FLOOR = new THREE.Vector3(0, 0, 6.8);

describe('the pool party away from the deck', () => {
  it('keeps the night exactly while the show runs every few frames, and is all there when you come back', async () => {
    const near = await makeParty();
    const far = await makeParty();
    const { FAR_EVERY } = await import('../src/client/party/index');
    expect(FAR_EVERY).toBeGreaterThan(1);
    // Her music's in on both (no audio here: as if it had loaded).
    for (const m of [near, far]) m.party.liveReady = true;
    const you = (feet: THREE.Vector3) => ({ feet, head: feet.clone().setY(1.65), hands: null, xr: false, dancingAllowed: true });
    // Both out at the pool for the first frame: the night starts (the same plan, as a room shares it).
    near.party.update(1 / 60, you(POOL));
    far.party.plan = near.party.plan;
    far.party.update(1 / 60, you(POOL));
    const plan = near.party.plan!;
    expect(plan).toBeTruthy();
    const sameNight = () => {
      const a = near.party.show,
        b = far.party.show;
      expect(b.phase).toBe(a.phase);
      expect(b.round).toBe(a.round);
      expect(b.inSec).toBe(a.inSec);
      expect(b.into).toBe(a.into);
      expect(b.toSet).toBe(a.toSet);
      expect(b.gather).toBe(a.gather);
      expect(b.fade).toBe(a.fade);
      expect(far.party.countdown).toEqual(near.party.countdown);
      expect(far.party.onAir).toBe(near.party.onAir);
    };
    // Through the night: the DJ, the call and countdown, the fade, her set, the ovation, the DJ again.
    const dt = 1 / 30;
    const seen = new Set<string>();
    // (The far one's show: its lights and its crowd's hype run on a few of the frames.)
    const lightsNear = vi.spyOn(near.party.lights, 'update'),
      lightsFar = vi.spyOn(far.party.lights, 'update'),
      hypeFar = vi.spyOn(far.party.hype, 'update');
    let farFrames = 0;
    const end = plan.start + 180 + 30 - Date.now() / 1000;
    for (let t = 0; t < end; t += dt) {
      vi.advanceTimersByTime(dt * 1000);
      near.party.update(dt, you(POOL));
      far.party.update(dt, you(FLOOR));
      if (far.party.far) farFrames++;
      seen.add(near.party.night.phase);
      // The night's clock, the countdown (the watch's and the corner's) and who's on: every frame.
      sameNight();
    }
    expect(farFrames).toBeGreaterThan(1000);
    expect(lightsNear.mock.calls.length).toBe(farFrames);
    expect(lightsFar.mock.calls.length).toBeLessThanOrEqual(Math.ceil(farFrames / FAR_EVERY) + 1);
    expect(hypeFar.mock.calls.length).toBe(lightsFar.mock.calls.length);
    // ... with all the time: the show's clock is the night's.
    const ran = (m: typeof lightsFar) => m.mock.calls.reduce((a, c) => a + (c[0] as number), 0);
    expect(ran(lightsFar)).toBeCloseTo(ran(lightsNear) - (farFrames % FAR_EVERY) * dt, 6);
    for (const ph of ['dj', 'called', 'fade', 'walkon', 'live', 'after']) expect(seen.has(ph)).toBe(true);
    // The night's moments (the call, her set, the ovation) logged at the same room times.
    const moments = (p: typeof near.party) => p.timeline.filter((e) => /call|ovation|live|after|walkon|fade/.test(e.what)).map((e) => `${e.at} ${e.what}`);
    expect(moments(far.party)).toEqual(moments(near.party));
    expect(moments(near.party).some((m) => m.includes('ovation'))).toBe(true);
    // Back out to the deck: the first frame catches the show up.
    vi.advanceTimersByTime(dt * 1000);
    near.party.update(dt, you(POOL));
    far.party.update(dt, you(POOL));
    expect(far.party.far).toBe(false);
    sameNight();
    expect(far.party.hype.phase).toBe(near.party.hype.phase);
    expect(far.party.stage.live).toBe(near.party.stage.live);
    expect(far.party.audience!.here).toBe(near.party.audience!.here);
    // Her audience is where the room's clock puts them (on their way back to the DJ's floor).
    near.dancers.forEach((p, i) => {
      const q = far.dancers[i];
      expect(q.pos.x).toBeCloseTo(p.pos.x, 6);
      expect(q.pos.z).toBeCloseTo(p.pos.z, 6);
      expect(q.away).toBe(p.away);
    });
  });
});
