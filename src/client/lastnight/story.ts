/**
 * The Last Night: the whole game. Palazzo Lago is imploded at first light and
 * you're there for its last night, from the moment you arrive. One list of
 * goodbyes (GOALS), in the order the night tends to flow (any order counts):
 * each one is a single thing to do, and the one event that does it ticks the
 * goal, hands you its keepsake (a staff member's farewell, a line from the
 * crew) and pays its chips, once. Three secrets on top. The sky lightens as
 * the list fills; the ending depends on how much of it you did.
 *
 * One task per goal (never "win two"): the $300 is the only count, a running
 * total of what you win at the games. Stuck on the suggested goal a long while
 * (RELAX_AFTER s): it relaxes (an easier condition counts for a win) and may
 * be skipped. Your room is optional (passed over in the suggestions once
 * you've moved on, still on the list, skippable any time).
 *
 * Pure: no Three.js, no DOM, nothing saved (every load is a fresh night).
 */

export type GoalId =
  | 'checkin'
  | 'room'
  | 'craps'
  | 'piggy'
  | 'blackjack'
  | 'roulette'
  | 'poker'
  | 'bar'
  | 'piano'
  | 'boutique'
  | 'food'
  | 'arcade'
  | 'bowling'
  | 'winnings'
  | 'pool';
export type SecretId = 'fight' | 'swim' | 'sign';
export type KeepId = GoalId | SecretId;
export type CrewName = 'Rocco' | 'Dev' | 'Mikey';

/** A keepsake: what you're handed, by whom and with what words, and what the crew says. */
export interface Keepsake {
  id: KeepId;
  /** Where it happens, as the player knows the place. */
  place: string;
  /** The elevator floor it's on (G, C, M, B, 32; ? anywhere). */
  floor: string;
  /** The keepsake itself. */
  name: string;
  /** Who hands it over, and what they say (a caption: staff farewells are text). */
  staff: string;
  staffLine: string;
  /** Who of the crew says what (spoken once recorded: scripts/voice-lines.ts; a caption until then). */
  crew: CrewName;
  crewLine: string;
  /** The crew's nudge toward it (a caption until recorded). */
  hint: string;
  secret?: boolean;
}

/** A goal on the night's list, with its keepsake. */
export interface Goal extends Keepsake {
  id: GoalId;
  /** What to do, in full (the objective line, the Goals panel): "Win a hand of blackjack". */
  title: string;
  /** The short line on the watch's list (about 16 characters). */
  watch: string;
  /** One line of why, in the crew's voice: text only. */
  why: string;
  /** Where: "Craps table · Casino floor". */
  where: string;
  /** Said when it's done ("Won at craps"). */
  done: string;
  /** Chips paid once on completion. */
  reward: number;
  /** Passed over in the suggestions once something after it is done (still on the list, skippable any time). */
  optional?: boolean;
  /** A count to reach (dollars won); absent: one thing to do. */
  need?: number;
  relaxedNeed?: number;
  dollars?: boolean;
  /** Wants a win (or something that can be eased): relaxes to `relaxed` after RELAX_AFTER s stuck. */
  relaxed?: string;
}

