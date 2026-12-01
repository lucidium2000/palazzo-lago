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
