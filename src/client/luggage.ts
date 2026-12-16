import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bagParts, WHEEL_R } from './rollerbag';
import { BAG_HOME, BAG_R, bagAt, carryBag, deskHand, GRAB_R, gripAt, inSuite, pullBag, standBag, type BagState, type BagWorld, type P3 } from './bagsim';
import { STICK, type Grabbable, type Hand, type Hands } from './hands';
import type { Interaction } from './interaction';
import type { Player } from './player';
import type { World } from './world';

/**
 * The roller bag you arrive with (like the other guests checking in): your
 * own suitcase, at the curb with you from the start of every load.
 *
 * VR: it's in your right hand (the watch is on the left), by the top of its
 * telescoped handle, and rolls along behind you on its wheels as you go
 * (bagsim.ts: a trailer behind your hand, round walls and people, never
 * tugging at you). Once it's in your hand it sticks (hands.ts Grabbable.sticky):
 * a loosened grip, a flicker of the grip button, a pinch ending, a fast swing,
 * a lift ride, a turn or the other hand thumb-walking never drop it, and a hand
 * lost from tracking keeps it (after a second out of view it rolls along at your
 * side until the hand's back). Only letting go on purpose stands it up on its
 * wheels where it is: a tracked hand opened out flat (every finger) for a
 * moment, or a controller's grip let go of for a quarter second (a quick
 * squeeze-and-let-go picks it up for good, no need to hold the button; the
 * next one sets it down). Close your hand on its handle again (grip, a fist or
 * a pinch) to take it. Handed to you at the curb, your first squeeze is taking
 * hold of it, never setting it down.
 *
 * With the bag in your left hand, thumb-walking (thumbwalk.ts) is off (it
 * doesn't start while that hand holds something, and its open-hand run would
 * read as letting go); in your right hand (where it starts) the left hand walks
 * freely.
 *
 * On a screen it rolls along behind you on its own; I (or clicking it) sets
 * it down or takes it again (within a couple of metres).
 *
 * It's set down for you when you sit, lie down, get in the water or get in a
 * fight (on a screen it comes along again when you're up and near it). It
 * rides the lifts with you (in your hand, or standing in the car with you).
 * Left behind, it waits where it is: go up to your suite without it and you're
 * reminded where it is. Up in Suite 3201 (the goal: lastnight/story.ts 'room') it
 * stays, stood by the foot of the bed, for the rest of the night.
 *
 * Friends see it (net/bagsync.ts: `bg` in your state).
 */

export interface LuggageDeps {
  scene: THREE.Scene;
  world: World;
  player: Player;
  hands: Hands;
  interaction: Interaction;
  /** People standing about near (x, z): the bag rolls round them. */
  people(x: number, z: number): readonly { x: number; z: number }[];
  /** Which part of the resort a point is in (areas.where). */
  where(p: THREE.Vector3): string;
  toast(text: string): void;
  /** Taking your bag up to your room is still to do (the mission's open). */
  roomWanted(): boolean;
  /** It's done (the bag's been in the suite): it stays there. */
  roomDone(): boolean;
  /** You're in a fight. */
  fighting(): boolean;
  /** A little bump in the hand (VR) when you take hold or let go. */
  haptic?(hand: Hand, strength: number, ms: number): void;
  /** VR: a line in the info strip (how to set it down: once, when it's first put in your hand). */
  vrHint?(text: string): void;
  /** Its wheels on the floor (a soft roll, volume 0..1), and the click of its handle. */
  sound?(kind: 'set' | 'take', at: THREE.Vector3): void;
}

/** Its colour, and its tag's. */
const BODY_COLOR = 0x6a1a22;
const TAG_COLOR = 0xe8c26a;
/** A screen's reach: take it again from this close (m). */
const DESK_REACH = 2.3;
/** A quick squeeze and let go (s): picks it up for good rather than for as long as you hold the grip. */
const TAP_S = 0.35;
/** A tracked hand out of view this long (s): the bag rolls along at your side until it's back (still yours). */
const LOST_S = 1;
/** A jump this far in a frame (m): a lift ride, a jump somewhere else. */
const JUMP_M = 3;

