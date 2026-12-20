import * as THREE from 'three';
import { PosedHand } from './posedhand';
import { HELD_FIT } from './heldfit';
import type { FingerPose } from './fingers';
import { ACTS, ActClock, actKeys, clampReach, copyPose, defaultTarget, guardPose, lerpPose, newPose, readyPose, restPose, samplePose, type HandAct, type HandPose, type Side } from './fpactions';

/**
 * Your hands on a screen (a phone above all; desktop too, when it's on): the
 * same hand models you see in VR, resting at the bottom of the view and
 * following it with a touch of lag and a bob as you walk, and acting out what
 * you do (fpactions.ts): a slap swung into a cheek, punches, reaching for a
 * glass and closing on it, bringing it to your lips, throwing it, handing it
 * over, high fives, pressing things. Blows, grabs and throws happen when the
 * hand gets there (the move's contact), not when you press the button.
 *
 * The body's arms (selfbody.ts) reach these hands as they do your controllers
 * in VR, and while a move plays the hands go to your friends too (main.ts
 * hands/wrists), so they see your arm swing.
 */

export interface FpHandsDeps {
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  /** What you hold on a screen (a child of the camera), if anything. */
  held: () => THREE.Object3D | null;
  /** Walking speed (m/s), for the bob. */
  speed: () => number;
  /** Guard up (fight, blocking). */
  guard: () => boolean;
}

