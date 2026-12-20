import * as THREE from 'three';
import type { Interaction } from './interaction';
import type { Seat, Surface, World } from './world';
import { Crouch } from './crouch';
import { GRAVITY, MAX_SWIM_SPEED, StrokeHand, floatFeet, isDeep, newVState, strokeThrust, verticalStep, type VEvents } from './swimphys';
import { replyPrompt } from './replyhud';
import { PadLocomotion } from './padmove';
import type { TiltLook } from './gyrolook';
import { controllerJump, keysLoco, locoActive, stickDir } from './locofallback';
import { THUMB_HINT } from './thumbwalk';
import type { XrLocoInput } from './xrlocoinput';
import { IntentGate, StationLock, type Engaged, type StationEvent } from './station';
import { deskLieView, GetUpIntent, vrLieDrop, vrLieYaw, type LieSpot } from './bed';
import { Fader } from './net/fade';
import { HeightCalibrator } from './xrheight';
import { DRUNK_FX_MODES, pacedSpeed, stumbleStep, type DrunkFxMode, type Pace } from './buzz';
import { Course, HeadWalk, headWalkSpeed } from './headwalk';

/**
 * The player. Desktop: first-person walking (mouse-look with pointer lock, or
 * drag to look), WASD, Shift to hurry, collisions, footsteps and a little head
 * bob; sit down at a game for a framed view. VR: the headset drives the camera
 * inside the rig; the left stick walks (with a comfort vignette), the right
 * stick snap-turns (a touchpad without a stick works as the left stick:
 * padmove.ts), and pointing at the floor still teleports. Hand tracking with
 * no controller: walk with the left thumb (thumbwalk.ts) or in place (headwalk.ts). Hold the right
 * stick in (desktop: C) to crouch, or in deep water to swim down.
 */

export interface Viewpoint {
  id: string;
  label: string;
  /** Floor point the player stands (or sits) at. */
  position: THREE.Vector3;
  /** Facing direction, radians (0 looks toward -Z). */
  yaw: number;
  /** Desktop only: camera pitch and eye height. */
  pitch: number;
  eye: number;
  /** Desktop only: step back this far along the view for a wider shot. */
  back?: number;
  /** A framing for tall portrait screens (phones): replaces back/eye/pitch, shifts sideways. */
  portrait?: { back: number; eye: number; pitch: number; side?: number; at?: THREE.Vector3; yaw?: number };
}

/** On a portrait screen, use the viewpoint's portrait framing if it has one. */
function framed(v: Viewpoint, aspect: number): Viewpoint {
  if (aspect >= 0.85 || !v.portrait) return v;
  const p = v.portrait;
  const yaw = p.yaw ?? v.yaw;
  const side = p.side ?? 0;
  const base = p.at ?? v.position;
  const pos = base.clone().add(new THREE.Vector3(Math.cos(yaw) * side, 0, -Math.sin(yaw) * side));
  return { ...v, position: pos, yaw, back: p.back, eye: p.eye, pitch: p.pitch };
}

const desktopSpot = (v: Viewpoint) =>
  v.position.clone().add(new THREE.Vector3(Math.sin(v.yaw), 0, Math.cos(v.yaw)).multiplyScalar(v.back ?? 0));

const EYE = 1.65;
const WALK = 1.45;
const RUN = 3.0;
/** Your body's radius on the floor (walls, furniture, people). */
export const RADIUS = 0.25;
/**
 * Against waist-high furniture (tables, bars, counters, the DJ's console:
 * world.ts WAIST_HIGH) your head, which is what moves you, comes this close to
 * the edge: your eyes are about over your belly, so you stand with your body
 * against the rail, as in real life, instead of a body's width back.
 */
export const REACH_RADIUS = 0.06;
/** Take-off speed for a ~0.45 m jump. */
const JUMP_V = Math.sqrt(2 * GRAVITY * 0.45);
/** Highest ledge you can walk up (a stair, a curb). */
const STEP_UP = 0.36;
/** In the air, how much higher than a stair your feet still find a ledge (a 0.45 m jump clears the 0.6 m pool stage). */
const MANTLE = 0.15;
/** Desktop eye height sitting on a stool: this far above its seat. */
const SEATED_EYE = 0.52;
/** Once on a stool, you stay on it until your feet are this much further out. */
const SEAT_STAY = 0.08;
/** ...or this much while you're engaged there (station.ts): getting up takes a real step, not a lean. */
const SEAT_HOLD = 0.3;
/** Eye height while sitting on a stool (desktop). */
export const stoolEye = (seat: Seat) => THREE.MathUtils.clamp(seat.y + SEATED_EYE, 1.1, 1.45);

export class Player {
  readonly rig = new THREE.Group();
  private pitch = 0;
  private eye = EYE;
  private tween: { from: Viewpoint; to: Viewpoint; t: number; dur: number } | null = null;
  private keys = new Set<string>();
  private snapReady = true;
  /** VR comfort settings (saved per device; see the VR menu). */
  readonly comfort = loadComfort();
  private stride = 0;
  private bob = 0;
  /** Dancing on a screen (party/index.ts): the view bounces (m) and sways (radians) with the beat. */
  danceBob = 0;
  danceRoll = 0;
  /** A few drinks in, on a screen (drunk.ts): the view sways (radians); never in VR. */
  swayRoll = 0;
  swayPitch = 0;
  /** Drunk, on a screen: turning to look catches up this many seconds late (0: at once). Never in VR. */
  lookLag = 0;
  private lagYaw = 0;
  private lagPitch = 0;
  /**
   * How you move (drunk.ts, buzz.ts paceFor): your walk ×`walk` and your run
   * ×`run`. Sober both are 1: walking and running exactly as ever, no limit.
   * Drink only ever slows you (fully drunk, even a run is slower than a sober
   * walk). It scales your speed and nothing else: no camera motion of its own.
   */
  pace: Pace = { walk: 1, run: 1 };
  /** A slap's jolt (fight/you.ts): on a screen the view turns (radians) and springs back; in VR the head shifts a few cm and comes back. */
  private joltYaw = 0;
  private joltT = -1;
  private joltDir = new THREE.Vector2();
  private joltOff = 0;
  private speedNow = 0;
  /** The stumble's clock: runs only while you walk (buzz.ts stumbleStep). */
  private stumbleT = 0;
  private vignette: THREE.Mesh;
  private turnFlash = 0;
  /** The game the player is sitting at (desktop), if any. */
  seated: Viewpoint | null = null;
  /**
   * The stool you're on: walk onto a slot, table or bar stool and you sit on
   * it (desktop: your eyes come down to seated height; VR: your body sits).
   * Null when you're not over one, sitting at a game, airborne or swimming.
   */
  stool: Seat | null = null;
  /** Easing your eyes back up after a stool (desktop). */
  private stoolEyeT = false;
  /**
   * Lying on a bed (bed.ts), or null. On a screen the view lies back; in VR
   * the rig is lowered and turned so your eyes are at the pillow (your real
   * head is never turned). Walking (or selecting the bed) gets you up.
   */
  lying: LieSpot | null = null;
  /** You lay down (a spot) or got up (null). */
  onLie: ((spot: LieSpot | null) => void) | null = null;
  private getUpIntent = new GetUpIntent();
  /** VR: a short fade through black while you lie down and get up (comfort). */
  private lieFade: Fader;
  current: Viewpoint | null = null;
  onArrive: ((v: Viewpoint) => void) | null = null;
  onStep: ((surface: Surface, run: boolean) => void) | null = null;
  onStand: (() => void) | null = null;
  /** Vertical motion (feet height, speed, in the air) and the water safety net: see swimphys.ts. */
  private vs = newVState();
  private vEv: VEvents = { land: 0, splash: 0 };
  /** Height of your feet (0 on the casino floor; lower in the pool). */
  /** Knocked out (fight/): no walking or turning until you come round. */
  stunned = false;
  /** VR: your hands are on a game that uses the thumbsticks (the racing cabinet's wheel): no stick walking or turning. */
  anchored = false;
  /** A game holds your feet (the bowling stance on a screen): no walking or key turning; the game moves you. */
  held = false;

