/**
 * How happy each person in the casino is with you (and your friends): a
 * happiness scale of 1 (very sad / fed up) to 10 (very happy). Pure logic, no
 * DOM, no three.js (tests/mood.test.ts).
 *
 * Everyone starts around the middle: 4, 5 or 6, picked from who they are (their
 * uid), so every machine in the room starts with the same numbers before the
 * host has said anything. Then what you do changes it:
 *
 *  - bumping into them             -1   (once per 2 s per person per player)
 *  - a nice or neutral word, or an
 *    answer to their question       +1   (once per 8 s per person: no spamming "nice")
 *  - an insult                     -1   (once per 4 s)
 *  - a slap                        -4   (every one that lands: one slap and a neutral guest is fed up)
 *  - a punch                       -5   (every one that lands)
 *  - taking their drink, food or
 *    money (out of their hand, or
 *    from in front of them: theft.ts) -4  (one theft, one hit: 3 s per person per player)
 *  - giving it back quickly        +3   (`returned`: they calm down)
 *  - hurting someone near them
 *    (a witness, within ~6 feet)   -2   (once per 6 s per person)
 *  - you beat them in a fight       → 1
 *  - they beat you                  → 5 (they've had their say: back to neutral)
 *  - your finger in their mouth    -3   (mouthplay.ts: a mild assault; once per 2 s)
 *  - your hand over their mouth
 *    again (smothered)             -2   (the first time: -1, `gag`)
 *  - something odd put in their
 *    mouth, or pestered to eat     -1   (`gag`, once per 2 s)
 *  - fed a bite / given a sip they
 *    wanted                        +1   (`fed`, once per 12 s)
 *  - a drink poured down them      -2   (`splutter`, once per 4 s)
 *
 * Clamped to 1..10. Bands: 1–3 unhappy, 4–7 neutral, 8–10 happy. Very slowly
 * they drift back toward 5 on their own (one point per three minutes without
 * anything happening to them). Nothing is saved: every load starts fresh.
 *
 * The host's book is the room's truth (net/moodsync.ts); a guest's book is a
 * mirror it sets values into (and predicts its own player's moves in).
 */

export type MoodEvent = 'bump' | 'nice' | 'insult' | 'slap' | 'punch' | 'steal' | 'witness' | 'fightWin' | 'fightLoss' | 'finger' | 'smother' | 'gag' | 'fed' | 'splutter' | 'returned';
/** (Sent by index: new events go on the end.) */
export const MOOD_EVENTS: readonly MoodEvent[] = ['bump', 'nice', 'insult', 'slap', 'punch', 'steal', 'witness', 'fightWin', 'fightLoss', 'finger', 'smother', 'gag', 'fed', 'splutter', 'returned'];

export type MoodBand = 'unhappy' | 'neutral' | 'happy';

export const MOOD_MIN = 1;
export const MOOD_MAX = 10;
export const MOOD_NEUTRAL = 5;

/** What each event does: a change, or (`to`) a value it sets. */
export const MOOD_RULES: Record<MoodEvent, { delta?: number; to?: number; gap: number }> = {
  bump: { delta: -1, gap: 2 },
  nice: { delta: +1, gap: 8 },
  insult: { delta: -1, gap: 4 },
  slap: { delta: -4, gap: 0 },
  punch: { delta: -5, gap: 0 },
  steal: { delta: -4, gap: 3 },
  witness: { delta: -2, gap: 6 },
  fightWin: { to: 1, gap: 0 },
  fightLoss: { to: 5, gap: 0 },
  finger: { delta: -3, gap: 2 },
  smother: { delta: -2, gap: 2 },
  gag: { delta: -1, gap: 2 },
  fed: { delta: +1, gap: 12 },
  splutter: { delta: -2, gap: 4 },
  returned: { delta: +3, gap: 3 },
};

/** Drift back toward 5: one point per this long (s) with nothing happening to them. */
export const MOOD_DRIFT = 180;

export const clampMood = (v: number) => Math.max(MOOD_MIN, Math.min(MOOD_MAX, Math.round(v)));

export function moodBand(v: number): MoodBand {
  return v <= 3 ? 'unhappy' : v >= 8 ? 'happy' : 'neutral';
}

/** Where someone starts: 4, 5 or 6, the same on every machine (from their uid). */
export function startMood(uid: number): number {
  const h = Math.sin((uid + 1) * 91.3458 + 17.17) * 47453.5453;
  const f = h - Math.floor(h);
  return 4 + Math.min(2, Math.floor(f * 3));
}

