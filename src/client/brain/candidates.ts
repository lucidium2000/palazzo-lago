/**
 * The shortlist of recorded lines the AI reply brain may pick from (brain/):
 * a speaker's own lines (every reply pool in tones.ts, kept to the ones
 * recorded in their voice), filtered by their mood (an unhappy person only
 * unhappy lines; anyone else nothing unhappy), never one of their last few
 * lines, nothing about the games at the party, and ranked by what you said:
 * the local pipeline's own pick and the local matcher's candidates first,
 * then lines from the pools that suit the intent, then lines sharing words
 * with what you said. Pure logic (tests/brain.test.ts).
 */

import { spoken } from '../cast';
import { GAMBLING } from '../party/concertlines';
import { bareLine } from '../talklines';
import { replyPools, toneOf, type Tone } from '../tones';
import { CANDIDATE_IDS, LIMITS, toneAllowed, type MoodBandName } from './wire';

export interface Candidate {
  /** `c0`..`c39`, in rank order. */
  id: string;
  /** The take to play (the line as recorded). */
  take: string;
  /** What the brain is shown (no performance tags). */
  text: string;
  tone: Tone;
}

/** Pools that aren't conversation (reactions to a shove or a slap, check-in beats, a show's set lines, offers of a drink). */
const NOT_TALK = /^(desk:|react:|slapped:|concert:[^.]+\.(sets|react)|nixie:react|mood:[^.]+\.(offer|offer_ok|steal|steal_money|witness)$|bartender:cutoff)/;

/** Pool keys (the last part of a pool's name) that suit an intent. */
const INTENT_KEYS: Record<string, string[]> = {
  greet: ['greet_again', 'met', 'recall', 'quips', 'greet', 'happy'],
  nice_to_meet: ['met', 'greet', 'happy'],
  tell_name: ['met', 'recall'],
  ask_name: ['name', 'met'],
  how_are_you: ['how', 'good_here', 'all_good', 'tired', 'happy'],
  ask_good_here: ['good_here', 'how'],
  ask_from: ['from'],
  tell_from: ['from', 'glad'],
  bye: ['bye'],
  thanks: ['ack', 'glad', 'all_good'],
  joke_req: ['joke'],
  laugh: ['joke', 'laugh', 'ack'],
  compliment: ['glad', 'compliment', 'happy'],
  compliment_person: ['glad', 'compliment', 'happy'],
  flirt: ['flirt', 'glad'],
  insult: ['fight', 'insult', 'rude', 'unhappy', 'dunno_cold'],
  fight_talk: ['fight', 'insult', 'rude', 'unhappy'],
  tease: ['joke', 'ack'],
  cheers: ['cheers', 'toast'],
  shots: ['cheers'],
  i_won: ['won', 'win', 'glad'],
  i_lost: ['sympathy', 'loss'],
  tell_bad: ['sympathy'],
  tell_good: ['glad'],
  tell_birthday: ['birthday', 'glad'],
  tell_first_time: ['first_time', 'glad'],
  ask_first_time: ['first_time'],
  ask_time: ['time', 'dunno'],
  how_play: ['how_play', 'tips'],
  tips_advice: ['tips', 'how_play'],
  whats_hot: ['whats_hot'],
  rigged: ['rigged'],
  lend_money: ['lend'],
  menu: ['menu'],
  order_drink: ['menu', 'order_elsewhere'],
  order_generic: ['menu', 'order_elsewhere'],
  another: ['another_what', 'menu'],
  make_strong: ['strong'],
  tab: ['tab'],
  drunk: ['drunk', 'breather', 'tipsy'],
  sick: ['sympathy', 'drunk'],
  tell_tired: ['tired', 'sympathy'],
  smoke: ['smoke'],
  where: ['where', 'where_bowling', 'where_exit', 'where_casino', 'recorded', 'staff'],
  lost: ['where', 'where_casino', 'recorded', 'staff'],
  check_in: ['check_in'],
  selfie: ['selfie'],
  highfive: ['highfive'],
  hug: ['hug'],
  lets_go: ['lets_go', 'plan'],
  crew_plan: ['plan', 'lets_go'],
  ask_person: ['ask_person', 'dunno'],
  when_nixie: ['when_show'],
  love_nixie: ['love_nixie'],
  request_song: ['request_song'],
  great_party: ['party', 'quips', 'greet'],
  lets_party: ['party', 'quips'],
  curse: ['curse'],
  ask_unknown: ['dunno'],
  repeat: ['huh', 'ack'],
};

