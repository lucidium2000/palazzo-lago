import * as THREE from 'three';
import { PAD } from './bandhit';
import { ART, type Art } from './drumkit';
import { DrumSampler } from './drumsampler';
import { GuitarSampler } from './guitarsampler';
import { BAND_RATE, DRUM_SOUNDS, VoicePool, keyZoneOf, keyZones, renderDrum, renderEPiano, renderString, type DrumSound } from './bandtone';

/**
 * The band's instruments as you (and your friends) play them: three small
 * samplers over bandtone.ts's sounds, each sounding from its instrument on
 * the stage (a positional source), each with its own fixed pool of voices
 * (a buffer source through a low-pass and a gain: how hard sets both, soft
 * hits darker), so a flurry never piles up sources:
 *
 *  - drums: recorded samples (drumkit.ts, drumsampler.ts: velocity layers,
 *    round robins, fetched once as you come near the stage), the synth
 *    until they're in; 8 voices on a headset (12 on a screen); a closed
 *    hi-hat or the pedal cuts an open one off, a hand on a cymbal chokes it;
 *  - guitar: a voice per string (a string re-plucked stops its last note),
 *    through a touch of amp drive;
 *  - keys: 10 voices (14), each held while its key is down, a short release.
 *
 * The buffers are made a piece a frame once you're near the stage (`step`).
 * The band's own music (her set) carries on; this sits on top of it, a
 * little under it.
 */

interface Slot {
  filter: BiquadFilterNode;
  gain: GainNode;
  src: AudioBufferSourceNode | null;
  /** What it's playing (a pad, a string, a key), for chokes and note-offs. */
  what: number;
}

interface Group {
  pool: VoicePool;
  slots: Slot[];
  bus: GainNode;
  out: THREE.PositionalAudio;
}

const PAD_SOUND: Record<number, DrumSound> = {
  [PAD.snare]: 'snare',
  [PAD.hat]: 'hatClosed',
  [PAD.tom1]: 'tom1',
  [PAD.tom2]: 'tom2',
  [PAD.floor]: 'floor',
  [PAD.crash]: 'crash',
  [PAD.ride]: 'ride',
  [PAD.kick]: 'kick',
};

export type BandInst = 'keys' | 'drums' | 'guitar';

/** The sampled kit against the band's recorded music (-14 LUFS): about where a kit on the stage sits in the mix. */
export const SAMPLE_LEVEL = 1.75;
/** The recorded guitar against the band's music: about where a guitar on the stage sits. */
export const GUITAR_LEVEL = 1.6;
/** An open hat's voices are tagged apart from the hat's own (the closed hat and pedal choke them). */
const OPEN_HAT = PAD.hat + 100;

export class BandSynth {
  private groups: Partial<Record<BandInst, Group>> = {};
  private drums = new Map<DrumSound, AudioBuffer>();
  /** The recorded kit (the synth's drums until it's loaded). */
  readonly kit = new DrumSampler(typeof document !== 'undefined' ? document.baseURI : 'http://localhost/', (u) => fetch(u));
  /** The recorded guitar (the synthesized strings until it's loaded). */
  readonly guitarKit = new GuitarSampler(typeof document !== 'undefined' ? document.baseURI : 'http://localhost/', (u) => fetch(u));
  private strings = new Map<number, AudioBuffer>();
  private keyBufs = new Map<number, AudioBuffer>();
  private todo: (() => void)[] = [];
  private prepared = false;
  private wantStrings: number[] = [];
  muted = () => false;
  readonly stats = { hits: 0, sampled: 0, plucks: 0, keys: 0, stolen: 0 };

  constructor(
    private listener: THREE.AudioListener,
    private at: Record<BandInst, THREE.Object3D>,
    private light: boolean,
  ) {}

  private get ctx() {
    return this.listener.context;
  }

