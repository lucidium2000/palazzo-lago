import { describe, expect, it } from 'vitest';
import { PadLocomotion, PAD_STALE, type PadSource } from '../src/client/padmove';
import {
  controllerJump,
  DragStick,
  inView,
  keysLoco,
  locoActive,
  padToLoco,
  PINCH_FULL,
  PinchDrag,
  rayOffset,
  RAY_FULL_ANGLE,
  WheelStick,
} from '../src/client/locofallback';

const btn = (touched = false, pressed = false) => ({ pressed, touched, value: pressed ? 1 : 0 });
const pad = (n = 4, b = 4) => ({ axes: new Array(n).fill(0) as number[], buttons: Array.from({ length: b }, () => btn()) });
const src = (gamepad: ReturnType<typeof pad>, handedness = 'none', extra: Partial<PadSource> = {}): PadSource => ({ handedness, gamepad, ...extra });

describe('touchpad axes scanning and the touched fallback', () => {
  it('a touchpad (by profile) whose finger is on axes 2/3 is read there, not as a thumbstick', () => {
    const loco = new PadLocomotion();
    const p = pad();
    const s = [src(p, 'right', { profiles: ['generic-trigger-touchpad'] })];
    p.axes[3] = -0.6;
    const r = loco.read(s, 1);
    expect(r).toMatchObject({ moveY: -1, gait: 'walk', padOnly: true });
    expect(loco.anyStick).toBe(false);
  });

  it('gates on whichever button reports touched while the finger moves', () => {
    const loco = new PadLocomotion();
    const p = pad(2, 6);
    const s = [src(p)];
    p.axes[1] = -0.6;
    p.buttons[4] = btn(true);
    expect(loco.read(s, 1).gait).toBe('walk');
    p.buttons[4] = btn(false); // lifted, last position still reported
    expect(loco.read(s, 1.05).gait).toBeNull();
  });

  it('never reports touched: off-centre counts until the axes freeze', () => {
    const loco = new PadLocomotion();
    const p = pad(2, 1);
    const s = [src(p)];
    p.axes[1] = -0.6;
    expect(loco.read(s, 1).gait).toBe('walk');
    p.axes[1] = -0.61; // a live finger wiggles
    expect(loco.read(s, 1.4).gait).toBe('walk');
    expect(loco.read(s, 1.4 + PAD_STALE / 2).gait).toBe('walk');
    expect(loco.read(s, 1.4 + PAD_STALE + 0.05).gait).toBeNull(); // frozen: finger lifted
    p.axes[1] = -0.5;
    expect(loco.read(s, 3).gait).toBe('walk');
  });

  it('Quest thumbsticks unchanged (with their real profiles)', () => {
    const loco = new PadLocomotion();
    const l = pad(4, 7),
      r = pad(4, 7);
    const prof = ['meta-quest-touch-plus', 'generic-trigger-squeeze-thumbstick'];
    l.axes[2] = 0.3;
    l.axes[3] = -0.7;
    r.axes[2] = 0.8;
    const out = loco.read([src(l, 'left', { profiles: prof }), src(r, 'right', { profiles: prof })], 1);
    expect(out).toEqual({ moveX: 0.3, moveY: -0.7, turnX: 0.8, gait: null, walkK: 0, padOnly: false });
    expect(loco.anyStick).toBe(true);
    // Stale timeouts never touch a stick.
    expect(loco.read([src(l, 'left', { profiles: prof }), src(r, 'right', { profiles: prof })], 10)).toEqual(out);
  });
});

describe('press and drag (transient pointer, DOM pointer)', () => {
  it('a tap stays a tap; past the threshold it drives', () => {
    const d = new DragStick(1, 0.2);
    d.start(0, 0);
    d.move(0.1, 0.05);
    expect(d.dragging).toBe(false);
    expect(d.stick()).toEqual([0, 0]);
    d.move(0, 0.5);
    expect(d.dragging).toBe(true);
    const [x, y] = d.stick();
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-0.5); // up = forward (stick y negative)
    expect(padToLoco(x, y, { running: false }).gait).toBe('walk');
    d.move(0, 2);
    expect(Math.hypot(...d.stick())).toBeCloseTo(1); // clamped
    expect(padToLoco(...d.stick(), { running: false }).gait).toBe('run');
    d.end();
    expect(d.stick()).toEqual([0, 0]);
  });

  it('a transient pointer ray: tilting it up walks, sideways turns, head-relative', () => {
    const fwd = { x: 0, y: 0, z: -1 };
    const o = { x: 0.1, y: -0.3, z: -0.2 };
    const a = 0.2;
    const up = { x: 0, y: Math.sin(a), z: -Math.cos(a) };
    const [x, y] = rayOffset(fwd, o, up, o);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(a / RAY_FULL_ANGLE);
    const right = { x: Math.sin(0.3), y: 0, z: -Math.cos(0.3) };
    expect(rayOffset(fwd, o, right, o)[0]).toBeCloseTo(0.3 / RAY_FULL_ANGLE);
    // Its origin pushed forward 6 cm (a hand-driven pointer): forward.
    const [, py] = rayOffset(fwd, o, fwd, { ...o, z: o.z - 0.06 });
    expect(py).toBeCloseTo(0.5);
    // Through a DragStick as the select wiring does: a 2° wobble is still a tap.
    const d = new DragStick(1, 0.2);
    d.start(0, 0);
    d.move(...rayOffset(fwd, o, { x: 0, y: Math.sin(0.035), z: -Math.cos(0.035) }, o));
    expect(d.dragging).toBe(false);
  });

  it('DOM pointer drag in pixels, relative movement', () => {
    const d = new DragStick(120, 12);
    d.start(0, 0);
    d.moveBy(0, 8); // 8 px up: still a click
    expect(d.dragging).toBe(false);
    d.moveBy(0, 52); // 60 px up
    expect(d.stick()[1]).toBeCloseTo(-0.5);
    d.moveBy(80, 0);
    const l = padToLoco(...d.stick(), { running: false });
    expect(l.turnX).toBeGreaterThan(0.15);
  });
});

