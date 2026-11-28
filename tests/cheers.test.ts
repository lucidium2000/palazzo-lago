import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CHEER_JOIN, CHEER_PUMP, CLIP_MIX, Person, type Look, cheerEase, cheerPlan, cheerPump, cheersAlong, clipMix, waveWeight } from '../src/client/people';

/*
 * The "everyone sticks their arms out and waves them, fluttering" bug: a crowd
 * cheer (crowd.react: her stage's big moves, the concert's choruses, a slot
 * win) gave EVERYONE in range the Wave clip at the same moment, the stage's
 * performers, staff and swimmers included: one arm stuck out, the hand flapping.
 * A cheer is now both hands up (Crowd.cheerArms), for some of the guests, one
 * after another, briefly; the Wave clip is only a real wave hello.
 */

const LOOK: Look = { dress: false, main: 0x222222, second: 0xffffff, skin: 0xc08060, hair: 0x201010, hairStyle: 'short', height: 1.78 };

function crowd(n: number, spread: number) {
  const out: Person[] = [];
  for (let i = 0; i < n; i++) {
    const p = new Person('watch', LOOK);
    const a = i * 2.39996;
    const r = spread * Math.sqrt((i + 0.5) / n);
    p.pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    out.push(p);
  }
  return out;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('a crowd cheer', () => {
  it('is never the Wave clip', () => {
    // A cheer has no clip weight at all (the hands go up on top); only a wave hello plays Wave.
    for (const wave of [0, 0.3, 1]) {
      const m = clipMix({ walk: 0, run: 0, wave, gasp: 0, busy: 0, fw: 0 });
      expect(m.Wave).toBeCloseTo(wave, 6);
      const sum = CLIP_MIX.reduce((s, k) => s + m[k], 0);
      expect(sum).toBeCloseTo(1, 6);
    }
    // A wave hello eases in and out; nothing else starts it.
    expect(waveWeight(0)).toBe(0);
    expect(waveWeight(1.6)).toBeGreaterThan(0);
    expect(waveWeight(1.6)).toBeLessThan(1);
    expect(waveWeight(0.8)).toBe(1);
  });

  it('puts up the hands of some of the guests, not everyone, and not all on one frame', () => {
    const people = crowd(40, 8);
    const plan = cheerPlan(people, new THREE.Vector3(), 9, rng(7));
    expect(plan.length).toBeGreaterThan(8);
    expect(plan.length).toBeLessThan(people.length * 0.75);
    const waits = plan.map((c) => c.wait).sort((a, b) => a - b);
    expect(waits[waits.length - 1] - waits[0]).toBeGreaterThan(0.4);
    // Brief.
    for (const c of plan) {
      expect(c.len).toBeGreaterThanOrEqual(CHEER_JOIN.len[0]);
      expect(c.len).toBeLessThanOrEqual(CHEER_JOIN.len[1]);
    }
  });

  it('leaves out the show, staff at work, your friends, swimmers and anyone already cheering', () => {
    const people = crowd(12, 3);
    const [singer, band, croupier, bartender, waiter, friend, swimmer, away, cheering, lying] = people;
    singer.performer = 'singer';
    band.performer = 'band';
    band.hush = true;
    (croupier as { role: string }).role = 'croupier';
    (bartender as { role: string }).role = 'bartender';
    (waiter as { role: string }).role = 'waiter';
    friend.driven = true;
    swimmer.swimHead = 0.2;
    away.away = true;
    cheering.cheer = 1;
    lying.lie = 1;
    const left = [singer, band, croupier, bartender, waiter, friend, swimmer, away, lying];
    for (const p of left) expect(cheersAlong(p)).toBe(false);
    for (let s = 1; s < 30; s++) {
      const plan = cheerPlan(people, new THREE.Vector3(), 9, rng(s));
      for (const c of plan) expect([...left, cheering]).not.toContain(c.p);
    }
    // Out of range: nobody.
    expect(cheerPlan(people, new THREE.Vector3(50, 0, 0), 9, rng(1))).toHaveLength(0);
  });

  it('raises the hands smoothly and pumps them slowly (no flutter)', () => {
    // Up over a few frames, not on one; down when it's over.
    let w = 0;
    const dt = 1 / 72;
    w = cheerEase(w, 1.5, dt);
    expect(w).toBeLessThan(0.2);
    for (let i = 0; i < 72; i++) w = cheerEase(w, 1.5, dt);
    expect(w).toBeGreaterThan(0.95);
    for (let i = 0; i < 72; i++) w = cheerEase(w, 0, dt);
    expect(w).toBeLessThan(0.05);
    // The pump: under 1 Hz and small (a flutter was 14 rad/s, ±0.15 rad).
    expect(CHEER_PUMP / (2 * Math.PI)).toBeLessThan(1);
    let rev = 0,
      prev = cheerPump(0, 3, 1),
      d0 = 0;
    for (let i = 1; i <= 72 * 4; i++) {
      const v = cheerPump(i * dt, 3, 1);
      const d = v - prev;
      if (d0 !== 0 && Math.sign(d) !== Math.sign(d0)) rev++;
      if (d !== 0) d0 = d;
      prev = v;
      expect(Math.abs(v)).toBeLessThan(0.05);
    }
    // Four seconds: a handful of turns, not dozens.
    expect(rev).toBeLessThanOrEqual(6);
  });
});
