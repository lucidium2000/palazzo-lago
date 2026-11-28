/**
 * You're the DJ: what your arms are doing up on the booth, read from your
 * hands (VR controllers or hand tracking), so the crowd can follow you
 * (djcrowd.ts). Pure (no three.js): unit-tested in tests/djcrowd.test.ts with
 * synthetic hand paths.
 *
 * Everything is in your head's frame: x to your right, y up from your eyes,
 * z forward (metres). The gestures, most specific first:
 *
 *   clap   hands meeting over your head, again and again (each meeting is a clap)
 *   ear    a hand cupped to your ear (beside your head, fingers curved)
 *   point  one arm out straight at a part of the crowd (index out if the fingers are known)
 *   wave   both arms up, swaying side to side over your head (`sway`: where they are)
 *   up     both hands up over your head (and held)
 *   pump   a fist pumping up and down (each top of a pump counts)
 *   push   both hands low in front, palms down: "get down"
 */

export type DjGesture = 'none' | 'wave' | 'up' | 'pump' | 'clap' | 'point' | 'push' | 'ear';
/** On the wire by index. */
export const DJ_GESTURES: DjGesture[] = ['none', 'wave', 'up', 'pump', 'clap', 'point', 'push', 'ear'];

export interface HandIn {
  /** World position (the palm). */
  x: number;
  y: number;
  z: number;
  /** Finger curls (thumb..pinky, 0 open .. 1 curled), when known. */
  curl?: readonly number[] | null;
  /** The palm's facing, world y component (-1: palm down), when known. */
  palmY?: number | null;
}

export interface GestureIn {
  /** Seconds (any clock that only goes forward). */
  t: number;
  /** Your eyes (world). */
  head: { x: number; y: number; z: number };
  /** Which way you face: forward is (sin yaw, 0, cos yaw). */
  yaw: number;
  l: HandIn | null;
  r: HandIn | null;
}

interface Local {
  x: number;
  y: number;
  z: number;
  curl: readonly number[] | null;
  palmY: number | null;
}

interface Sample {
  t: number;
  l: Local | null;
  r: Local | null;
}

export interface GestureOut {
  g: DjGesture;
  /** How long this gesture's been going (s). */
  held: number;
  /** Where your arms are across the sway (-1 your left .. 1 your right), both hands up. */
  sway: number;
  /** Claps and pump tops so far (they only count up), and when the last clap was (t). */
  claps: number;
  clapAt: number;
  /** Seconds between your last two claps (0: not known yet). */
  clapP: number;
  pumps: number;
  /** World yaw you're pointing along (NaN: not pointing). */
  point: number;
}

/** The thresholds (m, s). */
export const GESTURE = {
  /** Hands this far above your eyes are "up". */
  upY: -0.02,
  /** Hands this close are touching (a clap), and must part this far between claps. */
  clapNear: 0.13,
  clapApart: 0.22,
  /** Claps this close together keep it a clap; the last this recent. */
  clapWindow: 1.6,
  clapRecent: 0.9,
  /** The wave: the arms' middle moves at least this far across over the window. */
  swayRange: 0.1,
  swayWindow: 1.2,
  /** A sway this far out (m from the middle) is a full -1/1. */
  swayFull: 0.28,
  /** A pump: up and down at least this far, two turns in the window, the top above this. */
  pumpAmp: 0.1,
  pumpTop: -0.32,
  /** Pointing: the hand at least this far out from your head (level), held this still. */
  pointReach: 0.45,
  pointStill: 0.1,
  /** Cupped ear: the hand this close to the ear. */
  earNear: 0.14,
  /** Get down: hands this low (and not lower), at least this far forward. */
  pushTop: -0.3,
  pushBottom: -0.95,
  pushFwd: 0.08,
  /** How long a gesture has to be there before it counts, and lingers after (s). */
  settle: 0.08,
  linger: 0.25,
};

const HISTORY = 1.8;

export class GestureReader {
  private hist: Sample[] = [];
  private cur: DjGesture = 'none';
  private curAt = 0;
  private cand: DjGesture = 'none';
  private candAt = 0;
  private lostAt = -Infinity;
  private claps = 0;
  private clapTimes: number[] = [];
  private apart = true;
  private pumps = 0;
  private pumpDir: [number, number] = [0, 0];
  private pumpExt: [number, number] = [NaN, NaN];
  private last: GestureOut = { g: 'none', held: 0, sway: 0, claps: 0, clapAt: -Infinity, clapP: 0, pumps: 0, point: NaN };

  /** Forget everything (you stepped off the booth). */
  reset() {
    this.hist.length = 0;
    this.cur = this.cand = 'none';
    this.clapTimes.length = 0;
    this.apart = true;
    this.pumpDir = [0, 0];
    this.pumpExt = [NaN, NaN];
  }

  get out(): GestureOut {
    return this.last;
  }

