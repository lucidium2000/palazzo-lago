import * as THREE from 'three';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { elVoice } from '../src/client/cast';
import { lineId } from '../src/client/speech';
import { fitsBody } from '../src/client/voiceprofile';
import { Person } from '../src/client/people';
import { COLUMNS, ISLAND, onEntrance } from '../src/client/areas/entranceplan';
import { CURB_LINE, GAP, PHASES, SCRIPT, SPEAKER, buildTimeline, estimate, toRecord, type Line } from '../src/client/cutscene/script';
import { CutsceneFlow, SKIP_TITLE, type CutEvent } from '../src/client/cutscene/flow';
import { BRAKE_S, SPEED, STOP, carAt, planRide, rideAt, rideComfort, routePath, routePose } from '../src/client/cutscene/route';
import { aim, seatEye, shotCamera } from '../src/client/cutscene/shots';
import { BENCH, DOOR, DRIVER_TOP, FLOOR_Y, HEADLINER, LIMO, Limo, SEAT_TOP, SEATS } from '../src/client/cutscene/limo';
import { Cutscene, HOLD_SKIP, type CutsceneDeps } from '../src/client/cutscene';
import { clock } from '../src/client/cutscene/signs';

/** The opening (cutscene/): its script, timeline, skip, the ride's comfort, and the handover to the curb. */

const EL: { voice: string; id: string; text: string }[] = JSON.parse(elevenJson);
const INDEX: Record<string, Record<string, number>> = JSON.parse(readFileSync(new URL('../public/voices/index.json', import.meta.url), 'utf8')).voices;
const takeOf = (l: Line) => INDEX[elVoice(SPEAKER[l.who])]?.[lineId(elVoice(SPEAKER[l.who]), l.text)] ?? null;
const ALL = [...SCRIPT, CURB_LINE];

describe('the script', () => {
  it('is short and punchy: every line at most 110 characters, a minute to a minute and a half in all', () => {
    for (const l of ALL) expect(l.text.length, l.text).toBeLessThanOrEqual(110);
    const tl = buildTimeline(() => null);
    expect(tl.end).toBeGreaterThan(60);
    expect(tl.end).toBeLessThan(95);
    // With today's takes too.
    const real = buildTimeline(takeOf);
    expect(real.end).toBeGreaterThan(60);
    expect(real.end).toBeLessThan(95);
  });

  it('tells the premise and the two essentials, and never says a name you can change', () => {
    const words = SCRIPT.map((l) => l.text).join(' ');
    expect(words).toMatch(/first light/);
    expect(words).toMatch(/Last night/);
    expect(words).toMatch(/watch\. Left wrist/);
    expect(words).toMatch(/left hand\. Palm up/);
    for (const thing of ['craps', 'piano', 'Bowling', 'suite', 'Nixie']) expect(words).toContain(thing);
    for (const l of ALL) expect(l.text, l.id).not.toMatch(/\b(Rocco|Dev|Mikey)\b/);
    expect(new Set(SCRIPT.map((l) => l.id)).size).toBe(SCRIPT.length);
  });

  it('every line is listed for ElevenLabs in its speaker’s own voice, and that voice fits the body saying it', () => {
    const have = new Set(EL.map((l) => `${l.voice}/${l.id}`));
    for (const l of ALL) {
      const v = elVoice(SPEAKER[l.who]);
      expect(have.has(`${v}/${lineId(v, l.text)}`), `${l.who}: ${l.text}`).toBe(true);
      // The crew and the valets are men (crew.ts, entrance.ts): the voice has to fit (voiceprofile.ts).
      expect(fitsBody(v, { kind: l.who === 'Valet' ? 'male_suit' : 'male_casual_2', hair: 0x2e1f15 } as never), `${l.who} ${v}`).toBe(true);
    }
  });

  it('reuses takes already recorded where they fit (and says which are new)', () => {
    for (const l of ALL.filter((x) => x.recorded)) expect(takeOf(l), `${l.who}: ${l.text}`).not.toBeNull();
    const todo = toRecord((l) => takeOf(l) !== null);
    // Every line has its take now (tools/voices/render_eleven.py): nothing left to record.
    expect(todo.lines.length).toBe(0);
    expect(todo.chars).toBe(0);
  });
});

