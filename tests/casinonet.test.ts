import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { pick } from '../src/client/net/authority';
import { rowRandom, rowSpinAt, rowSpinIndex } from '../src/client/slots/rowsched';
import { casinoRoom, CRAPS_AT, ROULETTE_AT, type Casino } from './helpers/casinoroom';

/**
 * The casino games shared by a room (net/casinonet.ts): real tables on every
 * machine of a simulated room, checked for the same outcomes, the same chips,
 * the same turns; late joiners; and the runner (the host) leaving mid-game.
 */

type Bettable = { bet(id: string, amount?: number): boolean };
const rBet = (c: Casino, id: string, amount: number) => (c.roulette as unknown as Bettable).bet(id, amount);
const near = (at: THREE.Vector3, dx = 0, dz = 1.4) => ({ x: at.x + dx, z: at.z + dz });

describe('who runs the games', () => {
  it('the host; else who claimed it; else the lowest settled id', () => {
    expect(pick([{ id: 'b', host: true }, { id: 'a', claims: true, settled: true }])).toBe('b');
    expect(pick([{ id: 'c', claims: true }, { id: 'a', settled: true }, { id: 'b', settled: true }])).toBe('c');
    expect(pick([{ id: 'c', settled: true }, { id: 'b', settled: true }, { id: 'a' }])).toBe('b');
    expect(pick([{ id: 'd', claims: true }, { id: 'c', claims: true }])).toBe('c');
    expect(pick([{ id: 'a' }])).toBe(null);
  });
});

describe('the slot banks: the regulars spin on the room clock', () => {
  it('the same spin, at the same moment, to the same symbols, wherever it is worked out', () => {
    for (let i = 0; i < 6; i++) {
      const k = rowSpinIndex(i, 500);
      expect(rowSpinAt(i, k)).toBeLessThanOrEqual(500);
      expect(rowSpinAt(i, k + 1)).toBeGreaterThan(500);
      const a = rowRandom(i, k),
        b = rowRandom(i, k);
      expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    }
  });
});