let bagGeo: THREE.BufferGeometry | null = null;
/** The bag's shape (rollerbag.ts bagParts), shared by every bag drawn. */
export function bagGeometry(): THREE.BufferGeometry {
  if (bagGeo) return bagGeo;
  const parts = bagParts();
  bagGeo = mergeGeometries([
    ...parts.boxes.map(([x, y, z, w, h, d]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)),
    ...parts.wheels.map(([x, y, z]) => new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.03, 8).rotateZ(Math.PI / 2).translate(x, y, z)),
  ])!;
  return bagGeo;
}

/** A bag to draw: its body and a luggage tag (in a player's colour) on the handle. Origin where the wheels touch the floor. */
export function makeBagMesh(body = BODY_COLOR, tag = TAG_COLOR): THREE.Group {
  const g = new THREE.Group();
  g.name = 'roller-bag';
  const m = new THREE.Mesh(bagGeometry(), new THREE.MeshStandardMaterial({ color: body, roughness: 0.45, metalness: 0.2, envMapIntensity: 1.1 }));
  g.add(m);
  // The tag, hung off the handle's left rod.
  const t = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.07, 0.045), new THREE.MeshStandardMaterial({ color: tag, roughness: 0.5, emissive: tag, emissiveIntensity: 0.15 }));
  const parts = bagParts();
  t.position.set(-0.115, 0.72, parts.boxes[1][2]);
  g.add(t);
  g.rotation.order = 'YXZ';
  return g;
}

/** Places a bag mesh at a pose. */
export function placeBagMesh(g: THREE.Object3D, b: BagState) {
  g.position.set(b.x, b.y, b.z);
  g.rotation.set(b.tilt, b.yaw, 0, 'YXZ');
}

/** Where to say it is ("in the lobby"), by the part of the resort it's in. */
export function bagWhere(area: string, z: number): string {
  switch (area) {
    case 'entrance':
      return z > 0 ? 'out front by the curb' : 'in the lobby';
    case 'casino':
      return 'in the casino';
    case 'hotel':
      return 'down by the elevators';
    case 'pool':
      return 'out on the pool deck';
    case 'promenade':
      return 'up on the Promenade';
    case 'bowling':
      return 'at the bowling alley';
    default:
      return 'where you left it';
  }
}

export class Luggage {
  bag: BagState;
  /** What's pulling it: your hand (VR), 'desk' (it follows you on a screen, or in VR before a hand takes it), or nobody. */
  holder: Hand | 'desk' | null = 'desk';
  readonly mesh: THREE.Group;
  readonly grabbable: Grabbable;
  private handAt = new THREE.Vector3();
  private grabbedAt = 0;
  /** Picked up with a quick squeeze: stays in the hand until the next squeeze. */
  private sticky = false;
  private restick = false;
  /** Put in your hand for you (the curb): the first squeeze takes hold of it, it doesn't set it down. */
  private fresh = false;
  /** Set down for you (sitting, a fight): on a screen it comes along again once you're up. */
  private autoParked = false;
  private lastFeet: THREE.Vector3 | null = null;
  private lastRig: { x: number; z: number; yaw: number } | null = null;
  private lastHand: P3 | null = null;
  private placedAt = -1e9;
  private lastArea = '';
  private home: { from: BagState; t: number } | null = null;
  private time = 0;
  private hinted = false;
  private bw: BagWorld;
  private fwd = new THREE.Vector3();
  private camQ = new THREE.Quaternion();
  private gripV = new THREE.Vector3();

