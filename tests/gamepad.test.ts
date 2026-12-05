import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BTN,
  ButtonEdges,
  dispatchKey,
  GamepadInput,
  IDLE_CONTEXT,
  isStandardPad,
  lookCurve,
  padHint,
  radialDeadzone,
  regularAction,
  SOFT_AB,
  SOFT_DPAD,
  STICK_DEAD,
  vrAction,
  type PadContext,
  type PadDeps,
  type PadLike,
} from '../src/client/gamepad';
import { cycleChar, PadUI, pickNext, type PadItem, type PadScope, type Rect } from '../src/client/padui';
import { World } from '../src/client/world';

// --- A fake navigator.getGamepads(): one standard pad we press buttons on ------------------

class FakePad implements PadLike {
  id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)';
  index = 0;
  mapping = 'standard';
  connected = true;
  timestamp = 1;
  axes = [0, 0, 0, 0];
  buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  rumbles: Record<string, number>[] = [];
  vibrationActuator = { playEffect: (_t: string, p: Record<string, number>) => this.rumbles.push(p) };
  set(b: number, on: boolean) {
    this.buttons[b].pressed = on;
    this.buttons[b].value = on ? 1 : 0;
  }
}

/** An XR controller's gamepad ('xr-standard'), as the headset's own controllers report. */
const xrPad = () => ({ id: 'Oculus Touch (Right)', mapping: 'xr-standard', axes: [0, 0, 0, 0] as number[], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0 })) });

interface Log {
  keys: string[];
  moves: [number, number, boolean][];
  looks: [number, number][];
  calls: string[];
  vr: string[];
  vrMoves: [number, number, number, boolean][];
}

function rig(o: { ctx?: Partial<PadContext>; xr?: boolean; started?: boolean; pads?: (PadLike | null)[]; xrPads?: unknown[]; ui?: PadDeps['ui']; uiSoft?: PadDeps['uiSoft']; replies?: number; gaze?: boolean; key?: PadDeps['key']; onConnect?: PadDeps['onConnect'] } = {}) {
  const pad = new FakePad();
  const log: Log = { keys: [], moves: [], looks: [], calls: [], vr: [], vrMoves: [] };
  let t = 0;
  const st = { xr: o.xr ?? false, started: o.started ?? true, ctx: { ...IDLE_CONTEXT, ...o.ctx } as PadContext, replies: o.replies ?? 0, gaze: o.gaze ?? false };
  const deps: PadDeps = {
    getGamepads: () => o.pads ?? [pad],
    xrGamepads: (into) => (o.xrPads ?? []).forEach((g) => into.add(g)),
    inXR: () => st.xr,
    started: () => st.started,
    context: () => st.ctx,
    key: o.key ?? ((code, down) => log.keys.push(`${code}${down ? '↓' : '↑'}`)),
    move: (x, y, run) => log.moves.push([x, y, run]),
    look: (a, b) => log.looks.push([a, b]),
    use: () => (log.calls.push('use'), true),
    chip: (d) => log.calls.push(`chip${d}`),
    primary: () => log.calls.push('primary'),
    help: () => log.calls.push('help'),
    arcade: () => false,
    claimed: () => false,
    ui: o.ui ?? (() => false),
    uiSoft: o.uiSoft,
    vrMove: (a, b, c, d) => log.vrMoves.push([a, b, c, d]),
    crouch: (on) => on && log.calls.push('crouch'),
    gaze: () => st.gaze,
    vr: (a) => log.vr.push(a),
    replies: () => st.replies,
    now: () => t,
    onConnect: o.onConnect,
  };
  const input = new GamepadInput(deps, { invertY: false, sensitivity: 1 });
  const step = (n = 1, dt = 1 / 60) => {
    for (let i = 0; i < n; i++) {
      t += dt;
      pad.timestamp++;
      input.update(dt);
    }
  };
  /** Press and let go of a button (a frame each), as a person would. */
  const press = (b: number, frames = 3) => {
    pad.set(b, true);
    step(frames);
    pad.set(b, false);
    step(1);
  };
  step(1); // the pad is found (nothing already held fires)
  return { pad, log, input, step, press, st };
}