describe('roulette: one wheel for the room', () => {
  it('three players: everyone sees everyone’s chips, one spin, the same pocket, rotor and ball', async () => {
    const cr = await casinoRoom([near(ROULETTE_AT), near(ROULETTE_AT, 0.6), near(ROULETTE_AT, -0.6)]);
    const [a, b, c] = cr.cs;
    expect(a.net.auth.mine && !b.net.auth.mine && !c.net.auth.mine).toBe(true);
    expect(rBet(a, 'red', 25)).toBe(true);
    expect(rBet(b, 'black', 50)).toBe(true);
    expect(rBet(c, 'straight:17', 10)).toBe(true);
    cr.room.step(30);
    // Each sees the other two players' chips on their layout.
    for (const x of cr.cs) expect(Object.keys(x.mirror.debug()).length).toBe(2);
    expect(a.mirror.debug()[b.m.id].roulette.black?.amount).toBe(50);
    expect(a.mirror.debug()[c.m.id].roulette['straight:17']?.amount).toBe(10);
    expect(c.mirror.debug()[a.m.id].roulette.red?.amount).toBe(25);
    // The croupier (the runner's) calls and spins; every wheel spins the same.
    cr.until(() => cr.cs.every((x) => x.roulette.spinAge !== null), 60 * 30, 'the spin');
    const spinOf = (x: Casino) => (x.roulette as unknown as { spin: { target: number; plan: { duration: number }; rotor0: number; aim: number } }).spin;
    const s0 = spinOf(a);
    for (const x of [b, c]) {
      const s = spinOf(x);
      expect(s.target).toBe(s0.target);
      expect(s.rotor0).toBeCloseTo(s0.rotor0, 2);
      expect(s.aim).toBeCloseTo(s0.aim, 5);
      expect(s.plan.duration).toBeCloseTo(s0.plan.duration, 5);
    }
    cr.until(() => cr.cs.every((x) => x.roulette.spinAge === null), 60 * 20, 'the spin to finish');
    const pocket = s0.target;
    const won = (bet: string) => (bet === 'red' ? [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(pocket) : bet === 'black' ? pocket > 0 && pocket < 37 && ![1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(pocket) : pocket === 17);
    expect(a.bank.balance).toBe(5000 + (won('red') ? 25 : -25));
    expect(b.bank.balance).toBe(5000 + (won('black') ? 50 : -50));
    expect(c.bank.balance).toBe(5000 + (won('straight') ? 350 : -10));
    expect(cr.cs.map((x) => x.net.roulette.spins)).toEqual([1, 1, 1]);
  }, 180000);

  it('a late joiner walks into a spin already rolling: same pocket, caught up mid-spin', async () => {
    const cr = await casinoRoom([near(ROULETTE_AT), near(ROULETTE_AT, 0.6)]);
    const [a] = cr.cs;
    rBet(a, 'red', 25);
    cr.until(() => (a.roulette.spinAge ?? 0) > 2, 60 * 30, 'a spin under way');
    const c = await cr.join(near(ROULETTE_AT, -0.6));
    cr.until(() => c.roulette.spinAge !== null, 60 * 5, 'the late joiner to see it');
    expect(c.roulette.spinAge!).toBeGreaterThan(1.5);
    const target = (x: Casino) => (x.roulette as unknown as { spin: { target: number } | null }).spin?.target;
    expect(target(c)).toBe(target(a));
  }, 180000);

  it('the host leaves with bets down: the next player runs the wheel and everyone still spins together', async () => {
    const cr = await casinoRoom([near(ROULETTE_AT), near(ROULETTE_AT, 0.6), near(ROULETTE_AT, -0.6)]);
    const [a, b, c] = cr.cs;
    cr.leave(a);
    rBet(b, 'red', 25);
    rBet(c, 'black', 25);
    cr.until(() => b.net.auth.mine, 60 * 5, 'a new runner');
    expect(c.net.auth.id).toBe(b.m.id);
    cr.until(() => b.roulette.spinAge !== null && c.roulette.spinAge !== null, 60 * 30, 'the spin');
    const target = (x: Casino) => (x.roulette as unknown as { spin: { target: number } | null }).spin?.target;
    expect(target(b)).toBe(target(c));
  }, 180000);
});

type RollView = { roll: { result: { dice: [number, number] }; plan: { frames: { p: THREE.Vector3 }[][]; duration: number } } | null };
const rollOf = (c: Casino) => (c.craps as unknown as RollView).roll;
/** Where each die comes to rest (table-local), and the dice shown. */
const landing = (c: Casino) => {
  const r = rollOf(c)!;
  const last = r.plan.frames[r.plan.frames.length - 1];
  return { dice: r.result.dice, at: last.map((d) => d.p.toArray().map((v) => Math.round(v * 1e4) / 1e4)) };
};
const atRail = (dx: number) => ({ x: CRAPS_AT.x + dx, z: CRAPS_AT.z + 1.2 });

describe('craps: one pair of dice for the room', () => {
  it('the shooter throws; everyone sees the same dice along the same path, the same point; a seven-out passes the dice', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(0), atRail(1)]);
    const [a] = cr.cs;
    cr.room.step(30);
    const shooter = a.net.craps.shooter;
    expect(shooter).toMatch(/^p\d$/);
    for (const x of cr.cs) expect(x.net.craps.shooter).toBe(shooter);
    const sc = cr.cs.find((x) => x.m.id === shooter)!;
    const others = cr.cs.filter((x) => x !== sc);
    // Everyone bets the line (and sees each other's chips there).
    for (const x of cr.cs) expect(x.craps.bet('pass', 10)).toBe(true);
    cr.room.step(30);
    expect(a.mirror.debug()[others.find((x) => x !== a)?.m.id ?? sc.m.id].craps.pass?.amount).toBe(10);
    // Not your dice: nothing happens.
    others[0].craps.throwDice();
    cr.room.step(20);
    expect(cr.cs.every((x) => x.craps.phase === 'betting')).toBe(true);
    expect(others[0].toasts.some((t) => /has the dice/.test(t))).toBe(true);
    // The shooter's throw, a hand-thrown one (VR: its start and velocity), comes out 3-1: the point is 4.
    a.rng.queue.push(2, 0);
    sc.craps.throwDice(new THREE.Vector3(1.0, 0.25, 0.3), new THREE.Vector3(-4, 1.2, -0.4));
    cr.until(() => cr.cs.every((x) => rollOf(x) !== null), 60 * 3, 'the roll everywhere');
    const l0 = landing(a);
    expect(l0.dice).toEqual([3, 1]);
    for (const x of cr.cs) expect(landing(x)).toEqual(l0);
    cr.until(() => cr.cs.every((x) => x.craps.phase === 'betting'), 60 * 15, 'the roll to settle');
    for (const x of cr.cs) expect(x.craps.game.point).toBe(4);
    // Seven out: the line loses everywhere and the dice go to the next player round the table.
    a.rng.queue.push(3, 2);
    sc.craps.throwDice();
    cr.until(() => cr.cs.every((x) => rollOf(x) !== null), 60 * 3, 'the second roll');
    cr.until(() => cr.cs.every((x) => x.craps.phase === 'betting'), 60 * 15, 'it to settle');
    for (const x of cr.cs) {
      expect(x.craps.game.point).toBe(null);
      expect(x.bank.balance).toBe(4990);
    }
    cr.room.step(30);
    const next = a.net.craps.shooter;
    expect(next).not.toBe(shooter);
    for (const x of cr.cs) expect(x.net.craps.shooter).toBe(next);
  }, 180000);

  it('the regulars take their turn: a regular with the dice throws on their own, seen by everyone', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(1)]);
    const [a, b] = cr.cs;
    cr.room.step(30);
    (a.net.craps as unknown as { setShooter(id: string): void }).setShooter('npc:1');
    cr.until(() => b.net.craps.shooter === 'npc:1', 60, 'the regular to have the dice');
    expect(b.craps.status()).toMatch(/regular at the rail is shooting/);
    cr.until(() => a.npcThrows.length > 0 && b.npcThrows.length > 0, 60 * 20, 'the regular’s throw');
    expect(a.npcThrows[0]).toBe(1);
    expect(b.npcThrows[0]).toBe(1);
    cr.until(() => rollOf(a) !== null && rollOf(b) !== null, 60 * 2, 'the roll on both');
    expect(landing(b)).toEqual(landing(a));
  }, 180000);

  it('a late joiner sees the dice already flying, lands on the same numbers and has the puck where everyone has it', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(1)]);
    const [a] = cr.cs;
    cr.room.step(30);
    const sc = cr.cs.find((x) => x.m.id === a.net.craps.shooter)!;
    sc.craps.bet('pass', 10);
    a.rng.queue.push(4, 4); // 5-5: the point is 10
    sc.craps.throwDice();
    cr.until(() => rollOf(a) !== null, 60 * 2, 'the roll');
    cr.room.step(40);
    const c = await cr.join(atRail(0));
    cr.until(() => rollOf(c) !== null, 60 * 3, 'the joiner to see the roll');
    expect(landing(c).dice).toEqual([5, 5]);
    cr.until(() => cr.cs.every((x) => x.craps.phase === 'betting'), 60 * 15, 'settled');
    cr.room.step(30);
    expect(c.craps.game.point).toBe(10);
  }, 180000);

  it('the host leaves: the next player runs the table, the dice stay with a player who is still here, and rolls carry on', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(0), atRail(1)]);
    const [a] = cr.cs;
    cr.room.step(30);
    a.craps.bet('pass', 10);
    cr.leave(a);
    const [b, c] = cr.cs;
    cr.until(() => b.net.auth.mine && c.net.auth.id === b.m.id, 60 * 5, 'a new runner');
    cr.until(() => !!b.net.craps.shooter && b.net.craps.shooter !== a.m.id && c.net.craps.shooter === b.net.craps.shooter, 60 * 8, 'a shooter who is here');
    // (The dice may have gone on to a player or to one of the regulars: either way, they roll.)
    const sc = cr.cs.find((x) => x.m.id === b.net.craps.shooter);
    b.rng.queue.push(1, 2); // 2-3
    if (sc) {
      sc.craps.bet('pass', 10);
      sc.craps.throwDice();
    } else expect(b.net.craps.shooter).toMatch(/^npc:/);
    cr.until(() => rollOf(b) !== null && rollOf(c) !== null, 60 * 20, 'the roll');
    expect(landing(b).dice).toEqual([2, 3]);
    expect(landing(c)).toEqual(landing(b));
  }, 180000);
});

