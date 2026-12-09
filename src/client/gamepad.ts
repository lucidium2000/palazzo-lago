/**
 * Game controllers (Xbox, PlayStation, generic): the Gamepad API's `standard`
 * layout, read once a frame from navigator.getGamepads().
 *
 * On a screen it's a first-person layout like most Xbox games: the left stick
 * walks (a light push strolls, all the way runs; click it in to run), the
 * right stick looks, A uses what the crosshair is on (or sits down, or
 * jumps), B backs out, the triggers are your hands. Every button does what a
 * key already does: it presses that key (a synthesized keydown / keyup on
 * the window), so the game's own keyboard handlers run, nothing is wired
 * twice. Open menus and panels (the start screen, Help, Goals, the map, the
 * bar's menu, dialogs) are walked with the D-pad or the left stick: padui.ts.
 *
 * In VR a Bluetooth pad paired to the headset shows up here too (not as an
 * XR input source): it walks you (head-relative, through the comfort-aware VR
 * locomotion), turns you (snap or smooth, as the comfort setting says; never
 * pitch), and A presses whatever the small gaze dot in the middle of your view
 * is on. The headset's own controllers ('xr-standard', on the XR input
 * sources) are never read here.
 *
 * Nothing here allocates per frame.
 */

/** The standard layout's buttons (https://w3c.github.io/gamepad/#remapping). */
export const BTN = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  L3: 10,
  R3: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
  HOME: 16,
} as const;
export const N_BTN = 17;
/** The D-pad's buttons, in menu direction order (up, down, left, right). */
const DPAD = [BTN.UP, BTN.DOWN, BTN.LEFT, BTN.RIGHT] as const;

export interface PadButtonLike {
  pressed: boolean;
  value?: number;
}

export interface PadLike {
  id?: string;
  index?: number;
  mapping: string;
  connected?: boolean;
  timestamp?: number;
  axes: readonly number[];
  buttons: readonly (PadButtonLike | null | undefined)[];
  vibrationActuator?: { playEffect?(type: string, params: Record<string, number>): unknown } | null;
}

/** Stick dead zone (radial, of full deflection). */
export const STICK_DEAD = 0.15;
/** A trigger counts as pulled past this. */
export const TRIGGER_ON = 0.35;
/** Full right-stick deflection turns this fast (radians/s) at sensitivity 1; looking up and down a little slower. */
export const LOOK_YAW_RATE = 2.6;
export const LOOK_PITCH_RATE = 1.7;

/**
 * The radial dead zone: inside `dead` nothing; outside, rescaled so the edge
 * of the dead zone is 0 and full deflection is 1 (no jump at the edge, no
 * square-corner bias). Writes into `out`.
 */
export function radialDeadzone(x: number, y: number, dead: number, out: { x: number; y: number }) {
  const m = Math.hypot(x, y);
  if (m <= dead || !(m > 0)) {
    out.x = out.y = 0;
    return out;
  }
  const k = Math.min(1, (m - dead) / (1 - dead)) / m;
  out.x = x * k;
  out.y = y * k;
  return out;
}

/**
 * Look response curve on a dead-zoned stick: fine aim near the centre, full
 * speed at the edge (a blend of linear and cubic, applied to the magnitude).
 */
export function lookCurve(x: number, y: number, out: { x: number; y: number }) {
  const m = Math.hypot(x, y);
  if (!(m > 0)) {
    out.x = out.y = 0;
    return out;
  }
  const c = Math.min(1, m);
  const k = (0.35 * c + 0.65 * c * c * c) / m;
  out.x = x * k;
  out.y = y * k;
  return out;
}

/** Ids of the headset's own controllers, should a browser also list them in getGamepads (older Oculus Browser did). */
const XR_ID = /oculus|openxr|touch controller|quest|pico|vive|index controller|xr-standard|spatial controller|meta/i;

/**
 * Is this a controller we drive the game with? The `standard` mapping only,
 * connected, and never one of the headset's own controllers (those are read
 * through their XR input sources: `xrPads` holds their Gamepad objects).
 */
