import * as THREE from 'three';
import { corner, degToM, PPD, SANS } from './hudcorner';
import { canvas } from './textures';
import { GOLD, GOLD_LIGHT, roundRect } from './panel';
import { INFO } from './vrinfo';
import { SPEAK_CUE, type SpeakCueState } from './speakcue';

/**
 * VR replies as a subtitle strip: a small 2D overlay at the bottom of the
 * lower-centre heads-up column (hudcorner.ts), right under the line you're
 * answering, never an object in the room. You answer
 * without touching anything in 3D: say it (mic), press a controller button
 * (A, B, X/Y) or, with hand tracking, hold a pinch for a moment (thumb to
 * index, middle or ring finger).
 */

/**
 * Is a reply prompt holding the face buttons and hand pinches right now? Things
 * that also use A/B/X/Y (jump, the wrist menu, the piano pedal) and hand pinches
 * (grabbing, the laser) stand down while it is, and for a moment after it
 * closes, so the press that answered doesn't also jump.
 */
export const replyPrompt = {
  up: false,
  closedAt: -1e9,
  set(on: boolean) {
    if (this.up && !on) this.closedAt = performance.now() / 1000;
    this.up = on;
  },
  busy() {
    return this.up || performance.now() / 1000 - this.closedAt < 0.3;
  },
};

/**
 * How long reply suggestions stay up (s). They go away by themselves within
 * `show` seconds if you don't use them (a quick `fade`); while you're mid-pick
 * (hovering a chip, pinching or holding a button, or talking: the recognizer
 * is hearing you) they stay `extend` seconds past it, never more than
 * `maxExtra` past `show`. Your spoken answer still counts for a moment after
 * they've gone, up to `accept` seconds after they appeared (or `grace` after
 * they went, whichever is later, and longer while you're still talking); then
 * the person moves on (shrugs it off with a line they have).
 */
export const REPLY_TIMING = { show: 3, fade: 0.25, extend: 1.2, maxExtra: 3, accept: 5.5, grace: 1.5 };

/**
 * Answering out loud (the mic works): no suggestions. The answer window is a little longer than the
 * suggestions' few seconds (you're talking); what shows meanwhile is only the brief "Speak now" cue,
 * then a tiny mic dot (speakcue.ts).
 */
export const VOICE_TIMING = { ...REPLY_TIMING, show: 6, accept: 7.5 };

/** What the strip (and the chips on screen) show while you answer: the suggestions, or the speak prompt. */
export type ReplyMode = 'suggest' | 'voice';

/** The cue shown instead of suggestions while the mic works: a mic and two words (speakcue.ts). */
export const SPEAK_PROMPT = { title: 'Speak now' };

/**
 * Does the mic work for answering right now? Voice replies on, the mic allowed
 * (permission granted, or it has worked before) or the recognizer already
 * listening, and some recognizer left to run here (Web Speech or Vosk, not
 * both dead), and this conversation's listen didn't come back "can't listen".
 * Then there are no suggestions to pick, only the prompt to speak; otherwise
 * the suggestions are the way to answer (no mic, denied, broken).
 */
export function micWorking(o: { enabled: boolean; state: string; allowed: boolean; dead: boolean; failed?: boolean }): boolean {
  if (!o.enabled || o.dead || o.failed) return false;
  return o.state === 'listening' || o.allowed;
}

export type ReplyPhase = 'shown' | 'hidden' | 'closed';

/** The reply strip's clock: shown, then hidden (a spoken answer still counts), then closed (they move on). */
export class ReplyTimer {
  t = 0;
  /** When it hides (seconds after it appeared). */
  hideAt: number = REPLY_TIMING.show;
  /** When answering's over. */
  closeAt: number = REPLY_TIMING.accept;
  phase: ReplyPhase = 'shown';

  constructor(private o = REPLY_TIMING) {
    this.reset();
  }

  /** The replies just appeared. */
  reset() {
    this.t = 0;
    this.hideAt = this.o.show;
    this.closeAt = Math.max(this.o.accept, this.o.show + this.o.grace);
    this.phase = 'shown';
  }