describe('wheel and keys', () => {
  it('two-finger scroll walks and turns, and decays when it stops', () => {
    const w = new WheelStick(150, 0.25);
    w.add(0, 90);
    expect(w.stick()[1]).toBeCloseTo(-0.6);
    expect(padToLoco(...w.stick(), { running: false }).moveY).toBe(-1);
    // A steady scroll holds it up.
    for (let i = 0; i < 30; i++) {
      w.update(1 / 60);
      w.add(0, 8);
    }
    expect(w.fwd).toBeGreaterThan(0.6);
    for (let i = 0; i < 30; i++) w.update(1 / 60);
    expect(locoActive(padToLoco(...w.stick(), { running: false }))).toBe(false); // half a second after: stopped
    for (let i = 0; i < 60; i++) w.update(1 / 60);
    expect(w.fwd).toBe(0);
    w.add(-3, 0, 1); // lines
    expect(w.stick()[0]).toBeCloseTo(-0.32);
  });

  it('arrow keys and WASD', () => {
    expect(keysLoco(new Set(['KeyW']))).toMatchObject({ moveY: -1, gait: 'walk' });
    expect(keysLoco(new Set(['ArrowUp', 'ShiftLeft']))).toMatchObject({ moveY: -1, gait: 'run' });
    expect(keysLoco(new Set(['ArrowDown'])).moveY).toBe(1);
    expect(keysLoco(new Set(['KeyA'])).moveX).toBe(-1);
    expect(keysLoco(new Set(['ArrowRight'])).turnX).toBe(1);
    expect(locoActive(keysLoco(new Set()))).toBe(false);
  });
});

describe('left pinch and drag', () => {
  it('needs more than 6 cm before it drives; forward walks, further runs, sideways turns', () => {
    const p = new PinchDrag();
    const o = { x: 0.1, y: 1.1, z: -0.3 };
    p.begin(o, 0, true);
    expect(p.update({ ...o, z: o.z - 0.05 }, false)).toEqual([0, 0]);
    expect(p.dragging).toBe(false);
    const xy = p.update({ ...o, z: o.z - 0.1 }, false);
    expect(p.dragging).toBe(true);
    expect(xy[1]).toBeCloseTo(-0.1 / PINCH_FULL);
    expect(padToLoco(...xy, { running: false }).gait).toBe('walk');
    expect(padToLoco(...p.update({ ...o, z: o.z - 0.2 }, false), { running: false }).gait).toBe('run');
    const side = p.update({ ...o, x: o.x + 0.15 }, false);
    expect(padToLoco(...side, { running: false }).turnX).toBeGreaterThan(0.15);
    p.end();
    expect(p.update({ ...o, z: o.z - 0.2 }, false)).toEqual([0, 0]);
  });

  it('follows the head yaw at the pinch', () => {
    const p = new PinchDrag();
    p.begin({ x: 0, y: 1, z: 0 }, Math.PI / 2, true); // looking toward -X
    const [x, y] = p.update({ x: -0.1, y: 1, z: 0 }, false);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-0.5);
  });

  it('never drives a pinch that grabbed (or started ineligible)', () => {
    const p = new PinchDrag();
    p.begin({ x: 0, y: 1, z: 0 }, 0, false);
    expect(p.update({ x: 0, y: 1, z: -0.15 }, false)).toEqual([0, 0]);
    p.end();
    p.begin({ x: 0, y: 1, z: 0 }, 0, true);
    p.update({ x: 0, y: 1, z: -0.1 }, false);
    expect(p.dragging).toBe(true);
    expect(p.update({ x: 0, y: 1, z: -0.12 }, true)).toEqual([0, 0]); // grabbed mid-drag
    expect(p.update({ x: 0, y: 1, z: -0.12 }, false)).toEqual([0, 0]); // stays off until released
  });
});

// --- Hand walking helpers (thumbwalk.ts has its own tests) -------------------------

const view = { head: { x: 0, y: 1.6, z: 0 }, look: { x: 0, y: 0, z: -1 } };

describe('hand walking: in view, and the controller jump', () => {
  it('in view: about 60° from where you look', () => {
    expect(inView({ ...view, at: { x: -0.1, y: 1.4, z: -0.4 } })).toBe(true);
    expect(inView({ ...view, at: { x: -0.5, y: 1.0, z: 0.1 } })).toBe(false); // down by your side
    expect(inView({ ...view, at: { x: -0.4, y: 1.6, z: -0.4 } })).toBe(true); // 45° off
    expect(inView({ ...view, at: { x: -0.4, y: 1.6, z: 0.1 } })).toBe(false); // beside you
  });

  it('the right squeeze no longer jumps under hand tracking; controllers keep A', () => {
    const b = (pressed: boolean) => ({ buttons: [btn(), btn(), btn(), btn(), btn(false, pressed)] });
    expect(controllerJump([{ handedness: 'right', isHand: true, gamepad: b(true) }])).toBe(false);
    expect(controllerJump([{ handedness: 'right', isHand: false, gamepad: b(true) }])).toBe(true);
    expect(controllerJump([{ handedness: 'left', isHand: false, gamepad: b(true) }])).toBe(false);
  });
});
