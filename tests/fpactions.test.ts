import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACTS, ActClock, REST_DEPTH, actKeys, clampReach, newPose, restPose, samplePose, type HandAct, type Key } from '../src/client/fpactions';
import { phoneButtons, punchKind, type PhoneCtx } from '../src/client/phonepad';
import { HELD_FIT, heldX, heldY } from '../src/client/heldfit';

/** The view at 1 m for a camera (half width, half height). */
const viewOf = (w: number, h: number) => {
  const aspect = w / h;
  // main.ts fitCamera: 74° across, the vertical clamped to 58..92°.
  const v = THREE.MathUtils.clamp((2 * Math.atan(Math.tan((74 * Math.PI) / 360) / aspect) * 180) / Math.PI, 58, 92);
  const halfH = Math.tan((v * Math.PI) / 360);
  return { halfW: halfH * aspect, halfH, fov: v, aspect };
};

describe('hand moves (fpactions)', () => {
  it('every move lands before it ends, and starts and ends at the base', () => {
    const base = restPose('r', viewOf(390, 844), newPose());
    const keys: Key[] = [];
    for (const kind of Object.keys(ACTS) as HandAct[]) {
      const spec = ACTS[kind];
      expect(spec.contact).toBeGreaterThan(0);
      expect(spec.contact).toBeLessThan(spec.dur);
      const n = actKeys(kind, spec.side, base, new THREE.Vector3(0, -0.1, -0.55), keys);
      expect(keys[0].at).toBe(0);
      expect(keys[n - 1].at).toBeCloseTo(spec.dur, 6);
      for (let i = 1; i < n; i++) expect(keys[i].at).toBeGreaterThanOrEqual(keys[i - 1].at);
      const end = samplePose(keys, n, spec.dur, newPose());
      expect(end.p.distanceTo(base.p)).toBeLessThan(1e-6);
    }
  });

  it('a slap meets the cheek at the moment of contact, swung in from the side', () => {
    const base = restPose('r', viewOf(844, 390), newPose());
    const cheek = new THREE.Vector3(0.04, -0.05, -0.52);
    const keys: Key[] = [];
    const n = actKeys('slap', 'r', base, cheek, keys);
    const at = (t: number) => samplePose(keys, n, t, newPose());
    const hit = at(ACTS.slap.contact);
    expect(hit.p.distanceTo(cheek)).toBeLessThan(0.05);
    // Open hand, palm facing across (to your left) into the face.
    expect(Math.max(...hit.fingers)).toBeLessThan(0.1);
    expect(hit.palm.x).toBeLessThan(-0.8);
    // Wound up out to the right first, then fast across: the last 40 ms cover most of the way in.
    const wind = at(0.17);
    expect(wind.p.x - cheek.x).toBeGreaterThan(0.25);
    const before = at(ACTS.slap.contact - 0.04);
    expect(before.p.distanceTo(cheek)).toBeGreaterThan(0.05);
    // And on through, past the cheek.
    expect(at(ACTS.slap.contact + 0.08).p.x).toBeLessThan(cheek.x - 0.1);
  });

  it('punches: a jab straight in, a hook from the side, an uppercut from below; fists all', () => {
    const base = restPose('l', viewOf(390, 844), newPose());
    const head = new THREE.Vector3(0, -0.02, -0.5);
    const keys: Key[] = [];
    for (const kind of ['jab', 'hook', 'uppercut'] as const) {
      const side = kind === 'jab' ? 'l' : 'r';
      const n = actKeys(kind, side, restPose(side, viewOf(390, 844), newPose()), head, keys);
      const hit = samplePose(keys, n, ACTS[kind].contact, newPose());
      expect(hit.p.distanceTo(head)).toBeLessThan(0.05);
      expect(Math.min(...hit.fingers)).toBeGreaterThan(0.85);
      const wind = samplePose(keys, n, ACTS[kind].contact - 0.08, newPose());
      if (kind === 'hook') expect(wind.p.x).toBeGreaterThan(head.x + 0.1);
      if (kind === 'uppercut') expect(wind.p.y).toBeLessThan(head.y - 0.1);
    }
    void base;
  });

  it('a narrow screen keeps the wind-up nearer the middle (in view)', () => {
    const base = restPose('r', viewOf(390, 844), newPose());
    const t = new THREE.Vector3(0, 0, -0.55);
    const keys: Key[] = [];
    let n = actKeys('slap', 'r', base, t, keys, 1);
    const wide = samplePose(keys, n, 0.17, newPose()).p.x;
    n = actKeys('slap', 'r', base, t, keys, 0.55);
    const narrow = samplePose(keys, n, 0.17, newPose()).p.x;
    expect(narrow).toBeLessThan(wide - 0.1);
  });

  it('the keys are reused frame to frame (no allocation once grown)', () => {
    const base = restPose('r', viewOf(390, 844), newPose());
    const keys: Key[] = [];
    actKeys('handshake', 'r', base, new THREE.Vector3(0, -0.2, -0.5), keys);
    const first = keys.slice();
    actKeys('slap', 'r', base, new THREE.Vector3(0, -0.1, -0.5), keys);
    actKeys('handshake', 'r', base, new THREE.Vector3(0, -0.2, -0.5), keys);
    expect(keys.length).toBe(first.length);
    keys.forEach((k, i) => expect(k).toBe(first[i]));
  });

  for (const [w, h] of [
    [390, 844],
    [844, 390],
    [1920, 1080],
  ]) {
    it(`both hands rest in view at ${w}×${h}`, () => {
      const v = viewOf(w, h);
      const cam = new THREE.PerspectiveCamera(v.fov, v.aspect, 0.03, 100);
      cam.updateMatrixWorld(true);
      for (const side of ['l', 'r'] as const) {
        const r = restPose(side, v, newPose());
        expect(r.p.z).toBeCloseTo(-REST_DEPTH, 6);
        const ndc = r.p.clone().project(cam);
        expect(Math.abs(ndc.x)).toBeLessThan(0.75);
        expect(ndc.y).toBeGreaterThan(-0.95);
        expect(ndc.y).toBeLessThan(-0.3);
        // Right on the right, left on the left; fingers ahead and up.
        expect(Math.sign(r.p.x)).toBe(side === 'r' ? 1 : -1);
        expect(r.fwd.z).toBeLessThan(0);
        expect(r.fwd.y).toBeGreaterThan(0);
      }
    });
  }

  it('reaches only an arm’s length', () => {
    const t = clampReach(new THREE.Vector3(0, 0, -3));
    expect(t.length()).toBeCloseTo(0.72, 6);
    const near = clampReach(new THREE.Vector3(0.1, 0, -0.4));
    expect(near.z).toBe(-0.4);
  });
});

