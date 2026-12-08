import { EVAC } from './plan';

/**
 * The ending, shared (pure; tests/finale.test.ts runs it on a room of real
 * Sessions). The host decides; everyone runs it on the room's clock
 * (party/roomclock.ts), like the pool party's night:
 *
 *  - the host's state carries `fz`: [S, F] in room milliseconds: when the
 *    alarm went, and when the charges fire (0 until it's set). A guest takes
 *    the host's (a guest who becomes host keeps it, so the night goes on);
 *  - a guest who's done everything asks for it (`fq: 1` in their state) and
 *    the host sets it off for the whole room;
 *  - while it's on, everyone says where they are (`fo`: 0 inside, 1 out
 *    front, 2 at the line). The host sets F once everyone's at the line (and
 *    the evacuation's had a moment), or when the time's up (whoever's still
 *    inside is walked out by then);
 *  - a guest who first hears of it well after it started joined late: they
 *    join outside, at the line.
 */

export type Where = 'inside' | 'outside' | 'gathered';
const CODE: Record<Where, 0 | 1 | 2> = { inside: 0, outside: 1, gathered: 2 };

/** First heard of it this long after the alarm (s): you joined late (you join outside). */
export const LATE_AFTER = 8;

export interface FinaleFields {
  fz?: [number, number];
  fo?: 0 | 1 | 2;
  fq?: 1;
}

export interface FriendState {
  id: string;
  state: Record<string, unknown> & { host?: boolean };
}

export class FinaleNet {
  /** When the alarm went and when the charges fire (room seconds), once known. */
  S: number | null = null;
  F: number | null = null;
  /** Heard of it only well after it started (a late joiner). */
  late = false;
  /** Where you are (set each frame by the ending). */
  where: Where = 'inside';
  private asked = false;

  /** `now`: the room's clock (s). */
  constructor(private now: () => number) {}

  get started() {
    return this.S !== null;
  }

  /** Set it off (everything done, or "Watch it come down"): the host (or alone) starts it; a guest asks the host. */
  request() {
    this.asked = true;
  }

  /** What goes in your state. */
  fields(host: boolean): FinaleFields {
    const f: FinaleFields = {};
    if (host && this.S !== null) f.fz = [Math.round(this.S * 1000), this.F === null ? 0 : Math.round(this.F * 1000)];
    if (this.S !== null) f.fo = CODE[this.where];
    else if (this.asked) f.fq = 1;
    return f;
  }

  /**
   * Each frame: hear the room (`friends`: their states; `host`: you decide;
   * alone, you're the host). Returns 'start' the frame the ending becomes
   * known here (check `late`), 'fire' the frame F becomes known.
   */
  update(friends: readonly FriendState[], host: boolean): 'start' | 'fire' | null {
    const now = this.now();
    const hadS = this.S !== null,
      hadF = this.F !== null;
    if (host) {
      if (this.S === null && (this.asked || friends.some((f) => f.state.fq === 1))) this.S = now;
      if (this.S !== null && this.F === null) {
        const everyone = [this.where === 'gathered', ...friends.map((f) => f.state.fo === 2)];
        const ready = everyone.every(Boolean) && now >= this.S + EVAC.minEvac;
        if (ready || now >= this.S + EVAC.limit + EVAC.grace) this.F = now + EVAC.lead;
      }
    } else {
      const h = friends.find((f) => f.state.host && Array.isArray(f.state.fz));
      const fz = h?.state.fz as [number, number] | undefined;
      if (fz && typeof fz[0] === 'number' && fz[0] > 0) {
        if (this.S === null) {
          this.S = fz[0] / 1000;
          this.late = now - this.S > LATE_AFTER;
        }
        if (this.F === null && fz[1] > 0) this.F = fz[1] / 1000;
      }
    }
    if (!hadS && this.S !== null) return 'start';
    if (!hadF && this.F !== null) return 'fire';
    return null;
  }
}
