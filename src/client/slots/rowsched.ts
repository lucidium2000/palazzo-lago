/**
 * When the regulars at the slot banks press spin, and what they get: a fixed
 * schedule on the room clock (net/authority.ts RoomClock), so every player in
 * the room sees the same machine spin at the same moment and land on the same
 * symbols. Solo, the room clock is just your own.
 */

/** A number in [0, 1) from two integers (a small, well-mixed hash). */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Cabinet `i`'s rhythm: a spin every `period` s or so, starting at `offset`. */
function rhythm(i: number) {
  return { period: 9 + 6 * hash01(i, 1), offset: 3 + 12 * hash01(i, 2) };
}

/** When cabinet `i`'s `k`-th spin goes (room clock, s). */
export function rowSpinAt(i: number, k: number): number {
  const { period, offset } = rhythm(i);
  return offset + k * period + 2.5 * hash01(i, 1000 + k);
}

/** The latest spin number of cabinet `i` due by room time `t` (−1: none yet). */
export function rowSpinIndex(i: number, t: number): number {
  const { period, offset } = rhythm(i);
  let k = Math.max(-1, Math.floor((t - offset) / period));
  // (Jitter can push a spin past its slot: step back to the last one actually due.)
  while (k >= 0 && rowSpinAt(i, k) > t) k--;
  return k;
}

/** A seeded random stream for cabinet `i`'s `k`-th spin (the outcome and the symbols). */
export function rowRandom(i: number, k: number): () => number {
  let n = 0;
  return () => hash01(i * 7919 + 17, k * 104729 + n++ * 31);
}
