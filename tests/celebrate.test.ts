import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  arcadeFacts,
  blackjackFacts,
  bowlFacts,
  Celebrations,
  classifyWin,
  crapsFacts,
  MAX_FX_SECONDS,
  piggyFacts,
  piggyJackpotFacts,
  pokerFacts,
  readCelebrateWire,
  rouletteFacts,
  slotFacts,
  type CelebrateDeps,
  type CelebrateRequest,
  type Tier,
} from '../src/client/celebrate';
import { Bankroll } from '../src/rules/bankroll';
import { CrapsGame } from '../src/rules/craps';

const newCraps = () => new CrapsGame(new Bankroll({ balance: 10000 }));

const make = (over: Partial<CelebrateDeps> = {}, quality: CelebrateDeps['quality']['name'] = 'desktop') => {
  const scene = new THREE.Scene();
  const played: string[] = [];
  const sent: unknown[] = [];
  const buzzes: number[] = [];
  const cheers: number[] = [];
  const fx = new Celebrations({
    scene,
    quality: { name: quality },
    sound: { play: (n) => void played.push(n) },
    haptic: (_s, st) => void buzzes.push(st),
    crowdReact: (_a, r) => void cheers.push(r),
    broadcast: (e) => void sent.push(e),
    ...over,
  });
  const calls: CelebrateRequest[] = [];
  fx.onCelebrate = (r) => calls.push(r);
  const run = (sec: number) => {
    for (let t = 0; t < sec; t += 1 / 60) fx.update(1 / 60);
  };
  return { scene, fx, played, sent, buzzes, cheers, calls, run };
};
const at = () => new THREE.Vector3(0, 0.8, 0);

