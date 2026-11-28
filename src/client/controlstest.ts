import * as THREE from 'three';
import { corner } from './hudcorner';
import { InputDiag, type DiagSource, type DomKind } from './inputdiag';
import type { Interaction } from './interaction';
import { CanvasPanel, GOLD, GOLD_LIGHT, roundRect } from './panel';
import type { XrLocoInput } from './xrlocoinput';

/**
 * The VR "Controls test": a head-locked panel (in the heads-up corner, on the
 * overlay layer) showing live what the browser gives us as input: every XR
 * input source with its axes and buttons, select / squeeze counts, how far a
 * pointer's ray moved during a select, and DOM pointer / mouse / wheel /
 * touch / key events that arrive while in VR (inputdiag.ts). Its short code
 * at the top can be read out or screenshotted.
 *
 * Opened from the wrist menu (Menu tab: Controls test) or the "Controls test"
 * pill above the heads-up corner (shown for the first 45 s of a session on a
 * standalone non-Meta device, and while the test is open). It shows itself
 * once, for 20 s, the first time such a device enters VR; `?controls` in the
 * address keeps it open. Everything is logged to the console once per change
 * and kept (localStorage) so the report can be copied after VR (the help
 * page's Copy report button, or `casino.controlsTest.report()`).
 */

const OVERLAY_LAYER = 3;
const SHOWN_KEY = 'palazzo-lago.controlstest.shown';
export const REPORT_KEY = 'palazzo-lago.controls-report';
const W = 1000;
const H = 1180;
const WIDTH_M = 0.5;
const MONO = 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';

export interface ControlsTestDeps {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  interaction: Interaction;
  xrLoco: XrLocoInput | null;
  /** A standalone non-Meta headset / glasses (quality.ts): auto-show once, and offer the pill. */
  standalone: boolean;
  toast(text: string): void;
  /** The session mode we asked for (immersive-vr / immersive-ar). */
  mode?(): string;
}

export class ControlsTest {
  readonly diag = new InputDiag();
  private panel: CanvasPanel;
  private pill: CanvasPanel;
  private open = false;
  private until = 0;
  private sessionT = 0;
  private drawT = 0;
  private logT = 0;
  private lastSig = '';
  private lastText = '';
  private seenEvents = new WeakSet<Event>();
  private session: XRSession | null = null;
  private keep = /[?&]controls\b/.test(location.search);

  constructor(private d: ControlsTestDeps) {
    this.panel = new CanvasPanel(WIDTH_M, W, H);
    this.pill = new CanvasPanel(0.2, 520, 90);
    for (const p of [this.panel, this.pill]) {
      const m = p.mesh;
      m.renderOrder = 9001;
      m.frustumCulled = false;
      m.layers.set(OVERLAY_LAYER);
      m.userData.overlay = true;
      m.userData.noLand = true;
      m.visible = false;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.depthTest = false;
      mat.depthWrite = false;
      d.scene.add(m);
    }
    this.panel.mesh.raycast = () => {};
    this.buildPill();
    this.pill.register(d.interaction);
    d.renderer.xr.addEventListener('sessionstart', () => this.attach(d.renderer.xr.getSession()));
    d.renderer.xr.addEventListener('sessionend', () => {
      this.session = null;
      this.setOpen(false);
      this.pill.mesh.visible = false;
      this.save();
    });
    this.listenDom();
  }

  get isOpen() {
    return this.open;
  }

  /** Open or close it (the wrist menu, the pill). `seconds`: close by itself after that long. */
  setOpen(v: boolean, seconds = 0) {
    this.open = v;
    this.until = v && seconds > 0 ? performance.now() / 1000 + seconds : 0;
    this.lastText = '';
    if (!v) this.panel.mesh.visible = false;
    this.buildPill();
  }

  toggle() {
    this.setOpen(!this.open);
  }

  report(): string {
    return this.diag.report();
  }

  /** Copies the report (works where the browser allows it from a VR press), and keeps it for after VR. */
  copy() {
    const text = this.report();
    this.save();
    console.info(`[controls] report\n${text}`);
    const clip = navigator.clipboard;
    if (clip?.writeText)
      clip.writeText(text).then(
        () => this.d.toast('Controls report copied'),
        () => this.d.toast('Saved the controls report: copy it from Help after VR'),
      );
    else this.d.toast('Saved the controls report: copy it from Help after VR');
  }

