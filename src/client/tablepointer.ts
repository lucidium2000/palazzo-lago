import * as THREE from 'three';
import type { Control } from './hud';
import { money } from './game';
import type { CrapsCall } from '../rules/crapscalls';
import type { Interaction } from './interaction';
import { CanvasPanel, GOLD, GOLD_LIGHT, paintButton, roundRect, SERIF, type PanelButton } from './panel';

/**
 * The table pointer (VR): at a betting or card table you point and click
 * instead of handling chips.
 *
 * VR is hands first everywhere else (the "Hands only" comfort setting: no
 * lasers, you touch and grab). At blackjack, poker, craps and roulette that
 * made betting a juggling act (chips on the rail, a wallet on your palm, a
 * chip on your fingertip, felts that bet when touched), so while you're at
 * one of those tables (sitting, or standing at its rail) and the setting
 * "Table pointer" is on auto:
 *  - a short gold ray comes out of your index fingertip, along the finger,
 *    while you point (index straight, the other fingers curled) with the
 *    hand raised (see `fingerAim`); with controllers, out of the fingertip of
 *    the hand on the controller, along the controller's aim; a gaze-and-pinch
 *    transient pointer (Android XR) works as it always did. A dot marks where
 *    it lands;
 *  - the click: tap your thumb down onto your curled middle finger (it
 *    doesn't move the pointing finger, so the aim stays put), or the usual
 *    pinch / trigger (it presses what the ray was on just before the pinch
 *    pulled the finger off it);
 *  - it reaches only the table's own targets: the betting spots on the
 *    felt, your palm (the chips and the panel beside them) and the wrist menu
 *    (never the floor, people or things across the room);
 *  - turn your left palm up (a controller too: palm up) and your bank opens
 *    on it: the balance and the chips, and just to their right a little pane of
 *    the table's options (`PalmPanel`): Sit / Leave, Bet / Clear / Rebet,
 *    Deal, Hit / Stand / Double / Split, Fold / Check / Call / Raise (with
 *    − / + for the amount), Roll, Pass / Don't Pass and the craps call menu:
 *    the same controls the screen shows (main.ts stationControls), so the
 *    same rules and booking. Point at a button with the other hand, or poke
 *    it. Palm down: nothing floats anywhere. Your turn with the palm down:
 *    the watch glows with what to do (and a buzz on a controller);
 *  - your chips at that table are display only (not grabbable, touching the
 *    felt bets nothing).
 * Everywhere else nothing changes.
 */

export type TablePointerPref = 'auto' | 'off';

/** Stations where the table pointer comes on: blackjack seats, poker chairs, craps, roulette (and baccarat, if one is added). */
export function isPointerStation(station: string | null | undefined): boolean {
  return !!station && /^(bj\d+s\d+|pk\d+|craps|roulette|baccarat\w*)$/.test(station);
}

/** Is the table pointer on? In VR, set to auto, at a betting / card table. */
export function tablePointerActive(o: { xr: boolean; pref: TablePointerPref | undefined; station: string | null | undefined }): boolean {
  return o.xr && (o.pref ?? 'auto') === 'auto' && isPointerStation(o.station);
}

export const POINTER = {
  /** How far it reaches (m): the far side of the craps layout from its rail. */
  far: 3.5,
  /** Drawn this long (m) when it's on nothing. */
  idle: 0.28,
  /** Drawn at most this long (m) to a hit: past it, it fades to nothing before the dot. */
  drawn: 1.1,
  /** Smoothing time constants (s): a hand's ray is steadied, faster when it really moves; a controller's barely. */
  hand: { slow: 0.11, fast: 0.035, turn: 2.2 },
  ctrl: { slow: 0.025, fast: 0.012, turn: 3 },
  /** A hand's ray: the finger's own line, leaned this much toward the runtime's target ray (steadier). */
  blend: 0.1,
  /** The finger: straight enough to point (bends along it, radians), the others curled this much (0 open .. 1 fist). */
  finger: { bend: 0.7, others: 0.45 },
  /** The thumb click: its tip this close (m) to the curled middle finger presses, this far lets go; up this long (s) before a press counts. */
  thumb: { press: 0.021, release: 0.032, armed: 0.12, pinch: 0.035 },
  /** A pinch (select) presses what the ray was on this long (s) before it closed (pinching pulls the finger off). */
  pinchBack: 0.15,
  /** A hand's ray is live when the hand is raised and points forward. */
  raise: {
    /** Hand no lower than this under your eyes (m)... */
    below: 0.62,
    /** ...and this far over the table top (a hand resting on the felt isn't pointing). */
    over: 0.06,
    /** Within this angle of where you look (cos 80°), on the floor plane. */
    ahead: 0.17,
    /** A finger held out to point (tracked): much wider, so it reaches your other palm across and in front of you (cos 125°). */
    aheadPointing: -0.57,
    /** Not straight down (dir.y above this). */
    down: -0.93,
    /** Raised this long (s) to come on, lowered this long to go off. */
    on: 0.1,
    off: 0.25,
  },
} as const;

