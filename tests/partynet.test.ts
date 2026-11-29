import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installRichDom, partyRoom, type PartyMachine } from './helpers/partynet';
import { DeckShare, PlatterStream, packStream, unpackStream, type DeckLocal } from '../src/client/party/deckshare';
import { RoomClock } from '../src/client/party/roomclock';
import { hashKey, seededPlan } from '../src/client/party/crowdseed';
import { established, makePlan, nightAt, nightTimes, type Timing } from '../src/client/party/schedule';
import { countdownAt } from '../src/client/party/countdown';
import { packDecks, unpackDecks } from '../src/client/party/deckwire';
import { BallNet } from '../src/client/ballnet';
import { OMEGA } from '../src/client/party/scratch';
import { CHEER_JOIN, Person } from '../src/client/people';

/**
 * The pool party as a shared world: the decks (back to back, scratches heard
 * as they're made, the faders), the room's clock and the night (a late joiner
 * walks into the same concert), the crowd's choices (seeded), the beach balls.
 * Real Sessions on a simulated network (tests/helpers/partynet.ts).
 */

beforeAll(() => installRichDom());

// The booth's riser and the deck: everyone at the pool (x > 20, z < 0 is 'pool' in the stand-in).
const BOOTH = { x: 50, z: -32.6 };
const FLOOR = { x: 48, z: -26 };

const idle = (): DeckLocal => ({ at: false, xf: 0, volA: 1, volB: 1, off: [0, 0], holding: { xf: false, volA: false, volB: false, pA: false, pB: false }, platters: [{ angle: 0, rate: 1, held: false }, { angle: 0, rate: 1, held: false }] });

describe('the room clock (roomclock.ts)', () => {
  it('lines guests up with the host whatever their own clocks say', async () => {
    const r = await partyRoom([BOOTH, FLOOR, { x: 40, z: -20 }], [0, 3250, -1720]);
    r.step(60 * 4);
    const [h, a, b] = r.ms;
    for (const g of [a, b]) {
      expect(g.net.room.settled).toBe(true);
      // Within a frame or so of the host's clock (the network is symmetric here).
      expect(Math.abs(g.net.now() - h.net.now())).toBeLessThan(0.03);
    }
    expect(h.net.room.offset).toBe(0);
    expect(a.net.room.offset).toBeCloseTo(-3250, -2);
  });

  it('takes the quickest round trip of the samples', () => {
    let t = 1000;
    const c = new RoomClock(() => t);
    for (const [rtt, off] of [[300, 900], [40, 1010], [200, 950], [60, 1030]]) c.sample(rtt, off);
    expect(c.rtt).toBe(40);
    expect(c.offset).toBeCloseTo(1010, 0);
    t = 2000;
    expect(c.now()).toBeCloseTo(3010, 0);
  });
});

