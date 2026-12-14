import * as THREE from 'three';
import { meterGlasses } from './buzz';
import type { GoalsView } from './goals';
import { drawGoalsCard } from './goalscard';
import type { Hands } from './hands';
import type { Interaction } from './interaction';
import type { Forearm } from './selfbody';
import { VERSION } from './version';

/**
 * A gold wristwatch on your left wrist (VR). Turn your wrist to look at it:
 * the face wakes up and shows the time, your chips and where your friends are
 * (an arrow, distance and area for each), and beside the dial a card with
 * your goals checklist (goals.ts). Tap the face with your other index finger
 * to open the full menu. Hands first: no floating panels to summon.
 */

export interface WatchFriend {
  name: string;
  color: string;
  /** Bearing relative to where you face (radians, 0 = ahead, + = to your left). */
  bearing: number;
  distance: number;
  area?: string;
  talking?: boolean;
}

export interface WatchDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  hands: Hands;
  interaction: Interaction;
  chips(): number;
  /** How drunk you are (buzz.ts): standard drinks in you, being sick / on a breather, and the luck it brings (+%). Drawn as glasses filling in, "luck … +30%" either side. */
  buzz?(): { level: number; sick: boolean; luck?: number };
  friends(): WatchFriend[];
  /**
   * A quiet line at the top of the dial (VR): the countdown to her walk-on, or
   * the latest ambient news (luck, the DJ, a friend's win) that the info strip
   * in your view leaves out. Persistent status lives on the body, not in your view.
   */
  note?(): string | null;
  /**
   * Your goals (goals.ts): a card beside the dial while you look at the watch
   * (raise your wrist), across the wrist from 12 o'clock so it floats off your
   * arm. Hidden while the wrist menu's open (it sits there).
   */
  goals?(): GoalsView | null;
  menuOpen?(): boolean;
  /** Your left forearm as your body draws it this frame (selfbody.ts), or null (no body): the watch is worn on it. */
  forearm?(): Forearm | null;
  onTap(): void;
}

/** The goals card: size (m), canvas (px), and where it sits in the dial's frame (beyond 12 o'clock, toward the elbow). */
const CARD_W = 0.12,
  CARD_H = 0.09,
  CARD_PX_W = 512,
  CARD_PX_H = 384,
  /** Seconds a mission's check stamp shows on the card. */
  STAMP_S = 2.4;
export const CARD_AT = new THREE.Vector3(-0.022, 0.021 + 0.008 + CARD_H / 2, 0.0045);

const FACE = 256;

/** A mission's (or a secret keepsake's) moment on the watch (missionfx.ts): what the face shows. */
export interface WatchCelebration {
  /** "KEEPSAKE 3/14", "SECRET KEEPSAKE", "LAST CALL ENDING UNLOCKED". */
  tag: string;
  /** The keepsake's name. */
  name: string;
  /** Chips paid (0: none shown). */
  reward: number;
  secret?: boolean;
}

/** Seconds the watch celebrates a mission. */
export const CELEB_S = 3;

const ease = (x: number) => 1 - Math.pow(1 - THREE.MathUtils.clamp(x, 0, 1), 3);
/** Overshoots a little then settles (a pop). */
const pop = (x: number) => {
  const k = THREE.MathUtils.clamp(x, 0, 1);
  return 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
};

/**
 * The celebration's beats at `t` s into it (0..CELEB_S), each 0..1: gold
 * rings bursting out from the middle (0–0.9 s), sparkles flying out and
 * twinkling (0–1.6 s), the keepsake's star popping in (0.05–0.45 s), its name
 * sliding up into place (0.3–0.75 s), then "+$X" (0.6–1.05 s); the watch
 * glows (strongest at the start); the whole moment fades back to the dial in
 * its last 0.45 s.
 */
export function celebBeats(t: number) {
  const k = (a: number, b: number) => THREE.MathUtils.clamp((t - a) / (b - a), 0, 1);
  return {
    /** The two rings bursting out (the second a little behind). */
    rings: [k(0, 0.9), k(0.28, 1.18)] as const,
    sparkle: k(0, 1.6),
    icon: pop(k(0.05, 0.45)),
    name: ease(k(0.3, 0.75)),
    reward: ease(k(0.6, 1.05)),
    glow: t >= CELEB_S ? 0 : Math.max(0, 1 - t / CELEB_S) * (0.75 + 0.25 * Math.cos(t * 9)),
    /** 1 showing, 0 back to the dial. */
    show: t >= CELEB_S ? 0 : 1 - k(CELEB_S - 0.45, CELEB_S),
  };
}

/**
 * The dial's turn in the face's own plane (radians, about the face normal):
 * a quarter turn counter-clockwise as you look at it, so the crown and
 * 3 o'clock point at your hand and 12 o'clock across the wrist, like a real
 * watch: raise your forearm across your chest to read it and the dial is
 * upright. (Without it 12 o'clock pointed at your fingers and the dial read
 * sideways.)
 */
export const DIAL_TURN = Math.PI / 2;

/**
 * The watch's orientation on a wrist joint (WebXR / OpenXR joint frame: -Z
 * toward the fingers, +Y out of the back of the hand). Group axes: +Y along
 * the forearm toward the fingers (the strap's axis), +Z out of the back of the
 * wrist (the face looks this way), +X across the wrist.
 */
