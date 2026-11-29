import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ENGAGE, INTENT, IntentGate, StationLock, VISIT_GAP, VisitLatch, visitKey, type StationFrame } from '../src/client/station';
import { STATION_KINDS, World } from '../src/client/world';

// --- Pure logic ---------------------------------------------------------------------

const DT = 1 / 72;

/** A frame at a table whose rail faces +Z (normal (0, 1)), `gap` m from it, looking toward it. */
const at = (gap: number, o: Partial<StationFrame> = {}): StationFrame => ({
  x: 0,
  z: 0.85 + gap,
  lookX: 0,
  lookZ: -1,
  speed: 0,
  contact: { key: 'table#b0', kind: 'table', gap, nx: 0, nz: 1 },
  seat: null,
  ...o,
});

function run(lock: StationLock, secs: number, f: StationFrame | ((t: number) => StationFrame)) {
  const evs: string[] = [];
  for (let t = 0; t < secs; t += DT) {
    const ev = lock.update(DT, typeof f === 'function' ? f(t) : f);
    if (ev) evs.push(ev);
  }
  return evs;
}

describe('StationLock: engaging and leaving (with hysteresis)', () => {
  it('engages after you stop at a table facing it for ENGAGE.dwell', () => {
    const l = new StationLock();
    expect(run(l, ENGAGE.dwell * 0.8, at(0.02))).toEqual([]);
    expect(l.engaged).toBeNull();
    expect(run(l, ENGAGE.dwell * 0.4, at(0.02))).toEqual(['engage']);
    expect(l.engaged?.key).toBe('table#b0');
  });

  it("doesn't engage while walking past, looking away, or too far off", () => {
    const l = new StationLock();
    expect(run(l, 2, at(0.02, { speed: 1.2 }))).toEqual([]);
    expect(run(l, 2, at(0.02, { lookX: 0, lookZ: 1 }))).toEqual([]);
    expect(run(l, 2, at(ENGAGE.contact + 0.05))).toEqual([]);
    expect(l.engaged).toBeNull();
  });

  it('stays engaged while you lean in, lean back a little, look round or shuffle along the rail; releases only when you step away', () => {
    const l = new StationLock();
    run(l, 1, at(0));
    expect(l.engaged).not.toBeNull();
    // Leaning in (gap < 0), back a bit, looking over your shoulder, moving sideways: all still here.
    const evs = run(l, 4, (t) => at(Math.sin(t * 3) * 0.3 + 0.1, { x: t * 0.4, lookX: Math.sin(t), lookZ: Math.cos(t), speed: 0.5 }));
    expect(evs).toEqual([]);
    expect(l.engaged?.x).toBeGreaterThan(1);
    // Past the stay distance: released.
    expect(run(l, 0.1, at(ENGAGE.stay + 0.05))).toEqual(['release']);
    expect(l.engaged).toBeNull();
    // Hysteresis: coming back within `stay` doesn't re-engage; within `contact`, stopped, does (after the dwell).
    expect(run(l, 1, at(ENGAGE.stay - 0.05))).toEqual([]);
    expect(run(l, 1, at(0.05))).toEqual(['engage']);
  });

  it('a stool engages you too, and you stay while you are on it', () => {
    const l = new StationLock();
    const seat = { key: 'seat:table stool@0,1.2', kind: 'table stool' };
    expect(run(l, 0.5, at(0.4, { seat, contact: null }))).toEqual(['engage']);
    expect(l.engaged?.seat).toBe(true);
    expect(run(l, 2, at(-0.3, { seat }))).toEqual([]);
    expect(run(l, 0.1, at(0.5, { seat: null }))).toEqual(['release']);
  });

  it('release() (a teleport) releases at once', () => {
    const l = new StationLock();
    run(l, 1, at(0));
    expect(l.release()).toBe('release');
    expect(l.release()).toBeNull();
  });

  it('stations are tables, bars, counters, the decks, slots, cabinets, the piano and the lanes, not walls', () => {
    for (const k of ['table', 'bar', 'counter', 'dj booth', 'slot machine', 'arcade cabinet', 'piano', 'lane']) expect(STATION_KINDS.has(k)).toBe(true);
    for (const k of ['wall', 'column', 'planter', 'dj speaker', 'lift']) expect(STATION_KINDS.has(k)).toBe(false);
  });
});

