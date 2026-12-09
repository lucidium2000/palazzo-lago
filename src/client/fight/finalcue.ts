import * as THREE from 'three';
import { CUE_TIMES } from './final';

/**
 * The "Uppercut!" cue for the final uppercut's window (final.ts): a small
 * gold label with an up arrow beside the one going down, pulsing gently for
 * as long as the window's open. Only the first CUE_TIMES knockouts (counted
 * per browser): after that you know. In VR the line also goes to the info
 * strip (lower centre of your view), the label stays small and in the world.
 */
const KEY = 'nt.finalCue';

export class FinalCue {
  private spr: THREE.Sprite | null = null;
  private t = 0;
  private on = false;
  private shown: number;

  constructor(private scene: THREE.Scene) {
    let n = 0;
    try {
      n = Number(localStorage.getItem(KEY)) || 0;
    } catch {
      n = 0;
    }
    this.shown = n;
  }

  /** Still teaching it (the first couple of knockouts)? */
  get wanted() {
    return this.shown < CUE_TIMES;
  }

  /** Visible right now (tests). */
  get showing() {
    return this.on;
  }

  /** A window opened: show it (if it's still one of the first few). Returns whether it showed. */
  show(): boolean {
    if (!this.wanted) return false;
    this.shown++;
    try {
      localStorage.setItem(KEY, String(this.shown));
    } catch {
      /* private window: counted for this visit */
    }
    this.on = true;
    this.t = 0;
    const s = this.sprite();
    if (s) s.visible = true;
    return true;
  }

  hide() {
    this.on = false;
    if (this.spr) this.spr.visible = false;
  }

  /** Each frame while it's up: beside their head (`at`, world), to the right as you see it. */
  update(dt: number, at: THREE.Vector3 | null, camera: THREE.Camera) {
    if (!this.on || !this.spr) return;
    if (!at) {
      this.hide();
      return;
    }
    this.t += dt;
    const s = this.spr;
    const right = _r.set(1, 0, 0).applyQuaternion(camera.getWorldQuaternion(_q));
    s.position.copy(at).addScaledVector(right, 0.42);
    s.position.y += -0.12 + 0.04 * Math.sin(this.t * 9);
    const k = Math.min(1, this.t / 0.12);
    s.scale.set(0.46 * k, 0.17 * k, 1);
    (s.material as THREE.SpriteMaterial).opacity = 0.75 + 0.25 * Math.sin(this.t * 12);
  }

  private sprite(): THREE.Sprite | null {
    if (this.spr) return this.spr;
    let map: THREE.Texture | null = null;
    try {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 96;
      const g = c.getContext('2d');
      if (g) {
        g.clearRect(0, 0, 256, 96);
        g.fillStyle = 'rgba(14,10,8,0.62)';
        g.beginPath();
        g.roundRect?.(6, 10, 244, 76, 30);
        g.fill();
        g.font = 'italic 800 44px Georgia, serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.lineWidth = 6;
        g.strokeStyle = 'rgba(60,20,0,0.9)';
        g.strokeText('↑ Uppercut!', 128, 50);
        g.fillStyle = '#ffd66b';
        g.fillText('↑ Uppercut!', 128, 50);
        map = new THREE.CanvasTexture(c);
        (map as THREE.CanvasTexture).colorSpace = THREE.SRGBColorSpace;
      }
    } catch {
      map = null;
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: map ? 0xffffff : 0xffd66b, transparent: true, depthTest: false, depthWrite: false, fog: false }));
    s.renderOrder = 62;
    s.raycast = () => {};
    s.visible = false;
    this.scene.add(s);
    this.spr = s;
    return s;
  }

  dispose() {
    this.spr?.removeFromParent();
  }
}

const _r = new THREE.Vector3();
const _q = new THREE.Quaternion();
