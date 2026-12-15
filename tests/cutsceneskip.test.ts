import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDom, fakeElement } from './helpers/fakedom';
import type { Cutscene as CutsceneT, CutsceneDeps } from '../src/client/cutscene';
import type { Interaction as InteractionT } from '../src/client/interaction';

/**
 * Skipping the opening in VR (cutscene/index.ts): a "Skip ▸" button in the
 * cabin, in reach ahead of your seat, that every way of pressing things in
 * VR reaches (interaction.ts: in the limo the table pointer is on, as main.ts
 * sets it): a Quest controller pointed at it with the trigger, a tracked hand
 * pointing and pinching, a transient pointer (gaze and pinch: Aura, Vision
 * Pro), a fingertip poking it; and a one-line hint for the first seconds.
 */

let Interaction: typeof import('../src/client/interaction').Interaction;
let cut: typeof import('../src/client/cutscene');
let limo: typeof import('../src/client/cutscene/limo');
let Person: typeof import('../src/client/people').Person;
let estimate: typeof import('../src/client/cutscene/script').estimate;

beforeAll(async () => {
  installFakeDom();
  ({ Interaction } = await import('../src/client/interaction'));
  cut = await import('../src/client/cutscene');
  limo = await import('../src/client/cutscene/limo');
  ({ Person } = await import('../src/client/people'));
  ({ estimate } = await import('../src/client/cutscene/script'));
});
afterEach(() => vi.restoreAllMocks());

function setup(o: { xr?: boolean } = {}) {
  const xr = o.xr ?? true;
  const scene = new THREE.Scene();
  const rig = new THREE.Group();
  scene.add(rig);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.01, 50);
  rig.add(camera);
  camera.position.set(0.05, 1.2, 0.02);
  const root = new THREE.Group();
  scene.add(root);
  const ctrls: THREE.Group[] = [];
  const renderer = { xr: { isPresenting: xr, getController: (i: number) => (ctrls[i] ??= new THREE.Group()) } };
  const ia: InteractionT = new Interaction(fakeElement() as unknown as HTMLElement, camera, renderer as unknown as THREE.WebGLRenderer, rig);
  // As main.ts sets it in the limo (VR): the table pointer's on; your lap is the "table".
  ia.tableMode = () => xr;
  ia.surfaceY = () => limo.SEAT_TOP + 0.2;
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const crew = ['Rocco', 'Dev', 'Mikey'].map((name) => ({ name, person: new Person('buddy', { kind: 'male_suit', height: 1.8 } as never) }));
  const pads: { handedness: string; gamepad: Gamepad; isHand: boolean }[] = [];
  const log = { curb: 0 };
  const deps: CutsceneDeps = {
    root,
    rig,
    camera,
    listener: null,
    inXR: () => xr,
    crowdNow: () => 0,
    crew: () => crew,
    seatCrew: () => {},
    settleCrew: () => {},
    driver: null,
    valet: () => null,
    say: (_w, _n, _p, text) => estimate(text),
    take: () => null,
    caption: () => {},
    hush: () => {},
    pulseWatch: () => {},
    toCurb: () => log.curb++,
    hold: () => {},
    gamepads: () => pads,
    register: (item) => ia.register(item),
  };
  const cs: CutsceneT = new cut.Cutscene(deps);
  cs.start();
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) {
      now += 1000 / 72;
      cs.update(1 / 72);
      scene.updateMatrixWorld(true);
      ia.update();
    }
  };
  // Where the button is in your rig's frame (it rides the car with you: constant).
  frames(2);
  const btn = () => rig.worldToLocal(cs.skipBtn.getWorldPosition(new THREE.Vector3()));
  const head = () => camera.position.clone();
  const connect = (i: number, data: Record<string, unknown>) => ctrls[i].dispatchEvent({ type: 'connected', data } as never);
  /** A controller (rig frame) at `from` aimed at `to`. */
  const aim = (i: number, from: THREE.Vector3, to: THREE.Vector3) => {
    const c = ctrls[i];
    c.position.copy(from);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), to.clone().sub(from).normalize());
  };
  const press = (i: number) => {
    ctrls[i].dispatchEvent({ type: 'selectstart' } as never);
    frames(2);
    ctrls[i].dispatchEvent({ type: 'select' } as never);
    ctrls[i].dispatchEvent({ type: 'selectend' } as never);
  };
  return { cs, ia, rig, camera, frames, btn, head, connect, aim, press, pads, log };
}

