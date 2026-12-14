/**
 * VR info text: where it goes, how long it stays, what's important enough to
 * show. Pure logic (no drawing), shared by hudcorner.ts (the info strip),
 * replyhud.ts (the reply strip) and nearmic.ts (the listening dot).
 *
 * The design follows what VR platforms and the best-reviewed VR games do:
 *
 * - Meta's Quest design guidelines: UI in the comfortable content zone at
 *   about 1.25–2 m (near the lenses' focal distance, ~1.3–1.5 m, so your eyes
 *   don't have to refocus), a little below eye level (~10–15° down), within
 *   about ±30° of straight ahead; no rigidly head-locked UI, but a "lazy
 *   follow" (tag-along) with a dead zone; text at least ~1° per line (a cap
 *   height of ~0.9–1.3°), light sans-serif text on a dark, semi-opaque, rounded
 *   backing.
 * - Half-Life: Alyx, the Quest system notifications and Owlchemy Labs' VR
 *   caption research: transient notifications and subtitles sit low in the
 *   middle of your view, a little below the horizon; compact, one or two at a
 *   time, fading in and out, up for a reading-time based duration; captions
 *   name the speaker and point toward one who's out of view. Persistent status
 *   lives on your body (here: the watch, watch.ts), not floating in your view.
 *
 * Speech (captions) and your replies stay there, low in the middle. The
 * game's own messages (toasts, goals and keepsakes, nudges, tips) go up high
 * instead, above the heads of the people in front of you and out of the middle
 * of your view (HIGH below): the player asked for them out of their face.
 *
 * So: the captions' strip, lower centre (its bottom edge 14.5° below the anchor,
 * a one-line message centred about 13° down, a two-line one about 12°),
 * 1.4 m away, cap height 1.1° (×1.3 with "Info text: large"), at most two
 * messages, each at most two lines. It is horizon level (never rolls) and
 * follows your head lazily: it stays put while you look around within a dead
 * zone (15° of yaw; nods of up to about 7° up and 8° down, where the view
 * band takes over from the 10° pitch dead zone), then glides back to centre,
 * critically damped, in about 0.4 s. Its pitch only follows between 25° down and 15° up,
 * so looking down at a table or your chips doesn't drag the text into your
 * lap; a hard band keeps it inside the display's field of view (the XREAL
 * Aura's is only ~70° diagonal, about ±31° × ±19°) whatever you do.
 */

/** Layout, in degrees relative to the strip's (lazily followed) gaze direction, and metres. */
export const INFO = {
  /** Distance from your eyes (m): Meta's comfortable 1.25–2 m, near the focal distance. */
  dist: 1.4,
  /** The bottom edge of the lower-centre column (info strip, with the reply strip under its messages). */
  bottom: -14.5,
  /** Where a two-line message's middle sits ("about 12° below your gaze"). */
  centre: -12,
  /** Half the strip's widest width (25° wide in all). */
  halfWidth: 12.5,
  /** Cap height of the text (degrees). */
  capDeg: 1.1,
  /** "Info text: large". */
  large: 1.3,
  /** Lazy follow: dead zones (degrees) and the time to settle back to centre (s). */
  deadYaw: 15,
  deadPitch: 10,
  settle: 0.4,
  /** Its pitch follows yours only between these (degrees). */
  pitchMin: -25,
  pitchMax: 15,
  /** The column's bottom edge stays between this far below your gaze ... */
  lowest: 22,
  /** ... and this far below it (so it never covers what you're looking at). */
  highest: 6,
  /** Gap between stacked cards (degrees). */
  gap: 0.5,
  /** The XREAL Aura budget everything fits in at rest: ±20° across, 15° down. */
  budget: { h: 20, v: 15 },
};

/**
 * How high the upper strip sits: the middle of a two-line message, degrees
 * above eye level. The one number to tune. It was about 15.5° (hard to read
 * without looking up); moved down toward eye level so it reads with a glance
 * of the eyes alone, still above the faces and the middle of your view.
 */
export const INFO_HIGH_ELEV = 9;

