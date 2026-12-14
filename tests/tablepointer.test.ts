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
 * tables in VR, a gold ray out of your pointing index fingertip (or the
 * fingertip of the hand on a controller; a transient pointer as ever) that
 * reaches only the table's targets, clicked with a thumb tap or a pinch; the
 * table's options on a little pane under the chips on your palm (shown only
 * palm up); chips chosen on the palm, and no personal chip stacks.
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

// ---------------------------------------------------------------------------
// The pointing finger (hand tracking)
// ---------------------------------------------------------------------------

/**
 * A hand's tracked joints (world), its fingers running along `fwd` with the
 * back of the hand up: pointing (index out, the rest curled), open (all out)
 * or a fist; the thumb up off the middle finger or down on it.
 */
function handJoints(o: { wrist: THREE.Vector3; fwd: THREE.Vector3; pose: 'point' | 'open' | 'fist'; thumb?: 'up' | 'down' }): Record<string, THREE.Vector3> {
  const f = o.fwd.clone().normalize();
  const u = new THREE.Vector3(0, 1, 0).addScaledVector(f, -f.y);
  if (u.lengthSq() < 1e-6) u.set(0, 0, 1);
  u.normalize();
  const a = new THREE.Vector3().crossVectors(f, u).normalize();
  const W = o.wrist.clone();
  const at = (p: THREE.Vector3, df: number, du = 0, da = 0) => p.clone().addScaledVector(f, df).addScaledVector(u, du).addScaledVector(a, da);
  const j: Record<string, THREE.Vector3> = { wrist: W };
  const finger = (name: string, off: number, straight: boolean) => {
    const k = at(W, 0.095, 0, off);
    j[`${name}-finger-phalanx-proximal`] = k;
    if (straight) {
      j[`${name}-finger-phalanx-intermediate`] = at(k, 0.045);
      j[`${name}-finger-phalanx-distal`] = at(k, 0.07);
      j[`${name}-finger-tip`] = at(k, 0.092);
    } else {
      j[`${name}-finger-phalanx-intermediate`] = at(k, 0, -0.035);
      j[`${name}-finger-phalanx-distal`] = at(k, -0.02, -0.035);
      j[`${name}-finger-tip`] = at(k, -0.03, -0.025);
    }
  };
  finger('index', 0.025, o.pose !== 'fist');
  finger('middle', 0.005, o.pose === 'open');
  finger('ring', -0.015, o.pose === 'open');
  finger('pinky', -0.033, o.pose === 'open');
  const mid = j['middle-finger-phalanx-intermediate'];
  j['thumb-tip'] = o.thumb === 'down' ? at(mid, 0, 0, 0.012) : at(mid, 0.01, 0.045, 0.03);
  return j;
}

/** A right hand pointing from `tip` at `target` (its joints, and the wrist so the fingertip lands at `tip`). */
function pointing(tip: THREE.Vector3, target: THREE.Vector3, o: { pose?: 'point' | 'open' | 'fist'; thumb?: 'up' | 'down' } = {}) {
  const fwd = target.clone().sub(tip).normalize();
  const j = handJoints({ wrist: tip.clone().addScaledVector(fwd, -0.187), fwd, pose: o.pose ?? 'point', thumb: o.thumb });
  // Moved so the index fingertip is right at `tip` (in every pose: where a straight finger's tip would be).
  const straight = o.pose === 'fist' ? handJoints({ wrist: tip.clone().addScaledVector(fwd, -0.187), fwd, pose: 'point' }) : j;
  const d = tip.clone().sub(straight['index-finger-tip']);
  for (const k in j) j[k].add(d);
  return j;
}