describe('IntentGate: stick drift and stray gestures stay put, a meant walk goes (and eases in)', () => {
  const feed = (g: IntentGate, secs: number, mag: number, across = 1, gait = false) => {
    const ks: number[] = [];
    for (let t = 0; t < secs; t += DT) ks.push(g.filter(DT, mag, across, gait));
    return ks;
  };

  it('drift under INTENT.dead never moves you, however long', () => {
    const g = new IntentGate();
    expect(Math.max(...feed(g, 10, INTENT.dead - 0.02))).toBe(0);
  });

  it('a moderate push has to be held INTENT.hold before it walks you away', () => {
    const g = new IntentGate();
    const ks = feed(g, 1, 0.55);
    const first = ks.findIndex((k) => k > 0) * DT;
    expect(first).toBeGreaterThanOrEqual(INTENT.hold - DT);
    expect(first).toBeLessThan(INTENT.hold + 2 * DT);
    // Let go briefly and it starts over.
    g.reset();
    expect(Math.max(...feed(g, INTENT.hold * 0.6, 0.55))).toBe(0);
  });

  it('a firm push goes at once; along the rail a short one does', () => {
    expect(feed(new IntentGate(), 0.05, INTENT.strong)[0]).toBeGreaterThan(0);
    const side = feed(new IntentGate(), 0.5, 0.5, 0.1);
    expect(side.findIndex((k) => k > 0) * DT).toBeLessThanOrEqual(INTENT.holdSide + DT);
  });

  it('a walking gesture (a fist, a pad slide) must be held INTENT.gaitHold', () => {
    const ks = feed(new IntentGate(), 1, 0, 1, true);
    expect(ks.findIndex((k) => k > 0) * DT).toBeGreaterThanOrEqual(INTENT.gaitHold - DT);
  });

  it('once going, the walk eases in (no jump) and survives a push easing off to INTENT.release', () => {
    const g = new IntentGate();
    const ks = feed(g, 1, 0.9);
    for (let i = 1; i < ks.length; i++) expect(ks[i] - ks[i - 1]).toBeLessThanOrEqual(DT / INTENT.ease + 1e-9);
    expect(ks[ks.length - 1]).toBe(1);
    expect(feed(g, 0.2, INTENT.release + 0.02).every((k) => k === 1)).toBe(true);
    expect(feed(g, 0.02, INTENT.release - 0.05)[0]).toBe(0);
  });
});

