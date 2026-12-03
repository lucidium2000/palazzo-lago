import * as THREE from 'three';
import { roundRect } from './panel';
import { canvas } from './textures';
import type { SpeakCueState } from './speakcue';
import { headStack, stackBase, stackLayout, viewAxes, type HeadStack, type Slot } from './abovehead';

/**
 * The listening cue over whoever is hearing you right now: an ear with sound
 * waves floating above their head. In a conversation (speakcue.ts) it first
 * shows as an "ear + Speak now" pill, then shrinks to the ear badge; talking
 * freely near people (nearlisten.ts) it's on the person who'd answer what you
 * say (the one in front of you, nearest). Dim while they may listen, bright
 * while they listen, and the waves ripple out while they hear you. It moves to
 * whoever that is when it changes, and goes when nobody's listening. In the
 * room, a little above the head, facing you, in VR and on a screen alike; when
 * they're out of view the old place takes over (the strip low in your view,
 * the pill at the bottom, the corner dot). (The file keeps its old name.)
 */
export const CHEST_MIC = {
  /** The pill (m), at arm's length; it grows with distance (at most `maxGrow`x) so it stays readable. */
  pillW: 0.24,
  pillH: 0.06,
  /** The ear badge (m). */
  dot: 0.085,
  /** Grows past this distance (m). */
  growFrom: 1.3,
  maxGrow: 2.2,
  /** (Where: just over their hair, under their words, beside a mood mark: abovehead.ts.) */
  /** A slow bob (m). */
  bob: 0.012,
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
  seated?: boolean;
  rig?: { bones: Record<string, THREE.Object3D | undefined> } | null;
  culled?: boolean;
}

/** An ear (side view, facing right) with `waves` sound arcs coming in from the right. */
function earGlyph(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string, waves: number) {
  g.save();
  g.strokeStyle = color;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = s * 0.11;
  const ex = cx - s * 0.14;
  // The outer rim: a big C open to the lower left, ending in the lobe.
  g.beginPath();
  g.moveTo(ex - s * 0.22, cy - s * 0.05);
  g.bezierCurveTo(ex - s * 0.26, cy - s * 0.46, ex + s * 0.28, cy - s * 0.5, ex + s * 0.26, cy - s * 0.08);
  g.bezierCurveTo(ex + s * 0.25, cy + s * 0.12, ex + s * 0.06, cy + s * 0.14, ex + s * 0.05, cy + s * 0.3);
  g.bezierCurveTo(ex + s * 0.04, cy + s * 0.44, ex - s * 0.16, cy + s * 0.46, ex - s * 0.2, cy + s * 0.34);
  g.stroke();
  // The inner fold.
  g.lineWidth = s * 0.085;
  g.beginPath();
  g.moveTo(ex - s * 0.08, cy - s * 0.02);
  g.bezierCurveTo(ex - s * 0.1, cy - s * 0.24, ex + s * 0.14, cy - s * 0.26, ex + s * 0.12, cy - s * 0.06);
  g.stroke();
  // The waves.
  g.lineWidth = s * 0.075;
  for (let i = 0; i < waves; i++) {
    const r = s * (0.2 + i * 0.15);
    g.globalAlpha = 1 - i * 0.25;
    g.beginPath();
    g.arc(cx + s * 0.62, cy - s * 0.04, r, Math.PI * 0.72, Math.PI * 1.28);
    g.stroke();
  }
  g.restore();
}

let pillTex: THREE.Texture | null | undefined;
/** The ear badge, with 0..3 waves (the frames of the ripple). */
const badgeTex: (THREE.Texture | null | undefined)[] = [];

function pillTexture(): THREE.Texture | null {
  if (pillTex !== undefined) return pillTex;
  try {
    const [c, g] = canvas(440, 110);
    g.fillStyle = 'rgba(10,10,14,0.82)';
    g.strokeStyle = 'rgba(243,213,138,0.75)';
    g.lineWidth = 4;
    roundRect(g, 4, 4, 432, 102, 51);
    g.fill();
    g.stroke();
    earGlyph(g, 62, 56, 76, '#f3d58a', 2);
    g.fillStyle = '#f5f5f7';
    g.font = '650 52px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.textBaseline = 'middle';
    g.fillText('Speak now', 130, 57);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    pillTex = t;
  } catch {
    pillTex = null;
  }
  return pillTex;
}

