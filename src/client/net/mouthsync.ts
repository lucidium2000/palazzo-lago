import { MOOD_EVENTS, type MoodEvent } from '../mood';
import { MOUTH_OBJS, MOUTH_REACTIONS, type MouthObj, type MouthReaction } from '../mouthreact';

/** The part of the session this needs (net/session.ts). */
export interface MouthSession {
  readonly host: boolean;
  readonly selfId: string;
  emit(k: string, data?: unknown): void;
  on(kind: string, fn: (friend: { id: string; name: string }, d: Record<string, unknown>) => void): void;
  friendList(): readonly { id: string }[];
}

/** Something put in a guest's or staff member's mouth (by whoever did it). */
export interface MouthAsk {
  uid: number;
  role: string;
  pos: [number, number, number];
  obj: MouthObj;
  /** A drink: alcoholic. */
  alcohol?: boolean;
  /** A drink poured down them too fast. */
  flood?: boolean;
}

/** How they took it: decided once (the host, or you alone), played on every machine. */
export interface MouthResult {
  uid: number;
  role: string;
  pos: [number, number, number];
  obj: MouthObj;
  /** A drink: alcoholic (it goes to their head a little). */
  alcohol?: boolean;
  react: MouthReaction;
  /** Their line (the same words on every machine), '' for none. */
  line: string;
  /** The mood change, applied by the one who did it (net/moodsync.ts carries it to the host's book). */
  mood: MoodEvent | null;
  /** Who did it (their machine also takes the bite out of the food, the sip out of the glass). */
  by: string;
}

const ROLES = ['wander', 'slots', 'watch', 'croupier', 'bartender', 'patron', 'pianist', 'waiter', 'chat', 'pair', 'guard'];
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Things in people's mouths, the same for the whole room (mouthplay.ts):
 *
 *  - you put something in a guest's mouth: alone (or as the host), how they
 *    take it is decided here and played; as a guest, the host is asked
 *    (`mth`: who, where, what) and decides with its own dice and its memory
 *    of what they've been fed;
 *  - the decision goes to everyone (`mtr`: who, the reaction, the line, the
 *    mood change, who did it): every machine plays the recoil or the chewing,
 *    the sound and the line from that guest; the one who did it also takes
 *    the bite out of the food or the sip out of the glass in their hand (the
 *    usual loose-thing and drink syncing tells everyone) and reports the mood
 *    change (net/moodsync.ts);
 *  - a friend's avatar (`mtf`: whose, what): everyone sees their head jolt and
 *    hears it; that friend feels it (a buzz in both hands) and is told who.
 *
 * Your crew are your own (different people on every machine): no messages.
 */
export class MouthSync {
  private session: MouthSession | null = null;
  /** Messages seen (tests, debugging; newest last). */
  readonly log: { k: 'mth' | 'mtr' | 'mtf'; u?: number; o?: string; r?: string; from?: string }[] = [];

  constructor(
    private d: {
      /** Decide how a guest takes it (the host's dice); null: no such guest here. */
      decide(a: MouthAsk, by: string): MouthResult | null;
      /** Play a decision (everywhere: the decider too). */
      play(r: MouthResult, mine: boolean): void;
      /** A friend's avatar had something put in its mouth (`to`: whose; `mine`: it was you; `fromName`: who did it). */
      friend?(to: string, obj: MouthObj, from: { id: string; name: string } | null, me: boolean): void;
    },
  ) {}

  connect(s: MouthSession) {
    this.session = s;
    s.on('mth', (f, data) => {
      if (!s.host) return;
      const a = this.readAsk(data);
      if (!a) return;
      this.push({ k: 'mth', u: a.uid, o: a.obj, from: f.id });
      this.settle(a, f.id);
    });
    s.on('mtr', (f, data) => {
      const r = this.readResult(data);
      if (!r) return;
      this.push({ k: 'mtr', u: r.uid, o: r.obj, r: r.react, from: f.id });
      this.d.play(r, r.by === s.selfId);
    });
    s.on('mtf', (f, data) => {
      const to = typeof data.to === 'string' ? data.to : '';
      const obj = MOUTH_OBJS[Math.floor(Number(data.o))];
      if (!to || !obj) return;
      this.push({ k: 'mtf', o: obj, from: f.id });
      this.d.friend?.(to, obj, f, to === s.selfId);
    });
  }

  disconnect() {
    this.session = null;
  }

  private push(e: MouthSync['log'][number]) {
    this.log.push(e);
    if (this.log.length > 40) this.log.shift();
  }

  /** Do we decide (alone, or the host)? */
  get deciding(): boolean {
    const s = this.session;
    return !s || s.host || !s.friendList().length;
  }

  /** You put something in a guest's mouth: decided here (alone / host) or asked of the host. */
  ask(a: MouthAsk) {
    const s = this.session;
    if (this.deciding) return this.settle(a, s?.selfId ?? 'me');
    s!.emit('mth', { u: a.uid, r: a.role, p: a.pos.map(r2), o: MOUTH_OBJS.indexOf(a.obj), a: a.alcohol ? 1 : 0, f: a.flood ? 1 : 0 });
  }

  /** Decide, play it here, and tell everyone. */
  private settle(a: MouthAsk, by: string) {
    const r = this.d.decide(a, by);
    if (!r) return;
    const s = this.session;
    this.d.play(r, by === (s?.selfId ?? 'me'));
    if (s && s.friendList().length)
      s.emit('mtr', { u: r.uid, r: r.role, p: r.pos.map(r2), o: MOUTH_OBJS.indexOf(r.obj), a: r.alcohol ? 1 : 0, k: MOUTH_REACTIONS.indexOf(r.react), l: r.line, m: r.mood ? MOOD_EVENTS.indexOf(r.mood) : -1, by: r.by });
  }

  /** You put something in a friend's avatar's mouth: they (and everyone) hear about it. */
  touchFriend(to: string, obj: MouthObj) {
    const s = this.session;
    this.d.friend?.(to, obj, null, false);
    if (s && s.friendList().length) s.emit('mtf', { to, o: MOUTH_OBJS.indexOf(obj) });
  }

  private readAsk(d: Record<string, unknown>): MouthAsk | null {
    const uid = Number(d.u);
    const role = typeof d.r === 'string' && ROLES.includes(d.r) ? d.r : null;
    const p = d.p as number[];
    const obj = MOUTH_OBJS[Math.floor(Number(d.o))];
    if (!Number.isInteger(uid) || uid < 0 || uid > 100000 || !role || !obj || !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return null;
    return { uid, role, pos: [p[0], p[1], p[2]], obj, alcohol: d.a === 1, flood: d.f === 1 };
  }

  private readResult(d: Record<string, unknown>): MouthResult | null {
    const a = this.readAsk(d);
    const react = MOUTH_REACTIONS[Math.floor(Number(d.k))];
    const mi = Math.floor(Number(d.m));
    const mood = mi >= 0 ? (MOOD_EVENTS[mi] ?? null) : null;
    if (!a || !react || typeof d.by !== 'string' || (d.l !== undefined && typeof d.l !== 'string')) return null;
    return { uid: a.uid, role: a.role, pos: a.pos, obj: a.obj, alcohol: a.alcohol, react, line: String(d.l ?? '').slice(0, 200), mood, by: d.by };
  }
}
