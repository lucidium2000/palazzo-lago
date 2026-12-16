/**
 * The tone of every line people say back to you: happy, neutral or unhappy
 * (mood.ts bands pick from these: talk.ts). Pure data and lookups
 * (tests/tones.test.ts).
 *
 * Tones are given by the pool a line lives in, next to the lines' own keys:
 *  - TALK_KEY_TONE: talklines.ts keys ("glad", "joke", "met" are happy; "fight" is unhappy; the rest neutral);
 *  - NEAR_KIND_TONE: nearlines.ts kinds (compliments, laughs, the party: happy; insults: unhappy);
 *  - MOOD_KEY_TONE: moodlines.ts keys (the new unhappy, "I don't know", happy, theft and witness lines);
 *  - BEAT_TONE: the front desk's check-in beats (frontdesklines.ts: the cold ones unhappy);
 *  - every other reply pool, in `replyPools()` (reactions to shoves, slaps, punches: unhappy; a toast: happy;
 *    names, directions, how they're doing, drinking remarks, staff lines: neutral...).
 * A pool marked 'auto' (the regulars' passing quips, "didn't catch that", the
 * crew's chatter) is read line by line (`textTone`: hostile words or an
 * annoyed tag is unhappy, a laugh or a cheer is happy). A line in several
 * pools takes the least happy tone it has anywhere (so an unhappy person
 * never says it by accident).
 */

import { GUESTS } from './cast';
import { CREW_DRUNK, GUEST_DRUNK, BARTENDER_CUTOFF } from './drunklines';
import { BEAT_TONE, DESK_BEATS } from './frontdesklines';
import type { NearKind } from './keywords';
import { MOOD_LINES, type MoodKey } from './moodlines';
import { NEAR_LINES } from './nearlines';
import { CONCERT, CREW_PARTY, NIXIE } from './party/concertlines';
import { REACTIONS, SLAPPED } from './reactlines';
import { GUEST_TALK, HOW_RECORDED, RUDE_COMEBACKS, STAFF_TALK, STAFF_WHERE, WHERE_RECORDED } from './smalltalk';
import { BARTENDER_LINES, CHEERS_LINES, CONVO_BYE, CREW_DAP_LINES, CREW_LINES, HUH_LINES, TIPSY_LINES, type CrewMoment } from './speech';
import { TALK_LINES, type LineKey } from './talklines';
import type { MoodBand } from './mood';

export type Tone = 'happy' | 'neutral' | 'unhappy';
type PoolTone = Tone | 'auto';

export const TALK_KEY_TONE: Record<LineKey, PoolTone> = {
  ack: 'auto',
  ack_loud: 'neutral',
  steer: 'neutral',
  greet_again: 'happy',
  met: 'happy',
  recall: 'happy',
  forgot: 'neutral',
  joke: 'happy',
  glad: 'happy',
  sympathy: 'neutral',
  dunno: 'neutral',
  time: 'neutral',
  birthday: 'happy',
  first_time: 'happy',
  highfive: 'happy',
  selfie: 'happy',
  hug: 'happy',
  bye: 'neutral',
  all_good: 'neutral',
  curse: 'auto',
  tired: 'neutral',
  when_show: 'neutral',
  good_here: 'neutral',
  how_play: 'neutral',
  whats_hot: 'neutral',
  tips: 'neutral',
  rigged: 'neutral',
  won: 'happy',
  lend: 'auto',
  menu: 'neutral',
  strong: 'neutral',
  tab: 'neutral',
  another_what: 'neutral',
  order_elsewhere: 'neutral',
  drunk: 'auto',
  fight: 'unhappy',
  smoke: 'neutral',
  check_in: 'neutral',
  where_bowling: 'neutral',
  where_exit: 'neutral',
  where_casino: 'neutral',
  plan: 'neutral',
  lets_go: 'happy',
  ask_person: 'neutral',
  request_song: 'neutral',
  love_nixie: 'happy',
  help_offer: 'neutral',
  from: 'neutral',
  name: 'neutral',
  how: 'neutral',
  implosion: 'neutral',
  keycard: 'neutral',
  bag: 'neutral',
  redirect: 'neutral',
};

export const NEAR_KIND_TONE: Record<NearKind, PoolTone> = {
  greet: 'happy',
  compliment: 'happy',
  insult: 'unhappy',
  laugh: 'happy',
  cheers: 'happy',
  gamble: 'happy',
  party: 'happy',
  where: 'neutral',
  name: 'neutral',
  how: 'neutral',
  flirt: 'auto',
  bye: 'neutral',
  thanks: 'neutral',
  conference: 'neutral',
  security: 'unhappy',
  help: 'unhappy',
  excuse: 'neutral',
};

