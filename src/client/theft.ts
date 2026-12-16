/**
 * Taking what's someone else's: their drink, their money. Pure logic, no
 * three.js (tests/theft.test.ts); the wiring is theftwatch.ts.
 *
 * What's whose, by where it is: a drink a guest put down (or was served) in
 * front of them, on a table, the bar or a slot's ledge, is theirs if they're
 * sitting or standing right there (within THEFT.ownR of it, it's at table or
 * counter height for them); chips the same (their stack at a table, chips on
 * the rail or ledge next to them, a pile they just won; by a dealer or at the
 * bar's tip spot: the house's or the staff's). A drink in their hand is theirs
 * too, but that's stock.ts's snatch: the same reaction, at once.
 *
 * Taking it is a theft once you've carried it off (more than THEFT.carry from
 * where it was), or drunk from it, or pocketed it (a chip into your wallet).
 * Pick it up and put it straight back: nothing. A theft counts only if they
 * notice: they're facing it (or you're right by them), or someone near them
 * who saw it tells them (a moment later). Then it's the same as snatching it
 * out of their hand: they turn on you ("Hey! That's mine!"), mood -4, anyone
 * beside them -2, and it's more likely to come to blows than a shove
 * (fight/anger.ts 'stolen'). Give it back quickly (put it back where it was,
 * or hand it to them, within THEFT.backS) and they calm down.
 */

export const THEFT = {
  /** Theirs if they're this close to it (m, across the floor). */
  ownR: 0.95,
  /** ...and it's this high over their feet (m): a seat's table, the bar, a ledge (not the floor, not a shelf overhead). */
  minUp: 0.25,
  maxUp: 1.6,
  /** Carried further than this from where it was (m): taken. */
  carry: 0.5,
  /** Given back within this long (s) of the theft calms them. */
  backS: 6,
  /** Put back within this of where it was (m). */
  backR: 0.4,
  /** They see what's in front of them: within this cone (degrees, all of it). */
  seeDeg: 130,
  /** ...or anything this close (m). */
  feelR: 1.2,
  /** Someone within this (m) of them who saw it tells them... */
  tellR: 6,
  /** ...this long after (s). */
  tellS: 1.5,
};

export type Loot = 'drink' | 'money';

/** Jobs that never own a drink in front of them (the bartender's side of the bar, a waiter's tray, the dealer's). */
export const STAFF_ROLES: readonly string[] = ['croupier', 'bartender', 'waiter', 'guard', 'pianist'];

/** Someone who might own something (people.ts Person). */
export interface OwnerLike {
  pos: { x: number; y: number; z: number };
  /** Facing (person convention: forward is (sin yaw, cos yaw)). */
  yaw: number;
  uid: number;
  role?: string;
  driven?: boolean;
  culled?: boolean;
  away?: boolean;
  performer?: unknown;
  fight?: unknown;
  photo?: boolean;
  /** Walking (0: standing or sitting). */
  moving?: number;
}

export interface P3 {
  x: number;
  y: number;
  z: number;
}

/** Could they own something here at all (a real guest or staff member, there, not walking past)? */
export function canOwn(p: OwnerLike, loot: Loot): boolean {
  if (p.driven || p.culled || p.away || p.performer || p.fight || p.uid < 0) return false;
  if ((p.moving ?? 0) > 0.3) return false;
  if (loot === 'drink' && p.role && STAFF_ROLES.includes(p.role)) return false;
  return true;
}

