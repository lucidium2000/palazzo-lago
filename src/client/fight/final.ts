/**
 * The final uppercut: someone's been knocked out (by any blow) and is on the
 * way down; for a moment (FINAL_WINDOW_S, while they're still falling) an
 * uppercut into their chin finishes it: the owner's announcer clip
 * ("Uppercut!", audio.ts 'uppercutFinal') over the hit, a flash at the chin,
 * and they're launched up and back a couple of metres in slow motion, arched
 * back with their arms and legs flung out, landing flat on the floor.
 *
 * Once per knockout. If they're already flying back (the uppercut finisher,
 * finisher.ts), it chains: a second, bigger launch from wherever they are in
 * the air.
 *
 * The slow motion is the victim's only: their launch is played out over
 * FINAL_S of real time (its natural length / FINAL_SLOW), never your camera,
 * your view or your own body (VR comfort), and not the rest of the room.
 *
 * Who decides: whoever owns the one going down (the machine running a guest's
 * fight; in boxing between players, the one knocked out, who owns their own
 * health). On the wire: `fgf` { w: 'n' guest (i: their index) | 'p' the
 * sender, by: whose punch, fx/fz: which way they go, c: 1 if chained }.
 *
 * Pure (no three.js) so it can be unit tested: tests/finalupper.test.ts.
 */
import type { FlightShape } from './finisher';

/** How long after the knockout the final uppercut can land (real seconds): while they're falling. */
export const FINAL_WINDOW_S = 1.6;
/** The victim's clock while they're launched (a quarter-and-a-bit speed: slow motion). */
export const FINAL_SLOW = 0.3;
/** How long the launch would take at full speed (s)... */
export const FINAL_NATURAL_S = 0.75;
/** ...and so how long it takes, in slow motion (real seconds). */
export const FINAL_S = FINAL_NATURAL_S / FINAL_SLOW;
/** How far back they go (m) from a standing (falling) start... */
export const FINAL_M = 2;
/** ...and chained onto an uppercut finisher's flight (a second, bigger launch). */
export const FINAL_CHAIN_M = 2.5;
/** Height at the top of the arc (m). */
export const FINAL_LIFT = 0.5;
export const FINAL_CHAIN_LIFT = 0.65;
/** The part of the launch they're in the air (then a short slide on their back). */
const FINAL_AIR = 0.8;
/** How many knockouts show the "Uppercut!" cue (then you know). */
export const CUE_TIMES = 2;

/** The launch's shape: from height `h0` (m above the floor) and `fall0` of the way through the knockdown. */
export function finalShape(h0: number, fall0: number, chained: boolean): FlightShape {
  return {
    dur: FINAL_S,
    lift: chained ? FINAL_CHAIN_LIFT : FINAL_LIFT,
    air: FINAL_AIR,
    h0: Math.max(0, h0),
    fall0: Math.min(0.9, Math.max(0, fall0)),
    fall1: 0.97,
    arch: 1,
  };
}

/** Is this blow a final uppercut (an uppercut, a punch not a slap)? Whether the window is open is the caller's. */
export function isFinalUppercut(blow: { uppercut?: boolean; slap?: boolean }): boolean {
  return !!blow.uppercut && !blow.slap;
}

/**
 * The open windows: one per knockout (keyed by who's down), from the moment
 * they're knocked out (real time) for FINAL_WINDOW_S, and only one final
 * uppercut each.
 */
export class FinalWindows<K> {
  private w = new Map<K, { at: number; used: boolean }>();

  /** They've just been knocked out (`now`: real seconds): the window opens (a new knockout, a new window). */
  open(k: K, now: number) {
    this.w.set(k, { at: now, used: false });
  }

  /** Can a final uppercut land on them now? */
  isOpen(k: K, now: number): boolean {
    const x = this.w.get(k);
    return !!x && !x.used && now - x.at >= 0 && now - x.at <= FINAL_WINDOW_S;
  }

  /** Seconds left in their window (0: closed). */
  left(k: K, now: number): number {
    return this.isOpen(k, now) ? FINAL_WINDOW_S - (now - this.w.get(k)!.at) : 0;
  }

  /** Lands it: true the once (the window open), false after (or when it's closed). */
  take(k: K, now: number): boolean {
    if (!this.isOpen(k, now)) return false;
    this.w.get(k)!.used = true;
    return true;
  }

  /** Done with them (back up, the fight over). */
  close(k: K) {
    this.w.delete(k);
  }

  /** Forgets windows long closed. */
  prune(now: number) {
    for (const [k, x] of this.w) if (now - x.at > FINAL_WINDOW_S + 5) this.w.delete(k);
  }

  /** Who has a window open right now. */
  *openNow(now: number): Iterable<K> {
    for (const k of this.w.keys()) if (this.isOpen(k, now)) yield k;
  }
}

/** The final uppercut's event fields. */
export function finalWire(dir: { x: number; z: number }, by: string, chained: boolean) {
  return { fx: Math.round(dir.x * 1000) / 1000, fz: Math.round(dir.z * 1000) / 1000, by, ...(chained ? { c: 1 } : {}) };
}

/** Reads a final uppercut's direction (null: no usable one). */
export function readFinal(d: Record<string, unknown>): { x: number; z: number } | null {
  const x = Number(d.fx),
    z = Number(d.fz);
  const l = Math.hypot(x, z);
  if (!Number.isFinite(l) || l < 1e-3) return null;
  return { x: x / l, z: z / l };
}