/** A two-line card's height (degrees): hudcorner.ts cards, 2 lines of 1.26 em plus 0.4 em padding top and bottom, at 56 px/°. */
const TWO_LINE_DEG = 290 / 56;

/**
 * The upper strip: the game's informational messages (toasts, goals and
 * keepsakes, nudges, first-time tips; not speech, which stays low with the
 * reply strip). A little above the heads of the people in front of you, out of
 * the middle of your view: anchored to the horizon (not to where you look), a
 * two-line message's middle INFO_HIGH_ELEV (9°) above eye level, its bottom
 * edge about 6.4° up, 1.4 m away, yaw following lazily as the lower strip
 * does. Up to two lines, 40° across (over half as much again as the old strip
 * had: a short message never wraps mid-phrase), the same text size as the
 * lower strip. Kept in view: looking down at a table it comes down with you
 * (its top at most `maxAbove` over your gaze), looking up it goes up (its
 * bottom at least `aboveGaze` over your gaze), and it rises over a speech
 * bubble above someone's head rather than covering it (but never past
 * `bubbleCap`: a two-line message's middle no higher than 14°).
 */
export const HIGH = {
  dist: INFO.dist,
  /** A two-line card's height (degrees). */
  twoLine: TWO_LINE_DEG,
  /** The bottom edge's elevation above the horizon at eye level (degrees): a two-line message's middle at INFO_HIGH_ELEV. */
  bottom: INFO_HIGH_ELEV - TWO_LINE_DEG / 2,
  /** Half its widest width (40° across). */
  halfWidth: 20,
  /** The bottom edge at least this far above your gaze (it never covers what you look at). */
  aboveGaze: 3,
  /** The top edge at most this far above your gaze (comfortable without craning, and in view). */
  maxAbove: 20,
  /** Clear of a speech bubble's top by this much (degrees) ... */
  bubbleGap: 1,
  /** ... but a bubble never lifts a two-line message's middle past this (degrees above eye level). */
  bubbleCap: 14,
  /** Lazy follow: the yaw dead zone (degrees), and a small one on its height so a nod doesn't move it. */
  deadYaw: 15,
  deadElev: 2.5,
};

/**
 * The upper strip's bottom edge (degrees above the horizon) for a stack `h`
 * degrees tall: HIGH.bottom, above any speech bubble in its way (up to
 * HIGH.bubbleCap), at least HIGH.aboveGaze over your gaze, and its top no more
 * than HIGH.maxAbove over your gaze nor past the top of the view (the last
 * word: in view wins).
 */
export function highBottom(p: { gaze: number; fovV: number; h: number; bubbleTops?: readonly number[] }): number {
  let b = HIGH.bottom;
  const cap = Math.max(HIGH.bottom, HIGH.bubbleCap - HIGH.twoLine / 2);
  for (const t of p.bubbleTops ?? []) b = Math.max(b, Math.min(cap, t + HIGH.bubbleGap));
  b = Math.max(b, p.gaze + HIGH.aboveGaze);
  const top = p.gaze + Math.min(p.fovV - 1, HIGH.maxAbove);
  return Math.min(b, top - p.h);
}

/** Critically damped spring rate for INFO.settle (2% settling time ≈ 5.8 / ω). */
export const FOLLOW_OMEGA = 5.8 / INFO.settle;

const D = Math.PI / 180;

/** Wraps an angle to (-π, π]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/**
 * One axis of the lazy follow (yaw or pitch, radians). It stays put while the
 * target is within `dead` of it, then glides to the target (critically
 * damped, no overshoot) and stops there. A hard band keeps `value - ref`
 * within [lo, hi] (the field of view) whatever the spring is doing.
 */
export class FollowAxis {
  value = 0;
  vel = 0;
  following = false;
  private placed = false;

  constructor(
    public dead: number,
    public omega = FOLLOW_OMEGA,
    private wraps = false,
  ) {}

  reset(v?: number) {
    if (v === undefined) {
      this.placed = false;
      return;
    }
    this.value = v;
    this.vel = 0;
    this.following = false;
    this.placed = true;
  }