  get feetY() {
    return this.vs.feetY;
  }
  set feetY(y: number) {
    this.vs.feetY = y;
  }
  private get velY() {
    return this.vs.velY;
  }
  private set velY(v: number) {
    this.vs.velY = v;
  }
  private get airborne() {
    return this.vs.airborne;
  }
  private set airborne(a: boolean) {
    this.vs.airborne = a;
  }
  private jumpQueued = false;
  private diving = false;
  /** The crouch / dive button: right stick clicked in (VR), C (desktop). */
  private crouchBtn = false;
  /** Crouching on the button (lowers your view on land; see crouch.ts). */
  readonly crouch = new Crouch();
  private strokeT = 0;
  private swimT = 0;
  /** Water surface over you (null when dry), whether you're floating, and whether your head is under. */
  water: number | null = null;
  swimming = false;
  /**
   * VR arm strokes: each tracked hand's id, position in the rig's own frame
   * (controllers are children of the rig) and the time in seconds (set by the game).
   * Pull your hands back through the water to swim forward; push them up to dive.
   */
  strokes: (() => { id: number; p: THREE.Vector3; t: number }[]) | null = null;
  private strokeHands = new Map<number, StrokeHand>();
  /** Momentum from your strokes (horizontal, m/s). */
  private swimVel = new THREE.Vector2();
  /** VR: the eye height you float at (your headset's, smoothed: a quick duck peeks under). */
  private swimEye = EYE;
  /** Seconds since your arms last drove you down (a dive: the safety net waits). */
  private armDive = 0;
  private thrustAvg = 0;
  private bobAmp = 0;
  /** VR: last head spot in the water that was allowed (leaning out over the deck is held back). */
  private wetSpot: THREE.Vector2 | null = null;
  underwater = false;
  /** May Space jump right now? (Not at a table, where Space spins.) */
  jumpAllowed: () => boolean = () => true;
  onSplash: ((at: THREE.Vector3, strength: number) => void) | null = null;
  onLand: ((at: THREE.Vector3, strength: number) => void) | null = null;
  onStroke: ((at: THREE.Vector3) => void) | null = null;
  /** Analog walk input from a touch joystick: x right, y forward, each -1..1. */
  readonly stick = new THREE.Vector2();
  /** A game controller's left stick (gamepad.ts), same convention; `padRun`: run (its stick clicked in). */
  readonly padStick = new THREE.Vector2();
  padRun = false;
  /**
   * VR: a game controller paired to the headset (gamepad.ts, not an XR input source): walking
   * (stick convention, y down = back), turning, sprint and crouch, merged with the XR controllers'.
   */
  readonly padLoco = { moveX: 0, moveY: 0, turnX: 0, sprint: false, crouch: false };
  /**
   * People in the way: adjusts a walking step from (x, z) by (dx, dz) before
   * walls are checked, writing the step to take into `out` (see bodies.ts).
   */
  bodies: ((x: number, z: number, dx: number, dz: number, out: { dx: number; dz: number }) => void) | null = null;
  private bodyStep = { dx: 0, dz: 0 };
  /**
   * The station you're playing at (station.ts): engaged when you stop at a
   * table, bar, counter, the decks, a cabinet or on a stool. Nothing pushes you
   * back there, and small walking input is ignored (`gate`) until you mean it.
   */
  readonly station = new StationLock();
  private gate = new IntentGate();
  /** You locked in at a station ('engage'), moved to the next one along ('move') or left ('release'). */
  onStation: ((ev: Exclude<StationEvent, null>, at: Engaged | null) => void) | null = null;
  /** A push from outside (a friend shoving you), still to be applied. */
  private nudgeLeft = new THREE.Vector2();
  private nudgeT = 0;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private renderer: THREE.WebGLRenderer,
    private world: World,
  ) {
    this.rig.add(camera);
    addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'BUTTON') return;
      this.keys.add(e.code);
      if (e.code === 'Space' && !this.inXR && !this.seated && this.jumpAllowed()) {
        e.preventDefault();
        this.jump();
      }
      // Walking away from a seat stands you up and recaptures the mouse.
      if (/^(KeyW|KeyA|KeyS|KeyD|ArrowUp|ArrowDown)$/.test(e.code) && !this.inXR) {
        if (this.seated) this.stand();
        this.lockPointer();
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    renderer.xr.addEventListener('sessionstart', () => {
      camera.position.set(0, 0, 0);
      camera.rotation.set(0, 0, 0);
      this.seated = null;
      this.crouch.reset();
    });
    renderer.xr.addEventListener('sessionend', () => this.applyDesktopCamera());

    // Comfort vignette: a soft dark ring round the edge of your view while moving in VR. Drawn by a
    // shader on a plane far wider than any headset's view, so it has no edges (a small textured
    // square showed up as a dark box on wide-view headsets).
    this.vignette = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.ShaderMaterial({
        uniforms: { opacity: { value: 0 } },
        vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // Radius in metres at 0.12 m: clear to ~45 degrees off centre, darkening to the edge.
        fragmentShader: 'uniform float opacity; varying vec2 vP; void main() { float r = length(vP * vec2(0.9, 1.0)); float a = smoothstep(0.1, 0.24, r); gl_FragColor = vec4(0.0, 0.0, 0.0, a * opacity); }',
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.vignette.position.z = -0.12;
    this.vignette.renderOrder = 2000;
    this.vignette.visible = false;
    this.vignette.raycast = () => {};
    camera.add(this.vignette);
    this.lieFade = new Fader(camera, 0.25);
  }

  /** Current walking speed (m/s), for the body's walk animation. */
  get speed() {
    return this.speedNow;
  }

  /** The way you're walking on the floor (unit, world; VR: where the stick or the fist walk takes you), for your body. */
  get moveDir(): THREE.Vector3 {
    const d = this.inXR ? this.xrDir : this.lastDir;
    return new THREE.Vector3(d.x, 0, d.y);
  }

  get inXR() {
    return this.renderer.xr.isPresenting;
  }

  get pointerLocked() {
    return document.pointerLockElement === this.renderer.domElement;
  }

  lockPointer() {
    if (this.inXR || this.pointerLocked || this.seated) return;
    const el = this.renderer.domElement as HTMLCanvasElement & { requestPointerLock(): Promise<void> | void };
    try {
      const p = el.requestPointerLock();
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
    } catch {
      /* not allowed here (e.g. embedded viewer): drag-to-look still works */
    }
  }

  /** Phone tilt-look (gyrolook.ts): while it's active the phone's own turn and tilt are the view's. Screens only. */
  tilt: TiltLook | null = null;
  private tiltOn = false;
  private tiltExtra = new THREE.Quaternion();
  private tiltEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  attach(interaction: Interaction) {
    const look = (dx: number, dy: number, k: number) => {
      if (this.inXR) return;
      this.tween = null;
      if (this.tiltOn && this.tilt) {
        // Tilt-look: a sideways drag still turns you (no spinning round on the spot), an up / down one shifts level.
        this.rig.rotation.y -= dx * k;
        this.tilt.dragPitch(-dy * k);
        this.applyDesktopCamera();
        return;
      }
      if (this.lookLag > 0.005) {
        // Drunk: the turn catches up a moment later (updateLookLag).
        this.lagYaw -= dx * k;
        this.lagPitch -= dy * k;
        return;
      }
      this.rig.rotation.y -= dx * k;
      // (Lying on your back you can look straight up, and on up over your head.)
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * k, -1.3, this.lying ? 1.55 : 1.1);
      this.applyDesktopCamera();
    };
    // A mouse drag grabs the world (drag right, the view swings left); a finger swipe steers the view
    // the way it moves (swipe right looks right, swipe up looks up), as phone games do.
    interaction.onDrag = (dx, dy, touch) => (touch ? look(dx, dy, 0.004) : look(-dx, -dy, 0.004));
    interaction.onLook = (dx, dy) => look(dx, dy, 0.0022);
    this.lookBy = (dyaw, dpitch) => look(dyaw, dpitch, 1);
  }

  /** Screens: turn (+ right) and look down (+) by radians (a game controller's right stick). Never in VR. */
  lookBy: (dyaw: number, dpitch: number) => void = () => {};

  private applyDesktopCamera() {
    if (this.inXR) return;
    this.camera.position.set(0, this.eye - this.crouch.drop + Math.sin(this.bob * 2) * 0.018 * Math.min(1, this.speedNow / WALK) + this.danceBob, 0);
    if (this.tiltOn && this.tilt) {
      // The phone's tilt (its turn is the rig's), then the same little extras: sway, a slap's jolt, the walk's roll.
      this.pitch = this.tilt.pitch;
      this.tiltEuler.set(this.swayPitch, this.joltYaw, Math.sin(this.bob) * 0.004 * Math.min(1, this.speedNow / WALK) + this.danceRoll + this.swayRoll, 'YXZ');
      this.camera.quaternion.copy(this.tilt.local).multiply(this.tiltExtra.setFromEuler(this.tiltEuler));
      return;
    }
    this.camera.rotation.set(this.pitch + this.swayPitch, this.joltYaw, Math.sin(this.bob) * 0.004 * Math.min(1, this.speedNow / WALK) + this.danceRoll + this.swayRoll, 'YXZ');
  }

  /** Drunk on a screen: the look you asked for arrives a little late. */
  private updateLookLag(dt: number) {
    if (this.inXR || (Math.abs(this.lagYaw) < 1e-5 && Math.abs(this.lagPitch) < 1e-5)) return;
    const k = this.lookLag > 0.005 ? 1 - Math.exp(-dt / this.lookLag) : 1;
    const dy = this.lagYaw * k,
      dp = this.lagPitch * k;
    this.lagYaw -= dy;
    this.lagPitch -= dp;
    this.rig.rotation.y += dy;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dp, -1.3, this.lying ? 1.55 : 1.1);
  }

  /** A speed after your pace (drunk.ts): `target` m/s → what you get (sober: just `target`). */
  private paced(target: number): number {
    return pacedSpeed(target, this.pace);
  }

  /**
   * A drunk step: (dx, dz) veered off and surged by the stumble (sober: as is).
   * Only while you're walking, never your head's turn; gentler in VR (comfort).
   */
  private stumbled(dx: number, dz: number, dt: number): [number, number] {
    const s = (this.pace.stumble ?? 0) * (this.inXR ? 0.5 : 1);
    if (s <= 0) return [dx, dz];
    this.stumbleT += dt;
    const { turn, surge } = stumbleStep(s, this.stumbleT);
    const c = Math.cos(turn) * surge,
      n = Math.sin(turn) * surge;
    return [dx * c - dz * n, dx * n + dz * c];
  }

  /**
   * Your head knocked by a slap: `yaw` radians (+ to your left) on a screen,
   * and in VR a shift of `metres` along (dx, dz) that comes straight back.
   */
  jolt(yaw: number, dx: number, dz: number, metres: number) {
    this.joltYaw = THREE.MathUtils.clamp(this.joltYaw + yaw, -0.5, 0.5);
    const l = Math.hypot(dx, dz);
    if (l > 1e-6 && metres > 0) {
      this.joltDir.set((dx / l) * Math.min(metres, 0.05), (dz / l) * Math.min(metres, 0.05));
      this.joltT = 0;
    }
  }

  private updateJolt(dt: number) {
    if (this.joltYaw !== 0) this.joltYaw = Math.abs(this.joltYaw) < 0.002 ? 0 : this.joltYaw * Math.max(0, 1 - dt * 6);
    if (this.joltT < 0) return;
    // Out in 50 ms, back over ~300 ms.
    this.joltT += dt;
    const t = this.joltT;
    const o = t < 0.05 ? t / 0.05 : t > 0.6 ? 0 : Math.exp(-(t - 0.05) * 10);
    const d = o - this.joltOff;
    this.joltOff = o;
    if (this.inXR) {
      this.rig.position.x += this.joltDir.x * d;
      this.rig.position.z += this.joltDir.y * d;
    }
    if (t > 0.6) {
      this.joltT = -1;
      this.joltOff = 0;
    }
  }

  /**
   * Moves you over the floor by (dx, dz), however you're standing (desktop or
   * VR: the whole rig): something carrying you, like the revolving door's
   * wing. Small steps, every frame, never a jump.
   */
  carryBy(dx: number, dz: number) {
    if (this.tween || this.seated) return;
    this.rig.position.x += dx;
    this.rig.position.z += dz;
  }

  /** Feet position (desktop rig position, or the point under the VR head), at your feet's height. */
  feet(): THREE.Vector3 {
    if (!this.inXR) return this.rig.position.clone().setY(this.feetY);
    return this.headWorld().setY(this.feetY);
  }

  /** Jump (or, in the water by the edge, haul yourself out). */
  jump() {
    this.jumpQueued = true;
  }

  /** Eye height above your feet (desktop eye, or your real head in VR). */
  private eyeHeight() {
    return this.inXR ? THREE.MathUtils.clamp(this.headUp, 0.8, 2.1) : this.eye;
  }

  /**
   * Moves horizontally like World.move, but ledges higher than a stair block
   * you (the pool wall from inside), unless you're in the air above them.
   */
  private walkMove(x: number, z: number, dx: number, dz: number): [number, number] {
    const ok = (nx: number, nz: number) => {
      const g = this.world.groundAt(nx, nz);
      // Swimming: anywhere the water is still over the floor (the steps, the shallows).
      if (this.swimming || this.diving) return this.swimSpot(nx, nz, g);
      // In the air you can get your feet onto a ledge a little higher than a stair (a jump up onto the pool stage).
      return g <= this.feetY + STEP_UP + (this.airborne && this.water === null ? MANTLE : 0);
    };
    const tries: [number, number][] = [
      [dx, dz],
      [dx, 0],
      [0, dz],
    ];
    // Up against a table you stand at its rail; on one of its stools you stay sat (the table keeps its old
    // distance, so walking in over a stool you stop on it rather than slide through it to the rail).
    const lowR = this.lowR();
    for (const [ax, az] of tries) {
      const [nx, nz] = this.world.move(x, z, ax, az, RADIUS, false, lowR);
      if (ok(nx, nz)) return [nx, nz];
    }
    return [x, z];
  }

  /** Your head's distance from waist-high things (on a stool you keep a seated distance, see walkMove). */
  private lowR() {
    return this.stool ? RADIUS : REACH_RADIUS;
  }

  /**
   * Where your body stands under a head at `p` (VR): the head pushed back out
   * of anything you lean in over or into (a table, a bar, a cabinet: world.ts
   * leanOut), walls and everything else untouched. Steps are measured from
   * here and the rig moves by the difference, so walking (or a nudge) never
   * undoes a lean with a push back.
   */
  private bodyAt(p: THREE.Vector3): THREE.Vector3 {
    const [x, z] = this.world.leanOut(p.x, p.z, RADIUS, this.lowR());
    return new THREE.Vector3(x, this.feetY, z);
  }

  /**
   * Where you stand (floor point, at your feet's height): your body, not your
   * leaning head (VR), or the rig (desktop). What the games use to decide which
   * table you're at.
   */
  standPoint(): THREE.Vector3 {
    if (!this.inXR) return this.rig.position.clone().setY(this.feetY);
    return this.bodyAt(this.headWorld());
  }

  /**
   * Somewhere you can swim to: water over the floor, and your head kept a hand's
   * width from the pool walls (right against them the camera would clip into the deck).
   */
  private swimSpot(x: number, z: number, g = this.world.groundAt(x, z)) {
    const w = this.world.waterAt(x, z);
    if (w === null || g > w - 0.15) return false;
    const m = 0.2;
    return this.world.waterAt(x + m, z) !== null && this.world.waterAt(x - m, z) !== null && this.world.waterAt(x, z + m) !== null && this.world.waterAt(x, z - m) !== null;
  }

  /**
   * VR, in the water: your real head can move about the room. Leaning out over
   * the deck (or a ledge you couldn't wade up) is held back like a wall, rather
   * than lifting your whole body out of the pool.
   */
  private keepHeadInWater() {
    if (!this.inXR || this.water === null) {
      this.wetSpot = null;
      return;
    }
    const head = this.headWorld();
    const g = this.world.groundAt(head.x, head.z);
    const ok = this.swimming || this.diving ? this.swimSpot(head.x, head.z, g) : g <= this.feetY + STEP_UP;
    if (ok) {
      (this.wetSpot ??= new THREE.Vector2()).set(head.x, head.z);
      return;
    }
    if (!this.wetSpot && (this.swimming || this.diving)) {
      // Fell in right by the wall: find the nearest spot clear of it.
      for (let r = 0.1; r <= 0.6 && !this.wetSpot; r += 0.1)
        for (let a = 0; a < 8; a++) {
          const x = head.x + Math.cos((a * Math.PI) / 4) * r,
            z = head.z + Math.sin((a * Math.PI) / 4) * r;
          if (this.swimSpot(x, z)) {
            this.wetSpot = new THREE.Vector2(x, z);
            break;
          }
        }
    }
    if (this.wetSpot) {
      this.rig.position.x += this.wetSpot.x - head.x;
      this.rig.position.z += this.wetSpot.y - head.z;
    }
  }

  /** Speed factor for wading or swimming. */
  private waterDrag() {
    if (this.water === null) return 1;
    if (this.swimming) return 0.55;
    const depth = this.water - this.feetY;
    return depth > 0.6 ? 0.5 : depth > 0.25 ? 0.75 : 1;
  }

  /** Gravity, jumping, landing, floating and swimming: runs after the horizontal move. */
  private updateVertical(dt: number, at0: THREE.Vector3, moving: boolean) {
    this.keepHeadInWater();
    const at = this.inXR ? this.feet() : at0;
    const ground = this.world.groundAt(at.x, at.z);
    const water = this.world.waterAt(at.x, at.z);
    const wasWet = this.water !== null;
    this.water = water;
    // Chest-deep water or more: you swim (your body lies along the surface, so
    // your real height doesn't matter) with your eyes just above the water.
    const deep = isDeep(ground, water, this.swimming || this.diving);
    // The eye height you float at. VR: your headset's real height (not clamped to
    // a standing one, or a crouching swimmer's head would sit under the water),
    // smoothed so a quick duck peeks under and a lasting one floats you back up.
    const headNow = this.inXR ? THREE.MathUtils.clamp(this.headUp, 0.05, 2.4) : this.eye;
    if (water === null || !wasWet || !this.inXR) this.swimEye = headNow;
    else this.swimEye += (headNow - this.swimEye) * Math.min(1, dt / 0.8);
    this.diving = deep && this.crouchBtn;

    if (this.jumpQueued) {
      this.jumpQueued = false;
      if (water !== null && (deep || water - this.feetY > 0.9)) {
        // Haul out at the edge if you're facing a wall you could climb.
        const fwd = this.inXR ? new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion())) : new THREE.Vector3(-Math.sin(this.rig.rotation.y), 0, -Math.cos(this.rig.rotation.y));
        fwd.y = 0;
        fwd.normalize();
        // (Reach a little further when swimming: your head is kept off the wall.)
        let edge = at.clone().addScaledVector(fwd, 0.55);
        if (this.world.waterAt(edge.x, edge.z) !== null && deep) edge = at.clone().addScaledVector(fwd, 0.8);
        const top = this.world.groundAt(edge.x, edge.z);
        if (top > this.feetY + STEP_UP && top <= (water ?? 0) + 0.4 && this.world.isFree(edge.x, edge.z, RADIUS, false, REACH_RADIUS)) {
          this.moveBodyTo(edge);
          this.feetY = top;
          this.velY = 0;
          this.airborne = false;
          this.swimVel.set(0, 0);
          this.vs.under = this.vs.held = 0;
          this.vs.rescue = false;
          this.swimming = false;
          this.wetSpot = null;
          this.onSplash?.(at.clone().setY(water ?? 0), 0.35);
          this.applyY();
          this.underwater = false;
          return;
        }
        this.velY = Math.max(this.velY, 1.2); // a kick up in the water
        this.airborne = true;
      } else if (!this.airborne) {
        this.velY = JUMP_V;
        this.airborne = true;
      }
    }

    // VR arm strokes: always track the hands (so a stroke starts clean), push only in deep water.
    const thrustY = this.armStrokes(dt, deep ? water : null, at);
    // Diving = pushing yourself down on average, not just flailing.
    this.thrustAvg += (thrustY - this.thrustAvg) * Math.min(1, dt / 0.5);
    this.armDive = this.thrustAvg < -1.2 ? 1.2 : Math.max(0, this.armDive - dt);
    const ev = verticalStep(
      this.vs,
      { ground, water, deep, eyeH: deep ? this.swimEye : this.eyeHeight(), headH: deep ? headNow : undefined, dive: this.diving, thrust: thrustY, diving: this.armDive > 0 },
      dt,
      this.vEv,
    );
    if (!deep && ev.land > 2.2) this.onLand?.(at.clone().setY(ground), Math.min(1, ev.land / 6));
    // Entering the water: a splash sized to how fast you hit it.
    if (water !== null && ev.splash > 0) {
      const v = Math.max(ev.splash, this.speedNow * 0.5);
      if (v > 0.6) this.onSplash?.(at.clone().setY(water), THREE.MathUtils.clamp(v / 5, 0.25, 1));
    }
    this.swimming = deep && !this.diving;
    // On land the same button crouches (not swimming, not on a stool).
    this.updateCrouch(dt, !deep && !this.stool);
    // Strokes and ripples while you move through the water.
    if (water !== null && water - this.feetY > 0.5 && moving) {
      this.strokeT -= dt;
      if (this.strokeT <= 0) {
        this.strokeT = this.swimming ? 0.95 : 0.7;
        this.onStroke?.(at.clone().setY(water));
      }
    }
    // A gentle bob while floating (faded in and out, never a jolt).
    this.swimT += dt;
    const settled = this.swimming && Math.abs(this.velY) < 0.3 ? 1 : 0;
    this.bobAmp += (settled - this.bobAmp) * Math.min(1, dt * 2);
    const bob = Math.sin(this.swimT * 1.7) * 0.025 * this.bobAmp;
    this.applyY(bob);
    const head = this.inXR ? this.headWorld().y : this.feetY + this.eye - this.crouch.drop + bob;
    this.underwater = water !== null && head < water - 0.03;
  }

  /**
   * VR swimming: your hands push the water, the water pushes you. Hand motion is
   * measured in the rig's frame (turning, floating up or hauling out isn't a
   * stroke) and filtered for tracking glitches; the thrust is capped.
   * Moves you horizontally; returns the vertical thrust (m/s², + up).
   */
  private armStrokes(dt: number, water: number | null, at: THREE.Vector3): number {
    const hands = this.inXR ? (this.strokes?.() ?? []) : [];
    if (!hands.length) this.strokeHands.clear();
    let thrustY = 0;
    const yaw = this.rig.rotation.y,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    const lv = { x: 0, y: 0, z: 0 },
      acc = { x: 0, y: 0, z: 0 };
    for (const h of hands) {
      let tr = this.strokeHands.get(h.id);
      if (!tr) this.strokeHands.set(h.id, (tr = new StrokeHand()));
      tr.push(h.t, h.p.x, h.p.y, h.p.z);
      if (water === null || this.rig.position.y + h.p.y > water - 0.03) continue;
      tr.velocity(lv);
      // How the hand moves through the water: its motion in the rig, turned to
      // world axes, plus your own drift.
      const rel = { x: lv.x * c + lv.z * s + this.swimVel.x, y: lv.y + this.velY, z: -lv.x * s + lv.z * c + this.swimVel.y };
      strokeThrust(rel, acc);
      this.swimVel.x += acc.x * dt;
      this.swimVel.y += acc.z * dt;
      thrustY += acc.y;
    }
    if (water === null) {
      this.swimVel.multiplyScalar(Math.exp(-4 * dt));
      return 0;
    }
    this.swimVel.multiplyScalar(Math.exp(-1.2 * dt));
    if (this.swimVel.length() > MAX_SWIM_SPEED) this.swimVel.setLength(MAX_SWIM_SPEED);
    if (this.swimVel.lengthSq() > 1e-4) {
      const p = this.headWorld();
      const [nx, nz] = this.walkMove(p.x, p.z, this.swimVel.x * dt, this.swimVel.y * dt);
      if (Math.abs(nx - p.x - this.swimVel.x * dt) > 1e-4) this.swimVel.x *= -0.2;
      if (Math.abs(nz - p.z - this.swimVel.y * dt) > 1e-4) this.swimVel.y *= -0.2;
      this.rig.position.x += nx - p.x;
      this.rig.position.z += nz - p.z;
      this.strokeT -= dt * this.swimVel.length();
      if (this.strokeT <= 0) {
        this.strokeT = 0.8;
        this.onStroke?.(at.clone().setY(water));
      }
    }
    return thrustY;
  }

  /** Swim speed right now (for the body's kick). */
  get swimSpeed() {
    return this.swimVel.length();
  }

  private applyY(bob = 0) {
    // VR: the button crouch lowers the whole rig (your real head still moves the view), and so
    // does sitting at the piano (the keys come up to where your hands are, standing or sitting).
    this.rig.position.y = this.feetY + bob - (this.inXR ? this.crouch.drop + this.seatDrop - this.height.offset : 0);
  }

  /**
   * VR: your height, settled once per session (and after a recenter) when the headset's floor
   * can't be trusted (xrheight.ts): an offset on the rig, never following your head.
   */
  readonly height = new HeightCalibrator();

  /** VR: your eyes' height over your feet (the headset's, plus the settled offset); on a screen, the eye height. */
  get headUp(): number {
    return this.inXR ? this.camera.position.y + this.height.offset : this.eye;
  }

  /**
   * VR: how far the world comes up to meet you while seated somewhere that needs your hands
   * at a set height (the piano bench). Set by whoever seats you; 0 otherwise.
   */
  seatDrop = 0;

  /** The floor under you as the rig sees it (the rig is lowered while you crouch in VR). */
  get floorY() {
    return this.rig.position.y + (this.inXR ? this.crouch.drop + this.seatDrop - this.height.offset : 0);
  }

  private updateCrouch(dt: number, allowed: boolean) {
    const eye = this.inXR ? THREE.MathUtils.clamp(this.headUp, 0.3, 2.4) : this.eye;
    this.crouch.update(dt, allowed && this.crouchBtn, eye);
  }

  /** Moves the rig so the feet (desktop) / head (VR) are over a floor point. */
  private moveBodyTo(p: THREE.Vector3) {
    if (this.inXR) {
      const head = this.headWorld();
      this.rig.position.x += p.x - head.x;
      this.rig.position.z += p.z - head.z;
    } else {
      this.rig.position.x = p.x;
      this.rig.position.z = p.z;
    }
  }

  /** Jump straight to a viewpoint (start-up, VR travel). */
  place(v0: Viewpoint) {
    const v = this.inXR ? v0 : framed(v0, this.camera.aspect);
    this.endLie();
    this.tween = null;
    this.current = v0;
    this.leaveStation();
    if (this.inXR) {
      this.teleportHeadTo(v.position, v.yaw);
    } else {
      this.rig.position.copy(desktopSpot(v));
      this.rig.rotation.y = v.yaw;
      this.pitch = v.pitch;
      this.eye = v.eye;
      this.applyDesktopCamera();
    }
    const ground = this.world.groundAt(v.position.x, v.position.z),
      water = this.world.waterAt(v.position.x, v.position.z);
    // Placed in deep water: floating at the surface, not standing on the bottom.
    this.feetY = water !== null && isDeep(ground, water) ? floatFeet(water, this.inXR ? THREE.MathUtils.clamp(this.headUp, 0.05, 2.4) : this.eye) : ground;
    this.velY = 0;
    this.airborne = false;
    this.water = null;
    this.swimVel.set(0, 0);
    this.vs.under = this.vs.held = 0;
    this.vs.rescue = false;
    this.applyY();
    this.onArrive?.(v);
  }

  /** Glide to a viewpoint on desktop; instant in VR (comfort). */
  travel(v0: Viewpoint) {
    if (this.inXR) return this.place(v0);
    this.endLie();
    const v = framed(v0, this.camera.aspect);
    const from: Viewpoint = {
      id: 'from',
      label: '',
      position: this.rig.position.clone(),
      yaw: this.rig.rotation.y,
      pitch: this.pitch,
      eye: this.eye,
    };
    let dyaw = v.yaw - from.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const to = { ...v, position: desktopSpot(v), yaw: from.yaw + dyaw };
    const dist = from.position.distanceTo(v.position);
    this.tween = { from, to, t: 0, dur: THREE.MathUtils.clamp(dist / 4, 0.6, 2.2) };
    this.current = v0;
  }

  /** Sit down at a game (desktop): framed view, free mouse cursor for betting. */
  sit(v: Viewpoint) {
    if (this.inXR) return;
    this.seated = v;
    if (this.pointerLocked) document.exitPointerLock?.();
    this.travel(v);
  }

  stand() {
    if (!this.seated) return;
    this.seated = null;
    this.current = null;
    this.tween = null;
    this.onStand?.();
  }

  /**
   * Lie down on a bed (bed.ts): on a screen the view eases down onto the
   * pillow and tips back to the ceiling; in VR, behind a short fade, the rig
   * turns and lowers so your eyes are at the pillow, facing down the bed.
   */
  lieDown(spot: LieSpot) {
    if (this.lying || this.seated || this.lieFade.busy) return;
    const go = () => {
      this.leaveStation();
      this.stool = null;
      this.stoolEyeT = false;
      this.speedNow = 0;
      this.crouch.reset();
      this.current = null;
      this.lying = spot;
      this.getUpIntent.reset();
      this.feetY = this.world.groundAt(spot.head.x, spot.head.z);
      this.velY = 0;
      this.airborne = false;
      if (this.inXR) {
        this.tween = null;
        this.teleportHeadTo(new THREE.Vector3(spot.head.x, 0, spot.head.z), vrLieYaw(spot));
        this.seatDrop = vrLieDrop(THREE.MathUtils.clamp(this.headUp, 0.1, 2.4), spot);
        this.applyY();
      } else {
        const v = deskLieView(spot);
        const from: Viewpoint = { id: 'from', label: '', position: this.rig.position.clone(), yaw: this.rig.rotation.y, pitch: this.pitch, eye: this.eye };
        let dyaw = v.yaw - from.yaw;
        dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
        this.tween = { from, to: { id: 'lie', label: '', position: new THREE.Vector3(v.x, this.feetY, v.z), yaw: from.yaw + dyaw, pitch: v.pitch, eye: v.eye }, t: 0, dur: 0.9 };
      }
      this.onLie?.(spot);
    };
    if (this.inXR) this.lieFade.run(go);
    else go();
  }

  /** Get up off the bed: standing beside it on your side, facing away from it (VR: behind a short fade). */
  getUp() {
    const spot = this.lying;
    if (!spot || this.lieFade.busy) return;
    const go = () => {
      if (this.lying !== spot) return;
      this.endLie();
      const out = new THREE.Vector3(spot.out.x, 0, spot.out.z);
      this.feetY = this.world.groundAt(out.x, out.z);
      if (this.inXR) {
        this.teleportHeadTo(out);
        this.applyY();
      } else {
        // (On a screen too it's a cut in the dark: walking input you're holding to get up can't fight a glide.)
        this.tween = null;
        this.rig.position.set(out.x, this.feetY, out.z);
        // Facing away from the bed (the camera's yaw for that heading).
        this.rig.rotation.y = spot.outYaw + Math.PI;
        this.pitch = -0.05;
        this.eye = EYE;
        this.applyDesktopCamera();
      }
    };
    // A short fade through black, in VR for comfort and on a screen for the cut.
    this.lieFade.run(go);
  }

  /** No longer lying (got up, or gone somewhere else at once: a viewpoint, a teleport). */
  private endLie() {
    if (!this.lying) return;
    this.lying = null;
    this.seatDrop = 0;
    this.onLie?.(null);
  }

  /** Lying there: nothing moves you; walking (a clear push, once you've let go after lying down) gets you up. */
  private updateLying(dt: number, interaction: Interaction) {
    this.speedNow = 0;
    this.stool = null;
    let pushing: boolean;
    if (this.inXR) {
      const loco = this.pad.read(this.xrLoco?.sources() ?? interaction.gamepads());
      const fb = locoActive(loco) ? null : (this.xrLoco?.read(dt, this.pad.anyStick) ?? null);
      pushing = Math.hypot(loco.moveX, loco.moveY) > 0.5 || Math.hypot(this.padLoco.moveX, this.padLoco.moveY) > 0.5 || !!loco.gait || !!fb?.gait || locoActive(keysLoco(this.keys));
    } else {
      const k = this.keys;
      pushing = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].some((c) => k.has(c)) || this.stick.length() > 0.5 || this.padStick.length() > 0.5;
    }
    if (this.getUpIntent.update(dt, pushing)) this.getUp();
    // (VR: the rig stays where lying put it; your real head moves the view.)
    if (this.inXR) this.applyY();
  }

  /** Teleport so the player's head ends up over the given floor point. */
  teleportTo(point: THREE.Vector3) {
    const spot = this.world.settle(point.x, point.z, RADIUS, false, REACH_RADIUS);
    if (!spot) return;
    const p = new THREE.Vector3(spot[0], 0, spot[1]);
    this.current = null;
    this.endLie();
    // A teleport away releases you from the station at once.
    this.leaveStation();
    if (this.inXR) {
      this.teleportHeadTo(p);
    } else {
      if (this.seated) this.stand();
      this.travel({ id: 'walk', label: '', position: p, yaw: this.rig.rotation.y, pitch: this.pitch * 0.5, eye: EYE });
      this.current = null;
    }
  }

  /** The frame loop counts its frames here (headWorld refreshes the rig once a frame). */
  frame = 0;
  private rigFrame = -1;
  private rigPose = new Float64Array(17);
  private rigNow = new Float64Array(17);

  /**
   * Head position in the world. three.js copies the XR pose into the camera's local transform each frame.
   * The whole rig (hands, controllers, the body's bones: ~110 objects) is brought up to date the first
   * time in a frame, and again whenever the rig or the head has moved since; asked again (dozens of
   * times a frame in VR: everything wants your feet) only the head's own chain is worked out.
   */
  private headWorld(): THREE.Vector3 {
    if (this.rigFrame !== this.frame || this.rigMoved()) {
      this.rig.updateMatrixWorld(true);
      this.rigFrame = this.frame;
      this.rigMoved(true);
    }
    return this.camera.getWorldPosition(new THREE.Vector3());
  }

  /** Has the rig or the camera moved since the pose was last kept (`keep`: keep it now)? */
  private rigMoved(keep = false): boolean {
    const now = this.rigNow;
    const r = this.rig,
      c = this.camera;
    r.position.toArray(now, 0);
    r.quaternion.toArray(now, 3);
    r.scale.toArray(now, 7);
    c.position.toArray(now, 10);
    c.quaternion.toArray(now, 13);
    let moved = false;
    for (let i = 0; i < 17; i++) if (this.rigPose[i] !== now[i]) moved = true;
    if (keep) this.rigPose.set(now);
    return moved;
  }

  private headYaw(): number {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()));
    return Math.atan2(-dir.x, -dir.z);
  }

  private teleportHeadTo(p: THREE.Vector3, yaw?: number) {
    if (yaw !== undefined) {
      const head = this.headWorld();
      this.rotateAround(head, yaw - this.headYaw());
    }
    const head = this.headWorld();
    this.rig.position.x += p.x - head.x;
    this.rig.position.z += p.z - head.z;
  }

  private rotateAround(pivot: THREE.Vector3, angle: number) {
    const offset = this.rig.position.clone().sub(pivot);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    this.rig.position.copy(pivot).add(offset);
    this.rig.rotation.y += angle;
    // Walking in place: your course turns with you.
    this.course.turn(angle);
  }

  private step(dist: number, run: boolean, at: THREE.Vector3) {
    this.stride += dist;
    const len = run ? 0.85 : 0.68;
    if (this.stride >= len) {
      this.stride -= len;
      this.onStep?.(this.world.surfaceAt(at.x, at.z), run);
    }
  }

  /** VR: the headset's position is really tracked this frame (main.ts: a viewer pose, not an emulated one). */
  headTracked = true;

  update(dt: number, interaction: Interaction) {
    this.updateTilt(dt);
    if (this.inXR) {
      // Your height settles (xrHeight.ts): sampled only while you stand on your own feet.
      const standing = !this.stool && !this.lying && !this.seated && !this.swimming && this.water === null && !this.airborne && this.seatDrop === 0 && this.crouch.drop < 0.01;
      const was = this.height.offset;
      this.height.update(dt, this.camera.position.y, standing, this.headTracked);
      this.rig.position.y += this.height.offset - was;
    }
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const k = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
      this.rig.position.lerpVectors(tw.from.position, tw.to.position, k);
      this.rig.rotation.y = THREE.MathUtils.lerp(tw.from.yaw, tw.to.yaw, k);
      this.pitch = THREE.MathUtils.lerp(tw.from.pitch, tw.to.pitch, k);
      this.eye = THREE.MathUtils.lerp(tw.from.eye, tw.to.eye, k);
      this.applyDesktopCamera();
      if (tw.t >= 1) {
        this.tween = null;
        if (tw.to.id !== 'walk' && this.current) this.onArrive?.(this.current);
      }
    }

    if (this.tween) {
      // Travelling to a viewpoint: land on whatever floor it's on.
      this.feetY = this.rig.position.y;
      this.velY = 0;
      this.airborne = false;
    }
    this.lieFade.update(dt);
    if (this.lying) {
      this.updateLying(dt, interaction);
      if (!this.inXR && !this.tween) this.applyDesktopCamera();
      return;
    }
    this.crouchBtn = this.inXR ? this.padLoco.crouch || interaction.gamepads().some(({ handedness, gamepad }) => handedness === 'right' && !!gamepad.buttons[3]?.pressed) : this.keys.has('KeyC');
    // Knocked out: you stay where you are (nothing moves you, nothing turns you) until you come round.
    if (this.stunned || (this.inXR && this.anchored) || (!this.inXR && this.held)) this.speedNow = 0;
    else if (!this.inXR) {
      this.updateLookLag(dt);
      this.updateDesktop(dt);
    }
    else this.updateXR(dt, interaction);
    if (this.nudgeT > 0) this.updateNudge(dt);
    this.updateJolt(dt);
    if (!this.tween && !this.seated) this.updateVertical(dt, this.feet(), this.speedNow > 0.2);
    else this.updateCrouch(dt, false);
    if (!this.inXR && !this.tween) this.applyDesktopCamera();
  }

  /** Phone tilt-look: the phone's turn since last frame turns you (a tween in progress turns with it). */
  private updateTilt(dt: number) {
    const t = this.tilt;
    if (!t || this.inXR) {
      this.tiltOn = false;
      return;
    }
    t.update(dt);
    const was = this.tiltOn;
    this.tiltOn = t.active;
    if (!this.tiltOn) {
      // (Back to drag-look: level, as it was.)
      if (was) this.pitch = THREE.MathUtils.clamp(this.pitch, -1.3, 1.1);
      return;
    }
    const dy = t.takeYaw();
    if (this.tween) {
      this.tween.from.yaw += dy;
      this.tween.to.yaw += dy;
    } else this.rig.rotation.y += dy;
  }

  /** The phone's tilt is turning the view now. */
  get tilting() {
    return this.tiltOn;
  }

  private updateDesktop(dt: number) {
    const k = this.keys;
    // The touch joystick or a game controller's stick, whichever is pushed further.
    const pad = this.padStick.lengthSq() > this.stick.lengthSq();
    const stick = pad ? this.padStick : this.stick;
    const stickMag = stick.length();
    let f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let s = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    if (stickMag > 0.15) {
      f += stick.y;
      s += stick.x;
      if (this.seated) this.stand();
    }
    const turn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || stickMag > 0.92 || (pad && this.padRun && stickMag > 0.15);
    const push = Math.min(1, Math.hypot(f, s));
    // Over a stool you shuffle (you're sitting down on it, or getting up).
    const target = this.paced((push > 0.05 ? (run ? RUN : WALK) * (stickMag > 0.15 ? Math.max(0.35, push) : 1) : 0) * this.waterDrag() * (this.stool ? 0.6 : 1) * this.crouch.speedFactor);
    // Ease into and out of walking so starts and stops feel like a body, not a cursor.
    this.speedNow += (target - this.speedNow) * Math.min(1, dt * (target > this.speedNow ? 6 : 9));
    if (turn) {
      this.tween = null;
      this.rig.rotation.y += turn * dt * 1.8;
    }
    if (this.speedNow > 0.02 && !this.seated) {
      this.tween = null;
      this.current = null;
      const yaw = this.rig.rotation.y;
      const len = Math.hypot(f, s) || 1;
      const fx = f / len,
        sx = s / len;
      // Keep moving in the last direction while easing out.
      if (push > 0.05) this.lastDir.set(-Math.sin(yaw) * fx + Math.cos(yaw) * sx, -Math.cos(yaw) * fx - Math.sin(yaw) * sx);
      let [dx, dz] = this.stumbled(this.lastDir.x * this.speedNow * dt, this.lastDir.y * this.speedNow * dt, dt);
      const p = this.rig.position;
      if (this.bodies) {
        this.bodies(p.x, p.z, dx, dz, this.bodyStep);
        dx = this.bodyStep.dx;
        dz = this.bodyStep.dz;
      }
      const [nx, nz] = this.walkMove(p.x, p.z, dx, dz);
      const moved = Math.hypot(nx - p.x, nz - p.z);
      p.x = nx;
      p.z = nz;
      this.bob += moved * (run ? 5.4 : 6.6);
      if (this.water === null || this.water - this.feetY < 0.25) this.step(moved, run, p);
      if (this.eye !== EYE && !this.stool && !this.stoolEyeT) this.eye += (EYE - this.eye) * Math.min(1, dt * 4);
    }
    this.updateStool(this.rig.position);
    this.updateStation(dt, this.rig.position, this.rig.rotation.y);
    // Sitting on a stool: ease your eyes down to seated height, and back up as you get off.
    if (!this.seated && !this.tween && (this.stool || this.stoolEyeT)) {
      const want = this.stool ? stoolEye(this.stool) : EYE;
      this.eye += (want - this.eye) * Math.min(1, dt * (this.stool ? 3.2 : 4));
      this.stoolEyeT = !!this.stool || Math.abs(this.eye - EYE) > 0.004;
      if (!this.stoolEyeT) this.eye = EYE;
    }
    if (!this.tween) this.applyDesktopCamera();
  }

  /**
   * Which stool you're on (feet over its seat, on the ground, not playing a
   * game, not swimming). Leaving takes a little more than arriving, so you
   * don't flicker on and off at the edge.
   */
  private updateStool(at: THREE.Vector3) {
    if (this.seated || this.tween || this.airborne || this.water !== null) {
      this.stool = null;
      return;
    }
    const cur = this.stool;
    const hold = cur && this.station.engaged?.seat ? SEAT_HOLD : SEAT_STAY;
    // The stool you're on keeps you while you're within its reach (leaning toward a neighbour's doesn't swap you over).
    const s = cur && Math.hypot(at.x - cur.x, at.z - cur.z) <= cur.r + hold ? cur : this.world.seatAt(at.x, at.z, cur ? hold : 0);
    this.stool = s && Math.abs(this.feetY - this.world.groundAt(s.x, s.z)) < 0.1 ? s : null;
  }

  /** Engaging at, staying at and leaving a station (station.ts). `at` is your body's floor point. */
  private updateStation(dt: number, at: THREE.Vector3, yaw: number) {
    if (this.seated || this.tween || this.water !== null || this.stunned) {
      this.leaveStation();
      return;
    }
    const s = this.stool;
    const ev = this.station.update(dt, {
      x: at.x,
      z: at.z,
      lookX: -Math.sin(yaw),
      lookZ: -Math.cos(yaw),
      speed: this.speedNow,
      contact: this.world.stationContact(at.x, at.z, RADIUS, this.lowR(), 0.6),
      seat: s ? { key: `seat:${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)}`, kind: s.kind } : null,
    });
    if (ev) this.onStation?.(ev, this.station.engaged);
  }

  private leaveStation() {
    if (this.station.release()) this.onStation?.('release', null);
    this.gate.reset();
  }

  /**
   * Somebody pushed you: slide (dx, dz) metres over `seconds`, easing out,
   * stopped by walls like walking is. Stands you up if you were sitting.
   */
  nudge(dx: number, dz: number, seconds = 0.25) {
    // Playing at a station: people don't shove you away from it.
    if (this.station.engaged) return;
    if (this.seated) this.stand();
    this.tween = null;
    this.nudgeLeft.set(this.nudgeLeft.x + dx, this.nudgeLeft.y + dz);
    this.nudgeT = Math.max(seconds, 0.05);
  }

  private updateNudge(dt: number) {
    // Ease out: cover the rest in proportion to the time left.
    const k = Math.min(1, (dt / this.nudgeT) * 1.6);
    const sx = this.nudgeLeft.x * k,
      sz = this.nudgeLeft.y * k;
    this.nudgeLeft.multiplyScalar(1 - k);
    this.nudgeT -= dt;
    if (this.nudgeT <= 0 || this.nudgeLeft.lengthSq() < 1e-6) {
      this.nudgeT = 0;
      this.nudgeLeft.set(0, 0);
    }
    const at = this.inXR ? this.bodyAt(this.headWorld()) : this.rig.position.clone();
    const [nx, nz] = this.walkMove(at.x, at.z, sx, sz);
    this.rig.position.x += nx - at.x;
    this.rig.position.z += nz - at.z;
    this.current = null;
  }

  private lastDir = new THREE.Vector2();
  private pad = new PadLocomotion();
  /** VR: the only controller is a touchpad (no thumbstick): for the how-to-walk hint. */
  padOnly = false;
  private xrDir = new THREE.Vector2(0, -1);

  /** Walking without a thumbstick (the left thumb, transient pointer, DOM trackpad, pinch drag): xrlocoinput.ts. */
  xrLoco: XrLocoInput | null = null;
  private jumpWas = false;
  /**
   * Walking in place (headwalk.ts): hand tracking with no controller, the
   * comfort setting on. Fed the headset's own height every XR frame.
   */
  readonly headWalk = new HeadWalk();
  /** ...and where it takes you (your head's heading, held through glances). */
  private course = new Course();
  /** The frame's time (s, real, from main.ts), for walking in place; else dt is summed. */
  frameTime: number | null = null;
  private hwClock = 0;
  /** A game controller paired to the headset was used lately (s left): walking in place stands down. */
  private padUsedT = 0;

  /** Walking in place could move you now: hands only (no stick, no game controller in use) and switched on. */
  headWalkOn(): boolean {
    return this.headWalkWhy() === null;
  }

  /** Why walking in place can't move you now (null: it can). The VR menu's check shows it. */
  headWalkWhy(): string | null {
    if (!this.comfort.walkInPlace) return 'switched off (VR menu)';
    if (this.pad.anyStick) return 'a controller with a stick is connected';
    if (this.padUsedT > 0) return 'a game controller was just used';
    // Hands in view or not (glasses only see them in front of you): what matters is no controller.
    if (!(this.xrLoco?.noControllers() || this.xrLoco?.handsOnly())) return 'a tracked controller is connected';
    if (!this.headTracked) return "the headset isn't tracking your head's position (only rotation)";
    return null;
  }

  /**
   * Walking in place this frame: the speed it asks for (m/s, before pace,
   * water and crouch), 0 when it doesn't. Samples the headset every frame
   * it may be used; anything that rules it out (a stool, the pool, a lost
   * head pose) starts it over.
   */
  private headWalkStep(dt: number): number {
    const pl = this.padLoco;
    // (A clear push only: a pad's resting drift or a headset's stray non-spatial input doesn't stand it down.)
    if (Math.hypot(pl.moveX, pl.moveY) > 0.5 || Math.abs(pl.turnX) > 0.5 || pl.sprint) this.padUsedT = 4;
    else this.padUsedT = Math.max(0, this.padUsedT - dt);
    this.hwClock = this.frameTime !== null && this.frameTime > this.hwClock ? this.frameTime : this.hwClock + dt;
    if (!this.headWalkOn() || !this.headTracked || this.stool || this.swimming || this.diving) {
      this.headWalk.reset();
      this.course.reset();
      return 0;
    }
    // The headset in the reference space (three.js copies the pose into the camera's local transform).
    const c = this.camera;
    this.hwEuler.setFromQuaternion(c.quaternion, 'YXZ');
    this.headWalk.update({ t: this.hwClock, x: c.position.x, y: c.position.y, z: c.position.z, pitch: this.hwEuler.x }, !!this.station.engaged);
    const yaw = this.course.update(dt, this.headYaw(), this.headWalk.drive > 0);
    this.hwDir.set(-Math.sin(yaw), -Math.cos(yaw));
    return this.headWalk.drive > 0 ? this.headWalk.drive * headWalkSpeed(this.headWalk.level, WALK, RUN) : 0;
  }
  private hwEuler = new THREE.Euler();
  /** Walking in place is what moved you last. */
  private bobDrove = false;
  private hwDir = new THREE.Vector2();

  /** VR: how to walk on this device, for the one-time hint (null: sticks, nothing to say). */
  locoHint(): { key: string; text: string } | null {
    if (this.padOnly) return { key: 'touchpad', text: 'Slide up on the touchpad to walk, to the edge to run, sideways to turn' };
    if (this.pad.anyStick) return null;
    switch (this.xrLoco?.hintMethod()) {
      case 'thumb':
        if (this.headWalkOn()) return { key: 'walk-bob', text: `Walk in place to move: bob like you're walking, faster to run (or the left hand: ${THUMB_HINT})` };
        return { key: 'walk-thumb', text: `Left hand: ${THUMB_HINT}` };
      case 'pointer':
        return { key: 'walk-pointer', text: 'Touch and drag to walk: up walks, further runs, sideways turns (a quick tap still clicks)' };
      case 'drag':
        return { key: 'walk-drag', text: 'Press and drag on the touchpad to walk: up walks, further runs, sideways turns' };
      case 'wheel':
        return { key: 'walk-wheel', text: 'Scroll with two fingers on the touchpad to walk and turn' };
      default:
        return null;
    }
  }

  private updateXR(dt: number, interaction: Interaction) {
    // Sticks as always (left walks, right turns); a touchpad without a stick acts as the left stick (padmove.ts).
    // Sources straight from the session when we can (one three.js has no controller slot for still counts).
    let loco = this.pad.read(this.xrLoco?.sources() ?? interaction.gamepads());
    this.padOnly = loco.padOnly;
    // No thumbstick: the fallbacks (xrlocoinput.ts); arrow keys / WASD anywhere.
    if (!locoActive(loco)) {
      const fb = this.xrLoco?.read(dt, this.pad.anyStick) ?? null;
      const keys = keysLoco(this.keys);
      if (fb) loco = { ...loco, ...fb };
      else if (locoActive(keys)) loco = { ...loco, ...keys };
    } else this.xrLoco?.read(dt, true);
    // A game controller paired to the headset (gamepad.ts): its sticks count where they're pushed further.
    const pl = this.padLoco;
    const padMove = Math.hypot(pl.moveX, pl.moveY) > Math.hypot(loco.moveX, loco.moveY) && !loco.gait;
    const moveX = padMove ? pl.moveX : loco.moveX,
      moveY = padMove ? pl.moveY : loco.moveY,
      turnX = Math.abs(pl.turnX) > Math.abs(loco.turnX) ? pl.turnX : loco.turnX;
    // Jump: A on the right controller (not while A answers a reply, see replyhud.ts). Hand tracking:
    // a quick left squeeze (thumbwalk.ts); the right hand never jumps.
    const a = controllerJump(interaction.gamepads());
    // (A quick squeeze while you play at a station is handling chips, not a jump.)
    if (((a && !this.jumpWas) || (this.xrLoco?.thumb.jumped && !this.station.engaged)) && !replyPrompt.busy()) this.jump();
    this.jumpWas = a;
    // Turning on the right stick: snap (default) or smooth, as chosen in comfort settings.
    if (this.comfort.smoothTurn) {
      if (Math.abs(turnX) > 0.15) {
        const k = (Math.abs(turnX) - 0.15) / 0.85;
        this.rotateAround(this.headWorld(), -Math.sign(turnX) * k * this.comfort.turnSpeed * dt);
        this.turnFlash = Math.max(this.turnFlash, 0.08 * k);
      }
    } else if (Math.abs(turnX) > 0.7 && this.snapReady) {
      this.snapReady = false;
      this.rotateAround(this.headWorld(), (turnX > 0 ? -1 : 1) * this.comfort.snapAngle);
      this.turnFlash = 0.25;
    } else if (Math.abs(turnX) < 0.3) {
      this.snapReady = true;
    }
    // Walking on the left stick, relative to where you look. Analog: a light push
    // strolls, a firm push walks, all the way runs; click the stick in to sprint.
    // Speed eases in and out so it never feels robotic.
    const mag = Math.min(1, Math.hypot(moveX, moveY));
    const dead = 0.15;
    let sprint = false;
    for (const { handedness, gamepad } of interaction.gamepads()) if (handedness === 'left' && gamepad.buttons[3]?.pressed) sprint = true;
    if (padMove && pl.sprint) sprint = true;
    let target = 0;
    // Walking in place (hand tracking): sampled every frame; a stick, a pad or the thumb goes first.
    const bob = this.headWalkStep(dt);
    if ((loco.gait && !padMove) || mag > dead) {
      const k = (mag - dead) / (1 - dead);
      // A touchpad: any slide walks (a short one a little slower), to the edge runs.
      if (loco.gait && !padMove) target = loco.gait === 'run' ? RUN : WALK * (0.55 + 0.45 * loco.walkK);
      else target = k < 0.8 ? 0.35 + (WALK - 0.35) * (k / 0.8) : WALK + (RUN - WALK) * ((k - 0.8) / 0.2);
      if (sprint) target = RUN * 1.25;
      const yaw = this.headYaw();
      // Where you look is forward (the thumb steers relative to it: up ahead, left/right sidesteps).
      const [dx, dz] = stickDir(yaw, moveX / Math.max(mag, 1e-4), moveY / Math.max(mag, 1e-4));
      // Playing at a station: only a clear push (or one held a moment) walks you; along the rail a
      // short one does; the walk eases in (station.ts IntentGate). Stick drift and stray gestures stay put.
      const e = this.station.engaged;
      if (e || this.gate.open) {
        const across = e && !e.seat ? Math.abs(dx * e.nx + dz * e.nz) : 1;
        target *= this.gate.filter(dt, mag, across, !!loco.gait);
      }
      if (target > 0) this.xrDir.set(dx, dz);
      this.bobDrove = false;
    } else if (bob > 0) {
      this.bobDrove = true;
      // Walking in place: along your course. At a station it must get through the gate like the thumb does.
      target = bob;
      if (this.station.engaged || this.gate.open) target *= this.gate.filter(dt, 1, 1, true);
      if (target > 0) this.xrDir.copy(this.hwDir);
    } else this.gate.reset();
    target = this.paced(target * this.waterDrag() * this.crouch.speedFactor);
    // (Walking in place eases itself out already, so the moment you stop stepping you soon stand.)
    this.speedNow += (target - this.speedNow) * Math.min(1, dt * (target > this.speedNow ? (this.bobDrove ? 9 : 5) : this.bobDrove ? 32 : 8));
    let speed = 0;
    if (this.speedNow > 0.03) {
      // From your body, not your head: leaning in over a table and then stepping isn't a push back.
      const head = this.bodyAt(this.headWorld());
      let [dx, dz] = this.stumbled(this.xrDir.x * this.speedNow * dt, this.xrDir.y * this.speedNow * dt, dt);
      if (this.bodies) {
        const wx = dx,
          wz = dz;
        this.bodies(head.x, head.z, dx, dz, this.bodyStep);
        dx = this.bodyStep.dx;
        dz = this.bodyStep.dz;
        // At a station the people beside you slow you, but never push you back.
        const e = this.station.engaged;
        if (e) [dx, dz] = noPushBack(wx, wz, dx, dz, e.nx, e.nz);
      }
      const [hx, hz] = this.walkMove(head.x, head.z, dx, dz);
      this.rig.position.x += hx - head.x;
      this.rig.position.z += hz - head.z;
      speed = Math.hypot(hx - head.x, hz - head.z) / Math.max(dt, 1e-4);
      // Walked into a wall or a table: stop. (Not people: you keep pressing, and they make way, bodies.ts.)
      if (speed < (Math.hypot(dx, dz) / Math.max(dt, 1e-4)) * 0.3) this.speedNow = speed;
      if (this.water === null || this.water - this.feetY < 0.25) this.step(speed * dt, this.speedNow > WALK * 1.2, new THREE.Vector3(hx, 0, hz));
      this.current = null;
    }
    const body = this.bodyAt(this.headWorld());
    this.updateStool(body);
    this.updateStation(dt, body, this.headYaw());
    this.turnFlash = Math.max(0, this.turnFlash - dt);
    const want = this.comfort.vignette ? Math.min(0.8, (speed / WALK) * 0.6 + this.turnFlash * 3) : 0;
    const op = (this.vignette.material as THREE.ShaderMaterial).uniforms.opacity;
    op.value += (want - op.value) * Math.min(1, dt * 8);
    this.vignette.visible = op.value > 0.02;
  }
}

