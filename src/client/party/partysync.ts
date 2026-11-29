import { DeckShare, type DeckLocal, type DeckMix } from './deckshare';
import { RoomClock } from './roomclock';
import { established, makePlan, needsPlan, packPlan, planTag, unpackPlan, type Plan, type Timing } from './schedule';

/**
 * The pool party's share of the room (party/index.ts): one place for what it
 * publishes and what it hears, so a room of real Sessions can run it in the
 * tests (tests/partynet.test.ts) exactly as the game does.
 *
 *  - the room's clock (roomclock.ts: everyone on the host's wall clock);
 *  - the night's running order (schedule.ts: the established plan wins);
 *  - the decks (deckshare.ts: back-to-back, the latest touch per control,
 *    friends' platters streamed for their scratches).
 *
 * Pure (no three.js, no audio).
 */

export interface PartySession {
  readonly host: boolean;
  readonly selfId: string;
  friendStates(): readonly { id: string; state: object }[];
}

export class PartySync {
  readonly room: RoomClock;
  readonly share = new DeckShare();
  /** The night's running order (the room's established plan). */
  plan: Plan | null = null;
  private session: PartySession | null = null;
  private friends: readonly { id: string; state: Record<string, unknown> & { host?: boolean } }[] = [];

  /** `wall`: this machine's wall clock (ms; tests skew it). */
  constructor(wall: () => number = () => Date.now()) {
    this.room = new RoomClock(wall);
    this.share.roomNow = () => this.room.now();
  }

  connect(session: PartySession | null) {
    this.session = session;
    this.share.selfId = session?.selfId ?? 'me';
    this.friends = [];
  }

  /** The room's wall clock (s). */
  now(): number {
    return this.room.now() / 1000;
  }

  /** What goes in my state: the room's clock, the plan, my decks while I'm at them. */
  fields(): Record<string, unknown> {
    return { ...this.room.fields(!!this.session?.host), pz: packPlan(this.plan), ...this.share.wire() };
  }

  /** Each frame, first: the room's clock and plan from friends' states. Returns their states (for the rest of the frame). */
  hear(dt: number) {
    this.room.tick(dt);
    const s = this.session;
    this.friends = s ? (s.friendStates() as typeof this.friends) : [];
    if (s) this.room.hear(this.friends, s.selfId, s.host);
    for (const { state } of this.friends) {
      // (The room's established night wins: a newcomer's own plan never moves everyone's.)
      const p = unpackPlan(state.pz);
      if (p) this.plan = established(this.plan, p);
    }
    return this.friends;
  }

  /** You've just come out to the pool and there's no night yet: it starts now. */
  start(timing: Timing) {
    if (!needsPlan(this.plan)) return;
    this.plan = makePlan(this.now(), timing, planTag(), this.room.now());
  }

  /** The room's decks this frame (after `hear`). */
  decks(dt: number, local: DeckLocal): DeckMix {
    return this.share.update(dt, local, this.friends as { id: string; state: { dk?: unknown; dp?: unknown } }[]);
  }
}