export const GOALS: readonly Goal[] = [
  {
    id: 'checkin', title: 'Check in at the front desk', watch: 'Check in', where: 'Front desk · Lobby', place: 'Front desk', floor: 'G', done: 'Checked in', reward: 50,
    why: 'Valet: Get your key card first. Nothing in the Palazzo opens without one.',
    name: 'The last key card', staff: 'Clerk', staffLine: "Thirty-one years of check-ins and you're the last. Welcome to Palazzo Lago.",
    crew: 'Rocco', crewLine: "Phones on silent. Nobody sleeps. It's the last night, we owe it that.", hint: 'We never even checked in properly. Front desk, come on.',
  },
  {
    id: 'room', title: 'Take your bag up to Suite 3201', watch: 'Bag to Suite 3201', where: 'Floor 32 · take the lifts', place: 'Suite 3201', floor: '32', done: "Your bag's in the suite", reward: 50, optional: true,
    why: 'Mikey: Floor 32. Roll your bag up there and see the view one last time.',
    relaxed: 'Just get up to Suite 3201',
    name: 'The door number', staff: 'Housekeeper', staffLine: "Take your time with the view, hon. Nobody's checking in after you.",
    crew: 'Mikey', crewLine: 'They said no fixtures. This is a souvenir.', hint: 'We should see the view from the suite one last time.',
  },
  {
    id: 'craps', title: 'Win a bet at craps', watch: 'Win at craps', where: 'Craps table · Casino floor', place: 'Craps', floor: 'C', done: 'Won at craps', reward: 150,
    why: 'Rocco: Pass line, then roll. A seven or eleven straight off, or make your point.',
    relaxed: 'Just shoot the dice once',
    name: 'The cancelled dice', staff: 'Stickman', staffLine: "Last dice this table will ever see. They're yours, drilled and done.",
    crew: 'Mikey', crewLine: 'He rolled the last dice in the Palazzo!', hint: 'Somebody has to shoot the last dice at craps. Might as well be you.',
  },
  {
    id: 'piggy', title: 'Hit 5× your bet on Porkbelly Payday', watch: 'Porkbelly 5×', where: 'Casino floor, with the slots', place: 'Porkbelly Payday', floor: 'C', done: 'The piggy paid out', reward: 150,
    why: "Dev: The piggy slot's been eating quarters all night. Make it pay you back.",
    relaxed: 'Any win on Porkbelly Payday',
    name: "The pig's last payout ticket", staff: 'Slot attendant', staffLine: "Last ticket this pig ever prints. Frame it. She owes this town plenty.",
    crew: 'Dev', crewLine: 'Told you the pig owed us.', hint: "The piggy slot's been eating quarters all night. One good hit on Porkbelly.",
  },
  {
    id: 'blackjack', title: 'Win a hand of blackjack', watch: 'Win at blackjack', where: 'Blackjack tables · Casino floor', place: 'Blackjack', floor: 'C', done: 'Beat the dealer', reward: 200,
    why: 'Mikey: Hit on twelve, stand on seventeen. Beat the dealer once.',
    relaxed: 'A push counts too',
    name: 'The cut card from the last shoe', staff: 'Dealer', staffLine: "Last shoe I'll ever deal in here. Keep the cut card. You beat me fair.",
    crew: 'Mikey', crewLine: 'Twelve, hit. Seventeen, stand. I am a genius.', hint: "We haven't beaten a blackjack dealer yet. One hand, that's all."},
  {
    id: 'roulette', title: 'Win a spin at roulette', watch: 'Win at roulette', where: 'Roulette wheel · Casino floor', place: 'Roulette', floor: 'C', done: 'The wheel came good', reward: 200,
    why: 'Dev: Red, black, your lucky number. One win is all we need.',
    relaxed: 'Any money back from a spin counts',
    name: 'The last ball', staff: 'Croupier', staffLine: 'For the last time: winner. Keep the ball.',
    crew: 'Dev', crewLine: "Told you. It's always your number.", hint: "We haven't won a spin at roulette yet. Last chance, wheel's going.",
  },
  {
    id: 'poker', title: 'Win a pot or play to a showdown at poker', watch: 'Poker pot', where: 'Poker room · west wall', place: 'Poker room', floor: 'C', done: 'Played the last hands', reward: 250,
    why: 'Mikey: The regulars think we are tourists. Take one pot off them, or at least see a showdown.',
    relaxed: 'Play any hand through',
    name: 'The dealer button', staff: 'Dealer', staffLine: 'Last hand in this room. Ever. Make it a good one.',
    crew: 'Mikey', crewLine: "All in. It's the last hand, what's it gonna do, keep my money?", hint: 'The poker room is dealing its last hands. Sit in for one.',
  },
  {
    id: 'bar', title: 'Hand Rocco, Dev or Mikey a drink at Bar Lago', watch: 'Drink to the crew', where: 'Bar Lago · Casino floor', place: 'Bar Lago', floor: 'C', done: 'A drink for the boys', reward: 100,
    why: 'Rocco: Last call at Bar Lago. Buy a drink and hand it to one of us.',
    name: 'The last-call bell', staff: 'Bartender', staffLine: "Twenty-two years I've rung this. Here. It's yours.",
    crew: 'Rocco', crewLine: 'To the Palazzo. And to us.', hint: 'Last call at Bar Lago. Get a drink and hand it to one of us.',
  },
  {
    id: 'piano', title: 'Tip the pianist, or play a few bars', watch: 'The piano man', where: 'Grand piano · Casino floor', place: 'Grand piano', floor: 'C', done: 'Said goodbye to the piano man', reward: 100,
    why: "Dev: He's played that piano every night for years. Tip him, or sit down and play.",
    name: 'His sheet music', staff: 'Pianist', staffLine: 'I played this on my first night here. Seems right to play it on the last.',
    crew: 'Dev', crewLine: "...It's just a building. Shut up. I'm fine.", hint: 'Has anyone said goodbye to the piano man?',
  },
  {
    id: 'boutique', title: 'Buy and wear shades and a hat from Lago Luxe', watch: 'Shades and a hat', where: 'Lago Luxe · Promenade', place: 'Lago Luxe', floor: 'M', done: 'Dressed for it', reward: 100,
    why: "Dev: The boutique's selling everything off. Shades and a hat, let's go.",
    name: 'The window fedora', staff: 'Simone', staffLine: 'Take the one from the window. Nobody else gets to wear it now.',
    crew: 'Dev', crewLine: 'You look like a guy who owns a boat.', hint: "The boutique's selling everything off. Shades and a hat, let's go.",
  },
  {
    id: 'food', title: 'Eat something from a food court counter', watch: 'Food court bite', where: 'Food court · Promenade', place: 'Food court', floor: 'M', done: 'Ate at the food court', reward: 100,
    why: "Rocco: The kitchens are giving it all away up on the Promenade. Pizza, burgers, noodles, gelato: pick one.",
    name: 'The last order ticket', staff: 'Tony', staffLine: 'Last pie out of this oven. Nobody pays tonight.',
    crew: 'Rocco', crewLine: 'Best free slice I ever had.', hint: 'The kitchens are giving it all away up on the Promenade. Grab a bite.',
  },
  {
    id: 'arcade', title: 'Set a high score, or win at the claw', watch: 'Arcade score', where: 'Lago Arcade · Promenade', place: 'Lago Arcade', floor: 'M', done: 'On the board forever', reward: 100,
    why: 'Mikey: They print the high-score boards tonight and frame them. Get us on one.',
    name: 'The final high scores', staff: 'Attendant', staffLine: 'These boards get printed tonight and framed. You made it on.',
    crew: 'Mikey', crewLine: 'Three letters. Forever.', hint: 'Get our initials on an arcade board before they print them.',
  },
  {
    id: 'bowling', title: 'Bowl a strike, or finish a game', watch: 'Strike or a game', where: 'Palazzo Lanes · floor 3', place: 'Palazzo Lanes', floor: 'B', done: 'Bowled the last frames', reward: 150,
    why: "Rocco: The league's bowling its last game downstairs. One strike, or a whole game.",
    name: 'A pin from the last strike', staff: 'League regular', staffLine: 'Thursday nights for nineteen years. Here, sign it with us.',
    crew: 'Rocco', crewLine: 'Shoes are rentals. Dignity is not.', hint: "The Lanes, the league's bowling its last game. One strike.",
  },
  {
    id: 'winnings', title: 'Win $300 at the games tonight', watch: 'Win $300', where: 'Any game · Casino floor', place: 'The cage', floor: 'C', done: 'Three hundred up', reward: 250,
    why: 'Rocco: Every win at any table or slot counts. Get us to three hundred.',
    need: 300, relaxedNeed: 150, dollars: true, relaxed: '$150 won counts',
    name: "The cage's last receipt", staff: 'Cashier', staffLine: 'Last big cash-out this cage ever writes. Three hundred. Spend it somewhere that stays standing.',
    crew: 'Rocco', crewLine: 'Three hundred! Drinks on us. ...Drinks are free. Still.', hint: "We're not three hundred up yet. Any table, any slot, it all counts.",
  },
  {
    id: 'pool', title: "Front row for Nixie Vale's set", watch: "Nixie's front row", where: 'Pool deck · through the casino', place: 'Pool deck', floor: 'C', done: "Front row for Nixie's set", reward: 200,
    why: "Dev: She's the whole reason I booked this trip. Front row when she's on, the board by the stage counts down.",
    relaxed: 'Just get out on the pool deck',
    name: "Nixie's setlist", staff: 'Nixie Vale', staffLine: 'This stage gave me my start. Thank you for the send-off.',
    crew: 'Dev', crewLine: "Front row. Told you it'd happen.", hint: "Nixie's playing her farewell set out at the pool. Front row or it didn't happen.",
  },
];

