/**
 * How the band's players move in time with the song (pure: no three.js, no
 * allocation per call; tests/bandmotion.test.ts). party/bandpose.ts turns
 * these numbers into bones; the music's own maps (songmaps.ts: the strikes
 * each of the drummer's hands plays, the kicks, the bass and keys onsets,
 * the chord per beat) say when.
 *
 * - A drum stroke (`stroke`) the way a drummer plays one: the stick comes
 *   down fast (a downstroke of a tenth of a second or less, whatever the
 *   tempo: it never floats down onto the head), lands exactly on the hit you
 *   hear, bounces straight back up (the rebound), rises on toward the height
 *   of the next stroke (an accent from higher up, a ghost note from just
 *   over the head; fast notes from lower: there's no time to go high), the
 *   wrist cocking back a touch at the top just before it comes down again,
 *   and travels over to the next drum while it's up. Long rests hover.
 * - A pedal (`pedal`): the foot's toe down onto the pedal on each kick, the
 *   beater buried a moment, the foot back up ready for the next.
 * - The body's groove (`groove`): a bob that comes a moment after each beat
 *   (the body follows the music, it doesn't lead it), heavier on the 1 and
 *   3; a nod a little after that; a sway over two bars; a weight shift from
 *   foot to foot every two beats; breathing. Each player their own lag,
 *   size and phase (`seed`): never three copies of one loop.
 * - Strumming (`strumPlan`, `strumAt`): the strumming hand never stops,
 *   down on each eighth and up on each "and", passing the strings exactly
 *   on the eighths the guitar sounds (the bass onsets, moved onto them) and
 *   swinging just clear of them on the rest (ghost strokes).
 * - The fretting hand (`chordShape`, `fretX`): where on the neck a chord is
 *   played (an open chord at the nut, else a barre with its root on the low E
 *   or the A string, whichever is lower down the neck) and the shape of the
 *   fingers for it.
 * - The keys (`keysVoicing`, `keysNote`): the left hand's triad for each
 *   chord, the inversion nearest the last (the hand barely moves, as a
 *   player's does), the right hand's notes walking over the chord's tones.
 * - Where they look (`lookAt`): mostly at what they're playing, up at the
 *   crowd, now and then at each other, changing every bar or two.
 */