  /**
   * One frame. `engaged`: you're mid-pick on the strip (hover, pinch, button);
   * `talking`: the recognizer hears you speaking (keeps the answer window open too).
   */
  step(dt: number, engaged: boolean, talking = false): ReplyPhase {
    this.t += dt;
    if (this.phase === 'shown') {
      if (engaged || talking) this.hideAt = Math.min(this.o.show + this.o.maxExtra, Math.max(this.hideAt, this.t + this.o.extend));
      if (this.t >= this.hideAt) {
        this.phase = 'hidden';
        this.closeAt = Math.max(this.closeAt, this.hideAt + this.o.grace);
      }
    }
    if (this.phase === 'hidden') {
      // Still talking: let them finish (a little, not forever).
      if (talking) this.closeAt = Math.min(this.hideAt + this.o.grace + this.o.maxExtra, Math.max(this.closeAt, this.t + this.o.extend));
      if (this.t >= this.closeAt) this.phase = 'closed';
    }
    return this.phase;
  }
}

export type ReplyInput = 'buttons' | 'pinch';
export type MicState = 'off' | 'on' | 'listening';

interface PadLike {
  handedness: string;
  gamepad: { buttons: readonly { pressed: boolean }[] };
}

/**
 * Which reply buttons are down: reply 1 is A (right, xr-standard button 4),
 * reply 2 is B (right, 5), reply 3 is X or Y (left, 4 or 5).
 */
export function replyButtons(pads: readonly PadLike[]): [boolean, boolean, boolean] {
  const out: [boolean, boolean, boolean] = [false, false, false];
  for (const { handedness, gamepad } of pads) {
    const b = (i: number) => !!gamepad.buttons[i]?.pressed;
    if (handedness === 'right') {
      out[0] ||= b(4);
      out[1] ||= b(5);
    } else if (handedness === 'left') out[2] ||= b(4) || b(5);
  }
  return out;
}

/** Thumb and fingertip closer than this (m) start a pinch; they must part past PINCH_OFF to end it. */
export const PINCH_ON = 0.02;
export const PINCH_OFF = 0.032;
/** How long a pinch is held to answer (s). */
export const PINCH_HOLD = 0.25;

/**
 * Which finger touches the thumb: 1 index, 2 middle, 3 ring (0: none). `tips`
 * are the five fingertips, thumb first; `current` is last frame's answer, kept
 * until the fingers part (hysteresis). A new pinch must be clearly that finger
 * (the neighbours curl along with a ring pinch).
 */
export function pinchFinger(tips: readonly THREE.Vector3[], has: readonly boolean[], current = 0): number {
  if (!has[0]) return 0;
  const d = (i: number) => (has[i] ? tips[0].distanceTo(tips[i]) : Infinity);
  if (current >= 1 && current <= 3 && d(current) < PINCH_OFF) return current;
  let best = 0,
    bd = PINCH_ON;
  for (let i = 1; i <= 3; i++) {
    if (d(i) < bd) {
      bd = d(i);
      best = i;
    }
  }
  if (!best) return 0;
  for (let i = 1; i <= 3; i++) if (i !== best && d(i) < bd + 0.008) return 0;
  return best;
}

/** One hand's pinch-and-hold: a pinch held PINCH_HOLD seconds answers once, until you let go. */
export class PinchHold {
  finger = 0;
  t = 0;
  private done = false;

  /** Feed this frame's pinched finger (0 none); returns the reply index (0-based) when a hold completes. */
  step(finger: number, dt: number): number | null {
    if (finger !== this.finger) {
      this.finger = finger;
      this.t = 0;
      this.done = false;
    }
    if (!finger || this.done) return null;
    this.t += dt;
    if (this.t < PINCH_HOLD) return null;
    this.done = true;
    return finger - 1;
  }

  /** A pinch already held when the prompt appears doesn't count: let go and pinch again. */
  block() {
    this.done = true;
  }

  /** Hold progress 0..1 for a reply index (0 when not pinching that finger). */
  progress(reply: number) {
    return this.finger === reply + 1 && !this.done ? Math.min(1, this.t / PINCH_HOLD) : 0;
  }
}

/**
 * The strip's own render layer: your view (and the headset's eye cameras, which copy its layers) draws
 * it; photo cameras, mirrors and raycasters (layer 0) never see it.
 */
export const OVERLAY_LAYER = 3;

/** The strip is drawn in a 1024-wide logical space, as wide as the info strip (25°), at PPD texels a degree. */
const W = 1024;
const S = (2 * INFO.halfWidth * PPD) / W;
const ROW_H = 104;
const GAP = 10;
const H = 3 * ROW_H + 2 * GAP + 8;
/** Degrees per logical px. */
const DEG = (2 * INFO.halfWidth) / W;
/** Label size: a cap height of about 1.1° (INFO.capDeg), like the info strip. */
const LABEL_PX = Math.round(INFO.capDeg / 0.71 / DEG);
/**
 * The "Speak now" cue (speakcue.ts): a compact pill, about 2.1° tall and under 11° wide, centred
 * low in the column (the info strip's text size), shrinking into a dot about 0.7° across.
 */
