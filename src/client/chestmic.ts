import * as THREE from 'three';
import { roundRect } from './panel';
import { canvas } from './textures';
import type { SpeakCueState } from './speakcue';

/**
 * The mic cue on the chest of whoever is hearing you right now: the small
 * "Speak now" pill (then its gold dot, pulsing while it hears you) of a
 * conversation (speakcue.ts), or, talking freely near people (nearlisten.ts),
 * a quieter dot on the person who'd answer what you say (the one in front of
 * you, nearest). It moves to whoever that is when it changes, and goes when
 * nobody's listening. In the room, a few centimetres in front of their chest,
 * facing you, in VR and on a screen alike; when they're out of view the old
 * place takes over (the strip low in your view, the pill at the bottom, the
 * corner dot).
 */
export const CHEST_MIC = {
  /** The pill (m), at arm's length; it grows with distance (at most `maxGrow`×) so it stays readable. */
  pillW: 0.2,
  pillH: 0.05,
  dot: 0.036,
  /** Grows past this distance (m). */
  growFrom: 1.3,
  maxGrow: 2.2,
  /** In front of the chest, toward you (m). */
  out: 0.2,
  /** Height on the body if there's no chest bone (share of their height). */
  chest: 0.72,
};

export type ChestMicMode = 'speak' | 'dot' | 'near' | 'listening';

export interface MicPick<P> {
  p: P;
  mode: ChestMicMode;
}

/**
 * Who's hearing you, and how the cue shows on them:
 *  - in a conversation, its partner: the "Speak now" pill, then the dot, while they wait for your
 *    spoken answer (`cue`: speakcue.ts state; nothing while they talk or with the suggestions up);
 *  - otherwise the proximity listener's answerer (`near.target`: nearest in front of you) while it may
 *    listen ('near': a dim dot) or is listening ('listening': brighter);
 *  - else nobody.
 */
export function micTarget<P>(o: { convo: P | null; cue: SpeakCueState; near: { target: P | null; indicator: 'off' | 'near' | 'listening' } }): MicPick<P> | null {
  if (o.convo) return o.cue === 'hidden' ? null : { p: o.convo, mode: o.cue === 'full' ? 'speak' : 'dot' };
  if (o.near.target && o.near.indicator !== 'off') return { p: o.near.target, mode: o.near.indicator };
  return null;
}

export interface ChestPerson {
  pos: THREE.Vector3;
  look: { height?: number };
  rig?: { bones: Record<string, THREE.Object3D | undefined> } | null;
  culled?: boolean;
}

function micGlyph(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  g.save();
  g.fillStyle = g.strokeStyle = color;
  g.lineWidth = s * 0.13;
  g.lineCap = 'round';
  // The capsule.
  const w = s * 0.36,
    h = s * 0.56;
  g.beginPath();
  g.moveTo(cx - w / 2, cy - h / 2 + w / 2);
  g.arc(cx, cy - h / 2 + w / 2, w / 2, Math.PI, 0);
  g.lineTo(cx + w / 2, cy + h / 2 - w / 2 - s * 0.12);
  g.arc(cx, cy + h / 2 - w / 2 - s * 0.12, w / 2, 0, Math.PI);
  g.closePath();
  g.fill();
  // The cradle and the stand.
  g.beginPath();
  g.arc(cx, cy + s * 0.02, s * 0.3, 0.1 * Math.PI, 0.9 * Math.PI);
  g.moveTo(cx, cy + s * 0.32);
  g.lineTo(cx, cy + s * 0.44);
  g.moveTo(cx - s * 0.16, cy + s * 0.45);
  g.lineTo(cx + s * 0.16, cy + s * 0.45);
  g.stroke();
  g.restore();
}

let pillTex: THREE.Texture | null | undefined;
let dotTex: THREE.Texture | null | undefined;

function pillTexture(): THREE.Texture | null {
  if (pillTex !== undefined) return pillTex;
  try {
    const [c, g] = canvas(400, 100);
    g.fillStyle = 'rgba(10,10,14,0.78)';
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = 3;
    roundRect(g, 4, 4, 392, 92, 46);
    g.fill();
    g.stroke();
    micGlyph(g, 58, 50, 62, '#f3d58a');
    g.fillStyle = '#f5f5f7';
    g.font = '600 50px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.textBaseline = 'middle';
    g.fillText('Speak now', 102, 52);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    pillTex = t;
  } catch {
    pillTex = null;
  }
  return pillTex;
}

