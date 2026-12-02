import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { AISLE_Z, DESK, LINES, MAZE, STATIONS, type Guest } from '../src/client/areas/lobbyplan';
import { wantsCheckIn } from '../src/client/keycard';

/**
 * Checking in at the front desk the way people actually do it, in VR too: you
 * wait your turn, walk up to the counter and stand there, and the clerk hands
 * you the key card. No button. In VR `player.feet()` is your head over the
 * floor, and standing at a counter your head is a good 0.3 m ahead of your
 * feet (leaning in over it): that's still "at the desk". Saying "I'd like to
 * check in" there does it too, and "come up to the desk" is only ever the
 * answer when you're away from it.
 */

let HANDOVER: { pick: number; out: number; land: number; done: number };
let NOTICE_SECS = 0;
let AT_DESK: { over: number; back: number; stand: number };
beforeAll(async () => {
  installFakeDom();
  ({ HANDOVER, NOTICE_SECS, AT_DESK } = await import('../src/client/areas/lobbydesk'));
});

interface Reg {
  object: THREE.Object3D;
  pokeable?: boolean;
  enabled?: () => boolean;
  onSelect?: (e: unknown) => void;
}

interface Opts {
  /** Friends' feet (remote players), and which of them have a key card already. */
  friends?: { x: number; z: number }[];
  holders?: () => { x: number; z: number }[];
  /** Where your card goes (VR: a hand). */
  receiver?: import('../src/client/areas/lobbydesk').CardReceiver;
}

async function desk(start: [number, number], opts: Opts = {}) {
  const { FrontDesk } = await import('../src/client/areas/lobbydesk');
  const { Person } = await import('../src/client/people');
  let T = 1796096380;
  // The rig (your body over the floor) and, in VR, your head 0.3 m ahead of it toward the desk (−z): feet() is the head's spot.
  const rig = new THREE.Vector3(start[0], 0, start[1]);
  const lean = { z: 0 };
  const head = () => new THREE.Vector3(rig.x, 0, rig.z + lean.z);
  const crowd = {
    now: 0,
    add: (_k: string, look: never, pos: THREE.Vector3) => {
      const p = new Person('watch', look);
      p.pos.copy(pos);
      return p;
    },
    speak() {},
  };
  const toasts: string[] = [];
  const key = {
    has: false,
    room: '3201',
    gave: 0,
    give() {
      this.has = true;
      this.gave++;
    },
  };
  const regs: Reg[] = [];
  const d = new FrontDesk(
    {
      crowd: crowd as never,
      player: { feet: head } as never,
      interaction: { register: (r: Reg) => regs.push(r) } as never,
      now: () => T,
      ding() {},
      toast: (t) => toasts.push(t),
      keyCard: key,
      others: () => opts.friends ?? [],
      keyHolders: opts.holders,
      receiver: () => opts.receiver ?? null,
    },
    new THREE.Group(),
  );
  d.populate();
  const step = (s: number) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      T += 1 / 60;
      crowd.now += 1 / 60;
      d.update(1 / 60, head(), true);
    }
  };
  const held = () => (d as unknown as { held: Set<string> }).held;
  const playing = () => (d as unknown as { playing: Record<string, (Guest | null)[]> }).playing;
  /** The station whose guest waits in line for you (the clerk who called you). */
  const calledStation = () => {
    const k = [...held()][0];
    for (const id of ['main', 'vip'] as const) for (const g of playing()[id]) if (g && g.line + g.k === k) return g.station;
    return 1;
  };
  /** Walks the rig through the points at a stroll (0.8 m/s), the head leaning `lean` ahead. */
  const walk = (pts: [number, number][]) => {
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1],
        [bx, bz] = pts[k];
      const n = Math.max(1, Math.round((Math.hypot(bx - ax, bz - az) / 0.8) * 60));
      for (let j = 1; j <= n; j++) {
        rig.set(ax + ((bx - ax) * j) / n, 0, az + ((bz - az) * j) / n);
        step(1 / 60);
      }
    }
  };
  /** Waits at the front of the line until the clerk calls you up. */
  const waitTurn = () => {
    step(1);
    for (let i = 0; i < 70 && !d.yourTurn; i++) step(1);
    expect(d.yourTurn).toBe(true);
  };
  return { d, rig, lean, key, toasts, regs, step, walk, waitTurn, calledStation, root: (d as unknown as { root: THREE.Object3D }).root };
}

