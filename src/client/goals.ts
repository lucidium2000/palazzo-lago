import {
  canSkip,
  currentGoal,
  FLOOR_NAMES,
  GOALS,
  goalLine,
  goalsDone,
  goalsLeft,
  progressFrac,
  progressText,
  SECRET_KEEPSAKES,
  SECRETS,
  secretsFound,
  skyLabel,
  type Keepsake,
  type NightState,
} from './lastnight/story';

/**
 * The night's one list (the watch's Goals card in VR, the Goals panel on a
 * screen, the pad's card): pure, no scene, no DOM (tests/goals.test.ts).
 *
 * The Last Night's goals (lastnight/story.ts GOALS) in the night's usual flow,
 * each ticked when it's done (its keepsake handed over with it), how many
 * (3/14) and the sky; the secrets only once found (else "??? 2 hidden"); and,
 * last, the ending: what sets it off, then the way out. The current item (what
 * the crew suggests) is highlighted, with where it is. Nothing here is saved:
 * every load is a fresh night.
 */

export interface GoalItem {
  /** 'g-craps' (a goal), 's-swim' (a found secret), 'out' (the ending). */
  id: string;
  /** The short line (the watch's list). */
  label: string;
  /** The objective line on a screen (top left). */
  line: string;
  /** Where to go: "Poker room · Casino floor". */
  where: string;
  done: boolean;
  /** Skipped (drawn as a dash, not a check). */
  skipped?: boolean;
  current?: boolean;
  secret?: boolean;
  /** What to do, in full, with its count and any relaxing. */
  detail?: string;
  /** Its line of why (the crew's voice, text only). */
  why?: string;
  /** The keepsake it earns (shown once it's done). */
  keepsake?: string;
  /** A count ("$120/$300") and how far along (0..1). */
  progress?: string;
  frac?: number;
  /** Chips on completion. */
  reward?: number;
  /** May be skipped now (your room, or relaxed after being stuck). */
  skippable?: boolean;
}

export interface GoalsView {
  title: string;
  /** Done / on the list ("3/14"). */
  done: number;
  total: number;
  /** The sky ("The night is young"). */
  sub: string | null;
  items: GoalItem[];
  /** Secrets not found yet (shown as "??? n hidden"). */
  hiddenSecrets: number;
  /** What to do now (also in `items`, marked current); null: nothing left. */
  current: GoalItem | null;
}

/** Where a keepsake's place is: "Poker room · Casino floor" (no repeat when the place is the floor's name). */
export function keepsakeWhere(k: Keepsake): string {
  const floor = FLOOR_NAMES[k.floor] ?? `Floor ${k.floor}`;
  return floor.startsWith(k.place) ? floor : `${k.place} · ${floor}`;
}

export interface GoalsInput {
  /** The night (LastNight.state). */
  night: NightState;
  /** The ending (finale/): not yet, getting out, out front, or seen through. */
  finale?: FinaleGoal;
}

export type FinaleGoal = 'off' | 'evac' | 'outside' | 'done';

/** The list's last item: the ending, and what sets it off. */
export const OUT_ITEM = {
  id: 'out',
  label: 'Watch it come down',
  where: 'Front doors · Lobby',
} as const;

/** The checklist now. */
export function goalsView(i: GoalsInput): GoalsView {
  const s = i.night;
  const fin = i.finale ?? 'off';
  const cur = fin === 'off' && !s.ended ? currentGoal(s) : null;
  const items: GoalItem[] = GOALS.map((g) => {
    const done = s.done.includes(g.id);
    const skipped = !done && s.skipped.includes(g.id);
    const progress = !done ? (progressText(g, s) ?? undefined) : undefined;
    return {
      id: 'g-' + g.id,
      // The $300's running total replaces its name once there's some ("Won $120/$300").
      label: progress && (s.progress[g.id] ?? 0) > 0 ? `Won ${progress}` : g.watch,
      line: goalLine(g, s),
      where: g.where,
      done,
      skipped: skipped || undefined,
      current: cur?.id === g.id || undefined,
      detail: goalLine(g, s),
      why: g.why,
      keepsake: g.name,
      progress,
      frac: g.need ? progressFrac(g, s) : undefined,
      reward: g.reward,
      skippable: (fin === 'off' && canSkip(s, g.id)) || undefined,
    };
  });
  // Secrets: only once found.
  for (const k of SECRET_KEEPSAKES) if (s.secrets.includes(k.id as never)) items.push({ id: 's-' + k.id, label: k.name, line: k.name, where: keepsakeWhere(k), done: true, secret: true, keepsake: k.name });
  // The last item: the ending. What sets it off, until it's on; then the way out.
  const left = goalsLeft(s);
  const outDetail =
    fin === 'evac'
      ? 'Evacuate: follow the green arrows to the lifts, down to the Lobby and out the front doors'
      : fin === 'outside'
        ? 'Across the street, behind the police line: watch it come down'
          : fin === 'done' || s.ended
          ? 'Goodbye, Palazzo Lago'
          : left
            ? `It comes down once the list is done (${left} to go) · or walk out front any time to watch it early`
            : 'Everything done: any moment now';
  items.push({ ...OUT_ITEM, label: fin === 'evac' ? "Get out: it's coming down" : OUT_ITEM.label, line: outDetail, detail: outDetail, done: fin === 'done' || s.ended, current: fin === 'evac' || fin === 'outside' || (!cur && fin === 'off' && !s.ended) || undefined });
  return {
    title: 'The Last Night',
    done: goalsDone(s),
    total: GOALS.length,
    sub: s.ended ? 'The night is over' : skyLabel(s),
    items,
    hiddenSecrets: SECRETS.length - secretsFound(s),
    current: items.find((x) => x.current) ?? null,
  };
}

/** Items checked in `next` that weren't in `prev` (the list moving on), in list order. */
export function newlyChecked(prev: GoalsView | null, next: GoalsView): GoalItem[] {
  if (!prev) return [];
  const was = new Set(prev.items.filter((x) => x.done).map((x) => x.id));
  return next.items.filter((x) => x.done && !was.has(x.id));
}

/** The toast for a check: "✓ Win at craps · 3/14 · Next: Porkbelly 5×". */
export function checkToast(item: GoalItem, v: GoalsView): string {
  return `✓ ${item.label} · ${v.done}/${v.total} · ${v.current ? `Next: ${v.current.label}` : 'All done'}`;
}

/** Seconds without progress before a gentle nudge toward the current goal. */
export const NUDGE_AFTER = 150;

/**
 * When to nudge: once you've gone NUDGE_AFTER seconds without ticking anything
 * off, once per goal (never again for the same one), and only when nothing
 * else is being said (`quiet`). A nudge that has to wait goes as soon as it's
 * quiet. The one system that pushes you along: the crew's hint, the watch's
 * buzz and (VR) a line in the info strip all come from it (goalscard.ts).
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
    const sig = v.items.map((x) => (x.done ? '1' : '0') + (x.progress ?? '')).join('') + (v.current?.id ?? '');
    if (sig !== this.sig) {
      this.sig = sig;
      this.idle = 0;
    }
    this.idle += dt;
    const cur = v.current;
    if (!cur || !cur.id.startsWith('g-') || this.idle < this.after || !quiet || this.nudged.has(cur.id)) return null;
    this.nudged.add(cur.id);
    return cur;
  }
}

/** The goal ids of the list's items ('g-craps' → 'craps'). */
export const goalIdOf = (itemId: string) => (itemId.startsWith('g-') ? itemId.slice(2) : null);
