/**
 * Stations: staying put where you play (pure logic; player.ts and main.ts wire it).
 *
 * Walk up to a game, a bar, a counter, the decks, a cabinet (world.ts
 * STATION_KINDS), or sit on a stool, and stop there facing it for a moment:
 * you're engaged at that station. While engaged:
 *  - nothing pushes you back: your head can lean in over the felt and your
 *    body stays where it is (player.ts measures steps from your body, not
 *    your head, so a lean is never undone by a collision correction), and the
 *    people beside you don't shove you;
 *  - small accidental walking input (stick drift, a fist made while handling
 *    chips) is ignored: `IntentGate` asks for a clear push, or one held for a
 *    moment, before you move; along the rail (sideways) it lets you shuffle
 *    almost at once;
 *  - the games treat you as at the table the whole time (`VisitLatch`), so
 *    the stickman offers you the dice once per visit, not every time you
 *    lean. (The staff's greetings go by presence.ts: walking up and away
 *    with hysteresis, measured from your body; a disengage, a step along the
 *    rail or a look away is not leaving.)
 * Walking away with intent (or physically stepping away) releases you, and
 * the walk eases in, with no jump; a teleport releases at once.
 */

/** Engaging and staying engaged. Distances are metres beyond the radius you keep from the obstacle. */
export const ENGAGE = {
  /** Within this of the obstacle's edge to engage... */
  contact: 0.15,
  /** ...and you stay engaged until your body is this far from it. */
  stay: 0.45,
  /** Stopped this long (s) to engage. */
  dwell: 0.3,
  /** "Stopped": walking slower than this (m/s). */
  slow: 0.3,
  /** Facing it: your view within this angle (radians, ~65°) of the way to the obstacle. */
  facing: 1.13,
} as const;

/** Walking away from an engaged station: how clear the input has to be. */
export const INTENT = {
  /** Stick (or pad) push below this is ignored while engaged (the normal dead zone is 0.15). */
  dead: 0.3,
  /** A push past `dead` held this long (s) starts you walking... */
  hold: 0.35,
  /** ...or this long when it's along the rail (sideways, to the next spot)... */
  holdSide: 0.08,
  /** ...or at once when it's at least this firm. */
  strong: 0.85,
  /** Walking gestures with no strength (the left thumb, a touchpad slide) must be held this long (s). */
  gaitHold: 0.4,
  /** Once walking, it keeps going until the push drops below this. */
  release: 0.2,
  /** The walk then eases in over this long (s): no jump when you leave... */
  ease: 0.3,
  /** ...or this long along the rail. */
  easeSide: 0.12,
  /** "Along the rail": the walk direction's share toward/away from the obstacle below this (|cos|). */
  side: 0.5,
} as const;

/** How long (s) you can be away from a station before coming back counts as a new visit. */
export const VISIT_GAP = 20;

/** Where you are engaged. */
export interface Engaged {
  /** The station: an obstacle's key (world.ts stationContact) or a seat's ("seat:…"). */
  key: string;
  kind: string;
  /** Sitting on a stool. */
  seat: boolean;
  /** Your body's spot (floor x, z) and the way out from the obstacle (unit), latest. */
  x: number;
  z: number;
  nx: number;
  nz: number;
  /** Seconds engaged. */
  t: number;
}

/** One frame's view of where you are, for `StationLock.update`. */
export interface StationFrame {
  /** Your body's floor point (not your head: see world.ts leanOut). */
  x: number;
  z: number;
  /** Which way you look (unit, on the floor). */
  lookX: number;
  lookZ: number;
  /** Walking speed (m/s). */
  speed: number;
  /** The nearest station obstacle (world.ts stationContact), if any. */
  contact: { key: string; kind: string; gap: number; nx: number; nz: number } | null;
  /** The stool you're on, if any. */
  seat: { key: string; kind: string } | null;
}

export type StationEvent = 'engage' | 'release' | 'move' | null;

/** Engages you at a station when you stop at it, and keeps you there until you leave. */
export class StationLock {
  engaged: Engaged | null = null;
  private dwell = 0;
  private candidate: string | null = null;

