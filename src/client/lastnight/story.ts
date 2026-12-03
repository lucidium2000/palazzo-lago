/**
 * The Last Night: the resort's farewell before it's imploded at first light.
 *
 * Open world first: none of this does anything until the player starts the
 * night (the demolition notice at the front desk, or the menu). Once started,
 * every room gives its goodbye when the player takes part in it, in any order,
 * with no clock: the sky follows the keepsakes, and the night ends only when
 * the player walks out the front and says so. Pure: no Three.js, no DOM.
 */

export type RoomId =
  | 'lobby'
  | 'boutique'
  | 'poker'
  | 'food'
  | 'pool'
  | 'arcade'
  | 'bowling'
  | 'piano'
  | 'craps'
  | 'roulette'
  | 'bar'
  | 'suite';
export type SecretId = 'fight' | 'swim' | 'sign';
export type KeepId = RoomId | SecretId;
export type CrewName = 'Rocco' | 'Dev' | 'Mikey';

export interface Keepsake {
  id: KeepId;
  /** Where it happens, as the player knows the place. */
  place: string;
  /** The elevator floor it's on (G, C, M, B, 32). */
  floor: string;
  /** The keepsake itself. */
  name: string;
  /** Who hands it over, and what they say. */
  staff: string;
  staffLine: string;
  crew: CrewName;
  crewLine: string;
  /** A nudge toward this room, said by the crew after a long wander. */
  hint: string;
  secret?: boolean;
}

export const KEEPSAKES: readonly Keepsake[] = [
  { id: 'lobby', place: 'Front desk', floor: 'G', name: 'The last key card', staff: 'Clerk', staffLine: "Thirty-one years of check-ins and you're the last. Welcome to Palazzo Lago.", crew: 'Rocco', crewLine: "Phones on silent. Nobody sleeps. It's the last night, we owe it that.", hint: "We never even checked in properly. Front desk, come on." },
  { id: 'boutique', place: 'Lago Luxe', floor: 'M', name: 'The window fedora', staff: 'Simone', staffLine: 'Take the one from the window. Nobody else gets to wear it now.', crew: 'Dev', crewLine: 'You look like a guy who owns a boat.', hint: "The boutique's selling everything off. Shades and a hat, let's go." },
  { id: 'poker', place: 'Poker room', floor: 'C', name: 'The dealer button', staff: 'Dealer', staffLine: 'Last hand in this room. Ever. Make it a good one.', crew: 'Mikey', crewLine: "All in. It's the last hand, what's it gonna do, keep my money?", hint: 'The poker room is dealing its last hands. Sit in for one.' },
  { id: 'food', place: 'Food court', floor: 'M', name: 'The last order ticket', staff: 'Tony', staffLine: 'Last pie out of this oven. Nobody pays tonight.', crew: 'Rocco', crewLine: 'Four counters, four stomachs. Done.', hint: "The kitchens are giving it all away up on the Promenade. One of everything." },
  { id: 'pool', place: 'Pool deck', floor: 'C', name: "Nixie's setlist", staff: 'Nixie Vale', staffLine: 'This stage gave me my start. Thank you for the send-off.', crew: 'Dev', crewLine: "Front row. Told you it'd happen.", hint: "Nixie's playing her farewell set out at the pool. Front row or it didn't happen." },
  { id: 'arcade', place: 'Lago Arcade', floor: 'M', name: 'The final high scores', staff: 'Attendant', staffLine: 'These boards get printed tonight and framed. You made it on.', crew: 'Mikey', crewLine: 'Three letters. Forever.', hint: 'Get our initials on an arcade board before they print them.' },
  { id: 'bowling', place: 'Palazzo Lanes', floor: 'B', name: 'A pin from the last strike', staff: 'League regular', staffLine: 'Thursday nights for nineteen years. Here, sign it with us.', crew: 'Rocco', crewLine: 'Shoes are rentals. Dignity is not.', hint: "The Lanes, downstairs. The league's bowling its last game." },
  { id: 'piano', place: 'Grand piano', floor: 'C', name: 'His sheet music', staff: 'Pianist', staffLine: 'I played this on my first night here. Seems right to play it on the last.', crew: 'Dev', crewLine: "...It's just a building. Shut up. I'm fine.", hint: "Has anyone said goodbye to the piano man?" },
  { id: 'craps', place: 'Craps', floor: 'C', name: 'The cancelled dice', staff: 'Stickman', staffLine: "Last dice this table will ever see. They're yours, drilled and done.", crew: 'Mikey', crewLine: 'He rolled the last dice in the Palazzo!', hint: 'Somebody has to shoot the last dice at craps. Might as well be you.' },
  { id: 'roulette', place: 'Roulette', floor: 'C', name: 'The last ball', staff: 'Croupier', staffLine: 'For the last time: winner. Keep the ball.', crew: 'Dev', crewLine: "Told you. It's always your number.", hint: "We haven't won a spin at roulette yet. Last chance, wheel's going." },
  { id: 'bar', place: 'Bar Lago', floor: 'C', name: 'The last-call bell', staff: 'Bartender', staffLine: "Twenty-two years I've rung this. Here. It's yours.", crew: 'Rocco', crewLine: 'To the Palazzo. And to us.', hint: "Last call at Bar Lago. Get a drink and hand it to one of us." },
  { id: 'suite', place: 'Suite 3201', floor: '32', name: 'The door number', staff: 'Housekeeper', staffLine: "Take your time, hon. Nobody's checking in after you.", crew: 'Mikey', crewLine: 'They said no fixtures. This is a souvenir.', hint: 'We should see the view from the suite one last time.' },
  { id: 'fight', place: 'Wherever it started', floor: '?', name: 'A torn glove', staff: 'Vinnie', staffLine: "Twenty years I've wanted to do that. No hard feelings. There's no tomorrow.", crew: 'Mikey', crewLine: 'Okay. We never speak of this.', hint: '', secret: true },
  { id: 'swim', place: 'Pool deck', floor: 'C', name: 'A life ring', staff: 'Nobody', staffLine: "There's no one left to tell you not to.", crew: 'Dev', crewLine: 'My phone was in that jacket.', hint: '', secret: true },
  { id: 'sign', place: 'Porte-cochère', floor: 'G', name: 'The A from LAGO', staff: 'Crane operator', staffLine: "That letter's yours if you can carry it.", crew: 'Rocco', crewLine: "We are not taking that on the plane. ...We're taking that on the plane.", hint: '', secret: true },
];