  constructor(private d: LuggageDeps) {
    const f = d.player.feet();
    const yaw = this.facing();
    // At the curb with you: stood just behind your right hand.
    const h = deskHand(f.x, f.z, yaw, f.y);
    this.bag = bagAt(h.x - Math.sin(yaw) * 0.45, h.z - Math.cos(yaw) * 0.45, yaw, d.world.groundAt(h.x, h.z), 'held');
    this.mesh = makeBagMesh();
    d.scene.add(this.mesh);
    this.bw = {
      floor: (x, z) => d.world.groundAt(x, z),
      free: (x, z, r) => d.world.isFree(x, z, r) && d.world.waterAt(x, z) === null,
      people: [],
    };
    const self = this;
    this.grabbable = {
      at: () => self.gripV.set(...xyz(gripAt(self.bag))),
      radius: GRAB_R,
      enabled: () => self.bag.mode !== 'home' && d.player.inXR && !(self.holder && self.holder !== 'desk'),
      sticky: true,
      regrip() {
        // Handed to you, then squeezed: that's taking hold of it (held by the grip now, or for good with a quick squeeze).
        if (!self.fresh) return;
        self.fresh = false;
        self.sticky = false;
        self.grabbedAt = self.time;
      },
      detach(hand) {
        // The controller or hand source went away: it follows you, and goes back into your right hand when one's there.
        if (self.holder !== hand) return;
        self.holder = 'desk';
        self.sticky = false;
        self.fresh = false;
      },
      grab(hand) {
        if (self.bag.mode === 'home') return null;
        self.holder = hand;
        self.bag = { ...self.bag, mode: 'held' };
        self.autoParked = false;
        self.grabbedAt = self.time;
        if (!self.restick) self.sticky = false;
        self.restick = false;
        self.fresh = false;
        d.hands.palmPos(hand, self.handAt);
        d.sound?.('take', self.mesh.position);
        return 'drag';
      },
      drag(_hand, pos) {
        self.handAt.copy(pos);
      },
      release(hand) {
        if (self.holder !== hand) return;
        // A controller's quick squeeze and let go: it stays in your hand (until the next one). (The let-go comes
        // STICK.gripOff s after the grip opened: hands.ts. A tracked hand only lets go by opening out: down it goes.)
        const side = hand.ctrl.userData.handedness === 'left' ? 'left' : 'right';
        if (!self.sticky && !d.hands.tracked(side) && self.time - self.grabbedAt < TAP_S + STICK.gripOff && self.bag.mode === 'held') {
          self.sticky = true;
          self.restick = true;
          // (Let go for a moment, so it may be taken: then straight back into the same hand.)
          self.holder = null;
          if (d.hands.grabWith(hand, self.grabbable)) {
            hand.ctrl.userData.given = true;
            return;
          }
          self.restick = false;
          self.holder = hand;
        }
        self.setDown();
      },
    };
    d.hands.register(this.grabbable);
    d.interaction.register({
      object: this.mesh,
      enabled: () => !d.player.inXR && this.bag.mode !== 'home',
      label: () => (this.holder === 'desk' ? 'I · Set your bag down' : 'I · Take your bag'),
      onSelect: () => this.toggle(),
    });
    if (typeof addEventListener === 'function')
      addEventListener('keydown', (e) => {
      if (e.code !== 'KeyI' || e.repeat || d.player.inXR) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      this.toggle();
    });
  }

  /** Being pulled along (by your hand or following you). */
  get held(): boolean {
    return this.bag.mode === 'held' && this.holder !== null;
  }

  /** Which way you face (person convention: atan2 of the view's flat forward). */
  private facing(): number {
    const cam = this.d.player.camera;
    this.fwd.set(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(this.camQ));
    return Math.atan2(this.fwd.x, this.fwd.z);
  }

  /** On a screen: set it down, or take it again if it's near. */
  toggle(): boolean {
    if (this.bag.mode === 'home') return false;
    if (this.held) {
      this.setDown();
      return true;
    }
    const f = this.d.player.feet();
    if (Math.hypot(f.x - this.bag.x, f.z - this.bag.z) > DESK_REACH) {
      this.d.toast(`Your bag's ${bagWhere(this.d.where(this.mesh.position), this.bag.z)}: walk up to it to take it`);
      return false;
    }
    this.takeDesk();
    return true;
  }

  private takeDesk() {
    this.holder = 'desk';
    this.autoParked = false;
    this.bag = { ...this.bag, mode: 'held' };
    this.d.sound?.('take', this.mesh.position);
  }

  /** Let go of: it stands up where it is (a hand holding it is emptied, without the grab's own release). */
  setDown(auto = false) {
    const h = this.holder;
    this.holder = null;
    this.sticky = false;
    this.fresh = false;
    if (h && h !== 'desk' && h.held === this.grabbable) {
      this.d.hands.empty(h);
      this.d.haptic?.(h, 0.3, 30);
    }
    if (this.bag.mode === 'held') this.bag = { ...this.bag, mode: 'parked' };
    this.autoParked = auto;
    this.d.sound?.('set', this.mesh.position);
  }

