import { aiTarget, clampMallet, driveMallet, RINK, stepRink, type Mallet, type Puck, type RinkEvent } from './hockeyphys';

/**
 * PUCK PALAZZO between headsets: one air-hockey match that every machine in
 * the room runs, kept the same everywhere (pure: no three.js, no DOM, so it's
 * unit-tested over a simulated network with real lag, tests/hockeynet.test.ts).
 *
 *  - The roster: who holds each mallet (a player's id, the house 'ai', or
 *    nobody) and the score. One player, the "master" (the lowest id at the
 *    table), changes it and tells everyone ('g', versioned); the others ask
 *    ('j' take a side, 'l' let mine go). A table with one player has the
 *    house on the other side, run by that player's machine; a friend walking
 *    up to the house's end takes its mallet mid-game, score and puck as they
 *    are.
 *  - The puck has one authority at a time, numbered by an epoch: the player
 *    whose half it is in (it's handed over a little past the centre line),
 *    or whoever just hit it (a hit you see on your own machine is yours at
 *    once: no waiting for the other machine to agree). Concurrent claims
 *    settle the same way everywhere (the higher epoch, then the lower id).
 *    The authority's machine decides goals (so the defender's machine judges
 *    goals scored on them) and streams the puck; everyone else runs the same
 *    physics ahead of what they last heard (advanced by the measured lag) and
 *    eases any correction in over a tenth of a second, never a snap.
 *  - Each player's mallet goes out ~30 times a second ('h') and is shown a
 *    hair ahead of the last word (its speed times the lag), eased.
 *  - Goals, the score, the serve and the game over are reliable events; a
 *    spectator who walks up mid-game gets the roster and score within a second.
 */

export const HOCKEY_TO = 7;
/** Mallets and the puck to the room (s): 30 Hz while two play or anyone watches. */
export const SEND_EVERY = 1 / 30;
/** ...and about twice a second when nobody's near (a game against the house, alone). */
const IDLE_SEND = 0.5;
/** The puck passes to the player whose half it's in once it's this far (m) past the centre line. */
export const HANDOFF = 0.1;
/** A player unheard this long (s) has left the table. */
export const SILENT = 2.5;
/** Corrections ease in over this (s). */
const EASE = 0.1;
/** How long the puck waits at the serve (s), and the scoreboard shows GAME (s). */
export const SERVE_SECS = 1;
export const OVER_SECS = 4;
/** A puck still this long (s) is served again. */
const STUCK = 4;

export type Side = 0 | 1;
/** Who holds a mallet: a player's id, the house ('ai'), or nobody (''). */
export type Holder = string;

export interface HockeyLink {
  /** My id in the room. */
  readonly self: string;
  /** To everyone at the table and around it (reliable, in order). */
  send(d: Record<string, unknown>): void;
  /** Is this friend still in the room? */
  here(id: string): boolean;
  /** Is anyone near enough to watch? (Full rate only then, or while two play.) */
  watched?(): boolean;
}

export type MatchEvent =
  | RinkEvent
  | { k: 'start'; by: string }
  | { k: 'scored'; scorer: Side; sc: [number, number] }
  | { k: 'over'; winner: Side }
  | { k: 'roster'; was: [Holder, Holder]; now: [Holder, Holder] }
  | { k: 'taken'; side: Side }
  | { k: 'idle' };

