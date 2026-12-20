import * as THREE from 'three';
import { allLayers } from './cull';
import { replyPrompt } from './replyhud';
import { handRaised, Hysteresis, POINTER, RaySmoother, ThumbClick, type FingerAim } from './tablepointer';

/**
 * One interaction path for every device. Games register Interactables; mouse
 * clicks, touch taps and VR controller/hand "select" all arrive as onSelect with
 * the same raycast hit. Games never know which device was used.
 */

export type InputSource = 'mouse' | 'touch' | 'xr';

export interface SelectEvent {
  hit: THREE.Intersection;
  source: InputSource;
  /** Local point on the interactable's object (handy for surfaces like the felt). */
  local: THREE.Vector3;
}

export interface Interactable {
  object: THREE.Object3D;
  kind?: 'button' | 'surface' | 'floor';
  /** A surface you can tap with a fingertip (e.g. a betting layout): pokes reach it whatever its size. */
  pokeable?: boolean;
  /**
   * A betting felt: only a deliberate point presses it (index finger out, the
   * other fingers curled, pushed into the cloth). An open hand, a palm or a
   * fist resting on it does nothing. A pointing finger over it hovers it.
   */
  felt?: boolean;
  /** The table pointer (tablepointer.ts) can reach it: a panel, the table's own controls. Felts can unless this is false. */
  pointable?: boolean;
  /** The table pointer passes through it where this is false (a panel's gaps between buttons). */
  solidAt?(hit: THREE.Intersection): boolean;
  onSelect?(e: SelectEvent): void;
  onHover?(e: SelectEvent | null): void;
  enabled?(): boolean;
  /** What a click/point would do, shown next to the crosshair (e.g. "Order a drink"). */
  label?: string | ((e: SelectEvent) => string | null);
}

/** An index fingertip this frame (VR). */
export interface Poker {
  id: 'left' | 'right';
  tip: THREE.Vector3;
  /** Index finger straight: presses buttons and menus. */
  extended: boolean;
  /** Pointing (index out, the other fingers curled): the only pose that presses a betting felt. */
  pointing?: boolean;
}

/** A pointing fingertip over a felt: the item, the spot under the tip, what it would bet, how high above. */
export interface FeltHover {
  item: Interactable;
  e: SelectEvent;
  label: string | null;
  height: number;
}

interface Pointer {
  ray: THREE.Ray;
  hovered: Interactable | null;
  lastHit: THREE.Intersection | null;
}

const HOVER_COLOR = 0xffe9a8;

interface ControllerEntry {
  ctrl: THREE.Group;
  pointer: Pointer;
  laser: THREE.Line;
  reticle: THREE.Mesh;
  /** Table pointer (tablepointer.ts): the steadied ray, whether a hand is up and pointing, its gold ray and dot. */
  tp: {
    smooth: RaySmoother;
    raised: Hysteresis;
    line: THREE.Line;
    dot: THREE.Mesh;
    /** What it was on when the pinch / trigger went down (what a select then presses). */
    pending: { item: Interactable; hit: THREE.Intersection } | null;
    pressing: boolean;
    live: boolean;
    /** What it was on, the last moment or so (a pinch presses what it was on just before the pinch pulled the finger off). */
    hist: { t: number; r: { item: Interactable; hit: THREE.Intersection } | null }[];
    /** The thumb-on-middle-finger click (hand tracking). */
    thumb: ThumbClick;
    /** When the thumb last clicked (a pinch the runtime reports from the same move isn't a second press). */
    clickAt: number;
    /** The thumb clicked this frame. */
    click: boolean;
  };
}

/** The table pointer's ray: gold, fading out toward its end (a line with per-vertex alpha). */
function goldRay(): THREE.Line {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3).setUsage(THREE.DynamicDrawUsage));
  // Bright at the hand, half way, gone at the end.
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 0.85, 0.45, 0.75, 1, 0.82, 0.4, 0.4, 1, 0.8, 0.35, 0]), 4));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
  line.frustumCulled = false;
  line.raycast = () => {};
  line.renderOrder = 997;
  line.visible = false;
  line.name = 'table-pointer-ray';
  return line;
}

export class Interaction {
  private items: Interactable[] = [];
  private raycaster = new THREE.Raycaster();
  private mouse: Pointer = { ray: new THREE.Ray(), hovered: null, lastHit: null };
  private ndc = new THREE.Vector2();
  private pointerDown: { x: number; y: number; t: number; id: number } | null = null;
  private dragged = false;
  private controllers: ControllerEntry[] = [];
  private tmpMat = new THREE.Matrix4();
  /** Called with pixel deltas when the user drags on the desktop canvas (look around). */
  onDrag: ((dx: number, dy: number, touch: boolean) => void) | null = null;
  /**
   * A finger going down (a phone): true takes it (touchfight.ts: it's on
   * someone, a slap or a punch maybe), and it neither turns the view nor taps
   * anything here unless it's handed back (`release`, `tapAt`).
   */
  claim: ((e: PointerEvent) => boolean) | null = null;
  private claimed = new Set<number>();
  /** Called with mouse deltas while the pointer is locked (first-person look). */
  onLook: ((dx: number, dy: number) => void) | null = null;