function badgeTexture(waves: number): THREE.Texture | null {
  if (badgeTex[waves] !== undefined) return badgeTex[waves]!;
  try {
    const [c, g] = canvas(160, 160);
    g.beginPath();
    g.arc(80, 80, 74, 0, Math.PI * 2);
    g.fillStyle = 'rgba(10,10,14,0.82)';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = '#f3d58a';
    g.stroke();
    earGlyph(g, 74, 82, 92, '#f3d58a', waves);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    badgeTex[waves] = t;
  } catch {
    badgeTex[waves] = null;
  }
  return badgeTex[waves]!;
}

const _c = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();

/** Where the ear badge's centre sits, seen level from `cam`: just over their hair (the bone if there is one), a touch toward you. */
export function chestPoint(p: ChestPerson, cam: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  stackBase(p, cam, out);
  out.y += (CHEST_MIC.dot + 2 * CHEST_MIC.bob) / 2;
  return out;
}

/** The same point (kept for callers that name it for the head). */
export const headPoint = chestPoint;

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

  constructor(
    scene: THREE.Object3D,
    private stack: HeadStack = headStack,
  ) {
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
    this.dot = mk(badgeTexture(2), 'chest-mic-dot');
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
      this.stack.setEar(null);
      return false;
    }
    camera.getWorldPosition(_cam);
    viewAxes(camera, _r, _u);
    // Just over their hair as you see it (abovehead.ts), its size on your view (with room for the bob and the pulse).
    stackBase(p, _cam, _c);
    const dist = _c.distanceTo(_cam);
    const grow = Math.min(CHEST_MIC.maxGrow, Math.max(1, dist / CHEST_MIC.growFrom));
    const speak = this.mode === 'speak';
    const slot: Slot = speak ? { w: CHEST_MIC.pillW * grow, h: CHEST_MIC.pillH * grow + 2 * CHEST_MIC.bob } : { w: CHEST_MIC.dot * grow * 1.08, h: CHEST_MIC.dot * grow * 1.08 + 2 * CHEST_MIC.bob };
    const lay = stackLayout({ ear: slot, mark: this.stack.row(p).mark });
    _c.addScaledVector(_u, lay.ear!.y);
    // In view? (Out of view the HUD's own cue shows instead.)
    _ndc.copy(_c).project(camera);
    const inView = _ndc.z < 1 && _ndc.z > -1 && Math.abs(_ndc.x) < 0.95 && Math.abs(_ndc.y) < 0.95;
    this.visible = inView;
    // Their words go above it (dialogue.ts).
    this.stack.setEar(inView ? p : null, slot);
    this.fade = Math.min(1, this.fade + dt * 6);
    this.pill.visible = speak && inView;
    this.dot.visible = !speak && inView;
    const s = speak ? this.pill : this.dot;
    s.position.copy(_c).addScaledVector(_u, CHEST_MIC.bob * Math.sin(this.t * 2.4));
    let a = 1;
    let k = 1;
    if (speak) s.scale.set(CHEST_MIC.pillW * grow, CHEST_MIC.pillH * grow, 1);
    else {
      // The ear: dim while it may listen, bright while it listens; while it hears you the waves ripple out.
      a = this.mode === 'near' ? 0.55 : 1;
      k = hearing ? 1 + 0.08 * Math.sin(this.t * 10) : 1;
      const waves = this.mode === 'near' ? 1 : hearing ? 1 + (Math.floor(this.t * 6) % 3) : 2;
      const map = badgeTexture(waves);
      const m = s.material as THREE.SpriteMaterial;
      if (map && m.map !== map) {
        m.map = map;
        m.needsUpdate = true;
      }
      s.scale.setScalar(CHEST_MIC.dot * grow * k);
    }
    (s.material as THREE.SpriteMaterial).opacity = a * this.fade;
    return inView;
  }
}
