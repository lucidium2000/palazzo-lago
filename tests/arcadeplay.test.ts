import { describe, expect, it } from 'vitest';
import { arcadeRoom, type ArcadeRoom } from './helpers/arcadenet';
import { aiTarget } from '../src/client/arcade/hockeyphys';
import type { Hockey } from '../src/client/arcade/hockey';
import { HOCKEY_TO } from '../src/client/arcade/hockeynet';

/**
 * The real arcade on several machines in one room (real Sessions on a
 * simulated network, tests/helpers/sessionnet.ts), played the way people play
 * it: walk up, press the button, use the stick.
 */

const hockeyOf = (ar: ArcadeRoom, i: number) => ar.ps[i].arcade.floors.find((f) => f.id === 'hockey') as Hockey;

/** Hold A for a few frames (a press), then let go. */
function press(ar: ArcadeRoom, i: number) {
  ar.ps[i].pad.a = true;
  ar.step(4);
  ar.ps[i].pad.a = false;
  ar.step(2);
}

for (const shape of ['mesh', 'star'] as const) {
  describe(`arcade over real sessions (${shape})`, () => {
    it('air hockey: two players at opposite ends (100 ms away), a spectator; one game, one score everywhere', async () => {
      // 6 frames each way: 100 ms.
      const ar = await arcadeRoom(3, shape, 6);
      const hs = [0, 1, 2].map((i) => hockeyOf(ar, i));
      const vp = hs[0].viewpoints;
      // Player 0 walks up to the pink end and presses START: a game against the house.
      ar.ps[0].walkTo(vp[0].position.x, vp[0].position.z);
      ar.step(5);
      press(ar, 0);
      ar.step(30);
      expect(hs[0].match.sides).toEqual(['p0', 'ai']);
      expect(hs[1].match.sides).toEqual(['p0', 'ai']);
      expect(hs[2].match.phase).toBe('play');
      // Player 1 walks up to the house's end and presses START there: they take the house's mallet.
      ar.ps[1].walkTo(vp[1].position.x, vp[1].position.z);
      ar.step(5);
      press(ar, 1);
      ar.step(40);
      for (const h of hs) expect(h.match.sides).toEqual(['p0', 'p1']);
      expect(ar.ps[1].toasts.some((t) => /house's mallet/.test(t))).toBe(true);
      expect(ar.ps[0].toasts.some((t) => /takes on you/.test(t))).toBe(true);
      // Both play (their hands chase the puck they see on their own headset).
      const goals: string[][] = [[], [], []];
      hs.forEach((h, i) => {
        const prev = h.match.onEvent!;
        h.match.onEvent = (e) => {
          prev(e);
          if (e.k === 'scored') goals[i].push(e.sc.join('-'));
        };
      });
      const skill = [0.35, 0.15];
      for (let f = 0; f < 60 * 300 && hs.some((h) => h.match.phase === 'play'); f++) {
        for (const s of [0, 1] as const) {
          const m = hs[s].match;
          if (m.mySide !== s) continue;
          const t = aiTarget({ x: m.view.x, z: m.view.z, vx: m.puck.vx, vz: m.puck.vz }, m.mallets[s], s, skill[s]);
          m.target[s] = { x: t.x, z: t.z };
        }
        ar.step(1);
      }
      expect(goals[0].length).toBeGreaterThanOrEqual(HOCKEY_TO);
      expect(goals[1]).toEqual(goals[0]);
      expect(goals[2]).toEqual(goals[0]);
      expect(hs[1].match.score).toEqual(hs[0].match.score);
      expect(hs[2].match.score).toEqual(hs[0].match.score);
      // Someone won, and was told so.
      expect(ar.ps[0].toasts.concat(ar.ps[1].toasts).some((t) => /wins at Puck Palazzo|You win at Puck Palazzo/.test(t))).toBe(true);
      // Mallets went out about 30 times a second while two played.
      const sent = hs[0].match.stats.sent;
      expect(sent).toBeGreaterThan(20 * (goals[0].length * 2));
    });

    it('Splash Rally: two players on one cabinet from two machines, both paddles move, the spectator sees the same screen', async () => {
      const ar = await arcadeRoom(3, shape, 4);
      const cabs = ar.ps[0].arcade.cabinets;
      const c = cabs.findIndex((x) => x.machine.game.meta.players === 2);
      expect(c).toBeGreaterThanOrEqual(0);
      // Player 0 steps up to the left controls, coins up and starts.
      ar.ps[0].arcade.sitAt(c, 0);
      press(ar, 0);
      ar.step(20);
      press(ar, 0);
      ar.step(20);
      const m0 = cabs[c].machine;
      expect(m0.mode).toBe('play');
      // Player 1 steps up to the right controls of the same cabinet on their own machine.
      ar.ps[1].arcade.sitAt(c, 1);
      ar.step(40);
      expect(ar.ps[0].toasts.some((t) => /joined SPLASH as player 2/.test(t))).toBe(true);
      // Player 0 holds up, player 1 holds down: each paddle goes its own way, on the owner's machine.
      const snap = (i: number) => {
        const a: number[] = [];
        // (The owner's machine runs the game; a watcher's game holds the last screen it was sent.)
        ar.ps[i].arcade.cabinets[c].machine.game.snap(a);
        return a;
      };
      const before = snap(0);
      ar.ps[0].pad.y = 1;
      ar.ps[1].pad.y = -1;
      ar.step(30);
      const after = snap(0);
      // (Splash's snapshot: [.., p1 at 7, p2 at 8, ..., versus at 10].)
      expect(after[10]).toBe(1);
      expect(after[7]).toBeLessThan(before[7] - 20);
      expect(after[8]).toBeGreaterThan(before[8] + 20);
      // Everyone watching (the second player and the spectator) shows the owner's screen, a beat behind.
      ar.ps[0].pad.y = 0;
      ar.ps[1].pad.y = 0;
      ar.step(30);
      const own = snap(0);
      for (const i of [1, 2]) {
        const s = snap(i);
        expect(ar.ps[i].arcade.cabinets[c].machine.mode).toBe('mirror');
        // Paddles at rest: the same place exactly; the score the same.
        expect(s[7]).toBe(own[7]);
        expect(s[8]).toBe(own[8]);
        expect(s[0]).toBe(own[0]);
        expect(s[1]).toBe(own[1]);
      }
    });
  });
}
