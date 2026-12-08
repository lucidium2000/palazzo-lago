import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { freshMissions, MISSIONS, type MissionState } from '../src/client/missions';
import { goalsView } from '../src/client/goals';
import { freshState, KEEPSAKES, ROOMS, type StoryState } from '../src/client/lastnight/story';
import { AFTER, AutoTrigger, COUNT, CueRunner, EVAC, TOWER, VIEW_PITCH, atSpot, credits, cueList, everythingDone, gatherPlan, implosionMarks, lineDistance, missionsLeft, phaseAt, timeLeft, viewSpot } from '../src/client/finale/plan';
import { BLVD } from '../src/client/areas/entranceplan';
import { leadGoals, RESUME_GAP, WAIT_GAP, SPEED, type LeadState } from '../src/client/finale/crewlead';
import { along, nextStep, outFront, type Bank } from '../src/client/finale/route';
import { FinaleNet, LATE_AFTER } from '../src/client/finale/sync';
import { crowdSpots } from '../src/client/finale/outside';
import { finaleLines, PA_LINES, paLine } from '../src/client/finale/lines';
import { strobeLevel, flicker } from '../src/client/finale/alarm';
import { Finale, type FinaleDeps } from '../src/client/finale';
import { IMPLOSION_TIMES, Implosion, type ImplosionDeps } from '../src/client/finale/implosion';
import { Person } from '../src/client/people';
import { installRichDom, partyRoom } from './helpers/partynet';

/**
 * The ending (finale/): set off once you've done everything, the evacuation
 * (the alarm, the PA, your crew leading you out, security walking you out if
 * you dawdle), the gathering behind the police line, the foreman's count and
 * the implosion on the room's clock, the credits; shared in a room of real
 * Sessions; a fresh night every load.
 */

beforeAll(() => installRichDom());

const allMissions = (): MissionState => ({ ...freshMissions(), done: MISSIONS.map((m) => m.id) });
const allRooms = (): StoryState => ({ ...freshState(), started: true, kept: [...ROOMS] });
const marks = implosionMarks(IMPLOSION_TIMES);

describe('what sets it off', () => {
  it('every mission in the chain and every room of the Last Night (the secrets optional)', () => {
    expect(everythingDone(allMissions(), allRooms())).toBe(true);
    expect(everythingDone(freshMissions(), allRooms())).toBe(false);
    expect(everythingDone(allMissions(), { ...allRooms(), kept: ROOMS.slice(1) })).toBe(false);
    expect(everythingDone(allMissions(), freshState())).toBe(false);
    // An optional mission skipped (or passed by) still counts as the chain done.
    const ms = { ...freshMissions(), done: MISSIONS.filter((m) => !m.optional).map((m) => m.id) };
    expect(everythingDone(ms, allRooms())).toBe(true);
    expect(missionsLeft(ms)).toBe(0);
    expect(missionsLeft(freshMissions())).toBe(MISSIONS.filter((m) => !m.optional).length);
    // Already over: not again.
    expect(everythingDone(allMissions(), { ...allRooms(), ended: true })).toBe(false);
  });

  it('waits a short, quiet beat (the twelfth keepsake has its moment), then goes once', () => {
    const a = new AutoTrigger();
    expect(a.update(10, false, true)).toBe(false);
    expect(a.update(EVAC.beat - 1, true, true)).toBe(false);
    // Not while something's going on (a fight, a keepsake being presented).
    expect(a.update(5, true, false)).toBe(false);
    expect(a.update(1.01, true, true)).toBe(true);
    expect(a.update(1, true, true)).toBe(false);
  });

  it("the Goals card's last item says what it needs, then the way out", () => {
    const s = { ...allRooms(), kept: ROOMS.slice(0, 10) };
    let v = goalsView({ missions: freshMissions(), story: s });
    const out = v.items[v.items.length - 1];
    expect(out.id).toBe('ln-out');
    expect(out.label).toBe("Get out — it's coming down");
    expect(out.detail).toMatch(/2 rooms and \d+ missions to go/);
    expect(v.items.some((x) => x.id === 'ln-missions')).toBe(true);
    v = goalsView({ missions: allMissions(), story: allRooms() });
    expect(v.items.some((x) => x.id === 'ln-missions')).toBe(false);
    expect(v.current?.id).toBe('ln-out');
    v = goalsView({ missions: allMissions(), story: allRooms(), finale: 'evac' });
    expect(v.current?.id).toBe('ln-out');
    expect(v.current?.detail).toMatch(/green arrows/);
    v = goalsView({ missions: allMissions(), story: allRooms(), finale: 'done' });
    expect(v.items.find((x) => x.id === 'ln-out')!.done).toBe(true);
  });
});

