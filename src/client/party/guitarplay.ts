/**
 * Playing the guitar for real (pure; tests in tests/guitarplay.test.ts):
 * bandplay.ts feeds it your hands in the guitar's frame (bandhit.ts GUITAR:
 * x along the neck toward the headstock, y across the strings toward the low
 * E, z out of the top; the strings lie in the plane z = `STRINGS.z`).
 *
 * - Picking and strumming (`pickStep`): each string is plucked when the pick
 *   (between your thumb and index finger) crosses it at the strings' depth:
 *   through the plane, not over it, between the bridge and the end of the
 *   neck. A sweep across all six is a strum, down (low E first) or up; a
 *   small move over one string picks just that one; each as hard as the pick
 *   was moving across it, in the order it crossed them.
 * - Palm muting (`palmMuted`): the heel of your strumming hand resting on the
 *   strings by the bridge: every note short and thumpy.
 * - The fretting hand: where your index finger is along the neck is the fret
 *   (`fretAt`: real fret spacing), a barre chord there (`barre`: the E shape,
 *   its root on the low E at that fret; at the nut, the open E shapes). Its
 *   kind: with hand tracking by how many fingers you press down
 *   (`fingerQuality`: one a power chord, two minor, three major, all four a
 *   seventh); otherwise the chord the song's key makes on that root
 *   (`diatonic`), the trigger adding the seventh. A flat hand resting on the
 *   strings mutes them; no hand near the neck and the open strings ring.
 * - Changing chord or lifting the hand stops the fretted notes ringing
 *   (`toDamp`), as lifting real fingers does.
 */

import { GUITAR } from './bandhit';
import { fretAt, fretDist } from './bandmotion';

/** The strings' plane over the body, the pick's reach through it (m below and above), where along them they can be played (x). */
export const STRINGS = { z: 0.031, below: 0.016, above: 0.009, x0: -0.165, x1: GUITAR.neck.x1 - 0.02 };

/** A string's height across the top (low E 0 .. high E 5). */
export const stringY = (k: number) => GUITAR.string(k);

export interface Picker {
  has: boolean;
  x: number;
  y: number;
  z: number;
  /** Last pluck of each string (s), so one wobble over a string doesn't pluck it twice. */
  last: Float32Array;
}

export const newPicker = (): Picker => ({ has: false, x: 0, y: 0, z: 0, last: new Float32Array(6).fill(-9) });

export interface Picked {
  /** How many strings were crossed this step, which (in the order crossed), each one's velocity (0..1). */
  n: number;
  order: Int8Array;
  vel: Float32Array;
  /** Toward the high strings (a downstroke) or the low ones. */
  down: boolean;
  /** The pick's speed across the strings (m/s). */
  speed: number;
}

export const newPicked = (): Picked => ({ n: 0, order: new Int8Array(6), vel: new Float32Array(6), down: true, speed: 0 });

/** Velocity 0..1 from the pick's speed across a string (m/s): a slow brush soft, a hard strum loud. */
export function pickVelocity(speed: number): number {
  if (!(speed > 0.04)) return 0;
  return Math.min(1, 0.1 + 0.9 * Math.min(1, (speed - 0.04) / 2.0) ** 0.7);
}

/**
 * The pick to (x, y, z) in the guitar's frame (present or not) over `dt` s at
 * `now`: every string it crossed at the strings' depth goes into `out`, in
 * order. No allocation.
 */
export function pickStep(pk: Picker, present: boolean, x: number, y: number, z: number, dt: number, now: number, out: Picked): Picked {
  out.n = 0;
  if (present && pk.has) {
    const dy = y - pk.y;
    out.down = dy < 0;
    out.speed = Math.abs(dy) / Math.max(1e-3, dt);
    if (dy !== 0) {
      // Each string the segment crosses (in the order it crosses them): plucked if the pick was in the strings' depth there.
      for (let j = 0; j < 6; j++) {
        const k = out.down ? j : 5 - j;
        const sy = stringY(k);
        const s = (sy - pk.y) / dy;
        if (!(s > 0 && s <= 1)) continue;
        const cx = pk.x + (x - pk.x) * s,
          cz = pk.z + (z - pk.z) * s;
        if (cx < STRINGS.x0 || cx > STRINGS.x1) continue;
        if (cz < STRINGS.z - STRINGS.below || cz > STRINGS.z + STRINGS.above) continue;
        if (now - pk.last[k] < 0.035) continue;
        const v = pickVelocity(out.speed);
        if (v <= 0) continue;
        pk.last[k] = now;
        out.order[out.n] = k;
        out.vel[out.n] = v;
        out.n++;
      }
    }
  }
  pk.has = present;
  pk.x = x;
  pk.y = y;
  pk.z = z;
  return out;
}

