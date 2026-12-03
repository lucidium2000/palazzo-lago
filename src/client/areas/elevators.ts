import * as THREE from 'three';
import type { Interaction, Interactable } from '../interaction';
import type { Player } from '../player';
import type { Quality } from '../quality';
import type { Box, World } from '../world';
import type { Sound } from '../audio';
import { canvas } from '../textures';
import { HOLD_FOR_CREW_SECS, npcsRideTo } from '../crewlift';
import { liftAllowed, NO_KEY } from '../keycard';
import { Batch, type Mats } from './kit';
import {
  ARRIVE_OPEN_SECS,
  CALL_SECS,
  canRide,
  canSend,
  DEPTH,
  destSlot,
  DOOR_SECS,
  floorLabel,
  floorsBetween,
  HALF,
  HOLD_SECS,
  inDoorway,
  insideCab,
  LANDINGS,
  PANEL,
  PANEL_ROWS,
  panelDest,
  panelRowAt,
  panelRowH,
  panelRowY,
  readSnapshot,
  rideArrow,
  rideDirection,
  RideClock,
  type LandingId,
  type LiftSnapshot,
  type PanelRow,
} from './liftlogic';
import {
  addStop,
  bitsHall,
  defaultDir,
  dirTo,
  DWELL_SECS,
  hallAfterOpen,
  hallBits,
  hallButtons,
  headingFor,
  litRows,
  MAX_HOLD_SECS,
  nextStop,
  panelButtonAt,
  PLATE,
  PLATE_BTN,
  plateButtonAt,
  readDispatch,
  SHUT_DWELL_SECS,
  STOP_DWELL_SECS,
  type Dir,
  type DispatchSnapshot,
  type Hall,
} from './liftdispatch';

export type { LandingId } from './liftlogic';
export type { Dir } from './liftdispatch';

/**
 * Hotel elevators that actually work. Every car is built the same way, with
 * its doors on the west side and the cab extending east (+x), so a ride is
 * seamless: the doors close, the car hums and the floor counter ticks, and
 * while you're sealed in you're moved to the identical car at the other
 * landing, whose doors then open with a chime.
 *
 * Press the call button beside a car (click, tap, point and pull the trigger,
 * or push it with a fingertip in VR); its doors open. Step in and press a
 * floor on the panel.
 *
 * With friends (see net/liftsync.ts) the cars are shared: everyone sees the
 * same doors and indicators, the host decides which ride goes (so two
 * presses never conflict), and everyone standing in a cab when its doors
 * shut rides it, each keeping their spot in the cab. People outside stay put.
 */

/** The shut doors' obstacle (guests walking about): across the doorway, just past the door line (m). */
const DOOR_BOX = { dx: 0.05, w: 0.2, d: 1.36 };
/** Doors this shut (0..1 open) are in the way (the gap left is narrower than a body). */
export const doorsShut = (open: number) => open < 0.6;

/** A player this close to an open car's doors (m), outside it, is on their way in: it waits up to APPROACH_HOLD s. */
export const APPROACH_NEAR = 2.6;
export const APPROACH_HOLD = 7;
const DOOR_W = 0.78;
const DOOR_H = 2.4;
/** Landing side: how far in front of the door line the fixtures sit (clear of the walls, wainscot and rail). */
const FACE = 0.17;
/** Call plate: size, centre height, and how far along the wall from the car's centre (liftdispatch.ts). */
const PLATE_W = PLATE.w;
const PLATE_H = PLATE.h;
const PLATE_Y = PLATE.y;
const PLATE_Z = PLATE.z;

interface Car {
  landing: LandingId;
  index: number;
  x: number;
  z: number;
  open: number;
  want: number;
  holdUntil: number;
  arriveAt: number;
  slot: number;
  display: string;
  /** While on a ride: the arrow beside the floor number (▲ up, ▼ down), else ''. */
  arrow: string;
  /** The call plate's material (its up / down buttons lit while a call is waiting). */
  plateMat: THREE.MeshBasicMaterial | null;
  /** The lit call buttons beside it (a call waiting to be answered, each way). */
  hall: Hall;
  /** The floors asked for in it (lit on its panel), served in travel order (liftdispatch.ts). */
  stops: LandingId[];
  /** The way it's going next (null: standing with nowhere to go). */
  heading: Dir | null;
  /** When the doors may shut and it leaves for its next stop (0: nothing to go to). */
  departAt: number;
  /** When it first meant to leave (it waits for someone in the doorway, but not for ever). */
  departFirst: number;
  /** A guest's own departure (no host answered): this machine sends it. */
  own: boolean;
}

interface Ride {
  id: number;
  car: Car;
  to: Car;
  dest: LandingId;
  clock: RideClock;
  floors: number[];
  hum: { set(v: number, r?: number): void; stop(): void } | null;
  anchor: THREE.Object3D;
  /** When it was decided (the doors may wait a moment for your crew walking in). */
  started: number;
}

/** How a shared elevator talks to the room (net/liftsync.ts). */
export interface LiftNet {
  /** I decide rides (the room's host). */
  readonly host: boolean;
  /** Is there a host in the room to ask (heard from lately)? Without one, a guest decides its own rides. */
  hostAlive(): boolean;
  /**
   * Tell everyone something happened: a call (which way), the open button, a
   * floor asked for in a car, a ride starting (the host's, or a guest's own
   * when no host answered), or a guest taking (or done with) a lift.
   */
  send(k: 'call' | 'open' | 'stop' | 'ride' | 'npc', d: Record<string, unknown>): void;
  /** Guest: ask the host for a floor (`n`: a guest NPC's press, not yours: the car keeps its dwell). */
  request(d: { c: number; d: LandingId; n?: 1 }): void;
}

/** Someone besides you who can ride along (an NPC standing in the cab). */
export interface Passenger {
  pos: THREE.Vector3;
}

/** How long a guest waits for the host's word on a ride before deciding it itself (s). */
export const ASK_SECS = 2.5;
/** Rides a guest started on its own are numbered from here (a host counts up from 1). */
const GUEST_RIDES = 1e6;

