import type { Elevators } from '../areas/elevators';
import { isLanding, readSlot } from '../areas/liftlogic';
import type { Session } from './session';

declare module './transport' {
  interface PlayerState {
    /** Holding your room's key card (keycard.ts): a friend in the same elevator can ride up to the room with you. */
    kc?: number;
  }
}

/**
 * Shared elevators: car calls (up or down) and the open button go to
 * everyone (reliable events); a floor press goes to the host, who lights it
 * for everyone ('stop') and sends the car in travel order, announcing each
 * leg ('ride'), which every machine then runs the same way. Guests riding
 * the lifts (npclifts.ts) are the host's to pick, and everyone hears who. A
 * refusal comes back with the rides in the way; no answer within a couple of
 * seconds (the host dropped out, or its game stalled), or no host at all, and
 * the guest decides the ride itself and tells everyone.
 * Everyone standing in the cab when its doors shut rides it; nobody else
 * moves. A friend who walks in late gets the host's snapshot of every car.
 */
export class LiftSync {
  private seen = new Set<string>();
  private timer: ReturnType<typeof setInterval>;
  private prevExtra: Session['extraState'];

  constructor(
    private session: Session,
    private lifts: Elevators,
  ) {
    const n = lifts.cars.length;
    lifts.net = {
      // (The room's host can change hands: asked each time.)
      get host() {
        return session.host;
      },
      hostAlive: () => session.host || session.friendList().some((f) => f.state.host && session.hears(f.id)),
      send: (k, d) => session.emit('lift', { k, ...d }),
      request: (d) => session.emit('lift?', d),
    };
    lifts.others = () => session.friendList().map((f) => (f.person ? f.person.pos : { x: Number(f.state.x) || 0, z: Number(f.state.z) || 0 }));
    // Key cards: a friend with one in your cab takes the whole car up to the room.
    lifts.keyFriends = () => session.friendList().filter((f) => f.state.kc).map((f) => (f.person ? f.person.pos : { x: Number(f.state.x) || 0, z: Number(f.state.z) || 0 }));
    this.prevExtra = session.extraState;
    session.extraState = () => ({ ...(this.prevExtra?.() ?? {}), kc: lifts.hasKey() ? 1 : undefined });
    session.on('lift?', (f, d) => {
      if (!session.host) return;
      const c = readSlot(d.c, n);
      if (c === null || !isLanding(d.d)) return;
      // Lit for everyone, and the car goes in travel order; a floor it can't go to is turned down (so they don't wait for nothing).
      // (A guest NPC's press on their machine, `n`: lit and served in turn, the doors keeping their dwell.)
      if (!lifts.hostStop(c, d.d, false, d.n !== 1)) session.emit('lift', { k: 'no', c, to: f.id, r: lifts.blockers(c, d.d) });
    });
    session.on('lift', (f, d) => {
      const c = readSlot(d.c, n);
      switch (d.k) {
        case 'call':
          // (Which button: 1 up, 0 down; an older build doesn't say.)
          if (c !== null) lifts.call(lifts.cars[c], true, d.u === 1 ? 'up' : d.u === 0 ? 'down' : undefined);
          break;
        case 'stop':
          // A floor asked for in a car (the host's word, or a guest's own): lit here too.
          if (c !== null && isLanding(d.d)) lifts.lightStop(lifts.cars[c], d.d);
          break;
        case 'npc': {
          // A guest taking a lift (the host decides who), or done with it (c: -1).
          const u = Number(d.n);
          if (!Number.isInteger(u) || u < 0) break;
          if (d.c === -1) lifts.releaseNpc(u, true);
          else if (c !== null && isLanding(d.d)) lifts.assignNpc(u, c, d.d, true);
          break;
        }
        case 'open':
          if (c !== null) lifts.open(lifts.cars[c], true);
          break;
        case 'ride':
          // The host's rides, or a guest's own when no host answered (a car already on its way ignores it).
          if (c !== null && Number.isInteger(d.id) && isLanding(d.d)) lifts.startRide(d.id as number, c, d.d);
          break;
        case 'no':
          if (c !== null && f.state.host && d.to === session.selfId) lifts.refused(c, Array.isArray(d.r) ? d.r.filter((x): x is number => Number.isInteger(x)) : []);
          break;
        case 'sync':
          if (!session.host && f.state.host && (!Array.isArray(d.to) || d.to.includes(session.selfId))) lifts.applySnapshot(d.s);
          break;
      }
    });
    // Host: whoever just arrived gets the current state of every car.
    this.timer = setInterval(() => this.welcome(), 500);
  }

  /**
   * Host (every half second): the cars for whoever just arrived, once they can
   * hear us (a newcomer ignores whatever came in the first packet it gets from
   * us, so a snapshot sent the moment they appear could be lost).
   */
  welcome() {
    if (!this.session.host) return;
    const ids = this.session.friendList().map((f) => f.id);
    const fresh = ids.filter((id) => !this.seen.has(id) && this.session.hears(id));
    // (Only for them: everyone else's cars are already in step, mid-call included.)
    if (fresh.length) this.session.emit('lift', { k: 'sync', s: this.lifts.snapshot(), to: fresh });
    for (const id of fresh) this.seen.add(id);
    for (const id of this.seen) if (!ids.includes(id)) this.seen.delete(id);
  }

  dispose() {
    clearInterval(this.timer);
    this.lifts.net = null;
    this.lifts.others = () => [];
    this.lifts.keyFriends = () => [];
    this.session.extraState = this.prevExtra;
  }
}
