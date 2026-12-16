import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BAND } from '../src/client/areas/pool';
import { Band, SEAT_Y } from '../src/client/party/band';
import { BELL, KIT, PAD, PADS, RIM, newHit, newStriker, strike } from '../src/client/party/bandhit';
import { DRUM_BUTTONS, DRUM_KEYMAP } from '../src/client/party/bandplay';
import { ART, KIT_SOUNDS, MIX, RoundRobin, SIDESTICK_VEL, chokes, layerGain, manifestOk, pickLayer, planHit, soundFor, type KitManifest } from '../src/client/party/drumkit';
import { DrumSampler, type FetchFn } from '../src/client/party/drumsampler';
import { INST, decodeBand, drumCode, encodeBand, readDrum } from '../src/client/net/bandwire';

const DIR = join(__dirname, '..', 'public', 'audio', 'drums');
const manifest = JSON.parse(readFileSync(join(DIR, 'kit.json'), 'utf8')) as KitManifest;

/** A fixed sequence of "random" numbers. */
function seq(...xs: number[]) {
  let i = 0;
  return () => xs[i++ % xs.length];
}

describe('the kit is laid out right-handed, as the drummer sees it', () => {
  const band = new Band(new THREE.Scene(), [null, null, null]);
  const b = BAND.find((x) => x.role === 'drums')!;
  // The drummer faces his yaw; his left is (cos, -sin) of it (as band.ts poses him).
  const fwd = new THREE.Vector3(Math.sin(b.yaw), 0, Math.cos(b.yaw));
  const left = new THREE.Vector3(Math.cos(b.yaw), 0, -Math.sin(b.yaw));
  const seat = new THREE.Vector3().setFromMatrixPosition(band.kitFrame);
  const world = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(band.kitFrame);
  const side = (p: { x: number; y: number; z: number }) => world(p).sub(seat).dot(left);
  const ahead = (p: { x: number; y: number; z: number }) => world(p).sub(seat).dot(fwd);

  it('faces the crowd (north of the stage: +z), from the throne', () => {
    expect(fwd.z).toBeGreaterThan(0.9);
  });

  it('hi-hat and snare on the drummer’s left; floor tom and ride on his right; kick in the middle', () => {
    expect(side(KIT.hat)).toBeGreaterThan(0.3);
    expect(side(KIT.snare)).toBeGreaterThan(0.08);
    expect(side(KIT.floor)).toBeLessThan(-0.3);
    expect(side(KIT.ride)).toBeLessThan(-0.3);
    expect(Math.abs(side(KIT.kick))).toBeLessThan(0.03);
    // The hat outside the snare; the snare between the knees, in front.
    expect(side(KIT.hat)).toBeGreaterThan(side(KIT.snare) + 0.15);
    expect(side(KIT.snare)).toBeLessThan(0.25);
    expect(ahead(KIT.snare)).toBeGreaterThan(0.25);
    // From the audience (facing the stage) the hi-hat is on their right: world -left.
    const audienceRight = left.clone();
    expect(world(KIT.hat).sub(seat).dot(audienceRight)).toBeGreaterThan(0);
  });

  it('rack toms over the kick (high left, mid right), crash above the hi-hat, ride above the floor tom', () => {
    expect(side(KIT.tom1)).toBeGreaterThan(0.05);
    expect(side(KIT.tom2)).toBeLessThan(-0.05);
    for (const t of [KIT.tom1, KIT.tom2]) {
      expect(t.y).toBeGreaterThan(KIT.kick.y + 0.5);
      expect(ahead(t)).toBeGreaterThan(ahead(KIT.snare));
    }
    expect(side(KIT.crash)).toBeGreaterThan(0.3);
    expect(KIT.crash.y).toBeGreaterThan(KIT.hat.y + 0.3);
    expect(ahead(KIT.crash)).toBeGreaterThan(ahead(KIT.hat));
    expect(KIT.ride.y).toBeGreaterThan(KIT.floor.y + 0.3);
    expect(Math.sign(side(KIT.ride))).toBe(Math.sign(side(KIT.floor)));
  });

  it('a sit-down kit for its throne: the snare a hand or so over the seat, hat above it, heads facing the throne', () => {
    expect(KIT.snare.y - SEAT_Y).toBeGreaterThanOrEqual(0.1);
    expect(KIT.snare.y - SEAT_Y).toBeLessThanOrEqual(0.2);
    expect(KIT.hat.y).toBeGreaterThan(KIT.snare.y + 0.12);
    for (const p of PADS) {
      if (p.id === PAD.kick) continue;
      // Tilted back toward the drummer (or flat), never away.
      expect(p.n.x * p.c.x + p.n.z * p.c.z).toBeLessThanOrEqual(1e-9);
      expect(Math.hypot(p.n.x, p.n.y, p.n.z)).toBeCloseTo(1, 6);
    }
  });

  it('the drummer plays it crossed: his right stick’s idle drum (the hat) is on his left, the left’s (the snare) right of it', () => {
    // songmaps.ts: the right hand's strikes are the hats, the left's the snare.
    expect(side(KIT.hat)).toBeGreaterThan(side(KIT.snare));
    expect(KIT.hat.y).toBeGreaterThan(KIT.snare.y);
  });

  it('keyboard and buttons follow the kit, left to right', () => {
    const leftKeys = ['KeyA', 'KeyS', 'KeyD', 'KeyC', 'KeyE'];
    for (const k of leftKeys) expect(PADS[DRUM_KEYMAP[k].pad].c.x).toBeGreaterThan(0);
    for (const k of ['KeyK', 'KeyL', 'KeyO']) expect(PADS[DRUM_KEYMAP[k].pad].c.x).toBeLessThan(0);
    expect(DRUM_KEYMAP.Space.pad).toBe(PAD.kick);
    // Buttons: each one no further left than the one before.
    const xs = DRUM_BUTTONS.map((b) => PADS[b.pad].c.x * (b.pad === PAD.kick ? 0 : 1));
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeLessThanOrEqual(xs[i - 1] + 1e-9);
    expect(DRUM_BUTTONS.map((b) => b.label)).toEqual(['Crash', 'Hi-hat', 'Snare', 'Tom', 'Kick', 'Floor', 'Ride']);
  });
});

