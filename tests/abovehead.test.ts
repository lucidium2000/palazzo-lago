import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { ABOVE, HeadStack, captionPoint, stackBase, stackLayout, viewAxes } from '../src/client/abovehead';
import { ChestMic } from '../src/client/chestmic';
import { MARK, MoodMarks } from '../src/client/moodmark';

/** What floats over heads (abovehead.ts): words above the head as you see it, never on the face; ear, mood mark and words apart. */
describe('over their heads (abovehead.ts)', () => {
  beforeAll(() => installFakeDom());

  /** Someone `d` m in front of you with their Head bone (base of the skull) at `headY`. */
  const person = (d: number, headY: number, seated = false) => {
    const root = new THREE.Object3D();
    const head = new THREE.Object3D();
    head.position.set(0, headY, -d);
    root.add(head);
    root.updateMatrixWorld(true);
    return { pos: new THREE.Vector3(0, 0, -d), look: { height: 1.8 }, seated, rig: { bones: { Head: head as THREE.Object3D | undefined } }, culled: false, head };
  };
  /** You at `eyeY`, looking at their face (a little over the Head bone). */
  const view = (eyeY: number, p: ReturnType<typeof person>) => {
    const cam = new THREE.PerspectiveCamera(62, 1.4, 0.03, 100);
    cam.position.set(0, eyeY, 0);
    cam.lookAt(p.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0)));
    cam.updateMatrixWorld(true);
    return cam;
  };
  const ndcY = (v: THREE.Vector3, cam: THREE.Camera) => v.clone().project(cam).y;
  /** The top of their head (with hair) on your screen: the highest point of the head ball. */
  const headTopNdc = (p: ReturnType<typeof person>, cam: THREE.Camera) => {
    const c = p.head.getWorldPosition(new THREE.Vector3());
    c.y += ABOVE.crown - ABOVE.headR;
    let top = -Infinity;
    for (let i = 0; i <= 24; i++)
      for (let j = 0; j < 24; j++) {
        const th = (i / 24) * Math.PI,
          ph = (j / 24) * Math.PI * 2;
        const q = new THREE.Vector3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)).multiplyScalar(ABOVE.headR).add(c);
        top = Math.max(top, ndcY(q, cam));
      }
    return top;
  };
  /** A sprite's box on screen (NDC), drawn the way three.js draws sprites (along your view's right and up). */
  const rect = (s: THREE.Sprite, cam: THREE.Camera) => {
    const r = new THREE.Vector3(),
      u = new THREE.Vector3();
    viewAxes(cam, r, u);
    const pts = [-1, 1].flatMap((a) => [-1, 1].map((b) => s.position.clone().addScaledVector(r, a * (s.scale.x / 2)).addScaledVector(u, b * (s.scale.y / 2)).project(cam)));
    return { x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) };
  };
  /** The words' box: bottom-centre at `at`, w × h (m). */
  const captionRect = (at: THREE.Vector3, w: number, h: number, cam: THREE.Camera) => {
    const s = new THREE.Sprite();
    s.scale.set(w, h, 1);
    const u = new THREE.Vector3();
    viewAxes(cam, new THREE.Vector3(), u);
    s.position.copy(at).addScaledVector(u, h / 2);
    return rect(s, cam);
  };
  const overlap = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

  // [what, distance (m), their Head bone (m), your eyes (m)]
  const cases: [string, number, number, number, boolean?][] = [
    ['near (1 m), your height', 1, 1.55, 1.65],
    ['very near (0.5 m), your height', 0.5, 1.55, 1.65],
    ['far (3 m)', 3, 1.55, 1.65],
    ['far (6 m)', 6, 1.55, 1.65],
    ['tall (2 m) and close, you short (seated player / shorter)', 0.7, 1.82, 1.45],
    ['tall and very close, you seated', 0.45, 1.82, 1.15],
    ['seated speaker, you standing over them', 1, 1.08, 1.65, true],
    ['seated speaker, far', 3, 1.08, 1.65, true],
  ];

  for (const [what, d, headY, eyeY, seated] of cases) {
    it(`the words' bottom edge is above their head on your screen: ${what}`, () => {
      const p = person(d, headY, seated);
      const cam = view(eyeY, p);
      const at = captionPoint(p, cam, new THREE.Vector3(), new HeadStack());
      const top = headTopNdc(p, cam);
      expect(ndcY(at, cam)).toBeGreaterThan(top);
      // Clear of it by a margin (not just touching the hair), and above their hair in the room too.
      expect(at.y).toBeGreaterThanOrEqual(headY + ABOVE.crown + ABOVE.gap - 1e-6);
      // Not floating off far above them either.
      expect(at.y).toBeLessThanOrEqual(headY + ABOVE.crown + ABOVE.maxLift + 1e-6);
      // Their face (eyes and mouth) is under the words.
      const face = p.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0.09));
      expect(ndcY(at, cam)).toBeGreaterThan(ndcY(face, cam) + 0.05);
    });
  }

  it('looking up at someone tall up close, the words rise with the top of their head (not a fixed height)', () => {
    const p = person(0.45, 1.82);
    const cam = view(1.15, p);
    const close = stackBase(p, cam.position, new THREE.Vector3()).y;
    const p2 = person(3, 1.82);
    const far = stackBase(p2, view(1.15, p2).position, new THREE.Vector3()).y;
    expect(close).toBeGreaterThan(far + 0.05);
    // Level with them a few metres off: just over the hair.
    const p3 = person(3, 1.55);
    expect(stackBase(p3, view(1.65, p3).position, new THREE.Vector3()).y).toBeCloseTo(1.55 + ABOVE.crown + ABOVE.gap, 2);
  });

  it('without bones: over their height (standing) or a seated head', () => {
    const cam = new THREE.Vector3(0, 1.65, 0);
    const standing = stackBase({ pos: new THREE.Vector3(0, 0, -3), look: { height: 1.8 }, rig: null }, cam, new THREE.Vector3());
    expect(standing.y).toBeGreaterThan(1.8);
    const seated = stackBase({ pos: new THREE.Vector3(0, 0, -3), look: { height: 1.8 }, seated: true, rig: null }, cam, new THREE.Vector3());
    expect(seated.y).toBeGreaterThan(1.42);
    expect(seated.y).toBeLessThan(1.65);
  });

  it('the layout: ear centred, mood mark beside it, the words above both', () => {
    const ear = { w: 0.1, h: 0.12 };
    const mark = { w: 0.13, h: 0.17 };
    const l = stackLayout({ ear, mark });
    expect(l.ear).toEqual({ x: 0, y: 0.06 });
    expect(l.mark!.x).toBeCloseTo(0.05 + ABOVE.between + 0.065, 6);
    expect(l.caption).toBeCloseTo(0.17 + ABOVE.between, 6);
    expect(stackLayout({}).caption).toBe(0);
    expect(stackLayout({ mark }).mark!.x).toBe(0);
  });

  for (const [what, d, headY, eyeY] of [
    ['near (1 m)', 1, 1.55, 1.65],
    ['far (3 m)', 3, 1.55, 1.65],
    ['far (6 m; the ear has grown)', 6, 1.55, 1.65],
    ['tall and close, looking up', 0.6, 1.82, 1.4],
    ['seated, looking down', 1, 1.08, 1.65],
  ] as [string, number, number, number][]) {
    it(`ear, mood mark and words never overlap each other or the head: ${what}`, () => {
      const scene = new THREE.Scene();
      const stack = new HeadStack();
      const p = person(d, headY);
      const cam = view(eyeY, p);
      const mic = new ChestMic(scene, stack);
      const marks = new MoodMarks(scene, stack);
      // A frame as the game runs them: the words (last frame's stack), the ear, the marks.
      expect(marks.changed(p, 5, 8, d)).toBe(true);
      expect(mic.update(0.1, { p, mode: 'dot' }, false, cam)).toBe(true);
      marks.update(0.3, cam);
      const at = captionPoint(p, cam, new THREE.Vector3(), stack);
      const ear = rect(mic.dot, cam);
      const mark = rect(scene.getObjectByName('mood-mark') as THREE.Sprite, cam);
      // A one-line bubble (dialogue.ts's size: about 0.9 × 0.22 m).
      const words = captionRect(at, 0.9, 0.22, cam);
      expect(overlap(ear, mark)).toBe(false);
      expect(overlap(ear, words)).toBe(false);
      expect(overlap(mark, words)).toBe(false);
      const top = headTopNdc(p, cam);
      expect(ear.y0).toBeGreaterThan(top);
      expect(mark.y0).toBeGreaterThan(top);
      expect(words.y0).toBeGreaterThan(top);
      // The mark as it rises (the end of its life) still clears the words.
      marks.update(MARK.show - 0.31, cam);
      const markLate = scene.getObjectByName('mood-mark') as THREE.Sprite | undefined;
      if (markLate) expect(overlap(rect(markLate, cam), words)).toBe(false);
    });
  }

  it("the speak pill (wider) and a mood mark sit side by side; the words go above; once they're gone the words come back down", () => {
    const scene = new THREE.Scene();
    const stack = new HeadStack();
    const p = person(1.2, 1.55);
    const cam = view(1.65, p);
    const mic = new ChestMic(scene, stack);
    const marks = new MoodMarks(scene, stack);
    marks.changed(p, 5, 3, 1.2);
    mic.update(0.1, { p, mode: 'speak' }, false, cam);
    marks.update(0.2, cam);
    const pill = rect(mic.pill, cam);
    const mark = rect(scene.getObjectByName('mood-mark') as THREE.Sprite, cam);
    expect(overlap(pill, mark)).toBe(false);
    const high = captionPoint(p, cam, new THREE.Vector3(), stack).y;
    expect(overlap(captionRect(captionPoint(p, cam, new THREE.Vector3(), stack), 0.9, 0.22, cam), pill)).toBe(false);
    mic.update(0.1, null, false, cam);
    marks.update(MARK.show, cam);
    const low = captionPoint(p, cam, new THREE.Vector3(), stack).y;
    expect(low).toBeLessThan(high - 0.05);
  });
});
