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

beforeAll(() => {
  installFakeDom();
});

interface Reg {
  object: THREE.Object3D;
  pokeable?: boolean;
  enabled?: () => boolean;
  onSelect?: (e: unknown) => void;
}

async function desk(start: [number, number]) {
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
      others: () => [],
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
  return { d, rig, lean, key, toasts, regs, step, walk, waitTurn, calledStation };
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
    expect(env.key.has).toBe(true);
    // The clerks can be pressed too (laser, mouse, tap).
    expect(env.regs.filter((r) => /^clerk-/.test(r.object.name)).length).toBe(STATIONS.length);
  });

  it('what counts as asking to check in', () => {
    for (const s of ['check in', "I'd like to check in", 'checking in', 'key card', 'my room key', 'room', 'can I get my room', 'I have a reservation', 'check-in please']) expect(wantsCheckIn(s), s).toBe(true);
    for (const s of ['where is the bathroom', 'nice suit', 'how are you', 'check out the view']) expect(wantsCheckIn(s), s).toBe(false);
  });
});