export const VOICE_CUE = { h: 88, w: 440, dot: 30, maxW: 600 };
/** The cue's size in degrees (normal "Info text"), for tests and the layout notes. */
export const VOICE_CUE_DEG = { h: VOICE_CUE.h * DEG, w: VOICE_CUE.w * DEG, dot: VOICE_CUE.dot * DEG, cap: INFO.capDeg };
const BACKING = 'rgba(10,10,14,0.72)';
const EDGE = 'rgba(255,255,255,0.16)';
const TEXT = '#f5f5f7';

export interface ReplyHudState {
  input: ReplyInput;
  mic: MicState;
  /** Pinch-hold progress (0..1) per reply. */
  progress: readonly number[];
  /** Voice mode: "Speak now" or just the dot (speakcue.ts). */
  cue?: SpeakCueState;
  /** Voice mode: it hears you talking (the dot pulses; the label goes at once). */
  hearing?: boolean;
}

export class ReplyHud {
  readonly mesh: THREE.Mesh;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private mat: THREE.MeshBasicMaterial;
  private labels: string[] = [];
  private shown = false;
  /** Suggestions to pick, or (the mic works) the prompt to speak. */
  mode: ReplyMode = 'suggest';
  private picked = -1;
  private opacity = 0;
  private sig = '';
  private time = 0;
  /** Voice mode: the cue's width in use (logical px). */
  private voiceW = VOICE_CUE.w;
  /** Voice mode: 1 the full "Speak now" pill, 0 shrunk to the dot. */
  private cueK = 1;

  constructor(scene: THREE.Scene) {
    // Drawn at PPD texels a degree (over twice the headset's pixels per degree), mipmapped: sharp, no shimmer.
    const [c, ctx] = canvas(Math.round(W * S), Math.round(H * S));
    this.ctx = ctx;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mat);
    this.mesh.name = 'reply-hud';
    // An overlay, not a thing in the room: drawn last and on top, never hit, never shadowed.
    this.mesh.renderOrder = 10000;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.matrixAutoUpdate = true;
    this.mesh.raycast = () => {};
    this.mesh.layers.set(OVERLAY_LAYER);
    this.mesh.userData.overlay = true;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Is the strip showing (or still fading out)? */
  get visible() {
    return this.mesh.visible;
  }

  /** Is it up for answering? */
  get isShown() {
    return this.shown;
  }

  show(labels: string[], mode: ReplyMode = 'suggest') {
    this.labels = labels.slice(0, 3);
    this.mode = mode;
    this.shown = true;
    this.picked = -1;
    this.sig = '';
    this.cueK = 1;
    if (mode === 'voice') {
      // As wide as its words need (fonts differ between browsers), never wider than VOICE_CUE.maxW.
      this.ctx.font = `600 ${LABEL_PX}px ${SANS}`;
      const need = Math.ceil(26 + 40 + 14 + this.ctx.measureText(SPEAK_PROMPT.title).width + 30) + 8;
      this.voiceW = Math.min(VOICE_CUE.maxW, Math.max(VOICE_CUE.w, need));
    }
  }

  /** Fades out; `picked` (0-based) stays lit while it goes. */
  hide(picked = -1) {
    if (!this.shown) return;
    this.shown = false;
    this.picked = picked;
    this.sig = '';
  }

  update(dt: number, camera: THREE.Camera, state: ReplyHudState) {
    this.time += dt;
    const target = this.shown ? 1 : 0;
    this.opacity += Math.sign(target - this.opacity) * Math.min(Math.abs(target - this.opacity), dt / (this.shown ? 0.2 : REPLY_TIMING.fade));
    if (this.opacity <= 0.001 && !this.shown) {
      this.mesh.visible = false;
      corner.replyDeg = 0;
      return;
    }
    this.mat.opacity = this.opacity;
    this.mesh.visible = true;
    if (this.mode === 'voice') {
      // "Speak now" shrinks into the dot (at once when it hears you).
      const want = state.cue === 'dot' || state.cue === 'hidden' ? 0 : 1;
      if (state.hearing) this.cueK = 0;
      else this.cueK += Math.sign(want - this.cueK) * Math.min(Math.abs(want - this.cueK), dt / SPEAK_CUE.shrink);
    }
    this.place(dt, camera);
    this.draw(state);
  }

  /** The part of the canvas in use (logical px): the rows, or the speak cue. */
  private get usedH() {
    return this.mode === 'voice' ? VOICE_CUE.h + 8 : 8 + Math.max(1, this.labels.length) * ROW_H + (Math.max(1, this.labels.length) - 1) * GAP;
  }