export interface MoodChange {
  uid: number;
  from: number;
  to: number;
  ev: MoodEvent | 'drift' | 'set';
}

/** Everyone's happiness, by uid. */
export class MoodBook {
  private v = new Map<number, number>();
  /** When something last happened to them (for the drift). */
  private touched = new Map<number, number>();
  /** Debounce: `${uid}|${who}|${ev}` → when it last counted (nice and witness are per person, whoever did it). */
  private last = new Map<string, number>();
  private driftT = 0;
  /** Called on every change (net/moodsync.ts sends the host's). */
  onChange: ((c: MoodChange) => void) | null = null;

  get(uid: number): number {
    return this.v.get(uid) ?? startMood(uid);
  }

  band(uid: number): MoodBand {
    return moodBand(this.get(uid));
  }

  /** Set a value outright (the host's word, a debug hook). */
  set(uid: number, value: number, ev: MoodChange['ev'] = 'set', now?: number) {
    const from = this.get(uid);
    const to = clampMood(value);
    this.v.set(uid, to);
    if (now !== undefined) this.touched.set(uid, now);
    if (to !== from) this.onChange?.({ uid, from, to, ev });
  }

  /**
   * Something happened to them (`who`: the player who did it). Returns the new
   * value, or null when it didn't count (too soon after the last one like it).
   */
  apply(uid: number, ev: MoodEvent, who: string, now: number): number | null {
    const r = MOOD_RULES[ev];
    if (r.gap > 0) {
      const key = `${uid}|${ev === 'nice' || ev === 'witness' || ev === 'fed' ? '*' : who}|${ev}`;
      const was = this.last.get(key);
      if (was !== undefined && now - was < r.gap && now >= was) return null;
      this.last.set(key, now);
    }
    const from = this.get(uid);
    const to = clampMood(r.to !== undefined ? r.to : from + (r.delta ?? 0));
    this.touched.set(uid, now);
    this.v.set(uid, to);
    if (to !== from) this.onChange?.({ uid, from, to, ev });
    return to;
  }

  /** Each frame or so: anyone left alone long enough moves a point back toward 5. */
  drift(now: number) {
    if (now - this.driftT < 5) return;
    this.driftT = now;
    for (const [uid, val] of this.v) {
      if (val === MOOD_NEUTRAL) continue;
      const t = this.touched.get(uid) ?? 0;
      if (now - t < MOOD_DRIFT) continue;
      this.touched.set(uid, now);
      this.set(uid, val + (val < MOOD_NEUTRAL ? 1 : -1), 'drift');
    }
  }

  /** Everyone whose value isn't where they started (for a late joiner): [uid, value]. */
  snapshot(): [number, number][] {
    const out: [number, number][] = [];
    for (const [uid, val] of this.v) if (val !== startMood(uid)) out.push([uid, val]);
    return out;
  }

  /** Everyone known, start values included (debugging). */
  entries(): [number, number][] {
    return [...this.v.entries()];
  }

  reset() {
    this.v.clear();
    this.touched.clear();
    this.last.clear();
  }
}

/** About six feet: anyone this close (m) to someone you hurt saw it up close (a witness). */
export const WITNESS_R = 1.8;

/**
 * The people right beside someone you hurt (within `r`, the victim and
 * anyone without a mood excluded: your crew, friends' avatars, performers).
 */
export function bystanders<T extends { pos: { x: number; z: number }; uid: number; driven?: boolean; performer?: unknown }>(people: readonly T[], victim: T, r = WITNESS_R): T[] {
  const out: T[] = [];
  for (const p of people) {
    if (p === victim || p.uid < 0 || p.driven || p.performer) continue;
    if (Math.hypot(p.pos.x - victim.pos.x, p.pos.z - victim.pos.z) <= r) out.push(p);
  }
  return out;
}

/** Of the witnesses, who says something (at most `max`, the nearest first; the rest just look). */
export function speakers<T extends { pos: { x: number; z: number } }>(list: readonly T[], victim: { pos: { x: number; z: number } }, max = 1): T[] {
  return [...list].sort((a, b) => Math.hypot(a.pos.x - victim.pos.x, a.pos.z - victim.pos.z) - Math.hypot(b.pos.x - victim.pos.x, b.pos.z - victim.pos.z)).slice(0, max);
}
