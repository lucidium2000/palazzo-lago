/**
 * What someone says back when you talk to them (proximity listening, typed
 * chat near them), and what they do. Pure logic over data, no DOM, no three.js:
 * dialogue.ts plays the line and runs the action (tests/talk.test.ts).
 *
 * `respond()` takes what you said (intents.ts `classify`), who they are (their
 * speaker id: a regular, the bartender, a dealer, a server, security, the front
 * desk, one of your crew, Nixie between her sets) and what they remember of
 * you (`TalkMemory`), and picks:
 *  - their answer: their own line for it first (talklines.ts, or lines already
 *    recorded that fit: their name, how they're doing, directions, a toast,
 *    the crew's lines, the drinking lines), then the older reaction for its
 *    kind (nearlines.ts), then an easy acknowledgement;
 *  - body language (a wave, a nod, a laugh, a point, a toast...);
 *  - an action the game really does (the bartender pours the drink you named,
 *    "another one" pours your last one again, water when you're drunk; a
 *    point for directions; a clink; a photo; a high five; a dance; stepping
 *    aside; a shout for security; a hot-head's temper for an insult).
 *
 * The same words mean different things to different people: "another one" is
 * an order to the bartender and a shrug to a regular; "how do I play?" gets the
 * rules from a dealer and "ask the dealer" from your crew; "I'm drunk" gets a
 * water from the bartender, a "whoa, easy" from a regular and "water, now"
 * from Dev.
 *
 * When you're clearly talking to them (close, facing them) and nothing fits,
 * they still react: a nod or a laugh and a short "Ha, right?" for a word or
 * two, a "sorry, it's loud in here" or a line that steers the talk (their
 * job, the party) for a long one. Never silence.
 *
 * Memory, per person: whether you've said hello (the next hello is "back
 * again, Chris?"), your name if you told them ("I'm Chris"), where you're
 * from, what you ordered (so "another one" knows), and the last lines they
 * said (never the same line twice in a row; "what?" gets the last one again).
 * Recorded lines come first; a new line without its take yet is a caption.
 */

import { GUESTS } from './cast';
import { CREW_DRUNK, GUEST_DRUNK, BARTENDER_CUTOFF } from './drunklines';
import { CONFIDENT, legacyPlace, type IntentHit, type TalkAction, type TalkPlace } from './intents';
import type { NearKind } from './keywords';
import { NEAR_GESTURE, nearChoices, type NearGesture } from './nearlines';
import { CONCERT, CREW_PARTY, GAMBLING, NIXIE, type PartyPhase } from './party/concertlines';
import { GUEST_TALK, HOW_RECORDED, STAFF_TALK, STAFF_WHERE, WHERE_RECORDED, type StaffId } from './smalltalk';
import { BARTENDER_LINES, CHEERS_LINES, CREW_DAP_LINES, CREW_LINES, HUH_LINES, TIPSY_LINES } from './speech';
import { TALK_LINES, bareLine, isTalkLine, type LineKey } from './talklines';
import { CLERK_LINES, COOK_LINES } from './promenadelines';
import { pickRanked } from './meaningcore';
import { moodBand, type MoodBand } from './mood';
import { moodOwn } from './moodlines';
import { isQuestion, QUESTION_INTENTS } from './question';
import { REACTIONS } from './reactlines';
import { RUDE_COMEBACKS } from './smalltalk';
import { toneOf, toneOk, type Tone } from './tones';

// ---------------------------------------------------------------------------
// Who they are
// ---------------------------------------------------------------------------

export type TalkRole = 'bartender' | 'server' | 'dealer' | 'security' | 'crew' | 'nixie' | 'desk' | 'staff' | 'regular';

export function roleOf(id: string): TalkRole {
  if (id === 'bartender') return 'bartender';
  if (id === 'waiter' || id === 'waitress') return 'server';
  if (id === 'dealer' || id === 'croupier' || id === 'stickman') return 'dealer';
  if (id === 'security') return 'security';
  if (id.startsWith('crew_')) return 'crew';
  if (id === 'nixie') return 'nixie';
  if (id.startsWith('desk_')) return 'desk';
  if (GUESTS.some((g) => g.id === id)) return 'regular';
  return 'staff';
}

/** Staff with the older small talk (smalltalk.ts: their name, how they are, directions). */
const SMALLTALK_STAFF = new Set<string>(['bartender', 'waiter', 'waitress', 'croupier', 'stickman', 'dealer']);

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

