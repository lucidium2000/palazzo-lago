/**
 * The band's drum kit as recorded samples (pure: no WebAudio; unit tested in
 * tests/drumkit.test.ts). The samples are Big Rusty Drums by Karoryfer
 * Samples (CC0), mixed from the close mics and the overheads (a little room),
 * trimmed and packed into one sprite by tools/audio/build_drums.py:
 * public/audio/drums/kit.ogg, its map kit.json.
 *
 * - What sounds: a pad (bandhit.ts PAD) and how it was hit (`art`: plain,
 *   rim, alt) name a sound: the snare's rim is a rimshot (soft, a
 *   cross-stick click), its alt a sidestick; the hi-hat's rim is open, its
 *   alt the foot closing it; the ride's rim (its bell, near the middle) the
 *   bell.
 * - How hard picks the velocity layer (each piece is recorded at several
 *   strengths: a soft hit is a soft recording, not a loud one turned down),
 *   with a little blur at the layer edges, then a gain within the layer and a
 *   low-pass (softer: darker) and a few cents of pitch either way.
 * - Round robin: each layer has several takes of the same stroke; a hit never
 *   plays the take the last one at that layer played (no machine gun).
 * - Chokes: a closed hat or the pedal stops an open hat ringing (as closing
 *   the cymbals does).
 */

import { PAD } from './bandhit';

export type KitSound = 'kick' | 'snare' | 'rimshot' | 'sidestick' | 'tom1' | 'tom2' | 'floor' | 'hatClosed' | 'hatPedal' | 'hatOpen' | 'crash' | 'ride' | 'bell';
export const KIT_SOUNDS: readonly KitSound[] = ['kick', 'snare', 'rimshot', 'sidestick', 'tom1', 'tom2', 'floor', 'hatClosed', 'hatPedal', 'hatOpen', 'crash', 'ride', 'bell'];

/** How a pad was hit. */
export const ART = { plain: 0, rim: 1, alt: 2 } as const;
export type Art = 0 | 1 | 2;

/** One take in the sprite: where it starts and how long it is (s), its peak and its first 100 ms's RMS. */
export interface KitSample {
  at: number;
  len: number;
  peak: number;
  rms: number;
}

export interface KitManifest {
  source: string;
  rate: number;
  sprites: Record<string, string>;
  /** Each sound's velocity layers (soft to loud), each a list of round-robin takes. */
  sounds: Record<KitSound, { sprite: string; layers: KitSample[][] }>;
}

/** Below this velocity a rim hit on the snare is a cross-stick click, not a rimshot. */
export const SIDESTICK_VEL = 0.3;

/** The sound a pad makes, hit this way at this velocity. */
export function soundFor(pad: number, art: Art, vel = 1): KitSound {
  switch (pad) {
    case PAD.kick:
      return 'kick';
    case PAD.snare:
      return art === ART.alt ? 'sidestick' : art === ART.rim ? (vel < SIDESTICK_VEL ? 'sidestick' : 'rimshot') : 'snare';
    case PAD.hat:
      return art === ART.alt ? 'hatPedal' : art === ART.rim ? 'hatOpen' : 'hatClosed';
    case PAD.tom1:
      return 'tom1';
    case PAD.tom2:
      return 'tom2';
    case PAD.floor:
      return 'floor';
    case PAD.crash:
      return 'crash';
    default:
      return art === ART.rim || art === ART.alt ? 'bell' : 'ride';
  }
}

/** What a sound stops when it starts: the closed hat and the pedal stop an open hat. */
export function chokes(s: KitSound): KitSound | null {
  return s === 'hatClosed' || s === 'hatPedal' ? 'hatOpen' : null;
}

/** Velocity 0..1 warped for the layers (a touch more room for the soft ones). */
const warp = (v: number) => Math.max(0, Math.min(1, v)) ** 0.85;

/**
 * The layer (0 soft .. n-1 loud) for velocity `vel`; `jitter` (-1..1, e.g.
 * random) blurs the edges between layers a little, as a real stroke would.
 */