describe('dead zones and curves', () => {
  it('radial dead zone: nothing inside it, rescaled outside, full at the edge', () => {
    const o = { x: 0, y: 0 };
    expect(radialDeadzone(0.1, 0.1, STICK_DEAD, o)).toEqual({ x: 0, y: 0 });
    radialDeadzone(1, 0, STICK_DEAD, o);
    expect(o.x).toBeCloseTo(1);
    radialDeadzone(STICK_DEAD + 0.001, 0, STICK_DEAD, o);
    expect(o.x).toBeLessThan(0.01); // no jump at the edge of the dead zone
    radialDeadzone(0.6, 0.8, STICK_DEAD, o); // a full diagonal push keeps its direction
    expect(Math.hypot(o.x, o.y)).toBeCloseTo(1);
    expect(o.y / o.x).toBeCloseTo(0.8 / 0.6);
  });
  it('look curve: fine near the centre, full at the edge', () => {
    const o = { x: 0, y: 0 };
    lookCurve(0.2, 0, o);
    expect(o.x).toBeLessThan(0.1);
    lookCurve(1, 0, o);
    expect(o.x).toBeCloseTo(1);
  });
});

describe('which pads are ours', () => {
  it('standard pads only; never the headset controllers (xr-standard, or the same object as an XR input source)', () => {
    const p = new FakePad();
    expect(isStandardPad(p)).toBe(true);
    expect(isStandardPad(xrPad())).toBe(false);
    expect(isStandardPad({ ...xrPad(), mapping: 'standard' })).toBe(false); // an Oculus Touch listed as standard
    expect(isStandardPad(p, new Set([p]))).toBe(false); // it's an XR input source's gamepad
    expect(isStandardPad({ ...p, connected: false })).toBe(false);
    // An unmapped pad counts only if it's pad-shaped (a headset browser listing a Bluetooth Xbox pad without the mapping).
    expect(isStandardPad({ ...p, mapping: '' })).toBe(p.buttons.length >= 16 && p.axes.length >= 4);
    expect(isStandardPad({ ...p, mapping: '', buttons: p.buttons.slice(0, 6) })).toBe(false);
    expect(isStandardPad({ ...p, mapping: '', axes: [0, 0] })).toBe(false);
    expect(isStandardPad(null)).toBe(false);
  });
  it('an XR controller in getGamepads is never driven: no movement, no actions', () => {
    const x = xrPad();
    x.axes[1] = -1;
    (x.buttons[0] as { pressed: boolean }).pressed = true;
    const r = rig({ pads: [x as PadLike], xr: true, xrPads: [x] });
    r.step(5);
    expect(r.input.pad).toBeNull();
    expect(r.log.vrMoves.every(([a, b, c]) => a === 0 && b === 0 && c === 0)).toBe(true);
    expect(r.log.vr).toEqual([]);
  });
  it('a standard pad that is also an XR input source gamepad is skipped (no double handling)', () => {
    const p = new FakePad();
    p.axes[1] = -1;
    const r = rig({ pads: [p], xr: true, xrPads: [p] });
    r.step(3);
    expect(r.input.pad).toBeNull();
    expect(r.log.vrMoves.every(([a, b]) => a === 0 && b === 0)).toBe(true);
  });
});

