import { describe, expect, it } from 'vitest';
import { NUT_MUTE, TOP_POSITION, chordName, fretting, voicing } from '../src/client/party/bandchords';
import { GUITAR, neckPlace } from '../src/client/party/bandhit';
import { BAND_RATE, midiFreq, renderString } from '../src/client/party/bandtone';
import { HOLD, followYaw, guitarHold, torsoOf } from '../src/client/party/guitarhold';
import { INST, decodeBand, encodeBand, guitarCode, guitarForm, readGuitar } from '../src/client/net/bandwire';

const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;
const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('the guitar on you: against your body', () => {
  for (const yaw of [0, 1.1, Math.PI, -2.4]) {
    it(`hangs at your belly, neck to your left and up (yaw ${yaw})`, () => {
      const head = { x: 45.2, y: 2.25, z: -33.1 };
      const g = guitarHold(head, yaw);
      const torso = torsoOf(head, yaw);
      const fwd = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
      const left = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
      // Its body close against the torso: well within a quarter metre.
      expect(dist(g.pos, torso)).toBeLessThan(0.25);
      expect(dist(g.pos, torso)).toBeLessThan(0.12);
      // In front of the spine by about the belly's depth (not held out at arm's length).
      const spine = { x: head.x - fwd.x * HOLD.eyeToSpine, y: g.pos.y, z: head.z - fwd.z * HOLD.eyeToSpine };
      const ahead = dot({ x: g.pos.x - spine.x, y: 0, z: g.pos.z - spine.z }, fwd);
      expect(ahead).toBeGreaterThan(0.1);
      expect(ahead).toBeLessThan(0.2);
      // Belt height: about 0.6 m under the eyes.
      expect(head.y - g.pos.y).toBeGreaterThan(0.5);
      expect(head.y - g.pos.y).toBeLessThan(0.7);
      // A touch to your right (the strumming side).
      expect(dot({ x: g.pos.x - torso.x, y: 0, z: g.pos.z - torso.z }, left)).toBeLessThan(0);
      // The neck to your left, rising, a little forward; the top facing out and tipped up to your eyes.
      expect(dot(g.ax, left)).toBeGreaterThan(0.75);
      expect(g.ax.y).toBeGreaterThan(0.2);
      expect(dot(g.ax, fwd)).toBeGreaterThan(0.1);
      expect(dot(g.az, fwd)).toBeGreaterThan(0.75);
      expect(g.az.y).toBeGreaterThan(0.05);
      // Strings toward the low E point up (as it's held).
      expect(g.ay.y).toBeGreaterThan(0.6);
      // Orthonormal.
      for (const a of [g.ax, g.ay, g.az]) expect(Math.hypot(a.x, a.y, a.z)).toBeCloseTo(1, 6);
      expect(Math.abs(dot(g.ax, g.ay)) + Math.abs(dot(g.ay, g.az)) + Math.abs(dot(g.ax, g.az))).toBeLessThan(1e-9);
      // The fretting hand's reach: the middle of the neck is within an arm's comfortable reach of the left shoulder.
      const mid = (GUITAR.neck.x0 + GUITAR.neck.x1) / 2;
      const neck = { x: g.pos.x + g.ax.x * mid, y: g.pos.y + g.ax.y * mid, z: g.pos.z + g.ax.z * mid };
      const shoulder = { x: head.x - fwd.x * 0.09 + left.x * 0.18, y: head.y - 0.22, z: head.z - fwd.z * 0.09 + left.z * 0.18 };
      expect(dist(neck, shoulder)).toBeLessThan(0.62);
    });
  }

  it('the body follows the head slowly: a glance doesn’t swing it, a turn does, the hands pull it', () => {
    let body = 0;
    // A glance down-left at the neck (0.4 rad for half a second): it hardly moves.
    for (let i = 0; i < 30; i++) body = followYaw(body, 0.4, null, 1 / 60);
    expect(Math.abs(body)).toBeLessThan(0.12);
    // Turned round to face somewhere else: it follows.
    for (let i = 0; i < 120; i++) body = followYaw(body, 1.5, null, 1 / 60);
    expect(Math.abs(body - 1.5)).toBeLessThan(0.5);
    // Hands out in front, the head looking aside: it stays nearer the hands.
    let b2 = 0;
    for (let i = 0; i < 300; i++) b2 = followYaw(b2, 1.0, 0, 1 / 60);
    let b3 = 0;
    for (let i = 0; i < 300; i++) b3 = followYaw(b3, 1.0, null, 1 / 60);
    expect(b2).toBeLessThan(b3);
    // Wraps round ±π.
    let b4 = 3.0;
    for (let i = 0; i < 200; i++) b4 = followYaw(b4, -3.0, null, 1 / 60);
    expect(Math.abs(Math.atan2(Math.sin(b4 + 3.0), Math.cos(b4 + 3.0)))).toBeLessThan(0.2);
  });
});