/**
 * A step (wx, wz) after the people around you adjusted it to (dx, dz), at a
 * station whose outward normal is (nx, nz): they may slow you or slide you
 * along, but never push you backwards (against the way you walk) or away from
 * the table further than you asked to go.
 */
export function noPushBack(wx: number, wz: number, dx: number, dz: number, nx = 0, nz = 0): [number, number] {
  const l = Math.hypot(wx, wz);
  if (l < 1e-9) return [0, 0];
  const ux = wx / l,
    uz = wz / l;
  const along = dx * ux + dz * uz;
  if (along < 0) {
    dx -= ux * along;
    dz -= uz * along;
  }
  const out = dx * nx + dz * nz,
    asked = Math.max(0, wx * nx + wz * nz);
  if (out > asked) {
    dx -= nx * (out - asked);
    dz -= nz * (out - asked);
  }
  return [dx, dz];
}

export interface Comfort {
  smoothTurn: boolean;
  /** Smooth turn speed, radians per second. */
  turnSpeed: number;
  /** Snap turn step, radians. */
  snapAngle: number;
  /** Darken the edges of your view while moving/turning. */
  vignette: boolean;
  /** Show laser pointers (off: you do everything with your hands, by touch). */
  lasers: boolean;
  /** The table pointer at betting and card tables (tablepointer.ts): auto (on while you're at one) or off (hands there too). */
  tablePointer: 'auto' | 'off';
  /** Drunk visual effects (haze, blur, sway): full, mild or off. The gameplay (luck, slower legs, the breather) stays either way. */
  drunkFx: DrunkFxMode;
  /** Show mood changes: a tiny face over someone's head for a moment when their mood with you changes (moodmark.ts). */
  moodMarks: boolean;
  /**
   * Hand tracking with no controller: walking in place (bobbing as you step) walks you, faster runs
   * (headwalk.ts). Off by default: the left thumb walks (thumbwalk.ts); an option in the VR menu.
   */
  walkInPlace: boolean;
  /** The evacuation alarm's strobes and flicker (finale/alarm.ts): full, gentle or off (a headset gets gentle at most). */
  flashes: 'full' | 'gentle' | 'off';
}

