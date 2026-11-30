import type * as THREE from "three";
import {
  DOORS,
  HEDGE_GAP,
  VESTIBULE,
  type Door,
  type Side,
} from "../party/entrances";
import type { World } from "../world";
import type { Batch, Mats } from "./kit";

/**
 * The fixed parts of the two doors her concert crowd uses (party/entrances.ts):
 * a gilt frame with lit edges round each opening, a lit canopy over it and a
 * sconce either side (the pool doors' style), and behind it a small lit
 * vestibule (marble floor, cream walls, a walnut dado, a glowing ceiling)
 * people wait in round the corner, out of sight of the deck. At the casino
 * door, two lit stone piers frame the gap in the hedge. All into the hotel's
 * static batch, in materials it already draws (no extra draws). The sliding
 * glass leaves are party/doorway.ts's.
 */

/** Into the batch (buildHotel). */
export function doorStatics(b: Batch, m: Mats) {
  for (const side of ["west", "east"] as Side[]) {
    frame(b, m, DOORS[side]);
    vestibule(b, m, side);
  }
  // The hedge gap in front of the casino door: a stone pier either side, a lantern on each.
  for (const z of [HEDGE_GAP.z0 - 0.25, HEDGE_GAP.z1 + 0.25]) {
    b.box(m.stone, 22.7, 0.65, z, 0.55, 1.3, 0.5);
    b.box(m.stone, 22.7, 1.34, z, 0.66, 0.08, 0.6);
    b.box(m.gold, 22.7, 1.46, z, 0.2, 0.16, 0.2);
    b.box(m.glowWarm, 22.7, 1.62, z, 0.16, 0.2, 0.16);
    b.box(m.gold, 22.7, 1.75, z, 0.22, 0.04, 0.22);
  }
  // A strip of the hotel's darker stone across the threshold out to the deck.
  b.box(
    m.darkMarble,
    22.15,
    0.008,
    DOORS.west.z,
    0.6,
    0.012,
    DOORS.west.w + 0.3,
  );
}

/** Collision for the hedge gap's piers (registerPool). */
export function registerDoorStatics(world: World) {
  for (const z of [HEDGE_GAP.z0 - 0.25, HEDGE_GAP.z1 + 0.25])
    world.addBox(22.7, z, 0.66, 0.6, 0, "hedge");
  // You can walk up to either door (through the hedge gap, onto the threshold), but not in: they're
  // the staff's and the crowd's (they open for her extras, party/doorway.ts), shut to you.
  const W = DOORS.west,
    E = DOORS.east;
  world.addWalkable(W.x - 0.2, 22.8, HEDGE_GAP.z0, HEDGE_GAP.z1);
  world.addWalkable(
    E.x - E.w / 2 - 0.3,
    E.x + E.w / 2 + 0.3,
    E.z - 0.4,
    E.z + 0.2,
  );
  world.addBox(W.x - 0.05, W.z, 0.1, W.w + 0.4, 0, "door");
  world.addBox(E.x, E.z + 0.05, E.w + 0.4, 0.1, 0, "door");
}

/** A point `t` out from the door's wall and `a` along it (left of out), at height `y`. */
function at(d: Door, a: number, t: number) {
  return {
    x: d.x + d.out[0] * t - d.out[1] * a,
    z: d.z + d.out[1] * t + d.out[0] * a,
  };
}

/** A box `w` along the wall, `depth` out from it, centred `a` along and `t` out. */
function wallBox(
  b: Batch,
  mat: THREE.Material,
  d: Door,
  a: number,
  t: number,
  y: number,
  w: number,
  h: number,
  depth: number,
) {
  const p = at(d, a, t);
  const alongX = d.out[1] !== 0;
  b.box(mat, p.x, y, p.z, alongX ? w : depth, h, alongX ? depth : w);
}