/** A thing in the hand: its box (in its own frame), measured once. */
interface Fit {
  c: THREE.Vector3;
  half: THREE.Vector3;
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _box = new THREE.Box3();

/** Rotation whose Z is `f` and X is `n` (made square to it). */
function basisQ(f: THREE.Vector3, n: THREE.Vector3, out: THREE.Quaternion) {
  _z.copy(f).normalize();
  _x.copy(n).addScaledVector(_z, -n.dot(_z)).normalize();
  _y.crossVectors(_z, _x);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

interface HandState {
  side: Side;
  posed: PosedHand;
  /** This frame's pose (camera frame) and the base it moves from (rest, guard, or round what it holds). */
  pose: HandPose;
  base: HandPose;
  rest: HandPose;
  guard: HandPose;
  /** The model's own frame (fingers, palm) inverted, and its palm centre (hand space): from the rest joints. */
  qModelInv: THREE.Quaternion | null;
  palmAt: THREE.Vector3;
  /** Finger pose last set on the model (only re-posed when it changes). */
  shown: FingerPose;
  /** World wrist pose this frame. */
  wristP: THREE.Vector3;
  wristQ: THREE.Quaternion;
  guardK: number;
  /** 0: lowered out of view (only a stride's swing peeks in); 1: up in view (acting, guarding, holding). */
  up: number;
  /** Scratch: the lowered pose. */
  low: HandPose;
  /** 0..1: up and ready, aimed where your finger is on someone (touchfight.ts). */
  ready: number;
  readyPose: HandPose;
}

export class FpHands {
  /** On for this device (the phone; desktop when chosen). */
  enabled = false;
  /** Shown this frame (enabled, on foot or at a game, not in VR or a cutscene). */
  visible = false;
  private hands: Record<Side, HandState>;
  private clock = new ActClock();
  private keys: Parameters<typeof actKeys>[4] = [];
  private nKeys = 0;
  /** The move's target (camera frame), and where it was in the world (for a grab's carry-in). */
  private target = new THREE.Vector3();
  private targetWorld = new THREE.Vector3();
  /** Camera orientation the hands hang from, lagging a touch. */
  private lagQ = new THREE.Quaternion();
  private lagInit = false;
  private camP = new THREE.Vector3();
  private camQ = new THREE.Quaternion();
  private bob = 0;
  private view = { halfW: 0.6, halfH: 0.6 };
  /** How wide the swings out to the side go (narrower on a phone held upright). */
  private get lat() {
    return Math.min(1, this.view.halfW / 0.85);
  }
  /** A finger on someone (phone): this hand up and ready, aimed at this spot (world), following the finger. */
  private readySide: Side | null = null;
  private readyWorld = new THREE.Vector3();
  private readyCam = new THREE.Vector3(0, -0.05, -0.6);
  private fits = new WeakMap<THREE.Object3D, Fit>();
  /** Carrying: the held thing moves with the hand for a move (from its hold spot by the hand's offset). */
  private carry: { obj: THREE.Object3D; at: THREE.Vector3; from: THREE.Vector3 } | null = null;
  /** A grab: the thing comes from where it stood to where it's held. */
  private carryIn: { obj: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3; t: number } | null = null;

  constructor(private d: FpHandsDeps) {
    const make = (side: Side): HandState => {
      const posed = new PosedHand(side === 'l' ? 'left' : 'right');
      // (Named: the zone culling hides unnamed groups by where they were made, and these go everywhere with you.)
      posed.root.name = side === 'l' ? 'fp-hand-left' : 'fp-hand-right';
      posed.root.userData.noLand = true;
      posed.root.visible = false;
      posed.root.renderOrder = 2;
      d.scene.add(posed.root);
      return { side, posed, pose: newPose(), base: newPose(), rest: newPose(), guard: newPose(), qModelInv: null, palmAt: new THREE.Vector3(), shown: [-1, -1, -1, -1, -1], wristP: new THREE.Vector3(), wristQ: new THREE.Quaternion(), guardK: 0, up: 0, low: newPose(), ready: 0, readyPose: newPose() };
    };
    this.hands = { l: make('l'), r: make('r') };
  }

  setSkin(c: THREE.Color) {
    this.hands.l.posed.setColor(c);
    this.hands.r.posed.setColor(c);
  }

  /**
   * Your finger's on someone (touchfight.ts): this hand comes up, ready,
   * aimed at `at` (world; call again as the finger moves and it follows).
   * null: it goes back down.
   */
  ready(side: Side | null, at?: THREE.Vector3 | null) {
    this.readySide = side;
    if (side && at) this.readyWorld.copy(at);
  }

  /** The hand that's up and ready, if one is. */
  get readying(): Side | null {
    return this.visible ? this.readySide : null;
  }

  /** How far up (0..1) a hand's ready pose is (tests, the headless check). */
  readyAmount(side: Side) {
    return this.hands[side].ready;
  }

  /** A move is playing. */
  get acting() {
    return this.clock.busy;
  }

  /** The move playing, and which hand. */
  get act(): { kind: HandAct; side: Side } | null {
    return this.clock.kind ? { kind: this.clock.kind, side: this.clock.side } : null;
  }

  /**
   * Act something out. `target` (world) is where the palm goes (clamped to
   * arm's length); `onContact` runs once when the hand gets there. False if
   * the hands aren't showing (do it straight away instead).
   */
  play(kind: HandAct, o: { target?: THREE.Vector3 | null; side?: Side; onContact?: (() => void) | null; rate?: number } = {}): boolean {
    if (!this.visible) return false;
    // (A hand that was up and ready: this move takes over; the other goes down.)
    this.readySide = null;
    const holding = !!this.d.held();
    const spec = ACTS[kind];
    // Something in your right hand: the other hand slaps, punches, presses, waves.
    let side: Side = o.side ?? spec.side;
    if (holding && !spec.carries && side === 'r' && kind !== 'grab') side = 'l';
    this.syncCamera();
    if (o.target) {
      this.targetWorld.copy(o.target);
      this.toCamera(o.target, this.target);
      // A head's centre given: the blow lands on its near side (a slap or hook on the cheek your hand comes from).
      const sx = side === 'r' ? 1 : -1;
      if (kind === 'slap' || kind === 'hook') this.target.add(_v.set(sx * 0.045, -0.03, 0.06));
      else if (kind === 'jab' || kind === 'uppercut') this.target.add(_v.set(0, kind === 'uppercut' ? -0.1 : -0.02, 0.09));
      clampReach(this.target);
    } else {
      defaultTarget(kind, side, this.target);
      this.toWorld(this.target, this.targetWorld);
    }
    let hit = o.onContact ?? null;
    if (kind === 'grab' && hit) {
      const go = hit;
      const from = this.targetWorld.clone();
      hit = () => {
        go();
        const obj = this.d.held();
        if (obj) this.startCarryIn(obj, from);
      };
    }
    this.endCarry();
    this.clock.start(kind, side, hit, o.rate ?? 1);
    const h = this.hands[side];
    this.computeBase(h);
    this.nKeys = actKeys(kind, side, h.base, this.target, this.keys, this.lat);
    // Carrying it along: from its hold spot, by however far the hand moves.
    const obj = this.d.held();
    if (spec.carries && obj && side === 'r') this.carry = { obj, at: obj.position.clone(), from: h.base.p.clone() };
    return true;
  }

  /** Lets a move's contact happen now and stops it (leaving a game, entering VR). */
  stop() {
    this.clock.stop();
    this.endCarry();
  }

  private endCarry() {
    const c = this.carry;
    this.carry = null;
    if (c && c.obj.parent === this.d.camera) c.obj.position.copy(c.at);
  }

  private startCarryIn(obj: THREE.Object3D, fromWorld: THREE.Vector3) {
    if (obj.parent !== this.d.camera) return;
    const from = this.d.camera.worldToLocal(fromWorld.clone());
    this.carryIn = { obj, from, to: obj.position.clone(), t: 0 };
    obj.position.copy(from);
  }

  private syncCamera() {
    const cam = this.d.camera;
    cam.updateWorldMatrix(true, false);
    cam.matrixWorld.decompose(this.camP, this.camQ, _v);
  }

  /** World → the hands' camera frame (the lagging one). */
  private toCamera(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).sub(this.camP).applyQuaternion(_q.copy(this.lagInit ? this.lagQ : this.camQ).invert());
  }

  private toWorld(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).applyQuaternion(this.lagInit ? this.lagQ : this.camQ).add(this.camP);
  }