describe('ActClock', () => {
  it('lands the blow once, at contact', () => {
    const c = new ActClock();
    let hits = 0,
      at = -1;
    c.start('slap', 'r', () => {
      hits++;
      at = c.t;
    });
    let t = 0;
    while (c.step(1 / 60)) {
      t += 1 / 60;
      if (t > 5) break;
    }
    expect(hits).toBe(1);
    expect(at).toBeGreaterThanOrEqual(ACTS.slap.contact);
    expect(at).toBeLessThan(ACTS.slap.contact + 1 / 60 + 1e-9);
    expect(c.busy).toBe(false);
  });

  it('a move cut short before its contact still lands, once', () => {
    const c = new ActClock();
    let a = 0,
      b = 0;
    c.start('jab', 'l', () => a++);
    c.step(0.05);
    expect(a).toBe(0);
    c.start('hook', 'r', () => b++);
    expect(a).toBe(1);
    c.stop();
    expect(b).toBe(1);
    c.stop();
    expect(a + b).toBe(2);
  });

  it('with a big frame it still lands (never skipped)', () => {
    const c = new ActClock();
    let hits = 0;
    c.start('grab', 'r', () => hits++);
    c.step(2);
    expect(hits).toBe(1);
    expect(c.busy).toBe(false);
  });
});

