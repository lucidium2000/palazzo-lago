import * as THREE from 'three';
import { pack, unpack } from 'peerjs-js-binarypack';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { roomPeerId, Star, WIRE_V } from '../src/client/net/star';
import type { PlayerState, Wire } from '../src/client/net/transport';
import { backedUp, BACKLOG_MAX, DeltaIn, DeltaOut, KEYFRAME_S, type Packed } from '../src/client/net/wiredelta';
import { FakeBroker, FakeConn, type FakePeer } from './helpers/fakepeer';
import { installFakeDom } from './helpers/fakedom';
import { peerRoom, settle, type PeerMachine, type PeerRoom } from './helpers/peernet';

/**
 * How much a full room costs on the wire (the real sessions on the real
 * WebRTC star, net/star.ts, over the in-memory PeerJS): eight players
 * together, half in VR (hands and fingers moving every frame), half on
 * screens walking about, a table's state going out now and then. Reports
 * each player's upload and download (messages and bytes a second, as PeerJS
 * would put them on the wire: BinaryPack), and holds them to a budget.
 */

/** What the real game adds to every state (from a capture of v474: crew, bag, tables, drink, fights...). */
const extra = (i: number, t: number) => ({
  dh: null,
  lo: null,
  wa: null,
  pc: null,
  ta: 1,
  tk: Math.round(t * 4) / 4,
  csh: '',
  cpt: [0, 0],
  cw: [29898 + i, 438, 314, 29963, 326, -105, 29851, 365, 161],
  bg: [-149 + i, 556, 0, 217, 66, 0],
  fx: null,
  fm: null,
  fh: null,
  fhp: null,
});

/** A blackjack table's state as it goes out (a captured `bj` event). */
const BJ = { t: 0, id: 1, ph: 0, o: [], s: [['b', 1, 25], ['b', 4, 75], ['d', 1, 10, 1], ['d', 4, 13, 1], ['d', -1, 34, 1], ['d', 1, 11, 1], ['d', 4, 35, 1], ['d', -1, -1, 0], ['n', 1, 0], ['r', 7], ['$', 1, 0, 1, 25, 50], ['$', 4, 0, 0, 75, 187.5]], w: 0, lv: 1 };

export interface Load {
  /** Per player: upload and download, messages and bytes a second. */
  rows: { id: string; role: string; upMsgs: number; upBytes: number; downMsgs: number; downBytes: number }[];
  /** Longest any message waited in an upload queue (ms). */
  maxQueueMs: number;
  /** CPU spent turning packets into bytes and back (BinaryPack, JSON), ms per second, all machines together. */
  packMsPerSec: number;
}

/** Runs `n` players for `secs` and measures the wire. `uplink`: the host's upload cap (bytes/s), if any. */
export async function measure(n: number, secs: number, opts: { uplink?: number } = {}): Promise<{ load: Load; room: PeerRoom }> {
  const spots = Array.from({ length: n }, (_, i) => ({ x: (i % 4) * 2, z: Math.floor(i / 4) * 2 }));
  const vr = Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === 0);
  const r = await peerRoom(spots, { vr });
  let t = 0;
  r.ms.forEach((m: PeerMachine, i) => {
    m.session.extraState = () => extra(i, t);
    let ev = 0;
    m.tick.push((dt) => {
      if (i === 0) t += dt;
      if (m.hands.now) {
        // Hands moving like a player's: a few cm of sway every frame.
        const at = m.player.rig.position;
        m.hands.now = { l: new THREE.Vector3(at.x - 0.3 + 0.05 * Math.sin(t * 3 + i), 1.1 + 0.04 * Math.cos(t * 2), at.z - 0.3), r: new THREE.Vector3(at.x + 0.3, 1.2 + 0.05 * Math.sin(t * 2.5), at.z - 0.35) };
      } else {
        // Walking slowly back and forth.
        m.moveTo(spots[i].x + Math.sin(t * 0.7 + i), spots[i].z);
      }
      ev += dt;
      if (i === 0 && ev > 2) {
        ev = 0;
        m.session.emit('bj', BJ);
      }
    });
  });
  // Pack what goes out as PeerJS would (BinaryPack) and unpack it as the far end would, and time it,
  // with every JSON.stringify / parse along the way (the sessions' own, and the compact wire's).
  const send = FakeConn.prototype.send;
  const { stringify, parse } = JSON;
  let packMs = 0;
  let packed = 0;
  let timing = false;
  FakeConn.prototype.send = function (this: FakeConn, d: unknown) {
    const t0 = hr();
    const b = pack(d as never) as ArrayBuffer;
    unpack(b);
    packMs += hr() - t0;
    packed += b.byteLength;
    return send.call(this, d);
  };
  const timed =
    <A extends unknown[], R>(fn: (...a: A) => R) =>
    (...a: A): R => {
      if (!timing) return fn(...a);
      const t0 = hr();
      const r = fn(...a);
      packMs += hr() - t0;
      return r;
    };
  try {
    await r.run(3);
    if (opts.uplink) r.broker.uplink.set(peerId(r.ms[0]), opts.uplink);
    r.broker.sent.clear();
    r.broker.maxQueueMs.clear();
    packMs = 0;
    packed = 0;
    timing = true;
    JSON.stringify = timed(stringify) as typeof JSON.stringify;
    JSON.parse = timed(parse) as typeof JSON.parse;
    await r.run(secs);
  } finally {
    timing = false;
    JSON.stringify = stringify;
    JSON.parse = parse;
    FakeConn.prototype.send = send;
  }
  const ids = r.ms.map(peerId);
  const host = ids[0];
  const got = (k: string) => r.broker.sent.get(k) ?? { msgs: 0, bytes: 0 };
  // JSON bytes metered; scale to BinaryPack's bytes on the wire.
  let json = 0;
  for (const id of ids) json += got(id).bytes;
  const k = json ? packed / json : 1;
  const rows = r.ms.map((m, i) => {
    const id = ids[i];
    const up = got(id);
    let downMsgs = 0;
    let downBytes = 0;
    if (i === 0) for (const g of ids.slice(1)) (downMsgs += got(`${g}>${host}`).msgs), (downBytes += got(`${g}>${host}`).bytes);
    else (downMsgs = got(`${host}>${id}`).msgs), (downBytes = got(`${host}>${id}`).bytes);
    return { id: m.id, role: i === 0 ? 'host' : vr.includes(i) ? 'guest VR' : 'guest screen', upMsgs: up.msgs / secs, upBytes: (up.bytes * k) / secs, downMsgs: downMsgs / secs, downBytes: (downBytes * k) / secs };
  });
  return { load: { rows, maxQueueMs: Math.max(0, ...r.broker.maxQueueMs.values()), packMsPerSec: packMs / secs }, room: r };
}

