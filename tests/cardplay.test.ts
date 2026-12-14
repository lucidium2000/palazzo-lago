import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { Bankroll } from '../src/rules/bankroll';
import { SeededRng } from '../src/rules/rng';
import { freshMissions, missionEvent } from '../src/client/missions';
import type { PokerPlay as PokerPlayT, PokerNet } from '../src/client/pokerplay';

/**
 * Playing the card tables end to end (pokerplay.ts, blackjackplay.ts): the
 * books (what you staked, what came back, what you cash out), the mission a
 * win completes, and the prompts that say whose turn it is.
 */

let pokerplay: typeof import('../src/client/pokerplay');
let pokerroom: typeof import('../src/client/pokerroom');

beforeAll(async () => {
  installFakeDom();
  pokerplay = await import('../src/client/pokerplay');
  pokerroom = await import('../src/client/pokerroom');
});

const noSound = new Proxy({}, { get: () => () => {} }) as never;

function fakeRoom() {
  const { SEATS, seatAngle, RAIL_A, RAIL_B } = pokerroom;
  const table = new THREE.Group();
  const seats = Array.from({ length: SEATS }, (_, k) => {
    const a = seatAngle(k);
    return { pos: new THREE.Vector3(Math.cos(a) * (RAIL_A + 0.4), 0, Math.sin(a) * (RAIL_B + 0.42)), yaw: -a + Math.PI / 2 };
  });
  return { shell: new THREE.Group(), interior: new THREE.Group(), table, dealer: { pos: new THREE.Vector3(0, 0, -1), yaw: 0 }, seats, rail: seats.map((s) => ({ pos: s.pos.clone().multiplyScalar(1.5), yaw: s.yaw })), lamp: new THREE.Vector3(), update() {} };
}

/** A poker table with you in the open chair (and, if `friend`, a friend in seat 0 instead of the regulars: heads up). */
function pokerSetup(o: { headsUp?: boolean; seed?: number; balance?: number; net?: PokerNet } = {}) {
  const { SEATS, OPEN_SEAT } = pokerroom;
  const bank = new Bankroll({ balance: o.balance ?? 5000 });
  const results: [number, number][] = [];
  const toasts: string[] = [];
  const pk: PokerPlayT = new pokerplay.PokerPlay(
    { sound: noSound, rng: new SeededRng(o.seed ?? 11), bankroll: bank, toast: (t) => toasts.push(t), onResult: (s, r) => results.push([s, r]) },
    fakeRoom() as never,
    null,
    Array.from({ length: SEATS }, (_, k) => ({ person: null, female: k % 2 === 0, open: k === OPEN_SEAT })),
  );
  if (o.net) pk.net = o.net;
  if (o.headsUp) for (let k = 0; k < SEATS; k++) pk.regular[k] = false;
  const eye = new THREE.Vector3(0, 1.2, 1);
  const tick = (s: number) => {
    for (let t = 0; t < s; t += 0.1) pk.update(0.1, eye);
  };
  return { pk, bank, results, toasts, tick, me: OPEN_SEAT };
}

