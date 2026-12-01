import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { LINES, slotPos } from '../src/client/areas/lobbyplan';
import { alongPath, chase, CLEAR, walkRound, PERSONAL, playerAtFront, playersInLine, pointAlong, queueYield, SQUEEZE, stepRound } from '../src/client/areas/lobbyqueue';

/**
 * The check-in line treats a player standing in it as a person in the line:
 * the guests behind keep a step back, hold while the player holds, shuffle up
 * as they do, make room when the player steps in, and anyone walking past
 * steps round them.
 */

const q = LINES.main.queue;
const gap = LINES.main.gap;
/** Three guests in their slots (none moved yet). */
const slots = (prev = [NaN, NaN, NaN]) => [0, 1, 2].map((i) => ({ want: i * gap, prev: prev[i] }));

describe('where along the line', () => {
  it('finds the slots along the queue, and carries on past its ends', () => {
    for (let p = 0; p < 3; p++) {
      const [x, z] = slotPos(LINES.main, p);
      const a = alongPath(q, x, z);
      expect(a.s).toBeCloseTo(p * gap, 5);
      expect(a.off).toBeLessThan(1e-6);
    }
    const before = pointAlong(q, -0.5);
    expect(alongPath(q, before.x, before.z).s).toBeCloseTo(-0.5, 5);
    const beyond = pointAlong(q, q.length + 0.7);
    expect(alongPath(q, beyond.x, beyond.z).s).toBeCloseTo(q.length + 0.7, 5);
  });

  it('counts players in the lanes, not ones off to the side', () => {
    const [x, z] = slotPos(LINES.main, 1);
    expect(playersInLine(q, [{ x, z }])).toHaveLength(1);
    expect(playersInLine(q, [{ x, z: z - 1.2 }])).toHaveLength(0);
    expect(playersInLine(q, [{ x: x + 50, z }])).toHaveLength(0);
  });
});

describe('the guests make room for a player in line', () => {
  it('leaves them on schedule with nobody in line', () => {
    expect(queueYield(slots(), [])).toEqual([0, gap, 2 * gap]);
  });

  it('keeps a personal-space gap behind a player, and never overlaps them', () => {
    // A player standing just behind the head guest (between slot 0 and 1).
    const p = 0.5;
    const s = queueYield(slots([0, gap, 2 * gap]), [p]);
    expect(s[0]).toBe(0); // ahead of them: untouched
    expect(s[1]).toBeGreaterThanOrEqual(p + PERSONAL - 1e-9);
    expect(s[2] - s[1]).toBeGreaterThanOrEqual(SQUEEZE - 1e-9);
    for (const x of s) expect(Math.abs(x - p)).toBeGreaterThanOrEqual(Math.min(PERSONAL, 0.5) - 1e-9);
  });

  it('holds while the player holds, and shuffles up only as they move up', () => {
    const p = 0.5;
    let shown = queueYield(slots([0, gap, 2 * gap]), [p]);
    // The schedule moves everyone up a slot (the head's gone to the desk): the ones behind the player still wait.
    const next = [
      { want: 0, prev: shown[1] },
      { want: gap, prev: shown[2] },
    ];
    let s = queueYield(next, [p]);
    expect(s[0]).toBeCloseTo(p + PERSONAL, 9);
    // The player steps up to the head: they come up behind, still a step back.
    shown = s;
    s = queueYield(
      next.map((g, i) => ({ ...g, prev: shown[i] })),
      [0],
    );
    expect(s[0]).toBeCloseTo(PERSONAL, 9);
    expect(s[1]).toBeGreaterThanOrEqual(PERSONAL + SQUEEZE - 1e-9);
  });

  it('makes room behind a player who cuts in', () => {
    // The player steps in right where the second guest stands (just ahead of them).
    const s = queueYield(slots([0, gap, 2 * gap]), [gap - 0.05]);
    expect(s[0]).toBe(0);
    expect(s[1]).toBeCloseTo(gap - 0.05 + PERSONAL, 9);
    expect(s[2]).toBeGreaterThanOrEqual(s[1] + SQUEEZE - 1e-9);
  });

  it('a guest ahead of the player is left alone (they never jump through to behind)', () => {
    // A guest who was ahead of the player stays ahead, even as the schedule moves them.
    const s = queueYield([{ want: 0, prev: 0.3 }], [0.9]);
    expect(s[0]).toBe(0);
    // One who was behind stays behind, even when the schedule would put them ahead.
    const t = queueYield([{ want: 0, prev: 1.6 }], [0.9]);
    expect(t[0]).toBeCloseTo(0.9 + PERSONAL, 9);
  });

  it('knows when a player is at the front of the line', () => {
    expect(playerAtFront([0.1])).toBe(true);
    expect(playerAtFront([-0.4])).toBe(true);
    expect(playerAtFront([1.5])).toBe(false);
    expect(playerAtFront([])).toBe(false);
  });
});

