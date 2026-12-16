import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BAG_HOME, bagAt, deskHand, GRIP_R, gripAt, gripDistance, inSuite, MAX_LIFT, packBag, pullBag, standBag, unpackBag, type BagState, type BagWorld, type P3 } from '../src/client/bagsim';
import { Luggage, type LuggageDeps } from '../src/client/luggage';
import { nearestFreeHand, type Grabbable, type Hand, type Hands } from '../src/client/hands';
import type { Player } from '../src/client/player';
import type { World } from '../src/client/world';
import type { Interaction } from '../src/client/interaction';
import { BagSync, type BagSession } from '../src/client/net/bagsync';
import { Person } from '../src/client/people';
import type { Friend } from '../src/client/net/session';

/**
 * The roller bag you arrive with (luggage.ts, bagsim.ts): it trails behind
 * your hand on its wheels with its grip in your hand, rolls round walls and
 * people without ever tugging at you, stands up where you let go, rides the
 * lifts with you, and counts for your room only once it's in Suite 3201.
 */

const open: BagWorld = { floor: () => 0, free: () => true };

/** Walks a hand along a path (one step per 1/60 s at `speed`), pulling the bag. */
function walk(b: BagState, from: P3, to: P3, w: BagWorld = open, speed = 1.4): { b: BagState; hand: P3; yaws: number[] } {
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / (speed / 60)));
  const yaws: number[] = [];
  let hand = from;
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    hand = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k };
    b = pullBag(b, hand, w);
    yaws.push(b.yaw);
  }
  return { b, hand, yaws };
}