describe('the evacuation, on the clock', () => {
  it('runs every cue once, in order: alarm, PA, crew, then (once F is set) the count, the fire, the reactions, the credits', () => {
    const S = 1000,
      F = S + 120;
    const list = cueList(S, F, marks);
    const ids = list.map((c) => c.id);
    expect(ids[0]).toBe('alarm');
    expect(ids).toContain('pa:0');
    expect(ids.indexOf('crewFind')).toBeLessThan(ids.indexOf('crewCall'));
    for (let n = 10; n >= 1; n--) expect(list.find((c) => c.id === `count:${n}`)!.at).toBe(F - n);
    expect(list.find((c) => c.id === 'fire')!.at).toBe(F);
    expect(list.find((c) => c.id === 'foremanIntro')!.at).toBe(F - COUNT.intro);
    const settled = list.find((c) => c.id === 'settled')!.at;
    expect(settled).toBe(F + marks.done);
    expect(list.find((c) => c.id === 'credits')!.at).toBe(settled + AFTER.credits);
    // Sorted.
    for (let i = 1; i < list.length; i++) expect(list[i].at).toBeGreaterThanOrEqual(list[i - 1].at);
    const r = new CueRunner();
    const ran: string[] = [];
    for (let t = S - 1; t < F + 120; t += 1 / 30) for (const c of r.due(list, t, t < S + 60)) ran.push(c.id);
    expect(new Set(ran).size).toBe(ran.length);
    expect(ran[0]).toBe('alarm');
    expect(ran.indexOf('count:1')).toBe(ran.indexOf('fire') - 1);
    expect(ran[ran.length - 1]).toBe('credits');
    // Out of the building by S + 60: the evacuation's own later moments (security, the escort) never ran.
    expect(ran).not.toContain('warn');
    expect(ran).not.toContain('escort');
  });

  it('the implosion marks read either durations or start times', () => {
    expect(implosionMarks({ charges: 2, collapse: 8, dust: 20, total: 30 })).toMatchObject({ charges: 0, collapse: 2, dust: 10, done: 30 });
    expect(implosionMarks({ charges: 0.5, collapse: 3, dust: 11, total: 32 })).toMatchObject({ charges: 0.5, collapse: 3, dust: 11, done: 32 });
    // The real one: the charges for 4 s, the slab drops at 4, down at 12.5 (onCollapsed), settled at 50.
    expect(implosionMarks(IMPLOSION_TIMES)).toMatchObject({ charges: 0, collapse: 4, dust: 12.5, done: 50 });
  });

  it("the crowd's reactions follow the real implosion: a flinch at the blasts, the gasp as it drops, the cheer once it's down, coughs when the dust reaches the line", () => {
    const g = gatherPlan(TOWER.center, TOWER.danger);
    const m = implosionMarks(IMPLOSION_TIMES, { dist: lineDistance(g, TOWER.center), reach: TOWER.dustReach, danger: TOWER.danger });
    // The cloud's thin edge gets to a line ~93 m out some 10 s after it's down (measured: the surge is ~20 m short of
    // the line 8-10 s after the collapse and creeps on), well before it settles.
    expect(m.atLine).toBeGreaterThan(m.dust + 6);
    expect(m.atLine).toBeLessThan(m.dust + 16);
    // Nearer, sooner.
    expect(implosionMarks(IMPLOSION_TIMES, { dist: 70, reach: 84, danger: 62 }).atLine).toBeLessThan(m.atLine);
    const F = 500;
    const at = (id: string) => cueList(0, F, m).find((c) => c.id === id)!.at - F;
    expect(at('charges')).toBeGreaterThan(0.9);
    expect(at('charges')).toBeLessThan(m.collapse);
    expect(at('gasp')).toBeGreaterThanOrEqual(m.collapse);
    expect(at('gasp')).toBeLessThan(m.collapse + 1);
    expect(at('cheer')).toBeGreaterThanOrEqual(m.dust);
    expect(at('cheer')).toBeLessThan(m.dust + 2);
    expect(at('crewAwe')).toBeGreaterThan(at('cheer'));
    // The street's own dust sets off to arrive with the cloud; the coughing once it's there.
    expect(at('dust')).toBeLessThan(m.atLine);
    expect(at('cough')).toBeGreaterThanOrEqual(m.atLine);
    expect(at('cough')).toBeLessThan(m.done);
    expect(at('settled')).toBe(m.done);
    expect(at('reflect:0')).toBeGreaterThan(m.done);
  });

  it('a late joiner skips what is long past, but not what changes things (the fire, the credits)', () => {
    const S = 0,
      F = 100;
    const list = cueList(S, F, marks);
    const r = new CueRunner();
    const now = F + 20;
    const ran = r.due(list, now, false).map((c) => c.id);
    expect(ran).toContain('alarm');
    expect(ran).toContain('fire');
    expect(ran).not.toContain('count:5');
    expect(ran).not.toContain('crewFind');
  });

  it('phases and the watch timer', () => {
    const S = 10,
      F = 200;
    expect(phaseAt(5, S, null, 30, 'inside')).toBe('idle');
    expect(phaseAt(20, S, null, 30, 'inside')).toBe('evac');
    expect(phaseAt(20, S, null, 30, 'outside')).toBe('outside');
    expect(phaseAt(F - 5, S, F, 30, 'gathered')).toBe('countdown');
    expect(phaseAt(F + 5, S, F, 30, 'gathered')).toBe('implosion');
    expect(phaseAt(F + 31, S, F, 30, 'gathered')).toBe('after');
    expect(phaseAt(F + 31 + AFTER.credits, S, F, 30, 'gathered')).toBe('credits');
    expect(timeLeft(S + 60, S, true)).toBe(EVAC.limit - 60);
    expect(timeLeft(S + EVAC.limit + 9, S, true)).toBe(0);
    expect(timeLeft(S + 60, S, false)).toBeNull();
  });

  it('the PA cycles its lines (the first said once)', () => {
    expect(paLine(0)).toMatch(/demolition has been moved up/);
    const later = Array.from({ length: 20 }, (_, i) => paLine(i + 1));
    expect(later).not.toContain(PA_LINES[0]);
    expect(new Set(later).size).toBe(PA_LINES.length - 1);
  });

  it('the strobes: full flashes briefly, gentle swells softly, off is a steady glow; the flicker never dips in off', () => {
    let fullOn = 0,
      gentleMax = 0;
    for (let t = 0; t < 4; t += 0.01) {
      if (strobeLevel(t, 'full') > 0.5) fullOn++;
      gentleMax = Math.max(gentleMax, strobeLevel(t, 'gentle'));
      expect(strobeLevel(t, 'off')).toBe(0.35);
      expect(flicker(t, 'off', t)).toBe(0.9);
    }
    expect(fullOn).toBeLessThan(40);
    expect(gentleMax).toBeLessThanOrEqual(0.6);
  });
});