export function isStandardPad(gp: PadLike | null | undefined, xrPads?: { has(g: unknown): boolean } | null): gp is PadLike {
  if (!gp || gp.connected === false) return false;
  // Some headset browsers (Android XR, Quest) list a Bluetooth pad without the `standard` mapping: a pad-shaped
  // device (Xbox-style: 16+ buttons, 4+ axes) counts too, read with the standard layout.
  if (gp.mapping !== 'standard' && !(gp.mapping === '' && gp.buttons.length >= 16 && gp.axes.length >= 4)) return false;
  if (xrPads?.has(gp)) return false;
  if ((gp as { hand?: string }).hand) return false;
  return !XR_ID.test(gp.id ?? '');
}

/** Button edges: pressed this frame, released this frame, held. One press is one action, however long it's held. */
export class ButtonEdges {
  private now = new Uint8Array(N_BTN);
  private was = new Uint8Array(N_BTN);
  /** Axis "buttons" (left stick pushed as a D-pad for menus): up, down, left, right. */
  private stickNow = new Uint8Array(4);
  private stickWas = new Uint8Array(4);

  update(gp: PadLike | null) {
    this.was.set(this.now);
    this.stickWas.set(this.stickNow);
    for (let i = 0; i < N_BTN; i++) {
      const b = gp?.buttons[i];
      let on = !!b?.pressed;
      // Triggers: by value (some pads report "pressed" at the lightest touch).
      if (b && (i === BTN.LT || i === BTN.RT) && typeof b.value === 'number') on = b.value > TRIGGER_ON;
      this.now[i] = on ? 1 : 0;
    }
    const x = gp?.axes[0] ?? 0,
      y = gp?.axes[1] ?? 0;
    // Hysteresis: a push past 0.6 is a press, it lets go under 0.35; a new press only along the stronger axis.
    const s = this.stickNow;
    const ax = Math.abs(x),
      ay = Math.abs(y);
    const thr = (prev: number) => (prev ? 0.35 : 0.6);
    s[0] = -y > thr(s[0]) && (s[0] === 1 || ay >= ax) ? 1 : 0;
    s[1] = y > thr(s[1]) && (s[1] === 1 || ay >= ax) ? 1 : 0;
    s[2] = -x > thr(s[2]) && (s[2] === 1 || ax > ay) ? 1 : 0;
    s[3] = x > thr(s[3]) && (s[3] === 1 || ax > ay) ? 1 : 0;
  }

  /** Forget everything held (a pad unplugged, the window lost focus): nothing fires on the next frame. */
  reset(held = false) {
    if (held) {
      // Treat what's down now as already down (no press fires for it).
      this.was.set(this.now);
      this.stickWas.set(this.stickNow);
    } else {
      this.now.fill(0);
      this.was.fill(0);
      this.stickNow.fill(0);
      this.stickWas.fill(0);
    }
  }

  down(i: number) {
    return this.now[i] === 1;
  }
  pressed(i: number) {
    return this.now[i] === 1 && this.was[i] === 0;
  }
  released(i: number) {
    return this.now[i] === 0 && this.was[i] === 1;
  }
  any() {
    for (let i = 0; i < N_BTN; i++) if (this.now[i]) return true;
    return false;
  }
  /** Menu direction pressed this frame (D-pad or the left stick): 0 up, 1 down, 2 left, 3 right, -1 none. */
  navPressed(): number {
    for (let d = 0; d < 4; d++) if (this.pressed(DPAD[d]) || (this.stickNow[d] === 1 && this.stickWas[d] === 0)) return d;
    return -1;
  }
  /** Menu direction held (for auto-repeat). */
  navDown(d: number): boolean {
    return this.down(DPAD[d]) || this.stickNow[d] === 1;
  }
}

export interface PadSettings {
  invertY: boolean;
  /** Look speed, ×(0.4..2.5). */
  sensitivity: number;
}