  step(target: number, dt: number, ref = target, lo = -Infinity, hi = Infinity): number {
    if (!this.placed) this.reset(target);
    if (this.wraps) {
      target = this.value + wrapAngle(target - this.value);
      ref = this.value + wrapAngle(ref - this.value);
    }
    if (!this.following && Math.abs(target - this.value) > this.dead) this.following = true;
    if (this.following && dt > 0) {
      const n = Math.max(1, Math.ceil(dt * 120));
      const h = dt / n;
      const w = this.omega;
      for (let i = 0; i < n; i++) {
        this.vel += (w * w * (target - this.value) - 2 * w * this.vel) * h;
        this.value += this.vel * h;
      }
      if (Math.abs(target - this.value) < 0.3 * D && Math.abs(this.vel) < 3 * D) {
        this.following = false;
        this.vel = 0;
      }
    }
    const rel = this.value - ref;
    if (rel < lo) {
      this.value = ref + lo;
      if (this.vel < 0) this.vel = 0;
      this.following = true;
    } else if (rel > hi) {
      this.value = ref + hi;
      if (this.vel > 0) this.vel = 0;
      this.following = true;
    }
    if (this.wraps) this.value = wrapAngle(this.value);
    return this.value;
  }
}

/** The display's field of view (half-angles, degrees) that the strip must stay inside. */
export interface ViewFov {
  h: number;
  v: number;
}

/** Until the headset tells us: an XREAL Aura-sized view (~70° diagonal), the narrowest one we support. */
export const DEFAULT_FOV: ViewFov = { h: 30, v: 18 };

/**
 * The half field of view both eyes share, from the eye cameras' projection
 * matrices (column-major `elements`, as three.js keeps them): the smaller of
 * each eye's left/right and up/down extents.
 */
export function fovFromProjections(mats: readonly { elements: ArrayLike<number> }[]): ViewFov | null {
  let h = Infinity,
    v = Infinity;
  for (const m of mats) {
    const e = m.elements;
    if (!e[0] || !e[5]) continue;
    const r = (1 + e[8]) / e[0],
      l = (1 - e[8]) / e[0],
      t = (1 + e[9]) / e[5],
      b = (1 - e[9]) / e[5];
    h = Math.min(h, Math.atan(Math.abs(r)) / D, Math.atan(Math.abs(l)) / D);
    v = Math.min(v, Math.atan(Math.abs(t)) / D, Math.atan(Math.abs(b)) / D);
  }
  if (!isFinite(h) || !isFinite(v)) return null;
  return { h: Math.min(60, Math.max(18, h)), v: Math.min(55, Math.max(14, v)) };
}

/**
 * Where the strip's anchor may be relative to your gaze (degrees): the yaw
 * band (± this) and the pitch band [lo, hi] for a view `fov` and a strip of
 * half-width `halfW`, plus the dead zones that fit inside them.
 */
export function followBands(fov: ViewFov, halfW: number) {
  const yaw = Math.max(2, fov.h - halfW - 1);
  // The column's bottom edge (anchor pitch + INFO.bottom) between `lowest` (or the view's edge) and `highest` below your gaze.
  const lo = -Math.min(fov.v - 1, INFO.lowest) - INFO.bottom;
  const hi = -INFO.highest - INFO.bottom;
  return { yaw, deadYaw: Math.min(INFO.deadYaw, yaw - 1), pitchLo: Math.min(lo, 0), pitchHi: Math.max(hi, 0), deadPitch: INFO.deadPitch };
}

export type InfoKind = 'info' | 'win' | 'warn' | 'tip' | 'caption';

/**
 * How much a message matters. critical: always shows (it may push another
 * out). normal: shows, replacing the oldest non-critical one when the strip's
 * full. ambient: only when the strip is empty, quieter; otherwise just on the
 * watch.
 */
export type InfoPriority = 'critical' | 'normal' | 'ambient';