describe('poker: the books', () => {
  it('a pot won by a raise nobody calls is a win: your stake is your blind and the called part, not the bet handed back', () => {
    const s = pokerSetup({ headsUp: true });
    const { pk } = s;
    pk.setLocal(s.me);
    // A friend sits in seat 0 (heads up: no regulars).
    pk.handle('friend', 'Friend', 'f1', { a: 'sit', k: 0, buy: 1000 });
    let raised = false;
    for (let t = 0; t < 120 && !s.results.length; t += 0.1) {
      s.tick(0.1);
      const h = pk.hand;
      if (!h || h.done) continue;
      const w = h.waiting;
      if (w === s.me && pk.isMyTurn) {
        const L = pk.legal()!;
        if (!raised && L.maxTo) {
          raised = true;
          expect(pk.decide({ kind: 'raise', to: Math.max(L.minTo, 100) })).toBe(true);
        } else pk.decide(L.check ? { kind: 'check' } : { kind: 'call' });
      } else if (w === 0 && pk.log.length && pk['caughtUp']) {
        // The friend folds to the raise (checks or calls otherwise).
        const L = h.legal();
        pk.handle('friend', 'Friend', 'f1', { a: 'act', k: 0, id: pk.handId, act: raised ? { kind: 'fold' } : L.check ? { kind: 'check' } : { kind: 'call' } });
      }
    }
    expect(raised).toBe(true);
    expect(s.results).toHaveLength(1);
    const [staked, returned] = s.results[0];
    // Your blind (or the blind you raised from) was at stake, and the friend's blind is your profit.
    expect(staked).toBeLessThanOrEqual(10);
    expect(staked).toBeGreaterThan(0);
    expect(returned).toBeGreaterThan(staked);
    // ...so the poker mission completes.
    expect(missionEvent(freshMissions(), { kind: 'result', game: 'poker', staked, returned }).completed).toContain('poker');
  });

  it('standing up as a hand ends (before the table settles) cashes out what you really have', () => {
    for (const seed of [3, 5, 8, 13]) {
      const s = pokerSetup({ seed });
      const { pk, bank } = s;
      pk.setLocal(s.me);
      const afterBuy = bank.balance;
      // Play to the end of a hand: call or check everything.
      for (let t = 0; t < 200 && !pk.view.ended; t += 0.1) {
        s.tick(0.1);
        if (pk.isMyTurn) {
          const L = pk.legal();
          if (L) pk.decide(L.check ? { kind: 'check' } : { kind: 'call' });
        }
      }
      expect(pk.view.ended).toBe(true);
      // The hand is over on the table but not settled back to the seat yet.
      expect(pk.hand?.done).toBe(true);
      const truth = pk.hand!.stacks().get(s.me)!;
      expect(pk.myStack).toBe(truth);
      pk.setLocal(null);
      expect(bank.balance - afterBuy, `seed ${seed}`).toBe(truth);
    }
  });

  it('standing up mid-hand, right after acting (the table still showing your chips), cashes out what is behind', () => {
    const s = pokerSetup({ seed: 21 });
    const { pk, bank } = s;
    pk.setLocal(s.me);
    const afterBuy = bank.balance;
    for (let t = 0; t < 200 && !pk.isMyTurn; t += 0.1) s.tick(0.1);
    const L = pk.legal()!;
    expect(L).toBeTruthy();
    // A raise: the chips leave your stack at once, before the table shows them going out.
    pk.decide(L.maxTo > L.minTo ? { kind: 'raise', to: L.minTo } : { kind: 'call' });
    const behind = pk.hand!.player(s.me)!.stack;
    expect(behind).toBeLessThan(1000);
    expect(pk.myStack).toBe(behind);
    pk.setLocal(null);
    expect(bank.balance - afterBuy).toBe(behind);
  });
});

describe('poker: rebuy', () => {
  it('busted at the end of a hand, a rebuy before the table settles is kept (the settle used to overwrite it)', () => {
    let tried = 0;
    for (const seed of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
      const s = pokerSetup({ seed, headsUp: true });
      const { pk, bank } = s;
      pk.setLocal(s.me);
      pk.handle('friend', 'Friend', 'f1', { a: 'sit', k: 0, buy: 1000 });
      // Both all in: one of you busts.
      for (let t = 0; t < 200 && !pk.view.ended; t += 0.1) {
        s.tick(0.1);
        const h = pk.hand;
        if (!h || h.done) continue;
        if (pk.isMyTurn && pk.legal()) pk.decide({ kind: 'allin' });
        else if (h.waiting === 0 && pk['caughtUp']) pk.handle('friend', 'Friend', 'f1', { a: 'act', k: 0, id: pk.handId, act: h.legal().check ? { kind: 'check' } : { kind: 'call' } });
      }
      expect(pk.view.ended).toBe(true);
      expect(pk.hand?.done).toBe(true);
      if (pk.myStack > 0) continue;
      tried++;
      // Bust: Rebuy is offered at once, and what it buys is still there after the settle.
      expect(pk.canRebuy()).toBe(true);
      expect(pk.prompt()).toMatch(/^Out of chips · Rebuy/);
      const before = bank.balance;
      pk.rebuy();
      expect(bank.balance).toBe(before - 1000);
      expect(pk.myStack).toBe(1000);
      for (let t = 0; t < 10 && pk.hand; t += 0.1) s.tick(0.1);
      expect(pk.hand).toBeNull();
      expect(pk.owners.get(s.me)!.stack).toBe(1000);
      expect(pk.myStack).toBe(1000);
      break;
    }
    expect(tried).toBe(1);
  });
});