describe('VisitLatch: the craps crew asks you to shoot once per visit', () => {
  /**
   * Models main.ts: each frame the visit follows the station you're at; a croupier you look at
   * would open a conversation whenever their own 60 s cooldown allows (dialogue.ts), if the visit
   * lets them. Your lean makes the station drop out now and then (as it did at the table's ends).
   */
  function play(secs: number, station: (t: number) => string | null, latch = new VisitLatch(), looking = (t: number) => station(t) !== null) {
    let asked = 0,
      cool = -1e9;
    for (let t = 0; t < secs; t += DT) {
      latch.update(DT, station(t));
      if (looking(t) && t - cool >= 60 && latch.may('greet')) {
        cool = t;
        latch.did('greet');
        asked++;
      }
    }
    return asked;
  }

  it('asked once in five minutes at the rail, through leans that flicker the station', () => {
    expect(play(300, (t) => (Math.sin(t * 2) > 0.9 ? null : 'craps'))).toBe(1);
    // Without the latch (the old behaviour): every minute.
    let old = 0,
      cool = -1e9;
    for (let t = 0; t < 300; t += DT) if (t - cool >= 60) (cool = t), old++;
    expect(old).toBe(5);
  });

  it('a new visit (away longer than VISIT_GAP) is greeted again; a short step away is not', () => {
    const latch = new VisitLatch();
    expect(play(70, (t) => (t < 30 || t > 40 ? 'craps' : null), latch)).toBe(1);
    expect(play(10, () => 'craps', latch)).toBe(0);
    expect(play(80, (t) => (t < VISIT_GAP + 5 ? null : 'craps'), latch)).toBe(1);
  });

  it('away from any game the staff talk as before; the game can ask again (a new shooter)', () => {
    expect(play(200, () => null, new VisitLatch(), () => true)).toBe(4);
    const latch = new VisitLatch();
    latch.update(DT, 'craps');
    latch.did('dice');
    expect(latch.may('dice')).toBe(false);
    latch.again('dice');
    expect(latch.may('dice')).toBe(true);
  });

  it('a blackjack table or the poker room is one visit across its seats', () => {
    expect(visitKey('bj1s3')).toBe('bj1');
    expect(visitKey('bj1s4')).toBe('bj1');
    expect(visitKey('pk2')).toBe('poker');
    expect(visitKey('craps')).toBe('craps');
  });
});

// --- The player in VR at a table -------------------------------------------------------

type Handler = (e: { code: string; target: unknown; preventDefault(): void }) => void;
const listeners: Record<string, Handler[]> = {};
const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener ??= (type: string, fn: Handler) => (listeners[type] ??= []).push(fn);
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
g.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };

const { Player, REACH_RADIUS, RADIUS, noPushBack } = await import('../src/client/player');
type PlayerT = InstanceType<typeof Player>;

/** A craps-sized table (rail at z = ±0.85) and a stool at the seated distance behind the +Z rail. */
const STOOL_Z = 0.85 + REACH_RADIUS + 0.36;
function room() {
  const w = new World();
  w.addWalkable(-6, 6, -6, 6);
  w.addBox(0, 0, 3.75, 1.7, 0, 'table');
  w.addSeat(1.2, STOOL_Z, 0.26, 0.72, Math.PI, 'table stool');
  return w;
}

interface Rig {
  p: PlayerT;
  cam: THREE.PerspectiveCamera;
  pads: { handedness: string; gamepad: { axes: number[]; buttons: { pressed: boolean; value: number }[] } }[];
}

function make(): Rig {
  const cam = new THREE.PerspectiveCamera();
  const renderer = { xr: { isPresenting: true, addEventListener() {} }, domElement: {} } as unknown as THREE.WebGLRenderer;
  const p = new Player(cam, renderer, room());
  const pad = (h: string) => ({ handedness: h, gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })) } });
  cam.position.set(0, 1.65, 0);
  return { p, cam, pads: [pad('left'), pad('right')] };
}
const ia = (r: Rig) => ({ gamepads: () => r.pads }) as never;
const stick = (r: Rig, x: number, y: number) => {
  r.pads[0].gamepad.axes[2] = x;
  r.pads[0].gamepad.axes[3] = y;
};
const head = (r: Rig) => {
  r.p.rig.updateMatrixWorld(true);
  return r.cam.getWorldPosition(new THREE.Vector3());
};
/** Runs frames; returns the rig's largest single-frame move and how far it went (x, z). */
function frames(r: Rig, secs: number, each?: (t: number) => void) {
  const p0 = r.p.rig.position.clone();
  let prev = p0.clone(),
    maxStep = 0,
    maxSpeedJump = 0,
    lastV = 0;
  for (let t = 0; t < secs; t += DT) {
    each?.(t);
    r.p.update(DT, ia(r));
    const now = r.p.rig.position;
    const d = Math.hypot(now.x - prev.x, now.z - prev.z);
    maxStep = Math.max(maxStep, d);
    maxSpeedJump = Math.max(maxSpeedJump, Math.abs(d / DT - lastV));
    lastV = d / DT;
    prev = now.clone();
  }
  return { maxStep, maxSpeedJump, dx: prev.x - p0.x, dz: prev.z - p0.z };
}
/** Walks up to the +Z rail at x and stops there. */
function walkUp(r: Rig, x = 0.3) {
  r.p.place({ id: 't', label: '', position: new THREE.Vector3(x, 0, 3), yaw: 0, pitch: 0, eye: 1.65 });
  stick(r, 0, -0.8);
  frames(r, 3);
  stick(r, 0, 0);
  frames(r, 1);
}