export function watchQuat(wristQ: THREE.Quaternion, out = new THREE.Quaternion()): THREE.Quaternion {
  const back = new THREE.Vector3(0, 1, 0).applyQuaternion(wristQ);
  const fingers = new THREE.Vector3(0, 0, -1).applyQuaternion(wristQ);
  return frameQuat(fingers, back, out);
}

/** The watch's orientation from the forearm's axis (toward the hand) and the back of the wrist (⟂ to it). */
const _wx = new THREE.Vector3(),
  _wm = new THREE.Matrix4();
function frameQuat(along: THREE.Vector3, back: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _wx.crossVectors(along, back).normalize();
  return out.setFromRotationMatrix(_wm.makeBasis(_wx, along, back));
}

/** How far up the forearm from the wrist joint (the crease) the watch sits (m): just behind the wrist bone, as worn (3-5 cm). */
export const WATCH_BACK = 0.04;
/** The case's depth below the face: its back rests on the skin (m). */
const CASE_DEPTH = 0.004;
/** The case's radius (m): its back must clear the arm all over, not just under the middle. */
const CASE_R = 0.021;
/** The strap's width along the arm (m), and how far it stands off the skin or sleeve (m). */
export const STRAP_W = 0.017;
export const STRAP_CLEAR = 0.0015;
/** The strap's outline: this many points round the arm. */
export const STRAP_N = 24;
/** The forearm's half-thickness across and through (m) when there's no body to measure. */
const WRIST_R = { across: 0.028, through: 0.021 };
/** A guess at your arm's two bones (m), for the forearm's line when there's no body (see fitWatch). */
const GUESS_ARM = { upper: 0.29, lower: 0.27 };

/** Where the watch is worn this frame (world), and its strap's ellipse in the watch's own frame. */
export interface WatchFit {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  /** The forearm's axis toward the hand, and the back of the wrist (unit, world). */
  along: THREE.Vector3;
  back: THREE.Vector3;
  /** The point on the forearm's axis under the dial (world). */
  axis: THREE.Vector3;
  /** The strap: centre (x across, z down from the face) and half-widths, metres (an ellipse round `ring`). */
  band: { cx: number; cz: number; rx: number; rz: number };
  /**
   * The strap's outline round the arm: for each of STRAP_N directions (k / STRAP_N of a turn from the
   * back of the wrist toward +X across it), the distance from the axis (m) to the skin or sleeve, the
   * outermost under the strap's width, plus STRAP_CLEAR.
   */
  ring: Float32Array;
  /** The same at each edge of the strap: toward the hand (+Y) and toward the elbow (-Y). */
  edge: [Float32Array, Float32Array];
  /** The axis below the watch's origin (m, along -Z of the watch). */
  depth: number;
}

/** How far up the forearm from the wrist joint the watch may sit (m), for the flattest seat. */
const WATCH_SPAN = [0.03, 0.05];
const _ft = new THREE.Vector3(),
  _fe = new THREE.Vector3();

/** The skin (or sleeve) out from the axis at `at`, `dy` along it, in direction `dir` (m), or -1. */
function skinAt(sk: Forearm['skin'], at: THREE.Vector3, along: THREE.Vector3, dy: number, dir: THREE.Vector3): number {
  return (sk ? sk.radius(_ft.copy(at).addScaledVector(along, dy), dir) : null) ?? -1;
}

/** The highest skin (or sleeve) under the case back, from the axis at `at` out along `back` (at least `mid`): round its rim and halfway in. */
function caseTop(sk: NonNullable<Forearm['skin']>, at: THREE.Vector3, along: THREE.Vector3, back: THREE.Vector3, across: THREE.Vector3, mid: number): number {
  let up = mid;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2,
      e = CASE_R * (k % 2 ? 0.95 : 0.5);
    const h = sk.radius(_ft.copy(at).addScaledVector(across, Math.cos(a) * e).addScaledVector(along, Math.sin(a) * e), back);
    if (h !== null) up = Math.max(up, h);
  }
  return up;
}

const _fa = new THREE.Vector3(),
  _fb = new THREE.Vector3(),
  _fc = new THREE.Vector3(),
  _fd = new THREE.Vector3(),
  _fq = new THREE.Quaternion();

/**
 * Where a watch sits on the wrist: on the forearm, WATCH_BACK up from the
 * wrist joint, the strap round the forearm and the dial out of the back of
 * the wrist. It follows the forearm (its line, and its roll from the hand's:
 * the forearm's end turns with the hand as you turn your palm up and down),
 * never the hand's bend at the wrist: flex, extend or tilt your hand and the
 * watch stays put on the arm.
 *
 * Fitted to the arm as drawn, for every body: the strap's outline follows
 * the skin or sleeve all the way round (measured outermost across its width,
 * so it never cuts into the arm), and the case rests on the highest point
 * under its whole back (on a sleeve, just above the sleeve).
 *
 * `w` is the tracked wrist joint (WebXR: -Z to the fingers, +Y out of the back
 * of the hand). `arm` is your forearm as your body draws it (selfbody.ts): its
 * line, and its skin for the strap to fit round. Without one the forearm's
 * line is guessed from your head (a shoulder under it, the elbow hanging down
 * and out), with `head` the headset's position and orientation. `out` is
 * filled and returned (none: a new one).
 */