describe('the decks, shared (deckshare.ts)', () => {
  it('packs the touches and the platters on the wire', () => {
    const v = { xf: 0.5, volA: 1, volB: 0.25, offA: 1.5, offB: 0, rateA: -0.5, rateB: 1, holdA: 1, holdB: 0, holdXf: 1, holdVA: 0, holdVB: 1, stamps: [3, 0, 7, 9, 1] };
    const u = unpackDecks(packDecks(v))!;
    expect(u.stamps).toEqual([3, 0, 7, 9, 1]);
    expect([u.holdA, u.holdB, u.holdXf, u.holdVA, u.holdVB]).toEqual([1, 0, 1, 0, 1]);
    const s = [
      { t: 1.25, angle: 2.5, rate: -1.25, held: true },
      { t: 1.266, angle: 2.43, rate: -1.5, held: true },
    ];
    const back = unpackStream(packStream([{ k: 1, s }]));
    expect(back[0].k).toBe(1);
    expect(back[0].s[1].angle).toBeCloseTo(2.43, 3);
    expect(back[0].s[1].rate).toBeCloseTo(-1.5, 3);
    expect(back[0].s[0].held).toBe(true);
  });

  it('a stream plays back smoothly behind, at any packet rate', () => {
    const ps = new PlatterStream();
    // Their clock runs 50 s ahead of ours; packets every 0.1 s carry the last 0.3 s at 60 Hz.
    const angle = (t: number) => Math.sin(t * 6);
    let got = 0;
    for (let f = 0; f < 300; f++) {
      const now = f / 60;
      if (f % 6 === 0) {
        const s = [];
        for (let k = 17; k >= 0; k--) s.push({ t: 50 + now - k / 60, angle: angle(now - k / 60), rate: 1, held: true });
        ps.push(s, now + 0.03);
      }
      const p = ps.at(now + 0.03, 1 / 60);
      if (p && f > 60) {
        // Played back a beat behind: the same motion, delayed.
        const d = ps.delay;
        expect(Math.abs(p.angle - angle(now - d))).toBeLessThan(0.08);
        got++;
      }
    }
    expect(got).toBeGreaterThan(200);
  });

  it('the latest touch wins each control, the same on every machine', () => {
    const a = new DeckShare('p0'),
      b = new DeckShare('p1');
    const la = { ...idle(), at: true },
      lb = { ...idle(), at: true };
    const sa: { dk?: number[]; dp?: number[] } = {},
      sb: { dk?: number[]; dp?: number[] } = {};
    const frame = () => {
      const ma = a.update(1 / 60, la, sb.dk ? [{ id: 'p1', state: sb }] : []);
      const mb = b.update(1 / 60, lb, sa.dk ? [{ id: 'p0', state: sa }] : []);
      Object.assign(sa, a.wire());
      Object.assign(sb, b.wire());
      return [ma, mb];
    };
    frame();
    // Both grab the crossfader on the same frame: the same touch number, the larger id has it on both.
    la.holding = { ...la.holding, xf: true };
    lb.holding = { ...lb.holding, xf: true };
    frame();
    let [ma, mb] = frame();
    expect(ma.owner.xf).toBe('p1');
    expect(mb.owner.xf).toBe('me');
    expect(ma.lost).toEqual(['xf']);
    // p0 lets go and grabs again: a later touch, theirs now.
    la.holding = { ...la.holding, xf: false };
    frame();
    la.holding = { ...la.holding, xf: true };
    frame();
    [ma, mb] = frame();
    expect(ma.owner.xf).toBe('me');
    expect(mb.owner.xf).toBe('p0');
    expect(mb.lost).toEqual(['xf']);
  });
});

/** The platter scratched back and forth by a hand (angle round the spindle, from the grab). */
const scratchMotion = (t: number) => 1.1 * Math.sin(2 * Math.PI * 2.5 * t) + 0.6 * t;

function scratch(r: Awaited<ReturnType<typeof partyRoom>>, m: PartyMachine, k: 0 | 1, secs: number) {
  const c = k ? 'pB' : 'pA';
  m.decks.grab(c, 0);
  const t0 = r.time();
  const p = m.decks.platters[k];
  m.frame.unshift((dt) => {
    if (!m.decks.by[c]) return;
    const t = r.time() - t0;
    if (t > secs) return m.decks.release(c);
    p.drag(scratchMotion(t), dt);
  });
}

/** The best delay (s) at which `b`'s trace follows `a`'s (`a` read between its frames), and the worst difference there. */
function follows(a: PartyMachine, b: PartyMachine, from: number, to: number, key: 'angle' | 'rate' | 'pos') {
  const at = (tr: PartyMachine['trace'], t: number) => {
    const i = tr.findIndex((x) => x.t >= t);
    if (i <= 0) return i < 0 ? tr[tr.length - 1][key] : tr[0][key];
    const p = tr[i - 1],
      q = tr[i];
    return p[key] + ((q[key] - p[key]) * (t - p.t)) / (q.t - p.t);
  };
  let best = { d: 0, err: Infinity };
  for (let d = 0; d <= 0.5; d += 0.002) {
    let err = 0;
    for (const x of b.trace) {
      if (x.t < from || x.t > to) continue;
      err = Math.max(err, Math.abs(x[key] - at(a.trace, x.t - d)));
    }
    if (err < best.err) best = { d, err };
  }
  return best;
}

