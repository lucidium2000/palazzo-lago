import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { roomPeerId, Star, WIRE_V } from '../src/client/net/star';
import type { PlayerState, Wire } from '../src/client/net/transport';
import { backedUp, BACKLOG_MAX, DeltaIn, DeltaOut, KEYFRAME_S, type Packed } from '../src/client/net/wiredelta';
import { Outbox } from '../src/client/net/party';
import { FakeBroker, FakeConn, type FakePeer } from './helpers/fakepeer';
import { installFakeDom } from './helpers/fakedom';
import { settle } from './helpers/peernet';
import { measure, table } from './helpers/netload';

/**
 * The multiplayer wire (net/wiredelta.ts, net/star.ts): the compact wire's
 * codec, how it gets on with older builds, backpressure, and what a full room
 * costs (tests/helpers/netload.ts), held to a budget.
 */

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
    // (The event list's start goes with a keyframe, and again only when it moves.)
    expect(enc({ s: { ...a, x: 2 }, e: [{ n: 4, k: 'z' }] }, 0.3)).toEqual({ d: {}, e: [{ n: 4, k: 'z' }], l: 4 });
    expect(enc({ s: { ...a, x: 2 }, e: [] }, 0.1 + KEYFRAME_S + 0.01).s).toBeDefined();
    out.reset();
    expect(enc({ s: a, e: [] }, 5).s).toBeDefined();
  });

  it('relayed, a friend’s events go once; a keyframe carries all the packet has', () => {
    const out = new DeltaOut('new');
    const e1 = { n: 1, k: 'a' },
      e2 = { n: 2, k: 'b' };
    const enc = (o: DeltaOut, w: Wire, t: number) => viaText(o.encode(w, t));
    expect(enc(out, { s: st({}), e: [e1] }, 0).e).toEqual([e1]);
    expect(enc(out, { s: st({}), e: [e1] }, 0.1).e).toBeUndefined();
    expect(enc(out, { s: st({}), e: [e1, e2] }, 0.2).e).toEqual([e2]);
  });

  it('going up, each event goes once and the host rebuilds every packet’s whole list (a real Outbox, at random)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let run = 0; run < 20; run++) {
      // A small budget, so the list is often cut short; events of all sizes.
      const box = new Outbox(400 + Math.floor(rnd() * 600), 64, 6);
      const out = new DeltaOut();
      const inn = new DeltaIn();
      let sentEvents = 0;
      let t = 0;
      for (let f = 0; f < 300; f++) {
        t += 0.05;
        if (rnd() < 0.3) box.push('k', { pad: 'x'.repeat(Math.floor(rnd() * 200)) }, t);
        if (rnd() < 0.2) box.prune([box.lastSeq - Math.floor(rnd() * 4)], t);
        const w = box.packet(st({ x: Math.floor(rnd() * 3) }));
        const p = viaText(out.encode(w, t));
        sentEvents += p.e?.length ?? 0;
        const got = inn.decode(p);
        expect(got).toEqual(JSON.parse(JSON.stringify(w)));
      }
      // Each event once (plus the keyframes' whole lists every few seconds), not once a packet.
      expect(sentEvents).toBeLessThan(box.lastSeq * 3);
    }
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

  it('8 players, one sending a photo (bursts of big events)', async () => {
    const { load } = await measure(8, 10, { photo: true });
    console.log(`\n8 players, p1 sending a photo\n${table(load)}`);
    expect(load.rows[1].upBytes).toBeLessThan(15000);
  });

  for (const kbit of [1000, 160])
    it(`8 players, the host on a ${kbit} kbit/s uplink: how late does it get`, async () => {
      const { load } = await measure(8, 10, { uplink: (kbit * 1000) / 8 });
      console.log(`\n8 players, host uplink ${kbit} kbit/s\n${table(load)}`);
      // v474: 10 s behind at 1 Mbit/s, two minutes at 160 kbit/s (and growing). Now a fraction of a second.
      expect(load.maxQueueMs).toBeLessThan(kbit >= 1000 ? 250 : 1000);
    });
});