describe('screens: walking and looking', () => {
  it('the left stick walks: forward is up, speed follows the push, past the dead zone only', () => {
    const r = rig();
    r.pad.axes[0] = 0.05;
    r.pad.axes[1] = -0.1;
    r.step();
    expect(r.log.moves.at(-1)).toEqual([0, 0, false]);
    r.pad.axes[0] = 0;
    r.pad.axes[1] = -0.5;
    r.step();
    const [x, y, run] = r.log.moves.at(-1)!;
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(0.5); // forward, half speed (the existing analog walk path)
    expect(run).toBe(false);
    r.pad.axes[0] = 1;
    r.pad.axes[1] = 0;
    r.step();
    expect(r.log.moves.at(-1)![0]).toBeCloseTo(1); // strafe right, full
  });
  it('clicking the left stick toggles run; letting go of the stick ends it', () => {
    const r = rig();
    r.pad.axes[1] = -0.7;
    r.press(BTN.L3);
    expect(r.log.moves.at(-1)![2]).toBe(true);
    r.press(BTN.L3);
    expect(r.log.moves.at(-1)![2]).toBe(false);
    r.press(BTN.L3);
    r.pad.axes[1] = 0;
    r.step();
    r.pad.axes[1] = -0.7;
    r.step();
    expect(r.log.moves.at(-1)![2]).toBe(false);
  });
  it('the right stick looks: right turns right, up looks up, invert Y flips it; the dead zone holds still', () => {
    const r = rig();
    r.pad.axes[2] = 0.1;
    r.pad.axes[3] = 0.1;
    r.step();
    expect(r.log.looks).toEqual([]);
    r.pad.axes[2] = 1;
    r.pad.axes[3] = 0;
    r.step();
    expect(r.log.looks.at(-1)![0]).toBeGreaterThan(0);
    r.pad.axes[2] = 0;
    r.pad.axes[3] = -1; // stick up
    r.step();
    expect(r.log.looks.at(-1)![1]).toBeLessThan(0); // look up (pitch delta "down" is negative)
    r.input.settings.invertY = true;
    r.step();
    expect(r.log.looks.at(-1)![1]).toBeGreaterThan(0);
  });
  it('look speed scales with sensitivity and the frame time (about 2.6 rad/s at full)', () => {
    const r = rig();
    r.pad.axes[2] = 1;
    r.step(60);
    const total = r.log.looks.reduce((s, l) => s + l[0], 0);
    expect(total).toBeGreaterThan(2.3);
    expect(total).toBeLessThan(2.9);
    r.input.settings.sensitivity = 2;
    r.log.looks.length = 0;
    r.step(60);
    expect(r.log.looks.reduce((s, l) => s + l[0], 0)).toBeCloseTo(total * 2, 1);
  });
});