describe('scratching, heard by everyone (deckshare.ts, scratch.ts)', () => {
  it("a friend's scratch: the platter turns the same, and the record plays the same", async () => {
    const r = await partyRoom([BOOTH, FLOOR, { x: 44, z: -24 }], [0, 900, -400], 'star');
    const [dj, fan, far] = r.ms;
    dj.decks.at = true;
    r.step(60);
    const t0 = r.time();
    scratch(r, dj, 0, 1.5);
    r.step(60 * 3);
    const t1 = r.time();
    for (const m of [fan, far]) {
      expect(m.mix!.owner.pA).toBe('p0');
      // The platter: the same motion, a beat behind (the stream's jitter buffer).
      const ang = follows(dj, m, t0 + 0.5, t0 + 1.4, 'angle');
      expect(ang.d).toBeGreaterThan(0.04);
      expect(ang.d).toBeLessThan(0.35);
      expect(ang.err).toBeLessThan(0.06);
      // Its speed (the record's playback rate: the scratch's sound) the same.
      const rate = follows(dj, m, t0 + 0.5, t0 + 1.4, 'rate');
      expect(rate.err).toBeLessThan(0.25);
      // The record under the needle: the audio engine went through the same part of the record, back and forth.
      const pos = follows(dj, m, t0 + 0.5, t0 + 1.4, 'pos');
      expect(pos.err).toBeLessThan(0.01);
      // Let go: the record carries on from the same place on every machine (the room's clock, the owner's offset).
      const w = m.net.now();
      const here = m.dsp.restPos(0, w);
      const there = dj.dsp.restPos(0, dj.net.now());
      expect(Math.abs(here - there)).toBeLessThan(0.04);
      expect(m.trace.at(-1)!.t).toBeCloseTo(t1, 5);
    }
    // A scratch really happened (it went backwards at times).
    expect(Math.min(...dj.trace.filter((x) => x.t > t0 && x.t < t0 + 1.5).map((x) => x.rate))).toBeLessThan(-1);
  });
});

