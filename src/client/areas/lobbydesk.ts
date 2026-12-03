import * as THREE from 'three';
import type { Interaction } from '../interaction';
import type { Crowd, Look, Person } from '../people';
import { NOD_T, randomLook, staffLook, swingForward } from '../people';
import type { Player } from '../player';
import { elVoice, SPEAKERS } from '../cast';
import { beatLines, DESK_LINES, pickRecorded, STATION_SPEAKER, type DeskBeat } from '../frontdesklines';
import { moodBand } from '../mood';
import { theKeyCard, wantsCheckIn } from '../keycard';
import { classify } from '../intents';
import { mouthOf, voices } from '../voices';
import { handTo } from '../gestures';
import { SERIF } from '../panel';
import type { World } from '../world';
import { Batch, M, type Mats } from './kit';
import type { SignAtlas } from './promenade';
import { ENT_LOBBY, onEntrance } from './entranceplan';
import type { LandingId } from './liftlogic';
import { boxGap, Presence } from '../presence';
import {
  BACK_COUNTER,
  CLERK_Z,
  clerkAct,
  DESK,
  DESK_WALL_Z,
  guest,
  LINES,
  poolSize,
  ROPES,
  SERVE_Z,
  SIGNS,
  stanchions,
  STATIONS,
  guestPose,
  type Guest,
  type GuestPose,
  type LineId,
  type LineSpec,
} from './lobbyplan';
import { alongPath, chase, CLEAR, IN_LANE, keepClear, playerAtFront, playersInLine, pointAlong, queueYield, stepRound, turnGoing, walkRound } from './lobbyqueue';

/**
 * A player's turn at the desk: they were at the front of the line when its
 * next guest was called, so that guest (and anyone called after them from
 * behind) waits in line until the turn's over (lobbyqueue.ts turnGoing): the
 * player's been up to the desk and walked away, or wandered off.
 */
interface Turn {
  /** Where the player is (followed frame to frame: friends are only positions). */
  x: number;
  z: number;
  /** It's you (on this machine). */
  local: boolean;
  /** When it began (desk time, s). */
  since: number;
  /** They've been up to the desk since. */
  reached: boolean;
}

/**
 * A check-in at the counter, in beats (not all in one breath): the clerk steps
 * up facing the guest and says hello, "let me check on your room" (or, asked
 * for it, "let me pull up your reservation": `talk`); looks down at their
 * terminal and types a moment (`type`); looks up, "it's ready, here's your key
 * card" (`ready`), and only then takes the card off the desk top, holds it out
 * over the counter, and it goes to them (your VR hand, or your pocket:
 * CardReceiver). Yours gives you the key when it lands; a friend's is only
 * what you see (they get theirs on their own machine, where it's their
 * handover).
 */
interface Handover {
  /** The station (its clerk). */
  i: number;
  /** Where the check-in's at: the clerk's first line, at the terminal, "it's ready" (and the card). */
  stage: 'talk' | 'type' | 'ready';
  /** When it began, and when the stage after this one begins (desk time, s). */
  since: number;
  next: number;
  /** When the typing began (desk time, s), and the last key tapped. */
  typeAt: number;
  tap: number;
  /** You asked for it: the clerk's acknowledged that (once). */
  acked: boolean;
  /** When the card leaves the desk top (desk time, s; Infinity: not yet, the clerk's still talking or typing). */
  t0: number;
  /** It's yours (on this machine). */
  local: boolean;
  /** Where they stand (followed: you, or the friend nearest where they were). */
  x: number;
  z: number;
  /** The card itself. */
  card: THREE.Mesh;
  /** Where it left the clerk's hand (null: still in it). */
  from: THREE.Vector3 | null;
  /** Where it's going (your hand, in front of you; followed each frame). */
  to: THREE.Vector3;
  landed: boolean;
}

/** Where your key card goes when the clerk hands it over (main.ts): your nearest free VR hand, else into your pocket. */
export interface CardReceiver {
  /** Where to send it now (world), coming from `from`: writes `out`. */
  target(from: THREE.Vector3, out: THREE.Vector3): void;
  /** It's arrived: true if a hand has it now (the card's the hand's to keep), false to pocket it (the desk puts it away). */
  take(card: THREE.Object3D): boolean;
}

/**
 * Handing over a key card, s from the card's pickup (after "it's ready, here's your key card"): their hand
 * reaches the card on the desk top (`pick`), holds it out over the counter (`out`: it leaves their hand),
 * it's in your hand (`land`: about a second's unhurried pass), and they're done (`done`).
 */
export const HANDOVER = { pick: 0.5, out: 1.2, land: 2.2, done: 3.2 };
/**
 * The check-in's beats (s): a breath after the clerk's first line (`gap`), at the terminal typing (`type`),
 * and the card's pickup starting `lead` s before "it's ready, here's your key card" ends (so the card leaves
 * their hand just after the line's over). `est`: a line's length when it isn't said aloud (a friend's).
 */
export const CHECKIN = { gap: 0.35, type: 2.2, lead: HANDOVER.out - 0.15, est: 2.2 };
/** Standing at the counter this long (s), the clerk notices you (and, on your turn, hands you your key card). */
export const NOTICE_SECS = 0.25;

/**
 * The clerks' hello when you walk up (presence.ts): within `enter` m of the counter (the front of the
 * line is 1.6 m out), left once you've been more than enter + 1.5 m out for a while; hello again
 * after `regreet` s away.
 */
export const DESK_GREET = { enter: 2.4, regreet: 50 };

/** How far a point on the floor is from the front desk's counter (m). */
export function deskGap(x: number, z: number): number {
  return boxGap(x, z, (DESK.x0 + DESK.x1) / 2, (DESK.z0 + DESK.z1) / 2, (DESK.x1 - DESK.x0) / 2, (DESK.z1 - DESK.z0) / 2);
}
/** The clerk steps along the counter up to this far from their station (m), to stand facing you. */
export const SIDESTEP = 1.1;
/** Where a clerk stands serving at the counter (just behind it), and how fast they step there (m/s). */
const COUNTER_STAND = DESK.z0 - 0.3;
const CLERK_STEP = 1.3;
/** Each station's keyboard on the desk top, in front of its monitor (x from the station's). */
const KEYS = { x: (sx: number) => sx - 0.2, z: DESK.z0 + 0.1, w: 0.34, d: 0.11 };
/** Walking further than this from the counter (m) while the card's still in the clerk's hand calls it off. */
const HANDOVER_LEAVE = 2.5;

/** Guests keep this far in front of the desk's counter when stepping round a player (m). */
const COUNTER_Z = DESK.z1 + 0.3;

/** Where a guest's person is shown (the schedule's place, or making room for a player: lobbyqueue.ts). */
interface Shown {
  x: number;
  z: number;
  yaw: number;
  moving: number;
  /** Along the line (m from its head), or NaN when not in it. */
  s: number;
  /** When they last acknowledged a player in their way (crowd time). */
  ack: number;
  /** What the schedule has them doing (debugging). */
  phase: string;
}


/**
 * The Lobby's front desk, built and run (the plan and the schedule are in
 * lobbyplan.ts): the long marble-topped reception desk with its gilt trim,
 * monitors, key-card encoders and bells, the walnut wall behind it with the
 * hotel's name, the check-in queue's stanchions and velvet ropes, the
 * Diamond lane; four clerks in navy blazers; the guests walking in from the
 * doors with their bags, shuffling up the line, being served (the clerk
 * types, slides the key card across, the bell dings) and heading for the
 * lifts.
 *
 * Cheap: the desk, the ropes and the posts go into the entrance's one static
 * batch (its existing materials: no new draws but the monitors' screens),
 * the bags into the entrance's instanced bags, the key cards into one small
 * instanced mesh shown only while one's crossing the desk. The people are
 * the crowd's (its LOD and culling), a handful, reused round a pool.
 */

/** Colliders: the desk (waist-high: you can walk right up and lean on it), the posts and ropes. */
export function registerLobbyDesk(world: World) {
  world.addBox((DESK.x0 + DESK.x1) / 2, (DESK.z0 + DESK.z1) / 2, DESK.x1 - DESK.x0, DESK.z1 - DESK.z0, 0, 'counter');
  for (const [x, z] of stanchions()) world.addCircle(x, z, 0.13, 'stanchion');
  for (const [x0, z0, x1, z1] of ROPES) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    world.addBox((x0 + x1) / 2, (z0 + z1) / 2, len, 0.06, -Math.atan2(z1 - z0, x1 - x0), 'rope');
  }
  for (const s of [SIGNS.checkin, SIGNS.vip]) world.addCircle(s.x, s.z, 0.14, 'sign');
}

