import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MATCH_RULES, MAX_ROUNDS, TO_WIN } from '../src/client/fight/rounds';
import * as THREE from 'three';
import { Health, damage } from '../src/client/fight/health';
import { BAR_EASE, easeBar } from '../src/client/fight/fighthud';
import { MATCH_PHASES, MT, hpWire, type HudState } from '../src/client/fight/rounds';
import { BLOCK_THROUGH, punchImpact, speedOf } from '../src/client/fight/impact';
import type { Machine } from './helpers/sessionnet';

/**
 * Fight mode's power bars against the health they stand for: after every kind
 * of hit (a jab, a crit, an uppercut, a blocked one, a slap) each bar is that
 * fighter's health / max health; the knockout comes exactly when a bar hits
 * zero; a new round fills both bars exactly when health is reset; and with
 * two players boxing and a third watching (real Sessions on a simulated
 * network, tests/helpers/sessionnet.ts), all three machines show the same
 * numbers, each fighter on their own left.
 */

function fakeEl(): Record<string, unknown> {
  const ctx = new Proxy(
    {},
    {
      get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}),
      set: () => true,
    },
  );
  return {
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    textContent: '',
    innerHTML: '',
    width: 0,
    height: 0,
    appendChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => fakeEl(),
    getContext: () => ctx,
  };
}

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { createElement: () => fakeEl(), getElementById: () => null, body: fakeEl() };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
});

afterEach(() => {
  vi.restoreAllMocks();
});

const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8, kind: 'male_suit' };

/** Fights (and boxing with friends) on one machine of the room: the same stand-ins as tests/fightsync.test.ts. */
async function fighter(m: Machine, seedBase = 0) {
  const { Person } = await import('../src/client/people');
  const { Fights } = await import('../src/client/fight/fights');
  const { Boxing } = await import('../src/client/net/boxing');
  const feet = () => m.player.feet();
  const people = ['watch', 'watch', 'wander', 'bartender'].map((r, i) => {
    const p = new Person(r as 'watch', { ...look, main: i });
    p.seed = seedBase + i;
    p.pos.set(feet().x + i * 3, 0, feet().z - 2);
    return p;
  });
  const crowd = {
    people,
    now: 0,
    add: () => null,
    react() {},
    speak() {},
    setLook(p: InstanceType<typeof Person>, l: typeof look) {
      (p as { look: typeof look }).look = l;
    },
    randomNode: () => new THREE.Vector3(5, 0, 5),
  };
  const dialogue = {
    character: (p: InstanceType<typeof Person>) => ({ id: ['sal', 'vinnie', 'marcus', 'dale'][Math.floor(p.seed) % 4], name: ['Sal', 'Vinnie', 'Marcus', 'Dale'][Math.floor(p.seed) % 4], gender: 'male' }),
    voiceOf: () => 'el_bartender',
    voicesOf: () => ['el_x', 'am_x'],
    angryLines: () => ({ lines: [], voice: 'el_x', alt: 'am_x' }),
  };
  const camera = (m.player as unknown as { camera: THREE.PerspectiveCamera }).camera;
  const fights = new Fights({
    crowd: crowd as never,
    world: { move: (x: number, z: number, dx: number, dz: number) => [x + dx, z + dz], settle: (x: number, z: number) => [x, z], groundAt: () => 0 } as never,
    player: { feet, inXR: false, stunned: false } as never,
    hands: { wrist: () => null } as never,
    camera,
    scene: new THREE.Scene(),
    sound: { listener: null, play() {}, playLocal() {} } as never,
    hud: { toast() {} } as never,
    dialogue: dialogue as never,
    crew: { buddies: [], react() {} },
    react: () => 0,
    haptic() {},
    handsBusy: () => false,
    canvas: fakeEl() as never,
    myName: () => m.name,
  } as never);
  fights.connect(m.session);
  const boxing = new Boxing({
    session: m.session,
    hands: { hands: [], velocity: () => new THREE.Vector3() } as never,
    player: { feet, inXR: false, jolt() {} } as never,
    sound: { play() {}, playLocal() {} } as never,
    hud: { toast() {} } as never,
    camera,
    grip: () => ({ l: 0, r: 0 }),
    haptic() {},
    you: fights.you,
  });
  fights.boxing = boxing;
  boxing.gate = (id) => fights.gate(id);
  boxing.onExchange = (id, name) => fights.pvpExchange(id, name);
  boxing.guardUp = () => fights.guardUp();
  boxing.onImpact = (k) => fights.mode.impact(k);
  m.tick.push((dt) => {
    boxing.update(dt);
    fights.update(dt);
  });
  return { m, fights, boxing, people };
}

