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
