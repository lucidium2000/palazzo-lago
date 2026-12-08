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

/**
 * When each part of the implosion starts, in seconds from the fire. The
 * times may be given as how long each part lasts (charges + collapse + dust
 * = total) or as when each starts: either way, the marks.
 */
export function implosionMarks(T: ImplosionTimes): { charges: number; collapse: number; dust: number; done: number } {
  const durations = Math.abs(T.charges + T.collapse + T.dust - T.total) < 0.5 || T.collapse < T.charges || T.dust < T.collapse;
  if (durations) return { charges: 0, collapse: T.charges, dust: T.charges + T.collapse, done: T.total };
  return { charges: T.charges, collapse: T.collapse, dust: T.dust, done: T.total };
}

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
export function cueList(S: number, F: number | null, marks: ReturnType<typeof implosionMarks>): Cue[] {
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
    out.push({ id: 'charges', at: F + marks.charges + 0.1 });
    out.push({ id: 'gasp', at: F + marks.collapse + 0.4 });
    out.push({ id: 'cheer', at: F + marks.collapse + 3.2 });
    out.push({ id: 'silence', at: F + marks.dust - 0.5 });
    out.push({ id: 'crewAwe', at: F + marks.dust + 1.2 });
    out.push({ id: 'dust', at: F + marks.dust + 3 });
    out.push({ id: 'cough', at: F + marks.dust + 6 });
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

/** The boulevard (entranceplan.ts BLVD): its near edge, and the far side of the closed road. */
const LINE_MIN = 27;
const LINE_MAX = 34;

export interface Gather {
  /** The police line: barricades along z = lineZ from x0 to x1 (a gap at each end to walk round). */
  lineZ: number;
  x0: number;
  x1: number;
  /** Your place in the front row, and which way that faces (the tower: yaw as the player's rig takes it). */
  spot: { x: number; z: number };
  yaw: number;
  /** Your crew's places either side of you. */
  crew: { x: number; z: number }[];
  /** The crowd's area behind the line. */
  crowd: { x0: number; x1: number; z0: number; z1: number };
  /** Walked round this end of the barricades. */
  gapX: number;
}

/**
 * The viewing spot, from the implosion's centre and danger radius: the
 * police line across the closed boulevard, beyond the danger (and no nearer
 * than the boulevard's near kerb, nor further than its far side); your place
 * in the front row a little east of the tower's middle (the short way round
 * from the doors), facing it.
 */
export function gatherPlan(center: { x: number; z: number }, danger: number): Gather {
  const lineZ = Math.min(LINE_MAX, Math.max(LINE_MIN, center.z + danger + 2));
  const x0 = center.x - 30,
    x1 = center.x + 30;
  const spot = { x: center.x + 12, z: lineZ + 0.9 };
  const yaw = Math.atan2(-(center.x - spot.x), -(center.z - spot.z));
  const crew = [
    { x: spot.x - 1.1, z: spot.z + 0.15 },
    { x: spot.x + 1.1, z: spot.z + 0.15 },
    { x: spot.x + 0.4, z: spot.z + 1.2 },
  ];
  return { lineZ, x0, x1, spot, yaw, crew, crowd: { x0: x0 + 1, x1: x1 - 1, z0: lineZ + 0.7, z1: lineZ + 7 }, gapX: x1 + 2.2 };
}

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
