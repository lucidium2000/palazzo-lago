import * as THREE from 'three';
import type { Sound } from './audio';
import type { Hud } from './hud';
import { lineId, type VoiceId } from './speech';
import { Mouths, MOUTH_FADE, type MouthLine } from './mouths';
import { fitsBody, voiceProfile, type BodyLook } from './voiceprofile';

/**
 * People talking out loud. Every line is a recorded clip (public/voices, made
 * with tools/voices/render.py) played as 3D sound from the speaker's mouth, so
 * you hear who is talking and where. A line without a clip is a caption, never
 * the browser's speech voice (`recordedOnly` is the only behaviour now). Captions
 * are off unless you turn them on (or a line has no recording, or its clip
 * wouldn't play).
 *
 * A mouth only moves with a sound (`voiced`): faces.ts opens a person's mouth
 * only while a clip of theirs is actually playing (or, with the game muted, a
 * recorded line of theirs is running its length), never for a caption, a clip
 * still loading, one that failed to load or arrived too late, or a suspended
 * audio context. `stats` and `log` count what happened (debugging, the
 * headless check in scripts/).
 *
 * One voice per person (mouths.ts): a line from someone who's still talking
 * cuts off what they were saying (a short fade), and their queued lines
 * (`later`) are dropped. `hush` stops them (you started talking to them).
 */

interface Live {
  audio: THREE.PositionalAudio;
  follow: (() => THREE.Vector3 | null) | null;
  until: number;
  group: string;
  priority: boolean;
  base: number;
  /** Who is talking (their mouth moves with this clip), if known. */
  speaker: object | null;
  /** Taps the clip (before 3D panning) so mouths follow the actual words. */
  analyser: AnalyserNode | null;
  level: number;
  /** Last analysis (once per frame per speaker). */
  read: { at: number; level: number; vowel: number } | null;
  /** Caption name. */
  who: string;
  /** Its place in the speaker's mouth (mouths.ts): one line per person. */
  mouth: MouthLine | null;
  /** Its player went back to the pool. */
  recycled?: boolean;
}

/** A mouth-position function that also says whose mouth it is (see mouthOf). */
type MouthAt = (() => THREE.Vector3 | null) & { speaker?: object };

export interface TalkOpts {
  /** Caption speaker name. */
  who: string;
  text: string;
  voice: VoiceId;
  /** Voice to use if `voice` has no recording of this line (e.g. before ElevenLabs takes are in). */
  alt?: VoiceId;
  /** Where the speaker's mouth is, every frame (null: in your head). From mouthOf, it also tells whose mouth moves. */
  at?: MouthAt | null;
  /** Whose mouth moves with the words (defaults to the person `at` came from). */
  speaker?: object;
  volume?: number;
  /** Staff, your crew, anyone talking to you: louder, ducks the crowd's chatter. */
  priority?: boolean;
  /** Cuts off whatever this group (e.g. 'croupier') was saying. */
  group?: string;
  /** Show a caption even with captions off when there's no recording (default true). */
  captionFallback?: boolean;
  /** (Unused: there is no speech-voice fallback any more. Kept so older callers compile.) */
  fallback?: { pitch?: number; rate?: number; voice?: number };
  /** (Always true now: a line with no recording is a caption only, if captionFallback allows. Kept for callers.) */
  recordedOnly?: boolean;
  /** Called when the clip really starts (its length in s): what goes with the sound (a laugh's bounce) starts with it. Never for a caption. */
  onStart?: (seconds: number) => void;
}

/** What became of a line (debugging and the headless check). */
export interface TalkLog {
  text: string;
  voice: VoiceId;
  /** Has a take. */
  recorded: boolean;
  /** Whose mouth it is. */
  speaker: boolean;
  /** 'playing': its clip started; 'caption': no take; 'muted'; or why it never played. */
  outcome: 'pending' | 'playing' | 'caption' | 'muted' | 'failed' | 'late' | 'suspended' | 'cut';
  at: number;
}

const now = () => performance.now() / 1000;

/** The voice of a line refused for not fitting its speaker: never recorded, so a caption at most, and no mouth. */
const MISFIT = '(misfit)';

