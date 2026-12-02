import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { room } from './helpers/sessionnet';
import { tickWorld, worldMachine, type WorldMachine } from './helpers/worldnet';
import { DRINKS, BAR_MENU, BARS, POOL_MENU, WATER } from '../src/client/bar';
import { AFTER_SICK, BREATHER_S, Buzz, DRUNK_FX_MODES, DRUNK_RUN, DRUNK_WALK, ELIMINATE_PER_S, FULL_DRUNK, meterGlasses, nextDrunkFx, paceFor, pacedSpeed, RUN_SPEED, SOBER_PACE, STAGE_AT, stumbleStep, STALE_MS, stageOf, viewFx, WALK_SPEED, type BuzzEvent } from '../src/client/buzz';
import { AT_LIPS, drinkingRate, lipsAt, SHOT_RATE, swallow, tiltToDrink, TILT_EMPTY, TILT_FULL } from '../src/client/sipping';
import { Drunk } from '../src/client/drunk';
import { CREW_DRUNK, GUEST_DRUNK } from '../src/client/drunklines';
import { GUESTS } from '../src/client/cast';

/**
 * Drinking the drinks: held to your mouth and tipped you drink (the level goes
 * down, nothing splashes your face), anywhere else it pours; what's in each
 * drink; the buzz rising and wearing off; the stages (a haze, a good buzz with
 * more stamina, really drunk, sick and a breather); water and food helping; the
 * comfort setting; never any camera motion in VR; and friends seeing it.
 */

beforeAll(() => installFakeDom());

const deg = (d: number) => (d * Math.PI) / 180;
/** A glass's axis tipped `a` from upright, toward you (the glass leans back toward -z: you face -z). */
const tipped = (a: number) => new THREE.Vector3(0, Math.cos(a), Math.sin(a));

/** Runs a buzz for `s` seconds in steps, collecting its events. */
function run(b: Buzz, s: number, o: { sitting?: boolean } = {}, step = 0.5): BuzzEvent[] {
  const ev: BuzzEvent[] = [];
  for (let t = 0; t < s; t += step) ev.push(...b.update(step, o));
  return ev;
}

describe('drinking from a glass at your mouth (sipping.ts)', () => {
  const head = new THREE.Vector3(0, 1.65, 0);
  const lips = lipsAt(head, new THREE.Quaternion());

  it('your lips are a little below and in front of your eyes, wherever you look', () => {
    expect(lips.y).toBeLessThan(head.y - 0.05);
    expect(lips.z).toBeLessThan(head.z - 0.03);
    // Looking down doesn't bring your mouth up to your eyes or ahead of you much.
    const down = lipsAt(head, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.8, 0, 0)));
    expect(down.distanceTo(lips)).toBeLessThan(0.01);
  });

  it('at the lips and tipped past ~35° it drinks; upright, or away from your mouth, it does not', () => {
    expect(drinkingRate(lips, tipped(deg(45)), 1, lips)).toBeGreaterThan(0);
    expect(drinkingRate(lips, tipped(deg(20)), 1, lips)).toBe(0);
    expect(drinkingRate(lips, tipped(0), 1, lips)).toBe(0);
    // A hand's width off your mouth (at your chest, out in front): pouring, not drinking.
    expect(drinkingRate(lips.clone().add(new THREE.Vector3(0, -0.25, 0)), tipped(deg(60)), 1, lips)).toBe(0);
    expect(drinkingRate(lips.clone().add(new THREE.Vector3(0, 0, -0.4)), tipped(deg(100)), 1, lips)).toBe(0);
    expect(drinkingRate(lips.clone().add(new THREE.Vector3(0.05, 0, -AT_LIPS * 0.6)), tipped(deg(50)), 1, lips)).toBeGreaterThan(0);
  });

  it('the emptier the glass, the further you tip it; tipped well back it is a gulp; a shot goes in one', () => {
    expect(tiltToDrink(1)).toBeCloseTo(TILT_FULL);
    expect(tiltToDrink(0)).toBeCloseTo(TILT_EMPTY);
    expect(drinkingRate(lips, tipped(deg(45)), 0.2, lips)).toBe(0);
    expect(drinkingRate(lips, tipped(deg(85)), 0.2, lips)).toBeGreaterThan(0);
    expect(drinkingRate(lips, tipped(deg(80)), 1, lips)).toBeGreaterThan(drinkingRate(lips, tipped(deg(40)), 1, lips));
    expect(drinkingRate(lips, tipped(deg(60)), 1, lips, { shot: true })).toBe(SHOT_RATE);
  });

  it('an empty glass stays empty', () => {
    expect(drinkingRate(lips, tipped(deg(120)), 0, lips)).toBe(0);
    expect(swallow(0.05, 0.2, 1)).toBeCloseTo(0.05);
    expect(swallow(0, 0.2, 1)).toBe(0);
  });
});