export class Elevators {
  readonly cars: Car[] = [];
  private doors: THREE.InstancedMesh;
  private atlas: HTMLCanvasElement;
  private atlasTex: THREE.CanvasTexture;
  private rides: Ride[] = [];
  private nextRide = 1;
  private time = 0;
  private lastFx = new Map<Car, number>();
  /** Each car's shut doors as an obstacle for the people walking about (World: soft, so not for you: your side is kept in update). */
  private doorBoxes: Box[] = [];
  private group = new THREE.Group();
  private tmp = new THREE.Object3D();
  private shake = 0;
  private mine: Ride | null = null;
  /** A guest's ride request waiting for the host's word. */
  private pending: { car: Car; dest: LandingId; at: number; acked?: boolean } | null = null;
  /** The call plates' looks, one per set of buttons and lights (shared by every plate that shows it). */
  private plateTex = new Map<string, THREE.CanvasTexture>();
  /** The glow on the lit floor buttons in every cab (one instance per car and floor row; unlit ones are scaled to nothing). */
  private panelGlow: THREE.InstancedMesh | null = null;
  private glowDirty = true;
  /** The interactables (tests and tools can press them). */
  readonly plates: Interactable[] = [];
  readonly panels: Interactable[] = [];
  /** You rode somewhere: `from` and `to` are the two cars (their door lines). */
  onRide: ((dest: LandingId, info: { from: THREE.Vector3; to: THREE.Vector3 }) => void) | null = null;
  /** Shared with friends (null when playing alone). */
  net: LiftNet | null = null;
  /** Where your friends' feet are (so the doors don't close on them). */
  others: () => { x: number; z: number }[] = () => [];
  /** NPCs who could be standing in a cab (they ride along too, never up to your room: crewlift.ts). */
  passengers: () => Passenger[] = () => [];
  /** NPCs on their way in or out of a car (your crew): idle doors don't shut on them. */
  holders: () => { x: number; z: number }[] = () => [];
  /** Do you have a room key card (keycard.ts)? Every floor but the lobby and the casino / pool needs one (or a friend with one in the cab). */
  hasKey: () => boolean = () => true;
  /** Where friends holding a key card are (one in your cab swipes the whole car up). */
  keyFriends: () => { x: number; z: number }[] = () => [];
  /** Your crew walking into `car` as it's about to leave with you: its doors wait for them (a few seconds at most). */
  boarders: (car: { x: number; z: number }) => { x: number; z: number }[] = () => [];
  /**
   * Guests riding the lifts (npclifts.ts): who (uid), the car they called and
   * where they're going. The host decides who goes; everyone runs the same
   * riders, and a friend who walks in late gets them in the snapshot.
   */
  readonly npcRides = new Map<number, { slot: number; dest: LandingId }>();