/** What one person remembers of you. */
export interface TalkMem {
  /** When you last said hello to them (s; -Infinity: never). */
  greetedAt: number;
  /** Your name, if you told them. */
  name?: string;
  /** Where you said you're from. */
  from?: string;
  /** What you last ordered from them (a menu name). */
  drink?: string;
  /** The last line they said to you, and when. */
  lastLine?: string;
  lastAt: number;
  /** Their last few lines (no repeats). */
  recent: string[];
  /** How many times you've talked. */
  talks: number;
}

export const newMem = (): TalkMem => ({ greetedAt: -Infinity, lastAt: -Infinity, recent: [], talks: 0 });

/** Everyone's memory of you, by person (a Person in the game, anything in tests). */
export class TalkMemory<K extends object> {
  private m = new WeakMap<K, TalkMem>();
  of(k: K): TalkMem {
    let v = this.m.get(k);
    if (!v) {
      v = newMem();
      this.m.set(k, v);
    }
    return v;
  }
}

/** A hello this soon after the last one is just "hi again" (s); later, "back again, Chris?". */
export const GREET_AGAIN_AFTER = 45;
/** "What?" this soon after their line: they say it again (s). */
export const REPEAT_WITHIN = 30;
/** Lines remembered for not repeating. */
const RECENT = 4;

// ---------------------------------------------------------------------------
// Responding
// ---------------------------------------------------------------------------

export interface TalkIn {
  /** Their speaker id (dialogue.ts speakerOf: a cast id, staff id, crew_rocco, nixie...). */
  id: string;
  /** What was heard (for "what?" and debugging). */
  heard: string;
  /** What it was taken to be (intents.ts classify), or null. */
  hit: IntentHit | null;
  /** You're close and facing them (nearlisten.ts): they know it's for them. */
  addressed: boolean;
  /** At the pool party (no talk of the games). */
  party?: boolean;
  phase?: PartyPhase;
  /** You're drunk (buzz.ts). */
  drunk?: boolean;
  mem: TalkMem;
  /** Seconds. */
  now: number;
  /** Is this line recorded in their voice? */
  has(text: string): boolean;
  /** Can this line be said (recorded, or a new line shown as a caption until it is)? Default: any. */
  usable?(text: string): boolean;
  /** 0..1 (variety; tests pass a fixed one). */
  rand?: () => number;
  /**
   * How happy they are with you, 1..10 (mood.ts). Unhappy (1–3): only unhappy lines ("Get away from me."),
   * no favours; neutral and happy: anything but unhappy lines (happy ones first when happy). Unset: no filter.
   */
  mood?: number;
  /**
   * How well a line answers what was heard (meaning.ts: a cosine), when it can
   * tell: within a tier the best-fitting recorded line wins instead of a random
   * one (undefined everywhere: the models aren't loaded, the old random pick).
   */
  fit?(line: string): number | undefined;
  /** Their lines that answer what was heard by meaning (meaning.ts `answersFor`): tried first when no intent fit. */
  answers?: string[];
}

export interface TalkOut {
  /** The intent answered, or null for an acknowledgement (nothing fit). */
  intent: string | null;
  /** keywords.ts's kind it's closest to ('ack' for an acknowledgement). */
  kind: NearKind | 'ack';
  /** What they say (your name filled in), or null: body language alone. */
  line: string | null;
  /** The take to play (the line as recorded: without your name), when it's recorded. */
  take: string | null;
  gesture: NearGesture;
  act?: TalkAction;
  place?: TalkPlace;
  /** A drink to pour (a menu name), for 'order' / 'another' / 'water'. */
  drink?: string;
  /** What you said was a question (answered if they knew, else "no idea"). */
  question?: boolean;
  /** Their mood band when they answered (when `mood` was given), and the line's tone. */
  band?: MoodBand;
  tone?: Tone;
  /** Unhappy: they turn away from you after answering. */
  turnAway?: boolean;
}

const pick = <T>(list: readonly T[], r: () => number): T => list[Math.min(list.length - 1, Math.floor(r() * list.length))];

/** The new lines for a key: theirs. */
const own = (id: string, key: LineKey) => TALK_LINES[id]?.[key] ?? [];

/** The older reaction for a kind (nearlines.ts): their new near line, then their recorded lines that fit. */
const legacy = (id: string, kind: NearKind, place?: TalkPlace) => nearChoices(id, kind, legacyPlace(place)).lines;

