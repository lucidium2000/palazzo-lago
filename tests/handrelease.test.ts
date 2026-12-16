import { describe, expect, it } from 'vitest';
import { Hands } from '../src/client/hands';

/** closeToGrab on a stand-in: one tracked right hand whose curl we set. */
function rig() {
  const hand = { ctrl: { userData: { handedness: 'right', connected: true } as Record<string, unknown> }, held: null as unknown, carried: null as unknown };
  const st = { curl: 0, pinch: false, released: 0 };
  const fake = {
    hands: [hand],
    tracked: () => true,
    handFor: () => hand,
    fingerPose: () => [0, st.curl, st.curl, st.curl, st.curl],
    nearest: () => null,
    tryGrab: () => false,
    pinching: () => st.pinch,
    release: (h: typeof hand) => {
      st.released++;
      h.held = null;
      h.ctrl.userData.given = false;
    },
  };
  const step = (curl: number) => {
    st.curl = curl;
    (Hands.prototype as unknown as { closeToGrab(this: unknown): void }).closeToGrab.call(fake);
  };
  return { hand, st, step };
}

describe('letting go of what you hold (hand tracking)', () => {
  it('a glass handed to an open hand stays put until you close on it, then opening lets go', () => {
    const { hand, st, step } = rig();
    hand.held = {};
    hand.ctrl.userData.given = true;
    for (let i = 0; i < 10; i++) step(0.1);
    expect(st.released).toBe(0);
    step(0.8); // close around it
    expect(st.released).toBe(0);
    step(0.1); // open
    expect(st.released).toBe(1);
    expect(hand.held).toBe(null);
  });

  it('held by a runtime squeeze (no fist or pinch flag): an open hand lets go', () => {
    const { hand, st, step } = rig();
    hand.held = {};
    step(0.8);
    expect(st.released).toBe(0);
    step(0.1);
    expect(st.released).toBe(1);
  });

  it('a pinch still holding on keeps it', () => {
    const { hand, st, step } = rig();
    hand.held = {};
    st.pinch = true;
    step(0.1);
    expect(st.released).toBe(0);
  });
});

/** The same stand-in, with fingers set one by one, tracking that can drop out, and a clock. */
function stickyRig() {
  const hand = { ctrl: { userData: { handedness: 'right', connected: true, isHand: true } as Record<string, unknown> }, held: null as unknown, carried: null as unknown };
  const st = { f: [0, 0.8, 0.8, 0.8, 0.8], pinch: false, live: true, released: 0, t: 100 };
  const fake = {
    hands: [hand],
    tracked: () => st.live,
    handFor: () => hand,
    fingerPose: () => st.f,
    nearest: () => null,
    tryGrab: () => false,
    pinching: () => st.pinch,
    release: (h: typeof hand) => {
      st.released++;
      h.held = null;
      h.ctrl.userData.given = false;
    },
  };
  const proto = Hands.prototype as unknown as { closeToGrab(this: unknown, now: number): void; lostFor(this: unknown, h: unknown, now: number): number };
  /** `s` seconds at 60 frames a second with these finger curls (index..pinky; one number: all four). */
  const hold = (s: number, curl: number | number[]) => {
    st.f = [0, ...(Array.isArray(curl) ? curl : [curl, curl, curl, curl])];
    for (let i = 0; i < Math.round(s * 60); i++) {
      st.t += 1 / 60;
      proto.closeToGrab.call(fake, st.t);
    }
  };
  return { hand, st, hold, lostFor: () => proto.lostFor.call(fake, hand, st.t) };
}

