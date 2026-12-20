import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { pickTouch, TouchFight, TouchGesture, type TouchBody, type TouchMove } from '../src/client/touchfight';

/**
 * Fighting with your finger on a phone (touchfight.ts): who a finger is on,
 * what it did (a tap on the face punches, a tap on the body talks, a swipe
 * across slaps with the hand the swipe says, a flick up is an uppercut, a slow
 * drag is a look round), the hand coming up and going down, and the view not
 * turning while a finger's on someone (interaction.ts claim).
 */

const W = 390,
  H = 844;
// Someone in front of you: face round (195, 300), body below it.
const BODY: TouchBody = { headX: 195, headY: 300, headR: 40, top: 360, bottom: 640, halfW: 90 };

function gesture(zone: 'face' | 'body', path: [number, number, number][], fight = false): TouchMove {
  const [x0, y0, t0] = path[0];
  const g = new TouchGesture(zone, x0, y0, t0, { w: W, h: H, fight });
  let m: TouchMove = { kind: 'pending' };
  for (let i = 1; i < path.length - 1; i++) {
    m = g.move(...path[i]);
    if (m.kind !== 'pending') return m;
  }
  const last = path[path.length - 1];
  return g.up(...last);
}

/** A straight swipe from a to b over `ms`, sampled every 16 ms. */
function swipe(ax: number, ay: number, bx: number, by: number, ms: number, t0 = 0): [number, number, number][] {
  const out: [number, number, number][] = [[ax, ay, t0]];
  const n = Math.max(2, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) out.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n, t0 + (ms * i) / n]);
  return out;
}

describe('who a finger is on (pickTouch)', () => {
  it('the face, the body, or no one', () => {
    expect(pickTouch(195, 300, [BODY])).toEqual({ i: 0, zone: 'face' });
    // Near the face (fat fingers) still counts.
    expect(pickTouch(195 + 50, 300, [BODY])).toEqual({ i: 0, zone: 'face' });
    expect(pickTouch(200, 480, [BODY])).toEqual({ i: 0, zone: 'body' });
    expect(pickTouch(30, 100, [BODY])).toBeNull();
    expect(pickTouch(195, 780, [BODY])).toBeNull();
  });
  it('the nearest one first where two overlap', () => {
    const behind: TouchBody = { ...BODY, headX: 210, headY: 330, headR: 20 };
    expect(pickTouch(205, 320, [BODY, behind])?.i).toBe(0);
  });
});

