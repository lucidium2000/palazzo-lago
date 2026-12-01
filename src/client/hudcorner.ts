import * as THREE from 'three';
import { GOLD, GOLD_LIGHT, roundRect } from './panel';
import { canvas } from './textures';
import { DEFAULT_FOV, FollowAxis, followBands, fovFromProjections, INFO, InfoQueue, wrapAngle, type InfoEntry, type InfoKind, type InfoMsg, type InfoPriority, type ViewFov } from './vrinfo';

export type { InfoKind, InfoPriority } from './vrinfo';

/** The overlay render layer (the same one as replyhud.ts's OVERLAY_LAYER: your view draws it, photos and mirrors don't). */
const OVERLAY_LAYER = 3;

/**
 * The VR heads-up column, lower centre of your view: everything that only
 * *tells* you something (toasts, captions, banners, first-time tips) goes in
 * one info strip there, with the reply strip (replyhud.ts) under its messages
 * and the listening dot (nearmic.ts) beside it. Persistent status (the
 * countdown to her walk-on, luck, quiet news) is on your watch (watch.ts).
 * Things you touch (menus, buttons, chips, signs) stay in the world.
 *
 * Why there, that size and that way: see vrinfo.ts (Meta's Quest design
 * guidelines, Half-Life: Alyx, Quest notifications, Owlchemy's VR captions).
 * In short: 1.4 m away, about 12° below your gaze, at most ±12.5° across,
 * horizon level (never rolls), following your head lazily with a dead zone,
 * drawn on top of everything on the overlay layer (never hit, shadowed,
 * photographed or mirrored), in white sans-serif on a dark rounded backing.
 */

/**
 * Distance (m) and directions (degrees from the middle of the strip's gaze):
 * `infoUp` is where a two-line message's middle sits, `replyUp` the bottom
 * edge of the column (the reply strip sits on it, the info strip above).
 */
export const CORNER = { dist: INFO.dist, right: 0, infoUp: INFO.centre, replyUp: INFO.bottom };

/** The strip's typeface: a clean sans-serif (Meta: sans-serif reads best at VR resolutions). */
export const SANS = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

const SIZE_KEY = 'palazzo-lago.infoText';

/** "Info text: normal / large" (the VR menu): large is 1.3× (text, strips and the dot's spacing). */
export const infoText = {
  _large: null as boolean | null,
  get large(): boolean {
    if (this._large === null) {
      try {
        this._large = localStorage.getItem(SIZE_KEY) === 'large';
      } catch {
        this._large = false;
      }
    }
    return this._large;
  },
  set large(on: boolean) {
    this._large = on;
    try {
      localStorage.setItem(SIZE_KEY, on ? 'large' : 'normal');
    } catch {
      /* private mode */
    }
  },
  get scale() {
    return this.large ? INFO.large : 1;
  },
};

const D = Math.PI / 180;

/** Metres across at `dist` for `deg` degrees. */
export function degToM(deg: number, dist = INFO.dist) {
  return 2 * dist * Math.tan((deg * D) / 2);
}

/**
 * The column's shared frame: level (yaw and pitch only, never roll), lazily
 * following your gaze (vrinfo.ts FollowAxis: dead zone, then a critically
 * damped glide back to centre), kept inside the display's field of view.
 */
export class CornerAnchor {
  readonly yaw = new FollowAxis(INFO.deadYaw * D, undefined, true);
  readonly pitch = new FollowAxis(INFO.deadPitch * D);
  readonly head = new THREE.Vector3();
  /** Your head's yaw and pitch now (radians). */
  headYaw = 0;
  headPitch = 0;
  /** The display's shared half field of view (degrees). */
  fov: ViewFov = { ...DEFAULT_FOV };
  /** The reply strip's current height (degrees, 0 when it's away): the info strip stacks above it. */
  replyDeg = 0;
  private placed = false;
  private tq = new THREE.Quaternion();
  private e = new THREE.Euler();
  private lastT = -1;

  get scale() {
    return infoText.scale;
  }

  /** The eye cameras of the headset (renderer.xr.getCamera()): read the field of view the strip must stay in. */
  setView(xrCam: { cameras?: readonly THREE.Camera[] } | null) {
    const f = xrCam?.cameras?.length ? fovFromProjections(xrCam.cameras.map((c) => c.projectionMatrix)) : null;
    if (f) this.fov = f;
  }

