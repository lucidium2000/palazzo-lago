import { packDecks, unpackDecks } from './deckwire';
import { OMEGA } from './scratch';

/**
 * The decks shared by the room: back-to-back DJing, and everyone hearing (and
 * seeing) the same mix.
 *
 * Anyone up behind the decks publishes them (`dk`: the faders, where each
 * record is, which controls their hands are on, and when each control was last
 * touched) and the platters they're running (`dp`: each record's angle and
 * speed, sampled every frame). Each of the five controls (the crossfader, the
 * two channel faders, the two platters) belongs to whoever touched it last:
 * touches are numbered on a room-wide counter (Lamport: one more than any
 * touch anyone has heard of), the highest wins, ties to the larger id. So two
 * players can work a deck each, or share one and take a fader off each other;
 * every machine agrees who has what without asking anyone, and anyone whose
 * control was taken lets go of it (`lost`) until they lift their hand.
 *
 * Scratching: the owner's platter goes out as its angle and speed per frame
 * (up to 60 a second, the last 0.3 s in every state so a lost or coalesced
 * packet costs nothing); a friend's machine plays the motion back a beat
 * behind (a jitter buffer per stream) and drives its record from it, the
 * picture (the record turning, their hands on it) and the sound (the speed is
 * the playback rate: scratch.ts DeckDSP), so the scratch is heard as it was
 * made, not as a sound effect. A platter running at speed sends just its
 * latest sample.
 *
 * Pure (no three.js, no audio): tests/partynet.test.ts.
 */

export type Ctl = 'xf' | 'volA' | 'volB' | 'pA' | 'pB';
export const CTLS: readonly Ctl[] = ['xf', 'volA', 'volB', 'pA', 'pB'];

export interface PlatterNow {
  /** Radians turned (unbounded). */
  angle: number;
  /** Playback rate (1 at speed, 0 held still, negative backwards). */
  rate: number;
  held: boolean;
  /**
   * A friend's platter: how long ago (s, on the room's clock) the motion being
   * played back happened, so their scratch takes up the record from where theirs
   * was then (scratch.ts: the same stretch of the record, not a nearby one).
   */
  lag?: number;
}

/** This machine's decks this frame. */
export interface DeckLocal {
  /** You're up at the decks. */
  at: boolean;
  xf: number;
  volA: number;
  volB: number;
  /** Where the records are (s: scratch.ts offsets). */
  off: [number, number];
  /** Which controls your hands (or the mouse) are on. */
  holding: Record<Ctl, boolean>;
  platters: [PlatterNow, PlatterNow];
}

/** The room's decks as everyone hears them. */
export interface DeckMix {
  /** Someone (you or a friend) is at the decks. */
  anyone: boolean;
  /** Who's at the decks (ids: 'me' for you). */
  players: string[];
  /** Each control's owner ('me', a friend's id, or null: nobody at the decks). */
  owner: Record<Ctl, string | null>;
  xf: number;
  volA: number;
  volB: number;
  off: [number, number];
  /** Per platter: what a friend's doing with it (follow it), or null (yours, or nobody's: your own physics). */
  follow: [PlatterNow | null, PlatterNow | null];
  /** Controls you're holding that a friend has taken since: let go. */
  lost: Ctl[];
  /** Friends' hands on the controls (screen players' arms reach for them): per friend id, the controls they hold. */
  hands: Map<string, Ctl[]>;
}

/** A stream is played back at least this far behind its newest sample, past the quickest transit (s)... */
export const STREAM_DELAY = 0.15;
/** ...or longer when packets come further apart (the longest recent gap between them, plus a margin). */
const GAP_MARGIN = 0.035;
/** The playhead runs between 0.9 and 1.1 × real time to catch up or fall back (no jumps in the scratch)... */
const SLEW = 0.05;
/** ...unless it's this far out (s): then it jumps. */
const SNAP_S = 0.35;
/** Samples ride along in every state for this long (s). */
const WINDOW = 0.3;
/** At most one sample per this long (s): 60 a second. */
const SPACING = 1 / 61;
/** The playback offset relaxes upward this fast (s per s: a slower path recovers). */
const RELAX = 0.002;

interface Sample {
  /** The sender's own clock (s). */
  t: number;
  angle: number;
  rate: number;
  held: boolean;
}

const active = (s: Sample) => s.held || Math.abs(s.rate - 1) > 0.004;

