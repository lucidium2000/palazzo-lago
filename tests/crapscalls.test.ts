import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Bankroll } from '../src/rules/bankroll';
import { CrapsGame } from '../src/rules/craps';
import { CALL_MENU, callBets, callFromWire, checkCall, parseCrapsCall, type CrapsCall } from '../src/rules/crapscalls';
import { CALL_TIMING, CallDesk, CallNet, decideCall, type CallBus } from '../src/client/craps/calldesk';
import { callAck, callLines } from '../src/client/craps/calllines';
import { anchorPx, pxToLocal } from '../src/client/craps/felt';
import { classify } from '../src/client/intents';
import { casinoRoom, CRAPS_AT, type Casino } from './helpers/casinoroom';

/**
 * Calling a bet at craps: a chip tossed into the middle of the layout and a
 * call ("place the six", "hard eight", "yo") — what the call means, which bets
 * it books, the dealers' timing (a prompt, then the chip back), and in a room
 * the machine running the table deciding.
 */

const P = (kind: CrapsCall['kind'], n?: number): CrapsCall => (n === undefined ? { kind } : { kind, n });

describe('what a call means (rules/crapscalls.ts parseCrapsCall)', () => {
  const cases: [string, CrapsCall][] = [
    ['place the six', P('place', 6)],
    ['Place the 6!', P('place', 6)],
    ['six', P('place', 6)],
    ['the eight', P('place', 8)],
    ['eight please', P('place', 8)],
    ['place nine', P('place', 9)],
    ['place the nine', P('place', 9)],
    ['on the four', P('place', 4)],
    ['place the for', P('place', 4)],
    ['ten', P('place', 10)],
    ['five dollars on the five', P('place', 5)],
    ['hard ten', P('hard', 10)],
    ['hard eight', P('hard', 8)],
    ['the hard six', P('hard', 6)],
    ['eight the hard way', P('hard', 8)],
    ['hard 4', P('hard', 4)],
    ['give me a hard ate', P('hard', 8)],
    ['yo', P('yo')],
    ['yo eleven', P('yo')],
    ['eleven', P('yo')],
    ['yo leven!', P('yo')],
    ['any seven', P('any7')],
    ['big red', P('any7')],
    ['seven', P('any7')],
    ['any craps', P('anyCraps')],
    ['craps check', P('anyCraps')],
    ['horn', P('horn')],
    ['horn bet please', P('horn')],
    ['on the horn', P('horn')],
    ['hard ways', P('hardways')],
    ['all the hardways', P('hardways')],
    ['c and e', P('ce')],
    ['C & E', P('ce')],
    ['field', P('field')],
    ['in the field', P('field')],
    ['come', P('come')],
    ['come bet', P('come')],
    ["don't come", P('dontCome')],
    ['boxcars', P('twelve')],
    ['snake eyes', P('two')],
    ['aces', P('two')],
    ['ace deuce', P('three')],
    ['big six', P('big', 6)],
    // The recognizer's alternatives: the first that's a call.
    ['hello | hard eight | hard ate', P('hard', 8)],
  ];
  for (const [heard, call] of cases) it(`"${heard}"`, () => expect(parseCrapsCall(heard)).toEqual(call));

  it('the understanding layer reads them as a bet called to the dealers (intents.ts craps_bet)', () => {
    for (const s of ['place the six', 'hard eight', 'yo eleven', 'any seven', 'horn bet', 'all the hardways', 'big red']) expect(classify(s)?.id, s).toBe('craps_bet');
  });

  it('cheering the dice on, and ordinary talk, are not calls', () => {
    for (const s of ['come on six', 'come on seven', "c'mon eight", 'how are you', 'where is the bar', 'I love this table', 'thank you very much', '']) expect(parseCrapsCall(s), s).toBeNull();
  });

  it('the screen menu covers every number, the hard ways and the props, each with its own key', () => {
    const ids = CALL_MENU.map((m) => JSON.stringify(m.call));
    expect(new Set(ids).size).toBe(CALL_MENU.length);
    expect(new Set(CALL_MENU.map((m) => m.key)).size).toBe(CALL_MENU.length);
    for (const n of [4, 5, 6, 8, 9, 10]) expect(ids).toContain(JSON.stringify(P('place', n)));
    for (const n of [4, 6, 8, 10]) expect(ids).toContain(JSON.stringify(P('hard', n)));
    for (const k of ['yo', 'any7', 'anyCraps', 'field', 'come', 'horn'] as const) expect(ids).toContain(JSON.stringify(P(k)));
  });
});