interface Entry {
  take: string;
  text: string;
  keys: Set<string>;
  /** Only ever said at the pool party (the show's lines). */
  partyOnly: boolean;
}

/** The pool party's own pools (the show, the crew at the party). */
const PARTY_POOL = /^(concert:|crew:party\.)/;

let index: Entry[] | null = null;

/** Every conversation line once (by its take), with the pool keys it lives under. */
function entries(): Entry[] {
  if (index) return index;
  const by = new Map<string, Entry>();
  for (const pool of replyPools()) {
    if (NOT_TALK.test(pool.name)) continue;
    const key = pool.name.replace(/^[^:]*:/, '').split('.').pop() ?? pool.name;
    for (const l of pool.lines) {
      const take = bareLine(l);
      if (!take.trim()) continue;
      let e = by.get(take);
      if (!e) {
        e = { take, text: spoken(take), keys: new Set(), partyOnly: true };
        by.set(take, e);
      }
      if (!PARTY_POOL.test(pool.name)) e.partyOnly = false;
      e.keys.add(key);
      e.keys.add(pool.name.split(':')[0]);
    }
  }
  index = [...by.values()].filter((e) => e.text.length > 0 && e.text.length <= LIMITS.line);
  return index;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z']{4,}/g) ?? []);

export interface ShortlistIn {
  /** Is this take recorded in their voice? */
  has(take: string): boolean;
  band: MoodBandName;
  intent: string | null;
  utterance: string;
  /** Their last few lines (no repeats). */
  recent: readonly string[];
  /** At the pool party: nothing about the games. */
  party?: boolean;
  /** The local pipeline's own pick (talk.ts respond), first if it fits. */
  local?: string | null;
  /** The local matcher's candidate lines (best first), if it gave any. */
  hints?: readonly string[];
  max?: number;
}

/** Up to `max` (default 32) recorded lines of theirs, best first, as `c0`, `c1`… */
export function shortlist(o: ShortlistIn): Candidate[] {
  const max = Math.min(o.max ?? 32, CANDIDATE_IDS.length);
  const keys = new Set(o.intent ? (INTENT_KEYS[o.intent] ?? []) : []);
  const said = words(o.utterance);
  const recent = new Set(o.recent.map(bareLine));
  const hint = new Map<string, number>();
  if (o.local) hint.set(bareLine(o.local), 1000);
  (o.hints ?? []).forEach((h, i) => hint.set(bareLine(h), Math.max(hint.get(bareLine(h)) ?? 0, 500 - i)));
  const hostile = o.intent === 'insult' || o.intent === 'fight_talk';
  const scored: { e: Entry; s: number; tone: Tone }[] = [];
  entries().forEach((e, i) => {
    if (recent.has(e.take) && !hint.has(e.take)) return;
    if (o.party ? GAMBLING.test(e.take) : e.partyOnly) return;
    const tone = toneOf(e.take);
    if (!toneAllowed(o.band, tone)) return;
    if (hostile && tone === 'happy') return;
    if (!o.has(e.take)) return;
    let s = hint.get(e.take) ?? 0;
    for (const k of e.keys) if (keys.has(k)) s += 40;
    for (const w of words(e.text)) if (said.has(w)) s += 6;
    if (o.band === 'happy' && tone === 'happy') s += 8;
    if (e.keys.has('ack') || e.keys.has('huh')) s += 2;
    // (A stable tie-break: the pools' own order.)
    s -= i * 1e-6;
    scored.push({ e, s, tone });
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, max).map((x, i) => ({ id: CANDIDATE_IDS[i], take: x.e.take, text: x.e.text, tone: x.tone }));
}