/** One friend's platter, played back from the samples heard (a jitter buffer on their clock). */
export class PlatterStream {
  private q: Sample[] = [];
  /** Their clock − ours, minus the quickest transit seen (s). */
  private lead = NaN;
  private head = -Infinity;
  private lastT = -Infinity;
  private heardAt = NaN;
  /** The sender's room clock minus its own (s), as last heard. */
  roomLead = NaN;
  /** The recent times between packets (s). */
  private gaps: number[] = [];

  /** How far behind playback runs (s, past the quickest transit): up at once when packets slow, down only gently. */
  delay = STREAM_DELAY;
  private wantDelay() {
    return Math.min(0.5, Math.max(STREAM_DELAY, Math.max(0, ...this.gaps) + GAP_MARGIN));
  }

  /** Samples heard (their clock, s; `roomLead`: their room clock minus that, when sent). */
  push(samples: readonly Sample[], now: number, roomLead = NaN) {
    if (Number.isFinite(roomLead)) this.roomLead = roomLead;
    let fresh = false;
    for (const s of samples) {
      if (s.t <= this.lastT + 1e-6) continue;
      this.q.push(s);
      this.lastT = s.t;
      fresh = true;
    }
    if (!fresh) return;
    // (A stream starting again after a while: that pause isn't the pace of its packets.)
    const g = now - this.heardAt;
    if (g < 0.45) {
      this.gaps.push(Math.max(0, g));
      if (this.gaps.length > 16) this.gaps.shift();
    }
    this.heardAt = now;
    const o = now - this.lastT;
    this.lead = Number.isFinite(this.lead) ? Math.min(this.lead, o) : o;
    // Keep two seconds behind the playhead.
    while (this.q.length > 2 && this.q[1].t < this.lastT - 2) this.q.shift();
  }

  /** Where the playhead is (the sender's clock, s). */
  get playhead() {
    return this.head;
  }

  /** The platter at our time `now` (null before anything's heard). */
  at(now: number, dt = 0): PlatterNow | null {
    const q = this.q;
    if (!q.length || !Number.isFinite(this.lead)) return null;
    this.lead += RELAX * dt;
    const wd = this.wantDelay();
    this.delay = wd > this.delay ? wd : Math.max(wd, this.delay - 0.01 * dt);
    // The playhead runs on in real time, easing (never jumping) toward where it should be.
    const want = now - this.lead - this.delay;
    // (Between scratches, at speed, it can just go there: nothing to hear.)
    // (And while the stream's pace is still being learned: its first few packets.)
    const calm = (!active(q[0]) && !(q[1] && active(q[1]))) || this.gaps.length < 3;
    if (!Number.isFinite(this.head) || calm || Math.abs(want - this.head) > SNAP_S) this.head = want;
    else this.head += dt + Math.max(-SLEW * dt, Math.min(SLEW * dt, want - this.head - dt));
    const h = this.head;
    while (q.length > 2 && q[1].t <= h) q.shift();
    const a = q[0];
    if (h <= a.t) return { angle: a.angle, rate: a.rate, held: a.held };
    const b = q[1];
    if (!b || h >= b.t) {
      // Ran past what's been heard: carry on as it was going (held still while held).
      const last = b ?? a;
      const go = last.held ? 0 : last.rate * OMEGA * Math.min(1, h - last.t);
      return { angle: last.angle + go, rate: last.rate, held: last.held };
    }
    const k = (h - a.t) / (b.t - a.t);
    return { angle: a.angle + (b.angle - a.angle) * k, rate: a.rate + (b.rate - a.rate) * k, held: a.held };
  }
}

/**
 * Platter samples on the wire (`dp`): per deck [k, n, t0 (ms, the sender's clock), its room
 * clock then (ms; 0: unknown), then n × (dt ms, angle mrad, rate ×1000, held)].
 */
export function packStream(decks: { k: number; s: readonly Sample[] }[], roomLead = NaN): number[] {
  const out: number[] = [];
  for (const { k, s } of decks) {
    if (!s.length) continue;
    const t0 = Math.round(s[0].t * 1000);
    out.push(k, s.length, t0, Number.isFinite(roomLead) ? t0 + Math.round(roomLead * 1000) : 0);
    for (const x of s) out.push(Math.round(x.t * 1000) - t0, Math.round(x.angle * 1000), Math.round(x.rate * 1000), x.held ? 1 : 0);
  }
  return out;
}