  /** The hand's base this frame: at rest, guard up, or round what it holds. */
  private computeBase(h: HandState) {
    restPose(h.side, this.view, h.rest);
    // The walk's bob: a little up-and-down and sway, opposite in each hand.
    const sp = Math.min(1, this.d.speed() / 1.4);
    const s = h.side === 'r' ? 1 : -1;
    h.rest.p.y += Math.sin(this.bob * 2) * 0.008 * sp;
    h.rest.p.x += Math.sin(this.bob) * 0.006 * sp * s;
    h.rest.p.z += Math.cos(this.bob) * 0.012 * sp * s;
    // At rest the hands are down by your sides, out of view (no arms held out in front): walking, each swings
    // forward in turn with your stride so its fingers just show at the bottom edge. Acting, guarding or holding
    // something brings the hand up (h.up).
    if (h.up < 0.999) {
      const low = h.low;
      copyPose(low, h.rest);
      const d = -h.rest.p.z;
      const swing = sp * Math.max(0, Math.sin(this.bob + (h.side === 'r' ? 0 : Math.PI)));
      low.p.y = -this.view.halfH * d - 0.13 + 0.085 * swing;
      low.p.z = h.rest.p.z + 0.04 - 0.05 * swing;
      low.fwd.set(-s * 0.08, -0.25 + 0.3 * swing, -1).normalize();
      lerpPose(h.base, low, h.rest, h.up);
    } else copyPose(h.base, h.rest);
    // Up and ready, aimed where your finger is on someone.
    if (h.ready > 0.001) {
      readyPose(h.side, this.readyCam, this.view, h.readyPose);
      lerpPose(h.base, h.base, h.readyPose, h.ready);
    }
    if (h.side === 'r') {
      const obj = this.d.held();
      if (obj && obj.parent === this.d.camera) this.gripPose(obj, h.base);
    }
    if (h.guardK > 0.001) {
      guardPose(h.side, h.guard);
      lerpPose(h.base, h.base, h.guard, h.guardK);
    }
  }

