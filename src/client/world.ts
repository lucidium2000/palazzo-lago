import * as THREE from 'three';

/**
 * The walkable world: where feet can go, what blocks them, and what each floor
 * is made of (for footsteps). Everything is 2D on the XZ plane.
 */

export type Surface = 'marble' | 'carpet' | 'stone';

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

interface Circle {
  x: number;
  z: number;
  r: number;
  /** What it is (for the debug overlay and counts). */
  kind: string;
  /** Waist-high (see WAIST_HIGH): you can walk right up to it. */
  low?: boolean;
  /** Something you play or are served at (STATION_KINDS). */
  station?: boolean;
}

/**
 * Obstacles no higher than your waist: tables, bar counters, shop counters,
 * the DJ's console. Your head is above them, so walking up to one you stop
 * with your body against its edge (move's `lowR`, a few centimetres from
 * your eyes), not a body's width away; walls, columns, cabinets and
 * everything taller keep the full radius so the camera stays out of them.
 */
export const WAIST_HIGH: ReadonlySet<string> = new Set(['table', 'cocktail table', 'bar', 'counter', 'shoe counter', 'credenza', 'podium', 'dj booth']);

/**
 * Things you stand right up against to play or be served (station.ts): every
 * waist-high one, plus the slot machines, the arcade's cabinets and tables, the
 * piano and the bowling approach. Leaning in over (or into) one of these never
 * pushes your body back, and stopping at one engages you there.
 */
export const STATION_KINDS: ReadonlySet<string> = new Set([...WAIST_HIGH, 'slot machine', 'arcade cabinet', 'arcade hoops', 'arcade hockey', 'arcade claw', 'piano', 'lane', 'ball return', 'console']);

/** The obstacle nearest a body (station.ts): how far its edge is and which way is out. */
export interface StationContact {
  /** Stable per obstacle ("table#3"): the station you're at. */
  key: string;
  kind: string;
  /** Distance from the point to the obstacle's edge, less the radius you keep from it (0: right up against it; < 0: leaning in). */
  gap: number;
  /** Unit vector from the obstacle's nearest point out toward you. */
  nx: number;
  nz: number;
}

export interface Box {
  x: number;
  z: number;
  hw: number;
  hd: number;
  yaw: number;
  kind: string;
  /** Waist-high (see WAIST_HIGH): you can walk right up to it. */
  low?: boolean;
  /** Furniture you can climb onto (a bed, a lounger), or a ledge you can step off: solid for walking guests, passable for you. */
  soft?: boolean;
  /** Something you play or are served at (STATION_KINDS). */
  station?: boolean;
}

/**
 * Something you sit on (a slot stool, a table stool, a bar stool): it doesn't
 * block you; walk over it and you sit down. `y` is the seat top's height,
 * `yaw` (person convention, atan2(dx, dz)) the way you face sitting on it, if it has one.
 */
export interface Seat {
  x: number;
  z: number;
  r: number;
  y: number;
  yaw: number | null;
  kind: string;
}

/**
 * A moving part that takes over walking in and around it (the Lobby's
 * revolving door: revolvedoor.ts). Given a step (x0, z0) → (x1, z1) for a
 * body of radius r, it returns null (nothing to do with it), or where the
 * step ends: `done` when it has the final say (inside it), otherwise the
 * world goes on to check that point against its walls and floor.
 */
export type Mover = (x0: number, z0: number, x1: number, z1: number, r: number) => { x: number; z: number; done: boolean } | null;

export class World {
  private movers: Mover[] = [];
  /** Areas you can stand in (their union). */
  private walk: Rect[] = [];
  private circles: Circle[] = [];
  private boxes: Box[] = [];
  private seatList: Seat[] = [];
  private surfaces: { rect: Rect; surface: Surface }[] = [];
  private grounds: { rect: Rect; height: (x: number, z: number) => number }[] = [];
  private waters: { rect: Rect; y: number }[] = [];

