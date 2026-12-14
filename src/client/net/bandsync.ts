import type { BandPlay } from '../party/bandplay';
import { BAND_BATCH, decodeBand, encodeBand, readSeat, type BandEvent, type InstId } from './bandwire';
import type { Session } from './session';

/** How often what you play goes out (s), and how long a friend's batch waits before it plays (smooths the network). */
const SEND_EVERY = 0.06;
const PLAY_DELAY = 0.07;

/**
 * The band's instruments for everyone in the room (party/bandplay.ts): what
 * you play (a key, a drum hit, a strum) goes to your friends in small batches
 * (`bn`, bandwire.ts: four small numbers an event, at most one packet every
 * 60 ms, only while there's someone to hear it) and plays there from the same
 * instrument, keys going down and cymbals swinging; theirs play here. Which
 * instrument you're at rides in your state (`bi`: it changes only when you
 * take or leave one, so the compact wire sends it once), so everyone agrees
 * who has each and sees the band member stand aside for them, the guitar on
 * them, the sticks in their hands.
 */
export class BandSync {
  private out: BandEvent[] = [];
  private pool: BandEvent[] = [];
  private sendT = 0;
  private prevExtra: Session['extraState'];
  /** Batches sent and events in them (for the tests and the curious). */
  readonly stats = { batches: 0, events: 0, received: 0 };

  constructor(
    private session: Session,
    private play: BandPlay,
  ) {
    play.selfId = session.selfId;
    play.onEvent = (inst, a, v) => this.queue(inst, a, v);
    this.prevExtra = session.extraState;
    session.extraState = () => ({ ...(this.prevExtra?.() ?? {}), bi: play.seat });
    session.on('bn', (f, d) => {
      for (const e of decodeBand(d)) {
        this.stats.received++;
        play.remote(f.id, e.inst, e.a, e.v, PLAY_DELAY + e.dt);
      }
    });
  }

  private queue(inst: InstId, a: number, v: number) {
    if (!this.session.friendList().length) return;
    if (this.out.length >= BAND_BATCH) this.flush();
    const e = this.pool.pop() ?? { t: 0, inst, a, v };
    e.t = performance.now();
    e.inst = inst;
    e.a = a;
    e.v = v;
    this.out.push(e);
  }

  private flush() {
    if (!this.out.length) return;
    this.session.emit('bn', encodeBand(this.out));
    this.stats.batches++;
    this.stats.events += this.out.length;
    for (const e of this.out) this.pool.push(e);
    this.out.length = 0;
  }

  update(dt: number) {
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = SEND_EVERY;
      this.flush();
    }
    this.play.selfId = this.session.selfId;
    for (const f of this.session.friendList()) {
      const s = readSeat(f.state.bi);
      this.play.friendSeat(f.id, f.person, s?.inst ?? 0, s?.g ?? 0);
    }
    this.play.endFriends();
  }

  dispose() {
    this.flush();
    this.play.onEvent = null;
    this.session.extraState = this.prevExtra;
    this.play.selfId = 'me';
    this.play.endFriends();
    this.play.endFriends();
  }
}