describe('two at the decks (back to back)', () => {
  it('each works a deck; the room hears both; a fader goes to whoever touched it last', async () => {
    const r = await partyRoom([{ x: 50.33, z: -32.6 }, { x: 49.67, z: -32.6 }, FLOOR], [0, -2000, 1200]);
    const [a, b, c] = r.ms;
    a.decks.at = b.decks.at = true;
    r.step(30);
    for (const m of r.ms) expect(m.mix!.players.length).toBe(2);
    // A scratches deck A, B rides deck B and the crossfader.
    const t0 = r.time();
    scratch(r, a, 0, 1.2);
    b.decks.grab('pB', 1);
    b.decks.grab('xf');
    for (let f = 0; f < 60; f++) {
      b.decks.xf = Math.min(0.75, f / 60);
      b.decks.platters[1].drag(1 + 0.3 * Math.sin(f / 6), 1 / 60);
      r.step(1);
    }
    r.step(20);
    for (const m of r.ms) {
      const who = (id: string) => (m.id === id ? 'me' : id);
      expect(m.mix!.owner.pA).toBe(who('p0'));
      expect(m.mix!.owner.pB).toBe(who('p1'));
      expect(m.mix!.owner.xf).toBe(who('p1'));
      // The fader: the same value everywhere.
      expect(m.mix!.xf).toBeCloseTo(0.75, 2);
      expect(m.dsp.params.xf).toBeCloseTo(0.75, 2);
    }
    // The spectator's decks: deck A as A scratched it, deck B as B rides it.
    expect(follows(a, c, t0 + 0.4, t0 + 1.1, 'angle').err).toBeLessThan(0.06);
    expect(Math.abs(c.decks.platters[1].angle - b.decks.platters[1].angle)).toBeLessThan(0.15);
    // Their hands show on the decks (screen players' arms reach for them).
    expect(c.mix!.hands.get('p1')).toEqual(expect.arrayContaining(['pB', 'xf']));
    // A takes the crossfader: B's hand comes off it (and can't grab it back until it's lifted).
    a.decks.grab('xf');
    a.decks.xf = 0.2;
    r.step(20);
    for (const m of r.ms) {
      expect(m.mix!.owner.xf).toBe(m.id === 'p0' ? 'me' : 'p0');
      expect(m.mix!.xf).toBeCloseTo(0.2, 2);
    }
    expect(b.decks.by.xf).toBe(false);
    expect(b.decks.grab('xf')).toBe(false);
    b.decks.release('xf');
    expect(b.decks.grab('xf')).toBe(true);
    r.step(20);
    for (const m of r.ms) expect(m.mix!.owner.xf).toBe(m.id === 'p1' ? 'me' : 'p1');
    // B steps away: the controls they had go to who's left (and the faders stay where they were).
    b.decks.release('xf');
    b.decks.release('pB');
    b.decks.at = false;
    r.step(20);
    for (const m of r.ms) {
      expect(m.mix!.players).toEqual([m.id === 'p0' ? 'me' : 'p0']);
      expect(m.mix!.xf).toBeCloseTo(0.2, 1);
    }
  });

  it('a fader slid on one machine is where it is on all of them', async () => {
    const r = await partyRoom([BOOTH, FLOOR, { x: 40, z: -12 }], [0, 0, 0], 'star');
    const [dj] = r.ms;
    dj.decks.at = true;
    dj.decks.grab('volB');
    for (let f = 0; f <= 30; f++) {
      dj.decks.volB = 1 - f / 60;
      r.step(1);
    }
    r.step(15);
    for (const m of r.ms) {
      expect(m.mix!.volB).toBeCloseTo(0.5, 2);
      expect(m.dsp.params.volB).toBeCloseTo(0.5, 2);
    }
  });
});

describe('the night: the same concert for everyone (schedule.ts)', () => {
  const T: Timing = { bar: 2, liveLen: 600, lead: 162, after: 120 };
  const N = nightTimes(400, 2);

  it('the established plan wins, in any order', () => {
    const a = { start: 100, rev: 10, by: '5' },
      b = { start: 300, rev: 20, by: '9' },
      c = { start: 200, rev: 10, by: '7' };
    for (const o of [[a, b, c], [c, b, a], [b, a, c]]) expect(o.reduce((x, y) => established(x, y), null as typeof a | null)).toBe(c);
  });

  it('a late joiner mid-concert: same clock, same plan, same moment of the night', async () => {
    const r = await partyRoom([FLOOR, { x: 46, z: -24 }], [0, 4100]);
    const [h, g] = r.ms;
    r.step(60 * 3);
    // The host comes out to the pool: the night starts.
    h.net.start(T);
    r.step(60 * 2);
    expect(g.net.plan).toEqual(h.net.plan);
    // A while later (into the countdown), a friend whose clock is 7 s slow joins; they'd started
    // a night of their own, alone at the pool, a moment before.
    r.step(60 * 10);
    const late = await r.join({ x: 47, z: -25 }, -7000, (m) => (m.net.plan = makePlan(m.net.now(), T, '424242', m.net.room.now())));
    expect(late.net.plan!.rev).toBeGreaterThan(h.net.plan!.rev);
    r.step(60 * 5);
    expect(late.net.plan).toEqual(h.net.plan);
    expect(h.net.plan).toEqual(g.net.plan);
    expect(late.net.room.settled).toBe(true);
    // Everyone's at the same moment: the phase, the countdown, the round.
    const at = r.ms.map((m) => nightAt(m.net.now(), m.net.plan, T, N));
    for (const n of at) {
      expect(n.phase).toBe(at[0].phase);
      expect(n.round).toBe(at[0].round);
      expect(Math.abs(n.party - at[0].party)).toBeLessThan(0.05);
      const cd = countdownAt(n, 2, 'Nixie', 0);
      expect(cd.secs).toBe(countdownAt(at[0], 2, 'Nixie', 0).secs);
    }
    // ...and her walk-on at the same instant: run on to it.
    const walk = h.net.plan!.start;
    r.step(Math.ceil((walk - h.net.now() + 0.5) * 60));
    for (const m of r.ms) expect(Math.abs(m.net.now() - h.net.now())).toBeLessThan(0.04);
    for (const m of r.ms) expect(nightAt(m.net.now(), m.net.plan, T, N).phase).toBe(nightAt(h.net.now(), h.net.plan, T, N).phase);
  });

  it('a late joiner hears the decks as they are: the DJ already up there, their records where they are', async () => {
    const r = await partyRoom([BOOTH, FLOOR], [0, 1500]);
    const [dj] = r.ms;
    dj.decks.at = true;
    dj.decks.grab('xf');
    dj.decks.xf = 0.6;
    scratch(r, dj, 1, 0.8);
    r.step(60 * 2);
    dj.decks.release('xf');
    const late = await r.join({ x: 46, z: -25 }, -3300);
    r.step(60 * 3);
    expect(late.mix!.players).toEqual(['p0']);
    expect(late.mix!.xf).toBeCloseTo(0.6, 2);
    expect(late.decks.occupied).toBe(true);
    // Deck B's record where the DJ left it (the scratch moved it), on the room's clock.
    expect(Math.abs(late.dsp.restPos(1, late.net.now()) - dj.dsp.restPos(1, dj.net.now()))).toBeLessThan(0.04);
    expect(Math.abs(late.decks.platters[1].angle - dj.decks.platters[1].angle)).toBeLessThan(0.2 + OMEGA * 0.3);
  });
});