describe('the skip button in the cabin', () => {
  it('floats in reach ahead of your seat, below your eyes, turned to you; only in VR, only in the car', () => {
    const h = setup();
    const eye = new THREE.Vector3(limo.SEATS.you.x, limo.SEATS.you.eye, limo.SEATS.you.eyeZ);
    const b = new THREE.Vector3(cut.SKIP_BTN.x, cut.SKIP_BTN.y, cut.SKIP_BTN.z);
    const to = b.clone().sub(eye);
    // Within arm's reach (seated: ~0.6 m), comfortably low (not in the way of the boys' faces), ahead.
    expect(to.length()).toBeGreaterThan(0.4);
    expect(to.length()).toBeLessThan(0.62);
    expect(-to.y).toBeGreaterThan(0.2);
    expect(-to.y).toBeLessThan(0.45);
    expect(Math.atan2(Math.abs(to.x), to.z)).toBeLessThan(0.4);
    // Over your knees, under the cabin's roof, inside the car.
    expect(b.y).toBeGreaterThan(limo.SEAT_TOP + 0.2);
    expect(Math.abs(b.x)).toBeLessThan(limo.LIMO.wid / 2 - 0.2);
    expect(b.z).toBeLessThan(limo.BENCH.facing.front - 0.3);
    // Its face toward your eyes.
    h.cs.skipBtn.updateMatrixWorld(true);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(h.cs.skipBtn.matrixWorld);
    const toEye = h.camera.getWorldPosition(new THREE.Vector3()).sub(h.cs.skipBtn.getWorldPosition(new THREE.Vector3())).normalize();
    expect(n.dot(toEye)).toBeGreaterThan(0.95);
    expect(h.cs.skipBtn.visible).toBe(true);
    // On a screen: the page's own button (and Esc, Enter, Space); none in the cabin.
    const d = setup({ xr: false });
    expect(d.cs.skipBtn.visible).toBe(false);
  });

  it('a hint says how, the first few seconds, then goes', () => {
    const h = setup();
    expect(cut.SKIP_HINT.text).toBe('Hold A / pinch-hold or press Skip');
    expect(h.cs.hintOn).toBe(true);
    h.frames(72 * 4);
    expect(h.cs.hintOn).toBe(true);
    h.frames(72 * 3);
    expect(h.cs.hintOn).toBe(false);
    expect(h.cs.skipBtn.visible).toBe(true);
    expect(h.cs.flow.skipped).toBe(false);
  });

  it('a Quest controller: point at it and pull the trigger', () => {
    const h = setup();
    h.connect(0, { targetRayMode: 'tracked-pointer', handedness: 'right' });
    // Pointed elsewhere (out of the window): a pull does nothing.
    const hand = h.head().add(new THREE.Vector3(-0.15, -0.35, -0.25));
    h.aim(0, hand, hand.clone().add(new THREE.Vector3(-1, 0.2, -0.3)));
    h.frames(3);
    h.press(0);
    expect(h.cs.flow.skipped).toBe(false);
    // At the button.
    h.aim(0, hand, h.btn());
    h.frames(3);
    expect(h.ia.tableRays()[0]?.on?.object).toBe(h.cs.skipBtn);
    h.press(0);
    expect(h.cs.flow.skipped).toBe(true);
    h.frames(72 * 3);
    expect(h.log.curb).toBe(1);
  });

  it('Quest hands: point at it with your index finger, pinch', () => {
    const h = setup();
    const tip = h.head().add(new THREE.Vector3(-0.08, -0.2, -0.22));
    // (The finger's tip and direction, as hands.ts reports them, in the world: the rig rides the car.)
    h.ia.fingerAim = () => {
      const t = h.rig.localToWorld(tip.clone());
      const d = h.rig.localToWorld(h.btn()).sub(t).normalize();
      return { tip: t, dir: d, pointing: true, thumbGap: Infinity };
    };
    h.connect(1, { targetRayMode: 'tracked-pointer', handedness: 'right', hand: {} });
    h.aim(1, tip, h.btn());
    h.frames(30);
    expect(h.ia.tableRays()).toHaveLength(1);
    expect(h.ia.tableRays()[0].on?.object).toBe(h.cs.skipBtn);
    h.press(1);
    expect(h.cs.flow.skipped).toBe(true);
  });

  it('Aura / transient pointer: look at it and pinch', () => {
    const h = setup();
    const eye = h.head();
    h.connect(2, { targetRayMode: 'transient-pointer', handedness: 'none' });
    h.aim(2, eye, h.btn());
    h.frames(2);
    h.press(2);
    expect(h.cs.flow.skipped).toBe(true);
  });

  it('poke it with a fingertip', () => {
    const h = setup();
    const b = h.btn();
    const n = h.head().sub(b).normalize();
    let d = 0.08;
    h.ia.pokers = () => [{ id: 'right', tip: h.rig.localToWorld(b.clone().addScaledVector(n, d)), extended: true }];
    h.frames(2);
    // Pushed in, face first.
    for (let k = 0; k < 12; k++) {
      d -= 0.01;
      h.frames(1);
    }
    expect(h.cs.flow.skipped).toBe(true);
  });

  it('and a face button held (or a pinch held) still skips; its progress fills the button', () => {
    const h = setup();
    const btn = (pressed: boolean) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
    const buttons = [btn(false), btn(false), btn(false), btn(false), btn(true), btn(false)];
    h.pads.push({ handedness: 'right', isHand: false, gamepad: { buttons } as unknown as Gamepad });
    h.frames(36);
    expect(h.cs.holdK).toBeGreaterThan(0.4);
    expect(h.cs.flow.skipped).toBe(false);
    h.frames(40);
    expect(h.cs.flow.skipped).toBe(true);
  });
});