  /** Into your right hand (VR): the hand the watch isn't on. False if it's busy or not there. */
  private intoHand(): boolean {
    const hands = this.d.hands;
    const h = hands.handFor('right');
    if (!h || h.held || h.ctrl.userData.connected === false) return false;
    // (Only once the hand's really there, by you: not at the origin before it's tracked.)
    const f = this.d.player.feet();
    if (!hands.palmPos(h, this.handAt) || Math.hypot(this.handAt.x - f.x, this.handAt.z - f.z) > 1.2) return false;
    if (!hands.grabWith(h, this.grabbable)) return false;
    // (Held as if handed over: opening a tracked hand doesn't drop it until you've closed it on the handle.)
    h.ctrl.userData.given = true;
    this.sticky = true;
    this.fresh = true;
    // Taken from following you (as you put the headset on): straight behind the hand, the way you face.
    this.placedAt = this.time;
    const yaw = this.facing();
    const fl = this.d.world.groundAt(this.handAt.x, this.handAt.z);
    const hand = { x: this.handAt.x, y: this.handAt.y - this.d.player.floorY + fl, z: this.handAt.z };
    this.bag = pullBag(bagAt(hand.x - Math.sin(yaw) * 0.6, hand.z - Math.cos(yaw) * 0.6, yaw, fl, 'held'), hand, this.bw);
    if (!this.hinted) {
      this.hinted = true;
      this.d.vrHint?.(hands.tracked('right') ? 'Your bag is in your right hand and stays there: to stand it up, open your hand out flat for a moment. Close your hand on the handle to take it again.' : 'Your bag is in your right hand and stays there: to stand it up, squeeze the grip and let go twice. Grip its handle to take it again.');
    }
    return true;
  }

  /** Where your bag is in the resort for the missions ('suite' once it's in your room); null while nowhere. */
  zone(): string | null {
    if (inSuite(this.bag.x, this.bag.z)) return 'suite';
    const w = this.d.where(this.mesh.position);
    // (Up on floor 32 but not in the room yet: the lift's car.)
    return w === 'suite' ? 'suite lift' : w;
  }

  /** Where it stands (the lobby's guests and the crowd keep clear of it). */
  spot(): { x: number; z: number; r: number } {
    return { x: this.bag.x, z: this.bag.z, r: BAG_R };
  }

