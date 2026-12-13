import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';
import { World } from '../src/client/world';
import type { Crowd as CrowdT, Person as PersonT } from '../src/client/people';

/**
 * The crowd's level of detail (people.ts): out of sight, walkers walk every few
 * frames with the time since, and people out of view (not near you) aren't
 * posed until they're seen; seated people far off are posed every few frames,
 * their root kept down on the seat in between. None of it may change where
 * anyone ends up, or how a head turned to look at you comes back.
 */

beforeAll(() => installFakeDom());
afterEach(() => vi.restoreAllMocks());

const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8 };
const quality = { name: 'desktop', people: 30 } as never;

async function crowd(): Promise<{ crowd: CrowdT; world: World; Person: typeof PersonT; NEAR_POSE: number }> {
  const { Crowd, Person, NEAR_POSE } = await import('../src/client/people');
  const world = new World();
  world.addWalkable(-60, 60, -60, 60);
  return { crowd: new Crowd(new THREE.Scene(), quality, world), world, Person, NEAR_POSE };
}

/** A stand-in for a character rig: a root, a spine, a neck and a head, and a mixer that only counts. */
function fakeRig() {
  const root = new THREE.Object3D();
  const spine = new THREE.Bone();
  spine.position.y = 1;
  const neck = new THREE.Bone();
  neck.position.y = 0.5;
  const head = new THREE.Bone();
  head.position.y = 0.1;
  root.add(spine);
  spine.add(neck);
  neck.add(head);
  const steps: number[] = [];
  const mixer = { update: (dt: number) => steps.push(dt) };
  return { root, mesh: null, bones: { Spine: spine, Neck: neck, Head: head } as Record<string, THREE.Object3D>, mixer, actions: {}, steps } as never as NonNullable<PersonT['rig']> & { steps: number[] };
}

function view(from: THREE.Vector3, at: THREE.Vector3) {
  const cam = new THREE.PerspectiveCamera(80, 16 / 9, 0.05, 200);
  cam.position.copy(from);
  cam.lookAt(at);
  cam.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
}

describe('walkers out of sight', () => {
  it('end up where they would have walking every frame', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const runs = await Promise.all([crowd(), crowd()]);
    const nodes: [number, number][] = [0, 6, 12, 18, 24, 30].map((x) => [x, 0]);
    const walkers = runs.map(({ crowd: c }, k) => {
      c.setGraph(nodes);
      // One behind walls from where you stand (out of sight), one in plain view.
      c.occluded = k === 0 ? () => false : () => true;
      const p = c.add('wander', look, new THREE.Vector3(0, 0, 0))!;
      p.speed = 1.1;
      return p;
    });
    const calls = runs.map(({ crowd: c }) => vi.spyOn(c as never as { walk(p: PersonT, dt: number): void }, 'walk'));
    const you = new THREE.Vector3(15, 0, 9);
    const dt = 1 / 60;
    let maxApart = 0,
      furthest = 0;
    for (let f = 0; f < 60 * 40; f++) {
      runs.forEach(({ crowd: c }) => c.update(dt, f * dt, you, you.clone().setY(1.65)));
      maxApart = Math.max(maxApart, walkers[0].pos.distanceTo(walkers[1].pos));
      furthest = Math.max(furthest, walkers[1].pos.x);
    }
    expect(walkers[1].culled).toBe(true);
    expect(walkers[0].culled).toBe(false);
    // Walked every third frame out of sight, with the time since...
    expect(calls[1].mock.calls.length).toBeLessThan(calls[0].mock.calls.length / 2.5);
    // ... the same way along the route (up and down it twice over), never more than a stride apart.
    expect(maxApart).toBeLessThan(0.12);
    expect(walkers[1].pos.distanceTo(walkers[0].pos)).toBeLessThan(0.12);
    // And they really went somewhere: to the far end and back.
    expect(furthest).toBeGreaterThan(29.5);
    expect(walkers[1].pos.x).toBeLessThan(25);
  });

  it('walk every frame again as soon as they come into sight', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { crowd: c } = await crowd();
    c.setGraph([0, 6, 12].map((x) => [x, 0]));
    let hidden = true;
    c.occluded = () => hidden;
    const p = c.add('wander', look, new THREE.Vector3(0, 0, 0))!;
    const walk = vi.spyOn(c as never as { walk(p: PersonT, dt: number): void }, 'walk');
    const you = new THREE.Vector3(5, 0, 5);
    for (let f = 0; f < 30; f++) c.update(1 / 60, f / 60, you, you);
    expect(walk.mock.calls.length).toBeLessThanOrEqual(11);
    hidden = false;
    walk.mockClear();
    for (let f = 0; f < 30; f++) c.update(1 / 60, 1 + f / 60, you, you);
    // (One frame to notice: last frame's culling decides.)
    expect(walk.mock.calls.length).toBeGreaterThanOrEqual(29);
    expect(p.culled).toBe(false);
  });
});

