import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BAND } from '../src/client/areas/pool';
import type { Person } from '../src/client/people';
import { Band } from '../src/client/party/band';
import { chordFromId, chordId, chordName, chordOn, keyOfWeights, neckChord, songKey, voicing } from '../src/client/party/bandchords';
import { ARM, GUITAR, MIN_SPEED, PAD, PADS, RIM, flutter, hitVelocity, neckPlace, newHit, newPick, newStriker, newStrum, rebound, strike, strumStep, strumVelocity, sweep, wobble } from '../src/client/party/bandhit';
import { SPOT, atSpot, guitarAt, newSpot, ownerOf, pushSpot, spotOpen, stepSpot } from '../src/client/party/bandspot';
import { BAND_RATE, DRUM_SOUNDS, VoicePool, keyZoneOf, midiFreq, renderDrum, renderEPiano, renderString } from '../src/client/party/bandtone';
import { BAND_BATCH, INST, decodeBand, drumCode, encodeBand, guitarCode, readGuitar, readSeat } from '../src/client/net/bandwire';

const snare = PADS[PAD.snare];
const crash = PADS[PAD.crash];

/** A point `h` m above pad p's centre (along its normal), `r` m out along its surface. */
function over(p: (typeof PADS)[number], h: number, r = 0) {
  // A direction in the surface: x, less its part along the normal (the pads tilt toward the throne).
  const tx = 1 - p.n.x * p.n.x,
    ty = -p.n.x * p.n.y,
    tz = -p.n.x * p.n.z;
  const tl = Math.hypot(tx, ty, tz);
  return { x: p.c.x + (r * tx) / tl + p.n.x * h, y: p.c.y + (r * ty) / tl + p.n.y * h, z: p.c.z + (r * tz) / tl + p.n.z * h };
}

describe('drum hits: velocity from the speed into the head', () => {
  it('is zero for a touch, rises with speed, and saturates', () => {
    expect(hitVelocity(0)).toBe(0);
    expect(hitVelocity(MIN_SPEED * 0.9)).toBe(0);
    let last = 0;
    for (const s of [0.3, 0.8, 1.5, 3, 5, 6.5]) {
      const v = hitVelocity(s);
      expect(v).toBeGreaterThan(last);
      last = v;
    }
    expect(hitVelocity(20)).toBe(1);
    // Hands come down slower than sticks: the same speed is louder from a hand.
    expect(hitVelocity(1.5, true)).toBeGreaterThan(hitVelocity(1.5));
  });

  it('a faster stroke gives a louder hit through the striker', () => {
    const vels: number[] = [];
    for (const speed of [0.6, 2, 5]) {
      const st = newStriker();
      const out = newHit();
      const dt = 1 / 72;
      const a = over(snare, speed * dt * 0.5);
      const b = over(snare, -speed * dt * 0.5);
      strike(st, true, a.x, a.y, a.z, dt, 0, out);
      strike(st, true, b.x, b.y, b.z, dt, dt, out);
      expect(out.pad).toBe(PAD.snare);
      expect(out.speed).toBeCloseTo(speed, 1);
      vels.push(out.vel);
    }
    expect(vels[0]).toBeLessThan(vels[1]);
    expect(vels[1]).toBeLessThan(vels[2]);
  });
});

