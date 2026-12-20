import * as THREE from 'three';
import type { RollResult } from '../../rules/craps';

/**
 * The dice close-up ("dice cam"): when the dice come to rest, a small inset
 * shows them as they landed (a real render of the two dice on the felt, from a
 * little camera of its own), the total in big type, the faces as pip icons and
 * the stickman's call ("8 · EASY EIGHT", "7 · SEVEN OUT"), for a few seconds.
 * On a phone the dice are a few pixels across from the rail: this is how you
 * read them.
 *
 * Flat screens: a rounded card in the page (top centre, under the HUD). VR: the
 * same card on a small panel floating over the table by the dice. The dice
 * are drawn once per roll, on a tiny renderer of their own (they're at rest),
 * so the main frame and its post-processing never pay for it.
 */
export const DICECAM = {
  /** Seconds fully shown. */
  hold: 3,
  /** Seconds to fade out. */
  fade: 0.5,
  /** Rolls further than this (m, from your feet to the table) aren't shown. */
  range: 6,
} as const;

/** What the card says about a roll. */
export interface DiceCallout {
  total: number;
  /** What the dice are: "HARD 6", "EASY EIGHT", "YO!", "ACES", "NO ROLL". */
  title: string;
  /** What it does: "SEVEN OUT", "POINT MADE!", "WINNER!", "CRAPS", "POINT IS 6", or "". */
  outcome: string;
  /** One line: "8 — EASY EIGHT". */
  text: string;
}

const WORDS: Record<number, string> = { 4: 'FOUR', 5: 'FIVE', 6: 'SIX', 7: 'SEVEN', 8: 'EIGHT', 9: 'NINE', 10: 'TEN' };

/**
 * The card's call for a roll, as the stickman would say it, short. `noRoll`:
 * the dice landed cocked or off the table (nothing counts).
 */
export function diceCallout(r: Pick<RollResult, 'dice' | 'comeOut' | 'pointBefore' | 'pointAfter' | 'sevenOut' | 'pointMade'>, noRoll = false): DiceCallout {
  const [a, b] = r.dice;
  const total = a + b;
  if (noRoll) return { total, title: 'NO ROLL', outcome: 'Cocked dice: roll again', text: 'NO ROLL' };
  const hardWay = a === b && (total === 4 || total === 6 || total === 8 || total === 10);
  let title: string;
  if (total === 2) title = 'ACES';
  else if (total === 3) title = 'ACE-DEUCE';
  else if (total === 12) title = 'BOXCARS';
  else if (total === 11) title = 'YO!';
  else if (hardWay) title = `HARD ${total}`;
  else if (total === 4 || total === 6 || total === 8 || total === 10) title = `EASY ${WORDS[total]}`;
  else title = WORDS[total];
  if (r.sevenOut) title = 'SEVEN OUT';
  let outcome = '';
  if (r.sevenOut) outcome = 'Line away, pay the don\u2019ts';
  else if (r.pointMade) outcome = 'POINT MADE! Pay the line';
  else if (r.comeOut && (total === 7 || total === 11)) outcome = 'WINNER! Front line';
  else if (total === 2 || total === 3 || total === 12) outcome = r.comeOut ? 'CRAPS! Line away' : 'CRAPS';
  else if (r.comeOut && r.pointAfter) outcome = `POINT IS ${r.pointAfter}`;
  else if (r.pointBefore) outcome = `Point is ${r.pointBefore}`;
  return { total, title, outcome, text: `${total} \u2014 ${title}` };
}

/** Whether a resting die is cocked (leaning: no face straight up). */
export function cocked(q: THREE.Quaternion, tolerance = 0.8): boolean {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q.clone().invert());
  return Math.max(Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)) < tolerance;
}

