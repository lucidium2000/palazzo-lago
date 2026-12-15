import type { MoodEvent } from './mood';
import type { MouthKey } from './mouthlines';
import type { MouthSfx } from './mouthsfx';

/**
 * How someone takes what you put in their mouth (mouthplay.ts): by what it
 * is, who they are (a regular's personality, staff on duty, security, your
 * crew), how they feel about you (mood.ts), how much they've had to drink,
 * and what you've already done to them in the last minute or so.
 *
 *  - A finger: a startled recoil, a swat and a spit, "Get your finger out of
 *    my mouth!", -3 (a mild assault: the people beside them see it). A flirty
 *    or tipsy regular may laugh it off; staff are professionally offended;
 *    security warns you; your crew make a joke of it.
 *  - A hand over the mouth: a muffled "mmph!", they pull back and push your
 *    hand off (-1). Again soon after: angry (-2).
 *  - Food: the hungry, friendly, tipsy or your crew take a bite (chewing,
 *    "Mm! Oh, that's good.", +1); a stranger who isn't, staff on duty or
 *    someone fed up with you leans away ("I'm good, thanks."). Fed a few
 *    bites already: "I'm stuffed." Pushing it after a no: -1.
 *  - A drink: tipped to their lips, they sip (a thank-you, +1, and the drink
 *    goes to their head a little); poured too much too fast they splutter and
 *    cough and it's down their front (-2).
 *  - Anything else (a chip, a die, a menu): "What is that?!", spat out, -1.
 *
 * Pure decisions (tests/mouthreact.test.ts): the room's host makes them
 * (net/mouthsync.ts) with its own dice, every machine plays the result.
 */

/** What's being put in their mouth. */
export type MouthObj = 'finger' | 'hand' | 'food' | 'drink' | 'thing';
export const MOUTH_OBJS: readonly MouthObj[] = ['finger', 'hand', 'food', 'drink', 'thing'];

/** How they take it (sent by index: new ones on the end). */
export type MouthReaction = 'recoil' | 'laughOff' | 'offended' | 'warn' | 'muffled' | 'muffledAngry' | 'eat' | 'refuse' | 'stuffed' | 'sip' | 'splutter' | 'spit';
export const MOUTH_REACTIONS: readonly MouthReaction[] = ['recoil', 'laughOff', 'offended', 'warn', 'muffled', 'muffledAngry', 'eat', 'refuse', 'stuffed', 'sip', 'splutter', 'spit'];

/** Who they are, for this: a guest (one of the regulars), staff, security, your crew, a performer. */
export type MouthWho = 'guest' | 'staff' | 'security' | 'crew' | 'performer';

/** What their body does (mouthanim.ts). */
export type MouthAnim = 'recoil' | 'push' | 'chew' | 'lean' | 'sip' | 'cough' | 'spit' | 'laugh';

export interface Personality {
  /** Will they eat from your hand (0..1)? */
  eats: number;
  /** Will they drink from your glass? */
  drinks: number;
  /** Do they laugh off a finger (flirty, game for anything)? */
  laughs: number;
}

/** The regulars (cast.ts), as far as this goes. */
export const PERSONALITY: Record<string, Personality> = {
  vinnie: { eats: 0.85, drinks: 0.85, laughs: 0.25 },
  dale: { eats: 0.7, drinks: 0.75, laughs: 0.2 },
  marcus: { eats: 0.4, drinks: 0.55, laughs: 0.1 },
  reggie: { eats: 0.15, drinks: 0.4, laughs: 0 },
  tommy: { eats: 0.7, drinks: 0.7, laughs: 0.25 },
  sal: { eats: 0.45, drinks: 0.6, laughs: 0.05 },
  margo: { eats: 0.45, drinks: 0.8, laughs: 0.65 },
  priya: { eats: 0.3, drinks: 0.45, laughs: 0.05 },
  destiny: { eats: 0.65, drinks: 0.95, laughs: 0.7 },
  eleanor: { eats: 0.25, drinks: 0.3, laughs: 0 },
  kayla: { eats: 0.25, drinks: 0.5, laughs: 0.05 },
  rosa: { eats: 0.65, drinks: 0.55, laughs: 0.2 },
};
const PLAIN: Personality = { eats: 0.45, drinks: 0.5, laughs: 0.15 };
export const personality = (id: string): Personality => PERSONALITY[id] ?? PLAIN;

/** What happened to them lately (mouthplay.ts keeps one per person; the host's is the room's). */
export interface MouthMemory {
  /** When they took bites / sips / were fingered / had a hand clamped on / said no (s, venue clock). */
  bites: number[];
  sips: number[];
  fingers: number[];
  hands: number[];
  refusals: number[];
}

export const makeMemory = (): MouthMemory => ({ bites: [], sips: [], fingers: [], hands: [], refusals: [] });

