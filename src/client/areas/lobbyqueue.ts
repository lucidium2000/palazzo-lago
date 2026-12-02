/**
 * The check-in line makes room for people (pure numbers, no three.js, so tests
 * can check them). The guests in line run on the room clock (lobbyplan.ts),
 * but a player standing in the line is a person in it: the guests behind
 * them keep a step back (PERSONAL), stop instead of walking into them, and
 * shuffle up only as the player moves up; a player who cuts in or steps in
 * gets room made behind them; a guest walking somewhere else steps round a
 * player in the way. Only what you see changes (the schedule doesn't), so
 * everyone in the room still sees the same people in line, each making room
 * for the players they see.
 *
 * Positions along the line are `s`, metres along the queue path from its
 * head (0) back; before the head is negative, past the end beyond its length.
 */

import type { Path } from './entranceplan';

/** How far behind a player in line the next guest stands (m). */
export const PERSONAL = 0.8;
/** The closest two guests squeeze up when they're held back (m). */
export const SQUEEZE = 0.65;
/** Within this of the queue path (m, sideways): in the line (the lanes are about 1.1 m wide). */
export const IN_LANE = 0.55;
/** How far a player may stand before the head (m, at the lane's mouth) and still be at the front of the line. */
export const FRONT = 0.7;
/** A guest walking past keeps this far from a player (m). */
export const CLEAR = 0.6;

export interface Along {
  /** Metres along the path (negative before its start, past its length beyond its end). */
  s: number;
  /** Sideways distance from it (m). */
  off: number;
}

/** Where a point is along a path: the nearest point on it, carried on straight past either end. */
export function alongPath(p: Path, x: number, z: number): Along {
  let best: Along = { s: 0, off: Infinity };
  const n = p.xs.length;
  if (n < 2) return { s: 0, off: Math.hypot(x - p.xs[0], z - p.zs[0]) };
  for (let i = 0; i < n - 1; i++) {
    const ax = p.xs[i],
      az = p.zs[i],
      dx = p.xs[i + 1] - ax,
      dz = p.zs[i + 1] - az;
    const len = Math.hypot(dx, dz) || 1;
    let k = ((x - ax) * dx + (z - az) * dz) / (len * len);
    if (i > 0) k = Math.max(0, k);
    if (i < n - 2) k = Math.min(1, k);
    const px = ax + dx * k,
      pz = az + dz * k;
    const off = Math.hypot(x - px, z - pz);
    if (off < best.off - 1e-9) best = { s: p.s[i] + k * len, off };
  }
  return best;
}

/** The point `s` metres along a path, carried on straight past either end (and which way it heads there). */
export function pointAlong(p: Path, s: number): { x: number; z: number; yaw: number } {
  const n = p.xs.length;
  if (n < 2) return { x: p.xs[0], z: p.zs[0], yaw: 0 };
  let i = 0;
  while (i < n - 2 && p.s[i + 1] < s) i++;
  const ax = p.xs[i],
    az = p.zs[i],
    dx = p.xs[i + 1] - ax,
    dz = p.zs[i + 1] - az;
  const len = Math.hypot(dx, dz) || 1;
  const k = (s - p.s[i]) / len;
  return { x: ax + dx * k, z: az + dz * k, yaw: Math.atan2(dx, dz) };
}

/** The players standing in the line (within IN_LANE of it, from FRONT before its head on), by where along it, front first. */
export function playersInLine(p: Path, players: readonly { x: number; z: number }[]): number[] {
  const out: number[] = [];
  for (const q of players) {
    const a = alongPath(p, q.x, q.z);
    if (a.off < IN_LANE && a.s > -FRONT && a.s < p.length + 1.5) out.push(a.s);
  }
  return out.sort((a, b) => a - b);
}

export interface InLine {
  /** Where the schedule has them along the line (m). */
  want: number;
  /** Where they were shown last frame (NaN: just stepped into the line). */
  prev: number;
}