describe('pulled along (bagsim.ts)', () => {
  it('trails behind the hand on its wheels, tipped toward you, its grip in the hand', () => {
    let b = bagAt(0, -0.6, 0, 0, 'held');
    const r = walk(b, { x: 0, y: 0.85, z: 0 }, { x: 0, y: 0.85, z: 6 });
    b = r.b;
    // Behind (the hand went +z), on the floor, its handle side to you.
    expect(b.z).toBeLessThan(r.hand.z - 0.3);
    expect(Math.abs(b.x)).toBeLessThan(1e-6);
    expect(b.y).toBe(0);
    expect(b.tilt).toBeGreaterThan(0.3);
    expect(b.tilt).toBeLessThan(1.2);
    expect(Math.cos(b.yaw)).toBeCloseTo(1, 6);
    // The grip exactly where the hand is.
    expect(gripDistance(b, r.hand)).toBeLessThan(1e-6);
    // The wheels at the handle's reach from the hand.
    expect(Math.hypot(b.x - r.hand.x, b.z - r.hand.z)).toBeCloseTo(Math.sqrt(GRIP_R ** 2 - 0.85 ** 2), 5);
  });

  it('turns smoothly behind you: round a corner it swings round over several steps, never in one jump', () => {
    let b = walk(bagAt(0, -0.6, 0, 0, 'held'), { x: 0, y: 0.85, z: 0 }, { x: 0, y: 0.85, z: 3 }).b;
    const r = walk(b, { x: 0, y: 0.85, z: 3 }, { x: 3, y: 0.85, z: 3 });
    b = r.b;
    let prev = 0,
      maxStep = 0;
    for (const y of r.yaws) {
      maxStep = Math.max(maxStep, Math.abs(Math.atan2(Math.sin(y - prev), Math.cos(y - prev))));
      prev = y;
    }
    expect(maxStep).toBeLessThan(0.08);
    // Lagging the turn: some steps after the corner it's still coming round (a trailer, not a rigid stick).
    expect(Math.abs(r.yaws[10] - Math.PI / 2)).toBeGreaterThan(0.2);
    // ...and it ends up behind along the new way.
    expect(Math.sin(b.yaw)).toBeCloseTo(1, 2);
    expect(gripDistance(b, r.hand)).toBeLessThan(1e-6);
  });

  it('walking on, a bag pushed out ahead or to the side comes round behind you (and stays there)', () => {
    // Facing -z; the bag ahead of the hand, then out to the side.
    for (const start of [bagAt(0, -0.6, 0, 0, 'held'), bagAt(0.65, 0, 0, 0, 'held')]) {
      let b = start;
      let hand = { x: 0, y: 0.85, z: 0 };
      for (let i = 0; i < 300; i++) {
        const next = { x: 0, y: 0.85, z: hand.z - 1.3 / 60 };
        b = pullBag(b, next, open, { yaw: Math.PI, moved: Math.hypot(next.x - hand.x, next.z - hand.z) });
        hand = next;
      }
      expect(b.z - hand.z).toBeGreaterThan(0.6);
      expect(Math.abs(b.x)).toBeLessThan(0.05);
      expect(gripDistance(b, hand)).toBeLessThan(1e-6);
    }
  });

  it('the hand lower: it tips further; higher than the handle: it lifts off the floor (a step)', () => {
    const lo = pullBag(bagAt(0, -0.5, 0, 0, 'held'), { x: 0, y: 0.7, z: 0 }, open);
    const mid = pullBag(bagAt(0, -0.5, 0, 0, 'held'), { x: 0, y: 0.95, z: 0 }, open);
    expect(lo.tilt).toBeGreaterThan(mid.tilt);
    const up = pullBag(bagAt(0, -0.5, 0, 0, 'held'), { x: 0, y: GRIP_R + 0.2, z: 0 }, open);
    expect(up.y).toBeGreaterThan(0.15);
    expect(up.y).toBeLessThanOrEqual(MAX_LIFT);
    expect(gripDistance(up, { x: 0, y: GRIP_R + 0.2, z: 0 })).toBeLessThan(1e-6);
  });

  it('rolls round a wall and round people, and never tugs: the hand is never moved, the grip stays in it', () => {
    // A wall: nothing free at x > 0.3.
    const wall: BagWorld = { floor: () => 0, free: (x, _z, r) => x + r < 0.3, people: [{ x: -0.6, z: -0.2 }] };
    let b = bagAt(0, -0.6, 0, 0, 'held');
    for (let i = 0; i < 200; i++) {
      const a = (i / 200) * Math.PI;
      const hand = { x: 0.1 * Math.cos(a), y: 0.85, z: 0.1 * Math.sin(a) };
      b = pullBag(b, hand, wall);
      expect(b.x + 0.2).toBeLessThanOrEqual(0.3 + 1e-9);
      expect(Math.hypot(b.x + 0.6, b.z + 0.2)).toBeGreaterThan(0.4);
      expect(gripDistance(b, hand)).toBeLessThan(1e-6);
    }
    // Boxed in everywhere: it goes where the handle puts it (nothing stuck, no pulling at you).
    const boxed: BagWorld = { floor: () => 0, free: () => false };
    const hand = { x: 5, y: 0.85, z: 5 };
    const s = pullBag(bagAt(4, 4, 0, 0, 'held'), hand, boxed);
    expect(gripDistance(s, hand)).toBeLessThan(1e-6);
  });

  it('let go: it stands back up on its wheels where it is', () => {
    let b = walk(bagAt(0, -0.6, 0, 0, 'held'), { x: 0, y: 0.85, z: 0 }, { x: 0, y: 0.85, z: 2 }).b;
    const at = { x: b.x, z: b.z };
    for (let i = 0; i < 60; i++) b = standBag(b, open, 1 / 60);
    expect(b.mode).toBe('parked');
    expect(b.tilt).toBeLessThan(0.01);
    expect(b.x).toBe(at.x);
    expect(b.z).toBe(at.z);
  });

  it('on a screen, the hand on its handle is a little behind you and to your right, at your hip', () => {
    for (const yaw of [0, 1, -2.5]) {
      const h = deskHand(0, 0, yaw, 0);
      const fx = Math.sin(yaw),
        fz = Math.cos(yaw);
      expect(h.x * fx + h.z * fz).toBeLessThan(0);
      expect(h.x * -fz + h.z * fx).toBeGreaterThan(0.15);
      expect(h.y).toBeGreaterThan(0.7);
    }
  });

  it('goes over the wire in a few numbers, and nonsense is refused', () => {
    const b: BagState = { x: 301.23, z: -4.56, y: 0, yaw: 1.2, tilt: 0.6, mode: 'held' };
    const w = packBag(b);
    expect(w.length).toBe(6);
    const u = unpackBag(JSON.parse(JSON.stringify(w)))!;
    expect(u.x).toBeCloseTo(b.x, 2);
    expect(u.tilt).toBeCloseTo(0.6, 2);
    expect(u.mode).toBe('held');
    expect(unpackBag(null)).toBeNull();
    expect(unpackBag([1, 2, 3])).toBeNull();
    expect(unpackBag([1, 2, 3, 4, 5, 9])).toBeNull();
    expect(unpackBag([1, 2, 'x', 4, 5, 0])).toBeNull();
  });
});

