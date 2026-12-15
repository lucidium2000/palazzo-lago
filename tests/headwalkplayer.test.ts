import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../src/client/world';
import type { LocoPart } from '../src/client/locofallback';

// --- Walking in place through the real Player (updateXR), hand tracking only -------------------

const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener ??= () => {};
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
g.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
const { Player, REACH_RADIUS } = await import('../src/client/player');

const DT = 1 / 72;
const TAU = Math.PI * 2;

/** Hand tracking, no controller: xrlocoinput.ts as the player sees it (the left thumb can walk). */
function handsOnly() {
  const s = { hands: true, noCtl: false, thumb: null as LocoPart | null };
  const loco = {
    sources: () => [],
    read: () => s.thumb,
    handsOnly: () => s.hands,
    noControllers: () => s.hands || s.noCtl,
    hintMethod: () => (s.hands ? 'thumb' : null),
    thumb: { jumped: false },
  };
  return { s, loco };
}

function make(world?: World) {
  const cam = new THREE.PerspectiveCamera();
  let w = world;
  if (!w) {
    w = new World();
    w.addWalkable(-40, 40, -40, 40);
  }
  const renderer = { xr: { isPresenting: true, addEventListener() {} }, domElement: {} } as unknown as THREE.WebGLRenderer;
  const p = new Player(cam, renderer, w);
  p.comfort.walkInPlace = true;
  const h = handsOnly();
  p.xrLoco = h.loco as never;
  cam.position.set(0, 1.65, 0);
  const ia = { gamepads: () => [] } as never;
  let t = 0;
  /** Runs `secs` of frames; `pose(t)` sets the headset (local) each frame. Returns the head's world travel. */
  const run = (secs: number, pose?: (t: number) => void) => {
    const h0 = head();
    const speeds: number[] = [];
    for (let s = 0; s < secs - 1e-9; s += DT) {
      t += DT;
      pose?.(t);
      p.update(DT, ia);
      speeds.push(p.speed);
    }
    // Over the floor only (the bob itself moves the head up and down).
    return { d: head().sub(h0).setY(0), speeds };
  };
  const head = () => {
    p.rig.updateMatrixWorld(true);
    return cam.getWorldPosition(new THREE.Vector3());
  };
  /** Walking in place: a bob of `p2p` m at `f` steps/s (with the head's small natural pitch wobble). */
  const bob = (f: number, p2p: number, extra?: (t: number) => void) => (tt: number) => {
    const w = TAU * f * tt;
    cam.position.y = 1.65 + (p2p / 2) * Math.sin(w);
    cam.rotation.x = 0.02 * Math.sin(w + 0.4);
    extra?.(tt);
  };
  const still = () => {
    cam.position.y = 1.65;
    cam.rotation.x = 0;
  };
  return { p, cam, h, run, head, bob, still, now: () => t };
}

