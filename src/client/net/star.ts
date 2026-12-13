import { MAX_PLAYERS } from './party';
import { RELAY_TICK, RelayHub, type Relayed } from './scale';
import type { HostChange, Transport, Wire } from './transport';
import { backedUp, DeltaIn, DeltaOut, type Packed } from './wiredelta';

/**
 * The WebRTC room: a star around the host (PeerJS data channels; the host
 * relays everyone's packets, scale.ts RelayHub), that outlives its host.
 *
 *  - Everyone has a logical id (`self`) of their own, separate from their
 *    PeerJS id, so they're the same player (acks, slots, bankroll, the games'
 *    runner, claims) whoever hosts and however often they reconnect.
 *  - The host's PeerJS id is the room's: `palazzo-lago-<code>`, or, while
 *    that's still held by the broker for a host that vanished, a successor
 *    `palazzo-lago-<code>-1` … `-7`. Joiners and reconnecting guests try them
 *    in order (an id nobody holds fails at once).
 *  - Heartbeats both ways (1 s when there's nothing else to send): a guest
 *    that hears nothing from the host for HOST_LOST (or sees the channel
 *    close) first tries the same host again (maybe only its own link
 *    blinked), then the room elects a new host the same way on every machine:
 *    the lowest colour slot in the host's last slot table (`sl`), ties by id.
 *    The one elected re-opens the room; everyone else reconnects to it.
 *  - Nobody vanishes on a hiccup: friends who drop are held for GRACE before
 *    anyone is told they left, and a guest who reconnects in time keeps their
 *    place (and slot) as if nothing happened.
 *  - Two hosts at once (a split, an old host waking up): a host that isn't on
 *    the room's first id, or lost all its guests at once, looks for another
 *    host now and then; the one with more guests (then the lower id) keeps
 *    the room and the other joins it as a guest.
 *
 * Keeping it light (net/wiredelta.ts): when both ends say so at the door
 * (`v: 2`), states travel as JSON text and only what changed, a friend's
 * events go to each guest once, and a channel with a backlog gets no new
 * state until it drains (the next one carries everything since), so a slow
 * uplink makes the room a little choppier, never seconds behind.
 *
 * PeerJS itself is injected (`PeerFactory`) so tests run the real thing on an
 * in-memory broker (tests/helpers/fakepeer.ts).
 */

export interface ConnLike {
  readonly peer: string;
  readonly open: boolean;
  readonly metadata?: unknown;
  /** The data channel underneath (its backlog: wiredelta.ts backedUp). */
  readonly dataChannel?: { readonly bufferedAmount: number } | null;
  /** PeerJS's own queue of messages held back. */
  readonly bufferSize?: number;
  on(ev: string, fn: (...a: never[]) => void): unknown;
  send(d: unknown): void;
  close(): void;
}

export interface PeerLike {
  readonly id: string;
  readonly disconnected: boolean;
  readonly destroyed: boolean;
  on(ev: string, fn: (...a: never[]) => void): unknown;
  off?(ev: string, fn: (...a: never[]) => void): unknown;
  connect(id: string, opts: { reliable: boolean; metadata: unknown }): ConnLike;
  reconnect(): void;
  destroy(): void;
}

/** A PeerJS peer: with the given id (the host's room id), or one the broker picks. */
export type PeerFactory = (id?: string) => PeerLike;

interface PeerError {
  type?: string;
  message?: string;
}

/** Timings (ms). */
export const STAR = {
  /** A heartbeat goes when nothing else has for this long. */
  beat: 1000,
  /** A guest that hears nothing from the host this long thinks it's gone. */
  hostLost: 4500,
  /** The host lets a silent guest go after this long. */
  guestLost: 6000,
  /** A dropped friend is held this long (reconnecting) before everyone's told they left. */
  grace: 15000,
  /** How long one attempt to reach a host may take (an id nobody holds fails at once). */
  attempt: 6000,
  /** ...and when I'm only looking for whoever has re-opened the room (a busy machine can take a while to set up a channel). */
  look: 15000,
  /** ...and the very first, joining (slow phones and headsets take a while to set up a channel). */
  firstAttempt: 15000,
  /** How long registering an id with the broker may take. */
  open: 12000,
  /** Each successor in line gets this long to re-open the room before the next one tries. */
  elect: 20000,
  /** How often a host that might be one of two looks for the other. */
  probe: 4000,
};

