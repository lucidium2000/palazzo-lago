/**
 * Presence: are you at a place (a game table, a bar, a food counter, the
 * front desk, a guest you walked up to), and is a greeting due? (Pure logic;
 * main.ts and each place feed it where your body stands.)
 *
 * Walking up and walking away are read with some slack, so the staff greet
 * you once when you really arrive, not every time you lean, look round, step
 * along the rail or back from it:
 *  - you arrive within `enter` metres (from the table's edge, the counter's
 *    lip: a place's own distance) and stay there a moment (`settle`);
 *  - you only leave beyond `leave` (by default `enter` + PRESENCE.margin), and
 *    only once you've stayed out there `leaveAfter` seconds in a row (or gone
 *    to another area or floor, which counts at once);
 *  - the full greeting comes on your first arrival and again only after a
 *    real absence (gone `regreet` seconds or more); back sooner, at most a
 *    nod once (`'brief'`), then nothing.
 * Feed it your body's floor point (player.standPoint), never your head: in VR
 * your head leans out over the felt and back all the time.
 *
 * Each machine tracks its own player (in multiplayer every player has their
 * own presence; the lines it starts are shared the way they always were).
 */

/** The defaults (m, s). */
export const PRESENCE = {
  /** The leave radius is this much past the enter radius (m). */
  margin: 1.5,
  /** Out beyond the leave radius this long (s) before it counts as leaving. */
  leaveAfter: 8,
  /** Gone at least this long (s) before you're greeted in full again. */
  regreet: 45,
  /** Within the enter radius this long (s) to arrive (walking straight past isn't arriving). */
  settle: 0.5,
} as const;

export interface PresenceOpts {
  /** Arrive within this (m). */
  enter: number;
  /** Leave beyond this (m); default enter + PRESENCE.margin. */
  leave?: number;
  leaveAfter?: number;
  regreet?: number;
  settle?: number;
  /** A short welcome back (a nod) once when you come back sooner than `regreet`; default true. */
  brief?: boolean;
}

/** The greeting due: the full one, or a nod / short "welcome back". */
export type Greeting = 'full' | 'brief';
export type PresenceEvent = 'arrive' | 'leave' | null;

export class Presence {
  readonly enter: number;
  readonly leave: number;
  readonly leaveAfter: number;
  readonly regreet: number;
  readonly settle: number;
  readonly brief: boolean;
  /** You're here (arrived and not yet left). */
  here = false;
  /** Arrivals and leaves so far (tests, debugging). */
  readonly stats = { arrive: 0, leave: 0, full: 0, brief: 0 };
  private inSince: number | null = null;
  private outSince: number | null = null;
  private leftAt = -Infinity;
  private greetedAt = -Infinity;
  private briefed = false;
  private pending: Greeting | null = null;
  /** A full greeting was due but not given before you left: it's still owed. */
  private owed = false;
  private now = 0;

  constructor(o: PresenceOpts) {
    this.enter = o.enter;
    this.leave = Math.max(o.enter, o.leave ?? o.enter + PRESENCE.margin);
    this.leaveAfter = o.leaveAfter ?? PRESENCE.leaveAfter;
    this.regreet = o.regreet ?? PRESENCE.regreet;
    this.settle = o.settle ?? PRESENCE.settle;
    this.brief = o.brief ?? true;
  }

  /**
   * `now`: a clock in seconds (any, as long as it only goes up); `dist`: how
   * far your body is from the place (m), or null when you're in another area
   * or on another floor (that's leaving at once).
   */
  update(now: number, dist: number | null): PresenceEvent {
    this.now = now;
    if (dist === null || Number.isNaN(dist)) {
      this.inSince = null;
      return this.here ? this.depart(this.outSince ?? now) : null;
    }
    if (!this.here) {
      if (dist > this.enter) {
        this.inSince = null;
        return null;
      }
      this.inSince ??= now;
      if (now - this.inSince < this.settle) return null;
      this.arrive(now);
      return 'arrive';
    }
    if (dist <= this.leave) {
      this.outSince = null;
      return null;
    }
    this.outSince ??= now;
    return now - this.outSince >= this.leaveAfter ? this.depart(this.outSince) : null;
  }

  /** The greeting due now (only while you're here), until it's given (`greeted`). */
  due(): Greeting | null {
    return this.here ? this.pending : null;
  }

  /**
   * The greeting for something you did yourself (opened a menu, clicked the
   * counter): what's due if you're here; from further off, the full one only
   * if they haven't greeted you within `regreet` seconds.
   */
  claim(now = this.now): Greeting | null {
    if (this.here) return this.pending;
    return now - this.greetedAt >= this.regreet ? 'full' : null;
  }

  /** The greeting was given (or skipped on purpose: a key card handed over says hello itself). */
  greeted(kind: Greeting | null = this.pending, now = this.now) {
    if (kind === 'full') {
      this.greetedAt = now;
      this.briefed = false;
      this.owed = false;
      this.stats.full++;
    } else if (kind === 'brief') {
      this.briefed = true;
      this.stats.brief++;
    }
    if (this.here) this.pending = null;
  }

  /** Seconds since you left (Infinity before you ever were here; 0 while here). */
  away(now = this.now): number {
    return this.here ? 0 : now - this.leftAt;
  }