type F = Awaited<ReturnType<typeof fighter>>;

const hud = (x: F): HudState => x.fights.mode.hud.last!;
const shown = (x: F) => x.fights.mode.hud.shownBars;
const hpOf = (x: F) => x.fights.you.health.fraction;

describe('health: exact, so an empty bar is a knockout', () => {
  it('a run of hits that sums to the whole bar knocks out on the last one, not a hair before or after', () => {
    // (Floating point: 100 - 0.1 a thousand times is 1.4e-12, not 0: standing with an empty bar.)
    const h = new Health(100);
    for (let i = 0; i < 999; i++) {
      expect(h.take({ zone: 'body', power: 0, amount: 0.1 }).ko).toBe(false);
      expect(h.hp).toBeGreaterThan(0);
    }
    const r = h.take({ zone: 'body', power: 0, amount: 0.1 });
    expect(r.ko).toBe(true);
    expect(h.hp).toBe(0);
    expect(h.fraction).toBe(0);
  });

  it('every change to health is numbered (hits, regen, coming round, resets), so the newest always wins on the wire', () => {
    const h = new Health(100);
    const r0 = h.rev;
    h.take({ zone: 'head', power: 1 });
    expect(h.rev).toBe(r0 + 1);
    h.update(10);
    expect(h.rev).toBeGreaterThan(r0 + 1);
    const r1 = h.rev;
    h.reset();
    expect(h.rev).toBe(r1 + 1);
  });

  it('on the wire, a sliver of health is never rounded down to an empty bar', () => {
    expect(hpWire(0)).toBe(0);
    expect(hpWire(0.00001)).toBeGreaterThan(0);
    expect(hpWire(0.73456)).toBeCloseTo(0.7346, 6);
    expect(hpWire(1)).toBe(1);
  });

  it('a bar eases to its health in at most BAR_EASE (≤ 0.3 s), from any drop or rise', () => {
    expect(BAR_EASE).toBeLessThanOrEqual(0.3);
    for (const [from, to] of [
      [1, 0],
      [0, 1],
      [0.8, 0.79],
      [0.5, 0.2],
    ]) {
      let s = from,
        t = 0;
      while (s !== to && t < 1) {
        s = easeBar(s, to, 1 / 60);
        t += 1 / 60;
      }
      expect(s).toBe(to);
      expect(t).toBeLessThanOrEqual(BAR_EASE + 1e-9);
    }
  });
});