describe('what is in each drink', () => {
  it('every cocktail, beer, shot and champagne is about a standard drink; mocktails, sodas and water have none', () => {
    for (const d of DRINKS) {
      if (['Mocktails', 'Food court'].includes(d.section)) expect(d.alcohol, d.name).toBe(0);
      else {
        expect(d.alcohol, d.name).toBeGreaterThanOrEqual(1);
        expect(d.alcohol, d.name).toBeLessThanOrEqual(1.5);
      }
    }
    expect(DRINKS.find((d) => d.section === 'Champagne')!.alcohol).toBe(1);
    expect(DRINKS.filter((d) => d.section === 'Shots').every((d) => d.alcohol === 1)).toBe(true);
  });

  it('water is free at both bars (last on each menu, last of all drinks: indices go to friends)', () => {
    expect(WATER.water).toBe(true);
    expect(WATER.price).toBe(0);
    expect(DRINKS.at(-1)).toBe(WATER);
    expect(BAR_MENU).not.toContain(WATER);
    expect(BARS.lago.menu.at(-1)).toBe(WATER);
    expect(POOL_MENU.at(-1)).toBe(WATER);
  });
});

describe('the buzz (buzz.ts)', () => {
  it('soaks in over a minute or two, then wears off about a drink every nine minutes', () => {
    const b = new Buzz();
    b.drink(1);
    expect(b.level).toBe(0);
    run(b, 30);
    expect(b.level).toBeGreaterThan(0.3);
    expect(b.level).toBeLessThan(0.7);
    run(b, 90);
    expect(b.level).toBeGreaterThan(0.6);
    expect(b.stage).toBe(1);
    run(b, 180);
    run(b, 600);
    expect(b.level).toBe(0);
    expect(b.stage).toBe(0);
    expect(b.tonight).toBeCloseTo(1);
  });

  it('wears off about a drink every nine minutes', () => {
    const b = new Buzz();
    b.drink(3);
    run(b, 600);
    const at = b.level;
    run(b, 540);
    expect(at - b.level).toBeCloseTo(540 * ELIMINATE_PER_S, 1);
    expect(at - b.level).toBeCloseTo(1, 1);
  });

  it('partial sips add up', () => {
    const b = new Buzz();
    for (let i = 0; i < 10; i++) b.drink(0.1);
    run(b, 400, {}, 1);
    const one = new Buzz();
    one.drink(1);
    run(one, 400, {}, 1);
    expect(b.level).toBeCloseTo(one.level, 3);
  });

  it('stages: one drink a slight haze, two or three a good buzz, four or five drunk', () => {
    expect([0.2, 0.8, 1.8, 2.7, 3.5, 4.5].map(stageOf)).toEqual([0, 1, 2, 2, 3, 3]);
    const at = (n: number) => {
      const b = new Buzz();
      b.drink(n);
      run(b, 150);
      return b;
    };
    expect(at(1).stage).toBe(1);
    expect(at(2).stage).toBe(2);
    expect(at(3).stage).toBe(2);
    expect(at(4).stage).toBe(3);
    expect(at(5).stage).toBe(3);
    expect(at(5).phase).toBe('ok');
  });

  it('past five you are sick, then a breather at a walk, and the level comes down to three or four', () => {
    const b = new Buzz();
    b.drink(6.2);
    const ev: BuzzEvent[] = [];
    for (let i = 0; i < 1000 && b.phase !== 'breather'; i++) ev.push(...b.update(0.5));
    expect(ev.some((e) => e.k === 'sick')).toBe(true);
    expect(ev.some((e) => e.k === 'breather')).toBe(true);
    expect(b.phase).toBe('breather');
    expect(b.level).toBeLessThanOrEqual(AFTER_SICK);
    expect(b.level).toBeGreaterThan(3);
    expect(b.stomach).toBe(0);
    // The breather: the fully drunk pace (10% slower, stumbling).
    expect(pacedSpeed(RUN_SPEED, paceFor(b.level, b.phase))).toBeCloseTo(RUN_SPEED * DRUNK_RUN, 6);
    expect(paceFor(b.level, b.phase).stumble).toBe(1);
    const left = b.phaseLeft;
    const ev2 = run(b, left + 1);
    expect(ev2.some((e) => e.k === 'recovered')).toBe(true);
    expect(b.phase).toBe('ok');
    expect(pacedSpeed(RUN_SPEED, paceFor(b.level, b.phase))).toBeGreaterThan(RUN_SPEED * DRUNK_RUN);
  });

  it('a breather goes faster sitting down, or drinking water', () => {
    const sick = () => {
      const b = new Buzz();
      b.drink(6.5);
      while (b.phase !== 'breather') b.update(0.5);
      return b;
    };
    const stand = sick();
    const st0 = stand.phaseLeft;
    expect(st0).toBeCloseTo(BREATHER_S, 0);
    run(stand, 10);
    const sit = sick();
    run(sit, 10, { sitting: true });
    expect(sit.phaseLeft).toBeLessThan(stand.phaseLeft - 10);
    const water = sick();
    water.drink(0, 1);
    expect(water.phaseLeft).toBeLessThan(st0 - 10);
  });

  it('water and food help it wear off a little faster', () => {
    const plain = new Buzz();
    const wet = new Buzz();
    const fed = new Buzz();
    for (const b of [plain, wet, fed]) b.drink(3);
    run(plain, 120);
    run(wet, 120);
    run(fed, 120);
    wet.drink(0, 1);
    fed.ate();
    run(plain, 150);
    run(wet, 150);
    run(fed, 150);
    expect(wet.level).toBeLessThan(plain.level - 0.05);
    expect(fed.level).toBeLessThan(plain.level - 0.02);
  });

  it('kept across a reload, wearing off by the clock; hours later it is a new night', () => {
    const b = new Buzz();
    b.drink(3);
    run(b, 300);
    const saved = b.save(1_000_000);
    const back = new Buzz();
    back.restore(saved, 1_000_000 + 1000);
    expect(back.level).toBeCloseTo(b.level, 1);
    const later = new Buzz();
    later.restore(saved, 1_000_000 + 540_000);
    expect(later.level).toBeCloseTo(b.level - 1, 0);
    const nextNight = new Buzz();
    nextNight.restore(saved, 1_000_000 + STALE_MS + 1);
    expect(nextNight.level).toBe(0);
    const junk = new Buzz();
    junk.restore({ l: 'x' as never, at: 'y' as never });
    expect(junk.level).toBe(0);
  });

  it('legs: sober exactly as ever (no limit); a little slower with every drink, never faster; fully drunk only 10% slower, but stumbling', () => {
    // Sober: the very same speeds, any of them (a walk, a run, a sprint), no cap.
    expect(paceFor(0)).toEqual(SOBER_PACE);
    for (const v of [0, 0.5, WALK_SPEED, 2.2, RUN_SPEED, RUN_SPEED * 1.25, 50]) expect(pacedSpeed(v, paceFor(0))).toBe(v);
    // Never faster, and slower as the level goes up (walk and run alike).
    let lastW = Infinity,
      lastR = Infinity;
    for (let l = 0; l <= 6; l += 0.25) {
      const p = paceFor(l);
      const w = pacedSpeed(WALK_SPEED, p),
        r = pacedSpeed(RUN_SPEED, p);
      expect(w).toBeLessThanOrEqual(WALK_SPEED);
      expect(r).toBeLessThanOrEqual(RUN_SPEED);
      expect(w).toBeLessThanOrEqual(lastW + 1e-9);
      expect(r).toBeLessThanOrEqual(lastR + 1e-9);
      expect(r).toBeGreaterThanOrEqual(w);
      lastW = w;
      lastR = r;
    }
    // Never more than 10% slower; fully drunk: exactly 10% off the walk and the run, and full stumbling.
    for (let l = 0; l <= 8; l += 0.5) expect(pacedSpeed(RUN_SPEED, paceFor(l))).toBeGreaterThanOrEqual(RUN_SPEED * 0.9 - 1e-9);
    expect(paceFor(0).stumble ?? 0).toBe(0);
    expect(paceFor(STAGE_AT.drunk).stumble).toBeGreaterThan(0.3);
    for (const l of [FULL_DRUNK, 5, 8]) {
      expect(pacedSpeed(RUN_SPEED, paceFor(l))).toBeCloseTo(RUN_SPEED * DRUNK_RUN, 6);
      expect(pacedSpeed(WALK_SPEED, paceFor(l))).toBeCloseTo(WALK_SPEED * DRUNK_WALK, 6);
      expect(paceFor(l).stumble).toBe(1);
    }
    // The stumble: sober a straight line; drunk a weave with lurches, about the same speed on average.
    expect(stumbleStep(0, 3)).toEqual({ turn: 0, surge: 1 });
    let maxTurn = 0,
      surge = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const st = stumbleStep(1, i * 0.01);
      maxTurn = Math.max(maxTurn, Math.abs(st.turn));
      surge += st.surge / N;
      expect(st.surge).toBeGreaterThan(0.7);
    }
    expect(maxTurn).toBeGreaterThan(0.4);
    expect(maxTurn).toBeLessThan(0.75);
    expect(surge).toBeGreaterThan(0.93);
    expect(surge).toBeLessThan(1.05);
    // Speeds between a walk and a run stay in order (a half-pushed stick never outruns a full one).
    const p = paceFor(4);
    let prev = -1;
    for (let v = 0; v <= RUN_SPEED * 1.25; v += 0.05) {
      const s = pacedSpeed(v, p);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    // Being sick and the breather after: the fully drunk pace, whatever the level.
    expect(paceFor(1, 'breather')).toEqual(paceFor(FULL_DRUNK));
    expect(paceFor(1, 'sick')).toEqual(paceFor(FULL_DRUNK));
  });

  it('the meter fills a glass a drink', () => {
    expect(meterGlasses(2.5)).toEqual([1, 1, 0.5, 0, 0]);
    expect(meterGlasses(0)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('what you see (comfort first)', () => {
  const levels = [0, 0.5, 1, 2, 3, 4, 5, 5.5, 7];
  const phases = ['ok', 'sick', 'breather'] as const;

  it('in VR nothing ever moves or turns your view, at any stage, and there is no full-screen blur', () => {
    for (const mode of DRUNK_FX_MODES)
      for (const l of levels)
        for (const ph of phases)
          for (const t of [0, 1.3, 7.7]) {
            const fx = viewFx(l, ph, { xr: true, mode, t, breather: 1 });
            expect(fx.swayRoll).toBe(0);
            expect(fx.swayPitch).toBe(0);
            expect(fx.lookLag).toBe(0);
            expect(fx.blur).toBe(0);
            expect(fx.ghost).toBe(0);
            expect(fx.smear).toBe(0);
          }
  });

  it('it builds: a slight haze at one drink, really hazy by five; sick dims it; screens sway', () => {
    const at = (l: number, ph: 'ok' | 'sick' = 'ok') => viewFx(l, ph, { xr: false, mode: 'full', t: 2, breather: 1 });
    expect(at(0).haze).toBe(0);
    expect(at(1).haze).toBeGreaterThan(0);
    expect(at(1).blur).toBeLessThan(1);
    expect(at(3).haze).toBeGreaterThan(at(1).haze);
    expect(at(5).blur).toBeGreaterThan(at(3).blur * 2);
    expect(at(5).ghost).toBeGreaterThan(0.5);
    expect(at(1).ghost).toBe(0);
    expect(at(5).lookLag).toBeGreaterThan(0);
    expect(Math.abs(at(5).swayRoll)).toBeGreaterThan(0);
    expect(at(3.6, 'sick').dim).toBeGreaterThan(0.3);
    expect(at(5).wobble).toBeGreaterThan(at(2).wobble);
  });

  it('the comfort setting: mild is gentler, off has no visuals, and the gameplay stays', () => {
    const full = viewFx(5, 'ok', { xr: true, mode: 'full', t: 1 });
    const mild = viewFx(5, 'ok', { xr: true, mode: 'mild', t: 1 });
    const off = viewFx(5, 'sick', { xr: false, mode: 'off', t: 1, breather: 1 });
    expect(mild.haze).toBeLessThan(full.haze);
    expect(mild.edge).toBeLessThan(full.edge);
    expect(off.haze + off.edge + off.blur + off.ghost + off.dim + Math.abs(off.swayRoll)).toBe(0);
    expect(off.wobble).toBeGreaterThan(0);
    expect(DRUNK_FX_MODES.map(nextDrunkFx)).toEqual(['mild', 'off', 'full']);
  });
});

/** A drunk controller with stand-ins (no scene, no DOM to speak of). */
function drunkRig(o: { xr?: boolean; mode?: 'full' | 'mild' | 'off' } = {}) {
  const buzz = new Buzz();
  const camera = new THREE.PerspectiveCamera();
  const player = { inXR: !!o.xr, speed: 0, seated: null, stool: null, lying: null, comfort: { drunkFx: o.mode ?? 'full' }, pace: { walk: 1, run: 1 }, swayRoll: 0, swayPitch: 0, lookLag: 0, feet: () => new THREE.Vector3() };
  const toasts: string[] = [];
  const said: string[] = [];
  const sounds: string[] = [];
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const hands = { wobble: 0 };
  const drunk = new Drunk({
    buzz,
    camera,
    player,
    hands,
    hud: { toast: (t: string) => void toasts.push(t) },
    sound: { playLocal: (n: string) => void sounds.push(n), play: (n: string) => (sounds.push(n), null) } as never,
    post: null,
    crewSay: (lines) => {
      said.push(lines('crew_rocco')[0]);
      return true;
    },
    storage,
  });
  return { buzz, camera, player, toasts, said, sounds, store, storage, hands, drunk };
}

describe('the drunk controller (drunk.ts)', () => {
  it('in VR it never moves your camera, at any stage, sick included: a head-locked overlay only', () => {
    for (const mode of DRUNK_FX_MODES) {
      const r = drunkRig({ xr: true, mode });
      r.buzz.drink(6.5);
      const q0 = r.camera.quaternion.clone();
      const p0 = r.camera.position.clone();
      for (let t = 0; t < 260; t += 0.25) {
        r.drunk.update(0.25);
        expect(r.player.swayRoll).toBe(0);
        expect(r.player.swayPitch).toBe(0);
        expect(r.player.lookLag).toBe(0);
        expect(r.camera.quaternion.equals(q0)).toBe(true);
        expect(r.camera.position.equals(p0)).toBe(true);
      }
      expect(r.sounds).toContain('retch');
      // The overlay rides with your head (a child of the camera), in front of your eyes.
      expect(r.drunk.overlayObject.parent).toBe(r.camera);
    }
  });

  it('on a screen the view sways a few drinks in; off turns the visuals off but not the breather', () => {
    const r = drunkRig();
    r.buzz.drink(4.6);
    for (let t = 0; t < 200; t += 0.25) r.drunk.update(0.25);
    expect(r.buzz.stage).toBe(3);
    expect(Math.abs(r.player.swayRoll) + Math.abs(r.player.swayPitch)).toBeGreaterThan(0);
    expect(r.player.lookLag).toBeGreaterThan(0);
    expect(r.drunk.overlayObject.visible).toBe(true);
    const off = drunkRig({ mode: 'off' });
    off.buzz.drink(6.5);
    for (let i = 0; i < 2000 && off.buzz.phase !== 'breather'; i++) off.drunk.update(0.25);
    expect(off.buzz.phase).toBe('breather');
    expect(off.player.swayRoll).toBe(0);
    expect(off.drunk.overlayObject.visible).toBe(false);
    expect(off.player.pace).toEqual(paceFor(FULL_DRUNK));
    expect(off.hands.wobble).toBeGreaterThan(0);
  });

  it('a good buzz is luckier but a little slower (never faster); the crew and the HUD notice each stage; being sick then a breather message', () => {
    const r = drunkRig();
    r.buzz.drink(2.5);
    for (let t = 0; t < 200; t += 0.25) r.drunk.update(0.25);
    expect(r.buzz.stage).toBe(2);
    expect(r.player.pace.run).toBeLessThan(1);
    expect(r.player.pace.walk).toBeLessThan(1);
    expect(r.drunk.luck).toBeGreaterThan(1.2);
    expect(r.toasts.some((t) => /^Luck \+\d+%/.test(t))).toBe(true);
    expect(r.drunk.wire().lk).toBe(Math.round((r.drunk.luck - 1) * 100));
    expect(r.said).toContain(CREW_DRUNK.crew_rocco.buzz[0]);
    r.buzz.drink(4);
    for (let i = 0; i < 2000 && !(r.buzz.phase === 'breather' && r.buzz.phaseLeft < 38); i++) r.drunk.update(0.25);
    expect(r.toasts).toContain('You need a breather. Grab some water.');
    expect(r.said).toContain(CREW_DRUNK.crew_rocco.sick[0]);
    expect(r.player.pace).toEqual(paceFor(FULL_DRUNK));
    expect(r.drunk.wire().sk).toBe(2);
  });

  it('a reload starts sober (nothing carries over)', () => {
    const r = drunkRig();
    r.buzz.drink(3);
    for (let t = 0; t < 120; t += 0.5) r.drunk.update(0.5);
    r.drunk.save();
    const again = new Drunk({ ...(r as never as { drunk: Drunk }), buzz: new Buzz(), camera: new THREE.PerspectiveCamera(), player: r.player, hands: { wobble: 0 }, hud: { toast() {} }, sound: { playLocal() {}, play() {} } as never, storage: r.storage });
    expect(r.buzz.level).toBeGreaterThan(0.5);
    expect(again.buzz.level).toBe(0);
  });
});

describe('lines', () => {
  it('every regular and every buddy has something to say about it', () => {
    for (const g of GUESTS) {
      expect(GUEST_DRUNK[g.id]?.buzz.length, g.id).toBeGreaterThan(0);
      expect(GUEST_DRUNK[g.id]?.drunk.length, g.id).toBeGreaterThan(0);
    }
    for (const id of ['crew_rocco', 'crew_dev', 'crew_mikey']) for (const m of ['buzz', 'drunk', 'sick', 'breather'] as const) expect(CREW_DRUNK[id][m].length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// In the game: a glass in your VR hand at your lips, and friends seeing it
// ---------------------------------------------------------------------------

/** Puts the glass in `w`'s VR hand with its rim at the lips (or `off` away), tipped `tilt` toward the face. */
function holdAt(w: WorldMachine, drink: { group: THREE.Group; rimHeight: number }, tilt: number, off = new THREE.Vector3()) {
  const head = (w.hands as unknown as { head: THREE.Vector3 }).head;
  const cam = (w.m.player as unknown as { camera: THREE.Camera }).camera;
  cam.updateMatrixWorld(true);
  head.copy(cam.getWorldPosition(new THREE.Vector3()));
  const lips = lipsAt(head, cam.getWorldQuaternion(new THREE.Quaternion())).add(off);
  const up = tipped(tilt);
  const g = drink.group;
  const grip = g.parent!;
  grip.position.set(0, 0, 0);
  grip.quaternion.identity();
  grip.updateMatrixWorld(true);
  g.position.copy(lips).addScaledVector(up, -drink.rimHeight);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  g.updateMatrixWorld(true);
}

describe('a glass held to your mouth in VR (lounge.ts)', () => {
  it('drinks it: the level goes down at a sip pace, the alcohol goes in, it does not pour; anywhere else it pours', async () => {
    const r = await room([{ x: -13.6, z: 7.0 }], 'mesh');
    const w = await worldMachine(r.ms[0]);
    (w.m.player as unknown as { inXR: boolean }).inXR = true;
    const kind = DRINKS.find((d) => d.name === 'Lager on tap')!;
    const { drink, grab } = w.lounge.spawnDrink(kind, new THREE.Vector3(-13.6, 1.1, 7.0), 'test-pint', 1);
    const hand = w.grab(grab);
    expect(hand).not.toBe(null);
    const buzz = w.lounge.buzz;
    // At the lips, tipped 50°: drinking.
    for (let i = 0; i < 120; i++) {
      holdAt(w, drink, deg(50));
      w.lounge.update(1 / 60);
    }
    expect(drink.drinking).toBe(true);
    expect(drink.level).toBeLessThan(0.95);
    expect(drink.level).toBeGreaterThan(0.6);
    const gone = 1 - drink.level;
    expect(buzz.stomach + buzz.level).toBeCloseTo(gone * kind.alcohol, 3);
    expect(w.lounge.heldDrink()?.drinking).toBe(true);
    expect(w.lounge.heldDrink()?.pouring).toBe(false);
    // The drink physics leaves a glass being drunk from alone (no pour, so nothing runs down your face).
    const { DrinkPhysics } = await import('../src/client/drinkphysics');
    const scene = new THREE.Scene();
    const phys = new DrinkPhysics({
      scene,
      camera: new THREE.PerspectiveCamera(),
      lounge: { holder: () => null, pouringDesktop: false } as never,
      throwables: { velocityOf: () => null, surfaceBelow: () => 0, spill() {} } as never,
      hands: {} as never,
      crowd: { people: [] } as never,
      sound: { play() {}, playLocal() {} } as never,
      world: { groundAt: () => 0 } as never,
      inXR: () => true,
    });
    const pour = (dr: unknown) => (phys as unknown as { pour(d: unknown, dt: number): void; drops: unknown[] }).pour(dr, 0.1);
    const drops = () => (phys as unknown as { drops: unknown[] }).drops.length;
    const upside = { group: new THREE.Group(), level: 1, setLevel() {}, rimHeight: 0.1, rimRadius: 0.03, color: 0xffffff, remote: false, drinking: true };
    upside.group.rotation.x = 2.5;
    upside.group.position.set(0.6, -0.4, -0.6); // out at arm's length (at your mouth it never pours: drinkface.test.ts)
    scene.add(upside.group);
    upside.group.updateMatrixWorld(true);
    pour(upside);
    expect(drops()).toBe(0);
    upside.drinking = false;
    pour(upside);
    expect(drops()).toBeGreaterThan(0);
    // Pulled away from your mouth: the sip ends; tipped over out there, it's a pour again.
    const level = drink.level;
    for (let i = 0; i < 30; i++) {
      holdAt(w, drink, deg(100), new THREE.Vector3(0, -0.3, -0.25));
      w.lounge.update(1 / 60);
    }
    expect(drink.drinking).toBe(false);
    expect(drink.level).toBe(level);
    expect(w.lounge.heldDrink()?.pouring).toBe(true);
    // Back up and drink it dry: it stays empty, however long you hold it there.
    for (let i = 0; i < 60 * 30; i++) {
      holdAt(w, drink, deg(110));
      w.lounge.update(1 / 60);
    }
    expect(drink.level).toBe(0);
    expect(drink.drinking).toBe(false);
    expect(buzz.tonight).toBeCloseTo(kind.alcohol, 2);
  });

  it('a mixed glass counts by its alcohol: a shot poured into water is a shot, water alone is nothing', async () => {
    const { Drink } = await import('../src/client/lounge');
    const water = new Drink(WATER);
    water.setLevel(0.5);
    expect(water.units).toBe(0);
    water.addLiquid(0.25, 0xffffff, 1 / 0.25 * 0.25);
    expect(water.units).toBeCloseTo(0.25, 5);
    expect(water.hydrates).toBe(0);
    expect(new Drink(WATER).hydrates).toBe(1);
    expect(new Drink(DRINKS.find((d) => d.name === 'Cola')!).hydrates).toBe(0.5);
  });

  it('the bartender cuts you off when you have had too much, and pours you a water on the house', async () => {
    const r = await room([{ x: -13.6, z: 9.0 }], 'mesh');
    const w = await worldMachine(r.ms[0]);
    w.lounge.buzz.drink(5);
    for (let i = 0; i < 400; i++) w.lounge.buzz.update(0.5);
    expect(w.lounge.cutOff()).toBe(true);
    w.lounge.order(9, DRINKS[0]);
    expect(w.toasts.some((t) => /cuts you off/.test(t))).toBe(true);
  });
});

describe('friends see it (net/drinksync.ts)', () => {
  it('your glass at your lips, your sway, and being sick: hunched over, and they hear it', async () => {
    const r = await room([{ x: -13.6, z: 7.0 }, { x: -13.4, z: 8.2 }], 'mesh');
    const ws = [await worldMachine(r.ms[0]), await worldMachine(r.ms[1])];
    const [a, b] = ws;
    const step = (n: number) => {
      for (let i = 0; i < n; i++) {
        r.step(1);
        tickWorld(ws);
      }
    };
    step(30);
    let state = { bz: 0, sk: 0 };
    a.drinkSync.drunk = () => state;
    const heard: THREE.Vector3[] = [];
    b.drinkSync.onFriendSick = (at) => heard.push(at);
    a.clickDrink('lt0a');
    step(20);
    const friend = b.m.session.friendList()[0];
    const p = friend.person as unknown as { sway?: number; hunch?: number; sipT?: number };
    // A sip: their avatar lifts the glass, at their level.
    const held = a.drink('lt0a')!;
    a.lounge.sipHeld();
    step(30);
    expect(b.drinkSync['shown'].get(friend.id)?.drink.level).toBeCloseTo(held.level, 1);
    expect(p.sipT ?? 0).toBeGreaterThan(0);
    // A few drinks in: they sway.
    state = { bz: 7, sk: 0 };
    step(90);
    expect(p.sway ?? 0).toBeGreaterThan(0.6);
    expect(p.hunch ?? 0).toBeLessThan(0.01);
    // Being sick: hunched over, and the sound once.
    state = { bz: 7, sk: 1 };
    step(90);
    expect(p.hunch ?? 0).toBeGreaterThan(0.8);
    expect(heard.length).toBe(1);
    state = { bz: 5, sk: 2 };
    step(120);
    expect(p.hunch ?? 0).toBeLessThan(0.1);
    expect(heard.length).toBe(1);
    // Sober: nothing sent.
    state = { bz: 0, sk: 0 };
    step(30);
    expect(a.m.session['state']().bz).toBeUndefined();
  });
});

describe('the stage table', () => {
  it('matches the documented thresholds', () => {
    expect(STAGE_AT).toEqual({ haze: 0.4, buzz: 1.4, drunk: 3.2, sick: 4.9 });
  });
});