  /** Follows your gaze (call once a frame before placing anything). */
  update(dt: number, camera: THREE.Camera) {
    camera.layers.enable(OVERLAY_LAYER);
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.head);
    this.e.setFromQuaternion(camera.getWorldQuaternion(this.tq), 'YXZ');
    // (Looking straight up or down the yaw means nothing: keep the last one.)
    if (Math.abs(this.e.x) < 75 * D || !this.placed) this.headYaw = this.e.y;
    this.headPitch = this.e.x;
    if (!this.placed) {
      this.yaw.reset();
      this.pitch.reset();
      this.placed = true;
    }
    const b = followBands(this.fov, INFO.halfWidth * this.scale);
    this.yaw.dead = b.deadYaw * D;
    this.yaw.step(this.headYaw, dt, this.headYaw, -b.yaw * D, b.yaw * D);
    const target = THREE.MathUtils.clamp(this.headPitch, INFO.pitchMin * D, INFO.pitchMax * D);
    this.pitch.step(target, dt, this.headPitch, b.pitchLo * D, b.pitchHi * D);
    this.lastT = performance.now();
  }

  /** Snap straight to your gaze next time (e.g. after a teleport or a new VR session). */
  reset() {
    this.placed = false;
  }

  /** Puts `obj` at `right`° right and `up`° up of the (lazily followed) gaze, `dist` away, facing your eyes, level. */
  place(obj: THREE.Object3D, right: number, up: number, dist = CORNER.dist) {
    this.e.set(this.pitch.value + up * D, this.yaw.value - right * D, 0, 'YXZ');
    obj.quaternion.setFromEuler(this.e);
    obj.position.set(0, 0, -dist).applyQuaternion(obj.quaternion).add(this.head);
  }

  /** Where something in the world is, relative to where you face (radians, + to your left). */
  bearing(p: { x: number; z: number }) {
    return wrapAngle(Math.atan2(-(p.x - this.head.x), -(p.z - this.head.z)) - this.headYaw);
  }

  get fresh() {
    return this.lastT > 0 && performance.now() - this.lastT < 500;
  }
}

/** The one column everything shares. */
export const corner = new CornerAnchor();

/** Texels per degree of the cards: 56, over twice the Quest 3's ~25 pixels per degree, so text stays sharp. */
export const PPD = 56;
/** Font size (px) for a 1.1° cap height (cap height ≈ 0.71 em in system sans faces). */
const FONT = Math.round((INFO.capDeg / 0.71) * PPD);
const LINE = Math.round(FONT * 1.26);
const PADX = Math.round(FONT * 0.72);
const PADY = Math.round(FONT * 0.4);
const CW = Math.round(2 * INFO.halfWidth * PPD);
const CH = 2 * LINE + 2 * PADY;
const CAP = Math.round(FONT * 0.71);

const BACKING = 'rgba(10,10,14,0.72)';
const TEXT = '#f5f5f7';

interface Card {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  tex: THREE.CanvasTexture;
  ctx: CanvasRenderingContext2D;
  sig: string;
  /** Its size and where its middle is (degrees, current, eased). */
  w: number;
  h: number;
  y: number;
  fresh: boolean;
}

/** What a card shows. */
interface CardItem {
  key: number;
  text: string;
  kind: InfoKind;
  priority: InfoPriority;
  speaker?: string;
  count: number;
  arrow: -1 | 0 | 1;
  alpha: number;
}

/**
 * The info strip: at most two messages (newest on top; one while the reply
 * strip or a first-time tip is up), each at most two lines; long ones turn
 * pages instead of being cut. Each message is its own card (drawn once, so
 * fading and sliding cost nothing). Priorities and timing: vrinfo.ts.
 */
export class InfoHud {
  readonly queue: InfoQueue;
  /** The column's root (for tests and debugging): the cards hang off the scene, placed every frame. */
  readonly mesh: THREE.Group;
  private cards = new Map<number, Card>();
  private pool: Card[] = [];
  private tip: { text: string; alpha: number } | null = null;
  private measure: CanvasRenderingContext2D;
  private active = false;
  private lastT = 0;
  private status: string | null = null;

  constructor(private scene: THREE.Scene) {
    this.measure = canvas(8, 8)[1];
    this.queue = new InfoQueue((m) => this.paginate(m));
    this.mesh = new THREE.Group();
    this.mesh.name = 'info-hud';
    this.mesh.visible = false;
  }

