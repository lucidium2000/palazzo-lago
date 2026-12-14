import { RoundRobin, manifestOk, planHit, type Art, type KitHit, type KitManifest } from './drumkit';

/**
 * Loading the drum kit's samples (drumkit.ts says what they are): fetched
 * and decoded once, when you first come near the stage (bandsynth.ts
 * `prepare`), never at startup. Until they're in (or if they can't be: no
 * network, a browser that can't decode Opus) `plan` says null and the synth
 * plays instead.
 */

/** What it needs of an AudioContext (a fake in the tests). */
export interface DecodeCtx {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
}

export type FetchFn = (url: string) => Promise<{ ok: boolean; status?: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

export const KIT_DIR = 'audio/drums/';

export class DrumSampler {
  state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  manifest: KitManifest | null = null;
  private buffers = new Map<string, AudioBuffer>();
  readonly rr: RoundRobin;
  error = '';

  constructor(
    private base: string,
    private fetchFn: FetchFn,
    rng: () => number = Math.random,
    private rand: () => number = rng,
  ) {
    this.rr = new RoundRobin(rng);
  }

  get ready() {
    return this.state === 'ready';
  }

  /** Starts loading (once): the manifest, then each sprite, decoded on `ctx`. */
  load(ctx: DecodeCtx): Promise<void> {
    if (this.state !== 'idle') return Promise.resolve();
    this.state = 'loading';
    const url = (f: string) => new URL(KIT_DIR + f, this.base).href;
    return (async () => {
      const r = await this.fetchFn(url('kit.json'));
      if (!r.ok) throw new Error(`kit.json: ${r.status}`);
      const m = await r.json();
      if (!manifestOk(m)) throw new Error('kit.json: malformed');
      for (const [name, file] of Object.entries(m.sprites)) {
        const f = await this.fetchFn(url(file));
        if (!f.ok) throw new Error(`${file}: ${f.status}`);
        this.buffers.set(name, await ctx.decodeAudioData(await f.arrayBuffer()));
      }
      this.manifest = m;
      this.state = 'ready';
    })().catch((e: unknown) => {
      this.state = 'failed';
      this.error = String(e);
    });
  }

  /** A hit's take, gain, pitch and brightness, and the buffer it's in; null while loading (play the synth). */
  plan(pad: number, vel: number, art: Art): { hit: KitHit; buffer: AudioBuffer } | null {
    if (this.state !== 'ready' || !this.manifest) return null;
    const hit = planHit(this.manifest, pad, vel, art, this.rr, this.rand);
    if (!hit) return null;
    const buffer = this.buffers.get(this.manifest.sounds[hit.sound].sprite);
    return buffer ? { hit, buffer } : null;
  }
}
