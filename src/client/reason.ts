/**
 * Reasoning about what was said, so people answer what you asked (talk.ts
 * `respond` uses it). Pure logic over the line pools, offline and cheap (a
 * few regexes per line, cached; well under a millisecond a turn).
 *
 * Three things:
 *
 * 1. Topics. Every line (and what you said) is tagged with what it's about:
 *    a game (craps, roulette, blackjack, poker, the slots, bowling, the
 *    arcade), the night's business (drinks and luck, the key card and the
 *    lifts, the suite and the bag, Nixie and the pool, the implosion at first
 *    light, the goal list), a place (the bar, the terrace, the food...), or the
 *    simulation (the Easter eggs). `topicsOf` is the tagger; tags are metadata
 *    on lines already recorded, not new audio.
 *
 * 2. Choosing a line that fits. Within the lines talk.ts offers for an intent,
 *    one about another game or another subject than what you asked is dropped
 *    (blackjack rules aren't an answer about craps), Easter eggs only answer
 *    talk of the simulation, a tip about drinks and luck isn't said in answer
 *    to a hello, and when their stock answer isn't about what you asked but
 *    they have a recorded line that is (Kayla's "they gave me a key card at the
 *    front desk"), that line answers (`knowledge`). Lines said lately are
 *    avoided (`TalkMem.said`).
 *
 * 3. The conversation so far (`reinterpret`): your answer to their question
 *    ("How many drinks have you had?" "Three."; "What can I get you?" "Nothing,
 *    thanks."; "Did you get the key card yet?" "No."), and follow-ups about the
 *    last thing talked about ("why?", "where is it?", "how much?", "what about
 *    roulette?", "tell me more", "how do I play it?"). And what they know of
 *    your night (`TalkWorld`: the goals still left): your crew's "what's next?"
 *    is the next goal on the list, in their own recorded nudge for it.
 */

import { INTENTS, type IntentDef, type IntentHit, type TalkPlace } from './intents';
import { GOALS } from './lastnight/story';
import { EGGS } from './morelines';
import { NEAR_LINES } from './nearlines';
import { DESK_LINES, type DeskSpeaker } from './frontdesklines';
import { CREW_LINES } from './speech';
import { talkPool } from './talkpool';
import { TALK_LINES } from './talklines';

// ---------------------------------------------------------------------------
// Topics
// ---------------------------------------------------------------------------

export type Topic =
  | 'craps'
  | 'roulette'
  | 'blackjack'
  | 'poker'
  | 'slots'
  | 'bowling'
  | 'arcade'
  | 'luck'
  | 'drinks'
  | 'keycard'
  | 'elevator'
  | 'suite'
  | 'bag'
  | 'nixie'
  | 'pool'
  | 'implosion'
  | 'goals'
  | 'sim'
  | 'controls'
  | 'fight'
  | 'terrace'
  | 'food'
  | 'shop'
  | 'piano'
  | 'bathroom'
  | 'cashier'
  | 'bar'
  | 'lobby'
  | 'money'
  | 'time';