  /** Coming near the stage: queue the sounds to make (one a frame from `step`). */
  prepare() {
    if (this.prepared) return;
    this.prepared = true;
    void this.kit.load(this.ctx);
    void this.guitarKit.load(this.ctx);
    for (const d of DRUM_SOUNDS) this.todo.push(() => this.drums.set(d, this.buffer(renderDrum(d))));
    // The middle of the keys first.
    const zones = keyZones().sort((a, b) => Math.abs(a - 62) - Math.abs(b - 62));
    for (const z of zones) this.todo.push(() => this.keyBufs.set(z, this.buffer(renderEPiano(z))));
  }

  /** Make these guitar notes ahead of time (the chords in the song's key). */
  wantNotes(notes: Iterable<number>) {
    for (const n of notes) if (n >= 0 && !this.strings.has(n) && !this.wantStrings.includes(n)) this.wantStrings.push(n);
  }

  /** One piece of the sounds (a buffer) per call: cheap enough for every frame. */
  step() {
    const job = this.todo.shift();
    if (job) return job();
    const n = this.wantStrings.shift();
    if (n !== undefined && !this.strings.has(n)) this.strings.set(n, this.buffer(renderString(n)));
  }

  get ready() {
    return this.prepared && this.todo.length === 0;
  }

  private buffer(data: Float32Array): AudioBuffer {
    const b = this.ctx.createBuffer(1, data.length, BAND_RATE);
    b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    return b;
  }

