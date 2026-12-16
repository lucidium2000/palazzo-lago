/**
 * Wire format for the band's instruments between players (pure; tests in
 * tests/bandplay.test.ts): small batches of what was played, each event a
 * time offset (10 ms steps from the batch's first), the instrument, what and
 * how hard. Validated on the way in.
 *
 *  - keys (1): a = MIDI note (21..108), v = velocity 1..127, 0 to let go;
 *  - drums (2): a = pad (0..7) + 8 for a rimshot (on the hi-hat: open; on
 *    the ride: its bell) + 16 for a choke (a hand stopping a cymbal; v 0),
 *    v = velocity; v2 adds + 24 (both bits, v > 0) for the other stroke: the
 *    snare's sidestick, the hi-hat's pedal closing it. (A v1 client drops
 *    those as malformed and still plays everything else: the pad ids and
 *    the rest are unchanged.)
 *  - guitar (3): a = (chord × 64 + strings) × 2 + down, where the chord is
 *    bandchords.ts chordId (0..23) and the strings a bit per string plucked
 *    (low E = bit 0), v = velocity 1..127. v2: the chord field carries how
 *    the fretting hand plays it, + 24 × form, form = seventh (1) + 2 ×
 *    position (fret 0..7), or 16 muted (a v1 client drops these strums).
 *  - guitar strings (4, v3): one string at a time, as the pick crosses it:
 *    a = (MIDI × 8 + string) × 2 + muted (a palm mute: short), v =
 *    velocity 1..127; v 0 stops the string ringing (a = string × 2: the
 *    fretting hand lifted or moved). Players since v3 send these for the
 *    guitar (the strings each picked, a chord the fretting hand makes
 *    anywhere on the neck); a v2 client drops them (an unknown instrument)
 *    and still plays everything else, and v3 still plays a v2 friend's
 *    strums (3).
 *
 * Who's at which instrument rides in each player's state (`bi`: instrument
 * and claim generation), not here.
 */

export const INST = { keys: 1, drums: 2, guitar: 3, strings: 4 } as const;
export type InstId = 1 | 2 | 3 | 4;

export interface BandEvent {
  /** Milliseconds (sender's clock). */
  t: number;
  inst: InstId;
  a: number;
  v: number;
}

export const BAND_BATCH = 48;

export const drumCode = (pad: number, rim: boolean, choke: boolean, alt = false) => pad + (alt ? 24 : (rim ? 8 : 0) + (choke ? 16 : 0));
/** A drum event's parts. */
export function readDrum(a: number) {
  const alt = (a & 24) === 24;
  return { pad: a & 7, rim: !alt && (a & 8) !== 0, choke: !alt && (a & 16) !== 0, alt };
}
/** How a chord's fretted, as the guitar code's form (0..16). */
export const guitarForm = (position: number, seventh: boolean, muted: boolean) => (muted ? 16 : (seventh ? 1 : 0) + 2 * Math.max(0, Math.min(7, Math.round(position))));
export const guitarCode = (chord: number, mask: number, down: boolean, form = 0) => ((chord + 24 * form) * 64 + mask) * 2 + (down ? 1 : 0);
export function readGuitar(a: number) {
  const down = (a & 1) === 1;
  const x = a >> 1;
  const field = x >> 6;
  const form = Math.floor(field / 24);
  return { chord: field % 24, mask: x & 63, down, muted: form === 16, seventh: form < 16 && (form & 1) === 1, position: form < 16 ? form >> 1 : 0 };
}

/** A string picked (MIDI note on string 0..5; muted: a palm mute), or (midi -1) stopped. */
export const stringCode = (string: number, midi: number, muted = false) => (midi < 0 ? string * 2 : ((midi * 8 + string) * 2 + (muted ? 1 : 0)));
export function readString(a: number) {
  const x = a >> 1;
  return { string: x & 7, midi: x >> 3, muted: (a & 1) === 1 };
}

/** Packs a batch: { b: [dt, inst, a, v, …] }. */
export function encodeBand(evs: readonly BandEvent[]): { b: number[] } {
  const b: number[] = [];
  if (!evs.length) return { b };
  const t0 = evs[0].t;
  for (let i = 0; i < evs.length && i < BAND_BATCH; i++) {
    const e = evs[i];
    b.push(Math.max(0, Math.min(255, Math.round((e.t - t0) / 10))), e.inst, e.a, Math.max(0, Math.min(127, Math.round(e.v))));
  }
  return { b };
}

function valid(inst: number, a: number, v: number): boolean {
  if (inst === INST.keys) return a >= 21 && a <= 108;
  if (inst === INST.drums) {
    if (a < 0 || a > 31 || (a & 7) > 7) return false;
    if ((a & 24) === 24) return v > 0;
    return a & 16 ? v === 0 : v > 0;
  }
  if (inst === INST.guitar) {
    const g = readGuitar(a);
    return a >= 0 && a >> 7 < 24 * 17 && g.mask > 0 && v > 0;
  }
  if (inst === INST.strings) {
    if (a < 0 || a >= 128 * 8 * 2) return false;
    const n = readString(a);
    if (n.string > 5) return false;
    // A stop: no note; a pick: a note in the guitar's range.
    return v === 0 ? n.midi === 0 && !n.muted : n.midi >= 28 && n.midi <= 100;
  }
  return false;
}

/** Unpacks a batch (offsets in seconds from its first event); invalid entries are dropped. */
export function decodeBand(d: unknown): { dt: number; inst: InstId; a: number; v: number }[] {
  const out: { dt: number; inst: InstId; a: number; v: number }[] = [];
  if (!d || typeof d !== 'object') return out;
  const b = (d as { b?: unknown }).b;
  if (!Array.isArray(b) || b.length > BAND_BATCH * 4) return out;
  for (let i = 0; i + 3 < b.length; i += 4) {
    const dt = b[i],
      inst = b[i + 1],
      a = b[i + 2],
      v = b[i + 3];
    if (![dt, inst, a, v].every(Number.isInteger)) continue;
    if (dt < 0 || dt > 255 || v < 0 || v > 127) continue;
    if (!valid(inst, a, v)) continue;
    out.push({ dt: dt / 100, inst: inst as InstId, a, v });
  }
  return out;
}

/** A player's `bi` state (instrument and generation), or null if it isn't one. */
export function readSeat(x: unknown): { inst: InstId; g: number } | null {
  if (!Array.isArray(x) || x.length !== 2) return null;
  const [inst, g] = x;
  if (inst !== 1 && inst !== 2 && inst !== 3) return null;
  if (!Number.isInteger(g) || g < 0 || g > 1e6) return null;
  return { inst, g };
}
