import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  canSkip,
  claimReward,
  COUNTERS,
  currentGoal,
  dawn,
  ending,
  everythingDone,
  freshNight,
  goal,
  goalFor,
  goalLine,
  GOAL_IDS,
  GOALS,
  INTRO,
  KEEPSAKES,
  MILESTONE_REWARD,
  nightEvent,
  progressText,
  RELAX_AFTER,
  SECRETS,
  SIGN_AFTER,
  skip,
  tickNight,
  type GoalId,
  type NightEvent,
  type NightState,
} from '../src/client/lastnight/story';
import { fxPlan, WATCH_BUZZ, WRIST_CHIME, MissionFx, type Celebration } from '../src/client/missionfx';
import { INTRO_BEATS, INTRO_MAX, LastNight, type KeepsakeMoment } from '../src/client/lastnight';
import { anything, installFakeDom } from './helpers/fakedom';

/**
 * The Last Night (lastnight/story.ts, lastnight/index.ts): the whole game,
 * from the moment you arrive. One list; one event does one goal and hands over
 * its keepsake, once; relaxing and skipping when you're stuck; the sky, the
 * sign, the endings; the intro; the keepsake's celebration (missionfx.ts).
 */

beforeAll(() => installFakeDom());

const ev = (s: NightState, ...es: NightEvent[]) => es.reduce((st, e) => nightEvent(st, e).state, s);
const done = (...ids: GoalId[]): NightState => ({ ...freshNight(), done: ids });
const win = (game: 'craps' | 'roulette' | 'blackjack' | 'poker' | 'piggy' | 'slots', staked: number, returned: number, more: Partial<Extract<NightEvent, { kind: 'result' }>> = {}): NightEvent => ({ kind: 'result', game, staked, returned, ...more });

/** One event for each goal: the thing that does it. */
const DOES: Record<GoalId, NightEvent> = {
  checkin: { kind: 'checkin' },
  room: { kind: 'bag', zone: 'suite' },
  craps: win('craps', 10, 20, { profit: 10 }),
  piggy: win('piggy', 1, 5, { bet: 1 }),
  blackjack: win('blackjack', 10, 20),
  roulette: win('roulette', 10, 20),
  poker: win('poker', 10, 30),
  piano: { kind: 'pianoTip' },
  boutique: { kind: 'wearing', shades: true, hat: true },
  food: { kind: 'ate', counter: 'pizza' },
  arcade: { kind: 'highScore' },
  bowling: { kind: 'strike' },
  winnings: win('slots', 0, 300),
  pool: { kind: 'concertFront' },
};