  constructor(
    scene: THREE.Scene,
    _q: Quality,
    private m: Mats,
    private interaction: Interaction,
    private sound: Sound,
    private player: Player,
    private toast: (t: string) => void,
    landings: { id: LandingId; doorX: number; zs: number[] }[],
  ) {
    for (const l of landings)
      l.zs.forEach((z, i) =>
        this.cars.push({ landing: l.id, index: i, x: l.doorX, z, open: 0, want: 0, holdUntil: 0, arriveAt: 0, slot: this.cars.length, display: LANDINGS[l.id].short, arrow: '', plateMat: null, hall: { up: false, down: false }, stops: [], heading: null, departAt: 0, departFirst: 0, own: false }),
      );
    const [c] = canvas(256, 64 * this.cars.length);
    this.atlas = c;
    this.atlasTex = new THREE.CanvasTexture(c);
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    const doorMat = new THREE.MeshStandardMaterial({ color: 0xc9a25a, metalness: 1, roughness: 0.35, envMapIntensity: 1.3 });
    this.doors = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, DOOR_H, DOOR_W), doorMat, this.cars.length * 2);
    this.doors.raycast = () => {};
    this.doors.frustumCulled = false;
    this.group.add(this.doors);
    this.group.name = 'elevators';
    scene.add(this.group);
    this.build();
    this.drawAtlas();
    this.placeDoors();
    this.placeGlow();
  }

  // ---------------------------------------------------------------------------

  private build() {
    // One batch per landing (not one across the resort): each landing's cabs can then be culled
    // with its own area (the culler can't place a mesh spanning the casino, the suite and the Promenade).
    const batches = new Map<LandingId, { b: Batch; indicators: THREE.BufferGeometry[] }>();
    const m = this.m;
    const mirror = new THREE.MeshStandardMaterial({ color: 0x8a8070, metalness: 1, roughness: 0.08, envMapIntensity: 1.6 });
    const cabWall = new THREE.MeshStandardMaterial({ color: 0x5a2c18, roughness: 0.45, emissive: 0x2a120a, emissiveIntensity: 0.6 });
    const cabLight = m.glow(0xfff0d8, 1.4);
    // Indicator planes share the atlas: one merged mesh (per landing).
    const panelMat = new THREE.MeshBasicMaterial({ map: panelTexture(), toneMapped: false });
    for (const car of this.cars) {
      const { x, z } = car;
      let per = batches.get(car.landing);
      if (!per) batches.set(car.landing, (per = { b: new Batch(), indicators: [] }));
      const { b, indicators } = per;
      // Gilded portal on the landing side.
      b.box(m.gold, x - 0.06, 1.3, z - 0.83, 0.16, 2.6, 0.12);
      b.box(m.gold, x - 0.06, 1.3, z + 0.83, 0.16, 2.6, 0.12);
      b.box(m.gold, x - 0.06, 2.72, z, 0.18, 0.26, 1.9);
      // Cab: floor, ceiling with a glowing panel, walnut side walls, mirrored back, handrail.
      b.box(m.darkMarble, x + DEPTH / 2, 0.005, z, DEPTH, 0.01, HALF * 2);
      b.box(m.cream, x + DEPTH / 2, 2.62, z, DEPTH, 0.04, HALF * 2);
      b.box(cabLight, x + DEPTH / 2, 2.595, z, DEPTH - 0.5, 0.01, HALF * 2 - 0.5);
      b.box(cabWall, x + DEPTH / 2, 1.3, z - HALF - 0.03, DEPTH, 2.6, 0.06);
      b.box(cabWall, x + DEPTH / 2, 1.3, z + HALF + 0.03, DEPTH, 2.6, 0.06);
      b.box(mirror, x + DEPTH + 0.03, 1.3, z, 0.06, 2.6, HALF * 2);
      b.box(m.gold, x + DEPTH - 0.06, 0.95, z, 0.05, 0.05, HALF * 2 - 0.2);
      // Front wall inside the cab around the door opening (the header sits under the ceiling).
      b.box(cabWall, x + 0.05, 1.3, z - 0.88, 0.1, 2.6, 0.16);
      b.box(cabWall, x + 0.05, 1.3, z + 0.88, 0.1, 2.6, 0.16);
      b.box(cabWall, x + 0.05, 2.5, z, 0.1, 0.2, 1.7);
      // Floor indicators: above the doors on the landing (proud of the gilt header) and
      // inside the cab on the header over the doors (below the ceiling).
      for (const [px, py, ry] of [
        [x - FACE, 2.72, -Math.PI / 2],
        [x + 0.105, 2.5, Math.PI / 2],
      ] as const) {
        const g = new THREE.PlaneGeometry(0.42, 0.105);
        const uv = g.attributes.uv as THREE.BufferAttribute;
        for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k), 1 - (car.slot + 1 - uv.getY(k)) / this.cars.length);
        g.rotateY(ry);
        g.translate(px, py, z);
        indicators.push(g);
      }
      // Floor panel on the cab's right-hand wall (as you walk in), facing into the cab.
      // One small mesh per car, so a fingertip can poke it (pokes skip big objects).
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(PANEL.w, PANEL.h), panelMat);
      panel.position.set(x + 0.55, PANEL.y, z + HALF - 0.005);
      panel.rotation.y = Math.PI;
      panel.name = `lift-panel-${car.slot}`;
      this.group.add(panel);
      this.panels.push(
        this.interaction.register({
          object: panel,
          label: (e) => {
            const row = this.rowAt(e.hit);
            if (!row) return null;
            if (row === 'open') return 'Open the doors';
            const dest = panelDest(car.landing, row);
            return dest === car.landing ? `${LANDINGS[row].panel} (this floor)` : `Go to ${LANDINGS[dest].panel}`;
          },
          onSelect: (e) => {
            const row = this.rowAt(e.hit);
            if (!row) return;
            this.sound.play('click', e.hit.point, { volume: 0.5 });
            if (row === 'open') this.open(car);
            else this.go(car, panelDest(car.landing, row));
          },
        }),
      );
      // Call plate on the landing wall, right of the door, on a gilt mount standing proud of the
      // wall, the wainscot and its rail (it used to sink into them and was cut in half): an up and
      // a down button (just one at the lobby and at the top), each lit while its call is waiting.
      b.box(m.gold, x - FACE + 0.02, PLATE_Y, z + PLATE_Z, 0.04, PLATE_H + 0.03, PLATE_W + 0.03);
      const plateMat = new THREE.MeshBasicMaterial({ map: this.plateTexture(car.landing, car.hall), toneMapped: false });
      car.plateMat = plateMat;
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(PLATE_W, PLATE_H), plateMat);
      plate.position.set(x - FACE - 0.003, PLATE_Y, z + PLATE_Z);
      plate.rotation.y = -Math.PI / 2;
      plate.name = `lift-call-${car.slot}`;
      this.group.add(plate);
      const btns = hallButtons(car.landing);
      const dirAt = (hit: THREE.Intersection): Dir => plateButtonAt(car.landing, hit.uv ? (1 - hit.uv.y) * PLATE_H : 0);
      this.plates.push(
        this.interaction.register({
          object: plate,
          label: (e) => (btns.up && btns.down ? (dirAt(e.hit) === 'up' ? 'Call the elevator: going up' : 'Call the elevator: going down') : 'Call the elevator'),
          onSelect: (e) => {
            this.sound.play('click', e.hit.point, { volume: 0.5 });
            this.call(car, false, dirAt(e.hit));
          },
        }),
      );
    }
    // The lit floor buttons: a warm glow over each button on the panels (one instanced mesh for every cab).
    const glow = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(PANEL.button * 1.9, PANEL.button * 1.9),
      new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0xffd08a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      this.cars.length * GLOW_ROWS.length,
    );
    glow.name = 'lift-panel-lights';
    glow.raycast = () => {};
    glow.frustumCulled = false;
    this.panelGlow = glow;
    this.group.add(glow);
    const indMat = new THREE.MeshBasicMaterial({ map: this.atlasTex, toneMapped: false });
    for (const [landing, { b, indicators }] of batches) {
      b.build(this.group, `elevators-${landing}`);
      const indMesh = new THREE.Mesh(mergeList(indicators), indMat);
      indMesh.raycast = () => {};
      this.group.add(indMesh);
    }
  }

  private rowAt(hit: THREE.Intersection): PanelRow | null {
    if (!hit.uv) return null;
    return panelRowAt((1 - hit.uv.y) * PANEL.h);
  }

  /**
   * Walkable cabs (the doorway the only way in: the walls round them aren't
   * walkable). Their doors, shut, are solid for everyone walking about (a
   * soft box across the doorway: guests walk round soft boxes, you don't;
   * your side of shut doors is kept in update), and open, they're not.
   */
  registerWorld(world: World) {
    for (const c of this.cars) {
      world.addWalkable(c.x - 0.4, c.x + DEPTH - 0.1, c.z - 0.62, c.z + 0.62);
      world.addWalkable(c.x + 0.05, c.x + DEPTH - 0.1, c.z - HALF + 0.1, c.z + HALF - 0.1);
      world.addSurface('marble', c.x, c.x + DEPTH, c.z - HALF, c.z + HALF);
      const b = world.addBox(c.x + DOOR_BOX.dx, c.z, DOOR_BOX.w, DOOR_BOX.d, 0, 'lift doors');
      b.soft = true;
      this.doorBoxes[c.slot] = b;
    }
    this.placeDoorBoxes();
  }

  /** Shut doors block the doorway (for guests walking about); open ones don't. */
  private placeDoorBoxes() {
    for (const c of this.cars) {
      const b = this.doorBoxes[c.slot];
      if (!b) continue;
      const shut = doorsShut(c.open);
      b.x = shut ? c.x + DOOR_BOX.dx : 1e6;
      b.z = shut ? c.z : 1e6;
    }
  }

  /** Are the doors of `slot` an obstacle right now (tests)? */
  doorBlocks(slot: number): boolean {
    return (this.doorBoxes[slot]?.x ?? 1e6) < 1e5;
  }

  // --- What people do ---------------------------------------------------------

  /** The ride a car is part of (leaving or arriving), if any. */
  private rideOf(car: Car): Ride | null {
    return this.rides.find((r) => r.car === car || r.to === car) ?? null;
  }

  /** The ride a car is part of (leaving or arriving), if any (public: the riders ask). */
  busy(car: Car): boolean {
    return !!this.rideOf(car);
  }

  /**
   * Press a call button beside a car (you, a friend: `remote`, or a guest
   * waiting for it): `dir` is the button, up or down (the only one there is
   * at the lobby and at the top). It lights; the car comes and opens, and the
   * light goes out when it does (going that way, or nowhere yet).
   */
  call(car: Car, remote = false, dir?: Dir) {
    const btns = hallButtons(car.landing);
    let d = dir ?? defaultDir(car.landing);
    if (!btns[d]) d = d === 'up' ? 'down' : 'up';
    if (!remote) this.net?.send('call', { c: car.slot, u: d === 'up' ? 1 : 0 });
    // Already here with its doors open (or opening) going our way (or nowhere yet): they stay open.
    const here = car.want === 1 && !this.rideOf(car);
    const ourWay = !car.heading || car.heading === d || !car.stops.length;
    if (here && ourWay) {
      car.holdUntil = this.time + HOLD_SECS;
      if (car.departAt) car.departAt = Math.max(car.departAt, this.time + DWELL_SECS);
      // (Nothing to light: the doors are open for you.)
      this.setHall(car, { ...car.hall, [d]: false });
      return;
    }
    this.setHall(car, { ...car.hall, [d]: true });
    // A car on a ride, or about to leave the other way, comes back when it's done (one arriving opens anyway).
    if (this.rideOf(car) || here) return;
    if (car.arriveAt > this.time) return;
    // Still here with its doors closing: they open again.
    if (car.open > 0) return this.openCar(car);
    this.summon(car);
  }

  /** The car is on its way to its landing (a call): it shows up in CALL_SECS. */
  private summon(car: Car) {
    car.arriveAt = this.time + CALL_SECS;
    car.display = car.hall.up || !car.hall.down ? '▲' : '▼';
    this.drawAtlas();
  }

  /** The panel's open-doors button (you, or a friend). Does nothing once a ride is under way. */
  open(car: Car, remote = false) {
    if (this.rideOf(car)) return;
    if (!remote) this.net?.send('open', { c: car.slot });
    this.openCar(car);
    if (car.departAt) car.departAt = Math.max(car.departAt, this.time + DWELL_SECS);
  }

  private openCar(car: Car) {
    car.want = 1;
    car.holdUntil = this.time + HOLD_SECS;
    car.display = LANDINGS[car.landing].short;
    car.heading = headingFor(car.landing, car.heading, car.stops);
    car.arrow = car.heading ? (car.heading === 'up' ? '▲' : '▼') : '';
    // The call this way is answered (both, going nowhere yet).
    this.setHall(car, hallAfterOpen(car.hall, car.heading));
    this.drawAtlas();
  }

  /** Press a floor on the panel of `car` (`dest`: where that button goes from this car, see panelDest). */
  go(car: Car, dest: LandingId) {
    const ride = this.rideOf(car);
    // (A car arriving here is still on its way: nobody can be in it to press anything.)
    if (ride && ride.to === car) return;
    if (dest === car.landing) return this.open(car);
    if (!canSend(car.landing, dest)) return;
    if (!insideCab(car, this.player.feet())) {
      this.toast('Step into the elevator first');
      return;
    }
    // The key card is about your press: a guest who pressed their floor doesn't badge you in.
    if (!this.keyOk(car, dest)) return;
    const dir = rideDirection(car.landing, dest);
    this.toast(dir === 'none' ? `Going to ${LANDINGS[dest].label}` : `Going ${dir} to ${LANDINGS[dest].label}`);
    if (car.stops.includes(dest)) return;
    if (this.net && !this.net.host) {
      // Nobody to ask (the host dropped out, the room is between hosts): this one's mine to decide.
      if (!this.net.hostAlive()) return void this.hostStop(car.slot, dest, true, true);
      // The host decides (lit here at once; its word comes back as a 'stop').
      this.pending = { car, dest, at: this.time };
      this.lightStop(car, dest);
      this.pending.acked = false;
      this.net.request({ c: car.slot, d: dest });
      return;
    }
    // (Your own press: it goes as soon as the doors can shut, as it always did.)
    this.hostStop(car.slot, dest, false, true);
  }

  /** A guest's floor (npclifts.ts, on the host or playing alone): lit and served like anyone's. */
  npcStop(car: Car, dest: LandingId) {
    if (this.rideOf(car)?.to === car) return;
    this.hostStop(car.slot, dest);
  }

  /**
   * A guest's floor pressed on any machine (the front desk's guests, whom
   * every machine runs off the room clock): the host (or playing alone, or
   * no host to ask) lights it and sends the car as for npcStop; a guest asks
   * the host, the floor lit here at once (as a player's press is).
   */
  npcFloor(car: Car, dest: LandingId) {
    if (!this.net || this.net.host) return this.npcStop(car, dest);
    if (this.rideOf(car)?.to === car || !canSend(car.landing, dest) || car.stops.includes(dest)) return;
    if (!this.net.hostAlive()) return void this.hostStop(car.slot, dest, true);
    this.lightStop(car, dest);
    this.net.request({ c: car.slot, d: dest, n: 1 });
  }

  /** Floors past the lobby and the casino / pool need a room key card (yours, or a friend's in the cab): without one, a buzz and why. */
  keyOk(car: Car, dest: LandingId): boolean {
    if (liftAllowed(dest, { mine: this.hasKey(), friendInCab: this.keyFriends().some((p) => insideCab(car, p)) })) return true;
    this.toast(NO_KEY);
    this.sound.play('denied', new THREE.Vector3(car.x + 0.1, 1.3, car.z), { volume: 0.7 });
    return false;
  }

  /**
   * Host (or playing alone, or a guest whose host is gone: `own`): a floor
   * is asked for in `slot`. It lights, everyone hears, and the car leaves for
   * its next stop once the doors have stood open a moment, or (`now`: a
   * player's press) as soon as nobody's in the doorway. False when it isn't a
   * floor that car can go to, or (`now`) the car at the other end is busy
   * with a ride (it goes when that's done: the refusal tells a guest which).
   */
  hostStop(slot: number, dest: LandingId, own = false, now = false): boolean {
    const car = this.cars[slot];
    if (!car || !canSend(car.landing, dest)) return false;
    if (own) car.own = true;
    this.lightStop(car, dest);
    this.net?.send('stop', { c: slot, d: dest });
    if (!now) return true;
    // (Mid-ride, it carries on to this floor in turn; the host says which ride is in the way.)
    if (this.rideOf(car)) return false;
    car.departAt = Math.min(car.departAt || this.time, this.time);
    return this.tryDepart(car, this.people()) !== 'blocked';
  }

  /** A floor asked for in `car` (decided here, or the host's word): lit, and the car means to go. */
  lightStop(car: Car, dest: LandingId) {
    // The host heard (its 'stop'): the ride is its to send now (a refusal may still follow).
    if (this.pending?.car === car && this.pending.dest === dest) this.pending.acked = true;
    const next = addStop(car.stops, car.landing, dest);
    if (!next) return;
    car.stops = next;
    const ride = this.rideOf(car);
    if (!ride) {
      if (!car.heading) car.heading = headingFor(car.landing, null, car.stops);
      if (car.want === 1) car.arrow = car.heading ? (car.heading === 'up' ? '▲' : '▼') : '';
      if (!car.departAt) {
        // Shut in the car already: off it goes. Doors open: they stay a moment for whoever's following.
        car.departAt = this.time + (car.open < 0.05 && car.want === 0 ? SHUT_DWELL_SECS : DWELL_SECS);
        car.departFirst = car.departAt;
      }
      this.drawAtlas();
    }
    this.glowDirty = true;
  }

  /** A guest goes ahead on its own (no host answered): the floor is theirs to send. */
  private ownStop(car: Car, dest: LandingId) {
    if (!insideCab(car, this.player.feet())) return;
    this.hostStop(car.slot, dest, true, true);
  }

  /**
   * Guest: the host turned my floor down. `blocking`: the rides it says are
   * in the way. If none of them is going on here, the host is behind (its
   * game stalled: a headset asleep, a hidden tab) and I go ahead; otherwise
   * it really is busy.
   */
  refused(slot: number, blocking: readonly number[]) {
    const p = this.pending;
    if (!p || p.car.slot !== slot) return;
    this.pending = null;
    const here = new Set(this.rides.map((r) => r.id));
    if (blocking.length && blocking.every((id) => !here.has(id))) return this.ownStop(p.car, p.dest);
    // Really busy: the floor stays lit, and the car goes when the ride in the way is done.
  }

  /** Host: the rides in the way of `slot` going to `dest` (sent with a refusal). */
  blockers(slot: number, dest: LandingId): number[] {
    const car = this.cars[slot];
    if (!car || !canSend(car.landing, dest)) return [];
    const to = destSlot(this.cars, car, dest);
    return this.rides.filter((r) => [r.car.slot, r.to.slot].some((x) => x === slot || x === to)).map((r) => r.id);
  }

  /**
   * Host (or playing alone): start a ride if neither car is busy, and tell
   * everyone. Returns false when it can't go (first press wins).
   */
  hostRide(slot: number, dest: LandingId, own = false): boolean {
    const car = this.cars[slot];
    // (Only to a floor on the car's panel: a guest's request is checked here too.)
    if (!car || !canSend(car.landing, dest)) return false;
    const to = destSlot(this.cars, car, dest);
    if (!canRide(this.rides.map((r) => ({ id: r.id, car: r.car.slot, dest: r.to.slot })), slot, to)) return false;
    // (A guest's own ride gets an id no host would hand out soon.)
    const id = own ? GUEST_RIDES + Math.floor(Math.random() * 1e9) : this.nextRide++;
    this.startRide(id, slot, dest);
    this.net?.send('ride', { id, c: slot, d: dest });
    return true;
  }

  /** A ride begins (decided here, or by the host): the doors shut and everyone inside goes. */
  startRide(id: number, slot: number, dest: LandingId, travelled = 0) {
    const car = this.cars[slot];
    if (!car || dest === car.landing || this.rides.some((r) => r.id === id) || this.rideOf(car)) return;
    const to = this.cars[destSlot(this.cars, car, dest)];
    if (this.rideOf(to)) return;
    if (this.pending?.car === car) this.pending = null;
    // (A ride someone else sent: its floor is lit here too.)
    if (!car.stops.includes(dest)) car.stops = [...car.stops, dest];
    // Both cars shut: this one leaves, its twin is the car arriving at the other end.
    const arrow = rideArrow(car.landing, dest);
    for (const c of [car, to]) {
      c.want = 0;
      c.arriveAt = 0;
      c.arrow = arrow;
    }
    car.heading = dirTo(car.landing, dest);
    car.departAt = car.departFirst = 0;
    car.own = false;
    const anchor = new THREE.Object3D();
    anchor.position.set(car.x + DEPTH / 2, 1.4, car.z);
    this.group.add(anchor);
    const clock = new RideClock();
    clock.t = travelled;
    this.rides.push({ id, car, to, dest, clock, floors: floorsBetween(LANDINGS[car.landing].floor, LANDINGS[dest].floor), hum: null, anchor, started: this.time - travelled });
    this.glowDirty = true;
    this.drawAtlas();
  }

  /**
   * Does this machine send `car` off to its next stop? The host does (and
   * playing alone); a guest when there's no host to hear from, for a floor it
   * decided itself, or when the host has let a car it's standing in wait
   * well past its time (its game stalled).
   */
  private decides(car: Car): boolean {
    if (!this.net || this.net.host || car.own || !this.net.hostAlive()) return true;
    return this.time - car.departAt > ASK_SECS && insideCab(car, this.player.feet());
  }

  /** The players' recent positions (about half a second of them). */
  private trail: { t: number; at: { x: number; z: number }[] }[] = [];

  /** Everyone whose feet the doors watch for: you, friends, and whoever's walking in or out. */
  private people(): { x: number; z: number }[] {
    return [this.player.feet(), ...this.others(), ...this.holders()];
  }

  /** Cars with floors to go to whose doors have stood open long enough: off they go, in travel order. */
  private depart(people: readonly { x: number; z: number }[]) {
    for (const car of this.cars) if (car.departAt && this.time >= car.departAt && !this.rideOf(car) && car.stops.length) this.tryDepart(car, people);
  }

  /** Send `car` to its next stop if it can go: 'wait' (someone's in the doorway, or not ours to send), 'blocked' (the far car is busy), or 'gone'. */
  private tryDepart(car: Car, people: readonly { x: number; z: number }[]): 'gone' | 'wait' | 'blocked' {
    // Someone in the doorway, or walking in: the doors wait (a while, not for ever).
    // A player (you or a friend) just outside, heading for the open doors: they wait for you too, like
    // someone holding the door (a little while: APPROACH_HOLD of the MAX_HOLD_SECS).
    const players = [this.player.feet(), ...this.others()];
    const then = this.trail[0]?.at ?? [];
    const coming =
      car.open > 0.5 &&
      this.time - (car.departFirst || this.time) < APPROACH_HOLD &&
      players.some((p, i) => {
        if (insideCab(car, p)) return false;
        const d = Math.hypot(p.x - car.x, p.z - car.z);
        const was = then[i] ? Math.hypot(then[i].x - car.x, then[i].z - car.z) : d;
        return d < APPROACH_NEAR && was - d > 0.12;
      });
    const waiting = people.some((p) => inDoorway(car, p) && !insideCab(car, p)) || this.boarders(car).length > 0 || coming;
    if (!car.departFirst) car.departFirst = this.time;
    if (waiting && this.time - car.departFirst < MAX_HOLD_SECS) {
      car.departAt = this.time + 0.5;
      if (car.want === 0 && car.open < 1) car.want = 1;
      return 'wait';
    }
    if (!this.decides(car)) return 'wait';
    const next = nextStop(car.landing, car.heading, car.stops);
    if (!next) {
      car.stops = [];
      car.departAt = 0;
      this.glowDirty = true;
      return 'wait';
    }
    if (this.hostRide(car.slot, next, car.own || !!(this.net && !this.net.host))) return 'gone';
    // Its twin at the other end is busy: in a moment.
    car.departAt = this.time + 0.5;
    return 'blocked';
  }

  /** You're sealed in a moving car (no jumping out). */
  get riding() {
    return !!this.mine;
  }

  /** The car whose cab (or doorway) you're standing in, if any (your crew walks in after you). */
  carAt(p: { x: number; z: number }): Car | null {
    return this.cars.find((c) => insideCab(c, p) || inDoorway(c, p)) ?? null;
  }

  /** Is (x, z) inside any car (or in its doorway)? Teleports shouldn't land you there. */
  inCab(x: number, z: number) {
    return this.cars.some((c) => x > c.x - 0.45 && x < c.x + DEPTH && Math.abs(z - c.z) < HALF + 0.05);
  }

  // --- Sharing ----------------------------------------------------------------

  /** Everything a friend who just walked in needs to see the same cars. */
  snapshot(): LiftSnapshot & DispatchSnapshot {
    return {
      cars: this.cars.map((c) => [c.want, c.display, c.arriveAt > this.time ? Math.round((c.arriveAt - this.time) * 100) / 100 : 0]),
      rides: this.rides.map((r) => [r.id, r.car.slot, r.dest, Math.round(r.clock.t * 100) / 100]),
      // The lit buttons, the floors asked for in each car, and who's riding.
      hall: this.cars.map((c) => hallBits(c.hall)),
      stops: this.cars.map((c) => [...c.stops]),
      npcs: [...this.npcRides].map(([u, r]) => [u, r.slot, r.dest]),
    };
  }

  /** Guests riding (npclifts.ts): the host says who; everyone hears (and a late friend gets it in the snapshot). */
  assignNpc(u: number, slot: number, dest: LandingId, remote = false) {
    if (!this.cars[slot]) return;
    this.npcRides.set(u, { slot, dest });
    if (!remote) this.net?.send('npc', { n: u, c: slot, d: dest });
  }

  releaseNpc(u: number, remote = false) {
    if (!this.npcRides.delete(u)) return;
    if (!remote) this.net?.send('npc', { n: u, c: -1 });
  }

  /** Join the room's state (the host's snapshot). */
  applySnapshot(d: unknown) {
    const s = readSnapshot(d, this.cars.length);
    if (!s) return;
    s.cars.forEach(([want, display, left], i) => {
      const c = this.cars[i];
      c.want = want;
      c.open = want;
      // A car someone called that's still on its way comes here too.
      c.arriveAt = left > 0 ? this.time + left : 0;
      if (left > 0 && !c.hall.up && !c.hall.down) this.setHall(c, { ...c.hall, [defaultDir(c.landing)]: true });
      c.holdUntil = this.time + HOLD_SECS;
      if (display) c.display = display;
    });
    // The lit buttons and floors (from a build that sends them).
    const x = readDispatch(d, this.cars.length);
    if (x) {
      this.cars.forEach((c, i) => {
        this.setHall(c, bitsHall(x.hall[i]));
        c.stops = x.stops[i].filter((l) => canSend(c.landing, l));
        c.heading = headingFor(c.landing, null, c.stops);
        c.departAt = c.stops.length ? this.time + DWELL_SECS : 0;
        c.departFirst = c.departAt;
      });
      this.npcRides.clear();
      for (const [u, slot, dest] of x.npcs) this.npcRides.set(u, { slot, dest });
      this.glowDirty = true;
    }
    for (const [id, slot, dest, t] of s.rides) this.startRide(id, slot, dest, t);
    // Ride doors are shut already.
    for (const r of this.rides) r.car.open = r.to.open = 0;
    this.nextRide = Math.max(this.nextRide, ...s.rides.filter((r) => r[0] < GUEST_RIDES).map((r) => r[0] + 1));
    this.drawAtlas();
    this.placeDoors();
  }

  // ---------------------------------------------------------------------------

  update(dt: number) {
    this.time += dt;
    // Where the players were a moment ago (who's walking toward an open car: see tryDepart).
    if (this.time - (this.trail[this.trail.length - 1]?.t ?? -1) > 0.1) {
      this.trail.push({ t: this.time, at: [this.player.feet(), ...this.others()].map((q) => ({ x: q.x, z: q.z })) });
      while (this.trail.length > 2 && this.time - this.trail[1].t > 0.5) this.trail.shift();
    }
    const feet = this.player.feet();
    const people = [feet, ...this.others(), ...this.holders()];
    let doorsMoved = false;
    for (const car of this.cars) {
      if (car.arriveAt && this.time >= car.arriveAt) {
        car.arriveAt = 0;
        this.sound.play('ding', new THREE.Vector3(car.x, 2.5, car.z), { volume: 0.9 });
        this.openCar(car);
        // Stops still to make: the doors stand open a moment, then on it goes.
        if (car.stops.length && !car.departAt) car.departAt = car.departFirst = this.time + DOOR_SECS + STOP_DWELL_SECS;
      }
      const ride = this.rideOf(car);
      // A call still waiting (the car went the other way, or was busy): it comes back once it's free and shut.
      if (!ride && (car.hall.up || car.hall.down) && car.want === 0 && car.open === 0 && !car.arriveAt && !car.stops.length) this.summon(car);
      // Close after a while, unless someone (you or a friend) is standing in the doorway or inside.
      const occupied = people.some((p) => insideCab(car, p) || inDoorway(car, p));
      if (car.want === 1 && this.time > car.holdUntil && !occupied && !ride) car.want = 0;
      if (ride) car.want = 0;
      // Leaving with you, the doors wait for your crew still walking in (before the car moves, a few seconds at most).
      if (ride && ride.car === car && ride.clock.t === 0 && this.time - ride.started < HOLD_FOR_CREW_SECS && insideCab(car, feet) && this.boarders(car).length) car.want = 1;
      const before = car.open;
      car.open = THREE.MathUtils.clamp(car.open + Math.sign(car.want - car.open) * (dt / DOOR_SECS), 0, 1);
      if (before !== car.open) doorsMoved = true;
      if (before === 1 && car.open < 1) this.sound.play('door', new THREE.Vector3(car.x, 1.2, car.z), { volume: 0.25, rate: 1.4 });
      // Closed doors are solid: keep the player on the side they were on.
      const fx = feet.x - car.x;
      const prev = this.lastFx.get(car) ?? fx;
      if (car.open < 0.55 && Math.abs(feet.z - car.z) < 0.85 && Math.abs(fx) < 0.28 && !this.mine) {
        const side = prev >= 0 ? 0.3 : -0.3;
        this.player.rig.position.x += side - fx;
      }
      this.lastFx.set(car, fx);
    }
    if (doorsMoved) this.placeDoors();

    // No word from the host in time (it's gone, or its game stalled): go ahead on our own.
    if (this.pending?.acked && this.time - this.pending.at > 3 * ASK_SECS) this.pending = null;
    if (this.pending && !this.pending.acked && this.time - this.pending.at > ASK_SECS) {
      const p = this.pending;
      this.pending = null;
      p.car.stops = p.car.stops.filter((s) => s !== p.dest);
      this.ownStop(p.car, p.dest);
    }
    // Cars whose doors have stood open long enough leave for their next floor.
    this.depart(people);
    if (this.glowDirty) this.placeGlow();

    // Rides: doors shut, then the trip. Everyone sees the indicators count;
    // whoever is in the cab feels it and arrives.
    this.mine = null;
    let shake = 0;
    for (const r of [...this.rides]) {
      const sealed = r.car.open <= 0.001 && r.to.open <= 0.001;
      const inside = insideCab(r.car, this.player.feet());
      if (inside) this.mine = r;
      const arrived = r.clock.step(dt, sealed);
      if (r.clock.moving || arrived) {
        if (!r.hum) r.hum = this.sound.loop('liftHum', r.anchor);
        r.hum.set((inside ? 0.5 : 0.25) * Math.sin(Math.PI * r.clock.k), 1);
        if (inside) shake = 0.004 * Math.sin(Math.PI * r.clock.k);
        const label = floorLabel(r.clock.floor(r.floors));
        if (r.car.display !== label || r.to.display !== label) {
          r.car.display = r.to.display = label;
          this.drawAtlas();
        }
      }
      if (arrived) this.arrive(r);
    }
    this.shake = shake;
    if (this.shake > 0 && this.mine) {
      // (Keeping a VR crouch: the rig is lowered while you hold it.)
      this.player.rig.position.y = Math.sin(this.time * 47) * this.shake - (this.player.inXR ? this.player.crouch.drop : 0);
    }
    // (Otherwise the player sets the rig's height itself each frame: feet on the ground, in the pool, mid-jump.)
  }

  /** The car reaches the other landing: whoever's in it is now in the twin car there, which opens. */
  private arrive(r: Ride) {
    const { car, to } = r;
    const dx = to.x - car.x,
      dz = to.z - car.z;
    // NPCs standing in the cab come too (where they stood), but never up to your room.
    for (const p of npcsRideTo(r.dest) ? this.passengers() : []) {
      if (!insideCab(car, p.pos)) continue;
      p.pos.x += dx;
      p.pos.z += dz;
    }
    const wasIn = insideCab(car, this.player.feet());
    if (wasIn) {
      this.player.rig.position.x += dx;
      this.player.rig.position.z += dz;
      this.player.rig.position.y = this.player.inXR ? -this.player.crouch.drop : 0;
      this.player.current = null;
      this.lastFx.set(to, this.player.feet().x - to.x);
      this.mine = null;
      this.shake = 0;
    }
    // The car is at the other landing now: the one left behind shows where it went.
    to.display = LANDINGS[r.dest].short;
    car.display = LANDINGS[r.dest].short;
    to.arrow = car.arrow = '';
    // Its floors go with it; this one's served (its light goes out). It keeps on the way it was going.
    const heading = car.heading;
    to.stops = [...new Set([...to.stops, ...car.stops])].filter((l) => l !== r.dest && canSend(to.landing, l));
    to.heading = to.stops.length ? headingFor(to.landing, heading, to.stops) : null;
    car.stops = [];
    car.heading = null;
    car.departAt = car.departFirst = 0;
    to.departAt = to.departFirst = 0;
    this.glowDirty = true;
    to.open = 0;
    to.arriveAt = this.time + ARRIVE_OPEN_SECS;
    r.hum?.stop();
    r.anchor.removeFromParent();
    this.rides = this.rides.filter((x) => x !== r);
    this.drawAtlas();
    this.placeDoors();
    if (wasIn) this.onRide?.(r.dest, { from: new THREE.Vector3(car.x, 0, car.z), to: new THREE.Vector3(to.x, 0, to.z) });
  }

  /** Light (or put out) the call buttons beside a car. */
  private setHall(car: Car, hall: Hall) {
    car.hall = hall;
    if (!car.plateMat) return;
    const map = this.plateTexture(car.landing, hall);
    if (car.plateMat.map !== map) {
      car.plateMat.map = map;
      car.plateMat.needsUpdate = true;
    }
  }

  /** The call plate's look for a landing's buttons with these lit (drawn once, shared). */
  private plateTexture(l: LandingId, lit: Hall): THREE.CanvasTexture {
    const b = hallButtons(l);
    const key = `${+b.up}${+b.down}${+(b.up && lit.up)}${+(b.down && lit.down)}`;
    let t = this.plateTex.get(key);
    if (!t) this.plateTex.set(key, (t = plateTexture(b, { up: b.up && lit.up, down: b.down && lit.down })));
    return t;
  }

  /** The glow over every lit floor button (the floors asked for in each car). */
  private placeGlow() {
    this.glowDirty = false;
    const g = this.panelGlow;
    if (!g) return;
    const t = this.tmp;
    // (Nothing lit anywhere: not drawn at all.)
    g.visible = this.cars.some((c) => c.stops.length > 0);
    this.cars.forEach((c, i) => {
      const lit = litRows(c.stops);
      GLOW_ROWS.forEach((row, k) => {
        const at = panelButtonAt(c, row);
        t.position.set(at.x, at.y, at.z - 0.002);
        t.rotation.set(0, Math.PI, 0);
        t.scale.setScalar(lit.includes(row) ? 1 : 0);
        t.updateMatrix();
        g.setMatrixAt(i * GLOW_ROWS.length + k, t.matrix);
      });
    });
    t.rotation.set(0, 0, 0);
    t.scale.setScalar(1);
    g.instanceMatrix.needsUpdate = true;
  }

  private placeDoors() {
    const t = this.tmp;
    this.cars.forEach((c, i) => {
      const slide = c.open * (DOOR_W - 0.06);
      for (const s of [-1, 1]) {
        t.position.set(c.x + 0.02, DOOR_H / 2, c.z + s * (DOOR_W / 2 + slide));
        t.updateMatrix();
        this.doors.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), t.matrix);
      }
    });
    this.doors.instanceMatrix.needsUpdate = true;
    this.placeDoorBoxes();
  }

  private drawAtlas() {
    const g = this.atlas.getContext('2d')!;
    this.cars.forEach((c, i) => {
      const y = i * 64;
      g.fillStyle = '#0a0606';
      g.fillRect(0, y, 256, 64);
      g.strokeStyle = '#d4a94e';
      g.lineWidth = 3;
      g.strokeRect(2.5, y + 2.5, 251, 59);
      g.fillStyle = '#ff9a3a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (c.display === '▲' || c.display === '▼') {
        // Drawn, not a font glyph (not every font has it): an arrow centred in the window.
        const up = c.display === '▲';
        g.beginPath();
        g.moveTo(128, y + (up ? 14 : 50));
        g.lineTo(110, y + (up ? 48 : 16));
        g.lineTo(146, y + (up ? 48 : 16));
        g.closePath();
        g.fill();
      } else {
        g.font = 'bold 50px Georgia, serif';
        g.fillText(c.display, 128, y + 34);
        // Travelling: which way, a small arrow either side of the number (drawn, like the call arrow).
        if (c.arrow) {
          const up = c.arrow === '▲';
          for (const ax of [44, 212]) {
            g.beginPath();
            g.moveTo(ax, y + (up ? 16 : 48));
            g.lineTo(ax - 14, y + (up ? 44 : 20));
            g.lineTo(ax + 14, y + (up ? 44 : 20));
            g.closePath();
            g.fill();
          }
        }
      }
    });
    this.atlasTex.needsUpdate = true;
  }

  /** Where to stand to use an elevator at a landing (for the map). */
  viewpoint(landing: LandingId) {
    const c = this.cars.find((x) => x.landing === landing)!;
    return { x: c.x - 2.2, z: c.z + 1.4, yaw: Math.PI / 2 + 0.35 };
  }
}