/** Directions to a place, from someone who works here (or a regular who has a recorded line for it). */
function where(id: string, role: TalkRole, place: TalkPlace | undefined): string[][] {
  if (place === 'bowling' || place === 'exit' || place === 'casino') {
    const k: LineKey = place === 'bowling' ? 'where_bowling' : place === 'exit' ? 'where_exit' : 'where_casino';
    return [own(id, k), role === 'regular' ? [GUEST_TALK[id]?.where ?? ''] : [STAFF_WHERE.unknown]];
  }
  if (place === 'desk' && role === 'desk') return [own(id, 'check_in')];
  const lp = legacyPlace(place);
  if (role === 'regular') return [lp && WHERE_RECORDED[lp] ? [WHERE_RECORDED[lp]!] : [], [GUEST_TALK[id]?.where ?? '']];
  if (role === 'crew') return [lp === 'bar' ? ['We should hit the bar at some point.'] : [], own(id, 'dunno')];
  if (role === 'nixie') return [own(id, 'when_show')];
  return [[STAFF_WHERE[lp ?? 'unknown']]];
}

/** Acknowledgements, by how much was said: a nod and "right?", "sorry, it's loud", or steering the talk. */
function ackTiers(id: string, role: TalkRole, words: number, party: boolean, r: () => number): { tiers: string[][]; gesture: NearGesture } {
  const g = GUESTS.find((c) => c.id === id);
  const show = party ? (id === 'nixie' ? NIXIE : CONCERT[id]) : null;
  const huhs = SMALLTALK_STAFF.has(id) || g ? HUH_LINES : [];
  const short = [...own(id, 'ack'), ...huhs.filter((l) => /^(Right on|You know what\? Same|Ha, totally|Sure thing)/.test(l))];
  const loud = [...own(id, 'ack_loud'), ...(show ? [show.huh] : []), ...(g ? g.huh : []), ...huhs.filter((l) => /loud|Say that again/.test(l))];
  // The Promenade's cooks and clerk: their hello ("What'll it be?") is what they'd say to anything.
  const prom = id === 'clerk' ? CLERK_LINES.hello : id.startsWith('cook_') ? (COOK_LINES[id.slice(5) as keyof typeof COOK_LINES]?.hello ?? []) : [];
  short.push(...prom);
  const steer = [
    ...prom,
    ...own(id, 'steer'),
    ...(role === 'crew' ? (party ? CREW_PARTY.dj : CREW_LINES.idle) : []),
    ...(g ? (party && show && 'quips' in show ? show.quips : g.quips) : []),
    ...(role === 'nixie' ? NIXIE.greet : []),
  ];
  if (words <= 2) return { tiers: [short, own(id, 'ack'), loud], gesture: r() < 0.5 ? 'nod' : 'laugh' };
  if (words <= 7) return { tiers: [[...short, ...huhs], loud, steer], gesture: 'nod' };
  return { tiers: r() < 0.5 ? [loud, steer, short] : [steer, loud, short], gesture: 'nod' };
}

