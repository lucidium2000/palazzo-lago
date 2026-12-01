/**
 * Your room's key card. You get it at the front desk in the Lobby, and only by
 * waiting your turn in the check-in line: the clerk calls you up from the
 * front of it, and checking in slides the card across the desk
 * (areas/lobbydesk.ts). Without one the elevators only go to the lobby and
 * the casino / pool floor, like a real hotel; every other floor (the
 * Promenade, the bowling lanes, your room) says "You need a room key card for
 * that floor". Riding with friends: a friend with a key card standing in the
 * same cab lets everyone in it go anywhere (they swipe for the car), so a
 * group needs only one card between them.
 *
 * The card is kept across reloads for the same night, like the buzz: after
 * STALE_MS away it's a new night and you check in again.
 *
 * The rules here are pure (no three.js, no DOM), so tests check them; the
 * KeyCard class keeps it (localStorage) and shows it (a small card on screen).
 */

import type { LandingId } from './areas/liftlogic';

/** The room the card opens, and its floor. */
export const ROOM = '3201';
/**
 * The landings open to anyone, key card or not: the lobby (the street) and the casino and pool floor. Every
 * other floor (the Promenade, the bowling lanes, your room) takes a room key card, as in a real hotel.
 */
export const OPEN_FLOORS: readonly LandingId[] = ['entrance', 'casino', 'pool'];
/** After this long since you last used it (real time), a saved card is from another night: gone. */
export const STALE_MS = 3 * 3600_000;
/** What the elevator says without one. */
export const NO_KEY = 'You need a room key card for that floor. Check in at the front desk.';
const STORE = 'palazzo-lago.keycard';

/**
 * Is this (what you said, or typed) asking the front desk for your room: "check
 * in", "I'd like to check in", "key card", "my room", "I have a reservation"?
 * (Not "check out", "the bathroom" or "a nice room".) Recognizer alternatives
 * joined by " | " each count.
 */
export function wantsCheckIn(heard: string): boolean {
  return heard.split('|').some((alt) => {
    const s = ` ${alt.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
    if (/ check(ing|ed)? ?in /.test(s) || / checkin /.test(s)) return true;
    if (/ (key ?card|room ?key|keycard|my key|a key|the key|reservation|booking|registration) /.test(s)) return true;
    // "room" on its own, or my / a / the / our room (not "bathroom", "restroom", "nice room").
    return / room /.test(s) && (s.trim() === 'room' || / (my|a|our|the|get|to) room /.test(s));
  });
}

export interface KeySave {
  room: string;
  /** When it was issued or last used (ms since 1970). */
  at: number;
}

/** A saved card still good now (null: none, unreadable, or from another night). */
export function readKey(raw: string | null, now: number): KeySave | null {
  if (!raw) return null;
  try {
    const k = JSON.parse(raw) as Partial<KeySave>;
    if (typeof k.room !== 'string' || typeof k.at !== 'number' || !Number.isFinite(k.at)) return null;
    if (now - k.at > STALE_MS || k.at > now + 60_000) return null;
    return { room: k.room, at: k.at };
  } catch {
    return null;
  }
}

/**
 * May an elevator take you to `dest`? The lobby and the casino / pool floor,
 * always; any other floor with your own key card, or with a friend who has
 * one riding in the same cab.
 */
export function liftAllowed(dest: LandingId, o: { mine: boolean; friendInCab: boolean }): boolean {
  if (OPEN_FLOORS.includes(dest)) return true;
  return o.mine || o.friendInCab;
}

/** Your key card: whether you have one, kept for the night, and a small card on screen while you do. */
export class KeyCard {
  private save: KeySave | null = null;
  private el: HTMLElement | null = null;

  constructor(private now: () => number = () => Date.now()) {
    try {
      this.save = readKey(localStorage.getItem(STORE), this.now());
      // (Still good: it stays good while you play tonight.)
      if (this.save) this.write();
    } catch {
      /* private mode: just this visit */
    }
    this.show();
  }

  get has(): boolean {
    if (this.save && this.now() - this.save.at > STALE_MS) this.save = null;
    return !!this.save;
  }

  get room(): string {
    return this.save?.room ?? ROOM;
  }

  /** The clerk hands it over. */
  give(room = ROOM) {
    this.save = { room, at: this.now() };
    this.write();
    this.show();
  }

  /** Swiped in an elevator: still in use tonight. */
  used() {
    if (!this.save) return;
    this.save.at = this.now();
    this.write();
  }

  private write() {
    try {
      if (this.save) localStorage.setItem(STORE, JSON.stringify(this.save));
      else localStorage.removeItem(STORE);
    } catch {
      /* private mode */
    }
  }

  /** The card on screen (bottom left, small): there while you have it. */
  private show() {
    if (typeof document === 'undefined') return;
    if (!this.el) {
      const el = document.createElement('div');
      el.id = 'keycard';
      document.getElementById('hud')?.appendChild(el);
      this.el = el;
    }
    this.el.textContent = this.save ? `🔑 Room ${this.save.room}` : '';
    this.el.classList?.toggle('on', !!this.save);
  }
}

let shared: KeyCard | null = null;
/** Your key card (the one for this visit: the front desk gives it, the elevators check it). */
export function theKeyCard(): KeyCard {
  return (shared ??= new KeyCard());
}
