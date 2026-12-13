import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  canSkip,
  claimReward,
  currentMission,
  freshMissions,
  MISSIONS,
  missionEvent,
  missionLine,
  progressText,
  RELAX_AFTER,
  skip,
  tickMissions,
  type MissionEvent,
  type MissionId,
  type MissionState,
} from '../src/client/missions';
import { fxPlan, MissionFx, type Celebration } from '../src/client/missionfx';
import { Briefing, BRIEFING } from '../src/client/lastnight/briefing';
import { KEEPSAKE_REWARD, LastNight, MILESTONE_REWARD, type KeepsakeMoment } from '../src/client/lastnight';
import { ROOM_GOALS, ROOMS } from '../src/client/lastnight/story';
import { anything, installFakeDom } from './helpers/fakedom';

/** The night's missions (missions.ts), their celebration (missionfx.ts) and the Last Night's briefing. */

beforeAll(() => installFakeDom());

const ev = (s: MissionState, ...es: MissionEvent[]) => es.reduce((st, e) => missionEvent(st, e).state, s);
const done = (...ids: MissionId[]): MissionState => ({ ...freshMissions(), done: ids });
const win = (game: 'craps' | 'roulette' | 'blackjack' | 'poker' | 'piggy' | 'slots', staked: number, returned: number, more: Partial<Extract<MissionEvent, { kind: 'result' }>> = {}): MissionEvent => ({ kind: 'result', game, staked, returned, ...more });

describe('the chain', () => {
  it('runs check-in → room (optional) → craps → piggy → blackjack → roulette → poker → $300 → Nixie (no bar mission: a round counts for nothing here)', () => {
    expect(MISSIONS.map((m) => m.id)).toEqual(['checkin', 'room', 'craps', 'piggy', 'blackjack', 'roulette', 'poker', 'winnings', 'pool']);
    expect(MISSIONS.filter((m) => m.optional).map((m) => m.id)).toEqual(['room']);
    for (const m of MISSIONS) {
      expect(m.watch.length, m.id).toBeLessThanOrEqual(18);
      expect(m.why.length, m.id).toBeGreaterThan(20);
      expect(m.where).toMatch(/·/);
      expect(m.reward).toBeGreaterThanOrEqual(50);
      expect(m.reward).toBeLessThanOrEqual(250);
    }
    expect(currentMission(freshMissions())?.id).toBe('checkin');
    expect(currentMission(done('checkin'))?.id).toBe('room');
    // Straight to a win: the room is passed by.
    expect(currentMission(done('checkin', 'craps'))?.id).toBe('piggy');
    expect(currentMission(done(...MISSIONS.filter((m) => !m.optional).map((m) => m.id)))).toBeNull();
  });

  it('presence is not a win: walking onto the casino floor or into the pool does nothing on its own', () => {
    let s = ev(done('checkin'), { kind: 'zone', zone: 'casino' }, { kind: 'zone', zone: 'pool' }, { kind: 'throw' });
    expect(s.done).toEqual(['checkin']);
    // Walking up to the suite without your bag isn't it either: the bag has to be in the room.
    s = ev(s, { kind: 'zone', zone: 'suite' }, { kind: 'bag', zone: 'entrance' }, { kind: 'bag', zone: 'hotel' });
    expect(s.done).toEqual(['checkin']);
    s = ev(s, { kind: 'bag', zone: 'suite' });
    expect(s.done).toEqual(['checkin', 'room']);
  });
});

