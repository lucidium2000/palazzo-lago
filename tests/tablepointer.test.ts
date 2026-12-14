import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDom, fakeElement } from './helpers/fakedom';
import { Bankroll } from '../src/rules/bankroll';
import { SeededRng } from '../src/rules/rng';
import { CallDesk } from '../src/client/craps/calldesk';
import { CALL_MENU, type CrapsCall } from '../src/rules/crapscalls';
import type { Control } from '../src/client/hud';
import type { Interaction as InteractionT, Interactable } from '../src/client/interaction';
import type * as TP from '../src/client/tablepointer';
import type { BlackjackPlay as BlackjackPlayT } from '../src/client/blackjackplay';

/**
 * The table pointer (tablepointer.ts, interaction.ts): on at betting / card
 * tables in VR, a gold ray from controllers, raised hands and transient
 * pointers that reaches only the table's targets, a panel of the table's
 * controls, chips chosen on the palm, and no personal chip stacks.
 */

let tp: typeof TP;
let Interaction: typeof import('../src/client/interaction').Interaction;
let BlackjackPlay: typeof import('../src/client/blackjackplay').BlackjackPlay;
let bjMod: typeof import('../src/client/blackjackplay');
let pit: typeof import('../src/client/pit');
let ChipRail: typeof import('../src/client/chiprail').ChipRail;
let pokerplay: typeof import('../src/client/pokerplay');
let pokerroom: typeof import('../src/client/pokerroom');

beforeAll(async () => {
  installFakeDom();
  tp = await import('../src/client/tablepointer');
  ({ Interaction } = await import('../src/client/interaction'));
  bjMod = await import('../src/client/blackjackplay');
  BlackjackPlay = bjMod.BlackjackPlay;
  pit = await import('../src/client/pit');
  ({ ChipRail } = await import('../src/client/chiprail'));
  pokerplay = await import('../src/client/pokerplay');
  pokerroom = await import('../src/client/pokerroom');
});

afterEach(() => vi.restoreAllMocks());

const noSound = new Proxy({}, { get: () => () => {} }) as never;

// ---------------------------------------------------------------------------
// A headset: an Interaction with fake XR controllers
// ---------------------------------------------------------------------------

function rigUp() {
  const scene = new THREE.Scene();
  const rig = new THREE.Group();
  scene.add(rig);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.01, 50);
  rig.add(camera);
  const ctrls: THREE.Group[] = [];
  const renderer = { xr: { isPresenting: true, getController: (i: number) => (ctrls[i] ??= new THREE.Group()) } };
  const dom = fakeElement() as unknown as HTMLElement;
  const ia = new Interaction(dom, camera, renderer as unknown as THREE.WebGLRenderer, rig);
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const connect = (i: number, data: Record<string, unknown>) => ctrls[i].dispatchEvent({ type: 'connected', data } as never);
  const aim = (i: number, from: THREE.Vector3, to: THREE.Vector3) => {
    const c = ctrls[i];
    c.position.copy(from);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), to.clone().sub(from).normalize());
    c.updateMatrixWorld(true);
  };
  /** Frames at 72 Hz. */
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) {
      now += 1000 / 72;
      scene.updateMatrixWorld(true);
      ia.update();
    }
  };
  /** A press: down (selectstart), a frame, up (select, selectend). */
  const press = (i: number) => {
    ctrls[i].dispatchEvent({ type: 'selectstart' } as never);
    frames(2);
    ctrls[i].dispatchEvent({ type: 'select' } as never);
    ctrls[i].dispatchEvent({ type: 'selectend' } as never);
  };
  return { scene, rig, camera, ctrls, ia, connect, aim, frames, press };
}

/** A flat target at `at` facing up (a felt) or toward +z (a button). */
function slab(at: THREE.Vector3, size = 0.2, up = true): THREE.Mesh {
  const g = new THREE.PlaneGeometry(size, size);
  if (up) g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  m.position.copy(at);
  m.updateMatrixWorld(true);
  return m;
}

describe('when it is on', () => {
  it('only in VR, set to auto, at blackjack, poker, craps or roulette (and a baccarat if one comes)', () => {
    for (const st of ['bj0s3', 'bj1s0', 'pk2', 'craps', 'roulette', 'baccarat']) expect(tp.tablePointerActive({ xr: true, pref: 'auto', station: st })).toBe(true);
    for (const st of [null, 'bar', 'piano', 'slot3', 'piggy', 'table#4', 'lane2', 'arcade-claw']) expect(tp.tablePointerActive({ xr: true, pref: 'auto', station: st })).toBe(false);
    expect(tp.tablePointerActive({ xr: false, pref: 'auto', station: 'bj0s3' })).toBe(false);
    expect(tp.tablePointerActive({ xr: true, pref: 'off', station: 'craps' })).toBe(false);
    // A comfort file from before the setting existed: auto.
    expect(tp.tablePointerActive({ xr: true, pref: undefined, station: 'roulette' })).toBe(true);
  });
});

