import { pickTouch, TouchGesture, type TouchWho, type TouchZone } from './touchfight';

/**
 * Fighting with the mouse on a computer (the desktop twin of touchfight.ts):
 *
 *  - Out of a fight, a LEFT click on someone within reach is a SLAP, whatever
 *    the mouse was doing. The hand is the one the mouse was moving with (a
 *    flick right to left: the right hand, forehand; left to right: the left),
 *    or, the mouse still, the side of their face you clicked.
 *  - In a fight, a LEFT click is a punch or a slap by how the mouse moved
 *    just before it (the last FLICK_MS):
 *      - still (or barely moving): a JAB (the hands take turns: quick clicks
 *        are a one-two); on their body, a body shot;
 *      - a FLICK SIDEWAYS then click: a SLAP, the flick's way (as above);
 *      - a FLICK UP then click: an UPPERCUT.
 *    A click that's not on them still goes at whoever you're squared up with
 *    right in front of you (as the old click-to-punch did).
 *  - The RIGHT button, held, is the block (fights.ts; the browser's menu is
 *    kept off the game).
 *
 * With the pointer locked, "on someone" means under the crosshair (the middle
 * of the screen) and the flick is the look movement (the view turning) itself;
 * with a free cursor, it's under the cursor and the cursor's movement.
 *
 * Pure (no DOM, no scene): who's where on screen comes in as touchfight.ts's
 * boxes (fpwire.ts projects them). Tested in tests/mousefight.test.ts.
 */

/** The flick is the mouse's movement over this long before the click (ms). */
export const FLICK_MS = 120;
/** At least this far (px, mouse counts with the pointer locked) in that time, and mostly one way, to be a flick. */
export const FLICK_PX = 30;
/** One way at least this many times the other. */
export const FLICK_RATIO = 1.3;
/** The mouse is precise: this little slack round a face or a body (px). */
export const MOUSE_SLACK = 8;
/** A free cursor pressed on someone and dragged this far (px) is a look round, not a click. */
export const DRAG_PX = 6;

/** One mouse event moving further than this (px) is a glitch, not a flick (left out). */
export const SPIKE_PX = 300;

/** The mouse's recent movement, for the flick before a click. */
export class MouseTrail {
  private s: { dx: number; dy: number; t: number }[] = [];

  push(dx: number, dy: number, t: number) {
    // (A jump this big in one event isn't a hand moving: the browser's pointer-lock glitch, a cursor warp.)
    if (Math.abs(dx) > SPIKE_PX || Math.abs(dy) > SPIKE_PX) return;
    this.s.push({ dx, dy, t });
    // (A little more than a flick's worth kept.)
    while (this.s.length && this.s[0].t < t - FLICK_MS * 3) this.s.shift();
  }

  /** How far the mouse went in the `ms` before `now`. */
  flick(now: number, ms = FLICK_MS): { dx: number; dy: number; ms: number } {
    let dx = 0,
      dy = 0;
    for (const m of this.s) {
      if (m.t < now - ms || m.t > now + 1) continue;
      dx += m.dx;
      dy += m.dy;
    }
    return { dx, dy, ms };
  }

  clear() {
    this.s.length = 0;
  }
}

export type MouseMove =
  | { kind: 'slap'; side: 'l' | 'r'; dir: -1 | 1; power: number; rate: number }
  | { kind: 'punch'; style: 'jab' | 'uppercut' | 'body'; power: number };

export interface ClickOpts {
  /** In a fight (else every click on someone is a slap). */
  fight: boolean;
  /** Where on them: the face or the body. */
  zone: TouchZone;
  /** The hand for a slap with the mouse still: the side of their face you clicked. */
  side: 'l' | 'r';
}

/** A still slap's weight (a firm one). */
const STILL_SLAP = 0.55;

/** What a left click does, from the mouse's movement just before it. */
export function classifyClick(f: { dx: number; dy: number; ms: number }, o: ClickOpts): MouseMove {
  const ax = Math.abs(f.dx),
    ay = Math.abs(f.dy);
  const secs = Math.max(0.016, f.ms / 1000);
  const sideways = ax >= FLICK_PX && ax >= ay * FLICK_RATIO;
  if (sideways || !o.fight) {
    if (!sideways) return slap(o.side === 'r' ? -1 : 1, STILL_SLAP);
    // Speed in px a second: a flick of 30 px in the window is a light one, ~1500 px/s as hard as it gets.
    const pps = ax / secs;
    return slap(f.dx < 0 ? -1 : 1, 0.3 + (pps - FLICK_PX / secs) / 1250);
  }
  if (f.dy <= -FLICK_PX && ay >= ax * FLICK_RATIO) return { kind: 'punch', style: 'uppercut', power: 0.8 };
  return { kind: 'punch', style: o.zone === 'face' ? 'jab' : 'body', power: 0.65 };
}

function slap(dir: -1 | 1, p: number): MouseMove {
  const power = Math.min(1, Math.max(0.3, p));
  // (As a phone's swipe: right to left is the right hand, forehand.)
  return { kind: 'slap', side: dir < 0 ? 'r' : 'l', dir, power, rate: 0.85 + 0.4 * power };
}