const bjNear = (dx: number) => ({ x: 24 + dx, z: 1.6 });
type BjLog = { log: { kind: string; seat?: number; returned?: number; bet?: number; amount?: number }[] };
const settles = (c: Casino, seat: number) => (c.bj as unknown as BjLog).log.filter((s) => s.kind === 'settle' && s.seat === seat);

describe('blackjack: real shared hands', () => {
  it('two players and a friend watching: the same cards dealt to each seat, turns in order, each paid what their hands won', async () => {
    const cr = await casinoRoom([bjNear(-0.5), bjNear(0.5), bjNear(1.5)]);
    const [a, b, c] = cr.cs;
    a.bj.setLocal(1);
    b.bj.setLocal(3);
    cr.room.step(30);
    for (const x of cr.cs) expect(x.bj.owners.size).toBe(2);
    expect(a.bj.addBet(25)).toBe(true);
    expect(b.bj.addBet(50)).toBe(true);
    cr.until(() => cr.cs.every((x) => x.bj.phase === 'round' && x.bj.debug().hands.length > 0), 60 * 20, 'the deal everywhere');
    // Play: each player stands on their turn (and only theirs).
    const turns: number[] = [];
    cr.until(
      () => {
        for (const x of [a, b]) {
          if (x.bj.isMyTurn) {
            expect([a, b].filter((y) => y.bj.isMyTurn).length).toBe(1);
            if (x.bj.decide('stand')) turns.push(x.bj.mySeat!);
          }
        }
        return cr.cs.every((x) => (x.bj as unknown as BjLog).log.some((s) => s.kind === 'settle'));
      },
      60 * 60,
      'the round to settle',
    );
    // Seat 1 plays before seat 3 (the dealer goes round from her left).
    // (A natural blackjack has no turn; whoever does play goes in seat order.)
    expect(turns).toEqual([...new Set(turns)].sort((x, y) => x - y));
    cr.room.step(60 * 6);
    // Everyone (the friend watching too) saw the same cards in the same places.
    const hands = a.bj.debug().hands.sort();
    expect(b.bj.debug().hands.sort()).toEqual(hands);
    expect(c.bj.debug().hands.sort()).toEqual(hands);
    expect(c.bj.mirror).toBe(true);
    const paid = (x: Casino, seat: number, bet: number) => 5000 - bet + settles(x, seat).reduce((s, st) => s + (st.returned ?? 0), 0);
    // (Winnings land when the dealer pushes them over.)
    cr.until(() => Math.abs(a.bank.balance - paid(a, 1, 25)) < 0.01 && Math.abs(b.bank.balance - paid(b, 3, 50)) < 0.01, 60 * 20, 'the payouts');
  }, 180000);

  it('a friend walking up to a table nobody plays sees the same regulars’ hands as the runner', async () => {
    const cr = await casinoRoom([bjNear(0), bjNear(1)]);
    const [a, b] = cr.cs;
    cr.until(() => a.bj.phase === 'round' && b.bj.mirror && b.bj.debug().hands.length > 0, 60 * 60, 'a regulars’ round');
    cr.room.step(60 * 3);
    expect(b.bj.debug().roundId).toBe(a.bj.debug().roundId);
    const seen = (x: Casino) => x.bj.debug().hands.map((h) => h.replace(/\?\?/g, '')).sort();
    expect(seen(b).length).toBe(seen(a).length);
  }, 180000);

  it('the host leaves mid-round: the round is called off, stakes come back, and the next runner deals on', async () => {
    const cr = await casinoRoom([bjNear(-0.5), bjNear(0.5), bjNear(1.5)]);
    const [a, b, c] = cr.cs;
    b.bj.setLocal(1);
    c.bj.setLocal(3);
    cr.room.step(30);
    // (A dealt blackjack can end a round with nobody's turn: deal again until someone has a turn.)
    let turn = false;
    for (let tries = 0; tries < 6 && !turn; tries++) {
      const before = b.bank.balance;
      b.bj.addBet(25);
      c.bj.addBet(25);
      try {
        cr.until(() => b.bj.isMyTurn || c.bj.isMyTurn, 60 * 30, 'a player’s turn');
        turn = true;
        expect(b.bank.balance).toBe(before - 25);
      } catch {
        cr.room.step(60 * 8);
      }
    }
    expect(turn).toBe(true);
    const staked = b.bank.balance + 25,
      cStaked = c.bank.balance + 25;
    cr.leave(a);
    cr.until(() => b.net.auth.mine && c.net.auth.is(b.m.id), 60 * 5, 'a new runner');
    cr.room.step(10);
    expect(b.bank.balance).toBe(staked);
    expect(c.bank.balance).toBe(cStaked);
    // Both sit at the new runner's table and play the next round together.
    cr.until(() => b.bj.owners.size === 2 && c.bj.owners.size === 2, 60 * 5, 'both seated again');
    b.bj.addBet(25);
    c.bj.addBet(25);
    cr.until(() => b.bj.phase === 'round' && c.bj.phase === 'round' && c.bj.debug().hands.length > 0, 60 * 20, 'the next deal');
    cr.until(() => {
      for (const x of [b, c]) if (x.bj.isMyTurn) x.bj.decide('stand');
      return [b, c].every((x) => (x.bj as unknown as BjLog).log.some((s) => s.kind === 'settle'));
    }, 60 * 60, 'the new round to settle');
    cr.room.step(60 * 6);
    expect(c.bj.debug().hands.sort()).toEqual(b.bj.debug().hands.sort());
  }, 180000);
});