// --- Your bag in the game (luggage.ts), with stand-ins for the player, the hands and the world --------

interface FakeHand extends Hand {
  pos: THREE.Vector3;
}

function rig(o: { xr?: boolean; at?: THREE.Vector3; roomDone?: () => boolean; roomWanted?: () => boolean } = {}) {
  const feet = (o.at ?? new THREE.Vector3(300, 0, 6)).clone();
  const camera = new THREE.PerspectiveCamera();
  let yaw = Math.PI; // facing -z (into the hotel from the curb)
  const aim = () => camera.quaternion.setFromEuler(new THREE.Euler(0, yaw + Math.PI, 0));
  aim();
  const player = {
    inXR: !!o.xr,
    seated: null as unknown,
    stool: null as unknown,
    lying: null as unknown,
    swimming: false,
    water: null as number | null,
    feetY: 0,
    floorY: 0,
    camera,
    rig: new THREE.Group(),
    feet: () => feet.clone(),
  };
  const mk = (i: number, side: 'left' | 'right'): FakeHand => ({ index: i, grip: new THREE.Group(), ctrl: Object.assign(new THREE.Group(), { userData: { handedness: side } }), held: null, carried: null, pos: new THREE.Vector3() });
  const left = mk(0, 'left'),
    right = mk(1, 'right');
  const items: Grabbable[] = [];
  const lost = new Map<FakeHand, number>();
  const hands = {
    /** Seconds this hand's been out of tracking's view (hands.ts lostFor). */
    lostFor: (h: FakeHand) => lost.get(h) ?? 0,
    lose(h: FakeHand, s: number) {
      if (s > 0) lost.set(h, s);
      else lost.delete(h);
    },
    /** The grip squeezed (squeezestart): on something sticky already in the hand, regrip. */
    squeeze(h: FakeHand) {
      if (h.held?.sticky) h.held.regrip?.(h);
    },
    /** The hand source went away (disconnected). */
    disconnect(h: FakeHand) {
      const g = h.held;
      h.held = null;
      g?.detach?.(h);
    },
    hands: [left, right],
    register: (g: Grabbable) => (items.push(g), g),
    handFor: (s: 'left' | 'right') => (s === 'left' ? left : right),
    palmPos: (h: FakeHand, out: THREE.Vector3) => (out.copy(h.pos), true),
    tracked: () => false,
    grabWith(h: FakeHand, g: Grabbable) {
      if (h.held || (g.enabled && !g.enabled())) return false;
      const r = g.grab(h);
      if (!r) return false;
      h.held = g;
      return true;
    },
    empty(h: FakeHand) {
      h.held = null;
    },
    /** The grip let go of (squeezeend). */
    release(h: FakeHand) {
      const g = h.held;
      if (!g) return;
      h.held = null;
      g.release?.(h, h.pos.clone(), null);
    },
    update() {
      for (const h of [left, right]) if (h.held?.drag && !lost.has(h)) h.held.drag(h, h.pos.clone());
    },
  };
  const world = { groundAt: () => 0, isFree: () => true, waterAt: () => null } as unknown as World;
  const toasts: string[] = [];
  const hints: string[] = [];
  const where = (p: THREE.Vector3) => (p.x > 583 ? 'suite' : p.x > 250 && p.x < 350 ? 'entrance' : 'casino');
  const deps: LuggageDeps = {
    scene: new THREE.Scene(),
    world,
    player: player as unknown as Player,
    hands: hands as unknown as Hands,
    interaction: { register: (x: unknown) => x } as unknown as Interaction,
    people: () => [],
    where,
    toast: (t) => toasts.push(t),
    roomWanted: o.roomWanted ?? (() => true),
    roomDone: o.roomDone ?? (() => false),
    fighting: () => false,
    vrHint: (t) => hints.push(t),
  };
  const bag = new Luggage(deps);
  const step = (s: number, move?: { vx?: number; vz?: number }) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      feet.x += (move?.vx ?? 0) / 60;
      feet.z += (move?.vz ?? 0) / 60;
      // A VR right hand hangs at your side, a bit behind.
      right.pos.set(feet.x + 0.22, 0.85, feet.z + 0.1);
      left.pos.set(feet.x - 0.22, 0.85, feet.z + 0.1);
      hands.update();
      bag.update(1 / 60);
    }
  };
  return { bag, player, feet, hands, left, right, toasts, hints, step, face: (y: number) => ((yaw = y), aim()) };
}