export interface MouseFightDeps<P> {
  /** Fighting with the mouse is possible now (a screen, not VR, on your feet, nothing over the view). */
  on(): boolean;
  /** People within reach, on screen, nearest first. */
  people(): TouchWho<P>[];
  fight(): boolean;
  /** In a fight: who you're squared up with right in front of you (a click off them still goes at them). */
  foe(): TouchWho<P> | null;
  /** Something in your hand (no punching with a glass: the click is an ordinary click; slaps still go, with the other hand). */
  holding(): boolean;
  /** Something clickable that's not a person (a glass, a button, a table) under (x, y), nearer than `depth` (m): the click is for it. */
  thingBefore(x: number, y: number, depth: number): boolean;
  /** False: nothing happened (on cooldown). */
  slap(who: P, side: 'l' | 'r', power: number, rate: number): boolean;
  /** `x`, `y`: where on them (px), at `depth`. */
  punch(who: P, style: 'jab' | 'uppercut' | 'body', side: 'l' | 'r', x: number, y: number, depth: number): boolean;
}

/** A click worked out, not yet thrown (a free cursor's waits for the button to come up undragged). */
export interface MousePlan<P> {
  w: TouchWho<P>;
  m: MouseMove;
  x: number;
  y: number;
}

/** The mouse-fighting controller (fpwire.ts feeds it the mouse; fights.ts asks it about left clicks). */
export class MouseFight<P> {
  readonly trail = new MouseTrail();
  private jabSide: 'l' | 'r' = 'r';
  /** A free cursor pressed on someone: thrown when it comes up, unless it's dragged (a look round). */
  private pending: { id: number; x0: number; y0: number; plan: MousePlan<P> } | null = null;
  /** Some mouse fight has happened (the hint stops). */
  used = false;

  constructor(private d: MouseFightDeps<P>) {}

  /** The mouse moved (movementX / Y; pixels with a free cursor, counts with it locked). */
  move(dx: number, dy: number, t: number) {
    this.trail.push(dx, dy, t);
  }

  /** What a left click at (x, y) now would do, or null: not a blow (an ordinary click). */
  plan(x: number, y: number, t: number): MousePlan<P> | null {
    if (!this.d.on()) return null;
    const fight = this.d.fight();
    const people = this.d.people();
    const pick = pickTouch(
      x,
      y,
      people.map((p) => p.body),
      MOUSE_SLACK,
    );
    let w: TouchWho<P> | null = pick ? people[pick.i] : null;
    let zone: TouchZone = pick?.zone ?? 'face';
    let ax = x,
      ay = y;
    if (w && !fight && this.d.thingBefore(x, y, w.depth - 0.2)) return null;
    if (!w && fight) {
      // Not on them, but squared up with someone in front of you: it goes at their face.
      w = this.d.foe();
      zone = 'face';
      if (w) {
        ax = w.body.headX;
        ay = w.body.headY;
      }
    }
    if (!w) return null;
    const m = classifyClick(this.trail.flick(t), { fight, zone, side: TouchGesture.readySide(x, w.body.headX) });
    // (A glass in your hand: no punches, the click is an ordinary click.)
    if (m.kind === 'punch' && this.d.holding()) return null;
    return { w, m, x: ax, y: ay };
  }

  /** Throw it. */
  act(p: MousePlan<P>): boolean {
    this.used = true;
    this.trail.clear();
    const { w, m } = p;
    if (m.kind === 'slap') return this.d.slap(w.who, m.side, m.power, m.rate);
    // Jabs take turns, so quick clicks are a one-two; an uppercut's the hand on their side you clicked.
    const side = m.style === 'uppercut' ? TouchGesture.readySide(p.x, w.body.headX) : (this.jabSide = this.jabSide === 'l' ? 'r' : 'l');
    return this.d.punch(w.who, m.style, side, p.x, p.y, w.depth);
  }

  /** A left click at (x, y) (the pointer locked: the crosshair): true, it was a blow (the click is used up). */
  click(x: number, y: number, t: number): boolean {
    const p = this.plan(x, y, t);
    if (!p) return false;
    this.act(p);
    return true;
  }

  /** A free cursor's button down at (x, y): true takes it (it's on someone): thrown on `up`, a look if dragged. */
  down(id: number, x: number, y: number, t: number): boolean {
    if (this.pending) return false;
    const plan = this.plan(x, y, t);
    if (!plan) return false;
    this.pending = { id, x0: x, y0: y, plan };
    return true;
  }

  /** The held button moved: false once it's a drag (hand it back to look round). */
  drag(id: number, x: number, y: number): boolean {
    const p = this.pending;
    if (!p || p.id !== id) return true;
    if (Math.hypot(x - p.x0, y - p.y0) <= DRAG_PX) return true;
    this.pending = null;
    return false;
  }

  up(id: number) {
    const p = this.pending;
    if (!p || p.id !== id) return;
    this.pending = null;
    this.act(p.plan);
  }

  cancel() {
    this.pending = null;
  }

  /** A free cursor's button is down on someone. */
  get holdingClick() {
    return !!this.pending;
  }
}
