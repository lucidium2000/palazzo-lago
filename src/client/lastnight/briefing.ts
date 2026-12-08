import * as THREE from 'three';
import { CanvasPanel, GOLD, GOLD_LIGHT, roundRect } from '../panel';
import type { Interaction } from '../interaction';

/**
 * The Last Night's briefing: what it is and how it works, in a few readable
 * lines, shown when the night's missions are done (with "Start it" / "Later")
 * and when the night starts from the menu or the notice (once per start).
 *
 *  - VR: a card floating ahead of you, a little below eye level, about 1.25 m
 *    out, set once where you are (world-space, not head-locked: you can step
 *    away from it). Trigger or pinch (or poke) its buttons; it goes by itself
 *    after BRIEF_AUTO s, or if you walk off.
 *  - A screen: a light panel low in the middle (no dimming), Enter / Esc or
 *    its buttons.
 */

export const BRIEFING = {
  title: 'The Last Night',
  lead: 'Palazzo Lago is imploded at first light. Tonight is its farewell.',
  points: [
    'Collect a keepsake from each of 12 places by joining in its farewell: any order, no clock.',
    "Your watch's Goals card (N on a screen) says what each place wants: win a bet at craps, buy the boys a round, front row for Nixie…",
    'The sky lightens with every keepsake you collect. Three secrets are hidden too.',
    'Finish every mission and all 12 places and the demolition is moved up: get out when the alarm goes. Or walk out the front doors any time and watch it come down.',
    'Your ending depends on how many you collect: 5 for Last Call, 10 to Close the Place Down.',
  ],
} as const;

/** Seconds before the card goes by itself (time enough to read it). */
export const BRIEF_AUTO = 40;

export type BriefMode = 'offer' | 'started';

export interface BriefingDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  interaction: Interaction | null;
  presenting(): boolean;
  /** The offer's "Start it": starts the night (already briefed: no second card). */
  start(): void;
  /** A soft click as it opens (an existing sample). */
  click?(): void;
}

export class Briefing {
  /** How many times it's been shown (tests). */
  shown = 0;
  mode: BriefMode | null = null;
  private vr: CanvasPanel | null = null;
  private vrAt = new THREE.Vector3();
  private t = 0;
  private el: HTMLDivElement | null = null;
  private keyFn = (e: KeyboardEvent) => this.onKey(e);

  constructor(private d: BriefingDeps) {}

  get open() {
    return this.mode !== null;
  }

  show(mode: BriefMode) {
    this.close();
    this.shown++;
    this.mode = mode;
    this.t = 0;
    this.d.click?.();
    if (this.d.presenting()) this.showVR(mode);
    else this.showScreen(mode);
  }

  close() {
    this.mode = null;
    if (this.vr) this.vr.mesh.visible = false;
    if (this.el) this.el.classList.remove('open');
    if (typeof removeEventListener === 'function') removeEventListener('keydown', this.keyFn);
  }

  private accept() {
    const offer = this.mode === 'offer';
    this.close();
    if (offer) this.d.start();
  }

  update(dt: number, feet: THREE.Vector3 | null) {
    if (!this.mode) return;
    this.t += dt;
    if (this.t > BRIEF_AUTO) return this.close();
    // VR: walked off (or out of VR): it goes.
    if (this.vr?.mesh.visible) {
      if (!this.d.presenting() || (feet && Math.hypot(feet.x - this.vrAt.x, feet.z - this.vrAt.z) > 3)) this.close();
    }
  }

  // ---- VR ------------------------------------------------------------------------------------------

  private showVR(mode: BriefMode) {
    if (!this.vr) {
      const p = new CanvasPanel(0.8, 1024, 760);
      p.mesh.name = 'lastnight-briefing';
      p.mesh.renderOrder = 10;
      (p.mesh.material as THREE.MeshBasicMaterial).depthTest = false;
      p.mesh.visible = false;
      this.d.scene.add(p.mesh);
      if (this.d.interaction) p.register(this.d.interaction);
      // Anywhere on the card that isn't a button: "Got it".
      p.onSurface = () => this.close();
      this.vr = p;
    }
    const p = this.vr;
    p.buttons.length = 0;
    p.background = (g) => drawCard(g, p.pxW, p.pxH, mode);
    const by = p.pxH - 112;
    if (mode === 'offer') {
      p.add({ id: 'start', x: 60, y: by, w: 520, h: 84, label: 'Start the Last Night', onPress: () => this.accept() });
      p.add({ id: 'later', x: 610, y: by, w: 354, h: 84, label: 'Later', onPress: () => this.close() });
    } else p.add({ id: 'ok', x: 312, y: by, w: 400, h: 84, label: 'Got it', onPress: () => this.close() });
    p.redraw();
    // Ahead of you, a little below the eyes, about 1.3 m out, facing you; then it stays put.
    const cam = this.d.camera;
    cam.updateWorldMatrix(true, false);
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    p.mesh.position.copy(eye).addScaledVector(fwd, 1.25);
    p.mesh.position.y = eye.y - 0.22;
    p.mesh.lookAt(eye.x, p.mesh.position.y + 0.12, eye.z);
    this.vrAt.set(eye.x, 0, eye.z);
    p.mesh.visible = true;
  }