export class Voices {
  private sound: Sound | null = null;
  private hud: Hud | null = null;
  private scene: THREE.Scene | null = null;
  private index: Record<string, Record<string, number>> = {};
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private order: string[] = [];
  private live: Live[] = [];
  private pool: THREE.PositionalAudio[] = [];
  private tbuf = new Float32Array(512);
  private fbuf = new Uint8Array(256);
  captions = false;
  /** Each person's one voice: the line they're saying, and lines queued for later. */
  readonly mouths = new Mouths<object>();
  /** Someone stopped talking before their line was over (superseded or hushed): their talking gestures stop too. */
  onHush: ((speaker: object) => void) | null = null;
  /** Muted (or no audio yet): a recorded line still runs its length, so the mouth follows it as if heard. */
  private silentUntil = new WeakMap<object, number>();
  /** Counts (debugging, scripts' headless check): lines started, captions, clips that never played and why. */
  readonly stats = { playing: 0, caption: 0, muted: 0, failed: 0, late: 0, suspended: 0, cut: 0 };
  /** The last lines and what became of them. */
  readonly log: TalkLog[] = [];

  init(sound: Sound, hud: Hud, scene: THREE.Scene) {
    this.sound = sound;
    this.hud = hud;
    this.scene = scene;
    try {
      this.captions = localStorage.getItem('captions') === 'on';
    } catch {
      /* private mode */
    }
    fetch(new URL('voices/index.json', document.baseURI).href)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.voices) this.index = j.voices;
      })
      .catch(() => {});
  }

  setCaptions(on: boolean) {
    this.captions = on;
    try {
      localStorage.setItem('captions', on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
  }

  /** Seconds the recorded line lasts, or null if it isn't recorded. */
  duration(voice: VoiceId, text: string): number | null {
    return this.index[voice]?.[lineId(voice, text)] ?? null;
  }

  has(voice: VoiceId, text: string) {
    return this.duration(voice, text) !== null;
  }

  /** Starts downloading a line so it plays without delay. */
  prefetch(voice: VoiceId, text: string) {
    if (this.has(voice, text)) void this.buffer(voice, lineId(voice, text));
  }

  /** A recorded line's clip, decoded (null: not recorded, or it wouldn't load): to play through something else (a PA). */
  clip(voice: VoiceId, text: string): Promise<AudioBuffer | null> {
    return this.has(voice, text) && this.sound ? this.buffer(voice, lineId(voice, text.trim())) : Promise.resolve(null);
  }

  private buffer(voice: VoiceId, id: string): Promise<AudioBuffer | null> {
    const key = `${voice}/${id}`;
    let p = this.buffers.get(key);
    if (!p) {
      const ctx = this.sound!.listener.context;
      p = fetch(new URL(`voices/${key}.mp3`, document.baseURI).href)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => null);
      this.buffers.set(key, p);
      this.order.push(key);
      // Keep the most recent ~80 lines decoded (a couple of MB).
      while (this.order.length > 80) this.buffers.delete(this.order.shift()!);
    }
    return p;
  }

  /** Is anyone important (staff, crew, someone talking to you) speaking? */
  get priorityBusy() {
    const t = now();
    return this.live.some((l) => l.priority && l.until > t);
  }

  /**
   * Says a line. Returns how long it takes (the recording's length, or an
   * estimate of a caption's reading time).
   */
  /** The first of these voices that has this line recorded (or the first one). */
  pick(text: string, ...voices: (VoiceId | undefined)[]): VoiceId {
    const vs = voices.filter((v): v is VoiceId => !!v);
    return vs.find((v) => this.has(v, text)) ?? vs[0];
  }

  /**
   * The lines of a pool recorded in any of these voices: a line still waiting for its take is never
   * picked over one that's recorded (it would only be a caption). The whole pool if none is.
   */
  recordedOf(pool: readonly string[], ...vs: (VoiceId | undefined)[]): string[] {
    const rec = pool.filter((t) => vs.some((v) => !!v && this.has(v, t)));
    return rec.length ? rec : [...pool];
  }

  /** Lines played lately (what the mic may hear coming back out of the speakers: nearlisten.ts ignores them). */
  private said: { text: string; until: number }[] = [];

  /** The lines played in the last few seconds (still playing, or just ended). */
  recentLines(): string[] {
    const t = now();
    this.said = this.said.filter((x) => x.until > t);
    return this.said.map((x) => x.text);
  }

  talk(o: TalkOpts): number {
    const text = o.text.trim();
    // One voice per person: what they were saying (or had queued) stops, now.
    const speaker = o.speaker ?? o.at?.speaker ?? null;
    if (speaker) this.hushNow(speaker, false);
    if (text) {
      this.said.push({ text, until: now() + (this.duration(o.voice, text) ?? this.duration(o.alt ?? '', text) ?? 3) + 2.5 });
      if (this.said.length > 24) this.said.shift();
    }
    // The voice has to fit the body it comes out of (voiceprofile.ts): else its stand-in if that fits, else no sound at all.
    const misfit = speaker ? this.misfit(speaker, o) : null;
    if (misfit) o = misfit;
    if (o.alt && !this.has(o.voice, text) && this.has(o.alt, text)) o = { ...o, voice: o.alt };
    const dur = misfit?.voice === MISFIT ? null : this.duration(o.voice, text);
    const shown = text.replace(/\s*\[[^\]]+\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    const est = 0.9 + shown.length * 0.06;
    // (In VR only from someone near you or talking with you: Hud.say.)
    if (this.captions || (dur === null && o.captionFallback !== false)) this.hud?.say(o.who, shown, { at: o.at ?? null, direct: !!o.priority });
    const rec: TalkLog = { text, voice: o.voice, recorded: dur !== null, speaker: !!speaker, outcome: 'pending', at: now() };
    this.log.push(rec);
    if (this.log.length > 60) this.log.shift();
    // No take: a caption (never the browser's speech voice), and no mouth.
    if (dur === null) {
      this.outcome(rec, 'caption');
      return est;
    }
    const s = this.sound;
    if (!s || s.muted) {
      // Muted: nothing's heard by anyone, so the line still "runs" (mouth and all) for its recorded length.
      this.outcome(rec, 'muted');
      if (speaker) this.silentUntil.set(speaker, now() + dur);
      o.onStart?.(dur);
      return dur;
    }
    if (o.group) this.stop(o.group);
    const t0 = now();
    const audio = this.voiceAudio();
    const entry: Live = {
      audio,
      follow: o.at ?? null,
      until: Infinity /* until the clip arrives */,
      group: o.group ?? '',
      priority: !!o.priority,
      base: o.volume ?? 1,
      speaker: o.speaker ?? o.at?.speaker ?? null,
      analyser: (audio.userData.analyser as AnalyserNode | undefined) ?? null,
      level: 0,
      read: null,
      who: o.who,
      mouth: null,
    };
    if (entry.speaker) {
      entry.mouth = { stop: (fade) => this.fadeOut(entry, fade) };
      this.mouths.begin(entry.speaker, entry.mouth);
    }
    this.live.push(entry);
    void this.buffer(o.voice, lineId(o.voice, text)).then((buf) => {
      // Cut off already, or so late it would answer the wrong moment: skip it.
      const late = now() - t0 > (entry.priority ? 4 : 2);
      // (Cut off already: its player went back to the pool, maybe to someone else's line by now. Hands off.)
      if (!this.live.includes(entry)) return this.outcome(rec, 'cut');
      if (!buf || late || s.listener.context.state !== 'running') {
        // Never heard: no mouth either (it only moves while the clip plays). Someone talking to you: the words as a caption.
        this.outcome(rec, !buf ? 'failed' : late ? 'late' : 'suspended');
        if (entry.priority && !this.captions) this.hud?.say(o.who, shown, { at: o.at ?? null, direct: true });
        this.release(entry);
        return;
      }
      const a = entry.audio;
      a.setBuffer(buf);
      a.setVolume(entry.base);
      this.place(entry);
      a.play();
      // Lip sync: the mouth reads the clip itself (not the panned, distance-faded copy).
      if (entry.speaker && entry.analyser && a.source) {
        try {
          a.source.connect(entry.analyser);
        } catch {
          /* no analyser: the mouth falls back to flapping */
        }
      }
      entry.until = now() + buf.duration + 0.1;
      this.outcome(rec, 'playing');
      o.onStart?.(buf.duration);
    });
    return dur;
  }

  /** Lines refused because their voice didn't fit the speaker's body (voiceprofile.ts): should stay 0. */
  misfits = 0;

  /**
   * Does this voice fit whoever says it (a person: their body's sex and age)? Voices with no profile
   * (tests' made-up ones) and speakers with no body pass.
   */
  fits(speaker: object | null | undefined, voice: VoiceId | undefined): boolean {
    if (!voice) return false;
    const look = (speaker as { look?: BodyLook } | null | undefined)?.look;
    // (A look that says nothing of the body, neither its model nor a dress: nothing to judge by.)
    if (!look || (look.kind === undefined && look.dress === undefined) || !voiceProfile(voice)) return true;
    return fitsBody(voice, look);
  }

  /** The line's voices, keeping only ones that fit the speaker (null: both fit, as given). */
  private misfit(speaker: object, o: TalkOpts): TalkOpts | null {
    const v = this.fits(speaker, o.voice);
    const a = !o.alt || this.fits(speaker, o.alt);
    if (v && a) return null;
    if (v) return { ...o, alt: undefined };
    if (o.alt && a && this.has(o.alt, o.text.trim())) return { ...o, voice: o.alt, alt: undefined };
    this.misfits++;
    return { ...o, voice: MISFIT, alt: undefined };
  }

  private outcome(rec: TalkLog, o: Exclude<TalkLog['outcome'], 'pending'>) {
    rec.outcome = o;
    this.stats[o]++;
  }

  /**
   * Is a sound of theirs playing right now (a clip of theirs started and not
   * yet over or cut off; or, muted, a recorded line still running its
   * length)? The only thing that moves a mouth (faces.ts) and the talking
   * hands (people.ts).
   */
  voiced(speaker: object): boolean {
    if (this.live.some((l) => l.speaker === speaker && l.audio.isPlaying)) return true;
    return (this.silentUntil.get(speaker) ?? 0) > now();
  }

  /** Stops what a group is saying (a new call cuts off the last one), with the same short fade. */
  stop(group: string) {
    for (const l of [...this.live]) if (l.group === group) this.fadeOut(l, MOUTH_FADE);
  }

  /** Is this person saying a line (or about to: its clip loading)? */
  speaking(speaker: object): boolean {
    return this.mouths.speaking(speaker);
  }

  /** The group of the line this person is saying ('convo', 'near', 'croupier'...), or null. */
  lineGroup(speaker: object): string | null {
    const l = this.live.find((e) => e.speaker === speaker);
    return l ? l.group : null;
  }

  /**
   * They stop talking (you started talking to them): the line fades out over
   * a few tens of ms, its caption goes, queued lines are dropped. True if
   * they were saying (or about to say) something.
   */
  hush(speaker: object): boolean {
    return this.hushNow(speaker, true);
  }

  private hushNow(speaker: object, gestures: boolean): boolean {
    const was = this.live.find((e) => e.speaker === speaker);
    let any = this.mouths.hush(speaker);
    if ((this.silentUntil.get(speaker) ?? 0) > now()) {
      this.silentUntil.delete(speaker);
      any = true;
    }
    if (was) this.hud?.unsay(was.who);
    if (any && gestures) this.onHush?.(speaker);
    return any;
  }

  /**
   * A line `speaker` says after a pause (a follow-up): dropped if they start
   * another line or are hushed before then (one voice per person).
   */
  later(speaker: object, seconds: number, say: () => void): () => void {
    return this.mouths.later(speaker, seconds, say);
  }

  /**
   * Cut off: out of the live list now (its mouth stops, it no longer counts as
   * talking), the sound fades out over `fade` s, then the player goes back to the pool.
   */
  private fadeOut(l: Live, fade: number) {
    const i = this.live.indexOf(l);
    if (i < 0) return;
    this.live.splice(i, 1);
    if (l.speaker && l.mouth) this.mouths.end(l.speaker, l.mouth);
    try {
      if (l.analyser && l.audio.source) l.audio.source.disconnect(l.analyser);
    } catch {
      /* never connected */
    }
    const a = l.audio;
    if (!a.isPlaying) {
      this.recycle(l);
      return;
    }
    try {
      const g = a.gain.gain;
      const t = a.context.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + fade);
    } catch {
      /* no ramps: it just stops */
    }
    setTimeout(() => this.recycle(l), fade * 1000 + 20);
  }

  private voiceAudio() {
    let a = this.pool.pop();
    if (!a) {
      a = new THREE.PositionalAudio(this.sound!.listener);
      a.setDistanceModel('inverse');
      a.setRefDistance(1.1);
      a.setRolloffFactor(1.5);
      a.setMaxDistance(40);
      a.panner.panningModel = 'HRTF';
      try {
        const an = a.context.createAnalyser();
        an.fftSize = 512;
        an.smoothingTimeConstant = 0.3;
        a.userData.analyser = an;
      } catch {
        /* no analysers here */
      }
    }
    // Voices limit: the oldest crowd chatter makes way.
    if (this.live.length >= 6) {
      const old = this.live.find((l) => !l.priority) ?? this.live[0];
      this.fadeOut(old, MOUTH_FADE);
    }
    return a;
  }

  private release(l: Live) {
    const i = this.live.indexOf(l);
    if (i >= 0) this.live.splice(i, 1);
    if (l.speaker && l.mouth) this.mouths.end(l.speaker, l.mouth);
    try {
      if (l.analyser && l.audio.source) l.audio.source.disconnect(l.analyser);
    } catch {
      /* never connected */
    }
    this.recycle(l);
  }

  /** Stops the player (if it's still going) and puts it back in the pool at full gain (once). */
  private recycle(l: Live) {
    if (l.recycled) return;
    l.recycled = true;
    try {
      if (l.audio.isPlaying) l.audio.stop();
    } catch {
      /* not started */
    }
    try {
      const g = l.audio.gain.gain;
      g.cancelScheduledValues(l.audio.context.currentTime);
      g.value = 1;
    } catch {
      /* no gain to reset */
    }
    l.audio.removeFromParent();
    if (!this.pool.includes(l.audio)) this.pool.push(l.audio);
  }

  /** Players making sound right now (tests: one per person at most). */
  playing(speaker?: object): number {
    return this.live.filter((l) => l.audio.isPlaying && (speaker === undefined || l.speaker === speaker)).length;
  }

  private place(l: Live) {
    const p = l.follow?.();
    if (p) {
      if (l.audio.parent !== this.scene) this.scene?.add(l.audio);
      l.audio.position.copy(p);
      l.audio.updateMatrixWorld();
    } else if (l.audio.parent !== this.sound!.listener.parent) {
      // No position: right with you (the listener sits on the camera).
      this.sound!.listener.parent?.add(l.audio);
      l.audio.position.set(0, 0, -0.3);
    }
  }

  /**
   * How loud a person's recorded line is right now (0..1) and how "open" the
   * sound is (vowels carry their energy in the low mids, consonants hiss
   * higher up), straight from the playing clip. Null when they aren't saying
   * a recorded line; level 0 between words.
   */
  mouthLevel(speaker: object): { level: number; vowel: number } | null {
    const l = this.live.find((e) => e.speaker === speaker && e.audio.isPlaying);
    const an = l?.analyser;
    if (!l || !an) return null;
    const t = now();
    if (l.read && t - l.read.at < 0.008) return l.read;
    const dt = Math.min(0.1, l.read ? t - l.read.at : 1 / 60);
    an.getFloatTimeDomainData(this.tbuf);
    an.getByteFrequencyData(this.fbuf);
    const f = speechFeatures(this.tbuf, this.fbuf, an.context.sampleRate / an.fftSize);
    // Opens fast, closes a little slower (jaws do); the same at any frame rate.
    l.level += (f.level - l.level) * (1 - Math.exp(-dt * (f.level > l.level ? 40 : 18)));
    l.read = { at: t, level: l.level, vowel: f.vowel };
    return l.read;
  }

  /** Follows the speakers, ducks the crowd under important voices, cleans up. */
  update() {
    const t = now();
    const duck = this.priorityBusy ? 0.45 : 1;
    for (const l of [...this.live]) {
      if (t > l.until && !l.audio.isPlaying) {
        this.release(l);
        continue;
      }
      if (l.audio.isPlaying) {
        this.place(l);
        l.audio.setVolume(l.base * (l.priority ? 1 : duck));
      }
    }
  }
}

