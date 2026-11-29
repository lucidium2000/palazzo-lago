/**
 * Your decks on the wire (`dk` in your state while you're at them): the
 * faders, where each record is, and the platters (so friends hear your mix,
 * scratches roughly included). Pure: tests/schedule.test.ts.
 */

/**
 * A friend's decks on the wire (`dk`): faders ×1000, offsets in ms, platter rates ×100, holds as bits
 * (1 deck A, 2 deck B, 4 crossfader, 8 channel A, 16 channel B), then (deckshare.ts) when each
 * control was last touched: [crossfader, channel A, channel B, platter A, platter B] (the room's
 * touch counter: the latest touch wins a control).
 */
export function packDecks(v: { xf: number; volA: number; volB: number; offA: number; offB: number; rateA: number; rateB: number; holdA: number; holdB: number; holdXf?: number; holdVA?: number; holdVB?: number; stamps?: readonly number[] }): number[] {
  const bits = (v.holdA > 0.5 ? 1 : 0) | (v.holdB > 0.5 ? 2 : 0) | ((v.holdXf ?? 0) > 0.5 ? 4 : 0) | ((v.holdVA ?? 0) > 0.5 ? 8 : 0) | ((v.holdVB ?? 0) > 0.5 ? 16 : 0);
  const out = [Math.round(v.xf * 1000), Math.round(v.volA * 1000), Math.round(v.volB * 1000), Math.round(v.offA * 1000), Math.round(v.offB * 1000), Math.round(v.rateA * 100), Math.round(v.rateB * 100), bits];
  if (v.stamps && v.stamps.length === 5) out.push(...v.stamps.map((x) => Math.max(0, Math.floor(x))));
  return out;
}

export function unpackDecks(a: unknown) {
  if (!Array.isArray(a) || a.length < 8 || !a.every((x) => Number.isFinite(Number(x)))) return null;
  const n = a.map(Number);
  const c = (x: number) => Math.max(0, Math.min(1, x));
  const b = n[7];
  return {
    xf: c(n[0] / 1000),
    volA: c(n[1] / 1000),
    volB: c(n[2] / 1000),
    offA: n[3] / 1000,
    offB: n[4] / 1000,
    rateA: Math.max(-4, Math.min(4, n[5] / 100)),
    rateB: Math.max(-4, Math.min(4, n[6] / 100)),
    holdA: b & 1 ? 1 : 0,
    holdB: b & 2 ? 1 : 0,
    holdXf: b & 4 ? 1 : 0,
    holdVA: b & 8 ? 1 : 0,
    holdVB: b & 16 ? 1 : 0,
    /** When each control was last touched ([xf, volA, volB, platter A, platter B]; zeros from an older build). */
    stamps: n.length >= 13 ? n.slice(8, 13).map((x) => Math.max(0, Math.floor(x))) : [0, 0, 0, 0, 0],
  };
}

/**
 * The DJ's crowd control on the wire (`dj` in the booth player's state:
 * djcrowd.ts): the gesture (DJ_GESTURES index), when it started, the energy,
 * where they point, claps / pumps so far with the last clap and its rhythm,
 * when the crowd last exploded, and the sway as it is at `t` (wall ms) so
 * friends' crowds sway in time. Times are wall-clock ms (0: never).
 */
export interface DjWire {
  g: number;
  since: number;
  energy: number;
  point: number;
  claps: number;
  clapAt: number;
  clapP: number;
  pumps: number;
  jumpAt: number;
  sway: number;
  t: number;
}

const ms = (s: number) => (Number.isFinite(s) ? Math.round(s * 1000) : 0);
const sec = (m: number) => (m > 0 ? m / 1000 : -Infinity);

export function packDj(v: { g: number; since: number; energy: number; point: number; claps: number; clapAt: number; clapP: number; pumps: number; jumpAt: number }, sway: number, wall: number): number[] {
  return [v.g, ms(v.since), Math.round(v.energy * 100), Number.isFinite(v.point) ? Math.round(v.point * 1000) : 9999, v.claps, ms(v.clapAt), Math.round(v.clapP * 1000), v.pumps, ms(v.jumpAt), Math.round(sway * 100), ms(wall)];
}

/** A friend's `dj` (times back in wall seconds; null if it isn't one). */
export function unpackDj(a: unknown): DjWire | null {
  if (!Array.isArray(a) || a.length < 11 || !a.every((x) => Number.isFinite(Number(x)))) return null;
  const n = a.map(Number);
  if (n[0] < 0 || n[0] > 7 || !Number.isInteger(n[0])) return null;
  const c = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  return {
    g: n[0],
    since: n[1] / 1000,
    energy: c(n[2] / 100, 0, 1),
    point: n[3] === 9999 ? NaN : n[3] / 1000,
    claps: n[4],
    clapAt: sec(n[5]),
    clapP: c(n[6] / 1000, 0, 5),
    pumps: n[7],
    jumpAt: sec(n[8]),
    sway: c(n[9] / 100, -1, 1),
    t: n[10] / 1000,
  };
}
