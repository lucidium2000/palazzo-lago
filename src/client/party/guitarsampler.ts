import type { DecodeCtx, FetchFn } from './drumsampler';

/**
 * The band's electric guitar as recorded samples (a green Gretsch, from
 * Black And Green Guitars by Karoryfer Samples, CC0; tools/audio/build_guitar.py
 * packs them: public/audio/guitar/guitar.ogg, its map guitar.json): every
 * third semitone from the low E, a medium and a hard pluck of each, and a
 * staccato (a damped, short note: a palm mute). Fetched and decoded once,
 * when you first come near the stage (bandsynth.ts `prepare`), never at
 * startup; until then (or if they can't be: no network, no Opus) the
 * synthesized strings play.
 *
 * `planNote` (pure; tests/guitarplay.test.ts): the nearest take to a note
 * (played up or down to its pitch: a semitone or so), the layer by how hard
 * (soft notes from the medium take, turned down; hard ones the hard take),
 * levelled by the take's own peak, darker the softer.
 */

export interface GuitarTake {
  at: number;
  len: number;
  peak: number;
}

export interface GuitarManifest {
  source: string;
  rate: number;
  sprite: string;
  layers: string[];
  notes: { midi: number; layers: GuitarTake[]; stac: GuitarTake }[];
}

export const GUITAR_DIR = 'audio/guitar/';

export function guitarManifestOk(m: unknown): m is GuitarManifest {
  if (!m || typeof m !== 'object') return false;
  const g = m as GuitarManifest;
  const take = (t: GuitarTake) => !!t && Number.isFinite(t.at) && Number.isFinite(t.len) && t.len > 0 && t.peak > 0;
  return typeof g.sprite === 'string' && Array.isArray(g.notes) && g.notes.length > 0 && g.notes.every((n) => Number.isInteger(n.midi) && Array.isArray(n.layers) && n.layers.length > 0 && n.layers.every(take) && take(n.stac));
}

export interface GuitarPlan {
  take: GuitarTake;
  /** Playback rate (to the note's pitch), gain, low-pass (Hz). */
  rate: number;
  gain: number;
  cutoff: number;
}

/** Above this velocity, the hard take. */
export const HARD = 0.62;

/** A note `midi` at velocity 0..1 (muted: the staccato), into `out`; null if the manifest has nothing near it. */
export function planNote(m: GuitarManifest, midi: number, vel: number, muted: boolean, out: GuitarPlan = { take: m.notes[0].layers[0], rate: 1, gain: 1, cutoff: 8000 }): GuitarPlan | null {
  let best = -1,
    bd = Infinity;
  for (let i = 0; i < m.notes.length; i++) {
    const d = Math.abs(m.notes[i].midi - midi);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  if (best < 0 || bd > 3) return null;
  const n = m.notes[best];
  const v = Math.max(0, Math.min(1, vel));
  const take = muted ? n.stac : n.layers[Math.min(n.layers.length - 1, v >= HARD ? n.layers.length - 1 : 0)];
  out.take = take;
  out.rate = 2 ** ((midi - n.midi) / 12);
  // As loud as it was played (levelled by the take's own peak), the staccato a touch under.
  out.gain = (0.06 + 0.94 * v ** 1.5) * (0.41 / take.peak) * (muted ? 0.8 : 1);
  out.cutoff = 1800 + 11000 * v ** 1.3;
  return out;
}

export class GuitarSampler {
  state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  manifest: GuitarManifest | null = null;
  buffer: AudioBuffer | null = null;
  error = '';
  private plan: GuitarPlan | null = null;

  constructor(
    private base: string,
    private fetchFn: FetchFn,
  ) {}

  get ready() {
    return this.state === 'ready';
  }

  load(ctx: DecodeCtx): Promise<void> {
    if (this.state !== 'idle') return Promise.resolve();
    this.state = 'loading';
    const url = (f: string) => new URL(GUITAR_DIR + f, this.base).href;
    return (async () => {
      const r = await this.fetchFn(url('guitar.json'));
      if (!r.ok) throw new Error(`guitar.json: ${r.status}`);
      const m = await r.json();
      if (!guitarManifestOk(m)) throw new Error('guitar.json: malformed');
      const f = await this.fetchFn(url(m.sprite));
      if (!f.ok) throw new Error(`${m.sprite}: ${f.status}`);
      this.buffer = await ctx.decodeAudioData(await f.arrayBuffer());
      this.manifest = m;
      this.plan = { take: m.notes[0].layers[0], rate: 1, gain: 1, cutoff: 8000 };
      this.state = 'ready';
    })().catch((e: unknown) => {
      this.state = 'failed';
      this.error = String(e);
    });
  }

  /** A note's take and how to play it (reused object), or null while loading (play the synth). */
  note(midi: number, vel: number, muted: boolean): GuitarPlan | null {
    if (this.state !== 'ready' || !this.manifest || !this.plan) return null;
    return planNote(this.manifest, midi, vel, muted, this.plan);
  }
}