/** Pool guests as each machine has them: the same uids, but each machine's crowd in its own order, with friends' avatars mixed in. */
function crowdOf(order: number[], buddies: number) {
  const people: Person[] = [];
  for (const u of order) {
    const p = new Person('watch', { height: 1.75, kind: 'male_casual' } as never);
    p.uid = u;
    p.pos.set(48 + (u % 7) * 0.9, 0, -26 + Math.floor(u / 7) * 0.9);
    people.push(p);
  }
  for (let k = 0; k < buddies; k++) {
    const p = new Person('buddy', { height: 1.75, kind: 'male_casual' } as never);
    p.pos.set(49, 0, -25);
    people.splice(k * 3, 0, p);
  }
  return people;
}

describe("the crowd's choices, seeded (crowdseed.ts)", () => {
  it('the same guests cheer, with the same lag, whatever the crowd order', () => {
    const uids = Array.from({ length: 40 }, (_v, i) => i);
    const a = crowdOf(uids, 0);
    const b = crowdOf([...uids].reverse(), 3);
    const at = new THREE.Vector3(50, 1.5, -24);
    const key = hashKey(1234.5, 7);
    const pa = seededPlan(a, at, 9, key, 1.2).map((c) => [c.p.uid, +c.wait.toFixed(4), +c.len.toFixed(4)]);
    const pb = seededPlan(b, at, 9, key, 1.2).map((c) => [c.p.uid, +c.wait.toFixed(4), +c.len.toFixed(4)]);
    expect(pa.length).toBeGreaterThan(3);
    expect(pa.length).toBeLessThan(40);
    expect(pb.sort((x, y) => x[0] - y[0])).toEqual(pa.sort((x, y) => x[0] - y[0]));
    // Another moment: other people.
    const pc = seededPlan(a, at, 9, hashKey(1234.5, 8), 1.2).map((c) => c.p.uid);
    expect(pc).not.toEqual(pa.map((x) => x[0]));
    for (const c of seededPlan(a, at, 9, key)) expect(c.len).toBeGreaterThanOrEqual(CHEER_JOIN.len[0]);
  });

  it("a friend on the stage mic: every machine's crowd puts up the same hands", async () => {
    const r = await partyRoom([{ x: 40, z: -33 }, FLOOR, { x: 44, z: -22 }], [0, 0, 0]);
    const uids = Array.from({ length: 30 }, (_v, i) => i);
    const crowds = r.ms.map((_m, i) => crowdOf(i % 2 ? [...uids].reverse() : uids, i));
    const at = new THREE.Vector3(41, 1.5, -26);
    const chose: number[][] = r.ms.map(() => []);
    r.ms.forEach((m, i) => m.session.on('mich', (_f, d) => (chose[i] = seededPlan(crowds[i], at, 14, hashKey(Number(d.k), 7)).map((c) => c.p.uid).sort((x, y) => x - y))));
    // On the mic: the reaction and its tag (party/index.ts micReact), here and to the room.
    const k = 987654321;
    chose[0] = seededPlan(crowds[0], at, 14, hashKey(k, 7)).map((c) => c.p.uid).sort((x, y) => x - y);
    r.ms[0].session.emit('mich', { c: 1, a: 0.8, k });
    r.step(30);
    expect(chose[0].length).toBeGreaterThan(2);
    expect(chose[1]).toEqual(chose[0]);
    expect(chose[2]).toEqual(chose[0]);
  });
});