describe('poker: sitting down short', () => {
  it('without the buy-in minimum: one toast, not one a frame while you stay on the chair', () => {
    const s = pokerSetup({ balance: 60 });
    for (let i = 0; i < 30; i++) s.pk.setLocal(s.me);
    expect(s.pk.mySeat).toBeNull();
    expect(s.toasts.filter((t) => /to sit in/.test(t))).toHaveLength(1);
    expect(s.bank.balance).toBe(60);
  });
});

describe('poker: what to do now', () => {
  it('the prompt says whose turn it is, and on yours what you can do', () => {
    const s = pokerSetup({ seed: 4 });
    const { pk } = s;
    expect(pk.prompt()).toBe('Sit down to play');
    pk.setLocal(s.me);
    const seen = new Set<string>();
    let mine = 0;
    for (let t = 0; t < 300 && mine < 3; t += 0.1) {
      s.tick(0.1);
      const p = pk.prompt();
      seen.add(p.replace(/\$[\d,]+/g, '$'));
      if (pk.isMyTurn && pk.legal()) {
        const L = pk.legal()!;
        expect(p).toMatch(/^Your turn: /);
        expect(p).toMatch(L.check ? /Check/ : /to call · Call/);
        mine++;
        pk.decide(L.check ? { kind: 'check' } : { kind: 'call' });
      } else if (pk.inHand && pk.view.turn !== null && pk.view.turn !== s.me) expect(p).toMatch(/^Waiting for (Eleanor|Vinnie|Priya|Marcus|Margo|Sal|Rosa|Dale)…$/);
    }
    expect(mine).toBeGreaterThan(0);
    expect([...seen].some((x) => x.startsWith('Waiting for'))).toBe(true);
  });
});