describe('drum hits: swept contact', () => {
  it('catches a stick that passes clean through the head between two frames (no tunnelling)', () => {
    const st = newStriker();
    const out = newHit();
    const dt = 1 / 72;
    // 12 m/s: 17 cm a frame, from 8 cm above to 9 cm below: never near the surface on a frame.
    const a = over(snare, 0.08),
      b = over(snare, -0.09);
    expect(sweep(snare, a.x, a.y, a.z, b.x, b.y, b.z)).toBeGreaterThan(0);
    strike(st, true, a.x, a.y, a.z, dt, 0, out);
    expect(out.pad).toBe(-1);
    strike(st, true, b.x, b.y, b.z, dt, dt, out);
    expect(out.pad).toBe(PAD.snare);
    expect(out.vel).toBeGreaterThan(0.9);
    expect(out.s).toBeCloseTo(0.08 / 0.17, 2);
  });

  it('never sounds coming up from under a cymbal, or beside a drum', () => {
    const out = newHit();
    const st = newStriker();
    const a = over(crash, -0.06),
      b = over(crash, 0.04);
    strike(st, true, a.x, a.y, a.z, 1 / 72, 0, out);
    strike(st, true, b.x, b.y, b.z, 1 / 72, 0.02, out);
    expect(out.pad).toBe(-1);
    const st2 = newStriker();
    const c = over(snare, 0.05, snare.r + 0.08),
      d = over(snare, -0.05, snare.r + 0.08);
    strike(st2, true, c.x, c.y, c.z, 1 / 72, 0, out);
    strike(st2, true, d.x, d.y, d.z, 1 / 72, 0.02, out);
    expect(out.pad).not.toBe(PAD.snare);
  });

  it('sounds once per stroke: it re-arms only back above the head', () => {
    const out = newHit();
    const st = newStriker();
    const dt = 1 / 72;
    const path = [0.05, 0.01, -0.01, -0.02, -0.005, -0.015, -0.01, 0.03, -0.01];
    let hits = 0;
    path.forEach((h, i) => {
      const p = over(snare, h);
      strike(st, true, p.x, p.y, p.z, dt, i * dt, out);
      if (out.pad === PAD.snare) hits++;
    });
    // Down (one), wobbling under the surface (none), back up past ARM and down again (two).
    expect(0.03).toBeGreaterThan(ARM);
    expect(hits).toBe(2);
  });

  it('a hit near the edge of a drum is a rimshot; the middle is not', () => {
    const out = newHit();
    for (const [r, rim] of [
      [0, false],
      [snare.r * (RIM + 0.05), true],
    ] as const) {
      const st = newStriker();
      const a = over(snare, 0.03, r),
        b = over(snare, -0.03, r);
      strike(st, true, a.x, a.y, a.z, 1 / 72, 0, out);
      strike(st, true, b.x, b.y, b.z, 1 / 72, 1 / 72, out);
      expect(out.pad).toBe(PAD.snare);
      expect(out.rim).toBe(rim);
    }
  });

  it('a stick can’t kick the bass drum, a hand can thump its front head', () => {
    const kick = PADS[PAD.kick];
    const out = newHit();
    for (const hand of [false, true]) {
      const st = newStriker(hand);
      const a = { x: kick.c.x, y: kick.c.y, z: kick.c.z + 0.04 },
        b = { x: kick.c.x, y: kick.c.y, z: kick.c.z - 0.03 };
      strike(st, true, a.x, a.y, a.z, 1 / 72, 0, out);
      strike(st, true, b.x, b.y, b.z, 1 / 72, 1 / 72, out);
      expect(out.pad === PAD.kick).toBe(hand);
    }
  });

  it('the stick bounces off, cymbals swing and heads shiver, then settle', () => {
    expect(rebound(0.05, 1)).toBeGreaterThan(0.005);
    expect(rebound(0.05, 1)).toBeGreaterThan(rebound(0.05, 0.3));
    expect(rebound(0.5, 1)).toBe(0);
    expect(Math.abs(wobble(0.1, 1))).toBeGreaterThan(0.05);
    expect(Math.abs(wobble(0.1, 1))).toBeGreaterThan(Math.abs(wobble(0.1, 0.2)));
    expect(wobble(5, 1)).toBe(0);
    expect(Math.abs(flutter(0.0, 1))).toBeGreaterThan(0.002);
    expect(flutter(0.6, 1)).toBe(0);
  });
});