export function fitWatch(w: { p: THREE.Vector3; q: THREE.Quaternion }, arm: Forearm | null, head: { p: THREE.Vector3; q: THREE.Quaternion } | null, out?: WatchFit): WatchFit {
  const o: WatchFit = out ?? { p: new THREE.Vector3(), q: new THREE.Quaternion(), along: new THREE.Vector3(), back: new THREE.Vector3(), axis: new THREE.Vector3(), band: { cx: 0, cz: 0, rx: 0, rz: 0 }, ring: new Float32Array(STRAP_N), edge: [new Float32Array(STRAP_N), new Float32Array(STRAP_N)], depth: 0 };
  const fingers = _fa.set(0, 0, -1).applyQuaternion(w.q);
  const { along, axis, back } = o;
  let lo = 0,
    hi = 0;
  if (arm && arm.end.distanceToSquared(arm.elbow) > 1e-6) {
    // Along the forearm as drawn, from the elbow; the wrist joint's place on that line, then back a little.
    along.subVectors(arm.end, arm.elbow);
    const len = along.length();
    along.divideScalar(len);
    const s = THREE.MathUtils.clamp(_fb.copy(w.p).sub(arm.elbow).dot(along) - WATCH_BACK, 0.4 * len, len - WATCH_BACK);
    axis.copy(arm.elbow).addScaledVector(along, s);
    // (Where it may sit: 3 to 5 cm up from the wrist joint.)
    lo = Math.max(s - (len - WATCH_BACK), WATCH_SPAN[0] - WATCH_BACK);
    hi = Math.min(s - 0.4 * len, WATCH_SPAN[1] - WATCH_BACK);
  } else {
    along.copy(guessForearm(w.p, fingers, head));
    axis.copy(w.p).addScaledVector(along, -WATCH_BACK);
  }
  // The back of the wrist: the hand's own, with its bend at the wrist (flex, extension, tilt) taken out:
  // the hand turned the shortest way from where its fingers point to along the forearm.
  back.set(0, 1, 0).applyQuaternion(w.q).applyQuaternion(_fq.setFromUnitVectors(fingers, along));
  back.addScaledVector(along, -back.dot(along)).normalize();
  const across = _fc.crossVectors(along, back);
  const sk = arm?.skin ?? null;
  // The flattest seat for the case within its span (a flared cuff or a ridge under one edge would tip it up off the arm).
  if (sk && hi > lo) {
    let best = Infinity,
      at = 0;
    for (let k = 0; k <= 4; k++) {
      const off = -(lo + ((hi - lo) * k) / 4);
      _fd.copy(axis).addScaledVector(along, off);
      const mid = sk.radius(_fd, back) ?? 0;
      const top = caseTop(sk, _fd, along, back, across, mid);
      // (And no step under the strap: the end of a sleeve or cuff under one edge and not the other.)
      let step = 0;
      for (let k = 0; k < 4; k++) {
        _fe.copy(back).applyAxisAngle(along, (k * Math.PI) / 2);
        const a = sk.radius(_fb.copy(_fd).addScaledVector(along, STRAP_W / 2), _fe) ?? 0,
          b = sk.radius(_fb.copy(_fd).addScaledVector(along, -STRAP_W / 2), _fe) ?? 0;
        step += Math.abs(a - b);
      }
      const cost = top - mid + 0.5 * step + 0.1 * Math.abs(off);
      if (cost < best) (best = cost), (at = off);
    }
    axis.addScaledVector(along, at);
  }
  // The skin under the strap, all the way round: at its middle and either edge. Each edge stands off the
  // outermost of its own and the middle (the strap is straight across its width: a cone along a tapering arm).
  const ring = o.ring,
    [e0, e1] = o.edge;
  const dir = _fd;
  for (let k = 0; k < STRAP_N; k++) {
    const th = (k / STRAP_N) * Math.PI * 2;
    const c = Math.cos(th),
      sn = Math.sin(th);
    dir.copy(back).multiplyScalar(c).addScaledVector(across, sn);
    // (Nothing there to measure: an ellipse of a wrist's size.)
    let m = skinAt(sk, axis, along, 0, dir);
    if (m < 0) m = 1 / Math.hypot(c / WRIST_R.through, sn / WRIST_R.across);
    e0[k] = THREE.MathUtils.clamp(Math.max(m, skinAt(sk, axis, along, STRAP_W / 2, dir)), 0.012, 0.07);
    e1[k] = THREE.MathUtils.clamp(Math.max(m, skinAt(sk, axis, along, -STRAP_W / 2, dir)), 0.012, 0.07);
  }
  // (Smoothed outward a little: no notch in the strap from one low facet.)
  for (const e of o.edge) {
    let prev = e[STRAP_N - 1];
    const first = e[0];
    for (let k = 0; k < STRAP_N; k++) {
      const cur = e[k],
        next = k + 1 < STRAP_N ? e[k + 1] : first;
      e[k] = Math.max(cur, (prev + 2 * cur + next) / 4) + STRAP_CLEAR;
      prev = cur;
    }
  }
  for (let k = 0; k < STRAP_N; k++) ring[k] = Math.max(e0[k], e1[k]);
  // The case back clears the arm under all of it (its middle and round its edge, along and across).
  const mid = ring[0] - STRAP_CLEAR;
  const up = sk ? caseTop(sk, axis, along, back, across, mid) : mid;
  // (A couple of millimetres over it: the measure under the case is a sample, not every point.)
  const h = up + CASE_DEPTH + 0.002;
  o.depth = h;
  o.p.copy(axis).addScaledVector(back, h);
  frameQuat(along, back, o.q);
  // The strap's ellipse (for anything that wants a simple shape): its extents round the axis.
  const R = (k: number) => ring[((k % STRAP_N) + STRAP_N) % STRAP_N];
  const upR = R(0),
    downR = R(STRAP_N / 2),
    rightR = R(STRAP_N / 4),
    leftR = R((3 * STRAP_N) / 4);
  o.band.cx = (rightR - leftR) / 2;
  o.band.cz = -h + (upR - downR) / 2;
  o.band.rx = (rightR + leftR) / 2;
  o.band.rz = (upR + downR) / 2;
  return o;
}

