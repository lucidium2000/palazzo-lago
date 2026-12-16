/**
 * What the AI reply brain is told about the moment (brain/): the last few
 * turns between you and this person, and what's happened lately (you slapped
 * them, bumped them, handed them a drink; you won at craps; how far the Last
 * Night has come). Short plain phrases, newest last, nothing older than ten
 * minutes. Pure logic (tests/brain.test.ts).
 */

import { LIMITS, type BrainTurn } from './wire';

/** Things that happen to one person (mood.ts events, and a drink handed over). */
export type PersonEvent = 'bump' | 'nice' | 'insult' | 'slap' | 'punch' | 'steal' | 'witness' | 'fightWin' | 'fightLoss' | 'gave' | 'finger' | 'smother' | 'gag' | 'fed' | 'splutter' | 'returned';

const PERSON_TEXT: Partial<Record<PersonEvent, string>> = {
  bump: 'the player bumped into you',
  insult: 'the player insulted you',
  slap: 'the player slapped you',
  punch: 'the player punched you',
  steal: 'the player took your drink or your money',
  returned: 'the player gave back what they took from you',
  finger: 'the player put a finger in your mouth',
  smother: 'the player kept clamping a hand over your mouth',
  gag: 'the player shoved something into your mouth',
  fed: 'the player fed you something tasty',
  splutter: 'the player poured a drink down your throat until you choked',
  witness: 'you saw the player hurt someone next to you',
  fightWin: 'the player beat you in a fight',
  fightLoss: 'you beat the player in a fight',
  gave: 'the player handed you a drink',
};

/** Seconds an event is still worth mentioning. */
const KEEP = 600;

const ago = (s: number) => (s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`);
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…');

export class BrainContext<K extends object = object> {
  private turns = new WeakMap<K, BrainTurn[]>();
  private personal = new Map<number, { text: string; at: number }[]>();
  private global: { text: string; at: number }[] = [];
  /** A line about the player's story so far (the Last Night), when there is one. */
  story: (() => string | null) | null = null;

  /** Something happened to person `uid` (only the kinds worth telling: not every nice word). */
  person(uid: number, ev: PersonEvent, now: number) {
    const text = PERSON_TEXT[ev];
    if (!text || uid < 0) return;
    const l = this.personal.get(uid) ?? [];
    l.push({ text, at: now });
    this.personal.set(uid, l.slice(-4));
  }

  /** Something the player did that anyone might have heard about ("the player won at craps"). */
  happened(text: string, now: number) {
    this.global = [...this.global.filter((e) => e.text !== text), { text: cut(text, 60), at: now }].slice(-4);
  }

  /** One exchange with this person, for the next request's context. */
  turn(k: K, who: BrainTurn['who'], text: string) {
    const t = text.replace(/\s*\[[^\]]+\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return;
    const l = this.turns.get(k) ?? [];
    l.push({ who, text: cut(t, LIMITS.turn) });
    this.turns.set(k, l.slice(-LIMITS.turns));
  }

  recentTurns(k: K): BrainTurn[] {
    return [...(this.turns.get(k) ?? [])];
  }

  /** The events to send about person `uid` (theirs first, then the player's news, then the story), newest last. */
  events(uid: number, now: number): string[] {
    const fresh = (e: { at: number }) => now - e.at <= KEEP && now >= e.at;
    const mine = (this.personal.get(uid) ?? []).filter(fresh).map((e) => `${e.text} (${ago(now - e.at)})`);
    const news = this.global.filter(fresh).map((e) => `${e.text} (${ago(now - e.at)})`);
    const story = this.story?.();
    const out = [...news.slice(-2), ...(story ? [story] : []), ...mine];
    return out.slice(-LIMITS.events).map((s) => cut(s, LIMITS.event));
  }
}