describe('win tiers', () => {
  it('small from even money, medium from 5x or $200, big from 20x or $1,000', () => {
    const t = (staked: number, returned: number) => classifyWin({ game: 'roulette', staked, returned });
    expect(t(10, 0)).toBe('none');
    expect(t(10, 10)).toBe('none'); // your money back
    expect(t(20, 25)).toBe('none'); // under even money (red and a dozen)
    expect(t(10, 20)).toBe('small'); // even money
    expect(t(10, 30)).toBe('small'); // a column, 2 to 1
    expect(t(10, 60)).toBe('medium'); // six line, 5 to 1
    expect(t(100, 300)).toBe('medium'); // $200 profit
    expect(t(10, 190)).toBe('medium'); // split, 17 to 1
    expect(t(10, 220)).toBe('big'); // 21x
    expect(t(1000, 2000)).toBe('big'); // $1,000 profit at even money
  });

  it('blackjack: a win is small, a natural is big, a push nothing', () => {
    expect(classifyWin(blackjackFacts(50, 100, false))).toBe('small');
    expect(classifyWin(blackjackFacts(50, 125, true))).toBe('big');
    expect(classifyWin(blackjackFacts(50, 50, false))).toBe('none');
    expect(classifyWin(blackjackFacts(50, 0, false))).toBe('none');
    // A natural on one hand of a split that lost overall: nothing to celebrate.
    expect(classifyWin(blackjackFacts(100, 75, true))).toBe('none');
    expect(classifyWin(blackjackFacts(200, 400, false))).toBe('medium'); // $200
  });

  it('roulette: a straight-up hit is big, even on a small chip', () => {
    const f = rouletteFacts(5, 180, new Map([['straight:17', 5]]), '17');
    expect(f.straightUp).toBe(true);
    expect(classifyWin(f)).toBe('big');
    const g = rouletteFacts(10, 20, new Map([['red', 10]]), '17');
    expect(g.straightUp).toBe(false);
    expect(classifyWin(g)).toBe('small');
    // On the number but it lost? (another number came in)
    expect(classifyWin(rouletteFacts(5, 0, new Map([['straight:17', 5]]), '18'))).toBe('none');
  });

  it('craps: a point made is medium, the hard way big, a come-out natural small', () => {
    const game = newCraps();
    game.placeBet('pass', 10);
    const co = game.resolve([3, 3]); // point 6
    expect(classifyWin(crapsFacts(co))).toBe('none');
    const made = game.resolve([3, 3]); // the hard way
    const f = crapsFacts(made);
    expect(f.pointMade && f.hardPoint).toBe(true);
    expect(classifyWin(f)).toBe('big');
    const g2 = newCraps();
    g2.placeBet('pass', 10);
    g2.resolve([4, 4]);
    const easy = crapsFacts(g2.resolve([5, 3]));
    expect(easy.pointMade && !easy.hardPoint).toBe(true);
    expect(classifyWin(easy)).toBe('medium');
    const g3 = newCraps();
    g3.placeBet('pass', 10);
    expect(classifyWin(crapsFacts(g3.resolve([5, 2])))).toBe('small');
    // The point made with nothing of yours on it: nothing.
    const g4 = newCraps();
    g4.resolve([2, 2]);
    const r = g4.resolve([1, 3]);
    expect(r.pointMade).toBe(true);
    expect(classifyWin(crapsFacts(r))).toBe('none');
  });

  it('poker: the pot against what you put in', () => {
    expect(classifyWin(pokerFacts(40, 80))).toBe('small');
    expect(classifyWin(pokerFacts(40, 60))).toBe('none'); // a split pot, a little up
    expect(classifyWin(pokerFacts(40, 300))).toBe('medium');
    expect(classifyWin(pokerFacts(100, 2500))).toBe('big');
  });

  it('slots: free spins count against the bet; the Pig jackpot is its own tier', () => {
    expect(classifyWin(slotFacts(2, 2, 2))).toBe('none');
    expect(classifyWin(slotFacts(2, 4, 2))).toBe('small');
    expect(classifyWin(slotFacts(0, 3, 2))).toBe('small'); // a free spin paying 1.5x
    expect(classifyWin(slotFacts(2, 14, 2))).toBe('medium');
    expect(classifyWin(slotFacts(2, 60, 2))).toBe('big');
    expect(classifyWin(piggyFacts(1, 25, 1))).toBe('big');
    expect(classifyWin(piggyJackpotFacts(10, 1))).toBe('jackpot'); // even a Mini
    expect(classifyWin(piggyJackpotFacts(0, 1))).toBe('none');
  });

  it('bowling and the arcade', () => {
    expect(classifyWin(bowlFacts('open'))).toBe('none');
    expect(classifyWin(bowlFacts('spare'))).toBe('small');
    expect(classifyWin(bowlFacts('strike'))).toBe('medium');
    expect(classifyWin(bowlFacts('double'))).toBe('medium');
    expect(classifyWin(bowlFacts('turkey'))).toBe('big');
    expect(classifyWin(arcadeFacts())).toBe('medium');
  });

  it('ignores junk numbers', () => {
    expect(classifyWin({ game: 'roulette', staked: NaN, returned: Infinity })).toBe('none');
    expect(classifyWin({ game: 'slots', staked: -5, returned: -1 })).toBe('none');
  });
});