export const SECRET_KEEPSAKES: readonly Keepsake[] = [
  { id: 'fight', place: 'Wherever it started', floor: '?', name: 'A torn glove', staff: 'Vinnie', staffLine: "Twenty years I've wanted to do that. No hard feelings. There's no tomorrow.", crew: 'Mikey', crewLine: 'Okay. We never speak of this.', hint: '', secret: true },
  { id: 'swim', place: 'Pool deck', floor: 'C', name: 'A life ring', staff: 'Nobody', staffLine: "There's no one left to tell you not to.", crew: 'Dev', crewLine: 'My phone was in that jacket.', hint: '', secret: true },
  { id: 'sign', place: 'Porte-cochère', floor: 'G', name: 'The A from LAGO', staff: 'Crane operator', staffLine: "That letter's yours if you can carry it.", crew: 'Rocco', crewLine: "We are not taking that on the plane. ...We're taking that on the plane.", hint: '', secret: true },
];

/** Every keepsake: the goals' and the secrets'. */
export const KEEPSAKES: readonly Keepsake[] = [...GOALS, ...SECRET_KEEPSAKES];
export const GOAL_IDS = GOALS.map((g) => g.id);
export const SECRETS = SECRET_KEEPSAKES.map((k) => k.id as SecretId);
export const goal = (id: GoalId): Goal => GOALS.find((g) => g.id === id)!;
export const keepsake = (id: KeepId): Keepsake => KEEPSAKES.find((k) => k.id === id)!;
export const isGoal = (id: string): id is GoalId => (GOAL_IDS as string[]).includes(id);