export const MOOD_KEY_TONE: Record<MoodKey, Tone> = {
  unhappy: 'unhappy',
  dunno: 'neutral',
  dunno_cold: 'unhappy',
  happy: 'happy',
  steal: 'unhappy',
  steal_money: 'unhappy',
  witness: 'unhappy',
  offer: 'happy',
  offer_ok: 'happy',
};

const CREW_TONE: Record<CrewMoment, PoolTone> = {
  arrive: 'happy', idle: 'neutral', spin: 'happy', win: 'happy', bigwin: 'happy', loss: 'neutral', bigloss: 'neutral', streak: 'happy',
  bonus: 'happy', order: 'happy', round: 'happy', tip: 'happy', terrace: 'neutral', finale: 'happy', goal: 'happy', legend: 'happy',
};

const HOSTILE =
  /\b(get away|go away|leave me|back off|beat it|scram|shoo|get lost|not now|keep walking|step back|shut up|grow up|watch it|watch where|excuse you|do you mind|can you not|how dare|unbelievable|disrespect|rude|idiot|moron|you animal|hooligan|uncivilised|maleducado|done with you|you're dead|so dead|regret|bad decision|problem|security|cut off|lucky i'm|dare ya)\b/i;
const SAD = /\b(miserable|ruin|ruining|worst|hate|sigh|ugh)\b/i;
const ANNOYED_TAG = /\[(annoyed|angry|furious|outraged|indignant|disapproving|menacing|growls|cold|shrieks|yelps|groans|grunts|sighs|stunned|shocked|slow, angry|rubbing jaw|gasps|cold, angry)[^\]]*\]/i;
const HAPPY_TAG = /\[(laughs|laughing|giggling|squeals|big laugh|chuckles|slow chuckle|cheering|excited|giggles|laughs softly)[^\]]*\]/i;
const WARM = /\b(love|great|awesome|amazing|wonderful|splendid|let's go|legend|congrat|happy birthday|cheers|salute|yay|woo|fantastic|beautiful|glad|best)\b/i;

/** A line's tone from its words alone (for the 'auto' pools). */
export function textTone(line: string): Tone {
  if (HOSTILE.test(line) || ANNOYED_TAG.test(line) || SAD.test(line)) return 'unhappy';
  if (HAPPY_TAG.test(line) || (WARM.test(line) && /!/.test(line))) return 'happy';
  return 'neutral';
}

export interface Pool {
  /** Where the lines live (for reports and tests). */
  name: string;
  tone: PoolTone;
  lines: readonly string[];
}

/** Every pool of lines a person says back to you, with its tone. */
export function replyPools(): Pool[] {
  const out: Pool[] = [];
  const add = (name: string, tone: PoolTone, lines: readonly (string | undefined)[]) => out.push({ name, tone, lines: lines.filter((l): l is string => !!l && !!l.trim()) });
  for (const [id, set] of Object.entries(TALK_LINES)) for (const [k, l] of Object.entries(set)) add(`talk:${id}.${k}`, TALK_KEY_TONE[k as LineKey] ?? 'auto', l ?? []);
  for (const [id, set] of Object.entries(NEAR_LINES)) for (const [k, l] of Object.entries(set)) add(`near:${id}.${k}`, NEAR_KIND_TONE[k as NearKind] ?? 'auto', l ?? []);
  for (const [id, set] of Object.entries(MOOD_LINES)) for (const [k, l] of Object.entries(set)) add(`mood:${id}.${k}`, MOOD_KEY_TONE[k as MoodKey], l);
  // The front desk's check-in beats (frontdesklines.ts): an unhappy clerk's are cold.
  for (const [id, set] of Object.entries(DESK_BEATS))
    for (const [k, b] of Object.entries(set)) {
      add(`desk:${id}.${k}`, BEAT_TONE.neutral, b.neutral);
      add(`desk:${id}.${k}_cold`, BEAT_TONE.cold, b.cold);
    }
  for (const g of GUESTS) {
    add(`guest:${g.id}.quips`, 'auto', g.quips);
    add(`guest:${g.id}.win`, 'happy', g.win);
    add(`guest:${g.id}.cheers`, 'happy', g.cheers);
    add(`guest:${g.id}.huh`, 'auto', g.huh);
    add(`guest:${g.id}.bye`, 'neutral', [g.bye.walkedOff, g.bye.timedOut]);
  }
  for (const [id, t] of Object.entries(GUEST_TALK)) add(`smalltalk:${id}`, 'auto', [t.name, t.how, t.where]);
  for (const [id, l] of Object.entries(HOW_RECORDED)) add(`how:${id}`, 'auto', l);
  add('where:recorded', 'neutral', Object.values(WHERE_RECORDED));
  for (const [id, t] of Object.entries(STAFF_TALK)) add(`smalltalk:${id}`, 'neutral', [t.name, t.how]);
  add('where:staff', 'neutral', Object.values(STAFF_WHERE));
  for (const [id, l] of Object.entries(RUDE_COMEBACKS)) add(`rude:${id}`, 'unhappy', l.map((x) => x.text));
  for (const [id, set] of Object.entries(REACTIONS)) for (const [k, l] of Object.entries(set)) add(`react:${id}.${k}`, 'unhappy', l ?? []);
  for (const [id, l] of Object.entries(SLAPPED)) add(`slapped:${id}`, 'unhappy', l);
  for (const [k, l] of Object.entries(CREW_LINES)) add(`crew:${k}`, CREW_TONE[k as CrewMoment], l);
  add('crew:dap', 'happy', CREW_DAP_LINES);
  add('crew:tipsy', 'neutral', TIPSY_LINES);
  for (const [id, set] of Object.entries(CREW_DRUNK)) for (const [k, l] of Object.entries(set)) add(`drunk:${id}.${k}`, 'auto', l);
  for (const [id, set] of Object.entries(GUEST_DRUNK)) for (const [k, l] of Object.entries(set)) add(`drunk:${id}.${k}`, 'auto', l);
  add('bartender:cutoff', 'neutral', BARTENDER_CUTOFF);
  add('bartender', 'neutral', Object.values(BARTENDER_LINES));
  add('cheers', 'happy', CHEERS_LINES);
  add('huh', 'auto', HUH_LINES);
  add('bye', 'neutral', [CONVO_BYE.walkedOff, CONVO_BYE.timedOut]);
  for (const [id, set] of Object.entries(CONCERT)) {
    add(`concert:${id}.quips`, 'auto', set.quips);
    add(`concert:${id}.how`, 'auto', [set.how]);
    add(`concert:${id}.huh`, 'neutral', [set.huh]);
    add(`concert:${id}.cheers`, 'happy', [set.cheers]);
    add(`concert:${id}.bye`, 'neutral', [set.bye.walkedOff, set.bye.timedOut]);
    add(`concert:${id}.sets`, 'auto', [...set.minute, ...set.soon, ...set.live, ...set.after, ...set.dj]);
    for (const [k, l] of Object.entries(set.react)) add(`concert:${id}.react.${k}`, 'unhappy', l);
  }
  add('nixie:greet', 'happy', NIXIE.greet);
  add('nixie:how', 'neutral', [NIXIE.how, NIXIE.huh, NIXIE.bye.walkedOff, NIXIE.bye.timedOut]);
  add('nixie:cheers', 'happy', [NIXIE.cheers]);
  for (const [k, l] of Object.entries(NIXIE.react)) add(`nixie:react.${k}`, 'unhappy', l);
  for (const [k, l] of Object.entries(CREW_PARTY)) add(`crew:party.${k}`, 'auto', l);
  return out;
}

const RANK: Record<Tone, number> = { unhappy: 0, neutral: 1, happy: 2 };

/** A pool tone and a line → the line's tone ('auto': its words; a "happy" pool line that reads hostile or grudging is only neutral). */
function lineTone(tone: PoolTone, line: string): Tone {
  if (tone === 'auto') return textTone(line);
  if (tone === 'happy' && textTone(line) === 'unhappy') return 'neutral';
  return tone;
}

let map: Map<string, Tone> | null = null;
function tones(): Map<string, Tone> {
  if (map) return map;
  map = new Map();
  for (const pool of replyPools())
    for (const l of pool.lines) {
      const t = lineTone(pool.tone, l);
      const was = map.get(l);
      if (!was || RANK[t] < RANK[was]) map.set(l, t);
    }
  return map;
}

/** A line's tone (anything not in a reply pool reads by its words). */
export function toneOf(line: string): Tone {
  return tones().get(line) ?? textTone(line);
}

/** Is this line in a reply pool (classified as data, not read by its words)? */
export function classified(line: string): boolean {
  return tones().has(line);
}

/** What someone in this mood may say: unhappy only unhappy; neutral and happy anything but unhappy. */
export function toneOk(band: MoodBand, line: string): boolean {
  const t = toneOf(line);
  return band === 'unhappy' ? t === 'unhappy' : t !== 'unhappy';
}

/** Lines per tone per pool family (the report). */
export function toneCounts(): Record<string, Record<Tone, number>> {
  const out: Record<string, Record<Tone, number>> = {};
  const seen = new Set<string>();
  for (const pool of replyPools()) {
    const fam = pool.name.split(':')[0];
    out[fam] ??= { happy: 0, neutral: 0, unhappy: 0 };
    for (const l of pool.lines) {
      const k = fam + '|' + l;
      if (seen.has(k)) continue;
      seen.add(k);
      out[fam][toneOf(l)]++;
    }
  }
  return out;
}