/** What renders the close-up (a WebGLRenderer, or a stand-in in tests). */
export interface DiceCamRenderer {
  readonly domElement: HTMLCanvasElement;
  /** Draws `camera`'s view into `rect` (px, from the top left; whole canvas when left out). */
  render(scene: THREE.Scene, camera: THREE.Camera, rect?: Rect): void;
}

/** A part of the close-up image (px, from the top left). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The table, as the dice cam sees it (craps/table.ts). */
export interface DiceCamTable {
  readonly group: THREE.Object3D;
  /** The two dice (children of the table group, in table-local space). */
  readonly diceMeshes: readonly THREE.Mesh[];
  /** The felt (a child of the table group). */
  readonly feltMesh: THREE.Mesh;
}

/** The close-up image (px) and the card (px; the same canvas on screen and in VR). */
const IMG = { w: 480, h: 300 };
const CARD = { w: 512, h: 500, pad: 16 };
/** The VR panel's width (m). */
const PANEL_W = 0.4;

export interface DiceCamOptions {
  /** Where the flat-screen card goes (null: none, e.g. in tests). */
  doc?: Document | null;
  /** Makes the close-up's renderer (null: no render, just the total and pips). Called once, on the first roll shown. */
  makeRenderer?: (() => DiceCamRenderer | null) | null;
  /** Where the VR panel lives (the scene). */
  scene?: THREE.Object3D | null;
}

/** The inset: shown when the dice come to rest, gone a few seconds later. */
export class DiceCam {
  /** The roll on show (null: nothing). */
  current: (DiceCallout & { dice: [number, number] }) | null = null;
  /** 0..1, how visible the card is. */
  opacity = 0;
  /** Times shown (tests, the smoke check). */
  shown = 0;
  /** Where in VR the panel floats (world). */
  readonly panel: THREE.Mesh | null = null;

  private t = 0;
  private doc: Document | null;
  private makeRenderer: (() => DiceCamRenderer | null) | null;
  private renderer: DiceCamRenderer | null | undefined;
  private scene = new THREE.Scene();
  private cams = [new THREE.PerspectiveCamera(30, IMG.w / IMG.h, 0.01, 4), new THREE.PerspectiveCamera(30, IMG.w / IMG.h, 0.01, 4)];
  /** What's drawn where: one shot of both dice, or (rolled apart) one shot each, side by side. */
  private shots: { cam: THREE.PerspectiveCamera; rect: Rect }[] = [];
  private dice: THREE.Mesh[] = [];
  private felt: THREE.Mesh | null = null;
  private card: HTMLCanvasElement | null = null;
  private el: HTMLElement | null = null;
  private tex: THREE.CanvasTexture | null = null;
  private xr = false;

