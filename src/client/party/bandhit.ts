/**
 * Hitting the band's instruments, as numbers (pure: no three.js, no WebAudio;
 * unit tested in tests/bandplay.test.ts):
 *
 * - The drum kit's playing surfaces (`PADS`, in the kit's frame: the drummer
 *   at the origin facing +z, x to his left, y up from the riser): each drum
 *   head and cymbal a disc with a centre, a normal (tilted toward the
 *   drummer like the meshes) and a radius. A right-handed kit, as the
 *   drummer sees it: the hi-hat on his left with the crash above it, the
 *   snare between his knees just left of centre, the kick in the middle with
 *   the two rack toms over it (high left, mid right), the floor tom on his
 *   right under the ride. At a sit-down kit's height for its throne (in VR
 *   the throne seats you: bandplay.ts brings the kit up to your hands).
 * - A strike is swept: the stick tip's (or a fingertip's) path from last
 *   frame to this one is tested against each disc, so a fast stick can't
 *   pass through a drum between two frames. It counts only coming down from
 *   above (the far side of the head never sounds), and only once per pass
 *   through (it re-arms back above the surface).
 * - How loud: the tip's speed into the surface at contact (m/s) sets the
 *   velocity (0..1), which sets volume and brightness; a hit in the outer
 *   ring of a drum is a rimshot, in the middle of the ride its bell.
 * - The stick's rebound: what you see (the tip held on the head as your hand
 *   follows through, and a little bounce back up after each hit).
 * - Strumming a guitar: the pick hand's path across the strings (in the
 *   guitar's frame) plucks each string it crosses, in the order it crosses
 *   them, as hard as it was moving.
 */

export type V3 = { x: number; y: number; z: number };

export type PadKind = 'drum' | 'cymbal' | 'hat';

export interface Pad {
  /** DRUM id (songmaps.ts) for the kit's pieces, 7 the kick. */
  id: number;
  name: string;
  kind: PadKind;
  /** Centre of the playing surface (kit frame), its unit normal, radius (m). */
  c: V3;
  n: V3;
  r: number;
}

/** The kit's pieces as songmaps.ts names them, and the kick. */
export const PAD = { snare: 0, hat: 1, tom1: 2, tom2: 3, floor: 4, crash: 5, ride: 6, kick: 7 } as const;
export const PAD_COUNT = 8;

/** Where the drummer's sticks land (kit frame: +x his left): the heads' and cymbals' centres. */
export const KIT = {
  snare: { x: 0.17, y: 0.7, z: 0.45 },
  hat: { x: 0.46, y: 0.9, z: 0.37 },
  tom1: { x: 0.15, y: 0.92, z: 0.66 },
  tom2: { x: -0.16, y: 0.92, z: 0.66 },
  floor: { x: -0.46, y: 0.66, z: 0.44 },
  crash: { x: 0.56, y: 1.25, z: 0.72 },
  ride: { x: -0.6, y: 1.13, z: 0.62 },
  kick: { x: 0, y: 0.27, z: 0.835 },
};
/** The drum throne's seat (its top over the riser, m): the kit is set up for someone sitting on it. */
export const THRONE_Y = 0.56;
/** The pedals (kit frame, on the riser): the kick's under the right foot, the hi-hat's under the left. */
export const PEDALS = { kick: { x: -0.04, z: 0.42 }, hat: { x: 0.43, z: 0.28 } };
/** Each piece's tilt toward the drummer (radians: its head faces back toward the throne), as the meshes have it, and radius. */
export const TILT = { snare: 0.1, hat: 0.06, tom1: 0.32, tom2: 0.32, floor: 0.05, crash: 0.28, ride: 0.2 };
export const RADIUS = { snare: 0.17, hat: 0.17, tom1: 0.13, tom2: 0.14, floor: 0.19, crash: 0.22, ride: 0.25, kick: 0.255 };
/** On the ride, a hit this close to the middle (a fraction of its radius) is on the bell. */
export const BELL = 0.3;

/** A head at `c` tilted by `t` toward the drummer at the origin (and a hair up toward his chest): its normal. */
export function tiltToward(c: V3, t: number): V3 {
  const d = Math.hypot(c.x, c.z) || 1;
  const s = Math.sin(t);
  return { x: (-c.x / d) * s, y: Math.cos(t), z: (-c.z / d) * s };
}