/**
 * What each room wants, said plainly (the watch's Goals card, the Goals panel):
 * worded from earns() below, so it's exactly what counts.
 */
export const ROOM_GOALS: Record<RoomId, string> = {
  lobby: 'Check in at the front desk',
  boutique: 'Buy and wear shades and a hat',
  poker: 'Win a pot, or play a hand to the showdown',
  food: 'Eat at all 4 food court counters',
  pool: "Front row for Nixie's set (or 20 s on the decks)",
  arcade: 'Set a high score, or win at the claw',
  bowling: 'Bowl a strike, or finish a game',
  piano: 'Tip the pianist, or play a few bars yourself',
  craps: 'Win a bet at craps (the last dice)',
  roulette: 'Win a spin at roulette (or a slot bonus)',
  bar: 'Hand Rocco, Dev or Mikey (your 3 friends) a drink from the bar',
  suite: 'Take in the view at the suite window',
};

export const ROOMS = KEEPSAKES.filter((k) => !k.secret).map((k) => k.id as RoomId);
export const SECRETS = KEEPSAKES.filter((k) => k.secret).map((k) => k.id as SecretId);
export const keepsake = (id: KeepId): Keepsake => KEEPSAKES.find((k) => k.id === id)!;

/** The four food court counters: one bite from each earns the food court's keepsake. */
export const COUNTERS = ['pizza', 'burger', 'noodles', 'gelato'] as const;
export type Counter = (typeof COUNTERS)[number];

/** Rooms kept before the sign comes down (the sky has started to lighten). */
export const SIGN_AFTER = 8;

export interface StoryState {
  /** The player has started the night. */
  started: boolean;
  /** Put down for now: no hints, no awards, the sky holds. */
  paused: boolean;
  /** The player walked out and watched it come down. */
  ended: boolean;
  kept: KeepId[];
  /** Counters eaten from (the food court's keepsake needs all four). */
  ate: Counter[];
}

/** A fresh, unstarted night: every load starts here (nothing is saved, lastnight/index.ts). */
export const freshState = (): StoryState => ({ started: false, paused: false, ended: false, kept: [], ate: [] });

/** The things that can happen in the resort that the story listens for. */
export type StoryEvent =
  | { kind: 'checkin' }
  | { kind: 'wearing'; shades: boolean; hat: boolean }
  | { kind: 'pokerHand'; won: boolean; showdown: boolean }
  | { kind: 'ate'; counter: Counter }
  | { kind: 'concertFront' }
  | { kind: 'decks' }
  | { kind: 'highScore' }
  | { kind: 'claw' }
  | { kind: 'strike' }
  | { kind: 'bowlGame' }
  | { kind: 'pianoTip' }
  | { kind: 'pianoPlayed' }
  /** You threw the dice at craps (no keepsake on its own: it wants a win). */
  | { kind: 'shot' }
  /** A bet of yours won at craps. */
  | { kind: 'crapsWin' }
  | { kind: 'rouletteWin' }
  | { kind: 'slotBonus' }
  | { kind: 'round' }
  | { kind: 'suiteWindow' }
  | { kind: 'fightWon' }
  | { kind: 'swim' }
  | { kind: 'outFront' };