describe('walking past a player', () => {
  it('steps round them, out to a clear distance', () => {
    const r = stepRound(1.2, 0.2, 0, [{ x: 1, z: 0 }]);
    expect(r.moved).toBe(true);
    expect(Math.hypot(r.x - 1, r.z)).toBeCloseTo(CLEAR, 9);
    const far = stepRound(3, 0, 0, [{ x: 1, z: 0 }]);
    expect(far).toEqual({ x: 3, z: 0, moved: false });
    // Right on top of them: to one side.
    const on = stepRound(1, 0, 0, [{ x: 1, z: 0 }]);
    expect(Math.hypot(on.x - 1, on.z)).toBeCloseTo(CLEAR, 9);
  });

  it('walks round a player in the way instead of through them, and gets there', () => {
    // Head-on: from behind the player to a point straight past them.
    let x = -1.5,
      z = 0;
    let closest = Infinity;
    for (let i = 0; i < 200; i++) {
      const r = walkRound(x, z, 1.5, 0, [{ x: 0, z: 0 }], 0.03);
      x = r.x;
      z = r.z;
      closest = Math.min(closest, Math.hypot(x, z));
    }
    expect(closest).toBeGreaterThanOrEqual(CLEAR - 1e-6);
    expect(Math.hypot(x - 1.5, z)).toBeLessThan(1e-6);
  });

  it('moves the shown place at a walk, no jumps', () => {
    const [x, z] = chase(0, 0, 10, 0, 1.6, 0.1);
    expect(x).toBeCloseTo(0.16, 9);
    expect(z).toBe(0);
    expect(chase(0, 0, 0.05, 0, 1.6, 0.1)).toEqual([0.05, 0]);
  });
});

describe('the front desk with you (or a friend) in line (lobbydesk.ts)', () => {
  /** Runs the desk for `seconds` with a player standing (or moving, via `move`) in line; how close the guests came. */
  async function run(o: { at: [number, number]; seconds: number; remote?: boolean; move?: (k: number, f: THREE.Vector3) => void }) {
    installFakeDom();
    const { FrontDesk } = await import('../src/client/areas/lobbydesk');
    const { Person } = await import('../src/client/people');
    let T = 1796096380;
    const feet = new THREE.Vector3(o.at[0], 0, o.at[1]);
    const away = new THREE.Vector3(250, 0, 0);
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
    const desk = new FrontDesk(
      {
        crowd: crowd as never,
        player: { feet: () => (o.remote ? away : feet) } as never,
        interaction: { register() {} } as never,
        now: () => T,
        ding() {},
        toast: (t) => toasts.push(t),
        others: () => (o.remote ? [{ x: feet.x, z: feet.z }] : []),
      },
      new THREE.Group(),
    );
    const people = desk.populate();
    const guests = people.filter((p) => !desk.clerks.includes(p));
    let closest = Infinity,
      walkedBy = Infinity;
    for (let i = 0; i < o.seconds * 60; i++) {
      T += 1 / 60;
      crowd.now += 1 / 60;
      o.move?.(i / 60, feet);
      desk.update(1 / 60, o.remote ? away : feet, true);
      if (i < 60) continue;
      for (const p of guests) {
        if (p.away) continue;
        const d = Math.hypot(p.pos.x - feet.x, p.pos.z - feet.z);
        closest = Math.min(closest, d);
        if (p.moving > 0) walkedBy = Math.min(walkedBy, d);
      }
    }
    return { closest, walkedBy, toasts };
  }

  it('nobody walks through you at the front of the line, and the clerk calls you up', async () => {
    const r = await run({ at: [297.6, LINES.main.queue.zs[0]], seconds: 80 });
    expect(r.closest).toBeGreaterThanOrEqual(CLEAR - 0.01);
    expect(r.toasts.some((t) => /front desk/.test(t))).toBe(true);
    // (Once, not every time a station comes free.)
    expect(r.toasts.length).toBeLessThanOrEqual(4);
  }, 30000);

  it('second in line: the ones behind keep their distance, the one called goes round you', async () => {
    const [x0, z0] = slotPos(LINES.main, 0);
    const r = await run({ at: [x0 + 0.5, z0], seconds: 80 });
    // (The guest ahead of you is where they were: half a metre ahead.)
    expect(r.walkedBy).toBeGreaterThanOrEqual(CLEAR - 0.01);
  }, 30000);

  it('a friend in line gets the same room', async () => {
    const r = await run({
      at: [297.6, LINES.main.queue.zs[0]],
      seconds: 60,
      remote: true,
    });
    expect(r.closest).toBeGreaterThanOrEqual(CLEAR - 0.01);
    expect(r.toasts).toEqual([]);
  }, 30000);
});