describe('strokes: the ride’s bell, the snare’s rim', () => {
  const down = (pad: number, rho: number, speed: number) => {
    const p = PADS[pad];
    // A tangent in the pad's plane.
    const t = new THREE.Vector3(1, 0, 0);
    const n = new THREE.Vector3(p.n.x, p.n.y, p.n.z);
    t.addScaledVector(n, -t.dot(n)).normalize();
    const c = new THREE.Vector3(p.c.x, p.c.y, p.c.z).addScaledVector(t, rho);
    const st = newStriker();
    const out = newHit();
    const a = c.clone().addScaledVector(n, 0.04),
      b = c.clone().addScaledVector(n, 0.04 - speed / 60);
    strike(st, true, a.x, a.y, a.z, 1 / 60, 1, out);
    strike(st, true, b.x, b.y, b.z, 1 / 60, 1 + 1 / 60, out);
    return { ...out };
  };
  it('the middle of the ride is its bell; its bow is not', () => {
    expect(down(PAD.ride, PADS[PAD.ride].r * BELL * 0.5, 3).rim).toBe(true);
    expect(down(PAD.ride, PADS[PAD.ride].r * 0.7, 3).rim).toBe(false);
    expect(soundFor(PAD.ride, ART.rim)).toBe('bell');
    expect(soundFor(PAD.ride, ART.plain)).toBe('ride');
  });
  it('a snare’s edge: a rimshot when hard, a cross-stick click when soft', () => {
    const h = down(PAD.snare, PADS[PAD.snare].r * (RIM + 0.06), 5);
    expect(h.pad).toBe(PAD.snare);
    expect(h.rim).toBe(true);
    expect(soundFor(PAD.snare, ART.rim, h.vel)).toBe('rimshot');
    expect(soundFor(PAD.snare, ART.rim, SIDESTICK_VEL * 0.5)).toBe('sidestick');
    expect(soundFor(PAD.snare, ART.alt)).toBe('sidestick');
    expect(soundFor(PAD.hat, ART.plain)).toBe('hatClosed');
    expect(soundFor(PAD.hat, ART.rim)).toBe('hatOpen');
    expect(soundFor(PAD.hat, ART.alt)).toBe('hatPedal');
    expect(soundFor(PAD.kick, ART.plain)).toBe('kick');
  });
});