  /** Round a thing held in front of you (camera child): from its right side, fingers round the front. */
  private gripPose(obj: THREE.Object3D, out: HandPose) {
    let fit = this.fits.get(obj);
    if (!fit) {
      obj.updateWorldMatrix(true, true);
      _box.setFromObject(obj, true);
      const inv = _m.copy(obj.matrixWorld).invert();
      const c = _box.getCenter(new THREE.Vector3()).applyMatrix4(inv);
      const sc = obj.getWorldScale(_v);
      const half = _box.getSize(new THREE.Vector3()).multiplyScalar(0.5).divide(sc);
      fit = { c, half };
      // (An empty group measures nothing: a glass-sized guess.)
      if (!Number.isFinite(c.x) || half.lengthSq() < 1e-6 || half.length() > 1) fit = { c: new THREE.Vector3(0, 0.06, 0), half: new THREE.Vector3(0.04, 0.06, 0.04) };
      this.fits.set(obj, fit);
    }
    // In the camera's frame: the thing's own axes as it's held this frame.
    const r = Math.min(0.06, Math.max(fit.half.x, fit.half.z));
    _q2.copy(obj.quaternion);
    // (Carried along by a move, it's held where it was when the move began: the move is the hand's, not the glass's.)
    const at = this.carry?.obj === obj ? this.carry.at : obj.position;
    out.p.set(fit.c.x + r + 0.012, fit.c.y - Math.min(fit.half.y * 0.25, 0.02), fit.c.z + 0.01).applyQuaternion(_q2).add(at);
    out.fwd.set(-0.55, 0.12, -0.8).normalize().applyQuaternion(_q2);
    out.palm.set(-1, 0, 0.15).normalize().applyQuaternion(_q2);
    out.palm.addScaledVector(out.fwd, -out.palm.dot(out.fwd)).normalize();
    const f: FingerPose = [0.5, 0.55 + Math.min(0.3, (0.05 - r) * 4), 0.6, 0.66, 0.7];
    for (let i = 0; i < 5; i++) out.fingers[i] = f[i];
  }

  update(dt: number, show: boolean) {
    this.visible = this.enabled && show;
    // Held things pulled into view while the hands show (heldfit.ts).
    HELD_FIT.on = this.visible;
    if (!this.visible) {
      if (this.clock.busy) this.stop();
      this.readySide = null;
      this.hands.l.ready = this.hands.r.ready = 0;
      if (this.carryIn) {
        this.carryIn.obj.position.copy(this.carryIn.to);
        this.carryIn = null;
      }
      this.hands.l.posed.root.visible = this.hands.r.posed.root.visible = false;
      this.lagInit = false;
      return;
    }
    const cam = this.d.camera;
    // The view's size at 1 m: the hands sit inside it whatever the screen's shape.
    const halfH = Math.tan((cam.fov * Math.PI) / 360);
    this.view.halfH = halfH;
    this.view.halfW = halfH * cam.aspect;
    this.syncCamera();
    if (!this.lagInit) {
      this.lagQ.copy(this.camQ);
      this.lagInit = true;
    } else this.lagQ.slerp(this.camQ, 1 - Math.exp(-dt * 22));
    this.bob += dt * Math.min(1, this.d.speed() / 1.4) * 9;
    // A grab's thing coming in from where it stood.
    const ci = this.carryIn;
    if (ci) {
      ci.t += dt / 0.22;
      if (ci.obj.parent !== cam) this.carryIn = null;
      else {
        const k = Math.min(1, ci.t);
        ci.obj.position.lerpVectors(ci.from, ci.to, k * k * (3 - 2 * k));
        if (k >= 1) this.carryIn = null;
      }
    }
    const guard = this.d.guard();
    if (this.readySide) clampReach(this.toCamera(this.readyWorld, this.readyCam));
    for (const side of ['l', 'r'] as const) {
      const h = this.hands[side];
      h.guardK += ((guard ? 1 : 0) - h.guardK) * Math.min(1, dt * 14);
      // Up for an action (this hand's), guard, or holding something; down again a moment after.
      const held = side === 'r' && !!this.d.held()?.parent && this.d.held()!.parent === cam;
      const isReady = this.readySide === side && !(this.clock.busy && this.clock.side === side);
      h.ready += ((isReady ? 1 : 0) - h.ready) * Math.min(1, dt * (isReady ? 14 : 6));
      const wantUp = guard || held || isReady || (this.clock.busy && this.clock.side === side) ? 1 : 0;
      h.up += (wantUp - h.up) * Math.min(1, dt * (wantUp > h.up ? 14 : 3.5));
      this.computeBase(h);
      copyPose(h.pose, h.base);
    }
    // The move: its hand along its keys (from the base as it is now, so walking carries it).
    if (this.clock.busy) {
      const side = this.clock.side;
      const h = this.hands[side];
      const t = this.clock.t + dt * this.clock.rate;
      this.nKeys = actKeys(this.clock.kind!, side, h.base, this.target, this.keys, this.lat);
      samplePose(this.keys, this.nKeys, Math.min(t, ACTS[this.clock.kind!].dur), h.pose);
      const c = this.carry;
      if (c) {
        if (c.obj.parent !== cam) this.carry = null;
        else c.obj.position.copy(c.at).add(_w.copy(h.pose.p).sub(c.from));
      }
      if (!this.clock.step(dt)) this.endCarry();
    }
    for (const side of ['l', 'r'] as const) this.place(this.hands[side]);
  }