describe('your crew leads you out', () => {
  const path = [
    { x: 0, z: 0 },
    { x: 0, z: -20 },
  ];
  it('they head a few metres ahead of you along the way, running while there is ground to make up', () => {
    const st: LeadState[] = [];
    const g = leadGoals({ x: 0, z: 0 }, path, [{ x: 0, z: 6 }, { x: 1, z: 6 }, { x: -1, z: 6 }], st);
    expect(g[0].goal.z).toBeLessThan(-2.5);
    expect(g.every((x) => !x.waiting)).toBe(true);
    expect(g[0].speed).toBe(SPEED.run);
  });

  it('fall behind and they wait for you (shouting once), then go on when you catch up', () => {
    const st: LeadState[] = [];
    const ahead = [{ x: 0, z: -(WAIT_GAP + 2) }];
    let g = leadGoals({ x: 0, z: 0 }, path, ahead, st);
    expect(g[0].waiting).toBe(true);
    expect(g[0].startedWaiting).toBe(true);
    expect(g[0].speed).toBe(0);
    g = leadGoals({ x: 0, z: -1 }, path, ahead, st);
    expect(g[0].waiting).toBe(true);
    expect(g[0].startedWaiting).toBe(false);
    // Caught up (within RESUME_GAP): off again.
    g = leadGoals({ x: 0, z: -(WAIT_GAP + 2) + RESUME_GAP - 0.5 }, [{ x: 0, z: -(WAIT_GAP + 2) + RESUME_GAP - 0.5 }, { x: 0, z: -20 }], ahead, st);
    expect(g[0].waiting).toBe(false);
  });

  it('never wait behind you: overtaken, they run to keep up', () => {
    const st: LeadState[] = [];
    const g = leadGoals({ x: 0, z: -10 }, [{ x: 0, z: -10 }, { x: 0, z: -20 }], [{ x: 0, z: 2 }], st);
    expect(g[0].waiting).toBe(false);
    expect(g[0].speed).toBe(SPEED.run);
  });
});