  /**
   * A message (a toast, a caption, a banner). How long it stays comes from
   * its length (vrinfo.ts readingMs); `ms` is kept for older callers.
   */
  push(text: string, kind: InfoKind = 'info', _ms?: number, opts: { priority?: InfoPriority; speaker?: string; at?: InfoMsg['at'] } = {}) {
    const priority = opts.priority ?? (kind === 'caption' && text.startsWith('heard: ') ? 'ambient' : 'normal');
    return this.queue.push({ text, kind, priority, speaker: opts.speaker, at: opts.at ?? null }, performance.now());
  }

  /** The first-time tip showing now (hints.ts), and how faded in it is; null when there's none. */
  setTip(text: string | null, alpha = 1) {
    this.tip = text ? { text, alpha } : null;
  }

  /** The quiet status line (the countdown to her walk-on): in VR it's on the watch now (see Hud.watchLine). */
  setStatus(text: string | null) {
    this.status = text;
  }

  get statusLine() {
    return this.status;
  }

  /** Clears everything (VR ended). */
  clear() {
    this.queue.clear();
    this.tip = null;
    for (const [k, c] of this.cards) this.release(k, c);
    this.mesh.visible = false;
  }

  /** Places and redraws it (only while you're in VR). Call after `corner.update`. */
  update(presenting: boolean) {
    const now = performance.now();
    const dt = this.lastT ? Math.min(0.1, (now - this.lastT) / 1000) : 0;
    this.lastT = now;
    if (!presenting) {
      if (this.active) this.clear();
      this.active = false;
      return;
    }
    this.active = true;
    const replyUp = corner.replyDeg > 0.2;
    const tip = !replyUp && this.tip && this.tip.alpha > 0.01 ? this.tip : null;
    this.queue.capacity = replyUp || tip ? 1 : 2;
    this.queue.tick(now);

    // Bottom to top: the oldest message, the newest, then a tip.
    const items: CardItem[] = this.queue.entries.map((e) => ({
      key: e.id,
      text: e.pages[e.page],
      kind: e.kind,
      priority: e.priority,
      speaker: e.speaker,
      count: e.count,
      arrow: this.arrow(e),
      alpha: this.queue.alpha(e, now),
    }));
    if (tip) items.push({ key: -1, text: tip.text, kind: 'tip', priority: 'normal', count: 1, arrow: 0, alpha: tip.alpha });

    for (const [k, c] of this.cards) if (!items.some((i) => i.key === k)) this.release(k, c);
    this.mesh.visible = items.length > 0;
    if (!items.length) return;

    const s = corner.scale;
    let y = INFO.bottom + (corner.replyDeg > 0.05 ? corner.replyDeg + INFO.gap : 0);
    const k = 1 - Math.exp(-dt * 14);
    for (const it of items) {
      const c = this.card(it.key);
      const sig = `${it.text}|${it.kind}|${it.priority}|${it.speaker ?? ''}|${it.count}|${it.arrow}`;
      if (sig !== c.sig) {
        c.sig = sig;
        const [uw, uh] = this.draw(c, it);
        c.w = uw / PPD;
        c.h = uh / PPD;
      }
      const target = y + (c.h * s) / 2;
      c.y = c.fresh ? target : c.y + (target - c.y) * k;
      c.fresh = false;
      y += c.h * s + INFO.gap;
      c.mesh.scale.set(degToM(c.w * s), degToM(c.h * s), 1);
      c.mat.opacity = it.alpha * (it.priority === 'ambient' ? 0.85 : 1);
      c.mesh.visible = c.mat.opacity > 0.003;
      corner.place(c.mesh, 0, c.y);
    }
  }

  /** The cards' sizes and places (degrees) and opacity, bottom to top (tests). */
  layout(): { w: number; h: number; y: number; opacity: number }[] {
    return [...this.cards.values()].map((c) => ({ w: c.w * corner.scale, h: c.h * corner.scale, y: c.y, opacity: c.mat.opacity })).sort((a, b) => a.y - b.y);
  }

  /** A caption from someone out of view gets an arrow their way. */
  private arrow(e: InfoEntry): -1 | 0 | 1 {
    const p = e.at?.();
    if (!p) return 0;
    const b = corner.bearing(p);
    if (Math.abs(b) < 30 * D) return 0;
    return b > 0 ? -1 : 1;
  }

