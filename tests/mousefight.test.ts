import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { classifyClick, FLICK_MS, FLICK_PX, MouseFight, MouseTrail, type MouseFightDeps } from '../src/client/mousefight';
import type { TouchBody, TouchWho } from '../src/client/touchfight';

/**
 * Fighting with the mouse on a computer (mousefight.ts): out of a fight a left
 * click on someone slaps them; in a fight a still click jabs (the hands taking
 * turns), a flick sideways + click slaps (the flick's way says the hand), a
 * flick up + click is an uppercut; clicks on things that aren't people stay
 * ordinary clicks; a free cursor dragged from someone is a look round; and
 * fights.ts's right button blocks while held, with the browser's menu kept off.
 */

const W = 1280,
  H = 720;
// Someone in front of you, right in the middle of the screen (the crosshair on their face).
const BODY: TouchBody = { headX: W / 2, headY: H / 2, headR: 40, top: H / 2 + 50, bottom: H / 2 + 300, halfW: 90 };

describe('what a click does, from the mouse’s movement just before it (classifyClick)', () => {
  const still = { dx: 0, dy: 0, ms: FLICK_MS };
  it('out of a fight: always a slap (the side of the face you clicked, or the flick’s way)', () => {
    expect(classifyClick(still, { fight: false, zone: 'face', side: 'r' })).toMatchObject({ kind: 'slap', side: 'r', dir: -1 });
    expect(classifyClick(still, { fight: false, zone: 'body', side: 'l' })).toMatchObject({ kind: 'slap', side: 'l', dir: 1 });
    // Even a flick up: out of a fight it's a slap, period.
    expect(classifyClick({ dx: 0, dy: -80, ms: FLICK_MS }, { fight: false, zone: 'face', side: 'r' }).kind).toBe('slap');
    expect(classifyClick({ dx: 80, dy: 5, ms: FLICK_MS }, { fight: false, zone: 'face', side: 'r' })).toMatchObject({ kind: 'slap', side: 'l', dir: 1 });
  });
  it('in a fight, still: a jab on the face, a body shot on the body', () => {
    expect(classifyClick(still, { fight: true, zone: 'face', side: 'r' })).toMatchObject({ kind: 'punch', style: 'jab' });
    expect(classifyClick({ dx: 8, dy: -6, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' })).toMatchObject({ kind: 'punch', style: 'jab' });
    expect(classifyClick(still, { fight: true, zone: 'body', side: 'r' })).toMatchObject({ kind: 'punch', style: 'body' });
    // A flick down is still a jab.
    expect(classifyClick({ dx: 0, dy: 80, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' })).toMatchObject({ kind: 'punch', style: 'jab' });
  });
  it('in a fight, a flick sideways: a slap, right to left the right hand, left to right the left; faster is harder', () => {
    const rl = classifyClick({ dx: -60, dy: 4, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'l' });
    expect(rl).toMatchObject({ kind: 'slap', side: 'r', dir: -1 });
    const lr = classifyClick({ dx: 60, dy: -4, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' });
    expect(lr).toMatchObject({ kind: 'slap', side: 'l', dir: 1 });
    const hard = classifyClick({ dx: -200, dy: 0, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' });
    if (rl.kind !== 'slap' || hard.kind !== 'slap') throw new Error('slaps');
    expect(hard.power).toBeGreaterThan(rl.power);
    expect(hard.rate).toBeGreaterThan(rl.rate);
    expect(hard.power).toBeLessThanOrEqual(1);
    expect(rl.power).toBeGreaterThanOrEqual(0.3);
    // Just under the flick: a jab.
    expect(classifyClick({ dx: FLICK_PX - 1, dy: 0, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' }).kind).toBe('punch');
    // Diagonal (neither way clearly): a jab.
    expect(classifyClick({ dx: 50, dy: -45, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' })).toMatchObject({ kind: 'punch', style: 'jab' });
  });
  it('in a fight, a flick up: an uppercut', () => {
    expect(classifyClick({ dx: 5, dy: -70, ms: FLICK_MS }, { fight: true, zone: 'face', side: 'r' })).toMatchObject({ kind: 'punch', style: 'uppercut' });
    expect(classifyClick({ dx: 5, dy: -70, ms: FLICK_MS }, { fight: true, zone: 'body', side: 'r' })).toMatchObject({ kind: 'punch', style: 'uppercut' });
  });
});

describe('the flick is the last FLICK_MS of movement (MouseTrail)', () => {
  it('sums what’s recent, forgets what’s old', () => {
    const t = new MouseTrail();
    t.push(-200, 0, 0);
    for (let i = 1; i <= 6; i++) t.push(10, -2, 500 + i * 16);
    const f = t.flick(500 + 6 * 16);
    expect(f.dx).toBe(60);
    expect(f.dy).toBe(-12);
    // A glitch (a pointer-lock jump of hundreds of px in one event) isn't a flick.
    t.push(-600, -360, 600);
    expect(t.flick(600).dx).toBe(60);
    t.clear();
    expect(t.flick(1000).dx).toBe(0);
  });
});

type P = { name: string };
function rig(over: Partial<MouseFightDeps<P>> = {}) {
  const sam: P = { name: 'Sam' };
  const who: TouchWho<P> = { who: sam, body: BODY, depth: 0.9 };
  const calls: string[] = [];
  const d: MouseFightDeps<P> = {
    on: () => true,
    people: () => [who],
    fight: () => false,
    foe: () => null,
    holding: () => false,
    thingBefore: () => false,
    slap: vi.fn((w: P, side: 'l' | 'r') => (calls.push(`slap ${w.name} ${side}`), true)),
    punch: vi.fn((w: P, style: string, side: 'l' | 'r') => (calls.push(`${style} ${w.name} ${side}`), true)),
    ...over,
  };
  return { mf: new MouseFight<P>(d), d, calls, sam, who };
}

/** Moves the mouse (dx, dy) in steps over `ms`, ending at `t1`. */
function flick(mf: MouseFight<P>, dx: number, dy: number, t1: number, ms = 96) {
  const n = 6;
  for (let i = 1; i <= n; i++) mf.move(dx / n, dy / n, t1 - ms + (ms * i) / n);
}

describe('the mouse-fight controller (MouseFight)', () => {
  it('out of a fight: a click on someone (the crosshair on them) slaps them', () => {
    const { mf, calls } = rig();
    expect(mf.click(W / 2 + 10, H / 2, 1000)).toBe(true);
    expect(calls).toEqual(['slap Sam r']);
    expect(mf.used).toBe(true);
  });
  it('a click on no one, or on something in front of them (a glass, a button), is an ordinary click', () => {
    const { mf, calls } = rig();
    expect(mf.click(50, 50, 1000)).toBe(false);
    const r2 = rig({ thingBefore: () => true });
    expect(r2.mf.click(W / 2, H / 2, 1000)).toBe(false);
    expect(calls).toEqual([]);
    expect(r2.calls).toEqual([]);
    // Not now (a menu up, seated, VR): nothing.
    const r3 = rig({ on: () => false });
    expect(r3.mf.click(W / 2, H / 2, 1000)).toBe(false);
  });
  it('in a fight: still clicks are jabs, the hands taking turns; a flick sideways + click slaps; a flick up + click is an uppercut', () => {
    const { mf, calls } = rig({ fight: () => true });
    mf.click(W / 2, H / 2, 1000);
    mf.click(W / 2, H / 2, 1300);
    flick(mf, -90, 3, 2000);
    mf.click(W / 2, H / 2, 2000);
    flick(mf, 2, -90, 3000);
    mf.click(W / 2 + 5, H / 2, 3000);
    expect(calls).toEqual(['jab Sam l', 'jab Sam r', 'slap Sam r', 'uppercut Sam r']);
  });
  it('in a fight, a click off them goes at who you’re squared up with; with a glass in hand, no punches', () => {
    const r = rig({ fight: () => true, people: () => [] });
    expect(r.mf.click(50, 50, 1000)).toBe(false);
    const r2 = rig({ fight: () => true, people: () => [] });
    (r2.d as { foe: MouseFightDeps<P>['foe'] }).foe = () => r2.who;
    expect(r2.mf.click(50, 50, 1000)).toBe(true);
    expect(r2.calls).toEqual(['jab Sam l']);
    const r3 = rig({ fight: () => true, holding: () => true });
    expect(r3.mf.click(W / 2, H / 2, 1000)).toBe(false);
    flick(r3.mf, 90, 0, 2000);
    expect(r3.mf.click(W / 2, H / 2, 2000)).toBe(true);
    expect(r3.calls).toEqual(['slap Sam l']);
  });
  it('a free cursor: pressed on someone it’s theirs, thrown when it comes up; dragged, it’s a look round', () => {
    const { mf, calls } = rig();
    expect(mf.down(1, W / 2, H / 2, 1000)).toBe(true);
    expect(mf.drag(1, W / 2 + 3, H / 2)).toBe(true);
    mf.up(1);
    expect(calls).toEqual(['slap Sam r']);
    expect(mf.down(1, W / 2, H / 2, 2000)).toBe(true);
    expect(mf.drag(1, W / 2 + 40, H / 2)).toBe(false);
    mf.up(1);
    expect(calls).toEqual(['slap Sam r']);
    expect(mf.down(1, 30, 30, 3000)).toBe(false);
  });
});

// --- fights.ts: the right button blocks, the left goes to the mouse fight, the menu stays off ---------------

function fakeEl() {
  const ls = new Map<string, ((e: unknown) => void)[]>();
  return {
    ls,
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    appendChild() {},
    remove() {},
    addEventListener(k: string, f: (e: unknown) => void) {
      ls.set(k, [...(ls.get(k) ?? []), f]);
    },
    removeEventListener() {},
    querySelector: () => fakeEl(),
    getContext: () => new Proxy({}, { get: (_t, k) => (k === 'measureText' ? (() => ({ width: 100 })) : () => ({ addColorStop() {} })), set: () => true }),
  };
}

const winLs = new Map<string, ((e: unknown) => void)[]>();
beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { createElement: () => fakeEl(), getElementById: () => null, body: fakeEl() };
  g.addEventListener = (k: string, f: (e: unknown) => void) => winLs.set(k, [...(winLs.get(k) ?? []), f]);
  g.removeEventListener = () => {};
});

async function fights() {
  const { Fights } = await import('../src/client/fight/fights');
  const canvas = fakeEl();
  const camera = new THREE.PerspectiveCamera();
  const f = new Fights({
    crowd: { people: [], now: 0, add: () => null, react() {}, speak() {}, setLook() {}, randomNode: () => new THREE.Vector3() },
    world: { move: (x: number, z: number) => [x, z], settle: (x: number, z: number) => [x, z], groundAt: () => 0 },
    player: { feet: () => new THREE.Vector3(), inXR: false, stunned: false },
    hands: { wrist: () => null },
    camera,
    scene: new THREE.Scene(),
    sound: { listener: null, play() {}, playLocal() {} },
    hud: { toast() {} },
    dialogue: { character: () => ({ id: 'sal', name: 'Sal', gender: 'male' }), voiceOf: () => 'x', voicesOf: () => ['x', 'y'], angryLines: () => ({ lines: [], voice: 'x', alt: 'y' }) },
    crew: { buddies: [], react() {} },
    react: () => 0,
    haptic() {},
    handsBusy: () => false,
    canvas,
    myName: () => 'me',
  } as never);
  const fire = (k: string, e: Record<string, unknown>) => {
    const ev = { pointerType: 'mouse', button: 0, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...e };
    for (const h of canvas.ls.get(k) ?? []) h(ev);
    return ev;
  };
  const fireWin = (k: string, e: Record<string, unknown>) => {
    const ev = { pointerType: 'mouse', button: 0, preventDefault: vi.fn(), ...e };
    for (const h of winLs.get(k) ?? []) h(ev);
    return ev;
  };
  return { f, fire, fireWin };
}

describe('fights.ts: the mouse buttons', () => {
  it('the right button blocks while held (and lets go on release, or when the window loses focus)', async () => {
    const { f, fire, fireWin } = await fights();
    expect(f.blocking).toBe(false);
    fire('pointerdown', { button: 2 });
    expect(f.blocking).toBe(true);
    fireWin('pointerup', { button: 2 });
    expect(f.blocking).toBe(false);
    fire('pointerdown', { button: 2 });
    fireWin('blur', {});
    expect(f.blocking).toBe(false);
  });
  it('the browser’s menu never comes up over the game', async () => {
    const { fire } = await fights();
    expect(fire('contextmenu', {}).preventDefault).toHaveBeenCalled();
  });
  it('a left click goes to the mouse fight: used up when it was a blow, left alone when it wasn’t', async () => {
    const { f, fire } = await fights();
    f.mouseClick = () => true;
    const used = fire('pointerdown', {});
    expect(used.stopImmediatePropagation).toHaveBeenCalled();
    f.mouseClick = () => false;
    const not = fire('pointerdown', {});
    expect(not.stopImmediatePropagation).not.toHaveBeenCalled();
    // The right button never asks it.
    const spy = vi.fn(() => true);
    f.mouseClick = spy;
    fire('pointerdown', { button: 2 });
    expect(spy).not.toHaveBeenCalled();
    // A finger on a phone never asks it either (touchfight.ts).
    f.touchGestures = true;
    fire('pointerdown', { pointerType: 'touch' });
    expect(spy).not.toHaveBeenCalled();
  });
});