describe('one list, the whole game', () => {
  it('fourteen goals in the order the night flows, each with its keepsake, staff and crew lines', () => {
    expect(GOAL_IDS).toEqual(['checkin', 'room', 'craps', 'piggy', 'blackjack', 'roulette', 'poker', 'piano', 'boutique', 'food', 'arcade', 'bowling', 'winnings', 'pool']);
    for (const g of GOALS) {
      expect(g.title.length, g.id).toBeGreaterThan(10);
      expect(g.watch.length, g.id).toBeLessThanOrEqual(18);
      for (const t of [g.name, g.staff, g.staffLine, g.crewLine, g.hint, g.why, g.where]) expect(t.trim().length, g.id).toBeGreaterThan(2);
      expect(['Rocco', 'Dev', 'Mikey']).toContain(g.crew);
      expect(g.reward).toBeGreaterThan(0);
    }
    // Every keepsake's name is its own.
    expect(new Set(KEEPSAKES.map((k) => k.name)).size).toBe(KEEPSAKES.length);
    expect(SECRETS).toEqual(['fight', 'swim', 'sign']);
  });

  it('there is no start step: the night is on from a fresh load, and the first goal is checking in', () => {
    const s = freshNight();
    expect(currentGoal(s)?.id).toBe('checkin');
    expect(Object.keys(s)).not.toContain('started');
    expect(GOALS.some((g) => /start/i.test(g.title))).toBe(false);
    // Something done straight away counts (no starting it first).
    expect(nightEvent(s, { kind: 'pianoTip' }).completed).toEqual(['piano']);
    // A drink handed to the crew is a fun moment, not a goal any more.
    expect(nightEvent(s, { kind: 'round' }).completed).toEqual([]);
    expect(GOAL_IDS).not.toContain('bar' as GoalId);
  });

  it('one task per goal: only the $300 counts anything (a running total)', () => {
    for (const g of GOALS) if (g.id !== 'winnings') expect(g.need, g.id).toBeUndefined();
    expect(goal('winnings').need).toBe(300);
  });

  it('each event does exactly one goal (and its keepsake), once', () => {
    for (const id of GOAL_IDS) {
      const o = nightEvent(freshNight(), DOES[id]);
      expect(o.completed, id).toEqual(id === 'winnings' ? ['winnings'] : [id]);
      expect(o.secret).toBeNull();
      // The same again: nothing more.
      const again = nightEvent(o.state, DOES[id]);
      expect(again.completed, id).toEqual([]);
      expect(again.state.done.filter((x) => x === id)).toHaveLength(1);
    }
  });

  it('a win at a game also adds to the $300 (the one count) but does no other game goal', () => {
    const o = nightEvent(freshNight(), win('craps', 50, 350, { profit: 300 }));
    expect(o.completed).toEqual(['craps', 'winnings']);
    const s = ev(freshNight(), win('roulette', 10, 110), win('blackjack', 10, 60));
    expect(s.progress.winnings).toBe(150);
    expect(progressText(goal('winnings'), s)).toBe('$150/$300');
    expect(s.done).toEqual(['roulette', 'blackjack']);
  });

  it('presence is not a goal: walking onto the casino floor, into the suite without your bag or onto the pool deck does nothing (until relaxed)', () => {
    expect(ev(freshNight(), { kind: 'zone', zone: 'casino' }, { kind: 'zone', zone: 'suite' }, { kind: 'zone', zone: 'pool' }, { kind: 'bag', zone: 'casino' }).done).toEqual([]);
  });
});

describe('what counts, per goal', () => {
  it('craps: a bet of yours that wins; a throw only once relaxed', () => {
    expect(goalFor(win('craps', 10, 10, { profit: 0 }), freshNight())).toBeNull();
    expect(goalFor({ kind: 'throw' }, freshNight())).toBeNull();
    expect(goalFor({ kind: 'throw' }, { ...freshNight(), relaxed: ['craps'] })).toBe('craps');
  });

  it('Porkbelly: 5× the bet or its free games; any win once relaxed', () => {
    expect(goalFor(win('piggy', 1, 2, { bet: 1 }), freshNight())).toBeNull();
    expect(goalFor(win('piggy', 1, 0, { bet: 1, bonus: true }), freshNight())).toBe('piggy');
    expect(goalFor(win('piggy', 1, 2, { bet: 1 }), { ...freshNight(), relaxed: ['piggy'] })).toBe('piggy');
  });

  it('blackjack: a winning hand; a push once relaxed', () => {
    expect(goalFor(win('blackjack', 10, 10), freshNight())).toBeNull();
    expect(goalFor(win('blackjack', 10, 10), { ...freshNight(), relaxed: ['blackjack'] })).toBe('blackjack');
  });

  it('roulette: a winning spin or a straight-up hit; any money back once relaxed', () => {
    expect(goalFor(win('roulette', 10, 5), freshNight())).toBeNull();
    expect(goalFor(win('roulette', 20, 18, { straight: true }), freshNight())).toBe('roulette');
    expect(goalFor(win('roulette', 10, 5), { ...freshNight(), relaxed: ['roulette'] })).toBe('roulette');
  });

  it('poker: a pot, or a hand to the showdown; any hand once relaxed', () => {
    expect(goalFor(win('poker', 10, 0), freshNight())).toBeNull();
    expect(goalFor(win('poker', 10, 0, { showdown: true }), freshNight())).toBe('poker');
    expect(goalFor(win('poker', 10, 0), { ...freshNight(), relaxed: ['poker'] })).toBe('poker');
  });

  it('the food court: any one counter (one bite does it)', () => {
    for (const c of COUNTERS) expect(goalFor({ kind: 'ate', counter: c }, freshNight())).toBe('food');
    expect(goalFor({ kind: 'ate', counter: 'cocktail' }, freshNight())).toBeNull();
  });

  it('the boutique wants shades and a hat at once; the arcade a score or the claw; the Lanes a strike or a game; the piano a tip or a few bars', () => {
    expect(goalFor({ kind: 'wearing', shades: true, hat: false }, freshNight())).toBeNull();
    for (const k of ['highScore', 'claw'] as const) expect(goalFor({ kind: k }, freshNight())).toBe('arcade');
    for (const k of ['strike', 'bowlGame'] as const) expect(goalFor({ kind: k }, freshNight())).toBe('bowling');
    for (const k of ['pianoTip', 'pianoPlayed'] as const) expect(goalFor({ kind: k }, freshNight())).toBe('piano');
  });

  it("Nixie: the front row (or the decks); the pool deck once relaxed. Your room: your bag in the suite; the suite once relaxed", () => {
    expect(goalFor({ kind: 'decks' }, freshNight())).toBe('pool');
    expect(goalFor({ kind: 'zone', zone: 'pool' }, { ...freshNight(), relaxed: ['pool'] })).toBe('pool');
    expect(goalFor({ kind: 'zone', zone: 'suite' }, { ...freshNight(), relaxed: ['room'] })).toBe('room');
  });
});