  private card(key: number): Card {
    let c = this.cards.get(key);
    if (c) return c;
    c = this.pool.pop() ?? this.makeCard();
    c.sig = '';
    c.fresh = true;
    this.cards.set(key, c);
    return c;
  }

  private release(key: number, c: Card) {
    c.mesh.visible = false;
    this.cards.delete(key);
    this.pool.push(c);
  }

  private makeCard(): Card {
    const [cv, ctx] = canvas(CW, CH);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.name = 'info-card';
    // An overlay: on top of the room (under the black teleport fades), never hit or shadowed.
    mesh.renderOrder = 9000;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    mesh.layers.set(OVERLAY_LAYER);
    mesh.userData.overlay = true;
    mesh.userData.noLand = true;
    mesh.visible = false;
    this.scene.add(mesh);
    return { mesh, mat, tex, ctx, sig: '', w: 0, h: 0, y: 0, fresh: true };
  }

  /** Room for the words on one card (px): the full width less the padding, an icon and an arrow. */
  private textRoom(kind: InfoKind, arrow: boolean) {
    return CW - 2 * PADX - (kind === 'win' || kind === 'warn' || kind === 'tip' ? iconW(kind) : 0) - (arrow ? ARROW_W : 0);
  }

  /**
   * Pages of at most two lines (up to three pages, the last one cut with an
   * ellipsis): a long caption or instruction turns a page rather than losing
   * its end ("…Check in at the front desk").
   */
  private paginate(m: InfoMsg): string[] {
    const g = this.measure;
    g.font = `700 ${FONT}px ${SANS}`;
    const indent = m.kind === 'caption' && m.speaker ? g.measureText(m.speaker).width + FONT * 0.35 : 0;
    g.font = `600 ${FONT}px ${SANS}`;
    const room = this.textRoom(m.kind, !!m.at);
    const lines = wrapLines(g, m.text, room, Infinity, indent);
    if (lines.length <= 2) return [m.text];
    const pages: string[] = [];
    for (let i = 0; i < lines.length && pages.length < 3; i += 2) pages.push(lines.slice(i, i + 2).join(' '));
    if (lines.length > 6) pages[2] = lines.slice(4).join(' ');
    return pages;
  }

  /** Draws a card; returns the part used (px). */
  private draw(c: Card, it: CardItem): [number, number] {
    const g = c.ctx;
    g.clearRect(0, 0, CW, CH);
    const icon = it.kind === 'win' || it.kind === 'warn' || it.kind === 'tip' ? iconW(it.kind) : 0;
    const arrowL = it.arrow === -1 ? ARROW_W : 0,
      arrowR = it.arrow === 1 ? ARROW_W : 0;
    g.font = `700 ${FONT}px ${SANS}`;
    const speaker = it.kind === 'caption' && it.speaker ? it.speaker : '';
    const indent = speaker ? g.measureText(speaker).width + FONT * 0.35 : 0;
    g.font = `600 ${FONT}px ${SANS}`;
    const room = CW - 2 * PADX - icon - arrowL - arrowR;
    const badge = it.count > 1 ? `×${it.count}` : '';
    const lines = wrapLines(g, it.text, room, 2, indent);
    const widths = lines.map((l, i) => g.measureText(l).width + (i === 0 ? indent : 0));
    g.font = `600 ${Math.round(FONT * 0.8)}px ${SANS}`;
    const badgeW = badge ? g.measureText(badge).width + FONT * 0.4 : 0;
    const last = widths.length - 1;
    if (badge && widths[last] + badgeW <= room) widths[last] += badgeW;
    const uw = Math.min(CW, Math.ceil(2 * PADX + icon + arrowL + arrowR + Math.max(FONT * 2, ...widths)));
    const uh = lines.length * LINE + 2 * PADY;

    const quiet = it.priority === 'ambient';
    roundRect(g, 2, 2, uw - 4, uh - 4, Math.min((uh - 4) / 2, FONT * 0.6));
    g.fillStyle = quiet ? 'rgba(10,10,14,0.6)' : BACKING;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = it.kind === 'win' ? 'rgba(216,178,90,0.8)' : it.kind === 'warn' ? 'rgba(255,150,110,0.85)' : it.kind === 'tip' ? 'rgba(127,208,216,0.7)' : 'rgba(255,255,255,0.16)';
    g.stroke();

    const mid = (i: number) => PADY + i * LINE + (LINE + CAP) / 2;
    const x0 = PADX + arrowL + icon;
    if (icon) drawIcon(g, it.kind, PADX + arrowL + icon / 2 - FONT * 0.15, PADY + LINE / 2);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    if (speaker) {
      g.font = `700 ${FONT}px ${SANS}`;
      g.fillStyle = GOLD_LIGHT;
      g.fillText(speaker, x0, mid(0));
    }
    g.font = `600 ${FONT}px ${SANS}`;
    g.fillStyle = quiet ? '#d6d6de' : TEXT;
    lines.forEach((l, i) => g.fillText(l, x0 + (i === 0 ? indent : 0), mid(i)));
    if (badge && widths[last] + PADX * 2 + icon + arrowL + arrowR <= uw + 1) {
      g.font = `600 ${Math.round(FONT * 0.8)}px ${SANS}`;
      g.fillStyle = GOLD;
      g.fillText(badge, x0 + widths[last] - badgeW + FONT * 0.4, mid(last));
    }
    if (it.arrow) drawArrow(g, it.arrow === -1 ? PADX * 0.55 + ARROW_W * 0.35 : uw - PADX * 0.55 - ARROW_W * 0.35, uh / 2, it.arrow);

    c.tex.repeat.set(uw / CW, uh / CH);
    c.tex.offset.set(0, 1 - uh / CH);
    c.tex.needsUpdate = true;
    return [uw, uh];
  }
}

