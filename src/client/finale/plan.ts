import { currentMission, MISSIONS, type MissionState } from '../missions';
import { ENDINGS, ending, ROOMS, roomsKept, secretsKept, type Ending, type StoryState } from '../lastnight/story';

/**
 * The ending, as numbers and rules (pure: no scene, no DOM; tests/finale.test.ts).
 *
 * Once you've done everything (every mission in the chain, and every room of
 * the Last Night) the demolition is moved up: the alarm goes, the PA tells
 * everyone to get out, your crew find you and lead you to the front doors,
 * and everyone gathers behind the police line across the street to watch it
 * come down. Out front early with fewer keepsakes, "Watch it come down" runs
 * the same gathering and implosion (no evacuation: you're already out).
 *
 * Times are on the room's clock (seconds): S, when the alarm went (the host's
 * word in a shared room), and F, when the charges fire (set once everyone's
 * at the line, or when the time's up). Everything else follows from those two,
 * so every machine plays the same countdown and the same collapse.
 */

export const EVAC = {
  /** The last goal ticked: this long (and quiet: no keepsake still being presented, no fight) before the alarm. */
  beat: 6,
  /** Seconds to get out before security walks you out (a fade to the line outside). */
  limit: 300,
  /** Security come up to you this long in, if you're still inside; and again, firmer. */
  warn: 225,
  warn2: 270,
  /** The PA: when each announcement goes (s after the alarm), cycling its lines. */
  pa: [1.5, 16, 55, 100, 150, 200, 250],
  /** Your crew find you, then shout for you to come on. */
  crewFind: 3,
  crewCall: 5,
  /** From the moment everyone's at the line to the charges: the foreman's word, then his count. */
  lead: 30,
  /** No later than this long after the time's up (escorted out: everyone's at the line by then). */
  grace: 6,
  /** The shortest evacuation (the countdown never starts before S + this, even if you were already out front). */
  minEvac: 12,
} as const;

/** The foreman on the PA: his warning, "on my count", then the count itself (F − 10 … F − 1). */
export const COUNT = { intro: 24, ready: 15, from: 10 } as const;

/** After the implosion settles: the crew's reflection, the group moment, the credits. */
export const AFTER = { reflect: 2, reflectGap: 5.5, group: 18, credits: 26 } as const;

// ---- the trigger ------------------------------------------------------------------------------

/** Every mission in the chain done (or passed by / skipped): nothing current. */
export const chainDone = (ms: MissionState) => currentMission(ms) === null;

/** Missions still to do in the chain (not done, skipped or passed by). */
export function missionsLeft(ms: MissionState): number {
  if (chainDone(ms)) return 0;
  let n = 0;
  for (const m of MISSIONS) if (!ms.done.includes(m.id) && !ms.skipped.includes(m.id) && !m.optional) n++;
  return Math.max(1, n);
}

/** "Complete every mission": the whole chain, and every room of the Last Night (the secrets are a bonus). */
export function everythingDone(ms: MissionState, s: StoryState): boolean {
  return chainDone(ms) && s.started && !s.ended && roomsKept(s) >= ROOMS.length;
}

/**
 * Waits for a short, quiet beat once everything's done, then says go (once):
 * the 12th keepsake gets its moment first, and a fight finishes.
 */
export class AutoTrigger {
  private t = 0;
  fired = false;
  update(dt: number, done: boolean, quiet: boolean): boolean {
    if (this.fired) return false;
    if (!done) {
      this.t = 0;
      return false;
    }
    if (quiet) this.t += dt;
    if (this.t < EVAC.beat) return false;
    this.fired = true;
    return true;
  }
}

// ---- the implosion's timing ---------------------------------------------------------------------

export interface ImplosionTimes {
  charges: number;
  collapse: number;
  dust: number;
  total: number;
}

/** The tower (implosion.ts, once primed): its centre (half way up it) and how far the debris and dense dust reach. */
export const TOWER = { center: { x: 300, y: 53, z: -52 }, danger: 62, dustReach: 84 } as const;

/** The implosion's moments, in seconds from the fire (implosionMarks). */
export interface ImplosionMarks {
  /** The charges begin (the lights go out, the first blasts a second later). */
  charges: number;
  /** The slab starts to drop. */
  collapse: number;
  /** It's down (onCollapsed): the cloud rolls out. */
  dust: number;
  /** The thin edge of the cloud reaches the police line. */
  atLine: number;
  /** Settled (onSettled). */
  done: number;
}

