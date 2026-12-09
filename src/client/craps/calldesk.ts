import { CrapsGame, type CrapsLimits } from '../../rules/craps';
import { callFromWire, checkCall, type CallBet, type CrapsCall } from '../../rules/crapscalls';
import type { Bankroll } from '../../rules/bankroll';

/**
 * The dealers' side of a called bet (pure logic, no three.js: unit tested).
 *
 * A chip tossed into the middle of the layout waits there ("parked") for its
 * call. A call made a little before the chip lands (you shout "hard eight!"
 * as you toss it) counts for it; one made after it lands books it at once.
 * Nothing called within `prompt` seconds: the stickman asks ("What do you
 * want, shooter?"); still nothing by `giveBack`: the chip comes back to your
 * rail. The chip's own value is the bet (a $25 chip called "horn" is a $25
 * horn, split the way a dealer splits it: rules/crapscalls.ts).
 */
export const CALL_TIMING = {
  /** A call this many seconds before the chip lands still counts for it. */
  before: 5,
  /** Nothing called this long after it landed: the dealer asks. */
  prompt: 6,
  /** ...and this long after it landed, gives it back. */
  giveBack: 16,
};

export interface Parked {
  key: number;
  amount: number;
  /** Who tossed it (this machine: 'me'). */
  owner: string;
  /** When it landed (desk clock, s). */
  since: number;
  prompted: boolean;
  /** Its call is with the dealer (or the host): not taken again until it's settled or refused. */
  busy: boolean;
}

export type DeskEvent =
  | { type: 'book'; chip: Parked; call: CrapsCall }
  | { type: 'prompt'; chip: Parked }
  | { type: 'giveBack'; chip: Parked }
  /** A call with no chip for it (yet): held for `before` seconds. */
  | { type: 'held'; call: CrapsCall; owner: string };

export class CallDesk {
  now = 0;
  readonly parked: Parked[] = [];
  private calls: { call: CrapsCall; at: number; owner: string }[] = [];
  private nextKey = 1;

  /** A chip came to rest in the middle. */
  land(amount: number, owner = 'me'): { chip: Parked; events: DeskEvent[] } {
    const chip: Parked = { key: this.nextKey++, amount, owner, since: this.now, prompted: false, busy: false };
    this.parked.push(chip);
    this.dropStale();
    const i = this.calls.findIndex((c) => c.owner === owner);
    if (i < 0) return { chip, events: [] };
    const [c] = this.calls.splice(i, 1);
    chip.busy = true;
    return { chip, events: [{ type: 'book', chip, call: c.call }] };
  }

  /** A call was made (said out loud, or picked on the screen). */
  call(call: CrapsCall, owner = 'me'): DeskEvent[] {
    const chip = this.parked.find((p) => p.owner === owner && !p.busy);
    if (chip) {
      chip.busy = true;
      return [{ type: 'book', chip, call }];
    }
    this.dropStale();
    this.calls = this.calls.filter((c) => c.owner !== owner);
    this.calls.push({ call, at: this.now, owner });
    return [{ type: 'held', call, owner }];
  }

  /** A chip waiting for its call (not one whose call is with the dealer)? */
  waiting(owner = 'me'): Parked | null {
    return this.parked.find((p) => p.owner === owner && !p.busy) ?? null;
  }

  /** The dealer couldn't book that call (come on the come-out...): the chip waits for another, the clock starts again. */
  refuse(key: number) {
    const p = this.parked.find((x) => x.key === key);
    if (!p) return;
    p.busy = false;
    p.since = this.now;
    p.prompted = false;
  }

  /** Booked or given back: it's off the desk. */
  settle(key: number): Parked | null {
    const i = this.parked.findIndex((x) => x.key === key);
    return i < 0 ? null : this.parked.splice(i, 1)[0];
  }

  update(dt: number): DeskEvent[] {
    this.now += dt;
    const out: DeskEvent[] = [];
    for (const p of this.parked) {
      if (p.busy) continue;
      const age = this.now - p.since;
      if (!p.prompted && age >= CALL_TIMING.prompt) {
        p.prompted = true;
        out.push({ type: 'prompt', chip: p });
      }
      if (age >= CALL_TIMING.giveBack) {
        p.busy = true;
        out.push({ type: 'giveBack', chip: p });
      }
    }
    this.dropStale();
    return out;
  }

  private dropStale() {
    this.calls = this.calls.filter((c) => this.now - c.at <= CALL_TIMING.before);
  }
}

// ---------------------------------------------------------------------------
// The room's say (host-authoritative booking)
// ---------------------------------------------------------------------------

/** A sink bankroll: checking a layout without touching anyone's money. */
const SINK = { credit() {}, debit() {}, countRound() {}, canAfford: () => true } as unknown as Bankroll;

/**
 * The machine running the table decides whether a call books (the point and
 * the phase are its; the asker's own bets on those spots ride along with the
 * request, for the table maximum). Returns the bets to book, or why not.
 */
