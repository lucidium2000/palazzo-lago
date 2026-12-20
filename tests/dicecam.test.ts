import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CrapsGame, type RollResult } from '../src/rules/craps';
import { cocked, DICECAM, DiceCam, diceCallout, type DiceCamTable } from '../src/client/craps/dicecam';
import { DIE, faceFix, FACE_NORMALS, poseAt, simulateThrow, type DieFrame } from '../src/client/craps/dicesim';
import { BED } from '../src/client/craps/felt';

type R = Pick<RollResult, 'dice' | 'comeOut' | 'pointBefore' | 'pointAfter' | 'sevenOut' | 'pointMade'>;
const roll = (dice: [number, number], o: Partial<R> = {}): R => ({ dice, comeOut: false, pointBefore: 6, pointAfter: 6, sevenOut: false, pointMade: false, ...o });

/** Plays the dice through the real game (so comeOut/point/sevenOut are what the table would say). */
function play(...rolls: [number, number][]): RollResult {
  const sink = { credit() {}, debit() {}, countRound() {}, canAfford: () => true, balance: 1e9 } as never;
  const g = new CrapsGame(sink);
  let r!: RollResult;
  for (const d of rolls) r = g.resolve(d);
  return r;
}

describe('dice cam: the call on the card', () => {
  it('hard ways and easy ones', () => {
    expect(diceCallout(roll([3, 3])).title).toBe('HARD 6');
    expect(diceCallout(roll([2, 2])).text).toBe('4 \u2014 HARD 4');
    expect(diceCallout(roll([5, 3])).text).toBe('8 \u2014 EASY EIGHT');
    expect(diceCallout(roll([6, 4])).title).toBe('EASY TEN');
    expect(diceCallout(roll([4, 5])).title).toBe('NINE');
  });
  it('craps 2, 3, 12 and yo 11', () => {
    expect(diceCallout(play([1, 1]))).toMatchObject({ total: 2, title: 'ACES', outcome: 'CRAPS! Line away' });
    expect(diceCallout(play([1, 2]))).toMatchObject({ total: 3, title: 'ACE-DEUCE' });
    expect(diceCallout(play([6, 6]))).toMatchObject({ total: 12, title: 'BOXCARS' });
    expect(diceCallout(play([5, 6])).text).toBe('11 \u2014 YO!');
    expect(diceCallout(play([5, 6])).outcome).toMatch(/WINNER/);
    // Mid-hand an 11 is still yo, but not a line winner.
    expect(diceCallout(play([4, 4], [5, 6]))).toMatchObject({ title: 'YO!', outcome: 'Point is 8' });
    expect(diceCallout(play([4, 4], [1, 1])).outcome).toBe('CRAPS');
  });
  it('a natural 7 on the come-out vs a seven out', () => {
    const natural = diceCallout(play([3, 4]));
    expect(natural).toMatchObject({ total: 7, title: 'SEVEN' });
    expect(natural.outcome).toMatch(/WINNER/);
    const out = diceCallout(play([4, 4], [3, 4]));
    expect(out.text).toBe('7 \u2014 SEVEN OUT');
    expect(out.outcome).not.toMatch(/WINNER/);
  });
  it('setting and making the point', () => {
    expect(diceCallout(play([4, 2])).outcome).toBe('POINT IS 6');
    const made = diceCallout(play([4, 2], [3, 3]));
    expect(made.title).toBe('HARD 6');
    expect(made.outcome).toMatch(/POINT MADE/);
  });
  it('no roll', () => {
    expect(diceCallout(roll([3, 4]), true)).toMatchObject({ title: 'NO ROLL', text: 'NO ROLL' });
  });
});

/** A table with two dice resting on its felt (table-local), somewhere in the room. */
function table(at = new THREE.Vector3(10, 0, 0), q?: [THREE.Quaternion, THREE.Quaternion]): DiceCamTable {
  const group = new THREE.Group();
  group.position.copy(at);
  group.rotation.y = 0.7;
  const geo = new THREE.BoxGeometry(DIE, DIE, DIE);
  const mat = new THREE.MeshBasicMaterial();
  const dice = [0, 1].map((i) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(-0.6 + i * 0.07, 0.72 + DIE / 2, -0.2 + i * 0.03);
    if (q) m.quaternion.copy(q[i]);
    group.add(m);
    return m;
  });
  const felt = new THREE.Mesh(new THREE.PlaneGeometry(BED.w, BED.d), mat);
  felt.rotation.x = -Math.PI / 2;
  felt.position.y = 0.721;
  group.add(felt);
  group.updateMatrixWorld(true);
  return { group, diceMeshes: dice, feltMesh: felt };
}