describe('guitar: strumming and chords', () => {
  it('plucks each string the pick crosses, in order, as hard as it moved', () => {
    const pk = newPick();
    const out = newStrum();
    const dt = 1 / 72;
    const x = 0,
      z = 0.03;
    strumStep(pk, true, x, 0.04, z, dt, 0, out);
    expect(out.n).toBe(0);
    strumStep(pk, true, x, -0.04, z, dt, dt, out);
    expect(out.n).toBe(6);
    expect(Array.from(out.order.slice(0, 6))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out.down).toBe(true);
    const fast = out.vel;
    // Back up, slowly over three strings only: a softer upstroke, high strings first.
    const pk2 = newPick();
    strumStep(pk2, true, x, -0.02, z, dt, 0, out);
    strumStep(pk2, true, x, 0.0, z, dt, 1, out);
    expect(out.down).toBe(false);
    expect(out.n).toBe(2);
    expect(out.order[0]).toBe(4);
    expect(out.vel).toBeLessThan(fast);
    expect(strumVelocity(0.01)).toBe(0);
  });

  it('nothing sounds off the body or well away from the strings', () => {
    const pk = newPick();
    const out = newStrum();
    strumStep(pk, true, 0.5, 0.04, 0.03, 1 / 72, 0, out);
    strumStep(pk, true, 0.5, -0.04, 0.03, 1 / 72, 0.02, out);
    expect(out.n).toBe(0);
    strumStep(pk, true, 0, 0.04, 0.2, 1 / 72, 0.04, out);
    strumStep(pk, true, 0, -0.04, 0.2, 1 / 72, 0.06, out);
    expect(out.n).toBe(0);
  });

  it('the fretting hand’s place on the neck: nut 0, body 1, off it -1', () => {
    expect(neckPlace(GUITAR.neck.x1, 0, 0)).toBeCloseTo(0);
    expect(neckPlace(GUITAR.neck.x0, 0, 0)).toBeCloseTo(1);
    expect(neckPlace(0.5, 0, 0.3)).toBe(-1);
    expect(neckPlace(-0.1, 0, 0)).toBe(-1);
  });

  it('finds the key from a song’s chords and bass, and snaps the neck to its chords', () => {
    // A minor: A C E, D F A, E G B...
    const w = new Array(12).fill(0);
    for (const pc of [9, 9, 9, 0, 0, 4, 4, 4, 2, 5, 7, 11, 9]) w[pc]++;
    expect(keyOfWeights(w)).toEqual({ tonic: 9, minor: true });
    // G major from maps.
    const chord = Uint8Array.from([7, 7, 7, 7, 0, 0, 2, 2, 7, 7, 4, 4, 7, 2, 0, 7]);
    const bassNote = Uint8Array.from([43, 43, 36, 38, 43, 40, 43]);
    const key = songKey({ chord, bassNote });
    expect(key).toEqual({ tonic: 7, minor: false });
    const names = [0, 1, 2, 3, 4, 5].map((i) => chordName(neckChord(i / 6 + 0.01, key)));
    expect(names).toEqual(['G', 'C', 'D', 'Em', 'Am', 'Bm']);
    expect(chordName(chordOn(2, key))).toBe('D');
    expect(chordName(chordOn(1, key))).toBe('G');
    expect(songKey(null)).toEqual({ tonic: 0, minor: false });
  });

  it('voices chords on six strings with the root in the bass', () => {
    const v = new Int16Array(6);
    for (let id = 0; id < 24; id++) {
      const c = chordFromId(id);
      expect(chordId(c)).toBe(id);
      voicing(c, v);
      const third = c.minor ? 3 : 4;
      let bass = -1;
      for (let s = 0; s < 6; s++) {
        if (v[s] < 0) continue;
        if (bass < 0) bass = v[s];
        const iv = (((v[s] - c.root) % 12) + 12) % 12;
        expect([0, third, 7]).toContain(iv);
        expect(v[s] - GUITAR.open[s]).toBeGreaterThanOrEqual(0);
        expect(v[s] - GUITAR.open[s]).toBeLessThanOrEqual(4);
      }
      expect(bass).toBeGreaterThan(0);
    }
    // E minor: the open strings' chord, all six.
    expect(Array.from(voicing({ root: 4, minor: true }, v))).toEqual([40, 47, 52, 55, 59, 64]);
    // C major: x 3 2 0 1 0 (the low E left out, the root on the A string).
    expect(Array.from(voicing({ root: 0, minor: false }, v))).toEqual([-1, 48, 52, 55, 60, 64]);
  });
});