/**
 * When each part of the implosion starts, in seconds from the fire. The
 * times may be given as how long each part lasts (charges + collapse + dust
 * = total: implosion.ts) or as when each starts: either way, the marks.
 * `line`: how far the police line is from the tower's centre along the
 * ground, and how far the cloud's thin edge rolls (Implosion.dustReach) and
 * its dense part (dangerRadius): the surge is out past the danger radius
 * as the tower lands, then slows, about 2.6 m/s, toward its reach.
 */
export function implosionMarks(T: ImplosionTimes, line?: { dist: number; reach: number; danger: number }): ImplosionMarks {
  const durations = Math.abs(T.charges + T.collapse + T.dust - T.total) < 0.5 || T.collapse < T.charges || T.dust < T.collapse;
  const m = durations ? { charges: 0, collapse: T.charges, dust: T.charges + T.collapse, done: T.total } : { charges: T.charges, collapse: T.collapse, dust: T.dust, done: T.total };
  const roll = line ? Math.min(20, Math.max(4, (Math.min(line.dist, line.reach + 6) - line.danger) / 2.6)) : 10;
  return { ...m, atLine: Math.min(m.done - 8, m.dust + roll) };
}

/** The crowd's moments after the fire, relative to the marks (s). */
export const REACT = {
  /** A flinch at the first blasts (the first charge 0.9 s in, heard a quarter second later). */
  flinch: 1.2,
  /** The gasp: just as the slab starts to drop. */
  gasp: 0.3,
  /** The cheer: once it's down (and the rumble's arrived). */
  cheer: 0.8,
  /** The hush as the cloud climbs. */
  silence: 3.5,
  /** The boys' first words. */
  awe: 5.5,
  /** The street dust (outside.ts) set rolling this long before it reaches the line. */
  dustLead: 7,
  /** Coughing once it's at the line. */
  cough: 0.5,
} as const;

// ---- the cues -------------------------------------------------------------------------------

export type CueId =
  | 'alarm'
  | `pa:${number}`
  | 'crewFind'
  | 'crewCall'
  | 'warn'
  | 'warn2'
  | 'escort'
  | 'foremanIntro'
  | 'foremanReady'
  | `count:${number}`
  | 'fire'
  | 'charges'
  | 'gasp'
  | 'cheer'
  | 'silence'
  | 'crewAwe'
  | 'dust'
  | 'cough'
  | 'settled'
  | `reflect:${number}`
  | 'group'
  | 'credits';

export interface Cue {
  id: CueId;
  /** Room time (s). */
  at: number;
  /** Must run even when it's long past (a late joiner): it changes state, not just a moment. */
  must?: boolean;
  /** Only while you're still inside (the evacuation's own moments). */
  inside?: boolean;
}

/**
 * Every cue of the ending, on the room's clock: from S (the alarm) the
 * evacuation's; from F (the fire, once it's set) the countdown's, the
 * implosion's and what comes after (`marks`: implosionMarks).
 */