describe('blackjack: what to do now, and rebet', () => {
  async function bjSetup(balance = 1000) {
    const pit = await import('../src/client/pit');
    const { BlackjackPlay } = await import('../src/client/blackjackplay');
    const group = new THREE.Group();
    const seats = [0, 1, 2, 3, 4, 5, 6].map((k) => {
      const a = pit.spotAngle(k);
      return { pos: new THREE.Vector3(Math.cos(a) * (pit.R + 0.42), 0, Math.sin(a) * (pit.R + 0.42)), yaw: -a + Math.PI / 2 };
    });
    const bank = new Bankroll({ balance });
    const toasts: string[] = [];
    const bj = new BlackjackPlay({ sound: noSound, rng: new SeededRng(9), bankroll: bank, toast: (t) => toasts.push(t) }, { group, dealer: { pos: new THREE.Vector3(), yaw: 0 }, seats } as never, null, [], 25);
    const eye = new THREE.Vector3(0, 1.2, 1);
    const tick = (s: number) => {
      for (let t = 0; t < s; t += 0.1) bj.update(0.1, eye);
    };
    return { bj, bank, toasts, tick };
  }

  it('says what to do at each point of a hand: bet, Ready, your turn (Hit or Stand), then bet again', async () => {
    const { bj, tick } = await bjSetup();
    expect(bj.prompt()).toBe('Sit down to play');
    bj.setLocal(3);
    expect(bj.prompt()).toBe('Place your bet (min $25)');
    bj.addBet(5);
    expect(bj.prompt()).toBe('$5 down · table minimum $25');
    bj.addBet(25);
    expect(bj.prompt()).toBe('Bet $30 · press Ready to deal');
    bj.deal();
    let turns = 0;
    for (let t = 0; t < 120 && !(bj.phase === 'betting' && bj.roundId > 0); t += 0.1) {
      tick(0.1);
      if (bj.isMyTurn && bj.legal().hit) {
        expect(bj.prompt()).toMatch(/^Your turn: (soft )?\d+ · Hit or Stand/);
        turns++;
        bj.decide('stand');
      } else if (bj.phase === 'round') expect(bj.prompt()).not.toMatch(/Your turn/);
    }
    expect(bj.phase).toBe('betting');
    expect(bj.prompt()).toBe('Place your bet (min $25) or Rebet');
    // (A natural or a dealer blackjack never asks.)
    expect(turns).toBeLessThanOrEqual(1);
  });

  it('rebet with less than last bet: what you have, if it makes the minimum; under the minimum it is off', async () => {
    const { bj, bank, tick } = await bjSetup(1000);
    bj.setLocal(3);
    bj.addBet(500);
    bj.addBet(100);
    bj.deal();
    for (let t = 0; t < 120 && !(bj.phase === 'betting' && bj.roundId > 0); t += 0.1) {
      tick(0.1);
      if (bj.isMyTurn && bj.legal().stand) bj.decide('stand');
    }
    tick(3);
    // Down to $300 (say): Rebet puts down the $300, not nothing.
    bank.debit(bank.balance - 300, 'bet', 'test');
    const rebet = () => bj.controls()!.find((c) => c.id === 'bjrebet')!;
    expect(rebet().disabled).toBe(false);
    expect(rebet().sub).toBe('$300');
    rebet().onPress();
    expect(bj.myStaked).toBe(300);
    expect(bank.balance).toBe(0);
    bj.clearBet();
    expect(bank.balance).toBe(300);
    // Under the table minimum: Rebet is off.
    bank.debit(290, 'bet', 'test');
    expect(rebet().disabled).toBe(true);
  });
});

/** A host's table and a guest's, wired the way net/pokersync.ts does (snapshots out, requests in, the guest's cards sealed to it). */
function pokerPair(seed = 31) {
  const host = pokerSetup({ seed });
  const guest = pokerSetup({ seed: seed + 1 });
  let dirty = true;
  host.pk.net = { role: 'host', request: () => {}, changed: () => (dirty = true), dealt: () => (dirty = true) };
  guest.pk.net = { role: 'guest', request: (d) => host.pk.handle(d.me, d.name, 'g1', d), changed: () => {}, dealt: () => {} };
  let since = 0;
  const tick = (s: number) => {
    for (let t = 0; t < s; t += 0.1) {
      host.pk.update(0.1, new THREE.Vector3(0, 1.2, 1));
      since += 0.1;
      if ((dirty && since >= 0.25) || since > 3) {
        dirty = false;
        since = 0;
        guest.pk.applySnapshot(JSON.parse(JSON.stringify({ ...host.pk.snapshot(), lv: 1 })));
        for (const h of host.pk.holeCards()) if (h.token === guest.pk.me) guest.pk.setHole(host.pk.handId, h.ids);
      }
      guest.pk.update(0.1, new THREE.Vector3(0, 1.2, 1));
    }
  };
  return { host, guest, tick };
}