describe('the bets a call books (callBets, checkCall)', () => {
  it('one bet for a number or a prop, the chip its value', () => {
    expect(callBets(P('place', 6), 25)).toEqual([{ id: 'place6', amount: 25 }]);
    expect(callBets(P('hard', 10), 5)).toEqual([{ id: 'hard10', amount: 5 }]);
    expect(callBets(P('yo'), 5)).toEqual([{ id: 'eleven', amount: 5 }]);
    expect(callBets(P('any7'), 1)).toEqual([{ id: 'any7', amount: 1 }]);
  });

  it('a horn four ways ($5: horn high yo), the hardways four ways, C & E two ways', () => {
    expect(callBets(P('horn'), 4)).toEqual([{ id: 'two', amount: 1 }, { id: 'three', amount: 1 }, { id: 'eleven', amount: 1 }, { id: 'twelve', amount: 1 }]);
    expect(callBets(P('horn'), 5)).toEqual([{ id: 'two', amount: 1 }, { id: 'three', amount: 1 }, { id: 'eleven', amount: 2 }, { id: 'twelve', amount: 1 }]);
    const hw = callBets(P('hardways'), 25) as { id: string; amount: number }[];
    expect(hw.reduce((s, b) => s + b.amount, 0)).toBe(25);
    expect(hw.find((b) => b.id === 'hard6')!.amount).toBeGreaterThan(hw.find((b) => b.id === 'hard4')!.amount);
    expect(callBets(P('ce'), 5)).toEqual([{ id: 'ceC', amount: 2 }, { id: 'ceE', amount: 3 }]);
    expect(typeof callBets(P('horn'), 1)).toBe('string');
  });

  it('the rules decide: no come bet on the come-out, everything else goes up', () => {
    const g = new CrapsGame(new Bankroll({ balance: 100 }));
    expect(checkCall(g, P('come'), 10)).toMatch(/need a point/);
    expect(checkCall(g, P('place', 6), 30)).toEqual([{ id: 'place6', amount: 30 }]);
    g.point = 5;
    expect(checkCall(g, P('come'), 10)).toEqual([{ id: 'come', amount: 10 }]);
    // Over the table maximum.
    expect(checkCall(g, P('place', 8), 6000)).toMatch(/maximum/);
    expect(decideCall({ point: 5, open: false, bets: {}, call: P('field'), amount: 5 })).toBe('Dice are out');
  });

  it('a call off the wire is checked', () => {
    expect(callFromWire({ kind: 'hard', n: 8 })).toEqual(P('hard', 8));
    expect(callFromWire({ kind: 'hard', n: 5 })).toBeNull();
    expect(callFromWire({ kind: 'nope' })).toBeNull();
    expect(callFromWire(null)).toBeNull();
  });

  it('the stickman has a line for every call (recorded later: listed for recording)', () => {
    expect(callAck(P('place', 6))).toBe('Place the six, you got it!');
    const lines = callLines();
    expect(lines).toContain('What do you want, shooter?');
    expect(new Set(lines).size).toBe(lines.length);
  });
});

describe('the dealers\' timing (calldesk.ts CallDesk)', () => {
  it('a chip lands, then the call: booked', () => {
    const d = new CallDesk();
    const { chip, events } = d.land(25);
    expect(events).toEqual([]);
    d.update(2);
    const ev = d.call(P('hard', 8));
    expect(ev).toEqual([{ type: 'book', chip, call: P('hard', 8) }]);
  });

  it('called as it was thrown (a moment before it lands): booked as it lands', () => {
    const d = new CallDesk();
    expect(d.call(P('yo'))[0].type).toBe('held');
    d.update(CALL_TIMING.before - 1);
    const { events } = d.land(5);
    expect(events.map((e) => e.type)).toEqual(['book']);
  });

  it('a call too long before the chip does not count', () => {
    const d = new CallDesk();
    d.call(P('yo'));
    d.update(CALL_TIMING.before + 1);
    expect(d.land(5).events).toEqual([]);
  });

  it('nothing called: the dealer asks, then gives the chip back', () => {
    const d = new CallDesk();
    const { chip } = d.land(5);
    const seen: string[] = [];
    for (let t = 0; t < 20; t += 0.5) for (const e of d.update(0.5)) seen.push(`${e.type}@${d.now}`);
    expect(seen).toEqual([`prompt@${CALL_TIMING.prompt}`, `giveBack@${CALL_TIMING.giveBack}`]);
    expect(d.settle(chip.key)).toBe(chip);
    expect(d.parked).toEqual([]);
  });

  it('a refused call leaves the chip waiting for another (and the clock starts again)', () => {
    const d = new CallDesk();
    const { chip } = d.land(10);
    d.update(5);
    d.call(P('come'));
    expect(d.waiting()).toBeNull();
    d.refuse(chip.key);
    expect(d.waiting()).toBe(chip);
    expect(d.update(CALL_TIMING.prompt - 1)).toEqual([]);
    expect(d.update(1).map((e) => e.type)).toEqual(['prompt']);
  });
});

