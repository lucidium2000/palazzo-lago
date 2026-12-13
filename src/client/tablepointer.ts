import * as THREE from 'three';
import type { Control } from './hud';
import { money } from './game';
import type { CrapsCall } from '../rules/crapscalls';
import type { Interaction } from './interaction';
import { CanvasPanel, GOLD, GOLD_LIGHT, INK, paintButton, roundRect, SERIF, type PanelButton } from './panel';
import { chipLabel, type ChipDenom } from './textures';

/**
 * The table pointer (VR): at a betting or card table you point and pinch
 * (hands) or pull the trigger (controllers) instead of handling chips.
 *
 * VR is hands first everywhere else (the "Hands only" comfort setting: no
 * lasers, you touch and grab). At blackjack, poker, craps and roulette that
 * made betting a juggling act (chips on the rail, a wallet on your palm, a
 * chip on your fingertip, felts that bet when touched), so while you're at
 * one of those tables (sitting, or standing at its rail) and the setting
 * "Table pointer" is on auto:
 *  - a short gold ray comes from each controller, or from each hand while
 *    it's raised and pointing forward (its WebXR target ray, smoothed; a
 *    gaze-and-pinch transient pointer works too), with a dot where it lands;
 *  - it reaches only the table's own targets: the betting spots on the
 *    felt, the table panel and the wrist menu (never the floor, people or
 *    things across the room);
 *  - the table panel (`TablePanel`) floats low at your right, by the rail:
 *    the chip picker, Bet / Clear / Rebet, Deal, Hit / Stand / Double /
 *    Split, Fold / Check / Call / Raise (with − / + for the amount), Roll,
 *    Pass / Don't Pass and the craps call menu: the same controls the
 *    screen shows (main.ts stationControls), so the same rules and booking;
 *  - your chips at that table are display only (not grabbable, the wallet
 *    tray stays closed, touching the felt bets nothing); a finger can still
 *    poke the panel's buttons.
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
  /** A hand's ray is live when the hand is raised and points forward. */
  raise: {
    /** Hand no lower than this under your eyes (m)... */
    below: 0.62,
    /** ...and this far over the table top (a hand resting on the felt isn't pointing). */
    over: 0.06,
    /** Within this angle of where you look (cos 80°), on the floor plane. */
    ahead: 0.17,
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
export function handRaised(origin: THREE.Vector3, dir: THREE.Vector3, head: THREE.Vector3, lookX: number, lookZ: number, surfaceY: number): boolean {
  const r = POINTER.raise;
  if (origin.y < head.y - r.below || origin.y < surfaceY + r.over) return false;
  if (dir.y < r.down) return false;
  const h = Math.hypot(dir.x, dir.z),
    l = Math.hypot(lookX, lookZ);
  if (h < 1e-4) return false;
  if (l < 1e-4) return true;
  return (dir.x * lookX + dir.z * lookZ) / (h * l) >= r.ahead;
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
// The table panel
// ---------------------------------------------------------------------------

/** The panel's canvas and its size in the world. */
export const PANEL = { pxW: 1024, pxH: 600, widthM: 0.46, gap: 12, pad: 22, status: 58 } as const;
/** Metres per canvas pixel. */
export const PANEL_MPP = PANEL.widthM / PANEL.pxW;

/**
 * Screen controls as pointer controls: a slider (poker's raise amount)
 * becomes − / + buttons (a slider can't be dragged with a pinch), and the
 * chip buttons go (you choose the chip on your palm; the panel shows it).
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
  chip: boolean;
}

/**
 * Where each control goes on the panel: the status line on top, then the
 * chips in a row, the small controls (four or six to a row), and the main
 * actions (Deal, Hit / Stand, Roll...) across the bottom, nearest your hand.
 * Rows shrink to fit, never under 94 px (4.2 cm).
 */
export function layoutPanel(controls: Control[], pxW: number = PANEL.pxW, pxH: number = PANEL.pxH): PanelSlot[] {
  const g = PANEL.gap,
    pad = PANEL.pad;
  const chips = controls.filter((c) => c.kind === 'chip');
  const primary = controls.filter((c) => c.kind === 'primary');
  const rest = controls.filter((c) => c.kind !== 'chip' && c.kind !== 'primary');
  const per = rest.length > 8 ? 6 : 4;
  // Every row of small controls the same width (a short last row stays left-aligned with the rest).
  const restN = Math.min(per, rest.length);
  const rows: { cs: Control[]; chip: boolean; n: number }[] = [];
  if (chips.length) rows.push({ cs: chips, chip: true, n: chips.length });
  for (let i = 0; i < rest.length; i += per) rows.push({ cs: rest.slice(i, i + per), chip: false, n: restN });
  if (primary.length) rows.push({ cs: primary, chip: false, n: primary.length });
  const avail = pxH - PANEL.status - pad;
  const h = Math.max(94, Math.min(120, Math.floor((avail - g * (rows.length - 1)) / Math.max(1, rows.length))));
  const out: PanelSlot[] = [];
  // The block of rows centred under the status line (no empty band at the bottom).
  let y = PANEL.status + Math.max(0, Math.floor((avail - (rows.length * h + g * (rows.length - 1))) / 2));
  for (const r of rows) {
    const n = r.n;
    const w = (pxW - pad * 2 - g * (n - 1)) / n;
    r.cs.forEach((c, i) => {
      if (r.chip) {
        const d = Math.min(w, h);
        out.push({ c, x: pad + i * (w + g) + (w - d) / 2, y, w: d, h: d, chip: true });
      } else out.push({ c, x: pad + i * (w + g), y, w, h, chip: false });
    });
    y += h + g;
  }
  return out;
}

/** A short signature of what the panel shows (redrawn only when it changes). */
export function controlsKey(controls: Control[] | null, status: string): string {
  if (!controls) return '';
  return status + '|' + controls.map((c) => `${c.id}:${c.label}:${c.sub ?? ''}:${c.disabled ? 1 : 0}:${c.active ? 1 : 0}`).join(',');
}

/**
 * Where the panel floats: at your right, a little ahead, low, just over
 * the rail (`fwd`: the way you face the table, on the floor plane). Out of
 * the line from your eyes to the dealer's cards and the board (see
 * tests/tablepointer.test.ts, the same check as tests/cardview.test.ts).
 */
export function panelPose(body: { x: number; z: number }, fwdX: number, fwdZ: number, headY: number, surfaceY: number): { position: THREE.Vector3; look: THREE.Vector3 } {
  const l = Math.hypot(fwdX, fwdZ) || 1;
  const fx = fwdX / l,
    fz = fwdZ / l;
  const rx = -fz,
    rz = fx;
  // Well to the side (about 60° right of straight ahead): out of the way of a hand pointing at the layout.
  const y = Math.max(surfaceY + 0.15, headY - 0.48);
  const position = new THREE.Vector3(body.x + fx * 0.24 + rx * 0.42, y, body.z + fz * 0.24 + rz * 0.42);
  // Faces a point a little behind and above where your eyes are: tipped back toward you.
  const look = new THREE.Vector3(body.x - fx * 0.05, Math.max(headY, y + 0.25), body.z - fz * 0.05);
  return { position, look };
}

export interface TablePanelDeps {
  /** The controls for the table you're at (null: none), already pointer-ready (see pointerControls). */
  controls(): Control[] | null;
  /** What the table says (bet, balance, point...). */
  status(): string;
  /** Chip colours by denomination. */
  chipColor(d: ChipDenom): [string, string];
  /** The chip you're betting with (shown small, top left), or null (poker's buttons say the amounts). */
  chip(): ChipDenom | null;
  /** Pressed (a click for your ears). */
  onPress?(c: Control): void;
}

/** The panel of controls at your table (VR, table pointer mode). */
export class TablePanel {
  readonly panel: CanvasPanel;
  private key = '';
  private slots: PanelSlot[] = [];
  private status = '';
  private chip: ChipDenom | null = null;
  private shown = false;

  constructor(
    scene: THREE.Object3D,
    interaction: Interaction,
    private d: TablePanelDeps,
  ) {
    this.panel = new CanvasPanel(PANEL.widthM, PANEL.pxW, PANEL.pxH, { doubleSided: false });
    const m = this.panel.mesh;
    m.visible = false;
    m.name = 'table-pointer-panel';
    m.renderOrder = 5;
    m.userData.dynamic = true;
    (m.material as THREE.MeshBasicMaterial).depthWrite = false;
    this.panel.register(interaction);
    scene.add(m);
  }

  get mesh(): THREE.Mesh {
    return this.panel.mesh;
  }

  get visible(): boolean {
    return this.panel.mesh.visible;
  }

  /** The buttons as laid out now (tests and the headless check). */
  get buttons(): readonly PanelButton[] {
    return this.panel.buttons;
  }

  /** World point at the middle of a button (null: not on the panel). */
  buttonAt(id: string): THREE.Vector3 | null {
    const b = this.panel.buttons.find((x) => x.id === id);
    if (!b) return null;
    const m = this.panel.mesh;
    m.updateWorldMatrix(true, false);
    const p = (m.geometry as THREE.PlaneGeometry).parameters;
    return new THREE.Vector3(((b.x + b.w / 2) / PANEL.pxW - 0.5) * p.width, (0.5 - (b.y + b.h / 2) / PANEL.pxH) * p.height, 0.001).applyMatrix4(m.matrixWorld);
  }

  /**
   * Per frame: `on` (table pointer mode), where you are and which way the
   * table is. The panel follows you along the rail, smoothly.
   */
  update(dt: number, on: boolean, pose?: { position: THREE.Vector3; look: THREE.Vector3 }) {
    const controls = on ? this.d.controls() : null;
    const m = this.panel.mesh;
    if (!on || !controls || !controls.length || !pose) {
      m.visible = false;
      this.shown = false;
      return;
    }
    if (!this.shown) {
      m.position.copy(pose.position);
      this.shown = true;
    } else if (m.position.distanceTo(pose.position) > 0.6) m.position.copy(pose.position);
    else m.position.lerp(pose.position, 1 - Math.exp(-dt * 6));
    m.lookAt(pose.look);
    m.visible = true;
    const status = this.d.status();
    const chip = this.d.chip();
    const key = `${chip}|${controlsKey(controls, status)}`;
    if (key !== this.key) {
      this.key = key;
      this.chip = chip;
      this.build(controls, status);
    }
  }

  private build(controls: Control[], status: string) {
    const p = this.panel;
    this.status = status;
    p.buttons.length = 0;
    this.slots = layoutPanel(controls);
    p.background = (ctx) => {
      roundRect(ctx, 4, 4, p.pxW - 8, p.pxH - 8, 30);
      ctx.fillStyle = 'rgba(14,10,8,0.9)';
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#f6e7c3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `italic 600 32px ${SERIF}`;
      const chip = this.chip;
      // Your chip, small, at the left of the status line (choose another on your palm).
      if (chip) {
        paintChip(ctx, { id: 'chip', x: 18, y: 4, w: 56, h: 56, label: '', onPress: () => {} }, this.d.chipColor(chip), chip, true, false, 15);
        ctx.fillStyle = '#f6e7c3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `italic 600 32px ${SERIF}`;
      }
      const left = chip ? 84 : 30;
      ctx.fillText(fit(ctx, this.status, p.pxW - left - 30), left + (p.pxW - left - 30) / 2, 32);
    };
    for (const s of this.slots) {
      const c = s.c;
      const den = s.chip ? (Number(c.id.replace(/\D+/g, '')) as ChipDenom) : null;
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
        paint: s.chip && den ? (ctx, b, st) => paintChip(ctx, b, c.color ?? this.d.chipColor(den), den, st.active, st.hover) : c.kind === 'primary' ? (ctx, b, st) => paintPrimary(ctx, b, st) : undefined,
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

/** A chip button: the denomination's colours and value; the chosen one ringed in gold. */
function paintChip(ctx: CanvasRenderingContext2D, b: PanelButton, colors: [string, string], den: ChipDenom, active: boolean, hover: boolean, font = 0) {
  const [base, accent] = colors;
  const r = b.w / 2 - (font ? 3 : 6);
  const cx = b.x + b.w / 2,
    cy = b.y + b.h / 2;
  if (active || hover) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + (font ? 3 : 6), 0, Math.PI * 2);
    ctx.fillStyle = active ? GOLD_LIGHT : 'rgba(243,220,154,0.45)';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = base;
  ctx.fill();
  ctx.fillStyle = accent;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r * 0.82, cy + Math.sin(a) * r * 0.82, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = hover ? '#fffaf0' : '#f4ead4';
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${font || (den >= 1000 ? 30 : 36)}px ${SERIF}`;
  ctx.fillText(chipLabel(den), cx, cy + 2);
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