const FRONT: [number, number] = [LINES.main.queue.xs[0] - 0.25, LINES.main.queue.zs[0]];
/** From the head of the line out of its mouth, along the aisle, up against the counter at station i (the rig 0.1 m from it). */
const upTo = (i: number): [number, number][] => [FRONT, [MAZE.x0 - 0.5, MAZE.laneA], [MAZE.x0 - 0.5, AISLE_Z], [STATIONS[i].x, AISLE_Z], [STATIONS[i].x, DESK.z1 + 0.1]];

describe('checking in at the front desk (lobbydesk.ts)', () => {
  it('on your turn, walking up and standing at the counter is enough (VR: the head 0.3 m ahead of the feet, over the counter)', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    env.walk(upTo(env.calledStation()).slice(0, 4));
    expect(env.key.has).toBe(false);
    // (Leaning in over the counter as you get there.)
    env.lean.z = -0.3;
    env.walk(upTo(env.calledStation()).slice(3));
    env.step(1.5);
    expect(env.key.has).toBe(true);
    expect(env.key.gave).toBe(1);
    expect(env.toasts.some((t) => /Key card for room 3201/.test(t))).toBe(true);
    expect(env.toasts.some((t) => /wait in the check-in line/i.test(t))).toBe(false);
    // The clerk said something (a caption until it's recorded).
    expect(env.d.lastSaid?.text).toBeTruthy();
    env.step(4);
    expect(env.key.gave).toBe(1);
  });

  it('at a different station from the one that called you: any open station checks you in', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const other = env.calledStation() === 1 ? 3 : 1;
    env.walk(upTo(other));
    env.step(1.5);
    expect(env.key.has).toBe(true);
  });

  it('saying "I\'d like to check in" at the counter checks you in, straight away', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    env.walk(upTo(st).slice(0, 4));
    env.lean.z = -0.3;
    // Straight up to the counter and asking at once (before standing there a moment would have done it).
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 0.1);
    env.step(0.2);
    expect(env.key.has).toBe(false);
    expect(env.d.ask("I'd like to check in")).toBe('checkin');
    // (The card's on its way across the counter: yours as it lands. Asking again meanwhile: still the one card.)
    expect(env.d.ask('check in')).toBe('checkin');
    env.step(HANDOVER.land + 0.1);
    expect(env.key.has).toBe(true);
    // Asked again: they're already done (no second card, never "come to the desk").
    expect(env.d.ask('key card')).toBe('again');
    expect(env.key.gave).toBe(1);
  });

  it('"come to the desk" only when you are away from it (the same at-the-desk test)', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    // In line, a few metres from the desk: away.
    expect(env.d.ask('check in please')).toBe('away');
    // At the counter (leaning in, VR): never "away".
    const st = env.calledStation();
    env.walk(upTo(st).slice(0, 4));
    env.lean.z = -0.3;
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 0.1);
    expect(env.d.atDesk(new THREE.Vector3(STATIONS[st].x, 0, DESK.z1 - 0.2))).not.toBeNull();
    expect(env.d.ask('room')).toBe('checkin');
    env.step(HANDOVER.land + 0.1);
    expect(env.key.gave).toBe(1);
  });

  it('not your turn: at the counter you are asked to wait in line (no card, never "come to the desk")', async () => {
    const env = await desk([STATIONS[2].x, AISLE_Z]);
    env.step(1);
    env.rig.set(STATIONS[2].x, 0, DESK.z1 + 0.1);
    env.lean.z = -0.3;
    env.step(1.5);
    expect(env.key.has).toBe(false);
    expect(env.d.ask('I need to check in')).toBe('wait');
    expect(env.key.has).toBe(false);
  });

  it('a press or a poke on the counter (hand tracking: no laser) checks you in on your turn', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    env.walk(upTo(st).slice(0, 4));
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 0.3);
    const counter = env.regs.find((r) => r.object.name === 'front-desk')!;
    expect(counter.pokeable).toBe(true);
    expect(counter.enabled!()).toBe(true);
    counter.onSelect!({});
    env.step(HANDOVER.land + 0.1);
    expect(env.key.has).toBe(true);
    expect(env.key.gave).toBe(1);
    // The clerks can be pressed too (laser, mouse, tap).
    expect(env.regs.filter((r) => /^clerk-/.test(r.object.name)).length).toBe(STATIONS.length);
  });

  it('what counts as asking to check in', () => {
    for (const s of ['check in', "I'd like to check in", 'checking in', 'key card', 'my room key', 'room', 'can I get my room', 'I have a reservation', 'check-in please']) expect(wantsCheckIn(s), s).toBe(true);
    for (const s of ['where is the bathroom', 'nice suit', 'how are you', 'check out the view']) expect(wantsCheckIn(s), s).toBe(false);
  });
});