interface Sample {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Local time heard. */
  at: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const human = (h: Holder) => h !== '' && h !== 'ai';
/** Off the table: mallets that touch nothing (to run the puck ahead on the rails alone). */
const AWAY: [Mallet, Mallet] = [
  { x: 9, z: 9, vx: 0, vz: 0 },
  { x: -9, z: -9, vx: 0, vz: 0 },
];

export class HockeyMatch {
  readonly puck: Puck = { x: 0, z: 0.3, vx: 0, vz: 0 };
  readonly mallets: [Mallet, Mallet] = [
    { x: 0, z: RINK.halfL - 0.18, vx: 0, vz: 0 },
    { x: 0, z: -RINK.halfL + 0.18, vx: 0, vz: 0 },
  ];
  /** Where to draw the puck (the physics plus a correction easing out). */
  readonly view = { x: 0, z: 0.3 };
  private off = { x: 0, z: 0 };
  phase: 'idle' | 'play' | 'over' = 'idle';
  readonly score: [number, number] = [0, 0];
  sides: [Holder, Holder] = ['', ''];
  /** The game's number (each new game one more), the roster's version and who wrote it. */
  gid = 0;
  /** Who started this game (two games started at once: the lower id's wins). */
  gby = '';
  rv = 0;
  by = '';
  /** The puck's authority and its epoch. */
  epoch = 0;
  auth = '';
  /** How the authority got the puck: 1 a hit, 0 anything else (a crossing, a handoff, a serve). */
  authKind = 0;
  serveT = 0;
  overT = 0;
  /** The end the last goal went into (-1: none yet). */
  lastEnd = -1;
  time = 0;
  /** Where my hands want my mallet (table metres), per side. */
  readonly target: [{ x: number; z: number } | null, { x: number; z: number } | null] = [null, null];
  /** The house's skill (0..1). */
  skill = 0.55;
  /** Estimated one-way lag to the other player (s), from echoes; spectators use the authority's. */
  lag = 0.06;
  private remote: [Sample | null, Sample | null] = [null, null];
  private heard = new Map<string, number>();
  private echo = new Map<string, { t: number; at: number }>();
  private sendT = 0;
  /** How long the puck has sat still (s). */
  private stillT = 0;
  private rosterT = 0;
  /** I asked for a side (the master's answer pending): which, and since when. */
  pending: { side: Side; at: number } | null = null;
  /** Events this frame (sounds, toasts), for the view. */
  onEvent: ((e: MatchEvent) => void) | null = null;
  /** Counters for tests and the dev overlay. */
  readonly stats = {
    corrections: 0,
    maxCorrection: 0,
    claims: 0,
    handoffs: 0,
    sent: 0,
  };

  constructor(public link: HockeyLink | null) {}

  get self() {
    return this.link?.self ?? 'me';
  }

  /** My side in the game running now, or null. */
  get mySide(): Side | null {
    if (this.phase === 'idle') return null;
    return this.sides[0] === this.self ? 0 : this.sides[1] === this.self ? 1 : null;
  }

  private present(id: string): boolean {
    if (id === this.self) return true;
    if (this.link && !this.link.here(id)) return false;
    const h = this.heard.get(id);
    return h !== undefined && this.time - h < SILENT;
  }

  /** The player who changes the roster (and runs the house's mallet): the lowest id at the table still here. */
  get master(): string {
    let m = '';
    for (const h of this.sides) if (human(h) && this.present(h) && (!m || h < m)) m = h;
    return m;
  }

  get iAmMaster() {
    return this.phase !== 'idle' && this.master === this.self;
  }

  /** Which side a holder (an id, or 'ai') has, if any. */
  sideOf(h: Holder): Side | null {
    return this.sides[0] === h ? 0 : this.sides[1] === h ? 1 : null;
  }

  /** Can I move this side's mallet? (Mine in a game; any while nobody's playing.) */
  canDrive(side: Side) {
    return this.phase === 'idle' ? true : this.sides[side] === this.self;
  }

  private emit(e: MatchEvent) {
    this.onEvent?.(e);
  }

  // --- Asking -------------------------------------------------------------------------

  /**
   * START at an end (or grabbing that end's mallet): a new game against the
   * house if nobody's playing, else take that side if the house or nobody has
   * it. Returns what happened.
   */
  start(side: Side): 'new' | 'asked' | 'mine' | 'taken' {
    if (this.phase === 'over') return this.mySide !== null ? 'mine' : 'taken';
    if (this.phase === 'idle') {
      this.newGame(side);
      return 'new';
    }
    const h = this.sides[side];
    if (h === this.self) return 'mine';
    if (this.mySide !== null) return 'taken';
    if (human(h) && this.present(h)) return 'taken';
    const m = this.master;
    if (!m || m === this.self) {
      // Nobody left to ask (the table's players vanished): I write the roster myself, game as it stands.
      this.takeSide(side, this.self);
      return 'mine';
    }
    this.pending = { side, at: this.time };
    this.link?.send({ k: 'j', gid: this.gid, side });
    return 'asked';
  }