describe('what the finger did (TouchGesture)', () => {
  it('a tap on the face is a punch (a jab); on the body it talks to them (a body shot in a fight)', () => {
    expect(gesture('face', [[195, 300, 0], [197, 301, 90]])).toMatchObject({ kind: 'punch', style: 'jab' });
    expect(gesture('body', [[200, 480, 0], [201, 480, 90]])).toEqual({ kind: 'interact' });
    expect(gesture('body', [[200, 480, 0], [201, 480, 90]], true)).toMatchObject({ kind: 'punch', style: 'body' });
  });
  it('a swipe across is a slap: right to left the right hand, left to right the left; faster is harder', () => {
    const rl = gesture('face', swipe(260, 300, 120, 305, 110));
    expect(rl).toMatchObject({ kind: 'slap', side: 'r', dir: -1 });
    const lr = gesture('face', swipe(130, 300, 270, 300, 110));
    expect(lr).toMatchObject({ kind: 'slap', side: 'l', dir: 1 });
    const slowish = gesture('face', swipe(260, 300, 120, 305, 300));
    expect(slowish.kind).toBe('slap');
    if (rl.kind === 'slap' && slowish.kind === 'slap') {
      expect(rl.power).toBeGreaterThan(slowish.power);
      expect(rl.rate).toBeGreaterThan(slowish.rate);
      expect(rl.power).toBeLessThanOrEqual(1);
      expect(slowish.power).toBeGreaterThanOrEqual(0.3);
    }
    // Starting on the body works too (a swipe through them).
    expect(gesture('body', swipe(260, 480, 120, 470, 100)).kind).toBe('slap');
  });
  it('the slap is decided mid-swipe (the hand goes as you swipe, not when you lift)', () => {
    const g = new TouchGesture('face', 260, 300, 0, { w: W, h: H, fight: false });
    expect(g.move(250, 300, 16).kind).toBe('pending');
    expect(g.move(225, 300, 32).kind).toBe('slap');
  });
  it('a hold, then a swipe: its speed is the swipe’s (the hold doesn’t make it soft)', () => {
    const path: [number, number, number][] = [[260, 300, 0], [260, 301, 300], ...swipe(260, 301, 120, 305, 110, 400).slice(1)];
    expect(gesture('face', path)).toMatchObject({ kind: 'slap', side: 'r' });
  });
  it('a flick up is an uppercut; a drag down, or a slow drag, is a look round', () => {
    expect(gesture('face', swipe(195, 340, 190, 230, 100))).toMatchObject({ kind: 'punch', style: 'uppercut' });
    expect(gesture('face', swipe(195, 300, 195, 420, 120)).kind).toBe('look');
    // Slowly across (a quarter of the screen in two seconds): turning the view, not a slap.
    expect(gesture('face', swipe(260, 300, 160, 300, 2000)).kind).toBe('look');
    expect(gesture('face', swipe(195, 340, 190, 250, 2000)).kind).toBe('look');
  });
  it('held and lifted without a gesture: nothing (the hand goes down)', () => {
    expect(gesture('face', [[195, 300, 0], [196, 300, 500], [196, 301, 700]])).toEqual({ kind: 'none' });
    expect(gesture('body', [[195, 480, 0], [196, 480, 600]])).toEqual({ kind: 'none' });
  });
  it('the hand that comes up is the one on the side of the face the finger’s on', () => {
    expect(TouchGesture.readySide(240, 195)).toBe('r');
    expect(TouchGesture.readySide(150, 195)).toBe('l');
  });
});

function ctl(o: { on?: boolean; holding?: boolean; fight?: boolean } = {}) {
  const log: string[] = [];
  const readies: ('l' | 'r' | null)[] = [];
  const f = new TouchFight<string>({
    on: () => o.on ?? true,
    people: () => [{ who: 'sal', body: BODY, depth: 0.8 }],
    size: () => ({ w: W, h: H }),
    fight: () => !!o.fight,
    holding: () => !!o.holding,
    ready: (side) => void readies.push(side),
    slap: (who, side, power) => void log.push(`slap ${who} ${side} ${power > 0.29 ? 'ok' : 'weak'}`),
    punch: (who, style, side) => void log.push(`punch ${who} ${style} ${side}`),
    tap: () => void log.push('tap'),
    release: () => void log.push('release'),
  });
  return { f, log, readies };
}