describe('your bag (luggage.ts)', () => {
  it('on a screen: it rolls along behind you from the curb; I sets it down, it waits, and it comes again when you are near', () => {
    const e = rig();
    expect(e.bag.held).toBe(true);
    e.step(3, { vz: -1.2 });
    // Behind you (you walked -z), on its wheels, tipped.
    expect(e.bag.bag.z).toBeGreaterThan(e.feet.z + 0.2);
    expect(e.bag.bag.tilt).toBeGreaterThan(0.3);
    expect(e.bag.toggle()).toBe(true);
    expect(e.bag.held).toBe(false);
    const left = { x: e.bag.bag.x, z: e.bag.bag.z };
    e.step(1);
    expect(e.bag.bag.tilt).toBeLessThan(0.02);
    // Wander off: it stays.
    e.step(5, { vz: -1.2 });
    expect(e.bag.bag.x).toBe(left.x);
    expect(e.bag.bag.z).toBe(left.z);
    // Too far to take it: it says where it is.
    expect(e.bag.toggle()).toBe(false);
    expect(e.toasts.at(-1)).toMatch(/out front by the curb|in the lobby/);
    // Back to it, and it's yours again.
    e.step(5, { vz: 1.2 });
    expect(e.bag.toggle()).toBe(true);
    e.step(2, { vz: -1.2 });
    expect(e.bag.bag.z).toBeLessThan(left.z - 1);
  });

  it('in VR: in your right hand (the watch is on the left), trailing on the floor, its grip in the hand', () => {
    const e = rig({ xr: true });
    e.step(0.1);
    expect(e.right.held).toBe(e.bag.grabbable);
    expect(e.left.held).toBeNull();
    expect(e.hints.length).toBe(1);
    e.step(3, { vz: -1.2 });
    const b = e.bag.bag;
    expect(b.y).toBe(0);
    expect(b.z).toBeGreaterThan(e.right.pos.z);
    expect(gripDistance(b, e.right.pos)).toBeLessThan(1e-6);
  });

  it('in VR: a snap turn turns the bag in your hand with you (about the same point), not dragged round', () => {
    const e = rig({ xr: true });
    e.step(2, { vz: -1.2 });
    const r = e.player.rig;
    const before = { x: e.bag.bag.x - e.feet.x, z: e.bag.bag.z - e.feet.z, yaw: e.bag.bag.yaw };
    // The rig turns 45° about where you stand (your feet stay put).
    r.position.set(e.feet.x, 0, e.feet.z);
    e.step(1 / 60);
    r.rotation.y = Math.PI / 4;
    const c = Math.cos(Math.PI / 4),
      s = Math.sin(Math.PI / 4);
    // (Your hand turns with the rig.)
    const hx = e.right.pos.x - e.feet.x,
      hz = e.right.pos.z - e.feet.z;
    e.right.pos.set(e.feet.x + hx * c + hz * s, e.right.pos.y, e.feet.z - hx * s + hz * c);
    e.hands.update();
    e.bag.update(1 / 60);
    expect(gripDistance(e.bag.bag, e.right.pos)).toBeLessThan(1e-6);
    expect(e.bag.bag.x - e.feet.x).toBeCloseTo(before.x * c + before.z * s, 1);
    expect(e.bag.bag.z - e.feet.z).toBeCloseTo(-before.x * s + before.z * c, 1);
  });

  it('in VR: let go and it stands where it is; grab its handle again to take it (a quick squeeze keeps it in hand)', () => {
    const e = rig({ xr: true });
    e.step(2, { vz: -1.2 });
    // Handed to you at the curb: your first squeeze-and-let-go is taking hold of it, not setting it down...
    e.hands.squeeze(e.right);
    e.bag.update(0.1);
    e.hands.release(e.right);
    expect(e.bag.held).toBe(true);
    expect(e.right.held).toBe(e.bag.grabbable);
    // ...the next one sets it down.
    e.hands.squeeze(e.right);
    e.hands.release(e.right);
    expect(e.bag.held).toBe(false);
    expect(e.right.held).toBeNull();
    e.step(1);
    expect(e.bag.bag.tilt).toBe(0);
    const at = { x: e.bag.bag.x, z: e.bag.bag.z };
    // Walk away: it waits.
    e.step(2, { vz: -1.2 });
    expect(e.bag.bag.x).toBe(at.x);
    // Out of reach: the grab system offers nothing...
    const g = gripAt(e.bag.bag);
    expect(Math.hypot(g.x - e.right.pos.x, g.y - e.right.pos.y, g.z - e.right.pos.z)).toBeGreaterThan(e.bag.grabbable.radius);
    // ...back by it, the hand on its handle closes: it's in hand, and a quick squeeze-and-let-go keeps it there.
    e.step(2, { vz: 1.2 });
    e.right.pos.set(g.x, g.y, g.z);
    expect(e.hands.grabWith(e.right, e.bag.grabbable)).toBe(true);
    e.bag.update(0.1);
    e.hands.release(e.right);
    expect(e.right.held).toBe(e.bag.grabbable);
    expect(e.bag.held).toBe(true);
    e.step(2, { vz: -1.2 });
    expect(gripDistance(e.bag.bag, e.right.pos)).toBeLessThan(1e-6);
    // The next one sets it down.
    e.hands.release(e.right);
    expect(e.bag.held).toBe(false);
  });

  it('in VR: taken at the curb by holding the grip, it stays while held; let go of on purpose, it stands', () => {
    const e = rig({ xr: true });
    e.step(0.5);
    e.hands.squeeze(e.right);
    e.step(3, { vz: -1.2 });
    expect(e.bag.held).toBe(true);
    // A long hold then the grip let go (hands.ts only calls release once it's stayed open STICK.gripOff s): down.
    e.hands.release(e.right);
    expect(e.bag.held).toBe(false);
  });

  it('in VR: never dropped by a fast swing of the hand, walking, or the hand lost from view; at your side meanwhile, then back in the hand', () => {
    const e = rig({ xr: true });
    e.step(1, { vz: -1.2 });
    // A wild swing: the hand flung 3 m away for a frame and back.
    e.right.pos.set(e.feet.x + 3, 1.6, e.feet.z - 2);
    e.hands.update();
    e.bag.update(1 / 60);
    e.step(0.5, { vz: -3 });
    expect(e.bag.held).toBe(true);
    expect(e.right.held).toBe(e.bag.grabbable);
    // Out of view for a few seconds while you walk on: still yours, rolling along at your side (not left behind).
    e.hands.lose(e.right, 2);
    const from = e.feet.z;
    e.step(3, { vz: -1.2 });
    expect(e.bag.held).toBe(true);
    expect(e.right.held).toBe(e.bag.grabbable);
    expect(e.feet.z).toBeLessThan(from - 3);
    expect(Math.hypot(e.bag.bag.x - e.feet.x, e.bag.bag.z - e.feet.z)).toBeLessThan(1.2);
    // The hand's back: its grip in the hand again.
    e.hands.lose(e.right, 0);
    e.step(1, { vz: -1.2 });
    expect(gripDistance(e.bag.bag, e.right.pos)).toBeLessThan(1e-6);
  });

  it('in VR: the hand source going away (switching to controllers) never drops it: it follows you into your right hand again', () => {
    const e = rig({ xr: true });
    e.step(1, { vz: -1.2 });
    e.hands.disconnect(e.right);
    expect(e.bag.held).toBe(true);
    e.step(0.2, { vz: -1.2 });
    expect(e.right.held).toBe(e.bag.grabbable);
    expect(e.bag.held).toBe(true);
  });

  it('sitting down (or a fight, or the water) sets it down beside you; on a screen it comes along again once you are up', () => {
    const e = rig();
    e.step(2, { vz: -1.2 });
    e.player.seated = {};
    e.step(0.5);
    expect(e.bag.held).toBe(false);
    e.player.seated = null;
    e.step(0.2);
    expect(e.bag.held).toBe(true);
    // In VR it's put down and left for your hand.
    const v = rig({ xr: true });
    v.step(1, { vz: -1.2 });
    v.player.stool = {};
    v.step(0.5);
    expect(v.bag.held).toBe(false);
    expect(v.right.held).toBeNull();
    v.player.stool = null;
    v.step(0.5);
    expect(v.bag.held).toBe(false);
  });

  it('rides the lift with you: in your hand, or standing in the car beside you; left in the lobby it stays there', () => {
    const e = rig({ xr: true });
    e.step(1, { vz: -1.2 });
    const before = { x: e.bag.bag.x - e.feet.x, z: e.bag.bag.z - e.feet.z };
    // The ride: you're in the identical car at the suite (elevators.ts moves your rig).
    e.feet.x += 290;
    e.step(1 / 60);
    expect(e.bag.bag.x - e.feet.x).toBeCloseTo(before.x, 1);
    // Set down in the car beside you: it rides too.
    e.hands.release(e.right);
    e.step(0.5);
    const off = e.bag.bag.x - e.feet.x;
    e.feet.x -= 290;
    e.step(1 / 60);
    expect(e.bag.bag.x - e.feet.x).toBeCloseTo(off, 3);
    // Walk away from it, then ride: it stays behind.
    e.step(3, { vz: -1.2 });
    const left = e.bag.bag.x;
    e.feet.x += 290;
    e.step(1 / 60);
    expect(e.bag.bag.x).toBe(left);
  });

  it('your room: only the bag in the suite counts; then it stays by the bed for the night', () => {
    let done = false;
    const e = rig({ at: new THREE.Vector3(602, 0, 3.4), roomDone: () => done });
    // Pulled in from the lift's door, through the room.
    e.face(Math.PI / 2 + Math.PI); // facing -x
    e.step(0.1);
    expect(e.bag.zone()).toBe('suite lift');
    e.step(1.85, { vx: -1.2 });
    // (You're in the room, the bag still in the lift's doorway behind you: not yet.)
    expect(e.feet.x).toBeLessThan(600);
    expect(e.bag.zone()).not.toBe('suite');
    e.step(2, { vx: -1.2 });
    expect(inSuite(e.bag.bag.x, e.bag.bag.z)).toBe(true);
    expect(e.bag.zone()).toBe('suite');
    // The mission's done (arrival.ts saw the bag's zone): let go, it goes to the foot of the bed.
    done = true;
    e.step(3);
    expect(e.bag.held).toBe(false);
    expect(e.bag.bag.mode).toBe('home');
    expect(e.bag.bag.x).toBeCloseTo(BAG_HOME.x, 3);
    expect(e.bag.bag.z).toBeCloseTo(BAG_HOME.z, 3);
    // It stays: no taking it again, no following.
    expect(e.bag.toggle()).toBe(false);
    e.step(2, { vx: 1.2 });
    expect(e.bag.bag.x).toBeCloseTo(BAG_HOME.x, 3);
  });

  it('up to the suite without it: you are told where it is', () => {
    const e = rig();
    e.step(1, { vz: -1.2 });
    e.bag.toggle();
    e.step(4, { vz: -1.2 });
    e.feet.x += 292;
    e.step(0.1);
    expect(e.toasts.at(-1)).toMatch(/^Your bag is still (in the lobby|out front by the curb)/);
    expect(e.bag.zone()).toBe('entrance');
  });
});