/** Two machines on a fake wire: a host and a guest. */
function bus() {
  const subs: { id: string; kind: string; fn: (f: { id: string; name: string }, d: Record<string, unknown>) => void }[] = [];
  const mk = (id: string, host: boolean): CallBus => ({
    selfId: id,
    host: () => host,
    emit: (kind, data) => {
      for (const s of subs) if (s.kind === kind && s.id !== id) s.fn({ id, name: id.toUpperCase() }, JSON.parse(JSON.stringify(data)));
    },
    on: (kind, fn) => subs.push({ id, kind, fn }),
  });
  return mk;
}

describe('in a room: the machine running the table books calls (CallNet)', () => {
  it("a guest's call is decided by the host's point and phase", () => {
    const mk = bus();
    const host = { point: null as number | null, open: true };
    const hostNet = new CallNet(mk('host', true), () => host);
    const guestNet = new CallNet(mk('guest', false), () => ({ point: 6, open: true }));
    const seen: string[] = [];
    hostNet.onRoomCall = (w, c, r) => seen.push(`${w.name} ${c.kind} ${typeof r === 'string' ? r : r.map((b) => b.id).join()}`);
    const replies: unknown[] = [];
    // The host is coming out (the guest's table thinks there's a point): no come bet.
    guestNet.ask(1, P('come'), 10, {}, (r) => replies.push(r));
    expect(replies[0]).toMatch(/need a point/);
    host.point = 6;
    guestNet.ask(2, P('come'), 10, {}, (r) => replies.push(r));
    expect(replies[1]).toEqual([{ id: 'come', amount: 10 }]);
    // Dice out on the host: not now.
    host.open = false;
    guestNet.ask(3, P('hard', 8), 5, {}, (r) => replies.push(r));
    expect(replies[2]).toBe('Dice are out');
    expect(seen.length).toBe(3);
  });

  it('no answer (the host left): decided on the guest\'s own table', () => {
    const mk = bus();
    const guest = new CallNet(mk('guest', false), () => ({ point: null, open: true }));
    const out: unknown[] = [];
    guest.ask(1, P('hard', 6), 5, {}, (r) => out.push(r));
    expect(out).toEqual([]);
    guest.update(CallNet.TIMEOUT + 0.1);
    expect(out).toEqual([[{ id: 'hard6', amount: 5 }]]);
  });
});

// ---------------------------------------------------------------------------
// The real table (craps/table.ts), in a simulated room
// ---------------------------------------------------------------------------

const atRail = (dx: number) => ({ x: CRAPS_AT.x + dx, z: CRAPS_AT.z + 1.2 });
/** The middle of the layout (world), where a tossed chip lands. */
const middle = (c: Casino, dx = 0.05, dz = 0.1) => c.craps.group.localToWorld(new THREE.Vector3(dx, 0.72 + 0.004, dz));
const anchorWorld = (c: Casino, id: string) => {
  const [x, z] = pxToLocal(...anchorPx(id));
  return new THREE.Vector3(x, 0.72, z);
};
type Ev = { type: string; why?: string };
const listen = (c: Casino) => {
  const ev: Ev[] = [];
  c.craps.onCall = (e) => ev.push(e as Ev);
  return ev;
};

