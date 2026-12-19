import * as THREE from 'three';

/**
 * Look around by moving the phone (a "magic window"): the phone's orientation
 * sensor turns the view the way a headset would. Screens only, never in VR.
 *
 * The sensor gives the phone's attitude as Euler angles (alpha, beta, gamma:
 * intrinsic Z-X'-Y' in an east-north-up frame) and the screen may be rotated
 * (portrait, landscape either way, upside down). deviceQuaternion turns all of
 * that into the camera's world quaternion in three.js's frame (Y up, -Z ahead).
 *
 * The view's heading is handed to the player as a turn per frame (takeYaw),
 * not as an absolute heading: the compass reading on most phones drifts and
 * is arbitrary anyway, and this way everything that turns you (dragging, a
 * tween to a seat, a teleport) keeps working and adds to the phone's own turn.
 * Pitch and roll are absolute (gravity is reliable), less a pitch offset that
 * recentring and vertical drags set: hold the phone however is comfortable.
 */

const DEG = Math.PI / 180;
const Z = new THREE.Vector3(0, 0, 1);
/** -90° about X: the camera looks out of the back of the phone, not out of the top. */
const Q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const _e = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _qy = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);

/**
 * The camera's world quaternion for a phone attitude (degrees, as the
 * deviceorientation event gives them) and the screen's rotation (degrees,
 * screen.orientation.angle: 0, 90, 180, 270 or -90).
 */
export function deviceQuaternion(alpha: number, beta: number, gamma: number, screenAngle: number, out = new THREE.Quaternion()): THREE.Quaternion {
  _e.set(beta * DEG, alpha * DEG, -gamma * DEG, 'YXZ');
  out.setFromEuler(_e);
  out.multiply(Q1);
  out.multiply(_q0.setFromAxisAngle(Z, -screenAngle * DEG));
  return out;
}

/**
 * Splits a camera quaternion into its heading (radians about +Y, 0 looking
 * down -Z, + turning left) and what's left, `rest` (q = Ry(yaw) · rest), whose
 * pitch is how far up the view looks. Steady at any pitch: looking straight
 * down, the top of the screen says which way you face.
 */
export function splitHeading(q: THREE.Quaternion, out: { yaw: number; pitch: number; rest: THREE.Quaternion }) {
  _f.set(0, 0, -1).applyQuaternion(q);
  _u.set(0, 1, 0).applyQuaternion(q);
  // Ahead on the floor: the view's forward, turned toward the screen's top as you look down
  // (and away from it as you look up), so it never collapses to nothing.
  const hx = _f.x - _u.x * _f.y,
    hz = _f.z - _u.z * _f.y;
  const yaw = Math.atan2(-hx, -hz);
  out.rest.copy(_qy.setFromAxisAngle(Y, -yaw)).multiply(q);
  out.yaw = yaw;
  out.pitch = Math.asin(THREE.MathUtils.clamp(_f.y, -1, 1));
  return out;
}

/** The smallest signed difference a - b of two angles (radians). */
export function angleDiff(a: number, b: number) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/**
 * Smoothing for a sensor quaternion: a one-euro style filter. Held still, a
 * low cutoff takes the jitter out; moving, the cutoff rises with the speed so
 * the view keeps up (no swimmy lag). A big jump (waking up) is taken at once.
 */
export class QuatSmoother {
  readonly q = new THREE.Quaternion();
  private primed = false;
  constructor(
    private minHz = 1.6,
    private perRad = 7,
  ) {}

  reset() {
    this.primed = false;
  }

  update(raw: THREE.Quaternion, dt: number): THREE.Quaternion {
    if (!this.primed || dt <= 0) {
      this.q.copy(raw);
      this.primed = true;
      return this.q;
    }
    const ang = this.q.angleTo(raw);
    if (ang > 0.8) {
      this.q.copy(raw);
      return this.q;
    }
    const speed = ang / dt;
    const hz = this.minHz + this.perRad * speed;
    const a = 1 - Math.exp(-2 * Math.PI * hz * dt);
    this.q.slerp(raw, a);
    return this.q;
  }
}

export interface OrientationReading {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
}

/** Pitch limits (radians) for the view, and how far recentring or a drag may shift it. */
export const TILT = { maxPitch: 1.5, maxZero: 1.0 };

/**
 * The phone's sensor, read into a turn and a tilt for the view. Pure enough
 * to test: feed it readings (onReading) and frames (update).
 */
export class TiltLook {
  /** The player turned it on (the toggle; saved). */
  wanted = true;
  /** A reading has come in: the phone has the sensor (and, on iOS, you allowed it). */
  available = false;
  /** The page is showing (paused while hidden). */
  visible = true;
  /** The view's orientation this frame less its heading (the camera's, inside the turning rig). */
  readonly local = new THREE.Quaternion();
  /** How far up the view looks this frame (radians), after the offset. */
  pitch = 0;
  /** The device's own pitch, before the offset (for recentring). */
  private rawPitch = 0;
  /** Taken off the device's pitch (radians): where "level" is. */
  zero = 0;
  private raw = new THREE.Quaternion();
  private hasRaw = false;
  private smooth = new QuatSmoother();
  private lastYaw: number | null = null;
  private pendingYaw = 0;
  private parts = { yaw: 0, pitch: 0, rest: new THREE.Quaternion() };
  private qz = new THREE.Quaternion();
  /** Screen rotation (degrees), read with each reading. */
  screenAngle = 0;

