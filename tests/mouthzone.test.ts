import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BRUSH_SPEED, DWELL, depthIn, handTouch, makeContact, makeZone, palmCovers, rearm, stepContact, zoneAt, zoneFromHead, LIP_AHEAD } from '../src/client/mouthzone';

/** Someone facing +z with their lips at (0, 1.6, 0). */
const zone = (open = 0) => zoneAt(new THREE.Vector3(0, 1.6, 0), 0, open, makeZone());
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const FPS = 1 / 72;

/** Steps one contact through a path of [depth, speed] per frame; the frame it fired (or -1). */
function run(path: [number, number][]): number {
  const s = makeContact();
  for (let i = 0; i < path.length; i++) if (stepContact(s, path[i][0], path[i][1], FPS)) return i;
  return -1;
}

describe('the mouth zone', () => {
  it('sits on the lips, a little ahead, across the mouth; an open mouth is a bigger target', () => {
    const z = zone();
    expect(z.c.z).toBeCloseTo(LIP_AHEAD, 5);
    expect(z.a.x).toBeLessThan(0);
    expect(z.b.x).toBeGreaterThan(0);
    expect(depthIn(z, V(0, 1.6, LIP_AHEAD))).toBeCloseTo(1, 5);
    expect(depthIn(z, V(0, 1.6, 0.2))).toBeLessThan(0);
    // A point just outside a closed mouth is inside an open one.
    const p = V(0, 1.6 + 0.03, LIP_AHEAD);
    expect(depthIn(zone(0), p)).toBeLessThan(0);
    expect(depthIn(zone(1), p)).toBeGreaterThan(0);
  });

  it('follows the head bone (turned, moved) and its measured lips', () => {
    const head = new THREE.Matrix4().compose(V(2, 1.5, -1), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2), V(1, 1, 1));
    const z = zoneFromHead(head, V(0, 0.02, 0.11), 0, makeZone());
    // Facing +x now: the lips are 11 cm (plus the lead) toward +x of the head.
    expect(z.fwd.x).toBeCloseTo(1, 5);
    expect(z.c.x).toBeCloseTo(2 + 0.11 + LIP_AHEAD, 4);
    expect(z.c.y).toBeCloseTo(1.52, 4);
  });
});

describe('a deliberate touch, not a brush', () => {
  it('held at the lips a moment counts once (after the dwell), not before', () => {
    const frames = Math.ceil(DWELL / FPS) + 3;
    const at = run(Array.from({ length: frames }, () => [0.4, 0.05] as [number, number]));
    expect(at).toBeGreaterThanOrEqual(Math.floor(DWELL / FPS) - 1);
    // Shorter than the dwell: nothing.
    expect(run(Array.from({ length: Math.floor(DWELL / FPS) - 3 }, () => [0.4, 0.05] as [number, number]))).toBe(-1);
  });

  it('a hand sweeping past through the mouth never counts, however long it spends there', () => {
    expect(run(Array.from({ length: 60 }, () => [0.6, BRUSH_SPEED + 0.3] as [number, number]))).toBe(-1);
    // Reaching past slowly but only grazing for a moment: nothing.
    expect(run([[-0.5, 0.2], [0.1, 0.4], [0.1, 0.4], [-0.3, 0.4], [-1, 0.4]])).toBe(-1);
  });

  it('pushed in deep counts quickly', () => {
    const at = run(Array.from({ length: 20 }, () => [0.9, 0.3] as [number, number]));
    expect(at).toBeGreaterThan(0);
    expect(at * FPS).toBeLessThan(DWELL);
  });

  it('once per entry: it has to come out before it counts again (or be re-armed for another bite)', () => {
    const s = makeContact();
    let n = 0;
    for (let i = 0; i < 200; i++) if (stepContact(s, 0.5, 0, FPS)) n++;
    expect(n).toBe(1);
    // Out for a moment, back in: again.
    for (let i = 0; i < 20; i++) stepContact(s, -1, 0, FPS);
    for (let i = 0; i < 40; i++) if (stepContact(s, 0.5, 0, FPS)) n++;
    expect(n).toBe(2);
    rearm(s);
    for (let i = 0; i < 40; i++) if (stepContact(s, 0.5, 0, FPS)) n++;
    expect(n).toBe(3);
  });
});

describe('fingertip, hand or item', () => {
  const tips = () => [V(0.04, 1.58, 0.05), V(0.0, 1.6, 0.012), V(0.03, 1.62, 0.1), V(0.035, 1.6, 0.12), V(0.04, 1.59, 0.12)];

  it('an index fingertip at the lips is a finger', () => {
    const t = handTouch(zone(), V(0.05, 1.5, 0.15), tips(), [true, true, true, true, true]);
    expect(t?.src).toBe('finger');
  });

  it('a palm over the mouth (fingers across the face) is a hand', () => {
    const z = zone();
    const palm = V(0, 1.6, 0.06);
    expect(palmCovers(z, palm)).toBe(true);
    const across = [V(-0.05, 1.62, 0.05), V(-0.02, 1.64, 0.05), V(0.0, 1.65, 0.05), V(0.02, 1.64, 0.05), V(0.04, 1.63, 0.05)];
    expect(handTouch(z, palm, across, [true, true, true, true, true])?.src).toBe('hand');
  });

  it('a hand behind their head, or a fingertip a few cm off the lips, is nothing', () => {
    const z = zone();
    expect(handTouch(z, V(0, 1.6, -0.12), [V(0, 1.6, -0.06), V(0, 1.6, -0.05)], [true, true])).toBeNull();
    expect(handTouch(z, V(0.2, 1.4, 0.2), [V(0, 1.6, 0.09), V(0, 1.6, 0.1)], [true, true])).toBeNull();
  });

  it('a held thing reaches by its size: a slice of pizza touches before its middle does', () => {
    const z = zone();
    const mid = V(0, 1.6, 0.07);
    expect(depthIn(z, mid)).toBeLessThan(0);
    expect(depthIn(z, mid, 0.05)).toBeGreaterThan(0);
  });
});