describe('phone buttons', () => {
  const ctx = (o: Partial<PhoneCtx>): PhoneCtx => ({ live: true, canJump: true, seated: false, fight: false, facing: false, near: false, see: false, holding: false, use: null, give: false, clinkable: false, grab: false, friend: false, ...o });
  const ids = (o: Partial<PhoneCtx>) => phoneButtons(ctx(o)).map((b) => b.id);

  it('walking about: just jump', () => {
    expect(ids({})).toEqual(['jump']);
    expect(ids({ live: false })).toEqual([]);
  });
  it('face to face: slap and punch; a little further: punch; further still: wave', () => {
    expect(ids({ facing: true, near: true, see: true })).toEqual(['jump', 'slap', 'punch']);
    expect(ids({ near: true, see: true })).toEqual(['jump', 'punch', 'wave']);
    expect(ids({ see: true })).toEqual(['jump', 'wave']);
  });
  it('in a fight: punch and block (and slap up close), no waving', () => {
    expect(ids({ fight: true, see: true, near: true })).toEqual(['jump', 'punch', 'block']);
    expect(ids({ fight: true, facing: true, near: true })).toEqual(['jump', 'punch', 'block', 'slap']);
  });
  it('holding a drink: sip, throw, drop (give when facing someone), cheers by a guest with a glass', () => {
    const b = phoneButtons(ctx({ holding: true, use: 'Sip' }));
    expect(b.map((x) => x.id)).toEqual(['jump', 'use', 'throw', 'drop']);
    expect(b.find((x) => x.id === 'use')!.label).toBe('Sip');
    expect(b.find((x) => x.id === 'drop')!.label).toBe('Drop');
    const g = phoneButtons(ctx({ holding: true, use: 'Sip', give: true, facing: true, clinkable: true }));
    expect(g.find((x) => x.id === 'drop')!.label).toBe('Give');
    // (No punching with a glass in your hand; a slap with the other.)
    expect(g.map((x) => x.id)).toEqual(['jump', 'slap', 'use', 'throw', 'drop', 'cheers']);
    // A thing with no use (a menu): no use button.
    expect(ids({ holding: true, use: null })).toEqual(['jump', 'throw', 'drop']);
  });
  it('grab when the view is on something to pick up (not while holding)', () => {
    expect(ids({ grab: true })).toEqual(['jump', 'grab']);
    expect(ids({ grab: true, holding: true })).toEqual(['jump', 'throw', 'drop']);
  });
  it('a friend close by: high five and fist bump', () => {
    expect(ids({ friend: true, see: true })).toEqual(['jump', 'highfive', 'fistbump', 'wave']);
    expect(ids({ friend: true, fight: true })).toEqual(['jump', 'punch', 'block']);
  });
  it('sitting at a game: no jump, no walking-about punches', () => {
    expect(ids({ seated: true, canJump: false, near: true, see: true })).toEqual([]);
    expect(ids({ seated: true, canJump: false, holding: true, use: 'Sip' })).toEqual(['use', 'throw', 'drop']);
  });
  it('the punch button: tap a jab, swipe up an uppercut, across or hold a hook', () => {
    expect(punchKind(2, -3, 120)).toBe('jab');
    expect(punchKind(5, -60, 150)).toBe('uppercut');
    expect(punchKind(-50, -10, 150)).toBe('hook');
    expect(punchKind(0, 0, 500)).toBe('hook');
  });
});

describe('held things in view on a phone (heldfit)', () => {
  const portrait = { fov: 92, aspect: 390 / 844 } as THREE.PerspectiveCamera;
  const landscape = { fov: 38.3, aspect: 844 / 390 } as THREE.PerspectiveCamera;
  it('only while the hands show', () => {
    HELD_FIT.on = false;
    expect(heldX(portrait, 0.2, -0.42)).toBe(0.2);
    expect(heldY(landscape, -0.2, -0.42)).toBe(-0.2);
  });
  it('pulled in on a narrow screen, up on a short one', () => {
    HELD_FIT.on = true;
    try {
      const x = heldX(portrait, 0.2, -0.42);
      expect(x).toBeGreaterThan(0.05);
      expect(x).toBeLessThan(0.2 * 0.7);
      expect(heldY(portrait, -0.2, -0.42)).toBe(-0.2);
      const y = heldY(landscape, -0.2, -0.42);
      expect(y).toBeGreaterThan(-0.12);
      expect(heldX(landscape, 0.2, -0.42)).toBeGreaterThan(0.18);
    } finally {
      HELD_FIT.on = false;
    }
  });
});
