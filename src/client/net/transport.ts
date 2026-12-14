import { Peer } from 'peerjs';
import { MAX_PLAYERS } from './party';
import { Star, type PeerFactory, type PeerLike } from './star';

/**
 * Room networking for up to eight players (host + seven). One small
 * interface, three ways to carry it:
 *
 *  - `room`:   the claude.ai artifact viewer's live room capability (when the
 *              game is opened from its claude.ai link). Everything travels in
 *              each player's presence object, which every signed-in viewer
 *              may set, so a friend the artifact is shared with can play.
 *  - `webrtc`: PeerJS over WebRTC, using PeerJS's free public broker only to
 *              introduce the browsers (any normal web deploy). Guests connect
 *              to the host, which relays the others' packets to each guest:
 *              one batch per guest per tick (scale.ts RelayHub), far
 *              friends' states thinned to ~3 Hz without hand detail.
 *  - `local`:  BroadcastChannel between tabs of one browser (testing).
 *
 * Messages are small JSON. Each player publishes a STATE (where they are,
 * what they're doing) about ten times a second, plus EVENTS (chat, a spin,
 * a roll). Events carry a per-sender sequence number and ride along with
 * every state until each friend acknowledges them (see `Outbox` in party.ts),
 * so none are lost when presence updates are coalesced.
 *
 * Near friends get each other's state at the full rate, far ones about 3 Hz
 * (session.ts sendPlan; the WebRTC relay per pair). A ninth player is turned
 * away with ROOM_FULL.
 */

export const ROOM_FULL = `That room is full (${MAX_PLAYERS} players max)`;