/** Which keepsake an event earns, if any (before checking what's already kept). */
export function earns(e: StoryEvent, s: StoryState): KeepId | null {
  switch (e.kind) {
    case 'checkin':
      return 'lobby';
    case 'wearing':
      return e.shades && e.hat ? 'boutique' : null;
    case 'pokerHand':
      return e.won || e.showdown ? 'poker' : null;
    case 'ate': {
      const ate = new Set([...s.ate, e.counter]);
      return COUNTERS.every((c) => ate.has(c)) ? 'food' : null;
    }
    case 'concertFront':
    case 'decks':
      return 'pool';
    case 'highScore':
    case 'claw':
      return 'arcade';
    case 'strike':
    case 'bowlGame':
      return 'bowling';
    case 'pianoTip':
    case 'pianoPlayed':
      return 'piano';
    case 'shot':
      return null;
    case 'crapsWin':
      return 'craps';
    case 'rouletteWin':
    case 'slotBonus':
      return 'roulette';
    case 'round':
      return 'bar';
    case 'suiteWindow':
      return 'suite';
    case 'fightWon':
      return 'fight';
    case 'swim':
      return 'swim';
    case 'outFront':
      return s.kept.filter((k) => ROOMS.includes(k as RoomId)).length >= SIGN_AFTER ? 'sign' : null;
  }
}

export interface Outcome {
  state: StoryState;
  /** Newly earned, if anything. */
  earned: KeepId | null;
  /** A counter eaten from for the first time (progress toward the food court). */
  newCounter: Counter | null;
}

/** Apply an event. Nothing happens before the night is started, while it's paused, or after it ended. */
export function apply(s: StoryState, e: StoryEvent): Outcome {
  if (!s.started || s.paused || s.ended) return { state: s, earned: null, newCounter: null };
  let state = s;
  let newCounter: Counter | null = null;
  if (e.kind === 'ate' && !s.ate.includes(e.counter)) {
    newCounter = e.counter;
    state = { ...state, ate: [...state.ate, e.counter] };
  }
  const id = earns(e, s);
  if (!id || state.kept.includes(id)) return { state, earned: null, newCounter };
  return { state: { ...state, kept: [...state.kept, id] }, earned: id, newCounter };
}

export const roomsKept = (s: StoryState) => s.kept.filter((k) => ROOMS.includes(k as RoomId)).length;
export const secretsKept = (s: StoryState) => s.kept.filter((k) => SECRETS.includes(k as SecretId)).length;

/** How far toward first light, 0 (deep night) to 1 (first light). Unstarted: always night. */
export function dawn(s: StoryState): number {
  // A finished night is over: the next visit is night again (the finale itself brings the dawn up).
  if (!s.started || s.ended) return 0;
  return roomsKept(s) / ROOMS.length;
}

export function skyLabel(s: StoryState): string {
  const n = roomsKept(s);
  if (n === 0) return 'Deep night';
  if (n >= ROOMS.length) return 'First light';
  if (n >= 8) return 'The sky is turning';
  if (n >= 4) return 'Past the middle of the night';
  return 'The night is young';
}

export type Ending = 'passing' | 'lastcall' | 'closed';
export const ENDINGS: Record<Ending, { title: string; line: string }> = {
  passing: { title: 'Passing Through', line: "You watched it fall with a handful of things. Rocco: \"We should've stayed for the piano guy.\"" },
  lastcall: { title: 'Last Call', line: 'A good goodbye. On the plane the crew passes the box around and argues about which room was best.' },
  closed: { title: 'Closed the Place Down', line: 'You were there for nearly every last moment. The boys will talk about this one for years.' },
};

export function ending(s: StoryState): Ending {
  const n = roomsKept(s);
  return n >= 10 ? 'closed' : n >= 5 ? 'lastcall' : 'passing';
}

/**
 * A room to nudge toward after a long wander: the first not yet kept, in the
 * order the night tends to flow, skipping the one just suggested.
 */
export function nextHint(s: StoryState, last: RoomId | null): Keepsake | null {
  const open = ROOMS.filter((r) => !s.kept.includes(r));
  if (open.length === 0) return null;
  const pick = open.find((r) => r !== last) ?? open[0];
  return keepsake(pick);
}