  private get locked() {
    return document.pointerLockElement === this.dom;
  }

  /** What the desktop crosshair or cursor is over right now, with its label. */
  hoverLabel(): string | null {
    const item = this.mouse.hovered;
    if (!item || !item.label || !this.mouse.lastHit) return null;
    if (typeof item.label === 'string') return item.label;
    return item.label(this.event(item, this.mouse.lastHit, 'mouse'));
  }

  constructor(
    private dom: HTMLElement,
    private camera: THREE.PerspectiveCamera,
    private renderer: THREE.WebGLRenderer,
    rig: THREE.Object3D,
  ) {
    this.raycaster.far = 30;
    // Things culled from view (cull.ts moves them to another layer) can still be pointed at.
    allLayers(this.raycaster);
    allLayers(this.pokeRay);
    dom.addEventListener('pointerdown', (e) => {
      if ((e.pointerType === 'touch' || !this.locked) && this.claim?.(e)) {
        this.claimed.add(e.pointerId);
        return;
      }
      this.pointerDown = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      this.dragged = false;
    });
    dom.addEventListener('pointermove', (e) => {
      if (this.locked) {
        this.onLook?.(e.movementX, e.movementY);
        this.ndc.set(0, 0);
        return;
      }
      if (this.claimed.has(e.pointerId)) return;
      if (this.pointerDown && this.pointerDown.id === e.pointerId) {
        const dx = e.clientX - this.pointerDown.x,
          dy = e.clientY - this.pointerDown.y;
        if (this.dragged || Math.hypot(dx, dy) > 6) {
          this.dragged = true;
          this.onDrag?.(e.movementX, e.movementY, e.pointerType === 'touch');
        }
      }
      this.setNdc(e);
    });
    const unclaim = (e: PointerEvent) => this.claimed.delete(e.pointerId);
    dom.addEventListener('pointercancel', unclaim);
    dom.addEventListener('pointerup', (e) => {
      if (this.claimed.has(e.pointerId)) {
        // (After whoever claimed it has read the lift: they listen on the same element.)
        queueMicrotask(() => this.claimed.delete(e.pointerId));
        return;
      }
      if (!this.pointerDown) return;
      this.pointerDown = null;
      if (this.dragged) return;
      if (this.locked) this.ndc.set(0, 0);
      else this.setNdc(e);
      this.updateMouseRay();
      const hit = this.cast(this.mouse);
      // In first-person mode you walk; clicking the floor does nothing.
      if (hit && !(this.locked && hit.item.kind === 'floor')) this.fire(hit, e.pointerType === 'touch' ? 'touch' : 'mouse');
    });
    dom.addEventListener('pointerleave', () => {
      this.pointerDown = null;
      this.setHover(this.mouse, null);
    });

    // Two controllers or hands, and room for a gaze-and-pinch transient pointer (Android XR) beside them.
    for (let i = 0; i < 4; i++) this.addController(i, rig);
  }

  /** A claimed finger turned out to be a look round: from here its drag turns the view as any other. */
  release(e: PointerEvent) {
    if (!this.claimed.delete(e.pointerId)) return;
    this.pointerDown = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    this.dragged = true;
  }

  /** A claimed finger was an ordinary tap after all (on someone's body: talk to them): tap what's there. */
  tapAt(clientX: number, clientY: number) {
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.updateMouseRay();
    const hit = this.cast(this.mouse);
    if (hit) this.fire(hit, 'touch');
  }

  private probe = new THREE.Raycaster();
  private probeNdc = new THREE.Vector2();