  // ---- a screen ------------------------------------------------------------------------------------

  private showScreen(mode: BriefMode) {
    if (typeof document === 'undefined' || !document.body?.appendChild) return;
    if (!this.el) {
      injectStyle();
      this.el = document.createElement('div');
      this.el.id = 'ln-brief';
      this.el.setAttribute('role', 'dialog');
      document.body.appendChild(this.el);
    }
    const el = this.el;
    el.innerHTML =
      `<h3>${BRIEFING.title}</h3><p class="lead">${BRIEFING.lead}</p><ul>${BRIEFING.points.map((p) => `<li>${p}</li>`).join('')}</ul>` +
      (mode === 'offer'
        ? `<div class="row"><button data-a="start">Start the Last Night <kbd>Enter</kbd></button><button data-a="later" class="ghost">Later <kbd>Esc</kbd></button></div>`
        : `<div class="row"><button data-a="ok">Got it <kbd>Enter</kbd></button></div>`);
    el.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        if (b.dataset.a === 'start') this.accept();
        else this.close();
      };
    });
    el.classList.add('open');
    document.exitPointerLock?.();
    addEventListener('keydown', this.keyFn);
  }

  private onKey(e: KeyboardEvent) {
    if (!this.mode || this.vr?.mesh.visible) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      this.accept();
    } else if (e.code === 'Escape') this.close();
  }
}

/** The VR card: title, the lead, the points, room for the buttons. */
function drawCard(g: CanvasRenderingContext2D, W: number, H: number, mode: BriefMode) {
  roundRect(g, 6, 6, W - 12, H - 12, 34);
  g.fillStyle = 'rgba(16, 11, 8, 0.96)';
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = GOLD;
  g.stroke();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = GOLD_LIGHT;
  g.font = 'italic 700 58px Georgia, serif';
  g.fillText(BRIEFING.title, 52, 92);
  g.fillStyle = '#c9b78e';
  g.font = '600 22px system-ui, sans-serif';
  g.textAlign = 'right';
  g.fillText(mode === 'offer' ? 'YOUR MISSIONS ARE DONE' : 'HOW IT WORKS', W - 52, 88);
  g.textAlign = 'left';
  g.fillStyle = '#f6ecd2';
  g.font = '600 31px system-ui, sans-serif';
  let y = wrap(g, BRIEFING.lead, 52, 146, W - 104, 38);
  y += 14;
  g.font = '500 27px system-ui, sans-serif';
  for (const p of BRIEFING.points) {
    g.fillStyle = GOLD;
    g.fillText('◆', 52, y);
    g.fillStyle = '#efe3c4';
    y = wrap(g, p, 90, y, W - 142, 34) + 10;
  }
}

/** Word-wraps `t` from (x, y); returns the next line's y. */
function wrap(g: CanvasRenderingContext2D, t: string, x: number, y: number, w: number, lh: number): number {
  let line = '';
  for (const word of t.split(' ')) {
    const tryL = line ? `${line} ${word}` : word;
    if (g.measureText(tryL).width > w && line) {
      g.fillText(line, x, y);
      y += lh;
      line = word;
    } else line = tryL;
  }
  if (line) g.fillText(line, x, y);
  return y + lh;
}

function injectStyle() {
  if (document.getElementById('ln-brief-style')) return;
  const st = document.createElement('style');
  st.id = 'ln-brief-style';
  st.textContent = `
#ln-brief { position: fixed; left: 50%; bottom: 7%; transform: translateX(-50%); display: none; width: min(560px, calc(100vw - 32px)); max-height: 70vh; overflow: auto; padding: 16px 20px 14px; border-radius: 16px; background: rgba(16, 11, 8, 0.95); border: 1.5px solid #d8b25a; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5); color: #f3e6c4; font-family: system-ui, "Segoe UI", Roboto, Arial, sans-serif; z-index: 55; }
#ln-brief.open { display: block; animation: objective-in 0.3s ease-out; }
#ln-brief h3 { margin: 0 0 4px; font-family: Georgia, serif; font-style: italic; font-size: 24px; color: #f3dc9a; }
#ln-brief .lead { margin: 0 0 8px; font-weight: 600; }
#ln-brief ul { margin: 0 0 12px; padding-left: 18px; display: grid; gap: 5px; font-size: 14px; line-height: 1.4; }
#ln-brief li::marker { color: #d8b25a; }
#ln-brief .row { display: flex; gap: 8px; flex-wrap: wrap; }
#ln-brief button { font: inherit; font-weight: 600; padding: 8px 14px; border-radius: 999px; border: 1px solid #d8b25a; background: #d8b25a; color: #15100c; cursor: pointer; }
#ln-brief button.ghost { background: transparent; color: #f3e6c4; }
#ln-brief kbd { font-size: 10px; opacity: 0.65; margin-left: 4px; font-family: inherit; }
`;
  document.head.appendChild(st);
}