describe('Player: up against the table, nothing pushes you back', () => {
  it('walking up and stopping engages you at the rail', () => {
    const r = make();
    const evs: string[] = [];
    r.p.onStation = (ev) => evs.push(ev);
    walkUp(r);
    expect(head(r).z - 0.85).toBeCloseTo(REACH_RADIUS, 2);
    expect(r.p.station.engaged?.kind).toBe('table');
    expect(evs).toEqual(['engage']);
  });

  it('leaning 25 cm over the felt, then stick drift (forward or back) and a sideways shuffle: the body is never pushed back', () => {
    const r = make();
    walkUp(r);
    const z0 = r.p.rig.position.z;
    r.cam.position.z -= 0.25; // lean in over the table (head-tracked, not locomotion)
    expect(frames(r, 1).maxStep).toBe(0);
    // A drifting stick, past the normal dead zone, back and forward.
    stick(r, 0.04, 0.2);
    expect(frames(r, 2).maxStep).toBe(0);
    stick(r, -0.05, -0.25);
    expect(frames(r, 2).maxStep).toBe(0);
    // A deliberate shuffle along the rail: you move sideways, still leaning, not back.
    stick(r, 0.7, 0);
    const s = frames(r, 0.8);
    stick(r, 0, 0);
    frames(r, 0.5);
    expect(s.dx).toBeGreaterThan(0.25);
    expect(Math.abs(r.p.rig.position.z - z0)).toBeLessThan(1e-6);
    expect(head(r).z).toBeLessThan(0.85); // the head is still over the felt
    expect(r.p.station.engaged).not.toBeNull();
  });

  it('before: the same lean and drift pushed you back the whole lean in one frame', () => {
    // The old step, from the head: world.move from a head inside the table snaps it to the rail.
    const w = room();
    const leanZ = 0.85 + REACH_RADIUS - 0.25;
    const [, nz] = w.move(0.3, leanZ, 0, 0.003, RADIUS, false, REACH_RADIUS);
    expect(nz - leanZ).toBeGreaterThan(0.24);
    // Now: steps are measured from the body (the head leaned back out of the table).
    const [, bz] = w.leanOut(0.3, leanZ, RADIUS, REACH_RADIUS);
    expect(bz).toBeCloseTo(0.85 + REACH_RADIUS, 6);
  });

  it("a deliberate walk away releases you, and the walk eases in (no jump)", () => {
    const r = make();
    const evs: string[] = [];
    r.p.onStation = (ev) => evs.push(ev);
    walkUp(r);
    r.cam.position.z -= 0.2;
    stick(r, 0, 0.6);
    // Held under INTENT.hold: still there.
    expect(frames(r, INTENT.hold * 0.7).maxStep).toBe(0);
    const w = frames(r, 1.5);
    expect(w.dz).toBeGreaterThan(0.5);
    expect(evs).toEqual(['engage', 'release']);
    // Speed changes at most like the normal walk's ease (no snap): < 0.2 m/s per frame.
    expect(w.maxSpeedJump).toBeLessThan(0.2);
    expect(w.maxStep).toBeLessThan(0.03);
  });

  it('turning still works while engaged', () => {
    const r = make();
    walkUp(r);
    const yaw = r.p.rig.rotation.y;
    r.pads[1].gamepad.axes[2] = 1;
    frames(r, 0.1);
    r.pads[1].gamepad.axes[2] = 0;
    expect(Math.abs(r.p.rig.rotation.y - yaw)).toBeGreaterThan(0.4);
    expect(r.p.station.engaged).not.toBeNull();
  });

  it('a teleport releases at once', () => {
    const r = make();
    walkUp(r);
    r.p.teleportTo(new THREE.Vector3(3, 0, 4));
    expect(r.p.station.engaged).toBeNull();
  });

  it("people don't shove you while you play: nudges are ignored and their push-back is taken out of your step", () => {
    const r = make();
    walkUp(r);
    const z0 = r.p.rig.position.z;
    r.p.nudge(0, 0.4);
    expect(frames(r, 0.5).maxStep).toBe(0);
    expect(r.p.rig.position.z).toBe(z0);
    // Somebody right behind-and-beside you: the people step would push you back out of them.
    r.p.bodies = (_x, _z, dx, dz, out) => {
      out.dx = dx * 0.5;
      out.dz = dz + 0.03;
    };
    stick(r, 0.8, 0);
    frames(r, 0.6);
    expect(r.p.rig.position.z - z0).toBeLessThan(1e-6);
    expect(noPushBack(1, 0, 0.5, 0.3)).toEqual([0.5, 0.3]);
    expect(noPushBack(0, -1, 0, 0.2)).toEqual([0, 0]);
    // At the rail (normal +Z), walking along it: slowed, but not pushed away from the table.
    expect(noPushBack(1, 0, 0.5, 0.3, 0, 1)).toEqual([0.5, 0]);
    // Walking away from it: you go as far as you asked, no further.
    expect(noPushBack(0, 1, 0, 1.4, 0, 1)).toEqual([0, 1]);
  });
});