describe('poker: host and guest', () => {
  it('both seated with the regulars: hands deal, both get turns, every hand ends, and both books add up (playing on, standing up)', () => {
    const { host, guest, tick } = pokerPair();
    host.pk.setLocal(3);
    guest.pk.setLocal(0);
    tick(2);
    expect(host.pk.owners.get(0)?.token).toBe(guest.pk.me);
    expect(guest.pk.mySeat).toBe(0);
    expect(guest.pk.myStack).toBe(1000);
    const hb = host.bank.balance,
      gb = guest.bank.balance;
    const turns = { host: 0, guest: 0 };
    for (let t = 0; t < 900 && (host.results.length < 6 || guest.results.length < 6); t += 0.1) {
      tick(0.1);
      for (const [who, s] of [['host', host], ['guest', guest]] as const) {
        if (!s.pk.isMyTurn) continue;
        const L = s.pk.legal();
        if (!L) continue;
        turns[who]++;
        // Mostly call; now and then a raise; fold to a big bet.
        const r = (turns[who] * 7) % 10;
        s.pk.decide(r === 3 && L.maxTo > L.minTo ? { kind: 'raise', to: L.minTo } : !L.check && L.call > 200 ? { kind: 'fold' } : L.check ? { kind: 'check' } : { kind: 'call' });
      }
    }
    expect(turns.host).toBeGreaterThan(3);
    expect(turns.guest).toBeGreaterThan(3);
    expect(host.results.length).toBeGreaterThanOrEqual(6);
    expect(guest.results.length).toBeGreaterThanOrEqual(6);
    // Between hands (the last one settled, the next not dealt), both stand up: each walks away with
    // the buy-in plus what the hands said they won or lost.
    for (let t = 0; t < 60 && !(host.pk.hand === null && host.pk.log.length > 0); t += 0.1) tick(0.1);
    expect(host.pk.hand).toBeNull();
    const net = (r: [number, number][]) => r.reduce((a, [s, x]) => a + x - s, 0);
    host.pk.setLocal(null);
    guest.pk.setLocal(null);
    tick(1);
    expect(host.bank.balance - hb).toBeCloseTo(1000 + net(host.results), 6);
    expect(guest.bank.balance - gb).toBeCloseTo(1000 + net(guest.results), 6);
    expect(host.pk.owners.size).toBe(0);
  });
});

async function bjPair() {
  const pit = await import('../src/client/pit');
  const { BlackjackPlay } = await import('../src/client/blackjackplay');
  const mk = (seed: number) => {
    const group = new THREE.Group();
    const seats = [0, 1, 2, 3, 4, 5, 6].map((k) => {
      const a = pit.spotAngle(k);
      return { pos: new THREE.Vector3(Math.cos(a) * (pit.R + 0.42), 0, Math.sin(a) * (pit.R + 0.42)), yaw: -a + Math.PI / 2 };
    });
    const bank = new Bankroll({ balance: 1000 });
    const results: [number, number][] = [];
    const toasts: string[] = [];
    // Two guests (regulars) at seats 0 and 6.
    const bj = new BlackjackPlay({ sound: noSound, rng: new SeededRng(seed), bankroll: bank, toast: (t) => toasts.push(t), onResult: (s, r) => results.push([s, r]) }, { group, dealer: { pos: new THREE.Vector3(), yaw: 0 }, seats } as never, null, [{ seat: 0, person: null }, { seat: 6, person: null }], 25);
    return { bj, bank, results, toasts };
  };
  const host = mk(5),
    guest = mk(6);
  let dirty = true,
    since = 0;
  host.bj.net = { role: 'host', request: () => {}, changed: () => (dirty = true) };
  guest.bj.net = { role: 'guest', request: (d) => host.bj.handle(d.me, d.name, 'g1', d), changed: () => {} };
  const eye = new THREE.Vector3(0, 1.2, 1);
  const tick = (s: number) => {
    for (let t = 0; t < s; t += 0.1) {
      host.bj.update(0.1, eye);
      since += 0.1;
      if ((dirty && since >= 0.25) || since > 3) {
        dirty = false;
        since = 0;
        guest.bj.applySnapshot(JSON.parse(JSON.stringify({ ...host.bj.snapshot(), lv: 1 })));
      }
      guest.bj.update(0.1, eye);
    }
  };
  return { host, guest, tick };
}

