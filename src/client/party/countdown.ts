import { NIGHT, type NightState } from './schedule';

/**
 * The countdown to her walk-on, and the crowd's anticipation over its last
 * seconds. Pure (tests/djcrowd.test.ts): everything from the shared night
 * (schedule.ts nightAt), so a room counts down together.
 *
 * A beat before the DJ's call ("in one minute...": schedule.ts NIGHT.countEarly,
 * with his air horn, so the clock's already running as he speaks) an LED
 * board on her stage's front truss counts down to the moment she walks on, from exactly "NIXIE VALE IN 1:00" as it lights up; a line
 * in the top-right corner too while you're out at the pool. Over the last ten
 * seconds the board shows each number huge and the crowd counts with it (their
 * recorded voices when the takes are in; until then claps, rising whoops and a
 * building roar under the numbers: never a synthesized voice), hands going up,
 * phones coming out; then the roar as she walks on.
 */

/** She walks on this many of the DJ's bars before her set (stage.ts). */
export const WALK_ON_BARS = NIGHT.walkOnBars;
/** The crowd counts down from this. */
export const COUNT_FROM = 10;
/** The board says she's on for this long after she walks on (s). */
const NOW_FOR = 6;

/** Seconds until she walks on (Infinity: no plan; negative: she's on her way / on). */
export function toWalkOn(n: NightState, bar: number): number {
  if (n.phase === 'none' || !Number.isFinite(n.toSet)) return Infinity;
  if (n.phase === 'live' || n.phase === 'after') return -Infinity;
  return n.toSet - WALK_ON_BARS * bar;
}

export interface Countdown {
  /** Show it (from the DJ's call to a few seconds after she walks on). */
  on: boolean;
  /** Whole seconds left (rounded up), and the board's line. */
  secs: number;
  label: string;
  /** The last ten seconds: the number to show huge (10..1), else null. */
  big: number | null;
  /** She's walking on / on: the board says so. */
  now: boolean;
}

/** Minutes and seconds, "0:59". */
export function clock(secs: number): string {
  const s = Math.max(0, Math.ceil(secs - 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The countdown at a moment of the night (`name`: hers, as the board spells it). */
export function countdownAt(n: NightState, bar: number, name: string, sinceWalkOn = -1): Countdown {
  const w = toWalkOn(n, bar);
  const called = n.phase === 'called' || n.phase === 'fade' || n.phase === 'walkon';
  if (called && w > 0) {
    const secs = Math.ceil(w - 1e-6);
    return { on: true, secs, label: `${name} IN ${clock(w)}`, big: w <= COUNT_FROM ? secs : null, now: false };
  }
  const walkedOn = (called && w <= 0) || (sinceWalkOn >= 0 && sinceWalkOn < NOW_FOR);
  if (walkedOn) return { on: true, secs: 0, label: `${name} · LIVE NOW`, big: null, now: true };
  return { on: false, secs: 0, label: '', big: null, now: false };
}

export interface Anticipation {
  /** 0..1: how worked up the crowd is waiting (rising through the last ten seconds). */
  level: number;
  /** The number the crowd's shouting now (10..1), else null. */
  count: number | null;
  /** The share of the crowd with their hands up (cheerPlan's chance, scaled). */
  hands: number;
  /** Phones out. */
  phones: boolean;
}

/** The crowd waiting for her, `w` s before she walks on. */
export function anticipation(w: number): Anticipation {
  if (!(w > 0) || w > COUNT_FROM + 5) return { level: 0, count: null, hands: 0, phones: false };
  const k = Math.max(0, Math.min(1, (COUNT_FROM - w) / COUNT_FROM));
  const count = w <= COUNT_FROM ? Math.ceil(w) : null;
  return { level: w <= COUNT_FROM ? 0.35 + 0.65 * k * k : 0.25 * (1 - (w - COUNT_FROM) / 5), count, hands: w <= COUNT_FROM ? 0.45 + 0.5 * k : 0, phones: w <= COUNT_FROM + 2 };
}

/**
 * Out of sight until she walks on (stage.ts): whether she's away (backstage:
 * not drawn at all) this frame, and where to put her if she's just appeared
 * (the wing as her walk-on starts; the mic if you've only just arrived and her
 * set's already on). Once she's walked back off into the wing after her set
 * (and finished waving goodbye) she's gone again.
 */
export function backstage(s: { away: boolean; atWing: boolean; waving: boolean }, onStage: boolean, midSet: boolean): { away: boolean; place: 'wing' | 'mic' | null } {
  if (onStage) return s.away ? { away: false, place: midSet ? 'mic' : 'wing' } : { away: false, place: null };
  if (s.away) return { away: true, place: null };
  return { away: s.atWing && !s.waving, place: null };
}