/** The static desk, wall, ropes and signs, into the entrance's batch and sign atlas. */
export function buildLobbyDesk(b: Batch, signs: SignAtlas, m: Mats, rope: THREE.Material, dark: THREE.Material) {
  const D = DESK;
  const cx = (D.x0 + D.x1) / 2,
    w = D.x1 - D.x0,
    d = D.z1 - D.z0;
  const cz = (D.z0 + D.z1) / 2;
  // The desk: a walnut body, dark marble panels between gilt pilasters, a cream marble top with a gilt edge.
  b.box(m.walnut, cx, (D.h - 0.05) / 2, cz, w, D.h - 0.05, d);
  b.box(m.marble, cx, D.h - 0.025, cz + 0.03, w + 0.12, 0.05, d + 0.14);
  b.box(m.gold, cx, D.h - 0.06, D.z1 + 0.1, w + 0.12, 0.025, 0.012);
  b.box(m.gold, cx, 0.06, D.z1 + 0.012, w, 0.12, 0.03);
  const posts: number[] = [D.x0 + 0.08, D.x1 - 0.08];
  for (let i = 0; i < STATIONS.length - 1; i++) posts.push((STATIONS[i].x + STATIONS[i + 1].x) / 2);
  for (const x of posts) b.box(m.gold, x, D.h / 2, D.z1 + 0.02, 0.09, D.h - 0.2, 0.04);
  for (const s of STATIONS) {
    // A panel of dark marble on the front, the station's bell and its monitor and card encoder.
    b.box(m.darkMarble, s.x, 0.6, D.z1 + 0.01, 2.2, 0.72, 0.02);
    b.add(new THREE.SphereGeometry(0.045, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.gold, M(s.x + 0.55, D.h, D.z1 - 0.12));
    b.add(new THREE.CylinderGeometry(0.05, 0.055, 0.012, 14), dark, M(s.x + 0.55, D.h + 0.006, D.z1 - 0.12));
    // Monitor (its back to you, its screen to the clerk), on a stand.
    b.box(dark, s.x - 0.2, D.h + 0.2, cz - 0.1, 0.5, 0.32, 0.03);
    b.box(dark, s.x - 0.2, D.h + 0.05, cz - 0.06, 0.05, 0.1, 0.05);
    b.box(m.glow(0x9cc6f0, 0.75), s.x - 0.2, D.h + 0.2, cz - 0.118, 0.46, 0.28, 0.005);
    // The keyboard, where the clerk looks up your room.
    b.box(dark, KEYS.x(s.x), D.h + 0.008, KEYS.z, KEYS.w, 0.016, KEYS.d);
    // The key-card encoder and a little card tray.
    b.box(dark, s.x + 0.22, D.h + 0.03, cz - 0.15, 0.12, 0.06, 0.16);
    b.box(m.gold, s.x + 0.22, D.h + 0.062, cz - 0.15, 0.08, 0.004, 0.05);
  }
  // Brochure stands at the desk's ends (signs: the brochures' covers).
  for (const [x, ry] of [
    [D.x0 + 0.45, 0.25],
    [D.x1 - 0.45, -0.25],
  ] as const) {
    b.box(m.gold, x, D.h + 0.13, D.z1 - 0.15, 0.36, 0.26, 0.012, ry);
    signs.add(0.34, 0.24, 300, 212, M(x + Math.sin(ry) * 0.012, D.h + 0.13, D.z1 - 0.15 + Math.cos(ry) * 0.012, ry), (g, w2, h2) => {
      const covers = ['#2a3a5a', '#7a1a26', '#1e4a3a'];
      for (let i = 0; i < 3; i++) {
        const x0 = (i * w2) / 3 + 6;
        g.fillStyle = covers[i];
        g.fillRect(x0, 8, w2 / 3 - 12, h2 - 16);
        g.fillStyle = '#e8c878';
        g.fillRect(x0 + 8, 24, w2 / 3 - 28, 6);
        g.font = `600 18px ${SERIF}`;
        g.textAlign = 'center';
        g.fillText(['SPA', 'DINE', 'SHOWS'][i], x0 + (w2 / 3 - 12) / 2, h2 - 40);
      }
    });
  }
  // The back counter along the wall, and the wall itself: walnut panels, gilt reveals, the name lit up.
  const L = ENT_LOBBY;
  const wcx = (L.x0 + L.x1) / 2,
    ww = L.x1 - L.x0;
  b.box(m.walnut, wcx, BACK_COUNTER.h / 2, BACK_COUNTER.z, D.x1 - D.x0 + 1, BACK_COUNTER.h, BACK_COUNTER.d);
  b.box(m.marble, wcx, BACK_COUNTER.h + 0.02, BACK_COUNTER.z + 0.02, D.x1 - D.x0 + 1.06, 0.04, BACK_COUNTER.d + 0.06);
  // (Marble above a walnut dado: the walnut alone read as a dark hole behind the desk.)
  b.box(m.walnut, wcx, 0.6, DESK_WALL_Z + 0.04, ww, 1.2, 0.06);
  b.add(new THREE.PlaneGeometry(ww, 2.6), m.marbleWall, M(wcx, 2.5, DESK_WALL_Z + 0.075));
  for (let x = L.x0 + 1.5; x < L.x1 - 1; x += 3) b.box(m.gold, x, 1.9, DESK_WALL_Z + 0.09, 0.04, 3.8, 0.02);
  b.box(m.gold, wcx, 1.2, DESK_WALL_Z + 0.09, ww, 0.05, 0.03);
  b.box(m.gold, wcx, 3.82, DESK_WALL_Z + 0.09, ww, 0.06, 0.06);
  // The feature panel behind the name: backlit onyx (a warm glow), framed in gilt.
  b.box(m.gold, wcx, 2.72, DESK_WALL_Z + 0.1, 7.6, 1.5, 0.03);
  b.box(m.glowWarm, wcx, 2.72, DESK_WALL_Z + 0.12, 7.4, 1.32, 0.02);
  signs.add(7.0, 1.1, 1600, 252, M(wcx, 2.72, DESK_WALL_Z + 0.14), (g, w2, h2) => {
    const grd = g.createLinearGradient(0, 0, w2, 0);
    grd.addColorStop(0, '#1a1006');
    grd.addColorStop(0.5, '#2a1a0a');
    grd.addColorStop(1, '#1a1006');
    g.fillStyle = grd;
    g.fillRect(0, 0, w2, h2);
    g.fillStyle = '#f2d68e';
    g.font = `600 132px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('P A L A Z Z O   L A G O', w2 / 2, h2 / 2 - 22);
    g.fillStyle = '#c9a050';
    g.fillRect(w2 / 2 - 360, h2 / 2 + 50, 720, 3);
    g.font = `italic 500 46px ${SERIF}`;
    g.fillText('Front Desk  ·  Check-In  ·  Diamond Members', w2 / 2, h2 / 2 + 92);
  });
  // A dark marble border on the floor in front of the desk.
  b.box(m.darkMarble, cx, 0.007, D.z1 + 0.65, w + 0.6, 0.012, 0.5);
  // The stanchions (gilt posts, weighted bases, ball tops) and their sagging velvet ropes.
  const post = new THREE.CylinderGeometry(0.028, 0.028, 0.92, 8);
  const base = new THREE.CylinderGeometry(0.13, 0.15, 0.04, 14);
  const ball = new THREE.SphereGeometry(0.048, 8, 6);
  for (const [x, z] of stanchions()) {
    b.add(post, m.gold, M(x, 0.48, z));
    b.add(base, m.gold, M(x, 0.02, z));
    b.add(ball, m.gold, M(x, 0.96, z));
  }
  for (const [x0, z0, x1, z1] of ROPES) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.35));
    for (let i = 0; i < n; i++) {
      const ax = x0 + ((x1 - x0) * i) / n,
        az = z0 + ((z1 - z0) * i) / n,
        bx = x0 + ((x1 - x0) * (i + 1)) / n,
        bz = z0 + ((z1 - z0) * (i + 1)) / n;
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(ax, 0.9, az), new THREE.Vector3((ax + bx) / 2, 0.66, (az + bz) / 2), new THREE.Vector3(bx, 0.9, bz));
      b.add(new THREE.TubeGeometry(curve, 8, 0.022, 6, false), rope);
    }
  }
  // The two signs on gilt posts: "Check-In" and "Diamond Members" (both faces).
  for (const s of [SIGNS.checkin, SIGNS.vip]) {
    b.add(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 8), m.gold, M(s.x, 0.65, s.z));
    b.add(new THREE.CylinderGeometry(0.15, 0.17, 0.04, 14), m.gold, M(s.x, 0.02, s.z));
    b.box(m.gold, s.x, 1.5, s.z, 0.66, 0.44, 0.03);
    for (const ry of [0, Math.PI]) {
      signs.add(0.62, 0.4, 372, 240, M(s.x + Math.sin(ry) * 0.017, 1.5, s.z + Math.cos(ry) * 0.017, ry), (g, w2, h2) => {
        g.fillStyle = '#120c06';
        g.fillRect(0, 0, w2, h2);
        g.strokeStyle = '#c9a050';
        g.lineWidth = 5;
        g.strokeRect(8, 8, w2 - 16, h2 - 16);
        g.fillStyle = '#f2d68e';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const vip = s === SIGNS.vip;
        g.font = `600 ${vip ? 50 : 64}px ${SERIF}`;
        if (vip) {
          g.fillText('Diamond', w2 / 2, h2 / 2 - 34);
          g.fillText('Members', w2 / 2, h2 / 2 + 26);
          // A small diamond.
          g.beginPath();
          g.moveTo(w2 / 2, h2 - 46);
          g.lineTo(w2 / 2 + 14, h2 - 32);
          g.lineTo(w2 / 2, h2 - 18);
          g.lineTo(w2 / 2 - 14, h2 - 32);
          g.closePath();
          g.fill();
        } else {
          g.fillText('Check-In', w2 / 2, h2 / 2 - 14);
          g.font = `italic 500 30px ${SERIF}`;
          g.fillStyle = '#d8b868';
          g.fillText('Please wait here', w2 / 2, h2 / 2 + 50);
        }
      });
    }
  }
}

// ---------------------------------------------------------------------------
// The people and what they do
// ---------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);

/** The clerks' uniform: navy blazers, white shirts, a gold tie or scarf. */
function clerkLook(i: number): Look {
  const female = STATION_SPEAKER[i] === 'desk_elena';
  const base = staffLook(female ? 'dealerF' : 'dealer');
  return { ...base, dress: false, kind: female ? 'female_suit' : 'male_suit', main: 0x18213a, second: 0xf4f1ea, bottom: 0x10141f, accent: 0xc9a050, accentSurf: 'silk', height: female ? 1.68 : 1.8 + i * 0.01 };
}

/**
 * The lifts, for the guests going up to their rooms (npclifts.ts on the real
 * cars, wired in main.ts): `ride` hands a guest over at the bank (`car`:
 * which of the Lobby's, ENT_CARS order) and calls `done` once they're gone
 * up; until then they're the ride's, not the schedule's.
 */
export interface DeskLifts {
  ride(p: Person, car: number, dest: LandingId, done: () => void): boolean;
  riding(p: Person): boolean;
  /** In a car (or its doorway): leave them be (they're going up). */
  aboard(p: Person): boolean;
  cancel(p: Person): void;
}

export interface DeskDeps {
  crowd: Crowd;
  /** The lifts the check-in guests take up (none: they wait at the bank until the schedule's done with them). */
  lifts?: () => DeskLifts | null;
  player: Player;
  interaction: Interaction;
  /** Room clock (s). */
  now(): number;
  /** The bell on the desk (a guest's been given their key). */
  ding(at: THREE.Vector3): void;
  /** A short message on screen (your room number). */
  toast?: (text: string) => void;
  /** Your room key (keycard.ts; the visit's own by default): the clerk hands it over when it's your turn. */
  keyCard?: { readonly has: boolean; readonly room: string; give(): void };
  /** Where friends' feet are (people in line too: the guests make room for them). */
  others?: () => { x: number; z: number }[];
  /** Where your and your friends' roller bags are (luggage.ts): a bag in the line holds a place in it like its owner (the guests behind keep back from it) and nobody walks into one. */
  bags?: () => { x: number; z: number }[];
  /** Where the friends who already have a key card are (no card across the counter for them). */
  keyHolders?: () => { x: number; z: number }[];
  /** Where your key card goes when it's handed over (your VR hand; none: in front of you, into your pocket). */
  receiver?: () => CardReceiver | null;
  /** A key clicking on a clerk's keyboard (checking on your room). */
  keys?: (at: THREE.Vector3) => void;
}

export class FrontDesk {
  readonly clerks: Person[] = [];
  /** The guests' pools, by line (person i plays guests whose k ≡ i). */
  readonly pools: Record<'main' | 'vip', Person[]> = { main: [], vip: [] };
  /** The key cards crossing the desk (one draw, hidden when none). */
  readonly cards: THREE.InstancedMesh;
  private cache = new Map<string, Guest>();
  /** Who each pool person is playing right now (null: away). */
  private playing: Record<'main' | 'vip', (Guest | null)[]> = { main: [], vip: [] };
  private lastAct: string[] = STATIONS.map(() => '');
  private handing = STATIONS.map(() => 0);
  private reaching = new Map<Person, number>();
  /**
   * You at the desk (presence.ts): within DESK_GREET.enter of the counter (up at it, or near the front
   * of the line). A clerk greets you once when you walk up, nods if you're back soon, and greets you
   * again only after you've been away a while: zigzagging the line or stepping back isn't leaving.
   */
  readonly presence = new Presence({ enter: DESK_GREET.enter, regreet: DESK_GREET.regreet });
  private greetN = 0;
  /** Key cards crossing the counter now (yours, and friends' as you see them). */
  private handovers: Handover[] = [];
  /** Where each clerk stands now (stepping up to the counter to serve you, and back). */
  private standAt = STATIONS.map((s) => ({ x: s.x, z: CLERK_Z }));
  /** Each clerk's right hand on a point (IK; w 0: not), and their left (typing). */
  private reachTo = STATIONS.map(() => ({ at: new THREE.Vector3(), w: 0 }));
  private reachL = STATIONS.map(() => ({ at: new THREE.Vector3(), w: 0 }));
  /** What a clerk at their terminal looks at (their screen, the keyboard below it: gaze.ts attendTo). */
  private screens = STATIONS.map((s) => ({ pos: new THREE.Vector3(KEYS.x(s.x), DESK.h + 0.1 - 1.6, KEYS.z + 0.15), seated: false, look: { height: 1.8 } }));
  /** How long a friend without a key has stood at each station's counter, and the friends handed one lately. */
  private friendDwell = STATIONS.map(() => 0);
  private friendServed: { x: number; z: number; t: number }[] = [];
  /** When each clerk last handed you your card (they stay at the counter with you a moment). */
  private servedYou = STATIONS.map(() => -1e9);
  /** When a clerk last called you up from the front of the line (checking in needs that: your turn). */
  private calledFor = -1e9;
  private time = 0;
  /** Where each guest's person is shown (making room for players in line, stepping round them). */
  private shown = new Map<Person, Shown>();
  /** Check-in guests handed to the lifts (by guest key), and those already gone up. */
  private lifting = new Map<string, Person>();
  private wentUp = new Set<string>();
  /** Guests called to the desk but waiting behind a player at the front of the line (their station serves the player). */
  private held = new Set<string>();
  private heldStations = new Set<number>();
  /** Each line's player whose turn it is at the desk (null: nobody's). */
  private turns: Record<LineId, Turn | null> = { main: null, vip: null };
  /** When a clerk last called you up from the front of the line. */
  private calledAt = -1e9;
  /** How many guests wait in each line right now (0: walk straight up). */
  private waiting: Record<LineId, number> = { main: 1, vip: 1 };
  /** How long you've stood at the counter, and whether that's been acted on (checked in, or told to wait). */
  private dwell = 0;
  private dwellDone = false;
  private toldWait = -1e9;
  private againAt = -1e9;
  /** What a clerk said last (tests, debugging). */
  lastSaid: { i: number; text: string } | null = null;
  private side = new THREE.Vector3();
  private tmp = new THREE.Object3D();

  constructor(
    private d: DeskDeps,
    private root: THREE.Object3D,
  ) {
    this.cards = new THREE.InstancedMesh(new THREE.BoxGeometry(0.085, 0.004, 0.054), new THREE.MeshStandardMaterial({ color: 0xf2e6c4, metalness: 0.4, roughness: 0.35, emissive: 0x3a2c10, emissiveIntensity: 0.4 }), STATIONS.length + 1);
    this.cards.count = 0;
    this.cards.visible = false;
    this.cards.frustumCulled = false;
    this.cards.raycast = () => {};
    this.cards.name = 'key-cards';
    root.add(this.cards);
    // "Check in" on the desk top (in front of any clerk): a click, a laser, or (hand tracking, where
    // there's no laser) a tap of a fingertip on the counter. Walking up on your turn does it anyway (update).
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(DESK.x1 - DESK.x0, 0.08, DESK.z1 - DESK.z0 + 0.2), PROXY_MAT);
    proxy.position.set((DESK.x0 + DESK.x1) / 2, DESK.h + 0.01, (DESK.z0 + DESK.z1) / 2);
    proxy.name = 'front-desk';
    root.add(proxy);
    d.interaction.register({
      object: proxy,
      pokeable: true,
      label: () => (this.hasKey ? 'Ask the front desk' : 'Check in'),
      enabled: () => this.atDesk(this.d.player.feet()) !== null,
      onSelect: () => this.checkIn(),
    });
    // The clerks themselves: press one (laser, click, tap) to check in, from the counter.
    STATIONS.forEach((st, i) => {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.9, 0.5), PROXY_MAT);
      body.position.set(st.x, DESK.h + 0.45, CLERK_Z);
      body.name = `clerk-${i}`;
      root.add(body);
      d.interaction.register({
        object: body,
        label: () => (this.hasKey ? 'Ask the front desk' : 'Check in'),
        enabled: () => this.atDesk(this.d.player.feet()) !== null,
        onSelect: () => this.checkIn(),
      });
    });
  }

  /** The clerks and the guests (crowd order: the same on every machine). */
  populate() {
    const { crowd } = this.d;
    STATIONS.forEach((s, i) => {
      const p = crowd.add('watch', clerkLook(i), new THREE.Vector3(s.x, 0, CLERK_Z), 0);
      if (!p) return;
      p.speaker = STATION_SPEAKER[i];
      p.homeYaw = 0;
      p.onPose = (q) => {
        this.poseArm(q, this.handing[i]);
        const r = this.reachTo[i];
        if (r.w > 0.001 && q.rig && !q.culled) handTo(q, 'R', r.at, r.w);
        const l = this.reachL[i];
        if (l.w > 0.001 && q.rig && !q.culled) handTo(q, 'L', l.at, l.w);
      };
      this.clerks.push(p);
    });
    for (const l of [LINES.main, LINES.vip]) {
      for (let i = 0; i < poolSize(l); i++) {
        const p = crowd.add('watch', randomLook(), new THREE.Vector3(300, 0, -4000), 0);
        if (!p) break;
        p.away = true;
        p.onPose = (q) => this.poseArm(q, this.reaching.get(q) ?? 0);
        const id = l.id,
          idx = this.pools[l.id].length;
        p.onUpdate = (q, dt) => {
          const g = this.playing[id][idx];
          if (g && !q.away && !this.liftHas(q)) this.place(q, dt);
        };
        this.pools[l.id].push(p);
      }
    }
    return [...this.clerks, ...this.pools.main, ...this.pools.vip];
  }

  /** Puts a guest's person where they're shown now (also as the crowd poses them: no lag behind their bag). */
  private place(p: Person, dt: number) {
    const sh = this.shown.get(p);
    if (!sh) return;
    p.pos.set(sh.x, 0, sh.z);
    p.moving = sh.moving;
    if (sh.moving > 0) p.yaw = sh.yaw;
    else p.yaw += angleTo(p.yaw, sh.yaw) * Math.min(1, dt * 6);
    p.homeYaw = p.yaw;
  }

  /**
   * Where a line's guests are shown this frame: the schedule's place, unless a
   * player's in the way. Players in the line are people in it (lobbyqueue.ts):
   * the guests behind them keep a step back and shuffle up only as they do.
   * A guest called to the desk while a player's at the front makes it that
   * player's turn (turnOf): that guest, and anyone called after them from the
   * line, waits at its head while the player walks up, is served and leaves
   * the desk (or wanders off: lobbyqueue.ts turnGoing), and their clerk waves
   * the player up. Everyone keeps CLEAR of every player all the while (show).
   */
  private makeRoom(l: LineSpec, ps: { p: Person; g: Guest; pose: GuestPose; fresh: boolean }[], players: { x: number; z: number }[], local: { x: number; z: number } | null, t: number, dt: number) {
    const inLine = playersInLine(l.queue, players);
    // The bags too: a guest behind you keeps back from the bag you pull behind you, and steps round one standing anywhere.
    const bags = this.d.bags?.() ?? [];
    const yieldTo = bags.length ? [...inLine, ...playersInLine(l.queue, bags)].sort((a, b) => a - b) : inLine;
    const avoid = bags.length ? [...players, ...bags] : players;
    const prevOf = (e: { p: Person; fresh: boolean }) => (e.fresh ? NaN : (this.shown.get(e.p)?.s ?? NaN));
    // A player's at the front: at the head, or with nobody left waiting ahead of them.
    const front = playerAtFront(inLine) || (inLine.length > 0 && !ps.some((e) => e.pose.phase === 'queue' && prevOf(e) < inLine[0]));
    const turn = this.turnOf(l, ps, players, local, inLine, front, prevOf);
    type E = { p: Person; g: Guest; pose: GuestPose; fresh: boolean; want: number; prev: number; held: boolean };
    const line: E[] = [];
    const past: E[] = [];
    for (const e of ps) {
      const prev = prevOf(e);
      const key = l.id + e.g.k;
      let want = NaN,
        held = false;
      if (e.pose.phase === 'queue') want = alongPath(l.queue, e.pose.x, e.pose.z).s;
      else if (e.pose.phase === 'in') {
        // Walking up the lanes to the back of the line: in it already (behind anyone standing there).
        const a = alongPath(l.queue, e.pose.x, e.pose.z);
        if (a.off < IN_LANE && a.s < l.queue.length + 0.3) want = a.s;
      } else if (e.pose.phase === 'desk' && turn && (this.held.has(key) || Number.isFinite(prev))) {
        // Called to the desk during a player's turn (from behind them in line): they wait at the head of the
        // line until the player's been served and walked off (or wandered away), and their clerk takes the player.
        held = true;
        want = 0;
      }
      if (held) this.held.add(key);
      else this.held.delete(key);
      (Number.isFinite(want) ? line : past).push({ ...e, want, prev, held });
    }
    // Front first (the one called to the desk ahead of the new head of the line).
    line.sort((a, b) => a.want - b.want || Number(b.held) - Number(a.held));
    const at = queueYield(line, yieldTo);
    line.forEach((e, i) => {
      const s = at[i];
      const room = e.held || s > e.want + 0.02;
      const q = room ? pointAlong(l.queue, s) : { x: e.pose.x, z: e.pose.z };
      this.show(e.p, e.pose, q.x, q.z, s, room, room ? pointAlong(l.queue, s - 0.6) : null, e.fresh, avoid, local, dt);
      if (e.held) this.heldStations.add(e.g.station);
    });
    for (const e of past) {
      // At the desk being served stays put; walking anywhere, round a player in the way.
      // (Standing at the desk with a player right there: a step aside for them, show() keeps everyone clear.)
      const r = e.pose.phase === 'desk' && t >= e.g.atDesk ? { x: e.pose.x, z: e.pose.z, moved: false } : stepRound(e.pose.x, e.pose.z, e.pose.yaw, avoid);
      this.show(e.p, e.pose, r.x, r.z, NaN, r.moved, null, e.fresh, avoid, local, dt);
    }
  }

  /** Moves a guest's shown place toward (x, z) at a walk (no jumps), facing where they go, or `face` standing aside. */
  private show(p: Person, pose: GuestPose, x: number, z: number, s: number, aside: boolean, face: { x: number; z: number } | null, fresh: boolean, players: { x: number; z: number }[], local: { x: number; z: number } | null, dt: number) {
    let sh = this.shown.get(p);
    // (Only a new guest, or one the schedule's carried far off while they waited, is put straight there:
    // anyone let go after waiting for a player walks up from where they are.)
    if (!sh || fresh || Math.hypot(sh.x - x, sh.z - z) > 10) {
      const c = keepClear(x, z, players, CLEAR, COUNTER_Z);
      sh = { x: c.x, z: c.z, yaw: pose.yaw, moving: pose.moving, s, ack: sh?.ack ?? -1e9, phase: pose.phase };
      this.shown.set(p, sh);
      return;
    }
    // Walking (catching up after waiting in line too): round a player on the way, not through them, and
    // never within arm's length of one (lobbyqueue.ts keepClear), standing or walking.
    const w = walkRound(sh.x, sh.z, x, z, players, Math.max(1.6, pose.moving * 1.4) * dt, COUNTER_Z);
    const nx = w.x,
      nz = w.z;
    if (w.moved) aside = true;
    const dx = nx - sh.x,
      dz = nz - sh.z;
    const v = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
    sh.x = nx;
    sh.z = nz;
    sh.s = s;
    sh.phase = pose.phase;
    if (!aside && Math.hypot(nx - x, nz - z) < 0.02) {
      sh.moving = pose.moving;
      sh.yaw = pose.yaw;
    } else {
      sh.moving = v > 0.2 ? Math.min(1.4, v) : 0;
      if (sh.moving > 0) sh.yaw = Math.atan2(dx, dz);
      else if (face) sh.yaw = Math.atan2(face.x - nx, face.z - nz);
    }
    if (!aside) return;
    // Making room for someone: a glance and a nod for them (the guests have no recorded words of their own).
    const now = this.d.crowd.now;
    if (!local || now - sh.ack < 10) return;
    let near = Infinity;
    for (const q of players) near = Math.min(near, Math.hypot(q.x - nx, q.z - nz));
    if (Math.hypot(local.x - nx, local.z - nz) > Math.min(2.2, near + 0.05)) return;
    sh.ack = now;
    p.attendUntil = now + 1.8;
    p.nodT = NOD_T;
  }

  /** A right arm brought forward over the desk (a key card held out, or taken). */
  private poseArm(p: Person, w: number) {
    if (w <= 0.01 || !p.rig || p.culled) return;
    const b = p.rig.bones;
    this.side.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
    swingForward(b['UpperArmR'], this.side, 0.95 * w);
    swingForward(b['LowerArmR'], this.side, 0.55 * w);
  }

  private guestOf(l: LineSpec, k: number): Guest {
    const key = l.id + k;
    let g = this.cache.get(key);
    if (!g) {
      g = guest(l, k);
      this.cache.set(key, g);
    }
    return g;
  }

  /**
   * The station you're standing at (at the desk's front, within reach of its clerk), or null. `f` is
   * player.feet(): in VR that's your head over the floor, which at a counter is well ahead of your
   * feet, over the counter top when you lean in: anywhere from AT_DESK.over over it to AT_DESK.back
   * out in front of it counts. (The one test for "at the desk": walking up, voice, a press.)
   */
  atDesk(f: THREE.Vector3): number | null {
    if (!onEntrance(f.x) || f.z < DESK.z1 - AT_DESK.over || f.z > DESK.z1 + AT_DESK.back || f.x < DESK.x0 - 0.2 || f.x > DESK.x1 + 0.2) return null;
    let best = 0;
    STATIONS.forEach((s, i) => {
      if (Math.abs(s.x - f.x) < Math.abs(STATIONS[best].x - f.x)) best = i;
    });
    return best;
  }

  /**
   * Clerk i says one of `lines`: a recorded take in their own voice; otherwise (a greeting) the gesture is
   * the whole of it, or (`caption`: what matters, your check-in) the line as a caption until it's recorded.
   */
  private say(i: number, lines: readonly string[], caption = false, ordered = false): number {
    const p = this.clerks[i];
    if (!p || !lines.length) return 0;
    const id = STATION_SPEAKER[i];
    const voice = elVoice(id);
    // (`ordered`: the first recorded one, in the order given: a new line once it's recorded, a recorded stand-in till then.)
    const n = ordered ? 0 : this.greetN++;
    const text = pickRecorded(lines, (t) => voices.has(voice, t), n) ?? (caption ? lines[n % lines.length] : null);
    if (!text) return 0;
    const who = SPEAKERS.find((s) => s.id === id)?.name ?? 'Front desk';
    this.lastSaid = { i, text };
    const dur = voices.talk({ who, text, voice, at: mouthOf(p), priority: true, group: id, recordedOnly: true, captionFallback: caption });
    // (Lips only with a voice: a line that's still only a caption is read, not mouthed.)
    if (voices.has(voice, text)) this.d.crowd.speak(p, dur);
    return dur;
  }

  private get key() {
    return this.d.keyCard ?? theKeyCard();
  }
  private get hasKey() {
    return this.key.has;
  }

  /** Your turn at the desk: called up from the front of the line a little while ago. */
  get yourTurn() {
    return this.time - this.calledFor < TURN_SECS;
  }

  /** Your key card on its way across the counter (null: none). */
  get mine(): Handover | null {
    return this.handovers.find((h) => h.local) ?? null;
  }

  /**
   * You check in: the nearest clerk looks up, steps up to the counter facing
   * you, welcomes you and hands your key card across (handOver). Only when
   * it's your turn (you waited in the check-in line and the clerk called you
   * up from its front), or nobody's waiting. Walking up does it (update); a
   * press or "check in" at the counter only does it sooner.
   */
  checkIn(feet: THREE.Vector3 = this.d.player.feet(), asked = false): DeskAnswer | null {
    const i = this.atDesk(feet);
    if (i === null) return null;
    const p = this.clerks[i];
    if (!p) return null;
    p.attendUntil = this.d.crowd.now + 6;
    p.snapX = -0.18;
    const lines = DESK_LINES[STATION_SPEAKER[i]];
    this.dwellDone = true;
    if (this.hasKey) {
      if (this.time - this.againAt > 6) this.say(i, lines.again, true);
      this.againAt = this.time;
      return 'again';
    }
    // (Already coming across the counter: the one card, no second.)
    if (this.mine) return 'checkin';
    if (!this.mayCheckIn(i)) {
      // Not your turn: a smile and a gesture to the line (once in a while, not every time you lean on the counter).
      p.waveT = Math.max(p.waveT, 1.0);
      if (this.time - this.toldWait > 12) {
        this.toldWait = this.time;
        this.say(i, lines.queue, true);
        this.d.toast?.('Please wait in the check-in line · the front desk will call you up');
      }
      return 'wait';
    }
    // Your turn (or nobody's waiting): the clerk welcomes you, checks on your room, and hands your key card across.
    this.handOver(i, feet.x, feet.z, true, asked);
    return 'checkin';
  }

  /** Is clerk i fed up with you (mood.ts): cold but professional. */
  private cold(i: number): boolean {
    const p = this.clerks[i];
    return !!p && moodBand(p.mood) === 'unhappy';
  }

  /** Clerk i says a beat of the check-in (frontdesklines.ts DESK_BEATS: cold when they're unhappy with you). */
  private sayBeat(i: number, beat: DeskBeat, caption = true): number {
    return this.say(i, beatLines(STATION_SPEAKER[i], beat, this.cold(i)), caption, true);
  }

  /**
   * Clerk i checks in whoever stands at (x, z), in beats (stepHandovers): steps up facing them, says hello and
   * "let me check on your room" (`asked`: "let me pull up your reservation" instead), types at their terminal a
   * moment, "it's ready, here's your key card", and only then holds the card out and it goes to them.
   * `local`: it's you (your key).
   */
  private handOver(i: number, x: number, z: number, local: boolean, asked = false): Handover {
    const card = new THREE.Mesh(this.cards.geometry, this.cards.material);
    card.name = local ? 'your-key-card' : 'key-card';
    card.raycast = () => {};
    card.visible = false;
    card.frustumCulled = false;
    this.root.add(card);
    // (A friend's is theirs to read: their own machine captions it.)
    const dur = this.sayBeat(i, asked ? 'ackDesk' : 'checking', local) || CHECKIN.est;
    const h: Handover = {
      i,
      stage: 'talk',
      since: this.time,
      next: this.time + dur + CHECKIN.gap,
      typeAt: Infinity,
      tap: -1,
      acked: asked,
      t0: Infinity,
      local,
      x,
      z,
      card,
      from: null,
      to: new THREE.Vector3(),
      landed: false,
    };
    this.handovers.push(h);
    const p = this.clerks[i];
    if (p) {
      p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + dur + 1);
      p.snapX = -0.16;
    }
    if (local) {
      // You've been up to the desk: your turn's over once you walk off with it.
      for (const t of Object.values(this.turns)) if (t?.local) t.reached = true;
    }
    return h;
  }

  /**
   * A check-in's beats, on the desk clock: after the first line, the clerk at their terminal (looking down at
   * it, both hands on the keyboard, keys clicking); then "it's ready, here's your key card", and the card's
   * pickup timed so it leaves their hand once that's said.
   */
  private stepBeats(h: Handover) {
    const p = this.clerks[h.i];
    if (h.stage === 'talk' && this.time >= h.next) {
      h.stage = 'type';
      h.typeAt = this.time;
      h.next = this.time + CHECKIN.type;
    }
    if (h.stage === 'type') {
      const e = this.time - h.typeAt;
      const w = Math.min(THREE.MathUtils.smoothstep(e, 0, 0.45), 1 - THREE.MathUtils.smoothstep(this.time, h.next - 0.35, h.next));
      const sx = STATIONS[h.i].x;
      const kx = KEYS.x(sx);
      // Typing in little bursts: one hand, then the other, a key at a time.
      const tap = Math.floor(e * 8);
      // (A burst of keys, a look at the screen, another burst.)
      const burst = Math.sin(e * 4.2 + 0.5) > -0.5 && e > 0.4 && e < CHECKIN.type - 0.4;
      const lift = burst ? 0.018 * Math.max(0, Math.sin((e * 8 - tap) * Math.PI)) : 0.01;
      const r = this.reachTo[h.i],
        l = this.reachL[h.i];
      r.at.set(kx - 0.08 + (tap % 3) * 0.02, DESK.h + 0.03 + (tap % 2 === 0 ? lift : 0), KEYS.z);
      l.at.set(kx + 0.09 - (tap % 4) * 0.015, DESK.h + 0.03 + (tap % 2 === 1 ? lift : 0), KEYS.z + 0.01);
      r.w = w;
      l.w = w;
      if (tap !== h.tap) {
        h.tap = tap;
        if (burst) this.d.keys?.(new THREE.Vector3(kx, DESK.h + 0.02, KEYS.z));
      }
      if (p) {
        // Eyes on the screen, not you, while they look it up.
        p.attendTo = this.screens[h.i];
        p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 0.3);
      }
      if (this.time >= h.next) {
        r.w = l.w = 0;
        if (p) {
          p.attendTo = null;
          p.snapX = -0.12;
        }
        h.stage = 'ready';
        const dur = this.sayBeat(h.i, 'ready', h.local) || CHECKIN.est;
        if (p) p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + dur + HANDOVER.done);
        h.t0 = this.time + Math.max(0.3, dur - CHECKIN.lead);
      }
    }
  }

  /** The key cards crossing the counter: picked up, held out, flown to the guest's hand; yours is your key as it lands. */
  private stepHandovers(feet: THREE.Vector3, here: boolean) {
    const others = this.d.others?.() ?? [];
    for (const h of [...this.handovers]) {
      const k = this.time - h.t0;
      const card = h.card;
      // Follow them: you are you; a friend is whoever's nearest where they were.
      if (h.local) {
        if (here) {
          h.x = feet.x;
          h.z = feet.z;
        }
      } else {
        let bd = 1.5;
        for (const q of others) {
          const dd = Math.hypot(q.x - h.x, q.z - h.z);
          if (dd < bd) {
            bd = dd;
            h.x = q.x;
            h.z = q.z;
          }
        }
      }
      const c = this.standAt[h.i];
      const away = Math.hypot(h.x - c.x, Math.max(0, h.z - DESK.z1));
      // Walked off (or out of the lobby) while it's still in the clerk's hand (or before): called off, the card back on the desk.
      if (!h.from && (away > HANDOVER_LEAVE || (h.local && !here))) {
        this.endHandover(h);
        if (h.local) this.dwellDone = false;
        continue;
      }
      // Hello, checking on your room, typing, "it's ready": the card stays on the desk till then.
      this.stepBeats(h);
      if (k < 0) {
        card.visible = false;
        continue;
      }
      // The card on the desk top at the clerk's right hand, then out over the counter toward you.
      const p0 = _p0.set(c.x - 0.2, DESK.h + 0.006, DESK.z0 + 0.22);
      const p1 = _p1.set(c.x + THREE.MathUtils.clamp((h.x - c.x) * 0.5, -0.3, 0.3), DESK.h + 0.2, DESK.z0 + 0.5);
      // Where it's going: your hand (VR), just in front of you (into your pocket), or a friend's hand.
      const rec = h.local ? (this.d.receiver?.() ?? null) : null;
      if (rec) rec.target(h.from ?? p1, h.to);
      else h.to.set(h.x, 1.05, Math.max(DESK.z1 - 0.1, h.z - 0.3));
      const r = this.reachTo[h.i];
      card.visible = k >= HANDOVER.pick * 0.5 && !h.landed;
      card.rotation.set(0, 0.2, 0);
      if (k < HANDOVER.pick) {
        card.position.copy(p0);
        r.at.copy(p0);
        r.w = THREE.MathUtils.smoothstep(k, 0.05, HANDOVER.pick);
      } else if (k < HANDOVER.out) {
        // Picked up and held out over the counter.
        const e = THREE.MathUtils.smoothstep(k, HANDOVER.pick, HANDOVER.out);
        card.position.lerpVectors(p0, p1, e);
        card.position.y += Math.sin(e * Math.PI) * 0.05;
        card.rotation.set(-0.9 * e, 0.2 * (1 - e), 0);
        r.at.copy(card.position);
        r.w = 1;
      } else if (!h.landed) {
        if (!h.from) {
          // It leaves the clerk's hand: the bell.
          h.from = p1.clone();
          this.d.ding(new THREE.Vector3(STATIONS[h.i].x + 0.55, DESK.h + 0.05, DESK.z1 - 0.12));
        }
        const e = THREE.MathUtils.smoothstep(k, HANDOVER.out, HANDOVER.land);
        card.position.lerpVectors(h.from, h.to, e);
        card.position.y += Math.sin(e * Math.PI) * 0.06;
        card.rotation.set(-0.9 * (1 - e), 0, 0);
        // The clerk's hand follows it a little way, open, then comes back.
        r.at.lerpVectors(h.from, h.to, Math.min(0.25, e));
        r.w = 1 - THREE.MathUtils.smoothstep(k, HANDOVER.out + 0.15, HANDOVER.out + 0.7);
        // (Gone further than an arm's length away while it flew: it's theirs now.)
        if (k >= HANDOVER.land || h.from.distanceTo(h.to) > 4) this.land(h, rec);
      } else r.w = Math.max(0, r.w - 0.05);
      if (k >= HANDOVER.done && h.landed) {
        r.w = 0;
        this.handovers.splice(this.handovers.indexOf(h), 1);
      }
    }
  }

  /** The card's arrived: yours is your key card now (in your hand, or pocketed); a friend's goes out of sight with them. */
  private land(h: Handover, rec: CardReceiver | null) {
    h.landed = true;
    h.card.position.copy(h.to);
    h.card.visible = true;
    if (!h.local) {
      h.card.removeFromParent();
      return;
    }
    this.servedYou[h.i] = this.time;
    // (Just served you: no "hello, I'll be right with you" on top of it.)
    this.presence.greeted('full', this.d.now());
    this.calledFor = -1e9;
    const room = this.key.room;
    // (Only ever the one: never a second card.)
    if (!this.key.has) this.key.give();
    if (!rec || !rec.take(h.card)) h.card.removeFromParent();
    this.d.toast?.(`Key card for room ${room} · the suite on the top floor · the elevators are to your right`);
  }

  /** A handover called off: the card's put away, the clerk's hands come back, their eyes off the screen. */
  private endHandover(h: Handover) {
    h.card.removeFromParent();
    this.reachTo[h.i].w = 0;
    this.reachL[h.i].w = 0;
    const p = this.clerks[h.i];
    if (p?.attendTo === this.screens[h.i]) p.attendTo = null;
    this.handovers.splice(this.handovers.indexOf(h), 1);
  }

  /** May station i check you in now: it's your turn, or nobody's waiting in its line. */
  private mayCheckIn(i: number): boolean {
    return this.yourTurn || this.waiting[STATIONS[i].vip ? 'vip' : 'main'] === 0;
  }

  /**
   * You asked to check in, out loud or typed ("check in", "key card", "can I get my key", "my reservation"...):
   * the clerk acknowledges it right away, as fits. At the counter: "let me pull up your reservation" and your
   * check-in (instead of the hello), or, with it under way, a nod (and, while they're looking it up, the
   * same "let me pull it up"); not your turn, "the line, please". In line, before your turn: "I'll be right
   * with you". Your turn, away from the desk: "come on up". Got your key already: "you're all set, that's
   * your key card". Null: not about checking in, or nowhere near the desk (not for them). "Come up to the
   * desk" is only ever said away from it: the same atDesk test as everything else.
   */
  ask(heard: string, feet: THREE.Vector3 = this.d.player.feet()): DeskAnswer | null {
    if (!wantsCheckIn(heard) && classify(heard)?.id !== 'check_in') return null;
    if (!onEntrance(feet.x)) return null;
    const at = this.atDesk(feet);
    if (at !== null) {
      const p = this.clerks[at];
      if (this.hasKey) {
        if (p) {
          p.attendUntil = this.d.crowd.now + 4;
          p.snapX = -0.16;
        }
        this.dwellDone = true;
        this.againAt = this.time;
        this.sayBeat(at, 'ackHave');
        return 'again';
      }
      const h = this.mine;
      if (h) {
        // Already on it: a nod; looking it up, "let me pull up your reservation" (once), "it's ready" after it.
        const q = this.clerks[h.i];
        if (q) q.snapX = -0.16;
        if (!h.acked && h.stage === 'type') {
          h.acked = true;
          const dur = this.sayBeat(h.i, 'ackDesk') || CHECKIN.est;
          h.next = Math.max(h.next, this.time + dur + CHECKIN.gap);
        }
        return 'checkin';
      }
      return this.checkIn(feet, true);
    }
    let i = 0;
    STATIONS.forEach((s, j) => {
      if (Math.hypot(s.x - feet.x, SERVE_Z - feet.z) < Math.hypot(STATIONS[i].x - feet.x, SERVE_Z - feet.z)) i = j;
    });
    if (Math.hypot(STATIONS[i].x - feet.x, SERVE_Z - feet.z) > ASK_RANGE) return null;
    const p = this.clerks[i];
    if (!p) return null;
    p.attendUntil = this.d.crowd.now + 4;
    p.waveT = Math.max(p.waveT, 1.2);
    const lines = DESK_LINES[STATION_SPEAKER[i]];
    if (this.hasKey) {
      this.sayBeat(i, 'ackHave');
      return 'again';
    }
    if (this.mayCheckIn(i)) {
      this.say(i, lines.come, true);
      this.d.toast?.('Step up to the front desk to check in');
      return 'away';
    }
    if ([LINES.main, LINES.vip].some((l) => playersInLine(l.queue, [feet]).length > 0)) {
      // Waiting your turn in the line: they've heard you, they'll be right with you.
      p.waveT = 0;
      p.snapX = -0.16;
      this.sayBeat(i, 'ackLine');
      this.d.toast?.("You're in line · the front desk will call you up");
      return 'wait';
    }
    this.say(i, lines.queue, true);
    this.d.toast?.('Join the check-in line · the front desk will call you up');
    return 'wait';
  }

  /** You've gone off to another area (the entrance stops updating the desk): that's leaving it. */
  away() {
    this.presence.update(this.d.now(), null);
    // Nobody's in the lobby to see them: everyone's put away, but for anyone already in a car going up (you may be riding with them).
    const lifts = this.d.lifts?.() ?? null;
    for (const p of [...this.pools.main, ...this.pools.vip]) {
      if (lifts?.riding(p)) {
        if (lifts.aboard(p)) continue;
        lifts.cancel(p);
      }
      this.hide(p);
    }
    for (const [key, p] of this.lifting) if (!lifts?.riding(p)) this.lifting.delete(key);
  }

  /** Put away (nowhere, not drawn) until they play their next guest. */
  private hide(p: Person) {
    p.bag = false;
    if (!p.away) {
      p.away = true;
      p.pos.set(300, 0, -4000);
    }
    p.moving = 0;
    this.shown.delete(p);
  }

  /** On a lift (the ride has them, not the schedule)? */
  private liftHas(p: Person): boolean {
    return !!this.d.lifts?.()?.riding(p);
  }

  /**
   * A check-in guest at the bank (phase 'lift'): handed to the lifts once (they
   * call a car, wait, ride up: npclifts.ts), gone when they've gone up. True
   * while the ride has them (the schedule doesn't place them).
   */
  private atLifts(p: Person, l: LineSpec, g: Guest, t: number, pose: GuestPose): boolean {
    const key = l.id + g.k;
    if (this.wentUp.has(key)) {
      this.hide(p);
      return true;
    }
    const lifts = this.d.lifts?.() ?? null;
    if (!lifts || !g.lift) return false;
    if (this.lifting.get(key) === p) return lifts.riding(p);
    if (lifts.riding(p)) return true;
    if (p.away) {
      // Not shown yet (you just came down to the lobby): long enough at the lifts and they've gone up; else they're at the bank now.
      if (t - g.atLift > 3) {
        this.wentUp.add(key);
        this.hide(p);
        return true;
      }
      p.away = false;
      p.pos.set(pose.x, 0, pose.z);
      p.yaw = p.homeYaw = pose.yaw;
    }
    // (Walked up to the bank: the ride starts from where they're shown, the bag with them.)
    const done = () => {
      // (Gone up: put away now, wherever the ride ended: you may have ridden up with them, out of the lobby.)
      this.wentUp.add(key);
      this.lifting.delete(key);
      this.hide(p);
    };
    if (lifts.ride(p, g.lift.car, g.lift.dest, done)) {
      this.lifting.set(key, p);
      this.shown.delete(p);
      return true;
    }
    return false;
  }

  update(dt: number, feet: THREE.Vector3, here: boolean) {
    this.time += dt;
    const t = this.d.now();
    const live = new Set<string>();
    this.reaching.clear();
    // Everyone who might be standing in line: you and your friends.
    const local = here ? { x: feet.x, z: feet.z } : null;
    const players = [...(local ? [local] : []), ...(this.d.others?.() ?? [])];
    const wasHeld = new Set(this.heldStations);
    this.heldStations.clear();
    // The guests: each pool person plays whichever guest is theirs now (or is away).
    for (const l of [LINES.main, LINES.vip]) {
      const pool = this.pools[l.id];
      const n = poolSize(l);
      const kHi = Math.floor(t / l.A) + l.L + 4;
      const now: (Guest | null)[] = pool.map(() => null);
      for (let k = kHi - n - 4; k <= kHi; k++) {
        const g = this.guestOf(l, k);
        if (t < g.spawn || t >= g.gone) continue;
        live.add(l.id + k);
        if (g.slot < pool.length) now[g.slot] = g;
      }
      this.playing[l.id] = now;
      const cur: { p: Person; g: Guest; pose: GuestPose; fresh: boolean }[] = [];
      pool.forEach((p, i) => {
        const g = now[i];
        // Still on their way up from a guest before (a slow car, or you rode up with them): theirs till they're gone.
        if (this.liftHas(p) && (!g || this.lifting.get(l.id + g.k) !== p)) return;
        if (!g) return this.hide(p);
        const pose = guestPose(g, t);
        if (pose.phase === 'lift' && this.atLifts(p, l, g, t, pose)) return;
        const fresh = p.away;
        p.away = false;
        p.bag = g.bag;
        cur.push({ p, g, pose, fresh });
      });
      this.makeRoom(l, cur, players, local, t, dt);
      this.waiting[l.id] = cur.filter((e) => e.pose.phase === 'queue' || this.held.has(l.id + e.g.k)).length;
      for (const { p, g, pose } of cur) {
        this.place(p, dt);
        if (pose.phase === 'desk' && !this.held.has(l.id + g.k)) {
          const a = clerkAct(g.station, t);
          if (a.act === 'card' && a.k > 0.55) this.reaching.set(p, Math.sin(((a.k - 0.55) / 0.45) * Math.PI));
          if (a.act === 'greet' && this.lastAct[g.station] !== 'greet' && here) this.d.crowd.speak(p, 1.6);
        }
      }
    }
    for (const k of this.cache.keys()) if (!live.has(k) && this.cache.size > 40) this.cache.delete(k);
    for (const k of this.held) if (!live.has(k)) this.held.delete(k);
    for (const k of this.wentUp) if (!live.has(k)) this.wentUp.delete(k);
    for (const [k, p] of this.lifting) if (!live.has(k) && !this.liftHas(p)) this.lifting.delete(k);

    // The clerks: what they're doing for the guest in front of them.
    let cards = 0;
    STATIONS.forEach((s, i) => {
      const p = this.clerks[i];
      if (!p) return;
      // Their guest's waiting behind a player at the front of the line: the clerk takes the player instead.
      const a = this.heldStations.has(i) ? { act: 'idle' as const, guest: null, k: 0 } : clerkAct(i, t);
      if (this.heldStations.has(i) && !wasHeld.has(i)) this.callUp(i, players, local);
      if (this.heldStations.has(i) && this.turns[s.vip ? 'vip' : 'main']?.local) {
        // Your turn (at the front, walking up to the desk, at it): the clerk keeps an eye out for you.
        p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 0.5);
        if (!this.hasKey) this.calledFor = this.time;
      }
      const prev = this.lastAct[i];
      this.lastAct[i] = a.act;
      let hand = 0;
      if (a.act === 'wave' && prev !== 'wave' && prev !== '') p.waveT = Math.max(p.waveT, 1.1);
      if (a.act === 'greet') {
        if (prev !== 'greet') this.d.crowd.speak(p, 2.4);
        if (a.k > 0.6 && a.k < 0.7) p.snapX = -0.15;
      }
      if (a.act === 'type') {
        // Typing in bursts (the same bursts on every machine: off the room clock), a word now and then.
        const ph = Math.sin(t * 0.55 + i * 1.7) + 0.4 * Math.sin(t * 1.3 + i);
        if (ph > -0.3) {
          p.action = 0.25;
          p.actionKind = 'tap';
        } else if (prev === 'type' && Math.floor(t * 0.2 + i) !== Math.floor((t - dt) * 0.2 + i) && here) this.d.crowd.speak(p, 1.4);
      }
      if (a.act === 'card') {
        hand = Math.sin(Math.min(1, a.k) * Math.PI);
        if (prev !== 'card' && prev !== '' && here) this.d.ding(new THREE.Vector3(s.x + 0.55, DESK.h + 0.05, DESK.z1 - 0.12));
        // The card slides across the desk top, from the clerk's hand to the guest's.
        this.cardAt(cards++, s.x + 0.1, THREE.MathUtils.lerp(CLERK_Z + 0.5, SERVE_Z - 0.38, THREE.MathUtils.smoothstep(a.k, 0.15, 0.85)));
      }
      if (a.act === 'nod' && prev !== 'nod') p.snapX = -0.2;
      // Handing a key card across (IK on the card, stepHandovers): no other arm pose meanwhile.
      const ho = this.handovers.find((h) => h.i === i);
      this.handing[i] = ho ? 0 : hand;
      this.stepClerk(i, ho ?? null, local, dt);
    });
    this.stepHandovers(feet, here);
    this.cards.count = cards;
    this.cards.visible = cards > 0;
    if (cards) this.cards.instanceMatrix.needsUpdate = true;

    // Friends walking up for their key: you see the clerk hand theirs across too (their key's given on their machine).
    this.friendsAtDesk(dt);

    // Walk up to the desk and the clerk nearest you looks up and greets you (a nod and a wave, words once recorded).
    // (On your turn the welcome comes with your key card: handOver says it, not a greeting first.)
    this.presence.update(t, here ? deskGap(feet.x, feet.z) : null);
    if (here) {
      const i = this.near(feet);
      const handing = !this.hasKey && (!!this.mine || (i !== null && this.mayCheckIn(i)));
      const due = this.presence.due();
      if (due && handing) this.presence.greeted('full', t);
      else if (due && i !== null) {
        this.presence.greeted(due, t);
        const p = this.clerks[i];
        if (p && due === 'brief') {
          // Back soon after you left: a nod, no words.
          p.attendUntil = this.d.crowd.now + 2;
          p.nodT = Math.max(p.nodT, NOD_T);
        } else if (p) {
          p.attendUntil = this.d.crowd.now + 4;
          p.snapX = -0.16;
          if (this.handing[i] < 0.05) p.waveT = Math.max(p.waveT, 1.2);
          const lines = DESK_LINES[STATION_SPEAKER[i]];
          this.say(i, STATIONS[i].vip ? lines.diamond : lines.greet);
        }
      }
      // Up at the counter a moment (NOTICE_SECS) and the clerk's seen you: on your turn they hand you your key
      // card, no asking, no button to find (VR hands have none). (Up at the counter, not passing along the aisle.)
      const at = feet.z <= DESK.z1 + AT_DESK.stand ? this.atDesk(feet) : null;
      if (at === null) {
        this.dwell = 0;
        this.dwellDone = false;
      } else if ((this.dwell += dt) >= NOTICE_SECS && (!this.dwellDone || (!this.hasKey && !this.mine && this.mayCheckIn(at)))) {
        this.checkIn(feet);
      }
    }
  }

  /**
   * Where clerk i stands: at their station, or stepped up to the counter facing whoever they're serving (a
   * key card going across, or you on your turn, walking up), along it a little to be right in front of them.
   */
  private stepClerk(i: number, ho: Handover | null, local: { x: number; z: number } | null, dt: number) {
    const p = this.clerks[i];
    if (!p) return;
    const s = STATIONS[i];
    const turn = this.turns[s.vip ? 'vip' : 'main'];
    let face: { x: number; z: number } | null = null;
    // (Looking up your room: at their own terminal, facing its screen.)
    const typing = ho?.stage === 'type';
    if (typing) face = { x: KEYS.x(s.x), z: KEYS.z + 0.3 };
    else if (ho) face = ho;
    else if (local && !this.hasKey && this.heldStations.has(i) && turn?.local) face = local;
    else if (local && this.time - this.servedYou[i] < 6 && Math.hypot(local.x - this.standAt[i].x, local.z - DESK.z1) < HANDOVER_LEAVE) face = local;
    const want = typing ? { x: KEYS.x(s.x) + 0.12, z: COUNTER_STAND } : face ? { x: THREE.MathUtils.clamp(face.x, s.x - SIDESTEP, s.x + SIDESTEP), z: COUNTER_STAND } : { x: s.x, z: CLERK_Z };
    const c = this.standAt[i];
    const [nx, nz] = chase(c.x, c.z, want.x, want.z, CLERK_STEP, dt);
    const v = dt > 0 ? Math.hypot(nx - c.x, nz - c.z) / dt : 0;
    c.x = nx;
    c.z = nz;
    p.pos.set(c.x, 0, c.z);
    p.moving = v > 0.15 ? Math.min(0.8, v) : 0;
    if (face) {
      p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 0.5);
      p.yaw += angleTo(p.yaw, Math.atan2(face.x - c.x, face.z - c.z)) * Math.min(1, dt * 6);
    } else if (p.moving > 0) p.yaw += angleTo(p.yaw, Math.atan2(want.x - c.x, want.z - c.z)) * Math.min(1, dt * 6);
    else if (p.attendUntil < this.d.crowd.now) p.yaw += angleTo(p.yaw, 0) * Math.min(1, dt * 3);
    p.homeYaw = p.yaw;
  }

  /**
   * A friend (without a key card yet) up at the counter on their turn, or with nobody waiting: what you see is
   * the clerk handing their card across, as they see it on their own machine (where their key is given).
   */
  private friendsAtDesk(dt: number) {
    const others = this.d.others?.() ?? [];
    const holders = this.d.keyHolders?.() ?? [];
    this.friendServed = this.friendServed.filter((f) => this.time - f.t < 90);
    const seen = STATIONS.map(() => false);
    for (const q of others) {
      if (q.z > DESK.z1 + AT_DESK.stand || holders.some((k) => Math.hypot(k.x - q.x, k.z - q.z) < 0.3)) continue;
      const i = this.atDesk(_f.set(q.x, 0, q.z));
      if (i === null || this.handovers.some((h) => h.i === i) || this.friendServed.some((f) => Math.hypot(f.x - q.x, f.z - q.z) < 2)) continue;
      const id: LineId = STATIONS[i].vip ? 'vip' : 'main';
      const t = this.turns[id];
      const theirTurn = this.waiting[id] === 0 || (!!t && !t.local && Math.hypot(t.x - q.x, t.z - q.z) < 0.5);
      if (!theirTurn) continue;
      seen[i] = true;
      if ((this.friendDwell[i] += dt) < NOTICE_SECS) continue;
      this.friendDwell[i] = 0;
      this.friendServed.push({ x: q.x, z: q.z, t: this.time });
      this.handOver(i, q.x, q.z, false);
    }
    seen.forEach((v, i) => {
      if (!v) this.friendDwell[i] = 0;
    });
  }

  /** A player's at the front of the line when station i calls the next one: the clerk looks up and waves them over. */
  private callUp(i: number, players: { x: number; z: number }[], local: { x: number; z: number } | null) {
    const p = this.clerks[i];
    if (!p) return;
    p.waveT = Math.max(p.waveT, 1.2);
    p.snapX = -0.16;
    if (!local || !this.turns[STATIONS[i].vip ? 'vip' : 'main']?.local) return;
    this.calledFor = this.time;
    // It's you: they look up, step up to the counter facing you (stepClerk) and call you up, and say so on screen.
    p.attendUntil = this.d.crowd.now + 4;
    if (this.time - this.calledAt < 25) return;
    const lines = DESK_LINES[STATION_SPEAKER[i]];
    if (!this.hasKey) this.say(i, lines.callup, true, true);
    this.calledAt = this.time;
    this.d.toast?.(this.hasKey ? 'The front desk waves you over' : "You're next · the front desk waves you up to check in");
  }

  /**
   * Whose turn it is at this line's desk: carried on while it's going (the player
   * followed to the desk and back), or a new one for the player at the front when
   * a guest behind them is called up (each player in turn, front first).
   */
  private turnOf(
    l: LineSpec,
    ps: { p: Person; g: Guest; pose: GuestPose; fresh: boolean }[],
    players: { x: number; z: number }[],
    local: { x: number; z: number } | null,
    inLine: number[],
    front: boolean,
    prevOf: (e: { p: Person; fresh: boolean }) => number,
  ): Turn | null {
    let turn = this.turns[l.id];
    if (turn) {
      // Follow them: you are you; a friend is whoever's nearest where they were.
      let who: { x: number; z: number } | null = null;
      if (turn.local) who = local;
      else {
        let bd = 3;
        for (const q of players) {
          if (q === local) continue;
          const dd = Math.hypot(q.x - turn.x, q.z - turn.z);
          if (dd < bd) {
            bd = dd;
            who = q;
          }
        }
      }
      if (!who) turn = null;
      else {
        turn.x = who.x;
        turn.z = who.z;
        let deskDist = Infinity;
        for (const i of l.stations) deskDist = Math.min(deskDist, Math.hypot(who.x - STATIONS[i].x, who.z - SERVE_Z));
        const atDesk = who.z < DESK.z1 + 1.3 && deskDist < 1.5;
        if (atDesk) turn.reached = true;
        const going = turnGoing({ inLine: playersInLine(l.queue, [who]).length > 0, deskDist, atDesk, reached: turn.reached, secs: this.time - turn.since });
        if (!going) turn = null;
      }
    }
    if (!turn && front) {
      // A guest behind the player at the front has just been called (or is still waiting): it's the player's turn.
      const called = ps.some((e) => {
        const prev = prevOf(e);
        return e.pose.phase === 'desk' && Number.isFinite(prev) && inLine.some((s) => s < prev);
      });
      if (called) {
        let best = -1,
          bs = Infinity;
        players.forEach((q, i) => {
          const a = alongPath(l.queue, q.x, q.z);
          if (playersInLine(l.queue, [q]).length && a.s < bs) {
            bs = a.s;
            best = i;
          }
        });
        if (best >= 0) turn = { x: players[best].x, z: players[best].z, local: players[best] === local, since: this.time, reached: false };
      }
    }
    this.turns[l.id] = turn;
    return turn;
  }

  /** The clerk whose station you've walked up to (within a couple of metres of the desk), or null. */
  near(f: THREE.Vector3): number | null {
    if (!onEntrance(f.x) || f.z > DESK.z1 + 2.4 || f.z < DESK.z1 - AT_DESK.over) return null;
    let best: number | null = null,
      bd = 2.0;
    STATIONS.forEach((s, i) => {
      const dd = Math.abs(s.x - f.x);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    return best;
  }

  private cardAt(i: number, x: number, z: number) {
    if (i >= this.cards.instanceMatrix.count) return;
    this.tmp.position.set(x, DESK.h + 0.004, z);
    this.tmp.quaternion.setFromAxisAngle(UP, 0.2);
    this.tmp.updateMatrix();
    this.cards.setMatrixAt(i, this.tmp.matrix);
  }

  /** The guests with their rolling bags (each drawn with them: rollerbag.ts, people.ts pullBag). */
  bagOwners(put: (p: Person) => void) {
    for (const id of ['main', 'vip'] as const) for (const p of this.pools[id]) if (!p.away && p.bag) put(p);
  }
}

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _f = new THREE.Vector3();

/** How long after the clerk calls you up it's still your turn at the desk (s): time to walk up. */
const TURN_SECS = 40;
/**
 * "At the desk": from `over` m over the counter's front edge (a VR head leaning in, about 0.3 m ahead
 * of the feet, the rig against the counter) to `back` m out in front of it. Standing still there checks
 * you in from `stand` m in (up at the counter, not walking along the aisle in front of it).
 */
export const AT_DESK = { over: 0.7, back: 1.3, stand: 0.9 };
/** Asking to check in from further than this from the desk (m) isn't for the clerks. */
const ASK_RANGE = 9;
const PROXY_MAT = new THREE.MeshBasicMaterial({ visible: false });

/** What asking the desk got you: your key card, "you've got it", "the line please", "come up to the desk". */
export type DeskAnswer = 'checkin' | 'again' | 'wait' | 'away';

const angleTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