/** A ray steadied over time: a slow follow when it's nearly still (hand tremor), quick when it's turned on purpose. */
export class RaySmoother {
  readonly origin = new THREE.Vector3();
  readonly dir = new THREE.Vector3(0, 0, -1);
  private ready = false;

  update(dt: number, origin: THREE.Vector3, dir: THREE.Vector3, k: { slow: number; fast: number; turn: number }) {
    if (!this.ready || dt <= 0) {
      this.origin.copy(origin);
      this.dir.copy(dir).normalize();
      this.ready = true;
      return this;
    }
    const speed = this.dir.angleTo(dir) / dt;
    const f = THREE.MathUtils.clamp(speed / k.turn, 0, 1);
    const tau = k.slow + (k.fast - k.slow) * f;
    const a = 1 - Math.exp(-dt / tau);
    this.origin.lerp(origin, a);
    this.dir.lerp(dir, a).normalize();
    return this;
  }

  reset() {
    this.ready = false;
  }
}

/** Is a hand's ray up and pointing (not resting at your side or on the felt)? */
export function handRaised(origin: THREE.Vector3, dir: THREE.Vector3, head: THREE.Vector3, lookX: number, lookZ: number, surfaceY: number, ahead: number = POINTER.raise.ahead): boolean {
  const r = POINTER.raise;
  if (origin.y < head.y - r.below || origin.y < surfaceY + r.over) return false;
  if (dir.y < r.down) return false;
  const h = Math.hypot(dir.x, dir.z),
    l = Math.hypot(lookX, lookZ);
  if (h < 1e-4) return false;
  if (l < 1e-4) return true;
  return (dir.x * lookX + dir.z * lookZ) / (h * l) >= ahead;
}

/** On after a moment of being true, off after a moment of being false (no flicker). */
export class Hysteresis {
  on = false;
  private t = 0;
  constructor(
    private onAfter: number,
    private offAfter: number,
  ) {}

  update(dt: number, want: boolean): boolean {
    if (want === this.on) this.t = 0;
    else if ((this.t += dt) >= (want ? this.onAfter : this.offAfter)) {
      this.on = want;
      this.t = 0;
    }
    return this.on;
  }

  reset() {
    this.on = false;
    this.t = 0;
  }
}

// ---------------------------------------------------------------------------
// The pointing finger
// ---------------------------------------------------------------------------

/** The hand-tracking joints the finger ray reads (WebXR names). */
export const AIM_JOINTS = [
  'wrist',
  'thumb-tip',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-phalanx-proximal',
  'ring-finger-tip',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-tip',
] as const;

/** Where a pointing finger is and what it's doing this frame (world). */
export interface FingerAim {
  /** The index fingertip: where the ray starts. */
  tip: THREE.Vector3;
  /** Along the finger (hand tracking); absent: the controller's aim. */
  dir?: THREE.Vector3;
  /** Index straight, the other fingers curled: the ray shows. */
  pointing: boolean;
  /** Thumb tip to the curled middle finger (m): the click. Infinity: unknown, not pointing, or a pinch closing (thumb to index tip). */
  thumbGap: number;
}

const _fa = new THREE.Vector3();
const _fb = new THREE.Vector3();