describe('the suggestion, relaxing and skipping', () => {
  it('follows the list; your room is passed over once you have moved on (and comes back when it is all that is left)', () => {
    expect(currentGoal(done('checkin'))?.id).toBe('room');
    expect(currentGoal(done('checkin', 'craps'))?.id).toBe('piggy');
    // Any order: what's done is done, the suggestion is the first still open.
    expect(currentGoal(done('checkin', 'pool', 'piano'))?.id).toBe('craps');
    expect(currentGoal(done(...GOAL_IDS.filter((g) => g !== 'room')))?.id).toBe('room');
    expect(currentGoal(done(...GOAL_IDS))).toBeNull();
  });

  it('after RELAX_AFTER s stuck on the suggested goal it relaxes (an easier condition) and may be skipped', () => {
    let s = done('checkin', 'room');
    expect(canSkip(s, 'craps')).toBe(false);
    let k = tickNight(s, RELAX_AFTER - 1);
    expect(k.relaxedNow).toBeNull();
    k = tickNight(k.state, 2);
    expect(k.relaxedNow).toBe('craps');
    s = k.state;
    expect(goalLine(goal('craps'), s)).toBe('Just shoot the dice once (relaxed)');
    expect(canSkip(s, 'craps')).toBe(true);
    s = skip(s, 'craps');
    expect(s.skipped).toEqual(['craps']);
    expect(currentGoal(s)?.id).toBe('piggy');
    // A skip pays nothing and isn't a keepsake.
    expect(claimReward(s, 'craps').amount).toBe(0);
  });

  it('a goal with nothing easier (the piano) relaxes into being skippable; your room may be skipped any time', () => {
    let s = done(...GOAL_IDS.filter((g) => !['piano', 'boutique', 'food', 'arcade', 'bowling', 'winnings', 'pool'].includes(g)));
    expect(currentGoal(s)?.id).toBe('piano');
    s = tickNight(s, RELAX_AFTER + 1).state;
    expect(canSkip(s, 'piano')).toBe(true);
    expect(canSkip(freshNight(), 'room')).toBe(true);
  });

  it('a count already past the relaxed need completes as it relaxes', () => {
    const s = { ...done(...GOAL_IDS.filter((g) => g !== 'winnings' && g !== 'pool')), progress: { winnings: 200 } };
    expect(currentGoal(s)?.id).toBe('winnings');
    const k = tickNight(s, RELAX_AFTER + 1);
    expect(k.completed).toEqual(['winnings']);
  });

  it('rewards pay once, only when done', () => {
    let s = done('craps');
    const r = claimReward(s, 'craps');
    expect(r.amount).toBe(150);
    s = r.state;
    expect(claimReward(s, 'craps').amount).toBe(0);
    expect(claimReward(freshNight(), 'poker').amount).toBe(0);
  });
});