/**
 * What the game's messages are worth in VR (first match wins; anything else
 * is 'normal'). The callers stay as they are: toast(text, kind) is classified
 * by its text here.
 */
export const PRIORITY_RULES: readonly [RegExp, InfoPriority, string][] = [
  [/room key card|key card for that floor|key card denied/i, 'critical', 'key card denied'],
  [/knocked you out|^knocked out!|you got rocked/i, 'critical', 'you got knocked out'],
  [/wants to fight you|squares up|called security|security’s fighting back|^security:/i, 'critical', 'a fight starts, security'],
  [/^luck \+|a good buzz|feeling a bit better/i, 'ambient', 'luck and buzz changes (the watch shows them)'],
  [/DJ's fading out|^live on the pool stage|^now playing|^speaker off/i, 'ambient', 'music and show news'],
  [/left the casino|is playing |is at the |won .+ at the |just won /i, 'ambient', "friends' doings elsewhere"],
  [/^(Room 3201|Pool Deck|The Promenade|Casino \/ Pool|Lobby ·|Palazzo Lanes)/, 'ambient', 'where you arrived'],
  [/^Going (up |down )?to /, 'ambient', 'the lift'],
  [/^Octave:|^Holding (a|an|the) |finished\.$|^That was a fine /, 'ambient', 'idle feedback'],
  [/^“[^”]*”$/, 'ambient', 'staff pleasantries'],
  [/^You (wave|offer) /, 'ambient', 'your own gestures'],
  [/^heard: /, 'ambient', 'what the mic heard'],
];

export function classify(text: string, _kind: InfoKind = 'info'): InfoPriority {
  for (const [re, p] of PRIORITY_RULES) if (re.test(text)) return p;
  return 'normal';
}

/** Captions: people you're talking to or near (m) show; further off they're ambient; past FAR, dropped. */
export const CAPTION_NEAR = 4;
export const CAPTION_FAR = 9;

/**
 * A caption's priority: your own words are ambient; the person you're
 * talking to (`direct`) or anyone without a place (a friend's chat, the
 * dealer, the PA) shows; others by how far away they are. null: don't show.
 */
export function captionPriority(speaker: string, distance: number | null, direct = false): InfoPriority | null {
  if (speaker === 'You') return 'ambient';
  if (direct || distance === null) return 'normal';
  if (distance <= CAPTION_NEAR) return 'normal';
  if (distance <= CAPTION_FAR) return 'ambient';
  return null;
}

/** How long a message (or a caption's page) stays up (ms): 1.2 s + 60 ms a character, 2.5–6 s. */
export function readingMs(text: string): number {
  return Math.min(6000, Math.max(2500, 1200 + 60 * text.length));
}

/** Fades (ms). */
export const FADE_IN = 200;
export const FADE_OUT = 300;

export interface InfoMsg {
  text: string;
  kind: InfoKind;
  priority: InfoPriority;
  /** Captions: who's talking (drawn in gold before the words). */
  speaker?: string;
  /** Captions: where they are (for the arrow when they're out of view). */
  at?: (() => { x: number; y: number; z: number } | null) | null;
}

export interface InfoEntry extends InfoMsg {
  id: number;
  /** The words, split into pages of at most two lines (up to three; the last ellipsized if it's still too long). */
  pages: string[];
  page: number;
  born: number;
  until: number;
  /** How many times it was said (merged repeats). */
  count: number;
  /** When it started fading out early (pushed out by something newer); null otherwise. */
  leaving: number | null;
}

export type PushResult = 'shown' | 'merged' | 'queued' | 'quiet' | 'dropped';

/**
 * The strip's messages: at most `capacity` up at once (2; 1 while the reply
 * strip or a tip is up), newest on top, repeats merged, critical first.
 */
export class InfoQueue {
  entries: InfoEntry[] = [];
  pending: InfoEntry[] = [];
  capacity = 2;
  private nextId = 1;

  constructor(private split: (m: InfoMsg) => string[] = (m) => [m.text]) {}

  /** Showing (not fading out early), oldest first. */
  visible(): InfoEntry[] {
    return this.entries.filter((e) => e.leaving === null);
  }

  push(m: InfoMsg, now: number): PushResult {
    const key = (e: InfoMsg) => `${e.speaker ?? ''}\u0000${e.text}`;
    // A repeat of one that's up (or still fading out, or waiting) merges into it: it stays up longer, "×2".
    const same = [...this.visible(), ...this.pending].find((e) => key(e) === key(m) && now < e.until + FADE_OUT);
    if (same) {
      same.count++;
      same.until = Math.max(same.until, now + readingMs(same.pages[same.page]));
      if (rank(m.priority) > rank(same.priority)) same.priority = m.priority;
      return 'merged';
    }
    const pages = this.split(m);
    const e: InfoEntry = { ...m, id: this.nextId++, pages: pages.length ? pages : [m.text], page: 0, born: now, until: now + readingMs(pages[0] ?? m.text), count: 1, leaving: null };
    // (One that's only fading out no longer takes a place.)
    const vis = this.visible().filter((v) => now < v.until);
    if (m.priority === 'ambient') {
      if (vis.length || this.pending.length || this.capacity < 1) return 'quiet';
      this.entries.push(e);
      return 'shown';
    }
    if (vis.length < this.capacity) {
      this.entries.push(e);
      return 'shown';
    }
    // Full: push out the oldest ambient, then the oldest normal (a critical one can push out anything).
    const victim = vis.find((v) => v.priority === 'ambient') ?? vis.find((v) => v.priority === 'normal') ?? (m.priority === 'critical' ? vis[0] : undefined);
    if (victim) {
      victim.leaving = now;
      this.entries.push(e);
      return 'shown';
    }
    this.pending.push(e);
    if (this.pending.length > 3) this.pending.shift();
    return 'queued';
  }

  /** Pages turn, finished ones go, waiting ones come up. Call every frame. */
  tick(now: number) {
    for (const e of this.entries) {
      if (e.leaving === null && now >= e.until && e.page < e.pages.length - 1) {
        e.page++;
        e.until = now + readingMs(e.pages[e.page]);
      }
    }
    this.entries = this.entries.filter((e) => (e.leaving !== null ? now < e.leaving + FADE_OUT : now < e.until + FADE_OUT));
    // Over capacity (the reply strip came up): the oldest ambient, then normal ones bow out (a caption,
    // likely the line you're answering, last of those), critical ones only if that's all there is.
    let vis = this.visible().filter((e) => now < e.until);
    while (vis.length > Math.max(0, this.capacity)) {
      const v = vis.find((x) => x.priority === 'ambient') ?? vis.find((x) => x.priority === 'normal' && x.kind !== 'caption') ?? vis.find((x) => x.priority !== 'critical') ?? vis[0];
      v.leaving = now;
      vis = vis.filter((x) => x !== v);
    }
    this.pending = this.pending.filter((e) => now < e.born + 5000);
    while (this.pending.length && vis.length < this.capacity) {
      const e = this.pending.shift()!;
      e.born = now;
      e.until = now + readingMs(e.pages[0]);
      this.entries.push(e);
      vis.push(e);
    }
  }

  /** Someone stopped talking mid-line: their captions (up, or waiting) go. */
  hush(speaker: string, now: number) {
    for (const e of this.visible()) if (e.kind === 'caption' && e.speaker === speaker) e.leaving = now;
    this.pending = this.pending.filter((e) => !(e.kind === 'caption' && e.speaker === speaker));
  }

  /** 0..1: how faded in an entry is. */
  alpha(e: InfoEntry, now: number): number {
    const end = e.leaving !== null ? Math.min(e.until, e.leaving) : e.until;
    return Math.max(0, Math.min(1, (now - e.born) / FADE_IN, (end + FADE_OUT - now) / FADE_OUT));
  }

  clear() {
    this.entries.length = 0;
    this.pending.length = 0;
  }
}

function rank(p: InfoPriority) {
  return p === 'critical' ? 2 : p === 'normal' ? 1 : 0;
}
