import * as THREE from 'three';
import { controllerPose, handTrackPose, handTrackWrist, OPEN, type FingerPose } from './fingers';
import { PALM } from './net/embody';
import { GRIP_HOLD, PosedHand } from './posedhand';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/examples/jsm/webxr/XRHandModelFactory.js';
import { replyPrompt } from './replyhud';

/**
 * VR hands: shows the real Quest controller (or tracked hand) models and lets
 * you grab things. Grip button (controllers) or a pinch near an object (hands)
 * grabs; letting go releases. Things you can grab: roulette chips from your
 * rack, the classic slot's lever, glasses from the bar.
 */

export interface Hand {
  index: number;
  grip: THREE.Group;
  ctrl: THREE.Group;
  held: Grabbable | null;
  /** Object attached to the hand while held (a chip, a glass). */
  carried: THREE.Object3D | null;
  pos: THREE.Vector3;
}

export interface Grabbable {
  /** World-space point and reach radius. */
  at(): THREE.Vector3;
  radius: number;
  enabled?(): boolean;
  /**
   * Taken between finger and thumb (small things: a chip off a stack): reach is
   * also measured from the pinch point, not only the palm, and it follows the
   * pinch while held (drag and release get the pinch point).
   */
  pinch?: boolean;
  /** Among grabbables in reach, a higher priority wins before distance (the wallet tray over the rail). */
  priority?: number;
  /** Return an object to carry in the hand, 'drag' to keep receiving positions, or null to refuse. */
  grab(hand: Hand): THREE.Object3D | 'drag' | null;
  drag?(hand: Hand, pos: THREE.Vector3): void;
  release?(hand: Hand, pos: THREE.Vector3, carried: THREE.Object3D | null): void;
  /**
   * Sticky (your roller bag): once taken it stays in the hand until you let go on purpose: a
   * controller's grip let go for STICK.gripOff s (a dip and squeeze again keeps it), a tracked
   * hand opened out flat for STICK.openFor s (a loosened grip or a pinch ending doesn't), and a
   * hand lost from tracking never drops it (see Hands.lostFor).
   */
  sticky?: boolean;
  /** Sticky: the grip squeezed again on it while it's already in that hand. */
  regrip?(hand: Hand): void;
  /** Sticky: the hand holding it went away (a controller or hand source disconnected): instead of a release. */
  detach?(hand: Hand): void;
}

/** Letting go of something sticky (Grabbable.sticky), and riding out a hand lost from tracking (s). */
export const STICK = {
  /** A controller's grip let go of for this long drops it (a momentary dip doesn't). */
  gripOff: 0.25,
  /** A tracked hand open (clearlyOpen) for this long drops it. */
  openFor: 0.3,
  /** Something held by a hand gesture (fist or pinch, not sticky) is kept this long through a tracking dropout. */
  lostGrace: 0.5,
  /** Something sticky back in view after longer than this out of it (s): it stays until the hand's closed on it again. */
  relost: 1,
};

/** A tracked hand clearly open (every finger out, not a loosened grip): index..pinky curls (FingerPose order, thumb first). */
export function clearlyOpen(f: ArrayLike<number>): boolean {
  const c = (f[1] + f[2] + f[3] + f[4]) / 4;
  return c < 0.3 && Math.max(f[1], f[2], f[3], f[4]) < 0.45;
}

/**
 * The free hand nearest a point (something handed to you: the front desk's key card): a hand
 * holding something (your bag in the right) is skipped, so it goes to the other. Null: both busy.
 */