  private newGame(side: Side) {
    const was: [Holder, Holder] = [...this.sides];
    this.gid++;
    this.gby = this.self;
    this.rv = 1;
    this.by = this.self;
    this.sides = side === 0 ? [this.self, 'ai'] : ['ai', this.self];
    this.score[0] = this.score[1] = 0;
    this.lastEnd = -1;
    this.phase = 'play';
    this.epoch++;
    this.auth = this.self;
    this.authKind = 0;
    this.serve((1 - side) as Side);
    this.pending = null;
    this.emit({ k: 'start', by: this.self });
    this.emit({ k: 'roster', was, now: [...this.sides] });
    this.publishRoster(true);
  }

  /** I walked away (or let go): hand my side on. `to`: a friend standing at my end to give it to. */
  leave(to?: string | null) {
    const s = this.mySide;
    this.pending = null;
    if (s === null) return;
    const other = this.sides[1 - s];
    if (this.iAmMaster) {
      if (to) this.takeSide(s, to);
      else if (human(other) && this.present(other)) this.takeSide(s, 'ai');
      else this.end();
      return;
    }
    this.link?.send({ k: 'l', gid: this.gid, side: s, to: to ?? '' });
  }

  /** Master: give a side to someone (a player, or 'ai'), the game going on as it is. */
  private takeSide(side: Side, who: Holder) {
    const was: [Holder, Holder] = [...this.sides];
    this.sides[side] = who;
    this.rv++;
    this.by = this.self;
    if (human(who)) this.heard.set(who, this.time);
    // The puck stays with a player who's still here (the new one if it was the old one's).
    if (!human(this.auth) || this.auth === was[side] || !this.present(this.auth) || !this.sides.includes(this.auth)) {
      this.epoch++;
      this.auth = human(who) ? who : this.sides.find((h) => human(h) && this.present(h)) || this.self;
      this.authKind = 0;
    }
    this.remote[side] = null;
    this.emit({ k: 'roster', was, now: [...this.sides] });
    this.publishRoster(true);
  }

  private end() {
    this.phase = 'idle';
    this.rv++;
    this.by = this.self;
    const was: [Holder, Holder] = [...this.sides];
    this.sides = ['', ''];
    this.emit({ k: 'roster', was, now: ['', ''] });
    this.emit({ k: 'idle' });
    this.publishRoster(true);
  }

  private rosterMsg(): Record<string, unknown> {
    const p = this.puck;
    return {
      gid: this.gid,
      gb: this.gby,
      rv: this.rv,
      by: this.by,
      sd: [...this.sides],
      sc: [...this.score],
      ph: this.phase,
      e: this.epoch,
      au: this.auth,
      ak: this.authKind,
      sv: r3(this.serveT),
      p: [r3(p.x), r3(p.z), r3(p.vx), r3(p.vz)],
    };
  }

  private publishRoster(now: boolean) {
    if (now) this.rosterT = 1;
    this.link?.send({ k: 'g', ...this.rosterMsg() });
  }

  // --- Hearing -------------------------------------------------------------------------