describe('the way out, and the gathering outside', () => {
  const banks: Bank[] = [
    { landing: 'casino', x: 42, z: 4, call: { x: 40.5, z: 4.5 } },
    { landing: 'pool', x: 48, z: -6, call: { x: 46.5, z: -5.5 } },
    { landing: 'suite', x: 600, z: 10, call: { x: 598.5, z: 10 } },
    { landing: 'entrance', x: 307, z: -5, call: { x: 305.5, z: -5 } },
  ];
  // The real tower (implosion.ts once primed): its centre half way up it.
  const g = gatherPlan(TOWER.center, TOWER.danger);

  it('the police line is beyond the danger, on the closed boulevard past the median; you face the tower from the front row', () => {
    // Past the median (36.2 … 39.8), short of the far kerb (50), crowd and all.
    expect(g.lineZ).toBeGreaterThan(BLVD.median[1]);
    expect(g.lineZ).toBeLessThanOrEqual(43);
    expect(g.crowd.z1).toBeLessThan(BLVD.z1);
    expect(g.spot.z).toBeGreaterThan(40);
    expect(g.spot.z).toBeLessThan(42.5);
    expect(g.lineZ - TOWER.center.z).toBeGreaterThan(TOWER.danger + 20);
    const near = gatherPlan({ x: 300, z: -50 }, 20);
    expect(near.lineZ).toBeCloseTo(40.3, 5);
    const far = gatherPlan({ x: 300, z: -50 }, 200);
    expect(far.lineZ).toBe(43);
    // Not under a median palm or lamp (palms every 12 m from x 168, lamps every 24 m from x 156).
    for (let x = 168; x < 450; x += 12) expect(Math.abs(g.spot.x - x)).toBeGreaterThan(2);
    // Facing the tower: the rig's yaw looks along (−sin, −cos).
    const look = { x: -Math.sin(g.yaw), z: -Math.cos(g.yaw) };
    const to = { x: TOWER.center.x - g.spot.x, z: TOWER.center.z - g.spot.z };
    expect((look.x * to.x + look.z * to.z) / Math.hypot(to.x, to.z)).toBeGreaterThan(0.99);
    expect(atSpot(g, g.spot)).toBe(true);
    expect(atSpot(g, { x: g.spot.x, z: g.lineZ - 1 })).toBe(false);
    for (const c of g.crew) expect(Math.hypot(c.x - g.spot.x, c.z - g.spot.z)).toBeLessThan(1.6);
    // Looking up (a flat screen): about 0.36, the whole tower and its base in view; level ground (no height) falls back to it.
    expect(g.pitch).toBeGreaterThan(0.32);
    expect(g.pitch).toBeLessThan(0.4);
    expect(gatherPlan({ x: 300, z: -50 }, 62).pitch).toBe(VIEW_PITCH);
    expect(viewSpot()).toEqual({ x: g.spot.x, z: g.spot.z, yaw: g.yaw, pitch: g.pitch });
  });

  it('the crowd stands behind the line, clear of your place', () => {
    const spots = crowdSpots(g, 50);
    expect(spots.length).toBe(50);
    for (const s of spots) {
      expect(s.z).toBeGreaterThan(g.lineZ);
      expect(Math.hypot(s.x - g.spot.x, s.z - g.spot.z)).toBeGreaterThan(2.2);
    }
  });

  it('from any floor to the lifts, then out of the doors, round the hedge and the barricades, to your place', () => {
    expect(nextStep('casino', { x: 10, z: 2 }, banks, g)).toMatchObject({ kind: 'lift', at: banks[0].call });
    expect(nextStep('pool', { x: 50, z: -20 }, banks, g)).toMatchObject({ kind: 'lift', at: banks[1].call });
    expect(nextStep('suite', { x: 590, z: 12 }, banks, g)).toMatchObject({ kind: 'lift', at: banks[2].call });
    // The Lobby: out of the nearest door.
    const door = nextStep('entrance', { x: 300, z: -5 }, banks, g);
    expect(door.kind).toBe('door');
    expect(outFront(door.at)).toBe(true);
    // Then round the hedge's east end, behind the line, to the spot: a few steps, no loop.
    let at = door.at;
    const kinds: string[] = [];
    for (let k = 0; k < 6; k++) {
      const s = nextStep('entrance', at, banks, g);
      kinds.push(s.kind);
      if (s.kind === 'spot') break;
      at = s.at;
    }
    expect(kinds[kinds.length - 1]).toBe('spot');
    expect(kinds.length).toBeLessThanOrEqual(3);
    // Never straight through the barricades: the last leg starts behind the line.
    expect(at.z).toBeGreaterThan(g.lineZ);
    expect(at.x).toBeGreaterThan(g.x1);
  });

  it('along() walks a polyline', () => {
    expect(along([{ x: 0, z: 0 }, { x: 0, z: 4 }, { x: 3, z: 4 }], 5)).toEqual({ x: 1, z: 4 });
    expect(along([{ x: 0, z: 0 }, { x: 0, z: 4 }], 99)).toEqual({ x: 0, z: 4 });
  });
});

