import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  DOORS,
  doorWant,
  throughDoor,
  acrossDoor,
  type Door,
} from "./entrances";

/**
 * The glass doors her crowd comes and goes by (entrances.ts): two sliding
 * leaves in a gilt frame at each door, which part as someone comes near
 * (either side) and close again behind them. Two draws for all of them (the
 * glass, the frames: instanced). The frame round the opening, the lit header,
 * the canopy and the vestibule behind are static (areas/pooldoors.ts).
 *
 * Whether a door is open follows from where people are, and they're where the
 * shared night clock puts them, so every machine sees the same door open for
 * the same person.
 */

/** How far either side of a door (m) counts as at it, and how fast the leaves slide (open fractions per second). */
const NEAR = 3;
const SLIDE = 1.8;
/** The leaves run just inside the wall, and slide in behind it. */
const INSET = 0.07;

const LEAF_T = 0.035;
const FRAME = 0.05;

function frameGeometry(w: number, h: number): THREE.BufferGeometry {
  const parts = [
    new THREE.BoxGeometry(FRAME, h, LEAF_T + 0.012).translate(
      -w / 2 + FRAME / 2,
      0,
      0,
    ),
    new THREE.BoxGeometry(FRAME, h, LEAF_T + 0.012).translate(
      w / 2 - FRAME / 2,
      0,
      0,
    ),
    new THREE.BoxGeometry(w, FRAME * 1.6, LEAF_T + 0.012).translate(
      0,
      h / 2 - FRAME * 0.8,
      0,
    ),
    new THREE.BoxGeometry(w, FRAME * 2.4, LEAF_T + 0.012).translate(
      0,
      -h / 2 + FRAME * 1.2,
      0,
    ),
    // A push bar across the middle.
    new THREE.BoxGeometry(w - FRAME * 2, 0.03, LEAF_T + 0.05).translate(
      0,
      -0.12,
      0,
    ),
  ];
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
}

export class PartyDoors {
  /** Each door's leaves: how open (0 shut, 1 wide), and how open it wants to be. */
  readonly state: { door: Door; open: number; want: number }[] = Object.values(
    DOORS,
  ).map((door) => ({ door, open: 0, want: 0 }));
  private glass: THREE.InstancedMesh;
  private frames: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    // (All doors are the same size.)
    const d0 = DOORS.west;
    const lw = d0.w / 2,
      lh = d0.h - 0.02;
    const n = this.state.length * 2;
    this.glass = new THREE.InstancedMesh(
      new THREE.BoxGeometry(lw - FRAME, lh - FRAME * 2, LEAF_T * 0.5),
      new THREE.MeshStandardMaterial({
        color: 0x9fbcc8,
        transparent: true,
        opacity: 0.32,
        roughness: 0.05,
        metalness: 0.7,
        envMapIntensity: 1.8,
        depthWrite: false,
      }),
      n,
    );
    this.frames = new THREE.InstancedMesh(
      frameGeometry(lw, lh),
      new THREE.MeshStandardMaterial({
        color: 0xc8a050,
        metalness: 0.9,
        roughness: 0.3,
        emissive: 0x3a2a10,
        emissiveIntensity: 0.4,
      }),
      n,
    );
    for (const mesh of [this.glass, this.frames]) {
      mesh.name = "party-doors";
      mesh.raycast = () => {};
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
    }
    this.place();
    // (The doors are a few metres apart across the deck: one bounding sphere round both.)
    this.glass.computeBoundingSphere();
    this.frames.computeBoundingSphere();
  }

  /** Nearest person to a door (m), counting only people right at it. */
  private nearest(
    door: Door,
    groups: readonly (readonly { x: number; z: number }[])[],
  ): number {
    let best = Infinity;
    for (const g of groups)
      for (const q of g) {
        const t = throughDoor(door, q.x, q.z),
          a = acrossDoor(door, q.x, q.z);
        if (Math.abs(t) > NEAR || Math.abs(a) > NEAR) continue;
        best = Math.min(best, Math.hypot(t, a));
      }
    return best;
  }

  /** One frame: the people who use the doors (her extras, the fans at the back). */
  update(dt: number, ...groups: (readonly { x: number; z: number }[])[]) {
    let moved = false;
    for (const st of this.state) {
      st.want = doorWant(this.nearest(st.door, groups));
      const step = SLIDE * dt;
      const next =
        st.open + THREE.MathUtils.clamp(st.want - st.open, -step, step);
      if (next !== st.open) {
        st.open = next;
        moved = true;
      }
    }
    if (moved) this.place();
  }

  private place() {
    let i = 0;
    for (const { door, open } of this.state) {
      const lw = door.w / 2;
      // Eased: quick to start, gentle into the stops.
      const e = open * open * (3 - 2 * open);
      const yaw = Math.atan2(door.out[0], door.out[1]);
      this.q.setFromAxisAngle(this.up, yaw);
      // Along the wall (left of out), and into the building.
      const ax = -door.out[1],
        az = door.out[0];
      for (const side of [-1, 1]) {
        const off = side * (lw / 2 + e * lw * 0.96);
        this.p.set(
          door.x + ax * off - door.out[0] * INSET * (1 + (side > 0 ? 0.5 : 0)),
          door.h / 2,
          door.z + az * off - door.out[1] * INSET * (1 + (side > 0 ? 0.5 : 0)),
        );
        this.m.compose(this.p, this.q, this.s);
        this.glass.setMatrixAt(i, this.m);
        this.frames.setMatrixAt(i, this.m);
        i++;
      }
    }
    this.glass.instanceMatrix.needsUpdate = true;
    this.frames.instanceMatrix.needsUpdate = true;
  }
}