describe('the front desk hands your key card to your free hand', () => {
  it('your bag in the right: the card goes to the left, even when the right is nearer', () => {
    const at = new THREE.Vector3(0.3, 1, 0);
    const mk = (side: string, x: number, held: unknown = null) => ({ held: held as Grabbable | null, ctrl: Object.assign(new THREE.Group(), { userData: { handedness: side } }), x });
    const right = mk('right', 0.25, {});
    const left = mk('left', -0.25);
    const pick = nearestFreeHand([left, right], at, (h) => new THREE.Vector3(h.x, 1, 0));
    expect(pick).toBe(left);
    expect(nearestFreeHand([left, mk('right', 0.25)], at, (h) => new THREE.Vector3(h.x, 1, 0))?.ctrl.userData.handedness).toBe('right');
    expect(nearestFreeHand([mk('left', 0, {}), right], at, (h) => new THREE.Vector3(h.x, 1, 0))).toBeNull();
  });
});

describe("friends' bags (net/bagsync.ts)", () => {
  function room() {
    const friends: Friend[] = [];
    const session: BagSession = { extraState: () => ({ v: true }), friendList: () => friends };
    let mine: BagState = bagAt(300, 4, 0, 0, 'held');
    const scene = new THREE.Scene();
    const sync = new BagSync(session as never, scene, () => mine, open);
    const person = new Person('watch', { kind: 'male_suit', height: 1.8 } as never);
    person.pos.set(310, 0, 0);
    const friend = (bg: number[] | null, rh?: number[]): Friend => ({ id: 'f1', name: 'Pal', person, state: { bg, rh } as never, color: 0x3366ff, hand: () => null, wrist: () => null });
    return { friends, session, sync, scene, person, friend, setMine: (b: BagState) => (mine = b) };
  }

  it('yours goes out in your state (with what was there already)', () => {
    const r = room();
    const s = r.session.extraState!() as { bg: number[]; v: boolean };
    expect(s.v).toBe(true);
    expect(unpackBag(s.bg)?.x).toBeCloseTo(300, 2);
    r.setMine({ ...bagAt(310, 2), mode: 'home' });
    expect(unpackBag((r.session.extraState!() as { bg: number[] }).bg)?.mode).toBe('home');
  });

  it("a friend pulling theirs: it rolls along behind their avatar, their hand on its grip; standing, it's where they left it; a late joiner sees it there", () => {
    const r = room();
    r.friends.push(r.friend(packBag({ ...bagAt(309.7, -0.6, 0, 0), mode: 'held' })));
    for (let i = 0; i < 120; i++) {
      r.person.pos.z += 1.2 / 60;
      r.person.yaw = 0;
      r.sync.update(1 / 60);
    }
    const b = r.sync.bagOf('f1')!;
    expect(b.z).toBeLessThan(r.person.pos.z - 0.3);
    expect(b.y).toBe(0);
    expect(r.person.bagNet).toBe(b);
    expect(r.scene.children.some((c) => c.name === 'roller-bag')).toBe(true);
    // They set it down somewhere: it's there (smoothly), standing.
    r.friends[0] = r.friend(packBag(bagAt(305, -2, 1)));
    for (let i = 0; i < 120; i++) r.sync.update(1 / 60);
    expect(r.sync.bagOf('f1')!.x).toBeCloseTo(305, 2);
    expect(r.sync.bagOf('f1')!.tilt).toBeLessThan(0.01);
    expect(r.person.bagNet).toBeNull();
    // Someone joining now sees it where it stands.
    const late = room();
    late.friends.push(late.friend(packBag(bagAt(305, -2, 1))));
    late.sync.update(1 / 60);
    expect(late.sync.bagOf('f1')!.x).toBeCloseTo(305, 2);
    // They leave: it goes.
    r.friends.length = 0;
    r.sync.update(1 / 60);
    expect(r.sync.bagOf('f1')).toBeNull();
    expect(r.scene.children.some((c) => c.name === 'roller-bag')).toBe(false);
  });
});
