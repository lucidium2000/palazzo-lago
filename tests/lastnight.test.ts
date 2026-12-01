import { describe, expect, it } from 'vitest';
import { apply, COUNTERS, dawn, ending, freshState, KEEPSAKES, nextHint, readState, ROOMS, SECRETS, SIGN_AFTER, type StoryEvent, type StoryState } from '../src/client/lastnight/story';

/**
 * The Last Night is open world first: nothing happens until the player starts
 * it, rooms can be done in any order, and there's no clock.
 */

const started = (): StoryState => ({ ...freshState(), started: true });
const run = (s: StoryState, ...es: StoryEvent[]) => es.reduce((st, e) => apply(st, e).state, s);

describe('open world until you start it', () => {
  it('ignores everything before the night is started', () => {
    const s = freshState();
    for (const e of [{ kind: 'checkin' }, { kind: 'round' }, { kind: 'strike' }] as StoryEvent[]) {
      const o = apply(s, e);
      expect(o.earned).toBeNull();
      expect(o.state).toBe(s);
    }
    expect(dawn(s)).toBe(0);
  });

  it('ignores everything while paused, and after the end', () => {
    expect(apply({ ...started(), paused: true }, { kind: 'checkin' }).earned).toBeNull();
    expect(apply({ ...started(), ended: true }, { kind: 'checkin' }).earned).toBeNull();
  });
});

describe('keepsakes', () => {
  it('each room once, in any order', () => {
    let s = started();
    let o = apply(s, { kind: 'round' });
    expect(o.earned).toBe('bar');
    s = o.state;
    o = apply(s, { kind: 'round' });
    expect(o.earned).toBeNull();
    o = apply(s, { kind: 'checkin' });
    expect(o.earned).toBe('lobby');
  });

  it('either way into a room counts', () => {
    expect(apply(started(), { kind: 'claw' }).earned).toBe('arcade');
    expect(apply(started(), { kind: 'highScore' }).earned).toBe('arcade');
    expect(apply(started(), { kind: 'pokerHand', won: false, showdown: true }).earned).toBe('poker');
    expect(apply(started(), { kind: 'pokerHand', won: false, showdown: false }).earned).toBeNull();
    expect(apply(started(), { kind: 'slotBonus' }).earned).toBe('roulette');
  });

  it('the boutique wants shades and a hat at once', () => {
    expect(apply(started(), { kind: 'wearing', shades: true, hat: false }).earned).toBeNull();
    expect(apply(started(), { kind: 'wearing', shades: true, hat: true }).earned).toBe('boutique');
  });

  it('the food court wants a bite from all four counters, remembered across bites', () => {
    let s = started();
    for (const c of COUNTERS.slice(0, 3)) {
      const o = apply(s, { kind: 'ate', counter: c });
      expect(o.earned).toBeNull();
      expect(o.newCounter).toBe(c);
      s = o.state;
    }
    expect(apply(s, { kind: 'ate', counter: 'pizza' }).newCounter).toBeNull();
    expect(apply(s, { kind: 'ate', counter: 'gelato' }).earned).toBe('food');
  });

  it('the sign comes down only once the sky has started to lighten', () => {
    let s = started();
    expect(apply(s, { kind: 'outFront' }).earned).toBeNull();
    const es: StoryEvent[] = [{ kind: 'checkin' }, { kind: 'round' }, { kind: 'strike' }, { kind: 'shot' }, { kind: 'claw' }, { kind: 'pianoTip' }, { kind: 'rouletteWin' }, { kind: 'suiteWindow' }];
    s = run(s, ...es.slice(0, SIGN_AFTER - 1));
    expect(apply(s, { kind: 'outFront' }).earned).toBeNull();
    s = run(s, es[SIGN_AFTER - 1]);
    expect(apply(s, { kind: 'outFront' }).earned).toBe('sign');
  });
});

describe('the sky and the ending follow the keepsakes, not a clock', () => {
  it('dawn rises with rooms kept; secrets do not move it', () => {
    let s = started();
    expect(dawn(s)).toBe(0);
    s = run(s, { kind: 'checkin' }, { kind: 'swim' });
    expect(dawn(s)).toBeCloseTo(1 / ROOMS.length);
    expect(ending(s)).toBe('passing');
    s = run(s, { kind: 'round' }, { kind: 'strike' }, { kind: 'shot' }, { kind: 'claw' });
    expect(ending(s)).toBe('lastcall');
  });

  it('a finished night is night again (the finale brings its own dawn)', () => {
    const s = run(started(), { kind: 'checkin' }, { kind: 'round' });
    expect(dawn(s)).toBeGreaterThan(0);
    expect(dawn({ ...s, ended: true })).toBe(0);
  });

  it('hints point at a room not yet kept, and not the same one twice running', () => {
    const s = run(started(), { kind: 'checkin' });
    const h = nextHint(s, null)!;
    expect(h.id).not.toBe('lobby');
    expect(nextHint(s, h.id as never)!.id).not.toBe(h.id);
  });
});

describe('saves', () => {
  it('round-trips, and drops anything unknown', () => {
    const s = run(started(), { kind: 'checkin' }, { kind: 'ate', counter: 'pizza' });
    expect(readState(JSON.stringify(s))).toEqual(s);
    expect(readState(JSON.stringify({ started: true, kept: ['lobby', 'casino-roof', 'lobby'], ate: ['tacos'] }))).toEqual({ ...freshState(), started: true, kept: ['lobby'] });
    expect(readState('not json')).toEqual(freshState());
    expect(readState(null)).toEqual(freshState());
  });

  it('twelve rooms and three secrets, each with its lines', () => {
    expect(ROOMS).toHaveLength(12);
    expect(SECRETS).toHaveLength(3);
    for (const k of KEEPSAKES) {
      expect(k.name && k.staffLine && k.crewLine).toBeTruthy();
      if (!k.secret) expect(k.hint).toBeTruthy();
    }
  });
});
