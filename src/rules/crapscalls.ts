import { betInfo, isPoint, type CrapsGame } from './craps';

/**
 * Calling a bet to the dealers: you toss a chip into the middle of the layout
 * and call it out ("place the six", "hard eight", "yo", "any seven", "horn"),
 * and the dealer puts your chip where you called. Pure logic: what a call
 * means (`parseCrapsCall`, from what the recognizer heard or a menu pick),
 * which bets it books (`callBets`, on the real rules: rules/craps.ts), and
 * whether the layout takes them right now (`checkCall`, all or nothing).
 *
 * Multi-way calls split the chip the way a dealer would: a horn is four ways
 * (2, 3, 11, 12: a $5 horn is "horn high yo", the extra dollar on the 11),
 * the hardways four ways (any odd dollars on the 6 and 8), C & E two ways
 * (the odd dollar on the E).
 */

export type CallKind =
  | 'place'
  | 'hard'
  | 'hardways'
  | 'yo'
  | 'any7'
  | 'anyCraps'
  | 'horn'
  | 'ce'
  | 'two'
  | 'three'
  | 'twelve'
  | 'field'
  | 'come'
  | 'dontCome'
  | 'big';

export interface CrapsCall {
  kind: CallKind;
  /** The number, for place, hard and big calls. */
  n?: number;
}

export interface CallBet {
  id: string;
  amount: number;
}

const NUM: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};
/** Recognizer slips, read as a number only right after "place", "the", "hard", "on" or "a" (never on their own). */
const SLIP: Record<string, number> = { for: 4, fore: 4, ate: 8, tin: 10, sex: 6, sicks: 6, sticks: 6, nein: 9, fiver: 5 };

const clean = (s: string) =>
  ' ' +
  s
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/(\d+)/g, ' $1 ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() +
  ' ';

/** A number as said ("six", "6") or, after a lead-in word, a known slip ("the ate"). */
function numAt(toks: string[], i: number): number | null {
  const w = toks[i];
  if (w === undefined) return null;
  if (/^\d+$/.test(w)) return Number(w);
  if (w in NUM) return NUM[w];
  const prev = toks[i - 1];
  if (w in SLIP && (prev === 'place' || prev === 'the' || prev === 'hard' || prev === 'on' || prev === 'a')) return SLIP[w];
  return null;
}

/** Calls that are never about a number: checked first (most specific first). */
const PHRASES: [RegExp, CrapsCall][] = [
  [/ (hard ?ways|hard way bets|all the hard|hard ones|hardways across|all four hard) /, { kind: 'hardways' }],
  [/ (horn|horns|on the horn|horn bet|horn high) /, { kind: 'horn' }],
  [/ (c and e|c n e|c e|see and e|see and ee|craps and eleven|craps eleven|crap eleven|c an e|cee and ee|seeny) /, { kind: 'ce' }],
  [/ (any seven|any 7|big red|seven any|any sevens|on the seven) /, { kind: 'any7' }],
  [/ (any craps|any crap|any crabs|three way craps|craps check|craps|crabs) /, { kind: 'anyCraps' }],
  [/ (yo|yo eleven|yo leven|yoleven|yolo|eleven|11|yo yo) /, { kind: 'yo' }],
  [/ (snake eyes|snakes|aces|two craps|ace ace|craps two|deuce ace|hi ace|high aces) /, { kind: 'two' }],
  [/ (boxcars|box cars|midnight|twelve|12|craps twelve|high twelve) /, { kind: 'twelve' }],
  [/ (ace deuce|three craps|craps three|ace two|acey deucey|3 craps) /, { kind: 'three' }],
  [/ (field|in the field|field bet|the field) /, { kind: 'field' }],
  [/ (don't come|dont come|do not come|don't come bet) /, { kind: 'dontCome' }],
  [/ (come bet|come|on the come|in the come|come line) /, { kind: 'come' }],
];

/**
 * What a call means: a heard phrase ("place the six", "hard ten", "yo",
 * "eleven", "any seven", "horn", "field", "come") or several of the
 * recognizer's alternatives joined by " | " (the first that is a call wins).
 * Null when it isn't a bet call.
 */
export function parseCrapsCall(heard: string): CrapsCall | null {
  for (const alt of heard.split('|')) {
    const c = parseOne(alt);
    if (c) return c;
  }
  return null;
}

