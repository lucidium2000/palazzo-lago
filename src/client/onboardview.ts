import * as THREE from 'three';
import { HINTS, noteMessage, noteText, Onboarding, type HintId, type Mode, type OnboardInput, type OnboardState } from './onboard';

/**
 * Shows the left-hand onboarding (onboard.ts has the when and the why).
 *
 * VR: the note goes once into the info strip up high (hud.notes: two lines,
 * as long as it takes to read), the watch's ring pulses with a buzz, and a
 * soft gold glow sits on what each line is about (around the watch on your
 * left wrist, over your left palm) while it's up, gone the moment you've done
 * it. World-space on your own hand: never in front of your eyes.
 *
 * A screen: a small card just under the objective line (top left), a row per
 * thing with its icon, each row ticked and faded as you do it.
 */

export interface OnboardViewDeps {
  scene: THREE.Scene;
  mode(): Mode;
  /** The VR info strip (hud.vrInfo). */
  vrInfo(text: string): void;
  /** The watch: where it is (null: not worn / not in VR), and its pulse. */
  watchAt(out: THREE.Vector3): boolean;
  pulseWatch(): void;
  /** Your left palm (VR), world; false: no left hand. */
  palmAt(out: THREE.Vector3): boolean;
}

export class OnboardView {
  readonly logic = new Onboarding();
  private glows: Record<HintId, THREE.Sprite>;
  private card: HTMLDivElement | null = null;
  private shownNote: string | null = null;
  private sig = '';
  private t = 0;
  private tmp = new THREE.Vector3();
  /** The last state (tests, the console). */
  state: OnboardState = { note: null, glow: { goals: 0, money: 0 } };

  constructor(private d: OnboardViewDeps) {
    const tex = glowTexture();
    const make = (scale: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      s.scale.setScalar(scale);
      s.renderOrder = 1002;
      s.visible = false;
      s.raycast = () => {};
      s.userData.noLand = true;
      d.scene.add(s);
      return s;
    };
    this.glows = { goals: make(0.11), money: make(0.16) };
    this.glows.goals.name = 'onboard-watch-glow';
    this.glows.money.name = 'onboard-palm-glow';
  }

  update(dt: number, i: OnboardInput) {
    this.t += dt;
    const s = (this.state = this.logic.update(dt, i));
    const mode = this.d.mode();
    const n = s.note;
    // A new note: VR says it once in the strip and pulses the watch; a screen draws its card.
    const key = n ? n.why + ':' + n.lines.map((l) => l.id).join(',') : '';
    if (n && key !== this.shownNote) {
      this.shownNote = key;
      if (mode === 'vr') {
        this.d.vrInfo(noteMessage(n, mode));
        if (n.lines.some((l) => l.id === 'goals')) this.d.pulseWatch();
      }
    }
    if (!n) this.shownNote = null;
    this.drawCard(mode === 'vr' ? null : s, mode);
    // The glows (VR): soft, breathing, on the wrist and the palm.
    for (const id of HINTS) {
      const g = this.glows[id];
      const k = mode === 'vr' ? s.glow[id] : 0;
      const at = k > 0.01 && (id === 'goals' ? this.d.watchAt(this.tmp) : this.d.palmAt(this.tmp));
      g.visible = !!at;
      if (!at) continue;
      g.position.copy(this.tmp);
      const breathe = 0.65 + 0.35 * Math.sin(this.t * 3.2 + (id === 'money' ? 1.4 : 0));
      (g.material as THREE.SpriteMaterial).opacity = k * breathe * 0.9;
    }
  }

  private drawCard(s: OnboardState | null, mode: Mode) {
    if (typeof document === 'undefined' || !document.body) return;
    const n = s?.note ?? null;
    if (!n) {
      if (this.card) this.card.classList.remove('on');
      this.sig = '';
      return;
    }
    if (!this.card) {
      injectStyle();
      this.card = document.createElement('div');
      this.card.id = 'onboard';
      this.card.setAttribute('role', 'status');
      (document.getElementById('hud') ?? document.body).appendChild(this.card);
    }
    const sig = mode + n.why + n.lines.map((l) => l.id + (l.done ? 1 : 0)).join();
    if (sig !== this.sig) {
      this.sig = sig;
      this.card.innerHTML = n.lines.map((l) => `<div class="row${l.done ? ' done' : ''}"><i class="${l.id}"></i><span>${noteText(l.id, mode, n.why)}</span>${l.done ? '<b>✓</b>' : ''}</div>`).join('');
    }
    this.card.style.opacity = String(n.alpha);
    this.card.classList.add('on');
  }
}

function glowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,230,160,0.0)');
  grd.addColorStop(0.45, 'rgba(255,214,120,0.85)');
  grd.addColorStop(0.62, 'rgba(255,190,90,0.35)');
  grd.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function injectStyle() {
  if (document.getElementById('onboard-style')) return;
  const st = document.createElement('style');
  st.id = 'onboard-style';
  st.textContent = `
#onboard { position: absolute; left: max(16px, env(safe-area-inset-left, 0px)); top: 148px; width: min(330px, calc(100vw - 32px)); box-sizing: border-box; padding: 8px 12px; border-radius: 12px; background: rgba(14, 10, 8, 0.88); border: 1.5px solid #d8b25a; color: #f3e6c4; font-size: 14px; line-height: 1.3; pointer-events: none; display: none; transition: opacity 0.3s; z-index: 4; }
#onboard.on { display: block; }
#onboard .row { display: flex; align-items: center; gap: 10px; padding: 4px 0; transition: opacity 0.4s; }
#onboard .row.done { opacity: 0.55; }
#onboard .row.done span { text-decoration: line-through; }
#onboard .row b { color: #8fe39a; margin-left: auto; }
@media (max-width: 640px) { #onboard { top: 128px; font-size: 13px; } }
#onboard i { flex: 0 0 22px; height: 22px; border-radius: 50%; border: 2px solid #d8b25a; box-sizing: border-box; position: relative; }
#onboard i.goals::after { content: ''; position: absolute; left: 8px; top: 3px; width: 2px; height: 7px; background: #f3dc9a; box-shadow: 3px 5px 0 -0px #f3dc9a; }
#onboard i.money { border-radius: 6px; }
#onboard i.money::after { content: '$'; position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #f3dc9a; }
`;
  document.head.appendChild(st);
}
