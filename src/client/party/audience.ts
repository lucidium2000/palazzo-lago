import * as THREE from 'three';
import { STAGE } from '../areas/pool';
import type { Person } from '../people';
import { along, entrancePath, pathLength, sideFor, type Side } from './entrances';

/**
 * Her audience. Once the DJ's called her ("in one minute"), the dancers on his
 * floor drift over to her stage a few at a time (never all at once: each sets
 * off at their own moment through the minute, in no particular order, at a
 * stroll), and as many again come out through the doors on either side of
 * the deck (entrances.ts: the casino's, by her stage, and the hotel's, at the
 * deck's far corner) and join them, everyone in their place by the time the
 * DJ's faded out, all facing her. When her set ends the newcomers walk back
 * in through the doors they came out of (and are away again once round the
 * corner inside: not drawn, not animated) and the dancers go back to the DJ's
 * floor.
 *
 * Where everyone is comes from the shared clock alone (seconds since they
 * started gathering, or since her set ended: schedule.ts nightAt), each
 * person's walk a pure function of it along fixed paths, so a room sees the
 * same crowd move the same way, and someone arriving late finds everyone
 * where they'd be.
 */

export interface AudienceTime {
  /** Seconds since her crowd started gathering (through her set), else -1. */
  gather: number;
  /** Seconds since her last set ended (Infinity before her first). */
  since: number;
}

interface Walker {
  p: Person;
  /** Home (the DJ's floor; an extra: where they come in), the way there, and their place in front of her. */
  home: THREE.Vector2;
  via: THREE.Vector2[];
  spot: THREE.Vector2;
  /** When they set off (s into the gathering), and when they leave (s after her set). */
  go: number;
  back: number;
  extra: boolean;
  /** Which way they face at home. */
  homeYaw: number;
  /** Their walking pace there (m/s), and the door they use (extras). */
  pace: number;
  side: Side | null;
  /** The whole way (home, via, spot) and its length. */
  path: THREE.Vector2[];
  L: number;
  /**
   * Pushed out of their place (someone squeezed past, bodies.ts): how far, and
   * where this put them last frame (anything else moving them since is a push).
   */
  ox: number;
  oz: number;
  lastX: number;
  lastZ: number;
}

/** How fast someone pushed aside drifts back to their place once you've passed (m/s). */
const DRIFT = 0.35;
/** They wait until you're this far from their place (m). */
const DRIFT_CLEAR = 0.9;
/** Never further from their place than this (m), and a jump bigger than JUMP in a frame isn't a push. */
const MAX_OFF = 3;
const JUMP = 0.5;

/** Walking pace (m/s): strolling over to her stage, and heading back after. */
const PACE = 0.85;
const BACK_PACE = 1.05;
/** The extras' pace in from the doors (they've further to come: the hotel's is across the deck). */
const EXTRA_PACE = 1.2;
/** How long they have to gather by default (s: the call to the end of the DJ's fade). */
export const GATHER_OVER = 63;
/** Everyone's in their place this long before the gathering's over (s). */
const SETTLE = 2;
/** Where in the gathering (0..1) the `k`th of `n` sets off: spread through it, in a shuffled order. */
export function gatherOrder(k: number, n: number): number {
  if (n <= 1) return 0;
  // A golden-ratio stride: evenly spread through the minute, neighbours on the floor far apart in it.
  return (k * 0.6180339887) % 1;
}
/** The corner from the DJ's floor round to the front of her stage. */
const CORNER = new THREE.Vector2(46.9, -29.2);

