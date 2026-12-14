/**
 * Is what you said a question? (talk.ts: a question nobody understood still
 * gets "I don't know, maybe ask someone else"; an answer to one counts as a
 * nice word: mood.ts.) Pure logic (tests/question.test.ts).
 *
 * A question starts (after a filler or two: "hey", "um", "excuse me", "so")
 * with a question word (what, who, where, when, why, how, which, whose) or a
 * question's verb first ("can you", "do you", "is there", "are you", "have
 * you", "got any"...), or ends with a "?" (typed). Works on the recognizer's
 * alternatives joined by " | " (any one will do).
 */

const WH = new Set(['what', 'whats', 'who', 'whos', 'whom', 'whose', 'where', 'wheres', 'when', 'whens', 'why', 'how', 'hows', 'which']);
const AUX = new Set(['can', 'could', 'do', 'does', 'did', 'is', 'are', 'was', 'were', 'will', 'would', 'have', 'has', 'should', 'shall', 'may', 'might', 'got', 'any', 'anybody', 'anyone', 'know']);
const SUBJ = new Set(['you', 'i', 'we', 'there', 'he', 'she', 'they', 'anyone', 'anybody', 'someone', 'somebody', 'ya', 'u', 'know']);
/** "Is the bar open?", "are any tables free?", "got any tips?" */
const BE = new Set(['is', 'are', 'was', 'were', 'got', 'any', 'does', 'did']);
const DET = new Set(['it', 'this', 'that', 'the', 'a', 'an', 'any', 'your', 'my', 'tips', 'ideas', 'advice', 'chance']);
const FILLER = new Set(['hey', 'hi', 'um', 'uh', 'er', 'so', 'okay', 'ok', 'excuse', 'me', 'sorry', 'and', 'but', 'well', 'yo', 'oh', 'quick', 'question', 'hello', 'listen', 'man', 'dude', 'bro', 'sir', 'maam', 'miss', 'buddy', 'please', 'like', 'just', 'then']);

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9?\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

function one(alt: string): boolean {
  const t = alt.trim();
  if (!t) return false;
  if (/\?\s*$/.test(t)) return true;
  const w = words(t).map((x) => x.replace(/\?/g, ''));
  let i = 0;
  // "excuse me", "hey man", "um so": skip a few fillers (not "me" on its own as the first word of a question: "me too").
  while (i < w.length && i < 3 && FILLER.has(w[i]) && !(w[i] === 'me' && i === 0)) i++;
  const a = w[i],
    b = w[i + 1];
  if (!a) return false;
  if (WH.has(a)) return true;
  // "you know where...", "any idea where...", "do you know..."
  if (AUX.has(a) && b && (SUBJ.has(b) || WH.has(b) || b === 'idea' || (BE.has(a) && DET.has(b)))) return true;
  if ((a === 'you' || a === 'ya') && (b === 'know' || b === 'got' || b === 'have') && w.length > i + 2) return true;
  // A question word a little later, after its subject: "the bar, where is it".
  return w.length <= 8 && w.slice(i + 1, i + 4).some((x, k) => WH.has(x) && ['is', 'are', 'do', 'can', 'did'].includes(w[i + 2 + k] ?? ''));
}

export function isQuestion(heard: string): boolean {
  return heard.split('|').some(one);
}

/** Intents that are questions (talk.ts: answered if they know, "no idea" if not). */
export const QUESTION_INTENTS = new Set([
  'how_are_you', 'ask_luck', 'ask_name', 'ask_from', 'ask_fun', 'ask_good_here', 'ask_job', 'ask_first_time', 'ask_remember', 'ask_staying', 'ask_time',
  'what_doing', 'ask_alone', 'ask_opinion', 'ask_story', 'what_song', 'when_nixie', 'who_playing', 'menu', 'how_play', 'whats_hot', 'tips_advice', 'rigged',
  'where', 'lost', 'cash_chips', 'smoke', 'ask_person', 'crew_plan', 'ask_unknown', 'ask_help', 'joke_req', 'lend_money',
  'ask_luck_drinks', 'ask_implosion', 'ask_keycard', 'ask_bag', 'ask_sim', 'why', 'follow_where', 'what_about', 'tell_more', 'how_much', 'explain',
]);
