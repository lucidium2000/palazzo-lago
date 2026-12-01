import type { Rng } from './rng';

/**
 * Drunk luck: every drink in you (the buzz level, client/buzz.ts) makes you
 * 10% luckier at every game, up to +50% at five drinks, and it wears off with
 * the buzz. The price is paid elsewhere: slower legs, weaker punches.
 *
 *   luck = 1 + 0.1 × level   (level in standard drinks, capped at 5: luck 1 .. 1.5)
 *
 * The mechanism is one fair, simple thing everywhere: a SECOND CHANCE. The
 * game draws its outcome as it always does; if that comes out a loss for the
 * lucky player, then with some chance the draw is thrown away and made again,
 * and the new one stands (win or lose: it is never fixed). Sober (luck 1) the
 * chance is 0 and nothing changes.
 *
 * How big the chance is depends on the game, so that the player's win rate
 * rises by about 10% (relative) per drink:
 *
 *   game                 what's drawn again                                  chance
 *   slots, Porkbelly     a dead spin (nothing won, no feature)              (luck−1) / P(dead spin)    → hit rate and return × luck, exactly
 *   roulette             a pocket where the spinner's bets lose money       (luck−1) / P(losing pocket) → their winning spins × luck, exactly
 *   claw machine         a grab that slips off the prize                    grab chance × luck (the same thing)
 *   craps                a roll that loses the shooter money                 CRAPS_K × (luck−1)
 *   blackjack            your card when it's bad for you: a first card 2-8,  BJ_K × (luck−1)
 *                        a second making a hard 4-8 or 12-16, any card      (and once more if the
 *                        that busts you (it goes back into the shoe)         next card is bad too)
 *   poker                the flop, turn or river when it leaves you         POKER_K × (luck−1)
 *                        behind someone still in (back into the deck)
 *
 * Single draws (slots, roulette, the claw) get it exactly: P(win) becomes
 * P(win) + P(loss) × chance × P(win) = P(win) × luck. Games played over many
 * draws (a craps hand, a blackjack hand, a poker hand) have a constant tuned by
 * simulation (tests/luck.test.ts measures each one).
 *
 * Multiplayer: whoever's luck it is travels with them. A shared outcome (the
 * roulette wheel, the craps dice) uses the luck of whoever caused it (the
 * spinner, the shooter), sent with their request; a per-player outcome (your
 * own blackjack cards, your own slot spin, the board while you're in the hand:
 * the luckiest player still in) uses yours. Luck
 * from the wire is never trusted past the cap (`luckFromWire`).
 */

export const LUCK_PER_DRINK = 0.1;
/** Luck stops growing at this many drinks. */
export const LUCK_MAX_DRINKS = 5;
export const LUCK_MAX = 1 + LUCK_PER_DRINK * LUCK_MAX_DRINKS;

/** Multi-draw games' strength (see the table above): tuned so the win rate is ~×luck. */
export const CRAPS_K = 1.7;
export const BJ_K = 2;
export const POKER_K = 1.5;

/** Luck for a buzz level (standard drinks in you): 1 sober, +0.1 a drink, at most 1.5. */
export function luckFor(level: number): number {
  return clampLuck(1 + LUCK_PER_DRINK * (Number.isFinite(level) ? level : 0));
}

/** Kept between 1 and the cap (anything else, NaN included: 1). */
export function clampLuck(luck: number): number {
  return Number.isFinite(luck) ? Math.min(LUCK_MAX, Math.max(1, luck)) : 1;
}

/** Luck as a whole percentage over evens (+0 .. +50): the HUD's "Luck +30%", and the wire. */
export function luckPct(luck: number): number {
  return Math.round((clampLuck(luck) - 1) * 100);
}

/** On the wire (player state `lk`, requests): the percentage. */
export const luckToWire = luckPct;

/** Off the wire: a friend's luck, never past the cap. */
export function luckFromWire(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? clampLuck(1 + Math.round(n) / 100) : 1;
}

/**
 * The second chance for a single draw that loses `lossChance` of the time:
 * (luck−1) / lossChance, so the win chance comes out × luck exactly (at most
 * 1: past that, every loss is drawn again once).
 */
export function secondChance(luck: number, lossChance: number): number {
  const l = clampLuck(luck) - 1;
  if (l <= 0) return 0;
  if (!(lossChance > 0)) return 0;
  return Math.min(1, l / lossChance);
}

/** A multi-draw game's second chance: k × (luck−1), at most 1. */
export function tunedChance(luck: number, k: number): number {
  return Math.min(1, Math.max(0, k * (clampLuck(luck) - 1)));
}

/** A uniform 0..1 from an Rng. */
export function uniform(rng: Rng & { next?(): number }): number {
  return rng.next ? rng.next() : rng.int(1_000_000) / 1_000_000;
}

/** Does the second chance come up (`chance` 0..1)? Draws nothing when the chance is 0. */
export function lucky(rng: Rng, chance: number): boolean {
  return chance > 0 && (chance >= 1 || uniform(rng) < chance);
}

/**
 * Draws an outcome; a loss is drawn again with `chance` (0..1) and the new one
 * stands. The whole mechanism in one place.
 */
export function luckyDraw<T>(rng: Rng, chance: number, draw: () => T, isLoss: (t: T) => boolean): T {
  const a = draw();
  if (chance <= 0 || !isLoss(a)) return a;
  return lucky(rng, chance) ? draw() : a;
}

/** A plain chance (0..1) with luck: × luck (the same as a second chance on a miss). */
export function luckyChance(p: number, luck: number): number {
  return Math.min(1, Math.max(0, p) * clampLuck(luck));
}

/**
 * How often a draw loses, by simulation (seeded, so the same every time): for
 * a slot machine's dead-spin rate and the like. Cache it; it costs `n` draws.
 */
export function lossRate(n: number, draw: (rng: Rng) => boolean, seed = 0x1ac7): number {
  let s = seed >>> 0;
  const rng: Rng & { next(): number } = {
    next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(m: number) {
      return Math.floor(this.next() * m);
    },
  };
  let lost = 0;
  for (let i = 0; i < n; i++) if (draw(rng)) lost++;
  return lost / n;
}
