import { MOOD_EVENTS, MoodBook, type MoodChange, type MoodEvent } from '../mood';

/** The part of the session this needs (net/session.ts). */
export interface MoodSession {
  readonly host: boolean;
  readonly selfId: string;
  emit(k: string, data?: unknown): void;
  on(kind: string, fn: (friend: { id: string }, d: Record<string, unknown>) => void): void;
  friendList(): readonly { id: string }[];
  hears(friendId: string): boolean;
}

/**
 * Everyone's mood (mood.ts), the same for the whole room. The host's book is
 * the truth:
 *
 *  - whatever any player does to a guest (a bump, a slap, a nice word, a
 *    theft, a fight won or lost) is reported from their machine (`mdr`: the
 *    guest's uid and what happened); the host applies it (its debounce, its
 *    clamps) and tells everyone the new value (`mds`: uid and value);
 *  - a friend who walks in late gets everyone who isn't where they started
 *    (`mdS`, once they can hear the host);
 *  - a guest predicts its own player's moves at once (so the answer to a slap
 *    is cold straight away), and the host's value overwrites it.
 *
 * The host changing hands keeps everything: every machine already mirrors the
 * values, and the new host carries on from its copy. Alone (no room), the
 * book here is the truth. Nothing is saved: every load starts fresh.
 */
export class MoodSync {
  readonly book = new MoodBook();
  private session: MoodSession | null = null;
  private welcomed = new Set<string>();
  /** Reports and values seen (tests, debugging; newest last). */
  readonly log: { k: 'mdr' | 'mds' | 'mdS'; u?: number; ev?: string; v?: number; from?: string }[] = [];
  /** A value changed here (main.ts mirrors it onto the person's face). */
  onValue: ((uid: number, v: number, c: MoodChange) => void) | null = null;

  constructor(private now: () => number) {
    this.book.onChange = (c) => {
      this.onValue?.(c.uid, c.to, c);
      const s = this.session;
      if (s && s.host && s.friendList().length) s.emit('mds', { u: c.uid, v: c.to });
    };
  }

  /** In a room: listen for reports (as host), values and snapshots (as a guest). */
  connect(s: MoodSession) {
    this.session = s;
    this.welcomed.clear();
    s.on('mdr', (f, d) => {
      if (!s.host) return;
      const uid = Number(d.u);
      const ev = MOOD_EVENTS[Math.floor(Number(d.k))];
      if (!Number.isInteger(uid) || uid < 0 || uid > 100000 || !ev) return;
      this.push({ k: 'mdr', u: uid, ev, from: f.id });
      this.book.apply(uid, ev, f.id, this.now());
    });
    s.on('mds', (_f, d) => {
      if (s.host) return;
      const uid = Number(d.u);
      const v = Number(d.v);
      if (!Number.isInteger(uid) || uid < 0 || !Number.isFinite(v)) return;
      this.push({ k: 'mds', u: uid, v });
      this.book.set(uid, v, 'set', this.now());
    });
    s.on('mdS', (_f, d) => {
      if (s.host) return;
      if (Array.isArray(d.to) && !d.to.includes(s.selfId)) return;
      const m = d.m;
      if (!Array.isArray(m)) return;
      this.push({ k: 'mdS' });
      for (const e of m) if (Array.isArray(e) && Number.isInteger(e[0]) && Number.isFinite(e[1])) this.book.set(e[0], e[1], 'set', this.now());
    });
  }

  disconnect() {
    this.session = null;
  }

  private push(e: MoodSync['log'][number]) {
    this.log.push(e);
    if (this.log.length > 60) this.log.shift();
  }

  /** You did something to a guest (`uid`): it counts (host or alone), or goes to the host (and is predicted here). */
  report(uid: number, ev: MoodEvent): number | null {
    if (!Number.isInteger(uid) || uid < 0) return null;
    const s = this.session;
    const who = s?.selfId ?? 'me';
    if (s && !s.host) s.emit('mdr', { u: uid, k: MOOD_EVENTS.indexOf(ev) });
    return this.book.apply(uid, ev, who, this.now());
  }

  get(uid: number): number {
    return this.book.get(uid);
  }

  /** Debugging: set someone's mood (as host or alone, it's the room's; as a guest, here until the host says otherwise). */
  set(uid: number, v: number) {
    this.book.set(uid, v, 'set', this.now());
  }

  /** Each frame: the drift back toward 5 (host or alone), and the snapshot for friends just arrived (host). */
  update() {
    const s = this.session;
    if (!s || s.host) this.book.drift(this.now());
    if (!s || !s.host) return;
    const fresh = s.friendList().filter((f) => !this.welcomed.has(f.id) && s.hears(f.id));
    if (!fresh.length) return;
    for (const f of fresh) this.welcomed.add(f.id);
    s.emit('mdS', { m: this.book.snapshot(), to: fresh.map((f) => f.id) });
  }
}