describe('the finger-fight controller (TouchFight)', () => {
  it('a finger off everyone isn’t taken (it looks round as ever); on someone it is, and the hand comes up', () => {
    const { f, readies } = ctl();
    expect(f.down({ id: 1, x: 20, y: 80, t: 0 })).toBe(false);
    expect(readies).toEqual([]);
    expect(f.down({ id: 2, x: 230, y: 300, t: 0 })).toBe(true);
    expect(readies).toEqual(['r']);
    expect(f.active).toBe(true);
  });
  it('not while it’s off (no hands, seated, VR)', () => {
    const { f } = ctl({ on: false });
    expect(f.down({ id: 1, x: 195, y: 300, t: 0 })).toBe(false);
  });
  it('the hand follows the finger, and goes down on a cancel or a lift with nothing done', () => {
    const { f, readies, log } = ctl();
    f.down({ id: 1, x: 230, y: 300, t: 0 });
    f.move({ id: 1, x: 233, y: 302, t: 40 });
    expect(readies).toEqual(['r', 'r']);
    f.cancel({ id: 1, x: 233, y: 302, t: 60 });
    expect(readies[readies.length - 1]).toBeNull();
    expect(f.active).toBe(false);
    f.down({ id: 2, x: 230, y: 300, t: 100 });
    f.up({ id: 2, x: 231, y: 300, t: 800 });
    expect(readies[readies.length - 1]).toBeNull();
    expect(log).toEqual([]);
  });
  it('a swipe slaps once (later moves and the lift add nothing)', () => {
    const { f, log } = ctl();
    f.down({ id: 1, x: 260, y: 300, t: 0 });
    for (const [x, y, t] of swipe(260, 300, 100, 300, 120).slice(1)) f.move({ id: 1, x, y, t });
    f.up({ id: 1, x: 100, y: 300, t: 140 });
    expect(log).toEqual(['slap sal r ok']);
    expect(f.used).toBe(true);
  });
  it('taps on the face: jabs, the hands taking turns', () => {
    const { f, log } = ctl();
    for (let i = 0; i < 2; i++) {
      f.down({ id: i, x: 195, y: 300, t: i * 500 });
      f.up({ id: i, x: 195, y: 300, t: i * 500 + 80 });
    }
    expect(log).toEqual(['punch sal jab l', 'punch sal jab r']);
  });
  it('a tap on the body talks; with a glass in hand a tap on the face is a tap too', () => {
    const a = ctl();
    a.f.down({ id: 1, x: 200, y: 480, t: 0 });
    a.f.up({ id: 1, x: 200, y: 480, t: 80 });
    expect(a.log).toEqual(['tap']);
    const b = ctl({ holding: true });
    b.f.down({ id: 1, x: 195, y: 300, t: 0 });
    b.f.up({ id: 1, x: 195, y: 300, t: 80 });
    expect(b.log).toEqual(['tap']);
  });
  it('a slow drag hands the finger back to look round', () => {
    const { f, log, readies } = ctl();
    f.down({ id: 1, x: 260, y: 300, t: 0 });
    for (const [x, y, t] of swipe(260, 300, 160, 300, 2000).slice(1)) f.move({ id: 1, x, y, t });
    expect(log).toEqual(['release']);
    expect(readies[readies.length - 1]).toBeNull();
    expect(f.active).toBe(false);
  });
});

// --- The view doesn't turn while a finger's on someone (interaction.ts) ---------------------------

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { pointerLockElement: null, createElement: () => ({ getContext: () => null, style: {} }) };
});

function fakeDom() {
  const on = new Map<string, ((e: unknown) => void)[]>();
  return {
    on,
    addEventListener: (k: string, f: (e: unknown) => void) => on.set(k, [...(on.get(k) ?? []), f]),
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
    style: {},
    fire(k: string, e: Record<string, unknown>) {
      for (const f of on.get(k) ?? []) f({ pointerType: 'touch', movementX: 0, movementY: 0, ...e });
    },
  };
}

describe('a finger on someone doesn’t turn the view (Interaction.claim)', () => {
  it('claimed: no drag look and no tap; released: the drag looks again', async () => {
    vi.resetModules();
    const { Interaction } = await import('../src/client/interaction');
    const dom = fakeDom();
    const renderer = { xr: { getController: () => new THREE.Group(), getControllerGrip: () => new THREE.Group(), getHand: () => new THREE.Group() } };
    const it = new Interaction(dom as never, new THREE.PerspectiveCamera(), renderer as never, new THREE.Group());
    const drags: number[] = [];
    it.onDrag = (dx) => void drags.push(dx);
    let claim = true;
    it.claim = () => claim;
    dom.fire('pointerdown', { pointerId: 1, clientX: 200, clientY: 300 });
    for (let i = 1; i <= 5; i++) dom.fire('pointermove', { pointerId: 1, clientX: 200 - i * 20, clientY: 300, movementX: -20 });
    expect(drags).toEqual([]);
    // Handed back (it was a look round after all): its drag turns the view from here.
    it.release({ pointerId: 1, clientX: 100, clientY: 300 } as PointerEvent);
    dom.fire('pointermove', { pointerId: 1, clientX: 80, clientY: 300, movementX: -20 });
    expect(drags).toEqual([-20]);
    dom.fire('pointerup', { pointerId: 1, clientX: 80, clientY: 300 });
    // Not claimed: an ordinary drag looks.
    claim = false;
    dom.fire('pointerdown', { pointerId: 2, clientX: 200, clientY: 300 });
    for (let i = 1; i <= 3; i++) dom.fire('pointermove', { pointerId: 2, clientX: 200 + i * 10, clientY: 300, movementX: 10 });
    expect(drags.length).toBeGreaterThan(1);
  });
});