/** Real time (ms): the fake timers stop performance.now. */
const realHr = (globalThis as unknown as { process: { hrtime: { bigint(): bigint } } }).process.hrtime.bigint;
const hr = () => Number(realHr()) / 1e6;

function peerId(m: PeerMachine): string {
  return (m.star as unknown as { peer: { id: string } }).peer.id;
}

export function table(l: Load): string {
  const f = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)}k` : x.toFixed(1));
  return [
    'player        role           up msg/s  up B/s   down msg/s  down B/s',
    ...l.rows.map((r) => `${r.id.padEnd(13)} ${r.role.padEnd(14)} ${f(r.upMsgs).padStart(8)} ${f(r.upBytes).padStart(7)} ${f(r.downMsgs).padStart(11)} ${f(r.downBytes).padStart(9)}`),
    `longest wait in an upload queue: ${l.maxQueueMs.toFixed(0)} ms; serializing: ${l.packMsPerSec.toFixed(1)} ms/s (all machines)`,
  ].join('\n');
}

const st = (o: Partial<PlayerState> & Record<string, unknown>): PlayerState => ({ name: 'A', host: false, look: 0, x: 0, z: 0, yaw: 0, pitch: 0, moving: 0, seat: null, chips: 100, ...o }) as PlayerState;
/** Through the wire as text and back (what a channel does to it). */
const viaText = (t: string): Packed => JSON.parse(t);

describe('the compact wire (net/wiredelta.ts)', () => {
  it('decodes to exactly the Wire sent: changes, nulls, fields gone and back, nested values', () => {
    const out = new DeltaOut();
    const inn = new DeltaIn();
    const seq: Wire[] = [
      { s: st({ x: 1, lw: [1, 2, 3, 0, 0, 0, 1], dh: null, cw: [1, 2, 3] }), e: [] },
      { s: st({ x: 1.5, lw: [1, 2, 3.1, 0, 0, 0, 1], dh: null, cw: [1, 2, 3] }), e: [{ n: 1, k: 'say', d: { t: 'hi' } }] },
      { s: st({ x: 1.5, dh: [2, 9, 0, 0, -1], cw: [1, 2, 3] }), e: [{ n: 1, k: 'say', d: { t: 'hi' } }] },
      { s: st({ x: 2, dh: null, cw: [1, 2, 4], seat: 'bj1', sl: { a: 1, b: 2 } }), e: [] },
      { s: st({ x: 2, dh: null, cw: [1, 2, 4], seat: 'bj1', sl: { a: 1, b: 3 } }), e: [] },
      { s: st({ x: 2, cw: [1, 2, 4], seat: null, lw: [0, 0, 0, 0, 0, 0, 1], st: undefined }), e: [] },
    ];
    seq.forEach((w, i) => {
      const p = viaText(out.encode(w, i * 0.1));
      if (i > 0) expect(p.s).toBeUndefined();
      const got = inn.decode(p);
      expect(got).toEqual(JSON.parse(JSON.stringify(w)));
      // Nulls stay null; a field that went is gone (not undefined-but-there).
      expect(Object.keys(got!.s).sort()).toEqual(Object.keys(JSON.parse(JSON.stringify(w.s))).sort());
    });
  });

  it('only what changed goes, and the whole state again every few seconds', () => {
    const out = new DeltaOut();
    const a = st({ x: 1, cw: [1, 2, 3], name: 'Somebody' });
    const enc = (w: Wire, t: number) => viaText(out.encode(w, t));
    expect(enc({ s: a, e: [] }, 0).s).toBeDefined();
    const p = enc({ s: { ...a, x: 2 }, e: [] }, 0.1);
    expect(p).toEqual({ d: { x: 2 } });
    expect(enc({ s: { ...a, x: 2 }, e: [] }, 0.2)).toEqual({ d: {} });
    expect(enc({ s: { ...a, x: 2 }, e: [] }, 0.1 + KEYFRAME_S + 0.01).s).toBeDefined();
    out.reset();
    expect(enc({ s: a, e: [] }, 5).s).toBeDefined();
  });

  it('relayed, a friend’s events go once; a keyframe carries all the packet has', () => {
    const out = new DeltaOut(true);
    const e1 = { n: 1, k: 'a' },
      e2 = { n: 2, k: 'b' };
    const enc = (o: DeltaOut, w: Wire, t: number) => viaText(o.encode(w, t));
    expect(enc(out, { s: st({}), e: [e1] }, 0).e).toEqual([e1]);
    expect(enc(out, { s: st({}), e: [e1] }, 0.1).e).toBeUndefined();
    expect(enc(out, { s: st({}), e: [e1, e2] }, 0.2).e).toEqual([e2]);
    // Going up to the host (not relayed), every packet carries the lot.
    const up = new DeltaOut();
    up.encode({ s: st({}), e: [e1] }, 0);
    expect(enc(up, { s: st({}), e: [e1, e2] }, 0.1).e).toEqual([e1, e2]);
  });

  it('a change with nothing to apply it to waits for the next whole state', () => {
    const inn = new DeltaIn();
    expect(inn.decode({ d: { x: 1 } })).toBeNull();
    expect(inn.decode({ s: st({ x: 3 }) })?.s.x).toBe(3);
  });

  it('backpressure: a channel with more than BACKLOG_MAX queued is backed up', () => {
    expect(backedUp({})).toBe(false);
    expect(backedUp({ dataChannel: { bufferedAmount: BACKLOG_MAX } })).toBe(false);
    expect(backedUp({ dataChannel: { bufferedAmount: BACKLOG_MAX + 1 } })).toBe(true);
    expect(backedUp({ dataChannel: { bufferedAmount: 0 }, bufferSize: 1 })).toBe(true);
  });
});

describe('the compact wire on the real star, with older builds too', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const wire = (name: string, x: number): Wire => ({ s: st({ name, x }), e: [] });

  it('both new: text and deltas both ways; the states arrive whole', async () => {
    const b = new FakeBroker();
    const host = await settle(Star.open('ABCD', true, b.factory, { self: 'h' }));
    const guest = await settle(Star.open('ABCD', false, b.factory, { self: 'g' }));
    const atHost: Wire[] = [];
    const atGuest: Wire[] = [];
    host.onRemote((_id, w) => w && atHost.push(w));
    guest.onRemote((_id, w) => w && atGuest.push(w));
    const sent: unknown[] = [];
    const send = FakeConn.prototype.send;
    FakeConn.prototype.send = function (this: FakeConn, d: unknown) {
      sent.push(d);
      return send.call(this, d);
    };
    try {
      for (let i = 0; i < 10; i++) {
        host.publish(wire('H', i));
        guest.publish(wire('G', -i));
        await vi.advanceTimersByTimeAsync(100);
      }
      await vi.advanceTimersByTimeAsync(200);
    } finally {
      FakeConn.prototype.send = send;
    }
    expect(atHost.at(-1)!.s).toMatchObject({ name: 'G', x: -9 });
    expect(atGuest.at(-1)!.s).toMatchObject({ name: 'H', x: 9 });
    const states = sent.filter((d) => typeof d === 'string') as string[];
    expect(states.length).toBeGreaterThan(10);
    // After the first, just the change.
    expect(states.some((t) => t.includes('"d":{"x":'))).toBe(true);
    host.leave();
    guest.leave();
  });

  it('an older guest (no `v` at the door) gets plain packets from a new host, and is heard', async () => {
    const b = new FakeBroker();
    const host = await settle(Star.open('ABCD', true, b.factory, { self: 'h' }));
    const heard: Wire[] = [];
    host.onRemote((_id, w) => w && heard.push(w));
    const old = b.factory() as unknown as FakePeer;
    await vi.advanceTimersByTimeAsync(50);
    const c = old.connect(roomPeerId('ABCD'), { metadata: { id: 'old', probe: false } });
    const got: unknown[] = [];
    c.on('data', (d: unknown) => got.push(d));
    await vi.advanceTimersByTimeAsync(100);
    c.send(wire('Old', 4));
    host.publish(wire('H', 1));
    await vi.advanceTimersByTimeAsync(300);
    expect(heard.at(-1)!.s.name).toBe('Old');
    expect((got[0] as { ok: boolean; v?: number }).ok).toBe(true);
    expect((got[0] as { v?: number }).v).toBeUndefined();
    const batch = got.find((d) => typeof d === 'object' && d && 'b' in d) as { b: { f: string; w: Wire }[] };
    expect(batch.b[0].w.s.name).toBe('H');
    expect(got.some((d) => typeof d === 'string')).toBe(false);
    host.leave();
  });

  it('a new guest of an older host (no `v` in its answer) sends plain packets', async () => {
    const b = new FakeBroker();
    const oldHost = b.factory(roomPeerId('ABCD')) as unknown as FakePeer;
    const up: unknown[] = [];
    oldHost.on('connection', ((c: FakeConn) => {
      c.on('open', () => c.send({ ok: true, h: 'oh', g: 0 }));
      c.on('data', (d: unknown) => up.push(d));
    }) as never);
    await vi.advanceTimersByTimeAsync(50);
    const guest = await settle(Star.open('ABCD', false, b.factory, { self: 'g' }));
    guest.publish(wire('G', 2));
    await vi.advanceTimersByTimeAsync(200);
    expect(up.some((d) => typeof d === 'object' && (d as Wire).s?.name === 'G')).toBe(true);
    expect(up.some((d) => typeof d === 'string')).toBe(false);
    guest.leave();
  });

  it('backpressure: a backed-up guest channel waits, then gets the latest (never a queue of old ones)', async () => {
    const b = new FakeBroker();
    const host = await settle(Star.open('ABCD', true, b.factory, { self: 'h' }));
    const guest = await settle(Star.open('ABCD', false, b.factory, { self: 'g' }));
    const seen: number[] = [];
    guest.onRemote((_id, w) => w && seen.push(w.s.x));
    await vi.advanceTimersByTimeAsync(200);
    // The host's uplink chokes: 2 KB/s, with a big keyframe stuck in it.
    const hostPeer = (host as unknown as { peer: FakePeer }).peer.id;
    b.uplink.set(hostPeer, 2000);
    b.meter(hostPeer, 6000);
    const before = seen.length;
    for (let i = 0; i < 20; i++) {
      host.publish(wire('H', 100 + i));
      await vi.advanceTimersByTimeAsync(50);
    }
    // While backed up, nothing new was queued behind it...
    expect(seen.length - before).toBeLessThan(5);
    b.uplink.delete(hostPeer);
    await vi.advanceTimersByTimeAsync(500);
    // ...and once it drained, straight to the latest.
    expect(seen.at(-1)).toBe(119);
    expect(Math.max(...b.maxQueueMs.values())).toBeLessThan(4000);
    host.leave();
    guest.leave();
  });

  it(`speaks wire v${WIRE_V}`, () => expect(WIRE_V).toBe(2));
});

describe('the wire with a full room (8 players, real star)', () => {
  beforeAll(() => installFakeDom());
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const n of [2, 4, 8])
    it(`${n} players together: per-player load`, async () => {
      const { load } = await measure(n, 10);
      console.log(`\n${n} players\n${table(load)}`);
      expect(load.rows.length).toBe(n);
      // Budgets (v474 measured 154.5 KB/s up from the host and 23 KB/s down to each guest with eight).
      const host = load.rows[0];
      expect(host.upBytes).toBeLessThan(n * n * 800);
      for (const r of load.rows.slice(1)) {
        expect(r.downBytes).toBeLessThan(n * 900);
        expect(r.upBytes).toBeLessThan(1500);
      }
    });

  for (const kbit of [1000, 160])
    it(`8 players, the host on a ${kbit} kbit/s uplink: how late does it get`, async () => {
      const { load } = await measure(8, 10, { uplink: (kbit * 1000) / 8 });
      console.log(`\n8 players, host uplink ${kbit} kbit/s\n${table(load)}`);
      // v474: 10 s behind at 1 Mbit/s, two minutes at 160 kbit/s (and growing). Now a fraction of a second.
      expect(load.maxQueueMs).toBeLessThan(kbit >= 1000 ? 250 : 1000);
    });
});