  /** Returns 'engage' the frame you lock in, 'release' the frame you leave, 'move' when you shift to another station while engaged. */
  update(dt: number, f: StationFrame): StationEvent {
    const e = this.engaged;
    if (e) {
      e.t += dt;
      if (e.seat) {
        // On a stool: engaged as long as you're on one (player.ts keeps you on it while you lean).
        if (!f.seat) return this.release();
        const moved = f.seat.key !== e.key;
        Object.assign(e, { key: f.seat.key, kind: f.seat.kind, x: f.x, z: f.z });
        return moved ? 'move' : null;
      }
      const c = f.contact;
      if (f.seat) {
        // Stepped back onto a stool at the same table: still here, now sitting.
        Object.assign(e, { key: f.seat.key, kind: f.seat.kind, seat: true, x: f.x, z: f.z });
        return 'move';
      }
      if (!c || c.gap > ENGAGE.stay) return this.release();
      // Shuffling along the rail (or round the corner to the next table): you go with it.
      const moved = c.key !== e.key;
      Object.assign(e, { key: c.key, kind: c.kind, x: f.x, z: f.z, nx: c.nx, nz: c.nz });
      return moved ? 'move' : null;
    }
    const cand = f.seat ? f.seat.key : f.contact && f.contact.gap <= ENGAGE.contact && facing(f) ? f.contact.key : null;
    if (!cand || f.speed > ENGAGE.slow || cand !== this.candidate) {
      this.candidate = cand;
      this.dwell = 0;
      return null;
    }
    this.dwell += dt;
    if (this.dwell < ENGAGE.dwell) return null;
    this.engaged = f.seat
      ? { key: f.seat.key, kind: f.seat.kind, seat: true, x: f.x, z: f.z, nx: 0, nz: 0, t: 0 }
      : { key: f.contact!.key, kind: f.contact!.kind, seat: false, x: f.x, z: f.z, nx: f.contact!.nx, nz: f.contact!.nz, t: 0 };
    return 'engage';
  }

  /** Leave (a teleport, a place, walking off). */
  release(): StationEvent {
    const was = this.engaged !== null;
    this.engaged = null;
    this.dwell = 0;
    this.candidate = null;
    return was ? 'release' : null;
  }
}

/** Looking at the obstacle (toward it, against its outward normal)? */
function facing(f: StationFrame): boolean {
  const c = f.contact!;
  const l = Math.hypot(f.lookX, f.lookZ);
  if (l < 1e-6) return true;
  return -(f.lookX * c.nx + f.lookZ * c.nz) / l >= Math.cos(ENGAGE.facing);
}

/**
 * Walking input while engaged: what fraction of it to use (0..1). `mag` is
 * the push (0..1; a gesture with no strength, `gait`, counts as full), and
 * `across` how much of the walk direction goes toward or away from the
 * station (|cos| against its normal: 0 along the rail, 1 straight back).
 * Below INTENT.dead nothing happens; past it the push has to be held
 * (briefly along the rail) or firm; then the walk eases in.
 */
export class IntentGate {
  private held = 0;
  /** The walk got through (until the push is let go). */
  open = false;
  private k = 0;

  filter(dt: number, mag: number, across: number, gait = false): number {
    const m = gait ? 1 : mag;
    if (m < (this.open ? INTENT.release : INTENT.dead)) {
      this.reset();
      return 0;
    }
    const side = !gait && across < INTENT.side;
    if (!this.open) {
      this.held += dt;
      const need = gait ? INTENT.gaitHold : side ? INTENT.holdSide : INTENT.hold;
      if (this.held >= need || (!gait && m >= INTENT.strong)) this.open = true;
      else return 0;
    }
    this.k = Math.min(1, this.k + dt / (side ? INTENT.easeSide : INTENT.ease));
    return this.k;
  }

  reset() {
    this.held = 0;
    this.open = false;
    this.k = 0;
  }
}

/** The table a station belongs to (blackjack seats and poker chairs count as their table). */
export function visitKey(station: string | null): string | null {
  if (!station) return null;
  const bj = /^bj(\d+)s\d+$/.exec(station);
  if (bj) return `bj${bj[1]}`;
  if (/^pk\d+$/.test(station)) return 'poker';
  return station;
}

/**
 * Your visit to a game: it starts when you arrive at a station and lasts
 * while you stay (leaning, shifting along the rail, a moment's step back:
 * up to VISIT_GAP seconds away). Things the game does once per visit (the
 * dice offered to you) go by it; main.ts keeps the visit going while you're
 * still present at the table (presence.ts) even when you've stepped off the
 * station, so the away time only starts once you've really left.
 */
export class VisitLatch {
  key: string | null = null;
  private away = 0;
  private done = new Set<string>();
  /** A new visit started on the last update. */
  fresh = false;

  update(dt: number, station: string | null) {
    const k = visitKey(station);
    this.fresh = false;
    if (k) {
      if (k !== this.key) {
        this.key = k;
        this.done.clear();
        this.fresh = true;
      }
      this.away = 0;
    } else if (this.key) {
      this.away += dt;
      if (this.away > VISIT_GAP) {
        this.key = null;
        this.done.clear();
      }
    }
  }

  /** May `what` (a greeting, the dice offer) happen now? Always when you're not at a game; once per visit when you are. */
  may(what: string): boolean {
    return !this.key || !this.done.has(what);
  }

  /** It happened (counts for this visit). */
  did(what: string) {
    if (this.key) this.done.add(what);
  }

  /** Let it happen again this visit (the game says it's your turn again, e.g. a new shooter). */
  again(what: string) {
    this.done.delete(what);
  }
}