function dotTexture(): THREE.Texture | null {
  if (dotTex !== undefined) return dotTex;
  try {
    const [c, g] = canvas(128, 128);
    g.beginPath();
    g.arc(64, 64, 58, 0, Math.PI * 2);
    g.fillStyle = '#f3d58a';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(10,10,14,0.7)';
    g.stroke();
    micGlyph(g, 64, 62, 84, '#1a140c');
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    dotTex = t;
  } catch {
    dotTex = null;
  }
  return dotTex;
}

const _c = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _ndc = new THREE.Vector3();

/** Where on someone the cue sits: their chest (the bone if there is one), out toward you. */
export function chestPoint(p: ChestPerson, cam: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const b = p.rig?.bones;
  const chest = b?.['Chest'] ?? b?.['Spine1'] ?? b?.['Spine2'];
  if (chest) chest.getWorldPosition(out);
  else out.set(p.pos.x, p.pos.y + (p.look.height ?? 1.75) * CHEST_MIC.chest, p.pos.z);
  const dx = cam.x - out.x,
    dz = cam.z - out.z;
  const l = Math.hypot(dx, dz);
  if (l > 1e-3) out.x += (dx / l) * Math.min(CHEST_MIC.out, l * 0.5);
  if (l > 1e-3) out.z += (dz / l) * Math.min(CHEST_MIC.out, l * 0.5);
  return out;
}

export class ChestMic<P extends ChestPerson> {
  readonly pill: THREE.Sprite;
  readonly dot: THREE.Sprite;
  /** Who it's on now, and how (tests, debugging). */
  on: P | null = null;
  mode: ChestMicMode | null = null;
  /** It's on them and they're in your view (the HUD's own cue stands down). */
  visible = false;
  /** Times it moved to someone else (tests, debugging). */
  moves = 0;
  private t = 0;
  private fade = 0;

  constructor(scene: THREE.Object3D) {
    const mk = (map: THREE.Texture | null, name: string) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: map ? 0xffffff : 0xf3d58a, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
      s.name = name;
      s.renderOrder = 9001;
      s.frustumCulled = false;
      s.raycast = () => {};
      s.visible = false;
      scene.add(s);
      return s;
    };
    this.pill = mk(pillTexture(), 'chest-mic-pill');
    this.dot = mk(dotTexture(), 'chest-mic-dot');
  }

  /**
   * One frame: `pick` from micTarget (null: nobody's listening), `hearing`: the recognizer hears you.
   * Returns whether it shows on them in view.
   */
  update(dt: number, pick: MicPick<P> | null, hearing: boolean, camera: THREE.Camera): boolean {
    this.t += dt;
    const p = pick && !pick.p.culled ? pick.p : null;
    if (p !== this.on) {
      if (p && this.on) this.moves++;
      this.on = p;
      // On someone new: it fades in there (never slides across the room).
      this.fade = 0;
    }
    this.mode = p ? pick!.mode : null;
    if (!p) {
      this.pill.visible = this.dot.visible = false;
      this.visible = false;
      return false;
    }
    camera.getWorldPosition(_cam);
    chestPoint(p, _cam, _c);
    // In view? (Out of view the HUD's own cue shows instead.)
    _ndc.copy(_c).project(camera);
    const inView = _ndc.z < 1 && _ndc.z > -1 && Math.abs(_ndc.x) < 0.95 && Math.abs(_ndc.y) < 0.95;
    this.visible = inView;
    this.fade = Math.min(1, this.fade + dt * 6);
    const dist = _c.distanceTo(_cam);
    const grow = Math.min(CHEST_MIC.maxGrow, Math.max(1, dist / CHEST_MIC.growFrom));
    const speak = this.mode === 'speak';
    this.pill.visible = speak && inView;
    this.dot.visible = !speak && inView;
    const s = speak ? this.pill : this.dot;
    s.position.copy(_c);
    let a = 1;
    let k = 1;
    if (speak) s.scale.set(CHEST_MIC.pillW * grow, CHEST_MIC.pillH * grow, 1);
    else {
      // The dot: dim while it may listen, brighter while it listens, pulsing while it hears you.
      a = this.mode === 'near' ? 0.5 : hearing ? 1 : 0.8;
      k = hearing ? 1 + 0.15 * Math.sin(this.t * 12) : 1;
      s.scale.setScalar(CHEST_MIC.dot * grow * k);
    }
    (s.material as THREE.SpriteMaterial).opacity = a * this.fade;
    return inView;
  }
}