describe('dice cam: when it shows', () => {
  const fake = () => {
    const calls: THREE.Camera[] = [];
    return { calls, r: { domElement: null as unknown as HTMLCanvasElement, render: (_s: THREE.Scene, c: THREE.Camera) => void calls.push(c) } };
  };

  it('shows on the dice coming to rest, with their faces, total and call, then hides', () => {
    const f = fake();
    const cam = new DiceCam({ doc: null, makeRenderer: () => f.r });
    const t = table();
    expect(cam.show(play([4, 4], [5, 3]), t, { feet: new THREE.Vector3(11, 0, 1.5) })).toBe(true);
    expect(cam.current).toMatchObject({ dice: [5, 3], total: 8, title: 'EASY EIGHT' });
    expect(cam.visible).toBe(true);
    // Drawn once, at rest (not every frame).
    expect(f.calls.length).toBe(1);
    for (let i = 0; i < Math.round(DICECAM.hold * 60) - 2; i++) cam.update(1 / 60);
    expect(cam.opacity).toBe(1);
    expect(f.calls.length).toBe(1);
    for (let i = 0; i < 20; i++) cam.update(1 / 60);
    expect(cam.opacity).toBeGreaterThan(0);
    expect(cam.opacity).toBeLessThan(1);
    for (let i = 0; i < Math.round(DICECAM.fade * 60) + 5; i++) cam.update(1 / 60);
    expect(cam.visible).toBe(false);
    expect(cam.current).toBeNull();
  });

  it('frames both dice in its camera', () => {
    const f = fake();
    const cam = new DiceCam({ doc: null, makeRenderer: () => f.r });
    const t = table();
    cam.show(roll([2, 5]), t, { feet: new THREE.Vector3(10, 0, 1) });
    const c = f.calls[0] as THREE.PerspectiveCamera;
    for (const d of t.diceMeshes) {
      // Table-local: the close-up's scene is the table's frame.
      const ndc = d.position.clone().project(c);
      expect(Math.abs(ndc.x)).toBeLessThan(0.9);
      expect(Math.abs(ndc.y)).toBeLessThan(0.9);
      expect(ndc.z).toBeLessThan(1);
    }
    // Close: the dice are a good part of the picture (not specks).
    const a = t.diceMeshes[0].position.clone().project(c),
      b = t.diceMeshes[1].position.clone().project(c);
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(0.6);
  });

  it('dice rolled apart: a close-up of each, side by side', () => {
    const f = fake();
    const rects: unknown[] = [];
    const r = { ...f.r, render: (s: THREE.Scene, c: THREE.Camera, rect?: unknown) => (f.r.render(s, c), rects.push(rect)) };
    const cam = new DiceCam({ doc: null, makeRenderer: () => r });
    const t = table();
    t.diceMeshes[1].position.x += 0.5;
    cam.show(roll([6, 1]), t, { feet: new THREE.Vector3(10, 0, 1) });
    expect(f.calls.length).toBe(2);
    expect(rects.every(Boolean)).toBe(true);
    const seen = t.diceMeshes.map((d) => f.calls.findIndex((c) => {
      const n = d.position.clone().project(c as THREE.PerspectiveCamera);
      return Math.abs(n.x) < 0.3 && Math.abs(n.y) < 0.3 && n.z < 1;
    }));
    expect([...seen].sort()).toEqual([0, 1]);
  });

  it('not for rolls far away; yes for the table you play, wherever you stand', () => {
    const cam = new DiceCam({ doc: null, makeRenderer: null });
    const t = table(new THREE.Vector3(10, 0, 0));
    expect(cam.show(roll([1, 2]), t, { feet: new THREE.Vector3(10 + DICECAM.range + 2, 0, 0) })).toBe(false);
    expect(cam.visible).toBe(false);
    expect(cam.show(roll([1, 2]), t, { feet: new THREE.Vector3(10 + DICECAM.range - 0.5, 0, 0) })).toBe(true);
    cam.hide();
    expect(cam.show(roll([1, 2]), t, { feet: new THREE.Vector3(40, 0, 0), atTable: true })).toBe(true);
    // No renderer here: still the total and the call.
    expect(cam.current?.total).toBe(3);
  });

  it('cocked dice: no roll', () => {
    const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 4);
    const cam = new DiceCam({ doc: null, makeRenderer: null });
    cam.show(roll([3, 4]), table(undefined, [lean, new THREE.Quaternion()]), { feet: new THREE.Vector3(10, 0, 0) });
    expect(cam.current?.title).toBe('NO ROLL');
  });

  it('dice the table throws always rest flat (never called no roll)', () => {
    const pose: [DieFrame, DieFrame] = [
      { p: new THREE.Vector3(), q: new THREE.Quaternion() },
      { p: new THREE.Vector3(), q: new THREE.Quaternion() },
    ];
    for (let s = 0; s < 40; s++) {
      const plan = simulateThrow({ bed: { hx: BED.w / 2, hz: BED.d / 2 }, seed: 1000 + s * 7919, from: new THREE.Vector3(1.2, 0.28, BED.d / 2 - 0.12) });
      poseAt(plan, plan.duration + 0.15, pose);
      for (let i = 0; i < 2; i++) {
        const v = 1 + ((s + i) % 6);
        const q = pose[i].q.clone().multiply(faceFix(plan.upLocal[i], v));
        expect(cocked(q)).toBe(false);
        // And the face the card names is the one up.
        const up = FACE_NORMALS[v].clone().applyQuaternion(q);
        expect(up.y).toBeGreaterThan(0.8);
      }
    }
  });
});
