import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../src/client/world';

// --- Your head in the world (player.ts headWorld): asked dozens of times a frame in VR ----------

const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener ??= () => {};
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
g.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
const { Player } = await import('../src/client/player');

function make() {
  const cam = new THREE.PerspectiveCamera();
  const w = new World();
  w.addWalkable(-40, 40, -40, 40);
  const renderer = { xr: { isPresenting: true, addEventListener() {} }, domElement: {} } as unknown as THREE.WebGLRenderer;
  const p = new Player(cam, renderer, w);
  cam.position.set(0, 1.65, 0);
  // A controller in the rig, as three.js's XR manager adds them (its pose set once a frame).
  const ctrl = new THREE.Group();
  p.rig.add(ctrl);
  return { p, cam, ctrl };
}

describe('your head in the world, asked many times a frame', () => {
  it('always where the rig and the headset put it', () => {
    const { p, cam } = make();
    p.rig.position.set(3, 0, 4);
    expect(p.feet().x).toBeCloseTo(3, 9);
    // The rig moves mid-frame (you walked): the next ask sees it.
    p.rig.position.x = 5;
    expect(p.feet().x).toBeCloseTo(5, 9);
    // So does the headset's pose.
    cam.position.x = 0.5;
    expect(p.feet().x).toBeCloseTo(5.5, 9);
  });

  it('the rest of the rig (controllers, hands) once a frame, and whenever the rig has moved', () => {
    const { p, ctrl } = make();
    let n = 0;
    const f = ctrl.updateMatrixWorld.bind(ctrl);
    ctrl.updateMatrixWorld = (force?: boolean) => (n++, f(force));
    p.frame++;
    for (let i = 0; i < 40; i++) p.feet();
    expect(n).toBe(1);
    // A new frame (the controller's new pose with it).
    ctrl.position.set(0.2, 1, -0.3);
    p.frame++;
    p.feet();
    expect(new THREE.Vector3().setFromMatrixPosition(ctrl.matrixWorld).toArray()).toEqual([0.2, 1, -0.3]);
    expect(n).toBe(2);
    // The rig moved: everything on it again.
    p.rig.position.z = 2;
    p.feet();
    expect(n).toBe(3);
    expect(new THREE.Vector3().setFromMatrixPosition(ctrl.matrixWorld).z).toBeCloseTo(1.7, 9);
  });
});
