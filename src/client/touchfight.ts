/**
 * Fighting with your finger on a phone (no Slap or Punch buttons): put a
 * finger on someone within reach and your hand comes up toward them; then
 *
 *  - SWIPE across them: a slap. The way you swipe is the way the hand goes:
 *    right to left is your right hand (forehand, across into their left
 *    cheek), left to right your left. The faster the swipe, the harder.
 *  - TAP their face: a punch (a jab, the hands taking turns, so quick taps are
 *    a combination). FLICK UP from the chin or body: an uppercut.
 *  - TAP their body: talk to them / use them as before (the ordinary tap). In a
 *    fight, a tap on the body is a body shot instead.
 *  - Hold and lift without a gesture: the hand goes down again, nothing happens.
 *  - A slow drag, or a drag down: it was a look round after all (the view turns).
 *
 * Touches anywhere else look round and tap things as they always did.
 *
 * Pure (no DOM, no scene): where people are on screen comes in as `TouchBody`
 * boxes (fpwire.ts projects them), and this file picks who a finger is on and
 * reads what the finger did. Tested in tests/touchfight.test.ts.
 */

export type TouchZone = 'face' | 'body';

/** A person on screen (CSS pixels): their face's circle and their body's box. */
export interface TouchBody {
  /** The face's centre and radius. */
  headX: number;
  headY: number;
  headR: number;
  /** The body, from the shoulders (top) to the hips (bottom), half its width; centred under the face. */
  top: number;
  bottom: number;
  halfW: number;
}

/** How far outside a face or body a finger still counts as on it (px): fingers are fat. */
export const TOUCH_SLACK = 22;

/**
 * Who the finger at (x, y) is on, and where: the face if it's on (or near) it,
 * else the body. Nearest first when people overlap (the list is nearest
 * first: a face behind someone's shoulder isn't reached through them).
 */
export function pickTouch(x: number, y: number, bodies: readonly TouchBody[], slack = TOUCH_SLACK): { i: number; zone: TouchZone } | null {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const dFace = Math.hypot(x - b.headX, y - b.headY);
    // The chin and jaw count as the face too (a flick up from there is an uppercut).
    if (dFace <= b.headR + slack * 0.6) return { i, zone: 'face' };
    const inBody = y >= b.top - slack * 0.3 && y <= b.bottom + slack && Math.abs(x - b.headX) <= b.halfW + slack;
    if (inBody) return { i, zone: 'body' };
    // Just beside the face (not over the body): still the face.
    if (dFace <= b.headR + slack * 1.6) return { i, zone: 'face' };
  }
  return null;
}

/** What a finger did. */
export type TouchMove =
  | { kind: 'pending' }
  /** Not a fight move after all: the view turns (from here on the drag looks round). */
  | { kind: 'look' }
  | { kind: 'slap'; side: 'l' | 'r'; dir: -1 | 1; power: number; rate: number }
  | { kind: 'punch'; style: 'jab' | 'uppercut' | 'body'; power: number }
  /** A tap on the body: the ordinary tap (talk, use). */
  | { kind: 'interact' }
  /** Lifted without doing anything: the hand goes down. */
  | { kind: 'none' };

export interface GestureOpts {
  /** The screen's width and height (px): swipes are measured against it. */
  w: number;
  h: number;
  /** In a fight: a tap on the body is a body shot. */
  fight: boolean;
}

/** A tap: up within this long (ms)... */
export const TAP_MS = 320;
/** ...having moved no further than this (px). */
export const TAP_PX = 14;
/** A swipe: this far (px, or this share of the screen's width if more). */
export const SWIPE_PX = 34;
export const SWIPE_W = 0.08;
/** Slower than this (screen widths a second) it's a drag to look round, not a swipe. */
export const SLOW_WPS = 0.4;

/**
 * Reads one finger, down to up. `down` on a person (`zone`); `move` each
 * pointermove (once it says slap / punch / look, the gesture's decided and
 * later moves are ignored); `up` when the finger lifts (the tap, or nothing).
 */