describe('win detection, per game', () => {
  it('craps: any bet of yours that wins (its pay over the stake); a loss or a push is not', () => {
    expect(missionEvent(freshMissions(), win('craps', 10, 0, { profit: 0 })).completed).toEqual([]);
    expect(missionEvent(freshMissions(), win('craps', 10, 10, { profit: 0 })).completed).toEqual([]);
    expect(missionEvent(freshMissions(), win('craps', 10, 20, { profit: 10 })).completed).toEqual(['craps']);
  });

  it('Porkbelly Payday: 5× the bet, or its free games; a small win is not (until relaxed)', () => {
    expect(missionEvent(freshMissions(), win('piggy', 6, 18, { bet: 6 })).completed).toEqual([]);
    expect(missionEvent(freshMissions(), win('piggy', 6, 30, { bet: 6 })).completed).toEqual(['piggy']);
    expect(missionEvent(freshMissions(), win('piggy', 1.5, 0, { bet: 1.5, bonus: true })).completed).toEqual(['piggy']);
    // The free games' total, against the bonus bet.
    expect(missionEvent(freshMissions(), win('piggy', 0, 40, { bet: 4.5 })).completed).toEqual(['piggy']);
    // Another slot doesn't count for the piggy.
    expect(missionEvent(freshMissions(), win('slots', 1, 100)).completed).toEqual([]);
    const relaxed: MissionState = { ...freshMissions(), relaxed: ['piggy'] };
    expect(missionEvent(relaxed, win('piggy', 6, 9, { bet: 6 })).completed).toEqual(['piggy']);
  });

  it('blackjack: one winning hand does it (a push or a loss is not, until relaxed)', () => {
    const s = ev(freshMissions(), win('blackjack', 10, 10), win('blackjack', 10, 0));
    expect(s.done).not.toContain('blackjack');
    expect(progressText(MISSIONS.find((m) => m.id === 'blackjack')!, s)).toBeNull();
    expect(missionEvent(s, win('blackjack', 10, 20)).completed).toEqual(['blackjack']);
    // Relaxed: a push counts too.
    expect(missionEvent({ ...s, relaxed: ['blackjack'] }, win('blackjack', 10, 10)).completed).toEqual(['blackjack']);
    expect(missionEvent({ ...s, relaxed: ['blackjack'] }, win('blackjack', 10, 0)).completed).toEqual([]);
  });

  it('roulette: one winning spin does it (a spin that pays back less than the stake is not, until relaxed)', () => {
    const s = ev(freshMissions(), win('roulette', 30, 20), win('roulette', 10, 0));
    expect(s.done).not.toContain('roulette');
    expect(missionEvent(s, win('roulette', 10, 20)).completed).toContain('roulette');
    expect(missionEvent(freshMissions(), win('roulette', 1, 36, { straight: true })).completed).toContain('roulette');
    // A straight-up number hit counts even when the red bet beside it lost more.
    expect(missionEvent(freshMissions(), win('roulette', 41, 36, { straight: true })).completed).toContain('roulette');
    // Relaxed: any money back from a spin.
    expect(missionEvent({ ...s, relaxed: ['roulette'] }, win('roulette', 30, 20)).completed).toContain('roulette');
  });

  it('one task per mission: no game mission asks for a count (only the $300 running total does)', () => {
    expect(MISSIONS.filter((m) => m.need).map((m) => m.id)).toEqual(['winnings']);
    for (const m of MISSIONS) expect(`${m.title} ${m.why} ${m.done} ${m.watch}`, m.id).not.toMatch(/\btwice\b|\b2 (hands|spins|wins)\b|\btwo (hands|spins|wins|pots)\b/i);
  });

  it('poker: a pot won (a showdown counts once relaxed)', () => {
    expect(missionEvent(freshMissions(), win('poker', 20, 0, { showdown: true })).completed).toEqual([]);
    expect(missionEvent(freshMissions(), win('poker', 20, 60)).completed).toEqual(['poker']);
    expect(missionEvent({ ...freshMissions(), relaxed: ['poker'] }, win('poker', 20, 0, { showdown: true })).completed).toEqual(['poker']);
  });

  it('$300 won at the games: every win counts (its profit), losses do not take it back', () => {
    let s = ev(freshMissions(), win('slots', 1, 101), win('blackjack', 50, 100), win('roulette', 100, 0));
    expect(s.progress.winnings).toBe(150);
    expect(progressText(MISSIONS.find((m) => m.id === 'winnings')!, s)).toBe('$150/$300');
    s = ev(s, win('craps', 25, 50, { profit: 25 }));
    expect(missionEvent(s, win('slots', 2, 130)).completed).toContain('winnings');
  });

  it('a round for the boys finishes no mission; Nixie: the set, or the deck once relaxed', () => {
    expect(missionEvent(freshMissions(), { kind: 'round' }).completed).toEqual([]);
    expect(missionEvent(freshMissions(), { kind: 'nixie' }).completed).toEqual(['pool']);
    expect(missionEvent({ ...freshMissions(), relaxed: ['pool'] }, { kind: 'zone', zone: 'pool' }).completed).toEqual(['pool']);
  });
});