describe('secrets, the sky and the endings', () => {
  it('the three secrets, once each; the sign only once the sky has turned', () => {
    let o = nightEvent(freshNight(), { kind: 'swim' });
    expect(o.secret).toBe('swim');
    expect(nightEvent(o.state, { kind: 'swim' }).secret).toBeNull();
    expect(nightEvent(freshNight(), { kind: 'outFront' }).secret).toBeNull();
    o = nightEvent(done(...GOAL_IDS.slice(0, SIGN_AFTER)), { kind: 'outFront' });
    expect(o.secret).toBe('sign');
    expect(nightEvent(freshNight(), { kind: 'fightWon' }).secret).toBe('fight');
  });

  it('dawn rises with the list (done or skipped); secrets do not move it; a finished night is night again', () => {
    expect(dawn(freshNight())).toBe(0);
    expect(dawn(done('checkin', 'craps', 'piano'))).toBeCloseTo(3 / 14);
    expect(dawn({ ...done('checkin'), skipped: ['room'], secrets: ['swim'] })).toBeCloseTo(2 / 14);
    expect(dawn(done(...GOAL_IDS))).toBe(1);
    expect(dawn({ ...done(...GOAL_IDS), ended: true })).toBe(0);
  });

  it('endings by how much you did: under 6 passing through, 6 last call, 11 closed the place down (skips do not count)', () => {
    expect(ending(done(...GOAL_IDS.slice(0, 5)))).toBe('passing');
    expect(ending(done(...GOAL_IDS.slice(0, 6)))).toBe('lastcall');
    expect(ending(done(...GOAL_IDS.slice(0, 10)))).toBe('lastcall');
    expect(ending(done(...GOAL_IDS.slice(0, 11)))).toBe('closed');
    expect(ending({ ...done(...GOAL_IDS.slice(0, 5)), skipped: GOAL_IDS.slice(5) })).toBe('passing');
  });

  it('everything done (or skipped) sets the ending off; nothing counts once the night is over', () => {
    expect(everythingDone(done(...GOAL_IDS))).toBe(true);
    expect(everythingDone(done(...GOAL_IDS.slice(1)))).toBe(false);
    const over = { ...freshNight(), ended: true };
    expect(nightEvent(over, { kind: 'pianoTip' }).state).toBe(over);
  });

  it('a fresh night every load (nothing is saved)', () => {
    expect(freshNight()).toEqual({ done: [], skipped: [], relaxed: [], progress: {}, rewarded: [], stuck: 0, stuckOn: null, secrets: [], ended: false });
  });
});

// ---- the running night ----------------------------------------------------------------------

function rig(extra: Partial<Record<string, unknown>> = {}) {
  const out = { moments: [] as KeepsakeMoment[], paid: 0, said: [] as [string, string][], toasts: [] as string[], vr: [] as string[], introDone: 0 };
  let feet = new THREE.Vector3(0, 0, -5);
  let started = true;
  let key = false;
  let xr = false;
  const hud = { ...(anything() as object), say: (who: string, t: string) => out.said.push([who, t]), toast: (t: string) => out.toasts.push(t), vrInfo: (t: string) => out.vr.push(t), banner() {} };
  const ln = new LastNight({
    hud: hud as never,
    sound: anything() as never,
    crew: { buddies: [], say() {} } as never,
    feet: () => feet,
    inXR: () => xr,
    where: () => 'casino',
    lightDawn() {},
    hasKey: () => key,
    wearing: () => ({ shades: false, hat: false }),
    pianoNotes: () => 0,
    atPiano: () => false,
    swimming: () => false,
    concertLive: () => false,
    atDecks: () => false,
    busy: () => false,
    started: () => started,
    refreshGoals() {},
    celebrate: (c) => out.moments.push(c),
    reward: (n) => (out.paid += n),
    introDone: () => out.introDone++,
    ...extra,
  });
  return {
    ln,
    out,
    run: (s: number, dt = 0.1) => {
      for (let i = 0; i < Math.round(s / dt); i++) ln.update(dt);
    },
    setKey: (v: boolean) => (key = v),
    setFeet: (v: THREE.Vector3) => (feet = v),
    setStarted: (v: boolean) => (started = v),
    vr: () => (xr = true),
  };
}

