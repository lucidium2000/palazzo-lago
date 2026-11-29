import type { ConnLike, PeerFactory, PeerLike } from '../../src/client/net/star';

/**
 * PeerJS on an in-memory broker, for running the real WebRTC star
 * (net/star.ts) in tests. Everything is delivered with setTimeout (use fake
 * timers), so a test steps the network along with its frames.
 *
 * What can go wrong, as in life:
 *  - `peer.destroy()`: a tab closed (its channels close, its id is free);
 *  - `broker.vanish(peer)`: a headset asleep, a network gone: nothing in or
 *    out, no channel closes, and the broker still holds its id for a while
 *    (`ghostMs`, like PeerJS's server noticing a dead socket);
 *  - `broker.blink(peer, ms)`: a few seconds without network, then back.
 */

type Fn = (...a: never[]) => void;

class Emitter {
  private fns = new Map<string, Fn[]>();
  on(ev: string, fn: Fn) {
    (this.fns.get(ev) ?? this.fns.set(ev, []).get(ev)!).push(fn);
    return this;
  }
  off(ev: string, fn: Fn) {
    const l = this.fns.get(ev);
    if (l) this.fns.set(ev, l.filter((x) => x !== fn));
    return this;
  }
  emit(ev: string, ...a: unknown[]) {
    for (const fn of [...(this.fns.get(ev) ?? [])]) (fn as (...x: unknown[]) => void)(...a);
  }
}

export class FakeBroker {
  readonly peers = new Map<string, FakePeer>();
  /** One-way delay (ms). */
  latency = 15;
  /** How long the broker keeps the id of a peer that vanished (ms). */
  ghostMs = 30000;
  private n = 0;
  /** Peers cut off from everything (until when, ms; Infinity: for good). */
  readonly cut = new Map<FakePeer, number>();
  /** Every channel ever opened (debugging). */
  readonly conns: FakeConn[] = [];

  readonly factory: PeerFactory = (id?: string) => new FakePeer(this, id ?? `rnd-${++this.n}`) as unknown as PeerLike;

  isCut(p: FakePeer) {
    const until = this.cut.get(p);
    if (until === undefined) return false;
    if (Date.now() >= until) {
      this.cut.delete(p);
      return false;
    }
    return true;
  }

  /** Gone without a word (sleep, network): the broker forgets it only after `ghostMs`. */
  vanish(p: PeerLike) {
    const fp = p as unknown as FakePeer;
    this.cut.set(fp, Infinity);
    setTimeout(() => {
      if (this.peers.get(fp.id) === fp) this.peers.delete(fp.id);
    }, this.ghostMs);
  }

  /** No network for `ms`, then back. */
  blink(p: PeerLike, ms: number) {
    this.cut.set(p as unknown as FakePeer, Date.now() + ms);
  }

  later(fn: () => void, ms = this.latency) {
    setTimeout(fn, ms);
  }
}

export class FakePeer extends Emitter {
  disconnected = false;
  destroyed = false;
  readonly conns = new Set<FakeConn>();

  constructor(
    readonly broker: FakeBroker,
    readonly id: string,
  ) {
    super();
    broker.later(() => {
      if (this.destroyed) return;
      if (broker.peers.has(id)) {
        this.emit('error', { type: 'unavailable-id', message: `ID "${id}" is taken` });
        return;
      }
      broker.peers.set(id, this);
      this.emit('open', id);
    });
  }

  connect(target: string, opts: { metadata?: unknown }): ConnLike {
    const b = this.broker;
    const mine = new FakeConn(this, target, opts.metadata);
    b.conns.push(mine);
    b.later(() => {
      if (this.destroyed || b.isCut(this)) return;
      const t = b.peers.get(target);
      if (!t || t.destroyed) {
        this.emit('error', { type: 'peer-unavailable', message: `Could not connect to peer ${target}` });
        return;
      }
      // A peer that vanished never answers (the attempt just hangs).
      if (b.isCut(t)) return;
      const theirs = new FakeConn(t, this.id, opts.metadata);
      mine.other = theirs;
      theirs.other = mine;
      t.emit('connection', theirs);
      b.later(() => {
        if (this.destroyed || t.destroyed || mine.closed || theirs.closed) return;
        theirs.setOpen();
        mine.setOpen();
      });
    });
    return mine as unknown as ConnLike;
  }

  reconnect() {
    this.disconnected = false;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.broker.peers.get(this.id) === this) this.broker.peers.delete(this.id);
    for (const c of [...this.conns]) c.close();
  }
}

export class FakeConn extends Emitter {
  open = false;
  closed = false;
  other: FakeConn | null = null;

  constructor(
    readonly owner: FakePeer,
    readonly peer: string,
    readonly metadata: unknown,
  ) {
    super();
    owner.conns.add(this);
  }

  setOpen() {
    this.open = true;
    this.emit('open');
  }

  send(d: unknown) {
    if (!this.open || this.closed) return;
    const b = this.owner.broker;
    const o = this.other;
    if (!o || b.isCut(this.owner)) return;
    const data = JSON.parse(JSON.stringify(d));
    b.later(() => {
      if (o.closed || !o.open || b.isCut(o.owner) || b.isCut(this.owner)) return;
      o.emit('data', data);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.owner.conns.delete(this);
    const b = this.owner.broker;
    b.later(() => this.emit('close'), 0);
    const o = this.other;
    // The far end hears it (unless one of us has no network: then it never does, and heartbeats tell).
    if (o && !o.closed && !b.isCut(this.owner) && !b.isCut(o.owner))
      b.later(() => {
        if (!o.closed) o.close();
      });
  }
}
