import * as THREE from 'three';
import { attend, type Gazer } from '../gaze';
import { NOD_T, type Person } from '../people';
import { CutsceneFlow, type CutEvent } from './flow';
import { FLOOR_Y, Limo, SEAT_TOP, SEATS, type SeatName } from './limo';
import { carAt, planRide, STOP, type CarPose, type Ride } from './route';
import { buildTimeline, CURB_LINE, TITLE, type Act, type Beat, type CrewWho, type Line, type LookAt, type ShotId, type Who } from './script';
import { aim, carPoint, easeAim, seatEye, shotCamera } from './shots';
import { MARQUEE, Signs } from './signs';

/**
 * The opening (script.ts has the words, the beats and the why): the night
 * starts in the back of a stretch limo crawling down the Strip with your
 * crew, and ends at the curb of the Palazzo Lago with your bag, where the
 * game begins (arrival.ts takes it from there).
 *
 * VR: you're seated in the back the whole way. Nothing ever moves your view
 * but the limo: the rig rides with it rigidly (your own head moves freely
 * inside it: it's offset once, when you sit, never pulled back to the seat),
 * at one constant crawl with one soft stop, turning only as gently as the car
 * does (route.ts: under 10° a second, no roll or pitch, ever), inside a
 * cabin that's always around you. It fades in from black and out to black.
 * Hold A, B, X or Y (or pinch and hold, with hand tracking) to skip.
 *
 * A screen: a few cinematic shots (shots.ts) with letterbox bars and
 * subtitles, the sound always heard from your seat. Skip with the button,
 * Esc, Enter or Space.
 *
 * Everyone sees their own (it's local); a friend joining a night that's
 * under way goes straight to the curb. Every load starts with it, and a skip
 * is immediate. The crew in the car are the real boys (people.ts): seated,
 * turning to whoever's talking, cheering, nodding; their mouths move only
 * while a recording plays (voices.ts).
 */

export interface Buddyish {
  name: string;
  person: Person;
}

export interface CutsceneDeps {
  /** Where the limo and the signs live (the entrance area's root: culled with it). */
  root: THREE.Object3D;
  rig: THREE.Object3D;
  camera: THREE.PerspectiveCamera;
  /** Your ears (moved to your seat on a screen while the camera's outside). */
  listener: THREE.AudioListener | null;
  inXR(): boolean;
  /** The crowd's clock (gaze, gestures). */
  crowdNow(): number;
  /** Your crew, Rocco, Dev, Mikey (in that order, whatever you've named them). */
  crew(): Buddyish[];
  /** Seats the boys (or lets them go: null): called for each of them every frame while set. */
  seatCrew(fn: ((i: number, p: Person) => boolean) | null): void;
  /** Stand the crew round you at the curb (crew.ts settle), once you're there. */
  settleCrew(): void;
  /** The driver (a crowd person made for the opening), if there's room for him. */
  driver: Person | null;
  /** The valet nearest the stop. */
  valet(near: { x: number; z: number }): Person | null;
  /** Says a line (a recording, or a caption until there's one), from a person; returns its length (s). */
  say(who: Who, name: string, p: Person | null, text: string): number;
  /** A recorded line's length (s), or null. */
  take(who: Who, text: string): number | null;
  /** A subtitle in the headset (the info strip; a screen has the opening's own), recorded or not. */
  caption(name: string, text: string, seconds: number, p: Person | null): void;
  /** Whatever the boys (and the valet) are saying stops: skipped. */
  hush(): void;
  /** The watch's glow (your list), the chip tray's (your money). */
  pulseWatch(): void;
  /** You're put at the curb (player.place at your arrival spot): the game's on. */
  toCurb(): void;
  /** The opening holds the game (hide your body, the bag, the HUD; stop walking) or lets it go. */
  hold(on: boolean): void;
  /** The title song, ducked under the talk on the limo's stereo; let go at the curb. */
  song?: { duck(level: number, seconds: number): void; leave(seconds: number): void } | null;
  /** The door's thunk, at a point. */
  doorSound?(at: { x: number; z: number; yaw: number }, kind: 'open' | 'close'): void;
  /** The controllers and hands (XR): to skip by holding a button or a pinch. */
  gamepads(): { handedness: string; gamepad: Gamepad; isHand: boolean }[];
  /** It's over: whether it was skipped, whether a friend joined late, which lines were heard. */
  onDone?(r: { skipped: boolean; late: boolean; heard: string[] }): void;
}