  receive(from: string, d: Record<string, unknown>) {
    this.heard.set(from, this.time);
    switch (d.k) {
      case 'g':
        this.applyRoster(from, d);
        break;
      case 'j': {
        const side = num(d.side) === 1 ? 1 : 0;
        if (!this.iAmMaster || num(d.gid) !== this.gid || this.phase !== 'play') return;
        const h = this.sides[side];
        if (h === from) return;
        if (human(h) && this.present(h)) {
          this.link?.send({ k: 'n', to: from, side });
          return;
        }
        // Someone already holding the other mallet can't hold both.
        if (this.sides[1 - side] === from) return;
        this.takeSide(side, from);
        break;
      }
      case 'l': {
        const side = num(d.side) === 1 ? 1 : 0;
        if (!this.iAmMaster || num(d.gid) !== this.gid || this.sides[side] !== from) return;
        const to = typeof d.to === 'string' && d.to && d.to !== from && this.sides[1 - side] !== d.to ? d.to : '';
        const other = this.sides[1 - side];
        if (to) this.takeSide(side, to);
        else if (human(other) && this.present(other)) this.takeSide(side, 'ai');
        else this.end();
        break;
      }
      case 'n':
        if (d.to === this.self && this.pending) {
          this.emit({ k: 'taken', side: this.pending.side });
          this.pending = null;
        }
        break;
      case 'h':
        this.hearPlay(from, d);
        break;
      case 'goal':
        this.hearGoal(d);
        break;
    }
  }

  /** Does a claim on the puck (epoch, kind, who) beat the one I hold? Later epochs win; at the same epoch a hit beats a crossing, then the lower id. */
  private outranks(e: number, ak: number, au: string) {
    if (e !== this.epoch) return e > this.epoch;
    if (au === this.auth) return false;
    if (ak !== this.authKind) return ak > this.authKind;
    return au < this.auth;
  }

  /** The puck is mine from now: `hit` (I struck it) or a crossing into my half. */
  private claim(hit: boolean) {
    this.epoch++;
    this.auth = this.self;
    this.authKind = hit ? 1 : 0;
    this.stats.claims++;
    this.sendT = 0;
  }

  /** Is (gid, rv, by) newer than mine? */
  private newer(gid: number, gb: string, rv: number, by: string) {
    if (gid !== this.gid) return gid > this.gid;
    if (gb !== this.gby) return gb < this.gby;
    if (rv !== this.rv) return rv > this.rv;
    return by !== this.by && by < this.by;
  }

  private applyRoster(from: string, d: Record<string, unknown>) {
    const gid = num(d.gid),
      rv = num(d.rv),
      by = String(d.by ?? from),
      gb = String(d.gb ?? by);
    const sd = Array.isArray(d.sd) ? (d.sd as unknown[]).map((x) => String(x ?? '')) : null;
    if (!sd || sd.length !== 2) return;
    if (!this.newer(gid, gb, rv, by)) return;
    const was: [Holder, Holder] = [...this.sides];
    const mineWas = this.mySide;
    const fresh = gid !== this.gid || gb !== this.gby;
    this.gid = gid;
    this.gby = gb;
    this.rv = rv;
    this.by = by;
    this.sides = [sd[0], sd[1]];
    const ph = d.ph === 'over' ? 'over' : d.ph === 'idle' ? 'idle' : 'play';
    const sc = Array.isArray(d.sc) ? (d.sc as unknown[]) : [0, 0];
    if (fresh || num(sc[0]) + num(sc[1]) >= this.score[0] + this.score[1]) {
      this.score[0] = num(sc[0]);
      this.score[1] = num(sc[1]);
    }
    const e = num(d.e);
    if (fresh || e > this.epoch || (e === this.epoch && String(d.au) < this.auth)) {
      this.epoch = e;
      this.auth = String(d.au ?? '');
      this.authKind = 0;
    }
    const p = d.p as unknown[];
    if (fresh && Array.isArray(p)) {
      // A game I knew nothing of (it started while I was away, or I just walked in): take it as it is.
      this.setPuck(num(p[0]), num(p[1]), num(p[2]), num(p[3]), true);
      this.serveT = num(d.sv);
    }
    if (fresh) this.emit({ k: 'start', by });
    const wasPhase = this.phase;
    this.phase = ph;
    if (ph === 'over' && wasPhase !== 'over') this.overT = OVER_SECS;
    if (ph === 'idle') this.sides = ['', ''];
    for (const h of this.sides) if (human(h) && h !== this.self) this.heard.set(h, this.heard.get(h) ?? this.time);
    for (const s of [0, 1] as const) if (this.sides[s] !== was[s]) this.remote[s] = null;
    if (this.pending && this.sides[this.pending.side] === this.self) this.pending = null;
    if (was[0] !== this.sides[0] || was[1] !== this.sides[1]) this.emit({ k: 'roster', was, now: [...this.sides] });
    if (ph === 'idle' && wasPhase !== 'idle') this.emit({ k: 'idle' });
    // We both pressed START at once and theirs won: if I started at the other end, I ask for my mallet.
    if (fresh && mineWas !== null && this.mySide === null && ph === 'play' && this.sides[mineWas] === 'ai') this.start(mineWas);
  }