describe('LastNight: the night as it runs', () => {
  it('is on from the start: no start step, no pause, no menu to start it', () => {
    const r = rig();
    expect(r.ln.started).toBe(true);
    expect((r.ln as unknown as Record<string, unknown>).start).toBeUndefined();
    expect((r.ln as unknown as Record<string, unknown>).pause).toBeUndefined();
    expect((r.ln as unknown as Record<string, unknown>).menuLabel).toBeUndefined();
  });

  afterEach(() => vi.useRealTimers());

  it('the key card checks you in, hands you the last key card and pays once', () => {
    vi.useFakeTimers();
    const r = rig();
    r.run(1);
    r.setKey(true);
    r.run(INTRO_MAX + 20);
    expect(r.ln.state.done).toEqual(['checkin']);
    expect(r.out.moments.filter((m) => m.name === 'The last key card')).toHaveLength(1);
    expect(r.out.paid).toBe(50);
    // The clerk's farewell, then the crew's.
    vi.advanceTimersByTime(6000);
    expect(r.out.said.some(([w]) => w === 'Clerk')).toBe(true);
    expect(r.out.said.some(([w, t]) => w === 'Rocco' && t === goal('checkin').crewLine)).toBe(true);
  });

  it('each keepsake celebrates once (bigger at the endings\' thresholds) and pays the goal\'s chips once', () => {
    const r = rig();
    r.run(INTRO_MAX + 15);
    const order: GoalId[] = ['checkin', 'food', 'bowling', 'craps', 'arcade', 'piano'];
    for (const id of order) {
      r.ln.event(DOES[id]);
      r.ln.event(DOES[id]);
      r.run(10);
    }
    expect(r.out.moments.map((m) => m.kind)).toEqual(['keepsake', 'keepsake', 'keepsake', 'keepsake', 'keepsake', 'milestone']);
    expect(r.out.moments[0].tag).toBe('KEEPSAKE 1/14');
    expect(r.out.moments[5].tag).toMatch(/LAST CALL/);
    expect(r.out.moments[0].next?.title).toBe('Take your bag up to Suite 3201');
    expect(r.ln.presented).toEqual(order);
    expect(r.out.paid).toBe(order.reduce((n, id) => n + goal(id).reward, 0) + MILESTONE_REWARD);
  });

  it('the intro: a few beats as you walk in (after the valet), never blocking, skippable', () => {
    const r = rig();
    r.setFeet(new THREE.Vector3(300, 0, 6)); // out front on the curb
    r.run(10);
    expect(r.ln.introStarted).toBe(false);
    r.setFeet(new THREE.Vector3(300, 0, -5)); // through the doors
    r.run(0.2);
    expect(r.ln.introRunning).toBe(true);
    r.run(INTRO_BEATS.done + 1);
    expect(r.ln.introRunning).toBe(false);
    expect(r.out.introDone).toBe(1);
    // The crew said the three beats (captions until recorded).
    const lines = r.out.said.map(([, t]) => t);
    for (const b of [INTRO.lead, INTRO.list, INTRO.close]) expect(lines).toContain(b.line);
    // Skipped: the rest isn't said.
    const s = rig();
    s.run(7);
    expect(s.ln.introRunning).toBe(true);
    s.ln.skipIntro();
    s.run(20);
    expect(s.out.said).toEqual([]);
    expect(s.out.introDone).toBe(1);
  });

  it('VR: the intro is one 2-line message in the info strip, then the crew', () => {
    const r = rig();
    r.vr();
    r.run(7);
    expect(r.out.vr).toHaveLength(1);
    expect(r.out.vr[0]).toMatch(/The Last Night/);
    expect(r.out.vr[0]).toMatch(/first light/);
    expect(r.out.vr[0]).toMatch(/watch/);
  });

  it('not before the game has started (the start screen)', () => {
    const r = rig();
    r.setStarted(false);
    r.run(60);
    expect(r.ln.introStarted).toBe(false);
  });

  it('skip: from the Goals panel / wrist menu, only when allowed, and it says what is next', () => {
    const r = rig();
    expect(r.ln.skip('craps')).toBe(false);
    expect(r.ln.skip('room')).toBe(true);
    expect(r.ln.state.skipped).toEqual(['room']);
    expect(r.out.toasts.at(-1)).toMatch(/^Skipped · Next: Check in/);
  });

  it('the crew nudge is the goal\'s hint, from its crew member', () => {
    const r = rig();
    r.ln.hint('bowling');
    expect(r.out.said.at(-1)).toEqual(['Rocco', goal('bowling').hint]);
  });

  it('nothing more counts once the ending is under way', () => {
    const r = rig();
    r.ln.beginWatching();
    r.ln.event({ kind: 'pianoTip' });
    expect(r.ln.state.done).toEqual([]);
    r.ln.endNight();
    expect(r.ln.state.ended).toBe(true);
  });
});

