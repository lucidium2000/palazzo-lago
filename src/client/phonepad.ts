/**
 * The phone's action buttons: a small cluster at the bottom right, under the
 * thumb, showing only what makes sense right now (fading in and out). Jump,
 * a slap and a punch for whoever's in front of you (a tap jabs, a swipe up
 * is an uppercut, a swipe sideways or a long press a hook), a block in a
 * fight, grab what's in the middle of the view, then sip / throw / drop or
 * give what you hold, clink glasses, high five or fist bump a friend, wave.
 * Each press is the keyboard's own action underneath (phoneButtons is pure:
 * the rules are tested; the DOM and the wiring are below and in fpwire.ts).
 */

export type PadBtn = 'jump' | 'punch' | 'slap' | 'block' | 'grab' | 'use' | 'throw' | 'drop' | 'cheers' | 'highfive' | 'fistbump' | 'wave';

export interface PhoneCtx {
  /** Playing (past the entry screen and the opening), no menu or chat over the view. */
  live: boolean;
  /** Standing on your own feet, free to jump (not at a game's controls). */
  canJump: boolean;
  /** Sitting at a game. */
  seated: boolean;
  fight: boolean;
  /** Someone right in front of you, slapping distance. */
  facing: boolean;
  /** Someone in front of you, within a punch. */
  near: boolean;
  /** Someone ahead of you, close enough to wave to. */
  see: boolean;
  /** Something in your hand (a drink, a bottle, food, a thing). */
  holding: boolean;
  /** What using it does ('Sip', 'Swig', 'Bite', 'Wear'), if anything. */
  use: string | null;
  /** Holding it and facing someone: dropping it hands it to them. */
  give: boolean;
  /** Holding a drink by a guest with one (clink glasses). */
  clinkable: boolean;
  /** The middle of the view is on something you could pick up. */
  grab: boolean;
  /** A friend close by (in a room). */
  friend: boolean;
}

export interface PadButton {
  id: PadBtn;
  label: string;
}

/** The buttons to show, most important first. */
export function phoneButtons(c: PhoneCtx): PadButton[] {
  const out: PadButton[] = [];
  if (!c.live) return out;
  const b = (id: PadBtn, label: string) => out.push({ id, label });
  if (c.canJump && !c.seated) b('jump', 'Jump');
  if (c.fight) {
    b('punch', 'Punch');
    b('block', 'Block');
    if (c.facing) b('slap', 'Slap');
  } else if (c.facing) {
    b('slap', 'Slap');
    // (A drink in your hand: a slap with the other one, but no punches.)
    if (!c.holding) b('punch', 'Punch');
  } else if (c.near && !c.seated && !c.holding) b('punch', 'Punch');
  if (c.holding) {
    if (c.use) b('use', c.use);
    b('throw', 'Throw');
    b('drop', c.give ? 'Give' : 'Drop');
    if (c.clinkable && !c.fight) b('cheers', 'Cheers');
  } else if (c.grab) b('grab', 'Grab');
  if (c.friend && !c.fight) {
    b('highfive', 'High five');
    b('fistbump', 'Fist bump');
  }
  if (c.see && !c.facing && !c.fight && !c.seated) b('wave', 'Wave');
  return out;
}

/** What a press on the Punch button was: a tap, a swipe up, a swipe across or a long press. */
export function punchKind(dx: number, dy: number, ms: number): 'jab' | 'uppercut' | 'hook' {
  if (dy < -28 && -dy > Math.abs(dx)) return 'uppercut';
  if (Math.abs(dx) > 28 || ms > 320) return 'hook';
  return 'jab';
}

const ICON: Record<PadBtn | 'recenter', string> = {
  jump: '<path d="M6 15l6-6 6 6"/>',
  punch: '<path d="M7 9h9a3 3 0 0 1 0 6h-2v3H8a2 2 0 0 1-2-2v-5a2 2 0 0 1 1-2z"/><path d="M10 9v3M13 9v3"/>',
  slap: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V12m0-5a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1a5 5 0 0 1-4.3-2.5L5 14.5a1.5 1.5 0 0 1 2.6-1.5L8 13.5"/><path d="M19.5 4.5l2-1M20.5 8.5h2"/>',
  block: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>',
  grab: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V12m0-5a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1a5 5 0 0 1-4.3-2.5L5 14.5a1.5 1.5 0 0 1 2.6-1.5L8 13.5"/>',
  use: '<path d="M7 4h10l-1.5 8a3.5 3.5 0 0 1-7 0z"/><path d="M12 15.5V20M9 20h6"/>',
  throw: '<path d="M4 19c3-9 9-12 15-11"/><path d="M15 4l4 4-4 4"/>',
  drop: '<path d="M12 4v10M7.5 9.5L12 14l4.5-4.5M5 19h14"/>',
  cheers: '<path d="M5 4h5l-.8 5.5a1.7 1.7 0 0 1-3.4 0z M14 4h5l-.8 5.5a1.7 1.7 0 0 1-3.4 0z"/><path d="M7.5 11.5V18M16.5 11.5V18M5.5 18h4M14.5 18h4"/>',
  highfive: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V12m0-5a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1a5 5 0 0 1-4.3-2.5L5 14.5a1.5 1.5 0 0 1 2.6-1.5L8 13.5"/><path d="M4 4l1.5 1.5M12 2v2"/>',
  fistbump: '<path d="M5 9h9a3 3 0 0 1 0 6h-2v3H6a2 2 0 0 1-2-2v-5a2 2 0 0 1 1-2z"/><path d="M19 10l2-1M19 14l2 1"/>',
  wave: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V12m0-5a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1a5 5 0 0 1-4.3-2.5L5 14.5a1.5 1.5 0 0 1 2.6-1.5L8 13.5"/><path d="M18.5 3a4 4 0 0 1 3 3M3 17a4 4 0 0 0 2.5 3"/>',
  recenter: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
};

