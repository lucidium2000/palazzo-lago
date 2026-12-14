/**
 * A band member's spot at their instrument (pure: tests/bandplay.test.ts).
 *
 * Push them (a shove, a hand, a click on a screen) and they're off it: a
 * stumble aside, then they stand by and watch. Someone takes the spot (walks
 * into it, or a friend's game says they have) and it's theirs; once it's been
 * free a few seconds, the member walks back and plays on. A friend taking it
 * moves them aside too, without the stumble.
 *
 * The guitar goes with the spot, not with her: while she's off it, whoever
 * has the spot has it on its strap; nobody there, it's on its stand; she
 * picks it up off the stand when she's back.
 *
 * Who has an instrument, the same on every machine: each player at it says so
 * in their state with a generation (one more than any they'd seen when they
 * took it); the highest wins, then the lowest id (net/claim.ts's rule).
 */

export type SpotPhase = 'playing' | 'leave' | 'aside' | 'return';

export interface Spot {
  phase: SpotPhase;
  /** Seconds into the phase. */
  t: number;
  /** Seconds the spot's been free (nobody at it) while they're off it. */
  free: number;
  /** The last move off it was a push (a stumble) rather than making way. */
  shoved: boolean;
  /** Who has it: '' nobody, else a player id (yours too). */
  owner: string;
}

export const SPOT = {
  /** The stumble off it (or the step aside), s. */
  leave: 0.9,
  /** Free this long before they come back (s). */
  back: 4,
  /** Walking speed (m/s). */
  walk: 0.8,
  /** Standing this close to the spot (m) takes it once they're off it; this far away lets it go. */
  take: 0.42,
  release: 0.8,
};

export const newSpot = (): Spot => ({ phase: 'playing', t: 0, free: 0, shoved: false, owner: '' });

/** Pushed off it. Returns true if that moved them (they were at it, or coming back to it). */
export function pushSpot(s: Spot): boolean {
  if (s.phase !== 'playing' && s.phase !== 'return') return false;
  s.phase = 'leave';
  s.t = 0;
  s.free = 0;
  s.shoved = true;
  return true;
}

/** Can the spot be taken now (they're off it)? */
export const spotOpen = (s: Spot) => s.phase !== 'playing';

/**
 * One step: `owner` is who has it this frame ('' nobody); `home` whether the
 * member is back at it (after walking there). Returns the phase.
 */
export function stepSpot(s: Spot, dt: number, owner: string, home: boolean): SpotPhase {
  s.t += dt;
  s.owner = owner;
  if (owner) s.free = 0;
  else if (s.phase !== 'playing') s.free += dt;
  switch (s.phase) {
    case 'playing':
      // Someone has it anyway (a friend's game says so): they make way.
      if (owner) {
        s.phase = 'leave';
        s.t = 0;
        s.shoved = false;
      }
      break;
    case 'leave':
      if (s.t >= SPOT.leave) {
        s.phase = 'aside';
        s.t = 0;
      }
      break;
    case 'aside':
      if (!owner && s.free >= SPOT.back) {
        s.phase = 'return';
        s.t = 0;
      }
      break;
    case 'return':
      if (owner) {
        s.phase = 'aside';
        s.t = 0;
      } else if (home) {
        s.phase = 'playing';
        s.t = 0;
        s.shoved = false;
      }
      break;
  }
  return s.phase;
}

export type GuitarAt = 'member' | 'player' | 'stand';

/** Where the guitar is: on her (at the spot), on whoever has the spot, or on its stand. */
export function guitarAt(s: Spot): GuitarAt {
  if (s.phase === 'playing') return 'member';
  return s.owner ? 'player' : 'stand';
}

export interface ClaimOf {
  id: string;
  g: number;
}

/** Who has an instrument among those claiming it: the highest generation, then the lowest id. '' for nobody. */
export function ownerOf(claims: readonly ClaimOf[]): string {
  let best: ClaimOf | null = null;
  for (const c of claims) if (!best || c.g > best.g || (c.g === best.g && c.id < best.id)) best = c;
  return best?.id ?? '';
}

/** Should you take the spot at (x, z) standing at (fx, fz) (yours to keep within the release distance once you have it)? */
export function atSpot(fx: number, fz: number, x: number, z: number, have: boolean): boolean {
  return Math.hypot(fx - x, fz - z) < (have ? SPOT.release : SPOT.take);
}