/**
 * Where the guests in line stand, given the players in it. `guests` are in
 * schedule order (the front first: ascending `want`); `players` are where
 * the players stand along the line. A guest who was behind a player last
 * frame (or is due behind one now, just arriving) stays behind them, at
 * least PERSONAL back, and no guest closer than SQUEEZE to the one ahead
 * (the schedule keeps them further apart: this only bites when they're held). A guest ahead of a player is left alone
 * (the player's behind them). So: they hold while you hold, shuffle up as
 * you move up, and step back to make room when you step in.
 */
export function queueYield(guests: readonly InLine[], players: readonly number[]): number[] {
  const out: number[] = [];
  let floor = -Infinity;
  for (const g of guests) {
    let s = g.want;
    // Each player they're behind: a step back from them.
    for (const p of players) {
      const was = Number.isFinite(g.prev) ? g.prev : g.want;
      if (was > p) s = Math.max(s, p + PERSONAL);
    }
    // And not into the guest ahead (once pushed back, they squeeze up a little at most).
    s = Math.max(s, floor);
    out.push(s);
    floor = s + SQUEEZE;
  }
  return out;
}

/** Is a player at the front of the line (from FRONT before its head to just behind it)? */
export function playerAtFront(players: readonly number[]): boolean {
  return players.some((s) => s > -FRONT && s < 0.45);
}

/**
 * A guest walking past (to the desk, to the lifts, in from the doors) at
 * (x, z) heading `yaw`: stepped round any player closer than CLEAR, out to
 * CLEAR from them (to the side they're already on, else to their right).
 * Returns the point, and whether anyone was in the way.
 */
export function stepRound(x: number, z: number, yaw: number, players: readonly { x: number; z: number }[]): { x: number; z: number; moved: boolean } {
  let moved = false;
  for (const p of players) {
    let dx = x - p.x,
      dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d >= CLEAR) continue;
    if (d < 1e-3) {
      // Right on them: to the walker's right.
      dx = -Math.cos(yaw);
      dz = Math.sin(yaw);
    } else {
      dx /= d;
      dz /= d;
    }
    x = p.x + dx * CLEAR;
    z = p.z + dz * CLEAR;
    moved = true;
  }
  return { x, z, moved };
}

/** A shown position chasing the schedule's, never faster than `speed` (m/s): no one jumps when they're let go. */
export function chase(fromX: number, fromZ: number, toX: number, toZ: number, speed: number, dt: number): [number, number] {
  const dx = toX - fromX,
    dz = toZ - fromZ;
  const d = Math.hypot(dx, dz);
  const step = speed * dt;
  if (d <= step || d < 1e-6) return [toX, toZ];
  return [fromX + (dx / d) * step, fromZ + (dz / d) * step];
}

/**
 * Personal space: (x, z) pushed out to `r` from every player closer than that
 * (straight out from them; right on top of one, toward (fromX, fromZ), else
 * east). Never in front of the desk's counter (z below `zMin`): there it slides
 * along it instead. Whatever a lobby guest is doing, this is where they end up
 * each frame, so nobody ever stands in or walks through a player.
 */
export function keepClear(x: number, z: number, players: readonly { x: number; z: number }[], r = CLEAR, zMin = -Infinity, fromX = x + 1, fromZ = z): { x: number; z: number; moved: boolean } {
  let moved = false;
  // (Twice round: pushed off one player onto another, off them too.)
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const p of players) {
      let dx = x - p.x,
        dz = z - p.z;
      const d = Math.hypot(dx, dz);
      if (d >= r - 1e-9) continue;
      if (d < 1e-4) {
        dx = fromX - p.x;
        dz = fromZ - p.z;
        const f = Math.hypot(dx, dz);
        if (f < 1e-4) {
          dx = 1;
          dz = 0;
        } else {
          dx /= f;
          dz /= f;
        }
      } else {
        dx /= d;
        dz /= d;
      }
      x = p.x + dx * r;
      z = p.z + dz * r;
      if (z < zMin) {
        // Against the counter: along it, to the side they're on.
        z = zMin;
        const h = Math.sqrt(Math.max(0, r * r - (zMin - p.z) ** 2));
        x = p.x + (dx >= 0 ? h : -h) * 1.0001;
      }
      moved = any = true;
    }
    if (!any) break;
  }
  return { x, z, moved };
}