/** Hold this long to skip in VR (s): a button, or a pinch. */
export const HOLD_SKIP = { button: 1.0, pinch: 1.3 } as const;

const ORDER: CrewWho[] = ['Rocco', 'Dev', 'Mikey'];

/** A point the crew can look at (gaze.ts): its eyes at y. */
class Spot implements Gazer {
  pos = { x: 0, y: 0, z: 0 };
  seated = false;
  look = { height: 1.8 };
  set(x: number, y: number, z: number) {
    this.pos.x = x;
    this.pos.y = y - 1.6;
    this.pos.z = z;
  }
}

export class Cutscene {
  readonly limo = new Limo();
  readonly signs = new Signs();
  flow: CutsceneFlow;
  ride: Ride;
  car: CarPose;
  /** The lines that started (ids), in order. */
  readonly heard: string[] = [];
  private beat: Beat | null = null;
  private speaker: Person | null = null;
  private headLocal: THREE.Vector3 | null = null;
  private xrWas = false;
  private shot: ShotId = 'street';
  private shotFrom: CarPose;
  private shotK = 0;
  private aimNow: { yaw: number; pitch: number } | null = null;
  private holdT = 0;
  private fade: THREE.Mesh;
  private fadeMat: THREE.MeshBasicMaterial;
  private title: THREE.Mesh;
  private titleMat: THREE.MeshBasicMaterial;
  private plaque: THREE.Mesh;
  private plaqueMat: THREE.MeshBasicMaterial;
  private plaqueCtx: CanvasRenderingContext2D | null = null;
  private plaqueTex: THREE.CanvasTexture | null = null;
  private plaqueDrawn = -1;
  private ear = new THREE.Object3D();
  private dom: CutsceneDom | null = null;
  private you = new Spot();
  private signSpot = new Spot();
  private t = 0;
  private held = false;
  private finished = false;
  private seatsWere = new Map<Person, { seatY: number; keepSeat: boolean; placed: boolean }>();