describe('blackjack: host and guest', () => {
  it('both make for the same stool: the guest is refused, and chips it put down before it knew come back', async () => {
    const { host, guest, tick } = await bjPair();
    host.bj.setLocal(2);
    // The guest sits before any snapshot has told it the stool is the host's, and bets at once.
    guest.bj.setLocal(2);
    expect(guest.bj.addBet(100)).toBe(true);
    expect(guest.bank.balance).toBe(900);
    tick(1);
    // Now it knows: it can't bet there, and getting up (main does when the seat is refused) gives the $100 back.
    expect(guest.bj.addBet(25)).toBe(false);
    guest.bj.setLocal(2);
    expect(guest.bj.mySeat).toBeNull();
    expect(guest.bank.balance).toBe(1000);
    expect(host.bj.owners.get(2)?.token).toBe(host.bj.me);
  });


  it('both bet and play every round to the end; both books add up; the guest leaving mid-round loses only that stake', async () => {
    const { host, guest, tick } = await bjPair();
    host.bj.setLocal(2);
    guest.bj.setLocal(4);
    tick(1);
    expect(host.bj.owners.get(4)?.token).toBe(guest.bj.me);
    let rounds = 0;
    const turns = { host: 0, guest: 0 };
    for (let r = 0; r < 6; r++) {
      expect(host.bj.addBet(25)).toBe(true);
      expect(guest.bj.addBet(50)).toBe(true);
      tick(0.5);
      expect(guest.bj.prompt()).toMatch(/^Bet \$50 · press Ready to deal$/);
      host.bj.deal();
      const id0 = host.bj.roundId;
      for (let t = 0; t < 120 && !(host.bj.phase === 'betting' && host.bj.roundId > id0 && guest.bj.phase === 'betting'); t += 0.1) {
        tick(0.1);
        for (const [who, s] of [['host', host], ['guest', guest]] as const) {
          if (!s.bj.isMyTurn || !s.bj.legal().stand) continue;
          turns[who]++;
          expect(s.bj.prompt()).toMatch(/Hit or Stand/);
          s.bj.decide(turns[who] % 3 === 0 ? 'hit' : 'stand');
        }
      }
      expect(host.bj.phase).toBe('betting');
      rounds++;
      tick(1);
    }
    expect(rounds).toBe(6);
    expect(host.results).toHaveLength(6);
    expect(guest.results).toHaveLength(6);
    const net = (r: [number, number][]) => r.reduce((a, [s, x]) => a + x - s, 0);
    expect(host.bank.balance).toBeCloseTo(1000 + net(host.results), 6);
    expect(guest.bank.balance).toBeCloseTo(1000 + net(guest.results), 6);
    // The guest bets, the round starts, and they get up: the host's table plays their hand out (stands it);
    // they don't get that stake back, and nothing else goes missing.
    const before = guest.bank.balance;
    guest.bj.addBet(25);
    host.bj.addBet(25);
    tick(0.5);
    host.bj.deal();
    for (let t = 0; t < 30 && host.bj.phase !== 'round'; t += 0.1) tick(0.1);
    tick(0.5);
    guest.bj.setLocal(null);
    const id0 = host.bj.roundId;
    for (let t = 0; t < 120 && !(host.bj.phase === 'betting' && host.bj.roundId >= id0); t += 0.1) {
      tick(0.1);
      if (host.bj.isMyTurn && host.bj.legal().stand) host.bj.decide('stand');
    }
    tick(4);
    expect(host.bj.phase).toBe('betting');
    expect(host.bj.owners.has(4)).toBe(false);
    // Paid out as it fell (the guest's table plays the round to its settle, as they're still watching it).
    expect(guest.bank.balance).toBeCloseTo(before - 25 + (guest.results.length > 6 ? guest.results[6][1] : 0), 6);
  });
});