/** The left forearm's line (toward the hand), guessed: a shoulder under your head, the elbow hanging down and out. */
function guessForearm(wrist: THREE.Vector3, fingers: THREE.Vector3, head: { p: THREE.Vector3; q: THREE.Quaternion } | null): THREE.Vector3 {
  if (!head) return fingers.clone();
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(head.q).setY(0);
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 1, 0).applyQuaternion(head.q).setY(0).negate();
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
  fwd.normalize();
  const left = new THREE.Vector3(fwd.z, 0, -fwd.x);
  const S = head.p.clone().add(new THREE.Vector3(0, -0.25, 0)).addScaledVector(left, 0.18).addScaledVector(fwd, -0.06);
  const a = GUESS_ARM.upper,
    b = GUESS_ARM.lower;
  const toW = wrist.clone().sub(S);
  const dist = toW.length();
  if (dist < 1e-4) return fingers.clone();
  const dir = toW.divideScalar(dist);
  const d = THREE.MathUtils.clamp(dist, Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const pref = new THREE.Vector3(0, -1, 0).addScaledVector(left, 0.6).addScaledVector(fwd, -0.25);
  pref.addScaledVector(dir, -pref.dot(dir));
  if (pref.lengthSq() < 1e-6) pref.copy(fwd).addScaledVector(dir, -fwd.dot(dir));
  pref.normalize();
  const E = S.clone().addScaledVector(dir, a * cosA).addScaledVector(pref, a * Math.sqrt(1 - cosA * cosA));
  const F = wrist.clone().sub(E);
  return F.lengthSq() > 1e-8 ? F.normalize() : fingers.clone();
}

/** Where the dial's 12 o'clock points (world), for a watch group at orientation `q`. */
export function dialTwelve(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(-Math.sin(DIAL_TURN), Math.cos(DIAL_TURN), 0).applyQuaternion(q);
}

/**
 * How far round the dial's 12 o'clock points from where you face (radians,
 * clockwise seen from above): the dial draws "ahead" this much
 * counter-clockwise of 12 so its arrows point the right way in the world.
 * It fades to 0 (ahead = 12, like a map held up) as the dial turns upright
 * and 12 stops pointing anywhere along the ground.
 */
export function dialYaw(twelve: THREE.Vector3, ahead: THREE.Vector3): number {
  const ux = twelve.x,
    uz = twelve.z,
    fx = ahead.x,
    fz = ahead.z;
  const h = Math.hypot(ux, uz),
    hf = Math.hypot(fx, fz);
  if (h < 1e-6 || hf < 1e-6) return 0;
  // (u × f).y over u · f, in the ground plane.
  const yaw = Math.atan2(uz * fx - ux * fz, ux * fx + uz * fz);
  const k = THREE.MathUtils.smoothstep(h, 0.3, 0.7);
  return yaw * k;
}

export class Watch {
  readonly group = new THREE.Group();
  private face: THREE.Mesh;
  /** The face and crown, turned as a unit by DIAL_TURN (the case and strap stay put). */
  readonly dial = new THREE.Group();
  /** The strap round the forearm. */
  readonly band: THREE.Mesh;
  /** Where it's worn this frame (see fitWatch). */
  fit: WatchFit | null = null;
  private fitted = fitWatch({ p: new THREE.Vector3(), q: new THREE.Quaternion() }, null, null);
  /** Clockwise yaw of 12 o'clock from where you face, for the arrows (see dialYaw). */
  private yaw = 0;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private faceMat: THREE.MeshBasicMaterial;
  private redrawIn = 0;
  private awake = 0;
  /** The goals card beside the dial (see WatchDeps.goals). */
  readonly card: THREE.Mesh;
  private cardCanvas = document.createElement('canvas');
  private cardCtx: CanvasRenderingContext2D | null;
  private cardTex: THREE.CanvasTexture;
  private cardMat: THREE.MeshBasicMaterial;
  private cardSig = '';
  /** A nudge: the dial's ring glows and the card's edge with it (s left). */
  private pulseT = 0;
  private stampT = 0;
  private cueT = 0;
  private cueText = '';
  /** A mission's moment (see celebrate): s left, and what it shows. */
  private celebT = 0;
  private celeb: WatchCelebration | null = null;
  /** The watch's glow while it celebrates (a soft gold halo round the case). */
  readonly glow: THREE.Mesh;
  private glowMat: THREE.MeshBasicMaterial;

