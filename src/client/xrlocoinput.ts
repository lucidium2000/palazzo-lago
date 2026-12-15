import * as THREE from 'three';
import type { Interaction } from './interaction';
import type { Hands } from './hands';
import type { PadSource } from './padmove';
import { replyPrompt } from './replyhud';
import { DragStick, PinchDrag, WheelStick, locoActive, padToLoco, rayOffset, type LocoPart, type RunLatch, type V3 } from './locofallback';
import { THUMB_JOINTS, ThumbWalk, readHand, type ThumbFrame } from './thumbwalk';
import { ThumbArrow } from './thumbarrow';

/**
 * Walking in VR without a thumbstick: the wiring for locofallback.ts.
 *
 *  - Hand tracking only (XREAL Aura, whose touchpad goes dark in VR; any
 *    hands-only session): the left thumb steers (thumbwalk.ts): thumbs up
 *    walks where you look, an open hand with the thumb up runs, the thumb to
 *    the left or right sidesteps, a quick squeeze jumps; a little arrow by
 *    the thumb shows it (thumbarrow.ts). A left pinch in empty space dragged
 *    more than 6 cm also works as a joystick (PinchDrag), with a faint ring
 *    where you pinched.
 *  - A transient pointer / screen input: holding a select and moving it (the
 *    ray's movement since the press) is the stick, once past a tap threshold
 *    (a tap still clicks; a drag doesn't).
 *  - DOM input during the session: press-and-drag (pointer events), mouse
 *    movement with nothing pressed, and two-finger scrolling (wheel).
 *
 * All of it stands down when a thumbstick is connected (Quest is unchanged).
 * Sources are read straight from the session, so an input three.js has no
 * controller slot for (a third source next to two hands) still counts.
 */

export type LocoMethod = 'thumb' | 'pointer' | 'drag' | 'wheel' | 'pinch' | null;

export interface XrLocoDeps {
  renderer: THREE.WebGLRenderer;
  interaction: Interaction;
  hands: Hands;
  rig: THREE.Object3D;
  camera: THREE.Camera;
  /** A fight is on (fight mode): the thumb doesn't walk. */
  fighting(): boolean;
  /** Is this world point within reach of somebody's head or a friend's hand (slaps, punches, fist bumps, high fives, handshakes)? */
  nearHead(p: THREE.Vector3): boolean;
  /** Something else owns your hands now (the cutscene, an instrument): why ('' or null: nothing). */
  busy?(): string | null;
}

/** Fingers curled past this (average of index..pinky) is a fist (main.ts handIsFist uses the same). */
const FIST_CURL = 0.6;
/** Pointer drag: pixels for a full push, and before a press becomes a drag. */
const DOM_FULL = 120;
const DOM_TAP = 12;

interface HeldSelect {
  src: XRInputSource;
  start: { dir: THREE.Vector3; origin: THREE.Vector3 } | null;
  drag: DragStick;
}

export class XrLocoInput {
  /** Walking with the left thumb (hand tracking). */
  readonly thumb = new ThumbWalk();
  readonly pinch = new PinchDrag();
  private wheel = new WheelStick(150, 0.25);
  private glide = new WheelStick(200, 0.2);
  private domDrag = new DragStick(DOM_FULL, DOM_TAP);
  private selects = new Map<XRInputSource, HeldSelect>();
  private latches: Record<string, RunLatch> = {};
  private session: XRSession | null = null;
  private ring: THREE.Mesh;
  private prevPalm: THREE.Vector3 | null = null;
  private palmSpeed = 0;
  private joints: Record<string, THREE.Vector3> = {};
  private arrow: ThumbArrow;
  private tmpQ = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();
  /** Seen this session (for the hint). */
  private seen = { pointer: false, drag: false, wheel: false };
  /** What moved you last frame, and a status line for the controls test. */
  method: LocoMethod = null;
  status = '';
  /** Ray movement of the latest held select (degrees, cm): for the controls test. */
  selectMove: { deg: number; cm: number } | null = null;