/** How long each kind of thing is remembered (s). */
export const REMEMBER = { bites: 90, sips: 90, fingers: 30, hands: 20, refusals: 30 } as const;
/** This many bites (or sips) inside REMEMBER and they've had enough. */
export const STUFFED_BITES = 3;
export const STUFFED_SIPS = 4;

/** How many of a kind are still remembered at `now`. */
export function recent(list: number[], now: number, span: number): number {
  let n = 0;
  for (const t of list) if (now - t < span && now >= t) n++;
  return n;
}

function remember(list: number[], now: number, span: number) {
  for (let i = list.length - 1; i >= 0; i--) if (now - list[i] >= span || now < list[i]) list.splice(i, 1);
  list.push(now);
}

export interface MouthCase {
  obj: MouthObj;
  who: MouthWho;
  /** Their regular's id (personality), or a staff / crew speaker id. */
  id: string;
  /** Their mood with you (1..10), or null (crew, performers: none). */
  mood: number | null;
  /** How much they've had to drink (0..1: mouthplay.ts keeps it for guests you've given drinks). */
  tipsy: number;
  /** A drink: alcoholic? (water and sodas aren't.) */
  alcohol?: boolean;
  /** A drink poured too much too fast (mouthplay.ts): they splutter. */
  flood?: boolean;
  mem: MouthMemory;
  now: number;
}

export interface MouthOutcome {
  react: MouthReaction;
  /** Their line's moment (mouthlines.ts), if they say anything. */
  line: MouthKey | null;
  mood: MoodEvent | null;
  /** The wordless sound with it (mouthsfx.ts / audio.ts). */
  sfx: MouthSfx | 'munch' | null;
  anim: MouthAnim;
  /** The people beside them see it (a finger: like a slap's witnesses, milder). */
  witness: boolean;
}

/** What goes with each reaction, wherever it's played (the same on every machine: only the reaction, line and mood are sent). */
export const REACT_FX: Record<MouthReaction, { sfx: MouthOutcome['sfx']; anim: MouthAnim; witness: boolean }> = {
  recoil: { sfx: 'spit', anim: 'recoil', witness: true },
  laughOff: { sfx: null, anim: 'laugh', witness: false },
  offended: { sfx: 'spit', anim: 'recoil', witness: true },
  warn: { sfx: 'spit', anim: 'recoil', witness: true },
  muffled: { sfx: 'mmph', anim: 'push', witness: false },
  muffledAngry: { sfx: 'mmph', anim: 'push', witness: true },
  eat: { sfx: 'chew', anim: 'chew', witness: false },
  refuse: { sfx: null, anim: 'lean', witness: false },
  stuffed: { sfx: null, anim: 'lean', witness: false },
  sip: { sfx: 'swallow', anim: 'sip', witness: false },
  splutter: { sfx: 'cough', anim: 'cough', witness: false },
  spit: { sfx: 'spit', anim: 'spit', witness: false },
};

/** A reaction with what goes with it. */
export const outcome = (react: MouthReaction, line: MouthKey | null, mood: MoodEvent | null): MouthOutcome => ({ react, line, mood, ...REACT_FX[react] });
const out = (react: MouthReaction, line: MouthKey | null, mood: MoodEvent | null): MouthOutcome => outcome(react, line, mood);

/** Their mood's pull on whether they go along with it (-1: fed up, never). */
function moodPull(mood: number | null): number {
  if (mood === null) return 0;
  if (mood <= 3) return -1;
  if (mood >= 8) return 0.25;
  return (mood - 5) * 0.05;
}

/**
 * How they take it. `rnd` is the deciding machine's dice (0..1). Writes what
 * happened into `c.mem` (bites, refusals...).
 */
