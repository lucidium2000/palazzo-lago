import { describe, expect, it } from 'vitest';
import { HINTS, ONBOARD, Onboarding, noteMessage, noteText, type OnboardInput } from '../src/client/onboard';

/** The left hand's two essentials (onboard.ts): noticeable at first, never nagging, learned once. */

const base: OnboardInput = { playing: true, busy: false, usedGoals: false, usedMoney: false, nearTable: false, goalDone: false };

function step(o: Onboarding, seconds: number, i: Partial<OnboardInput> = {}, dt = 0.1) {
  let last = o.update(0, { ...base, ...i });
  for (let t = 0; t < seconds - 1e-9; t += dt) last = o.update(dt, { ...base, ...i });
  return last;
}

describe('onboarding: the watch and the palm', () => {
  it('nothing during the opening, then one note a few seconds after the curb, with both lines', () => {
    const o = new Onboarding();
    expect(step(o, 30, { playing: false }).note).toBeNull();
    expect(step(o, ONBOARD.delay - 0.5).note).toBeNull();
    const s = step(o, 1);
    expect(s.note?.why).toBe('start');
    expect(s.note?.lines.map((l) => l.id)).toEqual(['goals', 'money']);
    // The glows come up with it.
    const g = step(o, 1).glow;
    expect(g.goals).toBeGreaterThan(0.5);
    expect(g.money).toBeGreaterThan(0.5);
  });

  it('is gone within a dozen seconds even if you do nothing', () => {
    const o = new Onboarding();
    step(o, ONBOARD.delay + 0.2);
    expect(o.update(0, base).note).not.toBeNull();
    const s = step(o, ONBOARD.show + ONBOARD.fadeOut + 0.2);
    expect(s.note).toBeNull();
    expect(step(o, 2).glow.goals).toBeLessThan(0.05);
  });

  it('each line is ticked off when you do it, and a learned hint never shows again', () => {
    const o = new Onboarding();
    step(o, ONBOARD.delay + 0.5);
    let s = step(o, 0.2, { usedGoals: true });
    expect(s.note?.lines.find((l) => l.id === 'goals')?.done).toBe(true);
    expect(s.note?.lines.find((l) => l.id === 'money')?.done).toBe(false);
    s = step(o, 1.5);
    // The watch's glow goes once it's done; the palm's stays while its line is up.
    expect(s.glow.goals).toBeLessThan(0.2);
    expect(s.glow.money).toBeGreaterThan(0.5);
    s = step(o, 0.2, { usedMoney: true });
    s = step(o, ONBOARD.doneHold + ONBOARD.fadeOut + 0.3);
    expect(s.note).toBeNull();
    expect(o.finished).toBe(true);
    // Years later, at a table, a goal done: nothing.
    expect(step(o, 600, { nearTable: true, goalDone: true }).note).toBeNull();
    expect(o.log.length).toBe(1);
  });

  it('done during the opening counts (you looked when Mikey said so): only the palm is left to show', () => {
    const o = new Onboarding();
    step(o, 5, { playing: false, usedGoals: true });
    const s = step(o, ONBOARD.delay + 0.5);
    expect(s.note?.lines.map((l) => l.id)).toEqual(['money']);
  });

  it('waits while something else has your attention', () => {
    const o = new Onboarding();
    expect(step(o, 20, { busy: true }).note).toBeNull();
    expect(step(o, 0.2).note).not.toBeNull();
  });

  it('one reminder each at its moment: a table for the palm, a goal done for the watch', () => {
    const o = new Onboarding();
    step(o, ONBOARD.delay + ONBOARD.show + 2);
    expect(step(o, 30).note).toBeNull();
    let s = step(o, 0.2, { nearTable: true });
    expect(s.note?.why).toBe('table');
    expect(s.note?.lines.map((l) => l.id)).toEqual(['money']);
    step(o, ONBOARD.remindShow + 1);
    // Not right after another one.
    expect(step(o, 0.2, { goalDone: true }).note).toBeNull();
    step(o, ONBOARD.gap);
    s = step(o, 0.2, { goalDone: true });
    expect(s.note?.why).toBe('goal');
    expect(s.note?.lines.map((l) => l.id)).toEqual(['goals']);
    step(o, ONBOARD.remindShow + 1);
    // Two showings each at most: never a third.
    expect(step(o, 900, { nearTable: true, goalDone: true }).note).toBeNull();
    expect(o.shows).toEqual({ goals: 2, money: 2 });
  });

  it('with no moment for it, a reminder a couple of minutes later, one hint at a time', () => {
    const o = new Onboarding();
    step(o, ONBOARD.delay + 0.2);
    step(o, ONBOARD.show + 1);
    expect(step(o, ONBOARD.remindAfter - ONBOARD.show - 5).note).toBeNull();
    const s = step(o, 6);
    expect(s.note?.why).toBe('later');
    expect(s.note?.lines.length).toBe(1);
    step(o, 600);
    expect(o.log.map((l) => l.why)).toEqual(['start', 'later', 'later']);
    for (const h of HINTS) expect(o.shows[h]).toBe(ONBOARD.maxShows);
  });

  it('says it short, about the LEFT hand in VR, with the keys and taps on a screen', () => {
    for (const why of ['start', 'goal', 'table', 'later'] as const)
      for (const id of HINTS)
        for (const mode of ['vr', 'desk', 'touch'] as const) {
          const t = noteText(id, mode, why);
          expect(t.length, t).toBeLessThanOrEqual(64);
          if (mode === 'vr') expect(t).toMatch(/left (wrist|palm)/);
        }
    expect(noteText('goals', 'desk', 'start')).toMatch(/press N/);
    expect(noteText('goals', 'touch', 'start')).toMatch(/Objective/);
    expect(noteMessage({ why: 'start', lines: [{ id: 'goals', done: false }, { id: 'money', done: false }] }, 'vr')).toBe('Look at your left wrist: your goals · Turn your left palm up: your money');
  });
});