describe('the ray', () => {
  it('a controller: pointing at a felt hovers it, the trigger presses it; the floor and other things are out of its reach', () => {
    const h = rigUp();
    const pressed: string[] = [];
    const hovered: (string | null)[] = [];
    const felt = slab(new THREE.Vector3(0, 0.76, -0.6), 0.4);
    const floor = slab(new THREE.Vector3(0, 0, -2), 4);
    const person = slab(new THREE.Vector3(0.8, 1.0, -0.8), 0.3, false);
    h.scene.add(felt, floor, person);
    h.ia.register({ object: felt, kind: 'surface', felt: true, onSelect: () => pressed.push('felt'), onHover: (e) => hovered.push(e ? 'felt' : null) });
    h.ia.register({ object: floor, kind: 'floor', onSelect: () => pressed.push('floor') });
    h.ia.register({ object: person, onSelect: () => pressed.push('person') });
    h.ia.tableMode = () => true;
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
    const hand = new THREE.Vector3(0.15, 1.0, -0.2);
    h.aim(0, hand, new THREE.Vector3(0, 0.76, -0.6));
    h.frames(3);
    expect(hovered.at(-1)).toBe('felt');
    const rays = h.ia.tableRays();
    expect(rays).toHaveLength(1);
    expect(rays[0].on).toBeTruthy();
    // The gold ray and its dot are drawn.
    const line = h.scene.getObjectByName('table-pointer-ray')!;
    const dot = h.scene.getObjectByName('table-pointer-dot')!;
    expect(line.visible).toBe(true);
    expect(dot.visible).toBe(true);
    h.press(0);
    expect(pressed).toEqual(['felt']);
    // At the floor (far) and at a person: nothing.
    h.aim(0, hand, new THREE.Vector3(1.5, 0, -2.5));
    h.frames(30);
    h.press(0);
    h.aim(0, hand, new THREE.Vector3(0.8, 1.0, -0.8));
    h.frames(30);
    h.press(0);
    expect(pressed).toEqual(['felt']);
    // A pointable panel is in reach.
    const panel = slab(new THREE.Vector3(-0.3, 1.0, -0.5), 0.3, false);
    h.scene.add(panel);
    h.ia.register({ object: panel, pointable: true, onSelect: () => pressed.push('panel') });
    h.aim(0, hand, new THREE.Vector3(-0.3, 1.0, -0.5));
    h.frames(30);
    h.press(0);
    expect(pressed).toEqual(['felt', 'panel']);
  });

  it('off (away from the tables, hands only): no ray, no presses, nothing hovered', () => {
    const h = rigUp();
    const pressed: string[] = [];
    const felt = slab(new THREE.Vector3(0, 0.76, -0.6), 0.4);
    h.scene.add(felt);
    h.ia.register({ object: felt, kind: 'surface', felt: true, onSelect: () => pressed.push('felt') });
    h.ia.lasersOn = () => false;
    h.ia.tableMode = () => false;
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
    h.aim(0, new THREE.Vector3(0.15, 1.0, -0.2), new THREE.Vector3(0, 0.76, -0.6));
    h.frames(5);
    h.press(0);
    expect(pressed).toEqual([]);
    expect(h.scene.getObjectByName('table-pointer-ray')!.visible).toBe(false);
  });

  it('a tracked hand: live only raised and pointing forward; a pinch presses what it was on as the pinch began', () => {
    const h = rigUp();
    h.camera.position.set(0, 1.2, 0);
    const pressed: string[] = [];
    const felt = slab(new THREE.Vector3(0, 0.76, -0.6), 0.4);
    h.scene.add(felt);
    h.ia.register({ object: felt, kind: 'surface', felt: true, onSelect: () => pressed.push('felt') });
    h.ia.tableMode = () => true;
    h.ia.surfaceY = () => 0.76;
    h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
    // Resting at your side, pointing at the floor: not live.
    h.aim(1, new THREE.Vector3(0.25, 0.45, 0), new THREE.Vector3(0.25, 0, -0.2));
    h.frames(20);
    expect(h.ia.tableRays()).toHaveLength(0);
    h.press(1);
    // Resting on the felt: not live.
    h.aim(1, new THREE.Vector3(0.1, 0.78, -0.4), new THREE.Vector3(0, 0.76, -0.6));
    h.frames(20);
    expect(h.ia.tableRays()).toHaveLength(0);
    expect(pressed).toEqual([]);
    // Raised and pointing at the felt: live after a moment, then the pinch presses.
    h.aim(1, new THREE.Vector3(0.15, 1.0, -0.25), new THREE.Vector3(0, 0.76, -0.6));
    h.frames(1);
    expect(h.ia.tableRays()).toHaveLength(0);
    h.frames(20);
    expect(h.ia.tableRays()).toHaveLength(1);
    h.ctrls[1].dispatchEvent({ type: 'selectstart' } as never);
    // The hand jerks off the felt as it pinches: the press still lands where it began.
    h.aim(1, new THREE.Vector3(0.15, 1.0, -0.25), new THREE.Vector3(1.5, 1.2, -0.6));
    h.frames(3);
    h.ctrls[1].dispatchEvent({ type: 'select' } as never);
    h.ctrls[1].dispatchEvent({ type: 'selectend' } as never);
    expect(pressed).toEqual(['felt']);
  });

  it('aiming (a controller, or a hand raised and pointing) is not signalling: hand signals wait while a hand works the pointer', () => {
    const h = rigUp();
    h.camera.position.set(0, 1.2, 0);
    h.ia.tableMode = () => true;
    h.ia.surfaceY = () => 0.76;
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'left' });
    h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
    h.aim(0, new THREE.Vector3(-0.2, 0.9, -0.3), new THREE.Vector3(0, 0.76, -0.6));
    // The hand down at the felt (tapping, waving): not aiming.
    h.aim(1, new THREE.Vector3(0.1, 0.78, -0.4), new THREE.Vector3(0, 0.76, -0.6));
    h.frames(20);
    expect(h.ia.tableAiming('left')).toBe(true);
    expect(h.ia.tableAiming('right')).toBe(false);
    // Raised and pointing (at the panel): aiming.
    h.aim(1, new THREE.Vector3(0.15, 1.0, -0.25), new THREE.Vector3(0.5, 0.9, -0.4));
    h.frames(20);
    expect(h.ia.tableAiming('right')).toBe(true);
    // Away from the tables: nothing is.
    h.ia.tableMode = () => false;
    expect(h.ia.tableAiming('left')).toBe(false);
  });

  it('a hand ray is steadied: tremor is damped, a real turn follows quickly', () => {
    const s = new tp.RaySmoother();
    const o = new THREE.Vector3(0, 1, 0);
    s.update(1 / 72, o, new THREE.Vector3(0, 0, -1), tp.POINTER.hand);
    let maxDev = 0;
    for (let i = 0; i < 72; i++) {
      // ±1.5° of jitter.
      const j = new THREE.Vector3(Math.sin(i * 2.3) * 0.026, Math.cos(i * 3.1) * 0.026, -1).normalize();
      s.update(1 / 72, o, j, tp.POINTER.hand);
      maxDev = Math.max(maxDev, s.dir.angleTo(new THREE.Vector3(0, 0, -1)));
    }
    expect(THREE.MathUtils.radToDeg(maxDev)).toBeLessThan(0.9);
    // Turn 40° and hold: within ~0.25 s it's there.
    const to = new THREE.Vector3(Math.sin(0.7), 0, -Math.cos(0.7));
    for (let i = 0; i < 18; i++) s.update(1 / 72, o, to, tp.POINTER.hand);
    expect(THREE.MathUtils.radToDeg(s.dir.angleTo(to))).toBeLessThan(3);
  });

  it('a gaze-and-pinch transient pointer (Android XR): it appears with the pinch and its select presses the target', () => {
    const h = rigUp();
    h.camera.position.set(0, 1.6, 0);
    const pressed: string[] = [];
    const felt = slab(new THREE.Vector3(0, 0.9, -1.0), 0.3);
    h.scene.add(felt);
    h.ia.register({ object: felt, kind: 'surface', felt: true, onSelect: () => pressed.push('felt') });
    h.ia.tableMode = () => true;
    // Two tracked hands in slots 0 and 1, the transient source in slot 2.
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'left', hand: {} });
    h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
    const src = { targetRayMode: 'transient-pointer', handedness: 'none' };
    h.connect(2, src);
    h.aim(2, new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 0.9, -1.0));
    h.ctrls[2].dispatchEvent({ type: 'selectstart' } as never);
    h.frames(2);
    // Pressed on a target: not a walk (xrlocoinput.ts asks this).
    expect(h.ia.tableBusySource(src)).toBe(true);
    h.ctrls[2].dispatchEvent({ type: 'select' } as never);
    h.ctrls[2].dispatchEvent({ type: 'selectend' } as never);
    h.ctrls[2].dispatchEvent({ type: 'disconnected' } as never);
    expect(pressed).toEqual(['felt']);
  });

  it('at a table a pointing finger no longer bets on the felt (buttons still take a poke)', () => {
    const h = rigUp();
    const pressed: string[] = [];
    const felt = slab(new THREE.Vector3(0, 0.76, -0.5), 0.4);
    const button = slab(new THREE.Vector3(0.3, 1.0, -0.4), 0.05, false);
    h.scene.add(felt, button);
    h.ia.register({ object: felt, kind: 'surface', felt: true, pokeable: true, onSelect: () => pressed.push('felt') });
    h.ia.register({ object: button, onSelect: () => pressed.push('button') });
    let tip = new THREE.Vector3(0, 0.82, -0.5);
    h.ia.pokers = () => [{ id: 'right', tip: tip.clone(), extended: true, pointing: true }];
    h.ia.tableMode = () => true;
    h.frames(1);
    for (let i = 0; i < 8; i++) {
      tip = tip.clone().setY(tip.y - 0.012);
      h.frames(1);
    }
    expect(pressed).toEqual([]);
    expect(h.ia.fingerHover('right')).toBeNull();
    // Poke the button (from in front).
    tip = new THREE.Vector3(0.3, 1.0, -0.35);
    h.frames(1);
    for (let i = 0; i < 6; i++) {
      tip = tip.clone().setZ(tip.z - 0.012);
      h.frames(1);
    }
    expect(pressed).toEqual(['button']);
    // Away from the tables: the felt takes the point again.
    h.ia.tableMode = () => false;
    tip = new THREE.Vector3(0, 0.82, -0.5);
    h.frames(40);
    for (let i = 0; i < 8; i++) {
      tip = tip.clone().setY(tip.y - 0.012);
      h.frames(1);
    }
    expect(pressed).toEqual(['button', 'felt']);
  });
});