describe('the timeline', () => {
  const fakes: [string, (l: Line) => number | null][] = [
    ['estimates', () => null],
    ['takes', takeOf],
    ['long takes', (l) => estimate(l.text) * 1.4],
    ['short takes', (l) => estimate(l.text) * 0.6],
  ];
  for (const [name, take] of fakes)
    it(`places the lines in order without overlap, the stop and door before the valet (${name})`, () => {
      const tl = buildTimeline(take);
      expect(tl.beats.map((b) => b.line.id)).toEqual(SCRIPT.map((l) => l.id));
      for (let i = 1; i < tl.beats.length; i++) {
        const a = tl.beats[i - 1],
          b = tl.beats[i];
        expect(b.at).toBeGreaterThanOrEqual(a.at + a.dur + Math.min(GAP, a.line.pause ?? GAP) - 1e-9);
      }
      const welcome = tl.beats.find((b) => b.line.id === 'welcome')!;
      expect(tl.stop).toBeLessThanOrEqual(tl.door);
      expect(tl.door).toBeLessThanOrEqual(welcome.at);
      expect(tl.out).toBeGreaterThanOrEqual(tl.beats[tl.beats.length - 1].at + tl.beats[tl.beats.length - 1].dur);
      expect(tl.title).toBeCloseTo(tl.out + PHASES.fadeOut);
      expect(tl.curb).toBeCloseTo(tl.title + PHASES.title);
      expect(tl.beats[0].at).toBeGreaterThanOrEqual(PHASES.fadeIn * 0.7);
    });

  it('uses a take’s own length once it exists', () => {
    const tl = buildTimeline((l) => (l.id === 'tux' ? 9 : null));
    const tux = tl.beats.find((b) => b.line.id === 'tux')!;
    expect(tux.dur).toBe(9);
    expect(tux.timed).toBe(true);
    expect(tl.beats.find((b) => b.line.id === 'vegas')!.timed).toBe(false);
  });
});

function run(f: CutsceneFlow, until: number, dt = 1 / 30, at?: (t: number) => void): CutEvent[] {
  const all: CutEvent[] = [];
  for (let t = 0; t < until; t += dt) {
    at?.(t);
    all.push(...f.update(dt));
  }
  return all;
}

describe('the flow: skip, late join, the handover', () => {
  const tl = buildTimeline(() => null);

  it('played through: every line once, in order, the title in the dark, then the curb, once', () => {
    const f = new CutsceneFlow(tl);
    f.start();
    expect(f.black).toBe(1);
    const ev = run(f, tl.end + 2);
    expect(ev.filter((e) => e.k === 'line').map((e) => (e as { beat: { line: Line } }).beat.line.id)).toEqual(SCRIPT.map((l) => l.id));
    const kinds = ev.map((e) => e.k).filter((k) => k !== 'line');
    expect(kinds).toEqual(['stop', 'door', 'title', 'curb', 'done']);
    expect(f.curbs).toBe(1);
    expect(f.phase).toBe('done');
    expect(f.black).toBe(0);
    expect(f.skipped).toBe(false);
  });

  it('fades in from black and out to black (never a cut in the headset)', () => {
    const f = new CutsceneFlow(tl);
    f.start();
    const blacks: number[] = [];
    run(f, tl.end + 1, 1 / 30, () => blacks.push(f.black));
    for (let i = 1; i < blacks.length; i++) expect(Math.abs(blacks[i] - blacks[i - 1])).toBeLessThanOrEqual(1 / 30 / Math.min(PHASES.fadeIn, PHASES.fadeOut, PHASES.curbIn) + 1e-6);
    expect(Math.max(...blacks)).toBe(1);
  });

  it('skips at any moment to the curb, exactly once, with the title over the curb', () => {
    for (let at = 0; at < tl.end + 1; at += 1.7) {
      const f = new CutsceneFlow(tl);
      f.start();
      let skipped = false;
      const ev = run(f, tl.end + 6, 1 / 30, (t) => {
        if (!skipped && t >= at) skipped = f.skip() || true;
      });
      expect(ev.filter((e) => e.k === 'curb').length, `skip at ${at}`).toBe(1);
      expect(f.curbs).toBe(1);
      expect(f.phase).toBe('done');
      expect(f.black).toBe(0);
      // No line after the skip.
      const lines = ev.filter((e) => e.k === 'line').length;
      expect(lines).toBeLessThanOrEqual(tl.beats.filter((b) => b.at <= at + 1 / 30).length);
    }
    // A skip shows the title briefly over the curb.
    const f = new CutsceneFlow(tl);
    f.start();
    run(f, 10);
    f.skip();
    run(f, PHASES.skipOut + 0.6);
    expect(f.titleAlpha).toBeGreaterThan(0.5);
    run(f, SKIP_TITLE + 1);
    expect(f.titleAlpha).toBe(0);
  });

  it('a skip is quick: at the curb within half a second', () => {
    const f = new CutsceneFlow(tl);
    f.start();
    run(f, 20);
    f.skip();
    const ev = run(f, 0.5);
    expect(ev.some((e) => e.k === 'curb')).toBe(true);
  });

  it('a late joiner goes straight to the curb: no lines, no fade, nothing left to skip', () => {
    const f = new CutsceneFlow(tl);
    f.lateJoin();
    const ev = f.update(0);
    expect(ev.map((e) => e.k)).toEqual(['curb', 'done']);
    expect((ev[0] as { late: boolean }).late).toBe(true);
    expect(f.black).toBe(0);
    expect(f.active).toBe(false);
    expect(f.skip()).toBe(false);
    expect(f.titleAlpha).toBe(0);
    // And mid-way (the friends' states came in a moment late).
    const g = new CutsceneFlow(tl);
    g.start();
    run(g, 1.2);
    g.lateJoin();
    expect(g.update(0).map((e) => e.k)).toEqual(['curb', 'done']);
    expect(g.curbs).toBe(1);
  });
});

