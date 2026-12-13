import type { PlayerState, Wire } from './transport';

/**
 * Keeping a full room (eight players) light, with no server of our own:
 *
 *  - Rates by distance: a friend close by (same part of the resort, within
 *    ~15 m) gets your state at the full rate (10-20 Hz) with every finger;
 *    a friend far off gets it about three times a second without the hand
 *    detail (finger curls, grip, wrist turns) they couldn't see anyway.
 *    Events (chat, spins, rolls...) never wait: a packet carrying a new one
 *    goes at once, whatever the distance. Someone running the show (at the
 *    DJ decks, on the stage mic, in a fight) always goes at the full rate, so
 *    every machine sees the same crowd follow the same DJ.
 *  - The WebRTC host's relay (`RelayHub`) batches: each tick, one packet per
 *    guest carrying every friend's latest state that's due for them, instead
 *    of forwarding every packet as it comes.
 *  - Smooth avatars at any rate (`Glide`): positions play back a beat behind,
 *    between the last two states heard, so 3 Hz looks like walking, not hopping.
 *  - Voice: calls only with the few friends you can hear (`pickVoicePeers`).
 *
 * No three.js or DOM here, so it's all unit-tested (tests/eight.test.ts).
 */

/** Friends this close (m, same area) get my state at the full rate with every detail. */
export const NEAR_M = 15;
/** ...and stay "close" until they're this far (no flip-flopping on the line). */
export const NEAR_OUT_M = 18;
/** How often far friends get my state (s): about 3 Hz. */
export const FAR_INTERVAL = 1 / 3;
/** The WebRTC host's relay tick (s). */
export const RELAY_TICK = 0.05;
/** Voice: hear friends within this range (m, same area)... */
export const VOICE_RANGE = 25;
/** ...keep a call going until they're this far... */
export const VOICE_KEEP = 30;
/** ...and at most this many calls live at once (the nearest), plus whoever's on the stage mic. */
export const VOICE_CAP = 5;
/** Remote avatars beyond this (m) skip the finger detail (their real-looking hands, finger curls). */
export const AVATAR_DETAIL_M = 10;

/** The fields only worth sending to friends close by: finger curls, grip squeeze, wrist poses. */
const DETAIL = ['lf', 'rf', 'lg', 'rg', 'lw', 'rw'] as const;

/** A state without the hand detail (far friends). Hand positions stay, so the arms still point the right way. */
export function coarseState(s: PlayerState): PlayerState {
  const out = { ...s } as Record<string, unknown>;
  for (const k of DETAIL) delete out[k];
  return out as unknown as PlayerState;
}

/** Someone the whole room watches (the DJ, the singer on the stage mic, a fighter): never thinned. */
export function isShow(s: Partial<PlayerState> | null | undefined): boolean {
  if (!s) return false;
  return !!s.onMic || (Array.isArray(s.dj) && s.dj.length > 0) || (Array.isArray(s.dk) && s.dk.length > 0) || (Array.isArray(s.fx) && s.fx.length > 0) || !!s.fm || !!s.fhp;
}

export interface Where {
  x: number;
  z: number;
  /** Feet height (different floors of the hotel). */
  y?: number;
  /** Part of the resort (areas/index.ts), when known. */
  area?: string;
}

/** Close enough for the full rate: same area (when known), same floor, within NEAR_M (NEAR_OUT_M if they already were). */
export function isNear(a: Where, b: Where, was = false): boolean {
  if (a.area && b.area && a.area !== b.area) return false;
  if (Math.abs((Number(a.y) || 0) - (Number(b.y) || 0)) > 4) return false;
  return Math.hypot(a.x - b.x, a.z - b.z) < (was ? NEAR_OUT_M : NEAR_M);
}

/** Which friends are near me now (ids), given who was. */
export function nearFriends(me: Where, friends: readonly (Where & { id: string })[], was: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const f of friends) if (isNear(me, f, was.has(f.id))) out.add(f.id);
  return out;
}

/**
 * How often to publish my state and whether with the hand detail: the full
 * rate (`fast`: hands tracked or talking) when any friend is near or I'm the
 * show; otherwise ~3 Hz, coarse.
 */
export function sendPlan(nearCount: number, friends: number, show: boolean, fast: boolean): { interval: number; coarse: boolean } {
  if (show || nearCount > 0 || friends === 0) {
    // A little slower with a crowd round you (more to draw and decode on every machine).
    const crowd = nearCount >= 5 ? 1.5 : nearCount >= 3 ? 1.35 : nearCount === 2 ? 1.15 : 1;
    return { interval: (fast ? 0.05 : 0.1) * crowd, coarse: false };
  }
  return { interval: FAR_INTERVAL, coarse: true };
}

// ---------------------------------------------------------------------------
// The WebRTC host's relay
// ---------------------------------------------------------------------------

export interface Relayed {
  /** Whose packet it is. */
  f: string;
  /** Their latest packet (null: they left). */
  w: Wire | null;
}

const topEvent = (w: Wire) => {
  let n = 0;
  for (const e of w.e ?? []) if (Number.isFinite(e?.n) && e.n > n) n = e.n;
  return n;
};