describe('each game reports a win once, at its tier', () => {
  const cases: [string, Parameters<Celebrations['report']>[0], Tier][] = [
    ['roulette even money', rouletteFacts(10, 20, new Map([['red', 10]]), '1'), 'small'],
    ['roulette straight up', rouletteFacts(10, 360, new Map([['straight:1', 10]]), '1'), 'big'],
    ['blackjack natural', blackjackFacts(50, 125, true), 'big'],
    ['blackjack win', blackjackFacts(50, 100, false), 'small'],
    ['poker pot', pokerFacts(50, 400), 'medium'],
    ['slots big', slotFacts(1, 30, 1), 'big'],
    ['piggy medium', piggyFacts(2, 14, 2), 'medium'],
    ['piggy jackpot', piggyJackpotFacts(250, 1), 'jackpot'],
    ['bowling strike', bowlFacts('strike'), 'medium'],
  ];
  for (const [name, facts, tier] of cases) {
    it(name, () => {
      const h = make();
      expect(h.fx.report(facts, at())).toBe(tier);
      expect(h.calls).toHaveLength(1);
      expect(h.calls[0].tier).toBe(tier);
      expect(h.calls[0].game).toBe(facts.game);
      expect(h.fx.count[tier]).toBe(1);
      // Sent once to your friends, with where it was.
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0]).toMatchObject({ g: facts.game, t: tier, p: [0, 0.8, 0] });
      h.run(MAX_FX_SECONDS + 0.5);
      expect(h.calls).toHaveLength(1);
    });
  }

  it('a loss celebrates nothing and sends nothing', () => {
    const h = make();
    expect(h.fx.report(rouletteFacts(10, 0, new Map(), '0'), at())).toBe('none');
    expect(h.calls).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
    expect(h.played).toHaveLength(0);
  });

  it('bigger tiers bring more: crowd from medium, fanfare, haptics and crew from big', () => {
    const crew = vi.fn();
    const h = make({ crewReact: crew });
    h.fx.report(rouletteFacts(10, 20, new Map(), '1'), at());
    h.run(1);
    expect(h.played).toContain('winSmall');
    expect(h.played).not.toContain('crowdCheer');
    expect(h.cheers).toHaveLength(0);
    h.played.length = 0;
    h.fx.report(pokerFacts(50, 400), at());
    h.run(1);
    expect(h.played).toContain('winBig');
    expect(h.played).toContain('crowdCheer');
    expect(h.cheers).toHaveLength(1);
    expect(crew).not.toHaveBeenCalled();
    h.played.length = 0;
    h.buzzes.length = 0;
    h.fx.report(blackjackFacts(50, 125, true), at());
    h.run(2);
    expect(h.played).toContain('fanfare');
    expect(h.played).toContain('applause');
    expect(Math.max(...h.buzzes)).toBeGreaterThan(0.8);
    expect(crew).toHaveBeenCalledTimes(1);
  });

  it("a slot that plays its own jingle doesn't get a second one", () => {
    const h = make();
    h.fx.report(slotFacts(1, 30, 1), at(), { ownJingle: true });
    h.run(2);
    expect(h.played).not.toContain('fanfare');
    expect(h.played).not.toContain('jackpot');
    expect(h.played).toContain('crowdCheer');
  });

  it("a friend's celebration plays near you, without haptics or sending it on", () => {
    const h = make({ head: () => new THREE.Vector3(2, 1.6, 0) });
    expect(h.fx.fromFriend('Sam', { g: 'craps', t: 'big', a: 1200, p: [0, 0.72, 0] })).toBe(true);
    expect(h.calls[0]).toMatchObject({ tier: 'big', friend: 'Sam' });
    expect(h.sent).toHaveLength(0);
    h.run(2);
    expect(h.buzzes).toHaveLength(0);
    // Too far away (another floor of the resort): ignored.
    expect(h.fx.fromFriend('Sam', { g: 'craps', t: 'big', a: 1200, p: [300, 0.72, 0] })).toBe(false);
  });

  it('checks what comes off the wire', () => {
    expect(readCelebrateWire({ g: 'craps', t: 'big', a: 5, p: [1, 2, 3] })).toEqual({ g: 'craps', t: 'big', a: 5, p: [1, 2, 3] });
    expect(readCelebrateWire({ g: 'craps', t: 'none', a: 5, p: [1, 2, 3] })).toBeNull();
    expect(readCelebrateWire({ g: 'darts', t: 'big', a: 5, p: [1, 2, 3] })).toBeNull();
    expect(readCelebrateWire({ g: 'craps', t: 'huge', a: 5, p: [1, 2, 3] })).toBeNull();
    expect(readCelebrateWire({ g: 'craps', t: 'big', a: 5, p: [1, 2] })).toBeNull();
    expect(readCelebrateWire({ g: 'craps', t: 'big', a: 5, p: [1, NaN, 3] })).toBeNull();
    expect(readCelebrateWire({ g: 'craps', t: 'big', a: 'lots', p: [1, 2, 3] })?.a).toBe(0);
  });
});