/** Their answer to one intent: tiers of lines, best first (empty tiers are skipped). */
function tiersFor(it: IntentHit, t: TalkIn, role: TalkRole): { tiers: string[][]; act?: TalkAction; drink?: string; gesture?: NearGesture } {
  const id = t.id;
  const g = GUESTS.find((c) => c.id === id);
  const crew = role === 'crew';
  const staffTalk = SMALLTALK_STAFF.has(id) ? STAFF_TALK[id as StaffId] : null;
  const kind = it.def.kind;
  const lg = (k: NearKind) => legacy(id, k, it.slots.place);
  const show = t.party ? (id === 'nixie' ? NIXIE : CONCERT[id]) : null;
  const mem = t.mem;
  switch (it.id) {
    case 'greet':
    case 'nice_to_meet': {
      if (it.id === 'nice_to_meet') return { tiers: [own(id, 'met'), lg('greet')] };
      // Hello again a moment later: a wave (and another hello, not the same one).
      if (t.now - mem.greetedAt < GREET_AGAIN_AFTER) return { tiers: [lg('greet')], gesture: 'wave' };
      // You've talked before: "back again, Chris?".
      if (mem.talks > 0) return { tiers: [own(id, 'greet_again'), id === 'nixie' ? NIXIE.greet : [], lg('greet')] };
      const party = show && 'quips' in show ? show.quips : id === 'nixie' ? NIXIE.greet : [];
      return { tiers: [party, lg('greet')] };
    }
    case 'tell_name':
      return { tiers: [own(id, 'met'), own(id, 'glad'), own(id, 'ack')] };
    case 'ask_remember':
      return { tiers: mem.name ? [own(id, 'recall'), own(id, 'greet_again')] : [own(id, 'forgot'), own(id, 'dunno'), own(id, 'ack')] };
    case 'tell_from':
      return { tiers: [own(id, 'from'), own(id, 'glad'), own(id, 'ack')] };
    case 'ask_from':
    case 'ask_staying':
      return { tiers: [g && GUEST_TALK[id] ? [GUEST_TALK[id].name] : [], staffTalk ? [staffTalk.how] : [], own(id, 'dunno')] };
    case 'ask_fun':
    case 'what_doing':
    case 'ask_opinion':
      return { tiers: [show ? [show.how] : [], lg('how'), own(id, 'glad')] };
    case 'ask_job':
      return { tiers: [staffTalk ? [staffTalk.how] : [], g && GUEST_TALK[id] ? [GUEST_TALK[id].name] : [], own(id, 'ack')] };
    case 'ask_first_time':
    case 'ask_alone':
    case 'ask_story':
      return { tiers: [g && GUEST_TALK[id] ? [GUEST_TALK[id].name] : [], HOW_RECORDED[id] ?? [], staffTalk ? [staffTalk.how] : [], own(id, 'ack')] };
    case 'ask_good_here':
      return { tiers: [own(id, 'good_here'), crew ? CREW_LINES.idle : [], g ? [GUEST_TALK[id]?.where ?? ''] : [], own(id, 'steer'), own(id, 'dunno')] };
    case 'tell_first_time':
      return { tiers: [own(id, 'first_time'), crew ? CREW_LINES.arrive : [], own(id, 'glad'), own(id, 'ack')] };
    case 'tell_birthday':
    case 'tell_bachelor':
      return { tiers: [it.id === 'tell_birthday' ? own(id, 'birthday') : [], id === 'destiny' || id === 'marcus' ? (HOW_RECORDED[id] ?? []) : [], own(id, 'glad'), lg('cheers')], gesture: 'cheer' };
    case 'ask_time':
      return { tiers: [own(id, 'time'), own(id, 'dunno')] };
    case 'tell_tired':
      return { tiers: [own(id, 'tired'), crew ? CREW_DRUNK[id]?.breather ?? [] : [], own(id, 'sympathy'), own(id, 'ack')] };
    case 'tell_good':
    case 'agree':
    case 'surprise':
    case 'tell_about_self':
      return { tiers: [it.id === 'tell_good' ? own(id, 'glad') : [], own(id, 'ack'), own(id, 'glad')] };
    case 'tell_bad':
      return { tiers: [own(id, 'sympathy'), crew ? CREW_LINES.loss : []] };
    case 'tell_bored':
      return { tiers: [own(id, 'steer'), crew ? (t.party ? CREW_PARTY.dj : CREW_LINES.idle) : [], own(id, 'plan'), own(id, 'good_here'), own(id, 'ack')] };
    case 'disagree':
      return { tiers: [own(id, 'all_good'), own(id, 'ack')] };
    case 'repeat':
      // "What?": what they just said, again.
      if (mem.lastLine && t.now - mem.lastAt < REPEAT_WITHIN) return { tiers: [[mem.lastLine]] };
      return { tiers: [own(id, 'ack_loud'), g ? g.huh : [], own(id, 'ack')] };
    case 'wait':
    case 'sorry':
    case 'calm_down':
      return { tiers: [own(id, 'all_good'), own(id, 'ack')], gesture: 'nod' };
    case 'lets_go':
      return { tiers: [own(id, 'lets_go'), own(id, 'ack')] };
    case 'crew_plan':
      return { tiers: [own(id, 'plan'), crew ? (t.party ? CREW_PARTY[t.phase ?? 'dj'] : CREW_LINES.idle) : [], own(id, 'good_here'), own(id, 'dunno')] };
    case 'ask_person':
      return { tiers: [own(id, 'ask_person'), own(id, 'dunno')], gesture: 'nod' };
    case 'curse':
      return { tiers: [own(id, 'curse')], gesture: r0(t) < 0.5 ? 'laugh' : 'gasp' };
    case 'ask_unknown':
      return { tiers: [own(id, 'dunno'), own(id, 'ack')] };
    case 'ask_help':
      return { tiers: [own(id, 'help_offer'), role === 'regular' ? [GUEST_TALK[id]?.where ?? ''] : [], [STAFF_WHERE.unknown].filter(() => staffTalk !== null)] };
    // --- the party ---
    case 'love_song':
    case 'turn_up':
    case 'lets_party':
    case 'great_party':
    case 'lets_swim':
      return { tiers: [show && 'quips' in show ? show.quips : [], lg('party')] };
    case 'turn_down':
      return { tiers: [own(id, 'ack_loud'), show ? [show.huh] : [], g ? g.huh.filter((l) => /loud/i.test(l)) : [], own(id, 'ack')] };
    case 'what_song':
    case 'who_playing':
    case 'when_nixie': {
      const sets = show && 'soon' in show ? [...show[t.phase === 'soon' ? 'soon' : 'dj']] : [];
      return { tiers: [own(id, 'when_show'), crew && t.party ? CREW_PARTY[t.phase ?? 'dj'] : [], sets, lg('party')] };
    }
    case 'love_nixie':
      return { tiers: [own(id, 'love_nixie'), show && 'after' in show ? show.after : [], lg('party')], gesture: 'cheer' };
    case 'request_song':
      return { tiers: [own(id, 'request_song'), own(id, 'ack')] };
    case 'lets_dance':
      return { tiers: [lg('party')], act: 'dance' };
    // --- drinks ---
    case 'order_drink':
    case 'order_generic':
    case 'another':
    case 'want_water':
    case 'make_strong':
    case 'menu':
    case 'tab':
      return drinks(it, t, role);
    case 'buy_you_drink':
      return { tiers: [lg('flirt')] };
    case 'cheers':
    case 'shots':
      return { tiers: [lg('cheers'), crew ? CREW_LINES.round : [], CHEERS_LINES.filter(() => !!g)], act: 'toast' };
    case 'tip':
      return { tiers: [role === 'bartender' ? [BARTENDER_LINES.tip1, BARTENDER_LINES.tipMore] : [], crew ? CREW_LINES.tip : [], lg('thanks')] };
    // --- the games ---
    case 'how_play':
    case 'tips_advice':
    case 'whats_hot':
    case 'rigged': {
      const k: LineKey = it.id === 'how_play' ? 'how_play' : it.id === 'tips_advice' ? 'tips' : it.id === 'whats_hot' ? 'whats_hot' : 'rigged';
      return { tiers: [own(id, k), crew && it.id === 'whats_hot' ? CREW_LINES.idle.filter((l) => /Roulette|Red is due/.test(l)) : [], it.id === 'tips_advice' ? lg('gamble') : [], own(id, 'dunno')] };
    }
    case 'i_won':
      return { tiers: [own(id, 'won'), crew ? [...CREW_LINES.win, ...CREW_LINES.bigwin] : [], g ? g.win : [], own(id, 'glad')], gesture: 'cheer' };
    case 'i_lost':
      return { tiers: [crew ? [...CREW_LINES.loss, ...CREW_LINES.bigloss] : [], own(id, 'sympathy')] };
    case 'lend_money':
      return { tiers: [own(id, 'lend'), [STAFF_WHERE.cashier].filter(() => staffTalk !== null), own(id, 'dunno')], gesture: 'laugh' };
    case 'cash_chips':
      return { tiers: [staffTalk || role === 'security' ? [STAFF_WHERE.cashier] : [], g ? [WHERE_RECORDED.cashier ?? ''] : [], own(id, 'dunno')], act: 'point', gesture: 'point' };
    case 'lets_play':
    case 'gamble':
      return { tiers: [lg('gamble')] };
    // --- directions ---
    case 'where':
    case 'lost':
    case 'need_bathroom':
    case 'hungry':
    case 'check_in': {
      const place: TalkPlace | undefined = it.id === 'need_bathroom' ? 'bathroom' : it.id === 'hungry' ? 'food' : it.id === 'check_in' ? 'desk' : it.slots.place;
      if (it.id === 'lost' && !place) return { tiers: [own(id, 'help_offer'), staffTalk || role === 'security' || role === 'desk' ? [STAFF_WHERE.unknown] : [], g ? [GUEST_TALK[id]?.where ?? ''] : [], own(id, 'dunno')], act: 'point' };
      return { tiers: [...where(id, role, place), own(id, 'dunno')], act: 'point' };
    }
    // --- photos, high fives, hugs ---
    case 'selfie':
      return { tiers: [own(id, 'selfie'), own(id, 'glad')], act: role === 'security' ? undefined : 'selfie', gesture: role === 'security' ? 'nod' : 'cheer' };
    case 'highfive':
      return { tiers: [own(id, 'highfive'), crew ? CREW_DAP_LINES : [], own(id, 'ack')], act: 'highfive' };
    case 'hug':
      return { tiers: [own(id, 'hug'), crew ? CREW_DAP_LINES : [], own(id, 'glad'), lg('laugh')], gesture: crew ? 'cheer' : 'laugh' };
    // --- your buzz ---
    case 'drunk':
    case 'sick': {
      if (role === 'bartender') return { tiers: [[BARTENDER_CUTOFF[1]]], act: 'water', drink: 'Water' };
      const sick = it.id === 'sick';
      return {
        tiers: [
          own(id, 'drunk'),
          crew ? (sick ? CREW_DRUNK[id]?.sick : CREW_DRUNK[id]?.drunk) ?? [] : [],
          crew ? TIPSY_LINES.filter(Boolean) : [],
          GUEST_DRUNK[id]?.drunk ?? [],
          sick && (staffTalk || role === 'security') ? [STAFF_WHERE.bathroom] : [],
          own(id, 'sympathy'),
        ],
        gesture: sick ? 'gasp' : 'laugh',
      };
    }
    case 'smoke':
      return { tiers: [own(id, 'smoke'), own(id, 'dunno')] };
    // --- the older kinds ---
    case 'insult':
      return { tiers: [lg('insult')], act: 'provoke' };
    case 'fight_talk':
      return { tiers: [own(id, 'fight'), lg('insult')], act: 'provoke' };
    case 'bye':
      return { tiers: [own(id, 'bye'), lg('bye'), show ? [show.bye.walkedOff] : []] };
    case 'flirt':
    case 'flirt_date':
      return { tiers: [lg('flirt')] };
    case 'joke_req':
      return { tiers: [own(id, 'joke'), own(id, 'dunno')], gesture: 'laugh' };
    case 'compliment':
    case 'compliment_person':
    case 'laugh':
    case 'tease':
    case 'thanks':
    case 'conference':
    case 'how_are_you':
    case 'ask_luck':
    case 'ask_name':
    case 'excuse':
    case 'security':
    case 'help':
      return {
        tiers: [
          (it.id === 'how_are_you' || it.id === 'ask_luck') && (show || id === 'nixie') ? [(show ?? NIXIE).how] : [],
          kind ? lg(kind) : [],
          it.id === 'how_are_you' ? own(id, 'how') : [],
          it.id === 'ask_name' ? [...own(id, 'name'), ...own(id, 'met').map(bareLine)] : [],
          it.id === 'tease' || it.id === 'laugh' ? own(id, 'ack') : [],
        ],
        act: it.id === 'excuse' ? 'makeWay' : it.id === 'security' || it.id === 'help' ? 'security' : undefined,
      };
  }
  return { tiers: [kind ? lg(kind) : [], own(id, 'ack')] };
}