const svg = (id: PadBtn | 'recenter') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[id]}</svg>`;

export interface PadHandlers {
  press: (id: PadBtn, how?: 'jab' | 'uppercut' | 'hook') => void;
  /** The Block button held down (true) or let go. */
  hold: (id: 'block', down: boolean) => void;
  recenter: () => void;
}

const ORDER: PadBtn[] = ['jump', 'punch', 'slap', 'block', 'grab', 'use', 'throw', 'drop', 'cheers', 'highfive', 'fistbump', 'wave'];

/** The buttons on the page: made once, shown and hidden (faded) as the context changes. */
export class PhonePad {
  readonly root: HTMLElement;
  private btns = new Map<PadBtn, { el: HTMLButtonElement; label: HTMLElement; on: boolean }>();
  private recenterBtn: HTMLButtonElement;
  private shownKey = '';

  constructor(
    parent: HTMLElement,
    private h: PadHandlers,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'pp';
    parent.appendChild(this.root);
    for (const id of ORDER) {
      const el = document.createElement('button');
      el.className = `pp pp-${id}`;
      el.type = 'button';
      el.innerHTML = `${svg(id)}<span></span>`;
      el.tabIndex = -1;
      const label = el.querySelector('span') as HTMLElement;
      this.root.appendChild(el);
      this.btns.set(id, { el, label, on: false });
      const stop = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (id === 'punch') {
        // Tap: a jab. Swipe up: an uppercut. Swipe across, or hold: a hook.
        let start: { x: number; y: number; t: number; id: number } | null = null;
        el.addEventListener('pointerdown', (e) => {
          stop(e);
          start = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
          el.setPointerCapture?.(e.pointerId);
          el.classList.add('down');
        });
        const up = (e: PointerEvent, cancel: boolean) => {
          if (!start || e.pointerId !== start.id) return;
          stop(e);
          el.classList.remove('down');
          const s = start;
          start = null;
          if (!cancel) h.press('punch', punchKind(e.clientX - s.x, e.clientY - s.y, performance.now() - s.t));
        };
        el.addEventListener('pointerup', (e) => up(e, false));
        el.addEventListener('pointercancel', (e) => up(e, true));
      } else if (id === 'block') {
        el.addEventListener('pointerdown', (e) => {
          stop(e);
          el.setPointerCapture?.(e.pointerId);
          el.classList.add('down');
          h.hold('block', true);
        });
        const up = (e: Event) => {
          stop(e);
          el.classList.remove('down');
          h.hold('block', false);
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      } else {
        // On the press itself (snappier than a click), once.
        el.addEventListener('pointerdown', (e) => {
          stop(e);
          el.classList.add('down');
          h.press(id);
        });
        const up = (e: Event) => {
          stop(e);
          el.classList.remove('down');
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }
      el.addEventListener('click', stop);
    }
    this.recenterBtn = document.createElement('button');
    this.recenterBtn.id = 'recenter';
    this.recenterBtn.type = 'button';
    this.recenterBtn.title = 'Recenter: the way you hold the phone now is level';
    this.recenterBtn.innerHTML = svg('recenter');
    this.recenterBtn.hidden = true;
    this.recenterBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      h.recenter();
    });
    this.recenterBtn.addEventListener('click', (e) => e.stopPropagation());
    parent.appendChild(this.recenterBtn);
  }

  /** Shows these buttons (fading the rest out). */
  show(list: readonly PadButton[]) {
    // (Only touch the page when something changed.)
    let key = '';
    for (const b of list) key += b.id + ':' + b.label + '|';
    if (key === this.shownKey) return;
    this.shownKey = key;
    const want = new Map(list.map((b) => [b.id, b.label]));
    for (const [id, b] of this.btns) {
      const label = want.get(id);
      const on = label !== undefined;
      if (on && b.label.textContent !== label) b.label.textContent = label!;
      if (on !== b.on) {
        b.on = on;
        b.el.classList.toggle('on', on);
        b.el.setAttribute('aria-hidden', on ? 'false' : 'true');
        // A held Block let go of as it fades.
        if (!on && b.el.classList.contains('down')) {
          b.el.classList.remove('down');
          if (id === 'block') this.h.hold('block', false);
        }
      }
    }
  }

  /** Which buttons are showing (for tests and the headless check). */
  get showing(): PadBtn[] {
    return [...this.btns].filter(([, b]) => b.on).map(([id]) => id);
  }

  setRecenter(v: boolean) {
    if (this.recenterBtn.hidden === v) this.recenterBtn.hidden = !v;
  }
}