describe('the credits', () => {
  it('the ending, your night in numbers, the crew, the thanks', () => {
    const s: StoryState = { ...allRooms(), kept: [...ROOMS, 'fight'] };
    const c = credits(s, { chipsWon: 2450, drinks: 4.6, fights: 2, fightsWon: 1, missions: 9 }, true);
    expect(c.ending).toBe('closed');
    const all = c.sections.flatMap((x) => [x.head, ...x.lines]).join('\n');
    expect(all).toMatch(/No Tomorrow/);
    expect(all).toMatch(/Palazzo Lago/);
    expect(all).toMatch(/1995 – 2026/);
    expect(all).toMatch(/Chips won: \$2,450/);
    expect(all).toMatch(/Drinks: 5/);
    expect(all).toMatch(/Fights: 2 \(won 1\)/);
    expect(all).toMatch(/Keepsakes: 12\/12 \+ 1 secret/);
    expect(all).toMatch(/Rocco[\s\S]*Dev[\s\S]*Mikey/);
    const lost = credits({ ...freshState(), started: true, kept: ['lobby'] }, { chipsWon: -300, drinks: 0, fights: 0, fightsWon: 0, missions: 2 }, false);
    expect(lost.ending).toBe('passing');
    expect(lost.sections.flatMap((x) => x.lines).join('\n')).toMatch(/Chips lost: \$300/);
  });

  it('every line has a voice (recorded later: captions until then)', () => {
    const lines = finaleLines();
    expect(lines.length).toBeGreaterThan(60);
    for (const [id, t] of lines) {
      expect(id).toMatch(/^(pa|foreman|security|crew_(rocco|dev|mikey)|vinnie|marcus|sal|tommy|priya|kayla|destiny|rosa)$/);
      expect(t.trim().length).toBeGreaterThan(0);
    }
  });
});

// ---- the ending in the running game (a stand-in world) ---------------------------------------------

/** The real implosion (no city in the scene: it stands in its own tower), noting when it was fired. */
class StubImplosion extends Implosion {
  firedAt: number | null = null;
  constructor(d: ImplosionDeps, private clock: () => number) {
    super(d);
  }
  override fire(o: Parameters<Implosion['fire']>[0] = {}) {
    this.firedAt = this.clock();
    super.fire(o);
  }
}