/** The food court's counters (any one of them counts). */
export const COUNTERS = ['pizza', 'burger', 'noodles', 'gelato'] as const;
export type Counter = (typeof COUNTERS)[number];

/** Seconds stuck on the suggested goal before it relaxes (and may be skipped). */
export const RELAX_AFTER = 600;
/** A Porkbelly win counts at this many times the bet. */
export const PIGGY_MULT = 5;
/** Goals done before the sign comes down (the sky has started to turn). */
export const SIGN_AFTER = 10;
/** The endings' thresholds (goals done). */
export const LAST_CALL_AT = 6;
export const CLOSED_AT = 12;

export interface NightState {
  /** Goals done, in the order you did them. */
  done: GoalId[];
  skipped: GoalId[];
  relaxed: GoalId[];
  /** Counts toward `need` (dollars won for 'winnings'). */
  progress: Partial<Record<GoalId, number>>;
  /** Paid already (a reward goes once). */
  rewarded: GoalId[];
  /** Seconds on the suggested goal without finishing it, and which goal that is. */
  stuck: number;
  stuckOn: GoalId | null;
  /** Secrets found, in order. */
  secrets: SecretId[];
  /** The night's over (the credits rolled): nothing more to earn. */
  ended: boolean;
}

/** A fresh night: every load starts here. */
export const freshNight = (): NightState => ({ done: [], skipped: [], relaxed: [], progress: {}, rewarded: [], stuck: 0, stuckOn: null, secrets: [], ended: false });

export type Game = 'craps' | 'roulette' | 'blackjack' | 'poker' | 'piggy' | 'slots';

/** What the night listens for (main.ts and LastNight's own polling). */
export type NightEvent =
  | { kind: 'checkin' }
  /** You're in this area now (casino.ts envZoneAt). */
  | { kind: 'zone'; zone: string }
  /** Your bag (luggage.ts) is in this area: 'suite' once it's inside Suite 3201. */
  | { kind: 'bag'; zone: string }
  /** A round of yours settled. `profit`: what you won over your stake (craps: its winning bets' pay); `bet`: a slot's bet. */
  | { kind: 'result'; game: Game; staked: number; returned: number; profit?: number; bet?: number; straight?: boolean; showdown?: boolean; bonus?: boolean }
  /** You threw the dice at craps. */
  | { kind: 'throw' }
  /** A drink you bought, handed to one of the crew (or a round for them at the bar). */
  | { kind: 'round' }
  | { kind: 'pianoTip' }
  | { kind: 'pianoPlayed' }
  | { kind: 'wearing'; shades: boolean; hat: boolean }
  | { kind: 'ate'; counter: string }
  | { kind: 'highScore' }
  | { kind: 'claw' }
  | { kind: 'strike' }
  | { kind: 'bowlGame' }
  /** A few seconds in the front row while Nixie's on. */
  | { kind: 'concertFront' }
  /** A while at the DJ decks. */
  | { kind: 'decks' }
  | { kind: 'fightWon' }
  | { kind: 'swim' }
  | { kind: 'outFront' };