  private hearPlay(from: string, d: Record<string, unknown>) {
    const gid = num(d.gid);
    // The master's roster rides along now and then (for anyone who walked in mid-game).
    if (d.G && typeof d.G === 'object') this.applyRoster(from, { ...(d.G as Record<string, unknown>), k: 'g' });
    if (gid !== this.gid || this.phase === 'idle') return;
    const t = num(d.t);
    this.echo.set(from, { t, at: this.time });
    // Their echo of my clock: the round trip.
    const ec = d.ec as unknown[];
    const mine = this.mySide;
    if (Array.isArray(ec) && ec.length === 2 && mine !== null && this.sides[1 - mine] === from) {
      const rtt = this.time - num(ec[0]) - num(ec[1]);
      if (rtt > 0 && rtt < 2) this.lag += (rtt / 2 - this.lag) * 0.2;
    } else if (mine === null && d.lt !== undefined && from === this.auth) {
      this.lag += (Math.min(0.5, Math.max(0, num(d.lt))) - this.lag) * 0.2;
    }
    // Their mallet, and the house's if they run it.
    const s = num(d.s) === 1 ? 1 : 0;
    const m = d.m as unknown[];
    if (Array.isArray(m) && this.sides[s] === from)
      this.remote[s] = {
        x: num(m[0]),
        z: num(m[1]),
        vx: num(m[2]),
        vz: num(m[3]),
        at: this.time,
      };
    const am = d.am as unknown[];
    const ai = this.sideOf('ai');
    if (Array.isArray(am) && ai !== null && this.master === from)
      this.remote[ai] = {
        x: num(am[0]),
        z: num(am[1]),
        vx: num(am[2]),
        vz: num(am[3]),
        at: this.time,
      };
    // Who has the puck.
    const e = num(d.e),
      au = String(d.au ?? '');
    const ak = num(d.ak) === 1 ? 1 : 0;
    if (au && this.outranks(e, ak, au)) {
      this.epoch = e;
      this.auth = au;
      this.authKind = ak;
    }
    // The score (heals a lost or late goal: it only ever goes up).
    const sc = d.sc as unknown[];
    if (Array.isArray(sc) && num(sc[0]) + num(sc[1]) > this.score[0] + this.score[1]) this.applyGoal(num(sc[0]), num(sc[1]), num(d.ge, -1));
    // The puck, from its authority: run it ahead by the lag and ease into it.
    const p = d.p as unknown[];
    if (Array.isArray(p) && from === this.auth && e === this.epoch && this.auth !== this.self) {
      this.serveT = d.sv !== undefined ? Math.max(0, num(d.sv) - this.lag) : 0;
      const q: Puck = {
        x: num(p[0]),
        z: num(p[1]),
        vx: num(p[2]),
        vz: num(p[3]),
      };
      if (this.serveT <= 0 && this.phase === 'play') this.ahead(q, from, Math.min(0.3, this.lag));
      if (Math.abs(q.z) > RINK.halfL) return; // in a goal mouth (the goal itself comes as its own word)
      this.setPuck(q.x, q.z, q.vx, q.vz, false);
    }
  }