  /**
   * How far (m) the nearest clickable thing (not the floor) under the screen
   * spot (x, y) is (CSS px; `center`: the crosshair), or null: nothing there.
   * Doesn't touch the hover (mousefight.ts: a glass in someone's hand, a button in front of them).
   */
  thingAt(clientX: number, clientY: number, center = false): number | null {
    const r = this.dom.getBoundingClientRect();
    if (center) this.probeNdc.set(0, 0);
    else this.probeNdc.set(((clientX - r.left) / (r.width || 1)) * 2 - 1, -((clientY - r.top) / (r.height || 1)) * 2 + 1);
    this.camera.updateWorldMatrix(true, false);
    this.probe.setFromCamera(this.probeNdc, this.camera);
    this.probe.far = this.raycaster.far;
    allLayers(this.probe);
    const objs = this.items.filter((i) => i.kind !== 'floor' && i.object.visible && (i.enabled?.() ?? true)).map((i) => i.object);
    for (const hit of this.probe.intersectObjects(objs, true)) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.interactable) o = o.parent;
      if (o && (o.userData.interactable as Interactable).kind !== 'floor') return hit.distance;
    }
    return null;
  }

  register(item: Interactable): Interactable {
    item.kind ??= 'button';
    this.items.push(item);
    // Children already owned by another interactable (e.g. the felt inside a table) keep it.
    item.object.traverse((o) => (o.userData.interactable ??= item));
    return item;
  }

  unregister(item: Interactable) {
    this.items = this.items.filter((i) => i !== item);
  }

  private setNdc(e: PointerEvent) {
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private updateMouseRay() {
    // The view may have turned since the last render: use the current transform.
    this.camera.updateWorldMatrix(true, false);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.mouse.ray.copy(this.raycaster.ray);
  }

  private cast(p: Pointer): { item: Interactable; hit: THREE.Intersection } | null {
    this.raycaster.ray.copy(p.ray);
    const objs = this.items.filter((i) => i.object.visible && (i.enabled?.() ?? true)).map((i) => i.object);
    const hits = this.raycaster.intersectObjects(objs, true);
    for (const hit of hits) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.interactable) o = o.parent;
      if (o) {
        p.lastHit = hit;
        return { item: o.userData.interactable as Interactable, hit };
      }
    }
    p.lastHit = null;
    return null;
  }

  private event(item: Interactable, hit: THREE.Intersection, source: InputSource): SelectEvent {
    return { hit, source, local: item.object.worldToLocal(hit.point.clone()) };
  }

  /** Screens: something was clicked or tapped (before it acts): your hand reaches for it (fphands.ts). */
  onFire: ((item: Interactable, hit: THREE.Intersection, source: InputSource) => void) | null = null;

  private fire(r: { item: Interactable; hit: THREE.Intersection }, source: InputSource) {
    if (source !== 'xr') this.onFire?.(r.item, r.hit, source);
    r.item.onSelect?.(this.event(r.item, r.hit, source));
  }

  private setHover(p: Pointer, r: { item: Interactable; hit: THREE.Intersection } | null, source: InputSource = 'mouse') {
    const next = r?.item ?? null;
    if (p.hovered && p.hovered !== next) p.hovered.onHover?.(null);
    p.hovered = next;
    if (r) r.item.onHover?.(this.event(r.item, r.hit, source));
  }

  private addController(index: number, rig: THREE.Object3D) {
    const ctrl = this.renderer.xr.getController(index);
    rig.add(ctrl);
    const laserGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const laser = new THREE.Line(
      laserGeo,
      new THREE.LineBasicMaterial({ color: 0xfff1c7, transparent: true, opacity: 0.7 }),
    );
    laser.scale.z = 5;
    laser.visible = false;
    ctrl.add(laser);
    const reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.008, 0.013, 24),
      new THREE.MeshBasicMaterial({ color: HOVER_COLOR, depthTest: false, transparent: true }),
    );
    reticle.renderOrder = 999;
    reticle.visible = false;
    rig.parent ? rig.parent.add(reticle) : rig.add(reticle);
    const pointer: Pointer = { ray: new THREE.Ray(), hovered: null, lastHit: null };
    const line = goldRay();
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.0055, 20),
      new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    dot.renderOrder = 999;
    dot.visible = false;
    dot.raycast = () => {};
    dot.name = 'table-pointer-dot';
    const world = rig.parent ?? rig;
    world.add(line, dot);
    const tp: ControllerEntry['tp'] = { smooth: new RaySmoother(), raised: new Hysteresis(POINTER.raise.on, POINTER.raise.off), line, dot, pending: null, pressing: false, live: false, hist: [], thumb: new ThumbClick(), clickAt: -1, click: false };
    const entry: ControllerEntry = { ctrl, pointer, laser, reticle, tp };
    this.controllers.push(entry);
    ctrl.addEventListener('connected', (e: any) => {
      const mode = e.data?.targetRayMode;
      laser.visible = mode === 'tracked-pointer' || mode === 'transient-pointer' || !!e.data?.hand;
      ctrl.userData.connected = true;
      ctrl.userData.handedness = e.data?.handedness;
      ctrl.userData.gamepad = e.data?.gamepad;
      ctrl.userData.isHand = !!e.data?.hand;
      ctrl.userData.profiles = [...(e.data?.profiles ?? [])];
      ctrl.userData.inputSource = e.data;
    });
    // A hand pinch while a reply prompt is up answers the reply (replyhud.ts): it doesn't also press
    // whatever the laser points at, even when it's let go after the prompt has closed.
    ctrl.addEventListener('selectstart', () => {
      if (ctrl.userData.isHand && replyPrompt.busy()) ctrl.userData.suppressSelect = true;
      // Table pointer: a select presses what the ray was on as the pinch began (the hand moves as it pinches).
      tp.pressing = true;
      tp.pending = this.tableMode() && tp.live ? this.pinchTarget(entry) : null;
    });
    ctrl.addEventListener('selectend', () => (tp.pressing = false));
    ctrl.addEventListener('disconnected', () => {
      laser.visible = false;
      reticle.visible = false;
      ctrl.userData.connected = false;
      this.setHover(pointer, null);
      this.hideTable(entry);
      tp.smooth.reset();
      tp.raised.reset();
      tp.pending = null;
      tp.pressing = false;
      tp.hist.length = 0;
    });
    ctrl.addEventListener('select', () => {
      // A pinch/trigger that grabbed something is not also a laser select; nor is one that walked you (xrlocoinput.ts).
      const pending = tp.pending;
      tp.pending = null;
      if (ctrl.userData.grabbing || ctrl.userData.suppressSelect || ctrl.userData.locoDrag) {
        ctrl.userData.suppressSelect = false;
        return;
      }
      // At a betting table: the table pointer (it reaches only that table's targets).
      if (this.tableMode()) {
        // The thumb clicked a moment ago (the runtime saw a pinch in the same move): already pressed.
        if (tp.clickAt >= 0 && performance.now() / 1000 - tp.clickAt < 0.6) return;
        const r = pending ?? (this.updateTableRay(entry, 0) ? this.castTable(pointer) : null);
        if (r && (r.item.enabled?.() ?? true) && r.item.object.visible) {
          this.fire(r, 'xr');
          this.pulse(ctrl, 0.4, 30);
          this.onTableSelect?.(r.item);
        }
        return;
      }
      // Hands only: with the lasers off, things are pressed by touch, not pointed at.
      if (!this.lasersOn()) return;
      this.updateControllerRay(entry);
      const r = this.cast(pointer);
      if (r) {
        this.fire(r, 'xr');
        this.pulse(ctrl, 0.4, 30);
      }
    });
  }

  /** What kind of thing this controller's laser is on right now (null: nothing, or no laser). */
  pointedKind(ctrl: THREE.Group): Interactable['kind'] | null {
    const c = this.controllers.find((x) => x.ctrl === ctrl);
    return c?.pointer.hovered?.kind ?? null;
  }

  controller(handedness: 'left' | 'right'): THREE.Group | undefined {
    return this.controllers.find((c) => c.ctrl.userData.handedness === handedness)?.ctrl;
  }

  gamepads(): { handedness: string; gamepad: Gamepad; isHand: boolean; profiles: string[] }[] {
    const out: { handedness: string; gamepad: Gamepad; isHand: boolean; profiles: string[] }[] = [];
    for (const c of this.controllers) {
      if (c.ctrl.userData.connected && c.ctrl.userData.gamepad) {
        out.push({ handedness: c.ctrl.userData.handedness ?? 'none', gamepad: c.ctrl.userData.gamepad, isHand: !!c.ctrl.userData.isHand, profiles: c.ctrl.userData.profiles ?? [] });
      }
    }
    return out;
  }

  pulse(ctrl: THREE.Group, intensity: number, ms: number) {
    const gp = ctrl.userData.gamepad as Gamepad | undefined;
    (gp?.hapticActuators?.[0] as any)?.pulse?.(intensity, ms);
  }

  private updateControllerRay(c: ControllerEntry) {
    this.tmpMat.identity().extractRotation(c.ctrl.matrixWorld);
    c.pointer.ray.origin.setFromMatrixPosition(c.ctrl.matrixWorld);
    c.pointer.ray.direction.set(0, 0, -1).applyMatrix4(this.tmpMat);
  }

  /** Laser pointers on? (Off by default: real hands, touch and grab.) */
  lasersOn: () => boolean = () => true;
  /**
   * Fingertips that can press things by touch (VR): each frame the game says
   * where your index fingertips are, whether the index finger is straight
   * (`extended`: presses buttons and menus) and whether the hand is pointing
   * (`pointing`: index out, the other fingers curled; the only thing that
   * presses a betting felt).
   */
  pokers: (() => Poker[]) | null = null;
  /** A fingertip pressed something (buzz that hand). */
  onPoke: ((id: 'left' | 'right') => void) | null = null;
  /** A pointing finger is about to press a felt: false stops it (no chip to put down; say why). */
  feltGate: ((id: 'left' | 'right', item: Interactable, e: SelectEvent) => boolean) | null = null;
  /** A pointing finger pressed a felt (after its onSelect ran). */
  onFeltPoke: ((id: 'left' | 'right', item: Interactable, e: SelectEvent) => void) | null = null;
  private pokePrev = new Map<string, THREE.Vector3>();
  private pokeCool = new Map<string, number>();
  private pokeRay = new THREE.Raycaster();
  private tmpV = new THREE.Vector3();
  private feltBox = new Map<Interactable, { box: THREE.Box3; key: string }>();
  private hovering = new Map<'left' | 'right', FeltHover>();

  /** What a pointing fingertip is over (a felt just under it), per hand. */
  fingerHover(id: 'left' | 'right'): FeltHover | null {
    return this.hovering.get(id) ?? null;
  }

  /** Is a fingertip within reach of a betting felt (over the table, a hand's length above it)? */
  nearFelt(tip: THREE.Vector3, margin = 0.35): boolean {
    for (const i of this.items) {
      if (!i.felt || !i.object.visible || !(i.enabled?.() ?? true)) continue;
      // Cached, and measured again only if the felt moved (poker's follows your seat).
      const m = i.object.matrixWorld.elements;
      const key = `${m[12].toFixed(3)},${m[13].toFixed(3)},${m[14].toFixed(3)},${m[0].toFixed(3)}`;
      let c = this.feltBox.get(i);
      if (!c || c.key !== key) this.feltBox.set(i, (c = { box: new THREE.Box3().setFromObject(i.object), key }));
      const b = c.box;
      if (tip.x > b.min.x - margin && tip.x < b.max.x + margin && tip.z > b.min.z - margin && tip.z < b.max.z + margin && tip.y > b.min.y - 0.1 && tip.y < b.max.y + margin) return true;
    }
    return false;
  }

  /**
   * Touch to press: a fingertip that pushes into a button or a menu panel
   * (face first) presses it, at the spot it touched. Betting felts only take a
   * pointing finger pressed into the cloth; a pointing finger held over one
   * hovers the spot under it (the table shows a ghost chip there).
   */
  updatePokes() {
    const now = performance.now() / 1000;
    const seen = new Set<string>();
    for (const f of this.pokers?.() ?? []) {
      seen.add(f.id);
      const prev = this.pokePrev.get(f.id);
      this.pokePrev.set(f.id, f.tip.clone());
      this.updateFeltHover(f);
      if (!prev || !f.extended || now < (this.pokeCool.get(f.id) ?? 0)) continue;
      const move = f.tip.clone().sub(prev);
      const len = move.length();
      if (len < 0.002 || len > 0.25) continue;
      const dir = move.divideScalar(len);
      // Buttons and panels near the fingertip only; felts only for a pointing hand.
      const near = this.items.filter((i) => {
        if (!i.object.visible || !(i.enabled?.() ?? true)) return false;
        // At a table with the pointer on, touching the felt bets nothing (the pointer does).
        if (i.felt) return !!f.pointing && !this.tableMode();
        if (i.pokeable) return true;
        if (i.kind === 'surface' || i.kind === 'floor') return false;
        // Big things (a whole counter, a table) aren't buttons to poke.
        const r = (i.object.userData.pokeR ??= new THREE.Box3().setFromObject(i.object).getBoundingSphere(new THREE.Sphere()).radius) as number;
        if (r > 0.8) return false;
        return i.object.getWorldPosition(this.tmpV).distanceTo(f.tip) < 1.2;
      });
      if (!near.length) continue;
      this.pokeRay.set(prev.clone().addScaledVector(dir, -0.01), dir);
      this.pokeRay.far = len + 0.022;
      const hits = this.pokeRay.intersectObjects(
        near.map((i) => i.object),
        true,
      );
      for (const hit of hits) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData.interactable) o = o.parent;
        if (!o) continue;
        const item = o.userData.interactable as Interactable;
        // A felt hit through a hand-sized table group may be another interactable's mesh: only the felt's own.
        if (!near.includes(item)) continue;
        const n = hit.face?.normal.clone().transformDirection(hit.object.matrixWorld);
        // Pressing into the face (not grazing along it, not from behind). A felt wants a press, not a brush.
        if (n && Math.abs(n.dot(dir)) < (item.felt ? 0.55 : 0.3)) continue;
        this.pokeCool.set(f.id, now + 0.4);
        const e = this.event(item, hit, 'xr');
        if (item.felt && this.feltGate && !this.feltGate(f.id, item, e)) break;
        item.onSelect?.(e);
        this.onPoke?.(f.id);
        if (item.felt) this.onFeltPoke?.(f.id, item, e);
        break;
      }
    }
    for (const id of ['left', 'right'] as const) if (!seen.has(id)) this.setFingerHover(id, null);
  }

  /** The felt just under a pointing fingertip (straight down, a few cm), hovered. */
  private updateFeltHover(f: Poker) {
    let next: FeltHover | null = null;
    if (f.pointing && !this.tableMode()) {
      const felts = this.items.filter((i) => i.felt && i.object.visible && (i.enabled?.() ?? true));
      if (felts.length && this.nearFelt(f.tip, 0.05)) {
        this.pokeRay.set(f.tip.clone().setY(f.tip.y + 0.01), new THREE.Vector3(0, -1, 0));
        this.pokeRay.far = 0.13;
        for (const hit of this.pokeRay.intersectObjects(
          felts.map((i) => i.object),
          true,
        )) {
          let o: THREE.Object3D | null = hit.object;
          while (o && !o.userData.interactable) o = o.parent;
          const item = o?.userData.interactable as Interactable | undefined;
          if (!item || !felts.includes(item)) continue;
          const e = this.event(item, hit, 'xr');
          const label = typeof item.label === 'function' ? item.label(e) : (item.label ?? null);
          next = { item, e, label, height: f.tip.y - hit.point.y };
          break;
        }
      }
    }
    this.setFingerHover(f.id, next);
  }

  private setFingerHover(id: 'left' | 'right', next: FeltHover | null) {
    const was = this.hovering.get(id) ?? null;
    if (was && was.item !== next?.item) was.item.onHover?.(null);
    if (next) {
      this.hovering.set(id, next);
      next.item.onHover?.(next.e);
    } else this.hovering.delete(id);
  }

  /**
   * Screens: aim from the centre of the view (a game controller is in use, gamepad.ts):
   * the crosshair, not the cursor, is what's hovered and what A uses.
   */
  aimCenter = false;

  /** Is the crosshair / cursor on something you can use (not the floor)? */
  aimTarget(): boolean {
    const h = this.mouse.hovered;
    return !!h && h.kind !== 'floor';
  }

  /** Screens: use what's at the centre of the view, as a click there would (a game controller's A). */
  useAim(): boolean {
    this.ndc.set(0, 0);
    this.updateMouseRay();
    const hit = this.cast(this.mouse);
    if (!hit || hit.item.kind === 'floor') return false;
    this.fire(hit, 'mouse');
    return true;
  }

  /** VR: the gaze ray (from the middle of your eyes, straight ahead), for a game controller paired to the headset. */
  private gaze: Pointer = { ray: new THREE.Ray(), hovered: null, lastHit: null };
  private gazeOn = false;
  private gazeQ = new THREE.Quaternion();

  /** VR: aim the gaze ray (on) and hover what it's on; returns the hit (null: nothing you can press). */
  updateGaze(on: boolean): THREE.Intersection | null {
    if (!on || !this.renderer.xr.isPresenting) {
      if (this.gazeOn) this.setHover(this.gaze, null, 'xr');
      this.gazeOn = false;
      return null;
    }
    this.gazeOn = true;
    this.camera.updateWorldMatrix(true, false);
    this.gaze.ray.origin.setFromMatrixPosition(this.camera.matrixWorld);
    this.gaze.ray.direction.set(0, 0, -1).applyQuaternion(this.camera.getWorldQuaternion(this.gazeQ));
    const r = this.cast(this.gaze);
    const use = r && r.item.kind !== 'floor' ? r : null;
    this.setHover(this.gaze, use, 'xr');
    return use?.hit ?? null;
  }

  /** VR: press what the gaze ray is on (a game controller's A). */
  gazeSelect(): boolean {
    if (!this.gazeOn) return false;
    const r = this.cast(this.gaze);
    if (!r || r.item.kind === 'floor') return false;
    this.fire(r, 'xr');
    return true;
  }

  // --- Table pointer (tablepointer.ts) ------------------------------------------------------------

  /** At a betting / card table in VR: the gold table pointer is on (main.ts decides; off: hands only / lasers). */
  tableMode: () => boolean = () => false;
  /** The table top's height there (a hand resting on it isn't pointing). */
  surfaceY: () => number = () => 0.78;
  /** Something was pressed with the table pointer (a click for your ears). */
  onTableSelect: ((item: Interactable) => void) | null = null;
  /**
   * Your pointing finger (VR, at a table): its tip, which way it points and
   * whether it's pointing (hand tracking), or the fingertip of the hand on a
   * controller. The ray comes out of it. Null: use the runtime's target ray.
   */
  fingerAim: ((side: 'left' | 'right', hand: boolean) => FingerAim | null) | null = null;
  /** That hand is palm up (your bank is open on it): no ray from it. */
  palmUp: (side: 'left' | 'right') => boolean = () => false;
  private tpClock = -1;
  private tpHead = new THREE.Vector3();
  private tpLook = new THREE.Vector3();

  /** Is this controller's table pointer live and on something (a pinch there presses it, it doesn't walk you)? */
  tableBusy(ctrl: THREE.Group): boolean {
    const c = this.controllers.find((x) => x.ctrl === ctrl);
    return !!c && this.tableMode() && c.tp.live && (!!c.pointer.hovered || !!c.tp.pending);
  }

  /** The same for an XR input source (a transient pointer's press that began on a target). */
  tableBusySource(src: unknown): boolean {
    const c = this.controllers.find((x) => x.ctrl.userData.inputSource === src);
    return !!c && this.tableBusy(c.ctrl);
  }

  /**
   * Is this side's table pointer aiming (VR, table pointer on)? A controller's
   * always is (it has the trigger and the panel); a tracked hand's while it's
   * raised and pointing. Meanwhile that hand's signals at the card tables
   * (blackjack's tap / wave, poker's knock / sweep) aren't read: swinging a
   * controller over your cards to reach the panel isn't a wave to stand.
   */
  tableAiming(side: 'left' | 'right'): boolean {
    if (!this.tableMode()) return false;
    return this.controllers.some((c) => c.ctrl.userData.connected && c.ctrl.userData.handedness === side && (c.tp.live || !c.ctrl.userData.isHand));
  }

  /** The table pointer's rays this frame (tests and the headless check): origin, direction, what it's on. */
  tableRays(): { handedness: string; origin: THREE.Vector3; dir: THREE.Vector3; on: Interactable | null; point: THREE.Vector3 | null }[] {
    return this.controllers
      .filter((c) => c.ctrl.userData.connected && c.tp.live)
      .map((c) => ({ handedness: c.ctrl.userData.handedness ?? 'none', origin: c.tp.smooth.origin.clone(), dir: c.tp.smooth.dir.clone(), on: c.pointer.hovered, point: c.pointer.lastHit?.point.clone() ?? null }));
  }

  /** What the table pointer can reach: felts, and things marked pointable (the table panel, menus), within its reach. */
  private castTable(p: Pointer): { item: Interactable; hit: THREE.Intersection } | null {
    this.raycaster.ray.copy(p.ray);
    const far = this.raycaster.far;
    this.raycaster.far = POINTER.far;
    const ok = this.items.filter((i) => ((i.felt && i.pointable !== false) || i.pointable) && i.kind !== 'floor' && i.object.visible && (i.enabled?.() ?? true));
    const hits = this.raycaster.intersectObjects(
      ok.map((i) => i.object),
      true,
    );
    this.raycaster.far = far;
    for (const hit of hits) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.interactable) o = o.parent;
      const item = o?.userData.interactable as Interactable | undefined;
      // Through a table group (blackjack's felt is the whole table): only an item the pointer may reach.
      if (!item || !ok.includes(item)) continue;
      if (item.solidAt && !item.solidAt(hit)) continue;
      p.lastHit = hit;
      return { item, hit };
    }
    p.lastHit = null;
    return null;
  }

  /**
   * Aim this controller's table pointer, live while a controller is connected
   * (out of the fingertip of the hand on it, along its aim), a tracked hand is
   * raised and pointing (out of the index fingertip, along the finger,
   * steadied), or a transient pointer is pressed. A palm turned up (your bank)
   * isn't pointing. False: not live.
   */
  private updateTableRay(c: ControllerEntry, dt: number): boolean {
    const ud = c.ctrl.userData;
    c.ctrl.updateWorldMatrix(true, false);
    this.updateControllerRay(c);
    const transient = ud.inputSource?.targetRayMode === 'transient-pointer';
    const hand = !!ud.isHand && !transient;
    const side: 'left' | 'right' | null = ud.handedness === 'left' || ud.handedness === 'right' ? ud.handedness : null;
    const aim = !transient && side ? (this.fingerAim?.(side, hand) ?? null) : null;
    const ray = c.pointer.ray;
    // From the fingertip (a controller's: only if the hand on it is where the controller is).
    const fromTip = !!aim && (hand || aim.tip.distanceTo(ray.origin) < 0.2);
    if (fromTip) {
      ray.origin.copy(aim!.tip);
      // A hand: along the finger, leaned a little toward the runtime's (steadier) target ray.
      if (hand && aim!.dir) ray.direction.multiplyScalar(POINTER.blend).addScaledVector(aim!.dir, 1 - POINTER.blend).normalize();
    }
    c.tp.smooth.update(dt, ray.origin, ray.direction, hand ? POINTER.hand : POINTER.ctrl);
    const palmUp = !!side && !transient && this.palmUp(side);
    if (hand) {
      if (dt > 0) {
        this.camera.updateWorldMatrix(true, false);
        this.tpHead.setFromMatrixPosition(this.camera.matrixWorld);
        this.tpLook.set(0, 0, -1).transformDirection(this.camera.matrixWorld);
        const up = handRaised(c.tp.smooth.origin, c.tp.smooth.dir, this.tpHead, this.tpLook.x, this.tpLook.z, this.surfaceY(), aim?.pointing ? POINTER.raise.aheadPointing : POINTER.raise.ahead);
        c.tp.raised.update(dt, up && (!aim || aim.pointing) && !palmUp);
      }
      c.tp.live = c.tp.raised.on;
    } else c.tp.live = !palmUp;
    if (fromTip) {
      // The ray starts on the fingertip itself (the steadying is for the direction).
      c.tp.smooth.origin.copy(aim!.tip);
    }
    ray.origin.copy(c.tp.smooth.origin);
    ray.direction.copy(c.tp.smooth.dir);
    // The thumb click: tapped down onto the curled middle finger.
    c.tp.click = hand && !!aim && dt > 0 && c.tp.thumb.update(dt, aim.thumbGap);
    return c.tp.live;
  }

  /** What a pinch presses: what the ray was on just before it closed (a tracked hand), else what it's on. */
  private pinchTarget(c: ControllerEntry): { item: Interactable; hit: THREE.Intersection } | null {
    const now = c.pointer.hovered && c.pointer.lastHit ? { item: c.pointer.hovered, hit: c.pointer.lastHit } : null;
    if (!c.ctrl.userData.isHand) return now;
    const t = performance.now() / 1000 - POINTER.pinchBack;
    let back: (typeof c.tp.hist)[number] | null = null;
    for (const h of c.tp.hist) if (h.t <= t) back = h;
    return back?.r ?? now;
  }

  private hideTable(c: ControllerEntry) {
    c.tp.live = false;
    c.tp.line.visible = false;
    c.tp.dot.visible = false;
  }

  /** Per frame at a table: aim, hover (highlights before the pinch), draw the gold ray and its dot. */
  private updateTable(c: ControllerEntry, dt: number) {
    c.laser.visible = false;
    c.reticle.visible = false;
    if (c.ctrl.userData.grabbing || (c.ctrl.userData.nearGrab && !c.tp.pressing) || !this.updateTableRay(c, dt)) {
      this.hideTable(c);
      c.tp.hist.length = 0;
      if (c.ctrl.userData.grabbing || !c.tp.pressing) this.setHover(c.pointer, null, 'xr');
      return;
    }
    // While pinched, the hover stays on what the pinch began on (no flicker to the next button).
    const r = c.tp.pressing && c.tp.pending ? c.tp.pending : this.castTable(c.pointer);
    if (c.tp.pressing && !c.tp.pending && r) c.tp.pending = r;
    this.setHover(c.pointer, r, 'xr');
    // What it's been on (a pinch looks back a moment: see pinchTarget).
    const now = performance.now() / 1000;
    const hist = c.tp.hist;
    if (!c.tp.pressing) hist.push({ t: now, r });
    while (hist.length && hist[0].t < now - 0.5) hist.shift();
    // The thumb tapped down on the middle finger: press what the ray is on (the pointing finger didn't move).
    if (c.tp.click && !c.tp.pressing && r && (r.item.enabled?.() ?? true)) {
      c.tp.clickAt = now;
      this.fire(r, 'xr');
      this.pulse(c.ctrl, 0.4, 30);
      this.onTableSelect?.(r.item);
    }
    const o = c.tp.smooth.origin,
      d = c.tp.smooth.dir;
    const len = r ? Math.min(r.hit.distance, POINTER.drawn) : POINTER.idle;
    const pos = (c.tp.line.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    pos.set([o.x, o.y, o.z, o.x + d.x * len * 0.5, o.y + d.y * len * 0.5, o.z + d.z * len * 0.5, o.x + d.x * len, o.y + d.y * len, o.z + d.z * len]);
    c.tp.line.geometry.getAttribute('position').needsUpdate = true;
    c.tp.line.visible = true;
    const dot = c.tp.dot;
    dot.visible = !!r;
    if (r) {
      const n = r.hit.face?.normal.clone().transformDirection(r.hit.object.matrixWorld) ?? new THREE.Vector3(0, 1, 0);
      if (n.dot(d) > 0) n.negate();
      dot.position.copy(r.hit.point).addScaledVector(n, 0.002);
      dot.lookAt(r.hit.point.clone().add(n));
      dot.scale.setScalar(Math.max(1, r.hit.distance * 0.9) * (c.tp.pressing ? 0.7 : 1));
    }
  }

  /** Per-frame hover update for mouse and VR pointers. */
  update() {
    if (this.renderer.xr.isPresenting) {
      this.updatePokes();
      const now = performance.now() / 1000;
      const dt = this.tpClock < 0 ? 0 : Math.min(0.1, now - this.tpClock);
      this.tpClock = now;
      const table = this.tableMode();
      for (const c of this.controllers) {
        if (!c.ctrl.userData.connected) continue;
        if (table) {
          this.updateTable(c, dt);
          continue;
        }
        if (c.tp.line.visible || c.tp.dot.visible) {
          this.hideTable(c);
          this.setHover(c.pointer, null, 'xr');
        }
        c.tp.smooth.reset();
        this.updateControllerRay(c);
        if (c.ctrl.userData.grabbing || c.ctrl.userData.nearGrab || !this.lasersOn()) {
          // Hand is busy holding or reaching for something: hide the laser.
          c.laser.visible = false;
          c.reticle.visible = false;
          this.setHover(c.pointer, null, 'xr');
          continue;
        }
        c.laser.visible = !!c.ctrl.userData.connected;
        const r = this.cast(c.pointer);
        this.setHover(c.pointer, r, 'xr');
        if (r) {
          c.laser.scale.z = r.hit.distance;
          c.reticle.visible = true;
          c.reticle.position.copy(r.hit.point);
          const n = r.hit.face?.normal.clone().transformDirection(r.hit.object.matrixWorld) ?? new THREE.Vector3(0, 1, 0);
          c.reticle.lookAt(r.hit.point.clone().add(n));
          c.reticle.position.addScaledVector(n, 0.002);
          c.reticle.scale.setScalar(Math.max(1, r.hit.distance * 0.6));
        } else {
          c.laser.scale.z = 5;
          c.reticle.visible = false;
        }
      }
    } else if (!this.pointerDown) {
      if (this.aimCenter) this.ndc.set(0, 0);
      this.updateMouseRay();
      const r = this.cast(this.mouse);
      this.setHover(this.mouse, r);
      this.dom.style.cursor = this.locked ? 'none' : r && r.item.kind !== 'floor' ? 'pointer' : r ? 'crosshair' : 'grab';
    }
  }
}

/** Gives a mesh a gentle highlight on hover (emissive lift). */
export function hoverGlow(mesh: THREE.Mesh, amount = 0.25): (e: SelectEvent | null) => void {
  const mat = mesh.material as THREE.MeshStandardMaterial;
  const base = mat.emissive?.clone() ?? new THREE.Color(0);
  const baseIntensity = mat.emissiveIntensity ?? 1;
  return (e) => {
    if (!mat.emissive) return;
    if (e) {
      mat.emissive.set(HOVER_COLOR);
      mat.emissiveIntensity = amount;
    } else {
      mat.emissive.copy(base);
      mat.emissiveIntensity = baseIntensity;
    }
  };
}