describe('screens: buttons', () => {
  it('one press is one action, however long it is held', () => {
    const r = rig({ ctx: { aimTarget: true } });
    r.press(BTN.A, 30);
    expect(r.log.calls.filter((c) => c === 'use')).toHaveLength(1);
    r.press(BTN.X, 20);
    expect(r.log.keys).toEqual(['KeyF↓', 'KeyF↑']);
  });
  it('a button already held when the pad shows up does nothing until pressed again', () => {
    const pad = new FakePad();
    pad.set(BTN.Y, true);
    const r = rig({ pads: [pad] });
    r.step(5);
    expect(r.log.keys).toEqual([]);
    pad.set(BTN.Y, false);
    r.step();
    pad.set(BTN.Y, true);
    r.step();
    expect(r.log.keys).toEqual(['KeyN↓', 'KeyN↑']);
  });
  it('A: uses what the crosshair is on; else sits down (E); else jumps (Space); never jumps at a game', () => {
    expect(regularAction(BTN.A, { ...IDLE_CONTEXT, aimTarget: true, nearSeat: true })).toEqual({ kind: 'use' });
    expect(regularAction(BTN.A, { ...IDLE_CONTEXT, nearSeat: true })).toEqual({ kind: 'key', code: 'KeyE', hold: false });
    expect(regularAction(BTN.A, IDLE_CONTEXT)).toEqual({ kind: 'key', code: 'Space', hold: false });
    expect(regularAction(BTN.A, { ...IDLE_CONTEXT, atGame: true })).toBeNull();
    expect(regularAction(BTN.A, { ...IDLE_CONTEXT, seated: true })).toBeNull();
  });
  it('B backs out: set it down (Q), out of the bowling stance (Backspace), stand up (E)', () => {
    expect(regularAction(BTN.B, { ...IDLE_CONTEXT, holding: true, seated: true })).toMatchObject({ code: 'KeyQ' });
    expect(regularAction(BTN.B, { ...IDLE_CONTEXT, bowling: true })).toMatchObject({ code: 'Backspace' });
    expect(regularAction(BTN.B, { ...IDLE_CONTEXT, seated: true })).toMatchObject({ code: 'KeyE' });
    expect(regularAction(BTN.B, IDLE_CONTEXT)).toBeNull();
  });
  it('triggers are your hands: RT punches / plays the table / throws / slaps; LT blocks (held) or pours (held)', () => {
    expect(regularAction(BTN.RT, { ...IDLE_CONTEXT, fight: true })).toMatchObject({ code: 'KeyF' });
    expect(regularAction(BTN.RT, { ...IDLE_CONTEXT, atGame: true, primary: true })).toEqual({ kind: 'primary' });
    expect(regularAction(BTN.RT, { ...IDLE_CONTEXT, atGame: true })).toEqual({ kind: 'key', code: 'Space', hold: true });
    expect(regularAction(BTN.RT, { ...IDLE_CONTEXT, holding: true })).toMatchObject({ code: 'KeyX' });
    expect(regularAction(BTN.RT, { ...IDLE_CONTEXT, canSlap: true })).toMatchObject({ code: 'KeyY' });
    expect(regularAction(BTN.LT, { ...IDLE_CONTEXT, fight: true })).toEqual({ kind: 'key', code: 'KeyH', hold: true });
    expect(regularAction(BTN.LT, { ...IDLE_CONTEXT, holding: true })).toEqual({ kind: 'key', code: 'KeyP', hold: true });
  });
  it('a held key stays down while the button does (LT blocks in a fight until let go)', () => {
    const r = rig({ ctx: { fight: true } });
    r.pad.buttons[BTN.LT].value = 0.9;
    r.pad.buttons[BTN.LT].pressed = true;
    r.step(10);
    expect(r.log.keys).toEqual(['KeyH↓']);
    r.pad.buttons[BTN.LT].value = 0.1; // a light touch is not a pull
    r.step();
    expect(r.log.keys).toEqual(['KeyH↓', 'KeyH↑']);
  });
  it('bumpers cycle the chip at a table, else clink (G) and dance (J); Start is Help; View the map', () => {
    const r = rig({ ctx: { chips: true, atGame: true } });
    r.press(BTN.RB);
    r.press(BTN.LB);
    expect(r.log.calls).toEqual(['chip1', 'chip-1']);
    expect(regularAction(BTN.LB, IDLE_CONTEXT)).toMatchObject({ code: 'KeyG' });
    expect(regularAction(BTN.RB, IDLE_CONTEXT)).toMatchObject({ code: 'KeyJ' });
    r.press(BTN.START);
    expect(r.log.calls).toContain('help');
    r.press(BTN.BACK);
    expect(r.log.keys).toEqual(['KeyM↓', 'KeyM↑']);
  });
  it('every mapped key runs the same handler the keyboard key does', () => {
    // A stand-in for the window: handlers registered the way the game registers them (by e.code).
    const g = globalThis as Record<string, unknown>;
    g.KeyboardEvent ??= class extends Event {
      code: string;
      key: string;
      repeat = false;
      constructor(type: string, init: { code: string; key: string; bubbles?: boolean }) {
        super(type, init);
        this.code = init.code;
        this.key = init.key;
      }
    };
    const win = new EventTarget();
    const ran: string[] = [];
    const handlers: Record<string, string> = { KeyE: 'sit/stand', KeyQ: 'put down', KeyF: 'use held', KeyN: 'goals', KeyG: 'clink', KeyJ: 'dance', KeyM: 'map', KeyI: 'bag', KeyU: 'take off', KeyK: 'photo', KeyT: 'chat', KeyH: 'block', KeyP: 'pour', KeyX: 'throw', KeyY: 'slap', KeyC: 'crouch', Space: 'jump', Backspace: 'leave stance' };
    win.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent;
      if (k.repeat || !handlers[k.code]) return;
      ran.push(handlers[k.code]);
    });
    // The keyboard: each key once.
    for (const code of Object.keys(handlers)) win.dispatchEvent(new (g.KeyboardEvent as typeof KeyboardEvent)('keydown', { code, key: code }));
    const byKeyboard = [...ran];
    ran.length = 0;
    // The pad: each button in the context that maps it to that key.
    const presses: [number, Partial<PadContext>][] = [
      [BTN.A, { nearSeat: true }],
      [BTN.B, { holding: true }],
      [BTN.X, {}],
      [BTN.Y, {}],
      [BTN.LB, {}],
      [BTN.RB, {}],
      [BTN.BACK, {}],
      [BTN.UP, {}],
      [BTN.DOWN, {}],
      [BTN.LEFT, {}],
      [BTN.RIGHT, {}],
      [BTN.LT, { fight: true }],
      [BTN.LT, { holding: true }],
      [BTN.RT, { holding: true }],
      [BTN.RT, { canSlap: true }],
      [BTN.R3, {}],
      [BTN.A, {}],
      [BTN.B, { bowling: true }],
    ];
    for (const [b, ctx] of presses) {
      const r = rig({ ctx, key: (code, down) => dispatchKey(code, down, win) });
      r.press(b);
    }
    expect(ran.sort()).toEqual(byKeyboard.sort());
  });
});