const isRelaxed = (s: NightState, id: GoalId) => s.relaxed.includes(id);
export const closed = (s: NightState, id: GoalId) => s.done.includes(id) || s.skipped.includes(id);

/** How many a goal needs now (relaxed: fewer). */
export function needOf(g: Goal, s: NightState): number {
  return isRelaxed(s, g.id) && g.relaxedNeed ? g.relaxedNeed : (g.need ?? 1);
}

/** An optional goal is passed over once something after it in the list is done. */
function passed(s: NightState, i: number) {
  return GOALS.slice(i + 1).some((x) => s.done.includes(x.id));
}

/**
 * What the crew suggests now: the first goal not done or skipped, in the
 * night's usual flow, passing an optional one once you've moved on (it comes
 * back when it's all that's left). Null: everything's done.
 */
export function currentGoal(s: NightState): Goal | null {
  let fallback: Goal | null = null;
  for (let i = 0; i < GOALS.length; i++) {
    const g = GOALS[i];
    if (closed(s, g.id)) continue;
    if (g.optional && passed(s, i)) {
      fallback ??= g;
      continue;
    }
    return g;
  }
  return fallback;
}

/** "$120/$300"; null for a one-off. */
export function progressText(g: Goal, s: NightState): string | null {
  if (!g.need) return null;
  const n = needOf(g, s);
  const have = Math.min(n, s.progress[g.id] ?? 0);
  return g.dollars ? `$${Math.floor(have)}/$${n}` : `${have}/${n}`;
}

/** 0..1 toward done. */
export function progressFrac(g: Goal, s: NightState): number {
  if (s.done.includes(g.id)) return 1;
  if (!g.need) return 0;
  return Math.min(1, (s.progress[g.id] ?? 0) / needOf(g, s));
}

/** The title with its count and any relaxing: "Win $300 at the games tonight $120/$300". */
export function goalLine(g: Goal, s: NightState): string {
  if (isRelaxed(s, g.id) && g.relaxed && !g.need) return `${g.relaxed} (relaxed)`;
  const title = isRelaxed(s, g.id) && g.need ? `${g.title} (relaxed)` : g.title;
  const p = !s.done.includes(g.id) ? progressText(g, s) : null;
  return p ? `${title} ${p}` : title;
}

/** What's said when a goal relaxes (the toast; VR: the strip up high, two lines at most). */
export function relaxedNote(g: Goal): string {
  return g.relaxed ? `Easier now: ${g.relaxed}. Or skip it (Goals).` : `Not feeling it? Skip "${g.watch}" (Goals).`;
}

/** May it be skipped now (the Goals panel, the wrist menu): your room any time, and any goal once it's relaxed. */
export function canSkip(s: NightState, id: GoalId): boolean {
  return !s.ended && !closed(s, id) && (!!goal(id).optional || isRelaxed(s, id));
}

export function skip(s: NightState, id: GoalId): NightState {
  if (!canSkip(s, id)) return s;
  return { ...s, skipped: [...s.skipped, id], stuck: 0, stuckOn: null };
}

export interface NightOutcome {
  state: NightState;
  /** Goals newly done, in list order (each with its keepsake). */
  completed: GoalId[];
  /** A secret newly found. */
  secret: SecretId | null;
}

/** Profit of a settled round: its own say (craps), else what came back over the stake. */
const profitOf = (e: Extract<NightEvent, { kind: 'result' }>) => Math.max(0, e.profit ?? e.returned - e.staked);

