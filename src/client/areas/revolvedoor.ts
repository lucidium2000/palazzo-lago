/**
 * The revolving door in the Lobby's facade (pure, no three.js): four glass
 * wings turning round a post inside a glass drum, open to the lobby on one
 * side and to the street on the other.
 *
 * You go in by walking into a compartment. Inside, you're kept in it: you
 * can walk round its arc, but not through a wing or the drum's glass, and
 * while anyone's in it or about to step in the door turns at a slow walking
 * pace, so the wing behind you carries you round (gently, the same speed all
 * the way: no shove) until your compartment opens onto the other side and
 * you walk out. Nobody near: it idles round slowly.
 *
 * Angles are round the post, `a = atan2(-(z - cz), x - cx)`: 0 is east, π/2
 * the lobby (north, −z), −π/2 the street. The wings stand at phi + k·π/2, the
 * way the drawn wings do with the door turned to `phi` (rotation.y). The
 * glass drum covers all but ±OPEN either side of the two openings.
 *
 * Every player's machine turns its own door the same way: guests walking
 * through (lobbyplan.ts: on the room clock) have the door keep a compartment
 * centred on them, and with nobody in it, it settles onto the room clock's
 * idle spin. While a player is in it, their machine says where it is
 * (entrance.ts sends `rev`), and the others follow.
 */

import { FACADE_Z, REVOLVING } from './entranceplan';

/** A quarter turn: the angle between two wings, one compartment. */
export const Q = Math.PI / 2;

export const DOOR = {
  R: REVOLVING.r,
  /** Half the angle of each opening (the drum's glass covers the rest). */
  open: 0.18 * Math.PI,
  /** Turning speeds (rad/s): idle, and with someone in it or stepping in (≈ 0.4 m/s at the middle of a compartment). */
  idle: 0.12,
  busy: 0.45,
  /** Fastest it ever turns (catching up with a guest walking through). */
  max: 0.85,
  /** How close you may get to the post (its radius plus yours, and a little). */
  rhoMin: 0.45,
  /** Half a wing's thickness (with its gilt edge). */
  wing: 0.04,
  /** Within this far of the drum, someone's about to step in: the door turns at walking pace. */
  near: 0.9,
};

export const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Wrapped to (−Q/2, Q/2]: how far off the middle of the nearest compartment. */
export const wrapQ = (a: number) => {
  const x = (((a + Q / 2) % Q) + Q) % Q;
  return x - Q / 2;
};

export interface Moved {
  x: number;
  z: number;
  /** The door has the final say (inside it); otherwise the world still checks walls and floor. */
  done: boolean;
}

export class RevolvingDoor {
  /** Turned this far (rad), as drawn (rotation.y). */
  phi = 0;
  /** Turning now (rad/s). */
  omega = DOOR.idle;

  constructor(
    readonly cx = REVOLVING.x,
    readonly cz = FACADE_Z,
    readonly R = DOOR.R,
  ) {}

  polar(x: number, z: number): { rho: number; a: number } {
    const dx = x - this.cx,
      dz = z - this.cz;
    return { rho: Math.hypot(dx, dz), a: Math.atan2(-dz, dx) };
  }

  point(rho: number, a: number): [number, number] {
    return [this.cx + rho * Math.cos(a), this.cz - rho * Math.sin(a)];
  }

  /** Inside the drum? */
  inside(x: number, z: number): boolean {
    return this.polar(x, z).rho < this.R;
  }