/**
 * The host's hub for the WebRTC star. Every packet in (a guest's, or the
 * host's own) replaces that player's pending one for each other guest; each
 * tick, every guest gets one batch with whatever is due: a near friend's
 * latest every tick, a far friend's (coarse) about 3 times a second, anything
 * with new events at once, and departures. Older states that were never sent
 * are simply superseded (events ride along in every packet until acked, so
 * none are lost).
 */
export class RelayHub {
  /** Guests the hub sends to. */
  readonly guests = new Set<string>();
  /** Everyone's latest state (for distances). */
  private latest = new Map<string, Wire>();
  /** Per guest: per sender, the packet waiting for them. */
  private waiting = new Map<string, Map<string, Wire | null>>();
  private sentAt = new Map<string, number>();
  private sentEv = new Map<string, number>();
  private nearPairs = new Set<string>();
  /** Packets in and out (for tests and the bandwidth estimate). */
  readonly stats = { in: 0, batches: 0, relayed: 0, coarse: 0, held: 0, backedUp: 0 };

  constructor(private farInterval = FAR_INTERVAL) {}

  add(id: string) {
    this.guests.add(id);
    if (!this.waiting.has(id)) this.waiting.set(id, new Map());
    // Everyone already here, for the newcomer.
    for (const [from, w] of this.latest) if (from !== id) this.waiting.get(id)!.set(from, w);
  }

  /** A guest (or the host) left: everyone hears so at the next tick. */
  remove(id: string) {
    this.guests.delete(id);
    this.waiting.delete(id);
    this.latest.delete(id);
    for (const [to, m] of this.waiting) {
      m.set(id, null);
      for (const k of [`${to}|${id}`, `${id}|${to}`]) {
        this.sentAt.delete(k);
        this.sentEv.delete(k);
        this.nearPairs.delete(k);
      }
    }
  }

  inbound(from: string, w: Wire) {
    this.stats.in++;
    this.latest.set(from, w);
    for (const [to, m] of this.waiting) if (to !== from) m.set(from, w);
  }

  private near(to: string, from: string): boolean {
    const a = this.latest.get(to)?.s,
      b = this.latest.get(from)?.s;
    // Not placed yet: generous.
    if (!a || !b) return true;
    const key = `${to}|${from}`;
    const n = isNear({ x: Number(a.x) || 0, y: Number(a.y) || 0, z: Number(a.z) || 0 }, { x: Number(b.x) || 0, y: Number(b.y) || 0, z: Number(b.z) || 0 }, this.nearPairs.has(key));
    if (n) this.nearPairs.add(key);
    else this.nearPairs.delete(key);
    return n;
  }

  /** One coarse copy of each packet, shared by every far guest it goes to. */
  private coarse = new WeakMap<Wire, Wire>();