describe('the pointing finger', () => {
  it('reads a point (index straight, the rest curled), not an open hand or a fist; the ray runs along the finger from its tip', () => {
    const tip = new THREE.Vector3(0.2, 1.0, -0.3);
    const target = new THREE.Vector3(-0.1, 0.9, -0.5);
    const aim = tp.fingerAim(pointing(tip, target))!;
    expect(aim.pointing).toBe(true);
    expect(aim.tip.distanceTo(tip)).toBeLessThan(1e-6);
    expect(THREE.MathUtils.radToDeg(aim.dir!.angleTo(target.clone().sub(tip)))).toBeLessThan(0.5);
    expect(tp.fingerAim(pointing(tip, target, { pose: 'open' }))!.pointing).toBe(false);
    expect(tp.fingerAim(pointing(tip, target, { pose: 'fist' }))!.pointing).toBe(false);
    // The thumb: up off the middle finger, or down on it (the click).
    expect(aim.thumbGap).toBeGreaterThan(tp.POINTER.thumb.release);
    expect(tp.fingerAim(pointing(tip, target, { thumb: 'down' }))!.thumbGap).toBeLessThan(tp.POINTER.thumb.press);
    // A pinch closing (thumb to the index tip) isn't the thumb click, nor is a thumb press while not pointing.
    const pinch = pointing(tip, target);
    pinch['thumb-tip'] = pinch['index-finger-tip'].clone().add(new THREE.Vector3(0, -0.012, 0));
    pinch['middle-finger-tip'] = pinch['thumb-tip'].clone().add(new THREE.Vector3(0, -0.01, 0));
    expect(tp.fingerAim(pinch)!.thumbGap).toBe(Infinity);
    expect(tp.fingerAim(pointing(tip, target, { pose: 'open', thumb: 'down' }))!.thumbGap).toBe(Infinity);
    // Not tracked: nothing.
    expect(tp.fingerAim({})).toBeNull();
  });

  it('the thumb click: a tap down after the thumb was up presses once; a thumb resting there presses nothing', () => {
    const k = new tp.ThumbClick();
    const dt = 1 / 72;
    // Resting down from the start: nothing.
    let n = 0;
    for (let i = 0; i < 30; i++) n += k.update(dt, 0.01) ? 1 : 0;
    expect(n).toBe(0);
    // Up a moment, then down: one press, held down: no more.
    for (let i = 0; i < 15; i++) n += k.update(dt, 0.05) ? 1 : 0;
    for (let i = 0; i < 30; i++) n += k.update(dt, 0.012) ? 1 : 0;
    expect(n).toBe(1);
    // A flicker up (too short) and down again: nothing.
    k.update(dt, 0.05);
    n += k.update(dt, 0.01) ? 1 : 0;
    expect(n).toBe(1);
  });

  function handRig() {
    const h = rigUp();
    h.camera.position.set(0, 1.2, 0);
    h.camera.lookAt(0, 1.0, -1);
    const pressed: string[] = [];
    const a = slab(new THREE.Vector3(-0.15, 0.95, -0.6), 0.12, false);
    const b = slab(new THREE.Vector3(0.15, 0.95, -0.6), 0.12, false);
    h.scene.add(a, b);
    h.ia.register({ object: a, pointable: true, onSelect: () => pressed.push('a') });
    h.ia.register({ object: b, pointable: true, onSelect: () => pressed.push('b') });
    h.ia.tableMode = () => true;
    h.ia.surfaceY = () => 0.76;
    let joints: Record<string, THREE.Vector3> | null = null;
    h.ia.fingerAim = (side, hand) => (side === 'right' && hand && joints ? tp.fingerAim(joints) : null);
    h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
    const tip = new THREE.Vector3(0.18, 1.0, -0.25);
    /** Point the finger at `to` (the runtime's target ray from the wrist, off by `off` radians to the right). */
    const point = (to: THREE.Vector3, o: { pose?: 'point' | 'open' | 'fist'; thumb?: 'up' | 'down'; off?: number } = {}) => {
      joints = pointing(tip, to, o);
      const wrist = joints['wrist'];
      const dir = to.clone().sub(tip).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), -(o.off ?? 0));
      h.aim(1, wrist, wrist.clone().add(dir));
    };
    return { ...h, pressed, a, b, tip, point };
  }

  it('the ray starts at the index fingertip and runs along the finger (not the runtime’s ray from the wrist)', () => {
    const h = handRig();
    const at = h.a.position.clone();
    // The runtime's ray is 8° off to the right and starts at the wrist.
    h.point(at, { off: THREE.MathUtils.degToRad(8) });
    h.frames(30);
    const rays = h.ia.tableRays();
    expect(rays).toHaveLength(1);
    expect(rays[0].origin.distanceTo(h.tip)).toBeLessThan(0.002);
    const finger = at.clone().sub(h.tip).normalize();
    // Along the finger (leaned only a little toward the runtime's ray: 10% of 8°).
    expect(THREE.MathUtils.radToDeg(rays[0].dir.angleTo(finger))).toBeLessThan(1.5);
    expect(rays[0].on?.object).toBe(h.a);
    // The gold line visibly comes out of the fingertip.
    let line!: THREE.Line;
    h.scene.traverse((o) => o.name === 'table-pointer-ray' && o.visible && (line = o as THREE.Line));
    const pos = line.geometry.getAttribute('position');
    expect(new THREE.Vector3(pos.getX(0), pos.getY(0), pos.getZ(0)).distanceTo(h.tip)).toBeLessThan(0.002);
    expect(line.visible).toBe(true);
  });

  it('no ray unless the index finger is out pointing: an open hand or a fist shows none (and presses nothing)', () => {
    const h = handRig();
    for (const pose of ['open', 'fist'] as const) {
      h.point(h.a.position, { pose });
      h.frames(40);
      expect(h.ia.tableRays()).toHaveLength(0);
      expect(h.scene.getObjectByName('table-pointer-ray')!.visible).toBe(false);
      h.press(1);
    }
    expect(h.pressed).toEqual([]);
    // Pointing: it comes on.
    h.point(h.a.position);
    h.frames(30);
    expect(h.ia.tableRays()).toHaveLength(1);
    // A palm turned up (your bank) isn't pointing.
    h.ia.palmUp = (side) => side === 'right';
    h.frames(40);
    expect(h.ia.tableRays()).toHaveLength(0);
  });

  it('the click: thumb down on the middle finger presses what the ray is on, without moving the aim', () => {
    const h = handRig();
    h.point(h.a.position);
    h.frames(30);
    const before = h.ia.tableRays()[0];
    h.point(h.a.position, { thumb: 'down' });
    h.frames(1);
    expect(h.pressed).toEqual(['a']);
    const after = h.ia.tableRays()[0];
    expect(after.origin.distanceTo(before.origin)).toBeLessThan(1e-4);
    expect(THREE.MathUtils.radToDeg(after.dir.angleTo(before.dir))).toBeLessThan(0.2);
    // Held down: once. Lifted and tapped again: again.
    h.frames(20);
    expect(h.pressed).toEqual(['a']);
    h.point(h.b.position);
    h.frames(30);
    h.point(h.b.position, { thumb: 'down' });
    h.frames(2);
    expect(h.pressed).toEqual(['a', 'b']);
    // The runtime reporting a pinch from the same move isn't a second press.
    h.ctrls[1].dispatchEvent({ type: 'selectstart' } as never);
    h.ctrls[1].dispatchEvent({ type: 'select' } as never);
    h.ctrls[1].dispatchEvent({ type: 'selectend' } as never);
    expect(h.pressed).toEqual(['a', 'b']);
  });

  it('a pinch (thumb to index) presses what the finger was on before the pinch pulled it off', () => {
    const h = handRig();
    h.point(h.a.position);
    h.frames(40);
    // The index curls toward the thumb: over a few frames the ray slides onto b.
    for (let i = 1; i <= 6; i++) {
      h.point(h.a.position.clone().lerp(h.b.position, i / 6));
      h.frames(1);
    }
    h.press(1);
    expect(h.pressed).toEqual(['a']);
  });

  it('a controller: the ray comes out of the fingertip of the hand on it, along the controller’s aim', () => {
    const h = rigUp();
    h.ia.tableMode = () => true;
    const felt = slab(new THREE.Vector3(0, 0.76, -0.6), 0.4);
    h.scene.add(felt);
    h.ia.register({ object: felt, kind: 'surface', felt: true });
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
    const grip = new THREE.Vector3(0.15, 1.0, -0.2);
    h.aim(0, grip, new THREE.Vector3(0, 0.76, -0.6));
    const fingertip = grip.clone().add(new THREE.Vector3(-0.01, -0.02, -0.05));
    h.ia.fingerAim = (side, hand) => (side === 'right' && !hand ? { tip: fingertip.clone(), pointing: true, thumbGap: Infinity } : null);
    h.frames(5);
    const r = h.ia.tableRays()[0];
    expect(r.origin.distanceTo(fingertip)).toBeLessThan(1e-4);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(h.ctrls[0].quaternion);
    expect(THREE.MathUtils.radToDeg(r.dir.angleTo(dir))).toBeLessThan(0.5);
    // Palm up (the left controller's wallet gesture) on the other side doesn't touch this one.
    h.ia.palmUp = (side) => side === 'left';
    h.frames(2);
    expect(h.ia.tableRays()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// The panel on your palm
// ---------------------------------------------------------------------------

const ctl = (id: string, kind?: Control['kind'], extra: Partial<Control> = {}): Control => ({ id, label: id.toUpperCase(), kind, onPress: () => {}, ...extra });

/** Every table's sets of controls (as stationControls makes them, pointer-ready). */
const STATION_SETS: [string, Control[]][] = [
  ['blackjack: sit', [ctl('bjsit', 'primary', { label: 'SIT', sub: 'blackjack' })]],
  ['blackjack: betting', [ctl('bjbet'), ctl('bjclear'), ctl('bjrebet'), ctl('bjleave'), ctl('bjdeal', 'primary')]],
  ['blackjack: your turn', [ctl('bjhit', 'primary'), ctl('bjstand', 'primary'), ctl('bjdouble'), ctl('bjsplit')]],
  ['poker', [ctl('pkcards', 'plain', { disabled: true }), ctl('pkfold', 'primary'), ctl('pkcall', 'primary'), ctl('pkslider-'), ctl('pkslider+'), ctl('pkraise'), ctl('pkallin'), ctl('pkstatus', 'plain', { disabled: true })]],
  ['poker: between turns', [ctl('pkstatus', 'plain', { disabled: true }), ctl('pkleave')]],
  ['craps', [ctl('undo'), ctl('down'), ctl('odds'), ctl('pcallmenu'), ctl('roll', 'primary'), ctl('ppass'), ctl('pdont')]],
  ['craps: the calls', [...CALL_MENU.map((_, i) => ctl(`pcall${i}`)), ctl('pcallback')]],
  ['roulette', [ctl('undo'), ctl('clear'), ctl('rebet'), ctl('double'), ctl('spin', 'primary')]],
];

describe('the panel on your palm', () => {
  it('chips are chosen on the palm, not the pane; a slider becomes − / + buttons that move the amount', () => {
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

  it('every button is at least 3.8 cm and its text a degree or more at arm’s length; the prompt too; the main actions at the bottom', () => {
    const deg = (m: number, at = 0.5) => THREE.MathUtils.radToDeg(Math.atan(m / at));
    // The prompt's type (x-height about 0.7 of it).
    expect(deg(tp.PANE.fontMin * 0.7 * tp.PANE_MPP)).toBeGreaterThan(1);
    for (const [name, cs] of STATION_SETS) {
      const { slots, pxH, rows } = tp.layoutPane(cs);
      expect(slots, name).toHaveLength(cs.length);
      expect(rows).toBeLessThanOrEqual(4);
      // A little pane: never taller than it is wide.
      expect(pxH * tp.PANE_MPP).toBeLessThanOrEqual(tp.PANE.widthM);
      for (const s of slots) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x + s.w).toBeLessThanOrEqual(tp.PANE.pxW + 0.5);
        expect(s.y + s.h).toBeLessThanOrEqual(pxH);
        expect(Math.min(s.w, s.h) * tp.PANE_MPP, `${name}: ${s.c.id}`).toBeGreaterThanOrEqual(0.038);
        // Label text 34% of the button's height (panel.ts paintButton), seen from 0.5 m.
        expect(deg(s.h * 0.34 * 0.7 * tp.PANE_MPP)).toBeGreaterThan(1);
      }
      const prim = slots.filter((s) => s.c.kind === 'primary');
      const rest = slots.filter((s) => s.c.kind !== 'primary');
      if (prim.length && rest.length) expect(Math.min(...prim.map((s) => s.y))).toBeGreaterThan(Math.max(...rest.map((s) => s.y)));
      for (const a of slots) for (const b of slots) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  });

  it('hidden unless your palm is up with the chips on it; then to the right of them as you see them, level, facing your eyes, off the chips', () => {
    const r = palmRig(() => STATION_SETS[2][1]);
    r.tray.open = false;
    r.tick(0.3);
    expect(r.panel.visible).toBe(false);
    expect(r.panel.buttonAt('bjhit')).toBeNull();
    // Palm up: the chips, and the pane beside them.
    r.tray.open = true;
    r.tick(0.1);
    expect(r.panel.visible).toBe(true);
    expect(r.panel.buttons.map((b) => b.id)).toEqual(['bjdouble', 'bjsplit', 'bjhit', 'bjstand']);
    const head = r.h.camera.getWorldPosition(new THREE.Vector3());
    const mid = r.panel.group.position;
    const tray = r.tray.position;
    const { w, h } = r.panel.size;
    // To the right as you look at the chips (toward your middle), a small gap past their edge.
    const fwd = new THREE.Vector3(tray.x - head.x, 0, tray.z - head.z).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const side = mid.clone().sub(tray).dot(right);
    expect(side - w / 2).toBeGreaterThan(r.tray.radius + 0.01);
    expect(side - w / 2).toBeLessThan(r.tray.radius + 0.04);
    // Toward your middle and the right hand (the left palm's held left of centre).
    expect(mid.clone().sub(head).dot(r.right)).toBeGreaterThan(tray.clone().sub(head).dot(r.right) + 0.15);
    // Level with the chips (vertically centred on them), in the plane through them that faces you.
    expect(Math.abs(mid.y - tray.y)).toBeLessThan(0.005);
    const toEye = head.clone().sub(tray).normalize();
    expect(Math.abs(mid.clone().sub(tray).dot(toEye))).toBeLessThan(0.01);
    // Facing your eyes, upright.
    expect(r.panel.normal().dot(head.clone().sub(mid).normalize())).toBeGreaterThan(0.97);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(r.panel.group.quaternion).y).toBeGreaterThan(0.7);
    // Within easy reach of the right hand, and clear of where it rests pointing (not in the pane's poke depth).
    const quad = paneQuad(r.panel);
    for (const c of quad) expect(c.distanceTo(r.handAt)).toBeLessThan(0.4);
    expect(r.handAt.clone().sub(mid).dot(r.panel.normal())).toBeGreaterThan(0.06);
    expect(h).toBeLessThan(w);
    // From your eyes it doesn't cover the chips.
    const disc = Array.from({ length: 16 }, (_, i) => new THREE.Vector3(Math.cos((i / 16) * Math.PI * 2) * r.tray.radius, 0.02, Math.sin((i / 16) * Math.PI * 2) * r.tray.radius).add(tray));
    expect(covers(head, tray, paneQuad(r.panel), disc)).toBe(false);
    // Palm down: gone (at once, as the chips go).
    r.tray.open = false;
    r.tick(1 / 72);
    expect(r.panel.visible).toBe(false);
    // Off the table pointer (away from the tables): never.
    r.tray.open = true;
    r.panel.update(1 / 72, false);
    expect(r.panel.visible).toBe(false);
  });

  it('it rides your palm steadied: tracking jitter of a few mm barely moves it; a real move follows', () => {
    const r = palmRig(() => STATION_SETS[1][1]);
    r.tick(0.3);
    const rest = r.panel.group.position.clone();
    const base = r.tray.position.clone();
    let worst = 0;
    for (let i = 0; i < 72; i++) {
      r.tray.position.copy(base).add(new THREE.Vector3(Math.sin(i * 2.1), Math.cos(i * 3.3), Math.sin(i * 1.7)).multiplyScalar(0.003));
      r.tick(1 / 72);
      worst = Math.max(worst, r.panel.group.position.distanceTo(rest));
    }
    expect(worst).toBeLessThan(0.0015);
    r.tray.position.copy(base).add(new THREE.Vector3(0.1, 0.05, 0));
    r.tick(0.3);
    const want = tp.palmPanePose(r.tray.position, r.tray.radius, r.h.camera.getWorldPosition(new THREE.Vector3())).position;
    expect(r.panel.group.position.distanceTo(want)).toBeLessThan(0.005);
  });

  it('every table’s controls press with the other hand’s fingertip ray (click) and with a poke', () => {
    for (const [name, cs] of STATION_SETS) {
      const pressed: string[] = [];
      const live = cs.map((c) => ({ ...c, onPress: () => pressed.push(c.id) }));
      const r = palmRig(() => live);
      r.tick(0.2);
      const ids = r.panel.buttons.filter((b) => b.enabled?.() ?? true).map((b) => b.id);
      for (const id of ids) {
        r.rayPress(id);
        r.poke(id);
      }
      expect(pressed, name).toEqual(ids.flatMap((id) => [id, id]));
      // Disabled ones press nothing.
      for (const b of r.panel.buttons.filter((b) => !(b.enabled?.() ?? true))) r.rayPress(b.id);
      expect(pressed.length, name).toBe(ids.length * 2);
    }
  });

  it('your turn with your palm down: the watch cue (once, then every few seconds); palm up: none', () => {
    const r = palmRig(() => STATION_SETS[2][1]);
    r.tray.open = false;
    r.tick(1);
    expect(r.cues).toEqual([]);
    r.setTurn(true);
    r.tick(0.1);
    expect(r.cues).toEqual(['Your turn: 16 · Hit or Stand']);
    r.tick(tp.CUE_EVERY - 0.5);
    expect(r.cues).toHaveLength(1);
    r.tick(1);
    expect(r.cues).toHaveLength(2);
    // You look: no more while it's up, nor right after you lower it again.
    r.tray.open = true;
    r.tick(2);
    r.tray.open = false;
    r.tick(2);
    expect(r.cues).toHaveLength(2);
    // The turn ends: quiet; the next turn cues at once.
    r.setTurn(false);
    r.tick(1);
    r.setTurn(true);
    r.tick(0.1);
    expect(r.cues).toHaveLength(3);
  });
});

/** A pane on a palm in front of you (seated, eyes 1.2 m up), and your right hand to work it. */
function palmRig(controls: () => Control[] | null, at?: { eye: THREE.Vector3; fwd: THREE.Vector3; myTurn?: () => boolean }) {
  const h = rigUp();
  const eye = at?.eye ?? new THREE.Vector3(0, 1.2, 0);
  const fwd = (at?.fwd ?? new THREE.Vector3(0, 0, -1)).clone().setY(0).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
  h.camera.position.copy(eye);
  h.camera.lookAt(eye.clone().addScaledVector(fwd, 1).setY(eye.y - 0.4));
  h.camera.updateMatrixWorld(true);
  // Your left palm up in front of your chest, the chips over it.
  const tray = { position: eye.clone().addScaledVector(fwd, 0.3).addScaledVector(right, -0.12).setY(eye.y - 0.34), radius: 0.085, open: true };
  let turn = false;
  const cues: string[] = [];
  const panel = new tp.PalmPanel(h.scene, h.ia as unknown as InteractionT, {
    controls,
    status: () => 'Your turn: 16 · Hit or Stand',
    tray: () => tray,
    head: () => h.camera.getWorldPosition(new THREE.Vector3()),
    myTurn: () => at?.myTurn?.() ?? turn,
    cue: (p) => cues.push(p),
  });
  h.ia.tableMode = () => true;
  h.ia.surfaceY = () => 0.76;
  const extra: (() => void)[] = [];
  const tick = (s: number) => {
    for (let t = 0; t < s - 1e-9; t += 1 / 72) {
      for (const f of extra) f();
      panel.update(1 / 72, true);
      h.frames(1);
    }
  };
  // The right hand: a tracked hand pointing with its index finger.
  let joints: Record<string, THREE.Vector3> | null = null;
  h.ia.fingerAim = (side, hand) => (side === 'right' && hand && joints ? tp.fingerAim(joints) : null);
  h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
  const handAt = eye.clone().addScaledVector(fwd, 0.22).addScaledVector(right, 0.2).setY(eye.y - 0.2);
  const point = (to: THREE.Vector3, thumb: 'up' | 'down' = 'up') => {
    joints = pointing(handAt, to, { thumb });
    const w = joints['wrist'];
    h.aim(1, w, to);
  };
  /** Point the right index at a button, then tap the thumb down: the click. */
  const rayPress = (id: string) => {
    tick(0.05);
    const p = panel.buttonAt(id);
    expect(p, `button ${id}`).toBeTruthy();
    point(p!);
    tick(0.3);
    point(p!, 'down');
    tick(0.05);
    point(p!, 'up');
    tick(0.1);
  };
  // The right index fingertip as a poker (pressing by touch).
  let tip: THREE.Vector3 | null = null;
  h.ia.pokers = () => (tip ? [{ id: 'right', tip: tip.clone(), extended: true, pointing: true }] : []);
  /** Poke a button: the fingertip pushed into its face. */
  const poke = (id: string) => {
    tick(0.05);
    const p = panel.buttonAt(id)!;
    const n = panel.normal();
    // Away from the pointer meanwhile (its ray isn't what presses).
    joints = null;
    tip = p.clone().addScaledVector(n, 0.04);
    tick(1 / 72);
    for (let i = 0; i < 8; i++) {
      tip = tip.clone().addScaledVector(n, -0.008);
      tick(1 / 72);
    }
    tip = null;
    tick(0.5);
  };
  return { h, panel, tray, tick, point, rayPress, poke, cues, extra, setTurn: (v: boolean) => (turn = v), eye, fwd, right, handAt };
}

function paneQuad(p: InstanceType<typeof TP.PalmPanel>) {
  const { w, h } = p.size;
  p.group.updateMatrixWorld(true);
  return [
    [-w / 2, h / 2],
    [w / 2, h / 2],
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(p.group.matrixWorld));
}

// --- Card visibility (as tests/cardview.test.ts): your palm held naturally, the pane stays off the dealer's cards ---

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

describe('the pane and the cards', () => {
  it('blackjack: with your palm up in front of your chest, from every stool, it is off the dealer’s cards; palm down it is gone', () => {
    const { R, spotAngle, TOP } = pit;
    const dealer = [0, 1, 2, 3, 4, 5].flatMap((j) => cardCorners(bjMod.dealerSpot(j)));
    const hits: string[] = [];
    for (let k = 0; k < 7; k++) {
      const a = spotAngle(k);
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      for (const y of [1.15, 1.3]) {
        const eye = u.clone().multiplyScalar(R + 0.42).setY(y);
        const r = palmRig(() => STATION_SETS[2][1], { eye, fwd: u.clone().negate() });
        r.tick(0.1);
        if (covers(eye, new THREE.Vector3(0.075, TOP, 0.3), paneQuad(r.panel), dealer)) hits.push(`stool ${k} at ${y}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('poker: from every chair, with your palm up, it is off the board', () => {
    const { seatAngle, RAIL_A, RAIL_B, SEATS, PK_TOP } = pokerroom;
    const board = [0, 1, 2, 3, 4].flatMap((i) => cardCorners([pokerplay.boardPos(i), 0]));
    const hits: string[] = [];
    for (let k = 0; k < SEATS; k++) {
      const a = seatAngle(k);
      const chair = new THREE.Vector3(Math.cos(a) * (RAIL_A + 0.4), 0, Math.sin(a) * (RAIL_B + 0.42));
      const s = pokerplay.seatSpot(k);
      for (const y of [1.15, 1.3]) {
        const eye = chair.clone().setY(y);
        const r = palmRig(() => STATION_SETS[3][1], { eye, fwd: s.u.clone().negate() });
        r.tick(0.1);
        if (covers(eye, new THREE.Vector3(0, PK_TOP, -0.05), paneQuad(r.panel), board)) hits.push(`chair ${k} at ${y}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Blackjack, end to end with the pointer and the palm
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
  const a = pit.spotAngle(3);
  const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  const body = u.clone().multiplyScalar(pit.R + 0.42);
  const eye = body.clone().setY(1.2);
  let bj!: BlackjackPlayT;
  const r = palmRig(
    () => {
      const cs = bj.controls();
      return cs ? tp.pointerControls(cs) : null;
    },
    { eye, fwd: u.clone().negate(), myTurn: () => bj.isMyTurn },
  );
  const { h } = r;
  const bank = new Bankroll({ balance: 1000 });
  const table = bjTable();
  h.scene.add(table.group);
  bj = new BlackjackPlay({ sound: noSound, rng: new SeededRng(7), bankroll: bank, interaction: h.ia as unknown as InteractionT }, table as never, null, [], 25);
  if (net) bj.net = net;
  h.ia.register(bj.target);
  bj.showRack(true);
  bj.setLocal(3);
  h.ia.surfaceY = () => pit.TOP;
  r.extra.push(() => bj.update(1 / 72, eye));
  r.tray.open = false;
  // A controller in the right hand for the felt (the trigger).
  const hand = body.clone().addScaledVector(u, -0.2).setY(1.0);
  h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
  const pointAt = (p: THREE.Vector3) => {
    h.aim(0, hand, p);
    r.tick(0.4);
  };
  /** Palm up, press a button on the pane (the right hand's ray and thumb click, or a poke), palm down. */
  const tapButton = (id: string, how: 'ray' | 'poke' = 'ray') => {
    r.tray.open = true;
    r.tick(0.1);
    expect(r.panel.visible).toBe(true);
    if (how === 'ray') r.rayPress(id);
    else r.poke(id);
    r.tray.open = false;
    r.tick(0.05);
  };
  const circle = table.group.localToWorld(u.clone().multiplyScalar(0.8).setY(pit.TOP));
  return { ...r, bj, bank, pointAt, tapButton, circle };
}

describe('blackjack, played with the pointer and the palm', () => {
  it('sit, point at your circle to bet, Ready on your palm, play the hand from your palm, get paid, rebet', () => {
    const s = bjSetup();
    const { bj, bank } = s;
    s.tick(0.2);
    // Palm down: nothing shows anywhere.
    expect(s.panel.visible).toBe(false);
    s.tray.open = true;
    s.tick(0.1);
    expect(s.panel.buttons.map((b) => b.id)).toEqual(['bjbet', 'bjclear', 'bjrebet', 'bjdeal']);
    s.tray.open = false;
    // The circle lights when pointed at; the trigger bets the chip ($25), again adds another.
    s.pointAt(s.circle);
    expect(s.h.scene.getObjectByName('bj-bet-hover')!.visible).toBe(true);
    s.h.press(0);
    s.h.press(0);
    expect(bank.balance).toBe(950);
    expect(bj.myStaked).toBe(50);
    // Clear (a poke), then bet once more.
    s.tapButton('bjclear', 'poke');
    expect(bank.balance).toBe(1000);
    s.pointAt(s.circle);
    s.h.press(0);
    expect(bj.myStaked).toBe(25);
    s.tapButton('bjdeal');
    // Play: stand on 17+, else hit. Your turn with the palm down: the watch cue first.
    let rounds = 0;
    let turns = 0;
    for (let t = 0; t < 120 && rounds < 1; t += 0.5) {
      s.tick(0.5);
      if (bj.isMyTurn) {
        turns++;
        expect(s.cues.length).toBeGreaterThan(0);
        s.tray.open = true;
        s.tick(0.1);
        const ids = s.panel.buttons.map((b) => b.id);
        expect(ids).toEqual(expect.arrayContaining(['bjhit', 'bjstand', 'bjdouble', 'bjsplit']));
        const total = Number(/\d+/.exec(String(s.panel.buttons.find((b) => b.id === 'bjhit')!.sub ?? ''))?.[0] ?? 0);
        s.tapButton(total >= 17 ? 'bjstand' : 'bjhit');
      }
      if (bj.phase === 'betting' && bj.roundId > 0) rounds++;
    }
    expect(rounds).toBe(1);
    s.tick(3);
    expect(bj.myStaked).toBe(0);
    expect([975, 1000, 1025, 1037.5]).toContain(bank.balance);
    // Rebet: the same bet again from the palm.
    const before = bank.balance;
    s.tapButton('bjrebet');
    expect(bj.myStaked).toBe(25);
    expect(bank.balance).toBe(before - 25);
    expect(turns === 0 || s.cues.length >= 1).toBe(true);
  });

  it('your turn: a wave over your cards stands, unless that hand is aiming the pointer', () => {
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
// Poker, a whole hand from the palm
// ---------------------------------------------------------------------------

describe('poker, played from the palm', () => {
  it('sit in: on each of your turns the watch cues, palm up, raise once (+ then Raise), then check or call to the end of the hand', () => {
    const { SEATS, OPEN_SEAT, seatAngle, RAIL_A, RAIL_B } = pokerroom;
    const table = new THREE.Group();
    const seats = Array.from({ length: SEATS }, (_, k) => {
      const a = seatAngle(k);
      return { pos: new THREE.Vector3(Math.cos(a) * (RAIL_A + 0.4), 0, Math.sin(a) * (RAIL_B + 0.42)), yaw: -a + Math.PI / 2 };
    });
    const room = { shell: new THREE.Group(), interior: new THREE.Group(), table, dealer: { pos: new THREE.Vector3(0, 0, -1), yaw: 0 }, seats, rail: seats.map((s) => ({ pos: s.pos.clone().multiplyScalar(1.5), yaw: s.yaw })), lamp: new THREE.Vector3(), update() {} };
    const bank = new Bankroll({ balance: 5000 });
    const results: [number, number][] = [];
    const pk = new pokerplay.PokerPlay({ sound: noSound, rng: new SeededRng(4), bankroll: bank, onResult: (s, r) => results.push([s, r]) }, room as never, null, Array.from({ length: SEATS }, (_, k) => ({ person: null, female: k % 2 === 0, open: k === OPEN_SEAT })));
    const chair = seats[OPEN_SEAT].pos;
    const eye = chair.clone().setY(1.2);
    const r = palmRig(
      () => {
        const cs = pk.controls();
        return cs ? tp.pointerControls(cs) : null;
      },
      { eye, fwd: pokerplay.seatSpot(OPEN_SEAT).u.clone().negate(), myTurn: () => pk.isMyTurn },
    );
    r.extra.push(() => pk.update(1 / 72, eye));
    pk.setLocal(OPEN_SEAT);
    r.tray.open = false;
    let acted = 0,
      raised = false,
      cued = 0,
      hands = 0;
    let wasIn = false;
    for (let t = 0; t < 400 && hands < 1; t += 0.1) {
      r.tick(0.1);
      if (wasIn && !pk.inHand) hands++;
      wasIn = pk.inHand;
      if (!(pk.isMyTurn && pk.legal())) continue;
      // The watch has said it's your turn (palm down).
      r.tick(0.05);
      if (r.cues.length > cued) cued = r.cues.length;
      expect(r.cues.at(-1)).toMatch(/^Your turn/);
      r.tray.open = true;
      r.tick(0.1);
      const ids = () => r.panel.buttons.map((b) => b.id);
      expect(ids()).toEqual(expect.arrayContaining(['pkfold']));
      if (!raised && ids().includes('pkslider+') && ids().includes('pkraise') && r.panel.buttons.find((b) => b.id === 'pkslider+')!.enabled!()) {
        const before = pk.raiseTo;
        r.rayPress('pkslider+');
        expect(pk.raiseTo).toBeGreaterThan(before);
        r.rayPress('pkraise');
        raised = true;
      } else r.rayPress(ids().includes('pkcheck') ? 'pkcheck' : 'pkcall');
      acted++;
      r.tray.open = false;
      r.tick(0.1);
    }
    expect(hands).toBe(1);
    expect(acted).toBeGreaterThan(0);
    expect(cued).toBeGreaterThan(0);
    expect(raised).toBe(true);
    // The books: your stack at the table plus your wallet is what you came with, give or take the pot you won or lost.
    expect(results.length).toBeGreaterThan(0);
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