// ---- the celebration (missionfx.ts) ------------------------------------------------------------

function fx() {
  const out = { sounds: [] as string[], haptics: 0, buzz: [] as [string, number, number, number][], chimes: [] as [string, number, number][], vr: [] as string[], cheers: [] as boolean[], ticks: 0, watched: [] as Celebration[] };
  let clock = 0;
  let vr = false;
  const f = new MissionFx({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    presenting: () => vr,
    wrist: () => new THREE.Vector3(0, 1.1, -0.3),
    play: (n) => out.sounds.push(n),
    haptic: (side, s, ms) => {
      out.haptics++;
      out.buzz.push([side, s, ms, clock]);
    },
    playAt: (n, at, _v, rate) => out.chimes.push([n, rate, at.y]),
    vrLine: (t) => out.vr.push(t),
    cheer: (l) => out.cheers.push(l),
    tickWatch: (c) => {
      out.ticks++;
      out.watched.push(c);
    },
    // Runs each straight away, with the clock at its delay (to read the pattern's timing).
    later: (ms, fn) => {
      clock = ms;
      fn();
      clock = 0;
    },
  });
  return { f, out, vrOn: () => (vr = true) };
}

describe('the celebration', () => {
  it('a keepsake: chime and fanfare, haptics, the watch ticks, the boys cheer (their own line comes with the keepsake), confetti; then what is next (VR strip)', () => {
    const e = fx();
    e.vrOn();
    const c: Celebration = { kind: 'keepsake', tag: 'KEEPSAKE 3/14', name: 'The cancelled dice', reward: 150, next: { label: 'Next', title: 'Hit 5× your bet on Porkbelly Payday', where: 'Porkbelly Payday · Casino floor' } };
    e.f.celebrate(c);
    expect(e.f.count).toBe(1);
    expect(e.out.sounds).toEqual(['winSmall', 'fanfare', 'bonus']);
    expect(e.out.ticks).toBe(1);
    expect(e.out.cheers).toEqual([false]);
    expect(e.out.vr).toEqual(['KEEPSAKE 3/14 · The cancelled dice · +$150', 'Next: Hit 5× your bet on Porkbelly Payday · Porkbelly Payday · Casino floor']);
    const mesh = (e.f as unknown as { confetti: { mesh: THREE.InstancedMesh } }).confetti.mesh;
    e.f.update(0.1);
    // VR: a small sparkle puff from the watch (not the screen's confetti burst).
    expect(mesh.count).toBe(fxPlan('keepsake').puff);
    for (let i = 0; i < 40; i++) e.f.update(0.1);
    expect(mesh.count).toBe(0);
  });

  it('scales up for a milestone, and stays short', () => {
    expect(fxPlan('milestone').confetti).toBeGreaterThan(fxPlan('keepsake').confetti);
    expect(fxPlan('milestone').puff).toBeGreaterThan(fxPlan('keepsake').puff);
    expect(fxPlan('milestone').sounds.map((s) => s[0])).toContain('jackpot');
    for (const k of ['mission', 'keepsake', 'milestone'] as const) expect(fxPlan(k).hold).toBeLessThanOrEqual(3.6);
  });

  it('the watch buzz: two short pulses on the left controller only (60 ms at 0.6, a 90 ms gap, 120 ms at 0.9)', () => {
    expect(WATCH_BUZZ).toEqual([
      [0.6, 60, 0],
      [0.9, 120, 150],
    ]);
    const e = fx();
    e.vrOn();
    e.f.celebrate({ kind: 'keepsake', id: 'craps', tag: 'KEEPSAKE 1/14', name: 'The cancelled dice', reward: 150 });
    expect(e.out.buzz).toEqual([
      ['left', 0.6, 60, 0],
      ['left', 0.9, 120, 150],
    ]);
    // The gap between them: 90 ms.
    expect(e.out.buzz[1][3] - (e.out.buzz[0][3] + e.out.buzz[0][2])).toBe(90);
    // Every kind buzzes the same way (a milestone too), only on the left.
    for (const k of ['mission', 'keepsake', 'milestone'] as const) expect(fxPlan(k).haptics).toBe(WATCH_BUZZ);
    // A chime from the wrist (VR): two quick high notes from where the watch is.
    expect(e.out.chimes).toEqual(WRIST_CHIME.map(([n, , rate]) => [n, rate, 1.1]));
    // The watch celebrates it, with what to show.
    expect(e.out.watched.map((c) => c.name)).toEqual(['The cancelled dice']);
  });

  it('once per goal (or secret): the same one again does nothing; a secret keepsake celebrates too; no chime on a screen', () => {
    const e = fx();
    e.vrOn();
    const c: Celebration = { kind: 'keepsake', id: 'piano', tag: 'KEEPSAKE 2/14', name: 'His sheet music', reward: 100 };
    e.f.celebrate(c);
    e.f.celebrate({ ...c });
    expect(e.f.count).toBe(1);
    expect(e.out.haptics).toBe(2);
    expect(e.out.ticks).toBe(1);
    e.f.celebrate({ kind: 'keepsake', id: 'swim', secret: true, tag: 'SECRET KEEPSAKE', name: 'A life ring', reward: 100 });
    expect(e.f.count).toBe(2);
    expect(e.out.buzz.filter(([s]) => s !== 'left')).toEqual([]);
    expect(e.out.haptics).toBe(4);
    expect(e.out.watched.at(-1)).toMatchObject({ secret: true, name: 'A life ring' });
    // On a screen: the card, no wrist chime (no watch).
    const s = fx();
    s.f.celebrate({ kind: 'keepsake', id: 'food', tag: 'KEEPSAKE 3/14', name: 'The last order ticket', reward: 100 });
    expect(s.out.chimes).toEqual([]);
  });

  it('LastNight hands each keepsake (and secret) to the celebration once, with its id', () => {
    const r = rig();
    r.run(INTRO_MAX + 15);
    r.ln.event(DOES.craps);
    r.ln.event(DOES.craps);
    r.ln.event({ kind: 'swim' });
    r.ln.event({ kind: 'swim' });
    r.run(25);
    expect(r.out.moments.map((m) => [m.id, !!m.secret])).toEqual([
      ['craps', false],
      ['swim', true],
    ]);
  });
});
