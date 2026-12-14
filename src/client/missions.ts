/**
 * The night's missions: the chain that carries you from the curb to The Last
 * Night. Not "go to X": most of them want a real win, detected from the games'
 * own settle hooks (main.ts feeds them in as MissionEvents), at a difficulty an
 * average player clears in a few minutes with a little luck.
 *
 *   check in → your bag up to your room (optional: it counts once the bag you
 *   arrived with is inside the suite, luggage.ts) → win at craps → a big win on Porkbelly
 *   Payday → a hand of blackjack → a spin at roulette → a pot at
 *   poker → $300 won at the games → Nixie's set at the pool → (goals.ts) start
 *   The Last Night.
 *
 * Any mission can be done out of order (whatever you win counts); the current
 * one is the first still open. Stuck on a win mission for RELAX_AFTER seconds:
 * it relaxes (an easier condition counts) and may be skipped; optional ones can
 * always be skipped. Each pays a chip bonus once (never on a skip).
 *
 * One task per mission: every game mission is a single win (the $300 one is
 * the only count, a running total across games).
 *
 * Pure: no scene, no DOM, nothing saved (every load is a fresh night).
 */

export type MissionId = 'checkin' | 'room' | 'craps' | 'piggy' | 'blackjack' | 'roulette' | 'poker' | 'winnings' | 'pool';

export interface Mission {
  id: MissionId;
  /** What to do, in full (the objective line, the Goals panel): "Win a hand of blackjack". */
  title: string;
  /** The watch's short line (about 18 characters). */
  watch: string;
  /** One line of why, in the crew's (or the valet's) voice: text only, never spoken. */
  why: string;
  /** Where: "Craps table · Casino floor". */
  where: string;
  /** Said when it's done ("Won at craps"). */
  done: string;
  /** Chips paid once on completion (scaled by difficulty). */
  reward: number;
  optional?: boolean;
  /** A count to reach (wins, dollars); absent: one thing to do. */
  need?: number;
  /** The count once relaxed (stuck too long). */
  relaxedNeed?: number;
  /** Counted in dollars ("$120/$300"). */
  dollars?: boolean;
  /** Wants a win (relaxes after RELAX_AFTER s stuck on it). */
  win?: boolean;
  /** What counts once relaxed (said in the nudge). */
  relaxed?: string;
}

export const MISSIONS: readonly Mission[] = [
  {
    id: 'checkin',
    title: 'Check in at the front desk',
    watch: 'Check in at desk',
    why: "Valet: Get your key card first. Nothing in the Palazzo opens without one.",
    where: 'Front desk · Lobby',
    done: 'Checked in',
    reward: 50,
  },
  {
    id: 'room',
    title: 'Take your bag up to Suite 3201',
    watch: 'Bag to your room',
    why: 'Mikey: Floor 32. Roll your bag up there and see the view before we lose all our money.',
    where: 'Suite 3201 · Floor 32 (lifts) · bring your bag',
    done: "Your bag's in the suite",
    reward: 50,
    optional: true,
  },
  {
    id: 'craps',
    title: 'Win a bet at craps',
    watch: 'Win at craps',
    why: 'Rocco: Pass line, then roll. A seven or eleven straight off, or make your point.',
    where: 'Craps table · Casino floor',
    done: 'Won at craps',
    reward: 150,
    win: true,
    relaxed: 'Just shoot the dice once',
  },
  {
    id: 'piggy',
    title: 'Hit 5× your bet on Porkbelly Payday',
    watch: 'Piggy 5× win',
    why: "Dev: The piggy slot's been eating quarters all night. Make it pay you back.",
    where: 'Porkbelly Payday · Casino floor',
    done: 'The piggy paid out',
    reward: 150,
    win: true,
    relaxed: 'Any win on Porkbelly Payday',
  },
  {
    id: 'blackjack',
    title: 'Win a hand of blackjack',
    watch: 'Win at blackjack',
    why: 'Mikey: Hit on twelve, stand on seventeen. Beat the dealer once.',
    where: 'Blackjack tables · Casino floor',
    done: 'Beat the dealer',
    reward: 200,
    win: true,
    relaxed: 'A push counts too',
  },
  {
    id: 'roulette',
    title: 'Win a spin at roulette',
    watch: 'Win at roulette',
    why: 'Dev: Red, black, your lucky number. One win is all we need.',
    where: 'Roulette wheel · Casino floor',
    done: 'The wheel came good',
    reward: 200,
    win: true,
    relaxed: 'Any money back from a spin counts',
  },
  {
    id: 'poker',
    title: 'Win a pot in the poker room',
    watch: 'Win a poker pot',
    why: 'Mikey: The regulars think we are tourists. Take one pot off them.',
    where: 'Poker room · Casino floor (west wall)',
    done: 'Took a pot off the regulars',
    reward: 250,
    win: true,
    relaxed: 'Play a hand to the showdown',
  },
  {
    id: 'winnings',
    title: 'Win $300 at the games tonight',
    watch: 'Win $300',
    why: 'Rocco: Every win at any table or slot counts. Get us to three hundred.',
    where: 'Any game · Casino floor',
    done: 'Three hundred up',
    reward: 250,
    need: 300,
    relaxedNeed: 150,
    dollars: true,
    win: true,
    relaxed: '$150 won counts',
  },
  {
    id: 'pool',
    title: "Catch Nixie Vale's set at the pool party",
    watch: "Nixie's set",
    why: "Dev: She's the whole reason I booked this trip. The board by the stage counts down to her.",
    where: 'Pool deck · through the casino',
    done: "Caught Nixie's set",
    reward: 200,
    win: true,
    relaxed: 'Just get out on the pool deck',
  },
];