describe('stuck: relax, skip', () => {
  it('after RELAX_AFTER s on a win mission it relaxes (an easier condition) and may be skipped', () => {
    let s = done('checkin', 'room');
    expect(currentMission(s)?.id).toBe('craps');
    expect(canSkip(s, 'craps')).toBe(false);
    expect(skip(s, 'craps')).toBe(s);
    let r = tickMissions(s, RELAX_AFTER - 1);
    expect(r.relaxedNow).toBeNull();
    r = tickMissions(r.state, 2);
    expect(r.relaxedNow).toBe('craps');
    s = r.state;
    expect(missionLine(MISSIONS[2], s)).toBe('Just shoot the dice once (relaxed)');
    // Relaxed: a throw is enough.
    expect(missionEvent(s, { kind: 'throw' }).completed).toEqual(['craps']);
    // Or skip it (no reward).
    expect(canSkip(s, 'craps')).toBe(true);
    const sk = skip(s, 'craps');
    expect(currentMission(sk)?.id).toBe('piggy');
    expect(claimReward(sk, 'craps').amount).toBe(0);
  });

  it('the clock is per mission: a new current one starts from zero; travel ones never relax', () => {
    let s = done('checkin', 'room');
    s = tickMissions(s, RELAX_AFTER - 5).state;
    s = ev(s, win('craps', 10, 20, { profit: 10 }));
    const r = tickMissions(s, 10);
    expect(r.state.stuckOn).toBe('piggy');
    expect(r.relaxedNow).toBeNull();
    const desk = tickMissions(freshMissions(), RELAX_AFTER * 2);
    expect(desk.relaxedNow).toBeNull();
  });

  it('a count already past the relaxed need completes as it relaxes', () => {
    const s: MissionState = { ...done('checkin', 'craps', 'piggy', 'blackjack', 'roulette', 'poker'), progress: { winnings: 160 } };
    const r = tickMissions(s, RELAX_AFTER + 1);
    expect(r.relaxedNow).toBe('winnings');
    expect(r.completed).toEqual(['winnings']);
  });

  it('optional ones can always be skipped', () => {
    expect(canSkip(freshMissions(), 'room')).toBe(true);
    expect(canSkip(freshMissions(), 'poker')).toBe(false);
    expect(canSkip(freshMissions(), 'craps')).toBe(false);
  });
});

describe('rewards', () => {
  it('pay once, only when done', () => {
    let s = freshMissions();
    expect(claimReward(s, 'craps').amount).toBe(0);
    s = ev(s, win('craps', 10, 20, { profit: 10 }));
    const a = claimReward(s, 'craps');
    expect(a.amount).toBe(150);
    expect(claimReward(a.state, 'craps').amount).toBe(0);
  });

  it('a fresh night every load (nothing is saved)', () => {
    expect(freshMissions()).toEqual({ done: [], skipped: [], relaxed: [], progress: {}, rewarded: [], stuck: 0, stuckOn: null });
  });
});

function fx() {
  const out = { sounds: [] as string[], haptics: 0, vr: [] as string[], cheers: [] as boolean[], ticks: 0 };
  let vr = false;
  const f = new MissionFx({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    presenting: () => vr,
    wrist: () => new THREE.Vector3(0, 1.1, -0.3),
    play: (n) => out.sounds.push(n),
    haptic: () => out.haptics++,
    vrLine: (t) => out.vr.push(t),
    cheer: (l) => out.cheers.push(l),
    tickWatch: () => out.ticks++,
    later: (_ms, fn) => fn(),
  });
  return { f, out, vrOn: () => (vr = true) };
}

describe('the celebration', () => {
  it('runs once per completion: chime and fanfare, haptics, the watch ticks, the boys cheer, confetti; then the next is revealed (VR strip)', () => {
    const e = fx();
    e.vrOn();
    const c: Celebration = { kind: 'mission', tag: 'MISSION COMPLETE', name: 'Won at craps', reward: 150, next: { label: 'Next mission', title: 'Hit 5× your bet on Porkbelly Payday', why: 'Dev: …' } };
    e.f.celebrate(c);
    expect(e.f.count).toBe(1);
    expect(e.out.sounds).toEqual(['winSmall', 'fanfare']);
    expect(e.out.haptics).toBe(4);
    expect(e.out.ticks).toBe(1);
    expect(e.out.cheers).toEqual([true]);
    expect(e.out.vr).toEqual(['★ MISSION COMPLETE · Won at craps · +$150', 'Next mission: Hit 5× your bet on Porkbelly Payday · Dev: …']);
    // Confetti flies and settles (a couple of seconds), never left behind.
    const scene = (e.f as unknown as { confetti: { mesh: THREE.InstancedMesh } }).confetti.mesh;
    e.f.update(0.1);
    expect(scene.count).toBe(fxPlan('mission').confetti);
    for (let i = 0; i < 40; i++) e.f.update(0.1);
    expect(scene.count).toBe(0);
  });

  it('scales up: a keepsake, a milestone', () => {
    expect(fxPlan('keepsake').confetti).toBeGreaterThan(fxPlan('mission').confetti);
    expect(fxPlan('milestone').confetti).toBeGreaterThan(fxPlan('keepsake').confetti);
    expect(fxPlan('milestone').sounds.map((s) => s[0])).toContain('jackpot');
    // Each is short (the card holds ~2.5–3.5 s).
    for (const k of ['mission', 'keepsake', 'milestone'] as const) expect(fxPlan(k).hold).toBeLessThanOrEqual(3.6);
    const e = fx();
    e.f.celebrate({ kind: 'keepsake', tag: 'KEEPSAKE 2/12', name: 'The cancelled dice', reward: 100 });
    // A keepsake has its own staff and crew lines: the boys only cheer.
    expect(e.out.cheers).toEqual([false]);
  });
});