describe('the ride (VR comfort)', () => {
  for (const T of [40, 60, 67, 80, 100])
    it(`one constant speed, one soft stop, a gentle turn (arriving after ${T} s)`, () => {
      const r = planRide(T);
      expect(r.speed).toBeGreaterThanOrEqual(SPEED.min - 1e-9);
      expect(r.speed).toBeLessThanOrEqual(SPEED.max + 1e-9);
      const c = rideComfort(r);
      expect(c.yawRate, 'peak yaw rate °/s').toBeLessThanOrEqual(10);
      expect(c.yawAccel, 'yaw acceleration °/s²').toBeLessThanOrEqual(15);
      expect(c.accel, 'acceleration m/s²').toBeLessThanOrEqual(0.8);
      // Constant until the stop.
      for (let t = 0; t < r.brakeAt; t += 0.5) expect(rideAt(r, t).v).toBeCloseTo(r.speed, 6);
      const end = carAt(r, r.duration);
      expect(end.v).toBeCloseTo(0, 6);
      expect(Math.hypot(end.x - STOP.x, end.z - STOP.z)).toBeLessThan(0.05);
      expect(end.yaw).toBeCloseTo(-Math.PI / 2, 2);
      // Short: about a minute, never more than the opening.
      expect(r.duration).toBeLessThanOrEqual(Math.max(T, BRAKE_S) + 1e-6);
      // In the entrance's part of the world all the way (it's what's drawn and lit there).
      for (let t = 0; t <= r.duration; t += 1) expect(onEntrance(carAt(r, t).x)).toBe(true);
    });

  it('the route keeps clear of the island, its columns, the verge hedge and its palms', () => {
    const p = routePath();
    const half = LIMO.wid / 2 + 0.2;
    for (let s = 0; s <= p.length; s += 0.5) {
      const c = routePose(s);
      const inIsland = c.x > ISLAND.x0 - half && c.x < ISLAND.x1 + half && c.z > ISLAND.z0 - half && c.z < ISLAND.z1 + half;
      expect(inIsland, `${c.x.toFixed(1)},${c.z.toFixed(1)}`).toBe(false);
      for (const [x, z] of COLUMNS) expect(Math.hypot(c.x - x, c.z - z)).toBeGreaterThan(half + 0.4);
      // The verge's hedge (x 268–332 at z ≈ 20) and its palms (z 21.6, x ≤ 334).
      expect(c.x < 336 && c.z > 18.5 && c.z < 22.5).toBe(false);
    }
  });

  it('never rolls or pitches the car: a heading only', () => {
    const r = planRide(70);
    for (let t = 0; t < r.duration; t += 0.25) {
      const c = carAt(r, t);
      expect(Object.keys(c).sort()).toEqual(['v', 'x', 'yaw', 'z']);
    }
  });
});