export const mission = (id: MissionId): Mission => MISSIONS.find((m) => m.id === id)!;

/** Seconds stuck on the current win mission before it relaxes (and may be skipped). */
export const RELAX_AFTER = 600;
/** Seconds on the pool deck while she's on for her set to count. */
export const NIXIE_DWELL = 6;
/** A Porkbelly win counts at this many times the bet. */
export const PIGGY_MULT = 5;

export interface MissionState {
  done: MissionId[];
  skipped: MissionId[];
  relaxed: MissionId[];
  /** Counts toward `need` (wins; dollars won for 'winnings'). */
  progress: Partial<Record<MissionId, number>>;
  /** Paid already (a reward goes once). */
  rewarded: MissionId[];
  /** Seconds on the current mission without finishing it. */
  stuck: number;
  /** Which mission `stuck` is counting. */
  stuckOn: MissionId | null;
}

/** A fresh night: every load starts here. */
export const freshMissions = (): MissionState => ({ done: [], skipped: [], relaxed: [], progress: {}, rewarded: [], stuck: 0, stuckOn: null });

export type Game = 'craps' | 'roulette' | 'blackjack' | 'poker' | 'piggy' | 'slots';

/** What the missions listen for (main.ts, from the games' own settle hooks). */
export type MissionEvent =
  | { kind: 'checkin' }
  | { kind: 'zone'; zone: string }
  /** Your bag (luggage.ts) is in this area now: 'suite' once it's inside Suite 3201. */
  | { kind: 'bag'; zone: string }
  /** A round of yours settled. `profit`: what you won over your stake (craps: its winning bets' pay); `bet`: a slot's bet. */
  | { kind: 'result'; game: Game; staked: number; returned: number; profit?: number; bet?: number; straight?: boolean; showdown?: boolean; bonus?: boolean }
  /** You threw the dice at craps. */
  | { kind: 'throw' }
  | { kind: 'round' }
  /** On the pool deck while Nixie's on (NIXIE_DWELL s). */
  | { kind: 'nixie' };

const isRelaxed = (s: MissionState, id: MissionId) => s.relaxed.includes(id);
const closed = (s: MissionState, id: MissionId) => s.done.includes(id) || s.skipped.includes(id);

/** How many a mission needs now (relaxed: fewer). */
export function needOf(m: Mission, s: MissionState): number {
  return isRelaxed(s, m.id) && m.relaxedNeed ? m.relaxedNeed : (m.need ?? 1);
}

/**
 * What to do next: the first mission not done or skipped, passing an optional
 * one once anything after it is done. Null: the chain's over.
 */
export function currentMission(s: MissionState): Mission | null {
  for (let i = 0; i < MISSIONS.length; i++) {
    const m = MISSIONS[i];
    if (closed(s, m.id)) continue;
    if (m.optional && passed(s, i)) continue;
    return m;
  }
  return null;
}

/** An optional mission is passed by once something after it is done. */
function passed(s: MissionState, i: number) {
  return MISSIONS.slice(i + 1).some((x) => s.done.includes(x.id));
}

/** Optional and passed by (not done): drawn as a dash. */
export function isPassed(s: MissionState, id: MissionId): boolean {
  const i = MISSIONS.findIndex((m) => m.id === id);
  return !s.done.includes(id) && (s.skipped.includes(id) || (!!MISSIONS[i].optional && passed(s, i)));
}

/** "1/2", "$120/$300"; null for a one-off. */
export function progressText(m: Mission, s: MissionState): string | null {
  if (!m.need) return null;
  const n = needOf(m, s);
  const have = Math.min(n, s.progress[m.id] ?? 0);
  return m.dollars ? `$${Math.floor(have)}/$${n}` : `${have}/${n}`;
}

/** 0..1 toward done. */
export function progressFrac(m: Mission, s: MissionState): number {
  if (s.done.includes(m.id)) return 1;
  if (!m.need) return 0;
  return Math.min(1, (s.progress[m.id] ?? 0) / needOf(m, s));
}

/** The title with its count and any relaxing: "Win $300 at the games tonight $120/$300". */
export function missionLine(m: Mission, s: MissionState): string {
  if (isRelaxed(s, m.id) && m.relaxed && !m.need) return `${m.relaxed} (relaxed)`;
  const title = isRelaxed(s, m.id) && m.need ? `${m.title} (relaxed)` : m.title;
  const p = !s.done.includes(m.id) ? progressText(m, s) : null;
  return p ? `${title} ${p}` : title;
}