  constructor(o: DiceCamOptions = {}) {
    this.doc = o.doc === undefined ? (typeof document !== 'undefined' ? document : null) : o.doc;
    this.makeRenderer = o.makeRenderer === undefined ? defaultRenderer : o.makeRenderer;
    this.scene.add(new THREE.HemisphereLight(0xfff6e8, 0x20301f, 1.5));
    const key = new THREE.DirectionalLight(0xfff2dc, 2.6);
    key.position.set(0.4, 1.6, 0.9);
    this.scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
    fill.position.set(-0.8, 0.9, -0.4);
    this.scene.add(fill);
    if (this.doc) {
      const card = this.doc.createElement('canvas');
      card.width = CARD.w;
      card.height = CARD.h;
      this.card = card;
      const el = this.doc.createElement('div');
      el.id = 'dicecam';
      el.setAttribute('aria-live', 'polite');
      el.appendChild(card);
      this.doc.body.appendChild(el);
      this.el = el;
      if (o.scene) {
        this.tex = new THREE.CanvasTexture(card);
        this.tex.colorSpace = THREE.SRGBColorSpace;
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(PANEL_W, (PANEL_W * CARD.h) / CARD.w),
          new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false, depthWrite: false }),
        );
        mesh.renderOrder = 5;
        mesh.visible = false;
        mesh.raycast = () => {};
        mesh.userData.noLand = true;
        o.scene.add(mesh);
        this.panel = mesh;
      }
    }
  }

  get visible() {
    return this.opacity > 0;
  }

  /**
   * The dice came to rest: show them, if the table is within range of `feet`
   * (or you're playing it: `atTable`). `head`: your eyes (world), for the VR
   * panel. False when not shown.
   */
  show(r: Pick<RollResult, 'dice' | 'comeOut' | 'pointBefore' | 'pointAfter' | 'sevenOut' | 'pointMade'>, table: DiceCamTable | null, view: { feet: THREE.Vector3; head?: THREE.Vector3; xr?: boolean; atTable?: boolean }): boolean {
    if (table && !view.atTable) {
      const p = table.group.getWorldPosition(new THREE.Vector3());
      if (Math.hypot(p.x - view.feet.x, p.z - view.feet.z) > DICECAM.range) return false;
    }
    const noRoll = !!table && table.diceMeshes.some((d) => cocked(d.quaternion));
    this.current = { ...diceCallout(r, noRoll), dice: [r.dice[0], r.dice[1]] };
    this.t = 0;
    this.opacity = 1;
    this.shown++;
    this.xr = !!view.xr;
    let order: [number, number] = [0, 1];
    let image: CanvasImageSource | null = null;
    if (table) {
      order = this.frame(table);
      image = this.draw();
    }
    this.compose(image, order, this.shots.length > 1);
    if (this.panel && table && view.head) this.placePanel(table, view.head);
    this.apply();
    return true;
  }

  /** Hide now (leaving the table, a new roll on its way). */
  hide() {
    this.opacity = 0;
    this.current = null;
    this.apply();
  }

  update(dt: number, xr = this.xr) {
    if (xr !== this.xr) {
      this.xr = xr;
      this.apply();
    }
    if (!this.current) return;
    this.t += dt;
    const k = this.t <= DICECAM.hold ? 1 : 1 - (this.t - DICECAM.hold) / DICECAM.fade;
    if (k <= 0) {
      this.hide();
      return;
    }
    if (Math.abs(k - this.opacity) > 1e-3) {
      this.opacity = k;
      this.apply();
    }
  }

  private apply() {
    const on = this.opacity > 0;
    if (this.el) {
      this.el.style.opacity = String(on && !this.xr ? this.opacity : 0);
      this.el.classList.toggle('on', on && !this.xr);
    }
    if (this.panel) {
      this.panel.visible = on && this.xr;
      (this.panel.material as THREE.MeshBasicMaterial).opacity = this.opacity;
    }
  }

  /**
   * Copies the dice (and felt) into the close-up's scene, table-local, and
   * aims its camera at them, side by side. The dice's left-to-right order on
   * the image.
   */
  private frame(table: DiceCamTable): [number, number] {
    const src = table.diceMeshes;
    while (this.dice.length < src.length) {
      const m = new THREE.Mesh(src[this.dice.length].geometry, src[this.dice.length].material);
      this.scene.add(m);
      this.dice.push(m);
    }
    src.forEach((d, i) => {
      this.dice[i].position.copy(d.position);
      this.dice[i].quaternion.copy(d.quaternion);
      this.dice[i].scale.copy(d.scale);
    });
    if (!this.felt) {
      const f = table.feltMesh;
      this.felt = new THREE.Mesh(f.geometry, f.material);
      this.scene.add(this.felt);
    }
    const f = table.feltMesh;
    this.felt.position.copy(f.position);
    this.felt.quaternion.copy(f.quaternion);
    this.felt.scale.copy(f.scale);

    const a = src[0].position,
      b = src[1]?.position ?? a;
    const right = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
    const sep = right.length();
    if (sep < 1e-3) right.set(1, 0, 0);
    right.normalize();
    // Look from the shooter's side of the table (+z) where we can.
    const up = new THREE.Vector3(0, 1, 0);
    const fwd = new THREE.Vector3().crossVectors(up, right);
    let flipped = false;
    if (fwd.z > 0) {
      fwd.negate();
      flipped = true;
    }
    const geo = src[0].geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const size = (geo.boundingSphere!.radius * 2) / Math.SQRT2;
    const aim = (cam: THREE.PerspectiveCamera, at: THREE.Vector3, half: number, rect: Rect) => {
      cam.aspect = rect.w / rect.h;
      cam.updateProjectionMatrix();
      const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect);
      const dist = Math.max(size * 2.2, half / Math.tan(hfov / 2));
      const el = THREE.MathUtils.degToRad(58);
      cam.position.copy(at).addScaledVector(fwd, -dist * Math.cos(el)).addScaledVector(up, dist * Math.sin(el));
      cam.up.set(0, 1, 0);
      cam.lookAt(at);
      cam.updateMatrixWorld(true);
      return { cam, rect };
    };
    const left = flipped ? b : a,
      rightDie = flipped ? a : b;
    if (sep < size * 3.5 || src.length < 2) {
      // Together: one shot of both.
      this.shots = [aim(this.cams[0], a.clone().add(b).multiplyScalar(0.5), sep / 2 + size * 1.6, { x: 0, y: 0, w: IMG.w, h: IMG.h })];
    } else {
      // Rolled apart: a close-up of each, side by side (left to right as they lie).
      const w = IMG.w / 2;
      this.shots = [aim(this.cams[0], left, size * 1.5, { x: 0, y: 0, w, h: IMG.h }), aim(this.cams[1], rightDie, size * 1.5, { x: w, y: 0, w, h: IMG.h })];
    }
    return flipped ? [1, 0] : [0, 1];
  }

  /** Renders the close-up (once per roll). Null: no renderer here. */
  private draw(): CanvasImageSource | null {
    if (this.renderer === undefined) {
      try {
        this.renderer = this.makeRenderer ? this.makeRenderer() : null;
      } catch {
        this.renderer = null;
      }
    }
    if (!this.renderer) return null;
    try {
      for (const s of this.shots) this.renderer.render(this.scene, s.cam, this.shots.length > 1 ? s.rect : undefined);
      return this.renderer.domElement;
    } catch {
      return null;
    }
  }

  /** Draws the card: the close-up, then the faces as pips, the total and the call. */
  private compose(image: CanvasImageSource | null, order: [number, number], split = false) {
    const c = this.card,
      cur = this.current;
    if (!c || !cur) return;
    const g = c.getContext('2d');
    if (!g) return;
    const { w, h, pad } = CARD;
    g.clearRect(0, 0, w, h);
    roundRect(g, 2, 2, w - 4, h - 4, 30);
    g.fillStyle = 'rgba(14, 10, 8, 0.92)';
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = cur.title === 'NO ROLL' ? '#c94a3a' : '#d4a94e';
    g.stroke();
    // The close-up.
    const iw = w - pad * 2,
      ih = (iw * IMG.h) / IMG.w;
    g.save();
    roundRect(g, pad, pad, iw, ih, 20);
    g.clip();
    if (image) {
      g.drawImage(image, pad, pad, iw, ih);
      if (split) {
        g.fillStyle = 'rgba(14, 10, 8, 0.92)';
        g.fillRect(pad + iw / 2 - 3, pad, 6, ih);
      }
    } else {
      g.fillStyle = '#0b5d34';
      g.fillRect(pad, pad, iw, ih);
    }
    g.restore();
    // The faces, the total, the call.
    const y0 = pad + ih + 14;
    const s = 74;
    const faces = [cur.dice[order[0]], cur.dice[order[1]]];
    faces.forEach((n, i) => pipFace(g, pad + 6 + i * (s + 12), y0, s, n));
    const tx = pad + 6 + 2 * (s + 12) + 10;
    g.fillStyle = '#fbf3dc';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = `bold 84px Georgia, 'Times New Roman', serif`;
    g.fillText(String(cur.total), tx, y0 + s / 2 + 4);
    const nx = tx + g.measureText(String(cur.total)).width + 18;
    g.fillStyle = cur.title === 'SEVEN OUT' || cur.title === 'NO ROLL' ? '#ff8a73' : '#f3cf7a';
    fitText(g, cur.title, nx, y0 + s / 2 + 2, w - pad - nx, 46, 'bold');
    if (cur.outcome) {
      g.fillStyle = '#efe6d2';
      g.textAlign = 'center';
      fitText(g, cur.outcome, w / 2, y0 + s + 34, w - pad * 2, 34, '600', 'center');
    }
    if (this.tex) this.tex.needsUpdate = true;
  }

  /** The VR panel: over the table beyond the dice, turned to face you. */
  private placePanel(table: DiceCamTable, head: THREE.Vector3) {
    const p = this.panel!;
    const d = table.diceMeshes;
    const mid = d[0].position.clone().add(d[1]?.position ?? d[0].position).multiplyScalar(0.5);
    table.group.localToWorld(mid);
    const toMe = new THREE.Vector3(head.x - mid.x, 0, head.z - mid.z);
    if (toMe.lengthSq() < 1e-4) toMe.set(0, 0, 1);
    toMe.normalize();
    // A little beyond the dice and up, so it doesn't hide them; never above your eyes.
    p.position.copy(mid).addScaledVector(toMe, -0.12);
    p.position.y = Math.min(mid.y + 0.42, head.y - 0.12);
    // Bigger from further away (it reads the same from the rail or across the table).
    const far = Math.hypot(head.x - p.position.x, head.z - p.position.z);
    p.scale.setScalar(THREE.MathUtils.clamp(far / 1.3, 1, 2));
    p.lookAt(head);
  }
}