export const PADS: readonly Pad[] = [
  { id: PAD.snare, name: 'snare', kind: 'drum', c: KIT.snare, n: tiltToward(KIT.snare, TILT.snare), r: RADIUS.snare },
  { id: PAD.hat, name: 'hi-hat', kind: 'hat', c: KIT.hat, n: tiltToward(KIT.hat, TILT.hat), r: RADIUS.hat },
  { id: PAD.tom1, name: 'high tom', kind: 'drum', c: KIT.tom1, n: tiltToward(KIT.tom1, TILT.tom1), r: RADIUS.tom1 },
  { id: PAD.tom2, name: 'mid tom', kind: 'drum', c: KIT.tom2, n: tiltToward(KIT.tom2, TILT.tom2), r: RADIUS.tom2 },
  { id: PAD.floor, name: 'floor tom', kind: 'drum', c: KIT.floor, n: tiltToward(KIT.floor, TILT.floor), r: RADIUS.floor },
  { id: PAD.crash, name: 'crash', kind: 'cymbal', c: KIT.crash, n: tiltToward(KIT.crash, TILT.crash), r: RADIUS.crash },
  { id: PAD.ride, name: 'ride', kind: 'cymbal', c: KIT.ride, n: tiltToward(KIT.ride, TILT.ride), r: RADIUS.ride },
  // The kick's front head faces the crowd (+z): only its pedal plays it, but a hand can thump it.
  { id: PAD.kick, name: 'kick', kind: 'drum', c: KIT.kick, n: { x: 0, y: 0, z: 1 }, r: RADIUS.kick },
];

/** Re-arms this far above a surface (m), so a tip resting on a head doesn't chatter. */
export const ARM = 0.004;
/** Below this speed into the surface (m/s) it's a touch, not a hit. */
export const MIN_SPEED = 0.18;
/** A hit in the outer part of a drum's head (this fraction of its radius and out) is a rimshot. */
export const RIM = 0.86;
/** How far past the edge still catches the rim (m). */
const EDGE = 0.012;
/** Tips more than this far behind the surface aren't over it (the other side of the kit). */
const DEPTH = 0.09;

/** Velocity 0..1 from the tip's speed into the surface (m/s): sticks hit far faster than hands do. */
export function hitVelocity(speed: number, hand = false): number {
  const full = hand ? 3.2 : 6.5;
  if (!(speed >= MIN_SPEED)) return 0;
  const v = (speed - MIN_SPEED) / (full - MIN_SPEED);
  return Math.min(1, Math.max(0.06, 0.06 + 0.94 * Math.min(1, v) ** 0.7));
}

/** One stick (or fingertip): where it was, and which surfaces it's armed over (above them). */
export interface Striker {
  has: boolean;
  x: number;
  y: number;
  z: number;
  /** Per pad: above it (armed), and the time of its last hit there (s). */
  above: Uint8Array;
  last: Float32Array;
  hand: boolean;
}

export const newStriker = (hand = false): Striker => ({ has: false, x: 0, y: 0, z: 0, above: new Uint8Array(PAD_COUNT).fill(1), last: new Float32Array(PAD_COUNT).fill(-9), hand });

export interface Hit {
  pad: number;
  /** 0..1. */
  vel: number;
  rim: boolean;
  /** Speed into the surface (m/s), and where it met it (0..1 of the way along this frame's path). */
  speed: number;
  s: number;
  /** Distance from the centre (m). */
  rho: number;
}

export const newHit = (): Hit => ({ pad: -1, vel: 0, rim: false, speed: 0, s: 0, rho: 0 });

/** Signed height of a point over a pad's surface (m, along its normal). */
export function heightOver(p: Pad, x: number, y: number, z: number): number {
  return (x - p.c.x) * p.n.x + (y - p.c.y) * p.n.y + (z - p.c.z) * p.n.z;
}

/** Distance from a pad's axis (m). */
export function radialOver(p: Pad, x: number, y: number, z: number): number {
  const dx = x - p.c.x,
    dy = y - p.c.y,
    dz = z - p.c.z;
  const h = dx * p.n.x + dy * p.n.y + dz * p.n.z;
  const rx = dx - h * p.n.x,
    ry = dy - h * p.n.y,
    rz = dz - h * p.n.z;
  return Math.sqrt(rx * rx + ry * ry + rz * rz);
}

