import * as THREE from 'three';
import { CanvasPanel, GOLD, GOLD_LIGHT, roundRect } from '../panel';
import type { Interaction } from '../interaction';
import type { Credits } from './plan';

/**
 * The end card, as a credits roll: the ending's title and line, then "No
 * Tomorrow — Palazzo Lago, 1995–2026", your night in numbers, the crew and
 * the thanks rolling up slowly; "Play again" (a fresh night: the page
 * reloads) and "Keep wandering" (stay out on the dusty street with the tower
 * gone). On a screen a full-screen card; in a headset a panel set once in
 * front of you (world-space: it doesn't follow your head).
 */

export interface CreditsDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  interaction: Interaction | null;
  presenting(): boolean;
  /** Play again (main.ts: reload the page: every load is a fresh night). */
  again(): void;
  /** Keep wandering (the post-demolition world stays). */
  wander(): void;
}

/** Seconds for the roll to run once. */
export const ROLL_SECS = 38;

export class CreditsRoll {
  open = false;
  private el: HTMLDivElement | null = null;
  private vr: CanvasPanel | null = null;
  private t = 0;
  private c: Credits | null = null;

  constructor(private d: CreditsDeps) {}

  show(c: Credits) {
    this.c = c;
    this.open = true;
    this.t = 0;
    if (this.d.presenting()) this.showVR();
    else this.showScreen(c);
  }

  close() {
    this.open = false;
    this.el?.classList.remove('open');
    if (this.vr) this.vr.mesh.visible = false;
  }

  private choose(a: 'again' | 'wander') {
    this.close();
    if (a === 'again') this.d.again();
    else this.d.wander();
  }

  update(dt: number) {
    if (!this.open) return;
    this.t += dt;
    if (this.vr?.mesh.visible) {
      this.vr.redraw();
    }
  }

  // ---- a screen ------------------------------------------------------------------------------------

  private showScreen(c: Credits) {
    if (typeof document === 'undefined' || !document.body?.appendChild) return;
    if (!this.el) {
      injectStyle();
      this.el = document.createElement('div');
      this.el.id = 'evac-credits';
      this.el.setAttribute('role', 'dialog');
      document.body.appendChild(this.el);
    }
    const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);
    this.el.innerHTML = `<div class="roll" style="animation-duration:${ROLL_SECS}s">
        <h1>${esc(c.title)}</h1><p class="line">${esc(c.line)}</p>
        ${c.sections.map((s) => `<section><h2>${esc(s.head)}</h2>${s.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</section>`).join('')}
      </div>
      <div class="row"><button data-a="again">Play again</button><button data-a="wander" class="ghost">Keep wandering</button></div>`;
    this.el.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        this.choose(b.dataset.a as 'again' | 'wander');
      };
    });
    this.el.classList.add('open');
    document.exitPointerLock?.();
  }

  // ---- VR ------------------------------------------------------------------------------------------

  private showVR() {
    if (!this.vr) {
      const p = new CanvasPanel(1.0, 1024, 900);
      p.mesh.name = 'evac-credits';
      p.mesh.renderOrder = 10;
      (p.mesh.material as THREE.MeshBasicMaterial).depthTest = false;
      this.d.scene.add(p.mesh);
      if (this.d.interaction) p.register(this.d.interaction);
      p.add({ id: 'again', x: 90, y: 790, w: 400, h: 84, label: 'Play again', onPress: () => this.choose('again') });
      p.add({ id: 'wander', x: 534, y: 790, w: 400, h: 84, label: 'Keep wandering', onPress: () => this.choose('wander') });
      p.background = (g) => this.draw(g, p.pxW, p.pxH);
      this.vr = p;
    }
    const p = this.vr;
    p.redraw();
    const cam = this.d.camera;
    cam.updateWorldMatrix(true, false);
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    p.mesh.position.copy(eye).addScaledVector(fwd, 1.5);
    p.mesh.position.y = eye.y - 0.05;
    p.mesh.lookAt(eye.x, p.mesh.position.y, eye.z);
    p.mesh.visible = true;
  }

  /** The VR card: the roll scrolling in a window, the buttons under it. */
  private draw(g: CanvasRenderingContext2D, W: number, H: number) {
    const c = this.c;
    roundRect(g, 6, 6, W - 12, H - 12, 34);
    g.fillStyle = 'rgba(12, 9, 7, 0.96)';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = GOLD;
    g.stroke();
    if (!c) return;
    g.save();
    g.beginPath();
    g.rect(20, 20, W - 40, 740);
    g.clip();
    const lines: [string, string, number][] = [
      [c.title, `italic 700 64px Georgia, serif`, 90],
      [c.line, '500 26px system-ui, sans-serif', 60],
    ];
    for (const s of c.sections) {
      lines.push([s.head, 'italic 700 44px Georgia, serif', 90]);
      for (const l of s.lines) lines.push([l, '500 30px system-ui, sans-serif', 44]);
    }
    const total = lines.reduce((n, l) => n + l[2], 0);
    // Rolls up from the bottom, then holds on the last line.
    const y0 = 760 - Math.min(total - 200, (this.t / ROLL_SECS) * (total + 400));
    let y = y0;
    g.textAlign = 'center';
    for (const [t, font, h] of lines) {
      y += h;
      if (y < 0 || y > 820) continue;
      g.font = font;
      g.fillStyle = font.includes('Georgia') ? GOLD_LIGHT : '#efe3c4';
      g.fillText(t, W / 2, y, W - 100);
    }
    g.restore();
  }
}