function parseOne(raw: string): CrapsCall | null {
  const s = clean(raw);
  if (s.trim() === '') return null;
  // Cheering the dice on ("come on, six!", "come on seven") isn't a call.
  if (/^ (come on|c'mon|cmon) /.test(s) && !/ (bet|place|hard|on the come) /.test(s)) return null;
  const toks = s.trim().split(' ');
  // "Hard eight", "the eight hard", "eight the hard way", "hardway ten", "hard 4".
  const hardAt = toks.findIndex((t) => t === 'hard' || t === 'hardway' || t === 'hardaway');
  if (hardAt >= 0 && !/ hard ?ways | all the hard /.test(s)) {
    for (const j of [hardAt + 1, hardAt + 2, hardAt - 1, hardAt - 2]) {
      const n = numAt(toks, j);
      if (n !== null && [4, 6, 8, 10].includes(n)) return { kind: 'hard', n };
    }
  }
  // "Big six", "the big eight".
  const bigAt = toks.indexOf('big');
  if (bigAt >= 0) {
    const n = numAt(toks, bigAt + 1);
    if (n === 6 || n === 8) return { kind: 'big', n };
  }
  // "Place the six", "place 9", "six", "the eight", "put it on the ten", "inside? no: one number".
  const placeAt = toks.findIndex((t) => t === 'place' || t === 'placed' || t === 'plays' || t === 'play');
  if (placeAt >= 0) {
    for (let j = placeAt + 1; j < Math.min(toks.length, placeAt + 4); j++) {
      const n = numAt(toks, j);
      if (n !== null && isPoint(n)) return { kind: 'place', n };
    }
  }
  for (const [re, call] of PHRASES) if (re.test(s)) return { ...call };
  // A number on its own (with a little around it: "the six", "six please", "on the nine", "six dollars on the six").
  const nums: number[] = [];
  for (let j = 0; j < toks.length; j++) {
    const n = numAt(toks, j);
    if (n !== null) nums.push(n);
  }
  const points = nums.filter((n) => isPoint(n));
  if (points.length && toks.length <= 6) return { kind: 'place', n: points[points.length - 1] };
  if (nums.length === 1 && nums[0] === 7 && toks.length <= 4) return { kind: 'any7' };
  if (nums.length === 1 && nums[0] === 2 && toks.length <= 3) return { kind: 'two' };
  if (nums.length === 1 && nums[0] === 3 && toks.length <= 3) return { kind: 'three' };
  return null;
}

/** How a dealer says the call back ("Place the 6", "Hard 8", "Yo 11"). */
export function callLabel(c: CrapsCall): string {
  switch (c.kind) {
    case 'place':
      return `Place the ${c.n}`;
    case 'hard':
      return `Hard ${c.n}`;
    case 'big':
      return `Big ${c.n}`;
    case 'hardways':
      return 'Hardways';
    case 'yo':
      return 'Yo 11';
    case 'any7':
      return 'Any 7';
    case 'anyCraps':
      return 'Any craps';
    case 'horn':
      return 'Horn';
    case 'ce':
      return 'C & E';
    case 'two':
      return 'Aces (2)';
    case 'three':
      return 'Ace-deuce (3)';
    case 'twelve':
      return 'Boxcars (12)';
    case 'field':
      return 'Field';
    case 'come':
      return 'Come';
    case 'dontCome':
      return "Don't Come";
  }
}

/** Is this call for the middle of the table (the stickman's: props, hardways) rather than a base dealer's (place, field, come)? */
export function isCenterCall(c: CrapsCall): boolean {
  return !['place', 'field', 'come', 'dontCome', 'big'].includes(c.kind);
}

/** Splits `amount` `ways` ways in whole dollars; the odd dollars go to the `extra` slots first. */
function split(amount: number, ids: string[], extra: string[]): CallBet[] {
  const each = Math.floor(amount / ids.length);
  let left = amount - each * ids.length;
  const out = ids.map((id) => ({ id, amount: each }));
  for (const id of extra) {
    if (left <= 0) break;
    const b = out.find((x) => x.id === id)!;
    const add = Math.min(left, Math.ceil(left / extra.length));
    b.amount += add;
    left -= add;
  }
  if (left > 0) out[0].amount += left;
  return out;
}

/** The bets a call books with a chip of `amount` (bet ids as rules/craps.ts betInfo reads them), or why it can't. */
export function callBets(c: CrapsCall, amount: number): CallBet[] | string {
  if (!(amount > 0)) return 'Bet something';
  switch (c.kind) {
    case 'place':
      return isPoint(c.n ?? 0) ? [{ id: `place${c.n}`, amount }] : 'Place bets go on 4, 5, 6, 8, 9 or 10';
    case 'hard':
      return [4, 6, 8, 10].includes(c.n ?? 0) ? [{ id: `hard${c.n}`, amount }] : 'Hardways are 4, 6, 8 and 10';
    case 'big':
      return c.n === 6 || c.n === 8 ? [{ id: `big${c.n}`, amount }] : 'Big 6 or Big 8';
    case 'hardways':
      if (amount < 4) return 'The hardways are four bets: at least $4';
      return split(amount, ['hard4', 'hard6', 'hard8', 'hard10'], ['hard6', 'hard8']);
    case 'horn':
      if (amount < 4) return 'A horn bet is four ways: at least $4';
      return split(amount, ['two', 'three', 'eleven', 'twelve'], ['eleven']);
    case 'ce':
      if (amount < 2) return 'C and E is two ways: at least $2';
      return split(amount, ['ceC', 'ceE'], ['ceE']);
    case 'yo':
      return [{ id: 'eleven', amount }];
    case 'any7':
      return [{ id: 'any7', amount }];
    case 'anyCraps':
      return [{ id: 'anyCraps', amount }];
    case 'two':
      return [{ id: 'two', amount }];
    case 'three':
      return [{ id: 'three', amount }];
    case 'twelve':
      return [{ id: 'twelve', amount }];
    case 'field':
      return [{ id: 'field', amount }];
    case 'come':
      return [{ id: 'come', amount }];
    case 'dontCome':
      return [{ id: 'dontCome', amount }];
  }
}

/**
 * Would the layout take this call now (the table's state: the point, the
 * limits, your money once the chip is back in it)? Returns the bets, or why not.
 * `game.problem` checks each against the bets already there; together they
 * must all go (a horn is all four or nothing).
 */
export function checkCall(game: Pick<CrapsGame, 'problem'>, c: CrapsCall, amount: number): CallBet[] | string {
  const bets = callBets(c, amount);
  if (typeof bets === 'string') return bets;
  for (const b of bets) {
    if (!betInfo(b.id)) return 'Not a bet';
    const p = game.problem(b.id, b.amount);
    // (The chip is already the table's: its own money can't be what's short.)
    if (p && p !== 'Not enough chips') return p;
  }
  return bets;
}

/** The menu of calls on a screen (no voice): label, keyboard key, the call. In the dealers' order. */
export const CALL_MENU: { label: string; key: string; keyLabel: string; call: CrapsCall }[] = [
  { label: '4', key: 'Digit4', keyLabel: '4', call: { kind: 'place', n: 4 } },
  { label: '5', key: 'Digit5', keyLabel: '5', call: { kind: 'place', n: 5 } },
  { label: '6', key: 'Digit6', keyLabel: '6', call: { kind: 'place', n: 6 } },
  { label: '8', key: 'Digit8', keyLabel: '8', call: { kind: 'place', n: 8 } },
  { label: '9', key: 'Digit9', keyLabel: '9', call: { kind: 'place', n: 9 } },
  { label: '10', key: 'Digit0', keyLabel: '0', call: { kind: 'place', n: 10 } },
  { label: 'Hard 4', key: 'Shift+Digit4', keyLabel: '⇧4', call: { kind: 'hard', n: 4 } },
  { label: 'Hard 6', key: 'Shift+Digit6', keyLabel: '⇧6', call: { kind: 'hard', n: 6 } },
  { label: 'Hard 8', key: 'Shift+Digit8', keyLabel: '⇧8', call: { kind: 'hard', n: 8 } },
  { label: 'Hard 10', key: 'Shift+Digit0', keyLabel: '⇧0', call: { kind: 'hard', n: 10 } },
  { label: 'Yo', key: 'KeyY', keyLabel: 'Y', call: { kind: 'yo' } },
  { label: 'Any 7', key: 'Digit7', keyLabel: '7', call: { kind: 'any7' } },
  { label: 'Any craps', key: 'KeyA', keyLabel: 'A', call: { kind: 'anyCraps' } },
  { label: 'Horn', key: 'KeyH', keyLabel: 'H', call: { kind: 'horn' } },
  { label: 'Field', key: 'KeyF', keyLabel: 'F', call: { kind: 'field' } },
  { label: 'Come', key: 'KeyC', keyLabel: 'C', call: { kind: 'come' } },
];

/** A call on the wire (net): kind and number, checked. */
export function callFromWire(w: unknown): CrapsCall | null {
  if (!w || typeof w !== 'object') return null;
  const o = w as { kind?: unknown; n?: unknown };
  const kinds: CallKind[] = ['place', 'hard', 'hardways', 'yo', 'any7', 'anyCraps', 'horn', 'ce', 'two', 'three', 'twelve', 'field', 'come', 'dontCome', 'big'];
  if (typeof o.kind !== 'string' || !kinds.includes(o.kind as CallKind)) return null;
  const n = o.n === undefined ? undefined : Number(o.n);
  if (n !== undefined && !Number.isInteger(n)) return null;
  const c: CrapsCall = { kind: o.kind as CallKind, ...(n !== undefined ? { n } : {}) };
  return typeof callBets(c, 100) === 'string' ? null : c;
}

/** The words a call is made of (the offline recognizer's grammar while it listens for one: listen.ts). */
export const CALL_WORDS = (
  'place the a on it put hard way ways hardways hardway big six eight four five nine ten seven eleven twelve two three ' +
  'yo leven any craps seven horn high c and e see field come bet dont don\'t boxcars midnight aces snake eyes ace deuce ' +
  'red please give me my for in all across one dollar dollars bucks'
).split(' ');