  /** Driving the view now. */
  get active() {
    return this.wanted && this.available && this.visible && this.hasRaw;
  }

  onReading(r: OrientationReading, screenAngle: number) {
    if (r.alpha === null || r.beta === null || r.gamma === null) return;
    if (!Number.isFinite(r.alpha) || !Number.isFinite(r.beta) || !Number.isFinite(r.gamma)) return;
    this.available = true;
    this.screenAngle = screenAngle;
    deviceQuaternion(r.alpha, r.beta, r.gamma, screenAngle, this.raw);
    this.hasRaw = true;
  }

  /** Each frame: smooth the latest reading, bank its turn, set the view's tilt. */
  update(dt: number) {
    if (!this.active) {
      // (Coming back, the heading starts again from wherever the phone is: no jump.)
      this.lastYaw = null;
      this.smooth.reset();
      return;
    }
    const q = this.smooth.update(this.raw, dt);
    const s = splitHeading(q, this.parts);
    if (this.lastYaw !== null) this.pendingYaw += angleDiff(s.yaw, this.lastYaw);
    this.lastYaw = s.yaw;
    this.rawPitch = s.pitch;
    // The offset tips the whole view about the level axis across it; never past straight up or down.
    const z = THREE.MathUtils.clamp(this.zero, s.pitch - TILT.maxPitch, s.pitch + TILT.maxPitch);
    this.local.copy(this.qz.setFromAxisAngle(X, -z)).multiply(s.rest);
    this.pitch = s.pitch - z;
  }

  /** The turn (radians, + to the left) since the last call. */
  takeYaw(): number {
    const y = this.pendingYaw;
    this.pendingYaw = 0;
    return y;
  }

  /** Whatever way you hold the phone now is level. */
  recenter() {
    this.zero = THREE.MathUtils.clamp(this.rawPitch, -TILT.maxZero, TILT.maxZero);
  }

  /** A vertical drag (radians, + looks up) shifts where level is. */
  dragPitch(d: number) {
    this.zero = THREE.MathUtils.clamp(this.zero - d, -TILT.maxZero, TILT.maxZero);
  }
}

type PermissionFn = () => Promise<'granted' | 'denied' | string>;

/** The screen's rotation in degrees (0 when the browser can't say). */
export function screenAngle(): number {
  const so = (globalThis as { screen?: { orientation?: { angle?: number } } }).screen?.orientation;
  if (so && typeof so.angle === 'number') return so.angle;
  const wo = (globalThis as { orientation?: number }).orientation;
  return typeof wo === 'number' ? wo : 0;
}

/**
 * The browser side: listens to deviceorientation, asks iOS for permission
 * (only from a tap: requestPermission), pauses while the tab is hidden, and
 * remembers the on/off choice. Falls back silently to drag-to-look.
 */
export class GyroLook extends TiltLook {
  private listening = false;
  private static KEY = 'nt.tiltlook';
  /** iOS 13+: the sensor needs your OK (asked from a tap). */
  readonly needsPermission: boolean;
  private asked = false;
  onChange: (() => void) | null = null;

  constructor(readonly supported: boolean) {
    super();
    const DOE = (globalThis as { DeviceOrientationEvent?: { requestPermission?: PermissionFn } }).DeviceOrientationEvent;
    this.needsPermission = typeof DOE?.requestPermission === 'function';
    try {
      const v = localStorage.getItem(GyroLook.KEY);
      if (v === 'off') this.wanted = false;
    } catch {
      /* private mode: on by default */
    }
    if (!supported) {
      this.wanted = false;
      return;
    }
    document.addEventListener('visibilitychange', () => {
      this.visible = document.visibilityState !== 'hidden';
    });
    // Listen straight away (Android, older iOS): where the browser wants an OK first (iOS 13+),
    // nothing comes until request() gets it from a tap, and listening costs nothing meanwhile.
    if (this.wanted) this.listen();
  }

  private onEvent = (e: DeviceOrientationEvent) => {
    const was = this.available;
    this.onReading(e, screenAngle());
    if (!was && this.available) this.onChange?.();
  };

  private listen() {
    if (this.listening) return;
    this.listening = true;
    addEventListener('deviceorientation', this.onEvent);
  }

  /** From a tap (Enter, the toggle): on iOS asks for the sensor once; then listens. */
  async request(): Promise<boolean> {
    if (!this.supported) return false;
    if (this.needsPermission && !this.asked) {
      this.asked = true;
      const DOE = (globalThis as unknown as { DeviceOrientationEvent: { requestPermission: PermissionFn } }).DeviceOrientationEvent;
      try {
        const r = await DOE.requestPermission();
        if (r !== 'granted') {
          this.onChange?.();
          return false;
        }
      } catch {
        this.onChange?.();
        return false;
      }
    }
    this.listen();
    return true;
  }

  /** The toggle. */
  setWanted(v: boolean) {
    this.wanted = v;
    try {
      localStorage.setItem(GyroLook.KEY, v ? 'on' : 'off');
    } catch {
      /* not saved */
    }
    if (v) void this.request();
    this.onChange?.();
  }
}
