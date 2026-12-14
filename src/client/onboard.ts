/**
 * The two things every new player needs, on the left hand: your WATCH (left
 * wrist) has the night's goals, your PALM (left, turned up) has your money and
 * your bets (the chip tray; at a table, the game's options beside it). Taught
 * without nagging (pure logic: tests/onboard.test.ts; shown by
 * onboardview.ts):
 *
 *  1. The opening says it first (Mikey: "on your watch", Rocco: "palm up,
 *     that's your bank"), and the watch glows as they do.
 *  2. A few seconds after you're standing at the curb: one small two-line
 *     note, the watch and the palm glowing softly, for a dozen seconds at
 *     most. Each line goes (ticked) the moment you do it: look at your watch,
 *     turn your palm up. Done once is learned: never shown again this night.
 *  3. Not done yet: one reminder each, at the right moment (a goal done:
 *     the watch; walking up to a table: the palm), or after a couple of
 *     minutes if that moment never comes. Two showings per hint at most.
 *
 * On a screen the same two things, as they are there: the Goals list (N, or
 * the Objective line) and your chips (top left; bet at any table).
 * Nothing's saved: every load is a fresh night (and a fresh player, maybe).
 */

export type HintId = 'goals' | 'money';
export const HINTS: readonly HintId[] = ['goals', 'money'];
export type Mode = 'vr' | 'desk' | 'touch';
/** Why a note is up: the first one after the opening, a goal done, a table, or it's been a while. */
export type Why = 'start' | 'goal' | 'table' | 'later';

export const ONBOARD = {
  /** After you're at the curb (s): the valet's welcome and Dev's line first. */
  delay: 4,
  /** The first note's longest showing (s). */
  show: 12,
  /** A reminder's (s). */
  remindShow: 8,
  /** A reminder with no moment for it, this long after the first note (s). */
  remindAfter: 150,
  /** Showings per hint per night, at most. */
  maxShows: 2,
  /** Quiet after a note before the next reminder (s). */
  gap: 25,
  /** A note whose lines are all done goes this long after (s). */
  doneHold: 1.5,
  fadeIn: 0.4,
  fadeOut: 0.6,
} as const;

export interface OnboardInput {
  /** In the game (past the opening). */
  playing: boolean;
  /** Something else has your attention (a fight, a first-time tip, someone waiting on your answer): not now. */
  busy: boolean;
  /** You looked at your watch (VR) / opened the Goals list (a screen). */
  usedGoals: boolean;
  /** You turned your palm up and the chip tray opened (VR) / you're at a betting table (a screen). */
  usedMoney: boolean;
  /** At (or walking up to) a betting table. */
  nearTable: boolean;
  /** A goal was just ticked off. */
  goalDone: boolean;
}

export interface NoteLine {
  id: HintId;
  /** Done while it showed (a tick, then it goes). */
  done: boolean;
}

export interface Note {
  why: Why;
  lines: NoteLine[];
  /** 0..1 */
  alpha: number;
  /** Seconds up. */
  age: number;
}

export interface OnboardState {
  note: Note | null;
  /** How much the watch and the palm glow (0..1). */
  glow: Record<HintId, number>;
}

export class Onboarding {
  readonly learned = new Set<HintId>();
  readonly shows: Record<HintId, number> = { goals: 0, money: 0 };
  private t = 0;
  /** When the first note went up (s, the game's clock here); null: not yet. */
  private firstAt: number | null = null;
  private note: (Note & { len: number; closing: number | null }) | null = null;
  private glowK: Record<HintId, number> = { goals: 0, money: 0 };
  private quietUntil = 0;
  /** Notes shown (tests, the console). */
  readonly log: { why: Why; ids: HintId[]; at: number }[] = [];