/** How curled a finger is from distances alone: tip-to-wrist over knuckle-to-wrist (straight ~1.85, a fist ~1.15). */
function reachCurl(wrist: THREE.Vector3, knuckle: THREE.Vector3 | undefined, tip: THREE.Vector3 | undefined): number | null {
  if (!knuckle || !tip) return null;
  const kd = knuckle.distanceTo(wrist);
  if (kd < 1e-4) return null;
  return THREE.MathUtils.clamp((1.85 - tip.distanceTo(wrist) / kd) / 0.7, 0, 1);
}

/**
 * The index finger as a pointer, from tracked joints (world positions by
 * WebXR name): the ray starts at the fingertip and runs along the finger's
 * last two bones (middle joint to tip); it's pointing when the finger is
 * straight (its two bends small, the tip well out from the wrist) and the
 * other fingers are curled. Null: the finger isn't tracked.
 */
export function fingerAim(j: Partial<Record<string, THREE.Vector3>>): FingerAim | null {
  const tip = j['index-finger-tip'],
    mid = j['index-finger-phalanx-intermediate'],
    knuckle = j['index-finger-phalanx-proximal'],
    dist = j['index-finger-phalanx-distal'],
    wrist = j['wrist'];
  if (!tip || !mid) return null;
  const dir = tip.clone().sub(mid);
  if (dir.lengthSq() < 1e-8) return null;
  dir.normalize();
  let pointing = false;
  if (knuckle && dist && wrist) {
    // Bends at the middle and end joints.
    const b1 = _fa.subVectors(mid, knuckle).angleTo(_fb.subVectors(dist, mid));
    const b2 = _fa.subVectors(dist, mid).angleTo(_fb.subVectors(tip, dist));
    const straight = b1 + b2 < POINTER.finger.bend && (reachCurl(wrist, knuckle, tip) ?? 0) < 0.35;
    const others = (['middle', 'ring', 'pinky'] as const).map((f) => reachCurl(wrist, j[`${f}-finger-phalanx-proximal`], j[`${f}-finger-tip`])).filter((c): c is number => c !== null);
    const curled = others.length > 0 && others.reduce((a, b) => a + b, 0) / others.length >= POINTER.finger.others;
    pointing = straight && curled;
  }
  // The click: the thumb's tip down on the curled middle finger (its middle or end bone, or its tip).
  // Not a pinch on its way (thumb to index tip: the runtime's select is that), nor while the finger isn't pointing.
  const th = j['thumb-tip'];
  let thumbGap = Infinity;
  if (th && pointing && th.distanceTo(tip) > POINTER.thumb.pinch)
    for (const n of ['middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip']) {
      const p = j[n];
      if (p) thumbGap = Math.min(thumbGap, th.distanceTo(p));
    }
  return { tip: tip.clone(), dir, pointing, thumbGap };
}

/**
 * The thumb click (see fingerAim): a press when the thumb comes down onto the
 * middle finger after being up a moment (a thumb that simply rests there, as
 * it does in a relaxed point, presses nothing until it's lifted and tapped).
 */
export class ThumbClick {
  private down = false;
  private up = 0;

  /** Per frame: true on the frame it presses. */
  update(dt: number, gap: number): boolean {
    const t = POINTER.thumb;
    if (this.down) {
      if (gap > t.release) {
        this.down = false;
        this.up = 0;
      }
      return false;
    }
    if (gap < t.press) {
      this.down = true;
      const armed = this.up >= t.armed;
      this.up = 0;
      return armed;
    }
    if (gap > t.release) this.up += dt;
    return false;
  }

  reset() {
    this.down = true;
    this.up = 0;
  }
}

// ---------------------------------------------------------------------------
// The panel on your palm
// ---------------------------------------------------------------------------

/**
 * The pane beside the chips on your palm: its canvas width, size in the world,
 * and rows. Buttons 150 px tall (3.8 cm), never narrower than 3.8 cm; the
 * prompt on top in 54 px type (50 if it's long: still over a degree at arm's
 * length).
 */