describe('VR: a pad paired to the headset', () => {
  it('replies: A, B, X answer 1, 2, 3; otherwise A presses what the gaze dot is on, or jumps; Y goals, Start the menu', () => {
    expect(vrAction(BTN.A, { replies: 3, gazeTarget: true })).toBe('reply1');
    expect(vrAction(BTN.B, { replies: 3, gazeTarget: false })).toBe('reply2');
    expect(vrAction(BTN.X, { replies: 3, gazeTarget: false })).toBe('reply3');
    expect(vrAction(BTN.X, { replies: 2, gazeTarget: false })).toBeNull();
    expect(vrAction(BTN.A, { replies: 0, gazeTarget: true })).toBe('gaze');
    expect(vrAction(BTN.A, { replies: 0, gazeTarget: false })).toBe('jump');
    expect(vrAction(BTN.Y, { replies: 0, gazeTarget: false })).toBe('goals');
    expect(vrAction(BTN.START, { replies: 0, gazeTarget: false })).toBe('menu');
    const r = rig({ xr: true, gaze: true });
    r.press(BTN.A, 10);
    expect(r.log.vr).toEqual(['gaze']);
  });
  it('the sticks go to VR locomotion; the right stick never looks up or down; no keys pressed for walking', () => {
    const r = rig({ xr: true });
    r.pad.axes[0] = 0.5;
    r.pad.axes[1] = -1;
    r.pad.axes[2] = 0;
    r.pad.axes[3] = -1; // right stick up: nothing (no pitch in a headset)
    r.step(5);
    const [mx, my, tx] = r.log.vrMoves.at(-1)!;
    expect(mx).toBeGreaterThan(0);
    expect(my).toBeLessThan(-0.8);
    expect(tx).toBe(0);
    expect(r.log.looks).toEqual([]);
    expect(r.log.keys).toEqual([]);
    r.pad.axes[2] = 1;
    r.step();
    expect(r.log.vrMoves.at(-1)![2]).toBeCloseTo(1);
    // The D-pad turns too.
    r.pad.axes[2] = 0;
    r.pad.set(BTN.LEFT, true);
    r.step();
    expect(r.log.vrMoves.at(-1)![2]).toBe(-1);
  });
});

// --- The real Player: head-relative walking and comfort turning in VR, walking and looking on a screen ---

const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener ??= () => {};
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
g.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
const { Player } = await import('../src/client/player');

function player(xr: boolean) {
  const cam = new THREE.PerspectiveCamera();
  const w = new World();
  w.addWalkable(-20, 20, -20, 20);
  const renderer = { xr: { isPresenting: xr, addEventListener() {} }, domElement: {} } as unknown as THREE.WebGLRenderer;
  const p = new Player(cam, renderer, w);
  if (xr) cam.position.set(0, 1.65, 0);
  const ia = { gamepads: () => [] } as never;
  p.attach({ onDrag: null, onLook: null } as never);
  const pad = new FakePad();
  let t = 0;
  const input = new GamepadInput(
    {
      getGamepads: () => [pad],
      xrGamepads: () => {},
      inXR: () => xr,
      started: () => true,
      context: () => IDLE_CONTEXT,
      key: () => {},
      move: (x, y, run) => {
        p.padStick.set(x, y);
        p.padRun = run;
      },
      look: (a, b) => p.lookBy(a, b),
      use: () => false,
      chip: () => {},
      primary: () => {},
      help: () => {},
      arcade: () => false,
      claimed: () => false,
      ui: () => false,
      vrMove: (mx, my, tx, sp) => Object.assign(p.padLoco, { moveX: mx, moveY: my, turnX: tx, sprint: sp }),
      crouch: (on) => (p.padLoco.crouch = on),
      gaze: () => false,
      vr: () => {},
      replies: () => 0,
      now: () => t,
    },
    { invertY: false, sensitivity: 1 },
  );
  const run = (secs: number) => {
    for (let s = 0; s < secs; s += 1 / 72) {
      t += 1 / 72;
      pad.timestamp++;
      input.update(1 / 72);
      p.update(1 / 72, ia);
    }
  };
  const head = () => {
    p.rig.updateMatrixWorld(true);
    return cam.getWorldPosition(new THREE.Vector3());
  };
  return { p, cam, pad, run, head };
}