describe('your bag sticks to a tracked hand (Grabbable.sticky)', () => {
  const bag = { sticky: true };

  it('a loosened grip, a half-open hand or one finger still curled never drops it; open flat for a moment does', () => {
    const { hand, st, hold } = stickyRig();
    hand.held = bag;
    hand.ctrl.userData.grabbedByFist = true;
    hold(0.5, 0.8);
    // Loosened (well under the old 0.35 "open"): kept.
    hold(2, 0.32);
    hold(2, [0.2, 0.2, 0.2, 0.6]);
    expect(st.released).toBe(0);
    // Open flat, but only for a flicker (0.2 s), then closed again: kept.
    hold(0.2, 0.05);
    hold(0.1, 0.6);
    expect(st.released).toBe(0);
    // Open flat on purpose, held: let go after ~0.3 s.
    hold(0.25, 0.05);
    expect(st.released).toBe(0);
    hold(0.1, 0.05);
    expect(st.released).toBe(1);
    expect(hand.held).toBe(null);
  });

  it('a pinch-grab that ends is still held; and open but still pinching is not letting go', () => {
    const { hand, st, hold } = stickyRig();
    hand.held = bag;
    hand.ctrl.userData.grabbedBySelect = true;
    st.pinch = true;
    hold(1, 0.1);
    expect(st.released).toBe(0);
    hand.ctrl.userData.grabbedBySelect = false;
    st.pinch = false;
    hold(0.2, 0.4);
    expect(st.released).toBe(0);
  });

  it('lost from tracking it stays held; back within a second it carries on; back after longer, open, it waits for you to close on it', () => {
    const { hand, st, hold, lostFor } = stickyRig();
    hand.held = bag;
    hold(0.2, 0.8);
    st.live = false;
    hold(0.6, 0);
    expect(st.released).toBe(0);
    expect(lostFor()).toBeGreaterThan(0.5);
    st.live = true;
    hold(0.1, 0.8);
    expect(lostFor()).toBe(0);
    // Out of view for three seconds (hand down at your side, walking): still held.
    st.live = false;
    hold(3, 0);
    expect(st.released).toBe(0);
    expect(lostFor()).toBeGreaterThan(2.9);
    // Back open: it's kept until you've closed your hand on it again...
    st.live = true;
    hold(1, 0.05);
    expect(st.released).toBe(0);
    hold(0.2, 0.8);
    // ...then opening out lets go.
    hold(0.4, 0.05);
    expect(st.released).toBe(1);
  });

  it('not sticky: a glass held by a fist survives a blink of tracking, but a hand gone for longer drops it', () => {
    const { hand, st, hold } = stickyRig();
    hand.held = {};
    hand.ctrl.userData.grabbedByFist = true;
    hold(0.2, 0.8);
    hand.ctrl.userData.fistClosed = true;
    st.live = false;
    hold(0.3, 0);
    expect(st.released).toBe(0);
    st.live = true;
    hold(0.1, 0.8);
    st.live = false;
    hold(0.7, 0);
    expect(st.released).toBe(1);
  });
});

describe('your bag sticks to a controller: only the grip let go of for a moment drops it', () => {
  function ctrlRig() {
    const hand = { ctrl: { userData: { handedness: 'right', connected: true } as Record<string, unknown> }, held: null as unknown, carried: null as unknown };
    const st = { released: 0, regrips: 0 };
    const fake = {
      hands: [hand],
      tryGrab: () => false,
      release: (h: typeof hand) => {
        st.released++;
        h.held = null;
      },
    };
    const proto = Hands.prototype as unknown as { squeezeOn(this: unknown, h: unknown): void; squeezeOff(this: unknown, h: unknown, now: number): void; settleGrips(this: unknown, now: number): void };
    hand.held = { sticky: true, regrip: () => st.regrips++ };
    return { hand, st, on: () => proto.squeezeOn.call(fake, hand), off: (t: number) => proto.squeezeOff.call(fake, hand, t), settle: (t: number) => proto.settleGrips.call(fake, t) };
  }

  it('a dip of the grip and squeeze again keeps it; let go for a quarter second drops it', () => {
    const r = ctrlRig();
    r.off(10);
    r.settle(10.1);
    r.on();
    r.settle(10.5);
    expect(r.st.released).toBe(0);
    // (A dip called off isn't a fresh squeeze on it.)
    expect(r.st.regrips).toBe(0);
    r.on();
    expect(r.st.regrips).toBe(1);
    r.off(11);
    r.settle(11.2);
    expect(r.st.released).toBe(0);
    r.settle(11.26);
    expect(r.st.released).toBe(1);
  });

  it('not sticky: the grip let go drops it at once (throws keep their timing)', () => {
    const r = ctrlRig();
    r.hand.held = {};
    r.off(10);
    expect(r.st.released).toBe(1);
  });
});
