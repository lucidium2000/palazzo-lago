import * as THREE from 'three';
import { drawGoalsCard } from './goalscard';
import type { GoalsView } from './goals';

/**
 * VR with a game controller paired to the headset (gamepad.ts): a small dot
 * in the middle of your view shows what A presses (it brightens over
 * something you can use), and Y holds your goals up in front of you (the
 * same card your watch shows, for when your hands are on the pad).
 */
export class GazeDot {
  readonly mesh: THREE.Mesh;
  private mat: THREE.MeshBasicMaterial;

  constructor(camera: THREE.Camera) {
    this.mat = new THREE.MeshBasicMaterial({ color: 0xfff1c7, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.RingGeometry(0.0035, 0.006, 20), this.mat);
    this.mesh.position.set(0, 0, -0.75);
    this.mesh.renderOrder = 2001;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    this.mesh.userData.noLand = true;
    camera.add(this.mesh);
  }

  /** Shown (the pad is in use), and on something you can press. */
  set(on: boolean, hot: boolean) {
    this.mesh.visible = on;
    if (!on) return;
    this.mat.opacity = hot ? 0.95 : 0.5;
    this.mat.color.setHex(hot ? 0xffd77a : 0xfff1c7);
    this.mesh.scale.setScalar(hot ? 1.5 : 1);
  }
}

const W = 0.42,
  PX_W = 640,
  PX_H = 480;

export class PadGoalsCard {
  readonly mesh: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null;
  private tex: THREE.CanvasTexture;
  private sig = '';
  open = false;

  constructor(
    private scene: THREE.Object3D,
    private goals: () => GoalsView | null,
  ) {
    this.canvas.width = PX_W;
    this.canvas.height = PX_H;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, (W * PX_H) / PX_W), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false, depthTest: false }));
    this.mesh.renderOrder = 1990;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    this.mesh.userData.noLand = true;
    this.mesh.name = 'pad-goals';
  }

  /** Opens it in front of you (a little below eye level, facing you), or closes it. */
  toggle(camera: THREE.Camera, open = !this.open) {
    this.open = open;
    if (!open) {
      this.mesh.visible = false;
      this.mesh.removeFromParent();
      return;
    }
    const p = camera.getWorldPosition(new THREE.Vector3());
    const f = camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
    f.normalize();
    this.mesh.position.copy(p).addScaledVector(f, 0.7).add(new THREE.Vector3(0, -0.1, 0));
    this.mesh.lookAt(p);
    this.scene.add(this.mesh);
    this.sig = '';
    this.mesh.visible = this.draw();
  }

  private redrawIn = 0;

  /** Keeps the card up to date while it's open (twice a second). */
  update(dt: number) {
    if (!this.open || (this.redrawIn -= dt) > 0) return;
    this.redrawIn = 0.5;
    this.mesh.visible = this.draw();
  }

  private draw(): boolean {
    const v = this.goals();
    if (!v || !this.ctx) return false;
    const sig = JSON.stringify(v);
    if (sig !== this.sig) {
      this.sig = sig;
      this.ctx.clearRect(0, 0, PX_W, PX_H);
      drawGoalsCard(this.ctx, v, PX_W, PX_H);
      this.tex.needsUpdate = true;
    }
    return true;
  }
}