export interface PlayerState {
  name: string;
  host: boolean;
  look: number;
  x: number;
  z: number;
  /** Feet height (0 on the casino floor; lower in the pool, higher mid-jump). */
  y?: number;
  /** Body facing (person convention: atan2(dx, dz) of the walking direction). */
  yaw: number;
  pitch: number;
  moving: number;
  /** Viewpoint id when sitting/playing at a game. */
  seat: string | null;
  /** Sitting on a stool you walked onto: the seat's height (x, z are the stool's centre). */
  st?: number;
  /** Lying on a bed (bed.ts): [feet heading, mattress top]; x, z are your hips (and `seat` is 'bed'). */
  ly?: [number, number];
  /** The station they're engaged at (station.ts: a table, bar, counter, the decks, a stool), if any: "who is at the table". */
  at?: string;
  chips: number;
  /** Voice chat switched on. */
  v?: boolean;
  /** Head height above the floor (VR), metres. */
  hh?: number;
  /** Real hand positions in VR (world, metres), when tracked. */
  lh?: number[] | null;
  rh?: number[] | null;
  /** Swimming (1) or not. */
  sw?: number;
  /** Crouching on the button: how far their eyes came down (m). */
  cr?: number;
  /** Mouth openness 0..9 (from the mic). */
  mo?: number;
  /** Grip squeeze per hand 0..1 (a fist when high). */
  lg?: number;
  rg?: number;
  /** Wrist pose per hand (world): x, y, z, qx, qy, qz, qw. Drives their real-looking hands. */
  lw?: number[] | null;
  rw?: number[] | null;
  /** The drink in your hand: [kind index, level 0-10, 0 = left hand / 1 = right, 1 pouring / 2 drinking, mix]. */
  dh?: number[] | null;
  /** A few drinks in (drunk.ts): how much your avatar sways, 0-9. */
  bz?: number;
  /** Being sick (1: hunched over) or on a breather after (2). */
  sk?: number;
  /** Luck from drinks (drunk.ts, rules/luck.ts): +0-50 (%); read with luckFromWire, never past the cap. */
  lk?: number;
  /** What they wear: [eyes kind, colour, head kind, colour] (loose kinds; -1 for nothing). */
  wa?: number[] | null;
  /** The loose object in their hand: [kind, colour, hand]. */
  lo?: number[] | null;
  /** Their crew (net/crewsync.ts): x, z, yaw (×100) per buddy. */
  cw?: number[] | null;
  /** Your roller bag (luggage.ts, bagsim.ts packBag): [x, z, y, yaw, tilt] × 100 and 0 pulled / 1 standing / 2 up in your room. */
  bg?: number[] | null;
  /** Chips carried off a table rail (VR): [amount, hand 0 left / 1 right]. */
  hc?: number[];
  /** The photo camera in your hand: [camera index, 0 = left / 1 = right hand, then its pose
   *  (x, y, z, qx, qy, qz, qw) relative to that wrist (last = 1) or in the world (last = 0)]. */
  pc?: number[] | null;
  /** Per-finger curls per hand, 5 digits [thumb,index,middle,ring,pinky] 0-9. */
  lf?: string;
  rf?: string;
  /** Chips won (+) or lost (−) tonight. */
  nt?: number;
  /** Seconds since your opening ended (cutscene/: you're at the curb, playing); −1 while it's still running. A friend joining a room where someone's past this goes straight to the curb. */
  pt?: number;
  /** On the pool stage's mic: friends hear their voice through the PA (party/stagemic.ts), not from their avatar. */
  onMic?: boolean;
  /** Dancing: move × 10 + how much (1-9); move 0 = legs only (a VR player's real hands do the arms). */
  /** The pool party's running order: [her first set's start (ms), when the plan was made (ms), its tag] (party/schedule.ts). */
  pz?: number[];
  /** At the pool's decks: [crossfader, vol A, vol B (×1000), offsets A, B (ms), platter rates (×100), holds, then when each control was last touched] (party/deckshare.ts). */
  dk?: number[];
  /** The platters you're running at the decks, sampled per frame for friends' scratch audio (party/deckshare.ts packStream). */
  dp?: number[];
  /** The room's clock (party/roomclock.ts): your wall clock (ms) while sampling; the host's echoes of guests' times. */
  wc?: number;
  ce?: Record<string, [number, number]>;
  dn?: number;
  /** At the DJ booth: your crowd control (party/deckwire.ts packDj: the gesture, energy, sway...). */
  dj?: number[];
  /** At one of the band's instruments on the pool stage (party/bandplay.ts): [instrument 1 keys / 2 drums / 3 guitar, claim generation]. */
  bi?: number[];
  /** Fights you're driving (fight/fights.ts): per guest, [index, x, z, yaw, phase, hp, max hp, fist, head] (×100 for x/z/yaw). */
  fx?: number[] | null;
  /** Your health while in a fight (0-100). */
  fh?: number | null;
  /** Your health exactly, while in a fight or a match: [rev (newest wins), hp 0-100, knocked out 0/1]. */
  fhp?: [number, number, number] | null;
  /** Fight mode: the match you're running (fight/rounds.ts MatchSnap). */
  fm?: unknown;
  /** Acks: for each friend (their id), the last event number handled from them. */
  a?: Record<string, number>;
  /** Host only: the colour slot of each guest (by id); the host is slot 0. */
  sl?: Record<string, number>;
}

export interface NetEvent {
  n: number;
  k: string;
  d?: unknown;
}

export interface Wire {
  s: PlayerState;
  e: NetEvent[];
}

export interface Transport {
  readonly kind: 'room' | 'webrtc' | 'local';
  readonly code: string;
  /** My id as the other players see it (keys their acks and the host's slot table). */
  readonly self: string;
  /** Publish my latest wire packet (state + recent events). */
  publish(w: Wire): void;
  /** A remote player's packet arrived (or `null`: they left). */
  onRemote(fn: (id: string, w: Wire | null) => void): void;
  leave(): void;
  /**
   * WebRTC (the star): the room's host changed hands (the host dropped out
   * and another took over, maybe you; or you were a host and joined another).
   * The transport elects; the session follows. Mesh transports leave it out
   * (the session elects, see `promote`).
   */
  onHost?(fn: (e: HostChange) => void): void;
  /** Mesh transports: the room elected you host (answer the door as the host). */
  promote?(): void;
}