  private group(inst: BandInst): Group {
    let g = this.groups[inst];
    if (g) return g;
    const ctx = this.ctx;
    const bus = ctx.createGain();
    bus.gain.value = inst === 'drums' ? 0.5 : inst === 'guitar' ? 0.42 : 0.36;
    let tail: AudioNode = bus;
    if (inst === 'guitar') {
      // A little amp: soft clipping and a cabinet's roll-off.
      const drive = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = Math.tanh(1.8 * x) / Math.tanh(1.8);
      }
      drive.curve = curve;
      drive.oversample = '2x';
      // The cabinet: no deep lows, a little body around 120 Hz and bite around 1.8 kHz, the fizz rolled off.
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 85;
      const body = ctx.createBiquadFilter();
      body.type = 'peaking';
      body.frequency.value = 120;
      body.Q.value = 0.9;
      body.gain.value = 3;
      const bite = ctx.createBiquadFilter();
      bite.type = 'peaking';
      bite.frequency.value = 1800;
      bite.Q.value = 1.1;
      bite.gain.value = 2.5;
      const cab = ctx.createBiquadFilter();
      cab.type = 'lowpass';
      cab.frequency.value = 4800;
      cab.Q.value = 0.9;
      bus.connect(hp).connect(drive).connect(body).connect(bite).connect(cab);
      tail = cab;
    }
    const out = new THREE.PositionalAudio(this.listener);
    out.setRefDistance(2.2);
    out.setRolloffFactor(1);
    out.setDistanceModel('inverse');
    out.setNodeSource(tail as unknown as AudioBufferSourceNode);
    this.at[inst].add(out);
    const n = inst === 'guitar' ? 6 : inst === 'drums' ? (this.light ? 8 : 12) : this.light ? 10 : 14;
    const slots: Slot[] = [];
    for (let i = 0; i < n; i++) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.4;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      filter.connect(gain).connect(bus);
      slots.push({ filter, gain, src: null, what: -1 });
    }
    g = { pool: new VoicePool(n), slots, bus, out };
    this.groups[inst] = g;
    return g;
  }

  private canPlay() {
    return !this.muted() && this.ctx.state === 'running';
  }

  /** Starts `buf` on voice `i` of group `g` at `when`, as loud as `amp`, as bright as `cutoff` (Hz). */
  private start(g: Group, i: number, buf: AudioBuffer, when: number, amp: number, cutoff: number, rate = 1, what = -1, offset = 0, duration = 0) {
    const s = g.slots[i];
    const gn = s.gain.gain;
    let t = when;
    if (s.src) {
      this.stats.stolen++;
      gn.cancelScheduledValues(when);
      gn.setValueAtTime(gn.value, when);
      gn.linearRampToValueAtTime(0, when + 0.005);
      try {
        s.src.stop(when + 0.006);
      } catch {
        /* already stopped */
      }
      s.src.onended = null;
      t = when + 0.006;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(s.filter);
    s.filter.frequency.setValueAtTime(Math.min(16000, cutoff), t);
    gn.cancelScheduledValues(t);
    gn.setValueAtTime(amp, t);
    if (duration > 0) src.start(t, offset, duration);
    else src.start(t);
    s.what = what;
    src.onended = () => {
      if (s.src !== src) return;
      s.src = null;
      s.what = -1;
      g.pool.free(i);
    };
    s.src = src;
  }

  private fade(g: Group, i: number, when: number, tau: number) {
    const s = g.slots[i];
    if (!s.src) return;
    const gn = s.gain.gain;
    gn.cancelScheduledValues(when);
    gn.setValueAtTime(gn.value, when);
    gn.setTargetAtTime(0, when, tau);
    try {
      s.src.stop(when + tau * 6);
    } catch {
      /* already stopped */
    }
  }

  /**
   * A drum or cymbal (pad: bandhit.ts PAD) hit at velocity 0..1; `rim` a
   * rimshot (on the hi-hat: open; on the ride: its bell), `alt` the other
   * stroke (the snare's sidestick, the hi-hat's pedal).
   */
  drum(pad: number, vel: number, rim = false, delay = 0, alt = false) {
    if (!this.canPlay() || pad < 0 || pad > PAD.kick) return;
    const art: Art = alt ? ART.alt : rim ? ART.rim : ART.plain;
    const g = this.group('drums');
    const when = this.ctx.currentTime + Math.max(0, delay);
    const v = Math.max(0, Math.min(1, vel));
    const p = this.kit.plan(pad, v, art);
    if (p) {
      const h = p.hit;
      // A closed hat (or a foot on it) stops the open one ringing.
      if (h.chokes) this.chokeWhat(g, OPEN_HAT, when, 0.03);
      const i = g.pool.alloc(pad, when);
      this.start(g, i, p.buffer, when, h.gain * SAMPLE_LEVEL, h.cutoff, h.rate, h.sound === 'hatOpen' ? OPEN_HAT : pad, h.sample.at, h.sample.len);
      this.stats.hits++;
      this.stats.sampled++;
      return;
    }
    // The synth, while the samples load.
    let kind = PAD_SOUND[pad];
    let quiet = 1;
    if (pad === PAD.snare && (rim || alt)) kind = 'rim';
    if (pad === PAD.hat && rim && !alt) kind = 'hatOpen';
    if (pad === PAD.hat && alt) quiet = 0.5;
    const buf = this.drums.get(kind);
    if (!buf) return;
    if (kind === 'hatClosed') this.chokeWhat(g, OPEN_HAT, when, 0.02);
    const i = g.pool.alloc(pad, when);
    const amp = (0.05 + 0.95 * v ** 1.6) * (kind === 'kick' ? 1.1 : kind === 'hatClosed' ? 0.6 : 1) * quiet;
    const cutoff = (kind === 'kick' ? 900 : 1400) + 14000 * v ** 1.5;
    // (Each hit a touch different: a real stick never lands the same twice.)
    const rate = 1 + (Math.sin(this.stats.hits * 12.9898) * 0.5) * 0.02;
    this.start(g, i, buf, when, amp, cutoff, rate, kind === 'hatOpen' ? OPEN_HAT : pad);
    this.stats.hits++;
  }

  /** The hi-hat closing (the pedal down after it was open): an open hat stops. */
  hatClose(delay = 0) {
    const g = this.groups.drums;
    if (!g) return;
    this.chokeWhat(g, OPEN_HAT, this.ctx.currentTime + Math.max(0, delay), 0.03);
  }

  /** A hand on a cymbal: it stops ringing. */
  choke(pad: number, delay = 0) {
    const g = this.groups.drums;
    if (!g) return;
    const when = this.ctx.currentTime + Math.max(0, delay);
    this.chokeWhat(g, pad, when, 0.04);
    if (pad === PAD.hat) this.chokeWhat(g, OPEN_HAT, when, 0.04);
  }

  private chokeWhat(g: Group, what: number, when: number, tau: number) {
    for (let i = 0; i < g.slots.length; i++) if (g.slots[i].what === what && g.slots[i].src) this.fade(g, i, when, tau);
  }

  /**
   * A guitar string (0 low E .. 5) plucked at `midi`, velocity 0..1; muted:
   * a palm mute (the recorded staccato, or the synth's note stopped short).
   * Each string its own voice: a re-pluck stops the note it was ringing.
   */
  pluck(string: number, midi: number, vel: number, delay = 0, muted = false) {
    if (!this.canPlay() || string < 0 || string > 5) return;
    const g = this.group('guitar');
    const when = this.ctx.currentTime + Math.max(0, delay);
    g.pool.note[string] = midi;
    g.pool.start[string] = when;
    const v = Math.max(0, Math.min(1, vel));
    const p = this.guitarKit.note(midi, v, muted);
    if (p && this.guitarKit.buffer) {
      this.start(g, string, this.guitarKit.buffer, when, p.gain * GUITAR_LEVEL, p.cutoff, p.rate, string, p.take.at, p.take.len);
      this.stats.plucks++;
      this.stats.sampled++;
      return;
    }
    let buf = this.strings.get(midi);
    if (!buf) {
      buf = this.buffer(renderString(midi));
      this.strings.set(midi, buf);
    }
    this.start(g, string, buf, when, 0.08 + 0.92 * v ** 1.4, 900 + 7000 * v ** 1.3, 1, string);
    if (muted) this.fade(g, string, when + 0.06, 0.04);
    this.stats.plucks++;
  }

  /** Mutes a string (the fretting hand let go): a quick fade. */
  damp(string: number, delay = 0) {
    const g = this.groups.guitar;
    if (!g) return;
    this.fade(g, string, this.ctx.currentTime + Math.max(0, delay), 0.05);
  }

  /** A key down on the stage keyboard (velocity 0..1). */
  keyOn(midi: number, vel: number, delay = 0) {
    if (!this.canPlay()) return;
    const z = keyZoneOf(midi);
    const buf = this.keyBufs.get(z) ?? this.nearestKey(z);
    if (!buf) return;
    const g = this.group('keys');
    const when = this.ctx.currentTime + Math.max(0, delay);
    // The same key again: its last note fades first.
    for (let i = 0; i < g.slots.length; i++) if (g.slots[i].what === midi && g.slots[i].src) this.fade(g, i, when, 0.03);
    const i = g.pool.alloc(midi, when);
    const v = Math.max(0, Math.min(1, vel));
    this.start(g, i, buf, when, 0.06 + 0.94 * v ** 1.6, 1200 + 9000 * v ** 1.4, 2 ** ((midi - z) / 12), midi);
    this.stats.keys++;
  }

  keyOff(midi: number, delay = 0) {
    const g = this.groups.keys;
    if (!g) return;
    const when = this.ctx.currentTime + Math.max(0, delay);
    for (let i = 0; i < g.slots.length; i++) if (g.slots[i].what === midi && g.slots[i].src) this.fade(g, i, when, 0.12);
  }

  private nearestKey(z: number): AudioBuffer | null {
    let best: AudioBuffer | null = null,
      bd = Infinity;
    for (const [k, b] of this.keyBufs)
      if (Math.abs(k - z) < bd) {
        bd = Math.abs(k - z);
        best = b;
      }
    if (best && bd <= 6) return best;
    // Nothing near yet: make it now (a one-off: they're made in the background as you walk up).
    const b = this.buffer(renderEPiano(z));
    this.keyBufs.set(z, b);
    return b;
  }

  /** Voices sounding per instrument (for the tests and the curious). */
  get voices() {
    return { keys: this.groups.keys?.pool.active ?? 0, drums: this.groups.drums?.pool.active ?? 0, guitar: this.groups.guitar?.pool.active ?? 0 };
  }
}