describe('velocity layers and round robins', () => {
  it('picks a louder layer for a harder hit, softest to loudest across the range', () => {
    for (const n of [2, 3, 4, 5]) {
      expect(pickLayer(0.02, n)).toBe(0);
      expect(pickLayer(1, n)).toBe(n - 1);
      let last = 0;
      for (let v = 0; v <= 1.0001; v += 0.01) {
        const l = pickLayer(v, n);
        expect(l).toBeGreaterThanOrEqual(last);
        last = l;
      }
      // Every layer is reachable.
      const seen = new Set<number>();
      for (let v = 0; v <= 1.0001; v += 0.005) seen.add(pickLayer(v, n));
      expect(seen.size).toBe(n);
    }
    expect(pickLayer(0.7, 1)).toBe(0);
    // The blur at an edge moves a hit at most one layer.
    for (let v = 0; v <= 1; v += 0.01) expect(Math.abs(pickLayer(v, 4, 1) - pickLayer(v, 4, -1))).toBeLessThanOrEqual(1);
  });

  it('gain rises with velocity within a layer, and the softest layer goes quiet', () => {
    expect(layerGain(0.01, 0, 4)).toBeLessThan(0.35);
    for (let l = 0; l < 4; l++) {
      const lo = (l / 4) ** (1 / 0.85) + 0.001,
        hi = ((l + 1) / 4) ** (1 / 0.85) - 0.001;
      expect(layerGain(hi, l, 4)).toBeGreaterThan(layerGain(lo, l, 4));
      expect(layerGain(hi, l, 4)).toBeLessThanOrEqual(1);
    }
  });

  it('a hit’s plan: louder and brighter for harder hits, a few cents of pitch either way', () => {
    const rr = new RoundRobin(seq(0.3, 0.7));
    const soft = planHit(manifest, PAD.snare, 0.15, ART.plain, rr, seq(0.5))!;
    const hard = planHit(manifest, PAD.snare, 0.95, ART.plain, rr, seq(0.5))!;
    expect(hard.layer).toBeGreaterThan(soft.layer);
    expect(hard.sample.peak * hard.gain).toBeGreaterThan(soft.sample.peak * soft.gain * 3);
    expect(hard.cutoff).toBeGreaterThan(soft.cutoff);
    for (const r of [0, 0.5, 0.999]) {
      const h = planHit(manifest, PAD.tom1, 0.6, ART.plain, rr, seq(r))!;
      expect(Math.abs(1200 * Math.log2(h.rate))).toBeLessThan(13);
    }
    for (const s of KIT_SOUNDS) expect(MIX[s]).toBeGreaterThan(0);
  });

  it('round robin never plays the same take twice running, and uses them all', () => {
    const rr = new RoundRobin();
    let last = -1;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const t = rr.next('snare:2', 3);
      expect(t).not.toBe(last);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(3);
      seen.add(t);
      last = t;
    }
    expect(seen.size).toBe(3);
    // Separate keys (sound, layer) keep separate turns; one take: always it.
    expect(rr.next('kick:0', 1)).toBe(0);
    // A machine-gun of the same snare hit through the planner: consecutive takes differ.
    const r2 = new RoundRobin();
    let prev = -1;
    for (let i = 0; i < 50; i++) {
      const h = planHit(manifest, PAD.snare, 0.6, ART.plain, r2, () => 0.5)!;
      expect(h.take).not.toBe(prev);
      prev = h.take;
    }
  });

  it('a closed hat or the pedal chokes an open hat; nothing else chokes anything', () => {
    expect(chokes('hatClosed')).toBe('hatOpen');
    expect(chokes('hatPedal')).toBe('hatOpen');
    for (const s of KIT_SOUNDS) if (s !== 'hatClosed' && s !== 'hatPedal') expect(chokes(s)).toBeNull();
    const rr = new RoundRobin();
    expect(planHit(manifest, PAD.hat, 0.6, ART.plain, rr)!.chokes).toBe('hatOpen');
    expect(planHit(manifest, PAD.hat, 0.6, ART.alt, rr)!.chokes).toBe('hatOpen');
    expect(planHit(manifest, PAD.hat, 0.6, ART.rim, rr)!.chokes).toBeNull();
  });
});

