import { currentObjective, OBJECTIVES, type ObjectiveId } from './arrival';
import { COUNTERS, KEEPSAKES, nextHint, ROOMS, roomsKept, SECRETS, secretsKept, skyLabel, type Keepsake, type RoomId, type StoryState } from './lastnight/story';

/**
 * Your goals, as one checklist (the watch's Goals card in VR, the Goals panel
 * on a screen): pure, no scene, no DOM (tests/goals.test.ts).
 *
 *  - Before the Last Night: the arrival objectives (arrival.ts: check in, your
 *    room, the casino, the pool party), then one more: start the Last Night.
 *  - Once it's on: its twelve rooms, ticked as each keepsake's earned, how many
 *    (3/12) and the sky; the secrets only once found (else "??? 2 hidden").
 *
 * The current item is highlighted, with where it is (place · floor). Nothing
 * here is saved: every load is a fresh night.
 */

export interface GoalItem {
  /** 'a-checkin' (arrival), 'ln-start', 'ln-poker' (a room), 'ls-swim' (a found secret). */
  id: string;
  label: string;
  /** The objective line on a screen (top left): a little longer than the label. */
  line: string;
  /** Where to go: "Poker room · Casino floor". */
  where: string;
  done: boolean;
  /** Optional and passed by (your room, once you've gone on): drawn as a dash, not a check. */
  skipped?: boolean;
  current?: boolean;
  secret?: boolean;
}

export interface GoalsView {
  /** Which list: arriving (and starting the Last Night), or the Last Night's rooms. */
  kind: 'arrival' | 'lastnight';
  /** "Goals", "The Last Night". */
  title: string;
  /** Checked / to check ("3/12"). */
  done: number;
  total: number;
  /** A line under the title: the sky ("The night is young"), "On hold", … */
  sub: string | null;
  items: GoalItem[];
  /** Secrets not found yet (shown as "??? n hidden"); 0 before the night's on. */
  hiddenSecrets: number;
  /** What to do now (also in `items`, marked current); null: nothing left. */
  current: GoalItem | null;
}

/** The elevator floors (story.ts Keepsake.floor) as the lift panel reads them (areas/liftlogic.ts). */
export const FLOOR_NAMES: Record<string, string> = { G: 'Lobby', C: 'Casino floor', M: 'Promenade', B: 'Palazzo Lanes, floor 3', '32': 'Floor 32', '?': 'Anywhere' };

/** Where a keepsake's room is: "Poker room · Casino floor" (no repeat when the place is the floor's name). */
export function keepsakeWhere(k: Keepsake): string {
  const floor = FLOOR_NAMES[k.floor] ?? `Floor ${k.floor}`;
  return floor.startsWith(k.place) ? floor : `${k.place} · ${floor}`;
}

/** Where each arrival objective is. */
export const ARRIVAL_WHERE: Record<ObjectiveId, string> = {
  checkin: 'Front desk · Lobby',
  room: 'Suite 3201 · Floor 32 (lifts)',
  casino: 'Casino floor · Floor 1',
  pool: 'Pool deck · Casino floor',
};

/** The arrival list's last item: the nudge into the Last Night. */
export const START_ITEM = { id: 'ln-start', label: 'Start The Last Night', line: 'Start The Last Night (the notice at the front desk, or the menu)', where: 'Notice at the front desk · Menu' } as const;

export interface GoalsInput {
  /** Arrival objectives done (ArrivalGuide.done). */
  arrival: ReadonlySet<ObjectiveId>;
  /** The Last Night's state (LastNight.state). */
  story: StoryState;
  /** The room the crew last suggested (LastNight.hinted): the current item while it's still to do. */
  hinted?: RoomId | null;
}