export function pickLayer(vel: number, n: number, jitter = 0): number {
  if (n <= 1) return 0;
  const w = warp(vel) + jitter * 0.035;
  return Math.max(0, Math.min(n - 1, Math.floor(w * n)));
}

/** Gain within a layer: the softest layer fades down to quiet, the others shade between their neighbours. */
export function layerGain(vel: number, layer: number, n: number): number {
  const w = warp(vel);
  const lo = layer / n,
    hi = (layer + 1) / n;
  const pos = Math.max(0, Math.min(1, (w - lo) / (hi - lo)));
  return layer === 0 ? 0.2 + 0.8 * pos ** 0.8 : 0.76 + 0.24 * pos;
}

/** Round-robin takes: never the same take twice running at one layer of one sound. */
export class RoundRobin {
  private last = new Map<string, number>();
  constructor(private rng: () => number = Math.random) {}
  next(key: string, n: number): number {
    if (n <= 1) return 0;
    const prev = this.last.get(key) ?? -1;
    let i = Math.floor(this.rng() * (prev >= 0 ? n - 1 : n));
    if (prev >= 0 && i >= prev) i++;
    i = Math.min(n - 1, Math.max(0, i));
    this.last.set(key, i);
    return i;
  }
}

/** Each sound's level in the kit (the samples are normalised a piece at a time). */
export const MIX: Record<KitSound, number> = {
  kick: 1.1,
  snare: 0.95,
  rimshot: 0.85,
  sidestick: 0.75,
  tom1: 0.8,
  tom2: 0.8,
  floor: 0.85,
  hatClosed: 0.55,
  hatPedal: 0.5,
  hatOpen: 0.5,
  crash: 0.75,
  ride: 0.7,
  bell: 0.55,
};

export interface KitHit {
  sound: KitSound;
  layer: number;
  take: number;
  sample: KitSample;
  /** Linear gain, playback rate, low-pass cutoff (Hz). */
  gain: number;
  rate: number;
  cutoff: number;
  /** The sound this one cuts off (an open hat), or null. */
  chokes: KitSound | null;
}

/**
 * Everything about one hit: which take of which layer, how loud, its pitch
 * (a few cents either way) and brightness. `rng` for the variation (tests
 * pass a fixed one).
 */
export function planHit(m: KitManifest, pad: number, vel: number, art: Art, rr: RoundRobin, rng: () => number = Math.random): KitHit | null {
  const sound = soundFor(pad, art, vel);
  const s = m.sounds[sound];
  if (!s || !s.layers.length) return null;
  const v = Math.max(0, Math.min(1, vel));
  const n = s.layers.length;
  const layer = pickLayer(v, n, rng() * 2 - 1);
  const takes = s.layers[layer];
  if (!takes.length) return null;
  const take = rr.next(`${sound}:${layer}`, takes.length);
  const w = warp(v);
  const pos = Math.max(0, Math.min(1, w * n - layer));
  return {
    sound,
    layer,
    take,
    sample: takes[take],
    gain: layerGain(v, layer, n) * MIX[sound],
    // ±8 cents, and a hard hit a hair sharper (the head's tension under the stick).
    rate: 2 ** (((rng() * 2 - 1) * 8 + 4 * w) / 1200),
    // Soft within its layer: a little darker. (The recordings carry the rest.)
    cutoff: Math.min(20000, 5200 * 3.9 ** (0.3 + 0.7 * pos) + (layer === n - 1 ? 4000 : 0)),
    chokes: chokes(sound),
  };
}

/** Does the manifest have every sound, each with at least one take per layer? */
export function manifestOk(m: unknown): m is KitManifest {
  if (!m || typeof m !== 'object') return false;
  const s = (m as KitManifest).sounds;
  if (!s || typeof s !== 'object') return false;
  for (const k of KIT_SOUNDS) {
    const e = s[k];
    if (!e || !Array.isArray(e.layers) || !e.layers.length) return false;
    for (const l of e.layers) if (!Array.isArray(l) || !l.length || l.some((t) => !(t.len > 0) || !(t.at >= 0))) return false;
  }
  return true;
}