describe('getting up from the panel', () => {
  it('poker: Stand up is there whenever it is not your turn, mid-hand too (it folds you), not just the seconds between hands', () => {
    const s = pokerSetup({ seed: 6 });
    let left = 0;
    (s.pk as unknown as { ctx: { leave?: () => void } }).ctx.leave = () => left++;
    s.pk.setLocal(s.me);
    let sawMid = false;
    for (let t = 0; t < 200 && !sawMid; t += 0.1) {
      s.tick(0.1);
      const ids = s.pk.controls()!.map((c) => c.id);
      if (s.pk.isMyTurn && s.pk.legal()) {
        expect(ids).not.toContain('pkleave');
        s.pk.decide(s.pk.legal()!.check ? { kind: 'check' } : { kind: 'call' });
      } else if (s.pk.inHand) {
        expect(ids).toContain('pkleave');
        expect(s.pk.controls()!.find((c) => c.id === 'pkleave')!.sub).toMatch(/^fold · cash out/);
        sawMid = true;
      }
    }
    expect(sawMid).toBe(true);
  });

  it('blackjack: Leave while betting (your waiting bet comes back with you), not while your hand is played', async () => {
    const pit = await import('../src/client/pit');
    const { BlackjackPlay } = await import('../src/client/blackjackplay');
    const seats = [0, 1, 2, 3, 4, 5, 6].map((k) => ({ pos: new THREE.Vector3(Math.cos(pit.spotAngle(k)) * 1.6, 0, Math.sin(pit.spotAngle(k)) * 1.6), yaw: 0 }));
    const bank = new Bankroll({ balance: 1000 });
    let bj!: InstanceType<typeof BlackjackPlay>;
    bj = new BlackjackPlay({ sound: noSound, rng: new SeededRng(3), bankroll: bank, leave: () => bj.setLocal(null) }, { group: new THREE.Group(), dealer: { pos: new THREE.Vector3(), yaw: 0 }, seats } as never, null, [], 25);
    bj.setLocal(3);
    bj.addBet(25);
    expect(bj.controls()!.find((c) => c.id === 'bjleave')!.sub).toBe('$25 back');
    bj.deal();
    let inTurn = false;
    for (let t = 0; t < 60 && !bj.isMyTurn; t += 0.1) bj.update(0.1, new THREE.Vector3());
    if (bj.isMyTurn) {
      inTurn = true;
      expect(bj.controls()!.map((c) => c.id)).not.toContain('bjleave');
      bj.decide('stand');
    }
    for (let t = 0; t < 60 && bj.phase !== 'betting'; t += 0.1) bj.update(0.1, new THREE.Vector3());
    expect(inTurn).toBe(true);
    bj.addBet(50);
    const before = bank.balance;
    bj.controls()!.find((c) => c.id === 'bjleave')!.onPress();
    expect(bj.mySeat).toBeNull();
    expect(bank.balance).toBe(before + 50);
  });
});

describe('blackjack: joining a room while seated', () => {
  it('seated and betting alone, then the room connects: you end up at the host’s table, chips intact', async () => {
    const { host, guest, tick } = await bjPair();
    const net = guest.bj.net!;
    guest.bj.net = null;
    guest.bj.setLocal(2);
    guest.bj.addBet(50);
    for (let t = 0; t < 1; t += 0.1) guest.bj.update(0.1, new THREE.Vector3());
    host.bj.setLocal(0);
    guest.bj.net = net;
    tick(4);
    expect(guest.bj.mirror).toBe(true);
    expect(host.bj.owners.get(2)?.token).toBe(guest.bj.me);
    // The $50 is either still down at the host's table or back in the wallet: never gone.
    expect(guest.bank.balance + guest.bj.myStaked).toBe(1000);
  });
});
