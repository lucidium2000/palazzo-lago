/**
 * Who owns a shared thing (a loose bottle, a glass) and which of two
 * conflicting moves wins, the same way on every machine.
 *
 * The model: whoever holds a thing owns it; when they let go (put it down,
 * throw it) they still own it until it comes to rest (their machine says
 * where it landed or that it broke), then nobody does until the next move.
 * Every move that changes hands (a take, a throw, a put, a knock) raises the
 * thing's generation `g` by one; what follows from it on the mover's machine
 * (where it came to rest, a bite, a break) keeps that generation. A move
 * made on stale knowledge (a catch of something already caught elsewhere)
 * carries the same generation as the one it raced, so the tie is broken:
 *
 *  - higher generation wins (it was made knowing about the other);
 *  - the same generation from the same player is a follow-up (always taken);
 *  - otherwise a take beats anything else (a hand closing on it beats a
 *    knock or a landing), and between two of a kind the lower player id wins.
 *
 * Pure logic (no three.js) so it can be unit tested.
 */

export interface Claim {
  /** Generation: how many hand-changing moves the thing has seen. */
  g: number;
  /** Who made the move ('' for nobody: still as the venue set it out). */
  by: string;
  /** The move was a take (a hand closed on it). */
  take: boolean;
}

export const UNCLAIMED: Readonly<Claim> = Object.freeze({ g: 0, by: '', take: false });

/** Does move `e` win over the thing's current claim `cur`? */
export function beats(e: Claim, cur: Claim): boolean {
  if (e.g !== cur.g) return e.g > cur.g;
  if (e.by === cur.by) return true;
  if (e.take !== cur.take) return e.take;
  return e.by < cur.by;
}

/** A new move of mine on top of `cur` (one generation on). */
export function next(cur: Claim, me: string, take: boolean): Claim {
  return { g: cur.g + 1, by: me, take };
}

/** A generation read off the wire (anything else counts as 0). */
export function readGen(x: unknown): number {
  const n = Number(x);
  return Number.isInteger(n) && n >= 0 && n < 1e9 ? n : 0;
}