describe('the limo: a real stretch limousine, in proportion', () => {
  const car = new Limo();
  car.group.updateMatrixWorld(true);
  const box = (name: string) => new THREE.Box3().setFromObject(car.group.getObjectByName(name)!);

  it('9 m long, 2 m wide, a raised roof at 1.70 m; the body is built to those numbers', () => {
    expect(LIMO.len).toBeGreaterThanOrEqual(8.5);
    expect(LIMO.len).toBeLessThanOrEqual(9.5);
    expect(LIMO.front - LIMO.rear).toBeCloseTo(LIMO.len, 6);
    const b = box('limo-body');
    expect(b.max.z - b.min.z).toBeCloseTo(LIMO.len, 2);
    // Width at the body (the mirrors stick out a little past it).
    const body = new THREE.Box3();
    const pos = (car.group.getObjectByName('limo-body') as THREE.Mesh).geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 1.0) body.expandByPoint(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
    expect(body.max.x - body.min.x).toBeCloseTo(LIMO.wid, 2);
    expect(LIMO.wid).toBeGreaterThanOrEqual(1.9);
    expect(LIMO.wid).toBeLessThanOrEqual(2.1);
    // Mirrors: out past the body, not much.
    expect(b.max.x - LIMO.wid / 2).toBeGreaterThan(0.1);
    expect(b.max.x - LIMO.wid / 2).toBeLessThan(0.25);
    // Height: a sedan's 1.5 m plus a limo builder's raised roof, no more.
    expect(b.max.y).toBeCloseTo(LIMO.roof, 2);
    expect(LIMO.roof).toBeGreaterThanOrEqual(1.5);
    expect(LIMO.roof).toBeLessThanOrEqual(1.72);
    // Long and low: over five times as long as it's tall.
    expect(LIMO.len / LIMO.roof).toBeGreaterThan(5);
  });

  it('wheels 0.7 m across near the ends, in arches: a 1.0 m front overhang, 1.2 m at the back', () => {
    expect(2 * LIMO.wheelR).toBeCloseTo(0.7, 2);
    expect(LIMO.front - LIMO.axleF).toBeCloseTo(1.0, 2);
    expect(LIMO.axleR - LIMO.rear).toBeCloseTo(1.2, 2);
    expect(LIMO.axleF - LIMO.axleR).toBeGreaterThan(6);
    const t = box('limo-tyres');
    expect(t.min.y).toBeCloseTo(0, 3);
    expect(t.max.y).toBeCloseTo(2 * LIMO.wheelR, 2);
    expect(t.max.z).toBeCloseTo(LIMO.axleF + LIMO.wheelR, 2);
    expect(t.min.z).toBeCloseTo(LIMO.axleR - LIMO.wheelR, 2);
    // Tucked inside the body's sides, with daylight between tyre and arch.
    expect(t.max.x).toBeLessThan(LIMO.wid / 2);
    expect(LIMO.archR - LIMO.wheelR).toBeGreaterThan(0.03);
    // The body is cut away over each wheel: nothing of it between the tyre's top and the arch.
    const pos = (car.group.getObjectByName('limo-body') as THREE.Mesh).geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        y = pos.getY(i),
        z = pos.getZ(i);
      for (const za of [LIMO.axleF, LIMO.axleR]) if (Math.abs(x) > 0.75 && Math.abs(x) < 0.97 && Math.hypot(z - za, y - LIMO.wheelR) < LIMO.wheelR + 0.02) throw new Error(`body through a wheel at ${x},${y},${z}`);
    }
  });

  it('a long hood, a raked windscreen, a long flat roof, a short trunk deck, glass the length of the cabin', () => {
    expect(LIMO.hoodEdge - LIMO.cowl).toBeGreaterThan(1.3);
    expect(LIMO.hoodEdge - LIMO.cowl).toBeLessThan(1.6);
    // The windscreen leans back well past 45°.
    const rake = Math.atan2(LIMO.cowl - LIMO.roofF, 1.675 - LIMO.beltF);
    expect((rake * 180) / Math.PI).toBeGreaterThan(50);
    expect(LIMO.roofF - LIMO.roofR).toBeGreaterThan(4.5);
    expect(LIMO.deck - LIMO.deckEnd).toBeGreaterThan(0.5);
    expect(LIMO.deck - LIMO.deckEnd).toBeLessThan(0.9);
    const g = box('limo-glass');
    expect(g.max.z - g.min.z).toBeGreaterThan(6);
    // The beltline low enough to see out of from the seat.
    expect(SEATS.you.eye - LIMO.beltR).toBeGreaterThan(0.3);
  });

  it('inside: the floor low, seats at a sitting height, a metre of headroom over the cushion', () => {
    expect(FLOOR_Y).toBeGreaterThan(0.12);
    expect(FLOOR_Y).toBeLessThan(0.4);
    for (const s of [SEATS.you, SEATS.Dev, SEATS.Rocco, SEATS.Mikey]) {
      expect(s.top - FLOOR_Y).toBeGreaterThanOrEqual(0.4);
      expect(s.top - FLOOR_Y).toBeLessThanOrEqual(0.48);
      expect(s.top).toBe(SEAT_TOP);
    }
    expect(DRIVER_TOP - FLOOR_Y).toBeGreaterThanOrEqual(0.38);
    expect(HEADLINER - SEAT_TOP).toBeGreaterThanOrEqual(1.0);
    expect(HEADLINER - SEAT_TOP).toBeLessThanOrEqual(1.1);
    expect(HEADLINER).toBeLessThan(LIMO.roof - 0.02);
    // Facing benches 1.6–2.0 m backrest to backrest; the hips in front of the backrests, on the cushions.
    expect(BENCH.facing.face - BENCH.rear.face).toBeGreaterThanOrEqual(1.6);
    expect(BENCH.facing.face - BENCH.rear.face).toBeLessThanOrEqual(2.0);
    for (const s of [SEATS.you, SEATS.Dev]) expect(s.z).toBeGreaterThan(BENCH.rear.face);
    for (const s of [SEATS.Rocco, SEATS.Mikey]) expect(s.z).toBeLessThan(BENCH.facing.face);
    // Your door opens just ahead of your seat.
    expect(DOOR.z - DOOR.len).toBeGreaterThan(SEATS.you.z);
    expect(DOOR.z - DOOR.len - SEATS.you.z).toBeLessThan(0.5);
  });

  it('few draws: one mesh a material, and its door swings out to the curb', () => {
    let meshes = 0;
    car.group.traverse((o) => (o as THREE.Mesh).isMesh && meshes++);
    expect(meshes).toBeLessThanOrEqual(26);
    car.openDoor(true);
    for (let i = 0; i < 120; i++) car.update(1 / 60, 0, 0, 0, 0);
    car.group.updateMatrixWorld(true);
    const back = new THREE.Vector3(0, 0, -DOOR.len).applyMatrix4(car.door.matrixWorld);
    expect(back.x).toBeLessThan(-LIMO.wid / 2 - 0.6);
  });
});

