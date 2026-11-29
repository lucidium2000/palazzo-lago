import type { BlackjackPlay, TableRequest } from '../blackjackplay';
import type { TableAuthority } from './authority';
import type { Session } from './session';
import { friendFeet } from './tablesync';

/**
 * Blackjack with the crew: the machine running the games (net/authority.ts:
 * the host, or whoever took over) runs the rounds (the shoe, the order, the
 * results); each change goes out as a snapshot of the table (seats, bets and
 * the round's steps so far, with the dealer's hole card hidden), and everyone
 * else's tables play the same steps. Guests' bets and decisions go to the
 * runner as requests. Snapshots carry the whole round so far, so a lost
 * message is made good by the next one (and a late joiner sees the round as it
 * stands); a heartbeat repeats them while anyone is seated or watching.
 *
 * Nobody seated but a friend watching: the runner deals the regulars' rounds
 * for everyone, so a table looks the same to everyone looking at it.
 *
 * The runner leaving mid-round: the round is called off and everyone's stake in
 * it comes back (BlackjackPlay.handover); the new runner deals on from there.
 */
export class BlackjackSync {
  private dirty = new Set<number>();
  private sentAt = new Map<number, number>();
  private time = 0;
  /** Tables that had players or watchers at the last snapshot (one more goes out when they leave). */
  private busy = new Set<number>();

  constructor(
    private session: Session,
    private auth: TableAuthority,
    private tables: BlackjackPlay[],
  ) {
    for (const t of tables) {
      t.net = {
        get role() {
          return auth.mine ? 'host' : 'guest';
        },
        request: (d) => session.emit('bj?', { t: t.index, ...d }),
        changed: () => this.dirty.add(t.index),
      };
      this.dirty.add(t.index);
    }
    session.on('bj?', (friend, d) => {
      if (!auth.mine) return;
      const t = this.tables.find((x) => x.index === Number(d.t));
      if (!t || typeof d.me !== 'string') return;
      t.handle(d.me, String(d.name ?? friend.name), friend.id, d as unknown as TableRequest);
    });
    session.on('bj', (friend, d) => {
      if (auth.mine || !auth.is(friend.id)) return;
      const t = this.tables.find((x) => x.index === Number(d.t));
      t?.applySnapshot(d);
    });
    auth.onChange((mine) => {
      for (const t of this.tables) {
        t.handover(mine);
        this.dirty.add(t.index);
      }
      this.sentAt.clear();
    });
  }

  update(dt: number) {
    this.time += dt;
    const friends = this.session.friendList();
    if (!this.auth.mine) {
      for (const t of this.tables) t.watched = false;
      return;
    }
    const present = new Set(friends.map((f) => f.id));
    for (const t of this.tables) {
      for (const o of t.owners.values()) if (o.friend && !present.has(o.friend)) t.friendGone(o.friend);
      t.watched = friends.some((f) => t.near(friendFeet(f)));
      const used = t.owners.size > 0 || t.watched;
      const last = this.sentAt.get(t.index) ?? -Infinity;
      // Changes go out at most ~4 times a second; a heartbeat every 3 s while anyone's seated or watching.
      const due = (this.dirty.has(t.index) && (used || this.busy.has(t.index))) || (used && this.time - last > 3);
      if (!due || this.time - last < 0.25 || present.size === 0) continue;
      this.dirty.delete(t.index);
      this.sentAt.set(t.index, this.time);
      this.session.emit('bj', { ...t.snapshot(), lv: t.watched ? 1 : 0 });
      if (used) this.busy.add(t.index);
      else this.busy.delete(t.index);
    }
  }

  dispose() {
    for (const t of this.tables) {
      t.watched = false;
      t.resetNet();
    }
  }
}
