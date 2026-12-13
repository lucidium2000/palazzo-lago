import * as THREE from 'three';
import { pack, unpack } from 'peerjs-js-binarypack';
import { FakeConn } from './fakepeer';
import { peerRoom, type PeerMachine, type PeerRoom } from './peernet';

/**
 * How much a room costs on the wire: real sessions on the real WebRTC star
 * (net/star.ts) over the in-memory PeerJS (fakepeer.ts). Half the players in
 * VR (hands and fingers moving every frame), half on screens walking about,
 * a table's state going out now and then; optionally one guest sending a
 * photo (bursts of big events). Reports each player's upload and download
 * (messages and bytes a second, as PeerJS puts them on the wire:
 * BinaryPack), the longest wait in an upload queue, and the CPU spent
 * serializing. Used by tests/netload.test.ts.
 */

/** What the real game adds to every state (from a capture of v474: crew, bag, tables, drink, fights...). */
export const extra = (i: number, t: number) => ({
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
export const BJ = { t: 0, id: 1, ph: 0, o: [], s: [['b', 1, 25], ['b', 4, 75], ['d', 1, 10, 1], ['d', 4, 13, 1], ['d', -1, 34, 1], ['d', 1, 11, 1], ['d', 4, 35, 1], ['d', -1, -1, 0], ['n', 1, 0], ['r', 7], ['$', 1, 0, 1, 25, 50], ['$', 4, 0, 0, 75, 187.5]], w: 0, lv: 1 };

export interface Load {
  /** Per player: upload and download, messages and bytes a second. */
  rows: { id: string; role: string; upMsgs: number; upBytes: number; downMsgs: number; downBytes: number }[];
  /** Longest any message waited in an upload queue (ms). */
  maxQueueMs: number;
  /** CPU spent turning packets into bytes and back (BinaryPack, JSON), ms per second, all machines together. */
  packMsPerSec: number;
}

/** Runs `n` players for `secs` and measures the wire. `uplink`: the host's upload cap (bytes/s), if any. */
export async function measure(n: number, secs: number, opts: { uplink?: number; photo?: boolean } = {}): Promise<{ load: Load; room: PeerRoom }> {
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
      // A photo going out from player 1: two 1.4 KB chunks in flight at a time (as photosync.ts paces them).
      if (opts.photo && i === 1 && m.session.unconfirmed('ph') < 2) m.session.emit('ph', { id: 'p1', i: ev, b: 'A'.repeat(1400) });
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

