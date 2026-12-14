import { beforeAll, describe, expect, it } from 'vitest';
import { checkToast, goalsView, keepsakeWhere, newlyChecked, NUDGE_AFTER, Nudger } from '../src/client/goals';
import { drawGoalsCard, GoalsBoard } from '../src/client/goalscard';
import { freshNight, GOAL_IDS, keepsake, nightEvent, type GoalId, type NightEvent, type NightState } from '../src/client/lastnight/story';
import { installFakeDom } from './helpers/fakedom';

/** The night's one list (goals.ts): the view, checks, the one nudge, the board (goalscard.ts). */

beforeAll(() => installFakeDom());

const ids = (...x: GoalId[]): NightState => ({ ...freshNight(), done: x });
const run = (s: NightState, ...es: NightEvent[]) => es.reduce((st, e) => nightEvent(st, e).state, s);
const view = (night = freshNight()) => goalsView({ night });

describe('the one list', () => {
  const ALL = [...GOAL_IDS.map((g) => 'g-' + g), 'out'];

  it('the fourteen goals in the night\'s flow, then the ending; no start step, no second list', () => {
    const v = view();
    expect(v.title).toBe('The Last Night');
    expect(v.items.map((x) => x.id)).toEqual(ALL);
    expect(v.items.some((x) => /start/i.test(x.label + x.line))).toBe(false);
    expect(v.items.every((x) => !x.done)).toBe(true);
    expect(`${v.done}/${v.total}`).toBe('0/14');
    expect(v.sub).toBe('Deep night');
    expect(v.hiddenSecrets).toBe(3);
    expect(v.current).toMatchObject({ id: 'g-checkin', where: 'Front desk · Lobby', reward: 50 });
    expect(v.current?.why).toMatch(/key card/);
    expect(v.items.find((x) => x.id === 'g-room')!.skippable).toBe(true);
    expect(v.items.find((x) => x.id === 'g-craps')!.skippable).toBeUndefined();
    // Exactly one current item.
    expect(v.items.filter((x) => x.current)).toHaveLength(1);
  });

  it('checks as you go (any order), each with its keepsake; your room is passed over once you move on; the $300 shows its count', () => {
    const s = run(freshNight(), { kind: 'checkin' }, { kind: 'result', game: 'craps', staked: 10, returned: 20, profit: 10 }, { kind: 'pianoTip' });
    const v = view(s);
    expect(v.items.filter((x) => x.done).map((x) => x.id)).toEqual(['g-checkin', 'g-craps', 'g-piano']);
    expect(v.items.find((x) => x.id === 'g-craps')!.keepsake).toBe('The cancelled dice');
    expect(`${v.done}/${v.total}`).toBe('3/14');
    expect(v.current?.id).toBe('g-piggy');
    expect(v.items.find((x) => x.id === 'g-room')!.done).toBe(false);
    const cash = v.items.find((x) => x.id === 'g-winnings')!;
    expect(cash).toMatchObject({ progress: '$10/$300', label: 'Won $10/$300' });
    expect(view().items.find((x) => x.id === 'g-winnings')!.label).toBe('Win $300');
    expect(cash.frac).toBeCloseTo(10 / 300);
    // A secret shows once found (and the hidden count drops).
    const sw = view(run(s, { kind: 'swim' }));
    expect(sw.items.find((x) => x.secret)).toMatchObject({ id: 's-swim', done: true, secret: true });
    expect(sw.items.at(-1)!.id).toBe('out');
    expect(sw.hiddenSecrets).toBe(2);
    expect(sw.done).toBe(3);
    expect(keepsakeWhere(keepsake('poker'))).toBe('Poker room · Casino floor');
    expect(keepsakeWhere(keepsake('room'))).toBe('Suite 3201 · Floor 32');
  });

  it('a skipped goal is a dash, and the sky follows the list', () => {
    const v = view({ ...ids('checkin', 'craps', 'piggy', 'blackjack', 'roulette'), skipped: ['room'] });
    expect(v.items.find((x) => x.id === 'g-room')).toMatchObject({ done: false, skipped: true });
    expect(v.sub).toBe('Past the middle of the night');
  });

  it('says what was checked, and what is next', () => {
    const a = view(ids('checkin'));
    const b = view(ids('checkin', 'craps'));
    const fresh = newlyChecked(a, b);
    expect(fresh.map((x) => x.id)).toEqual(['g-craps']);
    expect(checkToast(fresh[0], b)).toBe('✓ Win at craps · 2/14 · Next: Porkbelly 5×');
    expect(newlyChecked(null, b)).toEqual([]);
  });

  it('draws on the watch card without throwing', () => {
    const g = (document.createElement('canvas') as unknown as HTMLCanvasElement).getContext('2d')!;
    expect(() => drawGoalsCard(g, view(), 512, 384)).not.toThrow();
    expect(() => drawGoalsCard(g, view(run(ids('checkin'), { kind: 'swim' })), 512, 384, 1)).not.toThrow();
    expect(() => drawGoalsCard(g, goalsView({ night: ids(...GOAL_IDS), finale: 'evac' }), 512, 384)).not.toThrow();
  });
});