const r0 = (t: TalkIn) => (t.rand ?? Math.random)();

/** Things you say that may get a sharp answer from anyone, whatever their mood (a comeback to an insult). */
const HOSTILE_INTENTS = new Set(['insult', 'fight_talk', 'security', 'help']);
/** Favours nobody does for someone they're fed up with. */
const FAVOURS = new Set<TalkAction>(['order', 'another', 'water', 'toast', 'selfie', 'highfive', 'dance', 'point']);

/** Their recorded lines that are unhappy anyway (comebacks, "watch it"): what a fed-up person says until their new lines are recorded. */
function unhappyRecorded(id: string): string[] {
  return [...(RUDE_COMEBACKS[id]?.map((l) => l.text) ?? []), ...(REACTIONS[id]?.pushed ?? [])];
}

/** What suits an intent they have no answer for: a question gets "no idea", bad news sympathy, good news "glad". */
const SAY_INSTEAD: Record<string, LineKey> = Object.fromEntries([
  ...['ask_name', 'ask_from', 'ask_staying', 'ask_job', 'ask_first_time', 'ask_alone', 'ask_story', 'ask_good_here', 'ask_time', 'ask_opinion', 'how_play', 'tips_advice', 'whats_hot', 'rigged', 'what_song', 'who_playing', 'when_nixie', 'menu', 'ask_person', 'ask_unknown', 'crew_plan', 'where', 'lost', 'need_bathroom', 'hungry', 'check_in', 'cash_chips', 'smoke', 'joke_req', 'request_song', 'another', 'order_drink', 'order_generic', 'lend_money'].map((k) => [k, 'dunno'] as const),
  ...['i_lost', 'tell_bad', 'sick', 'drunk', 'tell_tired', 'tell_bored'].map((k) => [k, 'sympathy'] as const),
  ...['i_won', 'tell_good', 'tell_birthday', 'tell_bachelor', 'tell_first_time', 'love_song', 'great_party', 'love_nixie', 'tell_from', 'tell_about_self', 'compliment', 'compliment_person'].map((k) => [k, 'glad'] as const),
]);

