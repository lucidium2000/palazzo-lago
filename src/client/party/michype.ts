/**
 * The crowd answering whoever's on the stage mic (you, or a friend: stagemic.ts).
 * Kept pure (no audio, no DOM) so it's unit-tested (tests/michype.test.ts):
 *
 * - `MicTalk`: from the mic's voice activity and level, what the crowd does.
 *   A phrase gets cheers and whoops (more for a longer, louder one), a shout
 *   gets a roar while you're still shouting, and a pause after a proper bit
 *   of talking gets an applause swell. Rate-limited (a gap between reactions,
 *   a budget per half minute), and deaf to a mic that never stops (the
 *   music leaking into it is noise, not you) or that barely rises over the
 *   room's floor.
 * - `hypeCue`: what you said (the speech recognizer's words), if it's one of
 *   a hype MC's lines: "make some noise", "put your hands up", "let me hear
 *   you", "are you ready" (a roar, hands up); "say yeah" / "say hey" (the
 *   crowd shouts it back); "thank you" (applause).
 *
 * Reactions are decided on the machine of whoever's talking and sent to the
 * room (party/index.ts: the 'mich' event), so every machine's crowd answers.
 */

export type MicCue = 'cheer' | 'roar' | 'applause' | 'hands' | 'yeah' | 'hey' | 'thanks';
export const MIC_CUES: MicCue[] = ['cheer', 'roar', 'applause', 'hands', 'yeah', 'hey', 'thanks'];

export interface MicReaction {
  cue: MicCue;
  /** 0..1: how big. */
  amount: number;
}

