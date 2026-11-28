import type { DjGesture, GestureOut } from './djgesture';

/**
 * You're the DJ, and the crowd follows you: what the crowd does with what your
 * arms do up on the booth (djgesture.ts reads them; the desk's keys and the
 * gesture bar stand in on a screen). Pure (no three.js): tests/djcrowd.test.ts.
 *
 *   wave   their hands go up and sway with yours, in time (each a moment
 *          behind, a little more or less), mirrored: facing you, their left
 *          goes with your right, so the whole crowd sways the same way you do
 *   up     hands up, and the cheer swells the longer you hold it
 *   pump   fist pumps on the beat, a "hey!" with each of yours
 *   clap   they clap along over their heads with you (and you hear it)
 *   point  the part of the crowd you point at cheers louder and jumps
 *   push   "get down": they crouch low and go quiet... then throw your hands
 *          up and they explode ("JUMP!": everyone jumping, a roar)
 *   ear    a hand to your ear: they roar louder
 *
 * The energy builds with what you're doing and drains when you stop. Nobody's
 * identical: everyone has their own lag (some catch on late), their own size
 * of move, and the drunk guys overdo all of it.
 *
 * The state (DjState) is what the booth's player sends to the room (`dj` in
 * their state: deckwire.ts), so everyone sees the same crowd follow the same DJ.
 */

export interface DjState {
  g: DjGesture;
  /** Wall time (s) this gesture started. */
  since: number;
  /** 0..1: how worked up you've got them. */
  energy: number;
  /** World yaw you're pointing along (NaN: not pointing). */
  point: number;
  /** Claps so far, the last one (wall s) and the gap between your last two (s, 0 unknown). */
  claps: number;
  clapAt: number;
  clapP: number;
  /** Pump tops so far. */
  pumps: number;
  /** When they last exploded ("get down... JUMP!", wall s). */
  jumpAt: number;
}

export const IDLE_DJ: DjState = { g: 'none', since: 0, energy: 0, point: NaN, claps: 0, clapAt: -Infinity, clapP: 0, pumps: 0, jumpAt: -Infinity };

/** The crowd's timing (s). */
export const FOLLOW = {
  /** Everyone's lag: at least this, plus up to `spread` more. */
  lag: 0.06,
  spread: 0.16,
  /** Some catch on late: this share of them, this much later still (plus up to lateSpread). */
  lateShare: 0.18,
  late: 0.25,
  lateSpread: 0.3,
  /** How long their move takes to come in once they've caught on. */
  ease: 0.15,
  /** Get down: held this long arms the jump; hands up within `armed` s of letting go sets it off, for `jumpLen` s. */
  downArm: 0.5,
  armed: 4,
  jumpLen: 3.6,
  /** The sections you can point at: this wide (rad) either side of where you point. */
  pointHalf: 0.38,
};

export interface Traits {
  /** Their lag behind you (s). */
  lag: number;
  /** How big they go (1: typical). */
  amp: number;
  /** One of the late ones. */
  late: boolean;
  /** One of the drunk guys: overdoes everything. */
  drunk: boolean;
}

/** A person's own way of following (from their seed: the same on every machine). */
export function traits(seed: number, drunk: boolean): Traits {
  let s = Math.floor(Math.abs(seed) * 7919 + 104729) % 233280 || 7;
  const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const late = r() < FOLLOW.lateShare;
  let lag = FOLLOW.lag + r() * FOLLOW.spread + (late ? FOLLOW.late + r() * FOLLOW.lateSpread : 0);
  let amp = 0.75 + r() * 0.4;
  if (drunk) {
    amp *= 1.5;
    lag += r() * 0.12;
  }
  return { lag, amp, late, drunk };
}

/** One of the drunk guys? (Men only; likelier with a drink in hand.) Stable for a person. */
export function isDrunkGuy(seed: number, male: boolean, glass: boolean): boolean {
  if (!male) return false;
  const k = (Math.abs(seed) * 3.1731) % 1;
  return k < (glass ? 0.35 : 0.1);
}

