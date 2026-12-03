import { readFileSync } from 'node:fs';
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
let CHECKIN: { gap: number; type: number; lead: number; est: number };
let NOTICE_SECS = 0;
let AT_DESK: { over: number; back: number; stand: number };
beforeAll(async () => {
  installFakeDom();
  ({ HANDOVER, CHECKIN, NOTICE_SECS, AT_DESK } = await import('../src/client/areas/lobbydesk'));
});

/** The longest a check-in takes, from the clerk noticing you to the card in your hand (s), with every line a caption (the slowest: read time). */
const CHECKIN_MAX = 16;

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
  const clicks: number[] = [];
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
      keys: () => clicks.push(crowd.now),
    },
    new THREE.Group(),
  );
  d.populate();
  // Everything the clerks say, when (crowd time) and for how long (the desk's private say(), wrapped).
  const log: { t: number; text: string; dur: number }[] = [];
  {
    const o = d as unknown as { say: (i: number, lines: readonly string[], ...rest: unknown[]) => number; lastSaid: { text: string } | null };
    const say = o.say.bind(d);
    o.say = (i, lines, ...rest) => {
      const before = o.lastSaid;
      const r = say(i, lines, ...rest);
      if (o.lastSaid && o.lastSaid !== before) log.push({ t: crowd.now, text: o.lastSaid.text, dur: r });
      return r;
    };
  }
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
  /** Steps until your key card's yours (at most `max` s): how long it took. */
  const untilKey = (max = CHECKIN_MAX) => {
    let t = 0;
    while (!key.has && t < max) {
      step(1 / 60);
      t += 1 / 60;
    }
    return t;
  };
  /** Waits at the front of the line until the clerk calls you up. */
  const waitTurn = () => {
    step(1);
    for (let i = 0; i < 70 && !d.yourTurn; i++) step(1);
    expect(d.yourTurn).toBe(true);
  };
  return { d, rig, lean, key, toasts, regs, step, walk, waitTurn, untilKey, calledStation, log, clicks, crowd, root: (d as unknown as { root: THREE.Object3D }).root };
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
    env.untilKey();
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
    env.untilKey();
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
    env.untilKey();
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
    env.untilKey();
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
    env.untilKey();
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

  it('on your turn, walking up is all: hello and "let me check on your room", a pause at the terminal, "it\'s ready, here\'s your key card", THEN the card into your hand', async () => {
    const { hand, receiver } = vrHand();
    const env = await desk(FRONT, { receiver });
    env.waitTurn();
    const st = env.calledStation();
    const { DESK_LINES, DESK_BEATS, STATION_SPEAKER, beatLines } = await import('../src/client/frontdesklines');
    const id = STATION_SPEAKER[st];
    const L = DESK_LINES[id];
    const B = DESK_BEATS[id];
    // Called up from the front of the line (not a question: "come on up"), and the clerk steps up to the counter.
    expect(env.log.some((l) => L.callup.includes(l.text))).toBe(true);
    env.walk(upTo(st).slice(0, 4));
    expect(env.key.has).toBe(false);
    const clerk = env.d.clerks[st];
    expect(clerk.pos.z).toBeGreaterThan(DESK.z0 - 0.5);
    // Up to the counter at a stroll, leaning in (VR: the head over it), the hand held out over the desk.
    env.lean.z = -0.3;
    hand.position.set(STATIONS[st].x + 0.1, 1.05, DESK.z1 + 0.1);
    const from = env.log.length;
    const internals = env.d as unknown as { reachL: { w: number }[]; handovers: { stage: string; from: unknown }[] };
    let reachedAt = NaN,
      typedFrom = NaN,
      typedTo = NaN,
      leftHandAt = NaN,
      cardSeenAt = NaN;
    const zs: number[] = [];
    for (let i = 0; i < 60 * 30 && !env.key.has; i++) {
      env.rig.z = Math.max(DESK.z1 + 0.1, env.rig.z - 0.8 / 60);
      env.step(1 / 60);
      const now = env.crowd.now;
      if (Number.isNaN(reachedAt) && env.rig.z + env.lean.z <= DESK.z1 + AT_DESK.stand) reachedAt = now;
      // At the terminal: both hands on the keyboard (IK), eyes on the screen.
      if (internals.reachL[st].w > 0.5) {
        if (Number.isNaN(typedFrom)) typedFrom = now;
        typedTo = now;
        expect(clerk.attendTo).not.toBeNull();
      }
      const ho = internals.handovers.find((h) => h.from);
      if (ho && Number.isNaN(leftHandAt)) leftHandAt = now;
      const card = env.root.getObjectByName('your-key-card');
      if (card?.visible && card.parent === env.root) {
        if (Number.isNaN(cardSeenAt)) cardSeenAt = now;
        zs.push(card.position.z);
      }
    }
    expect(env.key.has).toBe(true);
    const doneAt = env.crowd.now;
    // What they said at the counter, in order: hello + checking on your room; "it's ready, here's your key card".
    const said = env.log.slice(from);
    expect(said.length).toBe(2);
    expect(said[0].text).toBe(B.checking.neutral[0]);
    expect(said[0].text).toMatch(/check on your room/);
    expect(said[1].text).toBe(B.ready.neutral[0]);
    expect(said[1].text).toMatch(/it's ready.*key card/i);
    expect(beatLines(id, 'ready', false)[0]).toBe(said[1].text);
    for (const l of said) expect([...L.greet, ...L.come, ...L.queue]).not.toContain(l.text);
    // Noticed you a moment after you got there.
    expect(said[0].t - reachedAt).toBeLessThan(NOTICE_SECS + 0.2);
    // Then a pause at the terminal (2–3 s after the first line's over), typing all through it, keys clicking.
    const firstEnd = said[0].t + said[0].dur;
    expect(said[1].t - firstEnd).toBeGreaterThanOrEqual(2);
    expect(said[1].t - firstEnd).toBeLessThanOrEqual(3);
    expect(typedFrom).toBeGreaterThanOrEqual(firstEnd);
    expect(typedTo).toBeLessThanOrEqual(said[1].t + 0.05);
    expect(typedTo - typedFrom).toBeGreaterThan(1.2);
    expect(env.clicks.filter((t) => t >= firstEnd && t <= said[1].t).length).toBeGreaterThan(3);
    // The card stays on the desk till "here's your key card"; it leaves their hand once the line's said, and lands a second later.
    expect(cardSeenAt).toBeGreaterThan(said[1].t);
    expect(leftHandAt).toBeGreaterThanOrEqual(said[1].t + said[1].dur);
    expect(doneAt - leftHandAt).toBeGreaterThan(0.8);
    expect(doneAt - leftHandAt).toBeLessThan(1.3);
    // Not in one breath any more: several seconds from walking up to the card in your hand.
    expect(doneAt - reachedAt).toBeGreaterThan(6);
    expect(doneAt - reachedAt).toBeLessThan(CHECKIN_MAX);
    // It came from the clerk's side of the desk, across toward you, and it's in your hand now.
    expect(zs[0]).toBeLessThan(DESK.z0 + 0.4);
    expect(Math.max(...zs)).toBeGreaterThan(DESK.z1 - 0.2);
    expect(zs.at(-1)!).toBeGreaterThan(zs[0]);
    expect(hand.getObjectByName('your-key-card')).toBeTruthy();
    // The clerk facing you at the counter (back from their terminal), their eyes off the screen.
    env.step(0.6);
    expect(clerk.attendTo).toBeNull();
    expect(clerk.pos.z).toBeCloseTo(DESK.z0 - 0.3, 1);
    const toYou = Math.atan2(env.rig.x - clerk.pos.x, env.rig.z + env.lean.z - clerk.pos.z);
    expect(Math.abs(Math.atan2(Math.sin(clerk.yaw - toYou), Math.cos(clerk.yaw - toYou)))).toBeLessThan(0.3);
    // Standing there on: no second card.
    env.step(4);
    expect(env.key.gave).toBe(1);
    expect(env.d.checkIn()).toBe('again');
  });

  it('the timeline with the recorded lengths: about 2–3 s at the terminal, the card leaving the clerk\'s hand after the line and a second to cross', () => {
    // (CHECKIN.gap + CHECKIN.type: the pause after "let me check on your room"; the card's pickup leads the end of "it's ready" by CHECKIN.lead.)
    expect(CHECKIN.gap + CHECKIN.type).toBeGreaterThanOrEqual(2);
    expect(CHECKIN.gap + CHECKIN.type).toBeLessThanOrEqual(3);
    expect(HANDOVER.out - CHECKIN.lead).toBeGreaterThan(0);
    expect(HANDOVER.land - HANDOVER.out).toBeGreaterThanOrEqual(0.9);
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
    env.untilKey();
    expect(env.key.has).toBe(true);
    expect(env.key.gave).toBe(1);
    const clerk = env.d.clerks[env.d.atDesk(new THREE.Vector3(x, 0, DESK.z1 + 0.85))!];
    env.step(0.5);
    expect(clerk.pos.x - STATIONS[st].x).toBeGreaterThan(0.6);
  });

  for (const stage of ['talk', 'type', 'ready'] as const)
    it(`walking off before the card leaves the clerk's hand calls it off (no card), in the "${stage}" beat; back at the counter, the one card`, async () => {
      const env = await desk(FRONT);
      env.waitTurn();
      const st = env.calledStation();
      env.walk(upTo(st).slice(0, 4));
      // Up to the counter until the clerk's noticed you, then on to the beat.
      for (let i = 0; i < 200 && !env.d.mine; i++) {
        env.rig.z = Math.max(DESK.z1 + 0.1, env.rig.z - 0.8 / 60);
        env.step(1 / 60);
      }
      const mine = () => env.d.mine as unknown as { stage: string; from: unknown; t0: number } | null;
      for (let i = 0; i < 60 * 20 && mine() && mine()!.stage !== stage; i++) env.step(1 / 60);
      env.step(stage === 'ready' ? 0.5 : 0.3);
      expect(mine()?.stage).toBe(stage);
      expect(mine()?.from).toBeNull();
      expect(env.key.has).toBe(false);
      // Off, 3 m back.
      env.rig.set(STATIONS[st].x, 0, DESK.z1 + 3.2);
      env.step(1);
      expect(env.d.mine).toBeNull();
      expect(env.key.has).toBe(false);
      expect(env.root.getObjectByName('your-key-card')).toBeUndefined();
      // The clerk's off the keyboard, eyes off the screen.
      expect((env.d as unknown as { reachL: { w: number }[] }).reachL[st].w).toBe(0);
      // Back again: the whole check-in again, and the one card.
      env.walk([
        [STATIONS[st].x, DESK.z1 + 3.2],
        [STATIONS[st].x, DESK.z1 + 0.1],
      ]);
      env.untilKey();
      env.step(2);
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
    env.untilKey();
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
      for (let i = 0; i < 30 * CHECKIN_MAX && !seen; i++) {
        env.step(1 / 30);
        seen ||= !!env.root.getObjectByName('key-card')?.visible;
      }
      expect(seen).toBe(!holds);
      expect(env.key.has).toBe(false);
    }
  });
});

