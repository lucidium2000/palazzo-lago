import type { PlayerState } from './transport';

/**
 * Who runs the shared casino games (the roulette wheel, the dice, the card
 * tables, the slot banks' regulars): one machine in the room decides, and
 * everyone else plays what it decides.
 *
 *  - The host, while they're in the room.
 *  - Without a host (the moment between a host leaving and the next one
 *    taking over: net/star.ts, Session.meshElect): whoever already claimed
 *    it (`ta` in their state) keeps it while they're here. Once the new host
 *    is in, it's theirs.
 *  - Nobody claiming it (the one who had it just left): the lowest id among
 *    the players who have been here a moment (so a newcomer never grabs it
 *    before they've heard the room). Every machine works this out the same way.
 *  - Two claims at once (a split moment): the lower id keeps it, the other
 *    gives it up on its next frame.
 *
 * Pure apart from the clock: `pick` is the rule, `TableAuthority` tracks it per
 * frame and says when it moves (the games hand their tables over then).
 */

declare module './transport' {
  interface PlayerState {
    /** Runs the shared games now (net/authority.ts). */
    ta?: number;
    /** The room clock (s) as the one running the games has it (net/authority.ts RoomClock). */
    tk?: number;
  }
}

export interface Candidate {
  id: string;
  host?: boolean;
  /** Says it runs the games. */
  claims?: boolean;
  /** Been in the room long enough to take over (heard the others). */
  settled?: boolean;
}

/** The rule: who runs the games, given everyone in the room (me included). */
export function pick(all: readonly Candidate[]): string | null {
  const host = all.filter((c) => c.host).sort(byId)[0];
  if (host) return host.id;
  const claim = all.filter((c) => c.claims).sort(byId)[0];
  if (claim) return claim.id;
  return all.filter((c) => c.settled).sort(byId)[0]?.id ?? null;
}

const byId = (a: Candidate, b: Candidate) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** What the authority tracker needs from the session. */
export interface RoomView {
  readonly selfId: string;
  readonly host: boolean;
  friendList(): { id: string; state: Partial<PlayerState> }[];
  extraState: (() => Partial<PlayerState>) | null;
}

/** How long a guest listens to the room before it may take the games over (s). */
export const SETTLE_S = 2.5;

export class TableAuthority {
  private time = 0;
  private current: string | null = null;
  private listeners: ((mine: boolean, was: string | null) => void)[] = [];
  private prevExtra: RoomView['extraState'];
  readonly clock = new RoomClock();

  constructor(private room: RoomView) {
    this.prevExtra = room.extraState;
    room.extraState = () => {
      const out: Partial<PlayerState> = { ...(this.prevExtra?.() ?? {}) };
      if (!this.mine) return out;
      out.ta = 1;
      out.tk = Math.round(this.clock.now * 20) / 20;
      for (const fn of this.shared) Object.assign(out, fn());
      return out;
    };
    this.current = this.decide();
  }

  /** The id of the machine running the games (null: nobody yet, a guest still listening). */
  get id(): string | null {
    return this.current;
  }

  /** I run the games. */
  get mine(): boolean {
    return this.current === this.room.selfId;
  }

  /** Is this friend the one running the games? */
  is(friendId: string): boolean {
    return this.current === friendId;
  }

  private shared: (() => Partial<PlayerState>)[] = [];
  /** Table state published with my state while I run the games (late joiners and lost messages catch up from it). */
  share(fn: () => Partial<PlayerState>) {
    this.shared.push(fn);
  }

  /** The state of the machine running the games, as last heard (null: it's mine, or nobody's yet). */
  runnerState(): Partial<PlayerState> | null {
    if (!this.current || this.mine) return null;
    return this.room.friendList().find((f) => f.id === this.current)?.state ?? null;
  }

  /** `fn(mine, was)` when the games change hands. */
  onChange(fn: (mine: boolean, was: string | null) => void) {
    this.listeners.push(fn);
  }

  private decide(): string | null {
    const me: Candidate = { id: this.room.selfId, host: this.room.host, claims: this.current === this.room.selfId, settled: this.room.host || this.time >= SETTLE_S };
    const others = this.room.friendList().map((f) => ({ id: f.id, host: !!f.state.host, claims: !!f.state.ta, settled: true }));
    return pick([me, ...others]);
  }

  /** Per frame. True when the games changed hands. */
  update(dt: number): boolean {
    this.time += dt;
    const next = this.decide();
    // The room clock: mine while I run it; otherwise the runner's, as published.
    const runner = next && next !== this.room.selfId ? this.room.friendList().find((f) => f.id === next) : null;
    this.clock.update(dt, runner && Number.isFinite(runner.state.tk) ? (runner.state.tk as number) : null);
    if (next === this.current) return false;
    const was = this.current;
    this.current = next;
    for (const fn of this.listeners) fn(this.mine, was);
    return true;
  }

  dispose() {
    this.room.extraState = this.prevExtra;
    this.listeners = [];
    this.shared = [];
  }
}

/**
 * A clock everyone in the room shares (s): the games' runner counts it, the
 * others follow what it publishes (a beat behind, by the network's delay).
 * Handed over, it carries on from where it was. Things that should happen at
 * the same moment everywhere (the slot banks' regulars) go by it.
 */
export class RoomClock {
  now = 0;
  private seen: number | null = null;

  /** `heard`: the runner's latest published time (null: I run it, or nobody does). */
  update(dt: number, heard: number | null) {
    this.now += dt;
    if (heard === null || heard === this.seen) return;
    this.seen = heard;
    const off = heard - this.now;
    // Far out (first word from the room, a handover): jump; otherwise ease toward it (never backwards by much).
    if (Math.abs(off) > 1) this.now = heard;
    else this.now += off * 0.2;
  }
}