/** What one person in the crowd does this frame (dance.ts PoseOpts.dj). */
export interface DjPose {
  /** 0..1: hands up. */
  handsUp: number;
  /** Their hands' sway toward their own left (-1..1, ×amp). */
  sway: number;
  /** 0..1: fist pumps on the beat. */
  pump: number;
  /** -1: not clapping; else 0..1, the hands meeting over their head (1: together). */
  clap: number;
  /** 0..1: crouched low. */
  crouch: number;
  /** 0..1: jumping on the beat. */
  jump: number;
  /** 0..1: how much this all owns them (blends their own dancing out). */
  w: number;
}

export const NO_POSE: DjPose = { handsUp: 0, sway: 0, pump: 0, clap: -1, crouch: 0, jump: 0, w: 0 };

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** How far in their move is `t` s after you started, for their lag. */
export function caughtOn(t: number, lag: number): number {
  return ease((t - lag) / FOLLOW.ease);
}

/**
 * How your right lines up with their left (world), for someone facing `yaw`
 * with the DJ facing `djYaw` (the booth faces the crowd: 0, +z): 1 when they
 * face you squarely, so their left goes with your right (a mirror image);
 * -1 facing the same way as you.
 */
export function mirrorOf(yaw: number, djYaw = 0): number {
  return -Math.cos(yaw - djYaw);
}

/** The angle between two yaws (rad, 0..π). */
export function yawGap(a: number, b: number): number {
  const d = Math.atan2(Math.sin(a - b), Math.cos(a - b));
  return Math.abs(d);
}

/** The bell of a clap: 1 with the hands together, falling off over ~70 ms either side. */
export function clapBell(dt: number): number {
  return Math.exp(-((dt / 0.07) ** 2));
}

/**
 * Their hands' closeness clapping with you, `now - lag`: on your last clap and,
 * if you're clapping steadily, on your next one (they get into your rhythm).
 */
export function clapAlong(now: number, lag: number, clapAt: number, clapP: number): number {
  const t = now - lag - clapAt;
  if (!Number.isFinite(t)) return 0;
  if (clapP > 0.2 && clapP < 1.5 && t > -0.2 && t < clapP * 2.2) {
    const ph = (((t / clapP) % 1) + 1) % 1;
    return clapBell(Math.min(ph, 1 - ph) * clapP);
  }
  return clapBell(t);
}

/**
 * One person's response (pure). `swayAt(t)`: your sway (-1..1, your right) at
 * wall time `t`; `mirror`: how your right lines up with their left (the dot
 * of the two in the world: 1 facing you squarely); `bearing`: the world yaw
 * from the booth to them (for pointing); `beat`: the music's beat phase (beats).
 */