  addWalkable(x0: number, x1: number, z0: number, z1: number) {
    this.walk.push({ x0, x1, z0, z1 });
  }

  /** A moving part you walk through (see Mover). */
  addMover(m: Mover) {
    this.movers.push(m);
  }

  addCircle(x: number, z: number, r: number, kind = 'misc') {
    this.circles.push({ x, z, r, kind, low: WAIST_HIGH.has(kind), station: STATION_KINDS.has(kind) });
  }

  /** An obstacle box centred at (x, z), half-sizes along its own axes, rotated by yaw. */
  addBox(x: number, z: number, w: number, d: number, yaw = 0, kind = 'misc'): Box {
    const b: Box = { x, z, hw: w / 2, hd: d / 2, yaw, kind, low: WAIST_HIGH.has(kind), station: STATION_KINDS.has(kind) };
    this.boxes.push(b);
    // (Returned so a moving thing, a parked car, can move its box.)
    return b;
  }

  /**
   * Furniture you get onto by walking over it, like a stool (a bed, a lounger,
   * a cabana's daybed): guests walk round it, you walk onto it. Give it seats
   * (addSeat) where you'd sit.
   */
  addFurniture(x: number, z: number, w: number, d: number, yaw = 0, kind = 'misc') {
    this.boxes.push({ x, z, hw: w / 2, hd: d / 2, yaw, kind, soft: true });
  }

  /**
   * A drop you can walk or jump off (a stage's open edge): solid for walking
   * guests (they never wander off it, or onto it), passable for you. Your own
   * climbing is the player's step-up rule: a ledge higher than a stair blocks
   * you from below unless you're in the air above it (player.ts).
   */
  addLedge(x: number, z: number, w: number, d: number, yaw = 0, kind = 'ledge') {
    this.boxes.push({ x, z, hw: w / 2, hd: d / 2, yaw, kind, soft: true });
  }

  /** Adds a box in an object's local frame (e.g. a table group). */
  addLocalBox(obj: THREE.Object3D, cx: number, cz: number, w: number, d: number, kind = 'misc') {
    obj.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(cx, 0, cz).applyMatrix4(obj.matrixWorld);
    this.addBox(p.x, p.z, w, d, worldYaw(obj), kind);
  }

  /** Adds a circle in an object's local frame. */
  addLocalCircle(obj: THREE.Object3D, cx: number, cz: number, r: number, kind = 'misc') {
    obj.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(cx, 0, cz).applyMatrix4(obj.matrixWorld);
    this.addCircle(p.x, p.z, r, kind);
  }

  /**
   * A seat (stool): passable for you, an obstacle for walking guests (see
   * `isFree`'s `seats`). Stand over it (within `r`) and you sit on it.
   */
  addSeat(x: number, z: number, r: number, y: number, yaw: number | null = null, kind = 'stool'): Seat {
    const s: Seat = { x, z, r, y, yaw, kind };
    this.seatList.push(s);
    // (Returned so a seat that moves, a car's back seat, can follow it; r < 0 switches it off.)
    return s;
  }

  /** A seat in an object's local frame; `yaw` is local too (0 faces the object's +Z). */
  addLocalSeat(obj: THREE.Object3D, cx: number, cz: number, r: number, y: number, yaw: number | null = null, kind = 'stool') {
    obj.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(cx, 0, cz).applyMatrix4(obj.matrixWorld);
    this.addSeat(p.x, p.z, r, y, yaw === null ? null : yaw + worldYaw(obj), kind);
  }

  /** Every seat (stool) in the world. */
  get seats(): readonly Seat[] {
    return this.seatList;
  }