  /** Forget everything (a new night). */
  reset() {
    this.here = false;
    this.inSince = this.outSince = null;
    this.leftAt = this.greetedAt = -Infinity;
    this.briefed = this.owed = false;
    this.pending = null;
  }

  private arrive(now: number) {
    this.here = true;
    this.inSince = this.outSince = null;
    this.stats.arrive++;
    // Away since you left, or since they last greeted you (from across the room: you clicked the counter).
    if (this.owed || this.greetedAt === -Infinity || now - Math.max(this.leftAt, this.greetedAt) >= this.regreet) this.pending = 'full';
    else this.pending = this.brief && !this.briefed ? 'brief' : null;
  }

  private depart(at: number): PresenceEvent {
    this.here = false;
    this.leftAt = at;
    this.outSince = null;
    this.owed = this.owed || this.pending === 'full';
    this.pending = null;
    this.stats.leave++;
    return 'leave';
  }
}

// ---------------------------------------------------------------------------
// Distances to a place's edge (m; 0 inside or against it)
// ---------------------------------------------------------------------------

/** From (x, z) to the edge of a box centred at (cx, cz), half-sizes hw × hd along its own axes, turned by `yaw` (about +y). */
export function boxGap(x: number, z: number, cx: number, cz: number, hw: number, hd: number, yaw = 0): number {
  const dx = x - cx,
    dz = z - cz;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  // Into the box's frame (THREE's rotation about y: local x = c·dx − s·dz, local z = s·dx + c·dz).
  const lx = c * dx - s * dz,
    lz = s * dx + c * dz;
  return Math.hypot(Math.max(0, Math.abs(lx) - hw), Math.max(0, Math.abs(lz) - hd));
}

/** From (x, z) to the edge of a circle (a round table, a ring bar's outside). */
export function circleGap(x: number, z: number, cx: number, cz: number, r: number): number {
  return Math.max(0, Math.hypot(x - cx, z - cz) - r);
}

// ---------------------------------------------------------------------------
// The places you can be at, together
// ---------------------------------------------------------------------------

export interface Venue extends PresenceOpts {
  /** "craps", "bj0", "bar:lago", "cook:pizza"… */
  key: string;
  /** Your body's distance from it (m): its edge, not its centre. */
  dist: (x: number, z: number) => number;
  /** The area it's in (areas.where): anywhere else counts as gone. */
  area?: string;
  /** Its floor's height (m): more than FLOOR_GAP above or below counts as gone. */
  y?: number;
}

const FLOOR_GAP = 2;

/** Every place's presence, fed from one point (your body) each frame. */
export class PresenceBook {
  private venues = new Map<string, { v: Venue; p: Presence }>();
  /** The clock (s): the sum of the updates' dt. */
  now = 0;

  add(v: Venue): Presence {
    const old = this.venues.get(v.key);
    if (old) return old.p;
    const p = new Presence(v);
    this.venues.set(v.key, { v, p });
    return p;
  }

  get(key: string): Presence | null {
    return this.venues.get(key)?.p ?? null;
  }

  /** Your body is at (x, z) on a floor at height `y`, in area `area` (null: unknown, any area). */
  update(dt: number, x: number, z: number, area: string | null = null, y = 0) {
    this.now += dt;
    for (const { v, p } of this.venues.values()) {
      const gone = (v.area !== undefined && area !== null && area !== v.area) || (v.y !== undefined && Math.abs(y - v.y) > FLOOR_GAP);
      p.update(this.now, gone ? null : v.dist(x, z));
    }
  }

  /** The place you're at (the nearest you're present at), if any. */
  hereKey(x?: number, z?: number): string | null {
    let best: string | null = null,
      bd = Infinity;
    for (const [k, { v, p }] of this.venues) {
      if (!p.here) continue;
      const d = x === undefined || z === undefined ? 0 : v.dist(x, z);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  }

  /** The place a member of staff works at: the nearest whose edge is within `within` of where they stand. */
  staffVenue(x: number, z: number, within = 1.5): Presence | null {
    let best: Presence | null = null,
      bd = within;
    for (const { v, p } of this.venues.values()) {
      const d = v.dist(x, z);
      if (d <= bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }
}

/** A game table: you've walked up within this (m) of its edge (at the rail, on a stool, behind one). */
export const TABLE_ENTER = 1.0;

/** A game table as a place: a box (its world footprint, centre, size and yaw as world.addBox has it), measured from its edge. */
export function tableVenue(key: string, cx: number, cz: number, w: number, d: number, yaw = 0, enter = TABLE_ENTER): Venue {
  return { key, dist: (x, z) => boxGap(x, z, cx, cz, w / 2, d / 2, yaw), enter };
}

/**
 * The staff's greetings in a conversation (dialogue.ts mayGreet / greeted /
 * welcomeBack), from where they work (`of`: the place's presence, or null
 * for staff who aren't at one, who greet as before). `nod`: the short
 * welcome back.
 */
export function staffGreeter<P>(of: (p: P) => Presence | null, nod: (p: P) => void) {
  return {
    mayGreet: (p: P) => {
      const pr = of(p);
      return !pr || pr.due() === 'full';
    },
    greeted: (p: P) => of(p)?.greeted('full'),
    welcomeBack: (p: P) => {
      const pr = of(p);
      if (pr?.due() !== 'brief') return;
      nod(p);
      pr.greeted('brief');
    },
  };
}
