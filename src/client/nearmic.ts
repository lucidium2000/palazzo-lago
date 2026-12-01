import * as THREE from 'three';
import { corner } from './hudcorner';
import { INFO } from './vrinfo';
import { OVERLAY_LAYER } from './replyhud';

/**
 * The proximity listener's only sign of life (nearlisten.ts): a small mic dot,
 * out of the way in the top-right of the view. On screen, a dot in the
 * top-right corner, under the top bar's buttons and clear of the version label
 * (#near-mic, style.css); in VR, a small dot just right of the reply strip, at
 * the bottom of the lower-centre heads-up column (NEAR_DOT, hudcorner.ts), so
 * "it's listening" and "speak into your microphone" are read together. Dim while someone's near and it may listen, brighter
 * while the mic is actually on for them, gone otherwise. No toast, no badge,
 * no sound.
 *
 * And, when something you said gets a reaction, a short, quiet caption of what
 * it heard ("heard: 'hey'") for two seconds: by the dot on screen, in the
 * info strip in VR. With the "show what the mic hears" setting (or
 * `?debug=near`), what it heard even when nothing matched.
 */

/**
 * Where the VR dot sits (degrees right of and up from the column's gaze, at
 * normal info size): just right of the reply strip's right edge, level with
 * the bottom row of the column. With "Info text: large" it moves out with the strip.
 */
export const NEAR_DOT = { right: INFO.halfWidth + 1.5, up: INFO.bottom + 1.3 };

/** How long the "heard: …" caption stays (ms). */
export const HEARD_MS = 2000;

/** The caption's text: short (a long one is cut), only the first of the recognizer's alternatives. */
export function heardCaption(text: string, max = 40): string {
  let t = text.split('|')[0].trim().replace(/\s+/g, ' ');
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '…';
  return `heard: “${t}”`;
}

export interface InfoLike {
  push(text: string, kind: 'caption', ms: number): void;
}

export class NearMicDot {
  private el: HTMLElement | null = null;
  private cap: HTMLElement | null = null;
  private capTimer: ReturnType<typeof setTimeout> | undefined;
  readonly mesh: THREE.Mesh;
  private mat: THREE.MeshBasicMaterial;
  private shown: 'off' | 'near' | 'listening' = 'off';
  private t = 0;
  /** Show what it heard even when nothing matched (a setting, or `?debug=near`). */
  showAll = false;

  constructor(
    scene: THREE.Scene,
    private info: InfoLike | null = null,
  ) {
    try {
      this.el = document.createElement('div');
      this.el.id = 'near-mic';
      this.el.title = 'Listening nearby (voice replies)';
      this.cap = document.createElement('div');
      this.cap.id = 'near-heard';
      const hud = document.getElementById('hud');
      hud?.appendChild(this.el);
      hud?.appendChild(this.cap);
    } catch {
      this.el = this.cap = null;
    }
    this.mat = new THREE.MeshBasicMaterial({ color: 0xf3d58a, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    // About 0.7° across at the column's distance.
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(0.0085, 20), this.mat);
    this.mesh.name = 'near-mic';
    this.mesh.renderOrder = 10001;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.layers.set(OVERLAY_LAYER);
    this.mesh.userData.overlay = true;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /**
   * Something was heard near someone. `reacted`: it got a reaction (always
   * captioned); otherwise only with `showAll`.
   */
  heard(text: string, reacted: boolean, xr: boolean) {
    if (!reacted && !this.showAll) return;
    const line = heardCaption(text) + (reacted ? '' : ' ·');
    if (xr) {
      this.info?.push(line, 'caption', HEARD_MS);
      return;
    }
    if (!this.cap) return;
    this.cap.textContent = line;
    this.cap.className = reacted ? 'on hit' : 'on';
    clearTimeout(this.capTimer);
    this.capTimer = setTimeout(() => this.cap && (this.cap.className = ''), HEARD_MS);
  }

  /** Just under the top bar (its buttons wrap onto a second row on a narrow screen). */
  private tuck() {
    try {
      const bar = document.querySelector('#hud .bar.top')?.getBoundingClientRect();
      const top = bar && bar.bottom > 0 && bar.bottom < 200 ? Math.round(bar.bottom + 8) : 64;
      this.el!.style.top = `${top}px`;
      if (this.cap) this.cap.style.top = `${top - 6}px`;
    } catch {
      /* no layout */
    }
  }

  update(dt: number, state: 'off' | 'near' | 'listening', camera: THREE.Camera, xr: boolean) {
    this.t += dt;
    if (state !== this.shown) {
      this.shown = state;
      if (this.el) {
        this.el.className = state === 'off' ? '' : state;
        if (state !== 'off') this.tuck();
      }
    }
    const want = state === 'off' ? 0 : state === 'near' ? 0.35 : 0.65 + 0.25 * Math.sin(this.t * 4);
    this.mat.opacity += (want - this.mat.opacity) * Math.min(1, dt * 6);
    this.mesh.visible = xr && this.mat.opacity > 0.02;
    if (!this.mesh.visible) return;
    camera.layers.enable(OVERLAY_LAYER);
    if (!corner.fresh) corner.update(0, camera);
    const s = corner.scale;
    corner.place(this.mesh, INFO.halfWidth * s + (NEAR_DOT.right - INFO.halfWidth), INFO.bottom + (NEAR_DOT.up - INFO.bottom) * s);
  }
}

/**
 * `?debug=near`: a small overlay (bottom left) and the console, one line per
 * step: the recognizer ('rec': engine, start, partial/final results, errors,
 * fallbacks) and the proximity listener ('near': waiting and why, listen,
 * heard, matched, each gate's decision, the reaction played). The lines are
 * also kept in `window.__nearDebug`. Returns the function that adds a line.
 */
export function nearDebugOverlay(): (src: 'rec' | 'near', msg: string) => void {
  const lines: string[] = [];
  (window as unknown as { __nearDebug: string[] }).__nearDebug = lines;
  let el: HTMLElement | null = null;
  try {
    el = document.createElement('pre');
    el.id = 'near-debug';
    document.body.appendChild(el);
  } catch {
    el = null;
  }
  const t0 = performance.now();
  return (src, msg) => {
    const line = `${((performance.now() - t0) / 1000).toFixed(1).padStart(6)} ${src} ${msg}`;
    lines.push(line);
    if (lines.length > 200) lines.shift();
    console.log(`[near] ${src} ${msg}`);
    if (el) el.textContent = lines.slice(-14).join('\n');
  };
}
