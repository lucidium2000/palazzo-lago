import { describe, expect, it } from 'vitest';
import { clampLuck, LUCK_MAX, luckFor, luckFromWire, luckPct, luckToWire, luckyChance, luckyDraw, secondChance, tunedChance } from '../src/rules/luck';
import { SeededRng } from '../src/rules/rng';
import { MACHINES } from '../src/rules/machines';
import { losingPockets, luckyPocket } from '../src/rules/roulette';
import { badRolls, diceIndex, indexDice, rollNet } from '../src/rules/craps';
import { badCard, Shoe, type Card } from '../src/rules/blackjack';
import { PIGGY, piggyLineWins } from '../src/rules/piggy';
import { windowAt } from '../src/rules/slots';
import { blackjackWinRate, passLineWinRate, piggyHitRate, pokerWinShare, rouletteWinRate, slotRates } from './helpers/luckSim';
import { BLOCK_THROUGH, CRIT_SPEED, MIN_SPEED, punchImpact, UPPERCUT_SPEED } from '../src/client/fight/impact';
import { fistsFor, FULL_DRUNK, SOBER_FISTS } from '../src/client/buzz';
import { luckHub, luckOf, myFists } from '../src/client/luckhub';

/**
 * Drunk luck (rules/luck.ts): +10% a drink in you, capped at +50%, a second
 * chance at a losing draw; measured game by game: each one's win rate (or
 * return) comes out about × luck. And drunk fists (buzz.ts fistsFor): weaker
 * and harder to land a big one with, no change sober.
 */

const ratio = (a: number, b: number) => a / b;

describe('luck: the numbers', () => {
  it('+10% a drink in you, up to +50% at five; never past the cap, never under evens', () => {
    expect(luckFor(0)).toBe(1);
    expect(luckFor(1)).toBeCloseTo(1.1, 9);
    expect(luckFor(3)).toBeCloseTo(1.3, 9);
    expect(luckFor(5)).toBeCloseTo(1.5, 9);
    expect(luckFor(9)).toBe(LUCK_MAX);
    expect(luckFor(-2)).toBe(1);
    expect(luckFor(NaN)).toBe(1);
    expect(clampLuck(7)).toBe(1.5);
    expect(luckPct(1.234)).toBe(23);
  });

  it('off the wire a friend’s luck is never trusted past the cap', () => {
    expect(luckFromWire(luckToWire(1.3))).toBeCloseTo(1.3, 9);
    expect(luckFromWire(500)).toBe(LUCK_MAX);
    expect(luckFromWire(-40)).toBe(1);
    expect(luckFromWire('x')).toBe(1);
    expect(luckFromWire(undefined)).toBe(1);
    luckHub.friend = () => 99;
    expect(luckOf('someone')).toBe(LUCK_MAX);
    luckHub.level = () => 2;
    expect(luckOf(null)).toBeCloseTo(1.2, 9);
    luckHub.level = () => 0;
    luckHub.friend = () => 1;
  });

  it('the second chance: sober nothing; a single draw wins × luck exactly', () => {
    expect(secondChance(1, 0.5)).toBe(0);
    expect(tunedChance(1, 3)).toBe(0);
    expect(secondChance(1.3, 0.6)).toBeCloseTo(0.5, 9);
    expect(secondChance(1.5, 0.2)).toBe(1);
    // A coin that comes up heads 30% of the time, with luck 1.4: heads 42%.
    const rng = new SeededRng(7);
    const n = 200_000;
    let heads = 0;
    const chance = secondChance(1.4, 0.7);
    for (let i = 0; i < n; i++) if (luckyDraw(rng, chance, () => rng.int(10) < 3, (h) => !h)) heads++;
    expect(heads / n).toBeCloseTo(0.42, 2);
    // Sober draws exactly what it always did (no extra draws from the generator).
    const a = new SeededRng(3),
      b = new SeededRng(3);
    for (let i = 0; i < 100; i++) expect(luckyDraw(a, secondChance(1, 0.5), () => a.int(37), () => true)).toBe(b.int(37));
    expect(luckyChance(0.3, 1.5)).toBeCloseTo(0.45, 9);
    expect(luckyChance(0.9, 1.5)).toBe(1);
  });
});