function lnDeps(extra: Record<string, unknown> = {}) {
  return {
    hud: anything(),
    sound: anything(),
    crew: { buddies: [], say() {} } as never,
    scene: new THREE.Scene(),
    feet: () => new THREE.Vector3(),
    inXR: () => false,
    where: () => 'casino',
    lightDawn() {},
    hasKey: () => false,
    wearing: () => ({ shades: false, hat: false }),
    pianoNotes: () => 0,
    atPiano: () => false,
    swimming: () => false,
    concertLive: () => false,
    atDecks: () => false,
    busy: () => false,
    viewFinale() {},
    refreshGoals() {},
    ...extra,
  };
}

describe('the Last Night: its briefing, its goals, its keepsakes celebrated', () => {
  it('the briefing shows once per start (not on resume, not when started from the briefing itself)', () => {
    let briefs = 0;
    const ln = new LastNight(lnDeps({ brief: () => briefs++ }));
    ln.start();
    expect(briefs).toBe(1);
    ln.start();
    ln.pause();
    ln.toggle();
    expect(briefs).toBe(1);
    const ln2 = new LastNight(lnDeps({ brief: () => briefs++ }));
    ln2.start({ briefed: true });
    expect(briefs).toBe(1);
    expect(ln2.started).toBe(true);
  });

  it('the briefing says what it is and how it works', () => {
    const all = [BRIEFING.lead, ...BRIEFING.points].join(' ');
    for (const w of [/imploded at first light/, /12 places/, /any order/, /sky lightens/, /Goals card/, /front doors/, /5 for Last Call, 10/]) expect(all).toMatch(w);
    let started = 0;
    const b = new Briefing({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), interaction: null, presenting: () => false, start: () => started++ });
    b.show('offer');
    expect(b.open).toBe(true);
    expect(b.shown).toBe(1);
    // It goes by itself after a while.
    for (let i = 0; i < 50; i++) b.update(1, null);
    expect(b.open).toBe(false);
    expect(started).toBe(0);
  });

  it('every room says plainly what it wants', () => {
    for (const r of ROOMS) expect(ROOM_GOALS[r].length, r).toBeGreaterThan(10);
  });

  it('each keepsake celebrates (bigger at 5 and 10) and pays once', async () => {
    const moments: KeepsakeMoment[] = [];
    let paid = 0;
    const ln = new LastNight(lnDeps({ celebrate: (c: KeepsakeMoment) => moments.push(c), reward: (n: number) => (paid += n) }));
    ln.start();
    const es = [{ kind: 'checkin' }, { kind: 'round' }, { kind: 'strike' }, { kind: 'crapsWin' }, { kind: 'claw' }] as const;
    for (const e of es) {
      ln.event(e);
      ln.event(e);
      // One award at a time (9 s apart).
      for (let i = 0; i < 100; i++) ln.update(0.1);
    }
    expect(moments.map((m) => m.kind)).toEqual(['keepsake', 'keepsake', 'keepsake', 'keepsake', 'milestone']);
    expect(moments[0].tag).toBe('KEEPSAKE 1/12');
    expect(moments[4].tag).toMatch(/LAST CALL/);
    expect(moments[0].next?.title).toBeTruthy();
    expect(paid).toBe(KEEPSAKE_REWARD * 5 + MILESTONE_REWARD);
  });
});
