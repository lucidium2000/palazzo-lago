import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { AISLE_Z, LINES, MAZE, SERVE_Z, STATIONS, type Guest } from '../src/client/areas/lobbyplan';

/**
 * Your turn at the front desk, end to end (the real FrontDesk, a stand-in
 * crowd): you wait at the front of the check-in line, the clerk calls you up,
 * you walk from the line up to the desk over several seconds, and check in.
 * Nobody from the line walks through you on the way (or ever comes within
 * half a metre of you), nobody behind you is served first, you get your key
 * card, and once you've left the desk the line carries on.
 */

beforeAll(() => {
  installFakeDom();
});

async function desk(start: [number, number], others: { x: number; z: number }[] = [], late = 0) {
  const { FrontDesk } = await import('../src/client/areas/lobbydesk');
  const { Person } = await import('../src/client/people');
  let T = 1796096380 + late;
  const feet = new THREE.Vector3(start[0], 0, start[1]);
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
    give() {
      this.has = true;
    },
  };
  const d = new FrontDesk(
    {
      crowd: crowd as never,
      player: { feet: () => feet } as never,
      interaction: { register() {} } as never,
      now: () => T,
      ding() {},
      toast: (t) => toasts.push(t),
      keyCard: key,
      others: () => others,
    },
    new THREE.Group(),
  );
  d.populate();
  const guests = () => {
    const out: { p: InstanceType<typeof Person>; g: Guest }[] = [];
    for (const id of ['main', 'vip'] as const)
      d.pools[id].forEach((p, i) => {
        const g = (d as unknown as { playing: Record<string, (Guest | null)[]> }).playing[id][i];
        if (!p.away && g) out.push({ p, g });
      });
    return out;
  };
  /** Steps the room on 60 Hz frames, `each` after every frame. */
  const step = (s: number, each?: () => void) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      T += 1 / 60;
      crowd.now += 1 / 60;
      d.update(1 / 60, feet, true);
      each?.();
    }
  };
  return { d, feet, key, toasts, step, guests, t: () => T };
}

/** The walk from the head of the main line out of its mouth, along the aisle and up to station i (way points). */
function walkTo(i: number): [number, number][] {
  const head = LINES.main.queue;
  return [
    [head.xs[0] - 0.25, head.zs[0]],
    [MAZE.x0 - 0.5, MAZE.laneA],
    [MAZE.x0 - 0.5, AISLE_Z],
    [STATIONS[i].x, AISLE_Z],
    [STATIONS[i].x, SERVE_Z + 0.1],
  ];
}

/** Walks the player along the points at `speed` m/s, `each` every frame. */
function walk(env: Awaited<ReturnType<typeof desk>>, pts: [number, number][], speed: number, each: () => void) {
  for (let k = 1; k < pts.length; k++) {
    const [ax, az] = pts[k - 1],
      [bx, bz] = pts[k];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round((len / speed) * 60));
    for (let j = 1; j <= n; j++) {
      env.feet.set(ax + ((bx - ax) * j) / n, 0, az + ((bz - az) * j) / n);
      env.step(1 / 60, each);
    }
  }
}

