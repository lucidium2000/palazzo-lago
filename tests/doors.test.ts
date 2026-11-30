import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { World } from "../src/client/world";
import { registerHall } from "../src/client/casino";
import { registerAreas } from "../src/client/areas";
import { Person } from "../src/client/people";
import { STAGE } from "../src/client/areas/pool";
import { Audience, GATHER_OVER } from "../src/client/party/audience";
import { BackCrowd } from "../src/client/party/backcrowd";
import { PartyDoors } from "../src/client/party/doorway";
import {
  acrossDoor,
  DOORS,
  indoors,
  throughDoor,
  VESTIBULE,
  type Side,
} from "../src/client/party/entrances";

/**
 * Her concert crowd comes and goes by real doors (party/entrances.ts): they
 * start inside the building round the vestibule's corner, walk out through
 * the door's opening (never through a wall), along the deck clear of
 * everything on it, and back in the same way after her set; all from the
 * shared clock, so every machine sees the same.
 */

function resort() {
  const w = new World();
  registerHall(w, { columns: [], planters: [] } as never);
  registerAreas(w);
  return w;
}
const world = resort();
// As main.ts gives the party: a standing guest's clearance, stools counted.
const free = (x: number, z: number) => world.isFree(x, z, 0.24, true);

const look = {
  dress: false,
  main: 0,
  second: 0,
  skin: 0,
  hair: 0,
  hairStyle: "short",
  height: 1.8,
} as const;
const mkDancers = () =>
  Array.from({ length: 8 }, (_, k) => {
    const p = new Person("watch", look as never);
    p.pos.set(48 + (k % 4) * 0.9, 0, -29.5 + Math.floor(k / 4) * 0.9);
    p.homeYaw = Math.PI;
    return p;
  });
const mkExtras = (n = 20) =>
  Array.from({ length: n }, () => new Person("watch", look as never));

const inVestibule = (side: Side, x: number, z: number) => {
  const v = VESTIBULE[side];
  return x > v.x0 + 0.2 && x < v.x1 && z > v.z0 && z < v.z1 - 0.2;
};

/** Walks a path in 5 cm steps: every point is inside the vestibule, in the doorway, or clear on the deck. */
function checkPath(
  side: Side,
  path: THREE.Vector2[],
  clear: (x: number, z: number) => boolean,
) {
  const door = DOORS[side];
  // Starts inside the building, out of sight round the corner (not in line with the opening).
  expect(indoors(side, path[0].x, path[0].y)).toBe(true);
  expect(inVestibule(side, path[0].x, path[0].y)).toBe(true);
  expect(Math.abs(acrossDoor(door, path[0].x, path[0].y))).toBeGreaterThan(
    door.w,
  );
  let crossings = 0;
  let wasIn = true;
  const bad: string[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i],
      b = path[i + 1];
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / 0.05));
    for (let k = 0; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n,
        z = a.y + ((b.y - a.y) * k) / n;
      const t = throughDoor(door, x, z),
        across = acrossDoor(door, x, z);
      const inside = indoors(side, x, z);
      if (inside !== wasIn) {
        crossings++;
        // Through the opening, with room either side.
        if (Math.abs(across) > door.w / 2 - 0.2)
          bad.push(`wall crossed at ${x.toFixed(2)},${z.toFixed(2)}`);
        wasIn = inside;
      }
      if (inside) {
        if (!inVestibule(side, x, z))
          bad.push(`outside the vestibule at ${x.toFixed(2)},${z.toFixed(2)}`);
      } else if (t < 0.6) {
        // The doorway itself (the threshold between the wall and the deck's edge).
        if (Math.abs(across) > door.w / 2 - 0.2)
          bad.push(`beside the door at ${x.toFixed(2)},${z.toFixed(2)}`);
      } else if (!clear(x, z))
        bad.push(`blocked at ${x.toFixed(2)},${z.toFixed(2)}`);
    }
  }
  expect(bad.slice(0, 5)).toEqual([]);
  expect(crossings).toBe(1);
}