/** Whose this is, lying at `at` (the nearest who can own it within THEFT.ownR, it at table height for them), or null. */
export function ownerOf<P extends OwnerLike>(people: Iterable<P>, at: P3, loot: Loot): P | null {
  let best: P | null = null,
    bd = THEFT.ownR;
  for (const p of people) {
    if (!canOwn(p, loot)) continue;
    const up = at.y - p.pos.y;
    if (up < THEFT.minUp || up > THEFT.maxUp) continue;
    const d = Math.hypot(at.x - p.pos.x, at.z - p.pos.z);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/** Do they see what happens at `at` (facing it, or right by it)? */
export function sees(p: Pick<OwnerLike, 'pos' | 'yaw'>, at: { x: number; z: number }): boolean {
  const dx = at.x - p.pos.x,
    dz = at.z - p.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < THEFT.feelR) return true;
  const cos = (Math.sin(p.yaw) * dx + Math.cos(p.yaw) * dz) / d;
  return cos >= Math.cos(((THEFT.seeDeg / 2) * Math.PI) / 180);
}

/** How the owner finds out: they saw it ('self'), someone near them did and tells them ('told'), or nobody did (null). */
export function noticed<P extends OwnerLike>(owner: P, at: { x: number; z: number }, people: Iterable<P>): 'self' | 'told' | null {
  if (sees(owner, at)) return 'self';
  for (const q of people) {
    if (q === owner || q.driven || q.culled || q.away || q.performer || q.uid < 0) continue;
    if (Math.hypot(q.pos.x - owner.pos.x, q.pos.z - owner.pos.z) > THEFT.tellR) continue;
    if (sees(q, at)) return 'told';
  }
  return null;
}

/** How hard a theft provokes them (fight/anger.ts 'stolen' power, 0..1): money more than a drink, more again when they're already fed up. */
export function theftPower(loot: Loot, mood: number): number {
  const base = loot === 'money' ? 0.9 : 0.6;
  return Math.min(1, base + (mood <= 3 ? 0.3 : 0));
}

/** What the thing is doing now (TheftWatch.update's probe): where, whether a hand has it, whether it's been drunk from or pocketed, or is gone. */
export interface Probe {
  at: P3;
  held: boolean;
  /** Drunk from, eaten, a chip into your wallet. */
  used: boolean;
  /** Gone from the world some other way (cleared, smashed). */
  gone: boolean;
}

interface Case<P> {
  key: object;
  loot: Loot;
  owner: P;
  /** Where it was (null: out of their hand, so only handing it back counts). */
  from: P3 | null;
  phase: 'taken' | 'telling' | 'stolen';
  /** When it was stolen (the reaction), or when the telling comes. */
  t: number;
}

export type TheftEvent<P> = { k: 'theft'; owner: P; loot: Loot; how: 'self' | 'told'; key: object } | { k: 'returned'; owner: P; loot: Loot; key: object };

/** Things of other people's you've picked up, until it's clear whether that was a theft (and whether you gave it back). */
export class TheftWatch<P extends OwnerLike> {
  private cases: Case<P>[] = [];

  /** You picked up something of `owner`'s from `from`. */
  took(key: object, loot: Loot, owner: P, from: P3) {
    if (this.cases.some((c) => c.key === key)) return;
    this.cases.push({ key, loot, owner, from: { ...from }, phase: 'taken', t: 0 });
  }

  /**
   * Already a theft (snatched out of their hand, off their plate: they reacted then): watched for its
   * return (`from` null: out of their hand, so only handing it back to them counts).
   */
  stole(key: object, loot: Loot, owner: P, from: P3 | null, now: number) {
    this.cases = this.cases.filter((c) => c.key !== key);
    this.cases.push({ key, loot, owner, from: from && { ...from }, phase: 'stolen', t: now });
  }

  /** Is this thing being watched? */
  has(key: object): boolean {
    return this.cases.some((c) => c.key === key);
  }

  /** You handed something to `p`: if it was theirs (stolen a moment ago), it's back. */
  gave(p: P, now: number): Extract<TheftEvent<P>, { k: 'returned' }> | null {
    const i = this.cases.findIndex((c) => c.owner === p && c.phase === 'stolen' && now - c.t <= THEFT.backS);
    if (i < 0) return null;
    const [c] = this.cases.splice(i, 1);
    return { k: 'returned', owner: c.owner, loot: c.loot, key: c.key };
  }

  /** Watching (tests, debugging). */
  get size() {
    return this.cases.length;
  }

  update(now: number, probe: (key: object) => Probe | null, people: Iterable<P>): TheftEvent<P>[] {
    const out: TheftEvent<P>[] = [];
    const keep: Case<P>[] = [];
    for (const c of this.cases) {
      const s = probe(c.key);
      const from = c.from;
      const away = s && from ? Math.hypot(s.at.x - from.x, s.at.z - from.z) : Infinity;
      if (c.phase === 'taken' && from) {
        if (!s || (s.gone && !s.used)) continue;
        // Put straight back: nothing happened.
        if (!s.held && !s.used && away <= THEFT.carry) continue;
        if (away <= THEFT.carry && !s.used) {
          keep.push(c);
          continue;
        }
        // Carried off, drunk from, pocketed: a theft, if they notice.
        const how = noticed(c.owner, from, people);
        if (!how) continue;
        if (how === 'self') {
          c.phase = 'stolen';
          c.t = now;
          out.push({ k: 'theft', owner: c.owner, loot: c.loot, how, key: c.key });
        } else {
          c.phase = 'telling';
          c.t = now + THEFT.tellS;
        }
        keep.push(c);
        continue;
      }
      if (c.phase === 'telling') {
        // Put back before anyone's said anything: nothing happened.
        if (!s || (s.gone && !s.used) || (!s.held && !s.used && away <= THEFT.backR)) continue;
        if (now < c.t) {
          keep.push(c);
          continue;
        }
        c.phase = 'stolen';
        c.t = now;
        out.push({ k: 'theft', owner: c.owner, loot: c.loot, how: 'told', key: c.key });
        keep.push(c);
        continue;
      }
      // Stolen: given back (put back where it was) in time?
      if (now - c.t > THEFT.backS || !s || s.gone) continue;
      if (from && !s.held && !s.used && away <= THEFT.backR) {
        out.push({ k: 'returned', owner: c.owner, loot: c.loot, key: c.key });
        continue;
      }
      keep.push(c);
    }
    this.cases = keep;
    return out;
  }
}