/**
 * The tip's swept path from (x0,y0,z0) to (x1,y1,z1) over `dt` s against a
 * pad: where it crosses the surface coming down (0..1 along the path), or -1.
 */
export function sweep(p: Pad, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const d0 = heightOver(p, x0, y0, z0),
    d1 = heightOver(p, x1, y1, z1);
  if (!(d0 > 0 && d1 <= 0)) return -1;
  const s = d0 / (d0 - d1);
  const rho = radialOver(p, x0 + (x1 - x0) * s, y0 + (y1 - y0) * s, z0 + (z1 - z0) * s);
  return rho <= p.r + EDGE ? s : -1;
}

/**
 * Steps a striker to its new tip position (kit frame) at time `now`; writes
 * the first surface it hit this frame into `out` (pad -1: none). The kick's
 * front head counts only for hands. Allocation-free.
 */
export function strike(st: Striker, present: boolean, x: number, y: number, z: number, dt: number, now: number, out: Hit, pads: readonly Pad[] = PADS): Hit {
  out.pad = -1;
  if (!present) {
    st.has = false;
    st.above.fill(1);
    return out;
  }
  if (!st.has) {
    st.has = true;
    st.x = x;
    st.y = y;
    st.z = z;
    // Coming into the kit: armed over whatever it's above.
    for (let i = 0; i < pads.length; i++) st.above[i] = heightOver(pads[i], x, y, z) > ARM ? 1 : 0;
    return out;
  }
  let best = 2;
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p.id === PAD.kick && !st.hand) continue;
    const h1 = heightOver(p, x, y, z);
    if (st.above[i]) {
      const s = sweep(p, st.x, st.y, st.z, x, y, z);
      if (s >= 0) {
        const h0 = heightOver(p, st.x, st.y, st.z);
        const speed = (h0 - h1) / Math.max(1e-3, dt);
        const vel = hitVelocity(speed, st.hand);
        // A touch (too slow) still disarms: it's on the surface now.
        st.above[i] = 0;
        if (vel > 0 && now - st.last[i] > 0.035 && s < best) {
          best = s;
          const rho = radialOver(p, st.x + (x - st.x) * s, st.y + (y - st.y) * s, st.z + (z - st.z) * s);
          out.pad = p.id;
          out.vel = vel;
          out.speed = speed;
          out.s = s;
          out.rho = rho;
          // The edge of a drum: a rimshot; the middle of the ride: its bell.
          out.rim = p.kind === 'drum' ? rho >= p.r * RIM : p.id === PAD.ride && rho <= p.r * BELL;
        }
        continue;
      }
    }
    // Re-arms once it's back above (and not round the back of it).
    if (h1 > ARM) st.above[i] = 1;
    else if (h1 < -DEPTH || radialOver(p, x, y, z) > p.r + 0.05) st.above[i] = h1 > 0 ? 1 : 0;
  }
  if (out.pad >= 0) st.last[out.pad] = now;
  st.x = x;
  st.y = y;
  st.z = z;
  return out;
}

/**
 * How far a stick tip is shown above where the hand puts it (m, along the
 * pad's normal) `t` s after a hit of velocity `vel`: it comes off the head in
 * a quick bounce and settles.
 */
export function rebound(t: number, vel: number): number {
  if (!(t >= 0) || t > 0.35) return 0;
  return 0.035 * vel * Math.sin(Math.min(Math.PI, (t / 0.16) * Math.PI)) * Math.exp(-t * 6);
}

/** A cymbal's wobble after a hit: tilt angle (radians) `t` s after a hit of `vel` (a slow, swinging decay). */
export function wobble(t: number, vel: number): number {
  if (!(t >= 0) || t > 4) return 0;
  return 0.22 * vel * Math.exp(-t * 1.3) * Math.sin(t * 2 * Math.PI * 2.6);
}

/** A drum head's flutter after a hit (m, at its centre). */
export function flutter(t: number, vel: number): number {
  if (!(t >= 0) || t > 0.5) return 0;
  return 0.004 * vel * Math.exp(-t * 14) * Math.cos(t * 2 * Math.PI * 38);
}

