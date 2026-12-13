import type { NetEvent, PlayerState, Wire } from './transport';

/**
 * The WebRTC star's compact wire (net/star.ts, when both ends speak it):
 *
 *  - Packets travel as JSON text, not PeerJS's BinaryPack objects: the
 *    browser's own JSON is many times faster to write and read than
 *    BinaryPack's script (which also spends 9 bytes on every number with a
 *    fraction), and the text is smaller.
 *  - State goes as what changed since the last one on that channel (`d`, and
 *    `x` for fields gone), with the whole state now and then (`s`, every
 *    KEYFRAME_S) and whenever a channel (re)starts. The channel is reliable
 *    and ordered, so the far end always has the state the change applies to.
 *    Most of a state (name, look, chips, crew, bag, slots...) sits still
 *    from one packet to the next; only where you are and your hands move.
 *  - Relayed to a guest, a friend's events go once (`newEventsOnly`): the
 *    channel delivers them, and a guest's session takes each event once
 *    anyway. (A guest's own events, going up to the host, ride along whole
 *    as before: the host's relay may hand on only the latest of a friend's
 *    packets, so each must carry everything not yet acknowledged.)
 *
 * Decoded, a packet is exactly the Wire that was encoded (the same fields and
 * values; null stays null), so nothing above the transport changes. No
 * three.js or DOM: tests/netload.test.ts.
 */

/** One state packet on a compact channel. */
export interface Packed {
  /** The whole state (a keyframe). */
  s?: PlayerState;
  /** Or what changed since the last packet... */
  d?: Record<string, unknown>;
  /** ...and the fields that are gone. */
  x?: string[];
  e?: NetEvent[];
}

/** The whole state goes again at least this often (s): a safety net, and cheap. */
export const KEYFRAME_S = 3;

/** Each field of a state as JSON (shared by every channel the same state goes out on). */
const fieldJson = new WeakMap<object, Map<string, string>>();

function fieldsOf(s: PlayerState): Map<string, string> {
  let m = fieldJson.get(s);
  if (m) return m;
  m = new Map();
  const o = s as unknown as Record<string, unknown>;
  for (const k in o) {
    const v = o[k];
    // (JSON leaves undefined out, so the receiver never had it.)
    if (v === undefined) continue;
    const j = JSON.stringify(v);
    if (j !== undefined) m.set(k, j);
  }
  fieldJson.set(s, m);
  return m;
}

/** One sender's side of a channel: encodes each state against the last it sent. */
export class DeltaOut {
  private static phase = 0;
  private base: Map<string, string> | null = null;
  private lastKey = -Infinity;
  private evTop = 0;

  constructor(private newEventsOnly = false) {}

  /** The channel (re)started: the next packet is whole. */
  reset() {
    this.base = null;
    this.evTop = 0;
  }

  /**
   * The packet for this state as JSON text (the fields as they were when the
   * state was first encoded for any channel: what's sent is exactly what the
   * next packet is compared with).
   */
  encode(w: Wire, now: number): string {
    const cur = fieldsOf(w.s);
    const events = this.newEventsOnly ? w.e.filter((e) => e.n > this.evTop) : w.e;
    for (const e of events) if (e.n > this.evTop) this.evTop = e.n;
    const base = this.base;
    this.base = cur;
    const parts: string[] = [];
    if (!base || now - this.lastKey >= KEYFRAME_S) {
      // (Each channel's keyframes fall at their own moment, so a relay's don't all go in one tick.)
      this.lastKey = base ? now : now - KEYFRAME_S * ((DeltaOut.phase = (DeltaOut.phase + 0.381966) % 1));
      for (const [k, j] of cur) parts.push(`${JSON.stringify(k)}:${j}`);
      // (A keyframe carries every event the packet has: the far end ignores what it has handled.)
      return `{"s":{${parts.join(',')}},"e":${JSON.stringify(w.e)}}`;
    }
    for (const [k, j] of cur) if (base.get(k) !== j) parts.push(`${JSON.stringify(k)}:${j}`);
    let x: string[] | null = null;
    for (const k of base.keys()) if (!cur.has(k)) (x ??= []).push(k);
    return `{"d":{${parts.join(',')}}${x ? `,"x":${JSON.stringify(x)}` : ''}${events.length ? `,"e":${JSON.stringify(events)}` : ''}}`;
  }
}

/** The receiving side: rebuilds each state from the last. */
export class DeltaIn {
  private base: PlayerState | null = null;

  reset() {
    this.base = null;
  }

  /** The Wire as it was sent, or null (a change with nothing to apply it to: wait for the next keyframe). */
  decode(p: Packed): Wire | null {
    const e = Array.isArray(p.e) ? p.e : [];
    if (p.s && typeof p.s === 'object') {
      this.base = p.s;
      return { s: p.s, e };
    }
    if (!this.base || !p.d || typeof p.d !== 'object') return null;
    const s = { ...this.base, ...p.d } as Record<string, unknown>;
    if (Array.isArray(p.x)) for (const k of p.x) delete s[k];
    this.base = s as unknown as PlayerState;
    return { s: this.base, e };
  }
}

/**
 * Backpressure: a channel with more than this queued (bytes not yet on the
 * wire) gets no new state until it drains. States only ever replace each
 * other, so a skipped one is never missed (the next carries what changed
 * since the last one actually sent); without this a slow uplink queues
 * packets faster than they leave and everyone sees the room later and later.
 */
export const BACKLOG_MAX = 2 * 1024;

export interface Drains {
  readonly dataChannel?: { readonly bufferedAmount: number } | null;
  /** PeerJS's own queue (messages held back once the channel's buffer is full). */
  readonly bufferSize?: number;
}

/** Too much already waiting on this channel to add another state. */
export function backedUp(c: Drains, max = BACKLOG_MAX): boolean {
  if ((Number(c.bufferSize) || 0) > 0) return true;
  const b = c.dataChannel?.bufferedAmount;
  return typeof b === 'number' && b > max;
}