/** May it be skipped now (from the Goals card): optional ones, and any that has relaxed. */
export function canSkip(s: MissionState, id: MissionId): boolean {
  const m = mission(id);
  return !closed(s, id) && (!!m.optional || isRelaxed(s, id));
}

export function skip(s: MissionState, id: MissionId): MissionState {
  if (!canSkip(s, id)) return s;
  return { ...s, skipped: [...s.skipped, id], stuck: 0, stuckOn: null };
}

export interface MissionOutcome {
  state: MissionState;
  /** Newly done, in list order. */
  completed: MissionId[];
}

/** Profit of a settled round: its own say (craps), else what came back over the stake. */
const profitOf = (e: Extract<MissionEvent, { kind: 'result' }>) => Math.max(0, e.profit ?? e.returned - e.staked);

/** Apply an event: progress, and whatever it finishes. */
export function missionEvent(s: MissionState, e: MissionEvent): MissionOutcome {
  const add: Partial<Record<MissionId, number>> = {};
  const hit = new Set<MissionId>();
  const relaxed = (id: MissionId) => isRelaxed(s, id);
  switch (e.kind) {
    case 'checkin':
      hit.add('checkin');
      break;
    case 'bag':
      // Only the bag in the room counts (walking up there without it doesn't).
      if (e.zone === 'suite') hit.add('room');
      break;
    case 'zone':
      if (e.zone === 'pool' && relaxed('pool')) hit.add('pool');
      break;
    case 'throw':
      if (relaxed('craps')) hit.add('craps');
      break;
    case 'round':
      // (Buying the boys a round: no mission of its own any more; the Last Night's bar still counts it.)
      break;
    case 'nixie':
      hit.add('pool');
      break;
    case 'result': {
      const profit = profitOf(e);
      const won = profit > 0;
      if (profit > 0) add.winnings = profit;
      switch (e.game) {
        case 'craps':
          if (won) hit.add('craps');
          break;
        case 'piggy': {
          const bet = e.bet ?? e.staked;
          if (e.bonus || (bet > 0 && e.returned >= bet * PIGGY_MULT) || (relaxed('piggy') && e.returned > 0)) hit.add('piggy');
          break;
        }
        case 'blackjack':
          if (won || (relaxed('blackjack') && e.staked > 0 && e.returned >= e.staked)) hit.add('blackjack');
          break;
        case 'roulette':
          // A straight-up number hit counts even if other bets on the spin lost.
          if (won || (e.straight && e.returned > 0) || (relaxed('roulette') && e.returned > 0)) hit.add('roulette');
          break;
        case 'poker':
          if (won || (relaxed('poker') && e.showdown)) hit.add('poker');
          break;
        case 'slots':
          break;
      }
      break;
    }
  }
  let progress = s.progress;
  for (const [id, n] of Object.entries(add) as [MissionId, number][]) {
    if (closed(s, id)) continue;
    progress = { ...progress, [id]: (progress[id] ?? 0) + n };
  }
  const next: MissionState = progress === s.progress ? s : { ...s, progress };
  for (const m of MISSIONS) if (m.need && (progress[m.id] ?? 0) >= needOf(m, next)) hit.add(m.id);
  const completed = MISSIONS.filter((m) => hit.has(m.id) && !closed(s, m.id)).map((m) => m.id);
  if (!completed.length) return { state: next, completed };
  return { state: { ...next, done: [...next.done, ...completed], stuck: completed.includes(next.stuckOn as MissionId) ? 0 : next.stuck }, completed };
}

/**
 * Time passing on the current mission: after RELAX_AFTER s stuck on a win
 * mission, it relaxes (returned as `relaxedNow`; a count already reached then
 * completes it). Only counts while the game's started (the caller's say).
 */
export function tickMissions(s: MissionState, dt: number): { state: MissionState; relaxedNow: MissionId | null; completed: MissionId[] } {
  const cur = currentMission(s);
  if (!cur) return { state: s, relaxedNow: null, completed: [] };
  const stuck = cur.id === s.stuckOn ? s.stuck + dt : dt;
  let state: MissionState = { ...s, stuck, stuckOn: cur.id };
  if (!cur.win || stuck < RELAX_AFTER || isRelaxed(s, cur.id)) return { state, relaxedNow: null, completed: [] };
  state = { ...state, relaxed: [...state.relaxed, cur.id] };
  // A count already past the relaxed need: done now.
  if (cur.need && (state.progress[cur.id] ?? 0) >= needOf(cur, state)) {
    return { state: { ...state, done: [...state.done, cur.id], stuck: 0 }, relaxedNow: cur.id, completed: [cur.id] };
  }
  return { state, relaxedNow: cur.id, completed: [] };
}

/** The reward to pay for a completion, once: 0 if it's been paid. */
export function claimReward(s: MissionState, id: MissionId): { state: MissionState; amount: number } {
  if (s.rewarded.includes(id) || !s.done.includes(id)) return { state: s, amount: 0 };
  return { state: { ...s, rewarded: [...s.rewarded, id] }, amount: mission(id).reward };
}