describe('the power bars: a guest fight (the one running it, and a friend watching)', () => {
  // These drive the longer format (best of three) the round machinery still supports; play is one round.
  beforeEach(() => Object.assign(MATCH_RULES, { toWin: 2, maxRounds: 5 }));
  afterEach(() => Object.assign(MATCH_RULES, { toWin: TO_WIN, maxRounds: MAX_ROUNDS }));

  it('jab, crit, uppercut, blocked, slap: each bar is health / max after every hit; K.O. exactly at zero; ROUND 2 refills both exactly when health resets', async () => {
    const { room } = await import('./helpers/sessionnet');
    const r = await room([
      { x: 0, z: 0 },
      { x: 1.5, z: 0 },
    ]);
    const A = await fighter(r.ms[0], 0);
    const B = await fighter(r.ms[1], 0);
    const step = (secs: number, each?: () => void) => {
      for (let t = 0; t < secs - 1e-9; t += 1 / 60) {
        r.step(1);
        each?.();
      }
    };
    const pa = A.people[1];
    pa.pos.set(0, 0, -1);
    const f = A.fights.forceFight(pa)!;
    expect(f).not.toBeNull();
    const npc = f.brawl.health;
    expect(npc.max).toBe(110); // (Vinnie: not 100, the bar is a fraction of their own max)
    step(MT.intro + MT.round + MT.fight + 0.2);
    expect(A.fights.mode.hostedMatch?.live).toBe(true);
    // Every frame on the one running it: the bars' health is the fighters' health (you on the left).
    const exact = () => {
      const h = hud(A);
      expect(h.left.you).toBe(true);
      expect(h.left.hp).toBe(hpOf(A));
      expect(h.right.hp).toBeCloseTo(npc.fraction, 4);
    };
    const settled = () => {
      exact();
      expect(shown(A).hp[0]).toBeCloseTo(hpOf(A), 4);
      expect(shown(A).hp[1]).toBeCloseTo(npc.fraction, 4);
      // The friend watching: the same two numbers (the one running it on the left).
      const hb = hud(B);
      expect(hb.fighter).toBe(false);
      expect(hb.left.name).toBe('P0');
      expect(hb.left.hp).toBeCloseTo(hpOf(A), 3);
      expect(hb.right.hp).toBeCloseTo(npc.fraction, 3);
      expect(shown(B).hp[0]).toBeCloseTo(hpOf(A), 3);
      expect(shown(B).hp[1]).toBeCloseTo(npc.fraction, 3);
    };
    const v = new THREE.Vector3(0, 0, -3);
    const hit = (o: { speed: number; zone?: 'head' | 'body'; dir?: THREE.Vector3; slap?: boolean }) => {
      // (No guard roll, no slip: the damage is exactly the punch's.)
      vi.spyOn(Math, 'random').mockReturnValue(0.99);
      A.fights.hitPerson(pa, 0.6, o.zone ?? 'head', o.dir ?? v, !!o.slap, undefined, { speed: o.speed });
      vi.restoreAllMocks();
    };
    const drop = (fn: () => void) => {
      const before = npc.hp;
      fn();
      return before - npc.hp;
    };
    // A jab (head, not a crit).
    const jab = punchImpact({ speed: 4, spot: 'head', dir: v });
    expect(jab.crit).toBe(false);
    expect(drop(() => hit({ speed: 4 }))).toBeCloseTo(jab.damage, 6);
    step(BAR_EASE + 0.05, exact);
    settled();
    // A crit.
    const crit = punchImpact({ speed: 6.2, spot: 'head', dir: v });
    expect(crit.crit && !crit.uppercut).toBe(true);
    expect(drop(() => hit({ speed: 6.2 }))).toBeCloseTo(crit.damage, 6);
    step(BAR_EASE + 0.05, exact);
    settled();
    // An uppercut: double, in the health and so in the bar.
    const up = new THREE.Vector3(0, 3, -1);
    const upper = punchImpact({ speed: 4, spot: 'head', dir: up });
    expect(upper.uppercut).toBe(true);
    expect(upper.damage).toBeCloseTo(jab.damage * 2, 0);
    expect(drop(() => hit({ speed: 4, dir: up }))).toBeCloseTo(upper.damage, 6);
    step(BAR_EASE + 0.05, exact);
    settled();
    // A slap: the slap's sting (the power scale), not a punch's damage.
    expect(drop(() => hit({ speed: 0, slap: true }))).toBeCloseTo(damage({ zone: 'head', power: 0.6, slap: true }), 6);
    step(BAR_EASE + 0.05, exact);
    settled();
    // Blocked: the friend's punch, their guard roll says the gloves took it; the one running it applies
    // exactly what the friend's machine worked out (not the old power scale).
    const rb = (B.fights as unknown as { remote: Map<string, { puppet: { show(p: string): void } }> }).remote.values().next().value!;
    rb.puppet.show('guard');
    const before = npc.hp;
    vi.spyOn(Math, 'random').mockReturnValue(0);
    B.fights.hitPerson(B.people[1], 0.6, 'head', v, false, undefined, { speed: 6.2 });
    vi.restoreAllMocks();
    // (It arrives over the network between frames: the bars have it from the next frame the one running it draws.)
    step(0.1);
    expect(before - npc.hp).toBeCloseTo(crit.damage * BLOCK_THROUGH, 2);
    step(BAR_EASE, exact);
    settled();
    // Your own bar follows your health through their punches too (blocked or not).
    const you0 = hpOf(A);
    for (let i = 0; i < 300 && hpOf(A) === you0; i++) step(1 / 60, exact);
    expect(hpOf(A)).toBeLessThan(you0);
    step(BAR_EASE + 0.05, exact);
    settled();
    // Down to zero: no K.O. while there's anything left, the K.O. the frame the bar is empty.
    const big = punchImpact({ speed: 6.2, spot: 'head', dir: v }).damage;
    while (npc.hp > big) {
      hit({ speed: 6.2 });
      step(1 / 60, exact);
      expect(A.fights.mode.hostedMatch!.phase).not.toBe('ko');
      expect(hud(A).right.hp).toBeGreaterThan(0);
    }
    hit({ speed: 6.2 });
    expect(npc.hp).toBe(0);
    step(1 / 60);
    expect(A.fights.mode.hostedMatch!.phase).toBe('ko');
    expect(hud(A).right.hp).toBe(0);
    step(BAR_EASE + 0.05);
    expect(shown(A).hp[1]).toBe(0);
    expect(hud(B).right.hp).toBe(0);
    // Between rounds and into ROUND 2: on every frame, the bars are the health; both full the frame health is reset.
    let reset = false;
    for (let i = 0; i < 60 * 20 && !(A.fights.mode.hostedMatch!.round === 2 && A.fights.mode.hostedMatch!.phase === 'round'); i++) {
      step(1 / 60, exact);
      if (A.fights.mode.hostedMatch!.round === 2) reset = true;
    }
    expect(reset).toBe(true);
    expect(hpOf(A)).toBe(1);
    expect(npc.fraction).toBe(1);
    expect(hud(A).left.hp).toBe(1);
    expect(hud(A).right.hp).toBe(1);
    step(BAR_EASE + 0.05, exact);
    settled();
    expect(shown(A).hp).toEqual([1, 1]);
  }, 60_000);
});

