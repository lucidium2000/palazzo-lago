/**
 * Talking to someone: they stop and listen. When you start talking (your
 * voice, held for a moment: not a cough or the room's noise) to the person
 * you're close to and facing (nearlisten.ts's "addressed" test: about 1.9 m,
 * roughly square on), they look at you, and if they were saying something they
 * stop mid-line (a short fade: voices.ts hush), pause and listen. Their answer
 * then comes as usual (nearlisten.ts, or the conversation's replies).
 *
 * Only conversational speakers: never a performer (her songs are music, not
 * lines), the fight announcer, the MC's countdown, or a dealer calling the
 * game (`conversational`).
 *
 * Pure logic over small interfaces (no DOM, no audio), unit tested in
 * tests/attention.test.ts. main.ts feeds it your mic's level (micLevel below).
 */

export const ATTEND = {
  /** Seconds of voice before it counts as you talking (a cough, a clap, a passing shout don't). */
  onset: 0.3,
  /** Quiet this long (s) and the next sound starts a new onset (the pauses between words don't). */
  gap: 0.25,
  /** Mic level (0..1) that counts as voice. */
  level: 0.15,
  /** ...and while the person you face is talking (their voice may come back through the mic). */
  echoLevel: 0.3,
  /** After cutting someone off, not again for this long (s): their answer to you isn't cut off by the end of your sentence. */
  cool: 2,
  /** They keep looking at you this long (s) after you stop talking (then ease back). */
  hold: 3.5,
};

/**
 * Lines that are never cut off: the game's calls and shows (a dealer calling
 * the number, the stickman, the fight's announcer and fighters), and your own
 * voice. Groups are voices.ts TalkOpts.group.
 */
export const UNINTERRUPTIBLE_GROUPS: readonly string[] = ['announcer', 'me', 'fight', 'crew-fight', 'croupier', 'stickman', 'mc'];

export interface ConversationalLike {
  /** A performer (the singer, the band, the DJ): their lines are part of the show. */
  performer: string | null;
  /** A friend's avatar (their own game moves them). */
  driven?: boolean;
}

/** Can what `p` is saying (a line of `group`) be cut off by you talking to them? */
export function conversational(p: ConversationalLike, group: string | null): boolean {
  if (p.performer || p.driven) return false;
  return !group || !UNINTERRUPTIBLE_GROUPS.includes(group);
}

/**
 * Your voice, held: true once there's been `onset` seconds of voice (above the
 * threshold) without a pause of `gap` (short dips between words don't reset it).
 */
export class VoiceOnset {
  private on = 0;
  private quiet = Infinity;

  step(dt: number, level: number, echo = false): boolean {
    const th = echo ? ATTEND.echoLevel : ATTEND.level;
    // (Only the voiced time counts toward the onset; the dips between words just don't reset it.)
    if (level >= th) {
      this.quiet = 0;
      this.on += dt;
    } else {
      this.quiet += dt;
      if (this.quiet >= ATTEND.gap) this.on = 0;
    }
    return this.on >= ATTEND.onset && this.quiet < ATTEND.gap;
  }

  /** Seconds of voice so far (0 when quiet). */
  get held() {
    return this.on;
  }

  reset() {
    this.on = 0;
    this.quiet = Infinity;
  }
}

export interface AttentionDeps<P> {
  /** Who you're plainly talking to: close, square on (nearlisten.ts addressed geometry), or null. */
  addressee(): P | null;
  /** Are they saying a line (or about to)? */
  speaking(p: P): boolean;
  /** Can their current line be cut off (conversational)? */
  interruptible(p: P): boolean;
  /** Cut them off: they stop, look at you and listen (dialogue.ts interrupt). */
  interrupt(p: P, why: 'voice' | 'poke'): void;
  /** They look at you for `seconds`. */
  attend(p: P, seconds: number): void;
  /** Seconds. */
  now(): number;
}

export class Attention<P extends object> {
  readonly onset = new VoiceOnset();
  private cooled = new WeakMap<P, number>();
  /** Who you're talking to right now (your voice held, at them), if anyone. */
  talkingTo: P | null = null;
  /** Cut-offs so far (tests and debugging), newest last. */
  readonly log: { why: 'voice' | 'poke'; at: number }[] = [];

  constructor(private d: AttentionDeps<P>) {}

  /** Every frame: `level` is your mic's voice level (0..1, 0 with no mic). */
  update(dt: number, level: number) {
    // (Quiet: nothing to work out, not even who's in front of you.)
    if (level < ATTEND.level && this.onset.held === 0) {
      this.onset.step(dt, level);
      this.talkingTo = null;
      return;
    }
    const p = this.d.addressee();
    const talking = !!p && this.d.speaking(p);
    const voice = this.onset.step(dt, level, talking);
    this.talkingTo = voice ? p : null;
    if (!p || !voice) return;
    // You're talking to them: they look at you (and keep looking a few seconds after).
    this.d.attend(p, ATTEND.hold);
    if (talking) this.cut(p, 'voice');
  }

  /** You pressed, poked or started talking with them: they stop what they're saying. */
  poke(p: P): boolean {
    this.d.attend(p, ATTEND.hold);
    if (!this.d.speaking(p)) return false;
    return this.cut(p, 'poke');
  }

  private cut(p: P, why: 'voice' | 'poke'): boolean {
    const t = this.d.now();
    if (t < (this.cooled.get(p) ?? -Infinity) || !this.d.interruptible(p)) return false;
    this.cooled.set(p, t + ATTEND.cool);
    this.d.interrupt(p, why);
    this.log.push({ why, at: t });
    if (this.log.length > 20) this.log.shift();
    return true;
  }
}

/** Your mic's loudness (0..1) from an analyser frame: the same curve as voice chat's level meter (net/voice.ts). */
export function micLevel(wave: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i];
  const rms = Math.sqrt(sum / Math.max(1, wave.length));
  return Math.min(1, Math.max(0, (rms - 0.012) * 9));
}

/**
 * A level meter on your mic (the stream the recognizer already opened, with
 * echo cancellation: listen.ts), for the onset above. Opened only once the mic
 * is already allowed: it never asks.
 */
export class MicMeter {
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(512);
  private opening = false;
  private smooth = 0;

  constructor(private ctx: () => AudioContext | null) {}

  get open() {
    return !!this.analyser;
  }

  /** Starts metering this stream (once). */
  attach(stream: MediaStream | null) {
    if (this.analyser || !stream) return;
    const ctx = this.ctx();
    if (!ctx) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      this.analyser = an;
    } catch {
      this.analyser = null;
    }
  }

  /** Opens the meter from `get` (a promise of the mic stream, or null) once, in the background. */
  ensure(get: () => Promise<MediaStream | null> | null) {
    if (this.analyser || this.opening) return;
    const p = get();
    if (!p) return;
    this.opening = true;
    void p.then(
      (s) => {
        this.opening = false;
        this.attach(s);
      },
      () => (this.opening = false),
    );
  }

  level(): number {
    const an = this.analyser;
    if (!an) return (this.smooth *= 0.6);
    an.getFloatTimeDomainData(this.buf);
    const target = micLevel(this.buf);
    this.smooth += (target - this.smooth) * (target > this.smooth ? 0.7 : 0.35);
    return this.smooth;
  }
}