describe('the panel', () => {
  const ctl = (id: string, kind?: Control['kind'], extra: Partial<Control> = {}): Control => ({ id, label: id.toUpperCase(), kind, onPress: () => {}, ...extra });

  it('chips are chosen on the palm, not the panel; a slider becomes − / + buttons that move the amount', () => {
    let raiseTo = 20;
    const cs = tp.pointerControls([
      ctl('chip5', 'chip'),
      ctl('chip25', 'chip'),
      ctl('pkfold', 'primary'),
      { id: 'pkslider', label: '', kind: 'slider', min: 20, max: 520, step: 5, value: raiseTo, onPress: () => {}, onInput: (v) => (raiseTo = v) },
      ctl('pkraise'),
    ]);
    expect(cs.map((c) => c.id)).toEqual(['pkfold', 'pkslider-', 'pkslider+', 'pkraise']);
    expect(cs[1].disabled).toBe(true);
    cs[2].onPress();
    expect(raiseTo).toBe(20 + tp.raiseStep(20, 520, 5));
    expect(tp.raiseStep(20, 520, 5)).toBe(50);
  });

  it('every target is at least 4 cm and its text about a degree or more at arm’s length; the main actions are at the bottom', () => {
    const sets: Control[][] = [
      // Blackjack betting, your turn, poker, roulette, the craps call menu.
      ['bjbet', 'bjclear', 'bjrebet'].map((i) => ctl(i)).concat([ctl('bjdeal', 'primary')]),
      [ctl('bjhit', 'primary'), ctl('bjstand', 'primary'), ctl('bjdouble'), ctl('bjsplit')],
      [ctl('pkfold', 'primary'), ctl('pkcall', 'primary'), ctl('pkslider-'), ctl('pkslider+'), ctl('pkraise'), ctl('pkallin')],
      ['undo', 'clear', 'rebet', 'double'].map((i) => ctl(i)).concat([ctl('spin', 'primary')]),
      [...CALL_MENU.map((_, i) => ctl(`pcall${i}`)), ctl('pcallback')],
    ];
    for (const cs of sets) {
      const slots = tp.layoutPanel(cs);
      expect(slots).toHaveLength(cs.length);
      for (const s of slots) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x + s.w).toBeLessThanOrEqual(tp.PANEL.pxW + 0.5);
        expect(s.y + s.h).toBeLessThanOrEqual(tp.PANEL.pxH);
        expect(Math.min(s.w, s.h) * tp.PANEL_MPP).toBeGreaterThanOrEqual(0.04);
        // Label text 34% of the button's height (panel.ts paintButton), seen from 0.6 m.
        const deg = THREE.MathUtils.radToDeg(Math.atan((s.h * 0.34 * 0.7 * tp.PANEL_MPP) / 0.6));
        expect(deg).toBeGreaterThan(1);
      }
      const prim = slots.filter((s) => s.c.kind === 'primary');
      const rest = slots.filter((s) => s.c.kind !== 'primary');
      if (prim.length && rest.length) expect(Math.min(...prim.map((s) => s.y))).toBeGreaterThan(Math.max(...rest.map((s) => s.y)));
      // No overlaps.
      for (const a of slots) for (const b of slots) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  });
});