  /** The compartment (0..3) angle a is in, with the door turned to phi. */
  cell(a: number, phi = this.phi): number {
    const r = (((a - phi) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return Math.min(3, Math.floor(r / Q));
  }

  /** Is angle a in one of the openings (`margin` short of its edges)? Otherwise it's the drum's glass. */
  openAt(a: number, margin = 0): boolean {
    return Math.abs(wrapPi(a - Math.PI / 2)) < DOOR.open - margin || Math.abs(wrapPi(a + Math.PI / 2)) < DOOR.open - margin;
  }

  /** (rho, a) kept inside compartment k for a body of radius r: off the wings, the post and the glass. */
  clampIn(rho: number, a: number, k: number, r: number): [number, number] {
    rho = Math.max(rho, DOOR.rhoMin);
    const m = Math.asin(Math.min(1, (r + DOOR.wing) / rho));
    const mid = this.phi + k * Q + Q / 2;
    const half = Math.max(0, Q / 2 - m);
    const rel = Math.max(-half, Math.min(half, wrapPi(a - mid)));
    a = mid + rel;
    if (!this.openAt(a, Math.asin(Math.min(1, r / this.R))) && rho > this.R - r) rho = this.R - r;
    return [rho, a];
  }

  /**
   * A step from (x0, z0) to (x1, z1) by a body of radius r (World.move asks):
   * null when the door has nothing to do with it.
   */
  move(x0: number, z0: number, x1: number, z1: number, r: number): Moved | null {
    const p0 = this.polar(x0, z0),
      p1 = this.polar(x1, z1);
    const in0 = p0.rho < this.R,
      in1 = p1.rho < this.R;
    const gap = Math.asin(Math.min(1, r / this.R));
    if (in0) {
      // Kept in the compartment you're in (as it stands now).
      const k = this.cell(p0.a);
      const [, a] = this.clampIn(p1.rho, p1.a, k, r);
      if (p1.rho >= this.R && this.openAt(a, gap)) {
        // Out through the opening (the world checks the floor beyond).
        const [x, z] = this.point(p1.rho, a);
        return { x, z, done: false };
      }
      const [rho, a2] = this.clampIn(Math.min(p1.rho, this.R - 0.01), p1.a, k, r);
      const [x, z] = this.point(rho, a2);
      return { x, z, done: true };
    }
    if (in1) {
      if (this.openAt(p1.a, gap)) {
        // In through an opening: into whichever compartment is there (beside its wing if one's in the way).
        const [rho, a] = this.clampIn(p1.rho, p1.a, this.cell(p1.a), r);
        const [x, z] = this.point(rho, a);
        return { x, z, done: true };
      }
      // Into the glass from outside: held off it.
      const [x, z] = this.point(this.R + r, p1.a);
      return { x, z, done: false };
    }
    if (p1.rho >= this.R + r) return null;
    if (!this.openAt(p1.a)) {
      // Against the glass from outside: held off it.
      const [x, z] = this.point(this.R + r, p1.a);
      return { x, z, done: false };
    }
    // In front of an opening: kept off the glass's edges (where the drum's arcs end).
    let [x, z] = [x1, z1];
    let moved = false;
    for (const c of [Math.PI / 2, -Math.PI / 2])
      for (const s of [-1, 1]) {
        const [ex, ez] = this.point(this.R, c + s * DOOR.open);
        const d = Math.hypot(x - ex, z - ez);
        if (d < r && d > 1e-6) {
          x = ex + ((x - ex) / d) * r;
          z = ez + ((z - ez) / d) * r;
          moved = true;
        }
      }
    return moved ? { x, z, done: false } : null;
  }

  /**
   * Someone standing in the door (feet at x, z) as it turns: still in the
   * compartment they were in before the turn (`phiBefore`), pushed round by
   * its wing if it reached them. Null when they're not in the drum.
   */
  carry(x: number, z: number, r: number, phiBefore: number): [number, number] | null {
    const p = this.polar(x, z);
    if (p.rho >= this.R) return null;
    const k = this.cell(p.a, phiBefore);
    const [rho, a] = this.clampIn(p.rho, p.a, k, r);
    return this.point(rho, a);
  }

  /**
   * Turns the door for dt seconds. `walkers`: everyone on foot nearby (you,
   * friends, guests). `want`: a guest walking through (their angle round the
   * post and its rate), or null; `t`: the room clock (the idle spin's phase).
   * `hold`: a friend in it says where it is (their machine leads).
   */
  step(dt: number, walkers: readonly { x: number; z: number }[], want: { a: number; rate: number } | null, t: number, hold: { phi: number; omega: number } | null = null) {
    let anyNear = false,
      anyIn = false;
    for (const w of walkers) {
      const p = this.polar(w.x, w.z);
      if (p.rho < this.R + DOOR.near) anyNear = true;
      if (p.rho < this.R) anyIn = true;
    }
    let target: number;
    if (hold) {
      // A friend's in it: follow their door (catch up gently, never a jump).
      target = THREE_clamp(hold.omega + 1.2 * wrapPi(hold.phi - this.phi), 0, DOOR.max);
    } else if (anyIn || (anyNear && !want)) {
      target = DOOR.busy;
    } else if (want) {
      // A guest walking through: a compartment centred on them.
      target = THREE_clamp(want.rate + 1.4 * wrapQ(want.a - (this.phi + Q / 2)), 0, DOOR.max);
    } else {
      // Nobody about: the idle spin, in step with the room clock (so every machine's door agrees).
      target = THREE_clamp(DOOR.idle + 0.6 * wrapQ(idlePhase(t) - this.phi), 0, DOOR.max);
    }
    this.omega += (target - this.omega) * Math.min(1, dt * 1.5);
    this.phi = (this.phi + this.omega * dt) % (Math.PI * 2);
  }
}

/** Where the idle door stands at room-clock time t (mod a compartment). */
export const idlePhase = (t: number) => (t * DOOR.idle) % Q;

const THREE_clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
