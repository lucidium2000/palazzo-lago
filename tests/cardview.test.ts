import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CARD_CAP_GLSL, CARD_LOOK, capRadiance, cardMat, cardShader, dealerSpot, HAND_LABEL, handLabelPose, handSpot } from '../src/client/blackjackplay';
import { R, spotAngle, TOP } from '../src/client/pit';
import { boardPos, POT_LABEL, SEAT_LABEL, seatLabelQuad, seatSpot } from '../src/client/pokerplay';
import { PENDANT, PK_TOP, RAIL_A, RAIL_B, SEATS, seatAngle } from '../src/client/pokerroom';
import { BLOOM } from '../src/client/post';
import { installFakeDom } from './helpers/fakedom';

/**
 * Seeing the dealer's cards: from every seat at blackjack and poker (a
 * screen's seated view, a headset seated at 1.15–1.3 m, leaning in, standing
 * at the rail) no label lies over the dealer's cards / the board in your view,
 * and the cards are matte and never bright enough to bloom.
 */

type P2 = [number, number];
const CW = 0.063 / 2,
  CH = 0.088 / 2;

/** Projected (NDC) points and their distances from the eye, through a camera at `eye` looking at `target`. */
function project(eye: THREE.Vector3, target: THREE.Vector3, pts: THREE.Vector3[]): { xy: P2[]; d: number[] } {
  const cam = new THREE.PerspectiveCamera(100, 1, 0.01, 50);
  cam.position.copy(eye);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  const xy: P2[] = [],
    d: number[] = [];
  for (const p of pts) {
    const v = p.clone().applyMatrix4(cam.matrixWorldInverse);
    // Everything we check is in front of the eye.
    expect(v.z).toBeLessThan(-0.05);
    const n = p.clone().project(cam);
    xy.push([n.x, n.y]);
    d.push(eye.distanceTo(p));
  }
  return { xy, d };
}

function hull(P: P2[]): P2[] {
  const s = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P2[] = [],
    up: P2[] = [];
  for (const p of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
    lo.push(p);
  }
  for (const p of s.reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
    up.push(p);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Do two convex polygons overlap (separating axes)? */
function overlap(A: P2[], B: P2[]): boolean {
  for (const P of [A, B])
    for (let i = 0; i < P.length; i++) {
      const a = P[i],
        b = P[(i + 1) % P.length];
      const n = [b[1] - a[1], a[0] - b[0]];
      const span = (Q: P2[]) => Q.map((q) => q[0] * n[0] + q[1] * n[1]);
      const sa = span(A),
        sb = span(B);
      if (Math.max(...sa) < Math.min(...sb) || Math.max(...sb) < Math.min(...sa)) return false;
    }
  return true;
}

/** Does `label` (a quad) cover any of `area` from `eye`: overlapping in view and in front of it? */
function covers(eye: THREE.Vector3, target: THREE.Vector3, label: THREE.Vector3[], area: THREE.Vector3[]): boolean {
  const L = project(eye, target, label),
    A = project(eye, target, area);
  return overlap(hull(L.xy), hull(A.xy)) && Math.min(...L.d) < Math.max(...A.d);
}

/** A flat card's corners (table-local) at a spot and turn. */
function cardCorners([p, ry]: [THREE.Vector3, number]): THREE.Vector3[] {
  return [
    [-CW, -CH],
    [CW, -CH],
    [-CW, CH],
    [CW, CH],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry).add(p));
}

/** A plane (w x h) at `c` turned to face `aim`, as Object3D.lookAt turns the label mesh. */
function facing(c: THREE.Vector3, aim: THREE.Vector3, w: number, h: number): THREE.Vector3[] {
  const o = new THREE.Object3D();
  o.position.copy(c);
  o.lookAt(aim);
  o.updateMatrixWorld();
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [-w / 2, h / 2],
    [w / 2, h / 2],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(o.matrixWorld));
}

/** A billboard (w x h) at `c`, upright and turned to `eye` (pokerplay.ts drawLabels). */
function billboard(c: THREE.Vector3, eye: THREE.Vector3, w: number, h: number): THREE.Vector3[] {
  const f = eye.clone().sub(c);
  const right = new THREE.Vector3(f.z, 0, -f.x).normalize().multiplyScalar(w / 2);
  const up = new THREE.Vector3(0, h / 2, 0);
  return [c.clone().sub(right).add(up), c.clone().add(right).add(up), c.clone().sub(right).sub(up), c.clone().add(right).sub(up)];
}