/** What a line (or what you said) is about. Sound-alikes the recognizer hands over count too ("crabs", "rule it", "nicky"). */
const TOPIC_RE: [Topic, RegExp][] = [
  ['craps', /\bcraps|\bcrabs\b|\bdice\b|stickman|pass line|hard (eight|ten|six|four)|yo eleven|come out|\bfield\b|shooter/],
  ['roulette', /roulette|\brule it\b|\bwheel\b|croupier|double zero|red or black|outside bets|single number|thirty-five to one/],
  ['blackjack', /blackjack|black jack|twenty-?one|seventeens?\b|insurance|split|hit on|hit or stand|\bstand on|cut card|\bshoe\b|dealer stands/],
  ['poker', /poker|hold'?em|holdem|blinds|\bfold|bluff|showdown|\bpot\b|knock twice|cup your cards|\bpeek\b|the button/],
  ['slots', /\bslots?\b|slot machines?|porkbelly|piggy|\bpigs?\b|quarters/],
  ['bowling', /bowl|\blanes\b|\bstrike\b|\bspare\b|\bpins?\b|league/],
  ['arcade', /arcade|\bclaw\b|high.?scores?|skee|air hockey|initials/],
  ['luck', /(?<!good )\bluck\b|\blucky|luckier|re-?roll|second (chance|look|card)|ten percent|fifty percent|plus (forty|fifty)/],
  ['drinks', /\bdrinks?\b|drinking|\bdrunk|tipsy|wobbly|swaying|cocktails?|\bbeers?\b|\bshots?\b|spritz|negroni|martini|whiskey|bourbon|champagne|\bpour|sixth|\bsix\b|\bfive\b.*\b(drinks?|luck)|\bwater\b|sober|cut (you|me) off/],
  ['keycard', /key ?card|\bkeys?\b|check(ed)? in|front desk|\bdesk\b|reception/],
  ['elevator', /elevators?|\blifts?\b|\bfloors?\b|upstairs/],
  ['suite', /\bsuite\b|\b3201\b|floor 32|thirty-two|top floor|\bmy room\b|\byour room\b|view from the suite/],
  ['bag', /\bbags?\b|luggage|suitcase/],
  ['nixie', /nixie|\bnicky\b|\bnikki\b|\bnixi\b|the show|her set|\bstage\b|concert|chasing dawn|setlist|\bsings?\b|\bsong\b/],
  ['pool', /\bpool\b|pool deck|pool party/],
  ['implosion', /implo|demoli|first light|blow(ing)? (it|this|the|her)?\s?(place )?up|tear(ing)? (it|this|her|the place)?\s?(place )?down|bring(ing)? (her|it|the building|this place) down|knock(ing)? it down|last night of|the last night|\bclosing\b|wrecking|the building|rest her|old girl|she had a good run|may she fall/],
  ['goals', /\blist\b|\bgoals?\b|missions?|to-?do|checklist|keepsakes?|what'?s next|still have to/],
  ['sim', /simulat|\bnpcs?\b|render|headset|joystick|low poly|exist|all a dream|credits roll|the player|matrix|controll|steering|is (this|any of this) real|are you real|video game|\bai\b|robot|uncanny|break room|seventy-four for as long/],
  ['controls', /\bvr\b|pinch|point at the felt|table pointer|palm/],
  ['fight', /\bfight|punch|uppercut|knock ?out|swing|start (something|trouble)/],
  ['terrace', /terrace|fountains?/],
  ['food', /\bfood\b|pizza|burger|noodles?|gelato|\beat\b|hungry|kitchens?|\bslice\b|\bbite\b|promenade/],
  ['shop', /boutique|lago luxe|\bshop\b|fedora|shades|\bhats?\b|sunglasses/],
  ['piano', /piano/],
  ['bathroom', /bathroom|restroom|toilet|ladies'|\bgents\b|\bpee\b/],
  ['cashier', /cashier|\bcage\b|cash(ing)? out/],
  ['bar', /\bbar\b|bar lago|bartender|\bgia\b/],
  ['lobby', /lobby|entrance|\bexit\b|revolving|way out/],
  ['money', /money|\bcash\b|\bchips?\b|dollars|\$|bucks|\bbroke\b|\bpays?\b|\btab\b|\bfree\b|\bcost|price|\bowe\b|on the house|three hundred|odds/],
  ['time', /\btime\b|clocks?|o'?clock|midnight|how late|tonight|later|\bsoon\b|minute/],
];

/** A topic's family: topics in one family are about the same thing (a line about the lifts answers the key card, partly). */
const FAMILY: Record<Topic, string> = {
  craps: 'craps', roulette: 'roulette', blackjack: 'blackjack', poker: 'poker', slots: 'slots', bowling: 'bowling', arcade: 'arcade',
  luck: 'luck', drinks: 'luck', keycard: 'lodging', elevator: 'lodging', suite: 'lodging', bag: 'lodging', nixie: 'show', pool: 'show',
  implosion: 'implosion', goals: 'goals', sim: 'sim', controls: 'controls', fight: 'fight', terrace: 'terrace', food: 'food', shop: 'shop',
  piano: 'piano', bathroom: 'bathroom', cashier: 'money', bar: 'bar', lobby: 'lobby', money: 'money', time: 'time',
};
/** Families that are a subject of their own: a line about another one doesn't answer a question about this one. */
const SPECIFIC = new Set(['craps', 'roulette', 'blackjack', 'poker', 'slots', 'bowling', 'arcade', 'lodging', 'show', 'implosion', 'goals', 'sim', 'controls', 'fight', 'terrace', 'food', 'shop', 'piano', 'bathroom', 'luck']);
/** Subjects that go with anything (a word about drinks and luck; "what's next?" is about whatever's next). */
const LOOSE = new Set(['luck', 'goals']);
/** Things that read as a tip about how the night works when nobody asked. */
const TIPPY = new Set(['luck', 'lodging', 'controls', 'goals', 'implosion', 'craps', 'roulette', 'blackjack', 'poker', 'slots']);

const topicCache = new Map<string, Set<Topic>>();
/** What a line, or what you said, is about. */
export function topicsOf(text: string): Set<Topic> {
  let s = topicCache.get(text);
  if (s) return s;
  s = new Set();
  const t = text.toLowerCase().replace(/[’]/g, "'");
  for (const [k, re] of TOPIC_RE) if (re.test(t)) s.add(k);
  if (EGGS.has(text)) s.add('sim');
  if (topicCache.size > 5000) topicCache.clear();
  topicCache.set(text, s);
  return s;
}

/** The keys whose lines are about the dealer's own game, whatever their words say ("Bet on a number" is roulette). */
const GAME_KEYS = ['how_play', 'tips', 'whats_hot', 'rigged'] as const;
const forCache = new Map<string, Set<Topic>>();
/**
 * A line's topics as this speaker says it: its words', plus the metadata of
 * where it sits (a dealer's how-to, tips and "is it rigged?" are about their
 * own game).
 */
export function topicsFor(id: string, line: string): Set<Topic> {
  const game = ROLE_GAME[id];
  if (!game) return topicsOf(line);
  const key = id + '|' + line;
  let s = forCache.get(key);
  if (!s) {
    s = topicsOf(line);
    const own = TALK_LINES[id];
    if (own && GAME_KEYS.some((k) => own[k]?.includes(line))) s = new Set([...s, game]);
    forCache.set(key, s);
  }
  return s;
}

const families = (s: Iterable<Topic>) => new Set([...s].map((t) => FAMILY[t]));

/** How well a line's topics answer what's wanted: 2 for each topic it shares, 1 for each family. */
export function overlap(line: Set<Topic>, want: Set<Topic>): number {
  let n = 0;
  const lf = families(line);
  for (const w of want) n += line.has(w) ? 2 : lf.has(FAMILY[w]) ? 1 : 0;
  return n;
}

/** About something else entirely: both have a subject of their own, and none is the same. */
export function conflicts(line: Set<Topic>, want: Set<Topic>): boolean {
  const wf = [...families(want)].filter((f) => SPECIFIC.has(f) && !LOOSE.has(f));
  if (!wf.length) return false;
  // (Drinks and luck go with anything: a word about them is never about something else.)
  const lf = [...families(line)].filter((f) => SPECIFIC.has(f) && !LOOSE.has(f));
  if (!lf.length) return false;
  return !lf.some((f) => wf.includes(f));
}

/** Does what's wanted have a subject (more than drinks, money or the time)? */
export const specific = (want: Set<Topic>) => [...families(want)].some((f) => SPECIFIC.has(f));

// ---------------------------------------------------------------------------
// What was asked about
// ---------------------------------------------------------------------------

const PLACE_TOPIC: Partial<Record<TalkPlace, Topic>> = {
  craps: 'craps', roulette: 'roulette', blackjack: 'blackjack', poker: 'poker', slots: 'slots', bowling: 'bowling', arcade: 'arcade',
  desk: 'keycard', elevator: 'elevator', room: 'suite', pool: 'pool', stage: 'nixie', terrace: 'terrace', food: 'food', promenade: 'food',
  shop: 'shop', bathroom: 'bathroom', cashier: 'cashier', bar: 'bar', lobby: 'lobby', exit: 'lobby',
};
const TOPIC_PLACE: Partial<Record<Topic, TalkPlace>> = {
  craps: 'craps', roulette: 'roulette', blackjack: 'blackjack', poker: 'poker', slots: 'slots', bowling: 'bowling', arcade: 'arcade',
  keycard: 'desk', elevator: 'elevator', suite: 'room', bag: 'room', pool: 'pool', nixie: 'pool', terrace: 'terrace', food: 'food',
  shop: 'shop', bathroom: 'bathroom', cashier: 'cashier', bar: 'bar', lobby: 'lobby', piano: 'bar',
};

/** What each intent is about, whatever the words. */
const INTENT_TOPICS: Record<string, Topic[]> = {
  ask_luck_drinks: ['luck', 'drinks'],
  ask_implosion: ['implosion'],
  ask_keycard: ['keycard'],
  ask_bag: ['bag', 'suite'],
  ask_sim: ['sim'],
  when_nixie: ['nixie'],
  who_playing: ['nixie'],
  love_nixie: ['nixie'],
  what_song: ['nixie'],
  request_song: ['nixie'],
  crew_plan: ['goals'],
  check_in: ['keycard'],
  need_bathroom: ['bathroom'],
  hungry: ['food'],
  cash_chips: ['cashier'],
  menu: ['drinks'],
  make_strong: ['drinks'],
  drunk: ['drinks'],
  sick: ['drinks'],
  want_water: ['drinks'],
  smoke: ['pool'],
};

/** The game each dealer deals (their "how do I play?" is about it). */
const ROLE_GAME: Record<string, Topic> = { dealer: 'blackjack', croupier: 'roulette', stickman: 'craps' };
/** Intents about a game: with none named, it's the one in front of you (the dealer's), or the one just talked about. */
export const GAME_INTENTS = new Set(['how_play', 'tips_advice', 'rigged', 'whats_hot']);
/** Questions whose answer is information (their lines' topics matter, and a recorded line about it beats a stock answer). */
export const INFO_INTENTS = new Set([
  'how_play', 'tips_advice', 'whats_hot', 'rigged', 'ask_good_here', 'ask_unknown', 'crew_plan', 'when_nixie', 'who_playing', 'ask_luck_drinks', 'ask_implosion',
  'ask_keycard', 'ask_bag', 'ask_sim', 'why', 'tell_more', 'explain', 'how_much', 'where', 'lost', 'check_in', 'menu', 'smoke', 'follow_where', 'what_about',
  'cash_chips', 'hungry', 'need_bathroom',
]);
/** Intents whose first answer is the way to the place asked for. */
const WAY_INTENTS = new Set(['where', 'lost', 'need_bathroom', 'hungry', 'cash_chips', 'follow_where']);
/** Intents an Easter egg may answer (idle talk), besides talk of the simulation. */
const EGG_OK = new Set(['ask_story', 'ask_opinion', 'what_doing', 'tell_about_self', 'ask_unknown', 'ask_sim', 'ask_alone']);

/** What you asked about: the words, the slots and the intent (and, for a game question with no game, the dealer's own game). */
export function wantOf(heard: string, it: IntentHit | null, speaker: string, strict = false): Set<Topic> {
  const want = new Set<Topic>(topicsOf(heard));
  // (Your own words aren't a test of the simulation: "do you know the time" isn't "exist".)
  if (it && it.id !== 'ask_sim') want.delete('sim');
  if (it) {
    const pt = it.slots.place ? PLACE_TOPIC[it.slots.place] : undefined;
    if (pt) want.add(pt);
    const gt = it.slots.game as Topic | undefined;
    if (gt && FAMILY[gt]) want.add(gt);
    if (it.slots.drink) want.add('drinks');
    if (it.slots.person === 'nixie') want.add('nixie');
    if (!strict) for (const t of INTENT_TOPICS[it.id] ?? []) want.add(t);
    if (!strict && GAME_INTENTS.has(it.id) && ![...want].some((t) => ROLE_GAME_SET.has(t)) && ROLE_GAME[speaker]) want.add(ROLE_GAME[speaker]);
  }
  // "Time" alone is only what you asked when you asked it.
  if (it && it.id !== 'ask_time' && it.id !== 'when_nixie') want.delete('time');
  return want;
}
const ROLE_GAME_SET = new Set<Topic>(['craps', 'roulette', 'blackjack', 'poker', 'slots', 'bowling', 'arcade']);

// ---------------------------------------------------------------------------
// What they know (their recorded lines that say something)
// ---------------------------------------------------------------------------

const poolCache = new Map<string, string[]>();
/** Everything someone might say that tells you something: their answers and quips (talkpool.ts), the crew's chatter and goal nudges. */
export function knowledgePool(id: string, party = false): string[] {
  const key = id + (party ? ':p' : '');
  const hit = poolCache.get(key);
  if (hit) return hit;
  const out = [...talkPool(id, party)];
  if (id.startsWith('crew_')) {
    out.push(...CREW_LINES.idle, ...CREW_LINES.arrive, ...CREW_LINES.loss.filter((l) => topicsOf(l).size), ...CREW_LINES.win.filter((l) => topicsOf(l).size));
    for (const g of GOALS) if ('crew_' + g.crew.toLowerCase() === id && g.hint) out.push(g.hint);
  }
  // Their proximity answers that tell you something (a gambler's tip, a word about the party, "where's...").
  const near = NEAR_LINES[id];
  if (near) for (const k of ['gamble', 'party', 'where', 'how', 'help'] as const) out.push(...(near[k] ?? []).filter((l) => topicsOf(l).size));
  const desk = DESK_LINES[id as DeskSpeaker];
  if (desk) out.push(...desk.again, ...desk.checkin);
  const res = [...new Set(out.filter(Boolean))];
  poolCache.set(key, res);
  return res;
}

/** Words that give the way somewhere. */
const WAY = /\b(past|through|floor|floors|up on|downstairs|upstairs|by the|next to|east|west|far end|take the|elevators?|lifts?|lobby|to your (left|right)|on the (left|right)|behind you|just there|right there)\b/i;
/** What a kind of question looks for in an answer (a little extra weight). */
const CUE: Record<string, RegExp> = {
  where: WAY,
  follow_where: WAY,
  how_play: /\b(bet|win|wins|pays|stand|hit|call|toss|place|roll|knock|cup|fold|number|colou?r|line)\b/i,
  when_nixie: /\b(soon|later|minute|tonight|after|when)\b/i,
  how_much: /\b(free|pays?|tab|house|percent|dollars?|thirty-five|three to two|double|triple|minimum)\b/i,
  ask_luck_drinks: /\b(percent|five|six|sick|up to|cut|wears off|free)\b/i,
  ask_implosion: /\b(first light|blow|down|demoli|implo)\b/i,
};

const STOP = new Set('about after again also because been being could does doing done from have here just know like make more much only over should some still than that their them then there these they thing this those very want were what when where which while will with would your yours really tell okay right yeah please'.split(' '));
const stemOf = (w: string) => w.replace(/(ings?|ed|es|s)$/, '');
const wordCache = new Map<string, Set<string>>();
/** A line's content words (stemmed), for a little extra weight when it uses your words. */
function contentWords(text: string): Set<string> {
  let s = wordCache.get(text);
  if (!s) {
    s = new Set(
      text
        .toLowerCase()
        .replace(/\[[^\]]*\]/g, ' ')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !STOP.has(w))
        .map(stemOf),
    );
    if (wordCache.size > 5000) wordCache.clear();
    wordCache.set(text, s);
  }
  return s;
}

/** "How many?", "too many?", "how much?": an answer with a number in it. */
const COUNT_Q = /\b(how many|too many|how much|what does .* pay|odds|limit)\b/;
const COUNT_A = /\b(one|two|three|four|five|six|sixth|seven|ten|eleven|twelve|seventeen|twenty|thirty|percent|up to|double|triple)\b/i;

/**
 * Their recorded lines about what's wanted, best first: the ones that share
 * the most with it (and fit the kind of question), none about something else,
 * no Easter egg unless it's simulation talk, none of `skip`.
 */
export function knowledge(id: string, want: Set<Topic>, o: { party?: boolean; ok?: (l: string) => boolean; skip?: readonly string[]; cue?: string; min?: number; heard?: string } = {}): string[] {
  if (!want.size) return [];
  const sim = want.has('sim');
  const cue = o.cue ? CUE[o.cue] : undefined;
  const words = o.heard ? contentWords(o.heard) : null;
  const count = !!o.heard && COUNT_Q.test(o.heard.toLowerCase());
  let best = 0;
  let out: string[] = [];
  for (const l of knowledgePool(id, o.party)) {
    if (o.skip?.includes(l) || (o.ok && !o.ok(l))) continue;
    const lt = topicsFor(id, l);
    if (EGGS.has(l) && !sim) continue;
    if (sim && !lt.has('sim')) continue;
    if (conflicts(lt, want)) continue;
    let s = overlap(lt, want);
    // (At least one thing it's about must be what was asked, not just something like it.)
    if (s < (o.min ?? 2) || ![...want].some((w) => lt.has(w))) continue;
    if (cue?.test(l)) s += 1;
    if (count && COUNT_A.test(l)) s += 2;
    // (A question back isn't much of an answer.)
    if (/\?\s*$/.test(l)) s -= 1;
    if (words?.size) {
      let n = 0;
      for (const w of contentWords(l)) if (words.has(w)) n++;
      s += Math.min(2, n);
    }
    if (s > best) (best = s), (out = [l]);
    else if (s === best) out.push(l);
  }
  return out;
}

/**
 * How well a line fits as the answer, for choosing within a tier: what it
 * shares with what was asked; a tip about how the night works said to a
 * hello is pushed down, an Easter egg further unless it's simulation talk.
 */
export function rankLine(l: string, want: Set<Topic>, info: boolean, topics: (l: string) => Set<Topic> = topicsOf): number {
  const lt = topics(l);
  let s = overlap(lt, want) * 2;
  if (EGGS.has(l) && !want.has('sim')) s -= 3;
  if (!info) for (const f of families(lt)) if (TIPPY.has(f) && ![...want].some((w) => FAMILY[w] === f)) s -= 2;
  return s;
}

/**
 * Their tiers, sharpened for what was asked: lines about something else and
 * Easter eggs (unless asked for) are dropped; and when the best tier has no
 * line about it but they know one, that line comes first.
 */
export function sharpen(tiers: string[][], want: Set<Topic>, o: { info: boolean; known: () => string[]; intent: string | null; asked?: Set<Topic>; topics?: (l: string) => Set<Topic> }): string[][] {
  const topics = o.topics ?? topicsOf;
  // (The way to a place is made for that place: "Past the slots, on the left" is the bathroom, landmarks and all.)
  const trust = o.intent !== null && WAY_INTENTS.has(o.intent);
  const sim = want.has('sim');
  const spec = specific(want);
  const eggs = sim || (o.intent ? EGG_OK.has(o.intent) && !spec : !o.info);
  const out = tiers.map((tier, i) => tier.filter((l) => (eggs || !EGGS.has(l)) && !(spec && !(trust && i === 0) && conflicts(topics(l), want))));
  // (What you asked about in so many words: not just the dealer's own game, or what the intent is about anyway.)
  const asked = o.asked ?? want;
  if (!o.info || !specific(asked)) return out;
  const first = out.find((t) => t.length);
  if (first && first.some((l) => overlap(topics(l), asked) > 0)) return out;
  const known = o.known();
  return known.length ? [known, ...out] : out;
}

// ---------------------------------------------------------------------------
// The conversation so far
// ---------------------------------------------------------------------------

/** Follow-ups and answers count this long after their last line (s). */
export const FOLLOW_WITHIN = 45;

/** What they remember of the last exchange (talk.ts TalkMem carries it). */
export interface ReasonMem {
  lastLine?: string;
  lastAt: number;
  /** The topics of the last exchange (what you asked and what they said). */
  topics?: Topic[];
  /** The intent they last answered. */
  lastIntent?: string;
  /** How often they've said each line to you. */
  said?: Record<string, number>;
}

/** What they know of your night (dialogue.ts asks main.ts). */
export interface TalkWorld {
  /** Goal ids not done yet, in the list's order (lastnight/story.ts GOALS). */
  left?: string[];
}

/** An intent of reason.ts's own (an answer to their question, an explanation). */
const OWN: Record<string, IntentDef> = {
  decline: { id: 'decline', say: '', gesture: 'nod' },
  tell_drinks: { id: 'tell_drinks', say: '', gesture: 'laugh' },
  explain: { id: 'explain', say: '', gesture: 'nod' },
};

/** A sure hit for an intent id (or one of reason.ts's own), with these slots. */
export function hitOf(id: string, from: IntentHit | null, slots: IntentHit['slots'] = from?.slots ?? {}): IntentHit | null {
  const def = OWN[id] ?? INTENTS.find((d) => d.id === id);
  if (!def) return null;
  return { id, def, conf: 1, slots, text: from?.text ?? '', words: from?.words ?? 1 };
}

/** What kind of question their last line asked, if it did. */
export function askedOf(line: string | undefined): 'drink' | 'count' | 'keycard' | 'yesno' | null {
  if (!line || !/\?/.test(line)) return null;
  const l = line.toLowerCase();
  if (/how many drinks/.test(l)) return 'count';
  if (/key card/.test(l)) return 'keycard';
  if (/what can i get you|what are we having|get you something|the usual|what sounds good|what'?ll it be|drink/.test(l)) return 'drink';
  return 'yesno';
}

const COUNT_WORDS: Record<string, number> = { none: 0, zero: 0, nothing: 0, 'not one': 0, 'a couple': 2, couple: 2, 'a few': 3, few: 3, 'too many': 8, lots: 8, 'a lot': 8, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20 };
/** A number of drinks in what you said ("three", "like ten", "none", "a couple"). */
export function countIn(heard: string, it: IntentHit | null): number | null {
  if (typeof it?.slots.number === 'number') return it.slots.number;
  const t = ` ${heard.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')} `;
  const d = t.match(/\b(\d+)\b/);
  if (d) return Number(d[1]);
  for (const [w, n] of Object.entries(COUNT_WORDS)) if (t.includes(` ${w} `)) return n;
  if (/\b(no|nope|nah)\b/.test(t)) return 0;
  return null;
}

/** Intents that take a place or a game: "what about roulette?" asks the same of another one. */
const SLOTTED = new Set(['how_play', 'tips_advice', 'whats_hot', 'rigged', 'where', 'lost', 'follow_where']);

/**
 * What you meant, given what was just said: your answer to their question,
 * a follow-up about the last thing talked about. Returns the hit to answer
 * (maybe one of reason.ts's own: 'decline', 'tell_drinks', 'explain') and the
 * topics carried over.
 */
export function reinterpret(hit: IntentHit | null, heard: string, mem: ReasonMem, now: number, role: string): { hit: IntentHit | null; carried: Topic[] } {
  const fresh = now - mem.lastAt < FOLLOW_WITHIN;
  // (What was talked about: remembered, or what their last line was about when it came from elsewhere: a conversation.)
  const last = fresh ? mem.topics ?? (mem.lastLine ? [...topicsOf(mem.lastLine)].filter((x) => x !== 'sim' && x !== 'time') : []) : [];
  const id = hit?.id ?? null;
  // Their question, answered.
  const asked = fresh ? askedOf(mem.lastLine) : null;
  if (asked === 'count') {
    const n = countIn(heard, hit);
    if (n !== null && (!hit || ['tell_number', 'i_won', 'i_lost', 'agree', 'disagree', 'craps_bet', 'drunk', 'tell_good'].includes(hit.id) || hit.def.weak)) {
      return { hit: hitOf('tell_drinks', hit, { ...hit?.slots, number: n }), carried: ['drinks', 'luck'] };
    }
  }
  const say = heard.toLowerCase();
  if (asked === 'drink' && role === 'bartender') {
    // "The usual", "same again": your last one. "Something new", "surprise me": what she'd suggest.
    if (/\b(usual|same again|the same|another)\b/.test(say) && id !== 'order_drink') return { hit: hitOf('another', hit), carried: ['drinks'] };
    if (!hit && /\b(new|something|whatever|surprise|recommend|anything)\b/.test(say)) return { hit: hitOf('menu', hit), carried: ['drinks'] };
    if (id === 'agree' || id === 'tell_number') return { hit: hitOf('menu', hit), carried: ['drinks'] };
    if (id === 'disagree' || id === 'thanks' || id === 'tell_good' || id === 'tell_bored') return { hit: hitOf('decline', hit), carried: [] };
  }
  if (asked === 'keycard' || asked === 'yesno') {
    const no = id === 'disagree' || (!/\b(yes|yeah|yep|yup|sure|already|got it|i did)\b/.test(say) && /\b(no|nope|nah|not yet|haven'?t|havent|didn'?t|didnt|not really)\b/.test(say));
    const yes = !no && (id === 'agree' || /\b(yes|yeah|yep|yup|sure|already|got it|i did|of course)\b/.test(say));
    if (asked === 'keycard' && no) return { hit: hitOf('ask_keycard', hit), carried: ['keycard'] };
    if (asked === 'keycard' && yes) return { hit: hitOf('tell_good', hit), carried: [] };
    if (no && (!hit || hit.def.weak)) return { hit: hitOf('disagree', hit), carried: [] };
    if (yes && (!hit || hit.def.weak)) return { hit: hitOf('agree', hit), carried: [] };
  }
  // "Which floor is bowling?": the way there (the suite's floor is your own room's).
  if (id === 'ask_bag' && hit!.slots.place && hit!.slots.place !== 'room') return { hit: hitOf('where', hit), carried: [] };
  // "What's the goal of this game?" to a dealer: how it's played (the goal list is your crew's).
  if (id === 'crew_plan' && role !== 'crew' && /\b(game|table|play)\b/.test(say)) return { hit: hitOf('how_play', hit), carried: [] };
  // A number out of nowhere: an easy nod.
  if (id === 'tell_number') return { hit: hitOf('agree', hit), carried: [] };
  // Follow-ups about the last thing talked about.
  if (id === 'why' || id === 'tell_more') return { hit: last.length ? hitOf('explain', hit) : hitOf('ask_unknown', hit), carried: last };
  if (id === 'how_much') return { hit: hit, carried: /much|cost|pay|price|odds|expensive/.test(heard) ? [...last, 'money'] : last };
  // A bare "where?" right after something was talked about: where that is.
  if (!hit && fresh && /^\s*where\s*\??\s*$/.test(say)) return reinterpret(hitOf('follow_where', null), heard, mem, now, role);
  if (id === 'follow_where' || ((id === 'where' || id === 'lost') && !hit!.slots.place)) {
    const t = last.find((x) => TOPIC_PLACE[x]);
    if (t) return { hit: hitOf('where', hit, { ...hit!.slots, place: TOPIC_PLACE[t] }), carried: last };
    return { hit: id === 'follow_where' ? hitOf('where', hit) : hit, carried: last };
  }
  if (id === 'what_about') {
    const again = mem.lastIntent && SLOTTED.has(mem.lastIntent) ? mem.lastIntent : null;
    const game = hit!.slots.game ?? (hit!.slots.place && ROLE_GAME_SET.has(hit!.slots.place as Topic) ? hit!.slots.place : undefined);
    const slots = { ...hit!.slots, ...(game ? { game } : {}) };
    return { hit: hitOf(again ?? (game && !hit!.slots.place ? 'how_play' : 'where'), hit, slots), carried: [] };
  }
  // "How do I play it?": the game just talked about.
  if (hit && GAME_INTENTS.has(hit.id) && !hit.slots.game) {
    const g = last.find((x) => ROLE_GAME_SET.has(x));
    if (g) return { hit: hitOf(hit.id, hit, { ...hit.slots, game: g }), carried: [g] };
  }
  // "Where can I get a drink?": the bar.
  if (hit && (hit.id === 'where' || hit.id === 'hungry') && !hit.slots.place && /\bdrinks?\b|\bbeer|cocktail/.test(heard) && !/food|eat|hungry/.test(heard)) {
    return { hit: hitOf('where', hit, { ...hit.slots, place: 'bar' }), carried: ['bar'] };
  }
  return { hit, carried: [] };
}

const DANGLING = new Set('the a an to with of and my your uh um er so but or if'.split(' '));
/**
 * Cut off mid-sentence ("uh the thing with the", "so then we went to the"):
 * what the recognizer caught isn't the whole thought, so a middling match on
 * it is a guess (talk.ts asks again instead of answering something you didn't say).
 */
export function cutOff(heard: string, conf: number): boolean {
  if (conf >= 0.75) return false;
  const alts = heard.split('|').map((a) => a.trim().toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean));
  return alts.every((w) => w.length >= 3 && DANGLING.has(w[w.length - 1]));
}

/** Your crew's answer to "what's next?": their own nudge toward the next goal left, or their line about it. */
export function nextGoalLines(id: string, world: TalkWorld | undefined, ok: (l: string) => boolean): string[] {
  const left = world?.left;
  if (!left?.length || !id.startsWith('crew_')) return [];
  for (const gid of left.slice(0, 3)) {
    const g = GOALS.find((x) => x.id === gid);
    if (!g) continue;
    if ('crew_' + g.crew.toLowerCase() === id && g.hint && ok(g.hint)) return [g.hint];
    const about = knowledge(id, topicsOf(`${g.title} ${g.where} ${g.hint}`), { ok, min: 2 });
    if (about.length) return about;
  }
  return [];
}