export function unpackStream(a: unknown): { k: number; s: Sample[]; roomLead: number }[] {
  if (!Array.isArray(a)) return [];
  const n = a.map(Number);
  const out: { k: number; s: Sample[]; roomLead: number }[] = [];
  let i = 0;
  while (i + 4 <= n.length) {
    const k = n[i],
      cnt = n[i + 1],
      t0 = n[i + 2],
      r0 = n[i + 3];
    i += 4;
    if ((k !== 0 && k !== 1) || !(cnt > 0) || cnt > 64 || !Number.isFinite(t0) || i + cnt * 4 > n.length) break;
    const s: Sample[] = [];
    for (let j = 0; j < cnt; j++, i += 4) {
      const [dt, ang, rate, held] = n.slice(i, i + 4);
      if (![dt, ang, rate].every(Number.isFinite)) continue;
      s.push({ t: (t0 + dt) / 1000, angle: ang / 1000, rate: Math.max(-8, Math.min(8, rate / 1000)), held: held === 1 });
    }
    out.push({ k, s, roomLead: r0 > 0 ? (r0 - t0) / 1000 : NaN });
  }
  return out;
}

interface Entry {
  id: string;
  xf: number;
  volA: number;
  volB: number;
  off: [number, number];
  holds: boolean[];
  stamps: number[];
}

const beats = (a: { s: number; id: string }, b: { s: number; id: string }) => a.s > b.s || (a.s === b.s && a.id > b.id);

export class DeckShare {
  /** The room's touch counter (the highest touch heard of). */
  clock = 0;
  /** When I last touched each control (CTLS order). */
  readonly stamps = [0, 0, 0, 0, 0];
  private was: Record<Ctl, boolean> = { xf: false, volA: false, volB: false, pA: false, pB: false };
  private t = 0;
  /** My platters' recent samples (each deck). */
  private mine: [Sample[], Sample[]] = [[], []];
  private streams = new Map<string, [PlatterStream, PlatterStream]>();
  private last: DeckLocal | null = null;
  private owned: Record<Ctl, string | null> = { xf: null, volA: null, volB: null, pA: null, pB: null };

  /** The room's clock (ms: roomclock.ts), to say how long ago a friend's scratch happened. */
  roomNow: (() => number) | null = null;

  /** `selfId`: my id in the room (ties between touches go to the larger id). */
  constructor(public selfId = 'me') {}

  /**
   * One frame: my decks (as my hands left them), friends' states; returns the
   * room's mix and what to follow. `dt`: the frame (s).
   */
  update(dt: number, local: DeckLocal, friends: readonly { id: string; state: { dk?: unknown; dp?: unknown } }[]): DeckMix {
    this.t += dt;
    const entries: Entry[] = [];
    for (const { id, state } of friends) {
      const d = unpackDecks(state.dk);
      if (!d) continue;
      entries.push({ id, xf: d.xf, volA: d.volA, volB: d.volB, off: [d.offA, d.offB], holds: [!!d.holdXf, !!d.holdVA, !!d.holdVB, !!d.holdA, !!d.holdB], stamps: d.stamps });
      for (const x of d.stamps) this.clock = Math.max(this.clock, x);
      let st = this.streams.get(id);
      if (!st) this.streams.set(id, (st = [new PlatterStream(), new PlatterStream()]));
      for (const { k, s, roomLead } of unpackStream(state.dp)) st[k].push(s, this.t, roomLead);
    }
    for (const id of [...this.streams.keys()]) if (!entries.some((e) => e.id === id)) this.streams.delete(id);

    // My touches: a fresh grab is a new touch (one more than any heard of).
    if (local.at) {
      for (let c = 0; c < CTLS.length; c++) {
        const k = CTLS[c];
        if (local.holding[k] && !this.was[k]) this.stamps[c] = ++this.clock;
        this.was[k] = local.holding[k];
      }
      entries.push({ id: this.selfId, xf: local.xf, volA: local.volA, volB: local.volB, off: [local.off[0], local.off[1]], holds: CTLS.map((k) => local.holding[k]), stamps: [...this.stamps] });
    } else for (const k of CTLS) this.was[k] = false;
    this.last = local;

    // Each control to whoever touched it last.
    const owner: Record<Ctl, string | null> = { xf: null, volA: null, volB: null, pA: null, pB: null };
    const win: (Entry | null)[] = CTLS.map(() => null);
    for (let c = 0; c < CTLS.length; c++) {
      let best: Entry | null = null;
      for (const e of entries) if (!best || beats({ s: e.stamps[c], id: e.id }, { s: best.stamps[c], id: best.id })) best = e;
      win[c] = best;
      owner[CTLS[c]] = best ? (best.id === this.selfId ? 'me' : best.id) : null;
    }
    this.owned = owner;
    const lost: Ctl[] = [];
    for (const k of CTLS) if (local.at && local.holding[k] && owner[k] !== 'me') lost.push(k);

    // My platters' samples (the ones I run), for the wire.
    for (let k = 0; k < 2; k++) {
      const s = this.mine[k];
      if (owner[k ? 'pB' : 'pA'] !== 'me') {
        s.length = 0;
        continue;
      }
      const p = local.platters[k];
      const x: Sample = { t: this.t, angle: p.angle, rate: p.rate, held: p.held };
      const prev = s[s.length - 1];
      // (At most 60 a second; a change of hold always counts.)
      if (!prev || this.t - prev.t >= SPACING || prev.held !== x.held) s.push(x);
      while (s.length > 1 && s[0].t < this.t - WINDOW) s.shift();
    }

    const val = (c: number, f: (e: Entry) => number, mine: number) => (win[c] ? f(win[c]!) : mine);
    const follow: [PlatterNow | null, PlatterNow | null] = [null, null];
    for (let k = 0; k < 2; k++) {
      const o = owner[k ? 'pB' : 'pA'];
      if (!o || o === 'me') continue;
      const st = this.streams.get(o)?.[k];
      const p = (follow[k] = st?.at(this.t, dt) ?? null);
      // How long ago that was, on the room's clock (0 when the clocks aren't known).
      if (p && st && this.roomNow && Number.isFinite(st.roomLead)) {
        const lag = this.roomNow() / 1000 - (st.playhead + st.roomLead);
        p.lag = Number.isFinite(lag) ? Math.max(0, Math.min(0.6, lag)) : 0;
      }
    }
    const hands = new Map<string, Ctl[]>();
    for (const e of entries) {
      if (e.id === this.selfId) continue;
      const held = CTLS.filter((k, c) => e.holds[c] && owner[k] === e.id);
      if (held.length) hands.set(e.id, held);
    }
    return {
      anyone: entries.length > 0,
      players: entries.map((e) => (e.id === this.selfId ? 'me' : e.id)),
      owner,
      xf: val(0, (e) => e.xf, local.xf),
      volA: val(1, (e) => e.volA, local.volA),
      volB: val(2, (e) => e.volB, local.volB),
      off: [val(3, (e) => e.off[0], local.off[0]), val(4, (e) => e.off[1], local.off[1])],
      follow,
      lost,
      hands,
    };
  }