/** The room's host changed: `host` hosts now (maybe you), `was` did (null: nobody). */
export interface HostChange {
  host: string;
  was: string | null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A fresh room code like "7K2F" (shown as LAGO-7K2F). */
export function newCode(): string {
  const a = new Uint32Array(4);
  crypto.getRandomValues(a);
  return [...a].map((v) => ALPHABET[v % ALPHABET.length]).join('');
}

/** Accepts "lago-7k2f", "7K2F", "LAGO 7K2F" … → "7K2F", or null. */
export function normalizeCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^LAGO/, '');
  if (s.length !== 4 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s;
}

// ---------------------------------------------------------------------------
// claude.ai room capability
// ---------------------------------------------------------------------------

interface RoomPeer {
  peer: string;
  isMe: boolean;
  presence: Readonly<Record<string, unknown>>;
}
interface NamedRoom {
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): readonly RoomPeer[];
  onPeers(fn: (c: { peers: readonly RoomPeer[]; left: readonly RoomPeer[] }) => void, onError?: (e: { code: string }) => void): () => void;
  leave(): Promise<void>;
}
interface RoomCap {
  join(name: string): Promise<NamedRoom>;
}

/** Resolves the room capability when this page runs inside the claude.ai viewer. */
export async function roomCapability(): Promise<RoomCap | null> {
  const c = (window as unknown as { claude?: { use(n: string): Promise<unknown> } }).claude;
  if (!c?.use) return null;
  try {
    return (await c.use('room')) as RoomCap | null;
  } catch {
    return null;
  }
}

async function roomTransport(cap: RoomCap, code: string, host: boolean): Promise<Transport> {
  const room = await cap.join(`lago-${code.toLowerCase()}`);
  // Give the room a moment to list who's already in it, then count heads.
  if (!host && room.peers().filter((p) => !p.isMe).length === 0) await new Promise((r) => setTimeout(r, 500));
  if (room.peers().filter((p) => !p.isMe).length >= MAX_PLAYERS) {
    void room.leave();
    throw new Error(ROOM_FULL);
  }
  const self = room.peers().find((p) => p.isMe)?.peer ?? `me-${Math.random().toString(36).slice(2)}`;
  let handler: ((id: string, w: Wire | null) => void) | null = null;
  let pending: Wire | null = null;
  let sending = false;
  const flush = async () => {
    if (sending || !pending) return;
    sending = true;
    const w = pending;
    pending = null;
    try {
      await room.presence({ w: w as unknown as Record<string, unknown> });
    } catch {
      /* dropped; the next state replaces it */
    }
    sending = false;
    if (pending) void flush();
  };
  const seen = new Map<string, unknown>();
  const deliver = (peers: readonly RoomPeer[]) => {
    for (const p of peers) {
      if (p.isMe) continue;
      const w = p.presence.w as Wire | undefined;
      if (w && seen.get(p.peer) !== w) {
        seen.set(p.peer, w);
        handler?.(p.peer, w);
      }
    }
  };
  room.onPeers((c) => {
    deliver(c.peers);
    for (const p of c.left) {
      seen.delete(p.peer);
      handler?.(p.peer, null);
    }
  });
  return {
    kind: 'room',
    code,
    self,
    publish(w) {
      pending = w;
      void flush();
    },
    onRemote(fn) {
      handler = fn;
      deliver(room.peers());
    },
    leave() {
      void room.leave();
    },
  };
}

// ---------------------------------------------------------------------------
// WebRTC via PeerJS
// ---------------------------------------------------------------------------

/**
 * Testing only: `?peerhost=localhost&peerport=9000` points PeerJS at a local
 * PeerServer (a machine with no internet). Without them, PeerJS's own public
 * broker, as always.
 */