describe('the nudge (the one system: the crew, the watch, the VR strip)', () => {
  const v0 = view();
  it('comes after a while without progress, once per goal, only when quiet', () => {
    const n = new Nudger();
    expect(n.update(NUDGE_AFTER - 1, v0, true)).toBeNull();
    expect(n.update(2, v0, false)).toBeNull();
    expect(n.update(0.1, v0, true)?.id).toBe('g-checkin');
    expect(n.update(NUDGE_AFTER * 3, v0, true)).toBeNull();
    const v1 = view(ids('checkin'));
    expect(n.update(1, v1, true)).toBeNull();
    expect(n.since).toBeLessThan(2);
    expect(n.update(NUDGE_AFTER, v1, true)?.id).toBe('g-room');
    // Progress on the count ($150/$300) starts the clock again too.
    const n2 = new Nudger();
    n2.update(NUDGE_AFTER - 10, view(ids('checkin')), true);
    expect(n2.update(1, view({ ...ids('checkin'), progress: { winnings: 150 } }), true)).toBeNull();
    expect(n2.since).toBeLessThan(2);
  });

  it('nothing left to do (or the ending under way): no nudge', () => {
    const n = new Nudger();
    expect(n.update(NUDGE_AFTER * 2, view(ids(...GOAL_IDS)), true)).toBeNull();
    expect(n.update(NUDGE_AFTER * 2, goalsView({ night: ids(), finale: 'evac' }), true)).toBeNull();
  });
});

describe('GoalsBoard', () => {
  function board() {
    let night = freshNight();
    const out = { obj: [] as (string | null)[], watch: [] as (string | null)[], sounds: 0, vr: [] as string[], pulses: 0, hints: [] as string[], skips: [] as string[] };
    const b = new GoalsBoard({
      input: () => ({ night }),
      setObjective: (l, w) => (out.obj.push(l), out.watch.push(w)),
      checkSound: () => out.sounds++,
      vrInfo: (t) => out.vr.push(t),
      pulseWatch: () => out.pulses++,
      started: () => true,
      presenting: () => true,
      quiet: () => true,
      hint: (id) => out.hints.push(id),
      skip: (id) => out.skips.push(id),
    });
    return { b, out, done: (id: GoalId) => (night = { ...night, done: [...night.done, id] }) };
  }

  it('the objective line and the watch follow the current item; a check sounds once', () => {
    const e = board();
    expect(e.out.obj.at(-1)).toBe('Check in at the front desk');
    expect(e.out.watch.at(-1)).toBe('→ Check in');
    e.done('checkin');
    e.b.update(0.1);
    e.b.update(0.1);
    expect(e.out.sounds).toBe(1);
    expect(e.out.obj.at(-1)).toBe('Take your bag up to Suite 3201');
  });

  it('nudges once per goal: the crew says its hint, the watch pulses, the VR strip says what is next', () => {
    const e = board();
    for (let t = 0; t < NUDGE_AFTER + 5; t += 1) e.b.update(1);
    expect(e.out.hints).toEqual(['checkin']);
    expect(e.out.pulses).toBe(1);
    expect(e.out.vr).toEqual(['Next: Check in at the front desk · Front desk · Lobby']);
    for (let t = 0; t < NUDGE_AFTER * 2; t += 1) e.b.update(1);
    expect(e.out.vr.length).toBe(1);
  });

  it('skips only what may be skipped', () => {
    const e = board();
    e.b.skip('g-craps');
    e.b.skip('g-room');
    expect(e.out.skips).toEqual(['room']);
  });
});
