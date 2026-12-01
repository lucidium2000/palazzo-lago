import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Person } from '../src/client/people';
import { STAGE } from '../src/client/areas/pool';
import { LINES } from '../src/client/areas/lobbyplan';
import { ConcertHype } from '../src/client/party/hype';
import { atParty, seededPlan } from '../src/client/party/crowdseed';
import { plainArrangement, beatAt } from '../src/client/party/beat';

/**
 * The pool party's crowd reactions (hands up, the countdown's cheers, the
 * ovation) are for the people out at the party. Anyone in the front desk's
 * check-in line in the lobby downstairs, in the casino's lobby or on its
 * floor carries on as they were.
 */

const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8 };

function scene() {
  const mk = (x: number, z: number) => {
    const p = new Person('watch', look);
    p.pos.set(x, 0, z);
    p.uid = Math.round(Math.abs(x * 100 + z * 7)) + 1;
    return p;
  };
  // Her crowd in front of the stage.
  const party = Array.from({ length: 24 }, (_, k) => mk(STAGE.spot.x - 6 + (k % 6) * 2, STAGE.z1 + 2 + Math.floor(k / 6) * 3));
  // The check-in line in the lobby downstairs (the front desk), and guests about its lobby.
  const q = LINES.main.queue;
  const lobby = [0, 1, 2, 3].map((k) => mk(q.xs[0] + 0.9 * k, q.zs[0])).concat([mk(299, -6), mk(293, -3)]);
  // Indoors near the deck: the casino's lobby (by the lifts), its floor, the corridor out to the doors.
  const indoors = [mk(36, 6), mk(33, 9), mk(15, -10), mk(22, 2), mk(54.7, 0.8)];
  const sound = {
    play: () => null,
    ambientAt: () => ({ gain: { gain: { setTargetAtTime() {} } } }),
    listener: { context: { currentTime: 0 } },
  };
  const crowd = { people: [...party, ...lobby, ...indoors], tierPeople: 34, react() {} };
  const hype = new ConcertHype({ scene: new THREE.Scene(), sound: sound as never, crowd: crowd as never, audience: null, singer: null, band: [], dj: null });
  return { hype, party, lobby, indoors };
}

const acting = (ps: Person[]) => ps.filter((p) => p.cheer > 0 || p.cheerNext > 0);

describe('the pool party stays at the pool', () => {
  it('knows where the party is', () => {
    expect(atParty(STAGE.spot.x, STAGE.z1 + 3)).toBe(true);
    expect(atParty(LINES.main.queue.xs[0], LINES.main.queue.zs[0])).toBe(false);
    expect(atParty(36, 6)).toBe(false);
    expect(atParty(15, -10)).toBe(false);
  });

  it('the ovation: hands up all over the deck, nobody in the lobby line or indoors', () => {
    vi.useFakeTimers();
    try {
      for (const here of [true, false]) {
        const { hype, party, lobby, indoors } = scene();
        hype.ovation(here, 1234);
        vi.advanceTimersByTime(10000);
        expect(acting(party).length).toBeGreaterThanOrEqual(20);
        expect(acting(lobby)).toEqual([]);
        expect(acting(indoors)).toEqual([]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('the countdown to her walk-on and the walk-on itself: the deck counts her in, the lobby line does not', () => {
    vi.useFakeTimers();
    try {
      const { hype, party, lobby, indoors } = scene();
      const arr = plainArrangement(128, 64);
      for (let toLive = 16; toLive >= -1; toLive -= 0.1) {
        hype.update(0.1, { beat: beatAt(1, arr), onBeat: false, onBar: false, ready: true, live: toLive <= 0, song: toLive <= 0 ? 0 : -1, into: toLive <= 0 ? 0.1 : -1, toLive: Math.max(0, toLive), bar: 1.875, called: true, presence: 1, you: new THREE.Vector3(STAGE.spot.x, 0, STAGE.z1 + 4), toWalkOn: toLive });
        vi.advanceTimersByTime(100);
        expect(acting(lobby)).toEqual([]);
        expect(acting(indoors)).toEqual([]);
      }
      expect(hype.log.some((l) => /count 1\b/.test(l))).toBe(true);
      expect(acting(party).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a crowd's seeded hands up never reaches past the deck, however big the radius", () => {
    const { party, lobby, indoors } = scene();
    const plan = seededPlan([...party, ...lobby, ...indoors], { x: STAGE.spot.x, y: 1.6, z: STAGE.z1 + 3 }, 1000, 77, 5);
    expect(plan.length).toBeGreaterThan(0);
    for (const c of plan) expect(party).toContain(c.p);
  });
});