  constructor(private d: XrLocoDeps) {
    d.renderer.xr.addEventListener('sessionstart', () => this.attach(d.renderer.xr.getSession()));
    d.renderer.xr.addEventListener('sessionend', () => this.detach());
    const on = (t: string, fn: (e: never) => void) => addEventListener(t, fn as EventListener, { capture: true, passive: true });
    on('pointerdown', () => {
      if (this.presenting) this.domDrag.start(0, 0);
    });
    on('pointermove', (e: PointerEvent) => {
      if (!this.presenting || !this.domDrag.down) return;
      this.domDrag.moveBy(e.movementX ?? 0, -(e.movementY ?? 0));
      if (this.domDrag.dragging) this.seen.drag = true;
    });
    const up = () => this.domDrag.end();
    on('pointerup', up);
    on('pointercancel', up);
    on('mousemove', (e: MouseEvent) => {
      if (this.presenting && !e.buttons && !this.domDrag.down) this.glide.add(e.movementX ?? 0, -(e.movementY ?? 0));
    });
    on('wheel', (e: WheelEvent) => {
      if (!this.presenting) return;
      this.wheel.add(e.deltaX, e.deltaY, e.deltaMode);
      this.seen.wheel = true;
    });
    // Left-hand pinches (and pinch-like selects on the left hand).
    for (const hand of d.hands.hands) {
      const ctrl = hand.ctrl;
      const ev = ctrl as unknown as THREE.XRTargetRaySpace;
      ev.addEventListener('selectstart', () => {
        ctrl.userData.locoDrag = false;
        if (!ctrl.userData.isHand || ctrl.userData.handedness !== 'left') return;
        const at = this.pinchPoint();
        if (!at) return;
        this.pinch.begin(at, this.headYaw(), this.pinchEligible(ctrl, at));
      });
      ev.addEventListener('selectend', () => {
        if (ctrl.userData.isHand && ctrl.userData.handedness === 'left') this.pinch.end();
      });
    }
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.026, 0.032, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf3dc9a, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.ring.visible = false;
    this.ring.renderOrder = 998;
    this.ring.raycast = () => {};
    d.rig.add(this.ring);
    this.arrow = new ThumbArrow();
    d.rig.add(this.arrow.group);
  }

  private get presenting() {
    return this.d.renderer.xr.isPresenting;
  }

  private attach(s: XRSession | null) {
    this.session = s;
    this.seen = { pointer: false, drag: false, wheel: false };
    this.thumb.reset();
    if (!s) return;
    s.addEventListener('selectstart', (e) => {
      const src = (e as XRInputSourceEvent).inputSource;
      this.selects.set(src, { src, start: null, drag: new DragStick(1, 0.2) });
      if (!src.hand && (src.targetRayMode === 'transient-pointer' || src.targetRayMode === 'screen')) this.seen.pointer = true;
    });
    s.addEventListener('selectend', (e) => this.selects.delete((e as XRInputSourceEvent).inputSource));
  }

  private detach() {
    this.session = null;
    this.selects.clear();
    this.pinch.end();
    this.domDrag.end();
    this.ring.visible = false;
    this.arrow.hide();
  }

  /** Every input source with a gamepad, straight from the session (for padmove.ts). */
  sources(): PadSource[] | null {
    const s = this.session;
    if (!s) return null;
    const out: PadSource[] = [];
    for (const src of s.inputSources) if (src.gamepad) out.push({ handedness: src.handedness, gamepad: src.gamepad, isHand: !!src.hand, profiles: src.profiles });
    return out;
  }

  /** No controller: every source is a hand (or a transient pointer). */
  /**
   * No real controller in the session: no input source that's a tracked controller (a hand isn't). Unlike
   * handsOnly, true with no hands in view at all (walking in place on glasses whose cameras only see your
   * hands in front of you: arms swinging at your sides are out of view).
   */
  noControllers(): boolean {
    const s = this.session;
    if (!s) return false;
    for (const src of s.inputSources) if (!src.hand && src.targetRayMode === 'tracked-pointer') return false;
    return true;
  }

  handsOnly(): boolean {
    const s = this.session;
    if (!s) return false;
    if (this.d.hands.tracked('left')) return true;
    let hand = false;
    for (const src of s.inputSources) {
      if (src.hand) hand = true;
      else if (src.targetRayMode === 'tracked-pointer') return false;
    }
    // A tracked left hand is enough: with one hand out of view some runtimes report the missing
    // hand as a plain pointer, which must not switch thumb-walking off.
    return this.d.hands.tracked('left') || hand;
  }

  /** The hint's method: how you can walk here. */
  hintMethod(): LocoMethod {
    if (this.handsOnly()) return 'thumb';
    if (this.seen.pointer) return 'pointer';
    if (this.seen.drag) return 'drag';
    if (this.seen.wheel) return 'wheel';
    return null;
  }

