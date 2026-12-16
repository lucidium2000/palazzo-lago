import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRIP_HOLD } from '../src/client/posedhand';
import { KIT, PAD, PADS, newHit, newStriker, strike } from '../src/client/party/bandhit';
import { alignQ } from '../src/client/party/bandpose';
import { HELD, newHeldStick, stickFromGrip, stickFromWrist, stickStates, tipOf, type StickState } from '../src/client/party/drumsticks';

/**
 * Your drumsticks in VR (party/drumsticks.ts): where the stick sits in a
 * controller's grip and in a tracked hand, that both feel like the same
 * drummer's grip, who holds them when, and that their tips play the drums.
 */

const deg = (r: number) => (r * 180) / Math.PI;

/**
 * A hand as a drummer holds it over the snare (facing -Z, the world's way
 * forward): knuckles ahead and turned in a little toward the middle, tipped
 * down a touch, the palm down (German grip) or turned in (`roll`, rad: toward
 * American / French). Returns the controller's grip rotation and the tracked
 * wrist joint's for that same hand.
 */
function hand(side: 'left' | 'right', inward = 0.35, down = 0.25, roll = 0) {
  const s = side === 'right' ? 1 : -1;
  // (Facing -Z: the right hand's "in" is -X.)
  const fwd = new THREE.Vector3(-s * Math.sin(inward), 0, -Math.cos(inward)).multiplyScalar(Math.cos(down)).setY(-Math.sin(down)).normalize();
  const palm = new THREE.Vector3(0, -1, 0).applyAxisAngle(fwd, s * roll);
  const grip = alignQ(GRIP_HOLD.fwd(), GRIP_HOLD.palm(side), fwd, palm, new THREE.Quaternion());
  const wrist = alignQ(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), fwd, palm, new THREE.Quaternion());
  return { fwd, palm, grip, wrist };
}

describe('the stick in your hand: a drummer’s grip', () => {
  for (const side of ['left', 'right'] as const) {
    it(`${side}: on a controller, ahead of the knuckles and in toward the middle, a little down, through the fist`, () => {
      const h = hand(side);
      const at = new THREE.Vector3(0.2, 1.0, -0.3);
      const st = stickFromGrip(at, h.grip, newHeldStick());
      // Through the fist (the grip's origin is the palm), the butt sticking out behind it.
      expect(st.fulcrum.distanceTo(at)).toBeLessThan(0.03);
      // Forward of you, ahead of the knuckles (not along the handle straight across the hand).
      expect(-st.dir.z).toBeGreaterThan(0.45);
      expect(st.dir.dot(h.fwd)).toBeGreaterThan(0.45);
      // In toward the middle: the two sticks make a V.
      const inward = side === 'right' ? -st.dir.x : st.dir.x;
      expect(inward).toBeGreaterThan(0.2);
      // Level-ish to down (a stick on the snare from a hand above it), never pointing up at the sky.
      const pitch = deg(Math.asin(st.dir.y));
      expect(pitch).toBeLessThan(5);
      expect(pitch).toBeGreaterThan(-50);
      // Across the palm, roughly in its plane (out between thumb and index, not out of the back of the hand).
      expect(Math.abs(st.dir.dot(h.palm))).toBeLessThan(0.45);
    });

    it(`${side}: with hand tracking, the same stick for the same hand (from the wrist alone)`, () => {
      for (const roll of [0, 0.5]) {
        const h = hand(side, 0.35, 0.25, roll);
        const w = new THREE.Vector3(0.2, 1.0, -0.3);
        const t = stickFromWrist(w, h.wrist, side, newHeldStick());
        // The fulcrum in the fist: ahead of the wrist toward the fingers, a few cm.
        const off = t.fulcrum.clone().sub(w);
        expect(off.dot(h.fwd)).toBeGreaterThan(0.05);
        expect(off.length()).toBeLessThan(0.11);
        // Like the controller's: same hand, same stick, near enough.
        const c = stickFromGrip(w, h.grip, newHeldStick());
        expect(deg(t.dir.angleTo(c.dir))).toBeLessThan(25);
        expect(-t.dir.z).toBeGreaterThan(0.45);
        const inward = side === 'right' ? -t.dir.x : t.dir.x;
        expect(inward).toBeGreaterThan(0.2);
      }
    });
  }

  it('the two hands mirror each other', () => {
    const r = stickFromWrist(new THREE.Vector3(), hand('right').wrist, 'right', newHeldStick());
    const l = stickFromWrist(new THREE.Vector3(), hand('left').wrist, 'left', newHeldStick());
    expect(r.dir.x).toBeCloseTo(-l.dir.x, 5);
    expect(r.dir.y).toBeCloseTo(l.dir.y, 5);
    expect(r.dir.z).toBeCloseTo(l.dir.z, 5);
  });

  it('its tip is the stick’s length past the butt, the fulcrum a third of the way up', () => {
    const h = hand('right');
    const st = stickFromGrip(new THREE.Vector3(0, 1, 0), h.grip, newHeldStick());
    const tip = tipOf(st, new THREE.Vector3());
    expect(tip.distanceTo(st.fulcrum)).toBeCloseTo(HELD.len - HELD.fulcrum, 6);
    expect(HELD.fulcrum / HELD.len).toBeGreaterThan(0.2);
    expect(HELD.fulcrum / HELD.len).toBeLessThan(0.4);
  });
});