describe('posing people out of view', () => {
  it('waits until they are seen, then poses with all the time missed; near you, always', async () => {
    const { crowd: c, NEAR_POSE } = await crowd();
    const at = (x: number, z: number) => {
      const p = c.add('watch', look, new THREE.Vector3(x, 0, z))!;
      p.rig = fakeRig();
      return p;
    };
    const ahead = at(0, -6),
      behind = at(0, 6),
      close = at(0, NEAR_POSE - 1);
    const eye = new THREE.Vector3(0, 1.65, 0);
    c.view = view(eye, new THREE.Vector3(0, 1.65, -1));
    const dt = 1 / 60;
    for (let f = 0; f < 20; f++) c.update(dt, f * dt, new THREE.Vector3(), eye);
    const steps = (p: PersonT) => (p.rig as never as { steps: number[] }).steps;
    expect(steps(ahead).length).toBe(20);
    expect(steps(close).length).toBe(20);
    // (Everyone's posed the first frame they're about: then not again while out of view.)
    expect(steps(behind).length).toBe(1);
    // Their root still goes where they are (their shadow and their place in the world).
    expect(behind.rig!.root.position.z).toBe(6);
    // You turn round: posed at once, with the whole 21 frames' time.
    c.view = view(eye, new THREE.Vector3(0, 1.65, 1));
    c.update(dt, 20 * dt, new THREE.Vector3(), eye);
    expect(steps(behind).length).toBe(2);
    expect(steps(behind)[1]).toBeCloseTo(20 * dt, 9);
    // No view given (a camera in your hand, the boutique's mirror): everyone, every frame.
    c.view = null;
    const before = steps(ahead).length;
    c.update(dt, 21 * dt, new THREE.Vector3(), eye);
    expect(steps(ahead).length).toBe(before + 1);
  });

  it('keeps someone seated far off down on the seat between poses', async () => {
    const { crowd: c } = await crowd();
    const p = c.add('patron', look, new THREE.Vector3(0, 0, -20))!;
    p.rig = fakeRig();
    p.seatY = 0.75;
    expect(p.seated).toBe(true);
    const eye = new THREE.Vector3(0, 1.65, 0);
    c.view = view(eye, new THREE.Vector3(0, 1.65, -1));
    const ys = new Set<number>();
    for (let f = 0; f < 12; f++) {
      c.update(1 / 60, f / 60, new THREE.Vector3(), eye);
      ys.add(+p.rig!.root.position.y.toFixed(6));
    }
    // Posed one frame in three (20 m off: and the first, to sit them down), always at the seat's height, never back on the floor.
    expect((p.rig as never as { steps: number[] }).steps.length).toBe(5);
    expect(ys.size).toBe(1);
    expect([...ys][0]).toBeLessThan(0.5);
    expect([...ys][0]).toBeGreaterThan(-0.5);
    expect([...ys][0]).not.toBe(0);
  });

  it('turns a head to you and holds it there, posed or not, never round and round', async () => {
    const { crowd: c } = await crowd();
    const p = c.add('watch', look, new THREE.Vector3(1.5, 0, -10))!;
    p.rig = fakeRig();
    p.yaw = 0;
    const eye = new THREE.Vector3(0, 1.65, 0);
    const front = view(eye, new THREE.Vector3(0, 1.65, -1)),
      away = view(eye, new THREE.Vector3(0, 1.65, 1));
    const head = p.rig!.bones.Head!;
    const qs: THREE.Quaternion[] = [];
    for (let f = 0; f < 400; f++) {
      // Attending you all along; you look away now and then.
      p.attendUntil = 1e9;
      c.view = Math.floor(f / 37) % 3 === 2 ? away : front;
      c.update(1 / 60, f / 60, new THREE.Vector3(), eye);
      qs.push(head.quaternion.clone());
    }
    // Settled: the last posed frames all hold the same turn (a spin would keep it moving).
    const last = qs.slice(-30);
    for (const q of last) expect(q.angleTo(last[0])).toBeLessThan(1e-3);
    // And it's a turn toward you (to the right of their facing, a little), not a wound-up one.
    const turned = qs[qs.length - 1].angleTo(new THREE.Quaternion());
    expect(turned).toBeGreaterThan(0.02);
    expect(turned).toBeLessThan(1.3);
  });
});

describe('friends (driven bodies) get the same level of detail', () => {
  it('a friend far off is posed one frame in three, one behind you not until seen; close by, every frame, onPose each time', async () => {
    const { crowd: c } = await crowd();
    const friend = (x: number, z: number) => {
      const p = c.add('buddy', look, new THREE.Vector3(x, 0, z))!;
      p.rig = fakeRig();
      p.driven = true;
      let posed = 0;
      p.onPose = () => posed++;
      return { p, posed: () => posed };
    };
    const far = friend(0, -20),
      behind = friend(0, 8),
      near = friend(1, -1);
    const eye = new THREE.Vector3(0, 1.65, 0);
    c.view = view(eye, new THREE.Vector3(0, 1.65, -1));
    const dt = 1 / 60;
    for (let f = 0; f < 12; f++) c.update(dt, f * dt, new THREE.Vector3(), eye);
    const steps = (p: PersonT) => (p.rig as never as { steps: number[] }).steps.length;
    expect(steps(near.p)).toBe(12);
    expect(near.posed()).toBe(12);
    expect(steps(far.p)).toBe(4);
    expect(far.posed()).toBe(4);
    expect(steps(behind.p)).toBe(1);
    // Still where they are (and drawn: friends aren't culled).
    expect(far.p.rig!.root.position.z).toBe(-20);
    expect(behind.p.rig!.root.position.z).toBe(8);
    expect(far.p.culled).toBe(false);
  });
});