describe('the clerk hands you your key card across the counter (lobbydesk.ts handOver)', () => {
  /** Everything the clerks say (the desk's private say(), wrapped). */
  const said = (d: object) => {
    const out: string[] = [];
    const o = d as { say: (i: number, lines: readonly string[], ...rest: unknown[]) => number; lastSaid: { text: string } | null };
    const say = o.say.bind(d);
    o.say = (i, lines, ...rest) => {
      const before = o.lastSaid;
      const r = say(i, lines, ...rest);
      if (o.lastSaid && o.lastSaid !== before) out.push(o.lastSaid.text);
      return r;
    };
    return out;
  };
  /** A VR hand: the card flies to it and it takes it. */
  const vrHand = () => {
    const hand = new THREE.Group();
    hand.position.set(0, 1.0, 0);
    const receiver = {
      target: (_from: THREE.Vector3, out: THREE.Vector3) => void out.copy(hand.position),
      take: (card: THREE.Object3D) => {
        hand.add(card);
        return true;
      },
    };
    return { hand, receiver };
  };

  it('on your turn, walking up is all: the clerk steps up facing you, welcomes you with your key card (no asking), and it goes into your hand', async () => {
    const { hand, receiver } = vrHand();
    const env = await desk(FRONT, { receiver });
    const lines = said(env.d);
    env.waitTurn();
    const st = env.calledStation();
    const { DESK_LINES, STATION_SPEAKER } = await import('../src/client/frontdesklines');
    const L = DESK_LINES[STATION_SPEAKER[st]];
    // Called up from the front of the line (not a question: "come on up"), and the clerk steps up to the counter.
    expect(lines.some((t) => L.callup.includes(t))).toBe(true);
    env.walk(upTo(st).slice(0, 4));
    expect(env.key.has).toBe(false);
    const clerk = env.d.clerks[st];
    expect(clerk.pos.z).toBeGreaterThan(DESK.z0 - 0.5);
    // Up to the counter at a stroll, leaning in (VR: the head over it), the hand held out over the desk: the
    // seconds from reaching it (up at the counter: AT_DESK.stand) to the card in your hand.
    env.lean.z = -0.3;
    hand.position.set(STATIONS[st].x + 0.1, 1.05, DESK.z1 + 0.1);
    let secs = 0,
      reached = false;
    const zs: number[] = [];
    for (let i = 0; i < 600 && !env.key.has; i++) {
      env.rig.z = Math.max(DESK.z1 + 0.1, env.rig.z - 0.8 / 60);
      env.step(1 / 60);
      reached ||= env.rig.z + env.lean.z <= DESK.z1 + AT_DESK.stand;
      if (reached) secs += 1 / 60;
      const card = env.root.getObjectByName('your-key-card');
      if (card?.visible && card.parent === env.root) zs.push(card.position.z);
    }
    expect(env.key.has).toBe(true);
    expect(secs).toBeLessThanOrEqual(NOTICE_SECS + HANDOVER.land + 0.1);
    // It came from the clerk's side of the desk, across toward you, and it's in your hand now.
    expect(zs[0]).toBeLessThan(DESK.z0 + 0.4);
    expect(Math.max(...zs)).toBeGreaterThan(DESK.z1 - 0.2);
    expect(zs.at(-1)!).toBeGreaterThan(zs[0]);
    const card = hand.getObjectByName('your-key-card');
    expect(card).toBeTruthy();
    // The clerk facing you at the counter.
    expect(clerk.pos.z).toBeCloseTo(DESK.z0 - 0.3, 1);
    const toYou = Math.atan2(env.rig.x - clerk.pos.x, env.rig.z + env.lean.z - clerk.pos.z);
    expect(Math.abs(Math.atan2(Math.sin(clerk.yaw - toYou), Math.cos(clerk.yaw - toYou)))).toBeLessThan(0.3);
    // A welcome and your key in one (the handover line), never a question or "come to the desk" at the counter.
    const atCounter = lines.slice(lines.findIndex((t) => L.handover.includes(t)));
    expect(atCounter.length).toBeGreaterThan(0);
    for (const t of atCounter) expect([...L.greet, ...L.come, ...L.queue]).not.toContain(t);
    expect(L.handover[0]).toMatch(/key card/);
    // Standing there on: no second card.
    env.step(4);
    expect(env.key.gave).toBe(1);
    expect(env.d.checkIn()).toBe('again');
  });

  it("a step off the ideal spot (between two stations, back from the counter): still served, the clerk steps along to face you", async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    env.walk(upTo(st).slice(0, 4));
    const x = STATIONS[st].x + 0.9;
    env.walk([
      [STATIONS[st].x, AISLE_Z],
      [x, DESK.z1 + 0.85],
    ]);
    env.step(NOTICE_SECS + HANDOVER.land + 0.2);
    expect(env.key.has).toBe(true);
    expect(env.key.gave).toBe(1);
    const clerk = env.d.clerks[env.d.atDesk(new THREE.Vector3(x, 0, DESK.z1 + 0.85))!];
    expect(clerk.pos.x - STATIONS[st].x).toBeGreaterThan(0.6);
  });

  it('walking off before the card leaves the clerk\'s hand calls it off (no card); back at the counter, the one card', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    env.walk(upTo(st).slice(0, 4));
    // Up to the counter until the clerk's noticed you, then a moment (the card still on its way into their hand).
    for (let i = 0; i < 200 && !env.d.mine; i++) {
      env.rig.z = Math.max(DESK.z1 + 0.1, env.rig.z - 0.8 / 60);
      env.step(1 / 60);
    }
    env.step(HANDOVER.pick);
    expect(env.d.mine).toBeTruthy();
    expect(env.key.has).toBe(false);
    // Off, 3 m back.
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 3.2);
    env.step(1);
    expect(env.d.mine).toBeNull();
    expect(env.key.has).toBe(false);
    expect(env.root.getObjectByName('your-key-card')).toBeUndefined();
    // Back again.
    env.walk([
      [STATIONS[st].x, DESK.z1 + 3.2],
      [STATIONS[st].x, DESK.z1 + 0.1],
    ]);
    env.step(NOTICE_SECS + HANDOVER.land + 0.2);
    expect(env.key.gave).toBe(1);
  });

  it('desktop (no hand to take it): the card comes across and goes into your pocket (the key on screen)', async () => {
    const pocket = new THREE.Vector3();
    const receiver = { target: (_f: THREE.Vector3, out: THREE.Vector3) => void out.copy(pocket), take: () => false };
    const env = await desk(FRONT, { receiver });
    env.waitTurn();
    const st = env.calledStation();
    pocket.set(STATIONS[st].x + 0.08, 1.4, DESK.z1 + 0.3);
    env.walk(upTo(st));
    env.step(NOTICE_SECS + HANDOVER.land + 0.1);
    expect(env.key.has).toBe(true);
    expect(env.root.getObjectByName('your-key-card')).toBeUndefined();
    expect(env.toasts.some((t) => /Key card for room 3201/.test(t))).toBe(true);
  });

  it("a friend on their turn: you see the clerk hand their card across (your key stays yours to get); a friend with one gets none", async () => {
    for (const holds of [false, true]) {
      const friend = { x: FRONT[0], z: FRONT[1] };
      const env = await desk([280, -4], { friends: [friend], holders: () => (holds ? [friend] : []) });
      const held = (env.d as unknown as { held: Set<string> }).held;
      env.step(1);
      for (let i = 0; i < 70 && held.size === 0; i++) env.step(1);
      expect(held.size).toBeGreaterThan(0);
      const st = env.calledStation();
      friend.x = STATIONS[st].x;
      friend.z = DESK.z1 + 0.2;
      let seen = false;
      for (let i = 0; i < 60; i++) {
        env.step(1 / 30);
        seen ||= !!env.root.getObjectByName('key-card')?.visible;
      }
      expect(seen).toBe(!holds);
      expect(env.key.has).toBe(false);
    }
  });
});