interface Rig {
  f: Finale;
  t: { now: number };
  feet: THREE.Vector3;
  placed: { x: number; z: number; yaw: number; pitch: number }[];
  said: string[];
  caps: string[];
  status: (string | null)[];
  ended: number;
  imp: () => StubImplosion | null;
  missions: MissionState;
  story: StoryState;
  buddies: { name: string; person: Person }[];
  step(seconds: number, dt?: number): void;
  session: { host: boolean; friendStates(): { id: string; state: Record<string, unknown> }[] } | null;
}

function rig(at = new THREE.Vector3(10, 0, 2), opts: { where?: (f: { x: number; z: number }) => string } = {}): Rig {
  const t = { now: 1000 };
  const feet = at.clone();
  const placed: Rig['placed'] = [];
  const said: string[] = [];
  const caps: string[] = [];
  const status: (string | null)[] = [];
  let imp: StubImplosion | null = null;
  const buddies = ['Rocco', 'Dev', 'Mikey'].map((name, i) => {
    const p = new Person('buddy', { dress: false, main: 0x222222, second: 0xeeeeee, skin: 0xc08860, hair: 0x201810, hairStyle: 'short', height: 1.8, kind: 'male_suit' });
    p.pos.set(feet.x + 2 + i, 0, feet.z + 1);
    return { name, person: p };
  });
  const r = {} as Rig;
  r.missions = allMissions();
  r.story = allRooms();
  r.session = null;
  const where = opts.where ?? ((f: { x: number; z: number }) => (f.x > 200 ? 'entrance' : 'casino'));
  const deps: FinaleDeps = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    quality: { name: 'mobile' },
    hud: { banner: () => {}, toast: () => {}, say: (w: string, x: string) => caps.push(`${w}: ${x}`), setStatus: (s: string | null) => status.push(s), vrInfo: () => {} } as never,
    sound: { play: () => null, listener: { context: null } as never },
    voices: { talk: (o) => (said.push(`${o.who}: ${o.text}`), 2), has: () => false, prefetch: () => {} },
    crew: { buddies, say: (b: { name: string }, line: string) => said.push(`${b.name}: ${line}`), relocate: () => {} } as never,
    crowd: { people: [], graph: { nodes: [], edges: [] }, occluded: null, view: null } as never,
    world: { isFree: () => true, waterAt: () => null, groundAt: () => 0, addWalkable: () => {}, addBox: () => ({}) } as never,
    interaction: null,
    feet: () => feet,
    inXR: () => false,
    where,
    banks: () => [{ landing: 'casino', x: 42, z: 4, call: { x: 40.5, z: 4.5 } }],
    slots: () => [0],
    roomNow: () => t.now,
    session: () => r.session,
    story: () => r.story,
    missions: () => r.missions,
    stats: () => ({ chipsWon: 100, drinks: 2, fights: 0, fightsWon: 0, missions: 9 }),
    you: () => 'm',
    setDawn: () => {},
    dawn: () => 0.8,
    flashes: () => 'gentle',
    haptic: () => {},
    fade: (fn) => fn(),
    place: (x, z, yaw, pitch) => {
      placed.push({ x, z, yaw, pitch });
      feet.set(x, 0, z);
    },
    unseen: () => true,
    onEnd: () => r.ended++,
    presenting: () => false,
    again: () => {},
    implosion: (d) => (imp = new StubImplosion(d, () => t.now)),
  };
  Object.assign(r, {
    f: new Finale(deps),
    t,
    feet,
    placed,
    said,
    caps,
    status,
    ended: 0,
    imp: () => imp,
    buddies,
    step(seconds: number, dt = 1 / 10) {
      for (let k = 0; k < seconds / dt - 1e-6; k++) {
        t.now += dt;
        r.f.update(dt);
        vi.advanceTimersByTime(dt * 1000);
      }
    },
  });
  return r;
}

