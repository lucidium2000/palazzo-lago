import { CHEER_JOIN, cheersAlong, type Person } from '../people';
import { DECK } from '../areas/pool';

/**
 * The crowd's choices, the same on every machine in the room.
 *
 * Who puts their hands up when the DJ calls for it, when someone on the stage
 * mic gets them going, as the countdown runs out, on the walk-on: each guest
 * decides from a hash of the moment (a key every machine knows the same: the
 * DJ's gesture time, the mic reaction's tag, the count, the round of the night)
 * and who they are (`uid`: guests are numbered the same on every machine), not
 * from Math.random. So the same people cheer, with the same lag, everywhere.
 *
 * Pure: tests/partynet.test.ts.
 */

/**
 * Out on the pool deck (where the party is: areas/index.ts where() calls it
 * 'pool'): the party's crowd reactions (hands up, dancing, filming, the
 * countdown's and the ovation's cheers) are for the people out here only.
 * Guests anywhere else (the casino floor, the hotel's corridor and lobby, the
 * front desk's lobby downstairs, the Promenade) carry on with what they were
 * doing; at most they hear it.
 */
export function atParty(x: number, z: number): boolean {
  // (As where() has it: north of the casino lobby's back wall, east of the casino, short of the entrance's floor.)
  return z < -0.2 && x > DECK.x0 - 1 && x < 200;
}

/** A 32-bit mix of numbers (any finite values; fractions count). */
export function hashKey(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) {
    const v = Number.isFinite(x) ? Math.round(x * 1000) : 0;
    // Two 32-bit halves of the value.
    for (const w of [v | 0, Math.floor(v / 4294967296) | 0]) {
      h ^= w;
      h = Math.imul(h, 0x01000193);
      h ^= h >>> 15;
    }
  }
  return h >>> 0;
}

/** A seeded generator (mulberry32): the same numbers for the same seed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Cheerer = Pick<Person, 'role' | 'away' | 'driven' | 'performer' | 'hush' | 'swimHead' | 'fight' | 'lie' | 'cheer' | 'cheerNext' | 'uid'> & { pos: { x: number; z: number; distanceTo(v: { x: number; y: number; z: number }): number } };

/**
 * cheerPlan (people.ts), seeded: of the guests within `radius` of `at` and out
 * at the party (atParty: never anyone indoors, however near), who
 * joins in (the nearer, the likelier; `boost` a bigger share), after how long
 * and for how long, each from `key` and their uid. Friends' avatars (uid -1)
 * never cheer along anyway (cheersAlong).
 */
export function seededPlan<P extends Cheerer>(people: readonly P[], at: { x: number; y: number; z: number }, radius: number, key: number, boost = 1): { p: P; wait: number; len: number }[] {
  const out: { p: P; wait: number; len: number }[] = [];
  for (const p of people) {
    if (p.uid < 0) continue;
    const d = p.pos.distanceTo(at);
    if (d > radius || !cheersAlong(p) || p.cheer > 0.3 || p.cheerNext > 0 || !atParty(p.pos.x, p.pos.z)) continue;
    const r = seeded(hashKey(key, p.uid));
    const near = radius > 0 ? d / radius : 0;
    if (r() > Math.min(0.97, (CHEER_JOIN.near - (CHEER_JOIN.near - CHEER_JOIN.far) * near) * boost)) continue;
    out.push({ p, wait: CHEER_JOIN.lag * near + r() * CHEER_JOIN.spread, len: CHEER_JOIN.len[0] + r() * (CHEER_JOIN.len[1] - CHEER_JOIN.len[0]) });
  }
  return out;
}

/** Hands up around `at` (seeded): `waitK` scales the lag, `minLen` the least time up. */
export function seededCheer(people: readonly Person[], at: { x: number; y: number; z: number }, radius: number, key: number, boost = 1, waitK = 1, minLen = 0) {
  for (const c of seededPlan(people, at, radius, key, boost)) {
    c.p.cheerNext = Math.max(c.len, minLen);
    c.p.cheerWait = c.wait * waitK;
  }
}

/** One of `n` (seeded), or -1 when there are none. */
export function pick(n: number, key: number): number {
  return n > 0 ? Math.floor(seeded(key)() * n) : -1;
}