  /** Puts the model where its pose says (palm centre on the spot, fingers and palm turned), and poses its fingers. */
  private place(h: HandState) {
    const ph = h.posed;
    if (!ph.ready) {
      ph.root.visible = false;
      return;
    }
    if (!h.qModelInv) {
      const w = ph.joint('wrist'),
        m = ph.joint('middle-finger-phalanx-proximal'),
        i = ph.joint('index-finger-phalanx-proximal'),
        pk = ph.joint('pinky-finger-phalanx-proximal');
      if (!w || !m || !i || !pk) return;
      const f0 = m.p.clone().sub(w.p).normalize();
      const n0 = new THREE.Vector3(0, -1, 0).applyQuaternion(w.q);
      h.qModelInv = basisQ(f0, n0, new THREE.Quaternion()).invert();
      // The palm's centre: most of the way to the knuckles, on the skin.
      h.palmAt.copy(w.p).lerp(_v.copy(i.p).add(pk.p).multiplyScalar(0.5), 0.6).addScaledVector(n0, 0.018);
    }
    ph.holder.position.set(0, 0, 0);
    ph.holder.quaternion.identity();
    // World orientation: the lagging camera, then the pose's frame, less the model's own.
    basisQ(h.pose.fwd, h.pose.palm, _q).premultiply(this.lagQ).multiply(h.qModelInv);
    ph.root.quaternion.copy(_q);
    this.toWorld(h.pose.p, _w);
    ph.root.position.copy(_w).sub(_v.copy(h.palmAt).applyQuaternion(_q));
    ph.root.visible = true;
    // Fingers only when they change (posing allocates a little).
    let moved = false;
    for (let i = 0; i < 5; i++) if (Math.abs(h.shown[i] - h.pose.fingers[i]) > 0.02) moved = true;
    if (moved) {
      for (let i = 0; i < 5; i++) h.shown[i] = h.pose.fingers[i];
      ph.setPose(h.shown);
    }
    ph.root.updateMatrixWorld(true);
    const w = ph.joint('wrist');
    if (w) {
      h.wristQ.copy(_q).multiply(w.q);
      h.wristP.copy(w.p).applyQuaternion(_q).add(ph.root.position);
    }
  }

  /** A hand's wrist (world) for the body's arm to reach, while shown. */
  wrist(side: Side): { p: THREE.Vector3; q: THREE.Quaternion } | null {
    const h = this.hands[side];
    return this.visible && h.posed.root.visible && h.qModelInv ? { p: h.wristP, q: h.wristQ } : null;
  }

  /** The hand acting now, for friends to see (null: hands at rest, their avatar's own arms do). */
  syncSide(): Side | null {
    const k = this.clock.kind;
    return k && ACTS[k].sync && this.visible ? this.clock.side : null;
  }

  /** For friends (session hands): the acting hand's wrist position, the other null; null at rest. */
  syncHands(): { l: THREE.Vector3 | null; r: THREE.Vector3 | null } | null {
    const s = this.syncSide();
    const w = s ? this.wrist(s) : null;
    if (!s || !w) return null;
    return s === 'l' ? { l: w.p, r: null } : { l: null, r: w.p };
  }

  /** For friends (session wrists): the acting hand's wrist pose, so they see the real hand there. */
  syncWrists(): { l: { p: THREE.Vector3; q: THREE.Quaternion } | null; r: { p: THREE.Vector3; q: THREE.Quaternion } | null } | null {
    const s = this.syncSide();
    const w = s ? this.wrist(s) : null;
    if (!s || !w) return null;
    return s === 'l' ? { l: w, r: null } : { l: null, r: w };
  }

  /** A hand's finger pose as shown. */
  fingers(side: Side): FingerPose {
    return this.hands[side].pose.fingers;
  }

  dispose() {
    for (const h of [this.hands.l, this.hands.r]) h.posed.root.removeFromParent();
  }
}