  private save() {
    try {
      localStorage.setItem(REPORT_KEY, this.report());
    } catch {
      /* private mode */
    }
  }

  private attach(s: XRSession | null) {
    this.session = s;
    this.sessionT = 0;
    if (!s) return;
    const x = s as XRSession & { mode?: string; enabledFeatures?: readonly string[] };
    this.diag.session = { mode: x.mode ?? this.d.mode?.() ?? '', features: (x.enabledFeatures ?? []).join(','), blend: s.environmentBlendMode ?? '' };
    for (const t of ['select', 'selectstart', 'selectend', 'squeeze', 'squeezestart', 'squeezeend'] as const) s.addEventListener(t, () => this.diag.xrEvent(t));
    s.addEventListener('inputsourceschange', () => (this.lastSig = ''));
    let shown = false;
    try {
      shown = !!localStorage.getItem(SHOWN_KEY);
      if (this.d.standalone && !shown) localStorage.setItem(SHOWN_KEY, '1');
    } catch {
      /* private mode */
    }
    if (this.keep) this.setOpen(true);
    else if (this.d.standalone && !shown) this.setOpen(true, 20);
  }

  private listenDom() {
    const kinds: [string, DomKind][] = [
      ['pointerdown', 'ptr'],
      ['pointermove', 'ptr'],
      ['pointerup', 'ptr'],
      ['pointercancel', 'ptr'],
      ['mousedown', 'mouse'],
      ['mousemove', 'mouse'],
      ['mouseup', 'mouse'],
      ['click', 'mouse'],
      ['wheel', 'wheel'],
      ['touchstart', 'touch'],
      ['touchmove', 'touch'],
      ['touchend', 'touch'],
      ['keydown', 'key'],
      ['keyup', 'key'],
    ];
    const targets: [EventTarget, string][] = [
      [window, 'win'],
      [document, 'doc'],
      [this.d.renderer.domElement, 'canvas'],
    ];
    for (const [target, where] of targets)
      for (const [type, kind] of kinds)
        target.addEventListener(
          type,
          (e) => {
            if (!this.d.renderer.xr.isPresenting || this.seenEvents.has(e)) return;
            this.seenEvents.add(e);
            this.diag.domEvent(kind, describe(e), `${where}:${(e.target as Element)?.nodeName?.toLowerCase?.() ?? '?'}`);
          },
          { capture: true, passive: true },
        );
  }

  private snapshot(): DiagSource[] {
    const out: DiagSource[] = [];
    for (const s of this.session?.inputSources ?? []) {
      const gp = s.gamepad;
      out.push({
        targetRayMode: s.targetRayMode,
        handedness: s.handedness,
        profiles: s.profiles,
        hand: !!s.hand,
        gamepad: gp ? { mapping: gp.mapping, axes: gp.axes, buttons: gp.buttons } : null,
      });
    }
    return out;
  }

  private stable = new WeakMap<XRInputSource, DiagSource>();

  /** Live sources, each with one stable record (so "ever moved / touched" sticks to it). */
  private sources(): DiagSource[] {
    const list = [...(this.session?.inputSources ?? [])];
    const snap = this.snapshot();
    return list.map((s, i) => {
      let r = this.stable.get(s);
      if (!r) this.stable.set(s, (r = snap[i]));
      else Object.assign(r, snap[i]);
      return r;
    });
  }