/** Places in front of her stage, best first (the middle of the front rows), clear of `free`'s obstacles. */
export function audienceSpots(free: (x: number, z: number) => boolean, avoid: THREE.Vector2[] = []): THREE.Vector2[] {
  const out: { v: THREE.Vector2; score: number }[] = [];
  // Packed in at the front (shoulder to shoulder against the stage), a little looser further back;
  // the fans at the back of the deck are backcrowd.ts's.
  const rows = [STAGE.z1 + 0.9, STAGE.z1 + 1.5, STAGE.z1 + 2.15, STAGE.z1 + 2.85];
  const gap = [0.6, 0.64, 0.7, 0.76];
  const mid = STAGE.spot.x;
  rows.forEach((z, r) => {
    for (let k = -8; k <= 8; k++) {
      const x = mid + k * gap[r] + (r % 2 ? gap[r] / 2 : 0);
      if (x < STAGE.x0 + 0.1 || x > STAGE.x1 + 0.2) continue;
      const v = new THREE.Vector2(x, z + ((k * 37 + r * 11) % 7) * 0.025);
      if (avoid.some((a) => a.distanceTo(v) < 0.56)) continue;
      if (!free(v.x, v.y)) continue;
      out.push({ v, score: r * 1.1 + Math.abs(x - mid) * 0.42 });
    }
  });
  return out.sort((a, b) => a.score - b.score).map((o) => o.v);
}

export class Audience {
  private walkers: Walker[] = [];
  private v = new THREE.Vector2();
  /** How many extras are here now (for the curious, and the report). */
  here = 0;

  constructor(
    dancers: Person[],
    extras: Person[],
    free: (x: number, z: number) => boolean,
    djYaw: number,
    /** How long they have to gather (s): from the first setting off to everyone in their place. */
    readonly over = GATHER_OVER,
  ) {
    // The fans already in front of her stage stay where they are; everyone else gets a place.
    const near = (p: Person) => p.pos.x < STAGE.x1 + 0.5 && p.pos.z < STAGE.z1 + 1.6;
    const fans = dancers.filter(near);
    const spots = audienceSpots(free, fans.map((p) => new THREE.Vector2(p.pos.x, p.pos.z)));
    let s = 0;
    dancers.forEach((p, k) => {
      const home = new THREE.Vector2(p.pos.x, p.pos.z);
      const fan = near(p);
      const spot = fan ? home.clone() : (spots[s++] ?? home.clone());
      this.walkers.push({ p, home, via: fan || home.x < CORNER.x ? [] : [CORNER], spot, go: gatherOrder(k, dancers.length), back: 3 + k * 1.8, extra: false, homeYaw: p.homeYaw ?? djYaw, pace: PACE, side: null, path: [], L: 0, ox: 0, oz: 0, lastX: NaN, lastZ: NaN });
    });
    extras.forEach((p, k) => {
      const spot = spots[s++];
      if (!spot) return;
      // Out through the door on their side of her stage, a little to one side of the others.
      const side = sideFor(spot, STAGE.spot.x);
      const path = entrancePath(side, spot, (((k * 0.6180339887) % 1) - 0.5) * 0.3);
      this.walkers.push({ p, home: path[0], via: path.slice(1, -1), spot, go: 0.15 + 0.85 * gatherOrder(k, extras.length), back: 3 + k * 1.4, extra: true, homeYaw: djYaw, pace: EXTRA_PACE, side, path: [], L: 0, ox: 0, oz: 0, lastX: NaN, lastZ: NaN });
      p.away = true;
      p.pos.set(path[0].x, 0, path[0].y);
    });
    for (const w of this.walkers) {
      w.path = [w.home, ...w.via, w.spot];
      w.L = pathLength(w.path);
      w.p.placed = true;
      // When they set off (s): their share of the gathering, early enough to be in place before it's over.
      const latest = Math.max(0, over - SETTLE - w.L / w.pace);
      w.go = Math.min(latest, w.go * latest);
    }
  }