  /** Its width in use (logical px): the whole strip for the rows, the compact cue's own width centred. */
  private get usedW() {
    return this.mode === 'voice' ? this.voiceW : W;
  }

  /** Its width now (degrees, with the "Info text" size). */
  get widthDeg() {
    return this.usedW * DEG * corner.scale;
  }

  /** Its height now (degrees, with the "Info text" size). */
  get heightDeg() {
    return this.usedH * DEG * corner.scale;
  }

  /**
   * At the bottom of the heads-up column (hudcorner.ts), lower centre of your
   * view, the info strip's messages stacked above it; it follows your gaze
   * lazily with them (no roll). The column follows your gaze in hud.update.
   */
  private place(_dt: number, camera: THREE.Camera) {
    camera.layers.enable(OVERLAY_LAYER);
    if (!corner.fresh) corner.update(0, camera);
    const h = this.heightDeg;
    this.mesh.scale.set(degToM(this.widthDeg), degToM(h), 1);
    this.tex.repeat.set(this.usedW / W, this.usedH / H);
    this.tex.offset.set((W - this.usedW) / 2 / W, 1 - this.usedH / H);
    corner.replyDeg = h;
    corner.place(this.mesh, 0, INFO.bottom + h / 2);
  }

  private draw(s: ReplyHudState) {
    const pulse = s.mic === 'listening' && (this.mode !== 'voice' || s.hearing) ? Math.round(((Math.sin(this.time * 6) + 1) / 2) * 4) : 0;
    const sig = [this.mode, Math.round(this.cueK * 24), s.hearing, this.labels.join('|'), this.picked, this.shown, s.input, s.mic, pulse, s.progress.map((p) => Math.round(p * 24)).join(',')].join('/');
    if (sig === this.sig) return;
    this.sig = sig;
    const g = this.ctx;
    g.setTransform(S, 0, 0, S, 0, 0);
    g.clearRect(0, 0, W, H);
    if (this.mode === 'voice') {
      this.drawVoice(g, s, pulse);
      this.tex.needsUpdate = true;
      return;
    }
    this.labels.forEach((label, i) => {
      const y = 4 + i * (ROW_H + GAP);
      const lit = i === this.picked;
      roundRect(g, 6, y, W - 12, ROW_H, ROW_H / 2);
      g.fillStyle = lit ? 'rgba(92,66,24,0.92)' : BACKING;
      g.fill();
      g.strokeStyle = lit ? GOLD_LIGHT : EDGE;
      g.lineWidth = lit ? 4 : 2;
      g.stroke();
      const cx = 6 + ROW_H / 2,
        cy = y + ROW_H / 2;
      if (s.input === 'pinch') pinchGlyph(g, cx, cy, 34, i + 1);
      else buttonGlyph(g, cx, cy, 34, (['A', 'B', 'X/Y'] as const)[i]);
      const p = s.progress[i] ?? 0;
      if (p > 0) {
        g.beginPath();
        g.arc(cx, cy, 40, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        g.strokeStyle = GOLD_LIGHT;
        g.lineWidth = 6;
        g.lineCap = 'round';
        g.stroke();
        g.lineCap = 'butt';
      }
      const micW = s.mic === 'off' ? 0 : 56;
      g.fillStyle = TEXT;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.font = `600 ${LABEL_PX}px ${SANS}`;
      g.fillText(fit(g, label, W - 12 - ROW_H - 24 - micW - 16), 6 + ROW_H + 14, cy + 2);
      if (s.mic !== 'off') micGlyph(g, W - 12 - 34, cy, s.mic === 'listening' ? 0.75 + pulse * 0.0625 : 0.4);
    });
    this.tex.needsUpdate = true;
  }

  /**
   * The mic works: no suggestions, a compact "Speak now" pill (a small mic and two words, the info
   * strip's text size) centred low in the column, which shrinks (cueK 1 → 0) into a small gold dot
   * that pulses while it hears you.
   */
  private drawVoice(g: CanvasRenderingContext2D, s: ReplyHudState, pulse: number) {
    const k = this.cueK;
    const cx = W / 2,
      cy = 4 + VOICE_CUE.h / 2;
    g.font = `600 ${LABEL_PX}px ${SANS}`;
    const textW = Math.min(g.measureText(SPEAK_PROMPT.title).width, this.voiceW - 118);
    const micSlot = 40;
    const fullW = 26 + micSlot + 14 + textW + 30;
    const dot = VOICE_CUE.dot + (s.hearing ? pulse * 2 : 0);
    const w = dot + (fullW - dot) * k,
      h = dot + (VOICE_CUE.h - 4 - dot) * k;
    roundRect(g, cx - w / 2, cy - h / 2, w, h, h / 2);
    if (k > 0.02) {
      g.fillStyle = BACKING;
      g.fill();
      g.strokeStyle = EDGE;
      g.lineWidth = 2;
      g.stroke();
    } else {
      // The dot: gold, a dark rim for contrast on a bright room, brighter while it hears you.
      g.fillStyle = GOLD_LIGHT;
      g.globalAlpha = s.hearing ? 0.75 + pulse * 0.0625 : 0.6;
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(10,10,14,0.7)';
      g.lineWidth = 3;
      g.stroke();
    }
    if (k <= 0.02) return;
    g.save();
    g.globalAlpha = Math.min(1, k * 1.4);
    const x0 = cx - w / 2;
    g.save();
    g.translate(x0 + 26 + micSlot / 2, cy + 2);
    g.scale(1.1, 1.1);
    micGlyph(g, 0, 0, 1);
    g.restore();
    g.fillStyle = TEXT;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.beginPath();
    g.rect(x0, cy - h / 2, w, h);
    g.clip();
    g.fillText(fit(g, SPEAK_PROMPT.title, this.voiceW - 118), x0 + 26 + micSlot + 14, cy + 3);
    g.restore();
  }
}


/** Trims a label with an ellipsis to fit `max` px. */
function fit(g: CanvasRenderingContext2D, s: string, max: number) {
  if (g.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/** A controller face button: a dark disc with its letter. */
function buttonGlyph(g: CanvasRenderingContext2D, x: number, y: number, r: number, letter: string) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = '#2a2018';
  g.fill();
  g.strokeStyle = GOLD;
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = GOLD_LIGHT;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${letter.length > 1 ? 24 : 36}px ${SANS}`;
  g.fillText(letter, x, y + 2);
}

/**
 * A little hand in a disc: thumb, index, middle, ring and pinky; the finger to
 * pinch (1 index, 2 middle, 3 ring) curls in gold to touch the thumb tip.
 */
function pinchGlyph(g: CanvasRenderingContext2D, x: number, y: number, r: number, finger: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = '#2a2018';
  g.fill();
  g.strokeStyle = GOLD;
  g.lineWidth = 3;
  g.stroke();
  g.lineCap = 'round';
  const dim = 'rgba(243,220,154,0.5)';
  // Palm.
  g.fillStyle = dim;
  roundRect(g, x - 13, y + 2, 26, 18, 6);
  g.fill();
  // Thumb, up and out to the left; its tip is where the gold finger meets it.
  const tx = x - 16,
    ty = y - 4;
  g.strokeStyle = GOLD_LIGHT;
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(x - 10, y + 12);
  g.lineTo(tx, ty);
  g.stroke();
  // Fingers: index, middle, ring, pinky.
  const xs = [x - 8, x - 1, x + 6, x + 12];
  const len = [18, 21, 19, 14];
  for (let i = 0; i < 4; i++) {
    const active = i + 1 === finger;
    g.strokeStyle = active ? GOLD_LIGHT : dim;
    g.lineWidth = active ? 7 : 5;
    g.beginPath();
    g.moveTo(xs[i], y + 4);
    if (active) g.quadraticCurveTo(xs[i], y - 20, tx + 3, ty - 2);
    else g.lineTo(xs[i], y + 4 - len[i]);
    g.stroke();
  }
  // The touch.
  g.fillStyle = '#fff6d8';
  g.beginPath();
  g.arc(tx + 1, ty - 1, 5, 0, Math.PI * 2);
  g.fill();
  g.lineCap = 'butt';
}

/** A microphone ("say it"): brighter while it's listening. */
function micGlyph(g: CanvasRenderingContext2D, x: number, y: number, alpha: number) {
  g.save();
  g.globalAlpha = alpha;
  g.strokeStyle = GOLD_LIGHT;
  g.fillStyle = GOLD_LIGHT;
  g.lineWidth = 4;
  g.lineCap = 'round';
  roundRect(g, x - 8, y - 22, 16, 28, 8);
  g.fill();
  g.beginPath();
  g.arc(x, y - 4, 15, 0.15 * Math.PI, 0.85 * Math.PI);
  g.stroke();
  g.beginPath();
  g.moveTo(x, y + 11);
  g.lineTo(x, y + 20);
  g.moveTo(x - 8, y + 20);
  g.lineTo(x + 8, y + 20);
  g.stroke();
  g.restore();
}
