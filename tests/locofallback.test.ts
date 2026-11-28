import { describe, expect, it } from 'vitest';
import { PadLocomotion, PAD_STALE, type PadSource } from '../src/client/padmove';
import {
  controllerJump,
  DragStick,
  FistWalk,
  inView,
  keysLoco,
  locoActive,
  padToLoco,
  PINCH_FULL,
  PinchDrag,
  rayOffset,
  RAY_FULL_ANGLE,
  stickDir,
  WheelStick,
  type FistFrame,
} from '../src/client/locofallback';
import { InputDiag, type DiagSource } from '../src/client/inputdiag';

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

// --- Left fist -------------------------------------------------------------------

const frame = (over: Partial<FistFrame> = {}): FistFrame => ({
  fist: true,
  // 40 cm ahead of the eyes, a little low and left: in view.
  at: { x: -0.1, y: 1.4, z: -0.4 },
  head: { x: 0, y: 1.6, z: 0 },
  look: { x: 0, y: 0, z: -1 },
  speed: 0.2,
  fighting: false,
  holding: false,
  nearHead: false,
  ...over,
});
const DT = 1 / 60;
function run(w: FistWalk, seconds: number, f: Partial<FistFrame> = {}) {
  let out = w.update(DT, frame(f));
  let jumped = w.jumped;
  for (let t = DT; t < seconds - 1e-9; t += DT) {
    out = w.update(DT, frame(f));
    jumped ||= w.jumped;
  }
  return { out, jumped };
}

describe('left fist walks', () => {
  it('in view: about 35° from where you look', () => {
    expect(inView(frame())).toBe(true);
    expect(inView(frame({ at: { x: -0.5, y: 1.0, z: 0.1 } }))).toBe(false); // down by your side
    expect(inView(frame({ at: { x: -0.4, y: 1.6, z: -0.4 } }))).toBe(false); // 45° off
  });

  it('walks after it has been held a quarter second, eases in, stops when opened', () => {
    const w = new FistWalk();
    expect(run(w, 0.2).out.gait).toBeNull();
    let r = run(w, 0.1).out;
    expect(r.gait).toBe('walk');
    expect(r.moveY).toBe(-1);
    expect(r.walkK).toBeLessThan(1); // easing in
    r = run(w, 0.3).out;
    expect(r.walkK).toBe(1);
    // Opened: eases out over a moment, then stops.
    expect(run(w, 0.05, { fist: false }).out.gait).toBe('walk');
    expect(run(w, 0.2, { fist: false }).out.gait).toBeNull();
  });

  it('out of view: no walk', () => {
    const w = new FistWalk();
    expect(run(w, 1, { at: { x: -0.4, y: 1.0, z: 0 } }).out.gait).toBeNull();
    expect(w.why).toBe('out of view');
  });

  it('a punch-speed fist neither starts nor keeps a walk, and has to be held again', () => {
    const w = new FistWalk();
    expect(run(w, 1, { speed: 3 }).out.gait).toBeNull();
    run(w, 0.5);
    expect(w.walkingNow).toBe(true);
    run(w, 0.05, { speed: 2.5 });
    expect(w.walkingNow).toBe(false);
    run(w, 0.15);
    expect(w.walkingNow).toBe(false); // the hold starts over
    run(w, 0.15);
    expect(w.walkingNow).toBe(true);
  });

  it('stands down in a fight, holding something, or by somebody’s head', () => {
    for (const over of [{ fighting: true }, { holding: true }, { nearHead: true }]) {
      const w = new FistWalk();
      expect(run(w, 1, over).out.gait).toBeNull();
      run(w, 0.5);
      expect(w.walkingNow).toBe(true);
      run(w, 0.05, over);
      expect(w.walkingNow).toBe(false);
    }
  });

  it('walks where you look', () => {
    const w = new FistWalk();
    const r = run(w, 0.6).out;
    // Looking toward -Z (yaw 0) and toward +X (yaw -90°).
    const [x0, z0] = stickDir(0, r.moveX, r.moveY);
    expect(x0).toBeCloseTo(0);
    expect(z0).toBeCloseTo(-1);
    const [x1, z1] = stickDir(-Math.PI / 2, r.moveX, r.moveY);
    expect(x1).toBeCloseTo(1);
    expect(z1).toBeCloseTo(0);
  });

  it('push the fist further out to run', () => {
    const w = new FistWalk();
    run(w, 0.5);
    expect(run(w, 0.1, { at: { x: -0.1, y: 1.4, z: -0.6 } }).out.gait).toBe('run');
    expect(run(w, 0.1).out.gait).toBe('walk');
  });
});