export function respond(st: DjState, swayAt: (t: number) => number, p: { traits: Traits; mirror: number; bearing: number }, now: number, beat: number): DjPose {
  const tr = p.traits;
  const a = tr.amp * (0.65 + 0.35 * st.energy);
  const t = now - st.since;
  const k = caughtOn(t, tr.lag);
  const out: DjPose = { handsUp: 0, sway: 0, pump: 0, clap: -1, crouch: 0, jump: 0, w: 0 };
  // The explosion after "get down" beats everything for a few seconds.
  const sinceJump = now - st.jumpAt;
  if (sinceJump >= 0 && sinceJump < FOLLOW.jumpLen + tr.lag) {
    const j = caughtOn(sinceJump, tr.lag * 0.6) * (sinceJump > FOLLOW.jumpLen ? 0 : 1);
    out.jump = Math.min(1.3, j * (0.85 + 0.3 * tr.amp));
    out.handsUp = j;
    out.w = j;
    return out;
  }
  switch (st.g) {
    case 'wave': {
      out.handsUp = k;
      // Your sway as it was their lag ago, mirrored into their own left.
      out.sway = swayAt(now - tr.lag) * p.mirror * a * k;
      if (tr.drunk) out.sway += 0.25 * Math.sin(now * 5.3 + tr.lag * 40) * k;
      out.w = k;
      break;
    }
    case 'up':
      out.handsUp = k;
      out.jump = tr.drunk ? 0.6 * k : 0;
      out.w = k;
      break;
    case 'pump':
      out.pump = k;
      out.jump = tr.drunk ? 0.5 * k : 0;
      out.w = k;
      break;
    case 'clap':
      out.clap = clapAlong(now, tr.lag, st.clapAt, st.clapP);
      out.w = k;
      break;
    case 'point': {
      const hit = Number.isFinite(st.point) && yawGap(p.bearing, st.point) < FOLLOW.pointHalf;
      if (hit) {
        out.jump = Math.min(1.3, k * a);
        out.handsUp = k;
        out.w = k;
      } else {
        out.handsUp = 0.3 * k;
        out.w = 0.3 * k;
      }
      break;
    }
    case 'push':
      out.crouch = Math.min(1, k * (tr.drunk ? 1 : 0.7 + 0.3 * tr.amp));
      out.w = k;
      break;
    case 'ear':
      out.handsUp = 0.55 * k;
      out.w = 0.55 * k;
      break;
    default:
      break;
  }
  void beat;
  return out;
}

/** How hard the crowd's going for each gesture (the energy it builds toward). */
export const GESTURE_HEAT: Record<DjGesture, number> = { none: 0, wave: 0.8, up: 0.75, pump: 0.9, clap: 0.7, point: 0.75, push: 0.2, ear: 1 };

/** The energy one step on (`dt` s): it builds toward the gesture's heat, slowly drains with nothing going on. */
export function energyStep(e: number, g: DjGesture, dt: number): number {
  const want = GESTURE_HEAT[g];
  if (g === 'push') return Math.max(0, e - dt * 0.05); // quiet, but they're waiting for it
  if (want > e) return Math.min(1, e + (want - e) * Math.min(1, dt * 0.6) + dt * 0.04);
  return Math.max(0, e - dt * (g === 'none' ? 0.06 : 0.02));
}

/**
 * The booth player's state machine: from what your arms are doing (a
 * GestureOut, from your hands or the desk's keys) to the DjState you send.
 * `wall` is wall-clock seconds.
 */
export class DjBrain {
  state: DjState = { ...IDLE_DJ };
  private downFor = 0;
  private armedUntil = -Infinity;

  reset() {
    this.state = { ...IDLE_DJ };
    this.downFor = 0;
    this.armedUntil = -Infinity;
  }

  update(g: GestureOut, wall: number, dt: number): DjState {
    const s = this.state;
    if (g.g !== s.g) {
      // Hands up after "get down" (held long enough, a few seconds ago at most): JUMP!
      if ((g.g === 'up' || g.g === 'wave') && (s.g === 'push' ? this.downFor >= FOLLOW.downArm : wall < this.armedUntil)) {
        s.jumpAt = wall;
        this.armedUntil = -Infinity;
        s.energy = Math.min(1, s.energy + 0.35);
      }
      if (s.g === 'push' && this.downFor >= FOLLOW.downArm) this.armedUntil = wall + FOLLOW.armed;
      s.g = g.g;
      s.since = wall;
      this.downFor = 0;
    }
    if (s.g === 'push') this.downFor += dt;
    s.energy = energyStep(s.energy, s.g, dt);
    s.point = g.point;
    // Claps and pumps: wall time of the last clap (the reader's clock may be another).
    if (g.claps !== s.claps) s.clapAt = wall;
    s.claps = g.claps;
    s.clapP = g.clapP;
    s.pumps = g.pumps;
    return s;
  }
}