describe('the camera on a screen', () => {
  it('every shot keeps the horizon level and looks somewhere sensible', () => {
    const r = planRide(70);
    for (const id of ['street', 'pov', 'side', 'window', 'hotel', 'arrive'] as const)
      for (let t = 0; t < r.duration; t += 3) {
        const car = carAt(r, t);
        const s = shotCamera(id, { car, from: carAt(r, Math.max(0, t - 2)), k: 2, speaker: { x: car.x, y: 1.4, z: car.z }, sign: { x: 420, z: 23.3 }, stop: STOP });
        const a = aim(s);
        expect(Number.isFinite(a.yaw) && Number.isFinite(a.pitch), id).toBe(true);
        expect(Math.abs(a.pitch), id).toBeLessThan(0.7);
        expect(s.pos.y, id).toBeGreaterThan(0.8);
      }
  });

  it('the seat view is in the limo, at a seated eye height', () => {
    const e = seatEye({ x: 300, z: 11.3, yaw: -Math.PI / 2 });
    expect(e.y).toBeCloseTo(SEATS.you.eye);
    expect(e.y).toBeLessThan(LIMO.roof - 0.2);
    // The curb side (north, −z, when heading west).
    expect(e.z).toBeLessThan(11.3);
  });

  it('the marquee countdown reads as a clock', () => {
    expect(clock(8 * 3600 - 2)).toBe('07:59:58');
    expect(clock(-5)).toBe('00:00:00');
    expect(clock(61)).toBe('00:01:01');
  });
});