/** The bartender pours; anyone else points you to her (or brings it, a server). */
function drinks(it: IntentHit, t: TalkIn, role: TalkRole): { tiers: string[][]; act?: TalkAction; drink?: string; gesture?: NearGesture } {
  const id = t.id;
  if (role === 'bartender') {
    switch (it.id) {
      case 'order_drink':
        return { tiers: [[]], act: 'order', drink: it.slots.drink };
      case 'want_water':
        return { tiers: [[]], act: 'water', drink: 'Water' };
      case 'another':
        return t.mem.drink ? { tiers: [[]], act: 'another', drink: t.mem.drink } : { tiers: [own(id, 'another_what'), [BARTENDER_LINES.regularShort]] };
      case 'make_strong':
        return { tiers: [own(id, 'strong'), own(id, 'menu')] };
      case 'tab':
        return { tiers: [own(id, 'tab')] };
      default:
        return { tiers: [own(id, 'menu'), [BARTENDER_LINES.hello]] };
    }
  }
  if (it.id === 'want_water' && role === 'crew') return { tiers: [CREW_DRUNK[id]?.breather ?? [], own(id, 'ack')] };
  if (role === 'server') return { tiers: [own(id, 'order_elsewhere'), own(id, 'ack')] };
  // Not their job: the bar's that way.
  const toBar = where(id, role, 'bar').flat().filter(Boolean);
  return { tiers: [it.id === 'make_strong' || it.id === 'tab' ? own(id, 'ack') : [], toBar, own(id, 'dunno')], act: 'point', gesture: 'point' };
}

