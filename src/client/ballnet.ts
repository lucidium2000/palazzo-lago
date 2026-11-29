/**
 * The beach balls shared by the room (up to eight players): who runs each
 * ball's physics, and getting everyone's ball to the same place.
 *
 * Whoever touched a ball last owns it: their machine sends its state when they
 * touch it and every so often while it moves (a `ball` event); everyone else
 * runs the same physics (ballphys.ts) in between and takes each update as it
 * comes. Touches are numbered on a room-wide counter (Lamport: one more than
 * any touch heard of for that ball), the highest wins and ties go to the
 * larger id, so when two players hit the same ball at once every machine agrees
 * on whose hit it was (and the loser's machine takes the winner's ball).
 *
 * Hand-overs: a hit by B on a ball A was running makes B the owner (A's
 * machine follows B's updates from then on); a ball whose owner leaves is
 * taken over by the host (a fresh touch); a newcomer is sent every ball that's
 * been moved, by its owner (or the host, for one nobody owns), once they hear
 * us (session.hears).
 *
 * Pure: tests/partynet.test.ts.
 */

export interface BallMsg {
  i: number;
  p: [number, number, number];
  v: [number, number, number];
  /** Held in the owner's hand. */
  h: 0 | 1;
  /** The touch it belongs to. */
  s: number;
}

export interface BallNetSession {
  emit(k: string, data?: unknown): void;
  readonly host: boolean;
  readonly selfId: string;
  friendList(): readonly { id: string }[];
  hears?(id: string): boolean;
}

interface Owned {
  /** Who touched it last ('me' is my selfId), or null: nobody yet (the host's machine runs it). */
  owner: string | null;
  stamp: number;
  /** Seconds until the owner's next update while it moves. */
  sendT: number;
}

/** Updates while it moves (s); faster while it's held. */
export const SYNC_EVERY = 0.5;
export const HELD_EVERY = 0.1;

export class BallNet {
  readonly balls: Owned[];
  /** Friends we've already sent the balls to (newcomers get them once they hear us). */
  private told = new Set<string>();

  constructor(n: number) {
    this.balls = Array.from({ length: n }, () => ({ owner: null, stamp: 0, sendT: 0 }));
  }

  private self(s: BallNetSession | null) {
    return s?.selfId ?? 'me';
  }

  /** Is this ball mine to run (and send)? `host`: nobody's touched it yet, the host's is. */
  mine(i: number, s: BallNetSession | null): boolean {
    const b = this.balls[i];
    if (!s) return true;
    return b.owner === this.self(s) || (b.owner === null && s.host);
  }

  /** Someone else is running it. */
  theirs(i: number, s: BallNetSession | null): boolean {
    const b = this.balls[i];
    return !!s && b.owner !== null && b.owner !== this.self(s);
  }

  /** I touched it (a hit, a kick, a grab, a guest on my machine batting it): it's mine now. Returns the message to send. */
  touch(i: number, s: BallNetSession | null, st: Omit<BallMsg, 'i' | 's'>): BallMsg {
    const b = this.balls[i];
    b.owner = this.self(s);
    b.stamp += 1;
    return this.msg(i, st);
  }

  /** The current state as the owner sends it (same touch). */
  msg(i: number, st: Omit<BallMsg, 'i' | 's'>): BallMsg {
    const b = this.balls[i];
    b.sendT = st.h ? HELD_EVERY : SYNC_EVERY;
    return { i, p: st.p, v: st.v, h: st.h, s: b.stamp };
  }

  /**
   * A friend's ball message: take it (true: set the ball from it) if its touch
   * is the latest (or the same touch's update from its owner).
   */
  receive(from: string, m: BallMsg, s: BallNetSession | null): boolean {
    const b = this.balls[m.i];
    if (!b) return false;
    const stamp = Math.floor(Number(m.s) || 0);
    // A later touch wins; the same touch is its owner's update, or (two touches numbered alike) the larger id's.
    const take = stamp > b.stamp || (stamp === b.stamp && (b.owner === null || b.owner === from || from > b.owner));
    if (!take) return false;
    b.owner = from;
    b.stamp = stamp;
    return true;
  }

  /** A later touch heard of while the ball's in my hand (I keep it: my next touch must beat it). */
  bump(i: number, stamp: number) {
    const b = this.balls[i];
    if (b && Number.isFinite(stamp)) b.stamp = Math.max(b.stamp, Math.floor(stamp));
  }

  /**
   * Each frame: which balls to send now. `moving(i)`: still in motion (or held);
   * `stopped(i)`: it came to rest this frame (one last update).
   * Also the host takes over balls whose owner has left, and newcomers get the balls.
   */
  due(dt: number, s: BallNetSession | null, moving: (i: number) => boolean, stopped: (i: number) => boolean): { send: number[]; take: number[] } {
    const send: number[] = [],
      take: number[] = [];
    if (!s) return { send, take };
    const me = this.self(s);
    const here = new Set(s.friendList().map((f) => f.id));
    // Newcomers (once they hear us, so the event isn't lost on them).
    let fresh = false;
    for (const id of here) {
      if (this.told.has(id) || !(s.hears?.(id) ?? true)) continue;
      this.told.add(id);
      fresh = true;
    }
    for (const id of [...this.told]) if (!here.has(id)) this.told.delete(id);
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      // Its owner's gone: the host takes it on.
      if (s.host && b.owner !== null && b.owner !== me && !here.has(b.owner)) {
        take.push(i);
        continue;
      }
      if (!this.mine(i, s)) continue;
      b.sendT -= dt;
      if ((moving(i) && b.sendT <= 0) || stopped(i) || (fresh && b.stamp > 0)) send.push(i);
    }
    return { send, take };
  }
}