describe('the ending, played through', () => {
  afterEach(() => vi.useRealTimers());

  it('everything done: the alarm after a beat, the PA, the crew find you and shout; out the door and to the line; the count; the fire; the credits', () => {
    vi.useFakeTimers();
    const r = rig();
    r.step(EVAC.beat + 1);
    expect(r.f.started).toBe(true);
    expect(r.f.log[0]).toMatch(/^begin inside/);
    r.step(EVAC.crewCall + 1);
    expect(r.f.log).toEqual(expect.arrayContaining(['alarm', 'pa:0', 'crewFind', 'crewCall']));
    expect(r.said.some((s) => /PA: Attention all guests\. The demolition has been moved up/.test(s))).toBe(true);
    expect(r.said).toContain('Rocco: [shouting] Come on, we gotta go!');
    // The crew came to you (within a few metres) and lead toward the lifts.
    r.step(3);
    for (const b of r.buddies) expect(b.person.pos.distanceTo(r.feet)).toBeLessThan(12);
    expect(r.status.some((s) => s?.startsWith('Get out · 4:'))).toBe(true);
    // You walk out: the Lobby, out the door, round to your place.
    r.feet.set(300, 0, 3);
    r.step(1);
    expect(r.f.where).toBe('outside');
    expect(r.f.evacuating).toBe(false);
    const g = r.f.gather!;
    r.feet.set(g.spot.x, 0, g.spot.z);
    r.step(1);
    expect(r.f.where).toBe('gathered');
    // Alone: you're everyone, so the fire's set (once the evacuation's had its minimum).
    r.step(EVAC.minEvac);
    const F = r.f.net.F!;
    expect(F).not.toBeNull();
    expect(F - r.t.now).toBeLessThanOrEqual(EVAC.lead);
    r.step(F - r.t.now + 0.2);
    // Fired on the room's clock (within a frame).
    expect(Math.abs(r.imp()!.firedAt! - F)).toBeLessThan(0.11);
    // Slow frames (half a second each; the implosion steps at most 0.1 s at a time): it keeps to the room's clock.
    r.step(6, 0.5);
    expect(Math.abs(r.imp()!.time - (r.t.now - F))).toBeLessThan(0.15);
    expect(r.f.log).toContain('gasp');
    expect(r.f.log).not.toContain('cheer');
    expect(r.f.log.filter((x) => x.startsWith('count:'))).toEqual(['count:10', 'count:9', 'count:8', 'count:7', 'count:6', 'count:5', 'count:4', 'count:3', 'count:2', 'count:1']);
    r.step(marks.done + AFTER.credits + 1);
    expect(r.imp()!.phase).toBe('done');
    expect(r.f.log).toEqual(expect.arrayContaining(['gasp', 'cheer', 'crewAwe', 'dust', 'cough', 'settled', 'reflect:0', 'reflect:2', 'group', 'credits']));
    expect(r.ended).toBe(1);
    // Every room kept: the crew's "closed" reflection.
    expect(r.said).toContain('Rocco: [quiet, proud] We closed the place down. Every room. Every last one.');
    expect(r.f.goalState()).toBe('done');
    // Nothing ever moved you.
    expect(r.placed).toEqual([]);
  });

  it('dawdle inside: security comes up, firmer, then a fade and you are at the line (the only time you are moved)', () => {
    vi.useFakeTimers();
    const r = rig();
    r.step(EVAC.beat + 1);
    r.step(EVAC.warn + 1, 0.5);
    expect(r.caps.concat(r.said).some((s) => /Sir, you need to leave now/.test(s))).toBe(true);
    r.step(EVAC.limit - EVAC.warn + 3, 0.5);
    expect(r.f.log).toContain('warn2');
    expect(r.f.log).toContain('escort');
    expect(r.placed.length).toBe(1);
    const g = r.f.gather!;
    expect(r.placed[0]).toEqual({ x: g.spot.x, z: g.spot.z, yaw: g.yaw, pitch: g.pitch });
    // At the new line, past the median, facing the (real) tower.
    expect(g.spot.z).toBeGreaterThan(40);
    expect(r.imp()!.center.y).toBeGreaterThan(40);
    expect(r.f.where).toBe('gathered');
    // The countdown follows (the time's up: it's set now).
    r.step(EVAC.grace + 1, 0.5);
    expect(r.f.net.F).not.toBeNull();
  });

  it('already out front ("Watch it come down", fewer keepsakes): no evacuation, the same gathering and implosion, your ending tier', () => {
    vi.useFakeTimers();
    const r = rig(new THREE.Vector3(300, 0, 5));
    r.story = { ...freshState(), started: true, kept: ['lobby', 'bar', 'poker', 'pool', 'craps', 'roulette'] };
    r.missions = freshMissions();
    r.f.request();
    r.step(1);
    expect(r.f.started).toBe(true);
    expect(r.f.evacuating).toBe(false);
    expect(r.f.tier).toBe('lastcall');
    r.step(60);
    expect(r.f.log).not.toContain('crewFind');
    expect(r.f.log).not.toContain('pa:1');
    const g = r.f.gather!;
    r.feet.set(g.spot.x, 0, g.spot.z);
    r.step(EVAC.lead + marks.done + AFTER.credits + 5, 0.25);
    expect(r.f.log).toContain('credits');
    expect(r.said).toContain('Rocco: [warm] Good night. Good goodbye.');
  });

  it('a fresh night every load: nothing carried over', () => {
    vi.useFakeTimers();
    const a = rig();
    a.f.request();
    a.step(1);
    expect(a.f.started).toBe(true);
    const b = rig();
    expect(b.f.started).toBe(false);
    expect(b.f.net.S).toBeNull();
    expect(b.f.goalState()).toBe('off');
    expect(new FinaleNet(() => 0).started).toBe(false);
  });
});