describe('beach balls, shared (ballnet.ts)', () => {
  it('two hits at once: every machine agrees whose ball it is', () => {
    const a = new BallNet(1),
      b = new BallNet(1);
    const sa = { emit() {}, host: true, selfId: 'p0', friendList: () => [{ id: 'p1' }] };
    const sb = { emit() {}, host: false, selfId: 'p1', friendList: () => [{ id: 'p0' }] };
    const st = { p: [0, 1, 0] as [number, number, number], v: [1, 0, 0] as [number, number, number], h: 0 as const };
    const ma = a.touch(0, sa, st),
      mb = b.touch(0, sb, st);
    expect(a.receive('p1', mb, sa)).toBe(true);
    expect(b.receive('p0', ma, sb)).toBe(false);
    expect(a.balls[0].owner).toBe('p1');
    expect(b.balls[0].owner).toBe('p1');
    // A hits it again: a later touch, A's on both.
    const m2 = a.touch(0, sa, st);
    expect(b.receive('p0', m2, sb)).toBe(true);
    expect(b.balls[0].owner).toBe('p0');
    // B leaves: the host takes on what B had (A's already).
    const m3 = b.touch(0, sb, st);
    a.receive('p1', m3, sa);
    const lone = { ...sa, friendList: () => [] };
    expect(a.due(0.016, lone, () => false, () => false).take).toEqual([0]);
  });

  it('A hits the ball, B sees it fly and hits it back, A sees that', async () => {
    const { BeachBalls } = await import('../src/client/beachball');
    const { World } = await import('../src/client/world');
    const { registerPool } = await import('../src/client/areas/pool');
    const r = await partyRoom([{ x: 30, z: -11 }, { x: 34, z: -11 }, { x: 31, z: -14 }], [0, 0, 0]);
    const balls = r.ms.map((m) => {
      const world = new World();
      registerPool(world);
      const bb = new BeachBalls({
        scene: new THREE.Scene(),
        world,
        crowd: { people: [] } as never,
        player: { feet: () => m.player.feet(), seated: null, inXR: false } as never,
        hands: { register() {}, hands: [], velocity: () => new THREE.Vector3(), handAim: () => null, head: new THREE.Vector3() } as never,
        interaction: { register() {} } as never,
        camera: new THREE.PerspectiveCamera(),
        sound: { play() {} } as never,
        spawns: [new THREE.Vector3(31, 0.3, -11)],
        home: { x0: 22, x1: 62, z0: -36, z1: -0.3 },
      });
      bb.connect(m.session);
      m.frame.push((dt) => bb.update(dt));
      return bb;
    });
    const pos = (i: number) => balls[i].balls[0].sim.s;
    const touch = (i: number, v: [number, number, number]) => (balls[i] as unknown as { touch(b: unknown, x: number, y: number, z: number): void }).touch(balls[i].balls[0], ...v);
    r.step(30);
    // A punts it toward B.
    touch(0, [2.5, 3.5, 0]);
    r.step(20);
    for (const i of [1, 2]) {
      expect(balls[i].net.balls[0].owner).toBe('p0');
      expect(Math.hypot(pos(i).x - pos(0).x, pos(i).y - pos(0).y, pos(i).z - pos(0).z)).toBeLessThan(0.35);
      expect(pos(i).x).toBeGreaterThan(31.3);
    }
    r.step(40);
    // B hits it back.
    touch(1, [-3, 3, -0.5]);
    r.step(20);
    for (const i of [0, 2]) {
      expect(balls[i].net.balls[0].owner).toBe('p1');
      expect(Math.hypot(pos(i).x - pos(1).x, pos(i).y - pos(1).y, pos(i).z - pos(1).z)).toBeLessThan(0.35);
      expect(pos(i).vx).toBeLessThan(0);
    }
    // It lands and stops in the same place on every machine.
    r.step(60 * 12);
    for (const i of [0, 2]) expect(Math.hypot(pos(i).x - pos(1).x, pos(i).z - pos(1).z)).toBeLessThan(0.1);
    // A newcomer gets it where it is.
    const late = await r.join({ x: 33, z: -15 }, 0);
    const world = new World();
    registerPool(world);
    const lb = new BeachBalls({ scene: new THREE.Scene(), world, crowd: { people: [] } as never, player: { feet: () => late.player.feet(), seated: null, inXR: false } as never, hands: { register() {}, hands: [], velocity: () => new THREE.Vector3(), handAim: () => null, head: new THREE.Vector3() } as never, interaction: { register() {} } as never, camera: new THREE.PerspectiveCamera(), sound: { play() {} } as never, spawns: [new THREE.Vector3(31, 0.3, -11)], home: { x0: 22, x1: 62, z0: -36, z1: -0.3 } });
    lb.connect(late.session);
    late.frame.push((dt) => lb.update(dt));
    r.step(60 * 2);
    expect(Math.hypot(lb.balls[0].sim.s.x - pos(1).x, lb.balls[0].sim.s.z - pos(1).z)).toBeLessThan(0.1);
  });
});