export function decideCall(o: { point: number | null; open: boolean; limits?: CrapsLimits; bets: Record<string, number>; call: CrapsCall; amount: number }): CallBet[] | string {
  if (!o.open) return 'Dice are out';
  const g = new CrapsGame(SINK, o.limits);
  g.point = o.point;
  for (const [k, v] of Object.entries(o.bets)) if (Number.isFinite(v) && v > 0) g.bets.set(k, v);
  return checkCall(g, o.call, o.amount);
}

/** What CallNet needs from the room (net/session.ts, net/authority.ts): tests give it a fake. */
export interface CallBus {
  selfId: string;
  /** This machine runs the table. */
  host(): boolean;
  emit(kind: string, data: Record<string, unknown>): void;
  on(kind: string, fn: (from: { id: string; name: string }, d: Record<string, unknown>) => void): void;
}

/** What the host knows of the table. */
export interface CallTable {
  point: number | null;
  open: boolean;
  limits?: CrapsLimits;
}

/**
 * Asking the host to book a call (a guest), and booking for everyone (the
 * host). Wire: `ccall?` {k, call, a, b} (my chip `k` of $a, called `call`;
 * my bets on its spots `b`), answered by `ccall` {to, k, ok, bets | why, call, name}
 * (sent to the room: everyone's dealers know who called what).
 */
export class CallNet {
  private waiting = new Map<number, { reply: (r: CallBet[] | string) => void; t: number; local: () => CallBet[] | string }>();
  private time = 0;
  /** No answer from the host this long (s): book it here (the host has gone). */
  static TIMEOUT = 2.5;
  /** Someone's call was booked (or refused): their name, the call, and what. */
  onRoomCall: ((who: { id: string; name: string }, call: CrapsCall, r: CallBet[] | string) => void) | null = null;

  constructor(
    private bus: CallBus,
    private table: () => CallTable,
  ) {
    bus.on('ccall?', (f, d) => {
      if (!bus.host()) return;
      const call = callFromWire(d.call);
      const amount = Number(d.a);
      const k = Number(d.k);
      if (!call || !(amount > 0) || !Number.isInteger(k)) return;
      const bets: Record<string, number> = {};
      if (d.b && typeof d.b === 'object') for (const [id, v] of Object.entries(d.b as Record<string, unknown>)) if (typeof v === 'number') bets[id] = v;
      const t = table();
      const r = decideCall({ point: t.point, open: t.open, limits: t.limits, bets, call, amount });
      bus.emit('ccall', { to: f.id, k, call, name: f.name, ...(typeof r === 'string' ? { ok: 0, why: r } : { ok: 1, bets: r.map((b) => [b.id, b.amount]) }) });
      this.onRoomCall?.(f, call, r);
    });
    bus.on('ccall', (f, d) => {
      const call = callFromWire(d.call);
      if (!call) return;
      const r: CallBet[] | string = d.ok ? parseBets(d.bets) : String(d.why ?? 'No bet');
      if (d.to === bus.selfId) {
        const w = this.waiting.get(Number(d.k));
        if (!w) return;
        this.waiting.delete(Number(d.k));
        w.reply(r);
      } else this.onRoomCall?.({ id: String(d.to ?? ''), name: String(d.name || f.name || 'A player') }, call, r);
    });
  }

  /**
   * Book a call on chip `k` ($amount). The host decides at once (here); a
   * guest asks the host and `reply` comes when it answers (or, no answer in
   * time, decided here). `mine`: my bets on the layout now.
   */
  ask(k: number, call: CrapsCall, amount: number, mine: Record<string, number>, reply: (r: CallBet[] | string) => void) {
    const local = () => {
      const t = this.table();
      return decideCall({ point: t.point, open: t.open, limits: t.limits, bets: mine, call, amount });
    };
    if (this.bus.host()) {
      const r = local();
      reply(r);
      this.bus.emit('ccall', { to: this.bus.selfId, k, call, name: '', ...(typeof r === 'string' ? { ok: 0, why: r } : { ok: 1, bets: r.map((b) => [b.id, b.amount]) }), own: 1 });
      return;
    }
    this.waiting.set(k, { reply, t: this.time, local });
    this.bus.emit('ccall?', { k, call: { ...call }, a: amount, b: mine });
  }

  update(dt: number) {
    this.time += dt;
    for (const [k, w] of this.waiting) {
      if (this.time - w.t < CallNet.TIMEOUT) continue;
      this.waiting.delete(k);
      w.reply(w.local());
    }
  }
}

function parseBets(a: unknown): CallBet[] | string {
  if (!Array.isArray(a)) return 'No bet';
  const out: CallBet[] = [];
  for (const x of a) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || !(Number(x[1]) > 0)) return 'No bet';
    out.push({ id: x[0], amount: Number(x[1]) });
  }
  return out.length ? out : 'No bet';
}