  /**
   * One frame: where her set is (`t`), where she is (they face her), and
   * where you are (`you`: people you pushed aside wait for you to pass before
   * they drift back to their places; any friends too, `others`).
   */
  update(dt: number, t: AudienceTime, her: THREE.Vector3, you?: THREE.Vector3, others: readonly { x: number; z: number }[] = []) {
    let here = 0;
    for (const w of this.walkers) {
      const p = w.p;
      const path = w.path,
        L = w.L;
      let d: number;
      if (t.gather >= 0) d = (t.gather - w.go) * w.pace;
      else if (Number.isFinite(t.since)) d = L - (t.since - w.back) * BACK_PACE;
      else d = -1;
      const at = THREE.MathUtils.clamp(d, 0, L);
      // Extras are away until they set off, and once they're back out.
      const gone = w.extra && d <= 0;
      if (gone !== p.away) p.away = gone;
      if (gone) {
        w.ox = w.oz = 0;
        w.lastX = NaN;
        continue;
      }
      if (w.extra) here++;
      // Pushed since last frame (you squeezing past, someone they bumped): they stay pushed for now.
      let pushed = 0;
      if (Number.isFinite(w.lastX)) {
        const jx = p.pos.x - w.lastX,
          jz = p.pos.z - w.lastZ;
        const j = Math.hypot(jx, jz);
        if (j > 1e-5 && j < JUMP) {
          w.ox += jx;
          w.oz += jz;
          pushed = j;
        }
      }
      const heading = along(path, at, this.v);
      const walking = d > 0 && d < L;
      // Back to their place once you're (and everyone's) out of the way of it, at a stroll.
      let off = Math.hypot(w.ox, w.oz);
      if (off > MAX_OFF) {
        w.ox *= MAX_OFF / off;
        w.oz *= MAX_OFF / off;
        off = MAX_OFF;
      }
      let drift = 0;
      if (off > 1e-4 && pushed === 0) {
        const clear = (q: { x: number; z: number }) => Math.hypot(q.x - this.v.x, q.z - this.v.y) > DRIFT_CLEAR;
        if ((!you || clear(you)) && others.every(clear)) {
          drift = Math.min(off, DRIFT * dt);
          w.ox -= (w.ox / off) * drift;
          w.oz -= (w.oz / off) * drift;
        }
      }
      p.pos.x = this.v.x + w.ox;
      p.pos.z = this.v.y + w.oz;
      p.pos.y = 0;
      w.lastX = p.pos.x;
      w.lastZ = p.pos.z;
      let want: number;
      if (walking) {
        const pace = t.gather >= 0 ? w.pace : BACK_PACE;
        want = t.gather >= 0 ? heading : heading + Math.PI;
        p.moving = pace;
        p.walkPhase += pace * dt * 5.2;
      } else {
        // Stepping aside (bodies.ts walks them) or strolling back to their place: a walk; else still.
        p.moving = drift > 0 && off > 0.08 ? Math.max(p.moving, DRIFT) : pushed > 0 ? p.moving : Math.max(0, p.moving - dt * 4);
        want = at >= L - 1e-6 ? Math.atan2(her.x - p.pos.x, her.z - p.pos.z) : w.homeYaw;
        if (drift > 0 && off > 0.08) {
          p.walkPhase += DRIFT * dt * 5.2;
          // Walking back, not backing up: face the way (then her again).
          if (off > 0.2) want = Math.atan2(-w.ox, -w.oz);
        }
      }
      let dy = want - p.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.yaw += dy * Math.min(1, dt * (walking ? 6 : 1.5));
      p.homeYaw = p.yaw;
    }
    this.here = here;
  }

  /** Everyone in her audience (the dancers and the extras). */
  get people(): Person[] {
    return this.walkers.map((w) => w.p);
  }

  /** Everyone (dancers and extras) and where they're headed (tests and debugging). */
  get members() {
    return this.walkers.map((w) => ({ extra: w.extra, side: w.side, go: +w.go.toFixed(2), arrive: +(w.go + w.L / w.pace).toFixed(2), home: w.home.toArray(), spot: w.spot.toArray(), away: w.p.away, at: [+w.p.pos.x.toFixed(2), +w.p.pos.z.toFixed(2)] }));
  }

  /** Each extra's whole way in (inside the building, through the door, to their place): tests. */
  get routes(): { side: Side; path: THREE.Vector2[]; go: number; back: number; pace: number; backPace: number }[] {
    return this.walkers.filter((w) => w.extra && w.side).map((w) => ({ side: w.side as Side, path: w.path, go: w.go, back: w.back, pace: w.pace, backPace: BACK_PACE }));
  }

  /** Where the extras out and about are (for the doors: party/doorway.ts). Reuses its array. */
  private near: { x: number; z: number }[] = [];
  extrasAt(): readonly { x: number; z: number }[] {
    this.near.length = 0;
    for (const w of this.walkers) if (w.extra && !w.p.away) this.near.push(w.p.pos);
    return this.near;
  }
}
