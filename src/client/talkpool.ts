/**
 * Everything someone might say back in conversation (meaning.ts matches what
 * you said against it when no intent fits, and warms its vectors as you walk
 * up to them). Their talk lines that answer something (not the bare
 * acknowledgements, comebacks or curses), what they say about themselves
 * (name, how they are, where they're from), their passing quips and, at the
 * party, their show talk. Tone and mood are still filtered by talk.ts.
 */

import { GUESTS } from './cast';
import { CONCERT, NIXIE } from './party/concertlines';
import { GUEST_TALK, HOW_RECORDED, STAFF_TALK, type StaffId } from './smalltalk';
import { TALK_LINES, type LineKey } from './talklines';

/** Talk-line keys that answer something (an acknowledgement, a fight or a curse isn't an answer). */
const ANSWER_KEYS: LineKey[] = ['joke', 'glad', 'sympathy', 'time', 'birthday', 'first_time', 'tired', 'when_show', 'good_here', 'how_play', 'whats_hot', 'tips', 'rigged', 'won', 'lend', 'menu', 'strong', 'tab', 'drunk', 'smoke', 'plan', 'love_nixie', 'help_offer', 'from', 'name', 'how', 'steer', 'all_good', 'recall', 'request_song', 'where_bowling', 'where_exit', 'where_casino', 'implosion', 'keycard', 'bag'];

const cache = new Map<string, string[]>();

export function talkPool(id: string, party = false): string[] {
  const key = id + (party ? ':party' : '');
  const hit = cache.get(key);
  if (hit) return hit;
  const out: string[] = [];
  const own = TALK_LINES[id];
  if (own) for (const k of ANSWER_KEYS) out.push(...(own[k] ?? []));
  const g = GUESTS.find((c) => c.id === id);
  const gt = GUEST_TALK[id];
  if (gt) out.push(gt.name, gt.how);
  out.push(...(HOW_RECORDED[id] ?? []));
  if (g) out.push(...g.quips);
  const st = STAFF_TALK[id as StaffId];
  if (st) out.push(st.name, st.how);
  if (party) {
    const show = id === 'nixie' ? NIXIE : CONCERT[id];
    if (show) {
      out.push(show.how);
      if ('quips' in show) out.push(...show.quips);
    }
  }
  const res = [...new Set(out.filter(Boolean))];
  cache.set(key, res);
  return res;
}