describe('effects: pooled, short, no leaks', () => {
  it('everything is gone within 4 s, and repeated celebrations make nothing new', () => {
    const light = new THREE.PointLight(0xffffff, 16);
    light.position.set(0, 4, 0);
    const h = make({ lights: () => [light] });
    h.scene.add(light);
    const before = h.fx.stats();
    const sceneCount = () => {
      let n = 0;
      h.scene.traverse(() => n++);
      return n;
    };
    const objs = sceneCount();
    const tiers: Tier[] = ['small', 'medium', 'big', 'jackpot'];
    for (let round = 0; round < 40; round++) {
      h.fx.celebrate({ tier: tiers[round % 4], game: 'roulette', at: at(), amount: 100 + round });
      h.run(0.3);
      const s = h.fx.stats();
      expect(s.particles).toBeLessThanOrEqual(s.caps.coins + s.caps.confetti + s.caps.sparks);
      expect(s.labels).toBeLessThanOrEqual(3);
    }
    expect(light.intensity).toBeGreaterThan(16); // swelling
    h.run(MAX_FX_SECONDS + 0.2);
    const after = h.fx.stats();
    expect(after.particles).toBe(0);
    expect(after.labels).toBe(0);
    expect(after.glows).toBe(0);
    expect(after.pulses).toBe(0);
    expect(after.pending).toBe(0);
    expect(after.objects).toBe(before.objects);
    expect(after.geometries).toBe(before.geometries);
    expect(after.materials).toBe(before.materials);
    expect(sceneCount()).toBe(objs);
    expect(light.intensity).toBe(16);
  });

  it('a single big celebration is over in 4 s', () => {
    const h = make();
    h.fx.celebrate({ tier: 'jackpot', game: 'piggy', at: at(), amount: 2500 });
    h.run(1);
    expect(h.fx.stats().particles).toBeGreaterThan(0);
    h.run(MAX_FX_SECONDS - 1 + 0.05);
    const s = h.fx.stats();
    expect(s.particles + s.labels + s.glows + s.pending).toBe(0);
  });

  it('keeps particles out of your face', () => {
    // Your head right over the table: the burst never comes within 0.4 m of it.
    const head = new THREE.Vector3(0, 1.4, 0);
    const h = make({ head: () => head });
    h.fx.celebrate({ tier: 'big', game: 'craps', at: at(), amount: 1500 });
    const pools = (h.fx as unknown as { coins: { mesh: THREE.InstancedMesh }; confetti: { mesh: THREE.InstancedMesh }; sparks: { mesh: THREE.InstancedMesh } });
    const m = new THREE.Matrix4(),
      p = new THREE.Vector3();
    for (let f = 0; f < 120; f++) {
      h.fx.update(1 / 60);
      for (const pool of [pools.coins, pools.confetti, pools.sparks]) {
        for (let i = 0; i < pool.mesh.count; i++) {
          pool.mesh.getMatrixAt(i, m);
          const s = new THREE.Vector3().setFromMatrixScale(m);
          if (s.x === 0) continue;
          expect(p.setFromMatrixPosition(m).distanceTo(head)).toBeGreaterThanOrEqual(0.4);
        }
      }
    }
  });

  it('fewer particles on lighter quality tiers', () => {
    const desk = make({}, 'desktop').fx.stats().caps;
    const mob = make({}, 'mobile').fx.stats().caps;
    expect(mob.coins).toBeLessThan(desk.coins * 0.5);
    expect(mob.confetti).toBeLessThan(desk.confetti * 0.5);
  });

  it('dispose leaves the scene as it was', () => {
    const h = make();
    h.fx.celebrate({ tier: 'jackpot', game: 'piggy', at: at(), amount: 10 });
    h.run(0.5);
    h.fx.dispose();
    expect(h.scene.children).toHaveLength(0);
  });
});