export const PANE = { pxW: 1024, widthM: 0.26, gap: 12, pad: 16, status: 80, row: 150, font: 54, fontMin: 50 } as const;
/** Metres per canvas pixel. */
export const PANE_MPP = PANE.widthM / PANE.pxW;
/** Kept this far (m) to the right of the chips' edge, as you see them (room for the other hand to reach in). */
export const PANE_GAP = { side: 0.022 } as const;

/**
 * Screen controls as pointer controls: a slider (poker's raise amount)
 * becomes − / + buttons (a slider can't be dragged with a pinch), and the
 * chip buttons go (you choose the chip on your palm, just above the pane).
 */
export function pointerControls(controls: Control[]): Control[] {
  const out: Control[] = [];
  for (const c of controls) {
    // The chip you bet with is chosen on your palm (the wallet tray), not on the panel.
    if (c.kind === 'chip') continue;
    if (c.kind !== 'slider') {
      out.push(c);
      continue;
    }
    const min = c.min ?? 0,
      max = c.max ?? 0,
      step = c.step ?? 1,
      v = c.value ?? min;
    const by = raiseStep(min, max, step);
    out.push(
      { id: `${c.id}-`, label: `−${by}`, sub: 'less', disabled: v <= min, onPress: () => c.onInput?.(Math.max(min, v - by)) },
      { id: `${c.id}+`, label: `+${by}`, sub: 'more', disabled: v >= max, onPress: () => c.onInput?.(Math.min(max, v + by)) },
    );
  }
  return out;
}

/** How much one − / + press moves a slider: about a tenth of its range, in whole steps. */
export function raiseStep(min: number, max: number, step: number): number {
  const s = Math.max(step, 1);
  return Math.max(s, Math.round((max - min) / 10 / s) * s);
}

export interface PanelSlot {
  c: Control;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where each control goes on the pane: the prompt on top, then the small
 * controls (four to a row, six when there are many) and the main actions
 * (Deal, Hit / Stand, Roll...) across the bottom. The pane is as tall as its
 * rows (`pxH`).
 */
export function layoutPane(controls: Control[]): { slots: PanelSlot[]; pxH: number; rows: number } {
  const g = PANE.gap,
    pad = PANE.pad,
    h = PANE.row;
  const cs = controls.filter((c) => c.kind !== 'chip');
  const primary = cs.filter((c) => c.kind === 'primary');
  const rest = cs.filter((c) => c.kind !== 'primary');
  const per = rest.length > 8 ? 6 : 4;
  // Every row of small controls the same width (a short last row stays left-aligned with the rest).
  const restN = Math.min(per, rest.length);
  const rows: { cs: Control[]; n: number }[] = [];
  for (let i = 0; i < rest.length; i += per) rows.push({ cs: rest.slice(i, i + per), n: restN });
  if (primary.length) rows.push({ cs: primary, n: primary.length });
  const slots: PanelSlot[] = [];
  let y = pad + PANE.status;
  for (const r of rows) {
    const w = (PANE.pxW - pad * 2 - g * (r.n - 1)) / r.n;
    r.cs.forEach((c, i) => slots.push({ c, x: pad + i * (w + g), y, w, h }));
    y += h + g;
  }
  return { slots, pxH: paneHeightPx(rows.length), rows: rows.length };
}

/** The pane's height (px) for this many rows of buttons. */
export function paneHeightPx(rows: number): number {
  return PANE.pad + PANE.status + rows * PANE.row + Math.max(0, rows - 1) * PANE.gap + PANE.pad;
}

/** A short signature of what the pane shows (redrawn only when it changes). */
export function controlsKey(controls: Control[] | null, status: string): string {
  if (!controls) return '';
  return status + '|' + controls.map((c) => `${c.id}:${c.label}:${c.sub ?? ''}:${c.disabled ? 1 : 0}:${c.active ? 1 : 0}`).join(',');
}

/**
 * Where the pane goes: to the right of the chips on your palm as you see them
 * (toward your middle: the left palm's up), in the plane through the chips
 * that faces your eyes, its left edge a small gap past the chips' edge and its
 * middle level with them; turned to face your eyes. The pose is of the pane's
 * middle (local +x to your right, +y up the pane, +z toward your eyes).
 * `trayR`: the chips' radius as drawn.
 */
export function palmPanePose(tray: THREE.Vector3, trayR: number, head: THREE.Vector3, out = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }) {
  // Your right, as you look at the chips (level: across the view, in the plane facing you).
  const fwd = new THREE.Vector3(tray.x - head.x, 0, tray.z - head.z);
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
  fwd.normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const mid = out.position.copy(tray).addScaledVector(right, trayR + PANE_GAP.side + PANE.widthM / 2);
  // Facing your eyes; "up" the pane is straight up, laid into its plane.
  const z = new THREE.Vector3().subVectors(head, mid).normalize();
  const up = new THREE.Vector3(0, 1, 0).addScaledVector(z, -z.y);
  if (up.lengthSq() < 1e-4) up.copy(fwd).addScaledVector(z, -z.dot(fwd));
  const y = up.normalize();
  const x = new THREE.Vector3().crossVectors(y, z).normalize();
  out.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  return out;
}

