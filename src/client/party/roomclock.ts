/**
 * The room's clock: everyone at the party on the host's wall clock.
 *
 * The night (schedule.ts), the records on the decks (scratch.ts: a record at
 * rest plays at wall time × speed + its offset), the DJ's crowd control
 * (deckwire.ts: gesture times) and the countdown to her walk-on are all
 * functions of wall time. Two machines whose clocks disagree by a second would
 * hear the decks a second apart and see her walk on a second apart, so every
 * guest measures how far its clock is from the host's, NTP-style, and the
 * party runs on `now()`: local time plus that offset (the host's is 0; a
 * guest who takes over from a host who left keeps theirs, so the night goes on
 * on the same clock).
 *
 * On the wire, in each player's state (only while sampling, so a quiet
 * player's state doesn't change every packet):
 *  - a guest's `wc`: its wall clock (ms) when that state was built, held for
 *    a few packets each round (one round every half second until it's
 *    settled, then every few seconds);
 *  - the host's `ce`: per guest, [their `wc` as first heard, how long the host
 *    had held it (ms)] plus its own `wc` (ms), for a second after each.
 * A guest hearing the host's echo of its own `wc` has the four times of an
 * NTP exchange: offset = ((t2 − t1) + (t3 − t4)) / 2, the round trip
 * (t4 − t1) − (t3 − t2). The sample with the shortest round trip of the last
 * few is the best (the least queueing); the offset eases to it, and jumps when
 * it's far out (first contact).
 *
 * Pure (a clock function injected): tests/partynet.test.ts.
 */

export interface ClockFields {
  wc?: number;
  ce?: Record<string, [number, number]>;
}

/** One round of a guest's sampling lasts this long (s); rounds come this often until settled, then that often. */
const ROUND_HOLD = 0.3;
const ROUND_FAST = 0.5;
const ROUND_SLOW = 4;
/** Samples kept (the best of these wins). */
const KEEP = 24;
/** Settled after this many samples. */
const SETTLE = 6;
/** The host echoes a guest's time for this long after hearing it (s). */
const ECHO_FOR = 1;
/** An estimate this far from the offset in use (ms) is a jump, not a slew. */
const JUMP_MS = 250;

export class RoomClock {
  /** Add to the local wall clock (ms) for the room's (the host's). */
  offset = 0;
  /** Enough samples to trust the offset. */
  settled = false;
  /** Samples taken (tests, the curious). */
  samples = 0;
  /** The best round trip in hand (ms). */
  rtt = Infinity;
  private best: { rtt: number; off: number }[] = [];
  private round = 0;
  private hold = 0;
  private wcSent = 0;
  /** Host: guests' times heard (their wc, when, until). */
  private echoes = new Map<string, { wc: number; at: number; until: number }>();
  /** The last state object heard from each friend (a new one is a new packet). */
  private seen = new Map<string, unknown>();
  private t = 0;

  constructor(private wall: () => number = () => Date.now()) {}

  /** The room's time now (ms). */
  now(): number {
    return this.wall() + this.offset;
  }

  /** Steps the clock's own timers (s). */
  tick(dt: number) {
    this.t += dt;
    this.round -= dt;
    this.hold -= dt;
  }

  /** What goes in my state (fields to merge in): `host`: I'm the host. */
  fields(host: boolean): ClockFields {
    const w = this.wall();
    if (host) {
      const ce: Record<string, [number, number]> = {};
      let any = false;
      for (const [id, e] of this.echoes) {
        if (this.t > e.until) {
          this.echoes.delete(id);
          continue;
        }
        ce[id] = [e.wc, Math.round(w - e.at)];
        any = true;
      }
      // (The room's time, not my wall clock: a guest who took over from a host who left keeps everyone on the old host's.)
      return any ? { wc: Math.round(this.now()), ce } : {};
    }
    if (this.round <= 0) {
      this.round = this.settled ? ROUND_SLOW : ROUND_FAST;
      this.hold = ROUND_HOLD;
      this.wcSent = Math.round(w);
    }
    return this.hold > 0 ? { wc: this.wcSent } : {};
  }

  /**
   * Friends' states this frame (session.friendStates()): the host notes guests'
   * times to echo; a guest takes a sample from each fresh host packet echoing its own.
   */
  hear(friends: readonly { id: string; state: { host?: boolean; wc?: unknown; ce?: unknown } }[], selfId: string, host: boolean) {
    const t4 = this.wall();
    for (const { id, state } of friends) {
      if (this.seen.get(id) === state) continue;
      this.seen.set(id, state);
      const wc = Number(state.wc);
      if (host) {
        if (!Number.isFinite(wc)) continue;
        const e = this.echoes.get(id);
        if (!e || e.wc !== wc) this.echoes.set(id, { wc, at: t4, until: this.t + ECHO_FOR });
        continue;
      }
      if (!state.host || !Number.isFinite(wc)) continue;
      const echo = (state.ce as Record<string, unknown> | undefined)?.[selfId];
      if (!Array.isArray(echo) || echo.length < 2) continue;
      const t1 = Number(echo[0]),
        held = Number(echo[1]);
      if (!Number.isFinite(t1) || !Number.isFinite(held) || t1 > t4) continue;
      const t3 = wc,
        t2 = t3 - held;
      this.sample((t4 - t1) - (t3 - t2), (t2 - t1 + (t3 - t4)) / 2);
    }
    for (const id of [...this.seen.keys()]) if (!friends.some((f) => f.id === id)) this.seen.delete(id);
  }

  /** One NTP sample: its round trip and offset (ms). */
  sample(rtt: number, off: number) {
    if (!(rtt >= 0) || !Number.isFinite(off)) return;
    this.samples++;
    this.best.push({ rtt, off });
    if (this.best.length > KEEP) this.best.shift();
    let b = this.best[0];
    for (const s of this.best) if (s.rtt < b.rtt) b = s;
    this.rtt = b.rtt;
    if (!this.settled || Math.abs(b.off - this.offset) > JUMP_MS) this.offset = b.off;
    else this.offset += (b.off - this.offset) * 0.3;
    if (this.samples >= SETTLE) this.settled = true;
  }
}