describe('Player with a pad', () => {
  it('VR: forward on the stick walks where your head looks (head turned 90° left: you walk -X)', () => {
    const r = player(true);
    r.cam.rotation.set(0, Math.PI / 2, 0); // looking toward -X
    const h0 = r.head();
    r.pad.axes[1] = -1;
    r.run(1);
    const d = r.head().sub(h0);
    expect(d.x).toBeLessThan(-0.8);
    expect(Math.abs(d.z)).toBeLessThan(0.1);
  });
  it('VR: snap turn by the comfort setting (one step per push), smooth when chosen; never pitch', () => {
    const r = player(true);
    r.p.comfort.smoothTurn = false;
    const y0 = r.p.rig.rotation.y;
    r.pad.axes[2] = 1;
    r.run(1);
    expect(r.p.rig.rotation.y - y0).toBeCloseTo(-r.p.comfort.snapAngle, 5);
    r.pad.axes[2] = 0;
    r.run(0.1);
    r.pad.axes[2] = 1;
    r.run(0.2);
    expect(r.p.rig.rotation.y - y0).toBeCloseTo(-2 * r.p.comfort.snapAngle, 5);
    // Smooth turning: keeps turning while held.
    r.pad.axes[2] = 0;
    r.run(0.1);
    r.p.comfort.smoothTurn = true;
    const y1 = r.p.rig.rotation.y;
    r.pad.axes[2] = 1;
    r.run(0.5);
    expect(y1 - r.p.rig.rotation.y).toBeGreaterThan(0.5);
    // Right stick up and down: the rig never pitches (only your real head does).
    r.pad.axes[2] = 0;
    r.pad.axes[3] = -1;
    r.run(0.5);
    expect(r.p.rig.rotation.x).toBe(0);
    expect(r.p.rig.rotation.z).toBe(0);
    expect(r.cam.rotation.x).toBe(0);
  });
  it('screens: the left stick walks forward, the right stick turns and pitches the view', () => {
    const r = player(false);
    const z0 = r.p.rig.position.z;
    r.pad.axes[1] = -1;
    r.run(1);
    expect(r.p.rig.position.z - z0).toBeLessThan(-0.8);
    r.pad.axes[1] = 0;
    const y0 = r.p.rig.rotation.y;
    r.pad.axes[2] = 1;
    r.run(0.5);
    expect(r.p.rig.rotation.y).toBeLessThan(y0 - 0.8); // turned right
    r.pad.axes[2] = 0;
    r.pad.axes[3] = -1;
    r.run(0.3);
    expect(r.cam.rotation.x).toBeGreaterThan(0.2); // looking up
  });
});

// --- Menus: the focus ring ---------------------------------------------------------------

class Item implements PadItem {
  classes = new Set<string>();
  clicks = 0;
  dataset: Record<string, string> = {};
  tagName = 'BUTTON';
  constructor(
    public name: string,
    private r: Rect,
  ) {}
  getBoundingClientRect() {
    return this.r;
  }
  click() {
    this.clicks++;
  }
  classList = { add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c), contains: (c: string) => this.classes.has(c) };
}