function frame(b: Batch, m: Mats, d: Door) {
  const hw = d.w / 2,
    H = d.h;
  // Gilt jambs and a header standing proud of the wall, a lit line down the face of each jamb and along the header.
  for (const s of [-1, 1]) {
    wallBox(
      b,
      m.gold,
      d,
      s * (hw + 0.07),
      0.06,
      (H + 0.1) / 2,
      0.14,
      H + 0.1,
      0.2,
    );
    wallBox(
      b,
      m.glowWarm,
      d,
      s * (hw + 0.07),
      0.17,
      (H + 0.1) / 2,
      0.035,
      H + 0.04,
      0.02,
    );
  }
  wallBox(b, m.gold, d, 0, 0.06, H + 0.09, d.w + 0.42, 0.18, 0.22);
  wallBox(b, m.glowWarm, d, 0, 0.18, H + 0.09, d.w + 0.18, 0.035, 0.02);
  // A stone lintel over that, and the lit canopy (as over the pool doors).
  wallBox(b, m.stone, d, 0, 0.08, H + 0.32, d.w + 0.9, 0.28, 0.18);
  wallBox(b, m.cream, d, 0, 0.62, H + 0.52, d.w + 1.3, 0.1, 1.15);
  wallBox(b, m.glowWarm, d, 0, 0.62, H + 0.465, d.w + 1.0, 0.012, 0.9);
  wallBox(b, m.gold, d, 0, 1.2, H + 0.52, d.w + 1.34, 0.12, 0.04);
  // Sconces either side.
  for (const s of [-1, 1]) {
    wallBox(b, m.gold, d, s * (hw + 0.55), 0.03, 1.95, 0.16, 0.42, 0.04);
    wallBox(b, m.glowWarm, d, s * (hw + 0.55), 0.1, 1.98, 0.1, 0.26, 0.1);
    wallBox(b, m.gold, d, s * (hw + 0.55), 0.1, 2.14, 0.14, 0.04, 0.14);
  }
  // The threshold.
  wallBox(b, m.darkMarble, d, 0, 0.0, 0.01, d.w + 0.1, 0.02, 0.5);
}

function vestibule(b: Batch, m: Mats, side: Side) {
  const v = VESTIBULE[side];
  const H = DOORS[side].h + 0.25;
  const cx = (v.x0 + v.x1) / 2,
    cz = (v.z0 + v.z1) / 2,
    w = v.x1 - v.x0,
    d = v.z1 - v.z0;
  b.box(m.darkMarble, cx, 0.005, cz, w, 0.01, d);
  b.box(m.cream, cx, H + 0.05, cz, w + 0.2, 0.1, d + 0.2);
  b.box(m.glowWarm, cx, H - 0.004, cz, w * 0.6, 0.01, d * 0.7);
  // Its walls: all but the one with the door in it (the building's face, the facade plane itself).
  const walls: [number, number, number, number][] =
    side === "west"
      ? [
          [v.x0 - 0.05, cz, 0.1, d + 0.2],
          [cx, v.z0 - 0.05, w, 0.1],
          [cx, v.z1 + 0.05, w, 0.1],
        ]
      : [
          [cx, v.z1 + 0.05, w + 0.2, 0.1],
          [v.x0 - 0.05, cz, 0.1, d],
          [v.x1 + 0.05, cz, 0.1, d],
        ];
  for (const [x, z, sx, sz] of walls) {
    b.box(m.cream, x, H / 2, z, sx, H, sz);
    // A walnut dado and a gilt rail on the room side.
    const inX = sx < sz ? (x < cx ? 0.06 : -0.06) : 0,
      inZ = sz < sx ? (z < cz ? 0.06 : -0.06) : 0;
    b.box(
      m.walnut,
      x + inX,
      0.5,
      z + inZ,
      sx < sz ? 0.04 : sx,
      1.0,
      sz < sx ? 0.04 : sz,
    );
    b.box(
      m.gold,
      x + inX * 1.5,
      1.02,
      z + inZ * 1.5,
      sx < sz ? 0.04 : sx,
      0.04,
      sz < sx ? 0.04 : sz,
    );
  }
}