describe('Player: walking in place (hand tracking only)', () => {
  it('bobbing at 1.7 steps/s walks you where you look; stopping stops you within half a second', () => {
    const r = make();
    r.cam.rotation.set(0, Math.PI / 2, 0, 'YXZ'); // looking toward -X
    const walk = r.run(4, r.bob(1.75, 0.03)); // 7 whole steps
    expect(walk.d.x).toBeLessThan(-2.5);
    expect(Math.abs(walk.d.z)).toBeLessThan(0.15);
    expect(r.p.speed).toBeGreaterThan(0.9);
    expect(r.p.speed).toBeLessThan(1.5);
    expect(r.p.moveDir.x).toBeCloseTo(-1, 2);
    // Stop bobbing (at the end of a whole cycle, so the head is level).
    const stop = r.run(1, r.still);
    expect(stop.speeds[Math.round(0.5 / DT)]).toBeLessThan(0.15);
    expect(r.p.speed).toBeLessThan(0.01);
    // The camera was never moved or turned by the game: only the rig slid over the floor.
    expect(r.cam.position.x).toBe(0);
    expect(r.cam.position.z).toBe(0);
    expect(r.p.rig.rotation.y).toBe(0);
    expect(r.p.rig.position.y).toBeCloseTo(0, 6);
  });

  it('bobbing fast and hard runs', () => {
    const r = make();
    r.run(3, r.bob(2.8, 0.04));
    expect(r.p.speed).toBeGreaterThan(2.7);
  });

  it('comfort setting off, or a controller instead of hands: no walking in place', () => {
    const off = make();
    off.p.comfort.walkInPlace = false;
    expect(off.run(3, off.bob(1.8, 0.03)).d.length()).toBe(0);
    const ctl = make();
    ctl.h.s.hands = false;
    expect(ctl.run(3, ctl.bob(1.8, 0.03)).d.length()).toBe(0);
    expect(ctl.p.locoHint()).toBeNull();
    // A Bluetooth game controller in use: it stands down for a while.
    const pad = make();
    pad.p.padLoco.moveY = -1;
    pad.run(0.2);
    pad.p.padLoco.moveY = 0;
    const d = pad.run(2, pad.bob(1.8, 0.03)).d;
    expect(pad.p.speed).toBeLessThan(0.01);
    expect(d.length()).toBeLessThan(0.5); // (the pad's own push easing out)
  });

  it('glasses that see no hands while you walk (arms at your sides, out of view), no controller: still walks; and the check says why when it is off', () => {
    const r = make();
    r.h.s.hands = false;
    r.h.s.noCtl = true;
    expect(r.p.headWalkWhy()).toBeNull();
    expect(r.run(4, r.bob(1.75, 0.03)).d.length()).toBeGreaterThan(2.5);
    const c = make();
    c.h.s.hands = false;
    expect(c.p.headWalkWhy()).toMatch(/controller/);
    c.p.headTracked = false;
    c.h.s.noCtl = true;
    expect(c.p.headWalkWhy()).toMatch(/position/);
    c.p.comfort.walkInPlace = false;
    expect(c.p.headWalkWhy()).toMatch(/off/);
  });

  it('the first-time hint says how', () => {
    const r = make();
    expect(r.p.locoHint()?.key).toBe('walk-bob');
    r.p.comfort.walkInPlace = false;
    expect(r.p.locoHint()?.key).toBe('walk-thumb');
  });

  it('really walking in the room (the head travels): the rig stays put', () => {
    const r = make();
    const walk = r.run(3, r.bob(1.8, 0.04, (t) => (r.cam.position.z = -0.9 * t)));
    expect(r.p.rig.position.length()).toBe(0);
    expect(walk.d.z).toBeCloseTo(-0.9 * 3, 1);
  });

  it('nodding, a dip, crouching down: no walking', () => {
    const r = make();
    const nod = r.run(3, (t) => {
      const p = 0.2 * Math.sin(TAU * 2 * t);
      r.cam.rotation.x = p;
      r.cam.position.y = 1.65 + 0.09 * Math.sin(p);
    });
    const dip = r.run(2, (t) => (r.cam.position.y = 1.65 - (t > 3.5 && t < 4 ? 0.04 * Math.sin((Math.PI * (t - 3.5)) / 0.5) : 0)));
    const crouch = r.run(3, (t) => (r.cam.position.y = 1.65 - 0.5 * Math.min(1, Math.max(0, t - 5.5) / 0.6)));
    expect(nod.d.length() + dip.d.length() + crouch.d.length()).toBe(0);
  });

  it('the left thumb still walks (and wins) while walking in place is on', () => {
    const r = make();
    r.h.s.thumb = { moveX: 0, moveY: -1, turnX: 0, gait: 'walk', walkK: 1 };
    const d = r.run(2).d;
    expect(d.z).toBeLessThan(-1.5);
  });

  it('a brief glance aside keeps your course; a lasting look turns it', () => {
    const r = make();
    r.run(2, r.bob(1.8, 0.03));
    const turn = (yaw: number) => (t: number) => {
      r.bob(1.8, 0.03)(t);
      r.cam.rotation.y = yaw;
    };
    // Glance 45 degrees left for 0.4 s: still walking -Z.
    r.run(0.4, turn(Math.PI / 4));
    expect(Math.abs(r.p.moveDir.x)).toBeLessThan(0.05);
    r.run(0.5, turn(0));
    // Look 90 degrees left for 2 s: now walking -X.
    r.run(2, turn(Math.PI / 2));
    expect(r.p.moveDir.x).toBeLessThan(-0.95);
  });

  it('on a stool: bobbing never walks you off it', () => {
    const w = new World();
    w.addWalkable(-6, 6, -6, 6);
    w.addSeat(0, 0, 0.26, 0.72, 0, 'bar stool');
    const r = make(w);
    r.run(0.5);
    expect(r.p.stool).not.toBeNull();
    r.run(4, r.bob(1.8, 0.03));
    expect(r.p.stool).not.toBeNull();
    expect(r.p.rig.position.length()).toBe(0);
  });

  it('at a table: a few bobs while you play leave you there; facing the felt you stay at the rail', () => {
    const w = new World();
    w.addWalkable(-6, 6, -6, 6);
    w.addBox(0, 0, 3.75, 1.7, 0, 'table');
    const r = make(w);
    // Walk up to the +Z rail (looking -Z) with the thumb, and stop.
    r.p.place({ id: 't', label: '', position: new THREE.Vector3(0.3, 0, 3), yaw: 0, pitch: 0, eye: 1.65 });
    r.h.s.thumb = { moveX: 0, moveY: -1, turnX: 0, gait: 'walk', walkK: 1 };
    r.run(3);
    r.h.s.thumb = null;
    r.run(1.5);
    expect(r.p.station.engaged?.kind).toBe('table');
    expect(r.head().z - 0.85).toBeCloseTo(REACH_RADIUS, 2);
    const at = r.p.rig.position.clone();
    // Bouncing to the music for a second and a half: strict detection plus the station's gate.
    r.run(1.5, r.bob(2, 0.03));
    expect(r.p.rig.position.distanceTo(at)).toBe(0);
    // Keep bobbing, facing the felt: the table holds you; you're still playing there.
    r.run(2, r.bob(2, 0.03));
    expect(r.p.rig.position.z).toBeGreaterThan(at.z - 1e-6);
    expect(r.p.station.engaged).not.toBeNull();
    // Turn round (a lasting look) and walk in place: you walk away from the table.
    r.run(4, (t) => {
      r.bob(2, 0.03)(t);
      r.cam.rotation.y = Math.PI;
    });
    expect(r.head().z).toBeGreaterThan(1.5);
  });
});