  /**
   * The seat under a body at (x, z): the nearest one whose sitting area holds
   * the point (`grow` widens every seat's area, so you stay seated while
   * shifting about on it). Null when you're not over one.
   */
  seatAt(x: number, z: number, grow = 0): Seat | null {
    let best: Seat | null = null,
      bestD = Infinity;
    for (const s of this.seatList) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d <= s.r + grow && d < bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  /** Every obstacle, for debugging (colliderdebug.ts) and tests. */
  colliders() {
    return {
      circles: this.circles as readonly Readonly<Circle>[],
      boxes: this.boxes as readonly Readonly<Box>[],
      seats: this.seatList as readonly Readonly<Seat>[],
      walk: this.walk as readonly Readonly<Rect>[],
    };
  }

  /** How many obstacles (and seats) of each kind. */
  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const o of [...this.circles, ...this.boxes]) out[o.kind] = (out[o.kind] ?? 0) + 1;
    for (const s of this.seatList) out[`seat:${s.kind}`] = (out[`seat:${s.kind}`] ?? 0) + 1;
    return out;
  }

  /**
   * A region whose floor isn't at y = 0 (a pool basin, steps): `height(x, z)`
   * gives the floor height inside the rect. Later regions win.
   */
  addGround(x0: number, x1: number, z0: number, z1: number, height: (x: number, z: number) => number) {
    this.grounds.push({ rect: { x0, x1, z0, z1 }, height });
  }

  /** Water with its surface at `y` over a rect (swimmable). */
  addWater(x0: number, x1: number, z0: number, z1: number, y: number) {
    this.waters.push({ rect: { x0, x1, z0, z1 }, y });
  }

  /** Floor height under (x, z). */
  groundAt(x: number, z: number): number {
    for (let i = this.grounds.length - 1; i >= 0; i--) {
      const { rect, height } = this.grounds[i];
      if (x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1) return height(x, z);
    }
    return 0;
  }

  /** Water surface height over (x, z), or null when dry. */
  waterAt(x: number, z: number): number | null {
    for (const w of this.waters) if (x >= w.rect.x0 && x <= w.rect.x1 && z >= w.rect.z0 && z <= w.rect.z1) return w.y;
    return null;
  }

  addSurface(surface: Surface, x0: number, x1: number, z0: number, z1: number) {
    this.surfaces.push({ rect: { x0, x1, z0, z1 }, surface });
  }

  surfaceAt(x: number, z: number): Surface {
    for (let i = this.surfaces.length - 1; i >= 0; i--) {
      const { rect, surface } = this.surfaces[i];
      if (x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1) return surface;
    }
    return 'marble';
  }

  private inWalkable(x: number, z: number, r: number) {
    // The point must be inside some walkable rect, with the radius kept inside the union:
    // check the four extreme points of the circle. (No arrays: this runs for every walking guest, every frame.)
    return this.onWalk(x, z) && this.onWalk(x + r, z) && this.onWalk(x - r, z) && this.onWalk(x, z + r) && this.onWalk(x, z - r);
  }

  private onWalk(px: number, pz: number): boolean {
    for (const w of this.walk) if (px >= w.x0 && px <= w.x1 && pz >= w.z0 && pz <= w.z1) return true;
    return false;
  }

  /** Each box's yaw as its cos and sin were last worked out for (a parked car's box moves: entrance.ts). */
  private boxYaw: number[] = [];
  private boxCos: number[] = [];
  private boxSin: number[] = [];

  /** Pushes a circle of radius r (lowR against waist-high obstacles) out of obstacles. Returns the corrected point. */
  private pushOut(x: number, z: number, r0: number, seats = false, lowR = r0, onlyStations = false): [number, number] {
    // (Every guest walking, every frame: the same pushes in the same order as ever, minus the work on
    // obstacles too far off to touch the body and the passes after one that moved nothing.)
    const boxes = this.boxes;
    for (let i = this.boxYaw.length; i < boxes.length; i++) this.boxYaw.push(NaN), this.boxCos.push(1), this.boxSin.push(0);
    for (let iter = 0; iter < 3; iter++) {
      const x0 = x,
        z0 = z;
      for (const c of this.circles) {
        if (onlyStations && !c.station) continue;
        const min = c.r + (c.low ? lowR : r0);
        const dx = x - c.x,
          dz = z - c.z;
        if (dx >= min || -dx >= min || dz >= min || -dz >= min) continue;
        const d = Math.hypot(dx, dz);
        if (d >= min) continue;
        // Dead centre: leave in any direction.
        if (d <= 1e-6) {
          x = c.x + min;
          z = c.z;
        }
        else {
          x = c.x + (dx / d) * min;
          z = c.z + (dz / d) * min;
        }
      }
      if (seats)
        for (const c of this.seatList) {
          const min = SEAT_SOLID + r0;
          const dx = x - c.x,
            dz = z - c.z;
          if (dx >= min || -dx >= min || dz >= min || -dz >= min) continue;
          const d = Math.hypot(dx, dz);
          if (d >= min) continue;
          if (d <= 1e-6) {
            x = c.x + min;
            z = c.z;
          }
          else {
            x = c.x + (dx / d) * min;
            z = c.z + (dz / d) * min;
          }
        }
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (b.soft && !seats) continue;
        if (onlyStations && !b.station) continue;
        const r = b.low ? lowR : r0;
        // World -> box local (box yaw rotates local +X to (cos, -sin)).
        const dx = x - b.x,
          dz = z - b.z;
        // Further from its middle than its corners reach, plus the body: nowhere near it.
        const reach = Math.abs(b.hw) + Math.abs(b.hd) + r;
        if (dx >= reach || -dx >= reach || dz >= reach || -dz >= reach) continue;
        if (this.boxYaw[i] !== b.yaw) {
          this.boxYaw[i] = b.yaw;
          this.boxCos[i] = Math.cos(b.yaw);
          this.boxSin[i] = Math.sin(b.yaw);
        }
        const cos = this.boxCos[i],
          sin = this.boxSin[i];
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        const cx = THREE.MathUtils.clamp(lx, -b.hw, b.hw);
        const cz = THREE.MathUtils.clamp(lz, -b.hd, b.hd);
        let ex = lx - cx,
          ez = lz - cz;
        let d = Math.hypot(ex, ez);
        if (d >= r) continue;
        let nlx: number, nlz: number;
        if (d < 1e-6) {
          // Centre inside the box: leave by the nearest face.
          const px = b.hw - Math.abs(lx),
            pz = b.hd - Math.abs(lz);
          if (px < pz) {
            nlx = Math.sign(lx || 1) * (b.hw + r);
            nlz = lz;
          } else {
            nlx = lx;
            nlz = Math.sign(lz || 1) * (b.hd + r);
          }
        } else {
          ex /= d;
          ez /= d;
          d = r;
          nlx = cx + ex * d;
          nlz = cz + ez * d;
        }
        x = b.x + nlx * cos + nlz * sin;
        z = b.z - nlx * sin + nlz * cos;
      }
      // A pass that moved nothing: the next would do the same.
      if (x === x0 && z === z0) break;
    }
    return [x, z];
  }

  /**
   * Moves from (x, z) by (dx, dz) for a body of radius r, sliding along walls
   * and around obstacles. `lowR`: the radius against waist-high ones (WAIST_HIGH;
   * your head, measured from your eyes, goes over them).
   */
  move(x: number, z: number, dx: number, dz: number, r = 0.25, seats = false, lowR = r): [number, number] {
    for (const mv of this.movers) {
      const c = mv(x, z, x + dx, z + dz, r);
      if (!c) continue;
      if (c.done) return [c.x, c.z];
      dx = c.x - x;
      dz = c.z - z;
    }
    let [nx, nz] = this.pushOut(x + dx, z + dz, r, seats, lowR);
    if (this.inWalkable(nx, nz, r)) return [nx, nz];
    // Slide along one axis.
    [nx, nz] = this.pushOut(x + dx, z, r, seats, lowR);
    if (this.inWalkable(nx, nz, r)) return [nx, nz];
    [nx, nz] = this.pushOut(x, z + dz, r, seats, lowR);
    if (this.inWalkable(nx, nz, r)) return [nx, nz];
    return [x, z];
  }

  /** Nearest free spot to (x, z), for teleports. */
  settle(x: number, z: number, r = 0.25, seats = false, lowR = r): [number, number] | null {
    const [nx, nz] = this.pushOut(x, z, r, seats, lowR);
    return this.inWalkable(nx, nz, r) ? [nx, nz] : null;
  }

  /**
   * Where your body is when your head (x, z) leans in over or into a station
   * (STATION_KINDS): the head pushed back out of those alone (walls and
   * everything else untouched). In VR you lean over the felt with your real
   * body; walking measures its steps from here and moves you by the
   * difference, so a lean is never undone by a push back (player.ts).
   */
  leanOut(x: number, z: number, r = 0.25, lowR = r): [number, number] {
    return this.pushOut(x, z, r, false, lowR, true);
  }

  /**
   * The station obstacle (STATION_KINDS) whose edge is nearest (x, z), within
   * `reach` of the radius you keep from it (r, or lowR for waist-high ones).
   */
  stationContact(x: number, z: number, r = 0.25, lowR = r, reach = 0.6): StationContact | null {
    let best: StationContact | null = null;
    const consider = (key: string, kind: string, gap: number, nx: number, nz: number) => {
      if (gap > reach || (best && gap >= best.gap)) return;
      best = { key, kind, gap, nx, nz };
    };
    this.circles.forEach((c, i) => {
      if (!c.station) return;
      const dx = x - c.x,
        dz = z - c.z;
      const d = Math.hypot(dx, dz) || 1e-6;
      consider(`${c.kind}#c${i}`, c.kind, d - c.r - (c.low ? lowR : r), dx / d, dz / d);
    });
    this.boxes.forEach((b, i) => {
      if (!b.station || b.soft) return;
      const cos = Math.cos(b.yaw),
        sin = Math.sin(b.yaw);
      const dx = x - b.x,
        dz = z - b.z;
      const lx = dx * cos - dz * sin,
        lz = dx * sin + dz * cos;
      const ex = Math.abs(lx) - b.hw,
        ez = Math.abs(lz) - b.hd;
      let d: number, nlx: number, nlz: number;
      if (ex > 0 || ez > 0) {
        const ox = Math.max(ex, 0) * Math.sign(lx || 1),
          oz = Math.max(ez, 0) * Math.sign(lz || 1);
        d = Math.hypot(ox, oz);
        nlx = ox / d;
        nlz = oz / d;
      } else if (ex > ez) {
        // Inside (leaning over it): the nearest face.
        d = ex;
        nlx = Math.sign(lx || 1);
        nlz = 0;
      } else {
        d = ez;
        nlx = 0;
        nlz = Math.sign(lz || 1);
      }
      // Local -> world (as pushOut).
      consider(`${b.kind}#b${i}`, b.kind, d - (b.low ? lowR : r), nlx * cos + nlz * sin, -nlx * sin + nlz * cos);
    });
    return best;
  }

  /** Inside the walls (anywhere you could stand, obstacles aside)? */
  isInside(x: number, z: number): boolean {
    return this.inWalkable(x, z, 0.02);
  }

  /**
   * Is a body of radius r clear of walls and obstacles at (x, z)? With `seats`,
   * stools count as obstacles too (walking guests go around them; you don't).
   */
  isFree(x: number, z: number, r = 0.25, seats = false, lowR = r): boolean {
    const [nx, nz] = this.pushOut(x, z, r, seats, lowR);
    return Math.hypot(nx - x, nz - z) < 1e-3 && this.inWalkable(x, z, r);
  }
}

/** How close to a stool's centre your feet must be to sit on it. */
export const SEAT_R = 0.26;

/** A stool's solid radius for walking guests (its seat, not the area you sit in). */
const SEAT_SOLID = 0.2;

function worldYaw(obj: THREE.Object3D) {
  return new THREE.Euler().setFromQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
}

