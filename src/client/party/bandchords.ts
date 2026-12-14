/**
 * The guitar's chords, kept easy and musical (pure; tests/bandplay.test.ts):
 *
 * - The song's key, from its maps (songmaps.ts: the strongest note of each
 *   beat's chord, and the bass notes), by matching the notes' weights against
 *   the major and minor key profiles (Krumhansl–Kessler).
 * - Where your fretting hand is on the neck picks one of six chords in that
 *   key (from the nut: I IV V vi ii iii in a major key; i VI III VII iv v in
 *   a minor one). No hand on the neck: the chord the band's playing now.
 * - Each chord as six strings in standard tuning: an open-position shape
 *   (every string the nearest chord note within four frets of open), its
 *   root in the bass (the strings below the lowest root are left unplayed).
 */

export interface Key {
  /** Tonic pitch class 0..11 (0 = C), and minor. */
  tonic: number;
  minor: boolean;
}

export interface Chord {
  root: number;
  minor: boolean;
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(w: ArrayLike<number>, prof: number[], shift: number): number {
  let mw = 0,
    mp = 0;
  for (let i = 0; i < 12; i++) {
    mw += w[i];
    mp += prof[i];
  }
  mw /= 12;
  mp /= 12;
  let num = 0,
    dw = 0,
    dp = 0;
  for (let i = 0; i < 12; i++) {
    const a = w[(i + shift) % 12] - mw,
      b = prof[i] - mp;
    num += a * b;
    dw += a * a;
    dp += b * b;
  }
  return dw > 0 && dp > 0 ? num / Math.sqrt(dw * dp) : 0;
}

/** The key that best fits a pitch-class weighting (12 values). */
export function keyOfWeights(w: ArrayLike<number>): Key {
  let best = -Infinity,
    key: Key = { tonic: 0, minor: false };
  for (let t = 0; t < 12; t++)
    for (const minor of [false, true]) {
      const c = corr(w, minor ? MINOR : MAJOR, t);
      if (c > best + 1e-9) {
        best = c;
        key = { tonic: t, minor };
      }
    }
  return key;
}

/** A song's key from its maps (the chord colour per beat, the bass notes), or C major with nothing to go on. */
export function songKey(m: { chord: ArrayLike<number>; bassNote: ArrayLike<number> } | null): Key {
  if (!m) return { tonic: 0, minor: false };
  const w = new Float64Array(12);
  for (let i = 0; i < m.chord.length; i++) w[m.chord[i] % 12] += 1;
  for (let i = 0; i < m.bassNote.length; i++) w[m.bassNote[i] % 12] += 0.7;
  let n = 0;
  for (let i = 0; i < 12; i++) n += w[i];
  return n > 0 ? keyOfWeights(w) : { tonic: 0, minor: false };
}

/** Scale degrees (semitones from the tonic) and qualities of the six chords, nut first. */
const MAJOR_CHORDS: [number, boolean][] = [
  [0, false],
  [5, false],
  [7, false],
  [9, true],
  [2, true],
  [4, true],
];
const MINOR_CHORDS: [number, boolean][] = [
  [0, true],
  [8, false],
  [3, false],
  [10, false],
  [5, true],
  [7, true],
];
export const NECK_CHORDS = 6;

/** The chord for a place on the neck (0 nut .. 1 body; outside: the first) in `key`. */
export function neckChord(place: number, key: Key, out: Chord = { root: 0, minor: false }): Chord {
  const list = key.minor ? MINOR_CHORDS : MAJOR_CHORDS;
  const i = Math.max(0, Math.min(NECK_CHORDS - 1, Math.floor(Math.max(0, place) * NECK_CHORDS)));
  const [deg, minor] = list[i];
  out.root = (key.tonic + deg) % 12;
  out.minor = minor;
  return out;
}

/** Of the six chords in `key`, the one built on pitch class `pc` (the band's chord now), else the tonic chord. */
export function chordOn(pc: number, key: Key, out: Chord = { root: 0, minor: false }): Chord {
  const list = key.minor ? MINOR_CHORDS : MAJOR_CHORDS;
  for (const [deg, minor] of list)
    if ((key.tonic + deg) % 12 === ((pc % 12) + 12) % 12) {
      out.root = (key.tonic + deg) % 12;
      out.minor = minor;
      return out;
    }
  out.root = key.tonic;
  out.minor = key.minor;
  return out;
}

/** A chord as one small number (0..23: root × 2 + minor), for the wire. */
export const chordId = (c: Chord) => c.root * 2 + (c.minor ? 1 : 0);
export const chordFromId = (id: number): Chord => ({ root: (id >> 1) % 12, minor: (id & 1) === 1 });

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const chordName = (c: Chord) => NAMES[c.root] + (c.minor ? 'm' : '');

/**
 * The chord on six strings (MIDI per string, low E first; -1: not played)
 * from `open` tuning. Writes into `out` (no allocation).
 */
export function voicing(c: Chord, out: Int16Array | number[], open: readonly number[] = [40, 45, 50, 55, 59, 64]): Int16Array | number[] {
  const third = c.minor ? 3 : 4;
  let bass = -1;
  for (let s = 0; s < 6; s++) {
    let note = -1;
    for (let f = 0; f <= 4; f++) {
      const iv = (((open[s] + f - c.root) % 12) + 12) % 12;
      if (iv === 0 || iv === third || iv === 7) {
        note = open[s] + f;
        break;
      }
    }
    out[s] = note;
    if (bass < 0 && note >= 0 && note % 12 === c.root) bass = s;
  }
  // The root in the bass: strings below the lowest root stay quiet (but never more than two).
  if (bass > 0 && bass <= 2) for (let s = 0; s < bass; s++) out[s] = -1;
  return out;
}
