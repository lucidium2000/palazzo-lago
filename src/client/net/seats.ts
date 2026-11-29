/**
 * Numbered seats with a full room: blackjack stools (`bj<table>s<seat>`) and
 * the poker chairs (`pk<seat>`). Two friends never share one: sitting down on a
 * seat a friend is in moves you to the next free one (at the same table first),
 * and when every one is taken you're told so instead. Roulette and craps have no
 * numbered spots (everyone's bets lie on the one layout, by player), so they
 * take everyone. Pure, so it's unit-tested (tests/eight.test.ts).
 */

export interface SeatGame {
  game: 'bj' | 'pk';
  /** Which table ('bj0', 'bj1', 'pk'). */
  table: string;
}

/** A seat id's game and table, or null for anything that isn't a numbered seat. */
export function seatGame(id: string | null | undefined): SeatGame | null {
  if (!id) return null;
  const bj = /^bj(\d+)s(\d+)$/.exec(id);
  if (bj) return { game: 'bj', table: `bj${bj[1]}` };
  if (/^pk\d+$/.test(id)) return { game: 'pk', table: 'pk' };
  return null;
}

/**
 * The seat to sit in when you ask for `want`: it, if free; else the first free
 * seat at the same table, then at another table of the same game; null when
 * they're all taken. Anything that isn't a numbered seat is always yours.
 */
export function pickSeat(want: string, taken: ReadonlySet<string>, all: readonly string[]): string | null {
  const g = seatGame(want);
  if (!g || !taken.has(want)) return want;
  const free = all.filter((id) => !taken.has(id));
  return free.find((id) => seatGame(id)?.table === g.table) ?? free.find((id) => seatGame(id)?.game === g.game) ?? null;
}

/** What to say when every seat of that game is taken. */
export function seatsFullMessage(want: string, seats: number): string {
  const g = seatGame(want);
  if (g?.game === 'pk') return `The poker table is full (${seats} chairs): wait for a seat, or watch from the rail`;
  return `Every blackjack seat is taken (${seats}): wait for one to come free, or watch from behind`;
}