/**
 * Their response to what you said (`t.hit`), or to being talked to at all
 * (`t.addressed` with no confident intent: an acknowledgement). Null: not for
 * them (no intent, not addressed). Updates their memory of you.
 */
export function respond(t: TalkIn): TalkOut | null {
  const r = t.rand ?? Math.random;
  const role = roleOf(t.id);
  // (The little words, "yeah", "wait", only count when plainly said to them.)
  const it = t.hit && t.hit.conf >= CONFIDENT && (!t.hit.def.weak || t.addressed) ? t.hit : null;
  if (!it && !t.addressed) return null;
  const mem = t.mem;
  let tiers: string[][];
  let gesture: NearGesture;
  let act: TalkAction | undefined;
  let drink: string | undefined;
  let kind: NearKind | 'ack' = 'ack';
  if (it) {
    // Remember what you told them.
    if (it.slots.name && it.id === 'tell_name') mem.name = it.slots.name;
    if (it.slots.from && it.id === 'tell_from') mem.from = it.slots.from;
    const res = tiersFor(it, t, role);
    tiers = res.tiers;
    act = res.act;
    drink = res.drink;
    kind = it.def.kind ?? 'ack';
    gesture = res.gesture ?? it.def.gesture ?? (it.def.kind ? NEAR_GESTURE[it.def.kind] : 'nod');
    if (it.id === 'greet' || it.id === 'nice_to_meet' || it.id === 'tell_name') mem.greetedAt = t.now;
  } else {
    const words = t.hit?.words ?? t.heard.split(/\s+/).filter(Boolean).length;
    const res = ackTiers(t.id, role, words, !!t.party, r);
    tiers = t.answers?.length ? [t.answers, ...res.tiers] : res.tiers;
    gesture = res.gesture;
  }
  // A question: one they understood is answered (above); one they didn't gets "I don't know, maybe ask someone else".
  const question = it ? QUESTION_INTENTS.has(it.id) || (it.def.weak === true && isQuestion(t.heard)) : isQuestion(t.heard);
  if ((!it && question) || it?.id === 'ask_unknown') {
    tiers = [[...moodOwn(t.id, 'dunno'), ...own(t.id, 'dunno')], ...tiers];
    gesture = 'nod';
  } else if (question && it && SAY_INSTEAD[it.id] === 'dunno') tiers = [...tiers, moodOwn(t.id, 'dunno')];
  // Their mood (mood.ts): what they'll say, and whether they'll do you any favours.
  const band = t.mood === undefined ? undefined : moodBand(t.mood);
  const hostile = !!it && HOSTILE_INTENTS.has(it.id);
  let turnAway = false;
  if (band === 'unhappy') {
    // Fed up: "Get away from me." (a question: "Ask someone else."), then any unhappy line they have recorded.
    tiers = [question ? moodOwn(t.id, 'dunno_cold') : [], moodOwn(t.id, 'unhappy'), hostile ? legacy(t.id, 'insult') : [], ...tiers, unhappyRecorded(t.id)];
    if (act && FAVOURS.has(act)) {
      act = undefined;
      drink = undefined;
    }
    gesture = 'frown';
    turnAway = act !== 'makeWay';
  } else if (band === 'happy' && it && (it.id === 'greet' || it.id === 'how_are_you' || it.id === 'nice_to_meet' || it.id === 'compliment_person') && r() < 0.5) {
    // Glad to see you.
    tiers = [moodOwn(t.id, 'happy'), ...tiers];
    if (gesture === 'nod') gesture = 'wave';
  }
  const toneFits = (l: string) => band === undefined || (band === 'unhappy' ? toneOk('unhappy', l) : hostile ? toneOf(l) !== 'happy' : toneOk(band, l));
  // The drink they're pouring is remembered (for "another one").
  if ((act === 'order' || act === 'another') && drink) mem.drink = drink;
  // (Nothing about the games at the party.)
  const ok = (l: string) => !!l && (!t.party || !GAMBLING.test(l)) && (t.usable?.(l) ?? true) && toneFits(l);
  const prefer = band === 'happy' ? (l: string) => toneOf(l) === 'happy' : undefined;
  let line = choose(tiers.map((x) => x.filter(ok)), t, it?.id === 'repeat', r, prefer);
  // Never silent when you're talking to them: if nothing fit, something that suits it (a question: "no idea";
  // bad news: sympathy; good news: "glad to hear it"), else an acknowledgement.
  if (!line && t.addressed && !act && band !== 'unhappy') {
    const words = t.hit?.words ?? t.heard.split(/\s+/).filter(Boolean).length;
    const cat = it ? SAY_INSTEAD[it.id] : undefined;
    const suits = cat ? [own(t.id, cat), cat === 'sympathy' && role === 'crew' ? CREW_LINES.loss : cat === 'glad' && role === 'crew' ? CREW_LINES.win : []] : [];
    // (Bad news with nothing kind left to say: a nod, not a cheerful "totally!".)
    const acks = cat === 'sympathy' ? [] : ackTiers(t.id, role, words, !!t.party, r).tiers;
    line = choose([...suits, ...acks].map((x) => x.filter(ok)), t, false, r);
  }
  const filled = line ? fill(line, mem) : null;
  const bare = line ? bareLine(line) : null;
  const take = bare && t.has(bare) ? bare : null;
  if (filled) {
    mem.lastLine = line!;
    mem.lastAt = t.now;
    mem.recent = [...mem.recent.filter((l) => l !== line), line!].slice(-RECENT);
  }
  mem.talks++;
  return { intent: it?.id ?? null, kind, line: take ?? filled, take, gesture, ...(question ? { question } : {}), ...(band ? { band } : {}), ...(line ? { tone: toneOf(line) } : {}), ...(turnAway ? { turnAway } : {}), ...(act ? { act } : {}), ...(it?.slots.place ? { place: it.slots.place } : {}), ...(drink ? { drink } : act === 'order' && it?.slots.drink ? { drink: it.slots.drink } : {}) };
}