describe('a chip tossed into the middle, and a call (craps/table.ts)', () => {
  it('lands in the middle, "hard eight": the hard 8 is booked, the chip moves onto its box, the money adds up', async () => {
    const cr = await casinoRoom([atRail(0)]);
    const [a] = cr.cs;
    const ev = listen(a);
    const before = a.bank.balance;
    // Not the middle (the pass line in front of you): not a toss.
    expect(a.craps.tossAt(a.craps.group.localToWorld(new THREE.Vector3(0.9, 0.724, 0.55)), 25)).toBe(false);
    expect(a.craps.tossAt(middle(a), 25)).toBe(true);
    expect(a.craps.awaitingCall).toBe(true);
    expect(a.bank.balance).toBe(before - 25);
    expect(a.craps.myStaked).toBe(25);
    cr.room.step(60);
    a.craps.callBet(parseCrapsCall('hard eight')!);
    expect(a.craps.game.bets.get('hard8')).toBe(25);
    expect(a.craps.awaitingCall).toBe(false);
    expect(ev.map((e) => e.type)).toEqual(['landed', 'booked']);
    // The chip slides to the hard 8 box (and is gone once it's there; the bet's stack shows).
    const from = a.craps.parkedAt.length;
    expect(from).toBe(0);
    const chip = a.craps.group.children.find((o) => (o as THREE.Mesh).isMesh && Math.abs(o.position.y - 0.72) < 0.02 && o.position.distanceTo(new THREE.Vector3(0.05, o.position.y, 0.1)) < 0.01);
    expect(chip).toBeTruthy();
    cr.room.step(30);
    const mid = chip!.position.clone();
    cr.room.step(90);
    expect(chip!.parent).toBeNull();
    const target = anchorWorld(a, 'hard8');
    expect(mid.distanceTo(target)).toBeLessThan(new THREE.Vector3(0.05, 0.72, 0.1).distanceTo(target));
    expect(a.bank.balance).toBe(before - 25);
    expect(a.craps.myStaked).toBe(25);
  }, 180000);

  it('nothing called: "What do you want, shooter?", then the chip comes back to the rail', async () => {
    const cr = await casinoRoom([atRail(0)]);
    const [a] = cr.cs;
    const ev = listen(a);
    const before = a.bank.balance;
    a.craps.tossAt(middle(a), 5);
    cr.room.step(Math.ceil((CALL_TIMING.prompt + 0.5) * 60));
    expect(ev.map((e) => e.type)).toEqual(['landed', 'prompt']);
    cr.room.step(Math.ceil((CALL_TIMING.giveBack - CALL_TIMING.prompt + 2) * 60));
    expect(ev.map((e) => e.type)).toEqual(['landed', 'prompt', 'giveBack']);
    expect(a.bank.balance).toBe(before);
    expect(a.craps.myStaked).toBe(0);
    expect(a.craps.game.bets.size).toBe(0);
  }, 180000);

  it('a call it can\'t take (come on the come-out) is refused; the chip waits, another call books it', async () => {
    const cr = await casinoRoom([atRail(0)]);
    const [a] = cr.cs;
    const ev = listen(a);
    a.craps.tossAt(middle(a), 25);
    a.craps.callBet(P('come'));
    expect(ev.at(-1)?.type).toBe('refused');
    expect(a.craps.awaitingCall).toBe(true);
    a.craps.callBet(parseCrapsCall('place the six')!);
    expect(a.craps.game.bets.get('place6')).toBe(25);
  }, 180000);

  it('a horn on a $5 chip: four bets, horn high yo', async () => {
    const cr = await casinoRoom([atRail(0)]);
    const [a] = cr.cs;
    a.craps.callBet(P('horn'));
    a.craps.tossAt(middle(a), 5);
    expect(Object.fromEntries(a.craps.game.bets)).toEqual({ two: 1, three: 1, eleven: 2, twelve: 1 });
  }, 180000);

  it('in a room: a guest (shooter or not) tosses and calls; the host books it; everyone sees the bet', async () => {
    const cr = await casinoRoom([atRail(-1), atRail(1)]);
    const [a, b] = cr.cs;
    cr.room.step(30);
    const guest = a.net.auth.mine ? b : a;
    const host = guest === a ? b : a;
    expect(host.net.auth.mine).toBe(true);
    const ev = listen(guest);
    guest.craps.tossAt(middle(guest), 25);
    guest.craps.callBet(parseCrapsCall('yo eleven')!);
    // Asked the host: not booked until it answers.
    expect(guest.craps.game.bets.get('eleven')).toBeUndefined();
    cr.until(() => guest.craps.game.bets.get('eleven') === 25, 60 * 3, 'the host to book the yo');
    expect(ev.map((e) => e.type)).toEqual(['landed', 'booked']);
    // The host's own layout is untouched; it sees the guest's bet (net/mirror.ts).
    expect(host.craps.game.bets.size).toBe(0);
    cr.until(() => host.mirror.debug()[guest.m.id]?.craps.eleven?.amount === 25, 60 * 3, "the guest's yo on the host's table");
    // A come bet on the come-out is refused by the host.
    guest.craps.tossAt(middle(guest, -0.1, -0.2), 10);
    guest.craps.callBet(P('come'));
    cr.until(() => ev.at(-1)?.type === 'refused', 60 * 3, 'the refusal');
    expect(ev.at(-1)?.why).toMatch(/need a point/);
  }, 180000);
});