const SETTINGS_KEY = 'palazzo-lago.pad';
export const DEFAULT_PAD_SETTINGS: PadSettings = { invertY: false, sensitivity: 1 };

export function loadPadSettings(): PadSettings {
  try {
    const s = { ...DEFAULT_PAD_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } as PadSettings;
    if (typeof s.invertY !== 'boolean') s.invertY = false;
    if (!(s.sensitivity >= 0.4 && s.sensitivity <= 2.5)) s.sensitivity = 1;
    return s;
  } catch {
    return { ...DEFAULT_PAD_SETTINGS };
  }
}

export function savePadSettings(s: PadSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

/** The look sensitivity steps the settings button cycles through. */
export const SENSITIVITY_STEPS = [0.5, 0.75, 1, 1.35, 1.75, 2.25];

// ---------------------------------------------------------------------------------------------
// What each button does (screens). Pure: decided from a snapshot of the game, so it can be tested.
// ---------------------------------------------------------------------------------------------

/** What's going on, as far as the buttons care (a snapshot each frame). */
export interface PadContext {
  /** The crosshair is on something you can use (not the floor). */
  aimTarget: boolean;
  /** A game you could sit down at is close (E would sit). */
  nearSeat: boolean;
  /** Sitting at a game (E stands you up). */
  seated: boolean;
  /** At a game where Space is the game's (a table, a machine, the bowling stance): no jumping. */
  atGame: boolean;
  /** The bowling stance (Backspace steps out of it). */
  bowling: boolean;
  /** In a fight. */
  fight: boolean;
  /** Holding a drink or a loose thing. */
  holding: boolean;
  /** Face to face with someone you could slap. */
  canSlap: boolean;
  /** The table's on-screen controls include chips (LB / RB cycle them). */
  chips: boolean;
  /** The table's on-screen controls have a main button to press (roll, spin, ready, hit, deal...). */
  primary: boolean;
  /** At craps with nothing in hand: LT tosses a chip into the middle to call a bet (X). */
  toss?: boolean;
}

export const IDLE_CONTEXT: PadContext = { aimTarget: false, nearSeat: false, seated: false, atGame: false, bowling: false, fight: false, holding: false, canSlap: false, chips: false, primary: false };

/** One thing a button does. `hold`: the key stays down while the button does. */
export type PadAction =
  | { kind: 'key'; code: string; hold?: boolean }
  | { kind: 'use' }
  | { kind: 'chip'; dir: -1 | 1 }
  | { kind: 'primary' }
  | { kind: 'help' }
  | { kind: 'sprint' }
  | null;

const key = (code: string, hold = false): PadAction => ({ kind: 'key', code, hold });

/**
 * A button pressed on a screen, in the game (no menu open): what it does.
 * Every key here is the keyboard's own key for the same thing (Help lists them).
 */
export function regularAction(btn: number, c: PadContext): PadAction {
  switch (btn) {
    case BTN.A:
      // Use what the crosshair is on (a click); else sit down at the game in front of you; else jump.
      if (c.aimTarget) return { kind: 'use' };
      if (c.nearSeat && !c.seated) return key('KeyE');
      if (!c.atGame && !c.seated) return key('Space');
      return null;
    case BTN.B:
      // Back: put down what you hold, step out of the bowling stance, stand up from a game.
      if (c.holding) return key('KeyQ');
      if (c.bowling) return key('Backspace');
      if (c.seated) return key('KeyE');
      return null;
    case BTN.X:
      // Use what you hold: sip, swig, take a bite, put it on; in a fight, punch.
      return key('KeyF');
    case BTN.Y:
      return key('KeyN');
    case BTN.LB:
      return c.chips ? { kind: 'chip', dir: -1 } : key('KeyG');
    case BTN.RB:
      return c.chips ? { kind: 'chip', dir: 1 } : key('KeyJ');
    case BTN.LT:
      // Left hand: block in a fight; pour what you hold.
      if (c.fight) return key('KeyH', true);
      if (c.holding) return key('KeyP', true);
      if (c.toss) return key('KeyX');
      return null;
    case BTN.RT:
      // Right hand: punch; the game's main button (roll, spin, hit, deal) or Space (swing a bowl);
      // throw what you hold; slap whoever's in your face.
      if (c.fight) return key('KeyF');
      if (c.atGame || c.seated) return c.primary ? { kind: 'primary' } : key('Space', true);
      if (c.holding) return key('KeyX');
      if (c.canSlap) return key('KeyY');
      return null;
    case BTN.L3:
      return { kind: 'sprint' };
    case BTN.R3:
      return key('KeyC', true);
    case BTN.START:
      return { kind: 'help' };
    case BTN.BACK:
      return key('KeyM');
    case BTN.UP:
      return key('KeyI');
    case BTN.DOWN:
      return key('KeyU');
    case BTN.LEFT:
      return key('KeyK');
    case BTN.RIGHT:
      return key('KeyT');
  }
  return null;
}

/** At an arcade cabinet (screens): the pad is the cabinet's stick and its three buttons; B steps away. */
export function arcadeAction(btn: number): PadAction {
  switch (btn) {
    case BTN.A:
    case BTN.RT:
      return key('Space', true);
    case BTN.X:
    case BTN.LT:
      return key('KeyX', true);
    case BTN.Y:
      return key('KeyC', true);
    case BTN.B:
    case BTN.BACK:
      return key('Escape');
    case BTN.START:
      return key('Enter', true);
    case BTN.UP:
      return key('ArrowUp', true);
    case BTN.DOWN:
      return key('ArrowDown', true);
    case BTN.LEFT:
      return key('ArrowLeft', true);
    case BTN.RIGHT:
      return key('ArrowRight', true);
  }
  return null;
}

/** What the VR actions are (a pad used with a headset). */
export type VrAction = 'reply1' | 'reply2' | 'reply3' | 'gaze' | 'jump' | 'goals' | 'menu' | 'back' | 'sprint' | null;

/**
 * VR: a pad button pressed. Replies up: A, B, X answer 1, 2, 3 (like the Touch
 * controllers). A presses what the gaze dot is on (or jumps); RT presses it
 * too. Y your goals, Start / View the wrist menu.
 */
export function vrAction(btn: number, c: { replies: number; gazeTarget: boolean }): VrAction {
  if (c.replies > 0) {
    if (btn === BTN.A) return 'reply1';
    if (btn === BTN.B && c.replies > 1) return 'reply2';
    if (btn === BTN.X && c.replies > 2) return 'reply3';
  }
  switch (btn) {
    case BTN.A:
      return c.gazeTarget ? 'gaze' : 'jump';
    case BTN.RT:
      return c.gazeTarget ? 'gaze' : null;
    case BTN.B:
      return 'back';
    case BTN.Y:
      return 'goals';
    case BTN.START:
    case BTN.BACK:
      return 'menu';
    case BTN.L3:
      return 'sprint';
  }
  return null;
}

/** The button glyphs shown on a screen while the pad is what you're using. */
export const GLYPH = { A: 'Ⓐ', B: 'Ⓑ', X: 'Ⓧ', Y: 'Ⓨ', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT' } as const;

/** A crosshair hint ("E · Sit at roulette", "Order a drink") as the pad would do it. */
export function padHint(label: string | null): string | null {
  if (!label) return label;
  const m = label.match(/^([A-Z]) · (.*)$/);
  if (m) {
    const k = m[1];
    const g = k === 'E' ? GLYPH.A : k === 'Q' ? GLYPH.B : k === 'F' ? GLYPH.X : k === 'I' ? 'D-pad ↑' : k === 'X' ? GLYPH.RT : null;
    return g ? `${g} · ${m[2]}` : label;
  }
  return `${GLYPH.A} · ${label}`;
}

// ---------------------------------------------------------------------------------------------
// The poller.
// ---------------------------------------------------------------------------------------------

/** Everything the pad drives, supplied by the game (main.ts); tests pass fakes. */
export interface PadDeps {
  getGamepads(): readonly (PadLike | null)[];
  /** The headset's controllers' gamepads (XR input sources): never ours. */
  /** Adds them to `into` (no allocation per frame). */
  xrGamepads(into: Set<unknown>): void;
  inXR(): boolean;
  /** Past the start screen. */
  started(): boolean;
  /** Screens: what the buttons should do right now. */
  context(): PadContext;
  /** Press (down) or let go of a key, exactly as the keyboard would. */
  key(code: string, down: boolean): void;
  /** Screens: walk with an analog stick (x right, y forward, each -1..1; 0 when idle) and whether to run. */
  move(x: number, y: number, run: boolean): void;
  /** Screens: turn (+ right) and look down (+), radians. */
  look(dyaw: number, dpitch: number): void;
  /** Use what the crosshair is on (a click at the centre of the view). */
  use(): boolean;
  /** Next / previous chip at the table. */
  chip(dir: -1 | 1): void;
  /** The table's main button (roll, spin, ready, hit, deal). */
  primary(): void;
  /** Open or close the Help panel (the main menu on a screen). */
  help(): void;
  /** At an arcade cabinet (screens): the pad is the cabinet's. */
  arcade(): boolean;
  /** A game that reads the pad itself right now (the racing cabinet): hands off. */
  claimed(): boolean;
  /** Menus and panels (padui.ts): true when one is open and took this frame's input. */
  ui(edges: ButtonEdges, pad: PadLike, dt: number): boolean;
  /**
   * Replies or a table's on-screen buttons (padui.ts): which buttons that took this frame:
   * SOFT_DPAD (the D-pad picks among them), SOFT_AB (one is picked: A presses it, B lets go of it).
   */
  uiSoft?(edges: ButtonEdges, pad: PadLike, dt: number): number;
  /** VR: walk (stick convention: x right, y down = back), turn (+ right), run. */
  vrMove(moveX: number, moveY: number, turnX: number, sprint: boolean): void;
  /** VR: crouch held. */
  crouch(on: boolean): void;
  /** VR: the gaze dot (on while the pad is in use); returns whether it's on something you can press. */
  gaze(on: boolean): boolean;
  vr(action: Exclude<VrAction, null>): void;
  /** VR: how many reply suggestions are up (0: none). */
  replies(): number;
  /** A controller plugged in or out (for the toast). */
  onConnect?(pad: PadLike, on: boolean): void;
  /** The pad became (or stopped being) the input you're using. */
  onActive?(on: boolean): void;
  now?(): number;
}

/** Gamepad slots we track (indices wrap past this). */
const SLOTS = 8;
export const SOFT_DPAD = 1;
export const SOFT_AB = 2;

const NAV_REPEAT_DELAY = 0.4;
const NAV_REPEAT = 0.12;

export class GamepadInput {
  readonly edges = new ButtonEdges();
  settings: PadSettings;
  /** The pad in use (null: none connected). */
  pad: PadLike | null = null;
  /** Seconds (deps.now) the pad was last touched; -inf: never. */
  lastUsed = -Infinity;
  /** The pad is what you're using (vs. mouse, keys or touch). */
  active = false;
  /** The pad it reads now (its id), or null: none found (the VR menu's "Controller check"). */
  connected: string | null = null;
  /** Running (L3 toggles; letting go of the stick ends it). */
  sprint = false;
  private held = new Map<number, string>();
  /** The pad id seen in each slot (gamepad index), null: none. */
  private known: (string | null)[] = new Array(SLOTS).fill(null);
  private seen = new Uint8Array(SLOTS);
  private xrSet = new Set<unknown>();
  private stick = { x: 0, y: 0 };
  private rs = { x: 0, y: 0 };
  private curve = { x: 0, y: 0 };
  private wasXR = false;
  private ready = false;

  constructor(private d: PadDeps, settings?: PadSettings) {
    this.settings = settings ?? loadPadSettings();
  }

  private time() {
    return this.d.now ? this.d.now() : performance.now() / 1000;
  }

  /** The mouse, keys or a touch were used: the pad steps back (hints go back to keys). */
  otherInput() {
    if (!this.active) return;
    this.active = false;
    this.d.onActive?.(false);
  }

  /** Let go of every key the pad is holding down (pad gone, focus lost, mode change). */
  releaseAll() {
    for (const code of this.held.values()) this.d.key(code, false);
    this.held.clear();
  }

  /** Picks the pad to read: the one most recently used among the standard ones. */
  private pick(): PadLike | null {
    this.xrSet.clear();
    this.d.xrGamepads(this.xrSet);
    let list: readonly (PadLike | null)[] = [];
    try {
      list = this.d.getGamepads() ?? [];
    } catch {
      list = [];
    }
    let best: PadLike | null = null;
    this.seen.fill(0);
    for (let i = 0; i < list.length; i++) {
      const gp = list[i];
      if (!isStandardPad(gp, this.xrSet)) continue;
      const slot = (gp.index ?? i) & (SLOTS - 1);
      this.seen[slot] = 1;
      if (this.known[slot] !== (gp.id ?? '')) {
        this.known[slot] = gp.id ?? '';
        this.d.onConnect?.(gp, true);
      }
      if (!best || (gp.timestamp ?? 0) > (best.timestamp ?? 0)) best = gp;
    }
    // Unplugged: forget it (so plugging it back in says so again).
    for (let k = 0; k < SLOTS; k++) {
      if (this.known[k] === null || this.seen[k]) continue;
      this.d.onConnect?.({ id: this.known[k]!, mapping: 'standard', axes: [], buttons: [] }, false);
      this.known[k] = null;
    }
    return best;
  }

  /** Once a frame, before the player moves. */
  update(dt: number) {
    const gp = this.pick();
    this.connected = gp ? gp.id || 'controller' : null;
    const xr = this.d.inXR();
    if (gp !== this.pad) {
      // A new pad (or none): nothing it's already holding fires.
      this.releaseAll();
      this.edges.reset();
      this.pad = gp;
      this.ready = false;
    }
    if (xr !== this.wasXR) {
      this.releaseAll();
      this.wasXR = xr;
      this.sprint = false;
      this.d.move(0, 0, false);
      this.d.vrMove(0, 0, 0, false);
      this.d.crouch(false);
    }
    if (!gp) {
      if (this.active) this.otherInput();
      this.d.move(0, 0, false);
      if (xr) {
        this.d.vrMove(0, 0, 0, false);
        this.d.gaze(false);
      }
      return;
    }
    this.edges.update(gp);
    // The first frame of a pad: whatever's already down was down before we looked (no stray press).
    if (!this.ready) {
      this.edges.reset(true);
      this.ready = true;
    }
    const lx = gp.axes[0] ?? 0,
      ly = gp.axes[1] ?? 0,
      rx = gp.axes[2] ?? 0,
      ry = gp.axes[3] ?? 0;
    radialDeadzone(lx, ly, STICK_DEAD, this.stick);
    radialDeadzone(rx, ry, STICK_DEAD, this.rs);
    const touched = this.edges.any() || this.stick.x !== 0 || this.stick.y !== 0 || this.rs.x !== 0 || this.rs.y !== 0;
    if (touched) {
      this.lastUsed = this.time();
      if (!this.active) {
        this.active = true;
        this.d.onActive?.(true);
      }
    }
    if (xr) return this.updateVR(dt, gp);
    this.updateScreen(dt, gp);
  }

  private navT = 0;
  private navDir = -1;

  private updateScreen(dt: number, gp: PadLike) {
    const e = this.edges;
    // A menu, a panel or the start screen is open: the pad is its (padui.ts).
    const inMenu = this.d.ui(e, gp, dt);
    if (inMenu || !this.d.started()) {
      this.releaseAll();
      this.d.move(0, 0, false);
      this.sprint = false;
      return;
    }
    if (this.d.claimed()) {
      // The racing cabinet reads the pad itself; View / Back still steps out.
      this.releaseAll();
      this.d.move(0, 0, false);
      if (e.pressed(BTN.BACK)) this.tap('Escape');
      return;
    }
    if (this.d.arcade()) {
      this.d.move(0, 0, false);
      this.arcadeStick();
      for (let b = 0; b < N_BTN; b++) {
        if (b >= BTN.UP && b <= BTN.RIGHT) continue;
        this.button(b, arcadeAction(b));
      }
      return;
    }
    // The left stick (and a light touch of run).
    const sx = this.stick.x,
      sy = 0 - this.stick.y;
    const mag = Math.hypot(sx, sy);
    if (e.pressed(BTN.L3)) this.sprint = !this.sprint;
    if (mag < 0.05) this.sprint = false;
    // (The raw push once past the dead zone, so walking speed follows the stick; run when sprinting.)
    const k = mag > 0 ? Math.min(1, Math.hypot(gp.axes[0] ?? 0, gp.axes[1] ?? 0)) / mag : 0;
    this.d.move(sx * k, sy * k, this.sprint);
    // The right stick looks.
    lookCurve(this.rs.x, this.rs.y, this.curve);
    const s = this.settings.sensitivity;
    if (this.curve.x !== 0 || this.curve.y !== 0) this.d.look(this.curve.x * LOOK_YAW_RATE * s * dt, this.curve.y * LOOK_PITCH_RATE * s * dt * (this.settings.invertY ? -1 : 1));
    // Replies or a table's buttons on screen: the D-pad picks among them, and A presses the one picked.
    const soft = this.d.uiSoft?.(e, gp, dt) ?? 0;
    // (What the game's doing is only looked up when a button goes down.)
    let c: PadContext | null = null;
    for (let b = 0; b < N_BTN; b++) {
      if (b === BTN.L3 || b === BTN.HOME) continue;
      if (soft & SOFT_DPAD && b >= BTN.UP && b <= BTN.RIGHT) continue;
      if (soft & SOFT_AB && (b === BTN.A || b === BTN.B)) continue;
      if (e.pressed(b)) this.button(b, regularAction(b, (c ??= this.d.context())));
      else if (e.released(b)) this.button(b, null);
    }
  }

  /** At an arcade cabinet: the left stick is the cabinet's (as arrow keys), and so is the D-pad. */
  private arcadeStick() {
    const s = this.stick;
    const e = this.edges;
    this.holdKey('ArrowUp', s.y < -0.4 || e.down(BTN.UP), 100);
    this.holdKey('ArrowDown', s.y > 0.4 || e.down(BTN.DOWN), 101);
    this.holdKey('ArrowLeft', s.x < -0.4 || e.down(BTN.LEFT), 102);
    this.holdKey('ArrowRight', s.x > 0.4 || e.down(BTN.RIGHT), 103);
  }

  /** Keeps a key down while `on` (slot: what's holding it). */
  private holdKey(code: string, on: boolean, slot: number) {
    const has = this.held.get(slot) === code;
    if (on && !has) {
      this.held.set(slot, code);
      this.d.key(code, true);
    } else if (!on && has) {
      this.held.delete(slot);
      this.d.key(code, false);
    }
  }

  /** One button, through its action: pressed fires it, a hold keeps its key down until let go. */
  private button(b: number, a: PadAction) {
    const e = this.edges;
    if (e.released(b) && this.held.has(b)) {
      this.d.key(this.held.get(b)!, false);
      this.held.delete(b);
    }
    if (!e.pressed(b) || !a) return;
    switch (a.kind) {
      case 'key':
        if (a.hold) {
          this.held.set(b, a.code);
          this.d.key(a.code, true);
        } else this.tap(a.code);
        break;
      case 'use':
        this.d.use();
        break;
      case 'chip':
        this.d.chip(a.dir);
        break;
      case 'primary':
        this.d.primary();
        break;
      case 'help':
        this.d.help();
        break;
      case 'sprint':
        this.sprint = !this.sprint;
        break;
    }
  }

  private tap(code: string) {
    this.d.key(code, true);
    this.d.key(code, false);
  }

  private updateVR(dt: number, gp: PadLike) {
    const e = this.edges;
    if (e.pressed(BTN.L3)) this.sprint = !this.sprint;
    if (Math.hypot(this.stick.x, this.stick.y) < 0.05) this.sprint = false;
    // Snap turn on the D-pad too (left / right), smooth while held when smooth turning's on.
    const dpad = (e.down(BTN.RIGHT) ? 1 : 0) - (e.down(BTN.LEFT) ? 1 : 0);
    // (Turning is the right stick's sideways push alone, its own dead zone: up / down never leak into it.)
    const rx = gp.axes[2] ?? 0;
    const rt = Math.abs(rx) > STICK_DEAD ? (Math.sign(rx) * (Math.abs(rx) - STICK_DEAD)) / (1 - STICK_DEAD) : 0;
    const turn = Math.abs(rt) > Math.abs(dpad) ? rt : dpad;
    // (Never the right stick's up / down: no pitching the view in a headset.)
    this.d.vrMove(this.stick.x, this.stick.y, turn, this.sprint);
    this.d.crouch(e.down(BTN.R3));
    const gazing = this.d.gaze(this.active);
    const c = { replies: this.d.replies(), gazeTarget: gazing };
    for (const b of [BTN.A, BTN.B, BTN.X, BTN.Y, BTN.RT, BTN.START, BTN.BACK]) {
      if (!e.pressed(b)) continue;
      const a = vrAction(b, c);
      if (a) this.d.vr(a);
    }
    void dt;
  }

  /** Menu auto-repeat: a direction pressed now, or held long enough to step again (padui.ts). */
  navStep(dt: number): number {
    const e = this.edges;
    const p = e.navPressed();
    if (p >= 0) {
      this.navDir = p;
      this.navT = NAV_REPEAT_DELAY;
      return p;
    }
    if (this.navDir >= 0 && e.navDown(this.navDir)) {
      this.navT -= dt;
      if (this.navT <= 0) {
        this.navT = NAV_REPEAT;
        return this.navDir;
      }
      return -1;
    }
    this.navDir = -1;
    return -1;
  }

  /** Rumble (the existing haptics: wins, hits, celebrations). `side` weights the motors. */
  rumble(strength: number, ms: number, side?: 'left' | 'right') {
    const gp = this.pad;
    if (!gp || !this.recentlyUsed()) return;
    const s = Math.max(0, Math.min(1, strength));
    try {
      void gp.vibrationActuator?.playEffect?.('dual-rumble', {
        startDelay: 0,
        duration: Math.max(10, Math.min(1000, ms)),
        strongMagnitude: side === 'right' ? s * 0.4 : s,
        weakMagnitude: side === 'left' ? s * 0.4 : s,
      });
    } catch {
      /* no rumble here */
    }
  }

  /** Has the pad been touched in the last minute? */
  recentlyUsed() {
    return this.time() - this.lastUsed < 60;
  }
}

/**
 * The pad in use, for the few things that read it directly (the racing
 * cabinet passes it through to its game; rumble from anywhere).
 */
export const padShared: { input: GamepadInput | null; claimedUntil: number } = { input: null, claimedUntil: 0 };

/** Press or let go of a key as the keyboard would: the game's own keydown / keyup handlers run. */
export function dispatchKey(code: string, down: boolean, target: EventTarget = globalThis as unknown as EventTarget) {
  const KE = (globalThis as { KeyboardEvent?: typeof KeyboardEvent }).KeyboardEvent;
  if (!KE) return;
  const ev = new KE(down ? 'keydown' : 'keyup', { code, key: keyFor(code), bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
}

/** The `key` a keyboard reports for a code (some handlers read e.key: Escape, digits). */
export function keyFor(code: string): string {
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return ' ';
  return code;
}