  update(i: GestureIn): GestureOut {
    const t = i.t;
    const fx = Math.sin(i.yaw),
      fz = Math.cos(i.yaw);
    // Your right: forward × up.
    const rx = -fz,
      rz = fx;
    const loc = (h: HandIn | null): Local | null => {
      if (!h || !Number.isFinite(h.x)) return null;
      const dx = h.x - i.head.x,
        dy = h.y - i.head.y,
        dz = h.z - i.head.z;
      return { x: dx * rx + dz * rz, y: dy, z: dx * fx + dz * fz, curl: h.curl ?? null, palmY: h.palmY ?? null };
    };
    const s: Sample = { t, l: loc(i.l), r: loc(i.r) };
    this.hist.push(s);
    while (this.hist.length && this.hist[0].t < t - HISTORY) this.hist.shift();
    const { l, r } = s;
    const G = GESTURE;

    // Claps: hands meeting over your head (each meeting counts once; they have to part again).
    if (l && r) {
      const d = Math.hypot(l.x - r.x, l.y - r.y, l.z - r.z);
      const high = l.y > -0.12 && r.y > -0.12;
      if (d > G.clapApart) this.apart = true;
      else if (this.apart && d < G.clapNear && high) {
        this.apart = false;
        this.claps++;
        this.clapTimes.push(t);
      }
    }
    while (this.clapTimes.length && this.clapTimes[0] < t - G.clapWindow) this.clapTimes.shift();
    const lastClap = this.clapTimes.length ? this.clapTimes[this.clapTimes.length - 1] : -Infinity;
    const clapping = this.clapTimes.length >= 2 && t - lastClap < G.clapRecent;

    // Pump tops: a hand turning back down after rising at least pumpAmp, up near your shoulders or higher.
    for (const [k, h] of [l, r].entries()) {
      if (!h) {
        this.pumpDir[k] = 0;
        this.pumpExt[k] = NaN;
        continue;
      }
      const ext = this.pumpExt[k];
      if (!Number.isFinite(ext)) {
        this.pumpExt[k] = h.y;
        continue;
      }
      if (this.pumpDir[k] >= 0) {
        if (h.y > ext) this.pumpExt[k] = h.y;
        else if (ext - h.y > G.pumpAmp * 0.5) {
          // Turned down: a top (if it rose enough to be a pump, and the hand's high enough).
          if (this.pumpDir[k] > 0 && ext > G.pumpTop) this.pumps++;
          this.pumpDir[k] = -1;
          this.pumpExt[k] = h.y;
        } else if (this.pumpDir[k] === 0 && h.y - ext < -G.pumpAmp * 0.5) {
          this.pumpDir[k] = -1;
          this.pumpExt[k] = h.y;
        }
      } else {
        if (h.y < ext) this.pumpExt[k] = h.y;
        else if (h.y - ext > G.pumpAmp) {
          this.pumpDir[k] = 1;
          this.pumpExt[k] = h.y;
        }
      }
    }

    // What it looks like right now, most specific first.
    const want = this.classify(s, clapping);
    // A gesture has to be there a moment before it counts (no flicker), and lingers a moment after.
    if (want !== this.cand) {
      this.cand = want;
      this.candAt = t;
    }
    if (want === this.cur) this.lostAt = -Infinity;
    else if (want !== 'none') {
      if (t - this.candAt >= G.settle) {
        this.cur = want;
        this.curAt = t;
        this.lostAt = -Infinity;
      }
    } else {
      if (!Number.isFinite(this.lostAt)) this.lostAt = t;
      if (t - this.lostAt >= G.linger) {
        this.cur = 'none';
        this.curAt = t;
        this.lostAt = -Infinity;
      }
    }

    let sway = 0;
    if (l && r && l.y > G.upY - 0.1 && r.y > G.upY - 0.1) sway = clamp((l.x + r.x) / 2 / G.swayFull, -1, 1);
    let point = NaN;
    if (this.cur === 'point') {
      const h = this.pointing(s);
      if (h) {
        // The world direction from your head to the hand, level.
        const wx = h.x * rx + h.z * fx,
          wz = h.x * rz + h.z * fz;
        point = Math.atan2(wx, wz);
      } else point = this.last.point;
    }
    const ct = this.clapTimes;
    const clapP = ct.length >= 2 ? ct[ct.length - 1] - ct[ct.length - 2] : 0;
    this.last = { g: this.cur, held: t - this.curAt, sway, claps: this.claps, clapAt: lastClap, clapP, pumps: this.pumps, point };
    return this.last;
  }