describe('Player: walking with the thumb (hand tracking only)', () => {
  it('walking in place is off by default now; a saved "on" from before the thumb is dropped, a new one kept', async () => {
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const was = g.localStorage;
    g.localStorage = ls;
    try {
      const { loadComfort, saveComfort } = await import('../src/client/player');
      expect(loadComfort().walkInPlace).toBe(false);
      // Saved by an older build (everything saved, walking in place on by default).
      store.set('palazzo-lago.comfort', JSON.stringify({ walkInPlace: true, vignette: false }));
      const old = loadComfort();
      expect(old.walkInPlace).toBe(false);
      expect(old.vignette).toBe(false);
      // Switched on in the VR menu since: kept.
      saveComfort({ ...old, walkInPlace: true });
      expect(loadComfort().walkInPlace).toBe(true);
      saveComfort({ ...old, walkInPlace: false });
      expect(loadComfort().walkInPlace).toBe(false);
    } finally {
      g.localStorage = was;
    }
  });

  it('a sidestep moves you sideways to where you look, and stops when the thumb does', () => {
    const r = make();
    r.p.comfort.walkInPlace = false;
    // Looking toward -X (yaw +90°): right of you is -Z... thumb right sidesteps that way.
    r.cam.rotation.set(0, Math.PI / 2, 0, 'YXZ');
    r.h.s.thumb = { moveX: 1, moveY: 0, turnX: 0, gait: 'walk', walkK: 1 };
    const d = r.run(1.5).d;
    expect(d.z).toBeLessThan(-0.8);
    expect(Math.abs(d.x)).toBeLessThan(0.05);
    r.h.s.thumb = null;
    r.run(0.4);
    expect(r.p.speed).toBeLessThan(0.05);
    // Diagonal forward-left: both.
    r.cam.rotation.set(0, 0, 0, 'YXZ');
    r.h.s.thumb = { moveX: -Math.SQRT1_2, moveY: -Math.SQRT1_2, turnX: 0, gait: 'run', walkK: 1 };
    const g2 = r.run(1).d;
    expect(g2.x).toBeLessThan(-0.5);
    expect(g2.z).toBeLessThan(-0.5);
    expect(Math.abs(g2.x / g2.z)).toBeCloseTo(1, 1);
  });

  it('a squeeze jumps (not while playing at a station)', () => {
    const r = make();
    r.p.comfort.walkInPlace = false;
    const spy = { n: 0 };
    const orig = r.p.jump.bind(r.p);
    r.p.jump = () => {
      spy.n++;
      orig();
    };
    (r.h.loco.thumb as { jumped: boolean }).jumped = true;
    r.run(DT);
    expect(spy.n).toBe(1);
  });
});