describe("the doors her crowd comes and goes by", () => {
  it("the doorways are open to the deck: walkable just outside, nothing in the way", () => {
    for (const side of ["west", "east"] as Side[]) {
      const d = DOORS[side];
      const x = d.x + d.out[0] * 0.8,
        z = d.z + d.out[1] * 0.8;
      expect(world.isFree(x, z, 0.3, true)).toBe(true);
    }
    // The hedge has a gap at the casino door, and still stands either side of it.
    expect(world.isFree(22.7, DOORS.west.z, 0.3, true)).toBe(true);
    expect(world.isFree(22.7, -26, 0.25, true)).toBe(false);
    expect(world.isFree(22.7, -32, 0.25, true)).toBe(false);
  });

  it("her extras start inside, walk out through a door and along the deck to their places, never through a wall or anything on the deck", () => {
    const a = new Audience(mkDancers(), mkExtras(), free, Math.PI, GATHER_OVER);
    const routes = a.routes;
    expect(routes.length).toBeGreaterThanOrEqual(16);
    // Both doors in use.
    expect(new Set(routes.map((r) => r.side)).size).toBe(2);
    // (Their place itself is checked by audienceSpots; the last step there is through her crowd.)
    for (const r of routes) checkPath(r.side, r.path.slice(0, -1), free);
    // In their places before the gathering's over.
    for (const r of routes)
      expect(
        r.go +
          0 +
          r.path.reduce(
            (s, p, i) => (i ? s + p.distanceTo(r.path[i - 1]) : 0),
            0,
          ) /
            r.pace,
      ).toBeLessThanOrEqual(GATHER_OVER);
  });

  it("are hidden until they set off from round the corner, seen coming through the door, and gone again once back inside", () => {
    const extras = mkExtras();
    const a = new Audience(mkDancers(), extras, free, Math.PI, GATHER_OVER);
    const her = new THREE.Vector3(STAGE.spot.x, STAGE.y, STAGE.spot.z);
    a.update(0.1, { gather: -1, since: Infinity }, her);
    expect(extras.every((p) => p.away)).toBe(true);
    // Through the gathering: whoever's here is inside the vestibule, in the doorway, or out on the deck: never in a wall.
    const seenOut = new Set<Person>();
    const seenIn = new Set<Person>();
    for (let g = 0; g <= GATHER_OVER; g += 0.25) {
      a.update(0.25, { gather: g, since: Infinity }, her);
      for (const r of a.members.filter((m) => m.extra && !m.away)) {
        const side = r.side as Side;
        const [x, z] = r.at;
        if (indoors(side, x, z)) {
          expect(inVestibule(side, x, z)).toBe(true);
        } else
          expect(
            throughDoor(DOORS[side], x, z) > 0.6 ||
              Math.abs(acrossDoor(DOORS[side], x, z)) < DOORS[side].w / 2,
          ).toBe(true);
      }
      for (const p of extras)
        if (!p.away)
          (indoors(p.pos.x < 30 ? "west" : "east", p.pos.x, p.pos.z)
            ? seenIn
            : seenOut
          ).add(p);
    }
    expect(seenIn.size).toBe(extras.length);
    expect(seenOut.size).toBe(extras.length);
    // After her set: walking back, in through the doors, then gone.
    const left = new Set<number>();
    for (let s = 0; s <= 120; s += 0.25) {
      a.update(0.25, { gather: -1, since: s }, her);
      a.members
        .filter((m) => m.extra)
        .forEach((m, i) => {
          if (!m.away && indoors(m.side as Side, m.at[0], m.at[1])) left.add(i);
        });
    }
    expect(left.size).toBe(extras.length);
    expect(extras.every((p) => p.away)).toBe(true);
  });

  it("the fans at the back file in through the doors too, clear of everything, and leave by them", () => {
    const back = new BackCrowd(new THREE.Scene(), 96, free);
    expect(back.size).toBeGreaterThan(40);
    expect(new Set(back.fans.map((f) => f.side)).size).toBe(2);
    for (const f of back.fans) checkPath(f.side, f.path.slice(0, -1), free);
    for (const f of back.fans) expect(free(f.spot.x, f.spot.y)).toBe(true);
  });

  it("is the same crowd on every machine, and a late joiner finds everyone where they would be", () => {
    const her = new THREE.Vector3(STAGE.spot.x, STAGE.y, STAGE.spot.z);
    const e1 = mkExtras(),
      e2 = mkExtras();
    const a = new Audience(mkDancers(), e1, free, Math.PI, GATHER_OVER);
    const b = new Audience(mkDancers(), e2, free, Math.PI, GATHER_OVER);
    // One's been watching all along; the other arrives 31 s into the gathering.
    for (let g = 0; g <= 31; g += 0.5)
      a.update(0.5, { gather: g, since: Infinity }, her);
    b.update(0.5, { gather: 31, since: Infinity }, her);
    e1.forEach((p, i) => {
      expect(e2[i].away).toBe(p.away);
      if (!p.away) expect(p.pos.distanceTo(e2[i].pos)).toBeLessThan(1e-6);
    });
    // The fans at the back: the same people through the same door at the same moment.
    const f1 = new BackCrowd(new THREE.Scene(), 72, free),
      f2 = new BackCrowd(new THREE.Scene(), 72, free);
    const base = {
      beat: { beats: 0, bar: 0, intensity: 0 } as never,
      energy: 0.5,
      clap: false,
      chorus: false,
      her,
      avoid: [],
      show: true,
    };
    for (let t = -30; t <= 10; t += 0.5)
      f1.update(0.5, { ...base, into: NaN, toLive: -t, since: Infinity });
    // (Before her music's on, `toLive` past zero is how far past her start the ramp is: f1's last frame.)
    f2.update(0.5, { ...base, into: NaN, toLive: -10, since: Infinity });
    f1.fans.forEach((f, i) => {
      expect(f2.fans[i].here).toBe(f.here);
      if (f.here)
        expect(Math.hypot(f.x - f2.fans[i].x, f.z - f2.fans[i].z)).toBeLessThan(
          1e-6,
        );
    });
    expect(f1.here).toBeGreaterThan(5);
  });

  it("the doors slide open for whoever comes near, and close behind them", () => {
    const doors = new PartyDoors(new THREE.Scene());
    const west = doors.state.find((s) => s.door.side === "west")!;
    const east = doors.state.find((s) => s.door.side === "east")!;
    const someone = [{ x: DOORS.west.x - 1.2, z: DOORS.west.z }];
    for (let i = 0; i < 30; i++) doors.update(0.05, someone);
    expect(west.open).toBe(1);
    expect(east.open).toBe(0);
    for (let i = 0; i < 30; i++) doors.update(0.05, [{ x: 30, z: -20 }]);
    expect(west.open).toBe(0);
  });
});
