import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { ABOVE, HeadStack, viewAxes } from '../src/client/abovehead';
import { BARS, buildVrMenu, buildVrOrderPad, type DrinkKind } from '../src/client/bar';
import { BOARD, PAD, placeBoard, placePad, rowReserve } from '../src/client/barboard';
import { lagoCounter, roundCounter, type Counter } from '../src/client/barcounter';
import { ChestMic } from '../src/client/chestmic';
import { MoodMarks } from '../src/client/moodmark';
import { INFO } from '../src/client/vrinfo';
import type { CanvasPanel } from '../src/client/panel';
import type { Interactable, SelectEvent } from '../src/client/interaction';

/**
 * The VR drink menu at a bar (barboard.ts): a board over the bartender's head
 * that never covers her face or what floats over her head, from wherever you
 * stand at the counter, however tall you are or sitting; its words as big as
 * before; still something you can order from (point at it, or poke the pad
 * on the counter beside you, which also keeps clear of her face).
 */
describe('the bar menu over her head (barboard.ts)', () => {
  beforeAll(() => installFakeDom());

  const POOL = { x: 28.5, z: -26, r: 2.1 };
  /** The bartender working spot `s`: her Head bone (base of the skull) at `headY`. */
  const bartender = (c: Counter, s: number, headY: number) => {
    const w = c.workAt(s);
    const root = new THREE.Object3D();
    const head = new THREE.Object3D();
    head.position.set(w.x, headY, w.z);
    root.add(head);
    root.updateMatrixWorld(true);
    return { pos: new THREE.Vector3(w.x, 0, w.z), look: { height: headY + ABOVE.crown - 0.06 }, rig: { bones: { Head: head as THREE.Object3D | undefined } }, culled: false, head };
  };
  type Her = ReturnType<typeof bartender>;
  const face = (p: Her) => p.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0));
  const camAt = (eye: THREE.Vector3, look: THREE.Vector3) => {
    const cam = new THREE.PerspectiveCamera(90, 1, 0.03, 100);
    cam.position.copy(eye);
    cam.lookAt(look);
    cam.updateMatrixWorld(true);
    return cam;
  };
  /** The head (with hair) as a ball: its highest point on your screen, and its box. */
  const headBox = (p: Her, cam: THREE.Camera) => {
    const c = p.head.getWorldPosition(new THREE.Vector3());
    c.y += ABOVE.crown - ABOVE.headR;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++)
      for (let j = 0; j < 16; j++) {
        const th = (i / 16) * Math.PI,
          ph = (j / 16) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)).multiplyScalar(ABOVE.headR).add(c).project(cam));
      }
    return { x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), y1: Math.max(...pts.map((q) => q.y)) };
  };
  /** A plane mesh's corners in the room (bottom-left, bottom-right, top-right, top-left). */
  const corners = (m: THREE.Mesh) => {
    m.updateMatrixWorld(true);
    const g = (m.geometry as THREE.PlaneGeometry).parameters;
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => new THREE.Vector3((a * g.width) / 2, (b * g.height) / 2, 0).applyMatrix4(m.matrixWorld));
  };
  const box = (pts: THREE.Vector3[], cam: THREE.Camera) => {
    const q = pts.map((v) => v.clone().project(cam));
    return { x0: Math.min(...q.map((v) => v.x)), x1: Math.max(...q.map((v) => v.x)), y0: Math.min(...q.map((v) => v.y)), y1: Math.max(...q.map((v) => v.y)) };
  };
  const spriteBox = (s: THREE.Sprite, cam: THREE.Camera) => {
    const r = new THREE.Vector3(),
      u = new THREE.Vector3();
    viewAxes(cam, r, u);
    return box([-1, 1].flatMap((a) => [-1, 1].map((b) => s.position.clone().addScaledVector(r, (a * s.scale.x) / 2).addScaledVector(u, (b * s.scale.y) / 2))), cam);
  };
  /** The bottom edge on your screen: its lowest point (sampled along it). */
  const bottomNdc = (m: THREE.Mesh, cam: THREE.Camera) => {
    const [bl, br] = corners(m);
    let low = Infinity;
    for (let i = 0; i <= 20; i++) low = Math.min(low, bl.clone().lerp(br, i / 20).project(cam).y);
    return low;
  };

  /** What the game does: the board, the pad, placed for your eyes. */
  const setUp = (c: Counter, s: number, her: Her, eye: THREE.Vector3, live = 0) => {
    const picked: DrinkKind[] = [];
    let sel = 0;
    const { menu, title } = BARS[c.id];
    const board = buildVrMenu((k) => picked.push(k), () => {}, () => 'status', menu, title, () => sel);
    const at = placeBoard(her, eye, board.pxW, board.pxH, live);
    board.mesh.position.copy(at.pos);
    board.mesh.quaternion.copy(at.quat);
    board.mesh.scale.setScalar((at.mpp * board.pxW) / (board.mesh.geometry as THREE.PlaneGeometry).parameters.width);
    const pad = buildVrOrderPad(menu, { get: () => sel, set: (i) => (sel = i) }, (k) => picked.push(k), () => {});
    pad.mesh.scale.setScalar((PAD.width * 1000) / pad.pxW);
    // (Put down where you are along the counter, as the game does.)
    const pp = placePad(c.padAt(c.spotAt(eye.x, eye.z), PAD.side), eye, (PAD.width * pad.pxH) / pad.pxW);
    pad.mesh.position.copy(pp.pos);
    pad.mesh.quaternion.copy(pp.quat);
    board.mesh.updateMatrixWorld(true);
    pad.mesh.updateMatrixWorld(true);
    return { board, pad, at, picked, menu, sel: () => sel };
  };

  /** Presses a panel the way interaction.ts does: a ray (a laser, or a fingertip pushing in) hits it at a button's middle. */
  const press = (panel: CanvasPanel, id: string, from: (target: THREE.Vector3) => THREE.Vector3) => {
    let item: Interactable | null = null;
    panel.register({ register: (i: Interactable) => (item = i) } as never);
    const b = panel.buttons.find((x) => x.id === id)!;
    const g = (panel.mesh.geometry as THREE.PlaneGeometry).parameters;
    const target = new THREE.Vector3(((b.x + b.w / 2) / panel.pxW - 0.5) * g.width, (0.5 - (b.y + b.h / 2) / panel.pxH) * g.height, 0).applyMatrix4(panel.mesh.matrixWorld);
    const o = from(target);
    const ray = new THREE.Raycaster(o, target.clone().sub(o).normalize());
    const hit = ray.intersectObject(panel.mesh)[0];
    expect(hit).toBeTruthy();
    (item as unknown as Interactable).onSelect!({ hit, source: 'xr', local: new THREE.Vector3() } as SelectEvent);
    return hit;
  };

  // Where you stand (feet, x z) for a spot at each bar, and the bartender's Head bone heights (an average and a tall bartender).
  const lago = lagoCounter();
  const pool = roundCounter('pool', POOL);
  const ring = (a: number, r: number) => [POOL.x + Math.cos(a) * r, POOL.z + Math.sin(a) * r] as const;
  const spots: [string, Counter, number, readonly [number, number]][] = [
    ['Bar Lago, against the counter', lago, 9, [-14.25, 9]],
    ['Bar Lago, a step back', lago, 9, [-13.6, 9]],
    ['Bar Lago, at the edge of where the menu comes up', lago, 9, [-13.05, 9]],
    ['Bar Lago, off to her side', lago, 9.4, [-14.3, 9.0]],
    ['Bar Lago, near the end of the counter', lago, 6.7, [-14.25, 6.7]],
    ['pool bar, against the counter', pool, 1, ring(1, 2.45)],
    ['pool bar, a step back', pool, -2.2, ring(-2.2, 2.95)],
    ['pool bar, at the edge', pool, 0.3, ring(0.3, 3.15)],
  ];
  // Your eyes: seated on a stool, short, standing, tall.
  const eyes: [string, number][] = [
    ['seated', 1.2],
    ['short', 1.45],
    ['standing', 1.65],
    ['tall', 1.92],
  ];

  for (const [where, c, s, feet] of spots)
    for (const [who, eyeY] of eyes)
      for (const headY of [1.5, 1.66])
        it(`${where}, ${who} (eyes ${eyeY} m), her head at ${headY} m: the board is above her head and what's over it, never on her face`, () => {
          const her = bartender(c, s, headY);
          const eye = new THREE.Vector3(feet[0], eyeY, feet[1]);
          // The ear over her (she listens while the menu is up) and a mood mark beside it, as the game draws them.
          const scene = new THREE.Scene();
          const stack = new HeadStack();
          const look = camAt(eye, face(her));
          const mic = new ChestMic(scene, stack);
          const marks = new MoodMarks(scene, stack);
          const d = her.pos.distanceTo(new THREE.Vector3(eye.x, 0, eye.z));
          marks.changed(her, 5, 8, d);
          mic.update(0.1, { p: her, mode: 'dot' }, false, look);
          marks.update(0.3, look);
          const row = stack.row(her);
          const { board, pad, at } = setUp(c, s, her, eye, Math.max(row.ear?.h ?? 0, row.mark?.h ?? 0));
          // Looking at her face, and looking up at the board: on your screen the board's bottom edge is above her head, her ear and the mark.
          for (const cam of [look, camAt(eye, board.mesh.position)]) {
            mic.update(0.1, { p: her, mode: 'dot' }, false, cam);
            marks.update(0.01, cam);
            const low = bottomNdc(board.mesh, cam);
            const head = headBox(her, cam);
            expect(low).toBeGreaterThan(head.y1);
            if (mic.dot.visible) expect(low).toBeGreaterThan(spriteBox(mic.dot, cam).y1);
            const mark = scene.getObjectByName('mood-mark') as THREE.Sprite | undefined;
            if (mark?.visible) expect(low).toBeGreaterThan(spriteBox(mark, cam).y1);
          }
          // The pad on the counter is off her face and head too, wherever you look: every point of it is
          // further from her head's middle (as you see it) than her head (with hair) reaches, with a few degrees to spare.
          const hc = her.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, ABOVE.crown - ABOVE.headR, 0));
          const toHead = hc.clone().sub(eye);
          const headDeg = THREE.MathUtils.radToDeg(Math.asin(Math.min(1, ABOVE.headR / toHead.length())));
          const [p0, p1, , p3] = corners(pad.mesh);
          let nearest = Infinity;
          for (let i = 0; i <= 10; i++)
            for (let j = 0; j <= 10; j++) {
              const q = p0.clone().lerp(p1, i / 10).add(p3.clone().sub(p0).multiplyScalar(j / 10));
              nearest = Math.min(nearest, THREE.MathUtils.radToDeg(q.sub(eye).angleTo(toHead)));
            }
          expect(nearest).toBeGreaterThan(headDeg + 3);
          // In the room: between you and her (so lower than her hair, but over it as you see it), facing you, not up in the ceiling (the pool bar's canopy is at 2.9 m).
          const [bl, , tr] = corners(board.mesh);
          expect(bl.y).toBeGreaterThan(eyeY);
          expect(tr.y).toBeLessThan(2.85);
          const toHer = Math.hypot(her.pos.x - eye.x, her.pos.z - eye.z);
          expect(Math.hypot(at.pos.x - eye.x, at.pos.z - eye.z)).toBeLessThan(toHer);
          const n = new THREE.Vector3(0, 0, 1).applyQuaternion(board.mesh.quaternion);
          expect(n.dot(eye.clone().sub(at.pos).normalize())).toBeGreaterThan(0.999);
          // Its words: the drink names as tall as on the old panel at the counter (1.3°), nothing under the VR text minimum.
          const capDeg = THREE.MathUtils.radToDeg(Math.atan((at.mpp * BOARD.capPx) / at.dist));
          expect(capDeg).toBeCloseTo(BOARD.capDeg, 1);
          expect(capDeg).toBeGreaterThanOrEqual(INFO.capDeg);
          // Not craning your neck back too far: standing, its top is under 60° up (about 50° at the counter); short or seated close to a tall bartender, under 75°.
          expect(at.topDeg).toBeLessThan(eyeY >= 1.6 ? 60 : 75);
        });

  it('standing at Bar Lago: the numbers (for the notes)', () => {
    const her = bartender(lago, 9, 1.5);
    const eye = new THREE.Vector3(-14.25, 1.65, 9);
    const { at } = setUp(lago, 9, her, eye, 0);
    // Her ear/mood row tops out about 14° up; the board's bottom just over it, about a metre off, its top about 50° up.
    expect(at.stackDeg).toBeGreaterThan(10);
    expect(at.stackDeg).toBeLessThan(18);
    expect(at.bottomDeg - at.stackDeg).toBeCloseTo(BOARD.clearDeg, 3);
    expect(at.dist).toBeGreaterThan(0.95);
    expect(at.dist).toBeLessThan(1.15);
    expect(at.topDeg).toBeLessThan(52);
  });

  it('the row reserved over her head is as tall as the ear (grown with distance, pulsing) or a mood mark, whichever is taller', () => {
    expect(rowReserve(1)).toBeCloseTo(0.13 + 0.04 + ABOVE.between, 3);
    expect(rowReserve(4)).toBeGreaterThan(rowReserve(2));
  });

  for (const [where, c, s, feet] of [spots[0], spots[3], spots[4], spots[5]])
    for (const [who, eyeY] of eyes)
      it(`${where}, ${who}: you can still order: point at a drink on the board, or poke the pad beside you`, () => {
        const her = bartender(c, s, 1.5);
        const eye = new THREE.Vector3(feet[0], eyeY, feet[1]);
        const { board, pad, picked, menu, sel } = setUp(c, s, her, eye);
        // A laser from your right hand (in front of you, below your eyes) at the 4th drink.
        const fwd = new THREE.Vector3(her.pos.x - eye.x, 0, her.pos.z - eye.z).normalize();
        const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
        const hand = eye.clone().addScaledVector(fwd, 0.3).addScaledVector(right, 0.18).add(new THREE.Vector3(0, -0.4, 0));
        press(board, 'd3', () => hand);
        expect(picked).toEqual([menu[3]]);
        // The pad: in reach (from your right shoulder, about 0.25 m under your eyes), on your right, and big enough to poke.
        // (To your left near Bar Lago's end: there's no counter to your right.)
        const padAt = pad.mesh.getWorldPosition(new THREE.Vector3());
        const side = c.id === 'lago' && feet[1] < 7 ? -1 : 1;
        const shoulder = eye.clone().addScaledVector(right, side * 0.18).add(new THREE.Vector3(0, -0.25, 0));
        expect(padAt.distanceTo(shoulder)).toBeLessThan(0.75);
        expect(side * padAt.clone().sub(eye).dot(right)).toBeGreaterThan(0.2);
        const mpp = PAD.width / pad.pxW;
        for (const b of pad.buttons) expect(Math.min(b.w, b.h) * mpp).toBeGreaterThan(0.05);
        // Its smallest words (34px italic: 24px caps) about the VR info text's size (1.1°) from where you are, at least 1°
        // (the old panel's smallest were 0.8°); a drink's name (40px: 28px caps) over it.
        const deg = (px: number) => THREE.MathUtils.radToDeg(Math.atan((px * mpp) / padAt.distanceTo(eye)));
        expect(deg(24)).toBeGreaterThanOrEqual(1.0);
        expect(deg(28)).toBeGreaterThanOrEqual(INFO.capDeg);
        // A fingertip pushing into it: › twice, then Order.
        const n = new THREE.Vector3(0, 0, 1).applyQuaternion(pad.mesh.quaternion);
        const poke = (id: string) => press(pad, id, (t) => t.clone().addScaledVector(n, 0.03));
        poke('next');
        poke('next');
        expect(sel()).toBe(2);
        poke('order');
        expect(picked).toEqual([menu[3], menu[2]]);
        poke('prev');
        poke('prev');
        poke('prev');
        expect(sel()).toBe(menu.length - 1);
        // The board lights the drink the pad is on.
        expect(board.buttons.find((b) => b.id === `d${menu.length - 1}`)!.active!()).toBe(true);
        expect(board.buttons.find((b) => b.id === 'd0')!.active!()).toBe(false);
      });

  it("the pad stands on the counter's guest edge, to your right along it (to your left near Bar Lago's end), clear of your own drink", () => {
    const l = lago.padAt(9, PAD.side);
    expect(l.x).toBeCloseTo(-14.75);
    expect(l.z).toBeCloseTo(9 - PAD.side);
    expect(lago.padAt(6.7, PAD.side).z).toBeCloseTo(6.7 + PAD.side);
    expect(Math.abs(l.z - lago.serveAt(9).z)).toBeGreaterThan(0.3);
    for (const a of [0, 1, -2.5]) {
      const p = pool.padAt(a, PAD.side);
      const r = Math.hypot(p.x - POOL.x, p.z - POOL.z);
      expect(r).toBeGreaterThan(2.0);
      expect(r).toBeLessThan(2.3);
      expect(p.distanceTo(pool.serveAt(a))).toBeGreaterThan(0.35);
      // To the right of a guest at angle a facing the middle: (sin a, -cos a).
      const off = p.clone().sub(pool.serveAt(a));
      expect(off.x * Math.sin(a) - off.z * Math.cos(a)).toBeGreaterThan(0.3);
    }
  });
});