describe('splashes and swimmers, shared (net/poolsync.ts)', () => {
  it("a friend's jump into the pool splashes on every machine; a friend swimming leaves rings", async () => {
    const { PoolSync } = await import('../src/client/net/poolsync');
    const r = await partyRoom([{ x: 40, z: -16 }, { x: 44, z: -24 }, { x: 36, z: -14 }], [0, 0, 0]);
    const fx = r.ms.map(() => ({ splashes: [] as { at: number[]; k: number }[], rings: 0 }));
    const syncs = r.ms.map((m, i) => {
      const ps = new PoolSync({ session: m.session, splash: (at, k) => fx[i].splashes.push({ at: at.toArray(), k }), ripple: () => fx[i].rings++, feet: () => m.player.feet(), waterAt: () => -0.1 });
      m.frame.push((dt) => ps.update(dt));
      return ps;
    });
    // P0 jumps off the stage into the pool.
    syncs[0].mine(new THREE.Vector3(41.2, -0.1, -18.5), 0.8);
    r.step(20);
    for (const i of [1, 2]) expect(fx[i].splashes).toEqual([{ at: [41.2, -0.1, -18.5], k: 0.8 }]);
    expect(fx[0].splashes).toEqual([]);
    // ...and swims off: their friends see the rings.
    r.ms[0].session.extraState = (() => {
      const prev = r.ms[0].session.extraState;
      return () => ({ ...(prev?.() ?? {}), sw: 1 });
    })();
    for (let f = 0; f < 120; f++) {
      r.ms[0].moveTo(41.2 + f * 0.02, -18.5);
      r.step(1);
    }
    expect(fx[1].rings).toBeGreaterThan(1);
  });
});