  /**
   * Runs a puck the authority sent forward by `dt` (the lag): on the rails, and against the authority's
   * own mallet as it was moving (the puck is in their half, so theirs is the mallet that can meet it).
   */
  private ahead(q: Puck, from: string, dt: number) {
    const side = this.sideOf(from);
    const r = side !== null ? this.remote[side] : null;
    const ms: [Mallet, Mallet] = [{ ...AWAY[0] }, { ...AWAY[1] }];
    let left = dt;
    if (r && side !== null) {
      // In short steps, each with the mallet sweeping on at its speed (stepRink sweeps within a step).
      const m = ms[side];
      m.vx = r.vx;
      m.vz = r.vz;
      let t = 0;
      while (left > 1e-6) {
        const h = Math.min(0.05, left);
        left -= h;
        t += h;
        m.x = r.x + r.vx * t;
        m.z = r.z + r.vz * t;
        clampMallet(m, side);
        stepRink(q, ms, h);
      }
      return;
    }
    stepRink(q, ms, dt);
  }

  /** Puck to (x, z) moving (vx, vz): the drawn puck eases there (or jumps). */
  private setPuck(x: number, z: number, vx: number, vz: number, jump: boolean) {
    const dx = x - this.puck.x,
      dz = z - this.puck.z;
    const err = Math.hypot(dx, dz);
    if (jump) {
      this.off.x = this.off.z = 0;
    } else {
      this.off.x -= dx;
      this.off.z -= dz;
      this.stats.corrections++;
      this.stats.maxCorrection = Math.max(this.stats.maxCorrection, err);
    }
    this.puck.x = x;
    this.puck.z = z;
    this.puck.vx = vx;
    this.puck.vz = vz;
  }

  private hearGoal(d: Record<string, unknown>) {
    if (num(d.gid) !== this.gid) return;
    const sc = d.sc as unknown[];
    if (!Array.isArray(sc)) return;
    const e = num(d.e);
    if (e > this.epoch) {
      this.epoch = e;
      this.auth = String(d.au ?? '');
      this.authKind = 0;
    }
    this.applyGoal(num(sc[0]), num(sc[1]), num(d.end) === 1 ? 1 : 0);
  }

  /** The score moved on to (a, b): into end `end` (-1: unknown, from a late word). */
  private applyGoal(a: number, b: number, end: number) {
    if (a + b <= this.score[0] + this.score[1]) return;
    const scorer: Side = a > this.score[0] ? 0 : 1;
    this.score[0] = a;
    this.score[1] = b;
    const into: Side = end === 0 || end === 1 ? end : ((1 - scorer) as Side);
    this.lastEnd = into;
    this.serve(into);
    this.emit({ k: 'scored', scorer, sc: [a, b] });
    if (Math.max(a, b) >= HOCKEY_TO && this.phase === 'play') {
      this.phase = 'over';
      this.overT = OVER_SECS;
      this.emit({ k: 'over', winner: a >= HOCKEY_TO ? 0 : 1 });
    }
  }

  /** The puck waits at the centre of `to`'s half. */
  private serve(to: Side) {
    this.setPuck(0, to === 0 ? 0.3 : -0.3, 0, 0, true);
    this.serveT = SERVE_SECS;
  }

  // --- The frame -------------------------------------------------------------------------