describe('spots: push them aside, take it, leave it, they come back', () => {
  it('follows push → aside → taken → free → return → playing', () => {
    const s = newSpot();
    expect(spotOpen(s)).toBe(false);
    expect(pushSpot(s)).toBe(true);
    expect(s.phase).toBe('leave');
    expect(pushSpot(s)).toBe(false);
    for (let i = 0; i < 60; i++) stepSpot(s, 1 / 60, '', false);
    expect(s.phase).toBe('aside');
    expect(spotOpen(s)).toBe(true);
    // You take it: they wait as long as you're there.
    for (let i = 0; i < 600; i++) stepSpot(s, 1 / 60, 'me', false);
    expect(s.phase).toBe('aside');
    // You leave: a few seconds, then they walk back.
    for (let i = 0; i < Math.ceil(SPOT.back * 60) + 2; i++) stepSpot(s, 1 / 60, '', false);
    expect(s.phase).toBe('return');
    // Someone steps in on the way: they go back to waiting.
    stepSpot(s, 1 / 60, 'friend', false);
    expect(s.phase).toBe('aside');
    for (let i = 0; i < Math.ceil(SPOT.back * 60) + 2; i++) stepSpot(s, 1 / 60, '', false);
    expect(s.phase).toBe('return');
    stepSpot(s, 1 / 60, '', true);
    expect(s.phase).toBe('playing');
  });

  it('a friend taking the spot moves them aside without a shove', () => {
    const s = newSpot();
    stepSpot(s, 1 / 60, 'friend', false);
    expect(s.phase).toBe('leave');
    expect(s.shoved).toBe(false);
  });

  it('the guitar: on her, on whoever has her spot, else on its stand', () => {
    const s = newSpot();
    expect(guitarAt(s)).toBe('member');
    pushSpot(s);
    stepSpot(s, 0.1, '', false);
    expect(guitarAt(s)).toBe('stand');
    stepSpot(s, 0.1, 'me', false);
    expect(guitarAt(s)).toBe('player');
    stepSpot(s, 0.1, '', false);
    expect(guitarAt(s)).toBe('stand');
  });

  it('who has an instrument: the highest generation, then the lowest id', () => {
    expect(ownerOf([])).toBe('');
    expect(ownerOf([{ id: 'b', g: 1 }, { id: 'a', g: 1 }])).toBe('a');
    expect(ownerOf([{ id: 'a', g: 1 }, { id: 'b', g: 2 }])).toBe('b');
    // Hysteresis: easy to keep, a step in to take.
    expect(atSpot(0.6, 0, 0, 0, false)).toBe(false);
    expect(atSpot(0.6, 0, 0, 0, true)).toBe(true);
    expect(atSpot(0.3, 0, 0, 0, false)).toBe(true);
  });
});

/** A band member stand-in: what band.ts reads and writes on a Person. */
function fakePerson(k: number): Person {
  const b = BAND[k];
  return { pos: new THREE.Vector3(b.x, 0.6 + b.riser, b.z), yaw: b.yaw, homeYaw: b.yaw, moving: 0, seated: false, seatY: 0, gaspT: 0, culled: false } as unknown as Person;
}

describe('the band on stage: the guitar goes into your hands, onto its stand, back to her', () => {
  it('runs the whole flow with the real Band', () => {
    const people = [fakePerson(0), fakePerson(1), fakePerson(2)];
    const band = new Band(new THREE.Scene(), people);
    const her = people[2];
    const beat = { phase: 0, beats: 0, intensity: 0.5, beatInBar: 0, secBar: 0, section: 'verse', part: 'verse' } as never;
    const step = (secs: number) => {
      for (let t = 0; t < secs; t += 1 / 30) {
        for (const p of people) p.onUpdate?.(p, 1 / 30);
        band.update(1 / 30, beat, true);
      }
    };
    step(0.1);
    expect(band.guitarWhere).toBe('member');
    // The drummer sits; push the guitarist.
    expect(people[1].seated).toBe(true);
    expect(band.shoved(her, 1, 0)).toBe(true);
    step(0.3);
    expect(band.spots[2].phase).toBe('leave');
    step(3);
    expect(band.spots[2].phase).toBe('aside');
    const home = band.info[2].home;
    expect(Math.hypot(her.pos.x - home.x, her.pos.z - home.z)).toBeGreaterThan(0.6);
    // Nobody at her spot yet: the guitar's on its stand.
    expect(band.guitarWhere).toBe('stand');
    const at = new THREE.Vector3();
    at.setFromMatrixPosition(band.guitar.matrix);
    expect(at.distanceTo(new THREE.Vector3().setFromMatrixPosition(band.standGuitar))).toBeLessThan(1e-6);
    // You take her spot: the guitar's on you.
    band.owners[2] = 'me';
    band.guitarOnPlayer.makeTranslation(home.x, 1.5, home.z);
    step(0.1);
    expect(band.guitarWhere).toBe('player');
    at.setFromMatrixPosition(band.guitar.matrix);
    expect(at.y).toBeCloseTo(1.5);
    // Stay as long as you like: she waits.
    step(10);
    expect(band.spots[2].phase).toBe('aside');
    // You step away: it goes down on its stand; a few seconds later she walks back and picks it up.
    band.owners[2] = '';
    step(0.1);
    expect(band.guitarWhere).toBe('stand');
    step(SPOT.back + 0.2);
    expect(band.spots[2].phase).toBe('return');
    step(6);
    expect(band.spots[2].phase).toBe('playing');
    expect(band.guitarWhere).toBe('member');
    expect(her.pos.distanceTo(home)).toBeLessThan(0.05);
  });

  it('the drummer stands up off his throne when pushed and sits back down when he returns', () => {
    const people = [fakePerson(0), fakePerson(1), fakePerson(2)];
    const band = new Band(new THREE.Scene(), people);
    const beat = { phase: 0, beats: 0, intensity: 0.5, beatInBar: 0, secBar: 0, section: 'verse', part: 'verse' } as never;
    const step = (secs: number) => {
      for (let t = 0; t < secs; t += 1 / 30) {
        for (const p of people) p.onUpdate?.(p, 1 / 30);
        band.update(1 / 30, beat, true);
      }
    };
    step(0.1);
    band.shoved(people[1], 0, 1);
    step(2);
    expect(people[1].seated).toBe(false);
    expect(band.spots[1].phase).toBe('aside');
    step(SPOT.back + 8);
    expect(band.spots[1].phase).toBe('playing');
    expect(people[1].seated).toBe(true);
  });

  it('a hit swings the cymbal and the keys go down while held', () => {
    const band = new Band(new THREE.Scene(), [fakePerson(0), fakePerson(1), fakePerson(2)]);
    band.hitPad(PAD.crash, 1);
    const beat = { phase: 0, beats: 0, intensity: 0.5, beatInBar: 0, secBar: 0, section: 'verse', part: 'verse' } as never;
    band.update(0.1, beat, false);
    expect(Math.abs(band.swing(PAD.crash))).toBeGreaterThan(0.02);
    expect(band.holdKey(60, 1)).toBe(1);
    expect(band.holdKey(60, -1)).toBe(0);
    expect(band.holdKey(20, 1)).toBe(0);
  });
});