/** `{name}` filled in (or the line without it, when they don't know it). */
export function fill(line: string, mem: TalkMem): string {
  return mem.name ? line.replace(/\{name\}/g, mem.name) : bareLine(line);
}

/**
 * The line from the best tier that has one: recorded lines first, then new
 * ones (a caption until recorded), never one of their last few lines (unless
 * `again`: "what?"), and never the very last one when there's any other.
 */
function choose(tiers: string[][], t: TalkIn, again: boolean, r: () => number, prefer?: (l: string) => boolean): string | null {
  const mem = t.mem;
  if (again && tiers[0]?.length) return tiers[0][0];
  let fallback: string | null = null;
  for (const tier of tiers) {
    let list = [...new Set(tier.filter(Boolean))];
    // (Happy: their happy lines in a tier first, when it has a recorded one.)
    if (prefer) {
      const best = list.filter((l) => prefer(l) && t.has(bareLine(l)) && !mem.recent.includes(l));
      if (best.length) list = best;
    }
    if (!list.length) continue;
    const fresh = list.filter((l) => !mem.recent.includes(l));
    const rec = fresh.filter((l) => t.has(bareLine(l)));
    if (rec.length) return (t.fit && byFit(rec, t.fit, r)) || pick(rec, r);
    if (fresh.length) return pick(fresh, r);
    // Only lines they've said lately: one that isn't the very last, if this tier has one.
    fallback ??= list.find((l) => l !== mem.lastLine) ?? null;
  }
  return fallback;
}

/**
 * The line that best answers what was heard (meaning.ts), now and then one
 * close behind it; null (a random pick) when it can't tell for every line.
 */
function byFit(lines: string[], fit: (l: string) => number | undefined, r: () => number): string | null {
  const scored: { line: string; score: number }[] = [];
  for (const line of lines) {
    const score = fit(line);
    if (score === undefined) return null;
    scored.push({ line, score });
  }
  return pickRanked(scored.sort((a, b) => b.score - a.score), r)?.line ?? null;
}

const WHERE_TEXT = new Set(Object.values(STAFF_WHERE));
/**
 * May this line be shown as a caption before it's recorded in their voice? The
 * new talk lines, and staff directions (better a caption giving the way than
 * nothing: security and the front desk have no takes of them).
 */
export function captionOk(l: string): boolean {
  return isTalkLine(l) || WHERE_TEXT.has(l);
}
