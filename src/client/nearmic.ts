import * as THREE from 'three';
import { CORNER, corner } from './hudcorner';
import { OVERLAY_LAYER } from './replyhud';

/**
 * The proximity listener's only sign of life (nearlisten.ts): a small mic dot.
 * On screen, a dot by the bottom of the view (#near-mic, style.css); in VR, a
 * tiny dot in the heads-up corner, under the reply strip. Dim while someone's
 * near and it may listen, brighter while the mic is actually on for them,
 * gone otherwise. No toast, no badge, no sound.
 */
export class NearMicDot {
  private el: HTMLElement | null = null;
  private mesh: THREE.Mesh;
  private mat: THREE.MeshBasicMaterial;
  private shown: 'off' | 'near' | 'listening' = 'off';
  private t = 0;

  constructor(scene: THREE.Scene) {
    try {
      this.el = document.createElement('div');
      this.el.id = 'near-mic';
      this.el.title = 'Listening nearby (voice replies)';
      document.getElementById('hud')?.appendChild(this.el);
    } catch {
      this.el = null;
    }
    this.mat = new THREE.MeshBasicMaterial({ color: 0xf3d58a, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(0.006, 16), this.mat);
    this.mesh.name = 'near-mic';
    this.mesh.renderOrder = 10001;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.layers.set(OVERLAY_LAYER);
    this.mesh.userData.overlay = true;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(dt: number, state: 'off' | 'near' | 'listening', camera: THREE.Camera, xr: boolean) {
    this.t += dt;
    if (state !== this.shown) {
      this.shown = state;
      if (this.el) this.el.className = state === 'off' ? '' : state;
    }
    const want = state === 'off' ? 0 : state === 'near' ? 0.35 : 0.65 + 0.25 * Math.sin(this.t * 4);
    this.mat.opacity += (want - this.mat.opacity) * Math.min(1, dt * 6);
    this.mesh.visible = xr && this.mat.opacity > 0.02;
    if (!this.mesh.visible) return;
    camera.layers.enable(OVERLAY_LAYER);
    if (!corner.fresh) corner.update(0, camera);
    corner.place(this.mesh, CORNER.right, CORNER.replyUp - 9);
  }
}