function mergeList(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of norm) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3),
    nor = new Float32Array(n * 3),
    uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of norm) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    uv.set(g.attributes.uv.array as Float32Array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function panelTexture(): THREE.CanvasTexture {
  // About 1.2 px per mm: crisp at arm's length.
  const PX = 1200;
  const W = Math.round(PANEL.w * PX),
    H = Math.round(PANEL.h * PX);
  const [c, g] = canvas(W, H);
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, '#8a6a32');
  grd.addColorStop(0.5, '#d8b46a');
  grd.addColorStop(1, '#8a6a32');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#5a4018';
  g.lineWidth = 7;
  g.strokeRect(3.5, 3.5, W - 7, H - 7);
  g.fillStyle = '#1a0e06';
  g.font = 'italic 600 30px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('Palazzo Lago', W / 2, (PANEL.header * PX) / 2 + 2);
  const rowH = panelRowH() * PX;
  const R = (PANEL.button / 2) * PX;
  const bx = PANEL.buttonX * PX;
  const tx = bx + R + 14;
  const maxText = W - tx - 22;
  PANEL_ROWS.forEach((row, i) => {
    const y = panelRowY(i) * PX;
    // A hairline between rows (where a poke presses nothing).
    if (i) {
      g.strokeStyle = 'rgba(60,40,12,0.35)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(20, y - rowH / 2);
      g.lineTo(W - 20, y - rowH / 2);
      g.stroke();
    }
    g.beginPath();
    g.arc(bx, y, R, 0, Math.PI * 2);
    g.fillStyle = '#2a1a0a';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#fff0c8';
    g.stroke();
    g.fillStyle = '#ffe9b0';
    g.textAlign = 'center';
    if (row === 'open') {
      // ◀ ▶ (doors apart) drawn as two triangles pointing out (a font may not have the glyphs).
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(bx + s * 21, y);
        g.lineTo(bx + s * 5, y - 13);
        g.lineTo(bx + s * 5, y + 13);
        g.closePath();
        g.fill();
      }
    } else {
      const label = LANDINGS[row].short;
      g.font = `bold ${label.length > 1 ? 32 : 38}px Georgia, serif`;
      g.fillText(label, bx, y + 1);
    }
    // The name: as big as fits (about 3 cm letters).
    const name = row === 'open' ? 'Doors' : LANDINGS[row].panel;
    let size = 38;
    g.font = `600 ${size}px Georgia, serif`;
    while (size > 24 && g.measureText(name).width > maxText) g.font = `600 ${(size -= 1)}px Georgia, serif`;
    g.textAlign = 'left';
    g.fillStyle = '#1a0e06';
    g.fillText(name, tx, y + 1);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The panel rows with a floor button (each can light up). */
const GLOW_ROWS = PANEL_ROWS.filter((r): r is Exclude<PanelRow, 'open'> => r !== 'open');

/** The glow of a lit floor button: a warm ring round the button and light spilling out of it. */
function glowTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, g] = canvas(S, S);
  const m = S / 2;
  // (The button is about half the quad across: its rim at r ≈ 0.26 S.)
  const halo = g.createRadialGradient(m, m, S * 0.18, m, m, S * 0.5);
  halo.addColorStop(0, 'rgba(255,214,140,0.9)');
  halo.addColorStop(0.35, 'rgba(255,190,90,0.55)');
  halo.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  g.beginPath();
  g.arc(m, m, S * 0.245, 0, Math.PI * 2);
  g.lineWidth = S * 0.05;
  g.strokeStyle = 'rgba(255,245,215,1)';
  g.stroke();
  const face = g.createRadialGradient(m, m, 0, m, m, S * 0.23);
  face.addColorStop(0, 'rgba(255,236,190,0.75)');
  face.addColorStop(1, 'rgba(255,200,110,0.35)');
  g.fillStyle = face;
  g.beginPath();
  g.arc(m, m, S * 0.23, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The call plate: an up and a down button (or just the one there is), each lit (glowing amber) or not. */
function plateTexture(btns: Hall, lit: Hall): THREE.CanvasTexture {
  const W = 128,
    H = 176;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#c9a25a';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#7a5a22';
  g.lineWidth = 6;
  g.strokeRect(3, 3, W - 6, H - 6);
  const cx = W / 2;
  const both = btns.up && btns.down;
  const pxPerM = H / PLATE.h;
  const r = (PLATE_BTN.d / 2) * pxPerM;
  const list: [Dir, number][] = [];
  if (btns.up) list.push(['up', both ? H / 2 - PLATE_BTN.dy * pxPerM : H / 2]);
  if (btns.down) list.push(['down', both ? H / 2 + PLATE_BTN.dy * pxPerM : H / 2]);
  for (const [dir, cy] of list) {
    const on = lit[dir];
    if (on) {
      // Light spilling onto the brass round it.
      const glow = g.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 2.1);
      glow.addColorStop(0, 'rgba(255,200,90,1)');
      glow.addColorStop(0.5, 'rgba(255,170,50,0.55)');
      glow.addColorStop(1, 'rgba(255,160,40,0)');
      g.fillStyle = glow;
      g.fillRect(0, cy - r * 2.2, W, r * 4.4);
    }
    g.beginPath();
    g.arc(cx, cy, r + 5, 0, Math.PI * 2);
    g.fillStyle = on ? '#ffcf6a' : '#6a4c1c';
    g.fill();
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    if (on) {
      const face = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      face.addColorStop(0, '#ffffff');
      face.addColorStop(0.6, '#fff0c0');
      face.addColorStop(1, '#ffc050');
      g.fillStyle = face;
    } else g.fillStyle = '#b8ab92';
    g.fill();
    g.fillStyle = on ? '#e06800' : '#5e4a2c';
    const s = r * 0.5;
    g.beginPath();
    if (dir === 'up') {
      g.moveTo(cx, cy - s);
      g.lineTo(cx - s, cy + s * 0.7);
      g.lineTo(cx + s, cy + s * 0.7);
    } else {
      g.moveTo(cx, cy + s);
      g.lineTo(cx - s, cy - s * 0.7);
      g.lineTo(cx + s, cy - s * 0.7);
    }
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