/** Index of the last entry ≤ t in an ascending array (-1 if none). */
export function lastIndex(a: ArrayLike<number>, t: number): number {
  let lo = 0,
    hi = a.length - 1,
    r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (a[m] <= t) {
      r = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return r;
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
export const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

// --- Drum strokes ------------------------------------------------------------------------

export const STROKE = {
  /** Tip height (m) a ghost note, a plain stroke and an accent start from. */
  ghost: 0.05,
  normal: 0.15,
  accent: 0.3,
  /** Fast notes start lower: at most this much height per second of gap (m/s). */
  perGap: 0.55,
  /** Never lower than this (m). */
  least: 0.035,
  /** The downstroke: this share of the gap, within these limits (s). */
  down: 0.36,
  downMin: 0.045,
  downMax: 0.11,
  /** The rebound off the head: back up within this long (s), or this share of the time there is. */
  rebound: 0.16,
  reboundShare: 0.55,
  /** At the top the wrist cocks back this much higher just before the downstroke. */
  cock: 0.1,
  /** Hovering over the drums (nothing to play for a while), this high (m); a rest longer than `rest` s hovers. */
  idle: 0.08,
  rest: 1.4,
  /** Rising from a hover into the first stroke takes this long (s) before its downstroke. */
  prep: 0.28,
};

export interface Stroke {
  /** The tip's height over the surface it's playing (m): 0 at the instant of each strike. */
  h: number;
  /** Its speed toward the surface (m/s; + down). */
  v: number;
  /** The last strike (-1 none), and how far the stick has gone from its drum toward the next one's (0..1). */
  i: number;
  travel: number;
  /** The next stroke's size (0 ghost .. 0.5 plain .. 1 accent): a big one is played more from the arm. */
  big: number;
  /** Seconds since the last strike and until the next (Infinity: none). */
  since: number;
  until: number;
}

export const newStroke = (): Stroke => ({ h: 0, v: 0, i: -1, travel: 0, big: 0.5, since: Infinity, until: Infinity });

/** How high (m) a stroke of `accent` (0 ghost, 0.5 plain, 1 accent) starts with `gap` s since the last. */
export function strokeHeight(accent: number, gap: number): number {
  const a = clamp01(accent);
  const want = a < 0.5 ? STROKE.ghost + (STROKE.normal - STROKE.ghost) * (a / 0.5) : STROKE.normal + (STROKE.accent - STROKE.normal) * ((a - 0.5) / 0.5);
  const cap = Number.isFinite(gap) ? Math.max(STROKE.least, gap * STROKE.perGap) : Infinity;
  return Math.min(want, cap);
}

/** The downstroke's length (s) for a gap of `gap` s. */
export const downTime = (gap: number) => (Number.isFinite(gap) ? Math.min(STROKE.downMax, Math.max(STROKE.downMin, gap * STROKE.down)) : STROKE.downMax);

function strokeH(t0: number, t1: number, T: number, H: number): number {
  const gap = t1 - t0;
  const D = downTime(gap);
  const top = H * (1 + STROKE.cock);
  const until = t1 - T;
  if (until <= D) {
    // The downstroke: from the top, faster and faster, onto the head.
    const q = 1 - until / D;
    return top * (1 - q * q);
  }
  const since = T - t0;
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || gap > STROKE.rest) {
    // Hovering: a rebound to the hover height after the last, a rise toward the next.
    let h = STROKE.idle;
    // (Off the last strike: the rebound up to the hover.)
    if (Number.isFinite(t0) && since < STROKE.rebound) h = STROKE.idle * (1 - (1 - since / STROKE.rebound) ** 3);
    if (Number.isFinite(t1)) {
      const k = smooth(1 - (until - D) / STROKE.prep);
      h += (top - h) * k;
    }
    return h;
  }
  // Up: the rebound off the head (quick), on up to the top for the next, cocking back at the end.
  const span = Math.max(1e-3, gap - D);
  const r = clamp01(since / Math.max(1e-3, Math.min(STROKE.rebound, span * STROKE.reboundShare)));
  const c = STROKE.cock / (1 + STROKE.cock);
  return top * ((1 - (1 - r) ** 3) * (1 - c) + c * clamp01(since / span));
}

/**
 * One hand's stick over its strikes (`hits`, ascending s; `accent` each one's
 * size, or null: all plain) at song time `T`, into `out`.
 */
export function stroke(hits: ArrayLike<number>, accent: ArrayLike<number> | null, T: number, out: Stroke): Stroke {
  const i = lastIndex(hits, T);
  const t0 = i >= 0 ? hits[i] : -Infinity;
  const t1 = i + 1 < hits.length ? hits[i + 1] : Infinity;
  const accNext = accent && i + 1 < accent.length ? accent[i + 1] : 0.5;
  const H = strokeHeight(accNext, t1 - t0);
  out.h = Math.max(0, strokeH(t0, t1, T, H));
  const dt = 0.002;
  // (Its speed: the same curve a moment on, unless that's past the next strike.)
  const h2 = T + dt < t1 ? Math.max(0, strokeH(t0, t1, T + dt, H)) : 0;
  out.v = (out.h - h2) / dt;
  out.i = i;
  out.since = T - t0;
  out.until = t1 - T;
  out.big = accNext;
  const gap = t1 - t0;
  if (!Number.isFinite(gap)) out.travel = Number.isFinite(t1) ? smooth(1 - (out.until - downTime(gap)) / STROKE.prep) : 0;
  else {
    const span = Math.max(1e-3, gap - downTime(gap));
    out.travel = smooth(out.since / (span * 0.85));
  }
  return out;
}

/** A pedal foot over its kicks at `T`: 1 with the beater against the head (each kick), 0 right up; the speed of it. */
export function pedal(kicks: ArrayLike<number>, T: number, out: Stroke): number {
  stroke(kicks, null, T, out);
  return 1 - Math.min(1, out.h / (STROKE.normal * (1 + STROKE.cock)));
}

// --- The body's groove ------------------------------------------------------------------------

export interface Groove {
  /** A bob down (0..1) a moment after each beat, heavier on the 1 and 3. */
  bob: number;
  /** The head's nod (0..1), a little after the bob. */
  nod: number;
  /** A sway side to side over two bars (-1..1). */
  sway: number;
  /** Weight from foot to foot every two beats (-1 on the right .. 1 on the left), held, then moved. */
  shift: number;
  /** Breathing (-1..1). */
  breathe: number;
  /** Where in the bar (0..4 beats) and which beat. */
  inBar: number;
}

export const newGroove = (): Groove => ({ bob: 0, nod: 0, sway: 0, shift: 0, breathe: 0, inBar: 0 });

/** How a player grooves: their lag behind the beat (s), the bob's length (s), each beat's weight, the sway's phase. */
export interface GrooveStyle {
  lag: number;
  tau: number;
  /** Extra lag on the nod (s). */
  nodLag: number;
  /** Each beat of the bar's weight (the 1 .. the 4). */
  weights: readonly [number, number, number, number];
  phase: number;
  /** Breaths per second. */
  breath: number;
}

/** The bump a body gives `s` s after the beat (0 before it, up to 1 at `tau`, then easing away). */
export function bump(s: number, tau: number): number {
  if (!(s > 0)) return 0;
  const x = s / tau;
  return x * Math.exp(1 - x);
}

/** The groove at song time `T` (beats `beat` s long), for a player of `style`. Time `t` (s) for breathing. */
export function groove(T: number, beat: number, style: GrooveStyle, t: number, out: Groove): Groove {
  const b = T / beat;
  const n = Math.floor(b);
  const inBar = ((n % 4) + 4) % 4;
  out.inBar = inBar + (b - n);
  // A bump from this beat (its own weight), and the tail of the last one's.
  const s = (b - n) * beat;
  const w = style.weights[inBar],
    wPrev = style.weights[(inBar + 3) % 4];
  out.bob = Math.min(1, w * bump(s - style.lag, style.tau) + wPrev * bump(s + beat - style.lag, style.tau));
  const nl = style.lag + style.nodLag;
  out.nod = Math.min(1, w * bump(s - nl, style.tau * 1.15) + wPrev * bump(s + beat - nl, style.tau * 1.15));
  out.sway = Math.sin((b / 8) * Math.PI * 2 + style.phase);
  out.shift = Math.tanh(2.4 * Math.sin((b / 2) * Math.PI + style.phase)) / Math.tanh(2.4);
  out.breathe = Math.sin(t * style.breath * Math.PI * 2 + style.phase * 3);
  return out;
}

// --- Strumming -------------------------------------------------------------------------------

export interface StrumPlan {
  /** Each eighth's crossing of the strings (s): on the grid, or on the onset it was moved to. */
  t: Float32Array;
  /** 1 where the stroke sounds (the pick goes through the strings), 0 a ghost stroke over them. */
  sound: Uint8Array;
}

/** The strumming hand's strokes for a song: an eighth-note grid, sounding where `onsets` fall (moved onto them). */
export function strumPlan(onsets: ArrayLike<number>, beat: number, length: number): StrumPlan {
  const e = beat / 2;
  const n = Math.max(2, Math.ceil(length / e) + 2);
  const t = new Float32Array(n),
    sound = new Uint8Array(n);
  for (let k = 0; k < n; k++) t[k] = k * e;
  for (let i = 0; i < onsets.length; i++) {
    const o = onsets[i];
    const k = Math.round(o / e);
    if (k < 0 || k >= n || Math.abs(o - k * e) > 0.35 * e) continue;
    t[k] = o;
    sound[k] = 1;
  }
  return { t, sound };
}

export interface StrumHand {
  /** Across the strings (-1 .. 1 of the swing; 0 on them, + toward the low E): down passes them going -, up going +. */
  y: number;
  /** How near the strings the hand is (1 through them, 0 swinging clear). */
  near: number;
  /** This stroke is a down stroke; it sounds. */
  down: boolean;
  sound: boolean;
  /** The last crossing (index into the plan) and how far on to the next (0..1). */
  k: number;
  u: number;
}

export const newStrumHand = (): StrumHand => ({ y: 0, near: 0, down: true, sound: false, k: -1, u: 0 });

/** The strumming hand at `T` on `plan`. */
export function strumAt(plan: StrumPlan, T: number, out: StrumHand): StrumHand {
  const t = plan.t;
  const k = Math.max(0, Math.min(t.length - 2, lastIndex(t, T)));
  const a = t[k],
    b = t[k + 1];
  const u = clamp01((T - a) / Math.max(1e-3, b - a));
  // Even crossings go down (toward the high strings: y falling), odd ones up.
  const down = k % 2 === 0;
  out.y = (down ? -1 : 1) * Math.sin(Math.PI * u);
  out.down = down;
  out.sound = plan.sound[k] === 1;
  out.k = k;
  out.u = u;
  // Near the strings around a sounding crossing (either end of this swing), clear of them otherwise.
  const dA = (T - a) / Math.max(1e-3, b - a),
    dB = (b - T) / Math.max(1e-3, b - a);
  const nA = plan.sound[k] ? Math.exp(-((dA / 0.32) ** 2)) : 0,
    nB = plan.sound[k + 1] ? Math.exp(-((dB / 0.32) ** 2)) : 0;
  out.near = Math.max(nA, nB);
  return out;
}

// --- The fretting hand --------------------------------------------------------------------

/** A guitar's scale length (m: nut to bridge) and the place of its nut along bandhit.ts GUITAR's x. */
export const SCALE = 0.806;

/** How far from the nut (m) fret `f` is (fractional frets in between). */
export const fretDist = (f: number) => SCALE * (1 - 2 ** (-f / 12));

/** The fret (fractional) a place `d` m from the nut is at. */
export const fretAt = (d: number) => (d <= 0 ? 0 : d >= SCALE * 0.999 ? 120 : -12 * Math.log2(1 - d / SCALE));

export type ShapeKind = 'open' | 'E' | 'A';

export interface ChordShape {
  /** Where the hand plays it: the lowest fret it holds (0 open). */
  fret: number;
  kind: ShapeKind;
  /** Finger curl for the shape (index, middle, ring, pinky, thumb; 0 open .. 1 a fist). */
  curl: Float32Array;
}

export const newShape = (): ChordShape => ({ fret: 0, kind: 'open', curl: new Float32Array(5) });

// Finger shapes (index, middle, ring, pinky, thumb): an open chord's fingers spread over the first frets; a
// barre's index flat across the neck, the others curled onto the strings over it.
const SHAPES: Record<string, readonly number[]> = {
  'open-maj': [0.62, 0.7, 0.66, 0.25, 0.35],
  'open-min': [0.5, 0.72, 0.68, 0.22, 0.35],
  'E-maj': [0.3, 0.72, 0.8, 0.78, 0.45],
  'E-min': [0.3, 0.3, 0.8, 0.78, 0.45],
  'A-maj': [0.3, 0.5, 0.82, 0.3, 0.45],
  'A-min': [0.3, 0.72, 0.8, 0.76, 0.45],
};

/** Where on the neck a guitarist plays chord root `pc` (0..11), minor or not, and the hand's shape. */
export function chordShape(pc: number, minor: boolean, out: ChordShape = newShape()): ChordShape {
  const p = ((pc % 12) + 12) % 12;
  const onE = (p - 4 + 12) % 12,
    onA = (p - 9 + 12) % 12;
  // The open chords a player reaches for (E, A, D, G, C; Em, Am, Dm).
  const open = minor ? p === 4 || p === 9 || p === 2 : p === 4 || p === 9 || p === 2 || p === 7 || p === 0;
  let kind: ShapeKind, fret: number;
  if (open) {
    kind = 'open';
    fret = 0;
  } else if (onE <= onA) {
    kind = 'E';
    fret = onE;
  } else {
    kind = 'A';
    fret = onA;
  }
  out.kind = kind;
  out.fret = fret;
  const s = SHAPES[`${kind}-${minor ? 'min' : 'maj'}`];
  for (let i = 0; i < 5; i++) out.curl[i] = s[i];
  return out;
}

/** The middle of the fretting hand's place (frets) for a shape held from `fret`. */
export const handFret = (s: Pick<ChordShape, 'fret' | 'kind'>) => (s.kind === 'open' ? 1.6 : s.fret + 1.3);

// --- The keys ----------------------------------------------------------------------------------

/** The left hand's triad for chord `pc` (minor or not) into `out` (three MIDI notes), the inversion nearest `near` (MIDI). */
export function keysVoicing(pc: number, minor: boolean, near: number, out: Int16Array | number[]): Int16Array | number[] {
  const root = ((pc % 12) + 12) % 12;
  const third = minor ? 3 : 4;
  let best = Infinity;
  for (let base = 36; base <= 60; base += 12)
    for (let inv = 0; inv < 3; inv++) {
      // Root position, first inversion (the third at the bottom), second (the fifth).
      const n0 = base + root + (inv === 0 ? 0 : inv === 1 ? third : 7);
      const n1 = inv === 0 ? n0 + third : inv === 1 ? n0 + (7 - third) : n0 + 5;
      const n2 = inv === 0 ? n0 + 7 : inv === 1 ? n0 + (12 - third) : n0 + 5 + third;
      if (n0 < 43 || n2 > 67) continue;
      const d = Math.abs((n0 + n1 + n2) / 3 - near);
      if (d < best) {
        best = d;
        out[0] = n0;
        out[1] = n1;
        out[2] = n2;
      }
    }
  return out;
}

/** The right hand's `n`th note over chord `pc` (minor or not): a walk over its tones round C5, up and down. */
export function keysNote(pc: number, minor: boolean, n: number): number {
  const root = ((pc % 12) + 12) % 12;
  const tones = [0, minor ? 3 : 4, 7, 12, 7, minor ? 3 : 4];
  const step = tones[((n % tones.length) + tones.length) % tones.length];
  let m = 60 + root + step;
  if (m < 64) m += 12;
  if (m > 86) m -= 12;
  return m;
}

// --- Where they look -----------------------------------------------------------------------

/** What a player looks at: their instrument, the crowd, the player next to them (a), the other (b), the singer. */
export const LOOK = { instrument: 0, crowd: 1, a: 2, b: 3, singer: 4 } as const;

const hash = (n: number) => {
  let h = (n * 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

/**
 * Where a player (`seed`) looks at song time `T` (bars of `bar` s): a new
 * choice every bar or two, weighted to their instrument and the crowd
 * (`busy`: how much their instrument needs watching, 0..1), and right at a
 * section's start (`change`, s since it, or Infinity) at each other.
 */
export function lookAt(T: number, bar: number, seed: number, busy: number, change: number): number {
  if (change >= 0 && change < bar * 0.75) return hash(seed * 31 + Math.floor(T / bar)) < 0.5 ? LOOK.a : LOOK.b;
  const span = seed % 2 === 0 ? 2 : 1;
  const block = Math.floor(T / (bar * span) + (seed % 3) * 0.37);
  const r = hash(block * 977 + seed * 131);
  const inst = 0.25 + 0.45 * clamp01(busy);
  if (r < inst) return LOOK.instrument;
  if (r < inst + 0.33) return LOOK.crowd;
  if (r < inst + 0.33 + 0.12) return LOOK.singer;
  return r < inst + 0.33 + 0.12 + (1 - inst - 0.45) / 2 ? LOOK.a : LOOK.b;
}