describe('the power bars: two players boxing, a third watching (three machines)', () => {
  // These drive the longer format (best of three) the round machinery still supports; play is one round.
  beforeEach(() => Object.assign(MATCH_RULES, { toWin: 2, maxRounds: 5 }));
  afterEach(() => Object.assign(MATCH_RULES, { toWin: TO_WIN, maxRounds: MAX_ROUNDS }));

  it('identical numbers everywhere after every hit, each fighter on their own left; K.O. at zero; ROUND 2 refills both', async () => {
    const { room } = await import('./helpers/sessionnet');
    const r = await room([
      { x: 0, z: 0 },
      { x: 0, z: -1 },
      { x: 2.5, z: 0 },
    ]);
    const [A, B, C] = [await fighter(r.ms[0]), await fighter(r.ms[1]), await fighter(r.ms[2])];
    const step = (secs: number, each?: () => void) => {
      for (let t = 0; t < secs - 1e-9; t += 1 / 60) {
        r.step(1);
        each?.();
      }
    };
    const friend = (x: F, id: string) => x.m.session.friendList().find((f) => f.id === id)!;
    type Land = (f: unknown, zone: 'head' | 'body', power: number, dir: THREE.Vector3, blocked: boolean, side: null, slap?: boolean, cheek?: 0 | 1, speed?: number) => void;
    const land = (x: F, to: string, o: { speed?: number; zone?: 'head' | 'body'; dir?: THREE.Vector3; blocked?: boolean; slap?: boolean; power?: number }) =>
      (x.boxing as unknown as { land: Land }).land(friend(x, to), o.zone ?? 'head', o.power ?? 0.6, o.dir ?? new THREE.Vector3(0, 0, -1), !!o.blocked, null, !!o.slap, undefined, o.speed);
    // The first punch starts the match (p0, the lower id, runs it).
    land(A, 'p1', { speed: 4 });
    step(0.3);
    expect(A.fights.mode.hostedMatch).not.toBeNull();
    step(MT.intro + MT.round + MT.fight + 0.3);
    expect(A.fights.mode.hostedMatch?.live).toBe(true);
    const same = () => {
      const a = hpOf(A),
        b = hpOf(B);
      // p0's machine: p0 (you) on the left.
      expect(hud(A)).toMatchObject({ fighter: true, left: { you: true, name: 'YOU' }, right: { name: 'P1' } });
      expect(hud(A).left.hp).toBeCloseTo(a, 3);
      expect(hud(A).right.hp).toBeCloseTo(b, 3);
      // p1's machine: p1 (you) on the left.
      expect(hud(B)).toMatchObject({ fighter: true, left: { you: true, name: 'YOU' }, right: { name: 'P0' } });
      expect(hud(B).left.hp).toBeCloseTo(b, 3);
      expect(hud(B).right.hp).toBeCloseTo(a, 3);
      // Watching: p0 on the left, p1 on the right.
      expect(hud(C)).toMatchObject({ fighter: false, left: { name: 'P0', you: false }, right: { name: 'P1', you: false } });
      expect(hud(C).left.hp).toBeCloseTo(a, 3);
      expect(hud(C).right.hp).toBeCloseTo(b, 3);
      // What's drawn (after the ease) is the same everywhere.
      for (const [x, l, rr] of [
        [A, a, b],
        [B, b, a],
        [C, a, b],
      ] as const) {
        expect(shown(x).hp[0]).toBeCloseTo(l, 3);
        expect(shown(x).hp[1]).toBeCloseTo(rr, 3);
      }
    };
    step(BAR_EASE + 0.1);
    same();
    // p0 throws at p1: jab, crit, uppercut, blocked, slap. p1's health takes exactly the punch.
    const v = new THREE.Vector3(0, 0, -1);
    const up = new THREE.Vector3(0, 0.9, -0.3).normalize();
    const seq: { name: string; o: Parameters<typeof land>[2]; dmg: number }[] = [
      { name: 'jab', o: { speed: 4 }, dmg: punchImpact({ speed: 4, spot: 'head', dir: v }).damage },
      { name: 'crit', o: { speed: 6.2 }, dmg: punchImpact({ speed: 6.2, spot: 'head', dir: v }).damage },
      { name: 'uppercut', o: { speed: 4, dir: up }, dmg: punchImpact({ speed: 4, spot: 'head', dir: { x: 0, y: 0.95, z: -0.32 } }).damage },
      { name: 'blocked', o: { speed: 6.2, blocked: true }, dmg: punchImpact({ speed: 6.2, spot: 'guard', dir: v }).damage },
      { name: 'slap', o: { slap: true, power: 0.6 }, dmg: damage({ zone: 'head', power: 0.6, slap: true }) },
      // (A screen jab: no fist speed on the wire, worked out from its power.)
      { name: 'screen jab', o: { power: 0.6 }, dmg: punchImpact({ speed: speedOf(0.6), spot: 'head', dir: v }).damage },
    ];
    expect(seq[2].dmg).toBeCloseTo(seq[0].dmg * 2, 0);
    for (const h of seq) {
      const before = B.fights.you.health.hp;
      land(A, 'p1', h.o);
      step(BAR_EASE + 0.1);
      expect(before - B.fights.you.health.hp, h.name).toBeCloseTo(h.dmg, 6);
      same();
    }
    // And the other way: p1 hits p0.
    land(B, 'p0', { speed: 6.2 });
    step(BAR_EASE + 0.1);
    same();
    // Nobody's health creeps back between hits in a match (and if it did, everyone would see it).
    step(9);
    same();
    // A lost `ouch` (the hit's report): p1's published health brings everyone up to date anyway.
    const drop = r.ms[1].session.emit.bind(r.ms[1].session);
    r.ms[1].session.emit = (k: string, d?: unknown) => (k === 'ouch' ? undefined : drop(k, d));
    land(A, 'p1', { speed: 4, zone: 'body' });
    r.ms[1].session.emit = drop;
    step(0.6);
    same();
    // Down to zero: no K.O. anywhere while p1 has anything left; on p0's machine the K.O. comes the frame p1's bar is empty.
    let koFrame = -1,
      emptyFrame = -1,
      frame = 0;
    const watch = () => {
      frame++;
      const ph = A.fights.mode.hostedMatch!.phase;
      if (ph === 'ko' && koFrame < 0) koFrame = frame;
      if (hud(A).right.hp === 0 && emptyFrame < 0) emptyFrame = frame;
      if (B.fights.you.health.hp > 0) {
        expect(ph).not.toBe('ko');
        expect(hud(A).right.hp).toBeGreaterThan(0);
        expect(hud(C).right.hp).toBeGreaterThan(0);
      }
    };
    for (let i = 0; i < 40 && !B.fights.you.out; i++) {
      land(A, 'p1', { speed: 6.2 });
      step(0.2, watch);
    }
    expect(B.fights.you.out).toBe(true);
    expect(B.fights.you.health.hp).toBe(0);
    step(0.3, watch);
    expect(koFrame).toBeGreaterThan(0);
    expect(koFrame).toBe(emptyFrame);
    for (const x of [A, B, C]) expect(MATCH_PHASES[x.fights.mode.mine?.() ? x.fights.mode.mine()!.ph : x.fights.mode.debug().views[0].ph]).toBe('ko');
    same();
    // Between rounds and into ROUND 2: p1 comes round, then both full exactly when health resets, everywhere.
    for (let i = 0; i < 60 * 25 && !(A.fights.mode.hostedMatch!.round === 2 && A.fights.mode.hostedMatch!.phase === 'fight'); i++) {
      r.step(1);
      // p0's own bar is p0's health on every frame.
      expect(hud(A).left.hp).toBe(hpOf(A));
      expect(hud(B).left.hp).toBe(hpOf(B));
    }
    expect(A.fights.mode.hostedMatch!.round).toBe(2);
    step(BAR_EASE + 0.1);
    expect(hpOf(A)).toBe(1);
    expect(hpOf(B)).toBe(1);
    same();
    for (const x of [A, B, C]) expect(shown(x).hp).toEqual([1, 1]);
  }, 90_000);
});