  /** Call once a frame, after the corner has followed your gaze (hud.update). */
  update(dt: number) {
    if (!this.d.renderer.xr.isPresenting || !this.session) return;
    this.sessionT += dt;
    const now = performance.now() / 1000;
    if (this.until && now > this.until) this.setOpen(false);
    this.diag.sources(this.sources());
    this.diag.loco = this.d.xrLoco?.status ?? '';
    const sm = this.d.xrLoco?.selectMove;
    if (sm) this.diag.selectMove(sm.deg, sm.cm);
    // Log once per change (at most twice a second).
    const sig = this.diag.signature();
    if (sig !== this.lastSig && now - this.logT > 0.5) {
      this.lastSig = sig;
      this.logT = now;
      console.info(`[controls] ${this.diag.summary().join(' | ')}\n${this.diag.lines().join('\n')}`);
      this.save();
    }
    const pillOn = this.open || (this.d.standalone && this.sessionT < 45);
    this.pill.mesh.visible = pillOn;
    if (pillOn && corner.fresh) corner.place(this.pill.mesh, 21, 25);
    this.panel.mesh.visible = this.open && corner.fresh;
    if (!this.open) return;
    corner.place(this.panel.mesh, 12, -3, 1.05);
    if ((this.drawT -= dt) > 0) return;
    this.drawT = 0.12;
    this.draw(now);
  }

  private buildPill() {
    const p = this.pill;
    p.buttons.length = 0;
    p.background = null;
    p.add({ id: 'ct-toggle', x: 4, y: 4, w: this.open ? 300 : 512, h: 82, label: this.open ? 'Close test' : 'Controls test', onPress: () => this.toggle() });
    if (this.open) p.add({ id: 'ct-copy', x: 316, y: 4, w: 200, h: 82, label: 'Copy', onPress: () => this.copy() });
    p.redraw();
  }

  private draw(now: number) {
    const code = this.diag.summary();
    const lines = this.diag.lines();
    const left = this.until ? Math.max(0, Math.ceil(this.until - now)) : 0;
    const text = [left, ...code, ...lines].join('\n');
    if (text === this.lastText) return;
    this.lastText = text;
    const g = this.panel.ctx;
    g.clearRect(0, 0, W, H);
    roundRect(g, 4, 4, W - 8, H - 8, 30);
    g.fillStyle = 'rgba(10,8,6,0.9)';
    g.fill();
    g.strokeStyle = GOLD;
    g.lineWidth = 4;
    g.stroke();
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = GOLD_LIGHT;
    g.font = `600 40px ${MONO}`;
    g.fillText(`Controls test${left ? `  (closes in ${left} s)` : ''}`, 28, 22);
    // The code: big enough to read out.
    let y = 78;
    g.font = `600 30px ${MONO}`;
    g.fillStyle = '#ffe08a';
    for (const l of code)
      for (const w of wrapMono(g, l, W - 56)) {
        g.fillText(w, 28, y);
        y += 36;
      }
    y += 10;
    g.fillStyle = 'rgba(216,178,90,0.5)';
    g.fillRect(28, y, W - 56, 2);
    y += 14;
    g.font = `24px ${MONO}`;
    g.fillStyle = '#efe3c6';
    for (const l of lines)
      for (const w of wrapMono(g, l, W - 56)) {
        if (y > H - 40) break;
        g.fillText(w, 28, y);
        y += 29;
      }
    this.panel.texture.needsUpdate = true;
  }
}

function wrapMono(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  if (g.measureText(text).width <= width) return [text];
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const t = line ? `${line} ${word}` : word;
    if (g.measureText(t).width > width && line) {
      out.push(line);
      line = `  ${word}`;
    } else line = t;
  }
  if (line) out.push(line);
  return out;
}

/** A DOM event's last value, short. */
function describe(e: Event): string {
  if (e instanceof WheelEvent) return `${e.type} dx${Math.round(e.deltaX)} dy${Math.round(e.deltaY)} mode${e.deltaMode}`;
  if (typeof PointerEvent !== 'undefined' && e instanceof PointerEvent) return `${e.type} ${e.pointerType} ${Math.round(e.clientX)},${Math.round(e.clientY)} mv${e.movementX},${e.movementY} b${e.buttons}`;
  if (e instanceof MouseEvent) return `${e.type} ${Math.round(e.clientX)},${Math.round(e.clientY)} mv${e.movementX},${e.movementY} b${e.buttons}`;
  if (typeof TouchEvent !== 'undefined' && e instanceof TouchEvent) {
    const t = e.touches[0] ?? e.changedTouches[0];
    return `${e.type} n${e.touches.length}${t ? ` ${Math.round(t.clientX)},${Math.round(t.clientY)}` : ''}`;
  }
  if (e instanceof KeyboardEvent) return `${e.type} ${e.code || e.key}`;
  return e.type;
}