// --- The guitar ---------------------------------------------------------------------------

/**
 * The guitar's frame: its body's centre at the origin, +x along the neck to
 * the headstock, +y across the strings toward the low E (up, as it's held),
 * +z out of its top. The strings over the body, 10.5 mm apart.
 */
export const GUITAR = {
  /** String heights across the top, low E (0) to high E (5). */
  string: (k: number) => (2.5 - k) * 0.0105,
  /** Where a pick crosses the strings: from the bridge to the end of the neck, just over the top. */
  strum: { x0: -0.16, x1: 0.13, z0: -0.025, z1: 0.07, y: 0.075 },
  /** The neck: from where it meets the body to the nut (along +x), and how close a hand has to be to fret it. */
  neck: { x0: 0.2, x1: 0.78, near: 0.11 },
  /** Standard tuning (MIDI). */
  open: [40, 45, 50, 55, 59, 64] as readonly number[],
};

export interface Pick {
  has: boolean;
  y: number;
  /** Was in the strum zone last frame. */
  inZone: boolean;
  /** Last pluck of each string (s), so one string isn't plucked twice by one wobble. */
  last: Float32Array;
}

export const newPick = (): Pick => ({ has: false, y: 0, inZone: false, last: new Float32Array(6).fill(-9) });

export interface Strum {
  /** Bit k set: string k was plucked (in `order`). */
  mask: number;
  /** The strings in the order they were crossed (count `n`). */
  order: Int8Array;
  n: number;
  /** Down (toward the high strings) or up. */
  down: boolean;
  /** 0..1, from the pick's speed across the strings. */
  vel: number;
  speed: number;
}

export const newStrum = (): Strum => ({ mask: 0, order: new Int8Array(6), n: 0, down: true, vel: 0, speed: 0 });

/** Velocity 0..1 from a pick's speed across the strings (m/s): a slow brush is soft, a hard strum loud. */
export function strumVelocity(speed: number): number {
  if (!(speed > 0.05)) return 0;
  return Math.min(1, 0.12 + 0.88 * Math.min(1, (speed - 0.05) / 2.2) ** 0.75);
}

/**
 * Steps the pick hand to (x, y, z) in the guitar's frame: every string it
 * crossed this frame (inside the strum zone) goes into `out`. Allocation-free.
 */
export function strumStep(pk: Pick, present: boolean, x: number, y: number, z: number, dt: number, now: number, out: Strum): Strum {
  out.mask = 0;
  out.n = 0;
  const Z = GUITAR.strum;
  const inZone = present && x >= Z.x0 && x <= Z.x1 && z >= Z.z0 && z <= Z.z1 && Math.abs(y) <= Z.y;
  if (inZone && pk.has && pk.inZone && y !== pk.y) {
    const down = y < pk.y;
    const lo = Math.min(y, pk.y),
      hi = Math.max(y, pk.y);
    const speed = Math.abs(y - pk.y) / Math.max(1e-3, dt);
    for (let j = 0; j < 6; j++) {
      // Crossed in order: down the strings (low E first) going down, up from the high E.
      const k = down ? j : 5 - j;
      const sy = GUITAR.string(k);
      if (sy > lo && sy <= hi && now - pk.last[k] > 0.03) {
        out.order[out.n++] = k;
        out.mask |= 1 << k;
        pk.last[k] = now;
      }
    }
    out.down = down;
    out.speed = speed;
    out.vel = strumVelocity(speed);
    if (out.vel <= 0) {
      out.mask = 0;
      out.n = 0;
    }
  }
  pk.has = present;
  pk.inZone = inZone;
  pk.y = y;
  return out;
}

/** Where along the neck a fretting hand at (x, y, z) (guitar frame) is: 0 at the nut .. 1 where it meets the body; -1 off the neck. */
export function neckPlace(x: number, y: number, z: number): number {
  const N = GUITAR.neck;
  if (x < N.x0 - 0.03 || x > N.x1 + 0.06) return -1;
  if (Math.hypot(y, z) > N.near) return -1;
  return Math.min(1, Math.max(0, (N.x1 - x) / (N.x1 - N.x0)));
}