/** The pips of a face (1..6), on a little red die. */
export function pipFace(g: CanvasRenderingContext2D, x: number, y: number, s: number, n: number) {
  roundRect(g, x, y, s, s, s * 0.18);
  g.fillStyle = '#b4101c';
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.stroke();
  const o = s * 0.27,
    r = s * 0.09,
    cx = x + s / 2,
    cy = y + s / 2;
  g.fillStyle = '#fbfaf4';
  for (const [dx, dy] of PIPS[n] ?? []) {
    g.beginPath();
    g.arc(cx + dx * o, cy + dy * o, r, 0, Math.PI * 2);
    g.fill();
  }
}

/** Pip spots on a face (−1..1). */
export const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Text shrunk to fit `maxW`. */
function fitText(g: CanvasRenderingContext2D, t: string, x: number, y: number, maxW: number, px: number, weight: string, align: CanvasTextAlign = 'left') {
  let size = px;
  g.textAlign = align;
  for (; size > 14; size -= 2) {
    g.font = `${weight} ${size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    if (g.measureText(t).width <= maxW) break;
  }
  g.fillText(t, x, y);
}

/** A small renderer of its own (drawn once per roll; it keeps its picture for the card to copy). */
function defaultRenderer(): DiceCamRenderer | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  r.setPixelRatio(1);
  r.setSize(IMG.w, IMG.h, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.95;
  r.setClearColor(0x0b5d34);
  r.autoClear = false;
  return {
    domElement: canvas,
    render(scene, camera, rect) {
      const R = rect ?? { x: 0, y: 0, w: IMG.w, h: IMG.h };
      // (WebGL's viewport is from the bottom left.)
      const y = IMG.h - R.y - R.h;
      r.setViewport(R.x, y, R.w, R.h);
      r.setScissor(R.x, y, R.w, R.h);
      r.setScissorTest(true);
      r.clear();
      r.render(scene, camera);
      r.setScissorTest(false);
    },
  };
}