describe('luck at every game: about +10% (relative) a drink', () => {
  it('slots: hits and return × luck on every machine', () => {
    for (const m of MACHINES) {
      const base = slotRates(m, 1, 30_000, 11);
      for (const L of [1.1, 1.3, 1.5]) {
        const r = slotRates(m, L, 30_000, 11);
        expect(ratio(r.hit, base.hit)).toBeGreaterThan(L - 0.05);
        expect(ratio(r.hit, base.hit)).toBeLessThan(L + 0.05);
        expect(ratio(r.rtp, base.rtp)).toBeGreaterThan(L - 0.25);
        expect(ratio(r.rtp, base.rtp)).toBeLessThan(L + 0.25);
      }
    }
  });

  it('Porkbelly: the base game hits × luck', () => {
    const dead = (stops: number[]) => {
      const grid = PIGGY.reels.map((s, i) => windowAt(s, stops[i]));
      return !grid.some((c) => c.includes('COIN')) && piggyLineWins(grid, 100).every((w) => w.amount <= 0);
    };
    const base = piggyHitRate(1, 20_000, 5, dead);
    const lucky = piggyHitRate(1.3, 20_000, 5, dead);
    expect(ratio(lucky, base)).toBeGreaterThan(1.24);
    expect(ratio(lucky, base)).toBeLessThan(1.36);
  });

  it('roulette: the spinner’s winning spins × luck (a straight up, red, a spread)', () => {
    const layouts = [new Map([['straight:17', 10]]), new Map([['red', 10]]), new Map([['red', 10], ['straight:0', 5], ['dozen:1', 10]])];
    for (const bets of layouts) {
      const losing = losingPockets(bets);
      expect(losing.size).toBeGreaterThan(0);
      const base = rouletteWinRate(bets, 1, 120_000, 2);
      const r = rouletteWinRate(bets, 1.5, 120_000, 2);
      const tol = bets.size === 1 && bets.has('straight:17') ? 0.12 : 0.04;
      expect(ratio(r, base)).toBeGreaterThan(1.5 - tol);
      expect(ratio(r, base)).toBeLessThan(1.5 + tol);
    }
    // Nothing on the layout: no luck to give, the wheel's as fair as ever.
    expect(losingPockets(new Map()).size).toBe(0);
    const a = new SeededRng(4),
      b = new SeededRng(4);
    for (let i = 0; i < 50; i++) expect(luckyPocket(a, 1.5, new Set())).toBe(luckyPocket(b, 1, new Set()));
  });

  it('craps: the shooter’s pass line wins about × luck', () => {
    // The rolls that lose a pass line coming out are the craps (2, 3, 12); on a point, the seven.
    const out = badRolls(new Map([['pass', 10]]), null);
    expect([...out].map((i) => indexDice(i)[0] + indexDice(i)[1]).sort((a, b) => a - b)).toEqual([2, 3, 3, 12]);
    const on6 = badRolls(new Map([['pass', 10]]), 6);
    expect([...on6].every((i) => indexDice(i)[0] + indexDice(i)[1] === 7)).toBe(true);
    expect(rollNet(new Map([['pass', 10]]), null, [3, 4])).toBe(10);
    expect(diceIndex([6, 6])).toBe(35);
    const base = passLineWinRate(1, 30_000, 9);
    expect(base).toBeCloseTo(0.493, 1);
    const r1 = passLineWinRate(1.1, 30_000, 9);
    const r3 = passLineWinRate(1.3, 30_000, 9);
    const r5 = passLineWinRate(1.5, 30_000, 9);
    expect(ratio(r1, base)).toBeGreaterThan(1.04);
    expect(ratio(r1, base)).toBeLessThan(1.16);
    expect(ratio(r3, base)).toBeGreaterThan(1.18);
    expect(ratio(r3, base)).toBeLessThan(1.4);
    expect(ratio(r5, base)).toBeGreaterThan(1.38);
    expect(ratio(r5, base)).toBeLessThan(1.7);
  });

  it('blackjack: your own hands win (and return) more, a drink at a time; the cards that go back are only yours', () => {
    const base = blackjackWinRate(1, 50_000, 3);
    const r1 = blackjackWinRate(1.1, 50_000, 3);
    const r5 = blackjackWinRate(1.5, 50_000, 3);
    expect(ratio(r1.win, base.win)).toBeGreaterThan(1.04);
    expect(ratio(r1.win, base.win)).toBeLessThan(1.16);
    expect(ratio(r1.ret, base.ret)).toBeGreaterThan(1.04);
    expect(ratio(r5.win, base.win)).toBeGreaterThan(1.25);
    expect(ratio(r5.ret, base.ret)).toBeGreaterThan(1.25);
    // What counts as a bad card: a low first card, a weak start, a bust.
    const c = (rank: number): Card => ({ rank, suit: 0 });
    expect(badCard([], c(5))).toBe(true);
    expect(badCard([], c(1))).toBe(false);
    expect(badCard([], c(12))).toBe(false);
    expect(badCard([c(10)], c(4))).toBe(true);
    expect(badCard([c(10)], c(1))).toBe(false);
    expect(badCard([c(10), c(5)], c(9))).toBe(true);
    expect(badCard([c(10), c(5)], c(6))).toBe(false);
    // A card put back is still in the shoe: nothing's lost or doubled.
    const shoe = new Shoe(new SeededRng(1), 1);
    const seen: Card[] = [];
    for (let i = 0; i < 52; i++) seen.push(shoe.drawLucky(1, (x) => x.rank < 9));
    expect(new Set(seen.map((x) => x.suit * 13 + x.rank)).size).toBe(52);
  });

  it('poker: the luckiest player still in wins more pots (check-downs, heads up and six-handed)', () => {
    const hu0 = pokerWinShare(1, 2500, 2, 8);
    const hu5 = pokerWinShare(1.5, 2500, 2, 8);
    expect(hu0).toBeGreaterThan(0.44);
    expect(hu0).toBeLessThan(0.56);
    expect(ratio(hu5, hu0)).toBeGreaterThan(1.2);
    expect(ratio(hu5, hu0)).toBeLessThan(1.6);
    const six0 = pokerWinShare(1, 2500, 6, 8);
    const six3 = pokerWinShare(1.3, 2500, 6, 8);
    expect(ratio(six3, six0)).toBeGreaterThan(1.1);
  });
});