describe('sounds and voices', () => {
  it('renders every drum, finite and not silent', () => {
    for (const d of DRUM_SOUNDS) {
      const a = renderDrum(d);
      expect(a.length).toBeGreaterThan(BAND_RATE * 0.1);
      let peak = 0;
      for (const x of a) {
        expect(Number.isFinite(x)).toBe(true);
        peak = Math.max(peak, Math.abs(x));
      }
      expect(peak).toBeGreaterThan(0.5);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it('a plucked string is at its pitch (autocorrelation)', () => {
    for (const midi of [45, 64]) {
      const a = renderString(midi);
      const from = Math.round(BAND_RATE * 0.2);
      const period = BAND_RATE / midiFreq(midi);
      let best = 0,
        bestLag = 0;
      for (let lag = Math.floor(period * 0.6); lag < period * 1.6; lag++) {
        let c = 0;
        for (let i = from; i < from + 4000; i++) c += a[i] * a[i + lag];
        if (c > best) {
          best = c;
          bestLag = lag;
        }
      }
      expect(Math.abs(bestLag - period)).toBeLessThan(1.5);
    }
    expect(renderEPiano(60).length).toBeGreaterThan(BAND_RATE);
    expect(keyZoneOf(61)).toBe(60);
    expect(keyZoneOf(10)).toBe(36);
  });

  it('a pool of voices never grows: the oldest goes', () => {
    const p = new VoicePool(4);
    for (let i = 0; i < 4; i++) expect(p.alloc(60 + i, i)).toBe(i);
    expect(p.active).toBe(4);
    expect(p.alloc(70, 10)).toBe(0);
    p.free(2);
    expect(p.alloc(71, 11)).toBe(2);
    expect(p.active).toBe(4);
  });
});

describe('band wire', () => {
  it('round-trips keys, drums and strums in 10 ms steps', () => {
    const evs = [
      { t: 1000, inst: INST.keys, a: 60, v: 90 },
      { t: 1012, inst: INST.keys, a: 60, v: 0 },
      { t: 1030, inst: INST.drums, a: drumCode(PAD.snare, true, false), v: 127 },
      { t: 1031, inst: INST.drums, a: drumCode(PAD.crash, false, true), v: 0 },
      { t: 1050, inst: INST.guitar, a: guitarCode(chordId({ root: 7, minor: false }), 0b111110, true), v: 70 },
    ] as const;
    const wire = encodeBand(evs as never);
    expect(wire.b.length).toBe(20);
    const back = decodeBand(JSON.parse(JSON.stringify(wire)));
    expect(back.map((e) => [Math.round(e.dt * 100), e.inst, e.a, e.v])).toEqual([
      [0, 1, 60, 90],
      [1, 1, 60, 0],
      [3, 2, 8, 127],
      [3, 2, 21, 0],
      [5, 3, evs[4].a, 70],
    ]);
    const g = readGuitar(back[4].a);
    expect(g).toMatchObject({ chord: 14, mask: 0b111110, down: true, muted: false, seventh: false, position: 0 });
  });

  it('drops anything malformed or out of range, and caps a batch', () => {
    expect(decodeBand(null)).toEqual([]);
    expect(decodeBand({ b: 'x' })).toEqual([]);
    expect(decodeBand({ b: [0, 1, 200, 50] })).toEqual([]);
    expect(decodeBand({ b: [0, 9, 60, 50] })).toEqual([]);
    expect(decodeBand({ b: [0, 2, drumCode(1, false, true), 40] })).toEqual([]);
    expect(decodeBand({ b: [0, 3, guitarCode(3, 0, true), 40] })).toEqual([]);
    expect(decodeBand({ b: [0.5, 1, 60, 50] })).toEqual([]);
    expect(decodeBand({ b: new Array(BAND_BATCH * 4 + 4).fill(1) })).toEqual([]);
    const many = Array.from({ length: BAND_BATCH + 10 }, (_, i) => ({ t: i, inst: INST.keys, a: 60, v: 1 }));
    expect(encodeBand(many as never).b.length).toBe(BAND_BATCH * 4);
    expect(readSeat([2, 3])).toEqual({ inst: 2, g: 3 });
    expect(readSeat([4, 3])).toBeNull();
    expect(readSeat('x')).toBeNull();
  });
});

describe('band sync: batched events and seats', async () => {
  const { BandSync } = await import('../src/client/net/bandsync');
  it('batches what you play every 60 ms, plays friends’ notes, and shares your seat', () => {
    const emitted: { k: string; d: unknown }[] = [];
    const handlers = new Map<string, (f: { id: string }, d: Record<string, unknown>) => void>();
    const friends = [{ id: 'f1', person: null, state: { bi: [2, 4] } as Record<string, unknown> }];
    const session = {
      selfId: 'me1',
      extraState: null as null | (() => Record<string, unknown>),
      emit: (k: string, d: unknown) => emitted.push({ k, d }),
      on: (k: string, fn: (f: { id: string }, d: Record<string, unknown>) => void) => handlers.set(k, fn),
      friendList: () => friends,
    };
    const remote: unknown[][] = [];
    const seats: unknown[][] = [];
    const play = {
      selfId: '',
      onEvent: null as null | ((i: number, a: number, v: number) => void),
      seat: [3, 1] as number[] | undefined,
      remote: (...a: unknown[]) => remote.push(a),
      friendSeat: (...a: unknown[]) => seats.push(a),
      endFriends: () => {},
    };
    const sync = new BandSync(session as never, play as never);
    expect(play.selfId).toBe('me1');
    expect(session.extraState!()).toEqual({ bi: [3, 1] });
    play.onEvent!(INST.drums, drumCode(PAD.snare, false, false), 100);
    play.onEvent!(INST.drums, drumCode(PAD.hat, false, false), 60);
    expect(emitted.length).toBe(0);
    sync.update(0.07);
    expect(emitted.length).toBe(1);
    expect(emitted[0].k).toBe('bn');
    expect(decodeBand(emitted[0].d).length).toBe(2);
    // Nothing new: nothing sent.
    sync.update(0.07);
    expect(emitted.length).toBe(1);
    // A friend's seat, and their notes.
    expect(seats.at(-1)).toEqual(['f1', null, 2, 4]);
    handlers.get('bn')!({ id: 'f1' }, encodeBand([{ t: 0, inst: INST.keys, a: 64, v: 80 }]));
    expect(remote.length).toBe(1);
    expect(remote[0].slice(0, 4)).toEqual(['f1', 1, 64, 80]);
    // A flurry beyond a batch goes out at once, in full batches.
    for (let i = 0; i < BAND_BATCH + 5; i++) play.onEvent!(INST.keys, 60, i % 2 ? 0 : 50);
    expect(emitted.length).toBe(2);
    sync.dispose();
    expect(emitted.length).toBe(3);
    expect(play.onEvent).toBeNull();
  });
});