  update(dt: number) {
    this.time += dt;
    const p = this.d.player;
    const feet = p.feet();
    // A lift ride (or a jump somewhere): it comes too, in your hand or standing in the car with you.
    let jumped = false;
    if (this.lastFeet) {
      const dx = feet.x - this.lastFeet.x,
        dz = feet.z - this.lastFeet.z;
      if (Math.hypot(dx, dz) > JUMP_M && this.bag.mode !== 'home') {
        const near = Math.hypot(this.bag.x - this.lastFeet.x, this.bag.z - this.lastFeet.z) < 1.6;
        if (this.held || near) this.bag = carryBag(this.bag, dx, dz);
        jumped = true;
        this.lastHand = null;
      }
    }
    (this.lastFeet ??= new THREE.Vector3()).copy(feet);
    // VR: the rig turned under you in one go (a snap turn, put back facing the way you arrived): the bag in your
    // hand turns with you, about the same point, rather than being dragged round.
    const rig = p.rig;
    const ryaw = new THREE.Euler().setFromQuaternion(rig.getWorldQuaternion(this.camQ), 'YXZ').y;
    if (this.lastRig && p.inXR && this.held && !jumped) {
      const dy = Math.atan2(Math.sin(ryaw - this.lastRig.yaw), Math.cos(ryaw - this.lastRig.yaw));
      if (Math.abs(dy) > 0.15) {
        const c = Math.cos(dy),
          sn = Math.sin(dy);
        const rx = this.bag.x - this.lastRig.x,
          rz = this.bag.z - this.lastRig.z;
        this.bag = { ...this.bag, x: rig.position.x + rx * c + rz * sn, z: rig.position.z - rx * sn + rz * c, yaw: this.bag.yaw + dy };
        this.lastHand = null;
      }
    }
    this.lastRig = { x: rig.position.x, z: rig.position.z, yaw: ryaw };

    if (this.bag.mode !== 'home') {
      // VR: a hand takes it from following you (or the right hand, as you arrive).
      if (p.inXR && this.holder === 'desk') this.intoHand();
      // Off the headset: it follows you again.
      if (!p.inXR && this.holder && this.holder !== 'desk') {
        const h = this.holder;
        if (h.held === this.grabbable) this.d.hands.empty(h);
        this.holder = 'desk';
      }
      // Sitting, lying down, in the water, in a fight: set down for you.
      const busy = !!p.seated || !!p.stool || !!p.lying || p.swimming || p.water !== null || this.d.fighting();
      if (busy && this.held) this.setDown(true);
      else if (!busy && this.autoParked && !this.held && !p.inXR && Math.hypot(feet.x - this.bag.x, feet.z - this.bag.z) < DESK_REACH) this.takeDesk();
    }

    if (this.bag.mode === 'held' && this.holder) {
      let hand: P3;
      // (Following you; your hand somewhere odd; or your hand out of view a while: at your side, still yours.)
      const lost = this.holder !== 'desk' && (this.d.hands.lostFor?.(this.holder) ?? 0) > LOST_S;
      if (this.holder === 'desk' || lost || Math.hypot(this.handAt.x - feet.x, this.handAt.z - feet.z) > 2.5) hand = deskHand(feet.x, feet.z, this.facing(), feet.y);
      else {
        // (Your hand's height over your own floor, put on the floor under the bag.)
        hand = { x: this.handAt.x, y: this.handAt.y - p.floorY + feet.y, z: this.handAt.z };
      }
      (this.bw.people as { x: number; z: number }[]).length = 0;
      (this.bw.people as { x: number; z: number }[]).push(...this.d.people(this.bag.x, this.bag.z));
      // (How far the hand went this step: walking on, the bag comes round behind you. A jump isn't a step.)
      // (Just put in your hand as the headset went on, while your hands find their place: kept behind you.)
      if (this.holder !== 'desk' && this.time - this.placedAt < 2) {
        const fy = this.facing();
        if ((this.bag.x - hand.x) * Math.sin(fy) + (this.bag.z - hand.z) * Math.cos(fy) > -0.1) this.bag = { ...this.bag, x: hand.x - Math.sin(fy) * 0.6, z: hand.z - Math.cos(fy) * 0.6 };
      }
      const moved = this.lastHand ? Math.hypot(hand.x - this.lastHand.x, hand.z - this.lastHand.z) : 0;
      this.bag = pullBag(this.bag, hand, this.bw, { yaw: this.facing(), moved: moved < 0.5 ? moved : 0 });
      this.lastHand = hand;
    } else if (this.home) {
      // Up in your room: it rolls over to the foot of the bed and stays.
      this.home.t = Math.min(1, this.home.t + dt / 1.4);
      const k = this.home.t * this.home.t * (3 - 2 * this.home.t);
      const a = this.home.from;
      const dy = Math.atan2(Math.sin(BAG_HOME.yaw - a.yaw), Math.cos(BAG_HOME.yaw - a.yaw));
      this.bag = { x: a.x + (BAG_HOME.x - a.x) * k, z: a.z + (BAG_HOME.z - a.z) * k, y: this.d.world.groundAt(BAG_HOME.x, BAG_HOME.z), yaw: a.yaw + dy * k, tilt: a.tilt * (1 - k), mode: 'home' };
      if (this.home.t >= 1) this.home = null;
    } else this.bag = standBag(this.bag, this.bw, dt);

    // Your room's done with it: let go, and it goes to stand by the bed.
    if (this.bag.mode !== 'home' && this.d.roomDone() && inSuite(this.bag.x, this.bag.z)) {
      if (this.held) this.setDown();
      this.home = { from: { ...this.bag }, t: 0 };
      this.bag = { ...this.bag, mode: 'home' };
    }

    // Up to your room without it: where it is.
    const area = this.d.where(feet);
    if (area === 'suite' && this.lastArea && this.lastArea !== 'suite' && this.d.roomWanted() && !this.held && !inSuite(this.bag.x, this.bag.z)) {
      this.d.toast(`Your bag is still ${bagWhere(this.d.where(this.mesh.position), this.bag.z)}. Bring it up to finish the mission.`);
    }
    this.lastArea = area;
    placeBagMesh(this.mesh, this.bag);
  }
}

function xyz(p: P3): [number, number, number] {
  return [p.x, p.y, p.z];
}