export function loadComfort(): Comfort {
  const d: Comfort = { smoothTurn: false, turnSpeed: 2.2, snapAngle: Math.PI / 6, vignette: true, lasers: false, tablePointer: 'auto', drunkFx: 'full', moodMarks: true, walkInPlace: false, flashes: 'full' };
  try {
    const saved = JSON.parse(localStorage.getItem('palazzo-lago.comfort') || '{}') as Partial<Comfort> & { walkInPlaceOptIn?: boolean };
    const c = { ...d, ...saved } as Comfort & { walkInPlaceOptIn?: boolean };
    // Walking in place used to be on by default (and saved with everything else): it's on now only
    // if you've switched it on since the thumb took over (saveComfort marks that).
    c.walkInPlace = saved.walkInPlaceOptIn === true && saved.walkInPlace === true;
    delete c.walkInPlaceOptIn;
    if (!DRUNK_FX_MODES.includes(c.drunkFx)) c.drunkFx = 'full';
    if (typeof c.moodMarks !== 'boolean') c.moodMarks = true;
    if (!['full', 'gentle', 'off'].includes(c.flashes)) c.flashes = 'full';
    if (c.tablePointer !== 'off') c.tablePointer = 'auto';
    return c;
  } catch {
    return d;
  }
}

export function saveComfort(c: Comfort) {
  try {
    localStorage.setItem('palazzo-lago.comfort', JSON.stringify({ ...c, walkInPlaceOptIn: c.walkInPlace }));
  } catch {
    /* private mode */
  }
}