export function nearestFreeHand<H extends Pick<Hand, 'held' | 'ctrl'>>(hands: readonly H[], at: THREE.Vector3, reach: (h: H) => THREE.Vector3): H | null {
  let best: H | null = null,
    bd = Infinity;
  for (const h of hands) {
    if (h.held || h.ctrl.userData.connected === false) continue;
    const d = reach(h).distanceTo(at);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

/** WebXR joint names of the five fingertips, thumb first (the order of a FingerPose). */
export const TIPS = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const;

const _hp = new THREE.Vector3();
const _hq = new THREE.Quaternion();
const _gp = new THREE.Vector3();
const [_gw, _gm, _gi, _gk, _ga, _gf, _gx, _gy] = [0, 0, 0, 0, 0, 0, 0, 0].map(() => new THREE.Vector3());

export class Hands {
  readonly hands: Hand[] = [];
  private models: THREE.Object3D[] = [];
  private handModels: THREE.Object3D[] = [];
  private handSpaces: THREE.Group[] = [];
  private stands: THREE.Object3D[] = [];
  /** Your hands, seated on the controllers (see posedhand.ts). */
  readonly posed = { left: new PosedHand('left'), right: new PosedHand('right') };
  /** Skin for the hand-tracking mesh too. */
  readonly skin = new THREE.MeshStandardMaterial({ color: 0xd9a17e, roughness: 0.62, side: THREE.DoubleSide });
  private controllersShown = false;

  /** Show the plastic controllers instead of hands (off by default: hands replace them). */
  showControllers(v: boolean) {
    this.controllersShown = v;
    for (const m of this.models) m.visible = v;
    for (const st of this.stands) if (!v) st.visible = false;
  }

  /** Matches your hands to your avatar's skin. */
  setSkin(c: THREE.Color) {
    this.posed.left.setColor(c);
    this.posed.right.setColor(c);
    this.skin.color.copy(c);
  }

  /** Is this side's hand followed by hand tracking (no controller)? */
  tracked(side: 'left' | 'right') {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    return !!hs?.joints?.['wrist']?.visible;
  }

  /**
   * Where a hand is (world) into `out`: the middle of the palm from hand-tracking joints when
   * tracked (some runtimes give hands no grip pose at all), else the controller's grip.
   * False if the hand isn't anywhere.
   */
  palmPos(h: Hand, out: THREE.Vector3): boolean {
    const side = h.ctrl.userData.handedness === 'left' ? 'left' : 'right';
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints;
    const w = j?.['wrist'];
    if (w?.visible) {
      w.getWorldPosition(out);
      const m = j!['middle-finger-phalanx-proximal'];
      if (m?.visible) out.lerp(m.getWorldPosition(_hp), 0.5);
      return true;
    }
    h.grip.updateMatrixWorld(true);
    out.setFromMatrixPosition(h.grip.matrixWorld);
    return out.lengthSq() > 0;
  }

  /**
   * Tracked joints of a hand (hand tracking only), world positions into `out` by WebXR joint
   * name: those asked for that are tracked this frame. False when the hand isn't tracked.
   */
  joints(side: 'left' | 'right', names: readonly string[], out: Record<string, THREE.Vector3>): boolean {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints;
    const on = !!j?.['wrist']?.visible;
    for (const n of names) {
      const o = on ? j![n] : undefined;
      if (o?.visible) o.getWorldPosition((out[n] ??= new THREE.Vector3()));
      else delete out[n];
    }
    return on;
  }

  /** Your index fingertip (world), from hand tracking or the hand on the controller. */
  fingertip(side: 'left' | 'right'): THREE.Vector3 | null {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints?.['index-finger-tip'];
    if (j?.visible) return j.getWorldPosition(new THREE.Vector3());
    const ph = this.posed[side];
    if (!ph.visible || !ph.ready) return null;
    return ph.jointWorld('index-finger-tip');
  }

  /**
   * All five fingertips (world, thumb first) into `out`, and which are known into `has`.
   * Returns where they came from: 'hand' (hand tracking: the real joints), 'ctrl' (the hand
   * posed on a controller from its touch sensors), or null (no hand). No allocation.
   */
  fingertips(side: 'left' | 'right', out: THREE.Vector3[], has: boolean[]): 'hand' | 'ctrl' | null {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const joints = hs?.joints;
    if (joints?.['wrist']?.visible) {
      for (let i = 0; i < 5; i++) {
        const j = joints[TIPS[i]];
        has[i] = !!j?.visible;
        if (has[i]) j!.getWorldPosition(out[i]);
      }
      return 'hand';
    }
    const ph = this.posed[side];
    if (!ph.visible || !ph.ready) {
      for (let i = 0; i < 5; i++) has[i] = false;
      return null;
    }
    for (let i = 0; i < 5; i++) has[i] = !!ph.jointWorld(TIPS[i], out[i]);
    return 'ctrl';
  }

  /** A controller hand's finger pose set by what it's doing (the fretting hand's chord shape, a pick): instead of the touch sensors'. */
  readonly poseOver: { left: FingerPose | null; right: FingerPose | null } = { left: null, right: null };
  /** A controller hand drawn this far off the controller (world), onto what it's holding (the guitar's neck). */
  readonly snap: { left: THREE.Vector3 | null; right: THREE.Vector3 | null } = { left: null, right: null };

  /** Something held in the hand that isn't a grab (your drumsticks at the drums: party/bandplay.ts): the controller hand makes a fist round it. */
  readonly gripping = { left: false, right: false };

  /** The tracked wrist joint's world pose into `p`, `q` (hand tracking only; false otherwise). No allocation. */
  trackedWrist(side: 'left' | 'right', p: THREE.Vector3, q: THREE.Quaternion): boolean {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints?.['wrist'];
    if (!j?.visible) return false;
    j.updateWorldMatrix(true, false);
    j.matrixWorld.decompose(p, q, _hp);
    return true;
  }

  /** The wrist's world pose (for the avatar's forearm, and for your friend's view of you). */
  wristPose(side: 'left' | 'right'): { p: THREE.Vector3; q: THREE.Quaternion } | null {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints?.['wrist'];
    if (j?.visible) return { p: j.getWorldPosition(new THREE.Vector3()), q: j.getWorldQuaternion(new THREE.Quaternion()) };
    const ph = this.posed[side];
    if (!ph.visible || !ph.ready) return null;
    const h = this.hands.find((x) => x.ctrl.userData.handedness === side);
    if (!h || h.ctrl.userData.connected === false || !h.grip.visible) return null;
    ph.root.updateMatrixWorld(true);
    return ph.wristPoseWorld();
  }

  /** Poses the controller hands for this frame (fingers from the touch sensors). */
  poseHands(poses: { l: FingerPose; r: FingerPose }) {
    for (const side of ['left', 'right'] as const) {
      const ph = this.posed[side];
      const h = this.hands.find((x) => x.ctrl.userData.handedness === side);
      const on = !this.controllersShown && !!h && h.ctrl.userData.connected !== false && !h.ctrl.userData.isHand;
      if (on && ph.root.parent !== h!.grip) {
        h!.grip.add(ph.root);
        ph.calibrateToGrip(GRIP_HOLD.fwd(), GRIP_HOLD.palm(side), GRIP_HOLD.fit);
        (ph.root.userData.base ??= new THREE.Vector3()).copy(ph.root.position);
      }
      ph.visible = on;
      if (on) {
        ph.setPose(this.poseOver[side] ?? poses[side === 'left' ? 'l' : 'r'], { controller: true });
        // Drawn a little off the controller onto what the hand holds (a guitar's neck): `snap` (world).
        const base = ph.root.userData.base as THREE.Vector3 | undefined;
        const sn = this.snap[side];
        if (base) {
          ph.root.position.copy(base);
          if (sn) {
            h!.grip.updateMatrixWorld(true);
            _hp.copy(sn).applyQuaternion(h!.grip.getWorldQuaternion(_hq).invert());
            ph.root.position.add(_hp);
          }
        }
      }
    }
    // Hand tracking: the real joints drive the same hand mesh (tinted to your skin).
    for (const hm of this.handModels)
      hm.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (m.isSkinnedMesh && m.material !== this.skin) {
          m.material = this.skin;
          m.frustumCulled = false;
        }
      });
  }

  /** The tracked-hand space for a side (when hand tracking is active). */
  /**
   * Which slot holds this side's hand. A hand that leaves view can drop out as an input source and
   * come back in the other slot, leaving its old slot disconnected but still labelled with its
   * side: prefer the connected slot (and one actually tracked), never a stale one.
   */
  private sideIndex(side: 'left' | 'right'): number {
    let best = -1;
    for (let i = 0; i < this.hands.length; i++) {
      const u = this.hands[i].ctrl.userData;
      if (u.handedness !== side) continue;
      if (u.connected === false) {
        if (best < 0) best = i;
        continue;
      }
      const hs = this.handSpaces[i] as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
      if (hs?.joints?.['wrist']?.visible) return i;
      best = i;
    }
    return best;
  }

  /** This side's hand (the connected one: see sideIndex). */
  handFor(side: 'left' | 'right'): Hand | undefined {
    const i = this.sideIndex(side);
    return i >= 0 ? this.hands[i] : undefined;
  }

  private handSpace(side: 'left' | 'right') {
    const i = this.sideIndex(side);
    return i >= 0 ? this.handSpaces[i] : undefined;
  }

  /**
   * Where the thumb is (hand tracking): 'in' tucked against the fist (or not tracked), 'side'
   * stuck out roughly level, 'up' stuck out pointing up (a thumbs-up). Out means its tip is
   * well clear of the index finger (over 4.5 cm from its knuckle and middle joint).
   */
  thumbPose(side: 'left' | 'right'): 'in' | 'side' | 'up' {
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints;
    const base = j?.['thumb-phalanx-proximal'],
      tip = j?.['thumb-tip'],
      k1 = j?.['index-finger-phalanx-proximal'],
      k2 = j?.['index-finger-phalanx-intermediate'];
    if (!base?.visible || !tip?.visible || !k1?.visible) return 'in';
    const t = tip.getWorldPosition(new THREE.Vector3());
    let clear = t.distanceTo(k1.getWorldPosition(_gp));
    if (k2?.visible) clear = Math.min(clear, t.distanceTo(k2.getWorldPosition(_gp)));
    if (clear < 0.045) return 'in';
    const d = t.sub(base.getWorldPosition(_hp));
    const len = d.length();
    if (len < 0.02) return 'in';
    return d.y / len > 0.6 ? 'up' : 'side';
  }

  /** A thumbs-up (hand tracking). */
  thumbUp(side: 'left' | 'right'): boolean {
    return this.thumbPose(side) === 'up';
  }

  /** Your finger pose for a side, from hand tracking or the controller's touch sensors. */
  fingerPose(side: 'left' | 'right', gamepad: Gamepad | undefined): FingerPose {
    const hs = this.handSpace(side);
    const tracked = hs ? handTrackPose(hs as never) : null;
    if (tracked) return tracked;
    const h = this.handFor(side);
    const pose = gamepad ? controllerPose(gamepad) : ([...OPEN] as FingerPose);
    // Holding something: the hand closes around it (a drumstick: a fist round it, the index and thumb the fulcrum).
    if (h?.carried || h?.held) for (let i = 0; i < 5; i++) pose[i] = Math.max(pose[i], i === 0 ? 0.55 : 0.6);
    if (this.gripping[side]) for (let i = 0; i < 5; i++) pose[i] = Math.max(pose[i], i === 0 ? 0.7 : i === 1 ? 0.72 : 0.85);
    return pose;
  }

  /**
   * Which way your real hand points and faces (world): from hand-tracking joints when
   * tracked, else from the controller grip (you hold it like a stick: knuckles run
   * along the handle, palm wrapped around it).
   */
  handAim(side: 'left' | 'right'): { fwd: THREE.Vector3; palm: THREE.Vector3 } | null {
    const S = side === 'left' ? 'L' : 'R';
    const sign = PALM.sign[S];
    const hs = this.handSpace(side) as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
    const j = hs?.joints;
    const P = (n: string) => (j?.[n]?.visible ? j[n].getWorldPosition(new THREE.Vector3()) : null);
    const wr = P('wrist'),
      mid = P('middle-finger-phalanx-proximal'),
      idx = P('index-finger-phalanx-proximal'),
      pin = P('pinky-finger-phalanx-proximal');
    if (wr && mid && idx && pin) {
      const fwd = mid.sub(wr).normalize();
      const across = idx.sub(pin);
      return { fwd, palm: new THREE.Vector3().crossVectors(fwd, across).normalize().multiplyScalar(sign) };
    }
    const h = this.hands.find((x) => x.ctrl.userData.handedness === side);
    if (!h || h.ctrl.userData.connected === false || !h.grip.visible) return null;
    const q = h.grip.getWorldQuaternion(new THREE.Quaternion());
    const across = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const palm = new THREE.Vector3(side === 'left' ? 1 : -1, 0, 0).applyQuaternion(q);
    // Knuckles forward of the wrist, perpendicular to the handle (see handFrame in embody.ts).
    const fwd = new THREE.Vector3().crossVectors(across, palm).normalize().multiplyScalar(sign);
    return { fwd, palm };
  }

  /** Where your wrist is for a hand ('left'/'right'): just behind the controller's grip. */
  wrist(side: 'left' | 'right'): THREE.Vector3 | null {
    const h = this.hands.find((x) => x.ctrl.userData.handedness === side);
    const hs = this.handSpace(side);
    const tw = hs ? handTrackWrist(hs as never) : null;
    if (tw) return tw;
    if (!h || h.ctrl.userData.connected === false || !h.grip.visible) return null;
    const wp = this.wristPose(side);
    if (wp) return wp.p;
    h.grip.updateMatrixWorld(true);
    return new THREE.Vector3(0, -0.01, 0.07).applyMatrix4(h.grip.matrixWorld);
  }
  private items: Grabbable[] = [];
  /** The headset position, for "bring the glass to your mouth". */
  head = new THREE.Vector3();
  /** Drunk (drunk.ts): what you hold drifts this far (m) off your grip, slowly (aim a little wobbly). */
  wobble = 0;
  onHaptic: ((hand: Hand, strength: number, ms: number) => void) | null = null;

  constructor(
    private renderer: THREE.WebGLRenderer,
    rig: THREE.Object3D,
    private scene: THREE.Scene,
  ) {
    const controllerModels = new XRControllerModelFactory();
    const handModels = new XRHandModelFactory();
    // The hand-tracking mesh: the same hand model, bundled with the game (no CDN).
    handModels.setPath(new URL('assets/hands/', document.baseURI).href);
    // A simple built-in hand shown until (or unless) the real controller model loads.
    const glove = new THREE.MeshStandardMaterial({ color: 0xe9d7c0, roughness: 0.6 });
    const cuff = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.5 });
    const fallback = () => {
      const g = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.025, 0.09), glove);
      palm.position.set(0, -0.01, 0.01);
      const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.05, 3, 6).rotateX(Math.PI / 2), glove);
      for (let k = 0; k < 4; k++) {
        const f = fingers.clone();
        f.position.set(-0.027 + k * 0.018, -0.012, -0.065);
        g.add(f);
      }
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.08, 12).rotateX(Math.PI / 2), cuff);
      sleeve.position.set(0, -0.01, 0.09);
      g.add(palm, sleeve);
      g.traverse((o) => (o.raycast = () => {}));
      return g;
    };
    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i);
      const model = controllerModels.createControllerModel(grip);
      grip.add(model);
      model.visible = false;
      this.models.push(model);
      const stand = fallback();
      stand.visible = false;
      grip.add(stand);
      this.stands.push(stand);
      // Hide the stand-in once the real model has loaded.
      const check = setInterval(() => {
        if (model.children.length > 0) {
          stand.visible = false;
          clearInterval(check);
        }
      }, 1000);
      rig.add(grip);
      const handSpace = renderer.xr.getHand(i);
      const hm = handModels.createHandModel(handSpace, 'mesh');
      handSpace.add(hm);
      this.handModels.push(hm);
      this.handSpaces.push(handSpace);
      rig.add(handSpace);
      const ctrl = renderer.xr.getController(i);
      const hand: Hand = { index: i, grip, ctrl, held: null, carried: null, pos: new THREE.Vector3() };
      this.hands.push(hand);
      ctrl.addEventListener('connected', (e: any) => (ctrl.userData.isHand = !!e.data?.hand));
      ctrl.addEventListener('squeezestart', () => this.squeezeOn(hand));
      // A hand (or controller) that goes away drops what it held (something sticky is told instead: your bag follows you).
      ctrl.addEventListener('disconnected', () => {
        ctrl.userData.grabbedByFist = false;
        ctrl.userData.grabbedBySelect = false;
        ctrl.userData.letGoAt = -1;
        ctrl.userData.openSince = -1;
        const g = hand.held;
        if (g?.sticky && g.detach) {
          this.empty(hand);
          g.detach(hand);
        } else if (hand.held) this.release(hand);
      });
      ctrl.addEventListener('squeezeend', () => this.squeezeOff(hand));
      // Hand tracking has no grip button: a pinch near something grabs it.
      ctrl.addEventListener('selectstart', () => {
        // While a reply prompt is up, pinches answer it (replyhud.ts) instead of grabbing.
        if (ctrl.userData.isHand && replyPrompt.busy()) return;
        // (A controller's trigger back on something sticky it's letting go of: kept.)
        if (hand.held?.sticky && (ctrl.userData.letGoAt ?? -1) >= 0) {
          ctrl.userData.letGoAt = -1;
          ctrl.userData.suppressSelect = true;
          ctrl.userData.grabbedBySelect = true;
          return;
        }
        if (this.nearest(hand)) {
          ctrl.userData.suppressSelect = true;
          ctrl.userData.grabbedBySelect = this.tryGrab(hand);
        }
      });
      ctrl.addEventListener('selectend', () => {
        if (ctrl.userData.grabbedBySelect) {
          ctrl.userData.grabbedBySelect = false;
          // Something sticky: a pinch ending isn't letting go (a tracked hand opens out to drop it); a trigger is a grip.
          if (hand.held?.sticky) {
            if (!ctrl.userData.isHand) ctrl.userData.letGoAt = performance.now() / 1000;
            return;
          }
          this.release(hand);
        }
      });
    }
  }

  register(g: Grabbable) {
    this.items.push(g);
    return g;
  }

  /** Forgets a grabbable (a loose thing whose slot was reused). */
  unregister(g: Grabbable) {
    const i = this.items.indexOf(g);
    if (i >= 0) this.items.splice(i, 1);
  }

  /** Empties a hand without letting go (what it held is gone: eaten, or put on your head). */
  empty(hand: Hand) {
    hand.carried?.removeFromParent();
    hand.held = null;
    hand.carried = null;
    hand.ctrl.userData.grabbing = false;
  }

  private handPos(hand: Hand) {
    // The palm: from the tracked joints (not every runtime gives hands a grip pose), else the grip.
    this.palmPos(hand, hand.pos);
    return hand.pos;
  }

  /**
   * Some runtimes (Android XR) track hands without giving them a grip pose, so the grip
   * (where everything that reads "your hand" looks: punches, slaps, pushing, grabbing, the
   * beach ball, your avatar's hands for friends) would sit dead at the origin. Then it follows
   * the tracked palm instead: the wrist joint's frame, moved halfway to the middle knuckle.
   */
  private gripsFromJoints() {
    for (let i = 0; i < this.hands.length; i++) {
      const hand = this.hands[i];
      const grip = hand.grip;
      if (grip.visible) continue;
      const hs = this.handSpaces[i] as (THREE.Object3D & { joints?: Record<string, THREE.Object3D> }) | undefined;
      const j = hs?.joints;
      const w = j?.['wrist'];
      if (!hs || !w?.visible) continue;
      hs.updateMatrix();
      const at = (n: string, out: THREE.Vector3) => {
        const o = j![n];
        return o?.visible ? out.setFromMatrixPosition(o.matrix).applyMatrix4(hs.matrix) : null;
      };
      const wr = at('wrist', _gw)!;
      const mid = at('middle-finger-phalanx-proximal', _gm),
        idx = at('index-finger-phalanx-proximal', _gi),
        pin = at('pinky-finger-phalanx-proximal', _gk);
      if (mid && idx && pin) {
        // The same frame a controller's grip has (see handAim): -Z along the knuckles (pinky to
        // index, like a handle in your fist), X the palm's normal (+X for a left palm, -X right),
        // so whatever is put "in the hand" lands in the palm, not on its back.
        const side = hand.ctrl.userData.handedness === 'left' ? 'L' : 'R';
        const across = _ga.subVectors(idx, pin).normalize();
        const fwd = _gf.subVectors(mid, wr).normalize();
        const palm = _gx.crossVectors(fwd, across).normalize().multiplyScalar(PALM.sign[side]);
        const z = across.negate();
        const x = palm.multiplyScalar(side === 'L' ? 1 : -1);
        x.addScaledVector(z, -x.dot(z)).normalize();
        const y = _gy.crossVectors(z, x);
        grip.matrix.makeBasis(x, y, z);
        grip.matrix.setPosition(_gp.copy(wr).lerp(mid, 0.5));
      } else {
        grip.matrix.multiplyMatrices(hs.matrix, w.matrix);
      }
      grip.matrix.decompose(grip.position, grip.quaternion, grip.scale);
      grip.matrixWorldNeedsUpdate = true;
      grip.visible = true;
      grip.userData.fromJoints = true;
    }
  }

  /**
   * Hand tracking: closing your hand around something picks it up, and opening it lets go,
   * like squeezing a controller's grip (some runtimes never send a squeeze for a hand, and a
   * pinch isn't how you'd grab dice). Fingers past 0.55 average curl close it; under 0.35 opens.
   */
  private closeToGrab(now = performance.now() / 1000) {
    for (const hand of this.hands) {
      const u = hand.ctrl.userData;
      const side = u.handedness;
      const live = (side === 'left' || side === 'right') && u.connected !== false && this.tracked(side) && this.handFor(side) === hand;
      // Hand tracking only (a controller's lostSince is never set here).
      const lostFor = typeof u.lostSince === 'number' && u.lostSince >= 0 ? now - u.lostSince : 0;
      if (!live && u.isHand) {
        if (!(typeof u.lostSince === 'number' && u.lostSince >= 0)) u.lostSince = now;
      } else u.lostSince = -1;
      // Something sticky (your bag): never dropped by losing the hand, a loosened grip or a pinch
      // ending; only by the hand opened out flat for STICK.openFor s (handed over into an open hand:
      // once you've closed it on it).
      if (hand.held?.sticky) {
        if (!live) {
          u.openSince = -1;
          continue;
        }
        // Back after a long time out of view: kept until you've closed your hand on it again (it may have come back open).
        if (lostFor > STICK.relost) u.given = true;
        const f = this.fingerPose(side, undefined);
        const c = (f[1] + f[2] + f[3] + f[4]) / 4;
        if (u.given) {
          u.openSince = -1;
          if (c > 0.55) {
            u.given = false;
            u.grabbedByFist = true;
            u.fistClosed = true;
          }
          continue;
        }
        if (c > 0.55) u.fistClosed = true;
        if (clearlyOpen(f) && !this.pinching(side)) {
          if (!(typeof u.openSince === 'number' && u.openSince >= 0)) u.openSince = now;
          if (now - u.openSince >= STICK.openFor) {
            u.openSince = -1;
            u.fistClosed = false;
            u.grabbedByFist = false;
            u.grabbedBySelect = false;
            this.release(hand);
          }
        } else u.openSince = -1;
        continue;
      }
      u.openSince = -1;
      if (!live) {
        // Lost (out of view, dropped as a source): whatever a hand gesture was holding falls, rather
        // than staying stuck to a hand that can no longer open (after a moment: a blink of tracking keeps it).
        if ((u.grabbedByFist || u.grabbedBySelect) && hand.held && u.connected !== false && now - u.lostSince < STICK.lostGrace) continue;
        u.fistClosed = false;
        if ((u.grabbedByFist || u.grabbedBySelect) && hand.held) this.release(hand);
        u.grabbedByFist = false;
        u.grabbedBySelect = false;
        continue;
      }
      const f = this.fingerPose(side, undefined);
      const c = (f[1] + f[2] + f[3] + f[4]) / 4;
      if (!u.fistClosed && c > 0.55) {
        u.fistClosed = true;
        if (!hand.held && !u.grabbedBySelect && this.nearest(hand)) u.grabbedByFist = this.tryGrab(hand);
      } else if (c < 0.35) {
        u.fistClosed = false;
        if (u.grabbedByFist) {
          u.grabbedByFist = false;
          if (hand.held) this.release(hand);
        }
      }
      // A pinch-grab whose pinch end never came (the runtime lost it): an open, unpinched hand lets go.
      if (u.grabbedBySelect && hand.held && c < 0.35 && !this.pinching(side)) {
        u.grabbedBySelect = false;
        this.release(hand);
      }
      // Held some other way (handed over, or a squeeze event from the runtime whose end may never
      // come): it's still your hand. Handed over into an open hand, it stays until you close your
      // hand on it; from then on (and for a squeeze-grab, at once) an open, unpinched hand lets go.
      if (hand.held && !u.grabbedByFist && !u.grabbedBySelect) {
        if (u.given) {
          if (c > 0.55) {
            u.given = false;
            u.grabbedByFist = true;
            u.fistClosed = true;
          }
        } else if (c < 0.35 && !this.pinching(side)) this.release(hand);
      }
    }
  }

  /** Thumb and index tips together (hand tracking). */
  private pinching(side: 'left' | 'right'): boolean {
    if (!this.fingertips(side, this.tipBuf, this.tipHas) || !this.tipHas[0] || !this.tipHas[1]) return false;
    return this.tipBuf[0].distanceTo(this.tipBuf[1]) < 0.03;
  }

  private tipBuf = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
  private tipHas = [false, false, false, false, false];

  /** Between thumb and index fingertips (where a pinch closes), or the index tip alone; null if the fingers aren't known. */
  pinchPos(hand: Hand): THREE.Vector3 | null {
    const side = hand.ctrl.userData.handedness as 'left' | 'right' | undefined;
    if (side !== 'left' && side !== 'right') return null;
    if (!this.fingertips(side, this.tipBuf, this.tipHas)) return null;
    if (this.tipHas[0] && this.tipHas[1]) return this.tipBuf[0].clone().lerp(this.tipBuf[1], 0.5);
    return this.tipHas[1] ? this.tipBuf[1].clone() : null;
  }

  /** Where this hand takes small things right now (the pinch, else the palm), world. */
  reach(hand: Hand): THREE.Vector3 {
    return (this.pinchPos(hand) ?? this.handPos(hand)).clone();
  }

  /** Where a held grabbable follows the hand: the pinch for small things, else the palm. */
  private holdPos(hand: Hand, g: Grabbable): THREE.Vector3 {
    return (g.pinch && this.pinchPos(hand)) || this.handPos(hand);
  }

  private nearest(hand: Hand): Grabbable | null {
    const p = this.handPos(hand).clone();
    let pinch: THREE.Vector3 | null | undefined;
    let best: Grabbable | null = null,
      bd = Infinity,
      bp = -Infinity;
    for (const g of this.items) {
      if (g.enabled && !g.enabled()) continue;
      const at = g.at();
      let d = at.distanceTo(p);
      if (g.pinch) {
        if (pinch === undefined) pinch = this.pinchPos(hand);
        if (pinch) d = Math.min(d, at.distanceTo(pinch));
      }
      if (d >= g.radius) continue;
      const pr = g.priority ?? 0;
      if (pr > bp || (pr === bp && d < bd)) {
        bd = d;
        bp = pr;
        best = g;
      }
    }
    return best;
  }

  /**
   * A controller's grip squeezed: grab what's in reach; or, holding something sticky, keep it (a
   * let-go still pending is called off) and tell it it's gripped again.
   */
  squeezeOn(hand: Hand) {
    const u = hand.ctrl.userData;
    const g = hand.held;
    if (g?.sticky) {
      const pending = (u.letGoAt ?? -1) >= 0;
      u.letGoAt = -1;
      if (!pending && !u.isHand) g.regrip?.(hand);
      return;
    }
    this.tryGrab(hand);
  }

  /** A controller's grip let go: what it holds goes, unless it's sticky (then only once the grip's stayed open STICK.gripOff s: settleGrips). */
  squeezeOff(hand: Hand, now = performance.now() / 1000) {
    const u = hand.ctrl.userData;
    if (hand.held?.sticky) {
      // (A tracked hand's runtime squeeze: the open hand decides, closeToGrab.)
      if (!u.isHand) u.letGoAt = now;
      return;
    }
    this.release(hand);
  }

  /** A sticky thing's grip left open long enough: let go now. */
  settleGrips(now = performance.now() / 1000) {
    for (const hand of this.hands) {
      const u = hand.ctrl.userData;
      if ((u.letGoAt ?? -1) < 0) continue;
      if (!hand.held) u.letGoAt = -1;
      else if (now - u.letGoAt >= STICK.gripOff) {
        u.letGoAt = -1;
        this.release(hand);
      }
    }
  }

  /**
   * How long this hand's been lost from tracking (s; 0 while it's tracked, or a controller's
   * there): something sticky in it is kept, and its holder decides what to do meanwhile.
   */
  lostFor(hand: Hand, now = performance.now() / 1000): number {
    const t = hand.ctrl.userData.lostSince;
    return typeof t === 'number' && t >= 0 ? Math.max(0, now - t) : 0;
  }

  private tryGrab(hand: Hand): boolean {
    if (hand.held) return false;
    const g = this.nearest(hand);
    if (!g) return false;
    return this.grabWith(hand, g);
  }

  /** Closes a free hand around a particular grabbable (whatever is resting in your palm when you close it). */
  grabWith(hand: Hand, g: Grabbable): boolean {
    if (hand.held || (g.enabled && !g.enabled())) return false;
    const r = g.grab(hand);
    if (!r) return false;
    hand.held = g;
    hand.ctrl.userData.grabbing = true;
    hand.ctrl.userData.given = false;
    if (r !== 'drag') {
      hand.carried = r;
      hand.grip.attach(r);
    }
    this.onHaptic?.(hand, 0.5, 40);
    return true;
  }

  private release(hand: Hand) {
    const g = hand.held;
    if (!g) return;
    const pos = this.holdPos(hand, g).clone();
    const carried = hand.carried;
    if (carried) {
      unwobble(carried);
      this.scene.attach(carried);
    }
    hand.held = null;
    hand.carried = null;
    hand.ctrl.userData.grabbing = false;
    hand.ctrl.userData.given = false;
    hand.ctrl.userData.letGoAt = -1;
    hand.ctrl.userData.openSince = -1;
    g.release?.(hand, pos, carried);
  }

  /** Gives an object straight to a free hand (a drink from a waiter). */
  give(obj: THREE.Object3D, g: Grabbable, prefer?: 'left' | 'right'): boolean {
    const free = this.hands.filter((h) => !h.held && h.ctrl.userData.connected !== false);
    const hand = free.find((h) => h.ctrl.userData.handedness === prefer) ?? free[0];
    if (!hand) return false;
    hand.held = g;
    hand.carried = obj;
    hand.ctrl.userData.grabbing = true;
    // Handed over (a waiter, a trigger or pinch from across the table), not closed around: with hand
    // tracking, closing then opening your hand lets go of it (closeToGrab).
    hand.ctrl.userData.given = true;
    hand.ctrl.userData.grabbedByFist = false;
    hand.ctrl.userData.grabbedBySelect = false;
    hand.grip.add(obj);
    delete obj.userData.wob;
    obj.position.set(0, 0.02, -0.04);
    obj.rotation.set(0, 0, 0);
    return true;
  }

  /** Recent hand positions (for throw speed). */
  private trail = new Map<Hand, { t: number; p: THREE.Vector3 }[]>();

  /**
   * How fast a hand is moving right now (m/s, world): averaged over the last
   * ~70 ms, which is what a throw "feels" like when you let go.
   */
  velocity(hand: Hand): THREE.Vector3 {
    const tr = this.trail.get(hand);
    if (!tr || tr.length < 2) return new THREE.Vector3();
    const last = tr[tr.length - 1];
    // The oldest sample within ~70 ms (or the previous frame, on a slow frame rate).
    let first = tr[tr.length - 2];
    for (const s of tr)
      if (last.t - s.t <= 0.07 && s !== last) {
        first = s;
        break;
      }
    const dt = last.t - first.t;
    return dt > 0.008 ? last.p.clone().sub(first.p).divideScalar(dt) : new THREE.Vector3();
  }

  update() {
    if (!this.renderer.xr.isPresenting) return;
    this.gripsFromJoints();
    const now = performance.now() / 1000;
    this.closeToGrab(now);
    this.settleGrips(now);
    for (const hand of this.hands) {
      const p = this.handPos(hand);
      let tr = this.trail.get(hand);
      if (!tr) this.trail.set(hand, (tr = []));
      tr.push({ t: now, p: p.clone() });
      while (tr.length > 2 && now - tr[0].t > 0.2) tr.shift();
      hand.ctrl.userData.nearGrab = !hand.held && !!this.nearest(hand);
      // (Not from a hand lost from tracking: what it holds stays where the hand was last seen.)
      if (hand.held?.drag && !(this.lostFor(hand, now) > 0)) hand.held.drag(hand, hand.held.pinch ? this.holdPos(hand, hand.held) : p);
    }
    this.wobbleHeld(now);
  }

  /** A few drinks in, what you hold sways a little off your hand (a slow drift, never a jitter). */
  private wobbleHeld(t: number) {
    this.hands.forEach((hand, i) => {
      const c = hand.carried;
      if (!c) return;
      unwobble(c);
      if (this.wobble < 0.0005) return;
      const a = this.wobble;
      const w = new THREE.Vector3(Math.sin(t * 1.3 + i * 1.7) * a, Math.sin(t * 1.7 + i * 2.3) * a * 0.6, Math.sin(t * 1.1 + i * 2.9) * a * 0.8);
      c.position.add(w);
      c.userData.wob = { w, at: c.position.clone() };
    });
  }
}

/** Takes the drunk drift back off something held (before it's let go, or drifted afresh). */
function unwobble(o: THREE.Object3D) {
  const w = o.userData.wob as { w: THREE.Vector3; at: THREE.Vector3 } | undefined;
  // (Unless something else has placed it since.)
  if (w && o.position.distanceToSquared(w.at) < 1e-10) o.position.sub(w.w);
  delete o.userData.wob;
}