type PokerInner = { center: THREE.Vector3; hand: { done: boolean } | null; log: unknown[]; view: { ended: boolean } };
const pkIn = (c: Casino) => c.poker as unknown as PokerInner;

describe('poker: players at one table, in turn', () => {
  async function pokerRoom(n: number) {
    const cr = await casinoRoom(Array.from({ length: n }, () => ({ x: 0, z: 0 })));
    const at = pkIn(cr.cs[0]).center;
    cr.cs.forEach((c, i) => c.m.moveTo(at.x + 0.5 * i, at.z + 1.2));
    return cr;
  }
  /** Everyone in a hand checks or calls when it's their turn (only one at a time). */
  const play = (cs: Casino[]) => {
    const turn = cs.filter((x) => x.poker.isMyTurn);
    expect(turn.length).toBeLessThanOrEqual(1);
    for (const x of turn) {
      const L = x.poker.legal();
      if (L) x.poker.decide(L.check ? { kind: 'check' } : { kind: 'call' });
    }
  };

  it('two players and a watcher: the same board, bets, pot and showdown; hole cards stay private; stacks agree', async () => {
    const cr = await pokerRoom(3);
    const [a, b, c] = cr.cs;
    a.poker.setLocal(1);
    b.poker.setLocal(4);
    cr.until(() => cr.cs.every((x) => x.poker.owners.size === 2), 60 * 5, 'both seated everywhere');
    expect(a.bank.balance).toBe(4000);
    expect(b.bank.balance).toBe(4000);
    // A hand with both of us in it, played out.
    cr.until(() => a.poker.debug().inHand && b.poker.debug().inHand, 60 * 30, 'a hand with both in it');
    const id = a.poker.debug().handId;
    expect(b.poker.debug().myCards.length).toBe(2);
    expect(a.poker.debug().myCards.length).toBe(2);
    // B's cards as A sees them: face down.
    const bSeatOnA = a.poker.debug().seats.find((s) => s.startsWith('4:'))!;
    expect(bSeatOnA).not.toContain(b.poker.debug().myCards[0]);
    cr.until(() => {
      play([a, b]);
      return cr.cs.every((x) => x.poker.debug().handId === id && x.poker.debug().ended);
    }, 60 * 120, 'the hand to end everywhere');
    cr.room.step(60 * 2);
    const view = (x: Casino) => ({ board: x.poker.debug().board, pot: x.poker.debug().pot, seats: x.poker.debug().seats.map((s) => s.replace(/\[[^\]]*\]/, '').replace(/^(\d+):\S+/, '$1')) });
    expect(view(b)).toEqual(view(a));
    expect(view(c)).toEqual(view(a));
    cr.until(() => cr.cs.every((x) => x.poker.debug().handId > id), 60 * 30, 'the next deal');
    const stacks = (x: Casino) => x.poker.owners.size && [...x.poker.owners].map(([k, o]) => `${k}:${o.stack}`).sort().join(',');
    expect(stacks(b)).toBe(stacks(a));
    expect(stacks(c)).toBe(stacks(a));
  }, 180000);

  it('the host leaves mid-hand: the hand is called off, stacks go back to the deal, the next runner deals on', async () => {
    const cr = await pokerRoom(3);
    const [a, b, c] = cr.cs;
    a.poker.setLocal(0);
    b.poker.setLocal(2);
    c.poker.setLocal(4);
    cr.until(() => cr.cs.every((x) => x.poker.owners.size === 3), 60 * 5, 'all seated');
    cr.until(() => b.poker.debug().inHand && c.poker.debug().inHand && pkIn(b).log.length > 4, 60 * 30, 'a hand under way');
    cr.leave(a);
    cr.until(() => b.net.auth.mine && c.net.auth.is(b.m.id), 60 * 5, 'a new runner');
    cr.until(() => b.poker.owners.size === 2 && c.poker.owners.size === 2, 60 * 8, 'both seated at the new table');
    // Their stacks are what they bought in for (the called-off hand gave back the blinds and bets).
    expect(b.poker.owners.get(2)?.stack).toBe(1000);
    expect(c.poker.owners.get(4)?.stack).toBe(1000);
    expect(b.bank.balance + 1000).toBe(5000);
    cr.until(() => b.poker.debug().inHand && c.poker.debug().inHand, 60 * 30, 'the next hand');
    expect(c.poker.debug().myCards.length).toBe(2);
    cr.until(() => {
      play([b, c]);
      return [b, c].every((x) => x.poker.debug().ended);
    }, 60 * 120, 'it to end');
    cr.room.step(60);
    expect(c.poker.debug().board).toEqual(b.poker.debug().board);
  }, 180000);
});