/** Which goal an event does (before checking what's already done), if any; the $300 is counted apart. */
export function goalFor(e: NightEvent, s: NightState): GoalId | null {
  const relaxed = (id: GoalId) => isRelaxed(s, id);
  switch (e.kind) {
    case 'checkin':
      return 'checkin';
    case 'bag':
      // Only the bag in the suite counts (walking up there without it doesn't, until it's relaxed).
      return e.zone === 'suite' ? 'room' : null;
    case 'zone':
      if (e.zone === 'suite' && relaxed('room')) return 'room';
      if (e.zone === 'pool' && relaxed('pool')) return 'pool';
      return null;
    case 'throw':
      return relaxed('craps') ? 'craps' : null;
    case 'round':
      return 'bar';
    case 'pianoTip':
    case 'pianoPlayed':
      return 'piano';
    case 'wearing':
      return e.shades && e.hat ? 'boutique' : null;
    case 'ate':
      return (COUNTERS as readonly string[]).includes(e.counter) ? 'food' : null;
    case 'highScore':
    case 'claw':
      return 'arcade';
    case 'strike':
    case 'bowlGame':
      return 'bowling';
    case 'concertFront':
    case 'decks':
      return 'pool';
    case 'result': {
      const won = profitOf(e) > 0;
      switch (e.game) {
        case 'craps':
          return won ? 'craps' : null;
        case 'piggy': {
          const bet = e.bet ?? e.staked;
          return e.bonus || (bet > 0 && e.returned >= bet * PIGGY_MULT) || (relaxed('piggy') && e.returned > 0) ? 'piggy' : null;
        }
        case 'blackjack':
          return won || (relaxed('blackjack') && e.staked > 0 && e.returned >= e.staked) ? 'blackjack' : null;
        case 'roulette':
          // A straight-up number hit counts even if other bets on the spin lost.
          return won || (e.straight && e.returned > 0) || (relaxed('roulette') && e.returned > 0) ? 'roulette' : null;
        case 'poker':
          return won || e.showdown || (relaxed('poker') && e.staked > 0) ? 'poker' : null;
        case 'slots':
          return null;
      }
      return null;
    }
    case 'fightWon':
    case 'swim':
    case 'outFront':
      return null;
  }
}

/** Which secret an event finds, if any. */
export function secretFor(e: NightEvent, s: NightState): SecretId | null {
  if (e.kind === 'fightWon') return 'fight';
  if (e.kind === 'swim') return 'swim';
  if (e.kind === 'outFront') return s.done.length >= SIGN_AFTER ? 'sign' : null;
  return null;
}

/** Apply an event: progress, and the goal (or secret) it does. Nothing after the night's over. */
export function nightEvent(s: NightState, e: NightEvent): NightOutcome {
  if (s.ended) return { state: s, completed: [], secret: null };
  let state = s;
  const hit = new Set<GoalId>();
  const g = goalFor(e, s);
  if (g) hit.add(g);
  // The $300: every win at the games adds up.
  if (e.kind === 'result') {
    const profit = profitOf(e);
    if (profit > 0 && !closed(s, 'winnings')) state = { ...state, progress: { ...state.progress, winnings: (state.progress.winnings ?? 0) + profit } };
  }
  for (const x of GOALS) if (x.need && (state.progress[x.id] ?? 0) >= needOf(x, state)) hit.add(x.id);
  const completed = GOALS.filter((x) => hit.has(x.id) && !closed(s, x.id)).map((x) => x.id);
  if (completed.length) state = { ...state, done: [...state.done, ...completed], stuck: completed.includes(state.stuckOn as GoalId) ? 0 : state.stuck };
  const sec = secretFor(e, s);
  const secret = sec && !s.secrets.includes(sec) ? sec : null;
  if (secret) state = { ...state, secrets: [...state.secrets, secret] };
  return { state, completed, secret };
}

/**
 * Time passing on the suggested goal: after RELAX_AFTER s stuck on it, it
 * relaxes (an easier condition, if it has one; and it may be skipped). A
 * count already past the relaxed need completes it.
 */
export function tickNight(s: NightState, dt: number): { state: NightState; relaxedNow: GoalId | null; completed: GoalId[] } {
  const cur = s.ended ? null : currentGoal(s);
  if (!cur) return { state: s, relaxedNow: null, completed: [] };
  const stuck = cur.id === s.stuckOn ? s.stuck + dt : dt;
  let state: NightState = { ...s, stuck, stuckOn: cur.id };
  if (stuck < RELAX_AFTER || isRelaxed(s, cur.id)) return { state, relaxedNow: null, completed: [] };
  state = { ...state, relaxed: [...state.relaxed, cur.id] };
  if (cur.need && (state.progress[cur.id] ?? 0) >= needOf(cur, state)) {
    return { state: { ...state, done: [...state.done, cur.id], stuck: 0 }, relaxedNow: cur.id, completed: [cur.id] };
  }
  return { state, relaxedNow: cur.id, completed: [] };
}