  private headYaw() {
    const f = this.tmpV.set(0, 0, -1).applyQuaternion(this.d.camera.quaternion);
    return Math.atan2(-f.x, -f.z);
  }

  private leftHand() {
    return this.d.hands.handFor('left') ?? null;
  }

  /** The left pinch point in the rig's frame. */
  private pinchPoint(): V3 | null {
    const h = this.leftHand();
    const p = h && this.d.hands.pinchPos(h);
    return p ? this.d.rig.worldToLocal(p) : null;
  }

  /**
   * A left pinch may drive only if it starts in empty space: it didn't grab
   * (and nothing is in reach), no reply prompt took it, the laser isn't on a
   * button, it isn't by a betting felt, and it isn't a fist.
   */
  private pinchEligible(ctrl: THREE.Group, at: V3): boolean {
    if (ctrl.userData.grabbing || ctrl.userData.grabbedBySelect || ctrl.userData.nearGrab || replyPrompt.busy()) return false;
    if (this.d.interaction.pointedKind(ctrl) === 'button') return false;
    // At a table, a pinch with the table pointer on something presses it; it doesn't walk you.
    if (this.d.interaction.tableBusy(ctrl)) return false;
    if (this.d.interaction.nearFelt(this.d.rig.localToWorld(new THREE.Vector3(at.x, at.y, at.z)), 0.1)) return false;
    return !this.leftFist();
  }

  private leftFist(): boolean {
    if (!this.d.hands.tracked('left')) return false;
    const f = this.d.hands.fingerPose('left', undefined);
    return (f[1] + f[2] + f[3] + f[4]) / 4 > FIST_CURL;
  }

  private latch(k: string) {
    return (this.latches[k] ??= { running: false });
  }

  /**
   * This frame's fallback walking (null: nothing). `anyStick`: a thumbstick is
   * connected, so everything here stands down. Read `thumb.jumped` after it.
   */
  read(dt: number, anyStick: boolean): LocoPart | null {
    this.wheel.update(dt);
    this.glide.update(dt);
    this.updateRays();
    this.ring.visible = false;
    this.method = null;
    this.status = anyStick ? 'thumbstick' : '';
    if (anyStick || !this.presenting) {
      this.thumb.reset();
      this.arrow.hide();
      return null;
    }
    const cands: [Exclude<LocoMethod, null>, LocoPart][] = [];
    // The left thumb (hand tracking only).
    if (this.handsOnly()) {
      const f = this.thumbFrame();
      cands.push(['thumb', this.thumb.update(dt, f)]);
      this.status = this.thumb.describe();
      const h = this.leftHand();
      if (h && this.thumb.walkingNow) h.ctrl.userData.locoDrag = true;
      this.showArrow(dt, f);
    } else {
      this.thumb.reset();
      this.arrow.hide();
    }
    // A held transient pointer / screen touch.
    for (const s of this.selects.values()) {
      if (s.src.hand || (s.src.targetRayMode !== 'transient-pointer' && s.src.targetRayMode !== 'screen')) continue;
      // A gaze-and-pinch on a table's spot or button is a press, not a walk.
      if (this.d.interaction.tableBusySource(s.src)) continue;
      const [x, y] = s.drag.stick();
      cands.push(['pointer', padToLoco(x, y, this.latch('pointer'))]);
    }
    cands.push(['drag', padToLoco(...this.domDrag.stick(), this.latch('drag'))]);
    cands.push(['wheel', padToLoco(...this.wheel.stick(), this.latch('wheel'))]);
    cands.push(['drag', padToLoco(...this.glide.stick(), this.latch('glide'))]);
    // Left pinch and drag.
    if (this.pinch.down) {
      const at = this.pinchPoint();
      const h = this.leftHand();
      const xy = at ? this.pinch.update(at, !!h?.ctrl.userData.grabbing || this.leftFist()) : ([0, 0] as [number, number]);
      if (this.pinch.dragging) {
        if (h) h.ctrl.userData.locoDrag = true;
        const o = this.pinch.from;
        this.ring.position.set(o.x, o.y, o.z);
        this.ring.visible = true;
      }
      cands.push(['pinch', padToLoco(xy[0], xy[1], this.latch('pinch'))]);
    }
    for (const [m, l] of cands)
      if (locoActive(l)) {
        this.method = m;
        if (m !== 'thumb') this.status = `${m}: moving`;
        return l;
      }
    return null;
  }