// --- Card visibility: the panel stays off the dealer's cards and the board (as tests/cardview.test.ts) ---

type P2 = [number, number];
function project(eye: THREE.Vector3, target: THREE.Vector3, pts: THREE.Vector3[]) {
  const cam = new THREE.PerspectiveCamera(100, 1, 0.01, 50);
  cam.position.copy(eye);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  return { xy: pts.map((p) => p.clone().project(cam)).map((n) => [n.x, n.y] as P2), d: pts.map((p) => eye.distanceTo(p)) };
}
function hull(P: P2[]): P2[] {
  const s = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P2[] = [],
    up: P2[] = [];
  for (const p of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
    lo.push(p);
  }
  for (const p of s.reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
    up.push(p);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function overlap(A: P2[], B: P2[]): boolean {
  for (const P of [A, B])
    for (let i = 0; i < P.length; i++) {
      const a = P[i],
        b = P[(i + 1) % P.length];
      const n = [b[1] - a[1], a[0] - b[0]];
      const span = (Q: P2[]) => Q.map((q) => q[0] * n[0] + q[1] * n[1]);
      const sa = span(A),
        sb = span(B);
      if (Math.max(...sa) < Math.min(...sb) || Math.max(...sb) < Math.min(...sa)) return false;
    }
  return true;
}
function covers(eye: THREE.Vector3, target: THREE.Vector3, quad: THREE.Vector3[], area: THREE.Vector3[]) {
  const L = project(eye, target, quad),
    A = project(eye, target, area);
  return overlap(hull(L.xy), hull(A.xy)) && Math.min(...L.d) < Math.max(...A.d);
}
const CW = 0.063 / 2,
  CH = 0.088 / 2;
function cardCorners([p, ry]: [THREE.Vector3, number]) {
  return [
    [-CW, -CH],
    [CW, -CH],
    [-CW, CH],
    [CW, CH],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry).add(p));
}
function panelQuad(pose: { position: THREE.Vector3; look: THREE.Vector3 }) {
  const o = new THREE.Object3D();
  o.position.copy(pose.position);
  o.lookAt(pose.look);
  o.updateMatrixWorld();
  const w = tp.PANEL.widthM,
    hh = (tp.PANEL.widthM * tp.PANEL.pxH) / tp.PANEL.pxW;
  return [
    [-w / 2, -hh / 2],
    [w / 2, -hh / 2],
    [-w / 2, hh / 2],
    [w / 2, hh / 2],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(o.matrixWorld));
}

describe('the panel never covers the cards that matter', () => {
  it('blackjack: from every stool, seated or standing, it is off the dealer’s cards and your own hand', () => {
    const { R, spotAngle, TOP } = pit;
    const dealer = [0, 1, 2, 3, 4, 5].flatMap((j) => cardCorners(bjMod.dealerSpot(j)));
    const hits: string[] = [];
    for (let k = 0; k < 7; k++) {
      const a = spotAngle(k);
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const mine = [0, 1, 2, 3, 4].flatMap((j) => cardCorners(bjMod.handSpot(k, 0, j, 1)));
      for (const [name, r, y] of [
        ['seated 1.15 m', R + 0.42, 1.15],
        ['seated 1.3 m', R + 0.42, 1.3],
        ['leaning in', R + 0.25, 1.15],
        ['standing at the rail', R + 0.25, 1.65],
      ] as [string, number, number][]) {
        const body = u.clone().multiplyScalar(r);
        const eye = body.clone().setY(y);
        const pose = tp.panelPose(body, -u.x, -u.z, y, TOP);
        const quad = panelQuad(pose);
        const target = new THREE.Vector3(0.075, TOP, 0.3);
        if (covers(eye, target, quad, dealer)) hits.push(`stool ${k} ${name}: dealer`);
        if (covers(eye, target, quad, mine)) hits.push(`stool ${k} ${name}: yours`);
        // Within reach (a poke works too) and in front of you.
        expect(eye.distanceTo(pose.position)).toBeLessThan(0.75);
        expect(pose.position.y).toBeGreaterThan(TOP + 0.1);
      }
    }
    expect(hits).toEqual([]);
  });

  it('poker: from every chair, it is off the board', () => {
    const { seatAngle, RAIL_A, RAIL_B, SEATS, PK_TOP } = pokerroom;
    const board = [0, 1, 2, 3, 4].flatMap((i) => cardCorners([pokerplay.boardPos(i), 0]));
    const hits: string[] = [];
    for (let k = 0; k < SEATS; k++) {
      const a = seatAngle(k);
      const chair = new THREE.Vector3(Math.cos(a) * (RAIL_A + 0.4), 0, Math.sin(a) * (RAIL_B + 0.42));
      const s = pokerplay.seatSpot(k);
      for (const y of [1.15, 1.3]) {
        const eye = chair.clone().setY(y);
        const pose = tp.panelPose(chair, -s.u.x, -s.u.z, y, PK_TOP);
        if (covers(eye, new THREE.Vector3(0, PK_TOP, -0.05), panelQuad(pose), board)) hits.push(`chair ${k} at ${y}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Blackjack, end to end with the pointer
// ---------------------------------------------------------------------------

function bjTable() {
  const { R, TOP } = pit;
  const group = new THREE.Group();
  const felt = new THREE.Mesh(new THREE.CircleGeometry(R + 0.25, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  felt.position.y = TOP;
  group.add(felt);
  const seats = [0, 1, 2, 3, 4, 5, 6].map((k) => {
    const a = pit.spotAngle(k);
    return { pos: new THREE.Vector3(Math.cos(a) * (R + 0.42), 0, Math.sin(a) * (R + 0.42)), yaw: -a + Math.PI / 2 };
  });
  return { group, dealer: { pos: new THREE.Vector3(0, 0, -0.5), yaw: 0 }, seats };
}

function bjSetup(net?: import('../src/client/blackjackplay').TableNet) {
  const h = rigUp();
  const bank = new Bankroll({ balance: 1000 });
  const table = bjTable();
  h.scene.add(table.group);
  const bj: BlackjackPlayT = new BlackjackPlay({ sound: noSound, rng: new SeededRng(7), bankroll: bank, interaction: h.ia as unknown as InteractionT }, table as never, null, [], 25);
  if (net) bj.net = net;
  h.ia.register(bj.target);
  bj.showRack(true);
  bj.setLocal(3);
  const panel = new tp.TablePanel(h.scene, h.ia as unknown as InteractionT, {
    controls: () => {
      const cs = bj.controls();
      return cs ? tp.pointerControls(cs) : null;
    },
    status: () => 'Blackjack',
    chip: () => bj.chip as never,
    chipColor: () => ['#222', '#eee'],
  });
  h.ia.tableMode = () => true;
  h.ia.surfaceY = () => pit.TOP;
  const a = pit.spotAngle(3);
  const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  const body = u.clone().multiplyScalar(pit.R + 0.42);
  const eye = body.clone().setY(1.2);
  h.camera.position.copy(eye);
  h.camera.lookAt(0, pit.TOP, 0);
  const hand = body.clone().addScaledVector(u, -0.2).setY(1.0);
  h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
  const tick = (s: number) => {
    for (let t = 0; t < s; t += 1 / 30) {
      bj.update(1 / 30, eye);
      panel.update(1 / 30, true, tp.panelPose(body, -u.x, -u.z, eye.y, pit.TOP));
      h.frames(1);
    }
  };
  const pointAt = (p: THREE.Vector3) => {
    h.aim(0, hand, p);
    h.frames(30);
  };
  const tapButton = (id: string) => {
    tick(0.05);
    const at = panel.buttonAt(id);
    expect(at, `button ${id} on the panel`).toBeTruthy();
    pointAt(at!);
    h.press(0);
    tick(0.05);
  };
  const circle = table.group.localToWorld(u.clone().multiplyScalar(0.8).setY(pit.TOP));
  return { h, bj, bank, panel, tick, pointAt, tapButton, circle };
}

describe('blackjack, played with the pointer', () => {
  it('sit, point at your circle to bet, Ready, play the hand, get paid, rebet', () => {
    const s = bjSetup();
    const { bj, bank } = s;
    s.tick(0.2);
    expect(s.panel.visible).toBe(true);
    expect(s.panel.buttons.map((b) => b.id)).toEqual(['bjbet', 'bjclear', 'bjrebet', 'bjdeal']);
    // The circle lights when pointed at; the trigger bets the chip ($25), again adds another.
    s.pointAt(s.circle);
    expect(s.h.scene.getObjectByName('bj-bet-hover')!.visible).toBe(true);
    s.h.press(0);
    s.h.press(0);
    expect(bank.balance).toBe(950);
    expect(bj.myStaked).toBe(50);
    // Clear, then bet once more.
    s.tapButton('bjclear');
    expect(bank.balance).toBe(1000);
    s.pointAt(s.circle);
    s.h.press(0);
    expect(bj.myStaked).toBe(25);
    s.tapButton('bjdeal');
    // Play: stand on 17+, else hit (or double on 11 once, if it's offered).
    let rounds = 0;
    for (let t = 0; t < 120 && rounds < 1; t += 0.5) {
      s.tick(0.5);
      if (bj.isMyTurn) {
        const ids = s.panel.buttons.map((b) => b.id);
        expect(ids).toEqual(expect.arrayContaining(['bjhit', 'bjstand', 'bjdouble', 'bjsplit']));
        const total = Number(/\d+/.exec(String(s.panel.buttons.find((b) => b.id === 'bjhit')!.sub ?? ''))?.[0] ?? 0);
        s.tapButton(total >= 17 ? 'bjstand' : 'bjhit');
      }
      if (bj.phase === 'betting' && bj.roundId > 0) rounds++;
    }
    expect(rounds).toBe(1);
    s.tick(3);
    // Settled: the stake is off the table and the books add up to a win, push or loss of $25 (or $37.50 for a natural).
    expect(bj.myStaked).toBe(0);
    expect([975, 1000, 1025, 1037.5]).toContain(bank.balance);
    // Rebet: the same bet again from the panel.
    const before = bank.balance;
    s.tapButton('bjrebet');
    expect(bj.myStaked).toBe(25);
    expect(bank.balance).toBe(before - 25);
  });

  it('your turn: a wave over your cards stands, unless that hand is aiming the pointer (reaching for the panel)', () => {
    const wave = (s: ReturnType<typeof bjSetup>, aiming: boolean) => {
      const { bj } = s;
      let got: string | null = null;
      for (let i = 0; i < 60 && !got; i++) {
        const t = 100 + i / 30;
        const x = 0.08 * Math.sin(t * 1.3 * Math.PI * 2);
        const palm = bj.spotWorld({ x: 0.02 + x, y: 0.12, z: 0.05 });
        const tip = bj.spotWorld({ x, y: 0.11, z: -0.03 });
        got = bj.handInput('right', tip, palm, 0.95, t, aiming);
      }
      return got;
    };
    let checked = 0;
    for (const aiming of [true, false]) {
      const s = bjSetup();
      s.tick(0.2);
      s.pointAt(s.circle);
      s.h.press(0);
      s.tapButton('bjdeal');
      for (let t = 0; t < 60 && !s.bj.isMyTurn; t += 0.25) s.tick(0.25);
      expect(s.bj.isMyTurn).toBe(true);
      expect(wave(s, aiming)).toBe(aiming ? null : 'stand');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it('a guest’s pointer bet goes to the host’s table as a request (host-authoritative), like a click', () => {
    const sent: unknown[] = [];
    const s = bjSetup({ role: 'guest', request: (d) => sent.push(d), changed: () => {} });
    s.tick(0.2);
    s.pointAt(s.circle);
    s.h.press(0);
    expect(sent.some((d) => (d as { a: string }).a === 'bet')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Craps: a call from the panel
// ---------------------------------------------------------------------------

describe('craps on the panel', () => {
  it('Call a bet opens the calls; picking one tosses your chip and the dealer books it where it lands', () => {
    const desk = new CallDesk();
    const menu = { open: false };
    const booked: { call: CrapsCall; amount: number }[] = [];
    const bets: string[] = [];
    let tossed = 0;
    const base: Control[] = [
      { id: 'undo', label: 'Undo', onPress: () => {} },
      { id: 'toss', label: 'Toss', onPress: () => {} },
      { id: 'roll', label: 'ROLL', kind: 'primary', onPress: () => {} },
    ];
    const deps = {
      base: () => base,
      awaiting: () => null,
      calls: CALL_MENU,
      toss: () => {
        tossed++;
        return true;
      },
      call: (c: CrapsCall) => {
        for (const e of desk.call(c)) if (e.type === 'book') booked.push({ call: e.call, amount: e.chip.amount });
      },
      bet: (id: string) => bets.push(id),
      chip: () => 25,
      balance: () => 500,
      betting: () => true,
      point: () => null,
    };
    let cs = tp.crapsPanelControls(deps, menu);
    expect(cs.map((c) => c.id)).toEqual(['undo', 'pcallmenu', 'roll', 'ppass', 'pdont']);
    cs.find((c) => c.id === 'ppass')!.onPress();
    expect(bets).toEqual(['pass']);
    cs.find((c) => c.id === 'pcallmenu')!.onPress();
    expect(menu.open).toBe(true);
    cs = tp.crapsPanelControls(deps, menu);
    expect(cs.map((c) => c.label)).toEqual([...CALL_MENU.map((m) => m.label), 'Back']);
    const hard8 = cs.find((c) => c.label === 'Hard 8')!;
    hard8.onPress();
    expect(menu.open).toBe(false);
    expect(tossed).toBe(1);
    // The chip lands a moment later: the held call books it.
    desk.now += 0.8;
    const { events } = desk.land(25);
    expect(events).toEqual([expect.objectContaining({ type: 'book', call: { kind: 'hard', n: 8 } })]);
    // With a point on, Pass / Don't Pass are off.
    const later = tp.crapsPanelControls({ ...deps, point: () => 6 }, menu);
    expect(later.find((c) => c.id === 'ppass')!.disabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Your chips: no personal stacks; the palm is the bank
// ---------------------------------------------------------------------------

describe('no personal chip stacks', () => {
  it('a table’s rail shows nothing and hands nothing out (only chips in play are on the felt)', () => {
    const parent = new THREE.Group();
    const picks: number[] = [];
    const registered: Interactable[] = [];
    const rail = new ChipRail({
      parent,
      denoms: [5, 25, 100],
      sound: noSound,
      balance: () => 500,
      visible: () => true,
      canGrab: () => true,
      place: () => true,
      tray: true,
      interaction: { register: (i: Interactable) => (registered.push(i), i) } as unknown as InteractionT,
      onPick: (d) => picks.push(d),
    });
    rail.update(0.1);
    expect(rail.group.visible).toBe(true);
    expect(rail.group.children.every((c) => !c.visible)).toBe(true);
    expect(rail.grabbables.filter((g) => g.enabled?.() ?? true)).toHaveLength(0);
    expect(registered.every((i) => !(i.enabled?.() ?? true))).toBe(true);
    // The books still read what's yours.
    expect(rail.onRail).toBe(500);
  });

  it('poker: your stack and a friend’s are not piled on the felt, and there is no rack to take chips from', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/client/pokerplay.ts', import.meta.url), 'utf8'));
    expect(src).toMatch(/if \(this\.owners\.has\(k\)\) behind = 0;/);
    expect(src).toMatch(/this\.rack\.visible = false;\s*this\.betLine\.visible = v && this\.mySeat !== null;/);
  });
});

describe('the palm is your bank', () => {
  async function chipSystem(xr = true) {
    const { ChipSystem } = await import('../src/client/chipsystem');
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.6, 0);
    camera.updateMatrixWorld();
    const bank = new Bankroll({ balance: 500 });
    const registered: Interactable[] = [];
    const rail = () =>
      new ChipRail({ parent: new THREE.Group(), denoms: [5, 25], sound: noSound, balance: () => bank.balance, visible: () => true, canGrab: () => true, place: () => false });
    const table = (r: InstanceType<typeof ChipRail>) => ({ rail: r, myStaked: 0, betAt: () => false });
    let chip: number = 25;
    const cs = new ChipSystem({
      scene,
      camera,
      bankroll: bank,
      hands: { register: () => {}, hands: [], wrist: () => new THREE.Vector3(-0.2, 1.1, -0.3), fingertip: () => null } as never,
      interaction: { register: (i: Interactable) => (registered.push(i), i), nearFelt: () => false, fingerHover: () => null } as never,
      sound: noSound,
      inXR: () => xr,
      poses: () => ({ l: [0, 0, 0, 0, 0], r: [0, 0, 0, 0, 0] }) as never,
      tables: { craps: table(rail()), roulette: table(rail()), blackjacks: [] },
      betChip: () => chip as never,
      setBetChip: (d) => (chip = d),
      chipFor: () => chip as never,
      haptic: () => {},
    });
    return { cs, bank, registered, scene, chip: () => chip };
  }

  it('at a table with the pointer on, the tray chooses your chip (point at it) but hands out none; elsewhere it does', async () => {
    const { cs, chip } = await chipSystem();
    cs.tray.force = new THREE.Vector3(0, 1.0, -0.3);
    cs.update(0.3);
    expect(cs.tray.open).toBe(true);
    const enabled = () => cs.tray.grabbables.filter((g) => g.enabled?.() ?? true).length;
    expect(enabled()).toBeGreaterThan(0);
    cs.tableMode = true;
    cs.update(0.1);
    expect(enabled()).toBe(0);
    // The table pointer on the $5 slot: that's your chip now.
    cs.tray.group.updateMatrixWorld(true);
    const i5 = 1; // CHIP_DENOMS = [1, 5, 25, ...]
    const at = cs.tray.slotTop(i5);
    expect(cs.trayTarget.pointable).toBe(true);
    expect(cs.trayTarget.enabled!()).toBe(true);
    cs.trayTarget.onSelect!({ hit: { point: at } as never, source: 'xr', local: new THREE.Vector3() });
    expect(chip()).toBe(5);
    cs.tableMode = false;
    expect(enabled()).toBeGreaterThan(0);
  });

  it('winnings fly from your spot into your bank (VR), then they are gone from the table', async () => {
    const { cs, bank, scene } = await chipSystem();
    bank.credit(50, 'win', 'blackjack');
    expect(cs.flying).toBe(1);
    const stack = scene.children.at(-1)!;
    for (let t = 0; t < 1.3; t += 0.05) cs.update(0.05);
    expect(cs.flying).toBe(0);
    // The little stack is gone; a "+$50" rises at your wrist.
    expect(stack.parent).toBeNull();
    expect(cs.popups.count).toBe(1);
    // Not on a screen, and not for chips moving between wallet and hand.
    const flat = await chipSystem(false);
    flat.bank.credit(50, 'win', 'roulette');
    expect(flat.cs.flying).toBe(0);
    bank.credit(5, 'chips');
    expect(cs.flying).toBe(0);
  });
});