  /** The hand that's pointing (head frame), if one is. */
  private pointing(s: Sample): Local | null {
    const G = GESTURE;
    const ok = (h: Local | null, k: 'l' | 'r') => {
      if (!h) return false;
      const reach = Math.hypot(h.x, h.z);
      if (reach < G.pointReach || h.y < -0.55 || h.y > 0.3 || h.z < 0) return false;
      if (h.curl) {
        const others = ((h.curl[2] ?? 0) + (h.curl[3] ?? 0) + (h.curl[4] ?? 0)) / 3;
        if ((h.curl[1] ?? 0) > 0.4 || others < 0.45) return false;
      }
      // Held still for a moment.
      const back = this.hist.filter((q) => q.t >= s.t - 0.25);
      for (const q of back) {
        const p = q[k];
        if (!p || Math.hypot(p.x - h.x, p.y - h.y, p.z - h.z) > G.pointStill) return false;
      }
      return back.length > 0 && s.t - back[0].t >= 0.15;
    };
    const lo = ok(s.l, 'l'),
      ro = ok(s.r, 'r');
    if (lo && ro) return null; // both arms out: that's not pointing at anyone
    return lo ? s.l : ro ? s.r : null;
  }

  private classify(s: Sample, clapping: boolean): DjGesture {
    const G = GESTURE;
    const { l, r, t } = s;
    if (clapping) return 'clap';
    // A hand cupped to your ear: beside your head on its own side, at ear height.
    for (const [h, side] of [
      [l, -1],
      [r, 1],
    ] as const) {
      if (!h) continue;
      const ex = side * 0.085;
      const d = Math.hypot(h.x - ex, h.y + 0.03, h.z + 0.02);
      const cupped = !h.curl || ((h.curl[1] ?? 0) + (h.curl[2] ?? 0) + (h.curl[3] ?? 0)) / 3 < 0.85;
      const onSide = h.x * side > 0.04;
      if (d < G.earNear && onSide && cupped) {
        const other = side < 0 ? r : l;
        // (Not both hands at your head: that's a clap or a stretch.)
        if (!other || Math.hypot(other.x - h.x, other.y - h.y) > 0.3) return 'ear';
      }
    }
    if (this.pointing(s)) return 'point';
    const win = this.hist.filter((q) => q.t >= t - G.swayWindow);
    const up = !!(l && r && l.y > G.upY && r.y > G.upY);
    if (up) {
      // Both up: swaying across (the arms' middle moving side to side, together), or just up.
      let lo = Infinity,
        hi = -Infinity,
        n = 0;
      for (const q of win) {
        if (!q.l || !q.r || q.l.y < G.upY - 0.12 || q.r.y < G.upY - 0.12) continue;
        const m = (q.l.x + q.r.x) / 2;
        lo = Math.min(lo, m);
        hi = Math.max(hi, m);
        n++;
      }
      if (n >= 3 && hi - lo > G.swayRange) return 'wave';
      return 'up';
    }
    // A pump: a hand going up and down (two turns in the window), its top up by your shoulders.
    for (const k of ['l', 'r'] as const) {
      const h = s[k];
      if (!h) continue;
      if (h.curl && ((h.curl[1] ?? 0) + (h.curl[2] ?? 0) + (h.curl[3] ?? 0)) / 3 < 0.45) continue; // an open hand isn't a fist
      let turns = 0,
        dir = 0,
        ext = NaN,
        lo = Infinity,
        hi = -Infinity,
        top = -Infinity;
      for (const q of win) {
        const p = q[k];
        if (!p) continue;
        top = Math.max(top, p.y);
        if (dir === 0) {
          lo = Math.min(lo, p.y);
          hi = Math.max(hi, p.y);
          if (p.y - lo > G.pumpAmp) dir = 1;
          else if (hi - p.y > G.pumpAmp) dir = -1;
          if (dir !== 0) ext = p.y;
        } else if (dir > 0) {
          if (p.y > ext) ext = p.y;
          else if (ext - p.y > G.pumpAmp) {
            turns++;
            dir = -1;
            ext = p.y;
          }
        } else if (p.y < ext) ext = p.y;
        else if (p.y - ext > G.pumpAmp) {
          turns++;
          dir = 1;
          ext = p.y;
        }
      }
      // (A known fist pumps from its first turn; with no fingers to go on, it takes two.)
      if (turns >= (h.curl ? 1 : 2) && top > G.pumpTop) return 'pump';
    }
    // Get down: both hands low in front of you, palms down (when we can tell), held or pressing down.
    if (l && r) {
      const low = (h: Local) => h.y < G.pushTop && h.y > G.pushBottom && h.z > G.pushFwd && (h.palmY === null || h.palmY < -0.4);
      if (low(l) && low(r)) {
        const back = win.filter((q) => q.t >= t - 0.35 && q.l && q.r);
        const pressing = back.length > 1 && back[0].l!.y + back[0].r!.y - (l.y + r.y) > 0.06;
        const held = back.length > 1 && back.every((q) => low(q.l!) && low(q.r!)) && t - back[0].t > 0.25;
        const palms = l.palmY !== null && r.palmY !== null;
        if (pressing || held || palms) return 'push';
      }
    }
    return 'none';
  }
}

function clamp(x: number, a: number, b: number) {
  return Math.max(a, Math.min(b, x));
}