describe('blackjack: your hand label never covers the dealer’s cards', () => {
  /** Eyes at stool `k` (table-local): out from the centre and up. */
  const eyes = (k: number) => {
    const a = spotAngle(k);
    const at = (r: number, y: number) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    const stool = R + 0.42;
    return {
      'screen, seated': at(stool + 0.05, 1.42),
      'headset seated 1.15 m': at(stool, 1.15),
      'headset seated 1.3 m': at(stool, 1.3),
      'headset leaning in': at(stool - 0.17, 1.15),
      'leaning far in': at(stool - 0.32, 1.1),
      'standing at the rail': at(R + 0.25, 1.65),
      'short, standing': at(R + 0.25, 1.5),
    };
  };
  // Up to six dealer cards in a row.
  const dealerArea = [0, 1, 2, 3, 4, 5].flatMap((j) => cardCorners(dealerSpot(j)));

  it('from every stool and eye height, the label is off the dealer’s cards and your own', () => {
    const hits: string[] = [];
    for (let k = 0; k < 7; k++) {
      const { center, aim } = handLabelPose(k);
      const label = facing(center, aim, HAND_LABEL.w, HAND_LABEL.h);
      // Your cards: one hand of five, or two split hands.
      const mine = [0, 1, 2, 3, 4].flatMap((j) => cardCorners(handSpot(k, 0, j, 1)));
      const split = [0, 1].flatMap((h) => [0, 1, 2, 3].flatMap((j) => cardCorners(handSpot(k, h, j, 2))));
      for (const [name, eye] of Object.entries(eyes(k))) {
        const target = new THREE.Vector3(0.075, TOP, 0.3);
        if (covers(eye, target, label, dealerArea)) hits.push(`stool ${k}, ${name}: dealer's cards`);
        if (covers(eye, target, label, mine)) hits.push(`stool ${k}, ${name}: your cards`);
        if (covers(eye, target, label, split)) hits.push(`stool ${k}, ${name}: your split hands`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('the old spot (6 cm up, halfway to the dealer) did cover them: the check sees it', () => {
    let covered = 0;
    for (let k = 0; k < 7; k++) {
      const a = spotAngle(k);
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const old = facing(u.clone().multiplyScalar(0.43).setY(TOP + 0.06), u.clone().multiplyScalar(1.5).setY(TOP + 0.55), 0.3, 0.066);
      if (covers(eyes(k)['screen, seated'], new THREE.Vector3(0.075, TOP, 0.3), old, dealerArea)) covered++;
    }
    expect(covered).toBeGreaterThanOrEqual(5);
  });

  it('it is big enough to read: about a degree of text from a seated headset', () => {
    const { center } = handLabelPose(3);
    const eye = eyes(3)['headset seated 1.3 m'];
    // The canvas text fills ~42% of the label's height.
    const capDeg = THREE.MathUtils.radToDeg(Math.atan((HAND_LABEL.h * 0.42) / eye.distanceTo(center)));
    expect(capDeg).toBeGreaterThan(0.85);
  });
});

describe('poker: no seat or pot label covers the board', () => {
  const chair = (k: number) => {
    const a = seatAngle(k);
    return new THREE.Vector3(Math.cos(a) * (RAIL_A + 0.4), 0, Math.sin(a) * (RAIL_B + 0.42));
  };
  const eyes = (k: number) => {
    const s = seatSpot(k);
    const at = (fwd: number, y: number) => chair(k).addScaledVector(s.u, -fwd).setY(y);
    return {
      // main.ts pkSeats: eye 1.36, 0.12 in from the chair.
      'screen, seated': at(0.12, 1.36),
      'headset seated 1.15 m': at(0, 1.15),
      'headset seated 1.3 m': at(0.15, 1.3),
      'headset leaning in': at(0.3, 1.15),
    };
  };
  const board = [0, 1, 2, 3, 4].flatMap((i) => cardCorners([boardPos(i), 0]));
  /** A player's two cards, face up on the felt at a showdown. */
  const hole = (k: number) => {
    const s = seatSpot(k);
    return [-1, 1].flatMap((c) => cardCorners([s.o.clone().addScaledVector(s.t, c * 0.018).setY(PK_TOP + 0.0015), Math.atan2(s.u.x, s.u.z)]));
  };

  it('from every chair and eye height: the board, and everyone’s cards at a showdown, stay clear', () => {
    const hits: string[] = [];
    for (let me = 0; me < SEATS; me++)
      for (const [name, eye] of Object.entries(eyes(me))) {
        const target = new THREE.Vector3(0, PK_TOP, -0.05);
        const labels: [string, THREE.Vector3[]][] = [];
        for (let k = 0; k < SEATS; k++) {
          const q = seatLabelQuad(k, eye, k === me);
          labels.push([`seat ${k}'s label`, billboard(q.c, eye, q.w, q.h)]);
        }
        labels.push(['the pot label', billboard(new THREE.Vector3(POT_LABEL.at[0], PK_TOP + POT_LABEL.at[1], POT_LABEL.at[2]), eye, POT_LABEL.w, POT_LABEL.h)]);
        for (const [what, quad] of labels) {
          if (covers(eye, target, quad, board)) hits.push(`chair ${me}, ${name}: ${what} over the board`);
          for (let k = 0; k < SEATS; k++) if (covers(eye, target, quad, hole(k))) hits.push(`chair ${me}, ${name}: ${what} over seat ${k}'s cards`);
        }
      }
    expect(hits).toEqual([]);
  });

  it('the old spot (10 cm up, toward the middle) did cover the board: the check sees it', () => {
    let covered = 0;
    for (let me = 0; me < SEATS; me++) {
      const eye = eyes(me)['screen, seated'];
      for (let k = 0; k < SEATS; k++) {
        const s = seatSpot(k);
        const c = s.o.clone().addScaledVector(s.u, -0.36).setY(PK_TOP + 0.1);
        if (covers(eye, new THREE.Vector3(0, PK_TOP, -0.05), billboard(c, eye, 0.3, 0.042), board)) covered++;
      }
    }
    expect(covered).toBeGreaterThanOrEqual(6);
  });

  it('labels sit on the felt inside the rail, and far ones are drawn larger to read across the table', () => {
    for (let k = 0; k < SEATS; k++) {
      const q = seatLabelQuad(k, eyes((k + 3) % SEATS)['screen, seated'], false);
      // Inside the felt's oval (the rail starts past it).
      expect((q.c.x / 1.17) ** 2 + (q.c.z / 0.6) ** 2).toBeLessThan(1);
      expect(q.c.y - q.h / 2).toBeGreaterThanOrEqual(PK_TOP + SEAT_LABEL.lift - 1e-6);
    }
    const near = seatLabelQuad(2, eyes(3)['screen, seated'], false);
    const far = seatLabelQuad(0, eyes(3)['screen, seated'], false);
    expect(far.w).toBeGreaterThan(near.w);
    expect(far.w).toBeLessThanOrEqual(SEAT_LABEL.w * SEAT_LABEL.max + 1e-9);
  });
});

describe('cards: matte, and never bright enough to bloom', () => {
  beforeAll(() => installFakeDom());

  it('card stock is rough and barely reflective (no clearcoat, no metal)', () => {
    const m = cardMat();
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(m).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(m.roughness).toBeGreaterThanOrEqual(0.7);
    expect(m.roughness).toBeLessThanOrEqual(0.9);
    expect(m.metalness).toBe(0);
    expect(m.envMapIntensity).toBeLessThanOrEqual(0.4);
    expect(m.emissive.getHex()).toBe(0);
    expect(m.map?.anisotropy).toBeGreaterThanOrEqual(4);
  });

  it('the light on a card is capped under the bloom threshold, smoothly', () => {
    expect(CARD_LOOK.maxRadiance).toBeLessThan(BLOOM.threshold);
    // Under the knee, untouched; above, it eases toward the cap and never reaches the threshold.
    expect(capRadiance(0.5)).toBe(0.5);
    let prev = 0;
    for (let l = 0; l <= 40; l += 0.05) {
      const c = capRadiance(l);
      expect(c).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(c).toBeLessThan(BLOOM.threshold);
      prev = c;
    }
    // Under the poker pendant at its old strength the whites were ~1.76 (measured); they're now well under.
    expect(capRadiance(1.76)).toBeLessThan(1.0);
  });

  it('the card shader applies the cap before the colour is written', () => {
    const sh = { vertexShader: '#include <common>\n#include <uv_vertex>', fragmentShader: 'vec3 outgoingLight = vec3(1.0);\n#include <opaque_fragment>' };
    cardShader(sh);
    expect(sh.vertexShader).toContain('attribute float aCell;');
    expect(sh.fragmentShader.indexOf(CARD_CAP_GLSL.trim().split('\n')[0].trim())).toBeGreaterThan(0);
    expect(sh.fragmentShader.indexOf('cardL')).toBeLessThan(sh.fragmentShader.indexOf('#include <opaque_fragment>'));
    const m = cardMat();
    expect(m.onBeforeCompile).toBe(cardShader);
  });

  it('the poker pendant is softer than it was (5: board whites ~1.76 measured, the rail under it shining)', () => {
    expect(PENDANT.intensity).toBeLessThanOrEqual(3);
    // What it still puts on a card under it (~1.25 measured at 3) comes out under the threshold.
    expect(capRadiance(1.25)).toBeLessThan(0.97);
  });
});
