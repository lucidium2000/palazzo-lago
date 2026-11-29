import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom, anything } from './helpers/arcadedom';
import { installDom, room, type Machine, type Room } from './helpers/sessionnet';
import type { Bowling } from '../src/client/bowling/game';
import { FOUL_X, laneZ, RETURNS } from '../src/client/bowling/plan';
import { LaneGame } from '../src/client/bowling/score';

/**
 * Palazzo Lanes with friends: the real alley and game (bowling/game.ts) on
 * each machine, wired to that machine's real Session by net/bowlsync.ts as
 * main.ts does, over a simulated network. Every throw must leave the same
 * pins and the same scoresheet on every machine.
 */

const LANE = 2;
const LOUNGE_X = -293;

interface Alley {
  m: Machine;
  game: Bowling;
  /** BowlSync's 0.6 s chores (it runs them on a real timer; here they follow simulated time). */
  tick(): void;
}

async function alleyFor(m: Machine): Promise<Alley> {
  const { buildBowling } = await import('../src/client/bowling');
  const { mats } = await import('../src/client/areas/kit');
  const { BowlSync } = await import('../src/client/net/bowlsync');
  const q = { name: 'mobile', texSize: 1024 } as never;
  const pl = m.player as unknown as Record<string, unknown>;
  Object.assign(pl, { place() {}, lockPointer() {}, held: false, stick: { x: 0, y: 0 }, current: null });
  const interaction = { register: (x: unknown) => x, onLook: null, onDrag: null, gamepads: () => [] };
  const b = buildBowling({
    scene: new THREE.Scene(),
    q,
    m: mats(q),
    interaction: interaction as never,
    sound: anything,
    player: pl as never,
    hands: { register() {}, velocity: () => new THREE.Vector3() } as never,
    dom: { addEventListener() {} } as never,
    toast: () => {},
  });
  b.game.name = () => m.name;
  const sync = new BowlSync(m.session, b.game);
  const s = sync as unknown as { timer: ReturnType<typeof setInterval>; tick(): void };
  clearInterval(s.timer);
  return { m, game: b.game, tick: () => s.tick() };
}

let frame = 0;
function step(r: Room, as: Alley[], n: number) {
  for (let i = 0; i < n; i++) {
    r.step(1);
    frame++;
    for (const a of as) {
      if (!r.ms.includes(a.m)) continue;
      a.game.update(1 / 60, a.m.player.feet());
      if (frame % 36 === 0) a.tick();
    }
  }
}

/** The VR throw: let go of a rack ball over the lane, swinging toward the pins. */
function bowl(a: Alley, aim = 0.05, speed = 6.5) {
  const ball = a.game.balls.find((b) => b.ret === RETURNS.findIndex((r) => r.lanes.includes(LANE)) && b.state === 'rack')!;
  a.game.vrRelease(ball, new THREE.Vector3(FOUL_X + 0.3, 0.35, laneZ(LANE) + aim), new THREE.Vector3(-speed, -0.3, 0), new THREE.Vector3());
}

const sheet = (a: Alley) => a.game.lanes[LANE].game.players.map((p) => `${p.id}:${p.rolls.join(',')}`).join(' | ');

/** Until the lane is ready on every machine (ball settled, result in, pinsetter done). */
function untilReady(r: Room, as: Alley[]) {
  for (let i = 0; i < 60 * 30; i++) {
    step(r, as, 1);
    if (as.every((a) => a.game.lanes[LANE].phase === 'ready')) return;
  }
  throw new Error('lane never came ready');
}