/** The checklist now. */
export function goalsView(i: GoalsInput): GoalsView {
  const s = i.story;
  if (s.started && !s.ended) return lastNightView(s, i.hinted ?? null);
  const cur = currentObjective(i.arrival);
  const items: GoalItem[] = OBJECTIVES.map((o, n) => {
    const done = i.arrival.has(o.id);
    const skipped = !done && !!o.optional && OBJECTIVES.slice(n + 1).some((x) => i.arrival.has(x.id));
    return { id: 'a-' + o.id, label: o.watch + (o.optional ? ' (optional)' : ''), line: o.label, where: ARRIVAL_WHERE[o.id], done, skipped: skipped || undefined, current: cur?.id === o.id || undefined };
  });
  items.push({ ...START_ITEM, label: s.ended ? 'Start another Last Night' : START_ITEM.label, line: s.ended ? 'Start another Last Night (the menu)' : START_ITEM.line, done: false, current: !cur || undefined });
  const counted = items.filter((x) => !x.skipped);
  return {
    kind: 'arrival',
    title: 'Goals',
    done: counted.filter((x) => x.done).length,
    total: counted.length,
    sub: s.ended ? 'The Last Night is over' : null,
    items,
    hiddenSecrets: 0,
    current: items.find((x) => x.current) ?? null,
  };
}

function lastNightView(s: StoryState, hinted: RoomId | null): GoalsView {
  // The room the crew suggested, while it's still to do; else the first open one in the night's usual flow.
  const next = !s.paused ? (hinted && !s.kept.includes(hinted) ? hinted : (nextHint(s, null)?.id as RoomId | undefined) ?? null) : null;
  const items: GoalItem[] = KEEPSAKES.filter((k) => !k.secret).map((k) => ({
    id: 'ln-' + k.id,
    label: k.id === 'food' && !s.kept.includes('food') && s.ate.length ? `${k.place} ${s.ate.length}/${COUNTERS.length}` : k.place,
    line: `Last Night: ${keepsakeWhere(k)}`,
    where: keepsakeWhere(k),
    done: s.kept.includes(k.id),
    current: k.id === next || undefined,
  }));
  // Secrets: only once found.
  for (const k of KEEPSAKES) if (k.secret && s.kept.includes(k.id)) items.push({ id: 'ls-' + k.id, label: k.name, line: k.name, where: k.place, done: true, secret: true });
  return {
    kind: 'lastnight',
    title: 'The Last Night',
    done: roomsKept(s),
    total: ROOMS.length,
    sub: s.paused ? 'On hold · resume from the menu' : skyLabel(s),
    items,
    hiddenSecrets: SECRETS.length - secretsKept(s),
    current: items.find((x) => x.current) ?? null,
  };
}

/** Items checked in `next` that weren't in `prev` (a checklist moving on), in list order. */
export function newlyChecked(prev: GoalsView | null, next: GoalsView): GoalItem[] {
  if (!prev) return [];
  const was = new Set(prev.items.filter((x) => x.done).map((x) => x.id));
  return next.items.filter((x) => x.done && !was.has(x.id));
}

/** The toast for a check: "✓ Poker room · 3/12 · Next: Lago Luxe". */
export function checkToast(item: GoalItem, v: GoalsView): string {
  const count = v.kind === 'arrival' ? '' : ` · ${v.done}/${v.total}`;
  return `✓ ${item.label}${count} · ${v.current ? `Next: ${v.current.label}` : 'All done'}`;
}

/** Seconds without progress before a gentle nudge toward the current goal. */
export const NUDGE_AFTER = 150;

/**
 * When to nudge: once you've gone NUDGE_AFTER seconds without ticking anything
 * off, once per goal (never again for the same one), and only when nothing
 * else is being said (`quiet`: no hint showing or waiting, not mid-fight). A
 * nudge that has to wait goes as soon as it's quiet.
 */
export class Nudger {
  private idle = 0;
  private sig = '';
  private nudged = new Set<string>();

  constructor(private after = NUDGE_AFTER) {}

  /** Seconds since the list last moved on. */
  get since() {
    return this.idle;
  }

  /** Returns the goal to nudge toward now, or null. */
  update(dt: number, v: GoalsView, quiet: boolean): GoalItem | null {
    const sig = v.items.map((x) => (x.done ? '1' : '0')).join('') + (v.current?.id ?? '');
    if (sig !== this.sig) {
      this.sig = sig;
      this.idle = 0;
    }
    this.idle += dt;
    const cur = v.current;
    if (!cur || this.idle < this.after || !quiet || this.nudged.has(cur.id)) return null;
    this.nudged.add(cur.id);
    return cur;
  }
}