/** The reward to pay for a completion, once: 0 if it's been paid. */
export function claimReward(s: NightState, id: GoalId): { state: NightState; amount: number } {
  if (s.rewarded.includes(id) || !s.done.includes(id)) return { state: s, amount: 0 };
  return { state: { ...s, rewarded: [...s.rewarded, id] }, amount: goal(id).reward };
}

/** Every keepsake you hold, goals then secrets, in the order you got them. */
export const kept = (s: NightState): KeepId[] => [...s.done, ...s.secrets];
export const goalsDone = (s: NightState) => s.done.length;
export const secretsFound = (s: NightState) => s.secrets.length;
/** Goals still open (not done or skipped). */
export const goalsLeft = (s: NightState) => GOALS.filter((g) => !closed(s, g.id)).length;

/** Every goal done or skipped (the secrets are a bonus): the demolition is moved up. */
export const everythingDone = (s: NightState) => !s.ended && goalsLeft(s) === 0;

/** How far toward first light, 0 (deep night) to 1 (first light): the list, done or skipped. */
export function dawn(s: NightState): number {
  // A finished night is over: the next load is night again (the finale itself brings the dawn up).
  if (s.ended) return 0;
  return (GOALS.length - goalsLeft(s)) / GOALS.length;
}

export function skyLabel(s: NightState): string {
  const n = GOALS.length - goalsLeft(s);
  if (n === 0) return 'Deep night';
  if (n >= GOALS.length) return 'First light';
  if (n >= SIGN_AFTER) return 'The sky is turning';
  if (n >= 5) return 'Past the middle of the night';
  return 'The night is young';
}

export type Ending = 'passing' | 'lastcall' | 'closed';
export const ENDINGS: Record<Ending, { title: string; line: string }> = {
  passing: { title: 'Passing Through', line: "You watched it fall with a handful of things. Rocco: \"We should've stayed for the piano guy.\"" },
  lastcall: { title: 'Last Call', line: 'A good goodbye. On the plane the crew passes the box around and argues about which room was best.' },
  closed: { title: 'Closed the Place Down', line: 'You were there for nearly every last moment. The boys will talk about this one for years.' },
};

/** The ending, by how much of the list you did (skipped ones don't count). */
export function ending(s: NightState): Ending {
  const n = goalsDone(s);
  return n >= CLOSED_AT ? 'closed' : n >= LAST_CALL_AT ? 'lastcall' : 'passing';
}

/** Chips for reaching an ending's threshold, and what the moment says. */
export const MILESTONE_REWARD = 250;
export const MILESTONES: Record<number, string> = { [LAST_CALL_AT]: 'LAST CALL ENDING UNLOCKED', [CLOSED_AT]: 'CLOSED THE PLACE DOWN UNLOCKED', [GOALS.length]: 'EVERY ROOM SAID GOODBYE' };
/** Chips for a secret. */
export const SECRET_REWARD = 100;

/** The elevator floors (Keepsake.floor) as the lift panel reads them (areas/liftlogic.ts). */
export const FLOOR_NAMES: Record<string, string> = { G: 'Lobby', C: 'Casino floor', M: 'Promenade', B: 'Palazzo Lanes, floor 3', '32': 'Floor 32', '?': 'Anywhere' };

/**
 * The night begins (lastnight/index.ts): as you walk in, the crew tells
 * you what tonight is. Spoken lines only play once recorded (crew.say
 * recordedOnly): a caption until then. The card text is the HUD's.
 */
export const INTRO = {
  title: 'THE LAST NIGHT',
  /** VR: one message up high, two lines at most. */
  card: '★ The Last Night: it all comes down at first light. Your watch has the list.',
  /** A screen: the card up top, with the title. */
  cardScreen: 'Palazzo Lago is imploded at first light. Say goodbye to every room: the list is under Goals (N).',
  /** Recorded already (el_crew_rocco). */
  lead: { who: 'Rocco' as CrewName, line: "Somebody said they're blowing this place up at first light. Last night, boys." },
  /** New (to record, el_crew_mikey): a caption until it is. */
  list: { who: 'Mikey' as CrewName, line: 'Every room in this place gets a proper goodbye. I made a list.' },
  /** Recorded already (el_crew_dev). */
  close: { who: 'Dev' as CrewName, line: 'Checking boxes tonight!' },
} as const;
