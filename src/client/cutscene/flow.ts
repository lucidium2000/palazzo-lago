import { PHASES, type Beat, type Timeline } from './script';

/**
 * The opening's clock and its phases (pure: tests/cutscene.test.ts). No
 * scene, no DOM: the cutscene (index.ts) asks it what happened this frame
 * and how dark the view is, and does the rest.
 *
 *   play   the ride: the lines at their times, the stop, the door
 *   out    to black (after the last line; a skip gets here faster)
 *   title  the title card in the dark (only when it's played through)
 *   curb   the handover: you're put at the curb with your bag, and it fades in
 *   done   the game's yours
 *
 * Skip works at any moment and always ends at the curb exactly once (a skip
 * in the dark goes straight there). A friend joining a room that's already
 * under way skips it before it starts: straight to the curb, no fade.
 */

export type Phase = 'idle' | 'play' | 'out' | 'title' | 'curb' | 'done';

export type CutEvent =
  | { k: 'line'; beat: Beat }
  | { k: 'stop' }
  | { k: 'door' }
  | { k: 'title' }
  /** Put the player at the curb now (in the dark). */
  | { k: 'curb'; skipped: boolean; late: boolean }
  | { k: 'done' };

/** A skipped opening's title, shown over the curb as it fades in (s). */
export const SKIP_TITLE = 2.6;

export class CutsceneFlow {
  phase: Phase = 'idle';
  /** The ride's clock (s since it started). */
  t = 0;
  /** Time in the current phase. */
  private k = 0;
  private outFor: number = PHASES.fadeOut;
  private next = 0;
  private stopped = false;
  private opened = false;
  skipped = false;
  late = false;
  /** The handovers so far (tests: always exactly one). */
  curbs = 0;
  /** The title over the curb after a skip (s left). */
  private titleLeft = 0;
  private pending: CutEvent[] = [];

  constructor(readonly tl: Timeline) {}

  /** In the opening (the game's on hold): from start until it's faded in at the curb. */
  get active() {
    return this.phase !== 'idle' && this.phase !== 'done';
  }

  /** Still in the limo (before the handover). */
  get inCar() {
    return this.phase === 'play' || this.phase === 'out' || this.phase === 'title';
  }

  start() {
    if (this.phase !== 'idle') return;
    this.phase = 'play';
    this.t = this.k = 0;
  }

  /** Skip (a button, a held button, a pinch): to the curb now. False if there's nothing left to skip. */
  skip(): boolean {
    if (this.phase === 'idle') {
      this.start();
      this.phase = 'out';
      this.k = this.outFor = 0;
      this.skipped = true;
      return true;
    }
    if (this.phase === 'play') {
      this.skipped = true;
      this.phase = 'out';
      this.outFor = PHASES.skipOut;
      this.k = 0;
      return true;
    }
    if (this.phase === 'out' || this.phase === 'title') {
      // Already dark (or going): straight to the curb.
      this.skipped = true;
      this.toCurb();
      return true;
    }
    return false;
  }

  /** A friend joining a night that's under way: no opening, straight to the curb. */
  lateJoin() {
    if (this.phase === 'done' || this.phase === 'curb') return;
    if (this.phase === 'idle') this.phase = 'play';
    this.late = true;
    this.skipped = true;
    this.toCurb();
    this.phase = 'done';
    this.pending.push({ k: 'done' });
  }

  private toCurb() {
    this.phase = 'curb';
    this.k = 0;
    this.curbs++;
    if (this.skipped && !this.late) this.titleLeft = SKIP_TITLE;
    this.pending.push({ k: 'curb', skipped: this.skipped, late: this.late });
  }

  update(dt: number): CutEvent[] {
    const ev = this.pending;
    this.pending = [];
    this.titleLeft = Math.max(0, this.titleLeft - dt);
    if (this.phase === 'idle' || this.phase === 'done') return ev;
    this.k += dt;
    const tl = this.tl;
    if (this.phase === 'play') {
      this.t += dt;
      while (this.next < tl.beats.length && tl.beats[this.next].at <= this.t) ev.push({ k: 'line', beat: tl.beats[this.next++] });
      if (!this.stopped && this.t >= tl.stop) {
        this.stopped = true;
        ev.push({ k: 'stop' });
      }
      if (!this.opened && this.t >= tl.door) {
        this.opened = true;
        ev.push({ k: 'door' });
      }
      if (this.t >= tl.out) {
        this.phase = 'out';
        this.outFor = PHASES.fadeOut;
        this.k = 0;
      }
      return ev;
    }
    if (this.phase === 'out') {
      if (this.k >= this.outFor) {
        if (this.skipped) {
          this.toCurb();
          ev.push(...this.pending);
          this.pending = [];
        } else {
          this.phase = 'title';
          this.k = 0;
          ev.push({ k: 'title' });
        }
      }
      return ev;
    }
    if (this.phase === 'title') {
      if (this.k >= PHASES.title) {
        this.toCurb();
        ev.push(...this.pending);
        this.pending = [];
      }
      return ev;
    }
    // curb: fading in.
    if (this.k >= PHASES.curbIn) {
      this.phase = 'done';
      ev.push({ k: 'done' });
    }
    return ev;
  }

  /** How dark the view is (0 clear … 1 black). */
  get black(): number {
    switch (this.phase) {
      case 'play':
        return Math.max(0, 1 - this.t / PHASES.fadeIn);
      case 'out':
        return this.outFor > 0 ? Math.min(1, this.k / this.outFor) : 1;
      case 'title':
        return 1;
      case 'curb':
        return this.late ? 0 : Math.max(0, 1 - this.k / PHASES.curbIn);
      default:
        return 0;
    }
  }

  /** The title card's opacity: in the dark after the ride, or briefly over the curb after a skip. */
  get titleAlpha(): number {
    if (this.phase === 'title') {
      const k = this.k,
        T = PHASES.title;
      return Math.max(0, Math.min(1, k / 0.6, (T - k) / 0.5));
    }
    if (this.titleLeft > 0) return Math.min(1, this.titleLeft / 0.6, (SKIP_TITLE - this.titleLeft) / 0.3);
    return 0;
  }

  /** The beats said so far (tests). */
  get said() {
    return this.next;
  }
}