export const voices = new Voices();

/**
 * A mouth position for a person (a little below the top of the head). It
 * also carries who the person is, so their mouth moves with the line.
 */
export function mouthOf(p: { pos: THREE.Vector3; seated: boolean; look: { height: number } }): MouthAt {
  const v = new THREE.Vector3();
  return Object.assign(() => v.set(p.pos.x, p.pos.y + (p.seated ? 1.22 : 1.62 * (p.look.height / 1.8)), p.pos.z), { speaker: p });
}

/**
 * Loudness (0..1, from the waveform's RMS) and vowel-ness (0..1: the share of
 * spectrum energy in the ~250–1000 Hz vowel band against 1–6 kHz, where
 * consonants hiss) of one analyser frame. `bin` is Hz per frequency bin.
 */
export function speechFeatures(wave: ArrayLike<number>, spectrum: ArrayLike<number>, bin: number): { level: number; vowel: number } {
  let sum = 0;
  for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i];
  const rms = Math.sqrt(sum / Math.max(1, wave.length));
  const level = Math.min(1, Math.max(0, (rms - 0.01) * 5));
  let lo = 0,
    hi = 1;
  for (let i = 1; i < spectrum.length; i++) {
    const f = i * bin;
    if (f > 250 && f < 1000) lo += spectrum[i];
    else if (f >= 1000 && f < 6000) hi += spectrum[i];
  }
  return { level, vowel: Math.min(1, (lo / (lo + hi)) * 1.6) };
}