export class TouchGesture {
  private x0 = 0;
  private y0 = 0;
  private t0 = 0;
  /** When (and where) the finger started really moving: a hold then a swipe measures the swipe's speed only. */
  private mx = 0;
  private my = 0;
  private mt = -1;
  private far = 0;
  decided: TouchMove | null = null;

  constructor(
    readonly zone: TouchZone,
    x: number,
    y: number,
    t: number,
    private o: GestureOpts,
  ) {
    this.x0 = this.mx = x;
    this.y0 = this.my = y;
    this.t0 = t;
  }

  private get swipePx() {
    return Math.max(SWIPE_PX, SWIPE_W * this.o.w);
  }

  move(x: number, y: number, t: number): TouchMove {
    if (this.decided) return this.decided;
    const dx = x - this.x0,
      dy = y - this.y0;
    this.far = Math.max(this.far, Math.hypot(dx, dy));
    if (this.mt < 0) {
      if (this.far <= TAP_PX * 0.5) {
        // (Still: the swipe's clock starts when it moves.)
        this.mx = x;
        this.my = y;
        this.mt = -1;
        return { kind: 'pending' };
      }
      this.mt = t;
    }
    const need = this.swipePx;
    const ax = Math.abs(dx),
      ay = Math.abs(dy);
    const secs = Math.max(0.016, (t - this.mt) / 1000);
    // Speed in screen widths a second, from when it started moving.
    const wps = Math.hypot(x - this.mx, y - this.my) / this.o.w / secs;
    if (ax >= need && ax >= ay * 1.1) {
      if (wps < SLOW_WPS) return (this.decided = { kind: 'look' });
      const dir: -1 | 1 = dx < 0 ? -1 : 1;
      // Fast across (a third of the screen in a tenth of a second) is as hard as a slap gets.
      const power = clamp01(0.3 + (wps - 0.6) * 0.25);
      return (this.decided = { kind: 'slap', side: dir < 0 ? 'r' : 'l', dir, power: Math.max(0.3, power), rate: 0.85 + 0.4 * power });
    }
    if (ay >= need && ay >= ax * 1.1) {
      if (dy > 0 || wps < SLOW_WPS) return (this.decided = { kind: 'look' });
      return (this.decided = { kind: 'punch', style: 'uppercut', power: Math.max(0.5, clamp01(0.4 + (wps - 0.6) * 0.25)) });
    }
    // Wandering about slowly (on a person) for a while: looking round, not fighting.
    if (t - this.t0 > 900 && this.far > TAP_PX && wps < SLOW_WPS) return (this.decided = { kind: 'look' });
    return { kind: 'pending' };
  }

  up(x: number, y: number, t: number): TouchMove {
    const m = this.move(x, y, t);
    if (m.kind !== 'pending') return m;
    if (this.far <= TAP_PX && t - this.t0 <= TAP_MS) {
      if (this.zone === 'face') return (this.decided = { kind: 'punch', style: 'jab', power: 0.65 });
      return (this.decided = this.o.fight ? { kind: 'punch', style: 'body', power: 0.65 } : { kind: 'interact' });
    }
    return (this.decided = { kind: 'none' });
  }

  /** Which hand comes up as the finger goes down: the one on the side of their face the finger's on. */
  static readySide(x: number, headX: number): 'l' | 'r' {
    return x >= headX ? 'r' : 'l';
  }
}

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** A finger event (CSS pixels, ms). */
export interface Finger {
  id: number;
  x: number;
  y: number;
  t: number;
}

/** Someone a finger can be on: their box on screen, and how far their face is from your eyes (m). */
export interface TouchWho<P> {
  who: P;
  body: TouchBody;
  depth: number;
}