describe('shared: the host decides, everyone on the room clock', () => {
  it('the host sets it off for everyone; each runs out; the fire is the same moment everywhere; a late joiner joins outside', async () => {
    // Three machines with skewed clocks (the room clock lines them up).
    const room = await partyRoom([{ x: 10, z: 2 }, { x: 12, z: 2 }, { x: 14, z: 2 }], [0, 2500, -1300]);
    room.step(60 * 3);
    const nets = room.ms.map((m) => {
      const n = new FinaleNet(() => m.net.now());
      const prev = m.session.extraState;
      m.session.extraState = () => ({ ...(prev?.() ?? {}), ...n.fields(m.session.host) });
      m.frame.push(() => n.update(m.session.friendStates() as never, m.session.host));
      return n;
    });
    // A guest finishes everything: they ask; the host starts it for the room.
    nets[2].request();
    room.step(30);
    expect(nets.every((n) => n.started)).toBe(true);
    const S = nets[0].S!;
    for (const n of nets) expect(Math.abs(n.S! - S)).toBeLessThan(0.01);
    expect(nets.some((n) => n.late)).toBe(false);
    // Not everyone's out yet: no fire time.
    nets[0].where = nets[1].where = 'gathered';
    room.step(60 * 15);
    expect(nets[0].F).toBeNull();
    nets[2].where = 'gathered';
    room.step(30);
    const F = nets[0].F!;
    expect(F).not.toBeNull();
    room.step(30);
    for (const n of nets) expect(n.F).toBeCloseTo(F, 2);
    // The same instant on every machine's room clock.
    const at = room.ms.map((m) => m.net.now());
    expect(Math.max(...at) - Math.min(...at)).toBeLessThan(0.1);
    // Someone joins well after the alarm: they hear it, late (they join outside).
    room.step(60 * (LATE_AFTER + 2));
    const j = await room.join({ x: 300, z: 5 }, 700);
    const nj = new FinaleNet(() => j.net.now());
    const prev = j.session.extraState;
    j.session.extraState = () => ({ ...(prev?.() ?? {}), ...nj.fields(j.session.host) });
    j.frame.push(() => nj.update(j.session.friendStates() as never, j.session.host));
    room.step(60 * 4);
    expect(nj.started).toBe(true);
    expect(nj.late).toBe(true);
    expect(nj.F).toBeCloseTo(F, 1);
  });

  it('the time is up: the host sets the fire even if someone never made it out (security walks them out)', () => {
    let now = 0;
    const n = new FinaleNet(() => now);
    n.request();
    n.update([], true);
    const friends = [{ id: 'b', state: { fo: 0 } }];
    now = EVAC.limit;
    n.update(friends, true);
    expect(n.F).toBeNull();
    now = EVAC.limit + EVAC.grace + 0.1;
    n.update(friends, true);
    expect(n.F).toBeCloseTo(now + EVAC.lead, 5);
    // The host's word on the wire, in room milliseconds.
    expect(n.fields(true).fz).toEqual([0, Math.round(n.F! * 1000)]);
    expect(n.fields(false).fz).toBeUndefined();
  });
});

describe('keepsakes still say what they are', () => {
  it('(sanity) twelve rooms and three secrets', () => {
    expect(KEEPSAKES.filter((k) => !k.secret).length).toBe(12);
  });
});