describe('the samples', () => {
  /** An Ogg Opus file's duration: its last page's granule position, less the pre-skip, at 48 kHz. */
  function oggSeconds(buf: Buffer): number {
    const last = buf.lastIndexOf('OggS');
    const gran = Number(buf.readBigInt64LE(last + 6));
    const head = buf.indexOf('OpusHead');
    const preSkip = buf.readUInt16LE(head + 10);
    return (gran - preSkip) / 48000;
  }

  it('the manifest is whole, its sprites are there, and the kit is under 4 MB', () => {
    expect(manifestOk(manifest)).toBe(true);
    expect(manifest.source).toMatch(/CC0/);
    let bytes = 0;
    for (const [name, file] of Object.entries(manifest.sprites)) {
      const buf = Buffer.from(readFileSync(join(DIR, file)));
      bytes += statSync(join(DIR, file)).size;
      expect(buf.subarray(0, 4).toString()).toBe('OggS');
      const secs = oggSeconds(buf);
      for (const s of KIT_SOUNDS) {
        const e = manifest.sounds[s];
        if (e.sprite !== name) continue;
        for (const l of e.layers) for (const t of l) expect(t.at + t.len).toBeLessThanOrEqual(secs + 1e-3);
      }
    }
    expect(bytes).toBeGreaterThan(200_000);
    expect(bytes).toBeLessThan(4 * 1024 * 1024);
  });

  it('at least three velocity layers of several takes for the kick, snare and toms; real hats and cymbals', () => {
    for (const s of ['kick', 'snare', 'tom1', 'tom2', 'floor'] as const) {
      expect(manifest.sounds[s].layers.length).toBeGreaterThanOrEqual(3);
      for (const l of manifest.sounds[s].layers) expect(l.length).toBeGreaterThanOrEqual(3);
    }
    for (const s of ['hatClosed', 'hatOpen', 'hatPedal', 'rimshot', 'sidestick', 'crash', 'ride', 'bell'] as const) {
      expect(manifest.sounds[s].layers.length).toBeGreaterThanOrEqual(2);
      for (const l of manifest.sounds[s].layers) expect(l.length).toBeGreaterThanOrEqual(2);
    }
    // Layers recorded soft to loud: each louder than the one below (by its takes' average peak).
    for (const s of ['kick', 'tom1', 'tom2', 'floor', 'crash', 'ride'] as const) {
      const peaks = manifest.sounds[s].layers.map((l) => l.reduce((a, t) => a + t.peak, 0) / l.length);
      for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThan(peaks[i - 1]);
    }
    // Cymbals ring out (a natural decay), a closed hat doesn't.
    expect(manifest.sounds.crash.layers.at(-1)![0].len).toBeGreaterThan(2.5);
    expect(manifest.sounds.hatClosed.layers[0][0].len).toBeLessThan(0.8);
  });

  it('plays the synth while they load: no plan until they’re decoded; a failed load stays on the synth', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchFn: FetchFn = async (url) => {
      if (url.endsWith('.json')) return { ok: true, json: async () => manifest, arrayBuffer: async () => new ArrayBuffer(0) };
      await gate;
      return { ok: true, json: async () => null, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    const decoded = { length: 48000 * 140, sampleRate: 48000, numberOfChannels: 1 } as AudioBuffer;
    let decodes = 0;
    const ctx = { decodeAudioData: async () => (decodes++, decoded) };
    const k = new DrumSampler('http://x/', fetchFn);
    expect(k.state).toBe('idle');
    expect(k.plan(PAD.snare, 0.7, ART.plain)).toBeNull();
    const done = k.load(ctx);
    expect(k.state).toBe('loading');
    expect(k.plan(PAD.snare, 0.7, ART.plain)).toBeNull();
    // Asking again doesn't load it twice.
    void k.load(ctx);
    release();
    await done;
    expect(k.state).toBe('ready');
    expect(decodes).toBe(1);
    const p = k.plan(PAD.snare, 0.7, ART.plain)!;
    expect(p.buffer).toBe(decoded);
    expect(p.hit.sound).toBe('snare');

    const bad = new DrumSampler('http://x/', async () => ({ ok: false, status: 404, json: async () => null, arrayBuffer: async () => new ArrayBuffer(0) }));
    await bad.load(ctx);
    expect(bad.state).toBe('failed');
    expect(bad.plan(PAD.kick, 1, ART.plain)).toBeNull();
    expect(manifestOk({ sounds: {} })).toBe(false);
  });
});

describe('band wire: the new strokes', () => {
  it('sidestick and hat pedal ride as v2 codes; v1 codes are unchanged', () => {
    expect(drumCode(PAD.snare, true, false)).toBe(8);
    expect(drumCode(PAD.crash, false, true)).toBe(21);
    expect(readDrum(drumCode(PAD.hat, false, false, true))).toEqual({ pad: PAD.hat, rim: false, choke: false, alt: true });
    expect(readDrum(drumCode(PAD.ride, true, false))).toEqual({ pad: PAD.ride, rim: true, choke: false, alt: false });
    const back = decodeBand(
      encodeBand([
        { t: 0, inst: INST.drums, a: drumCode(PAD.snare, false, false, true), v: 70 },
        { t: 10, inst: INST.drums, a: drumCode(PAD.hat, false, true), v: 0 },
      ]),
    );
    expect(back.map((e) => readDrum(e.a))).toEqual([
      { pad: PAD.snare, rim: false, choke: false, alt: true },
      { pad: PAD.hat, rim: false, choke: true, alt: false },
    ]);
    // An alt with no velocity is malformed.
    expect(decodeBand({ b: [0, INST.drums, drumCode(PAD.hat, false, false, true), 0] })).toEqual([]);
  });
});