type SlotInner = { outcome: { stops: number[]; win: number } | null; remote: string | null; mode: string; remotePick: { revealed: number[] } | null; game: { pickState: unknown; phase: string }; pickTiles(): { x: number; y: number; w: number; h: number }[]; pickAt(x: number, y: number): void };
const slotIn = (c: Casino, i: number) => c.machines[i] as unknown as SlotInner;

describe('slots: a friend at the machine next to you', () => {
  it('their spin plays on your copy of the machine: the same stops, the same win, their pick bonus tile by tile', async () => {
    const cr = await casinoRoom([{ x: -10, z: 1 }, { x: -10, z: 2 }, { x: -9, z: 3 }]);
    const [a, b, c] = cr.cs;
    a.machines[0].onSpinPressed();
    cr.room.step(10);
    for (const x of [b, c]) {
      expect(slotIn(x, 0).remote).toBe('P0');
      expect(slotIn(x, 0).outcome!.stops).toEqual(slotIn(a, 0).outcome!.stops);
      expect(slotIn(x, 0).outcome!.win).toBe(slotIn(a, 0).outcome!.win);
    }
    // The Garden Pick on Royal Conservatory: opened, then two tiles turned.
    const m = slotIn(a, 2);
    const g = a.machines[2].game as unknown as { pickState: unknown; phase: string };
    g.pickState = { prizes: [5, 10, 2, 50, 3, 8, 15, 4, 6, 20, 25, 7], revealed: [], picksLeft: 3, totalBet: 1, won: 0 };
    g.phase = 'pick';
    m.mode = 'pick';
    a.machines[2].onPickState!(g.pickState as never);
    cr.room.step(10);
    expect(slotIn(b, 2).mode).toBe('pick');
    for (const tile of [3, 9]) {
      const t = m.pickTiles()[tile];
      m.pickAt(t.x + t.w / 2, t.y + t.h / 2);
    }
    cr.room.step(10);
    expect(slotIn(b, 2).remotePick!.revealed).toEqual([3, 9]);
    expect(slotIn(c, 2).remotePick!.revealed).toEqual([3, 9]);
    expect(a.bank.balance).toBeGreaterThan(5000 - 10);
  }, 180000);

  it('Porkbelly Payday is one machine for the room: the same pig to start, and a friend’s spin fills its pots for you too', async () => {
    const cr = await casinoRoom([{ x: -14, z: 1 }, { x: -14, z: 2 }]);
    const [a, b] = cr.cs;
    const bank = (x: Casino) => JSON.stringify(x.piggy.game.bankFor(x.piggy.game.betIndex));
    expect(bank(b)).toBe(bank(a));
    const before = bank(a);
    for (let i = 0; i < 4; i++) {
      a.piggy.onSpinPressed();
      cr.until(() => (a.piggy as unknown as { mode: string }).mode !== 'spinning' && (b.piggy as unknown as { mode: string }).mode !== 'spinning', 60 * 20, 'the spin to land');
      cr.room.step(60 * 4);
      if (a.piggy.game.phase !== 'idle') break;
    }
    expect(bank(a)).not.toBe(before);
    const [pa, pb] = [JSON.parse(bank(a)), JSON.parse(bank(b))];
    expect(pb.pots).toEqual(pa.pots);
    pb.jackpots.forEach((v: number, j: number) => expect(v).toBeCloseTo(pa.jackpots[j], 6));
  }, 180000);
});