describe('drunk fists (buzz.ts fistsFor, fight/impact.ts)', () => {
  const v = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 0.95, z: -0.32 };

  it('sober: exactly the same punch as ever', () => {
    expect(fistsFor(0)).toEqual(SOBER_FISTS);
    for (const speed of [2, 4, 5.6, 6.5, 8])
      for (const spot of ['head', 'body', 'guard'] as const) {
        expect(punchImpact({ speed, spot, dir: v, drunk: fistsFor(0), taken: fistsFor(0).taken })).toEqual(punchImpact({ speed, spot, dir: v }));
      }
  });

  it('the drunker you are, the less a punch does: half when fully drunk', () => {
    let last = Infinity;
    for (let l = 0; l <= 6; l += 0.5) {
      const d = punchImpact({ speed: 5, spot: 'body', dir: v, drunk: fistsFor(l) }).damage;
      expect(d).toBeLessThanOrEqual(last + 1e-9);
      last = d;
    }
    const sober = punchImpact({ speed: 5, spot: 'body', dir: v }).damage;
    const full = punchImpact({ speed: 5, spot: 'body', dir: v, drunk: fistsFor(FULL_DRUNK) }).damage;
    expect(full / sober).toBeCloseTo(0.5, 1);
    expect(fistsFor(FULL_DRUNK + 3)).toEqual(fistsFor(FULL_DRUNK));
  });

  it('and harder to land a big one: a crit, an uppercut, even a punch that counts', () => {
    const drunk = fistsFor(FULL_DRUNK);
    const critV = CRIT_SPEED + 0.2;
    expect(punchImpact({ speed: critV, spot: 'head', dir: v }).crit).toBe(true);
    expect(punchImpact({ speed: critV, spot: 'head', dir: v, drunk }).crit).toBe(false);
    const upV = UPPERCUT_SPEED + 0.3;
    expect(punchImpact({ speed: upV, spot: 'head', dir: up }).uppercut).toBe(true);
    expect(punchImpact({ speed: upV, spot: 'head', dir: up, drunk }).uppercut).toBe(false);
    const soft = MIN_SPEED + 0.1;
    expect(punchImpact({ speed: soft, spot: 'head', dir: v }).damage).toBeGreaterThan(0);
    expect(punchImpact({ speed: soft, spot: 'head', dir: v, drunk }).damage).toBe(0);
    // A really hard one still crits, drunk or not.
    expect(punchImpact({ speed: 7.5, spot: 'head', dir: v, drunk }).crit).toBe(true);
    // A block is still a block (what gets through, drunk too).
    const b = punchImpact({ speed: 6, spot: 'guard', dir: v, drunk });
    expect(b.blocked).toBe(true);
    expect(b.damage).toBeCloseTo(punchImpact({ speed: 6, spot: 'head', dir: v, drunk: { ...drunk, critSpeed: 99, uppercutSpeed: 99 } }).damage * BLOCK_THROUGH, 0);
  });

  it('drunk, you take a little more; your fists follow your buzz (luckHub)', () => {
    const hit = punchImpact({ speed: 5, spot: 'body', dir: v }).damage;
    const onDrunk = punchImpact({ speed: 5, spot: 'body', dir: v, taken: fistsFor(FULL_DRUNK).taken }).damage;
    expect(onDrunk / hit).toBeCloseTo(1.15, 1);
    luckHub.level = () => 0;
    expect(myFists()).toEqual(SOBER_FISTS);
    luckHub.level = () => 3.2;
    expect(myFists().damage).toBeLessThan(0.7);
    luckHub.level = () => 0;
  });
});
