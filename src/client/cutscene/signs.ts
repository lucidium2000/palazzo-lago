import * as THREE from 'three';
import { CANOPY } from '../areas/entranceplan';
import { SIGNS } from './script';

/**
 * The last night, out front (the opening's sight gags, and they stay up for
 * the night): a classic roadside marquee on the Strip's sidewalk, its reader
 * board ("THANK YOU FOR 31 YEARS · CHECKOUT AT DAWN (MANDATORY)") over a red
 * LED countdown to the implosion that really ticks, and demolition banners
 * hanging off the porte-cochère's canopy ("IMPLOSION AT FIRST LIGHT"). A
 * handful of draws, one small canvas redrawn once a second; no lights.
 */

/** The marquee's place on the near sidewalk (x is set by the opening: where the limo will be when Mikey spots it). */
export const MARQUEE = { z: 23.3, width: 3.4, height: 8.6, x: 405, minX: 384, maxX: 446 } as const;

/** h:mm:ss, never negative. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  return g ? [c, g] : null;
}

export class Signs {
  readonly group = new THREE.Group();
  readonly marquee = new THREE.Group();
  private face: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture } | null = null;
  private shown = '';
  /** When the countdown reaches zero (performance.now() s). */
  private zeroAt = 0;

  constructor() {
    this.group.name = 'lastnight-signs';
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 0.9, roughness: 0.3, emissive: 0x3a2a10, emissiveIntensity: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x121014, roughness: 0.6 });
    // --- The marquee: two gold posts, a dark cabinet, its lit face on both sides (east and west). ---
    const m = this.marquee;
    const W = MARQUEE.width,
      H = MARQUEE.height;
    for (const s of [-1, 1]) m.add(mesh(new THREE.BoxGeometry(0.3, 3.0, 0.3).translate(0, 1.5, (s * W) / 2 - s * 0.35), gold));
    m.add(mesh(new THREE.BoxGeometry(0.5, H - 2.9, W + 0.2).translate(0, 2.9 + (H - 2.9) / 2, 0), dark));
    m.add(mesh(new THREE.BoxGeometry(0.6, 0.12, W + 0.3).translate(0, H + 0.06, 0), gold));
    const c = canvas(256, 512);
    if (c) {
      const tex = new THREE.CanvasTexture(c[0]);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.face = { g: c[1], tex };
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      for (const s of [1, -1]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(W, H - 3.1), mat);
        p.position.set(s * 0.26, 2.9 + (H - 2.9) / 2, 0);
        p.rotation.y = (s * Math.PI) / 2;
        m.add(p);
      }
      this.draw(8 * 3600 - 1);
    }
    m.position.set(MARQUEE.x, 0, MARQUEE.z);
    this.group.add(m);
    // --- The canopy's banners: two on its front edge toward the Strip, one on its east end toward the drive in. ---
    const banners: [number, number, number, number][] = [
      [CANOPY.x0 + 14, CANOPY.z1 + 0.12, 0, 0],
      [CANOPY.x1 - 18, CANOPY.z1 + 0.12, 0, 1],
      [CANOPY.x1 + 0.12, 13.6, Math.PI / 2, 0],
    ];
    const mats = [0, 1].map((k) => {
      const bc = canvas(128, 320);
      if (!bc) return new THREE.MeshBasicMaterial({ color: 0xf2efe8 });
      drawBanner(bc[1], k);
      const t = new THREE.CanvasTexture(bc[0]);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.45, side: THREE.DoubleSide });
    });
    for (const [x, z, ry, k] of banners) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 4.2), mats[k]);
      b.position.set(x, CANOPY.h - 0.15 - 2.1, z);
      b.rotation.y = ry;
      this.group.add(b);
      this.group.add(mesh(new THREE.BoxGeometry(1.9, 0.06, 0.06).translate(x, CANOPY.h - 0.12, z).rotateY(0), gold));
    }
    this.group.traverse((o) => {
      o.raycast = () => {};
      o.userData.noLand = true;
    });
    this.zeroAt = now() + 8 * 3600 - 1;
  }

  /** Put the marquee where the opening wants it (x along the near sidewalk). */
  placeMarquee(x: number) {
    this.marquee.position.x = Math.min(MARQUEE.maxX, Math.max(MARQUEE.minX, x));
  }

  /** The countdown restarts from h hours (the opening starts it). */
  startCountdown(seconds: number) {
    this.zeroAt = now() + seconds;
    this.shown = '';
  }

  /** The countdown's text now. */
  get countdown(): string {
    return clock(this.zeroAt - now());
  }

  /** Once a frame: the countdown's digits, redrawn when they change (once a second). */
  update() {
    const t = this.countdown;
    if (t === this.shown || !this.face) return;
    this.draw(this.zeroAt - now());
  }

  private draw(left: number) {
    const f = this.face;
    if (!f) return;
    const g = f.g;
    const W = 256,
      H = 512;
    this.shown = clock(left);
    g.fillStyle = '#0b0a0d';
    g.fillRect(0, 0, W, H);
    // The header: the name in gold, framed with bulbs.
    g.fillStyle = '#1a1208';
    g.fillRect(8, 8, W - 16, 130);
    g.strokeStyle = '#d8b25a';
    g.lineWidth = 4;
    g.strokeRect(10, 10, W - 20, 126);
    for (let x = 20; x < W - 10; x += 18) {
      dot(g, x, 18, '#ffe7a0');
      dot(g, x, 128, '#ffe7a0');
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffd27a';
    g.font = 'italic 700 44px Georgia, serif';
    g.fillText('PALAZZO', W / 2, 54);
    g.fillText('LAGO', W / 2, 100);
    // The reader board: black letters on a warm white field.
    g.fillStyle = '#f4ecd8';
    g.fillRect(14, 156, W - 28, 196);
    g.fillStyle = '#141014';
    g.font = '800 23px Helvetica, Arial, sans-serif';
    fitLines(g, ['LAST NIGHT EVER', ...SIGNS.marquee], W / 2, 186, W - 40, 62);
    // The countdown: red LED digits.
    g.fillStyle = '#1a0506';
    g.fillRect(14, 368, W - 28, 128);
    g.fillStyle = '#ff6a4a';
    g.font = '700 22px Helvetica, Arial, sans-serif';
    g.fillText(SIGNS.countdown, W / 2, 396);
    g.shadowColor = '#ff2a1a';
    g.shadowBlur = 14;
    g.fillStyle = '#ff3a26';
    g.font = '700 50px "Courier New", monospace';
    g.fillText(this.shown, W / 2, 452);
    g.shadowBlur = 0;
    f.tex.needsUpdate = true;
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

function mesh(g: THREE.BufferGeometry, m: THREE.Material) {
  return new THREE.Mesh(g, m);
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, c: string) {
  g.fillStyle = c;
  g.beginPath();
  g.arc(x, y, 4, 0, Math.PI * 2);
  g.fill();
}

function fitLines(g: CanvasRenderingContext2D, lines: readonly string[], x: number, y0: number, w: number, step: number) {
  lines.forEach((l, i) => {
    let size = 23;
    while (size > 12 && g.measureText(l).width > w) g.font = `800 ${--size}px Helvetica, Arial, sans-serif`;
    g.fillText(l, x, y0 + i * step, w);
    g.font = '800 23px Helvetica, Arial, sans-serif';
  });
}

/** A demolition banner: white with red, or the thank-you in black and gold. */
function drawBanner(g: CanvasRenderingContext2D, k: number) {
  const W = 128,
    H = 320;
  g.fillStyle = k === 0 ? '#f3efe6' : '#141014';
  g.fillRect(0, 0, W, H);
  g.fillStyle = k === 0 ? '#c8141c' : '#d8b25a';
  g.fillRect(0, 0, W, 14);
  g.fillRect(0, H - 14, W, 14);
  // Hazard stripes along the top.
  if (k === 0) for (let x = -20; x < W; x += 20) {
    g.fillStyle = '#1a1a1a';
    g.beginPath();
    g.moveTo(x, 14);
    g.lineTo(x + 10, 14);
    g.lineTo(x + 20, 30);
    g.lineTo(x + 10, 30);
    g.fill();
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (k === 0) {
    g.fillStyle = '#c8141c';
    g.font = '900 22px Helvetica, Arial, sans-serif';
    g.fillText(SIGNS.banner[0], W / 2, 92, W - 12);
    g.fillStyle = '#1a1a1a';
    g.font = '800 16px Helvetica, Arial, sans-serif';
    g.fillText('AT', W / 2, 138);
    g.fillStyle = '#c8141c';
    g.font = '900 22px Helvetica, Arial, sans-serif';
    g.fillText('FIRST', W / 2, 180);
    g.fillText('LIGHT', W / 2, 212);
    g.fillStyle = '#1a1a1a';
    g.font = '700 11px Helvetica, Arial, sans-serif';
    g.fillText('STAY BEHIND THE LINE', W / 2, 286);
  } else {
    g.fillStyle = '#ffd27a';
    g.font = 'italic 700 20px Georgia, serif';
    g.fillText('THANK YOU,', W / 2, 96);
    g.fillText('LAS VEGAS', W / 2, 126);
    g.font = '700 42px Georgia, serif';
    g.fillText('31', W / 2, 190);
    g.font = '700 16px Georgia, serif';
    g.fillText('YEARS', W / 2, 226);
    g.font = 'italic 14px Georgia, serif';
    g.fillText('one last night', W / 2, 282);
  }
}