  /** Is this control mine (or nobody's: my own physics)? */
  isMine(k: Ctl): boolean {
    const o = this.owned[k];
    return o === null || o === 'me';
  }

  /** My decks for my state (`dk`, `dp`), while I'm at them. */
  wire(): { dk?: number[]; dp?: number[] } {
    const l = this.last;
    if (!l?.at) return {};
    const p = l.platters;
    const dk = packDecks({
      xf: l.xf,
      volA: l.volA,
      volB: l.volB,
      offA: l.off[0],
      offB: l.off[1],
      rateA: p[0].rate,
      rateB: p[1].rate,
      holdA: l.holding.pA ? 1 : 0,
      holdB: l.holding.pB ? 1 : 0,
      holdXf: l.holding.xf ? 1 : 0,
      holdVA: l.holding.volA ? 1 : 0,
      holdVB: l.holding.volB ? 1 : 0,
      stamps: this.stamps,
    });
    const decks: { k: number; s: Sample[] }[] = [];
    for (let k = 0; k < 2; k++) {
      const s = this.mine[k];
      if (!s.length) continue;
      // At speed and nobody's hand on it: just where it is now.
      decks.push({ k, s: s.some(active) ? s : [s[s.length - 1]] });
    }
    const dp = packStream(decks, this.roomNow ? this.roomNow() / 1000 - this.t : NaN);
    return dp.length ? { dk, dp } : { dk };
  }
}

/** The decks as a machine has them (decks.ts; the tests' stand-in): what applying the room's mix needs. */
export interface DeckView {
  holding(): Record<Ctl, boolean>;
  drop(c: Ctl): void;
  setFader(id: 'xf' | 'volA' | 'volB', v: number): void;
  follow(k: number, s: PlatterNow | null): void;
  occupied: boolean;
}

/**
 * The room's mix onto this machine's decks: controls a friend took off you let
 * go, friends' faders where they have them, friends' platters followed, and
 * whether a friend's up there (the resident DJ stands aside).
 */
export function applyMix(view: DeckView, mix: DeckMix) {
  for (const c of mix.lost) view.drop(c);
  for (const id of ['xf', 'volA', 'volB'] as const) {
    const o = mix.owner[id];
    if (o && o !== 'me') view.setFader(id, mix[id]);
  }
  view.follow(0, mix.follow[0]);
  view.follow(1, mix.follow[1]);
  view.occupied = mix.players.some((p) => p !== 'me');
}