export interface PalmPanelDeps {
  /** The controls for the table you're at (null: none), already pointer-ready (see pointerControls). */
  controls(): Control[] | null;
  /** What to do now ("Your turn: 16 · Hit or Stand"; bet, balance, point...). */
  status(): string;
  /** The chips on your palm (chiptray.ts): where they are, their radius as drawn, whether they're showing. Null: none. */
  tray(): { position: THREE.Vector3; radius: number; open: boolean } | null;
  /** Your eyes (world). */
  head(): THREE.Vector3;
  /** Is it your turn (the cards wait on you)? */
  myTurn?(): boolean;
  /** Your turn and your palm is down: a nudge (the watch glows with the prompt, a buzz). */
  cue?(prompt: string): void;
  /** Pressed (a click for your ears). */
  onPress?(c: Control): void;
}

/** Seconds between nudges while your turn waits and your palm stays down. */
export const CUE_EVERY = 8;

/**
 * The table's options on your palm (VR, table pointer mode): hidden until you
 * turn your palm up (the chips show on it), then a little pane just to the
 * right of the chips (as you see them) with the prompt and the buttons. It rides the palm, steadied (no
 * jitter), facing your eyes; palm down, it's gone.
 */
export class PalmPanel {
  /** Beside the chips, to their right as you see them (see palmPanePose): the pane's middle. */
  readonly group = new THREE.Group();
  private panes = new Map<number, CanvasPanel>();
  private cur: CanvasPanel | null = null;
  private key = '';
  private status = '';
  private shown = false;
  private cueT = 0;
  private want = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  /** Nudges given (tests). */
  cues = 0;

  constructor(
    scene: THREE.Object3D,
    private interaction: Interaction,
    private d: PalmPanelDeps,
  ) {
    this.group.name = 'palm-panel';
    this.group.visible = false;
    this.group.userData.dynamic = true;
    this.group.userData.noLand = true;
    scene.add(this.group);
  }

  /** The pane showing now (or the last one shown). */
  get mesh(): THREE.Mesh | null {
    return this.cur?.mesh ?? null;
  }

  get visible(): boolean {
    return this.group.visible && !!this.cur?.mesh.visible;
  }

  /** The buttons as laid out now (tests and the headless check). */
  get buttons(): readonly PanelButton[] {
    return this.cur?.buttons ?? [];
  }

  /** The pane's size (m) as shown now. */
  get size(): { w: number; h: number } {
    const p = this.cur;
    return p ? { w: PANE.widthM, h: (PANE.widthM * p.pxH) / p.pxW } : { w: 0, h: 0 };
  }

  /** World point at the middle of a button (null: not on the pane). */
  buttonAt(id: string): THREE.Vector3 | null {
    const p = this.cur;
    const b = p?.buttons.find((x) => x.id === id);
    if (!p || !b) return null;
    const m = p.mesh;
    m.updateWorldMatrix(true, false);
    const g = (m.geometry as THREE.PlaneGeometry).parameters;
    return new THREE.Vector3(((b.x + b.w / 2) / p.pxW - 0.5) * g.width, (0.5 - (b.y + b.h / 2) / p.pxH) * g.height, 0.001).applyMatrix4(m.matrixWorld);
  }