function injectStyle() {
  if (document.getElementById('evac-credits-style')) return;
  const st = document.createElement('style');
  st.id = 'evac-credits-style';
  st.textContent = `
#evac-credits { position: fixed; inset: 0; display: none; background: radial-gradient(ellipse at 50% 30%, rgba(40, 26, 14, 0.82), rgba(6, 4, 3, 0.94)); z-index: 65; color: #f3e6c4; font-family: Georgia, serif; overflow: hidden; }
#evac-credits.open { display: block; animation: objective-in 0.6s ease-out; }
#evac-credits .roll { position: absolute; left: 50%; top: 100%; transform: translateX(-50%); width: min(620px, calc(100vw - 32px)); text-align: center; animation-name: evac-roll; animation-timing-function: linear; animation-fill-mode: forwards; }
#evac-credits h1 { font-style: italic; color: #f3dc9a; font-size: clamp(30px, 6vw, 52px); margin: 0 0 10px; }
#evac-credits h2 { font-style: italic; color: #e8c878; font-size: clamp(20px, 3.6vw, 30px); margin: 46px 0 10px; }
#evac-credits p { margin: 6px 0; line-height: 1.45; font-family: system-ui, "Segoe UI", Roboto, Arial, sans-serif; font-size: 16px; }
#evac-credits .line { opacity: 0.85; font-style: italic; font-family: Georgia, serif; }
#evac-credits::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 130px; background: linear-gradient(to bottom, rgba(6, 4, 3, 0), rgba(6, 4, 3, 0.96) 55%); pointer-events: none; }
#evac-credits .row { z-index: 1; position: absolute; left: 50%; bottom: max(18px, env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; width: calc(100vw - 32px); }
#evac-credits button { font: 600 16px system-ui, sans-serif; padding: 10px 18px; border-radius: 999px; border: 1px solid #d8b25a; background: #d8b25a; color: #15100c; cursor: pointer; }
#evac-credits button.ghost { background: rgba(0, 0, 0, 0.35); color: #f3e6c4; }
@keyframes evac-roll { from { top: 100%; transform: translate(-50%, 0); } to { top: 12%; transform: translate(-50%, -60%); } }
@media (prefers-reduced-motion: reduce) { #evac-credits .roll { animation: none; top: 8%; } }
`;
  document.head.appendChild(st);
}
