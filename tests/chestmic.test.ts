import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { CHEST_MIC, ChestMic, chestPoint, micTarget } from '../src/client/chestmic';
import { NearListen } from '../src/client/nearlisten';
import { ABOVE } from '../src/client/abovehead';

/** The mic cue on the chest of whoever's hearing you (chestmic.ts). */
describe('mic cue on the listener (chestmic.ts)', () => {
  beforeAll(() => installFakeDom());
  const person = (x: number, z: number) => ({ pos: new THREE.Vector3(x, 0, z), look: { height: 1.8 }, rig: null, culled: false });

  it('in a conversation: on its partner, the pill then the dot while they wait for your answer, nothing while they talk', () => {
    const a = person(0, -1.5);
    const b = person(1, -1.5);
    const near = { target: b, indicator: 'listening' as const };
    expect(micTarget({ convo: a, cue: 'full', near })).toEqual({ p: a, mode: 'speak' });
    expect(micTarget({ convo: a, cue: 'dot', near })).toEqual({ p: a, mode: 'dot' });
    // They're talking (or the suggestions are up): no mic on anyone, not on the person nearby either.
    expect(micTarget({ convo: a, cue: 'hidden', near })).toBeNull();
  });

  it('talking freely: on the person who would answer (near listening), dim while armed, brighter while listening; nobody: none', () => {
    const b = person(1, -1.5);
    expect(micTarget({ convo: null, cue: 'hidden', near: { target: b, indicator: 'near' } })).toEqual({ p: b, mode: 'near' });
    expect(micTarget({ convo: null, cue: 'hidden', near: { target: b, indicator: 'listening' } })).toEqual({ p: b, mode: 'listening' });
    expect(micTarget({ convo: null, cue: 'hidden', near: { target: b, indicator: 'off' } })).toBeNull();
    expect(micTarget({ convo: null, cue: 'hidden', near: { target: null, indicator: 'off' } })).toBeNull();
  });

  it('with two people near you, the cue follows the one you face (the near listener’s answerer) and goes when you look away', () => {
    const p1 = person(-0.9, -1.4);
    const p2 = person(0.9, -1.6);
    let fwd = { x: -0.9, z: -1.4 };
    const near = new NearListen({
      listener: { enabled: true, state: 'idle', listen: () => new Promise(() => {}), stop() {} },
      people: () => [p1, p2],
      eligible: () => true,
      feet: () => ({ x: 0, z: 0 }),
      forward: () => fwd,
      voiceOn: () => true,
      micOk: () => true,
      busy: () => false,
      react: () => true,
      now: () => 0,
    });
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(70, 1.4, 0.05, 100);
    cam.position.set(0, 1.6, 0);
    const mic = new ChestMic(scene);
    const frame = () => {
      near.update();
      cam.lookAt(fwd.x * 10, 1.2, fwd.z * 10);
      cam.updateMatrixWorld(true);
      return mic.update(0.1, micTarget({ convo: null, cue: 'hidden', near: { target: near.target, indicator: near.indicator } }), false, cam);
    };
    expect(frame()).toBe(true);
    expect(mic.on).toBe(p1);
    expect(mic.dot.visible).toBe(true);
    expect(mic.pill.visible).toBe(false);
    // Above their head (1.8 m tall), a touch toward you.
    expect(mic.dot.position.y).toBeGreaterThan(1.85);
    expect(mic.dot.position.y).toBeLessThan(2.1);
    expect(Math.hypot(mic.dot.position.x, mic.dot.position.z)).toBeLessThan(Math.hypot(p1.pos.x, p1.pos.z));
    fwd = { x: 0.9, z: -1.6 };
    frame();
    expect(mic.on).toBe(p2);
    expect(mic.moves).toBe(1);
    expect(mic.dot.position.x).toBeGreaterThan(0);
    fwd = { x: 0, z: 1 };
    expect(frame()).toBe(false);
    expect(mic.on).toBeNull();
    expect(mic.dot.visible).toBe(false);
  });

  it('the "Speak now" pill in a conversation, readable further off (it grows with distance)', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(70, 1.4, 0.05, 100);
    cam.position.set(0, 1.6, 0);
    cam.lookAt(0, 1.3, -3);
    cam.updateMatrixWorld(true);
    const mic = new ChestMic(scene);
    const near = person(0, -1.2);
    mic.update(0.1, { p: near, mode: 'speak' }, false, cam);
    expect(mic.pill.visible).toBe(true);
    expect(mic.dot.visible).toBe(false);
    const w1 = mic.pill.scale.x;
    expect(w1).toBeCloseTo(CHEST_MIC.pillW, 2);
    const far = person(0, -3.2);
    mic.update(0.1, { p: far, mode: 'speak' }, false, cam);
    expect(mic.pill.scale.x).toBeGreaterThan(w1);
  });

  it('above the head bone when there is one (above their own head, wherever it is: seated, bent)', () => {
    const head = new THREE.Object3D();
    head.position.set(0.1, 1.2, -2);
    head.updateMatrixWorld(true);
    const out = chestPoint({ pos: new THREE.Vector3(0, 0, -2), look: { height: 1.8 }, rig: { bones: { Head: head } } }, new THREE.Vector3(0, 1.6, 0), new THREE.Vector3());
    // Just over their hair (the bone is at the base of the skull; abovehead.ts), wherever the head is.
    expect(out.y).toBeGreaterThan(1.2 + ABOVE.crown + ABOVE.gap);
    expect(out.y).toBeLessThan(1.2 + ABOVE.crown + ABOVE.gap + CHEST_MIC.dot);
    expect(out.z).toBeGreaterThan(-2);
  });
});