export function cueList(S: number, F: number | null, marks: ImplosionMarks): Cue[] {
  const out: Cue[] = [{ id: 'alarm', at: S, must: true }];
  EVAC.pa.forEach((t, i) => out.push({ id: `pa:${i}`, at: S + t, inside: i > 0 }));
  out.push({ id: 'crewFind', at: S + EVAC.crewFind, inside: true, must: true });
  out.push({ id: 'crewCall', at: S + EVAC.crewCall, inside: true });
  out.push({ id: 'warn', at: S + EVAC.warn, inside: true });
  out.push({ id: 'warn2', at: S + EVAC.warn2, inside: true });
  out.push({ id: 'escort', at: S + EVAC.limit, inside: true, must: true });
  if (F !== null) {
    out.push({ id: 'foremanIntro', at: F - COUNT.intro });
    out.push({ id: 'foremanReady', at: F - COUNT.ready });
    for (let n = COUNT.from; n >= 1; n--) out.push({ id: `count:${n}`, at: F - n });
    out.push({ id: 'fire', at: F, must: true });
    out.push({ id: 'charges', at: F + marks.charges + REACT.flinch });
    out.push({ id: 'gasp', at: F + marks.collapse + REACT.gasp });
    out.push({ id: 'cheer', at: F + marks.dust + REACT.cheer });
    out.push({ id: 'silence', at: F + marks.dust + REACT.silence });
    out.push({ id: 'crewAwe', at: F + marks.dust + REACT.awe });
    out.push({ id: 'dust', at: F + Math.max(marks.dust + REACT.silence, marks.atLine - REACT.dustLead) });
    out.push({ id: 'cough', at: F + Math.max(marks.dust + REACT.awe + 2, marks.atLine + REACT.cough) });
    const settled = F + marks.done;
    out.push({ id: 'settled', at: settled, must: true });
    for (let i = 0; i < 3; i++) out.push({ id: `reflect:${i}`, at: settled + AFTER.reflect + i * AFTER.reflectGap });
    out.push({ id: 'group', at: settled + AFTER.group });
    out.push({ id: 'credits', at: settled + AFTER.credits, must: true });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Runs the cues as the room's clock passes them, each once. A cue more than
 * `stale` seconds past when first seen (you joined late, or the fire time
 * arrived after its countdown began) is skipped, unless it `must` run; the
 * evacuation's own cues only while you're inside.
 */
export class CueRunner {
  private done = new Set<string>();
  constructor(private stale = 2.5) {}

  /** The cues due now, in order. */
  due(list: readonly Cue[], now: number, inside: boolean): Cue[] {
    const out: Cue[] = [];
    for (const c of list) {
      if (c.at > now) break;
      if (this.done.has(c.id)) continue;
      this.done.add(c.id);
      if (c.inside && !inside) continue;
      if (!c.must && now - c.at > this.stale) continue;
      out.push(c);
    }
    return out;
  }

  ran(id: CueId) {
    return this.done.has(id);
  }
}

// ---- where everyone stands --------------------------------------------------------------------

/**
 * The boulevard (entranceplan.ts BLVD, z 26 … 50): the police line runs just
 * past the median (36.2 … 39.8), across the closed eastbound lanes, the crowd
 * behind it on the road up to the far kerb. Far enough back (≈ 93 m from the
 * tower) that over the canopy you see the tower whole, its base going and the
 * pile; nearer, the canopy hides them.
 */
const LINE_MIN = 40.3;
const LINE_MAX = 43;

export interface Gather {
  /** The police line: barricades along z = lineZ from x0 to x1 (a gap at each end to walk round). */
  lineZ: number;
  x0: number;
  x1: number;
  /** Your place in the front row, and which way that faces (the tower: yaw and pitch as the player's rig takes them). */
  spot: { x: number; z: number };
  yaw: number;
  pitch: number;
  /** Your crew's places either side of you. */
  crew: { x: number; z: number }[];
  /** The crowd's area behind the line. */
  crowd: { x0: number; x1: number; z0: number; z1: number };
  /** Walked round this end of the barricades. */
  gapX: number;
}

/** The view up at the tower on a flat screen (in a headset your head decides): its whole height, the pile at the bottom. */
export const VIEW_PITCH = 0.36;

/**
 * The viewing spot, from the implosion's centre (half way up the tower) and
 * danger radius: the police line across the closed boulevard, well beyond the
 * danger (between LINE_MIN and LINE_MAX); your place in the front row a little
 * east of the tower's middle (the short way round from the doors, between the
 * median's palms), facing it, looking up at about 70% of the centre's height
 * (pitch ≈ 0.36: the base and the pile low in the view, the top in it).
 */
export function gatherPlan(center: { x: number; y?: number; z: number }, danger: number): Gather {
  const lineZ = Math.min(LINE_MAX, Math.max(LINE_MIN, center.z + danger * 1.5));
  const x0 = center.x - 30,
    x1 = center.x + 30;
  const spot = { x: center.x + 6, z: lineZ + 0.9 };
  const yaw = Math.atan2(-(center.x - spot.x), -(center.z - spot.z));
  const flat = Math.hypot(center.x - spot.x, center.z - spot.z);
  const pitch = center.y && center.y > 5 ? Math.atan2(center.y * 0.7 - 1.65, flat) : VIEW_PITCH;
  const crew = [
    { x: spot.x - 1.1, z: spot.z + 0.15 },
    { x: spot.x + 1.1, z: spot.z + 0.15 },
    { x: spot.x + 0.4, z: spot.z + 1.2 },
  ];
  return { lineZ, x0, x1, spot, yaw, pitch, crew, crowd: { x0: x0 + 1, x1: x1 - 1, z0: lineZ + 0.7, z1: lineZ + 7 }, gapX: x1 + 2.2 };
}

/** Your place on the line before the tower's been primed (main.ts: the debug view, the crowd's spawn point). */
export function viewSpot() {
  const g = gatherPlan(TOWER.center, TOWER.danger);
  return { x: g.spot.x, z: g.spot.z, yaw: g.yaw, pitch: g.pitch };
}

/** How far your place on the line is from the tower's centre, along the ground. */
export const lineDistance = (g: Gather, center: { x: number; z: number }) => Math.hypot(g.spot.x - center.x, g.spot.z - center.z);

/** At your place on the line (close enough: the crowd's all round). */
export const atSpot = (g: Gather, f: { x: number; z: number }) => f.z > g.lineZ && f.z < g.lineZ + 6 && f.x > g.x0 && f.x < g.x1 + 4 && Math.hypot(f.x - g.spot.x, f.z - g.spot.z) < 9;

// ---- the phases -----------------------------------------------------------------------------

export type FinalePhase = 'idle' | 'evac' | 'outside' | 'gathered' | 'countdown' | 'implosion' | 'after' | 'credits';

/** Where you are in the ending, from the room's clock and where you stand. */
export function phaseAt(now: number, S: number | null, F: number | null, done: number, where: 'inside' | 'outside' | 'gathered'): FinalePhase {
  if (S === null || now < S) return 'idle';
  if (F !== null && now >= F - COUNT.from) {
    if (now < F) return 'countdown';
    if (now < F + done) return 'implosion';
    return now < F + done + AFTER.credits ? 'after' : 'credits';
  }
  return where === 'inside' ? 'evac' : where;
}

/** Seconds left to get out (the watch's timer), or null once you're out. */
export function timeLeft(now: number, S: number, inside: boolean): number | null {
  if (!inside) return null;
  return Math.max(0, S + EVAC.limit - now);
}

/** "4:05" */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---- the credits ----------------------------------------------------------------------------

export interface FinaleStats {
  /** Chips won (+) or lost (−) tonight at the games. */
  chipsWon: number;
  drinks: number;
  fights: number;
  fightsWon: number;
  missions: number;
}

export interface Credits {
  ending: Ending;
  title: string;
  line: string;
  /** The roll, top to bottom: [heading, lines]. */
  sections: { head: string; lines: string[] }[];
}

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

/** The end card's credits roll: the ending, your night in numbers, the crew, the thanks. */
export function credits(s: StoryState, st: FinaleStats, everything: boolean): Credits {
  const e = ending(s);
  const E = ENDINGS[e];
  const kept = roomsKept(s),
    secrets = secretsKept(s);
  const sections: Credits['sections'] = [
    { head: 'No Tomorrow', lines: ['Palazzo Lago', '1995 – 2026'] },
    {
      head: 'Your last night',
      lines: [
        `${st.chipsWon >= 0 ? 'Chips won' : 'Chips lost'}: ${money(Math.abs(st.chipsWon))}`,
        `Drinks: ${Math.round(st.drinks)}`,
        `Fights: ${st.fights}${st.fights ? ` (won ${st.fightsWon})` : ''}`,
        `Missions: ${st.missions}/${MISSIONS.length}`,
        `Keepsakes: ${kept}/${ROOMS.length}${secrets ? ` + ${secrets} secret` : ''}`,
      ],
    },
    { head: 'Your crew', lines: ['Rocco', 'Dev', 'Mikey'] },
    {
      head: 'With thanks to',
      lines: ['Everyone who ever checked in', 'The dealers, the bartenders, the piano man', 'Nixie Vale and the pool deck', 'The league regulars at Palazzo Lanes', 'Thirty-one years of last calls'],
    },
    { head: everything ? 'Every room said goodbye.' : E.title, lines: ['Thanks for playing.'] },
  ];
  return { ending: e, title: E.title, line: E.line, sections };
}