/**
 * Your sway over time, so the crowd can follow it a moment behind (local), or
 * as it reaches the room in your state (remote: the samples carry your wall
 * time). Reads interpolate; past the newest sample it eases back to the middle.
 */
export class SwayTrack {
  private t: number[] = [];
  private v: number[] = [];
  constructor(private keep = 3) {}

  push(t: number, v: number) {
    const n = this.t.length;
    if (n && t <= this.t[n - 1]) {
      if (t === this.t[n - 1]) this.v[n - 1] = v;
      return;
    }
    this.t.push(t);
    this.v.push(v);
    while (this.t.length > 2 && this.t[0] < t - this.keep) {
      this.t.shift();
      this.v.shift();
    }
  }

  clear() {
    this.t.length = this.v.length = 0;
  }

  at(t: number): number {
    const T = this.t,
      V = this.v,
      n = T.length;
    if (!n) return 0;
    if (t <= T[0]) return V[0];
    if (t >= T[n - 1]) return V[n - 1] * Math.max(0, 1 - (t - T[n - 1]) / 0.6);
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (T[m] <= t) lo = m;
      else hi = m;
    }
    const f = (t - T[lo]) / (T[hi] - T[lo] || 1);
    return V[lo] + (V[hi] - V[lo]) * f;
  }
}

/**
 * Who's the DJ: only one player at a time drives the crowd. Whoever's at the
 * decks beats someone only up on the booth; between equals, the smaller id.
 * `null`: nobody.
 */
export function djController(me: { id: string; booth: boolean; decks: boolean }, friends: readonly { id: string; booth: boolean; decks: boolean }[]): string | null {
  const all = [me, ...friends].filter((x) => x.booth || x.decks);
  if (!all.length) return null;
  all.sort((a, b) => Number(b.decks) - Number(a.decks) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return all[0].id;
}

/** The desk's gesture keys (1..7) and the gesture bar's buttons, in order. */
export const DESK_GESTURES: { g: Exclude<DjGesture, 'none'>; label: string; key: string }[] = [
  { g: 'wave', label: 'Wave', key: '1' },
  { g: 'up', label: 'Hands up', key: '2' },
  { g: 'pump', label: 'Pump', key: '3' },
  { g: 'clap', label: 'Clap', key: '4' },
  { g: 'point', label: 'Point', key: '5' },
  { g: 'push', label: 'Get down', key: '6' },
  { g: 'ear', label: 'Ear', key: '7' },
];

/** The party's dance moves (J) as DJ gestures at the booth. */
export const MOVE_GESTURE: Record<string, DjGesture> = { up: 'up', pump: 'pump', step: 'clap', groove: 'none', spin: 'none' };

/**
 * A gesture picked on a screen, played on the beat: the sway is a bar long
 * (out to your left and back, then your right), claps and pumps land on every
 * beat. Gives what your hands would have read (a GestureOut).
 */
export class DeskGesture {
  private g: DjGesture = 'none';
  private from = 0;
  private beat = NaN;
  private claps = 0;
  private pumps = 0;

  /** `t`: seconds; `beats`: the music's beat count; `beatLen`: s a beat; `pointYaw`: where you're facing. */
  update(g: DjGesture, t: number, beats: number, beatLen: number, pointYaw: number): GestureOut {
    if (g !== this.g) {
      this.g = g;
      this.from = t;
    }
    const n = Math.floor(beats);
    if (n !== this.beat) {
      if (Number.isFinite(this.beat)) {
        if (g === 'clap') this.claps++;
        if (g === 'pump') this.pumps++;
      }
      this.beat = n;
    }
    return { g, held: t - this.from, sway: g === 'wave' ? Math.sin((beats / 4) * Math.PI * 2) : 0, claps: this.claps, clapAt: -Infinity, clapP: g === 'clap' ? beatLen : 0, pumps: this.pumps, point: g === 'point' ? pointYaw : NaN };
  }
}