  /** The pane's way out of its face (toward your eyes), world. */
  normal(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
  }

  /** A pane for this many rows (made once, kept). */
  private pane(rows: number): CanvasPanel {
    let p = this.panes.get(rows);
    if (p) return p;
    p = new CanvasPanel(PANE.widthM, PANE.pxW, paneHeightPx(rows), { doubleSided: false });
    const m = p.mesh;
    m.visible = false;
    m.name = 'palm-panel-pane';
    m.renderOrder = 5;
    m.userData.dynamic = true;
    m.userData.noLand = true;
    (m.material as THREE.MeshBasicMaterial).depthWrite = false;
    // Centred on the pose (level with the chips, whatever its height).
    p.register(this.interaction);
    this.group.add(m);
    this.panes.set(rows, p);
    return p;
  }

  /** Per frame: `on` (table pointer mode). Shows while your palm is up with the chips on it. */
  update(dt: number, on: boolean) {
    const controls = on ? this.d.controls() : null;
    const tray = on ? this.d.tray() : null;
    const show = !!controls?.length && !!tray?.open;
    this.updateCue(dt, on, show);
    if (!show) {
      this.group.visible = false;
      // Hidden panes take no rays either (the pointer only checks the mesh itself).
      if (this.cur) this.cur.mesh.visible = false;
      this.shown = false;
      return;
    }
    const head = this.d.head();
    palmPanePose(tray!.position, tray!.radius, head, this.want);
    const g = this.group;
    if (!this.shown || g.position.distanceTo(this.want.position) > 0.3) {
      g.position.copy(this.want.position);
      g.quaternion.copy(this.want.quaternion);
    } else {
      // Steadied: it follows your palm without the tracking's jitter.
      const a = 1 - Math.exp(-dt * 16);
      g.position.lerp(this.want.position, a);
      g.quaternion.slerp(this.want.quaternion, 1 - Math.exp(-dt * 10));
    }
    this.shown = true;
    g.visible = true;
    const status = this.d.status();
    const key = controlsKey(controls!, status);
    if (key !== this.key || !this.cur) {
      this.key = key;
      this.build(controls!, status);
    } else this.cur.mesh.visible = true;
    g.updateMatrixWorld(true);
  }

  private updateCue(dt: number, on: boolean, show: boolean) {
    const turn = on && !!this.d.myTurn?.();
    if (!turn) {
      this.cueT = 0;
      return;
    }
    // Seen it: no nudge for a while after you lower your palm.
    if (show) {
      this.cueT = CUE_EVERY;
      return;
    }
    this.cueT -= dt;
    if (this.cueT <= 0) {
      this.cueT = CUE_EVERY;
      this.cues++;
      this.d.cue?.(this.d.status());
    }
  }

  private build(controls: Control[], status: string) {
    const lay = layoutPane(controls);
    const p = this.pane(lay.rows);
    for (const q of this.panes.values()) q.mesh.visible = q === p;
    this.cur = p;
    this.status = status;
    p.buttons.length = 0;
    p.background = (ctx) => {
      roundRect(ctx, 4, 4, p.pxW - 8, p.pxH - 8, 30);
      ctx.fillStyle = 'rgba(14,10,8,0.88)';
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#f6e7c3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // The prompt: a little smaller if it's long (never under a degree at arm's length), then cut short.
      let px = PANE.font;
      ctx.font = `italic 600 ${px}px ${SERIF}`;
      while (px > PANE.fontMin && ctx.measureText(this.status).width > p.pxW - 60) ctx.font = `italic 600 ${--px}px ${SERIF}`;
      ctx.fillText(fit(ctx, this.status, p.pxW - 60), p.pxW / 2, PANE.pad + PANE.status / 2);
    };
    for (const s of lay.slots) {
      const c = s.c;
      p.add({
        id: c.id,
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        label: c.label,
        sub: c.sub,
        enabled: () => !c.disabled,
        active: () => !!c.active,
        paint: c.kind === 'primary' ? (ctx, b, st) => paintPrimary(ctx, b, st) : undefined,
        onPress: () => {
          c.onPress();
          this.d.onPress?.(c);
          // What changed shows at once (the next frame rebuilds from the new controls).
          this.key = '';
        },
      });
    }
    p.redraw();
  }
}