// ---- the cutscene with the game around it (fakes) ----------------------------------------------

function fakes(o: { xr?: boolean } = {}) {
  const rig = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  rig.add(camera);
  camera.position.set(0.12, 1.62, -0.05);
  const root = new THREE.Group();
  const crew = ['Rocco', 'Dev', 'Mikey'].map((name) => ({ name, person: new Person('buddy', { kind: 'male_suit', height: 1.8 } as never) }));
  let seat: ((i: number, p: Person) => boolean) | null = null;
  const log = { curb: 0, said: [] as string[], hold: [] as boolean[], settled: 0, hushed: 0, done: null as null | { skipped: boolean; late: boolean; heard: string[] }, bag: true };
  const driver = new Person('watch', { kind: 'male_suit', height: 1.8 } as never);
  const valet = new Person('watch', { kind: 'male_suit', height: 1.8 } as never);
  valet.pos.set(304.6, 0, 5.95);
  const pads: { handedness: string; gamepad: Gamepad; isHand: boolean }[] = [];
  const deps: CutsceneDeps = {
    root,
    rig,
    camera,
    listener: null,
    inXR: () => !!o.xr,
    crowdNow: () => 0,
    crew: () => crew,
    seatCrew: (fn) => {
      seat = fn;
    },
    settleCrew: () => log.settled++,
    driver,
    valet: () => valet,
    say: (_w, _n, _p, text) => {
      log.said.push(text);
      return estimate(text);
    },
    take: () => null,
    caption: () => {},
    hush: () => log.hushed++,
    pulseWatch: () => {},
    toCurb: () => {
      log.curb++;
      rig.position.set(302, 0, 5.95);
      rig.rotation.set(0, 0.3, 0);
    },
    hold: (on) => {
      log.hold.push(on);
      log.bag = !on;
    },
    gamepads: () => pads,
    onDone: (r) => {
      log.done = r;
    },
  };
  const cs = new Cutscene(deps);
  const seatAll = () => crew.forEach((c, i) => seat?.(i, c.person));
  return { cs, rig, camera, crew, log, pads, seatAll, driver };
}