  /** This frame's left hand for the thumb walker (world frame). */
  private thumbFrame(): ThumbFrame {
    const d = this.d;
    const h = this.leftHand();
    const tracked = d.hands.joints('left', THUMB_JOINTS, this.joints);
    const look = d.camera.getWorldDirection(new THREE.Vector3());
    const head = d.camera.getWorldPosition(new THREE.Vector3());
    const read = tracked ? readHand(this.joints, 'left', Math.atan2(-look.x, -look.z)) : null;
    // Speed relative to you (the rig's frame: walking doesn't count), smoothed over a few frames.
    const at = read ? d.rig.worldToLocal(new THREE.Vector3(read.at.x, read.at.y, read.at.z)) : null;
    if (this.prevPalm && at) {
      const v = at.distanceTo(this.prevPalm) / Math.max(1 / 120, this.lastDt);
      this.palmSpeed += (v - this.palmSpeed) * 0.5;
    } else this.palmSpeed = 0;
    this.prevPalm = at;
    const u = h?.ctrl.userData;
    // The palm up with the chips on it (the tray and the table options pane): that's the bank, not a walk.
    const busy = d.busy?.() || (d.interaction.palmUp('left') ? 'chip tray' : '');
    // By something you could grab, or the table pointer on a spot: don't start (a walk already going carries on).
    const noStart = u?.nearGrab || u?.grabbing ? 'by something to grab' : h && d.interaction.tableBusy(h.ctrl) ? 'table pointer' : '';
    return {
      read,
      head,
      look,
      speed: this.palmSpeed,
      fighting: d.fighting(),
      holding: !!h?.held || !!u?.grabbing,
      nearHead: !!read && d.nearHead(new THREE.Vector3(read.at.x, read.at.y, read.at.z)),
      busy,
      noStart,
    };
  }

  /** The little arrow by your thumb: which way, and walk or run (faint while you hold the pose). */
  private showArrow(dt: number, f: ThumbFrame) {
    const w = this.thumb;
    const r = f.read;
    if (!r) return this.arrow.update(dt, null, this.d.rig);
    const arming = !w.walkingNow && !!w.pose.gait;
    this.arrow.update(
      dt,
      {
        at: r.tip,
        head: f.head,
        heading: w.walkingNow ? w.heading : w.pose.heading,
        run: (w.walkingNow ? w.gaitNow : w.pose.gait) === 'run',
        on: w.walkingNow ? 1 : arming ? 0.35 : 0,
      },
      this.d.rig,
    );
  }

  private lastDt = 1 / 60;
  private lastT = 0;

  /** Each held select's ray, in the viewer's frame, against where it started. */
  private updateRays() {
    const now = performance.now() / 1000;
    this.lastDt = this.lastT ? Math.min(0.1, Math.max(1 / 240, now - this.lastT)) : 1 / 60;
    this.lastT = now;
    this.selectMove = null;
    const xr = this.d.renderer.xr;
    const frame = xr.getFrame?.();
    const ref = xr.getReferenceSpace?.();
    if (!frame || !ref || !this.selects.size) return;
    const viewer = frame.getViewerPose(ref);
    if (!viewer) return;
    const vq = this.tmpQ.set(viewer.transform.orientation.x, viewer.transform.orientation.y, viewer.transform.orientation.z, viewer.transform.orientation.w).invert();
    const vp = viewer.transform.position;
    for (const s of this.selects.values()) {
      const pose = frame.getPose(s.src.targetRaySpace, ref);
      if (!pose) continue;
      const o = pose.transform.orientation,
        p = pose.transform.position;
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w)).applyQuaternion(vq);
      const origin = new THREE.Vector3(p.x - vp.x, p.y - vp.y, p.z - vp.z).applyQuaternion(vq);
      if (!s.start) {
        s.start = { dir, origin };
        s.drag.start(0, 0);
        continue;
      }
      const [x, y] = rayOffset(s.start.dir, s.start.origin, dir, origin);
      s.drag.move(x, y);
      this.selectMove = { deg: THREE.MathUtils.radToDeg(s.start.dir.angleTo(dir)), cm: s.start.origin.distanceTo(origin) * 100 };
      // A drag isn't a click: tell the laser (interaction.ts) not to press on release.
      if (s.drag.dragging) for (const h of this.d.hands.hands) if (h.ctrl.userData.inputSource === s.src) h.ctrl.userData.locoDrag = true;
    }
  }
}