describe('who holds the sticks', () => {
  const step = (prev: StickState[], o: { atDrums: boolean; hand?: boolean[]; busy?: boolean[]; far?: boolean }) => stickStates(prev, { atDrums: o.atDrums, hand: o.hand ?? [true, true], busy: o.busy ?? [false, false], far: o.far ?? false }, [prev[0], prev[1]]);
  it('sitting at the drums puts one in each hand; leaving puts them back on the snare', () => {
    let s: StickState[] = ['down', 'down'];
    s = step(s, { atDrums: true });
    expect(s).toEqual(['auto', 'auto']);
    s = step(s, { atDrums: true });
    expect(s).toEqual(['auto', 'auto']);
    s = step(s, { atDrums: false });
    expect(s).toEqual(['down', 'down']);
  });
  it('a hand holding something else gets no stick; a lost hand drops its stick', () => {
    let s = step(['down', 'down'], { atDrums: true, busy: [true, false] });
    expect(s).toEqual(['down', 'auto']);
    s = step(s, { atDrums: true, hand: [true, false] });
    expect(s).toEqual(['auto', 'down']);
  });
  it('a picked-up stick stays in your hand off the throne, until you walk off with it', () => {
    let s: StickState[] = ['picked', 'down'];
    s = step(s, { atDrums: false });
    expect(s).toEqual(['picked', 'down']);
    // Sitting down with it: the other hand gets one too.
    s = step(s, { atDrums: true });
    expect(s).toEqual(['picked', 'auto']);
    s = step(s, { atDrums: false, far: true });
    expect(s).toEqual(['down', 'down']);
  });
});

describe('the stick’s tip plays the drums', () => {
  it('a stroke down through the snare (swept: even between two frames) is a hit, as hard as it was fast', () => {
    const h = hand('right', 0.2, 0.2);
    const snare = PADS[PAD.snare];
    const st = newHeldStick();
    const striker = newStriker(false);
    const out = newHit();
    // Hold the hand so the tip is 12 cm over the snare's middle, then 3 cm under it a frame later.
    const tipAt = (dy: number) => {
      const s0 = stickFromGrip(new THREE.Vector3(), h.grip, st);
      const tip0 = tipOf(s0, new THREE.Vector3());
      const want = new THREE.Vector3(KIT.snare.x, KIT.snare.y + dy, KIT.snare.z);
      return stickFromGrip(want.sub(tip0), h.grip, st);
    };
    const dt = 1 / 72;
    tipOf(tipAt(0.12), new THREE.Vector3());
    let t = tipOf(tipAt(0.12), new THREE.Vector3());
    strike(striker, true, t.x, t.y, t.z, dt, 0, out);
    t = tipOf(tipAt(-0.03), new THREE.Vector3());
    strike(striker, true, t.x, t.y, t.z, dt, dt, out);
    expect(out.pad).toBe(PAD.snare);
    expect(out.vel).toBeGreaterThan(0.5);
    void snare;
  });
});