  constructor(private d: CutsceneDeps) {
    this.flow = new CutsceneFlow(buildTimeline(() => null));
    this.ride = planRide(this.flow.tl.stop);
    this.car = carAt(this.ride, 0);
    this.shotFrom = this.car;
    d.root.add(this.limo.group, this.signs.group);
    this.limo.group.add(this.ear);
    this.ear.position.set(SEATS.you.x, SEATS.you.eye, SEATS.you.z);
    this.ear.rotation.y = Math.PI;
    // The fade (a black shell round your head) and the title in front of it (VR; a screen uses the page).
    this.fadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
    this.fade = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 8), this.fadeMat);
    this.fade.renderOrder = 9990;
    this.fade.frustumCulled = false;
    this.fade.visible = false;
    d.camera.add(this.fade);
    this.titleMat = new THREE.MeshBasicMaterial({ map: titleTexture(), transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    this.title = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), this.titleMat);
    this.title.renderOrder = 9995;
    this.title.frustumCulled = false;
    this.title.visible = false;
    d.root.add(this.title);
    // "Hold A to skip": a little plaque floating over your knees in the cabin (VR).
    const pc = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (pc) {
      pc.width = 512;
      pc.height = 96;
      this.plaqueCtx = pc.getContext('2d');
      this.plaqueTex = new THREE.CanvasTexture(pc);
      this.plaqueTex.colorSpace = THREE.SRGBColorSpace;
    }
    this.plaqueMat = new THREE.MeshBasicMaterial({ map: this.plaqueTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.0675), this.plaqueMat);
    this.plaque.position.set(SEATS.you.x, 1.02, SEATS.you.z + 0.78);
    this.plaque.rotation.set(-0.7, Math.PI, 0);
    this.plaque.renderOrder = 3;
    this.limo.group.add(this.plaque);
    for (const o of [this.fade, this.title, this.plaque]) {
      o.raycast = () => {};
      o.userData.noLand = true;
    }
    if (typeof document !== 'undefined' && document.body) this.dom = new CutsceneDom(() => this.skip());
  }

  /** The game's on hold for the opening (from start to faded in at the curb). */
  get active() {
    return this.flow.active;
  }

  /** In the limo still (your rig rides it). */
  get inCar() {
    return this.flow.inCar;
  }

  /**
   * Starts it. `late`: a friend joining a night already under way: straight to the curb.
   * The timeline is built now (the take index has loaded by the time you're in).
   */
  start(o: { late?: boolean } = {}) {
    if (this.flow.phase !== 'idle') return;
    this.flow = new CutsceneFlow(buildTimeline((l) => this.d.take(l.who, l.text)));
    this.ride = planRide(this.flow.tl.stop);
    this.car = this.shotFrom = carAt(this.ride, 0);
    // The marquee: just ahead on the right when Mikey spots it.
    const sign = this.flow.tl.beats.find((b) => b.line.cue === 'sign');
    if (sign) this.signs.placeMarquee(carAt(this.ride, sign.at).x - 11);
    this.signs.startCountdown(8 * 3600 - 2);
    this.flow.start();
    this.hold(true);
    if (o.late) {
      this.flow.lateJoin();
      this.handle(this.flow.update(0));
      return;
    }
    this.limo.group.visible = true;
    this.dom?.show(true);
    this.d.song?.duck(0.16, 1.5);
    this.place(0);
  }

  /** Skip to the curb (any time). */
  skip(): boolean {
    const ok = this.flow.skip();
    if (ok) this.d.hush();
    return ok;
  }

  /** A friend's night is under way: if it hasn't started, it won't; if it's running, to the curb. */
  lateJoin() {
    if (this.flow.phase === 'idle') return this.start({ late: true });
    if (this.flow.active) {
      this.flow.lateJoin();
      this.handle(this.flow.update(0));
    }
  }

  private hold(on: boolean) {
    if (this.held === on) return;
    this.held = on;
    this.d.hold(on);
  }

  /** Every frame, after the player's own update (it places your rig) and before the crowd's (it seats the boys). */
  update(dt: number) {
    this.signs.update();
    const ev = this.flow.update(dt);
    this.handle(ev);
    this.dom?.update(this.flow, dt);
    if (!this.flow.active) {
      this.fx(dt);
      return;
    }
    this.t += dt;
    if (this.flow.inCar) {
      this.place(dt);
      this.vrSkip(dt);
    }
    this.fx(dt);
  }

  private handle(ev: CutEvent[]) {
    for (const e of ev) {
      if (e.k === 'line') this.line(e.beat);
      else if (e.k === 'door') {
        this.limo.openDoor(true);
        this.d.doorSound?.(this.car, 'open');
      } else if (e.k === 'curb') this.curb(e.skipped, e.late);
      else if (e.k === 'done') this.done();
    }
  }

  // ---- the ride --------------------------------------------------------------------------------

  private place(dt: number) {
    const t = this.flow.t;
    const c = (this.car = carAt(this.ride, Math.min(t, this.ride.duration)));
    this.limo.update(dt, c.x, c.z, c.yaw, c.v);
    const xr = this.d.inXR();
    const rig = this.d.rig,
      cam = this.d.camera;
    const eye = seatEye(c);
    this.you.set(eye.x, eye.y, eye.z);
    const sp = { x: this.signs.marquee.position.x, z: MARQUEE.z };
    // The sign, as something to look at: 3 m from the car toward it (gaze only follows someone within 5 m).
    {
      const dx = sp.x - c.x,
        dz = sp.z - c.z,
        l = Math.max(1e-3, Math.hypot(dx, dz));
      this.signSpot.set(c.x + (dx / l) * 3, 2.2, c.z + (dz / l) * 3);
    }
    if (xr) {
      // Seated in the back: the rig rides the car rigidly; your head moves freely inside it.
      const h = cam.position;
      if (!this.headLocal || !this.xrWas || Math.hypot(h.x - this.headLocal.x, h.z - this.headLocal.z) > 0.6) this.headLocal = h.clone();
      const ry = c.yaw + Math.PI;
      const s = Math.sin(ry),
        co = Math.cos(ry);
      const hl = this.headLocal;
      rig.position.set(eye.x - (hl.x * co + hl.z * s), eye.y - hl.y, eye.z - (-hl.x * s + hl.z * co));
      rig.rotation.set(0, ry, 0);
      this.aimNow = null;
      if (this.d.listener && this.d.listener.parent !== cam) cam.add(this.d.listener);
    } else {
      // A screen: the shot of the moment; your ears stay in your seat.
      this.shotK += dt;
      const shot = shotCamera(this.shot, { car: c, from: this.shotFrom, k: this.shotK, speaker: this.speakerHead(), sign: sp, stop: STOP });
      const a = aim(shot);
      this.aimNow = this.aimNow && this.shotK > 0.05 ? easeAim(this.aimNow, a, dt, this.shot === 'pov' ? 2.2 : 6) : a;
      rig.position.set(shot.pos.x, 0, shot.pos.z);
      rig.rotation.set(0, this.aimNow.yaw, 0);
      cam.position.set(0, shot.pos.y, 0);
      cam.rotation.set(this.aimNow.pitch, 0, 0, 'YXZ');
      if (this.d.listener && this.d.listener.parent !== this.ear) {
        this.ear.add(this.d.listener);
        this.d.listener.position.set(0, 0, 0);
        this.d.listener.rotation.set(0, 0, 0);
      }
    }
    this.xrWas = xr;
    rig.updateMatrixWorld(true);
    this.d.seatCrew((i, p) => this.seat(i, p));
    this.look();
  }

  private speakerHead() {
    const p = this.speaker;
    return p ? { x: p.pos.x, y: p.pos.y + 1.1, z: p.pos.z } : null;
  }

  /** One of the boys in his seat this frame. */
  private seat(i: number, p: Person): boolean {
    if (!this.flow.inCar) return false;
    const name = ORDER[i];
    if (!name) return false;
    this.sit(p, name);
    return true;
  }

  private sit(p: Person, name: SeatName) {
    const s = SEATS[name];
    const w = carPoint(this.car, s.x, FLOOR_Y, s.z);
    if (!this.seatsWere.has(p)) this.seatsWere.set(p, { seatY: p.seatY, keepSeat: p.keepSeat, placed: p.placed });
    p.pos.set(w.x, FLOOR_Y, w.z);
    p.yaw = p.homeYaw = this.car.yaw + s.yaw;
    p.seated = true;
    p.keepSeat = true;
    p.placed = true;
    p.seatY = SEAT_TOP - FLOOR_Y;
    p.moving = 0;
    p.away = false;
  }

  /** Who looks where: at whoever's talking (the speaker at you), out at the sign, at the driver. */
  private look() {
    const now = this.d.crowdNow();
    const crew = this.d.crew();
    const b = this.beat;
    const live = b && this.flow.t < b.at + b.dur + 0.4 ? b : null;
    const target = (l: LookAt | undefined, self: Person): Gazer | null | undefined => {
      switch (l) {
        case 'you':
          return this.d.inXR() ? null : this.you;
        case 'sign':
          return this.signSpot;
        case 'driver':
          return this.d.driver ?? undefined;
        default:
          return this.speaker && this.speaker !== self ? this.speaker : this.d.inXR() ? null : this.you;
      }
    };
    for (const x of crew) {
      const p = x.person;
      const mine = live && this.speaker === p;
      const l = mine ? (live.line.speakerLook ?? 'you') : (live?.line.look ?? 'speaker');
      const who = live ? target(l, p) : this.d.inXR() ? null : this.you;
      if (who === undefined) continue;
      attend(p, now, 0.5, who);
    }
    if (this.d.driver && this.flow.inCar) this.sit(this.d.driver, 'driver');
  }

  private line(b: Beat) {
    const ln = b.line;
    this.beat = b;
    this.heard.push(ln.id);
    const crew = this.d.crew();
    let p: Person | null = null;
    let name: string = ln.who;
    if (ln.who === 'Valet') p = this.d.valet(STOP);
    else {
      const x = crew[ORDER.indexOf(ln.who)];
      if (x) {
        p = x.person;
        name = x.name;
      }
    }
    this.speaker = p;
    const dur = this.d.say(ln.who, name, p, ln.text);
    if (this.d.inXR()) this.d.caption(name, ln.text, Math.max(dur, b.dur), p);
    else this.dom?.caption(name, ln.text, Math.max(dur, b.dur));
    // Gestures.
    const now = this.d.crowdNow();
    const act = (q: Person | null | undefined, a: Act | undefined) => {
      if (!q || !a) return;
      if (a === 'cheer') q.cheer = Math.max(q.cheer, 1.4);
      else if (a === 'beam') q.beamT = Math.max(q.beamT, 2.2);
      else if (a === 'nod') q.nodT = Math.max(q.nodT, NOD_T);
      else if (a === 'wave') q.waveT = Math.max(q.waveT, 2.0);
      else if (a === 'gasp') q.gaspT = Math.max(q.gaspT, 0.9);
    };
    const acts = ln.acts ?? {};
    ORDER.forEach((n, i) => act(crew[i]?.person, acts[n] ?? acts.all));
    act(this.d.driver, acts.driver);
    if (acts.valet && p) {
      act(p, acts.valet);
      p.faceYou = { yaw: p.yaw, until: now + 6 };
      p.attendUntil = Math.max(p.attendUntil, now + 6);
    }
    if (ln.cue === 'watch' || ln.cue === 'palm') this.d.pulseWatch();
    if (ln.shot) this.cut(ln.shot);
  }

  private cut(s: ShotId) {
    if (s === this.shot && this.shotK > 0) return;
    this.shot = s;
    this.shotFrom = this.car;
    this.shotK = 0;
  }

  // ---- skipping (VR) -----------------------------------------------------------------------------

  private vrSkip(dt: number) {
    if (!this.d.inXR()) {
      this.holdT = 0;
      return;
    }
    let need = 0;
    for (const g of this.d.gamepads()) {
      const b = g.gamepad.buttons;
      if (g.isHand) {
        if (b[0]?.pressed) need = need ? Math.min(need, HOLD_SKIP.pinch) : HOLD_SKIP.pinch;
      } else if (b[4]?.pressed || b[5]?.pressed) need = HOLD_SKIP.button;
    }
    this.holdT = need ? this.holdT + dt : 0;
    if (need && this.holdT >= need) {
      this.holdT = 0;
      this.skip();
    }
    this.plaqueK = need ? Math.min(1, this.holdT / need) : 0;
  }

  private plaqueK = 0;

  // ---- the curb ----------------------------------------------------------------------------------

  private curb(_skipped: boolean, _late: boolean) {
    // Whatever was being said in the car stops; the boys are let out; you're at the curb with your bag.
    this.d.seatCrew(null);
    for (const [p, w] of this.seatsWere) {
      p.seated = false;
      p.seatY = w.seatY;
      p.keepSeat = w.keepSeat;
      p.placed = w.placed;
    }
    this.seatsWere.clear();
    if (this.d.driver) this.d.driver.away = true;
    this.limo.group.visible = false;
    this.limo.openDoor(false);
    this.speaker = null;
    this.beat = null;
    this.d.hush();
    if (this.d.listener && this.d.listener.parent !== this.d.camera) {
      this.d.camera.add(this.d.listener);
      this.d.listener.position.set(0, 0, 0);
      this.d.listener.rotation.set(0, 0, 0);
    }
    this.hold(false);
    this.d.toCurb();
    this.d.settleCrew();
    this.d.song?.leave(this.flow.late ? 0.5 : 3);
    if (this.flow.titleAlpha > 0 || this.flow.skipped) this.placeTitle(2.4);
  }

  private done() {
    if (this.finished) return;
    this.finished = true;
    this.dom?.show(false);
    this.d.onDone?.({ skipped: this.flow.skipped, late: this.flow.late, heard: [...this.heard] });
    if (!this.flow.late) {
      // Dev, standing at the curb with you now.
      const dev = this.d.crew()[1];
      setTimeout(() => {
        const dur = this.d.say('Dev', dev?.name ?? 'Dev', dev?.person ?? null, CURB_LINE.text);
        this.d.caption(dev?.name ?? 'Dev', CURB_LINE.text, dur, dev?.person ?? null);
      }, 900);
    }
  }

  // ---- fades, the title, the plaque ------------------------------------------------------------

  private titlePlaced = false;

  /** The title, once, in front of you (world-locked: it doesn't follow your head). */
  private placeTitle(dist: number) {
    const cam = this.d.camera;
    cam.updateMatrixWorld();
    const p = cam.getWorldPosition(new THREE.Vector3());
    const f = cam.getWorldDirection(new THREE.Vector3()).setY(0);
    if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
    f.normalize();
    this.title.position.copy(p).addScaledVector(f, dist);
    this.title.lookAt(p.x, this.title.position.y, p.z);
    this.title.scale.setScalar(dist / 2.2);
    this.titlePlaced = true;
  }

  private fx(_dt: number) {
    const xr = this.d.inXR();
    const black = this.flow.black;
    this.fadeMat.opacity = xr ? black : 0;
    this.fade.visible = xr && black > 0.002;
    const ta = this.flow.titleAlpha;
    if (ta > 0 && !this.titlePlaced) this.placeTitle(2.2);
    if (ta <= 0) this.titlePlaced = false;
    this.titleMat.opacity = xr ? ta : 0;
    this.title.visible = xr && ta > 0.002;
    // The plaque: up for the first few seconds, faint after, bright while you hold.
    const want = this.flow.inCar && xr ? (this.t < 9 ? 0.9 : 0.25) + this.plaqueK : 0;
    this.plaqueMat.opacity = Math.min(1, want);
    this.plaque.visible = want > 0.01;
    const kk = Math.round(this.plaqueK * 20);
    if (this.plaque.visible && kk !== this.plaqueDrawn) this.drawPlaque(kk / 20);
  }

  private drawPlaque(k: number) {
    this.plaqueDrawn = Math.round(k * 20);
    const g = this.plaqueCtx;
    if (!g || !this.plaqueTex) return;
    g.clearRect(0, 0, 512, 96);
    g.fillStyle = 'rgba(14,10,8,0.82)';
    roundRect(g, 4, 4, 504, 88, 44);
    g.fill();
    g.strokeStyle = 'rgba(216,178,90,0.8)';
    g.lineWidth = 3;
    g.stroke();
    if (k > 0) {
      g.fillStyle = 'rgba(216,178,90,0.35)';
      roundRect(g, 4, 4, 504 * k, 88, 44);
      g.fill();
    }
    g.fillStyle = '#fbf1d6';
    g.font = '600 36px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(k > 0 ? 'Skipping…' : 'Hold A or X (or pinch) to skip', 256, 50, 480);
    this.plaqueTex.needsUpdate = true;
  }

  /** Jumps ahead to `t` s into the ride (screenshots, the console): the lines on the way start (and are cut off). */
  seek(t: number) {
    while (this.flow.inCar && this.flow.phase === 'play' && this.flow.t < t) this.update(Math.min(0.1, t - this.flow.t + 1e-6));
  }

  /** Which line is on now (tests, screenshots). */
  get line_(): Line | null {
    return this.beat?.line ?? null;
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function titleTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g) return null;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = '#ff3cb4';
  g.shadowBlur = 28;
  g.fillStyle = '#ffd6f0';
  g.font = '700 120px Georgia, serif';
  g.fillText(TITLE.name, 512, 200);
  g.shadowBlur = 0;
  g.fillStyle = '#f3dc9a';
  g.font = 'italic 46px Georgia, serif';
  g.fillText(TITLE.sub, 512, 318);
  g.fillStyle = '#c8b38a';
  g.font = '28px Helvetica, Arial, sans-serif';
  g.fillText(TITLE.tag.toUpperCase(), 512, 392);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---- a screen: letterbox, subtitles, the title, the skip button, the fades --------------------