describe('the cutscene in the game', () => {
  it('skip at any time lands you at the curb with your bag, the boys let out, exactly once', () => {
    for (const at of [0.2, 5, 33, 64, 79, 84]) {
      const { cs, log, crew, seatAll } = fakes();
      cs.start();
      expect(cs.active).toBe(true);
      expect(log.hold).toEqual([true]);
      for (let t = 0; t < at; t += 1 / 30) {
        cs.update(1 / 30);
        seatAll();
      }
      cs.skip();
      for (let t = 0; t < 4; t += 1 / 30) cs.update(1 / 30);
      expect(log.curb, `skip at ${at}`).toBe(1);
      expect(log.hold).toEqual([true, false]);
      expect(log.bag).toBe(true);
      expect(log.settled).toBe(1);
      expect(cs.active).toBe(false);
      expect(cs.limo.group.visible).toBe(false);
      for (const c of crew) expect(c.person.seated).toBe(false);
      // Back on the ground (not left at the cabin floor's height: standing in the air), their legs their own again.
      for (const c of crew) expect(c.person.pos.y).toBe(0);
      for (const c of crew) expect(c.person.onPose).toBeUndefined();
      expect(log.done!.skipped || at > cs.flow.tl.out).toBe(true);
    }
  });

  it('a late joiner starts at the curb: no lines, no limo', () => {
    const { cs, log } = fakes();
    cs.start({ late: true });
    expect(log.curb).toBe(1);
    expect(log.said).toEqual([]);
    expect(cs.active).toBe(false);
    expect(log.done?.late).toBe(true);
    // Late word once it's running: the same.
    const b = fakes();
    b.cs.start();
    for (let t = 0; t < 1; t += 1 / 30) b.cs.update(1 / 30);
    b.cs.lateJoin();
    expect(b.log.curb).toBe(1);
    expect(b.cs.active).toBe(false);
  });

  it('VR: seated in the back, the rig rides the car level (no roll, no pitch), your head where it is in the seat', () => {
    const { cs, rig, camera, seatAll } = fakes({ xr: true });
    cs.start();
    let prevYaw: number | null = null;
    let peak = 0;
    const head = new THREE.Vector3();
    for (let t = 0; t < cs.flow.tl.stop + 2; t += 1 / 30) {
      cs.update(1 / 30);
      seatAll();
      expect(rig.rotation.x).toBe(0);
      expect(rig.rotation.z).toBe(0);
      camera.getWorldPosition(head);
      const eye = seatEye(cs.car);
      expect(head.distanceTo(new THREE.Vector3(eye.x, eye.y, eye.z))).toBeLessThan(1e-6);
      if (prevYaw !== null) {
        let d = rig.rotation.y - prevYaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        peak = Math.max(peak, Math.abs(d) * 30 * (180 / Math.PI));
      }
      prevYaw = rig.rotation.y;
    }
    expect(peak).toBeLessThanOrEqual(10);
    // Your own head moves freely inside the car (never pulled back to the seat).
    camera.position.x += 0.2;
    cs.update(1 / 30);
    camera.getWorldPosition(head);
    const eye = seatEye(cs.car);
    expect(head.distanceTo(new THREE.Vector3(eye.x, eye.y, eye.z))).toBeCloseTo(0.2, 3);
  });

  it('VR: hold a face button (or pinch) to skip; a tap does nothing', () => {
    const { cs, pads, log } = fakes({ xr: true });
    cs.start();
    const btn = (pressed: boolean) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
    const pad = { handedness: 'right', isHand: false, gamepad: { buttons: [btn(false), btn(false), btn(false), btn(false), btn(false), btn(false)] } as unknown as Gamepad };
    pads.push(pad);
    // A tap.
    (pad.gamepad.buttons as unknown as { pressed: boolean }[])[4] = btn(true);
    for (let t = 0; t < 0.3; t += 1 / 30) cs.update(1 / 30);
    (pad.gamepad.buttons as unknown as { pressed: boolean }[])[4] = btn(false);
    for (let t = 0; t < 1; t += 1 / 30) cs.update(1 / 30);
    expect(cs.flow.skipped).toBe(false);
    // A hold.
    (pad.gamepad.buttons as unknown as { pressed: boolean }[])[4] = btn(true);
    for (let t = 0; t < HOLD_SKIP.button + 0.1; t += 1 / 30) cs.update(1 / 30);
    expect(cs.flow.skipped).toBe(true);
    for (let t = 0; t < 2; t += 1 / 30) cs.update(1 / 30);
    expect(log.curb).toBe(1);
  });

  it('seats the boys facing each other in the limo while it runs', () => {
    const { cs, crew, seatAll, driver } = fakes();
    cs.start();
    for (let t = 0; t < 5; t += 1 / 30) {
      cs.update(1 / 30);
      seatAll();
    }
    const [rocco, dev, mikey] = crew.map((c) => c.person);
    for (const p of [rocco, dev, mikey, driver]) expect(p.seated).toBe(true);
    // Rocco and Mikey face back (toward you), Dev faces forward beside you.
    const dyaw = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    expect(dyaw(rocco.yaw, cs.car.yaw)).toBeCloseTo(Math.PI, 5);
    expect(dyaw(mikey.yaw, cs.car.yaw)).toBeCloseTo(Math.PI, 5);
    expect(dyaw(dev.yaw, cs.car.yaw)).toBeCloseTo(0, 5);
    for (const p of [rocco, dev, mikey]) expect(Math.hypot(p.pos.x - cs.car.x, p.pos.z - cs.car.z)).toBeLessThan(LIMO.len / 2);
  });
});