describe('asking the front desk for your key card: the clerk acknowledges it (lobbydesk.ts ask)', () => {
  const lines = async (st: number) => {
    const { DESK_BEATS, STATION_SPEAKER } = await import('../src/client/frontdesklines');
    return DESK_BEATS[STATION_SPEAKER[st]];
  };

  it('what counts as asking for your key', () => {
    for (const s of ['key card', 'my key', 'can I get my key', 'do you have my room', 'room key', 'reservation', 'I have a booking', 'is my room ready', "I'd like to check in"]) expect(wantsCheckIn(s), s).toBe(true);
  });

  it('in line, before your turn: "I\'ll be right with you" (no card, no "join the line")', async () => {
    const env = await desk(FRONT);
    env.step(0.5);
    expect(env.d.yourTurn).toBe(false);
    const n = env.log.length;
    expect(env.d.ask('can I get my key card')).toBe('wait');
    const said = env.log.slice(n);
    expect(said.length).toBe(1);
    const { DESK_BEATS, DESK_LINES } = await import('../src/client/frontdesklines');
    const all = Object.values(DESK_BEATS).flatMap((b) => b.ackLine.neutral);
    expect(all).toContain(said[0].text);
    expect(Object.values(DESK_LINES).flatMap((l) => l.queue)).not.toContain(said[0].text);
    expect(env.toasts.at(-1)).toMatch(/in line/i);
    expect(env.key.has).toBe(false);
  });

  it('at the counter on your turn: "let me pull up your reservation" instead of the hello, then the terminal, "it\'s ready", the card', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    const B = await lines(st);
    env.walk(upTo(st).slice(0, 4));
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 0.1);
    env.step(0.1);
    expect(env.d.mine).toBeNull();
    const n = env.log.length;
    expect(env.d.ask('do you have my room')).toBe('checkin');
    expect(env.log[n].text).toBe(B.ackDesk.neutral[0]);
    // Asking again while they look it up: one acknowledgement, one card.
    expect(env.d.ask('key card')).toBe('checkin');
    env.untilKey();
    const said = env.log.slice(n).map((l) => l.text);
    expect(said).toEqual([B.ackDesk.neutral[0], B.ready.neutral[0]]);
    expect(said).not.toContain(B.checking.neutral[0]);
    env.step(3);
    expect(env.key.gave).toBe(1);
  });

  it('asked while they\'re at the terminal: "let me pull up your reservation", and "it\'s ready" only after it', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    const B = await lines(st);
    env.walk(upTo(st));
    const mine = () => env.d.mine as unknown as { stage: string } | null;
    for (let i = 0; i < 60 * 10 && mine()?.stage !== 'type'; i++) env.step(1 / 60);
    env.step(0.5);
    expect(mine()?.stage).toBe('type');
    const n = env.log.length;
    expect(env.d.ask('can I get my key')).toBe('checkin');
    expect(env.log[n].text).toBe(B.ackDesk.neutral[0]);
    env.untilKey();
    const ready = env.log.find((l) => l.text === B.ready.neutral[0])!;
    expect(ready.t).toBeGreaterThanOrEqual(env.log[n].t + env.log[n].dur);
    expect(env.key.gave).toBe(1);
  });

  it('already got your key: "you\'re all set already, that\'s your key card" (at the counter and from across the lobby), never a second card', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    const B = await lines(st);
    env.walk(upTo(st));
    env.untilKey();
    env.step(4);
    let n = env.log.length;
    expect(env.d.ask('key card')).toBe('again');
    expect(env.log[n].text).toBe(B.ackHave.neutral[0]);
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 4);
    env.step(0.2);
    n = env.log.length;
    expect(env.d.ask('where is my key')).toBe('again');
    expect(Object.values(await import('../src/client/frontdesklines').then((m) => m.DESK_BEATS)).flatMap((b) => b.ackHave.neutral)).toContain(env.log[n].text);
    env.step(3);
    expect(env.key.gave).toBe(1);
  });

  it('a clerk who is fed up with you (mood 1–3) is cold but professional: the cold lines, and you still get your key', async () => {
    const env = await desk(FRONT);
    env.waitTurn();
    const st = env.calledStation();
    const B = await lines(st);
    env.d.clerks[st].mood = 2;
    env.walk(upTo(st).slice(0, 4));
    env.rig.set(STATIONS[st].x, 0, DESK.z1 + 0.1);
    env.step(0.1);
    const n = env.log.length;
    expect(env.d.ask('I would like to check in')).toBe('checkin');
    env.untilKey();
    expect(env.key.has).toBe(true);
    expect(env.log.slice(n).map((l) => l.text)).toEqual([B.ackDesk.cold[0], B.ready.cold[0]]);
    const { toneOf } = await import('../src/client/tones');
    for (const l of [...B.ackDesk.cold, ...B.ready.cold, ...B.checking.cold, ...B.ackLine.cold, ...B.ackHave.cold]) expect(toneOf(l), l).toBe('unhappy');
    for (const l of [...B.ackDesk.neutral, ...B.ready.neutral, ...B.checking.neutral]) expect(toneOf(l), l).toBe('neutral');
  });
});

