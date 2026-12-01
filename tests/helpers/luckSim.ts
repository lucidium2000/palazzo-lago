import { SeededRng } from '../../src/rules/rng';
import { Bankroll } from '../../src/rules/bankroll';
import { CrapsGame } from '../../src/rules/craps';
import { playerHits, Shoe, TableRound } from '../../src/rules/blackjack';
import { PokerHand } from '../../src/rules/poker';
import { luckySpin, isDeadSpin, type Machine } from '../../src/rules/slots';
import { luckyPocket, losingPockets } from '../../src/rules/roulette';
import { luckyStops, PIGGY } from '../../src/rules/piggy';

/**
 * Win rates by luck, simulated (tests/luck.test.ts): each game as the lucky
 * player plays it, with the second chance of rules/luck.ts.
 */

/** Slots: the share of spins that hit (not dead), and the return per unit bet. */
export function slotRates(m: Machine, luck: number, n: number, seed = 1) {
  const rng = new SeededRng(seed);
  let hits = 0,
    back = 0;
  for (let i = 0; i < n; i++) {
    const o = luckySpin(m, rng, 100, 1, luck);
    if (!isDeadSpin(o)) hits++;
    back += o.win / 100;
  }
  return { hit: hits / n, rtp: back / n };
}

/** Porkbelly's base game: spins that aren't dead (a line win or a pig coin). */
export function piggyHitRate(luck: number, n: number, seed = 1, dead: (stops: number[]) => boolean) {
  const rng = new SeededRng(seed);
  let hits = 0;
  for (let i = 0; i < n; i++) if (!dead(luckyStops(PIGGY.reels, rng, luck))) hits++;
  return hits / n;
}

/** Roulette: how often a layout wins (doesn't lose money). */
export function rouletteWinRate(bets: Map<string, number>, luck: number, n: number, seed = 1) {
  const rng = new SeededRng(seed);
  const losing = losingPockets(bets);
  let wins = 0;
  for (let i = 0; i < n; i++) if (!losing.has(luckyPocket(rng, luck, losing))) wins++;
  return wins / n;
}

/** Craps: a pass-line bettor shooting: the share of line decisions won. */
export function passLineWinRate(luck: number, decisions: number, seed = 1) {
  const rng = new SeededRng(seed);
  const g = new CrapsGame(new Bankroll({ balance: 1e12 }));
  let won = 0,
    done = 0;
  while (done < decisions) {
    if (!g.bets.has('pass')) g.placeBet('pass', 10);
    const r = g.roll(rng, luck);
    const line = r.results.find((x) => x.id === 'pass');
    if (line && (line.outcome === 'win' || line.outcome === 'lose')) {
      done++;
      if (line.outcome === 'win') won++;
    }
  }
  return won / done;
}

/** Blackjack: one lucky seat among regulars, basic strategy: the share of hands won (naturals included). */
export function blackjackWinRate(luck: number, rounds: number, seed = 1) {
  const shoe = new Shoe(new SeededRng(seed), 6);
  let won = 0,
    hands = 0,
    back = 0,
    staked = 0;
  for (let i = 0; i < rounds; i++) {
    const r = new TableRound(shoe, [
      { seat: 0, bet: 10, auto: true },
      { seat: 2, bet: 10, auto: true, luck },
      { seat: 4, bet: 10, auto: true },
    ], playerHits);
    r.start();
    for (const st of r.steps)
      if (st.kind === 'settle' && st.seat === 2) {
        hands++;
        staked += st.bet;
        back += st.returned;
        if (st.outcome === 'win' || st.outcome === 'blackjack') won++;
      }
  }
  return { win: won / hands, ret: back / staked };
}

/** Poker: everyone checks it down; the lucky seat's share of the pots (ties split). */
export function pokerWinShare(luck: number, hands: number, players = 6, seed = 1) {
  const rng = new SeededRng(seed);
  let share = 0;
  for (let i = 0; i < hands; i++) {
    const entries = Array.from({ length: players }, (_, k) => ({ seat: k, stack: 1000, ...(k === 1 ? { luck } : {}) }));
    const h = new PokerHand(rng, entries, i % players, 5, 10);
    h.start();
    for (let guard = 0; guard < 200 && !h.done; guard++) {
      const w = h.waiting;
      if (w === null) break;
      const L = h.legal();
      h.act(w, L.check ? { kind: 'check' } : { kind: 'call' });
    }
    const wins = h.steps.filter((s) => s.kind === 'win') as { seat: number; amount: number }[];
    const total = wins.reduce((a, s) => a + s.amount, 0);
    share += wins.filter((s) => s.seat === 1).reduce((a, s) => a + s.amount, 0) / total;
  }
  return share / hands;
}