describe('menus with the pad', () => {
  it('spatial navigation picks the nearest item that way', () => {
    // A column of three, and one to the right of the middle.
    const rects: Rect[] = [
      { left: 0, top: 0, width: 100, height: 30 },
      { left: 0, top: 40, width: 100, height: 30 },
      { left: 0, top: 80, width: 100, height: 30 },
      { left: 120, top: 40, width: 60, height: 30 },
    ];
    expect(pickNext(rects, 0, 1)).toBe(1);
    expect(pickNext(rects, 1, 1)).toBe(2);
    expect(pickNext(rects, 2, 0)).toBe(1);
    expect(pickNext(rects, 1, 3)).toBe(3);
    expect(pickNext(rects, 3, 2)).toBe(1);
    expect(pickNext(rects, 0, 0)).toBe(-1);
  });

  function menu() {
    const items = [new Item('Play solo', { left: 0, top: 0, width: 100, height: 30 }), new Item('Host a room', { left: 0, top: 40, width: 100, height: 30 }), new Item('Join a friend', { left: 0, top: 80, width: 100, height: 30 })];
    let closed = 0;
    let open = true;
    const scope: PadScope = { name: 'm', modal: true, items: () => items, close: () => ((closed++, (open = false))), toggle: BTN.START };
    let ui: PadUI | undefined;
    const r = rig({
      started: false,
      ui: (e, gp, dt) => ui?.update(e, gp, dt) ?? false,
    });
    ui = new PadUI(r.input, { modal: () => (open ? scope : null), soft: () => null });
    return { r, ui, items, closed: () => closed, reopen: () => (open = true) };
  }

  it('the D-pad (or the left stick) moves the ring, A presses the ringed button, B closes; the game gets nothing', () => {
    const m = menu();
    m.r.step();
    expect(m.items[0].classes.has('pad-focus')).toBe(true); // the ring starts on the first button
    m.r.press(BTN.DOWN);
    expect(m.items[1].classes.has('pad-focus')).toBe(true);
    expect(m.items[0].classes.has('pad-focus')).toBe(false);
    // The left stick, pushed down, steps too.
    m.r.pad.axes[1] = 0.9;
    m.r.step();
    m.r.pad.axes[1] = 0;
    m.r.step();
    expect(m.items[2].classes.has('pad-focus')).toBe(true);
    m.r.press(BTN.UP);
    m.r.press(BTN.A, 10);
    expect(m.items.map((i) => i.clicks)).toEqual([0, 1, 0]);
    expect(m.r.log.keys).toEqual([]);
    expect(m.r.log.moves.every(([x, y]) => x === 0 && y === 0)).toBe(true);
    m.r.press(BTN.B);
    expect(m.closed()).toBe(1);
  });

  it('holding a direction repeats after a pause', () => {
    const items = Array.from({ length: 8 }, (_, i) => new Item(`i${i}`, { left: 0, top: i * 40, width: 100, height: 30 }));
    let ui: PadUI | undefined;
    const r = rig({ started: false, ui: (e, gp, dt) => ui?.update(e, gp, dt) ?? false });
    ui = new PadUI(r.input, { modal: () => ({ name: 'l', modal: true, items: () => items }), soft: () => null });
    r.step();
    r.pad.set(BTN.DOWN, true);
    r.step(60); // a second held: one step, then a repeat every ~0.12 s after 0.4 s
    const at = items.findIndex((i) => i.classes.has('pad-focus'));
    expect(at).toBeGreaterThanOrEqual(5);
    expect(at).toBeLessThanOrEqual(7);
  });

  it('a text box takes letters from the D-pad: up/down picks, right adds, left deletes, A is Enter', () => {
    const box = new Item('name', { left: 0, top: 0, width: 100, height: 30 });
    box.tagName = 'INPUT';
    let value = '';
    let entered = 0;
    let ui: PadUI | undefined;
    const r = rig({ started: false, ui: (e, gp, dt) => ui?.update(e, gp, dt) ?? false });
    ui = new PadUI(r.input, {
      modal: () => ({ name: 't', modal: true, items: () => [box] }),
      soft: () => null,
      isText: (el) => el === box,
      text: { get: () => value, set: (_e, v) => (value = v), enter: () => entered++, focus: () => {} },
    });
    r.step();
    r.press(BTN.A); // start typing
    r.press(BTN.UP); // ' ' -> 'A'
    r.press(BTN.UP); // 'A' -> 'B'
    r.press(BTN.RIGHT); // + 'A'
    r.press(BTN.DOWN); // 'A' -> ' '... wraps back from A
    expect(value).toBe('B ');
    r.press(BTN.LEFT);
    expect(value).toBe('B');
    r.press(BTN.A);
    expect(entered).toBe(1);
    expect(cycleChar('Z', 1)).toBe('0');
    expect(cycleChar('A', -1)).toBe(' ');
  });

  it("a table's buttons over the game: the D-pad picks one (A presses it, B lets go); walking goes on; looking lets go", () => {
    const ctl = [new Item('chip', { left: 0, top: 500, width: 50, height: 50 }), new Item('READY', { left: 60, top: 500, width: 90, height: 50 })];
    ctl[1].dataset.id = 'spin';
    let ui: PadUI | undefined;
    const r = rig({ ctx: { aimTarget: true, atGame: true }, uiSoft: (e, gp, dt) => ui?.soft(e, gp, dt) ?? 0 });
    ui = new PadUI(r.input, { modal: () => null, soft: () => ({ name: 'table', modal: false, items: () => ctl, first: () => 1 }) });
    r.press(BTN.RIGHT);
    expect(ctl[1].classes.has('pad-focus')).toBe(true);
    expect(r.log.keys).toEqual([]); // the D-pad's free-roam keys (photo, chat...) didn't fire
    r.press(BTN.A);
    expect(ctl[1].clicks).toBe(1);
    expect(r.log.calls).toEqual([]); // not also a crosshair use
    r.pad.axes[1] = -1; // walking still works
    r.step();
    expect(r.log.moves.at(-1)![1]).toBeCloseTo(1);
    r.pad.axes[1] = 0;
    r.pad.axes[2] = 0.9; // looking around lets go of the ring
    r.step();
    r.pad.axes[2] = 0;
    expect(ctl[1].classes.has('pad-focus')).toBe(false);
    r.press(BTN.A);
    expect(r.log.calls).toEqual(['use']); // A is the crosshair's again
    expect(SOFT_DPAD | SOFT_AB).toBe(3);
  });
});