export interface TouchFightDeps<P> {
  /** Fighting with the finger is possible now (a phone, hands showing, on your feet, nothing over the view). */
  on(): boolean;
  /** People within reach, on screen, nearest first. */
  people(): TouchWho<P>[];
  /** Screen size (px). */
  size(): { w: number; h: number };
  fight(): boolean;
  /** Something in your hand (no punching with a glass: taps are ordinary taps, a swipe slaps with the other hand). */
  holding(): boolean;
  /** Raise this hand, ready, toward the finger at (x, y) at this depth; null: lower it. */
  ready(side: 'l' | 'r' | null, x?: number, y?: number, depth?: number): void;
  slap(who: P, side: 'l' | 'r', power: number, rate: number): void;
  /** `x`, `y`: where on them (px), at `depth`. */
  punch(who: P, style: 'jab' | 'uppercut' | 'body', side: 'l' | 'r', x: number, y: number, depth: number): void;
  /** The ordinary tap at (x, y) (talk to them). */
  tap(x: number, y: number): void;
  /** It was a look round: hand the finger back (its drag turns the view from here). */
  release(f: Finger): void;
}

/**
 * The finger-fighting controller: one finger at a time on someone. `down`
 * says whether it took the finger (it's on someone in reach): then it's not a
 * look and not a tap until it says so (`release`, `tap`).
 */
export class TouchFight<P> {
  private cur: { id: number; g: TouchGesture; w: TouchWho<P>; side: 'l' | 'r'; x: number; y: number; done: boolean } | null = null;
  private jabSide: 'l' | 'r' = 'r';
  /** Some finger fight has happened (the hint stops). */
  used = false;

  constructor(private d: TouchFightDeps<P>) {}

  /** A finger on someone right now. */
  get active() {
    return !!this.cur && !this.cur.done;
  }

  down(f: Finger): boolean {
    if (this.cur || !this.d.on()) return false;
    const people = this.d.people();
    const pick = pickTouch(
      f.x,
      f.y,
      people.map((p) => p.body),
    );
    if (!pick) return false;
    const w = people[pick.i];
    const sz = this.d.size();
    const side = TouchGesture.readySide(f.x, w.body.headX);
    this.cur = { id: f.id, g: new TouchGesture(pick.zone, f.x, f.y, f.t, { w: sz.w, h: sz.h, fight: this.d.fight() }), w, side, x: f.x, y: f.y, done: false };
    this.d.ready(side, f.x, f.y, w.depth);
    return true;
  }

  move(f: Finger) {
    const c = this.cur;
    if (!c || c.id !== f.id || c.done) return;
    c.x = f.x;
    c.y = f.y;
    // The hand follows the finger a little (aimed where it is, on them).
    this.d.ready(c.side, f.x, f.y, c.w.depth);
    this.act(c.g.move(f.x, f.y, f.t), f);
  }

  up(f: Finger) {
    const c = this.cur;
    if (!c || c.id !== f.id) return;
    if (!c.done) this.act(c.g.up(f.x, f.y, f.t), f);
    this.cur = null;
  }

  cancel(f?: Finger) {
    const c = this.cur;
    if (!c || (f && c.id !== f.id)) return;
    if (!c.done) this.d.ready(null);
    this.cur = null;
  }

  private act(m: TouchMove, f: Finger) {
    const c = this.cur!;
    if (m.kind === 'pending') return;
    c.done = true;
    switch (m.kind) {
      case 'look':
        this.d.ready(null);
        this.d.release(f);
        this.cur = null;
        return;
      case 'slap':
        this.used = true;
        this.d.slap(c.w.who, m.side, m.power, m.rate);
        return;
      case 'punch': {
        if (this.d.holding()) {
          // (A glass in your hand: no punches; a tap is a tap.)
          this.d.ready(null);
          if (m.style !== 'uppercut') this.d.tap(f.x, f.y);
          return;
        }
        this.used = true;
        // Jabs take turns, so quick taps are a one-two; an uppercut's the hand that came up.
        const side = m.style === 'uppercut' ? c.side : (this.jabSide = this.jabSide === 'l' ? 'r' : 'l');
        this.d.punch(c.w.who, m.style, side, f.x, f.y, c.w.depth);
        return;
      }
      case 'interact':
        this.d.ready(null);
        this.d.tap(f.x, f.y);
        return;
      case 'none':
        this.d.ready(null);
        return;
    }
  }
}