  step(dt: number) {
    this.time += dt;
    const self = this.self;
    if (this.pending && this.time - this.pending.at > 3) this.pending = null;
    if (this.phase !== 'idle') this.tidy();
    // My mallet (and the house's, if I run it); friends' mallets a hair ahead of their last word.
    for (const s of [0, 1] as const) {
      const m = this.mallets[s];
      const h = this.sides[s];
      if (this.canDrive(s)) {
        const t = this.target[s];
        if (t) driveMallet(m, t.x, t.z, 9, dt, s);
        else m.vx = m.vz = 0;
      } else if (h === 'ai' && this.iAmMaster) {
        if (this.phase === 'play') {
          const a = aiTarget(this.puck, m, s, this.skill);
          driveMallet(m, a.x, a.z, a.speed, dt, s);
        } else m.vx = m.vz = 0;
      } else this.follow(m, s, dt);
    }
    if (this.phase === 'play') this.play(dt, self);
    else if (this.phase === 'over') {
      this.overT -= dt;
      if (this.overT <= 0) {
        this.phase = 'idle';
        const was: [Holder, Holder] = [...this.sides];
        this.sides = ['', ''];
        this.emit({ k: 'roster', was, now: ['', ''] });
        this.emit({ k: 'idle' });
      }
    } else {
      // Nobody's game: bat the puck about (on my machine only).
      const g = stepRink(this.puck, this.mallets, dt, (e) => this.emit(e));
      if (g !== null || Math.abs(this.puck.z) > RINK.halfL + 0.05) this.serve(this.puck.z > 0 ? 0 : 1);
      this.serveT = 0;
    }
    // The drawn puck: the physics plus what's left of the last correction.
    // (Exponentially, but never faster than the puck's own top speed: a big correction glides, it doesn't blink.)
    const o = Math.hypot(this.off.x, this.off.z);
    if (o > 1e-9) {
      const k = Math.max(Math.exp(-dt / EASE), 1 - (RINK.maxSpeed * 0.85 * dt) / o);
      this.off.x *= k;
      this.off.z *= k;
    }
    this.view.x = this.puck.x + this.off.x;
    this.view.z = this.puck.z + this.off.z;
    this.sendPlay(dt);
  }

  /** A friend's mallet: toward where it is now (last word plus its speed times the lag), eased. */
  private follow(m: Mallet, s: Side, dt: number) {
    const r = this.remote[s];
    if (!r) {
      m.vx = m.vz = 0;
      return;
    }
    const ahead = Math.min(0.15, this.time - r.at + this.lag);
    const tx = r.x + r.vx * ahead,
      tz = r.z + r.vz * ahead;
    const px = m.x,
      pz = m.z;
    const k = 1 - Math.exp(-dt / 0.035);
    m.x += (tx - m.x) * k;
    m.z += (tz - m.z) * k;
    clampMallet(m, s);
    if (dt > 0) {
      // Its speed for hits: what it's really doing (its word), not just my easing.
      m.vx = r.vx * 0.7 + ((m.x - px) / dt) * 0.3;
      m.vz = r.vz * 0.7 + ((m.z - pz) / dt) * 0.3;
    }
  }

  private play(dt: number, self: string) {
    if (this.serveT > 0) {
      this.serveT -= dt;
      return;
    }
    const mine = this.mySide;
    const authed = this.auth === self;
    let hitByMe = false;
    const g = stepRink(this.puck, this.mallets, dt, (e) => {
      if (e.k === 'hit' && mine !== null && e.side === mine) hitByMe = true;
      if (e.k !== 'goal') this.emit(e);
    });
    // I hit it: it's mine now (everyone hears so with my next word). Even if it already was: a hit outranks
    // the other player's machine taking it at the same moment because it crossed into their half on their screen.
    if (hitByMe && (!authed || (this.sides[0] !== 'ai' && this.sides[1] !== 'ai'))) this.claim(true);
    if (g !== null) {
      if (this.auth === self) {
        // My machine has the puck: the goal stands.
        const a = this.score[0] + (g === 1 ? 1 : 0),
          b = this.score[1] + (g === 0 ? 1 : 0);
        const into = this.sides[g];
        this.epoch++;
        this.auth = human(into) && this.present(into) ? into : self;
        this.authKind = 0;
        this.emit({ k: 'goal', side: g });
        this.link?.send({
          k: 'goal',
          gid: this.gid,
          sc: [a, b],
          end: g,
          e: this.epoch,
          au: this.auth,
        });
        this.applyGoal(a, b, g);
      } else {
        // Someone else's to call: hold it in the mouth until they do (or correct it).
        this.puck.z = Math.sign(this.puck.z) * (RINK.halfL + RINK.puckR * 1.2);
        this.puck.vx = this.puck.vz = 0;
      }
      return;
    }
    // A puck nobody can reach (pinned in a corner, dead at the rail): the table serves it again where it lies.
    if (this.auth === self && Math.hypot(this.puck.vx, this.puck.vz) < 0.08) {
      this.stillT += dt;
      if (this.stillT > STUCK) {
        this.stillT = 0;
        this.serve(this.puck.z > 0 ? 0 : 1);
        this.sendT = 0;
        return;
      }
    } else this.stillT = 0;
    // Past the line into the other player's half: it's theirs (and they take it as soon as their own machine
    // shows it there, rather than waiting a round trip to hear so: both make the same claim).
    if (mine !== null) {
      const other = (1 - mine) as Side;
      const h = this.sides[other];
      if (human(h) && this.present(h)) {
        const dir = other === 0 ? 1 : -1;
        if (this.auth === self && this.puck.z * dir > HANDOFF) {
          this.epoch++;
          this.auth = h;
          this.authKind = 0;
          this.stats.handoffs++;
          this.sendT = 0;
        } else if (this.auth === h && -this.puck.z * dir > HANDOFF) this.claim(false);
      }
    }
  }