describe('walking up to the desk: the clerks greet you once, not every time you step back (lobbydesk.ts, presence.ts)', () => {
  it('key in hand: 3 minutes at the counter with leans and shuffles, one hello; 3 m back for 5 s, none; gone a minute, hello again', async () => {
    const env = await desk([STATIONS[2].x, DESK.z1 + 6]);
    env.key.has = true;
    // (The hello is a nod and a wave until its words are recorded: counted where it's given.)
    const greets = () => env.d.presence.stats.full;
    const at = (secs: number, x: number, z: number) => {
      for (let t = 0; t < secs; t += 0.25) {
        env.rig.set(x + 0.4 * Math.sin(t * 0.3), 0, z + 0.1 * Math.sin(t));
        env.lean.z = -0.3 * Math.max(0, Math.sin(t * 1.3));
        env.step(0.25);
      }
    };
    env.step(2);
    at(180, STATIONS[2].x, DESK.z1 + 0.3);
    expect(greets()).toBe(1);
    at(5, STATIONS[2].x, DESK.z1 + 3.3);
    at(60, STATIONS[2].x, DESK.z1 + 0.3);
    expect(greets()).toBe(1);
    at(60, STATIONS[2].x, DESK.z1 + 9);
    at(20, STATIONS[2].x, DESK.z1 + 0.3);
    expect(greets()).toBe(2);
  });
});