describe('a lane of friends on several machines', () => {
  it('orders the turns the same everywhere, even when two join at once', () => {
    const g1 = new LaneGame(),
      g2 = new LaneGame();
    // Both see nobody, join themselves, then hear the other.
    g1.join('bea', 'Bea');
    g2.join('al', 'Al');
    g1.join('al', 'Al', 1);
    g2.join('bea', 'Bea', 1);
    expect(g1.players.map((p) => p.id)).toEqual(['al', 'bea']);
    expect(g2.players.map((p) => p.id)).toEqual(['al', 'bea']);
    // Someone joining later goes after them.
    g1.join('cy', 'Cy');
    expect(g1.players.map((p) => p.id)).toEqual(['al', 'bea', 'cy']);
  });

  for (const shape of ['mesh', 'star'] as const) {
    it(`throws: the same pins and the same sheet on every machine, a late friend gets it all (${shape})`, async () => {
      installDom();
      installFakeDom();
      const spots = [0, 1, 2].map((i) => ({ x: LOUNGE_X, z: laneZ(LANE) + 0.6 * i }));
      const r = await room(spots, shape, { where: () => 'bowling' }, 5);
      const as: Alley[] = [];
      for (const m of r.ms) as.push(await alleyFor(m));
      step(r, as, 60);
      // Two friends join lane 3 at the same moment, each on their own machine.
      as[0].game.join(LANE);
      as[1].game.join(LANE);
      step(r, as, 60);
      const order = as[0].game.lanes[LANE].game.players.map((p) => p.id);
      expect(order).toEqual(['p0', 'p1']);
      for (const a of as) expect(a.game.lanes[LANE].game.players.map((p) => p.id)).toEqual(order);
      // Four balls, taking turns: whoever's ball it is throws it, on their own machine.
      const aims = [0.05, -0.12, 0.2, 0.0];
      for (let k = 0; k < aims.length; k++) {
        const cur = as[0].game.lanes[LANE].game.current!.id;
        const bowler = as.find((a) => a.m.id === cur)!;
        for (const a of as) expect(a.game.lanes[LANE].game.current?.id).toBe(cur);
        const before = as.map((a) => a.game.throws);
        bowl(bowler, aims[k], 6 + k * 0.4);
        untilReady(r, as);
        // Everyone saw the ball go down the lane...
        as.forEach((a, i) => expect(a.game.throws).toBe(before[i] + 1));
        // ...and has the same pins standing and the same sheet.
        const pins = as.map((a) => a.game.lanes[LANE].sim.standingMask());
        expect(new Set(pins).size).toBe(1);
        const s = as.map(sheet);
        expect(new Set(s).size).toBe(1);
      }
      expect(as[0].game.lanes[LANE].game.balls).toBe(4);
      // A friend walks in late: the host gives them every lane's sheet.
      const late = await r.join({ x: LOUNGE_X, z: laneZ(LANE) - 0.6 });
      as.push(await alleyFor(late));
      step(r, as, 90);
      expect(sheet(as[3])).toBe(sheet(as[0]));
      expect(as[3].game.lanes[LANE].sim.standingMask()).toBe(as[0].game.lanes[LANE].sim.standingMask());
      // And sees the next ball like everyone else.
      const cur = as[0].game.lanes[LANE].game.current!.id;
      bowl(as.find((a) => a.m.id === cur)!, 0.03, 7);
      untilReady(r, as);
      expect(new Set(as.map(sheet)).size).toBe(1);
      expect(new Set(as.map((a) => a.game.lanes[LANE].sim.standingMask())).size).toBe(1);
    }, 60000);
  }

  it('a bowler who leaves with the ball rolling: the pinsetter clears it for everyone, play goes on', async () => {
    installDom();
    installFakeDom();
    const spots = [0, 1].map((i) => ({ x: LOUNGE_X, z: laneZ(LANE) + 0.6 * i }));
    const r = await room(spots, 'mesh', { where: () => 'bowling' }, 5);
    const as: Alley[] = [];
    for (const m of r.ms) as.push(await alleyFor(m));
    step(r, as, 30);
    as[1].game.join(LANE);
    step(r, as, 30);
    as[0].game.join(LANE);
    step(r, as, 30);
    expect(as[0].game.lanes[LANE].game.current?.id).toBe('p1');
    bowl(as[1]);
    step(r, as, 20);
    expect(as[0].game.lanes[LANE].phase).toBe('rolling');
    r.leave(r.ms[1]);
    step(r, as.slice(0, 1), 60 * 5);
    const lane = as[0].game.lanes[LANE];
    expect(lane.phase).toBe('ready');
    expect(lane.game.players.map((p) => p.id)).toEqual(['p0']);
    expect(lane.game.current?.id).toBe('p0');
  });
});