describe('left squeeze jumps (hand tracking)', () => {
  it('a quick squeeze jumps; a hold walks and does not jump', () => {
    const w = new FistWalk();
    expect(run(w, 0.15).jumped).toBe(false);
    expect(run(w, DT, { fist: false }).jumped).toBe(true);
    // Held past the hold time: a walk, and letting go is no jump.
    const w2 = new FistWalk();
    expect(run(w2, 0.4).jumped).toBe(false);
    expect(run(w2, DT, { fist: false }).jumped).toBe(false);
  });

  it('a squeeze that moved fast (a punch) or left view does not jump', () => {
    const w = new FistWalk();
    run(w, 0.05);
    run(w, 0.05, { speed: 3 });
    run(w, 0.05);
    expect(run(w, DT, { fist: false }).jumped).toBe(false);
    const w2 = new FistWalk();
    run(w2, 0.1, { fighting: true });
    expect(run(w2, DT, { fist: false, fighting: true }).jumped).toBe(false);
  });

  it('while walking: open and close again quickly to jump and keep walking', () => {
    const w = new FistWalk();
    run(w, 0.5);
    expect(w.walkingNow).toBe(true);
    run(w, 0.15, { fist: false });
    const r = run(w, DT);
    expect(r.jumped).toBe(true);
    expect(w.walkingNow).toBe(true); // no new hold
    expect(r.out.gait).toBe('walk');
    // Too slow a re-grip: no jump, and the hold starts over.
    run(w, 0.4, { fist: false });
    const r2 = run(w, DT);
    expect(r2.jumped).toBe(false);
    expect(w.walkingNow).toBe(false);
  });

  it('the right squeeze no longer jumps under hand tracking; controllers keep A', () => {
    const b = (pressed: boolean) => ({ buttons: [btn(), btn(), btn(), btn(), btn(false, pressed)] });
    expect(controllerJump([{ handedness: 'right', isHand: true, gamepad: b(true) }])).toBe(false);
    expect(controllerJump([{ handedness: 'right', isHand: false, gamepad: b(true) }])).toBe(true);
    expect(controllerJump([{ handedness: 'left', isHand: false, gamepad: b(true) }])).toBe(false);
  });
});

describe('controls test summary', () => {
  it('a short code per source, then the event counts', () => {
    const d = new InputDiag();
    const s: DiagSource = { targetRayMode: 'tracked-pointer', handedness: 'none', profiles: ['generic-trigger-touchpad'], hand: false, gamepad: { mapping: 'xr-standard', axes: [0, -0.5, 0, 0], buttons: [btn(), btn(), btn(true)] } };
    const h: DiagSource = { targetRayMode: 'tracked-pointer', handedness: 'left', profiles: ['generic-hand'], hand: true, gamepad: null };
    d.session.mode = 'immersive-vr';
    d.sources([s, h]);
    d.xrEvent('selectstart');
    d.xrEvent('select');
    d.domEvent('wheel', 'wheel dx0 dy12 mode0', 'win:body');
    expect(d.summary()).toEqual([
      'src0 tracked-pointer none [generic-trigger-touchpad] axes4 btn3 mv1 t2',
      'src1 tracked-pointer left [generic-hand] nogp hand',
      'sel1 sq0 ptr0 mm0 wh1 tch0 key0 vr',
    ]);
    expect(d.report()).toContain('axes: +0.00 -0.50 +0.00 +0.00');
  });
});