describe('the check-in lines (frontdesklines.ts DESK_BEATS)', () => {
  it('every beat has a line written for it (neutral and cold) for each clerk, and recorded stand-ins said until they are recorded', async () => {
    const { DESK_BEATS, DESK_BEATS_ORDER, beatLines, deskLines, pickRecorded } = await import('../src/client/frontdesklines');
    const { lineId } = await import('../src/client/speech');
    const { elVoice } = await import('../src/client/cast');
    const index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices as Record<string, Record<string, number>>;
    const eleven = JSON.parse(new TextDecoder().decode(readFileSync('tools/voices/eleven-lines.json'))) as { voice: string; text: string }[];
    for (const [id, set] of Object.entries(DESK_BEATS)) {
      const v = elVoice(id);
      const recorded = (t: string) => index[v]?.[lineId(v as never, t)] !== undefined;
      for (const beat of DESK_BEATS_ORDER) {
        const b = set[beat];
        expect(b.neutral.length, `${id}.${beat}`).toBeGreaterThan(0);
        expect(b.cold.length, `${id}.${beat}`).toBeGreaterThan(0);
        // Listed for recording.
        for (const t of [...b.neutral, ...b.cold]) {
          expect(deskLines()[id as 'desk_elena']).toContain(t);
          expect(eleven.some((l) => l.voice === v && l.text === t), `${v}: ${t}`).toBe(true);
        }
        // Until then: a recorded line in their own voice (never silent, never the browser's voice).
        expect(b.standin.every(recorded), `${id}.${beat} stand-ins recorded`).toBe(true);
        for (const cold of [false, true]) {
          const said = pickRecorded(beatLines(id as 'desk_elena', beat, cold), recorded);
          expect(said, `${id}.${beat}`).toBeTruthy();
          // Once recorded, the new line comes first (the cold one for an unhappy clerk).
          expect(pickRecorded(beatLines(id as 'desk_elena', beat, cold), () => true)).toBe(cold ? b.cold[0] : b.neutral[0]);
        }
      }
    }
  });
});