/** Is the strumming hand's palm (guitar frame) resting on the strings by the bridge (a palm mute)? */
export function palmMuted(x: number, y: number, z: number): boolean {
  return x > -0.215 && x < -0.12 && Math.abs(y) < 0.055 && z > STRINGS.z - 0.01 && z < STRINGS.z + 0.045;
}

// --- The fretting hand ------------------------------------------------------------------------

/** The fret a finger at `x` along the neck (guitar frame) holds: the fret just past it toward the body (0 at or behind the nut). */
export function fretUnder(x: number): number {
  const d = GUITAR.neck.x1 - x;
  if (d <= 0.004) return 0;
  return Math.min(15, Math.ceil(fretAt(d) - 0.08));
}

/** Where (guitar x) a finger sits to hold fret `f` (just behind it, toward the nut). */
export const fretX = (f: number) => GUITAR.neck.x1 - fretDist(Math.max(0, f - 0.35));

export type Quality = 'power' | 'maj' | 'min' | '7' | 'm7';

/** The E shape's frets above the barre for each kind, low E first (-1: not played). */
const SHAPES: Record<Quality, readonly number[]> = {
  maj: [0, 2, 2, 1, 0, 0],
  min: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  power: [0, 2, 2, -1, -1, -1],
};

/** A barre chord (E shape) at `fret` (0: open) of kind `q`, MIDI per string into `out` (-1 not played). */
export function barre(fret: number, q: Quality, out: Int16Array | number[]): Int16Array | number[] {
  const s = SHAPES[q];
  for (let k = 0; k < 6; k++) out[k] = s[k] < 0 ? -1 : GUITAR.open[k] + fret + s[k];
  return out;
}

/** The root (pitch class) of the barre at `fret`: the low E string's note there. */
export const barreRoot = (fret: number) => (4 + fret) % 12;

/**
 * What the fretting fingers say (hand tracking; curls 0 straight .. 1
 * curled, thumb first): how many of index, middle, ring and little finger
 * press down (one: a power chord; two: minor; three: major; four: a
 * seventh), or 'flat' (all straight: the hand laid on the strings, muting
 * them), or null (can't tell: the key decides).
 */
export function fingerQuality(curl: ArrayLike<number>): Quality | 'flat' | null {
  let down = 0,
    flat = 0;
  for (let i = 1; i <= 4; i++) {
    if (curl[i] > 0.5) down++;
    else if (curl[i] < 0.22) flat++;
  }
  if (flat === 4) return 'flat';
  // (In between, a finger neither pressed nor straight: unsure.)
  if (down + flat < 4) return null;
  return down === 1 ? 'power' : down === 2 ? 'min' : down === 3 ? 'maj' : down === 4 ? '7' : null;
}

/** The chord a key makes on `root` (pc): minor on its ii, iii, vi in a major key (and their like in a minor one), else major. */
export function diatonic(root: number, key: { tonic: number; minor: boolean }): 'maj' | 'min' {
  const deg = (((root - key.tonic) % 12) + 12) % 12;
  // A minor key's chords are its relative major's.
  const d = key.minor ? (deg + 9) % 12 : deg;
  return d === 2 || d === 4 || d === 9 ? 'min' : 'maj';
}

/**
 * Which strings to stop (bits) when the fretting changes from `was` to `now`
 * (MIDI per string, -1 unplayed): a string ringing a fretted note whose
 * fretting changed (lifted, moved, or now not played) stops; an open string
 * ringing open stays.
 */
export function toDamp(was: ArrayLike<number>, now: ArrayLike<number>, ringing: ArrayLike<number>): number {
  let mask = 0;
  for (let k = 0; k < 6; k++) {
    const r = ringing[k];
    if (r < 0) continue;
    const fretted = r !== GUITAR.open[k];
    if (fretted && now[k] !== was[k]) mask |= 1 << k;
  }
  return mask;
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** A chord's name: its root and kind (E5, Am, G7, Bm7). */
export const qualityName = (root: number, q: Quality) => NAMES[((root % 12) + 12) % 12] + (q === 'power' ? '5' : q === 'maj' ? '' : q === 'min' ? 'm' : q);