export function decideMouth(c: MouthCase, rnd: () => number): MouthOutcome {
  const { mem, now } = c;
  const crew = c.who === 'crew';
  const staff = c.who === 'staff' || c.who === 'security';
  const pers = personality(c.id);
  const pull = moodPull(c.mood);
  // Performers on stage: no words, just a flinch away (and no mood to change).
  if (c.who === 'performer') {
    if (c.obj === 'food' || c.obj === 'drink') return out('refuse', null, null);
    return out('recoil', null, null);
  }
  switch (c.obj) {
    case 'finger': {
      const again = recent(mem.fingers, now, REMEMBER.fingers) > 0;
      remember(mem.fingers, now, REMEMBER.fingers);
      if (crew) return out('laughOff', 'finger', null);
      if (c.who === 'security') return out('warn', 'finger', 'finger');
      if (staff) return out('offended', 'finger', 'finger');
      const laugh = pull < 0 || again ? 0 : pers.laughs * 0.6 + c.tipsy * 0.5 + Math.max(0, pull);
      if (rnd() < laugh) return out('laughOff', 'fingerLaugh', null);
      return out('recoil', 'finger', 'finger');
    }
    case 'hand': {
      const again = recent(mem.hands, now, REMEMBER.hands) > 0;
      remember(mem.hands, now, REMEMBER.hands);
      if (crew) return out('muffled', 'muffled', null);
      if (again || pull < 0 || c.who === 'security') return out('muffledAngry', 'muffled', 'smother');
      return out('muffled', 'muffled', 'gag');
    }
    case 'food': {
      if (recent(mem.bites, now, REMEMBER.bites) >= STUFFED_BITES) return out('stuffed', staff ? 'refuse' : 'stuffed', null);
      const pushing = recent(mem.refusals, now, REMEMBER.refusals) > 0;
      let yes: number;
      if (crew) yes = 0.9;
      else if (staff) yes = 0;
      else yes = pull < 0 ? 0 : pers.eats * 0.75 + c.tipsy * 0.4 + pull + (recent(mem.bites, now, REMEMBER.bites) > 0 ? 0.2 : 0) - (pushing ? 0.35 : 0);
      if (rnd() < yes) {
        remember(mem.bites, now, REMEMBER.bites);
        return out('eat', 'accept', crew ? null : 'fed');
      }
      remember(mem.refusals, now, REMEMBER.refusals);
      return out('refuse', 'refuse', pushing && !crew ? 'gag' : null);
    }
    case 'drink': {
      if (c.flood) return out('splutter', 'splutter', crew ? null : 'splutter');
      if (recent(mem.sips, now, REMEMBER.sips) >= STUFFED_SIPS) return out('stuffed', 'refuse', null);
      const pushing = recent(mem.refusals, now, REMEMBER.refusals) > 0;
      let yes: number;
      if (crew) yes = 0.95;
      else if (staff) yes = 0;
      // (A soft drink or water is an easier yes than a stranger's cocktail.)
      else yes = pull < 0 ? 0 : pers.drinks * 0.75 + (c.alcohol ? 0 : 0.1) + c.tipsy * 0.3 + pull + (recent(mem.sips, now, REMEMBER.sips) > 0 ? 0.2 : 0) - (pushing ? 0.35 : 0);
      if (rnd() < yes) {
        remember(mem.sips, now, REMEMBER.sips);
        return out('sip', 'sip', crew ? null : 'fed');
      }
      remember(mem.refusals, now, REMEMBER.refusals);
      return out('refuse', 'refuse', pushing && !crew ? 'gag' : null);
    }
    case 'thing':
    default:
      return out('spit', 'what', crew ? null : 'gag');
  }
}

// ---------------------------------------------------------------------------
// Drinking from a glass you hold to their lips
// ---------------------------------------------------------------------------

/** How fast they drink (glass-fulls/s) at the least tilt that reaches the rim, and tipped right up. */
export const NPC_SIP = 0.1;
export const NPC_GULP = 0.32;
/** Gulping (tipped this much past what's needed, rad) this long (s) is pouring it down them. */
export const FLOOD_TILT = (40 * Math.PI) / 180;
export const FLOOD_S = 0.9;
/** This much (glass-fulls) in one go is too much, however slowly. */
export const FLOOD_AMOUNT = 0.5;
/** The most they'll drink in one go before pulling back (s). */
export const SIP_MAX_S = 3.2;

/**
 * Their drinking rate for a glass tipped `tilt` from upright, `need` the tilt
 * the drink needs to reach the rim (sipping.ts tiltToDrink). 0: not tipped enough.
 */
export function npcSipRate(tilt: number, need: number): number {
  if (tilt < need * 0.85) return 0;
  const more = Math.min(1, Math.max(0, (tilt - need) / (Math.PI / 3)));
  return NPC_SIP + (NPC_GULP - NPC_SIP) * more;
}

/** One go at a glass held to their lips: how long they've gulped and how much went down. */
export interface SipRun {
  t: number;
  gulp: number;
  amount: number;
}

/**
 * One frame of a sip run: true when it's become too much (splutter). `tilt`
 * and `need` as npcSipRate; `amt` what went down this frame.
 */
export function floodStep(run: SipRun, tilt: number, need: number, amt: number, dt: number): boolean {
  run.t += dt;
  run.amount += amt;
  if (tilt - need > FLOOD_TILT) run.gulp += dt;
  else run.gulp = Math.max(0, run.gulp - dt * 0.5);
  return run.gulp >= FLOOD_S || run.amount >= FLOOD_AMOUNT;
}

/** A guest's tipsiness after a drink (`std` standard drinks down): 0..1, about three drinks to the full sway. */
export function tipsyAfter(tipsy: number, std: number): number {
  return Math.min(1, tipsy + std * 0.33);
}

/** Tipsiness wears off (per second). */
export const TIPSY_FADE = 1 / 600;