function fit(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > width) t = t.slice(0, -1);
  return t + '…';
}

/** The main actions: gold-edged, a touch brighter. */
function paintPrimary(ctx: CanvasRenderingContext2D, b: PanelButton, s: { hover: boolean; enabled: boolean; active: boolean }) {
  paintButton(ctx, b, { ...s, active: s.active || (s.enabled && s.hover) });
  if (s.enabled && !s.hover) {
    roundRect(ctx, b.x + 3, b.y + 3, b.w - 6, b.h - 6, Math.min(b.h / 2, 16));
    ctx.strokeStyle = GOLD_LIGHT;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// Craps on the panel
// ---------------------------------------------------------------------------

export interface CrapsPanelDeps {
  /** The screen's craps controls (undo, take down, odds, toss, roll...). */
  base(): Control[];
  /** A chip of yours is in the middle waiting for its call: the screen's call controls. */
  awaiting(): Control[] | null;
  /** The calls (rules/crapscalls.ts CALL_MENU). */
  calls: readonly { label: string; call: CrapsCall }[];
  /** Toss your chip to the middle (the dealer books it where its call says): false if it couldn't go. */
  toss(): boolean;
  call(c: CrapsCall): void;
  bet(id: 'pass' | 'dontPass'): void;
  chip(): number;
  balance(): number;
  betting(): boolean;
  point(): number | null;
}

/**
 * Craps controls for the table pointer: the screen's, with Pass / Don't Pass
 * added and the toss turned into "Call a bet": pick the call and your chip
 * goes to the middle with it (the stickman takes the call, the dealer books
 * the chip where it lands: craps/calldesk.ts, the same as tossing it and
 * calling it out loud). `menu` holds whether the call menu is open.
 */
export function crapsPanelControls(d: CrapsPanelDeps, menu: { open: boolean }): Control[] {
  const waiting = d.awaiting();
  if (waiting) return waiting;
  if (menu.open) {
    return [
      ...d.calls.map((m, i) => ({
        id: `pcall${i}`,
        label: m.label,
        disabled: d.balance() < d.chip(),
        onPress: () => {
          menu.open = false;
          if (d.toss()) d.call(m.call);
        },
      })),
      { id: 'pcallback', label: 'Back', onPress: () => (menu.open = false) },
    ];
  }
  const comeOut = d.betting() && !d.point();
  return [
    ...d.base().map((c) => (c.id === 'toss' ? { ...c, id: 'pcallmenu', label: 'Call a bet', sub: 'toss to the middle', onPress: () => (menu.open = true) } : c)),
    { id: 'ppass', label: 'Pass', sub: money(d.chip()), disabled: !comeOut, onPress: () => d.bet('pass') },
    { id: 'pdont', label: "Don't Pass", sub: money(d.chip()), disabled: !comeOut, onPress: () => d.bet('dontPass') },
  ];
}

/**
 * Your pointing fingers from your hands (hands.ts), for the pointer
 * (interaction.ts fingerAim): a tracked hand's index finger (fingerAim), or
 * the index fingertip of the hand drawn on a controller.
 */
export function handsFingerAim(hands: {
  joints(side: 'left' | 'right', names: readonly string[], out: Record<string, THREE.Vector3>): boolean;
  fingertip(side: 'left' | 'right'): THREE.Vector3 | null;
}): (side: 'left' | 'right', hand: boolean) => FingerAim | null {
  const bufs: Record<'left' | 'right', Record<string, THREE.Vector3>> = { left: {}, right: {} };
  return (side, hand) => {
    if (hand) return hands.joints(side, AIM_JOINTS, bufs[side]) ? fingerAim(bufs[side]) : null;
    const tip = hands.fingertip(side);
    return tip ? { tip, pointing: true, thumbGap: Infinity } : null;
  };
}