/**
 * One step (up to `step` m) from (x0, z0) toward (x1, z1) without walking
 * through a player: within CLEAR of one, the step goes round them instead (along
 * the circle CLEAR out, the way toward the target; to the right head-on). A
 * target that's itself that close to them (their spot at the desk, the head of
 * the line they're standing at) is moved out to CLEAR from them: the walker
 * stops a step short of them, never on them.
 */
export function walkRound(x0: number, z0: number, x1: number, z1: number, players: readonly { x: number; z: number }[], step: number, zMin = -Infinity): { x: number; z: number; moved: boolean } {
  const t = keepClear(x1, z1, players, CLEAR, zMin, x0, z0);
  x1 = t.x;
  z1 = t.z;
  let out: { x: number; z: number; moved: boolean } | null = null;
  if (Math.hypot(x1 - x0, z1 - z0) <= step) out = { x: x1, z: z1, moved: t.moved };
  const [nx, nz] = chase(x0, z0, x1, z1, step, 1);
  if (!out)
    for (const p of players) {
      if (Math.hypot(nx - p.x, nz - p.z) >= CLEAR) continue;
      let rx = x0 - p.x,
        rz = z0 - p.z;
      const r = Math.hypot(rx, rz);
      if (r < 1e-6) {
        rx = 1;
        rz = 0;
      } else {
        rx /= r;
        rz /= r;
      }
      // Round the side the target is on (head-on: to the walker's right).
      let tx = -rz,
        tz = rx;
      const side = tx * (x1 - p.x) + tz * (z1 - p.z);
      if (side < -1e-6) {
        tx = -tx;
        tz = -tz;
      }
      const a = step / CLEAR;
      out = {
        x: p.x + (rx * Math.cos(a) + tx * Math.sin(a)) * CLEAR,
        z: p.z + (rz * Math.cos(a) + tz * Math.sin(a)) * CLEAR,
        moved: true,
      };
      break;
    }
  out ??= { x: nx, z: nz, moved: t.moved };
  // (Whatever else: never ending up inside anyone's personal space.)
  const c = keepClear(out.x, out.z, players, CLEAR, zMin, x0, z0);
  return { x: c.x, z: c.z, moved: out.moved || c.moved };
}

/** How long a guest may be kept waiting for a player's turn at the desk while the player's off somewhere else (s). */
export const TURN_WANDER_SECS = 45;
/** The longest a player's turn holds the line up, even standing at the desk (s). */
export const TURN_MAX_SECS = 90;
/** A player further than this from the desk and out of the line has wandered off (m). */
export const TURN_AWAY = 6;
/** A player who's been up to the desk and is this far from it again has left it (m). */
export const TURN_LEFT = 2;

/**
 * A player's turn at the desk (the next guest waits in line for them): is it
 * still going? `inLine`: the player's in the check-in line; `deskDist`: how far
 * they are from the nearest of the line's stations; `atDesk`: standing at its
 * counter; `reached`: they've been up to it since their turn began; `secs`:
 * since it began. Over once they've been to the desk and walked away, or
 * wandered off (out of the line and more than TURN_AWAY from it, or away from
 * the desk TURN_WANDER_SECS), or at the very most after TURN_MAX_SECS.
 */
export function turnGoing(o: { inLine: boolean; deskDist: number; atDesk: boolean; reached: boolean; secs: number }): boolean {
  if (o.secs > TURN_MAX_SECS) return false;
  if (o.atDesk) return true;
  if (o.reached && o.deskDist > TURN_LEFT) return false;
  if (!o.inLine && o.deskDist > TURN_AWAY) return false;
  return o.secs <= TURN_WANDER_SECS;
}