  /**
   * What each guest gets this tick (guests with nothing due are left out).
   * `ready(to)` false: that guest's channel is backed up (scale.ts BACKLOG_MAX);
   * what's waiting for them stays, superseded by anything newer, until it drains.
   */
  tick(now: number, ready?: (to: string) => boolean): Map<string, Relayed[]> {
    const out = new Map<string, Relayed[]>();
    for (const [to, m] of this.waiting) {
      if (!m.size) continue;
      if (ready && !ready(to)) {
        this.stats.backedUp++;
        continue;
      }
      const batch: Relayed[] = [];
      for (const [from, w] of m) {
        if (w === null) {
          batch.push({ f: from, w: null });
          m.delete(from);
          continue;
        }
        const key = `${to}|${from}`;
        const near = this.near(to, from);
        const show = isShow(w.s);
        const top = topEvent(w);
        const newEvents = top > (this.sentEv.get(key) ?? 0);
        const due = near || show || newEvents || now - (this.sentAt.get(key) ?? -Infinity) >= this.farInterval - 1e-6;
        if (!due) {
          this.stats.held++;
          continue;
        }
        const full = near || show;
        let c = full ? w : this.coarse.get(w);
        if (!c) this.coarse.set(w, (c = { s: coarseState(w.s), e: w.e }));
        batch.push({ f: from, w: c });
        if (!full) this.stats.coarse++;
        this.sentAt.set(key, now);
        this.sentEv.set(key, Math.max(top, this.sentEv.get(key) ?? 0));
        m.delete(from);
      }
      if (batch.length) {
        out.set(to, batch);
        this.stats.batches++;
        this.stats.relayed += batch.length;
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Smooth avatars at any update rate
// ---------------------------------------------------------------------------

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
}

/**
 * A friend's position played back a beat behind (about one update gap), between
 * the two states either side: at 10 Hz that's 0.1 s late and smooth, at 3 Hz a
 * third of a second late and still a steady walk, never a hop or an overshoot.
 * A jump of more than 6 m (they went to a friend, took the lift) snaps.
 */
export class Glide {
  private q: Sample[] = [];
  /** Typical time between updates (s), learned as they come. */
  gap = 0.1;
  /** Horizontal speed at the last `at` (m/s), for the walk cycle. */
  speed = 0;
  /** The playhead never goes back (a longer delay just holds it a moment). */
  private head = -Infinity;

  push(t: number, x: number, y: number, z: number) {
    const last = this.q[this.q.length - 1];
    if (last) {
      const dt = t - last.t;
      if (Math.hypot(x - last.x, z - last.z) > 6) {
        this.q.length = 0;
        this.head = -Infinity;
      }
      else if (dt < 0.004) {
        // Two in the same frame: the newer wins.
        last.x = x;
        last.y = y;
        last.z = z;
        return;
      } else {
        // Learn the gap quickly when updates slow down (never run out of path), slowly when they speed up.
        const g = Math.min(1, Math.max(0.03, dt));
        this.gap += (g - this.gap) * (g > this.gap ? 0.6 : 0.15);
      }
    }
    this.q.push({ t, x, y, z });
    if (this.q.length > 8) this.q.shift();
  }

  /** How far behind playback runs (s). */
  get delay() {
    return Math.min(0.5, this.gap * 1.2);
  }

  /** Where they are at time `now` (shown a beat behind). Null before the first update. */
  at(now: number): { x: number; y: number; z: number } | null {
    const q = this.q;
    if (!q.length) return null;
    const rt = Math.max(this.head, now - this.delay);
    this.head = rt;
    // Drop what's fully behind us (keep one before the playhead).
    while (q.length > 2 && q[1].t <= rt) q.shift();
    const a = q[0];
    if (rt <= a.t || q.length === 1) {
      this.speed = 0;
      return { x: a.x, y: a.y, z: a.z };
    }
    const b = q[1];
    if (rt >= b.t) {
      // Ran out of updates (late packets): hold the last.
      this.speed = 0;
      return { x: b.x, y: b.y, z: b.z };
    }
    const k = (rt - a.t) / (b.t - a.t);
    this.speed = Math.hypot(b.x - a.x, b.z - a.z) / (b.t - a.t);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
  }
}

// ---------------------------------------------------------------------------
// Voice: who to keep a call with
// ---------------------------------------------------------------------------

export interface VoiceCandidate extends Where {
  id: string;
  /** Their voice chat is on. */
  on: boolean;
  /** On the stage mic (heard through the PA, from anywhere). */
  mic?: boolean;
}

/**
 * The friends to keep live voice calls with: whoever's on the stage mic, then
 * the nearest `cap` within hearing (same area, under `range` m; a call already
 * going lasts to `keep` m and wins ties against a newcomer). On the stage mic
 * yourself, everyone with voice on (the whole room hears you on the PA).
 */
export function pickVoicePeers(me: Where, friends: readonly VoiceCandidate[], prev: ReadonlySet<string>, opts: { range?: number; keep?: number; cap?: number; onMic?: boolean } = {}): Set<string> {
  const range = opts.range ?? VOICE_RANGE,
    keep = opts.keep ?? VOICE_KEEP,
    cap = opts.cap ?? VOICE_CAP;
  const out = new Set<string>();
  const ranked: { id: string; d: number }[] = [];
  for (const f of friends) {
    if (!f.on) continue;
    if (opts.onMic || f.mic) {
      out.add(f.id);
      continue;
    }
    if (me.area && f.area && me.area !== f.area) continue;
    if (Math.abs((Number(me.y) || 0) - (Number(f.y) || 0)) > 4) continue;
    const d = Math.hypot(f.x - me.x, f.z - me.z);
    const was = prev.has(f.id);
    if (d >= (was ? keep : range)) continue;
    // A call already live gets a couple of metres' grace in the ranking (no swapping back and forth).
    ranked.push({ id: f.id, d: was ? d - 2 : d });
  }
  ranked.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
  for (const r of ranked.slice(0, cap)) out.add(r.id);
  return out;
}

/**
 * Opus for voice: mono, ~24 kbps, with in-band FEC (a lost packet is patched
 * from the next). Applied to the SDP we send, so it tells the other side how
 * to encode what it sends us.
 */
export function opusVoiceSdp(sdp: string, kbps = 24): string {
  const m = /a=rtpmap:(\d+) opus\/48000[^\r\n]*/i.exec(sdp);
  if (!m) return sdp;
  const pt = m[1];
  const want: Record<string, string> = { maxaveragebitrate: String(kbps * 1000), stereo: '0', 'sprop-stereo': '0', useinbandfec: '1' };
  const line = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  const merge = (params: string) => {
    const kv = new Map<string, string>();
    for (const p of params.split(';')) {
      const [k, v] = p.split('=');
      if (k?.trim()) kv.set(k.trim(), (v ?? '').trim());
    }
    for (const [k, v] of Object.entries(want)) kv.set(k, v);
    return [...kv].map(([k, v]) => `${k}=${v}`).join(';');
  };
  if (line.test(sdp)) return sdp.replace(line, (_all, params: string) => `a=fmtp:${pt} ${merge(params)}`);
  // No fmtp line for opus yet: add one after its rtpmap.
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const at = m.index + m[0].length;
  return `${sdp.slice(0, at)}${eol}a=fmtp:${pt} ${merge('')}${sdp.slice(at)}`;
}