describe('the rest', () => {
  it('rumble: dual-rumble on the pad in use, weighted to the side', () => {
    const r = rig();
    r.press(BTN.X);
    r.input.rumble(0.8, 120, 'left');
    expect(r.pad.rumbles.at(-1)).toMatchObject({ duration: 120, strongMagnitude: 0.8 });
    expect(r.pad.rumbles.at(-1)!.weakMagnitude).toBeCloseTo(0.32);
  });
  it('hot-plug: connect and disconnect are reported once each', () => {
    const pads: (PadLike | null)[] = [];
    const seen: string[] = [];
    const r = rig({ pads, onConnect: (_p, on) => seen.push(on ? 'on' : 'off') });
    pads.push(new FakePad());
    r.step(3);
    expect(r.input.pad).not.toBeNull();
    pads.length = 0;
    r.step(2);
    expect(r.input.pad).toBeNull();
    pads.push(new FakePad());
    r.step();
    expect(seen).toEqual(['on', 'off', 'on']);
  });
  it('crosshair hints in pad glyphs', () => {
    expect(padHint('E · Sit at roulette')).toBe('Ⓐ · Sit at roulette');
    expect(padHint('Order a drink')).toBe('Ⓐ · Order a drink');
    expect(padHint(null)).toBeNull();
  });
  it('edges: the stick as a D-pad for menus, with hysteresis', () => {
    const e = new ButtonEdges();
    const p = new FakePad();
    p.axes[1] = 0.5;
    e.update(p);
    expect(e.navPressed()).toBe(-1);
    p.axes[1] = 0.7;
    e.update(p);
    expect(e.navPressed()).toBe(1);
    p.axes[1] = 0.4; // still held (lets go under 0.35)
    e.update(p);
    expect(e.navDown(1)).toBe(true);
    p.axes[1] = 0.2;
    e.update(p);
    expect(e.navDown(1)).toBe(false);
  });
});