describe('over the WebRTC star (the host relays)', () => {
  it('roulette and craps play the same for three players', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(0), atRail(1)], 'star');
    const [a, b, c] = cr.cs;
    cr.room.step(30);
    const sc = cr.cs.find((x) => x.m.id === a.net.craps.shooter)!;
    sc.craps.bet('pass', 10);
    a.rng.queue.push(5, 0); // 6-1: a natural
    sc.craps.throwDice();
    cr.until(() => cr.cs.every((x) => rollOf(x) !== null), 60 * 3, 'the roll everywhere');
    for (const x of [b, c]) expect(landing(x)).toEqual(landing(a));
    rBet(b, 'red', 25);
    cr.until(() => cr.cs.every((x) => x.roulette.spinAge !== null), 60 * 30, 'the spin');
    const target = (x: Casino) => (x.roulette as unknown as { spin: { target: number } | null }).spin?.target;
    expect(target(b)).toBe(target(a));
    expect(target(c)).toBe(target(a));
  }, 180000);
});

describe('drunk luck travels with whoever causes the outcome (rules/luck.ts)', () => {
  it('a friend’s spin and throw use their luck and their losing numbers, never past the cap; everyone sees the same result', async () => {
    const { luckHub } = await import('../src/client/luckhub');
    const cr = await casinoRoom([near(ROULETTE_AT), near(ROULETTE_AT, 0.6)]);
    const [a, b] = cr.cs;
    expect(a.net.auth.mine && !b.net.auth.mine).toBe(true);
    // Roulette: the friend (three drinks in) bets red and asks for the spin; the runner spins with their luck.
    const seen: { luck?: number; losing?: ReadonlySet<number> }[] = [];
    const spin0 = a.roulette.game.spin.bind(a.roulette.game);
    a.roulette.game.spin = (rng, opts = {}) => {
      seen.push({ luck: opts.luck, losing: opts.losing });
      return spin0(rng, opts);
    };
    luckHub.level = () => 3;
    rBet(b, 'red', 25);
    cr.room.step(10);
    b.roulette.ready();
    cr.until(() => cr.cs.every((x) => x.roulette.spinAge !== null), 60 * 30, 'the spin');
    luckHub.level = () => 0;
    expect(seen.length).toBe(1);
    expect(seen[0].luck).toBeCloseTo(1.3, 9);
    // The pockets red loses on: the 18 blacks, 0 and 00.
    expect(seen[0].losing?.size).toBe(20);
    const target = (x: Casino) => (x.roulette as unknown as { spin: { target: number } | null }).spin?.target;
    expect(target(b)).toBe(target(a));
    // A forged request (+999%, junk numbers) is held to the cap and to real pockets.
    b.m.session.emit('rspin?', { lk: 999, lp: [1, 2, 99, -3, 'x'] });
    cr.room.step(5);
    const sp = (a.net.roulette as unknown as { spinner: { luck: number; losing: Set<number> } | null }).spinner;
    expect(sp?.luck).toBe(1.5);
    expect([...(sp?.losing ?? [])]).toEqual([1, 2]);
  }, 180000);

  it('craps: the shooter’s luck rolls the dice (a friend’s from their throw, a regular’s none)', async () => {
    const { luckHub } = await import('../src/client/luckhub');
    const cr = await casinoRoom([atRail(-1), atRail(1)]);
    const [a, b] = cr.cs;
    cr.room.step(30);
    (a.net.craps as unknown as { setShooter(id: string): void }).setShooter(b.m.id);
    cr.room.step(30);
    expect(b.net.craps.shooter).toBe(b.m.id);
    const seen: ({ luck: number; bad: ReadonlySet<number> } | undefined)[] = [];
    const roll0 = a.craps.hostRoll.bind(a.craps);
    a.craps.hostRoll = (from, v, shooter) => {
      seen.push(shooter);
      roll0(from, v, shooter);
    };
    expect(b.craps.bet('pass', 10)).toBe(true);
    luckHub.level = () => 2;
    b.craps.throwDice();
    luckHub.level = () => 0;
    cr.until(() => seen.length > 0, 60 * 3, 'the runner to roll');
    expect(seen[0]?.luck).toBeCloseTo(1.2, 9);
    // Coming out on the pass line, the losing rolls are the craps: 1-1, 1-2, 2-1, 6-6.
    expect([...(seen[0]?.bad ?? [])].sort((x, y) => x - y)).toEqual([0, 1, 6, 35]);
    cr.until(() => cr.cs.every((x) => rollOf(x) !== null), 60 * 3, 'the roll everywhere');
    expect(landing(b).dice).toEqual(landing(a).dice);
  }, 180000);
});
