import * as THREE from 'three';
import { STAGE } from '../areas/pool';
import type { Countdown } from './countdown';

/**
 * The countdown board: an LED panel hung under the front truss of her stage,
 * over the middle of it (high enough to clear her and the band, and turned a
 * little toward the DJ booth so the booth can read it too). Dark until the
 * DJ's call; then "NIXIE VALE" over the time left, amber dots on black with a
 * violet frame (the stage's own colours, not anyone else's styling); the last
 * ten seconds a single huge number, each one pulsing in; then LIVE NOW.
 *
 * One canvas, redrawn only when what it says changes (once a second).
 */

const W = 1024;
const H = 320;
/** The panel (m). */
const PW = 2.7;
const PH = (PW * H) / W;

export class CountBoard {
  readonly mesh: THREE.Mesh;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private mat: THREE.MeshBasicMaterial;
  private frame: THREE.Mesh;
  private drawn = '';
  private pulse = 0;
  private dots: HTMLCanvasElement;
  /** What it's showing (the headless checks). */
  text = '';

  constructor(scene: THREE.Scene) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    this.ctx = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false, transparent: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), this.mat);
    this.mesh.name = 'countdown-board';
    this.mesh.raycast = () => {};
    // Under the front truss (its beam at y + 3.6), over the middle of the stage, turned a touch toward the booth.
    this.mesh.position.set(STAGE.spot.x, STAGE.y + 3.6 - 0.12 - PH / 2, STAGE.z1 - 0.1);
    this.mesh.rotation.y = 0.28;
    this.frame = new THREE.Mesh(new THREE.BoxGeometry(PW + 0.1, PH + 0.1, 0.06), new THREE.MeshStandardMaterial({ color: 0x1a1622, metalness: 0.6, roughness: 0.4 }));
    this.frame.position.set(0, 0, -0.035);
    this.frame.raycast = () => {};
    this.mesh.add(this.frame);
    // Two hangers up to the truss.
    for (const x of [-PW / 2 + 0.2, PW / 2 - 0.2]) {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 6), this.frame.material);
      h.position.set(x, PH / 2 + 0.07, -0.035);
      h.raycast = () => {};
      this.mesh.add(h);
    }
    this.mesh.visible = false;
    scene.add(this.mesh);
    // The LED dot grid: a mask laid over the text so it reads as a board, not a screen.
    this.dots = document.createElement('canvas');
    this.dots.width = 12;
    this.dots.height = 12;
    const g = this.dots.getContext('2d')!;
    g.fillStyle = 'rgba(0,0,0,0.62)';
    g.fillRect(0, 0, 12, 12);
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(6, 6, 4.4, 0, Math.PI * 2);
    g.fill();
  }

  /** `name`: hers (the board's top line). */
  update(dt: number, cd: Countdown, name: string) {
    this.mesh.visible = cd.on;
    if (!cd.on) {
      this.text = '';
      return;
    }
    const key = cd.now ? 'now' : cd.big !== null ? `big${cd.big}` : cd.label;
    if (key !== this.drawn) {
      this.drawn = key;
      this.pulse = 1;
      this.text = cd.big !== null ? String(cd.big) : cd.label;
    }
    // The numbers and LIVE NOW pulse in (brightness), redrawn only while that's settling.
    if (this.pulse > 0 || cd.now) {
      this.pulse = Math.max(0, this.pulse - dt * 2.5);
      this.draw(cd, name);
    }
  }

  private draw(cd: Countdown, name: string) {
    const g = this.ctx;
    g.fillStyle = '#050307';
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const glow = (color: string, blur: number) => {
      g.shadowColor = color;
      g.shadowBlur = blur;
      g.fillStyle = color;
    };
    const bright = 0.75 + 0.25 * this.pulse;
    const amber = `rgba(255, ${Math.round(176 + 40 * this.pulse)}, 72, ${bright})`;
    const t = performance.now() / 1000;
    if (cd.now) {
      glow('#e9c4ff', 30);
      g.font = `800 64px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText(name, W / 2, 86);
      const on = 0.65 + 0.35 * Math.abs(Math.sin(t * 3));
      glow(`rgba(255, 196, 90, ${on})`, 40);
      g.font = `900 150px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText('LIVE NOW', W / 2, 215);
    } else if (cd.big !== null) {
      glow('rgba(214, 170, 255, 0.9)', 18);
      g.font = `700 46px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText(name, W / 2, 44);
      glow(amber, 30 + 30 * this.pulse);
      g.font = `900 ${Math.round(250 + 40 * this.pulse)}px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText(String(cd.big), W / 2, 190);
    } else {
      glow('rgba(214, 170, 255, 0.95)', 22);
      g.font = `800 78px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText(name, W / 2, 84);
      glow(amber, 26);
      g.font = `800 52px "Trebuchet MS", "Segoe UI", sans-serif`;
      const time = cd.label.slice(cd.label.lastIndexOf(' ') + 1);
      g.fillText('ON STAGE IN', W / 2 - 150, 220);
      g.font = `900 132px "Trebuchet MS", "Segoe UI", sans-serif`;
      g.fillText(time, W / 2 + 230, 214);
    }
    g.shadowBlur = 0;
    // The dot grid over it all, and a violet frame line.
    g.fillStyle = g.createPattern(this.dots, 'repeat')!;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(154, 108, 255, 0.85)';
    g.lineWidth = 8;
    g.strokeRect(6, 6, W - 12, H - 12);
    this.tex.needsUpdate = true;
  }
}
