/**
 * The "speak now" cue while you answer someone out loud (the mic works, so
 * there are no reply suggestions: replyhud.ts micWorking). Pure timing, no
 * drawing: dialogue.ts drives it, the VR reply strip (replyhud.ts) and the
 * on-screen pill (#replies .speak, style.css) draw what it says.
 *
 * Minimal and brief, like the rest of the VR info text (vrinfo.ts): a small
 * mic and two words ("Speak now") low in the middle of your view for a
 * moment, then just a tiny mic dot that pulses while it hears you.
 *
 * - 'full': the mic and "Speak now". Once per conversation, the first time
 *   they wait for your answer, for `full` seconds; again only if you've said
 *   nothing for `remind` seconds while they wait.
 * - 'dot': the tiny mic dot (they're waiting; it's listening). It pulses while
 *   it hears you.
 * - 'hidden': they're talking, or the conversation's over.
 *
 * Speech cuts the label short at once (back to the dot). One cue, never stacked.
 */
export const SPEAK_CUE = {
  /** How long "Speak now" shows (s). */
  full: 1.75,
  /** The label shrinking into the dot (s). */
  shrink: 0.25,
  /** Silent this long (s) while they wait for you: "Speak now" once more. */
  remind: 10,
};

export type SpeakCueState = 'hidden' | 'full' | 'dot';

export class SpeakCue {
  state: SpeakCueState = 'hidden';
  /** "Speak now" shows this conversation (tests and debugging). */
  shows = 0;
  private fullLeft = 0;
  private awaiting = false;
  /** Seconds they've waited for you without hearing you (across this conversation's waits). */
  private silent = 0;
  private hearing = false;

  constructor(private o = SPEAK_CUE) {}

  /** A conversation starts: "Speak now" may show once again. */
  start() {
    this.shows = 0;
    this.silent = 0;
    this.fullLeft = 0;
    this.awaiting = false;
    this.hearing = false;
    this.state = 'hidden';
  }

  /** The conversation's over (or the mic stopped working: the suggestions instead): gone at once. */
  end() {
    this.awaiting = false;
    this.fullLeft = 0;
    this.hearing = false;
    this.state = 'hidden';
  }

  /** Are they waiting for your spoken answer now? The first wait of a conversation shows "Speak now". */
  wait(on: boolean) {
    if (on === this.awaiting) return;
    this.awaiting = on;
    if (!on) {
      this.fullLeft = 0;
      this.state = 'hidden';
      return;
    }
    if (this.shows === 0) this.showFull();
    else this.state = 'dot';
  }

  /** One frame; `hearing`: the recognizer hears you speaking. */
  step(dt: number, hearing: boolean): SpeakCueState {
    this.hearing = hearing;
    if (!this.awaiting) {
      this.state = 'hidden';
      return this.state;
    }
    if (hearing) {
      // You're talking: the label goes at once, the dot stays (pulsing: it hears you).
      this.silent = 0;
      this.fullLeft = 0;
    } else {
      this.silent += dt;
      if (this.fullLeft > 0) this.fullLeft -= dt;
      else if (this.silent >= this.o.remind) this.showFull();
    }
    this.state = this.fullLeft > 0 ? 'full' : 'dot';
    return this.state;
  }

  /** Is it hearing you (the dot pulses)? */
  get heard() {
    return this.hearing;
  }

  private showFull() {
    this.fullLeft = this.o.full;
    this.silent = 0;
    this.shows++;
    this.state = 'full';
  }
}