  constructor(private d: WatchDeps) {
    this.canvas.width = this.canvas.height = FACE;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.28 });
    const strap = new THREE.MeshStandardMaterial({ color: 0x2a1610, roughness: 0.7 });
    // Case, bezel, a strap round the wrist, the crown.
    const caseM = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.008, 28).rotateX(Math.PI / 2), gold);
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.0205, 0.0016, 8, 32), gold);
    bezel.position.z = 0.004;
    // The strap: a band around the wrist (the group's Y axis runs along the forearm), its outline
    // fitted round the arm each frame (see fitWatch, shapeBand).
    const band = (this.band = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, STRAP_W, STRAP_N, 1, true), strap));
    band.material.side = THREE.DoubleSide;
    band.frustumCulled = false;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.004, 10).rotateZ(Math.PI / 2), gold);
    crown.position.x = 0.023;
    this.faceMat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true });
    this.face = new THREE.Mesh(new THREE.CircleGeometry(0.019, 32), this.faceMat);
    this.face.position.z = 0.0042;
    this.dial.rotation.z = DIAL_TURN;
    this.cardCanvas.width = CARD_PX_W;
    this.cardCanvas.height = CARD_PX_H;
    this.cardCtx = this.cardCanvas.getContext('2d');
    this.cardTex = new THREE.CanvasTexture(this.cardCanvas);
    this.cardTex.colorSpace = THREE.SRGBColorSpace;
    this.cardTex.anisotropy = 4;
    this.cardMat = new THREE.MeshBasicMaterial({ map: this.cardTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.card = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W, CARD_H), this.cardMat);
    this.card.name = 'watch-goals';
    this.card.position.copy(CARD_AT);
    this.card.renderOrder = 2;
    this.card.visible = false;
    this.dial.add(crown, this.face, this.card);
    // The glow: a soft halo behind the face (a radial gradient), only while it celebrates.
    this.glowMat = new THREE.MeshBasicMaterial({ map: haloTexture(), color: 0xffd56a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.09), this.glowMat);
    this.glow.name = 'watch-glow';
    this.glow.position.z = 0.0035;
    this.glow.renderOrder = 1;
    this.glow.visible = false;
    this.group.add(caseM, bezel, band, this.dial, this.glow);
    this.group.traverse((o) => {
      o.userData.noLand = true;
      if (o !== this.face) o.raycast = () => {};
    });
    // Named, so the zone culler's sweep of unnamed scene-root groups (main.ts casinoThings) never takes it for casino furniture.
    this.group.name = 'watch';
    this.group.visible = false;
    d.scene.add(this.group);
    // Tap the face (touch with your other index finger) for the menu.
    d.interaction.register({ object: this.face, kind: 'button', onSelect: () => d.onTap(), enabled: () => this.group.visible });
  }

  /** A gentle nudge (goalscard.ts): the ring and the goals card glow a few seconds, and a light buzz on a controller. */
  pulse() {
    this.pulseT = 3;
    this.redrawIn = 0;
    this.cardSig = '';
    for (const g of this.d.interaction.gamepads?.() ?? []) {
      if (g.handedness !== 'left') continue;
      (g.gamepad as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[] }).hapticActuators?.[0]?.pulse(0.25, 60);
    }
  }

  /**
   * Your turn at a table and your palm is down (tablepointer.ts PalmPanel): the
   * ring glows, a controller buzzes, and the prompt shows at the top of the
   * dial for a few seconds ("Your turn: 16 · Hit or Stand").
   */
  cue(prompt: string) {
    this.cueText = prompt;
    this.cueT = 4;
    this.pulse();
  }

  /** The line the dial shows at the top now (a table's prompt for a moment after a cue, else the note). */
  get topLine(): string | null {
    return this.cueT > 0 && this.cueText ? this.cueText : (this.d.note?.() ?? null);
  }

  /** A mission (or keepsake) done (missionfx.ts): the card glows and a gold check stamps onto it. */
  tick() {
    this.stampT = STAMP_S;
    this.pulseT = Math.max(this.pulseT, 1.5);
    this.redrawIn = 0;
    this.cardSig = '';
  }

  /**
   * A mission (or a secret keepsake) done (missionfx.ts): for CELEB_S the face
   * celebrates (gold rings bursting out, sparkles, the keepsake's star, its
   * name and "+$X" sliding in), the watch glows, and the goals card ticks.
   */
  celebrate(c: WatchCelebration) {
    this.celeb = c;
    this.celebT = CELEB_S;
    this.tick();
  }

  /** The celebration now: what it shows and how far into it (s); null when there's none. */
  get celebration(): (WatchCelebration & { t: number }) | null {
    return this.celebT > 0 && this.celeb ? { ...this.celeb, t: CELEB_S - this.celebT } : null;
  }

  /** The goals card is showing (you're looking at the watch). */
  /** The strap's outline round the arm this frame (fitWatch's ring), in the watch's frame. */
  private shapeBand(fit: WatchFit) {
    const g = this.band.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute,
      nor = g.attributes.normal as THREE.BufferAttribute;
    // (CylinderGeometry: two rows, top first, of STRAP_N + 1 points from +Z toward +X.)
    for (let row = 0; row < 2; row++)
      for (let x = 0; x <= STRAP_N; x++) {
        const th = (x / STRAP_N) * Math.PI * 2;
        const r = fit.edge[row][x % STRAP_N];
        const i = row * (STRAP_N + 1) + x;
        pos.setXYZ(i, r * Math.sin(th), row === 0 ? STRAP_W / 2 : -STRAP_W / 2, r * Math.cos(th) - fit.depth);
        nor.setXYZ(i, Math.sin(th), 0, Math.cos(th));
      }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
  }

  get goalsShown() {
    return this.card.visible;
  }

  /** You're looking at it (raised to your eyes). */
  get lookedAt() {
    return this.group.visible && this.awake > 0.6;
  }

  update(dt: number, inXR: boolean) {
    const w = inXR ? this.d.hands.wristPose('left') : null;
    this.group.visible = !!w;
    // The celebration runs its time whether or not you're wearing the watch this frame.
    if (this.celebT > 0 && (this.celebT = Math.max(0, this.celebT - dt)) === 0) this.redrawIn = 0;
    const cel = this.celebration;
    const glow = cel ? celebBeats(cel.t).glow : 0;
    this.glow.visible = glow > 0.01;
    this.glowMat.opacity = glow * 0.9;
    this.glow.scale.setScalar(1 + 0.25 * (cel ? 1 - glow : 0));
    if (!w) {
      this.fit = null;
      return;
    }
    // Worn on the forearm just behind the wrist (not on the hand: it stays put as the wrist bends), the
    // face out of the back of the wrist, the strap fitted round the arm as drawn; the dial turned so it
    // reads like a real watch.
    const head = { p: this.d.camera.getWorldPosition(new THREE.Vector3()), q: this.d.camera.getWorldQuaternion(new THREE.Quaternion()) };
    const fit = (this.fit = fitWatch(w, this.d.forearm?.() ?? null, head, this.fitted));
    this.group.position.copy(fit.p);
    this.group.quaternion.copy(fit.q);
    this.shapeBand(fit);
    this.group.updateMatrixWorld(true);
    const back = fit.back;
    // Raise to wake: brighter (and redrawn more often) when you look at it.
    const eye = this.d.camera.getWorldPosition(new THREE.Vector3());
    const toEye = eye.sub(this.group.position);
    const looking = toEye.length() < 0.7 && toEye.normalize().dot(back) > 0.55;
    this.awake += ((looking ? 1 : 0) - this.awake) * Math.min(1, dt * 8);
    this.faceMat.opacity = 0.45 + 0.55 * this.awake;
    this.pulseT = Math.max(0, this.pulseT - dt);
    this.stampT = Math.max(0, this.stampT - dt);
    if (this.cueT > 0 && (this.cueT -= dt) <= 0) this.redrawIn = 0;
    this.updateCard();
    this.redrawIn -= dt;
    if (this.redrawIn <= 0) {
      // Celebrating: every frame (it's moving); else a few times a second while you look.
      this.redrawIn = cel ? 0 : looking || this.pulseT > 0 ? 0.25 : 2;
      const ahead = this.d.camera.getWorldDirection(new THREE.Vector3());
      this.yaw = dialYaw(dialTwelve(this.group.quaternion), ahead);
      this.draw(looking);
    }
  }

  /** The goals card: fades in as you look at the watch, redrawn when the list (or the glow) changes. */
  private updateCard() {
    const v = this.d.goals?.() ?? null;
    const k = THREE.MathUtils.smoothstep(this.awake, 0.45, 0.85);
    const show = !!v && !!this.cardCtx && k > 0.01 && !this.d.menuOpen?.();
    this.card.visible = show;
    if (!show) return;
    this.cardMat.opacity = k;
    const glow = this.pulseT > 0 ? 0.5 + 0.5 * Math.sin(this.pulseT * 6) : 0;
    const stamp = this.stampT / STAMP_S;
    const sig = JSON.stringify(v) + (this.pulseT > 0 ? Math.round(glow * 4) : '') + (stamp > 0 ? '|' + Math.round(stamp * 12) : '');
    if (sig === this.cardSig) return;
    this.cardSig = sig;
    drawGoalsCard(this.cardCtx!, v!, CARD_PX_W, CARD_PX_H, glow, stamp);
    this.cardTex.needsUpdate = true;
  }

  private draw(bright: boolean) {
    const g = this.ctx;
    const c = FACE / 2;
    g.clearRect(0, 0, FACE, FACE);
    const bg = g.createRadialGradient(c, c * 0.8, 10, c, c, c);
    bg.addColorStop(0, bright ? '#1d1a2a' : '#0e0c14');
    bg.addColorStop(1, '#05040a');
    g.fillStyle = bg;
    g.beginPath();
    g.arc(c, c, c, 0, Math.PI * 2);
    g.fill();
    // A nudge: the rim glows.
    if (this.pulseT > 0) {
      g.strokeStyle = `rgba(255, 215, 122, ${0.45 + 0.45 * Math.sin(this.pulseT * 6)})`;
      g.lineWidth = 10;
      g.beginPath();
      g.arc(c, c, c - 5, 0, Math.PI * 2);
      g.stroke();
    }
    const cel = this.celebration;
    const beats = cel ? celebBeats(cel.t) : null;
    if (cel && beats && beats.show >= 0.999) {
      this.drawCelebration(g, cel, beats);
      this.tex.needsUpdate = true;
      return;
    }
    // Hour ticks.
    g.strokeStyle = '#d4a94e';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.lineWidth = i % 3 === 0 ? 5 : 2;
      g.beginPath();
      g.moveTo(c + Math.sin(a) * (c - 8), c - Math.cos(a) * (c - 8));
      g.lineTo(c + Math.sin(a) * (c - (i % 3 === 0 ? 24 : 16)), c - Math.cos(a) * (c - (i % 3 === 0 ? 24 : 16)));
      g.stroke();
    }
    const note = this.topLine;
    if (note) {
      g.textAlign = 'center';
      g.fillStyle = '#e4e6f2';
      g.font = '600 17px system-ui, "Segoe UI", Roboto, Arial, sans-serif';
      const fitLine = (t: string, w: number) => {
        while (t.length > 4 && g.measureText(t).width > w) t = t.slice(0, -2).trimEnd() + '…';
        return t;
      };
      // A table's prompt: in gold, over two lines where it has a break ("Your turn: 16" / "Hit or Stand").
      const parts = this.cueT > 0 ? note.split(' · ') : [note];
      if (this.cueT > 0) g.fillStyle = '#ffd77a';
      if (parts.length > 1) {
        g.fillText(fitLine(parts[0], 150), c, 34);
        g.fillText(fitLine(parts.slice(1).join(' · '), 186), c, 54);
      } else g.fillText(fitLine(note, 176), c, 44);
    }
    const now = new Date();
    g.textAlign = 'center';
    g.fillStyle = '#f6e7c1';
    g.font = '700 40px Georgia, serif';
    g.fillText(now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), c, 82);
    g.fillStyle = '#d4a94e';
    g.font = '600 28px Georgia, serif';
    g.fillText('$' + Math.round(this.d.chips()).toLocaleString('en-US'), c, 118);
    // Friends: a coloured pip round the dial toward each of them (pointing their way in
    // the world: see dialYaw; ahead = 12 when the dial is upright), then the nearest with
    // an arrow, distance and where they are (up to seven friends: the nearest two and
    // "+N more" when there are more than three).
    const all = [...this.d.friends()].sort((a, b) => a.distance - b.distance);
    for (const f of all) {
      const a = -f.bearing - this.yaw;
      g.fillStyle = f.color;
      g.beginPath();
      g.arc(c + Math.sin(a) * (c - 32), c - Math.cos(a) * (c - 32), 5, 0, Math.PI * 2);
      g.fill();
    }
    const fr = all.length > 3 ? all.slice(0, 2) : all;
    if (all.length > 3) {
      g.textAlign = 'center';
      g.fillStyle = '#b9a77e';
      g.font = 'italic 18px Georgia, serif';
      g.fillText(`+${all.length - 2} more`, c, 150 + 2 * 34 - 4);
    }
    fr.forEach((f, i) => {
      const y = 150 + i * 34;
      const ax = 62;
      g.save();
      g.translate(ax, y - 8);
      g.rotate(-f.bearing - this.yaw);
      g.fillStyle = f.color;
      g.beginPath();
      g.moveTo(0, -12);
      g.lineTo(8, 8);
      g.lineTo(0, 3);
      g.lineTo(-8, 8);
      g.closePath();
      g.fill();
      g.restore();
      g.textAlign = 'left';
      g.fillStyle = f.talking ? '#ffffff' : '#e8dcc0';
      g.font = '600 20px Georgia, serif';
      const where = f.distance < 25 ? `${Math.round(f.distance)} m` : f.area ?? `${Math.round(f.distance)} m`;
      g.fillText(`${f.name.slice(0, 7)} ${where}`, ax + 16, y);
    });
    if (!fr.length) {
      g.textAlign = 'center';
      g.fillStyle = '#9c8f74';
      g.font = 'italic 18px Georgia, serif';
      g.fillText('tap for menu', c, 176);
    }
    // How drunk you are: five little glasses filling in, low on the dial (red while you're sick).
    const bz = this.d.buzz?.();
    if (bz && (bz.level > 0.15 || bz.sick)) {
      const gl = meterGlasses(bz.level);
      const w = 14,
        gap = 6,
        h = 18,
        y0 = 196;
      const x0 = c - (gl.length * w + (gl.length - 1) * gap) / 2;
      gl.forEach((f, i) => {
        const x = x0 + i * (w + gap);
        g.fillStyle = bz.sick ? '#d0605a' : '#e8b860';
        if (f > 0) g.fillRect(x + 1.5, y0 + h - 1.5 - (h - 3) * f, w - 3, (h - 3) * f);
        g.strokeStyle = '#d4a94e';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, y0);
        g.lineTo(x + 2, y0 + h);
        g.lineTo(x + w - 2, y0 + h);
        g.lineTo(x + w, y0);
        g.stroke();
      });
      // The luck it brings (rules/luck.ts): "luck" to the left of the glasses, "+30%" to the right.
      if (bz.luck && bz.luck > 0) {
        g.fillStyle = '#9fd28a';
        g.font = '600 15px Georgia, serif';
        g.textAlign = 'right';
        g.fillText('luck', x0 - 6, y0 + h - 3);
        g.textAlign = 'left';
        g.fillText(`+${bz.luck}%`, x0 + gl.length * (w + gap) - gap + 6, y0 + h - 3);
      }
    }
    // The build's version, small, at the bottom of the dial.
    g.textAlign = 'center';
    g.fillStyle = '#7d6f55';
    g.font = '600 15px Georgia, serif';
    g.fillText(VERSION, c, FACE - 20);
    // The celebration fading back to the dial: drawn over it, thinning out.
    if (cel && beats) {
      g.save();
      g.globalAlpha = beats.show;
      this.drawCelebration(g, cel, beats);
      g.restore();
    }
    this.tex.needsUpdate = true;
  }

  /** The face celebrating a mission: gold rings, sparkles, the keepsake's star, its name, "+$X". */
  private drawCelebration(g: CanvasRenderingContext2D, cel: WatchCelebration & { t: number }, b: ReturnType<typeof celebBeats>) {
    const c = FACE / 2;
    const gold = cel.secret ? '#d9b8ff' : '#ffd76a';
    const rgb = cel.secret ? '217, 184, 255' : '255, 215, 106';
    // A warm wash over the dial, and the rim lit.
    const bg = g.createRadialGradient(c, c, 8, c, c, c);
    bg.addColorStop(0, `rgba(${rgb}, ${0.32 * b.glow + 0.1})`);
    bg.addColorStop(0.6, 'rgba(20, 14, 8, 0.92)');
    bg.addColorStop(1, 'rgba(8, 6, 4, 0.96)');
    g.fillStyle = bg;
    g.beginPath();
    g.arc(c, c, c, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = `rgba(${rgb}, ${0.55 + 0.45 * b.glow})`;
    g.lineWidth = 10;
    g.beginPath();
    g.arc(c, c, c - 5, 0, Math.PI * 2);
    g.stroke();
    // Two rings bursting out from the middle.
    for (let j = 0; j < 2; j++) {
      const k = b.rings[j],
        w = j ? 5 : 9;
      if (k <= 0 || k >= 1) continue;
      g.strokeStyle = `rgba(${rgb}, ${0.95 * (1 - k)})`;
      g.lineWidth = w * (1 - k * 0.5);
      g.beginPath();
      g.arc(c, c, 14 + k * (c - 18), 0, Math.PI * 2);
      g.stroke();
    }
    // Sparkles flying out and twinkling: four-point stars round the dial.
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + i * 0.37;
      const r = (0.25 + 0.6 * ease(b.sparkle) * (0.75 + 0.25 * ((i * 7) % 4) / 3)) * c;
      const tw = 0.5 + 0.5 * Math.sin(cel.t * 14 + i * 2.1);
      const size = (3 + (i % 3) * 2.2) * (1 - 0.6 * b.sparkle) * (0.6 + 0.4 * tw);
      if (size < 0.6) continue;
      const x = c + Math.cos(a) * r,
        y = c + Math.sin(a) * r;
      g.fillStyle = i % 4 === 0 ? '#ffffff' : gold;
      g.beginPath();
      g.moveTo(x, y - size * 2.2);
      g.lineTo(x + size * 0.5, y - size * 0.5);
      g.lineTo(x + size * 2.2, y);
      g.lineTo(x + size * 0.5, y + size * 0.5);
      g.lineTo(x, y + size * 2.2);
      g.lineTo(x - size * 0.5, y + size * 0.5);
      g.lineTo(x - size * 2.2, y);
      g.lineTo(x - size * 0.5, y - size * 0.5);
      g.closePath();
      g.fill();
    }
    // The keepsake's star, popping in.
    if (b.icon > 0.01) {
      g.save();
      g.translate(c, 66);
      g.scale(b.icon, b.icon);
      g.rotate((1 - Math.min(1, b.icon)) * 0.8);
      g.fillStyle = gold;
      g.shadowColor = `rgba(${rgb}, 0.9)`;
      g.shadowBlur = 14;
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 11 : 27;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      g.restore();
    }
    g.textAlign = 'center';
    // The name, sliding up into place (two lines at most), and what it paid under it.
    if (b.name > 0.01) {
      g.save();
      g.globalAlpha *= b.name;
      g.fillStyle = '#f6ecd2';
      g.font = '700 23px Georgia, serif';
      const lines = splitTwo(g, cel.name, 190);
      const dy = (1 - b.name) * 34;
      lines.forEach((l, i) => g.fillText(l, c, 124 + dy + i * 26 - (lines.length - 1) * 8));
      g.restore();
    }
    if (cel.reward > 0 && b.reward > 0.01) {
      g.save();
      g.globalAlpha *= b.reward;
      g.fillStyle = gold;
      g.shadowColor = `rgba(${rgb}, 0.8)`;
      g.shadowBlur = 10;
      g.font = '800 40px Georgia, serif';
      g.fillText('+$' + Math.round(cel.reward).toLocaleString('en-US'), c, 192 + (1 - b.reward) * 40);
      g.restore();
    } else if (cel.secret && b.reward > 0.01) {
      g.save();
      g.globalAlpha *= b.reward;
      g.fillStyle = gold;
      g.font = 'italic 600 20px Georgia, serif';
      g.fillText('secret', c, 190 + (1 - b.reward) * 30);
      g.restore();
    }
  }
}

/** Up to two lines that fit `w` (the second cut short with "…" if it must). */
function splitTwo(g: CanvasRenderingContext2D, text: string, w: number): string[] {
  if (g.measureText(text).width <= w) return [text];
  const words = text.split(' ');
  let a = '';
  let i = 0;
  for (; i < words.length; i++) {
    const t = a ? a + ' ' + words[i] : words[i];
    if (g.measureText(t).width > w && a) break;
    a = t;
  }
  let b = words.slice(i).join(' ');
  while (b.length > 4 && g.measureText(b).width > w) b = b.slice(0, -2).trimEnd() + '…';
  return b ? [a, b] : [a];
}

/** A soft round glow (a radial gradient, white: tinted by the material). */
let halo: THREE.Texture | null = null;
function haloTexture(): THREE.Texture | null {
  if (halo) return halo;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  if (!g) return null;
  const gr = g.createRadialGradient(32, 32, 6, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  halo = new THREE.CanvasTexture(cv);
  halo.colorSpace = THREE.SRGBColorSpace;
  return halo;
}
