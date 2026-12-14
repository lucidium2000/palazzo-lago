/**
 * "No Tomorrow" on the title screen (deck_a.mp3, the owner's own track): the
 * logic, apart from the audio itself so it can be tested with a fake.
 *
 *  - It starts at your first gesture on the loading or start screen (a click,
 *    a tap, a key, "Play solo", "Enter VR": browsers won't play sound before
 *    one), or straight away when the page may already play sound.
 *  - It fades in, plays on through the trip and the start screen, and fades
 *    out as you go in (arriving at the curb), so the world's own sound takes
 *    over; then it lets the audio go.
 *  - The Music on / off button: off fades it out and is remembered; on plays.
 */

/** The audio under the song (intro.ts: an <audio> element through a Web Audio gain). */
export interface SongBackend {
  /** Starts (or resumes) playing; rejects if the browser won't. */
  play(): Promise<void>;
  /** Stops where it is (resume carries on from there). */
  pause(): void;
  /** Ramps the level to `v` over `seconds`. */
  ramp(v: number, seconds: number): void;
  /** Lets the audio go (the element's source, the context). */
  release(): void;
}

export interface IntroSongOpts {
  /** The song's level once faded in (0..1). */
  level?: number;
  fadeIn?: number;
  fadeOut?: number;
  /** The listener turned it off last time (remembered). */
  muted?: boolean;
  /** Remember the listener's choice. */
  remember?(on: boolean): void;
  /** Timers (tests pass fakes). */
  later?(fn: () => void, ms: number): unknown;
  /** The button's look changed. */
  onChange?(s: IntroSong): void;
}

export type SongState = 'idle' | 'playing' | 'off' | 'leaving' | 'gone';

export class IntroSong {
  state: SongState = 'idle';
  /** Turned off with the button (remembered). */
  muted: boolean;
  private backend: SongBackend | null = null;
  private readonly level: number;
  private readonly fadeIn: number;
  private readonly fadeOut: number;
  private readonly later: (fn: () => void, ms: number) => unknown;
  private gen = 0;

  constructor(
    private make: () => SongBackend,
    private o: IntroSongOpts = {},
  ) {
    this.level = o.level ?? 0.34;
    this.fadeIn = o.fadeIn ?? 2.5;
    this.fadeOut = o.fadeOut ?? 4;
    this.muted = !!o.muted;
    this.later = o.later ?? ((fn, ms) => setTimeout(fn, ms));
  }

  /** Playing (or fading in). */
  get on() {
    return this.state === 'playing';
  }

  /** A first gesture (or the page may already play sound): start, unless it was turned off. */
  gesture() {
    if (this.state !== 'idle' || this.muted) return;
    this.start();
  }

  /** The Music button: on → off (fade out, remembered), off / idle → on. Returns whether it's on now. */
  toggle(): boolean {
    if (this.state === 'leaving' || this.state === 'gone') return false;
    if (this.state === 'playing') {
      this.muted = true;
      this.o.remember?.(false);
      this.state = 'off';
      this.fadeTo(0, 0.5, true);
    } else {
      this.muted = false;
      this.o.remember?.(true);
      this.start();
    }
    this.o.onChange?.(this);
    return this.on;
  }

  /** Lower (or raise) it while it plays: under the talk in the opening's limo (cutscene/), like a car stereo. */
  duck(level: number, seconds = 1) {
    if (this.state !== 'playing' || !this.backend) return;
    this.backend.ramp(Math.max(0, Math.min(1, level)), seconds);
  }

  /** Going in: fade out (the world's sound takes over), then let the audio go. */
  leave(fadeOut = this.fadeOut) {
    if (this.state === 'leaving' || this.state === 'gone') return;
    const was = this.state;
    this.state = 'leaving';
    this.o.onChange?.(this);
    const done = () => {
      this.state = 'gone';
      this.backend?.release();
      this.backend = null;
      this.o.onChange?.(this);
    };
    if (was === 'playing' && this.backend) {
      this.backend.ramp(0, fadeOut);
      const g = ++this.gen;
      this.later(() => {
        if (g !== this.gen) return;
        this.backend?.pause();
        done();
      }, fadeOut * 1000 + 100);
    } else done();
  }

  private start() {
    if (!this.backend) {
      try {
        this.backend = this.make();
      } catch {
        this.state = 'idle';
        this.o.onChange?.(this);
        return;
      }
    }
    this.state = 'playing';
    this.gen++;
    const b = this.backend;
    b.ramp(this.level, this.fadeIn);
    b.play().catch(() => {
      // Not allowed yet (no gesture): wait for one.
      if (this.backend === b && this.state === 'playing') {
        this.state = 'idle';
        b.ramp(0, 0);
        this.o.onChange?.(this);
      }
    });
    this.o.onChange?.(this);
  }

  private fadeTo(v: number, s: number, pauseAfter: boolean) {
    const b = this.backend;
    if (!b) return;
    b.ramp(v, s);
    const g = ++this.gen;
    if (pauseAfter)
      this.later(() => {
        if (g === this.gen && this.state !== 'playing') b.pause();
      }, s * 1000 + 60);
  }
}