export function peerOptions(search = globalThis.location?.search ?? ''): Record<string, unknown> {
  const q = new URLSearchParams(search);
  const host = q.get('peerhost');
  if (!host) return {};
  return { host, port: Number(q.get('peerport')) || 9000, path: q.get('peerpath') ?? '/', secure: q.get('peersecure') === '1', config: { iceServers: [] } };
}

/** The WebRTC star (net/star.ts), on PeerJS. */
async function webrtcTransport(code: string, host: boolean): Promise<Transport> {
  // (PeerJS is bundled in, not loaded on demand: a page left open across an update would ask the
  // server for the old build's chunk, which is gone, and fail with "Failed to fetch".)
  const opts = peerOptions();
  const make: PeerFactory = (id) => (id ? new Peer(id, opts) : new Peer(opts)) as unknown as PeerLike;
  const star = await Star.open(code, host, make);
  // A guest closing the tab says goodbye (everyone's told at once, not after the grace).
  globalThis.addEventListener?.('pagehide', () => star.leave());
  return star;
}

// ---------------------------------------------------------------------------
// Same-browser tabs (testing)
// ---------------------------------------------------------------------------

interface LocalMsg {
  from: string;
  w?: Wire | null;
  /** Door: "who's in?" and the answers. */
  hello?: boolean;
  here?: boolean;
  to?: string;
  host?: boolean;
}

/**
 * Same-browser tabs over a BroadcastChannel (testing). Everyone hears
 * everyone; on the way in a tab asks who's there, so a ninth is turned away
 * and a code nobody is hosting says so.
 */
export async function localTransport(code: string, hostAtFirst: boolean, wait = 350): Promise<Transport> {
  let host = hostAtFirst;
  const me = Math.random().toString(36).slice(2);
  const ch = new BroadcastChannel(`palazzo-lago-${code}`);
  let handler: ((id: string, w: Wire | null) => void) | null = null;
  let inside = false;
  const present = new Map<string, boolean>();
  ch.onmessage = (m) => {
    const msg = m.data as LocalMsg;
    if (!msg || msg.from === me) return;
    if (msg.hello) {
      if (inside) ch.postMessage({ from: me, here: true, to: msg.from, host } satisfies LocalMsg);
      return;
    }
    if (msg.here) {
      if (msg.to === me) present.set(msg.from, !!msg.host);
      return;
    }
    if (inside && msg.w !== undefined) handler?.(msg.from, msg.w);
  };
  ch.postMessage({ from: me, hello: true } satisfies LocalMsg);
  await new Promise((r) => setTimeout(r, wait));
  if (present.size >= MAX_PLAYERS) {
    ch.close();
    throw new Error(ROOM_FULL);
  }
  if (!host && ![...present.values()].some(Boolean)) {
    ch.close();
    throw new Error('No game with that code');
  }
  inside = true;
  const bye = () => {
    try {
      ch.postMessage({ from: me, w: null } satisfies LocalMsg);
    } catch {
      /* closed */
    }
  };
  globalThis.addEventListener?.('pagehide', bye);
  return {
    kind: 'local',
    code,
    self: me,
    publish(w) {
      if (inside) ch.postMessage({ from: me, w } satisfies LocalMsg);
    },
    onRemote(fn) {
      handler = fn;
    },
    promote() {
      host = true;
    },
    leave() {
      bye();
      inside = false;
      ch.close();
    },
  };
}

/**
 * Connect to a room: the claude.ai room when available, else WebRTC.
 * `?net=local` forces same-browser tabs (for testing).
 */
export async function connect(code: string, host: boolean): Promise<Transport> {
  const force = new URLSearchParams(location.search).get('net');
  // ?netwait=ms: how long a local tab listens for the room (slow test machines need longer).
  if (force === 'local') return localTransport(code, host, Number(new URLSearchParams(location.search).get('netwait')) || 350);
  if (force !== 'webrtc') {
    const cap = await roomCapability();
    if (cap) return roomTransport(cap, code, host);
  }
  return webrtcTransport(code, host);
}