describe('your turn at the front desk (lobbydesk.ts)', () => {
  // (Three starts a guest apart: each of the three check-in clerks calls you up in turn.)
  for (const late of [0, 17, 34]) {
    it(`from the front of the line up to the clerk who calls you (${late} s later): nobody walks through you, nobody behind you goes first, you get the key card`, async () => {
      const env = await desk(walkTo(1)[0], [], late);
      const { d, feet, key, step, guests } = env;
      // Wait at the front of the line until the clerk calls you up.
      let closest = Infinity;
      const watch = (from: { x: number; z: number }) => () => {
        for (const { p } of guests()) closest = Math.min(closest, Math.hypot(p.pos.x - from.x, p.pos.z - from.z));
      };
      step(1);
      // (Settling in: the guests behind step back to make room.)
      for (let i = 0; i < 60 && !d.yourTurn; i++) step(1, watch(feet));
      expect(d.yourTurn).toBe(true);
      closest = Infinity;
      // The guests already at the desk (ahead of you) may be served; nobody else until you've got your key.
      const ahead = new Set(guests().filter(({ g }) => env.t() >= g.serve && !(d as unknown as { held: Set<string> }).held.has(g.line + g.k)).map(({ g }) => g.line + g.k));
      // The clerk who called you: the one whose guest waits in line for you.
      const heldKey = [...(d as unknown as { held: Set<string> }).held][0];
      const station = guests().find(({ g }) => g.line + g.k === heldKey)!.g.station;
      expect(STATIONS[station].vip).toBe(false);
      const servedFirst: string[] = [];
      const check = () => {
        watch(feet)();
        if (key.has) return;
        for (const { p, g } of guests()) {
          const st = STATIONS[g.station];
          if (g.line === 'main' && !ahead.has(g.line + g.k) && Math.hypot(p.pos.x - st.x, p.pos.z - SERVE_Z) < 0.5) servedFirst.push(g.line + g.k);
        }
      };
      // A few seconds' pause (looking round), then the walk up, at an easy stroll.
      step(3, check);
      walk(env, walkTo(station), 0.7, check);
      // (The clerk says hello, checks on your room at the terminal, "it's ready, here's your key card": then the card.)
      for (let i = 0; i < 16 && !key.has; i++) step(1, check);
      // Walking up and standing there was enough (no button): the key card's yours.
      expect(key.has).toBe(true);
      expect(d.checkIn()).toBe('again');
      step(3, check);
      expect(closest).toBeGreaterThanOrEqual(0.5);
      expect([...new Set(servedFirst)]).toEqual([]);
      // Off to the lifts: the line carries on (whoever waited goes up to the desk).
      walk(env, [[STATIONS[station].x, SERVE_Z + 0.1], [STATIONS[station].x, AISLE_Z + 0.4], [306, AISLE_Z + 0.4]], 1.2, watch(feet));
      const held = (d as unknown as { held: Set<string> }).held;
      step(4, watch(feet));
      expect(held.size).toBe(0);
      expect(closest).toBeGreaterThanOrEqual(0.5);
    });
  }

  it('wandering off without checking in: the line resumes after a while', async () => {
    const env = await desk(walkTo(1)[0]);
    const { d, feet, step } = env;
    step(1);
    for (let i = 0; i < 60 && !d.yourTurn; i++) step(1);
    expect(d.yourTurn).toBe(true);
    const held = (d as unknown as { held: Set<string> }).held;
    expect(held.size).toBeGreaterThan(0);
    // Off across the lobby, more than 6 m from the desk.
    feet.set(296, 0, -4);
    step(2);
    expect(held.size).toBe(0);
  });

  it('a friend at the front of the line (a remote player) gets the same: nobody walks through them', async () => {
    const friend = { x: 0, z: 0 };
    const env = await desk([280, -4], [friend]);
    const { d, step, guests } = env;
    const pts = walkTo(2);
    [friend.x, friend.z] = pts[0];
    let closest = Infinity;
    const watch = () => {
      for (const { p } of guests()) closest = Math.min(closest, Math.hypot(p.pos.x - friend.x, p.pos.z - friend.z));
    };
    step(1);
    // Until a guest is waiting behind them for the desk.
    const held = (d as unknown as { held: Set<string> }).held;
    for (let i = 0; i < 60 && held.size === 0; i++) step(1, watch);
    expect(held.size).toBeGreaterThan(0);
    closest = Infinity;
    step(2, watch);
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1],
        [bx, bz] = pts[k];
      const n = Math.max(1, Math.round((Math.hypot(bx - ax, bz - az) / 0.7) * 60));
      for (let j = 1; j <= n; j++) {
        friend.x = ax + ((bx - ax) * j) / n;
        friend.z = az + ((bz - az) * j) / n;
        step(1 / 60, watch);
      }
    }
    // At the desk a while (checking in on their own machine).
    step(8, watch);
    expect(held.size).toBeGreaterThan(0);
    expect(closest).toBeGreaterThanOrEqual(0.5);
  });
});