describe('the fretting hand decides what the strum plays', () => {
  const key = { tonic: 9, minor: true };
  /** The pitch of a rendered string (autocorrelation). */
  const pitch = (midi: number) => {
    const a = renderString(midi);
    const from = Math.round(BAND_RATE * 0.15);
    let best = -Infinity,
      lag0 = 0;
    for (let lag = 20; lag < 1000; lag++) {
      let c = 0;
      for (let i = from; i < from + 3000; i++) c += a[i] * a[i + lag];
      if (c > best) {
        best = c;
        lag0 = lag;
      }
    }
    return BAND_RATE / lag0;
  };

  it('its place along the neck picks the chord and how high it’s voiced', () => {
    const names = new Set<string>();
    let lastPos = -1;
    for (let k = 0; k < 6; k++) {
      const place = NUT_MUTE + ((k + 0.5) / 6) * (1 - NUT_MUTE);
      const f = fretting(place, key, false);
      expect(f.muted).toBe(false);
      names.add(chordName(f.chord));
      expect(f.position).toBeGreaterThanOrEqual(lastPos);
      lastPos = f.position;
    }
    expect(names.size).toBe(6);
    expect(fretting(0.999, key, false).position).toBe(TOP_POSITION);
    // A hand at the nut rests on the strings: muted.
    expect(fretting(NUT_MUTE * 0.5, key, false).muted).toBe(true);
    expect(fretting(NUT_MUTE * 0.5, key, true).seventh).toBe(false);
  });

  it('the same chord further up the neck sounds higher, and a squeeze adds its seventh', () => {
    const c = { root: 9, minor: true };
    const low = Array.from(voicing(c, new Int16Array(6), GUITAR.open, 0));
    const high = Array.from(voicing(c, new Int16Array(6), GUITAR.open, 5));
    const mean = (v: number[]) => v.filter((x) => x >= 0).reduce((a, b) => a + b, 0) / v.filter((x) => x >= 0).length;
    expect(high).not.toEqual(low);
    expect(mean(high)).toBeGreaterThan(mean(low));
    // Every played note is a chord tone, within four frets of the position.
    for (const [s, n] of high.entries()) {
      if (n < 0) continue;
      expect([0, 3, 7]).toContain((((n - 9) % 12) + 12) % 12);
      expect(n - GUITAR.open[s]).toBeGreaterThanOrEqual(5);
      expect(n - GUITAR.open[s]).toBeLessThanOrEqual(9);
    }
    const sev = Array.from(voicing(c, new Int16Array(6), GUITAR.open, 0, true));
    expect(sev.some((n) => n >= 0 && (((n - 9) % 12) + 12) % 12 === 10)).toBe(true);
    expect(low.some((n) => n >= 0 && (((n - 9) % 12) + 12) % 12 === 10)).toBe(false);
    // And it's heard: the top string's rendered pitch moves up with the hand.
    const topLow = low[5],
      topHigh = high[5];
    expect(topHigh).toBeGreaterThan(topLow);
    const pl = pitch(topLow),
      ph = pitch(topHigh);
    expect(Math.abs(pl - midiFreq(topLow)) / midiFreq(topLow)).toBeLessThan(0.03);
    expect(Math.abs(ph - midiFreq(topHigh)) / midiFreq(topHigh)).toBeLessThan(0.03);
    expect(ph).toBeGreaterThan(pl * 1.1);
  });

  it('two places on the neck play different notes (as the guitar is strummed)', () => {
    const a = fretting(0.2, key, false),
      b = fretting(0.75, key, false);
    const va = Array.from(voicing(a.chord, new Int16Array(6), GUITAR.open, a.position, a.seventh));
    const vb = Array.from(voicing(b.chord, new Int16Array(6), GUITAR.open, b.position, b.seventh));
    expect(va).not.toEqual(vb);
    // The hand sits on the neck there (neckPlace finds it back).
    const x = (p: number) => GUITAR.neck.x1 - p * (GUITAR.neck.x1 - GUITAR.neck.x0);
    expect(neckPlace(x(0.2), 0.02, 0.06)).toBeCloseTo(0.2, 5);
    expect(neckPlace(x(0.75), 0, 0.2)).toBe(-1);
  });

  it('rides the wire: position, seventh and mute (v2); a plain strum is the v1 code', () => {
    expect(guitarCode(14, 0b111110, true, guitarForm(0, false, false))).toBe(guitarCode(14, 0b111110, true));
    const evs = [
      { t: 0, inst: INST.guitar, a: guitarCode(14, 63, true, guitarForm(5, true, false)), v: 90 },
      { t: 20, inst: INST.guitar, a: guitarCode(3, 7, false, guitarForm(0, false, true)), v: 40 },
    ] as const;
    const back = decodeBand(encodeBand(evs as never)).map((e) => readGuitar(e.a));
    expect(back[0]).toEqual({ chord: 14, mask: 63, down: true, muted: false, seventh: true, position: 5 });
    expect(back[1]).toEqual({ chord: 3, mask: 7, down: false, muted: true, seventh: false, position: 0 });
    expect(decodeBand({ b: [0, INST.guitar, guitarCode(3, 7, true, 17), 40] })).toEqual([]);
  });
});