const ARROW_W = Math.round(FONT * 0.7);

function iconW(kind: InfoKind) {
  return kind === 'tip' ? Math.round(FONT * 2.1) : Math.round(FONT * 1.15);
}

/** The small accents: a gold star for a win, an amber "!" for a warning, "Tip" in teal. */
function drawIcon(g: CanvasRenderingContext2D, kind: InfoKind, x: number, y: number) {
  const r = FONT * 0.36;
  g.save();
  if (kind === 'win') {
    g.fillStyle = GOLD_LIGHT;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
  } else if (kind === 'warn') {
    g.fillStyle = '#ffb36b';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1a1208';
    g.font = `800 ${Math.round(r * 1.5)}px ${SANS}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('!', x, y + r * 0.05);
  } else if (kind === 'tip') {
    g.fillStyle = '#8fdbe2';
    g.font = `700 ${FONT}px ${SANS}`;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText('Tip', x - FONT * 0.85, y + CAP / 2);
  }
  g.restore();
}

/** A gold chevron toward a speaker who's out of view (-1 left, 1 right). */
function drawArrow(g: CanvasRenderingContext2D, x: number, y: number, side: -1 | 1) {
  const s = FONT * 0.28;
  g.save();
  g.strokeStyle = GOLD_LIGHT;
  g.lineWidth = FONT * 0.12;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - side * s * 0.5, y - s);
  g.lineTo(x + side * s * 0.5, y);
  g.lineTo(x - side * s * 0.5, y + s);
  g.stroke();
  g.restore();
}

/**
 * Word-wraps to at most `max` lines (the last one ends in an ellipsis if it
 * doesn't all fit); the first line starts `indent` px in (after a speaker's name).
 */
export function wrapLines(g: CanvasRenderingContext2D, text: string, width: number, max = Infinity, indent = 0): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const room = () => (lines.length === 0 ? width - indent : width);
  for (let i = 0; i < words.length; i++) {
    const t = line ? `${line} ${words[i]}` : words[i];
    if (g.measureText(t).width <= room() || !line) {
      line = t;
      continue;
    }
    lines.push(line);
    line = words[i];
    if (lines.length === max - 1) {
      // Last line: whatever's left, trimmed to fit.
      let rest = words.slice(i).join(' ');
      if (g.measureText(rest).width > room()) {
        while (rest.length > 1 && g.measureText(rest + '…').width > room()) rest = rest.slice(0, -1);
        rest = rest.trimEnd() + '…';
      }
      lines.push(rest);
      return lines;
    }
  }
  if (line) {
    // A single word too long for the line: cut it.
    if (g.measureText(line).width > room() && max !== Infinity) {
      while (line.length > 1 && g.measureText(line + '…').width > room()) line = line.slice(0, -1);
      line += '…';
    }
    lines.push(line);
  }
  return lines;
}

/** Word-wraps to at most `max` lines (the last one ends in an ellipsis if it doesn't all fit). */
export function wrap(g: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  return wrapLines(g, text, width, max, 0);
}