class CutsceneDom {
  private el: HTMLDivElement;
  private cap: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private shade: HTMLDivElement;
  private capT = 0;

  constructor(skip: () => void) {
    injectStyle();
    const el = (this.el = document.createElement('div'));
    el.id = 'cutscene';
    el.innerHTML = `<div class="bar top"></div><div class="bar bottom"></div><div class="shade"></div><div class="title"><b>${TITLE.name}</b><span>${TITLE.sub}</span><small>${TITLE.tag}</small></div><div class="cap" aria-live="polite"></div><button type="button" class="skip" aria-label="Skip the intro">Skip <span>›</span></button>`;
    document.body.appendChild(el);
    this.cap = el.querySelector('.cap')!;
    this.titleEl = el.querySelector('.title')!;
    this.shade = el.querySelector('.shade')!;
    el.querySelector('button')!.addEventListener('click', (e) => {
      e.stopPropagation();
      skip();
    });
    addEventListener(
      'keydown',
      (e) => {
        if (!el.classList.contains('on')) return;
        if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          skip();
        }
      },
      true,
    );
  }

  show(on: boolean) {
    this.el.classList.toggle('on', on);
    document.body.classList.toggle('cutscene', on);
    if (on) this.shade.style.opacity = '1';
  }

  caption(name: string, text: string, seconds: number) {
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
    this.cap.innerHTML = `<b>${esc(name)}</b> ${esc(text)}`;
    this.cap.classList.add('on');
    this.capT = seconds + 0.4;
  }

  update(f: CutsceneFlow, dt: number) {
    this.shade.style.opacity = String(f.black);
    this.titleEl.style.opacity = String(f.titleAlpha);
    this.titleEl.classList.toggle('over', f.phase === 'curb' || f.phase === 'done');
    if (this.capT > 0 && (this.capT -= dt) <= 0) this.cap.classList.remove('on');
    if (!f.inCar) this.cap.classList.remove('on');
    this.el.classList.toggle('bars', f.inCar);
    // Once it's over, the title (after a skip) lingers over the game a moment, then it all goes.
    if (f.phase === 'done' && f.titleAlpha <= 0 && this.el.classList.contains('on')) this.show(false);
  }
}