/** The mic's levels are RMS at the PA chain's voice-activity tap (after the high-pass, before any gain). */
export const MIC_REACT = {
  /** Seconds of talking for a phrase to count (a cough or a "hm" doesn't). */
  minPhrase: 0.35,
  /** A shout: this loud (RMS; the browser's auto gain squashes a real shout to ~0.15-0.3)... */
  shout: 0.15,
  /** ...for this long (s). */
  shoutHold: 0.2,
  /** The fewest seconds between two reactions (and between two to hype lines). */
  gap: 2.5,
  keyGap: 1.5,
  /** At most this many reactions per `window` seconds (and, counted apart, this many answers to hype lines). */
  budget: 8,
  keyBudget: 6,
  window: 30,
  /** A pause this long (s) after at least `speech` seconds of talking: applause (no more often than `applauseGap`). */
  pause: 1.1,
  speech: 2.5,
  applauseGap: 10,
  /** The talking's forgotten after this much quiet (s). */
  forget: 6,
  /** Talking this long without a break isn't someone at the mic: it's noise (music leaking into it). */
  stuck: 12,
  /** The room's floor (the quiet between words): a phrase must rise this far over it. */
  overFloor: 2.5,
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** How loud (0..1) an RMS level is, for a voice into a mic: ~0 for quiet talk, 1 for a shout. */
export const loudness = (rms: number) => clamp01((rms - 0.03) / 0.2);

export class MicTalk {
  private t = 0;
  private phrase = 0;
  private sum = 0;
  private shoutT = 0;
  private roared = false;
  private noisy = false;
  private quiet = Infinity;
  private talked = 0;
  private last = -Infinity;
  private lastKey = -Infinity;
  private lastApplause = -Infinity;
  private recent: number[] = [];
  private recentKeys: number[] = [];
  /** The mic's floor (its level between words). */
  floor = 0.008;

  /** One frame: is someone talking into the mic (voice activity), and its level. A reaction, or null. */
  update(dt: number, talking: boolean, level: number): MicReaction | null {
    const R = MIC_REACT;
    this.t += dt;
    if (talking) {
      this.phrase += dt;
      this.sum += level * dt;
      this.quiet = 0;
      if (this.phrase > R.stuck) this.noisy = true;
      // A shout: loud for a moment (well over the room), while it's still going on.
      if (level > Math.max(R.shout, this.floor * 6)) this.shoutT += dt;
      else this.shoutT = Math.max(0, this.shoutT - dt);
      if (!this.roared && !this.noisy && this.shoutT >= R.shoutHold) {
        this.roared = true;
        return this.fire('roar', 0.5 + 0.5 * loudness(level));
      }
      return null;
    }
    // Between words and phrases: the floor follows the quiet.
    this.floor += (Math.min(0.05, Math.max(0.002, level)) - this.floor) * Math.min(1, dt * 0.8);
    let out: MicReaction | null = null;
    if (this.phrase > 0) {
      // A phrase just ended.
      const len = this.phrase,
        mean = this.sum / len,
        roared = this.roared,
        noisy = this.noisy;
      this.phrase = this.sum = this.shoutT = 0;
      this.roared = this.noisy = false;
      if (noisy) {
        this.talked = 0;
        return null;
      }
      if (len >= R.minPhrase && mean > this.floor * R.overFloor) {
        this.talked += len;
        if (!roared) out = this.fire('cheer', clamp01(0.2 + 0.5 * loudness(mean) + 0.3 * Math.min(1, len / 3)));
      }
    }
    this.quiet += dt;
    // A pause after a bit of a speech: applause swells.
    if (!out && this.quiet >= R.pause && this.talked >= R.speech && this.t - this.lastApplause >= R.applauseGap) {
      const amount = clamp01(0.3 + this.talked / 10);
      this.talked = 0;
      out = this.fire('applause', amount, true);
      if (out) this.lastApplause = this.t;
    }
    if (this.quiet > R.forget) this.talked = 0;
    return out;
  }

  /** A hype line was heard: the crowd's answer (rate-limited), or null. */
  keyword(cue: MicCue): MicReaction | null {
    const R = MIC_REACT;
    if (this.t - this.lastKey < R.keyGap) return null;
    // (Asked for out loud: counted apart from the crowd's own reactions, so a hype line after a speech is still answered.)
    this.recentKeys = this.recentKeys.filter((x) => this.t - x < R.window);
    if (this.recentKeys.length >= R.keyBudget) return null;
    this.recentKeys.push(this.t);
    this.lastKey = this.last = this.t;
    return { cue, amount: 1 };
  }

  private fire(cue: MicCue, amount: number, own = false): MicReaction | null {
    const R = MIC_REACT;
    if (!own && this.t - this.last < R.gap) return null;
    this.recent = this.recent.filter((x) => this.t - x < R.window);
    if (this.recent.length >= R.budget) return null;
    this.recent.push(this.t);
    this.last = this.t;
    return { cue, amount };
  }

  reset() {
    this.phrase = this.sum = this.shoutT = this.talked = 0;
    this.roared = this.noisy = false;
    this.quiet = Infinity;
  }
}

/** The hype lines, most specific first. (The recognizer's text, lower case, punctuation gone.) */
const LINES: { cue: MicCue; re: RegExp }[] = [
  { cue: 'yeah', re: /\bsay (yeah|yea|ya|yah|yes)\b/ },
  { cue: 'hey', re: /\bsay (hey|hay|hei|hi)\b/ },
  { cue: 'hands', re: /\b(make (some )?(noise|some noise)|make it loud|put your hands (up|in the air)|put them up|hands up|hands in the air|let me hear (you|it|ya)|(i )?(can'?t|cannot) hear you|are (you|ya|y'all) ready|you ready|is everybody ready|scream)\b/ },
  { cue: 'thanks', re: /\b(thank you|thanks|thank y'?all|thank ya)\b/ },
];

/** What the crowd answers to `heard` (one transcript, or a recognizer's alternatives joined by " | "), or null. */
export function hypeCue(heard: string): MicCue | null {
  const alts = heard
    .toLowerCase()
    .split('|')
    .map((a) =>
      a
        .replace(/[^a-z' ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  for (const { cue, re } of LINES) if (alts.some((a) => re.test(a))) return cue;
  return null;
}

/** The words worth listening for (Vosk's small grammar: anything else is "[unk]"). */
export const HYPE_VOCAB = ['make', 'some', 'noise', 'it', 'loud', 'put', 'your', 'them', 'hands', 'up', 'in', 'the', 'air', 'let', 'me', 'hear', 'you', 'ya', 'i', "can't", 'cannot', 'are', "y'all", 'ready', 'is', 'everybody', 'scream', 'say', 'yeah', 'hey', 'thank', 'thanks'];