  update(dt: number, i: OnboardInput): OnboardState {
    // Learned any time it's done (even during the opening: you looked at your watch when Mikey said so).
    if (i.usedGoals) this.learn('goals');
    if (i.usedMoney) this.learn('money');
    if (i.playing) this.t += dt;
    const n = this.note;
    if (n) {
      n.age += dt;
      for (const l of n.lines) if (this.learned.has(l.id)) l.done = true;
      if (n.closing === null && (n.lines.every((l) => l.done) || n.age >= n.len)) n.closing = n.lines.every((l) => l.done) ? ONBOARD.doneHold + ONBOARD.fadeOut : ONBOARD.fadeOut;
      if (n.closing !== null) {
        n.closing -= dt;
        if (n.closing <= 0) {
          this.note = null;
          this.quietUntil = this.t + ONBOARD.gap;
        }
      }
      if (this.note) n.alpha = Math.max(0, Math.min(1, n.age / ONBOARD.fadeIn, n.closing !== null ? n.closing / ONBOARD.fadeOut : 1));
    } else if (i.playing && !i.busy) this.maybeShow(i);
    // The glows: on while their line's up and not done; easing in and out.
    for (const id of HINTS) {
      const on = !!this.note && this.note.closing === null && this.note.lines.some((l) => l.id === id && !l.done) ? 1 : 0;
      this.glowK[id] += (on - this.glowK[id]) * Math.min(1, dt * (on ? 3 : 2));
      if (this.glowK[id] < 0.002) this.glowK[id] = 0;
    }
    return { note: this.note ? { why: this.note.why, lines: this.note.lines.map((l) => ({ ...l })), alpha: this.note.alpha, age: this.note.age } : null, glow: { ...this.glowK } };
  }

  learn(id: HintId) {
    this.learned.add(id);
  }

  /** Everything learned: nothing more will ever show this night. */
  get finished() {
    return HINTS.every((h) => this.learned.has(h));
  }

  private open(why: Why, ids: HintId[]) {
    for (const id of ids) this.shows[id]++;
    this.note = { why, lines: ids.map((id) => ({ id, done: false })), alpha: 0, age: 0, len: why === 'start' ? ONBOARD.show : ONBOARD.remindShow, closing: null };
    this.log.push({ why, ids, at: this.t });
  }

  private maybeShow(i: OnboardInput) {
    const left = HINTS.filter((h) => !this.learned.has(h) && this.shows[h] < ONBOARD.maxShows);
    if (!left.length) return;
    if (this.firstAt === null) {
      if (this.t < ONBOARD.delay) return;
      this.firstAt = this.t;
      this.open('start', left);
      return;
    }
    // A reminder: one hint at a time, at its moment, or once it's been a while (never right after another).
    if (this.t < this.quietUntil) return;
    const late = this.t - this.firstAt >= ONBOARD.remindAfter;
    if (left.includes('money') && i.nearTable) return this.open('table', ['money']);
    if (left.includes('goals') && i.goalDone) return this.open('goal', ['goals']);
    if (late) this.open('later', [left[0]]);
  }
}

/** What a note says, per hint, per device, per moment (two short lines at most in all). */
export function noteText(id: HintId, mode: Mode, why: Why): string {
  if (mode === 'vr') {
    if (id === 'goals') return why === 'goal' ? 'Goal done! Look at your left wrist: the list is on your watch' : 'Look at your left wrist: your goals';
    return why === 'table' ? 'Palm up to bet: turn your left palm up for your chips' : 'Turn your left palm up: your money';
  }
  if (id === 'goals') {
    if (why === 'goal') return mode === 'touch' ? 'Goal done! Tap the Objective line for the list' : 'Goal done! Press N for the list';
    return mode === 'touch' ? 'Your goals: tap the Objective line (top left)' : 'Your goals: press N';
  }
  return why === 'table' ? 'Bet with the chips and buttons along the bottom' : 'Your money: chips top left · bet at any table';
}

/** The whole note as one message (the VR info strip): its lines in order. */
export function noteMessage(n: Pick<Note, 'why' | 'lines'>, mode: Mode): string {
  return n.lines.map((l) => noteText(l.id, mode, n.why)).join(' · ');
}
