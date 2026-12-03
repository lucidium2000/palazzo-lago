import * as THREE from 'three';
import { moodBand, type MoodBand } from './mood';
import { canvas } from './textures';
import { ABOVE, crownY, headStack, stackBase, stackLayout, viewAxes, type HeadStack } from './abovehead';

/**
 * "Show mood changes" (a comfort setting, on by default): when someone near
 * you changes how they feel about you (mood.ts), a tiny face over their head
 * for a moment: a smile (happy), a straight mouth (neutral) or a frown with
 * brows down (unhappy), with a small arrow for which way it went. About 13 cm
 * across (readable in a headset at a few metres, small on a screen), up for
 * `MARK.show` seconds, fading out. Drawn on a canvas (no emoji font needed:
 * every headset and browser shows the same face).
 */
export const MARK = {
  /** On screen this long (s), the last `fade` of it fading out; `in` to fade in. */
  show: 1.5,
  fade: 0.45,
  in: 0.12,
  /** Across (m). */
  size: 0.13,
  /** How far it rises as it goes (m). (Where: just over their hair, beside the listening ear, under their words: abovehead.ts.) */
  rise: 0.04,
  /** Only for people this close to you (m). */
  range: 8,
  /** At most this many at once (the oldest goes). */
  max: 4,
};

export type MarkDir = 'up' | 'down';

/** What a change from `from` to `to` shows: the face of the band it's now in, and which way it went (null: no change). */
export function markOf(from: number, to: number): { band: MoodBand; dir: MarkDir } | null {
  if (to === from) return null;
  return { band: moodBand(to), dir: to > from ? 'up' : 'down' };
}

/** How opaque a mark is `t` seconds after it appeared (0 once it's over). */
export function markAlpha(t: number): number {
  if (t < 0 || t >= MARK.show) return 0;
  if (t < MARK.in) return t / MARK.in;
  const left = MARK.show - t;
  return left < MARK.fade ? left / MARK.fade : 1;
}

export interface MarkPerson {
  pos: THREE.Vector3;
  look: { height?: number };
  seated?: boolean;
  rig?: { bones: Record<string, THREE.Object3D | undefined> } | null;
  culled?: boolean;
}

interface Live<P> {
  p: P;
  t: number;
  sprite: THREE.Sprite;
}

const tex = new Map<string, THREE.Texture | null>();