  /** The master's chores: players gone quiet lose their side; the house always has the puck's authority covered. */
  private tidy() {
    if (this.phase !== 'play') return;
    const m = this.master;
    if (!m) {
      // Nobody's at the table any more: the game's over for everyone watching.
      const anyone = this.sides.some((h) => human(h));
      if (anyone) {
        this.phase = 'idle';
        const was: [Holder, Holder] = [...this.sides];
        this.sides = ['', ''];
        this.emit({ k: 'roster', was, now: ['', ''] });
        this.emit({ k: 'idle' });
      }
      return;
    }
    if (m !== this.self) return;
    for (const s of [0, 1] as const) {
      const h = this.sides[s];
      if (human(h) && !this.present(h)) {
        this.takeSide(s, 'ai');
        return;
      }
    }
    if (!this.present(this.auth) || !this.sides.includes(this.auth)) {
      this.epoch++;
      this.auth = this.self;
      this.authKind = 0;
      this.publishRoster(true);
    }
  }

  private sendPlay(dt: number) {
    const link = this.link;
    if (!link) return;
    const s = this.mySide;
    if (s === null || this.phase === 'idle') return;
    if (this.iAmMaster) {
      this.rosterT -= dt;
    }
    this.sendT -= dt;
    if (this.sendT > 0) return;
    const two = human(this.sides[0]) && human(this.sides[1]);
    this.sendT = two || link.watched?.() !== false ? SEND_EVERY : IDLE_SEND;
    const m = this.mallets[s];
    const msg: Record<string, unknown> = {
      k: 'h',
      gid: this.gid,
      s,
      t: r3(this.time),
      m: [r3(m.x), r3(m.z), r3(m.vx), r3(m.vz)],
      e: this.epoch,
      au: this.auth,
      ak: this.authKind,
      sc: [...this.score],
      ge: this.lastEnd,
    };
    const other = this.sides[1 - s];
    const heard = human(other) ? this.echo.get(other) : undefined;
    if (heard) msg.ec = [heard.t, r3(this.time - heard.at)];
    if (this.auth === this.self) {
      const p = this.puck;
      msg.p = [r3(p.x), r3(p.z), r3(p.vx), r3(p.vz)];
      msg.lt = r3(this.lag);
      if (this.serveT > 0) msg.sv = r3(this.serveT);
    }
    if (this.iAmMaster) {
      const ai = this.sideOf('ai');
      if (ai !== null) {
        const a = this.mallets[ai];
        msg.am = [r3(a.x), r3(a.z), r3(a.vx), r3(a.vz)];
      }
      if (this.rosterT <= 0) {
        this.rosterT = 1;
        const { p: _p, ...g } = this.rosterMsg();
        void _p;
        msg.G = g;
      }
    }
    this.stats.sent++;
    link.send(msg);
  }
}