function injectStyle() {
  if (document.getElementById('cutscene-style')) return;
  const st = document.createElement('style');
  st.id = 'cutscene-style';
  st.textContent = `
#cutscene { position: fixed; inset: 0; z-index: 40; pointer-events: none; display: none; font-family: Helvetica, Arial, sans-serif; }
#cutscene.on { display: block; }
#cutscene .bar { position: absolute; left: 0; right: 0; height: 0; background: #000; transition: height 0.8s ease; }
#cutscene.bars .bar { height: 9vh; }
#cutscene .bar.top { top: 0; }
#cutscene .bar.bottom { bottom: 0; }
#cutscene .shade { position: absolute; inset: 0; background: #000; opacity: 1; }
#cutscene .title { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; opacity: 0; text-align: center; padding: 0 16px; }
#cutscene .title.over { background: radial-gradient(ellipse at center, rgba(0,0,0,0.55), rgba(0,0,0,0) 65%); }
#cutscene .title b { font: 700 clamp(44px, 11vw, 120px) Georgia, serif; letter-spacing: 0.06em; color: #ffe2f4; text-shadow: 0 0 18px #ff3cb4, 0 0 42px #ff3cb4; }
#cutscene .title span { font: italic clamp(18px, 3.6vw, 36px) Georgia, serif; color: #f3dc9a; }
#cutscene .title small { font-size: clamp(11px, 1.8vw, 16px); letter-spacing: 0.3em; text-transform: uppercase; color: #c8b38a; }
#cutscene .cap { position: absolute; left: 50%; bottom: calc(9vh + 14px); transform: translateX(-50%); width: min(880px, calc(100% - 32px)); box-sizing: border-box; text-align: center; color: #fff; font-size: clamp(15px, 2.3vw, 22px); line-height: 1.35; text-shadow: 0 2px 4px #000, 0 0 10px #000; opacity: 0; transition: opacity 0.2s; }
#cutscene .cap.on { opacity: 1; }
#cutscene .cap b { color: #f3dc9a; margin-right: 6px; }
#cutscene .skip { position: absolute; right: max(16px, env(safe-area-inset-right, 0px)); top: max(10px, calc(4.5vh - 18px)); pointer-events: auto; font: 600 15px Helvetica, Arial, sans-serif; color: #f3e6c4; background: rgba(16, 11, 8, 0.7); border: 1.5px solid #d8b25a; border-radius: 999px; padding: 8px 16px; cursor: pointer; }
#cutscene .skip span { font-size: 18px; margin-left: 2px; }
body.cutscene #hud > *:not(#cutscene) { visibility: hidden !important; }
body.cutscene #frame-note, body.cutscene #hint { visibility: hidden !important; }
`;
  document.head.appendChild(st);
}

export { CutsceneFlow } from './flow';
export { SCRIPT, CURB_LINE, buildTimeline } from './script';
