import { BTN, SOFT_AB, SOFT_DPAD, type ButtonEdges, type GamepadInput, type PadLike } from './gamepad';

/**
 * Menus with a game controller (screens): whatever panel is open (the start
 * screen, Help, Goals, the map, the bar's menu, a dialog) the D-pad or the left
 * stick moves a gold focus ring from button to button (to the nearest one that
 * way, as on a TV), A presses it, B closes the panel, the right stick scrolls
 * it. A text box (your name, a room code) takes letters from the D-pad: up and
 * down pick the letter, right adds one, left deletes, A is Enter, B is done.
 *
 * "Soft" scopes are the ones that sit over the game without stopping it: the
 * reply suggestions and a table's on-screen buttons. There the D-pad picks
 * one (the ring shows it), A presses it and B lets go; walking and looking
 * carry on (looking lets go too, so A goes back to the crosshair).
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 0 up, 1 down, 2 left, 3 right. */
export type Dir = 0 | 1 | 2 | 3;

/**
 * Spatial navigation: from item `from`, the nearest item in direction `dir`
 * (its centre clearly that way; off-axis distance counts double). -1 when
 * there's none that way.
 */
export function pickNext(rects: readonly Rect[], from: number, dir: Dir): number {
  const c = rects[from];
  if (!c) return rects.length ? 0 : -1;
  const cx = c.left + c.width / 2,
    cy = c.top + c.height / 2;
  let best = -1,
    bestScore = Infinity;
  for (let i = 0; i < rects.length; i++) {
    if (i === from) continue;
    const r = rects[i];
    const dx = r.left + r.width / 2 - cx,
      dy = r.top + r.height / 2 - cy;
    const along = dir === 0 ? -dy : dir === 1 ? dy : dir === 2 ? -dx : dx;
    const across = dir < 2 ? Math.abs(dx) : Math.abs(dy);
    if (along <= 1) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** The letters a text box cycles through with the D-pad. */
export const PAD_CHARS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-';

/** The next (dir 1) or previous (-1) letter after `ch`. */
export function cycleChar(ch: string, dir: 1 | -1): string {
  const i = PAD_CHARS.indexOf(ch.toUpperCase());
  const n = PAD_CHARS.length;
  return PAD_CHARS[((i < 0 ? 0 : i) + dir + n) % n];
}

/** What a focusable thing needs to be (a DOM element in the game; plain objects in tests). */
export interface PadItem {
  getBoundingClientRect(): Rect;
  click(): void;
  classList: { add(c: string): void; remove(c: string): void; contains(c: string): boolean };
  dataset?: Record<string, string | undefined>;
  tagName?: string;
  isConnected?: boolean;
}

/** An open panel the pad can walk. */
export interface PadScope {
  name: string;
  /** Modal: the game stops while it's open (menus, dialogs); soft: it sits over the game (replies, a table's buttons). */
  modal: boolean;
  /** What can take the focus, in reading order. */
  items(): PadItem[];
  /** The item to start on (default: the first). */
  first?(items: PadItem[]): number;
  /** B (and the button that opened it) closes it. */
  close?(): void;
  /** The button that opened it also closes it (Start for Help, Y for Goals, View for the map). */
  toggle?: number;
  /** LB / RB do something here (the start screen: the previous / next character). */
  bumper?(dir: -1 | 1): void;
  /** The right stick scrolls this (px per frame's push). */
  scroll?(dy: number): void;
  /** The soft scope's focus changed (the replies stay up while you pick). */
  engaged?(on: boolean): void;
}

export interface PadUiDeps {
  /** The modal scope open now (topmost), or null. */
  modal(): PadScope | null;
  /** The soft scope showing now (replies first, then a table's buttons), or null. */
  soft(): PadScope | null;
  /** A text box: is it one? (input of a text type) */
  isText?(el: PadItem): boolean;
  /** Typing into a text box: its value, set it, Enter, leave it. */
  text?: {
    get(el: PadItem): string;
    set(el: PadItem, v: string): void;
    enter(el: PadItem): void;
    focus(el: PadItem, on: boolean): void;
  };
  /** A slider: step it (−1 / +1). */
  slide?(el: PadItem, dir: -1 | 1): boolean;
}

const FOCUS = 'pad-focus';
const TYPING = 'pad-typing';

export class PadUI {
  /** The focused item and the scope it's in. */
  focused: PadItem | null = null;
  private scope: string | null = null;
  /** Its id (a table button's data-id), so it's found again after the buttons are rebuilt. */
  private focusId: string | null = null;
  typing: PadItem | null = null;

  constructor(
    private input: GamepadInput,
    private d: PadUiDeps,
  ) {}

  private setFocus(el: PadItem | null, sc: PadScope | null, scroll = true) {
    if (this.focused === el) return;
    this.focused?.classList.remove(FOCUS);
    this.focused = el;
    this.focusId = el?.dataset?.id ?? null;
    el?.classList.add(FOCUS);
    if (scroll) (el as { scrollIntoView?(o: object): void } | null)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (sc && !sc.modal) sc.engaged?.(!!el);
  }

  /** Lets go of the focus (and of typing). */
  clear() {
    this.stopTyping();
    if (this.focused) this.focused.classList.remove(FOCUS);
    this.focused = null;
    this.focusId = null;
    this.scope = null;
  }

  private stopTyping() {
    if (!this.typing) return;
    this.typing.classList.remove(TYPING);
    this.d.text?.focus(this.typing, false);
    this.typing = null;
  }

  /** Keeps the focus on something still there (rebuilt buttons are found again by id). */
  private resolve(sc: PadScope, items: PadItem[]): number {
    if (this.scope !== sc.name) {
      this.clear();
      this.scope = sc.name;
      return -1;
    }
    let i = this.focused ? items.indexOf(this.focused) : -1;
    if (i < 0 && this.focusId) i = items.findIndex((it) => it.dataset?.id === this.focusId);
    if (i < 0 && this.focused) {
      this.focused.classList.remove(FOCUS);
      this.focused = null;
    } else if (i >= 0) {
      if (items[i] !== this.focused) {
        this.focused?.classList.remove(FOCUS);
        this.focused = items[i];
      }
      // (A table's buttons are restyled in place, class and all: keep the ring on.)
      if (!this.focused!.classList.contains(FOCUS)) this.focused!.classList.add(FOCUS);
    }
    return i;
  }

  private move(sc: PadScope, items: PadItem[], at: number, dir: Dir) {
    if (!items.length) return;
    if (at < 0) {
      this.setFocus(items[Math.max(0, Math.min(items.length - 1, sc.first?.(items) ?? 0))], sc);
      return;
    }
    const rects = items.map((it) => it.getBoundingClientRect());
    const next = pickNext(rects, at, dir);
    if (next >= 0) this.setFocus(items[next], sc);
  }

  /** Once a frame with a modal open: true when one is (the pad is the menu's, not the game's). */
  update(e: ButtonEdges, gp: PadLike, dt: number): boolean {
    const sc = this.d.modal();
    if (!sc) {
      if (this.scope && this.focused && !this.d.soft()) this.clear();
      else if (this.typing) this.stopTyping();
      return false;
    }
    const items = sc.items();
    const at = this.resolve(sc, items);
    if (this.typing) {
      this.typeStep(e, dt);
      return true;
    }
    const dir = this.input.navStep(dt);
    if (dir >= 0) this.move(sc, items, at, dir as Dir);
    // Nothing focused yet: the ring goes to the first button (A on the next press, never blind).
    else if (at < 0 && items.length) this.setFocus(items[Math.max(0, Math.min(items.length - 1, sc.first?.(items) ?? 0))], sc, false);
    const f = this.focused;
    if (e.pressed(BTN.A) && f && at >= 0) {
      if (this.d.isText?.(f)) {
        this.typing = f;
        f.classList.add(TYPING);
        this.d.text?.focus(f, true);
      } else f.click();
    }
    if (f && at >= 0 && (e.pressed(BTN.UP) || e.pressed(BTN.DOWN)) && f.tagName === 'INPUT' && !this.d.isText?.(f)) this.d.slide?.(f, e.pressed(BTN.UP) ? 1 : -1);
    if (e.pressed(BTN.B) || (sc.toggle !== undefined && e.pressed(sc.toggle))) {
      this.clear();
      sc.close?.();
    }
    if (sc.bumper) {
      if (e.pressed(BTN.LB)) sc.bumper(-1);
      if (e.pressed(BTN.RB)) sc.bumper(1);
    }
    const ry = gp.axes[3] ?? 0;
    if (sc.scroll && Math.abs(ry) > 0.2) sc.scroll(ry * 900 * dt);
    return true;
  }

  /** Typing with the D-pad. */
  private typeStep(e: ButtonEdges, dt: number) {
    const el = this.typing!;
    const t = this.d.text;
    if (!t) return this.stopTyping();
    const v = t.get(el);
    const dir = this.input.navStep(dt);
    if (dir === 0 || dir === 1) {
      const last = v.slice(-1) || ' ';
      t.set(el, (v ? v.slice(0, -1) : '') + cycleChar(last, dir === 0 ? 1 : -1));
    } else if (dir === 3) t.set(el, v + 'A');
    else if (dir === 2) t.set(el, v.slice(0, -1));
    if (e.pressed(BTN.X)) t.set(el, v.slice(0, -1));
    if (e.pressed(BTN.A)) {
      this.stopTyping();
      t.enter(el);
    } else if (e.pressed(BTN.B)) this.stopTyping();
  }

  /**
   * The soft scopes (replies, a table's buttons) in the game: the D-pad picks,
   * A presses the one picked, B lets go. Returns which buttons it took
   * (gamepad.ts SOFT_DPAD | SOFT_AB). Looking around (the right stick) lets go.
   */
  soft(e: ButtonEdges, gp: PadLike, dt: number): number {
    const sc = this.d.soft();
    if (!sc) {
      if (this.focused && this.scope && !this.d.modal()) this.clear();
      return 0;
    }
    const dir = this.input.navStep(dt);
    // Nothing picked and no D-pad press: nothing to look up (the DOM isn't walked every frame).
    if (!this.focused && dir < 0) {
      if (this.scope !== sc.name) this.clear();
      return SOFT_DPAD;
    }
    const items = sc.items();
    if (!items.length) return 0;
    const at = this.resolve(sc, items);
    const f0 = this.focused;
    // A slider picked: up / down move it.
    if (f0 && at >= 0 && (dir === 0 || dir === 1) && f0.tagName === 'INPUT' && this.d.slide?.(f0, dir === 0 ? 1 : -1)) return SOFT_DPAD | SOFT_AB;
    if (dir >= 0) this.move(sc, items, at, dir as Dir);
    const f = this.focused;
    if (!f) return SOFT_DPAD;
    if (Math.hypot(gp.axes[2] ?? 0, gp.axes[3] ?? 0) > 0.5) {
      sc.engaged?.(false);
      this.clear();
      return SOFT_DPAD;
    }
    if (e.pressed(BTN.A)) f.click();
    if (e.pressed(BTN.B)) {
      sc.engaged?.(false);
      this.clear();
    }
    return SOFT_DPAD | SOFT_AB;
  }
}

/** Is this element on screen and usable (a DOM check; the game's panels). */
export function usable(el: Element): boolean {
  const h = el as HTMLElement;
  if ((h as HTMLButtonElement).disabled) return false;
  if (h.closest('[hidden]')) return false;
  if (!h.getClientRects().length) return false;
  const cs = getComputedStyle(h);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.pointerEvents !== 'none';
}

/** The usable buttons (and text boxes, sliders) under `root`, in reading order. */
export function focusables(root: Element | null, sel = 'button, input, a[href], select'): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(sel)].filter(usable);
}