describe('Player: sitting down on the stool behind you', () => {
  it('stepping back off the rail onto the stool no longer slides you 0.19 m to the seated distance', () => {
    /** At the rail at x (walked up at 0.3, then along it), a deliberate small step back; returns the rig. */
    const stepBack = (x: number) => {
      const r = make();
      walkUp(r, 0.3);
      const dir = Math.sign(x - 0.3);
      stick(r, 0.7 * dir, 0);
      frames(r, 3, () => (r.p.rig.position.x - x) * dir > 0 && stick(r, 0, 0));
      stick(r, 0, 0);
      frames(r, 0.5);
      expect(r.p.stool).toBeNull();
      const z0 = r.p.rig.position.z;
      stick(r, 0, 0.55); // held: it's meant
      const s = frames(r, 0.8);
      stick(r, 0, 0);
      const after = frames(r, 1);
      return { r, back: r.p.rig.position.z - z0, maxStep: Math.max(s.maxStep, after.maxStep) };
    };
    const onto = stepBack(1.2);
    const plain = stepBack(-0.6);
    expect(onto.r.p.stool?.kind).toBe('table stool');
    expect(plain.r.p.stool).toBeNull();
    // Sitting down moves you no further than the same step anywhere else (it used to add ~0.1-0.19 m in a snap).
    expect(Math.abs(onto.back - plain.back)).toBeLessThan(0.01);
    expect(onto.maxStep).toBeLessThan(0.025);
    // ...and seated, you stay on your stool (engaged) when you lean in over the felt, drift or no drift.
    const r = onto.r;
    frames(r, 1);
    expect(r.p.station.engaged?.seat).toBe(true);
    const stool = r.p.stool;
    r.cam.position.z -= 0.4;
    stick(r, 0.05, 0.2);
    expect(frames(r, 1.5).maxStep).toBe(0);
    expect(r.p.stool).toBe(stool);
  });

  it('before: walking from the rail onto the stool, the seated radius pushed you back in one step', () => {
    const w = room();
    const railZ = 0.85 + REACH_RADIUS;
    const [, nz] = w.move(1.2, railZ + 0.1, 0, 0.01, RADIUS, false, RADIUS);
    expect(nz - (railZ + 0.11)).toBeGreaterThan(0.08);
  });
});