function faceTexture(band: MoodBand, dir: MarkDir): THREE.Texture | null {
  const key = band + dir;
  if (tex.has(key)) return tex.get(key)!;
  let t: THREE.Texture | null = null;
  try {
    const [c, g] = canvas(128, 128);
    const col = band === 'happy' ? '#ffd34d' : band === 'unhappy' ? '#ff8a5c' : '#f2e6c8';
    // The face: a round disc with a dark rim.
    g.beginPath();
    g.arc(56, 64, 44, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(30,20,10,0.85)';
    g.stroke();
    g.fillStyle = g.strokeStyle = '#2a1c10';
    g.lineCap = 'round';
    // Eyes.
    for (const x of [41, 71]) {
      g.beginPath();
      g.arc(x, 55, 5.5, 0, Math.PI * 2);
      g.fill();
    }
    g.lineWidth = 6;
    g.beginPath();
    if (band === 'happy') g.arc(56, 66, 22, 0.2 * Math.PI, 0.8 * Math.PI);
    else if (band === 'unhappy') {
      g.arc(56, 98, 20, 1.2 * Math.PI, 1.8 * Math.PI);
      // Brows down toward the middle.
      g.moveTo(31, 39);
      g.lineTo(48, 46);
      g.moveTo(81, 39);
      g.lineTo(64, 46);
    } else {
      g.moveTo(40, 80);
      g.lineTo(72, 80);
    }
    g.stroke();
    // The arrow: which way it went.
    g.fillStyle = dir === 'up' ? '#5fd16b' : '#ff4f4f';
    g.strokeStyle = 'rgba(20,10,5,0.9)';
    g.lineWidth = 3;
    g.beginPath();
    if (dir === 'up') {
      g.moveTo(112, 30);
      g.lineTo(126, 52);
      g.lineTo(98, 52);
    } else {
      g.moveTo(112, 98);
      g.lineTo(126, 76);
      g.lineTo(98, 76);
    }
    g.closePath();
    g.fill();
    g.stroke();
    const ct = new THREE.CanvasTexture(c);
    ct.colorSpace = THREE.SRGBColorSpace;
    t = ct;
  } catch {
    t = null;
  }
  tex.set(key, t);
  return t;
}

const _v = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();

export class MoodMarks<P extends MarkPerson> {
  /** The comfort setting ("Show mood changes"). */
  enabled = true;
  private live: Live<P>[] = [];
  /** Marks shown (tests, debugging), and the last one. */
  shown = 0;
  last: { band: MoodBand; dir: MarkDir } | null = null;

  /** Your view (set each update): the marks sit over heads as you see them. */
  private camera: THREE.Camera | null = null;

  constructor(
    private scene: THREE.Object3D,
    private stack: HeadStack = headStack,
  ) {}

  /** `p`'s mood went from `from` to `to`; `dist`: how far they are from you (m). True if a mark shows. */
  changed(p: P, from: number, to: number, dist: number): boolean {
    const m = markOf(from, to);
    if (!m || !this.enabled || dist > MARK.range || p.culled) return false;
    // One per person: a new change replaces theirs.
    const had = this.live.findIndex((l) => l.p === p);
    if (had >= 0) this.drop(had);
    if (this.live.length >= MARK.max) this.drop(0);
    const map = faceTexture(m.band, m.dir);
    const mat = new THREE.SpriteMaterial({ map, color: map ? 0xffffff : m.band === 'happy' ? 0xffd34d : m.band === 'unhappy' ? 0xff6040 : 0xf2e6c8, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    const s = new THREE.Sprite(mat);
    s.name = 'mood-mark';
    s.scale.setScalar(MARK.size);
    s.renderOrder = 9000;
    s.raycast = () => {};
    s.frustumCulled = false;
    this.stack.setMark(p, { w: MARK.size, h: MARK.size + MARK.rise });
    this.place(s, p, 0);
    this.scene.add(s);
    this.live.push({ p, t: 0, sprite: s });
    this.shown++;
    this.last = m;
    return true;
  }

  /** How many are up (tests). */
  get count() {
    return this.live.length;
  }

  /** `camera`: your view (without one they sit straight over the head). */
  update(dt: number, camera?: THREE.Camera) {
    if (camera) this.camera = camera;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const l = this.live[i];
      l.t += dt;
      const a = this.enabled && !l.p.culled ? markAlpha(l.t) : 0;
      if (l.t >= MARK.show || !this.enabled) {
        this.drop(i);
        continue;
      }
      (l.sprite.material as THREE.SpriteMaterial).opacity = a;
      // A small rise as it goes.
      this.place(l.sprite, l.p, l.t / MARK.show);
    }
  }

  clear() {
    while (this.live.length) this.drop(0);
  }

  /** Just over their hair as you see it, beside the listening ear if it's on them, under their words; `k`: how far through its rise. */
  private place(s: THREE.Sprite, p: P, k: number) {
    const cam = this.camera;
    if (cam) {
      cam.getWorldPosition(_eye);
      viewAxes(cam, _r, _u);
      stackBase(p, _eye, _v);
    } else {
      _r.set(1, 0, 0);
      _u.set(0, 1, 0);
      _v.set(p.pos.x, crownY(p) + ABOVE.gap, p.pos.z);
    }
    const lay = stackLayout(this.stack.row(p));
    const at = lay.mark ?? { x: 0, y: (MARK.size + MARK.rise) / 2 };
    s.position
      .copy(_v)
      .addScaledVector(_r, at.x)
      .addScaledVector(_u, MARK.size / 2 + MARK.rise * k);
  }

  private drop(i: number) {
    const l = this.live[i];
    this.stack.setMark(l.p, null);
    l.sprite.removeFromParent();
    (l.sprite.material as THREE.SpriteMaterial).dispose();
    this.live.splice(i, 1);
  }
}