/** The wire this build speaks (wiredelta.ts); older builds say nothing and get plain packets. */
export const WIRE_V = 2;
/** A backed-up channel tries again this soon (ms). */
const RETRY_MS = 40;

/** How many ids a room may move through (the first plus successors). */
export const ROOM_IDS = 8;

/** The PeerJS id of the room's host: `k` 0 is the room's own, then successors. */
export function roomPeerId(code: string, k = 0): string {
  const base = `palazzo-lago-${code.toLowerCase()}`;
  return k ? `${base}-${k}` : base;
}

/**
 * Who takes over from a host that's gone: everyone in the host's last slot
 * table but the old host, lowest slot first (ties, and anyone missing from the
 * table, by id). Every machine has the same table, so they agree.
 */
export function succession(sl: Readonly<Record<string, number>>, was: string | null, also: readonly string[] = []): string[] {
  const ids = new Set([...Object.keys(sl), ...also]);
  if (was) ids.delete(was);
  const slot = (id: string) => (Number.isInteger(sl[id]) ? sl[id] : 99);
  return [...ids].sort((a, b) => slot(a) - slot(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** Two hosts found each other: should I (with `mine` guests, on id `myK`) give way to the other? */
export function yieldsTo(mine: { n: number; k: number }, other: { n: number; k: number }): boolean {
  return other.n > mine.n || (other.n === mine.n && other.k < mine.k);
}

/** Host → guest. */
interface Env {
  /** The door: you're in. `h`: the host's logical id, `g`: which room id it's on, `v`: the wire it speaks. */
  ok?: boolean;
  h?: string;
  g?: number;
  v?: number;
  full?: boolean;
  /** Relayed packets (one batch per tick); `f`/`w` one packet (older hosts). */
  b?: Relayed[];
  /** The same on the compact wire (wiredelta.ts): per friend, a Packed (or `w: null`, they left). */
  z?: (Packed & { f: string; w?: null })[];
  f?: string;
  w?: Wire | null;
  /** Heartbeat. */
  p?: 1;
  /** Probe answer (another host asking): how many guests, whose room. */
  pr?: { n: number; h: string };
}

/** Guest → host (besides Wire packets). */
interface Up {
  p?: 1;
  bye?: 1;
}

interface Meta {
  id?: string;
  probe?: boolean;
  /** The wire the guest speaks (WIRE_V); absent from older builds. */
  v?: number;
}

/** A guest, as the host sees them. */
interface Guest {
  c: ConnLike;
  heard: number;
  sent: number;
  /** Speaks the compact wire (wiredelta.ts). */
  v2: boolean;
  /** Their states coming up. */
  up: DeltaIn;
  /** Each friend's states going down to them. */
  out: Map<string, DeltaOut>;
}

/** A message on the compact wire is JSON text. */
const parse = (d: unknown): unknown => {
  if (typeof d !== 'string') return d;
  try {
    return JSON.parse(d);
  } catch {
    return null;
  }
};

const randomId = () => {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return [...a].map((v) => v.toString(36)).join('');
};

export class Star implements Transport {
  readonly kind = 'webrtc' as const;
  readonly self: string;
  private role: 'host' | 'guest' | 'search' = 'search';
  private peer: PeerLike | null = null;
  /** Host: which room id I hold. */
  private k = 0;
  private handler: ((id: string, w: Wire | null) => void) | null = null;
  private hostFns: ((e: HostChange) => void)[] = [];
  // Host
  private hub: RelayHub | null = null;
  private guests = new Map<string, Guest>();
  private hadGuests = false;
  private t0 = 0;
  // Guest
  private up: ConnLike | null = null;
  private hostId: string | null = null;
  private hostK = 0;
  private heard = 0;
  private sent = 0;
  /** The host speaks the compact wire: my states going up, friends' coming down. */
  private upV2 = false;
  private upOut = new DeltaOut();
  private downIn = new Map<string, DeltaIn>();
  /** My latest state hasn't gone up yet (the channel was backed up). */
  private upPending = false;
  private upRetry: ReturnType<typeof setTimeout> | null = null;
  /** The host's latest slot table (who takes over). */
  private sl: Record<string, number> = {};
  /** My latest packet (re-sent when I reach a host again: a player standing still sends nothing new). */
  private lastWire: Wire | null = null;
  // Both
  /** Friends delivered to the session (they're in the room as far as it knows). */
  private known = new Set<string>();
  /** Friends dropped and maybe coming back: told they left when this runs out (ms). */
  private held = new Map<string, number>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private left = false;
  private probing = false;
  private probeK = 0;
  private lastProbe = 0;

  private constructor(
    readonly code: string,
    private make: PeerFactory,
    private now: () => number,
    self?: string,
  ) {
    this.self = self ?? randomId();
  }

  /** Open a room (host) or join one (guest). */
  static async open(code: string, host: boolean, make: PeerFactory, opts: { now?: () => number; self?: string } = {}): Promise<Star> {
    const s = new Star(code, make, opts.now ?? (() => Date.now()), opts.self);
    if (host) {
      const p = make(roomPeerId(code, 0));
      try {
        await s.register(p);
      } catch (e) {
        p.destroy();
        throw e;
      }
      s.becomeHost(p, 0, null);
    } else {
      const p = make();
      try {
        await s.register(p);
      } catch (e) {
        p.destroy();
        throw e;
      }
      s.peer = p;
      let got: { c: ConnLike; env: Env } | null = null;
      for (let k = 0; k < ROOM_IDS && !got; k++) got = await s.reach(k, k === 0 ? STAR.firstAttempt : STAR.attempt);
      if (!got) {
        p.destroy();
        throw new Error('No game with that code (or the host is offline)');
      }
      s.attach(got.c, got.env);
    }
    s.timers.push(setInterval(() => s.beat(), 250));
    return s;
  }

  // --- Transport -----------------------------------------------------------

  get host(): boolean {
    return this.role === 'host';
  }

  publish(w: Wire) {
    this.lastWire = w;
    if (this.role === 'host') this.hub?.inbound(this.self, w);
    else if (this.role === 'guest') {
      this.upPending = true;
      this.sendUp();
    }
  }

  /** My latest state up to the host, unless the channel is backed up (then again shortly: the latest by then). */
  private sendUp() {
    const c = this.up;
    if (!this.upPending || !this.lastWire || this.role !== 'guest' || !c?.open) return;
    if (this.upV2 && backedUp(c)) {
      this.upRetry ??= setTimeout(() => {
        this.upRetry = null;
        this.sendUp();
      }, RETRY_MS);
      return;
    }
    this.upPending = false;
    const t = this.now();
    c.send(this.upV2 ? this.upOut.encode(this.lastWire, t / 1000) : this.lastWire);
    this.sent = t;
  }

  onRemote(fn: (id: string, w: Wire | null) => void) {
    this.handler = fn;
    // Whoever came in before the session was listening (a host still in the lobby): their latest, now.
    const early = [...this.early];
    this.early.clear();
    for (const [id, w] of early) fn(id, w);
  }

  /** Friends' latest packets heard before anyone listened (a friend standing still sends nothing new). */
  private early = new Map<string, Wire>();

  onHost(fn: (e: HostChange) => void) {
    this.hostFns.push(fn);
  }

  leave() {
    if (this.left) return;
    this.left = true;
    if (this.role === 'guest' && this.up?.open) this.up.send({ bye: 1 } satisfies Up);
    for (const t of this.timers) clearInterval(t);
    if (this.upRetry) clearTimeout(this.upRetry);
    const p = this.peer;
    // (A moment for the goodbye to go out.)
    setTimeout(() => p?.destroy(), 100);
  }

  /** Who's connected right now (tests). */
  get debug() {
    return { role: this.role, k: this.k, hostId: this.hostId, guests: [...this.guests.keys()], held: [...this.held.keys()], known: [...this.known] };
  }

  // --- Plumbing ------------------------------------------------------------

  private deliver(id: string, w: Wire | null) {
    if (id === this.self) return;
    if (w) {
      this.known.add(id);
      this.held.delete(id);
    } else {
      this.held.delete(id);
      this.early.delete(id);
      if (!this.known.delete(id)) return;
    }
    if (this.handler) this.handler(id, w);
    else if (w) this.early.set(id, w);
  }

  private announce(e: HostChange) {
    for (const fn of this.hostFns) fn(e);
  }

  /** Waits for a peer to register with the broker. */
  private register(p: PeerLike): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => finish(new Error('Could not reach the matchmaking server')), STAR.open);
      const finish = (e?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (e) reject(e);
        else resolve();
      };
      p.on('open', () => finish());
      p.on('error', (e: PeerError) => {
        if (done) return;
        console.warn('[net] matchmaking error', e.type, e.message);
        finish(
          Object.assign(
            new Error(
              e.type === 'unavailable-id'
                ? 'That room code is already in use'
                : e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || /fetch/i.test(e.message ?? '')
                  ? "Couldn't reach the matchmaking server: check your connection and try again"
                  : (e.message ?? 'Connection failed'),
            ),
            { type: e.type },
          ),
        );
      });
      // The broker's line dropped (the host's room id stays ours while it comes back).
      p.on('disconnected', () => {
        setTimeout(() => {
          if (!p.destroyed && p.disconnected && p === this.peer) p.reconnect();
        }, 1000);
      });
    });
  }

  /**
   * Try the host on room id `k`: resolves with the open channel and its door
   * answer, or null (nobody there, no answer in time). A full room throws.
   */
  private reach(k: number, timeout: number, probe = false): Promise<{ c: ConnLike; env: Env } | null> {
    const p = this.peer;
    if (!p || p.destroyed) return Promise.resolve(null);
    const target = roomPeerId(this.code, k);
    return new Promise((resolve, reject) => {
      let done = false;
      const c = p.connect(target, { reliable: true, metadata: { id: this.self, probe, v: WIRE_V } satisfies Meta });
      const onErr = (e: PeerError) => {
        // (Exactly this id: `…-abcd` is a prefix of `…-abcd-1`.)
        if (e?.type === 'peer-unavailable' && (e.message ?? '').trim().split(/\s+/).pop() === target) finish(null);
      };
      const finish = (r: { c: ConnLike; env: Env } | null, err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        p.off?.('error', onErr);
        if (!r) c.close();
        if (err) reject(err);
        else resolve(r);
      };
      let timer = setTimeout(() => finish(null), timeout);
      // The channel is open: someone's there, just slow to answer (a busy phone or headset): give them as long again.
      c.on('open', () => {
        if (done) return;
        clearTimeout(timer);
        timer = setTimeout(() => finish(null), timeout);
      });
      c.on('data', (raw: unknown) => {
        const d = parse(raw) as Env | null;
        if (done || !d || typeof d !== 'object') return;
        if (d.full) finish(null, new Error(ROOM_FULL_MSG));
        else if (d.ok || d.pr) finish({ c, env: d });
      });
      c.on('close', () => finish(null));
      c.on('error', () => finish(null));
      p.on('error', onErr);
    });
  }

  // --- Host ----------------------------------------------------------------

  private becomeHost(p: PeerLike, k: number, was: string | null) {
    const before = this.role;
    this.role = 'host';
    this.peer = p;
    this.k = k;
    this.hub = new RelayHub();
    this.guests.clear();
    this.hadGuests = false;
    this.t0 = this.now();
    this.up = null;
    this.hostId = this.self;
    if (this.lastWire) this.hub.inbound(this.self, this.lastWire);
    // Everyone I knew is held a while: they're on their way over.
    for (const id of this.known) if (id !== was) this.held.set(id, this.now() + STAR.grace);
    p.on('connection', (c: ConnLike) => this.door(c));
    this.timers.push(
      setInterval(() => {
        if (this.role !== 'host' || this.peer !== p || !this.hub) return;
        const t = this.now();
        const now = (t - this.t0) / 1000;
        // (A guest whose channel is backed up waits: their friends' latest states keep, superseded, in the hub.)
        const ready = (to: string) => {
          const g = this.guests.get(to);
          return !g?.v2 || !backedUp(g.c);
        };
        for (const [to, b] of this.hub.tick(now, ready)) {
          const g = this.guests.get(to);
          if (!g?.c.open) continue;
          if (g.v2) {
            // ({"z":[{"f":id, ...packed}, ...]}, the packed parts as the encoder wrote them.)
            const z: string[] = [];
            for (const r of b) {
              const f = JSON.stringify(r.f);
              if (!r.w) {
                g.out.delete(r.f);
                z.push(`{"f":${f},"w":null}`);
                continue;
              }
              let o = g.out.get(r.f);
              if (!o) g.out.set(r.f, (o = new DeltaOut(true)));
              z.push(`{"f":${f},${o.encode(r.w, now).slice(1)}`);
            }
            g.c.send(`{"z":[${z.join(',')}]}`);
          } else g.c.send({ b } satisfies Env);
          g.sent = t;
        }
      }, RELAY_TICK * 1000),
    );
    if (before !== 'search' || was) {
      this.announce({ host: this.self, was });
      if (was) this.deliver(was, null);
    }
  }

  /** A channel opening to me as host: a guest (new or coming back) or another host's probe. */
  private door(c: ConnLike) {
    const meta = (c.metadata ?? {}) as Meta;
    const id = typeof meta.id === 'string' && meta.id ? meta.id : c.peer;
    c.on('open', () => {
      if (this.role !== 'host') return void c.close();
      if (meta.probe) {
        c.send({ pr: { n: this.guests.size, h: this.self } } satisfies Env);
        setTimeout(() => c.close(), 300);
        return;
      }
      const prev = this.guests.get(id);
      if (!prev && this.guests.size >= MAX_PLAYERS - 1) {
        c.send({ full: true } satisfies Env);
        setTimeout(() => c.close(), 400);
        return;
      }
      const t = this.now();
      const v2 = meta.v === WIRE_V;
      // (A new channel starts every stream afresh: whole states first.)
      this.guests.set(id, { c, heard: t, sent: t, v2, up: new DeltaIn(), out: new Map() });
      if (prev && prev.c !== c) prev.c.close();
      this.hadGuests = true;
      this.held.delete(id);
      this.hub!.add(id);
      c.send({ ok: true, h: this.self, g: this.k, ...(v2 ? { v: WIRE_V } : {}) } satisfies Env);
      c.on('data', (raw: unknown) => {
        const g = this.guests.get(id);
        const d = parse(raw) as (Wire & Up & Packed) | null;
        if (!g || g.c !== c || !d || typeof d !== 'object') return;
        g.heard = this.now();
        if (d.bye) return this.goodbye(id);
        const w = typeof raw === 'string' ? g.up.decode(d) : d.s ? d : null;
        if (!w) return;
        this.deliver(id, w);
        this.hub?.inbound(id, w);
      });
      c.on('close', () => {
        if (this.guests.get(id)?.c !== c) return;
        this.lost(id);
      });
    });
  }

  /** A guest's line went: held a while (they may be back in a moment). */
  private lost(id: string) {
    this.guests.delete(id);
    if (this.known.has(id)) this.held.set(id, this.now() + STAR.grace);
    else this.hub?.remove(id);
  }

  /** A guest left for good (said so, or never came back): everyone's told. */
  private goodbye(id: string) {
    const g = this.guests.get(id);
    this.guests.delete(id);
    g?.c.close();
    this.hub?.remove(id);
    this.deliver(id, null);
  }

  // --- Guest ---------------------------------------------------------------

  /** I'm in, as a guest of the host on the other end of `c`. */
  private attach(c: ConnLike, env: Env) {
    const was = this.role === 'host' ? this.self : this.hostId;
    this.role = 'guest';
    this.up = c;
    this.hostId = typeof env.h === 'string' ? env.h : c.peer;
    this.hostK = Number.isInteger(env.g) ? (env.g as number) : 0;
    this.heard = this.sent = this.now();
    // A new channel: every stream starts afresh (whole states first), on the wire the host speaks.
    this.upV2 = env.v === WIRE_V;
    this.upOut.reset();
    this.downIn.clear();
    c.on('data', (raw: unknown) => {
      const d = parse(raw) as Env | null;
      if (this.up !== c || !d || typeof d !== 'object') return;
      this.heard = this.now();
      if (Array.isArray(d.z))
        for (const r of d.z) {
          if (!r || typeof r.f !== 'string') continue;
          if (r.w === null) {
            this.downIn.delete(r.f);
            this.relayed(r.f, null);
            continue;
          }
          let i = this.downIn.get(r.f);
          if (!i) this.downIn.set(r.f, (i = new DeltaIn()));
          const w = i.decode(r);
          if (w) this.relayed(r.f, w);
        }
      if (Array.isArray(d.b)) for (const r of d.b) if (r && typeof r.f === 'string' && r.w !== undefined) this.relayed(r.f, r.w);
      if (d.w !== undefined) this.relayed(d.f ?? this.hostId!, d.w);
    });
    c.on('close', () => {
      if (this.up === c) this.hostLost();
    });
    console.warn('[net] in the room; host', this.hostId, 'on id', this.hostK);
    if (was && was !== this.hostId) {
      this.announce({ host: this.hostId, was });
      if (was !== this.self) this.deliver(was, null);
    }
    // Where I am, at once (standing still, I'd otherwise send nothing new).
    if (this.lastWire) this.publish(this.lastWire);
  }

  private relayed(from: string, w: Wire | null) {
    if (from === this.self) return;
    if (w && from === this.hostId && w.s?.sl && typeof w.s.sl === 'object') this.sl = { ...w.s.sl };
    this.deliver(from, w);
  }

  /** The host went quiet or the channel closed: find the room again. */
  private hostLost() {
    if (this.left || this.role !== 'guest') return;
    const c = this.up;
    this.up = null;
    this.role = 'search';
    c?.close();
    const until = this.now() + STAR.grace;
    for (const id of this.known) this.held.set(id, until);
    void this.search();
  }

  private async search() {
    const was = this.hostId;
    const start = this.now();
    console.warn('[net] lost the host: looking for the room');
    // My own line to the broker may have gone too.
    if (!this.peer || this.peer.destroyed) {
      const p = this.make();
      this.peer = p;
      try {
        await this.register(p);
      } catch {
        /* tried again below */
      }
    } else if (this.peer.disconnected) this.peer.reconnect();
    // A look round first: the same host (maybe only my link blinked), or someone who's already taken over.
    const firstInLine = () => succession(this.sl, was, [this.self])[0] === this.self;
    let got = await this.sweep(firstInLine() ? STAR.attempt : STAR.look);
    while (!got && !this.left) {
      const line = succession(this.sl, was, [this.self]);
      const turn = line[Math.floor((this.now() - start) / STAR.elect) % Math.max(1, line.length)];
      console.warn('[net] next host in line:', turn === this.self ? 'me' : turn);
      // My turn: I re-open the room. Otherwise look again for whoever has.
      if (turn === this.self && (await this.claim(was))) return;
      got = await this.sweep(turn === this.self ? STAR.attempt : STAR.look);
      if (!got) await new Promise((r) => setTimeout(r, 300));
      if (!this.peer || this.peer.destroyed) {
        const p = this.make();
        this.peer = p;
        await this.register(p).catch(() => {});
      }
    }
    if (got && !this.left) this.attach(got.c, got.env);
  }

  /** Every room id at once: the first host that answers. */
  private sweep(timeout: number): Promise<{ c: ConnLike; env: Env } | null> {
    // Every id at once, each tried again until the time's up (a broker tells you an id is free only
    // after a few seconds; one held by a host that vanished never answers; one free now may be taken a
    // moment later by whoever re-opens the room): the first host that answers.
    if (this.left) return Promise.resolve(null);
    const until = this.now() + timeout;
    let first: { c: ConnLike; env: Env } | null = null;
    return new Promise((resolve) => {
      const one = async (k: number) => {
        while (!first && !this.left && this.now() < until - 50) {
          const got = await this.reach(k, until - this.now()).catch(() => null);
          if (got) {
            if (first) got.c.close();
            else resolve((first = got));
            return;
          }
          if (this.now() < until - 1000) await new Promise((r) => setTimeout(r, 700));
        }
      };
      void Promise.all(Array.from({ length: ROOM_IDS }, (_, k) => one(k))).then(() => resolve(first));
    });
  }

  /** Re-open the room on the first room id free: I'm the host now. */
  private async claim(was: string | null): Promise<boolean> {
    for (let k = 0; k < ROOM_IDS && !this.left; k++) {
      const p = this.make(roomPeerId(this.code, k));
      try {
        await this.register(p);
      } catch (e) {
        console.warn('[net] could not re-open the room on', roomPeerId(this.code, k), (e as { type?: string }).type);
        p.destroy();
        // Taken: by someone who already re-opened the room (join them), or by a host that vanished (try the next id).
        const there = await this.reach(k, STAR.attempt / 2).catch(() => null);
        if (there?.env.ok && !this.left) {
          this.attach(there.c, there.env);
          return true;
        }
        continue;
      }
      console.warn('[net] re-opened the room on', roomPeerId(this.code, k));
      if (this.left) {
        p.destroy();
        return true;
      }
      const old = this.peer;
      this.becomeHost(p, k, was);
      old?.destroy();
      return true;
    }
    return false;
  }

  // --- Every quarter second ------------------------------------------------

  private beat() {
    if (this.left) return;
    const t = this.now();
    if (this.role === 'host') {
      for (const [id, g] of this.guests) {
        if (t - g.heard > STAR.guestLost) {
          g.c.close();
          this.lost(id);
          continue;
        }
        if (t - g.sent > STAR.beat && g.c.open) {
          g.c.send({ p: 1 } satisfies Env);
          g.sent = t;
        }
      }
      if (t - this.lastProbe > STAR.probe && (this.k > 0 || (this.hadGuests && this.guests.size === 0))) {
        this.lastProbe = t;
        void this.probe();
      }
    } else if (this.role === 'guest') {
      if (t - this.heard > STAR.hostLost) this.hostLost();
      else if (t - this.sent > STAR.beat && this.up?.open) {
        this.up.send({ p: 1 } satisfies Up);
        this.sent = t;
      }
    }
    for (const [id, until] of this.held) {
      if (t < until) continue;
      this.held.delete(id);
      if (this.role === 'host') this.hub?.remove(id);
      this.deliver(id, null);
    }
  }

  /** Host: is there another host of this room? The one with more guests (then the lower id) keeps it. */
  private async probe() {
    if (this.probing) return;
    this.probing = true;
    try {
      for (let n = 0; n < ROOM_IDS - 1 && this.role === 'host'; n++) {
        this.probeK = (this.probeK + 1) % ROOM_IDS;
        if (this.probeK === this.k) continue;
        const k = this.probeK;
        const got = await this.reach(k, STAR.look, true).catch(() => null);
        if (!got?.env.pr || got.env.pr.h === this.self) continue;
        got.c.close();
        if (this.role !== 'host' || !yieldsTo({ n: this.guests.size, k: this.k }, { n: got.env.pr.n, k })) continue;
        await this.demote(k);
        return;
      }
    } finally {
      this.probing = false;
    }
  }

  /** Give the room up to the host on room id `k` and join it. */
  private async demote(k: number) {
    const old = this.peer;
    this.role = 'search';
    for (const g of this.guests.values()) g.c.close();
    this.guests.clear();
    this.hub = null;
    old?.destroy();
    const p = this.make();
    this.peer = p;
    try {
      await this.register(p);
    } catch {
      /* searched below */
    }
    const got = await this.reach(k, STAR.attempt).catch(() => null);
    this.role = 'host'; // (so attach reports the change from me)
    if (got) return this.attach(got.c, got.env);
    // They went too: look for the room like any guest would.
    this.role = 'guest';
    this.hostId = this.self;
    this.hostLost();
  }
}

/** (transport.ts's ROOM_FULL, here without a cycle.) */
const ROOM_FULL_MSG = `That room is full (${MAX_PLAYERS} players max)`;
