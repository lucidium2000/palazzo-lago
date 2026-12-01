import * as THREE from 'three';

/**
 * The Strip's landmarks for the skyline (skyline.ts), as architecture only: no names,
 * signs or logos, just the shapes and their night lighting.
 *
 * Every landmark is modelled in a local map frame (metres, x = east, y = up,
 * z = south, its foot at the origin), then turned into the scene's frame and
 * set down at its real bearing from the hotel (which stands in for the
 * Bellagio, mid-Strip on the west side, facing east across its lake). Real
 * distances are shrunk (×0.55) and heights a little less, so the far ones
 * (the pyramid, the tower to the north) still read; the city shader pulls
 * anything past the camera's far plane back inside it (depth only: the
 * picture is unchanged), so they can stand kilometres out.
 *
 * Solid shapes go into the city's one merged mesh (with its towers and ground); the beam,
 * beacons, glows, the horizon's light dome and the aircraft go into one
 * additive mesh (one more draw).
 */

export const KIND = {
  tower: 0,
  ground: 1,
  boulevard: 2,
  facade: 4,
  neon: 5,
  solid: 6,
  /** Gold lattice with a sparkle show (the tower across the lake). */
  sparkle: 7,
  /** The LED orb: colour gradients that drift. */
  led: 8,
  /** Wheel lights: colours chasing round the rim (aInfo.y, .w = cos, sin of the angle round the hub). */
  wheel: 9,
  /** Distant ridges: flat dark silhouettes against the city's glow. */
  mountain: 10,
  /** Black glass (the pyramid): faint rows of rooms and a sheen. */
  glass: 11,
  /** The hot-air balloon sign: blue gores, gold seams, chasing bulbs. */
  balloon: 13,
} as const;

/** Tags a geometry with the city attributes (kind, tile/param, seed, top; colour). */
export function part(geo: THREE.BufferGeometry, kind: number, color: readonly [number, number, number], tile = 0, seed = 0, top = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  const info = new Float32Array(n * 4),
    col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    info[i * 4] = kind;
    info[i * 4 + 1] = tile;
    info[i * 4 + 2] = seed;
    info[i * 4 + 3] = top;
    col.set(color, i * 3);
  }
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A thin straight member (open prism) from a to b. */
function member(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 4, rTop = r): THREE.BufferGeometry {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const g = new THREE.CylinderGeometry(rTop, r, len, sides, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}
const boxAt = (x: number, y0: number, z: number, w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d).translate(x, y0 + h / 2, z);
const cyl = (x: number, y0: number, z: number, rTop: number, rBot: number, h: number, seg: number, open = false) => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open).translate(x, y0 + h / 2, z);
/** A square pyramid roof, faces to the axes. */
const pyramid = (x: number, y0: number, z: number, half: number, h: number) => new THREE.ConeGeometry(half * Math.SQRT2, h, 4, 1).rotateY(Math.PI / 4).translate(x, y0 + h / 2, z);

type C3 = readonly [number, number, number];
const GOLD: C3 = [1.5, 0.92, 0.38];
const GOLD_HOT: C3 = [2.2, 1.5, 0.7];
const ICE: C3 = [0.8, 0.95, 1.7];
const WHITE: C3 = [1.4, 1.35, 1.25];
const WARM: C3 = [1.7, 1.15, 0.55];
const RED: C3 = [1.6, 0.14, 0.1];
const BLUE: C3 = [0.18, 0.35, 1.6];

/** One landmark: its parts (local frame), and what the skyline needs to know about it. */
interface Model {
  parts: THREE.BufferGeometry[];
  /** Keep-out radius (local metres) for the generic towers. */
  radius: number;
  /** Height (local metres) of its top, for the view corridors. */
  height: number;
  /** Additive lights in the local frame. */
  lights: Light[];
}

/** Additive pieces: soft halos, vertical beams, the horizon band, aircraft. */
export type Light =
  | { type: 'halo'; at: THREE.Vector3; size: number; color: C3; blink?: number; led?: boolean }
  | { type: 'beam'; at: THREE.Vector3; to: THREE.Vector3; width: number; color: C3 }
  /** A light gliding from `at` to `to` every `period` seconds (aircraft), optionally blinking. */
  | { type: 'mover'; at: THREE.Vector3; to: THREE.Vector3; size: number; color: C3; period: number; phase: number; blink: boolean }
  /** The valley's light dome on the horizon: a ring of glow round the hotel, fading upward. */
  | { type: 'band'; center: THREE.Vector3; radius: number; height: number; color: C3; seg: number };

/** A string of light points from a to b (they keep a minimum size on screen, so they read from far). */
function dots(a: THREE.Vector3, b: THREE.Vector3, n: number, size: number, color: C3): Light[] {
  const out: Light[] = [];
  for (let i = 0; i < n; i++) out.push({ type: 'halo', at: a.clone().lerp(b, n === 1 ? 0.5 : i / (n - 1)), size, color });
  return out;
}
/** Light points round a horizontal ring. */
function ringDots(y: number, r: number, n: number, size: number, color: C3): Light[] {
  const out: Light[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push({ type: 'halo', at: V(Math.cos(a) * r, y, Math.sin(a) * r), size, color });
  }
  return out;
}

// --- The landmarks -----------------------------------------------------------------------

/** The half-scale Eiffel Tower: golden lattice, platforms, beacon. Real height 165 m. */
function eiffel(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const hw = (y: number) => Math.max(31 * Math.exp(-y / 51), 1.1);
  const corner = (sx: number, sz: number, y: number) => V(sx * hw(y), y, sz * hw(y));
  const corners: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  // The four legs: broad at the foot, leaning in to the second platform.
  const legY = [0, 10, 20, 30, 42, 58];
  for (const [sx, sz] of corners)
    for (let i = 0; i < legY.length - 1; i++) {
      const r0 = 5.5 - i * 0.7,
        r1 = 5.5 - (i + 1) * 0.7;
      P.push(part(member(corner(sx, sz, legY[i]), corner(sx, sz, legY[i + 1]), r0, 4, r1), KIND.sparkle, GOLD));
    }
  // Above the second platform: four edges and the cross-bracing between them.
  const ys: number[] = [];
  for (let y = 58; y < 141; y += lite ? 20 : 10) ys.push(y);
  ys.push(141);
  for (let i = 0; i < ys.length - 1; i++)
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = corners[c],
        [nx, nz] = corners[(c + 1) % 4];
      P.push(part(member(corner(sx, sz, ys[i]), corner(sx, sz, ys[i + 1]), 1.3, 4, 1.1), KIND.sparkle, GOLD));
      if (!lite) {
        P.push(part(member(corner(sx, sz, ys[i]), corner(nx, nz, ys[i + 1]), 0.45), KIND.sparkle, GOLD));
        P.push(part(member(corner(nx, nz, ys[i]), corner(sx, sz, ys[i + 1]), 0.45), KIND.sparkle, GOLD));
      }
    }
  // Lattice on the legs' faces, below the platforms.
  if (!lite)
    for (let i = 0; i < legY.length - 1; i++)
      for (let c = 0; c < 4; c++) {
        const [sx, sz] = corners[c],
          [nx, nz] = corners[(c + 1) % 4];
        if (legY[i] < 28) continue; // the arches are there
        P.push(part(member(corner(sx, sz, legY[i]), corner(nx, nz, legY[i + 1]), 0.5), KIND.sparkle, GOLD));
        P.push(part(member(corner(nx, nz, legY[i]), corner(sx, sz, legY[i + 1]), 0.5), KIND.sparkle, GOLD));
      }
  // The great arches between the legs.
  for (let c = 0; c < 4; c++) {
    const [sx, sz] = corners[c],
      [nx, nz] = corners[(c + 1) % 4];
    const a = corner(sx, sz, 4),
      b = corner(nx, nz, 4);
    const pts: THREE.Vector3[] = [];
    const n = lite ? 6 : 10;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = a.clone().lerp(b, t);
      // Pulled in toward the legs' inner faces, rising to the first platform.
      p.multiplyScalar(0.86);
      p.y = 4 + Math.sin(t * Math.PI) * 21;
      pts.push(p);
    }
    for (let k = 0; k < n; k++) P.push(part(member(pts[k], pts[k + 1], 0.7), KIND.sparkle, GOLD));
  }
  // Platforms: bright bands.
  for (const [y, h, pad] of [[29, 3.2, 3], [58, 2.6, 2.2], [139, 2.4, 1.6]] as const) {
    const w = 2 * hw(y) + pad * 2;
    P.push(part(boxAt(0, y - h / 2, 0, w, h, w), KIND.neon, GOLD_HOT));
  }
  // The top: lantern, mast, beacon.
  P.push(part(cyl(0, 141, 0, 1.6, 2.4, 9, 8), KIND.sparkle, GOLD));
  P.push(part(member(V(0, 150, 0), V(0, 165, 0), 0.5, 4, 0.2), KIND.neon, WARM));
  P.push(part(new THREE.SphereGeometry(1.2, 8, 6).translate(0, 165, 0), KIND.neon, [3, 2.6, 2.2]));
  return {
    parts: P,
    radius: 40,
    height: 165,
    lights: [
      { type: 'halo', at: V(0, 165, 0), size: 9, color: [1.4, 1.1, 0.8], blink: 1.6 },
      { type: 'halo', at: V(0, 29, 0), size: 26, color: [0.25, 0.15, 0.05] },
    ],
  };
}

/** The hot-air balloon sign on its stand (no lettering). */
function balloon(): Model {
  const P: THREE.BufferGeometry[] = [];
  const env = new THREE.SphereGeometry(10, 16, 12);
  // Balloon-shaped: taller, tapering to the neck.
  const pos = env.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const k = y < 0 ? 1 - Math.pow(-y / 10, 1.6) * 0.62 : 1;
    pos.setXYZ(i, pos.getX(i) * k, y * 1.2, pos.getZ(i) * k);
  }
  env.computeVertexNormals();
  env.translate(0, 34, 0);
  P.push(part(env, KIND.balloon, [0.15, 0.3, 1.3]));
  P.push(part(cyl(0, 18, 0, 3.2, 2.2, 4, 8), KIND.neon, GOLD_HOT));
  P.push(part(cyl(0, 0, 0, 2.5, 3.5, 18, 8), KIND.solid, [0.35, 0.3, 0.26]));
  P.push(part(cyl(0, 0, 0, 7, 7, 3, 12), KIND.neon, WARM));
  return { parts: P, radius: 14, height: 46, lights: [{ type: 'halo', at: V(0, 34, 0), size: 22, color: [0.06, 0.1, 0.35] }] };
}

/** The French hotel block behind the tower: a long warm slab with a mansard crown. */
function parisHotel(): Model {
  const P: THREE.BufferGeometry[] = [];
  P.push(part(boxAt(0, 0, 0, 34, 98, 110), KIND.facade, [WARM[0], WARM[1], WARM[2]], 0 * 4 + 2, 0.31, 98));
  P.push(part(boxAt(0, 98, 0, 28, 6, 104), KIND.solid, [0.18, 0.2, 0.26]));
  P.push(part(boxAt(-30, 0, 0, 30, 18, 120), KIND.facade, [0, 0, 0], 0 * 4 + 3, 0.8, 0));
  return { parts: P, radius: 60, height: 104, lights: [] };
}

/** The black glass pyramid (base 180 m, 107 m high), its lit edges; the beam from its tip. */
function pyramidHotel(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const H = 107,
    B = 90;
  P.push(part(new THREE.ConeGeometry(B * Math.SQRT2, H, 4, 1, true).rotateY(Math.PI / 4).translate(0, H / 2, 0), KIND.glass, [0.02, 0.022, 0.03]));
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]])
    P.push(part(member(V(sx * B, 0, sz * B), V(0, H, 0), 0.9, 4), KIND.neon, [1.3, 1.45, 1.9]));
  // Base outline.
  for (const [ax, az, bx, bz] of [[1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1], [1, -1, 1, 1]])
    P.push(part(member(V(ax * B, 0.5, az * B), V(bx * B, 0.5, bz * B), 0.7, 4), KIND.neon, [0.6, 0.7, 1.1]));
  // The sphinx out front (east), facing the Strip, warm floodlit stone.
  const sand: C3 = [0.62, 0.43, 0.22];
  const sx = 142;
  P.push(part(boxAt(sx - 14, 0, 0, 40, 13, 18), KIND.solid, sand)); // body
  P.push(part(boxAt(sx - 30, 0, 0, 10, 16, 18), KIND.solid, sand)); // haunches
  P.push(part(boxAt(sx + 10, 0, 0, 12, 21, 16), KIND.solid, sand)); // chest
  for (const s of [-1, 1]) P.push(part(boxAt(sx + 22, 0, s * 5.5, 22, 5, 5), KIND.solid, sand)); // paws
  // The headdress: a flared trapezoid behind the face.
  const nemes = new THREE.Shape([new THREE.Vector2(-10, 0), new THREE.Vector2(10, 0), new THREE.Vector2(6, 13), new THREE.Vector2(-6, 13)]);
  const ng = new THREE.ExtrudeGeometry(nemes, { depth: 10, bevelEnabled: false });
  ng.rotateY(Math.PI / 2); // extrude along x; the shape's x becomes -z
  ng.translate(sx + 4, 15, 0);
  P.push(part(ng, KIND.solid, sand));
  P.push(part(boxAt(sx + 14, 18, 0, 6, 11, 9), KIND.solid, [0.7, 0.5, 0.26])); // face
  P.push(part(boxAt(sx + 16.5, 13, 0, 2.5, 6, 2.5), KIND.solid, sand)); // beard
  if (!lite) {
    // The obelisk by the road.
    P.push(part(cyl(sx + 60, 0, 40, 1.2, 2.6, 38, 4), KIND.solid, [0.7, 0.5, 0.26]));
    P.push(part(pyramid(sx + 60, 38, 40, 1.2, 3), KIND.neon, GOLD_HOT));
  }
  return {
    parts: P,
    radius: 120,
    height: H,
    lights: [
      { type: 'beam', at: V(0, H, 0), to: V(0, H + 9000, 0), width: 4, color: [1.6, 1.75, 2.2] },
      { type: 'halo', at: V(0, H + 1, 0), size: 14, color: [1.6, 1.7, 2.0] },
      { type: 'halo', at: V(sx + 6, 14, 0), size: 30, color: [0.24, 0.14, 0.05] },
      // The edges' lights.
      ...[[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([ex, ez]) => dots(V(ex * B, 1, ez * B), V(0, H - 2, 0), lite ? 7 : 12, 2.2, [0.8, 0.9, 1.25])),
    ],
  };
}

/** The Manhattan cluster: spires, a crown of lit arches, a coaster round them, the statue in front. */
function manhattan(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const fac = (x: number, z: number, w: number, d: number, h: number, tile: number, band: C3 | null, y0 = 0) =>
    P.push(part(boxAt(x, y0, z, w, h, d), KIND.facade, band ?? [0, 0, 0], tile, (x * 13.1 + z * 7.3) % 1, band ? y0 + h : 0));
  // The big one: stepped setbacks, a lit crown and mast.
  fac(0, 0, 32, 32, 96, 1 * 4 + 1, null);
  fac(0, 0, 24, 24, 22, 1 * 4 + 3, null, 96);
  fac(0, 0, 16, 16, 16, 2 * 4 + 1, ICE, 118);
  P.push(part(cyl(0, 134, 0, 3.6, 5.5, 12, 8), KIND.neon, [1.2, 1.4, 1.9]));
  P.push(part(member(V(0, 146, 0), V(0, 164, 0), 1.2, 6, 0.3), KIND.neon, WHITE));
  P.push(part(new THREE.SphereGeometry(0.9, 6, 4).translate(0, 164.5, 0), KIND.neon, [2.5, 0.3, 0.25]));
  // The crown of stacked arches and the needle.
  const cx = -34,
    cz = 26;
  fac(cx, cz, 22, 22, 78, 1 * 4 + 0, null);
  for (let k = 0; k < 6; k++) {
    const r = 10 - k * 1.5,
      y = 78 + k * 4.5;
    P.push(part(cyl(cx, y, cz, r * 0.82, r, 4.5, 8), KIND.solid, [0.12, 0.12, 0.15]));
    // Lit sunburst arches: a bright octagonal ring at each tier.
    P.push(part(new THREE.TorusGeometry(r * 0.94, 0.5, 3, 8).rotateX(Math.PI / 2).rotateY(Math.PI / 8).translate(cx, y + 1.2, cz), KIND.neon, [1.6, 1.6, 1.7]));
    if (!lite)
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * Math.PI * 2 + Math.PI / 8;
        P.push(part(member(V(cx + Math.cos(a) * r * 0.95, y + 0.6, cz + Math.sin(a) * r * 0.95), V(cx + Math.cos(a) * r * 0.6, y + 4.4, cz + Math.sin(a) * r * 0.6), 0.32, 3), KIND.neon, [1.3, 1.35, 1.5]));
      }
  }
  P.push(part(member(V(cx, 105, cz), V(cx, 126, cz), 1.1, 6, 0.15), KIND.neon, WHITE));
  // The rest of the skyline: towers with pyramid and gabled tops.
  const others: [number, number, number, number, number, number, C3 | null, 'pyr' | 'gable' | null][] = [
    [34, -24, 22, 20, 92, 2 * 4 + 0, null, 'pyr'],
    [-40, -30, 20, 22, 70, 0 * 4 + 1, WARM, null],
    [40, 30, 18, 18, 84, 1 * 4 + 2, null, 'pyr'],
    [-6, 46, 26, 18, 58, 0 * 4 + 3, null, 'gable'],
    [16, -56, 20, 20, 74, 3 * 4 + 1, null, 'pyr'],
    [-62, 4, 16, 16, 54, 2 * 4 + 2, ICE, null],
    [62, -4, 18, 24, 64, 1 * 4 + 3, null, 'gable'],
    [-22, -62, 18, 16, 48, 0 * 4 + 0, null, null],
  ];
  for (const [x, z, w, d, h, tile, band, roof] of others) {
    fac(x, z, w, d, h, tile, band);
    if (roof === 'pyr') P.push(part(pyramid(x, h, z, Math.min(w, d) * 0.42, Math.min(w, d) * 0.7), KIND.neon, GOLD));
    if (roof === 'gable') {
      const tri = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, w * 0.35)]);
      const g = new THREE.ExtrudeGeometry(tri, { depth: d * 0.9, bevelEnabled: false }).translate(0, 0, -d * 0.45).translate(x, h, z);
      P.push(part(g, KIND.neon, [0.35, 0.95, 0.6]));
    }
  }
  // The coaster: a lit track weaving round the towers, with a loop out front.
  const pts: THREE.Vector3[] = [];
  const N = 40;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const p = V(Math.cos(a) * 88, 22 + 12 * Math.sin(a * 3) + 6 * Math.cos(a * 5), Math.sin(a) * 80);
    if (i === 0) {
      // The loop, on the east side facing the Strip: up and over in the plane of travel.
      const T = V(0, 0, 1),
        Nn = V(1, 0, 0);
      for (let k = 0; k < 10; k++) {
        const f = (k / 10) * Math.PI * 2;
        pts.push(p.clone().addScaledVector(T, Math.sin(f) * 13).addScaledVector(UP, (1 - Math.cos(f)) * 13).addScaledVector(Nn, (k / 10 - 0.5) * 6));
      }
    } else pts.push(p);
  }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  P.push(part(new THREE.TubeGeometry(curve, lite ? 110 : 220, 0.9, 4, true), KIND.neon, [1.6, 0.35, 0.3]));
  // The statue on her pedestal at the corner by the Strip (verdigris, floodlit), torch held high.
  const lx = 100,
    lz = 60;
  const green: C3 = [0.22, 0.52, 0.42];
  P.push(part(boxAt(lx, 0, lz, 14, 10, 14), KIND.solid, [0.45, 0.4, 0.32]));
  P.push(part(pyramid(lx, 10, lz, 6, 4), KIND.solid, [0.45, 0.4, 0.32]));
  P.push(part(boxAt(lx, 10, lz, 8, 10, 8), KIND.solid, [0.5, 0.45, 0.36]));
  P.push(part(cyl(lx, 20, lz, 1.9, 3.4, 15, 8), KIND.solid, green)); // robe
  P.push(part(new THREE.SphereGeometry(1.5, 8, 6).translate(lx, 36.3, lz), KIND.solid, green)); // head
  for (let k = 0; k < 7; k++) {
    const a = (k / 6 - 0.5) * Math.PI * 0.9;
    P.push(part(member(V(lx, 37.2, lz), V(lx + Math.sin(a) * 0.6 + 1.6, 37.2 + Math.cos(a) * 2.2, lz + Math.sin(a) * 2.2), 0.18, 3), KIND.solid, green));
  }
  P.push(part(member(V(lx, 33.5, lz - 1.6), V(lx + 0.6, 42, lz - 2.4), 0.6, 4, 0.45), KIND.solid, green)); // raised arm
  P.push(part(cyl(lx + 0.6, 42, lz - 2.4, 1.0, 0.5, 1.6, 6), KIND.solid, green));
  P.push(part(new THREE.ConeGeometry(0.8, 2.6, 6).translate(lx + 0.6, 44.8, lz - 2.4), KIND.neon, [3, 2.0, 0.6])); // flame
  P.push(part(boxAt(lx + 0.4, 29, lz + 2.2, 1.2, 4, 2), KIND.solid, green)); // tablet
  return {
    parts: P,
    radius: 115,
    height: 164,
    lights: [
      { type: 'halo', at: V(lx + 0.6, 45, lz - 2.4), size: 6, color: [1.6, 1.0, 0.35] },
      { type: 'halo', at: V(lx, 22, lz), size: 20, color: [0.04, 0.12, 0.09] },
      { type: 'halo', at: V(0, 140, 0), size: 22, color: [0.1, 0.14, 0.25] },
    ],
  };
}

/** The castle: two white towers with red roofs, and turrets with red, blue and gold cones. */
function castle(): Model {
  const P: THREE.BufferGeometry[] = [];
  const th = 62;
  P.push(part(boxAt(-30, 0, -30, 96, th, 20), KIND.facade, [RED[0], RED[1], RED[2]], 0 * 4 + 0, 0.6, th));
  P.push(part(boxAt(-68, 0, 10, 20, th, 80), KIND.facade, [RED[0], RED[1], RED[2]], 0 * 4 + 1, 0.2, th));
  for (const [x, z] of [[-78, -30], [18, -30], [-68, 50]] as const) {
    P.push(part(cyl(x, th, z, 9, 9, 6, 8), KIND.solid, [0.55, 0.52, 0.48]));
    P.push(part(new THREE.ConeGeometry(11, 18, 8).translate(x, th + 15, z), KIND.neon, RED));
  }
  // The castle front: a wall and its turrets.
  P.push(part(boxAt(30, 0, 10, 10, 18, 90), KIND.solid, [0.5, 0.47, 0.42]));
  const cols = [RED, BLUE, GOLD, RED, BLUE, GOLD, RED, BLUE, GOLD, RED];
  const turrets: [number, number, number, number][] = [
    [34, -40, 5, 30], [36, -24, 6.5, 40], [32, -8, 5, 26], [40, 4, 8, 48], [32, 16, 5, 28],
    [36, 30, 6.5, 38], [34, 46, 5, 30], [14, -14, 6, 44], [12, 26, 6, 46], [20, 6, 4.5, 56],
  ];
  turrets.forEach(([x, z, r, h], i) => {
    P.push(part(cyl(x, 0, z, r, r, h, 10), KIND.solid, [0.66, 0.62, 0.56]));
    P.push(part(new THREE.ConeGeometry(r * 1.25, r * 2.6, 10).translate(x, h + r * 1.3, z), KIND.neon, cols[i]));
  });
  return { parts: P, radius: 95, height: 100, lights: [{ type: 'halo', at: V(34, 24, 6), size: 40, color: [0.16, 0.1, 0.12] }] };
}

/** A Y-plan tower of gold glass (south end of the Strip). */
function goldY(): Model {
  const P: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI * 2) / 3 + 0.3,
      len = 62,
      h = 145 - k * 10;
    const g = boxAt(0, 0, len / 2, 18, h, len).rotateY(a);
    P.push(part(g, KIND.facade, GOLD, 3 * 4 + k, 0.4 + k * 0.1, h));
  }
  P.push(part(cyl(0, 0, 0, 12, 12, 150, 12), KIND.facade, GOLD, 3 * 4 + 3, 0.9, 150));
  return { parts: P, radius: 70, height: 150, lights: [] };
}

/** The classical towers north across the road: slabs with temple crowns, lit ice-white; the round arena. */
function classical(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const towers: [number, number, number, number, number, number][] = [
    // x, z, length, depth, height, yaw
    [0, 10, 76, 24, 118, 0.15],
    [-90, -70, 66, 22, 112, 0.6],
    [60, -60, 54, 20, 92, -0.3],
    [-130, 20, 56, 22, 104, 0.05],
  ];
  if (lite) towers.length = 3;
  towers.forEach(([x, z, l, d, h, yaw], i) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(part(boxAt(0, 0, 0, l, h, d), KIND.facade, ICE, 2 * 4 + (i % 4), 0.17 + i * 0.21, h));
    parts.push(part(boxAt(0, h, 0, l * 0.8, 8, d * 0.8), KIND.facade, [0, 0, 0], 2 * 4 + ((i + 1) % 4), 0.5, 0));
    // The pediment: a lit gable along the crown.
    const tri = new THREE.Shape([new THREE.Vector2(-d * 0.42, 0), new THREE.Vector2(d * 0.42, 0), new THREE.Vector2(0, d * 0.32)]);
    const gable = new THREE.ExtrudeGeometry(tri, { depth: l * 0.8, bevelEnabled: false }).translate(0, 0, -l * 0.4).rotateY(Math.PI / 2).translate(0, h + 8, 0);
    parts.push(part(gable, KIND.neon, ICE));
    // Columns of light up the ends.
    for (const s of [-1, 1]) parts.push(part(boxAt((s * l) / 2, 0, 0, 0.9, h, d * 0.6), KIND.neon, [0.55, 0.7, 1.3]));
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z);
    for (const p of parts) P.push(p.applyMatrix4(m));
  });
  // The arena: a drum with rings of arches.
  P.push(part(cyl(70, 0, 50, 30, 30, 28, 24, true), KIND.facade, [0, 0, 0], 0 * 4 + 2, 0.4, 0));
  for (const y of [9, 19, 27.5]) P.push(part(new THREE.TorusGeometry(30.3, 0.6, 3, 32).rotateX(Math.PI / 2).translate(70, y, 50), KIND.neon, ICE));
  P.push(part(new THREE.SphereGeometry(29, 20, 6, 0, Math.PI * 2, 0, 0.5).translate(70, 28 - 29 * Math.cos(0.5) + 0.5, 50), KIND.solid, [0.16, 0.18, 0.24]));
  return { parts: P, radius: 150, height: 130, lights: [{ type: 'halo', at: V(0, 60, 10), size: 70, color: [0.03, 0.05, 0.1] }] };
}

/** The Venetian bell tower (floodlit brick, green spire, gold angel), the resort towers behind it. */
function campanile(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const brick: C3 = [0.95, 0.5, 0.3];
  P.push(part(boxAt(0, 0, 0, 12, 58, 12), KIND.solid, brick));
  // The belfry: lit arches between corner piers.
  P.push(part(boxAt(0, 58, 0, 10.5, 10, 10.5), KIND.neon, [1.6, 1.15, 0.6]));
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) P.push(part(boxAt(sx * 5.6, 58, sz * 5.6, 2, 10, 2), KIND.solid, [0.75, 0.62, 0.48]));
  P.push(part(boxAt(0, 68, 0, 13, 2, 13), KIND.solid, [0.75, 0.62, 0.48]));
  P.push(part(boxAt(0, 70, 0, 11, 7, 11), KIND.solid, brick));
  P.push(part(pyramid(0, 77, 0, 6, 20), KIND.solid, [0.3, 0.55, 0.42]));
  P.push(part(new THREE.OctahedronGeometry(1.2, 0).scale(0.7, 1.6, 0.7).translate(0, 98.5, 0), KIND.neon, GOLD_HOT));
  // The resort's towers behind: a three-winged hotel and a taller stepped one, warm rooms.
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI * 2) / 3 + 0.5;
    const g = boxAt(0, 0, 26, 18, 140, 52).rotateY(a).translate(150, 0, -100);
    P.push(part(g, KIND.facade, [1.6, 1.0, 0.55], 0 * 4 + k, 0.3 + k * 0.2, 140));
  }
  if (!lite) {
    P.push(part(boxAt(170, 0, -230, 40, 170, 30), KIND.facade, [1.7, 1.1, 0.55], 0 * 4 + 3, 0.71, 170));
    P.push(part(boxAt(170, 170, -230, 26, 18, 20), KIND.facade, [1.7, 1.1, 0.55], 2 * 4 + 0, 0.12, 188));
  }
  return { parts: P, radius: 110, height: 190, lights: [{ type: 'halo', at: V(0, 60, 0), size: 26, color: [0.18, 0.1, 0.04] }] };
}

/** A curved slab tower of bronze glass with a lit top edge (concave side to local west). */
function curvedGold(h: number, seed: number): Model {
  const P: THREE.BufferGeometry[] = [];
  const R = 70,
    T = 18,
    a0 = -0.55,
    a1 = 0.55;
  const sh = new THREE.Shape();
  sh.absarc(-R, 0, R, a0, a1, false);
  sh.absarc(-R, 0, R - T, a1, a0, true);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 16 });
  g.rotateX(-Math.PI / 2);
  P.push(part(g, KIND.facade, GOLD, 3 * 4 + (seed % 4), 0.3 + seed * 0.17, 0));
  const cap = new THREE.ExtrudeGeometry(sh, { depth: 2.2, bevelEnabled: false, curveSegments: 16 });
  cap.rotateX(-Math.PI / 2).translate(0, h, 0);
  P.push(part(cap, KIND.neon, GOLD_HOT));
  return { parts: P, radius: 50, height: h, lights: [{ type: 'halo', at: V(-6, h * 0.5, 0), size: h * 0.45, color: [0.12, 0.07, 0.02] }] };
}

/** The giant observation wheel (158 m across, 167 m high): LED rim, cable spokes, cabins. */
function bigWheel(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  const r = 79,
    hub = 88;
  const angled = (g: THREE.BufferGeometry, kind: number, col: C3) => {
    const t = part(g, kind, col);
    const pos = t.attributes.position,
      info = t.attributes.aInfo;
    for (let i = 0; i < pos.count; i++) {
      const a = Math.atan2(pos.getY(i) - hub, pos.getX(i));
      info.setY(i, Math.cos(a));
      info.setW(i, Math.sin(a));
    }
    return t;
  };
  P.push(angled(new THREE.TorusGeometry(r, 1.4, 4, lite ? 64 : 96).translate(0, hub, 0), KIND.wheel, [1, 1, 1]));
  P.push(angled(new THREE.TorusGeometry(r - 5, 0.8, 3, lite ? 48 : 72).translate(0, hub, 0), KIND.wheel, [0.6, 0.6, 0.6]));
  const spokes = lite ? 16 : 28;
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    P.push(part(member(V(Math.cos(a) * 4, hub, 2), V(Math.cos(a) * (r - 4), hub + Math.sin(a) * (r - 4), 0), 0.35, 3), KIND.neon, [0.55, 0.6, 0.8]));
    P.push(part(member(V(Math.cos(a) * 4, hub, -2), V(Math.cos(a + 0.05) * (r - 4), hub + Math.sin(a + 0.05) * (r - 4), 0), 0.35, 3), KIND.neon, [0.55, 0.6, 0.8]));
  }
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    P.push(angled(new THREE.IcosahedronGeometry(3.4, 0).scale(1.3, 1, 1).translate(Math.cos(a) * (r + 3.5), hub + Math.sin(a) * (r + 3.5), 0), KIND.wheel, [1.4, 1.4, 1.4]));
  }
  P.push(part(new THREE.CylinderGeometry(4, 4, 6, 10).rotateX(Math.PI / 2).translate(0, hub, 0), KIND.neon, WHITE));
  // The legs: a slanted pair from the hub down to one side, and the terminal at their feet.
  for (const s of [-1, 1]) P.push(part(member(V(s * 34, 0, 26), V(s * 2, hub, 3), 2.2, 6, 1.6), KIND.solid, [0.3, 0.32, 0.38]));
  P.push(part(boxAt(0, 0, 18, 70, 9, 22), KIND.facade, ICE, 1 * 4 + 1, 0.4, 9));
  return { parts: P, radius: 70, height: 167, lights: [{ type: 'halo', at: V(0, hub, 0), size: 6, color: [1, 1, 1.2] }] };
}

/** The LED orb behind the Strip: 157 m across, 112 m high, drifting colour. */
function orb(lite: boolean): Model {
  const r = 78.5;
  const cy = 112 - r;
  const thetaMax = Math.acos(-cy / r);
  const g = new THREE.SphereGeometry(r, lite ? 28 : 44, lite ? 16 : 24, 0, Math.PI * 2, 0, thetaMax).translate(0, cy, 0);
  return { parts: [part(g, KIND.led, [1, 1, 1], 0, 0, cy)], radius: 90, height: 112, lights: [{ type: 'halo', at: V(0, cy + 20, 0), size: 190, color: [0.25, 0.25, 0.25], led: true }] };
}

/** The tower at the north end (350 m): three-legged shaft, the pod, the mast and its beacon. */
function needleTower(lite: boolean): Model {
  const P: THREE.BufferGeometry[] = [];
  P.push(part(cyl(0, 0, 0, 5, 8, 258, 10), KIND.solid, [0.3, 0.3, 0.36]));
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    const c = Math.cos(a),
      s = Math.sin(a);
    // The legs: buttresses splayed at the foot, merging into the shaft.
    P.push(part(member(V(c * 18, 0, s * 18), V(c * 6.5, 240, s * 6.5), 3.2, 4, 1.8), KIND.solid, [0.34, 0.34, 0.42]));
    // Light strips up each leg.
    P.push(part(member(V(c * 19.6, 2, s * 19.6), V(c * 8.2, 244, s * 8.2), 0.75, 3), KIND.neon, [1.1, 1.25, 1.6]));
  }
  // The pod: an inverted bowl, two lit decks of windows, the roof.
  P.push(part(cyl(0, 250, 0, 24, 9, 14, 24), KIND.solid, [0.1, 0.1, 0.13]));
  P.push(part(cyl(0, 264, 0, 25, 25, 9, 24, true), KIND.facade, [0, 0, 0], 1 * 4 + 1, 0.2, 0));
  P.push(part(new THREE.TorusGeometry(25.4, 0.8, 4, 40).rotateX(Math.PI / 2).translate(0, 264.5, 0), KIND.neon, [0.4, 0.95, 1.7]));
  P.push(part(cyl(0, 273, 0, 22, 25, 3, 24), KIND.solid, [0.1, 0.1, 0.12]));
  P.push(part(cyl(0, 276, 0, 21, 21, 7, 24, true), KIND.facade, [0, 0, 0], 2 * 4 + 1, 0.6, 0));
  P.push(part(new THREE.TorusGeometry(21.4, 0.7, 4, 40).rotateX(Math.PI / 2).translate(0, 283, 0), KIND.neon, [1.5, 1.4, 1.6]));
  P.push(part(cyl(0, 283, 0, 12, 21, 5, 24), KIND.solid, [0.12, 0.12, 0.15]));
  // The mast with its ride, lit, and the beacon.
  P.push(part(cyl(0, 288, 0, 2, 3.4, 58, 6), KIND.solid, [0.1, 0.1, 0.12]));
  if (!lite) for (let y = 296; y < 346; y += 8) P.push(part(new THREE.TorusGeometry(3.4, 0.45, 3, 10).rotateX(Math.PI / 2).translate(0, y, 0), KIND.neon, [1.4, 1.3, 1.6]));
  P.push(part(new THREE.SphereGeometry(1.8, 8, 6).translate(0, 349, 0), KIND.neon, [3, 0.25, 0.2]));
  return {
    parts: P,
    radius: 40,
    height: 350,
    lights: [
      { type: 'halo', at: V(0, 349, 0), size: 10, color: [2.4, 0.2, 0.15], blink: 1.2 },
      { type: 'halo', at: V(0, 270, 0), size: 60, color: [0.1, 0.2, 0.34] },
      // Points of light up the legs, round the pod's two decks and up the mast: from kilometres
      // away the members themselves are thinner than a pixel.
      ...[0, 1, 2].flatMap((k) => {
        const a = (k / 3) * Math.PI * 2 + 0.3;
        return dots(V(Math.cos(a) * 19.6, 6, Math.sin(a) * 19.6), V(Math.cos(a) * 8.2, 244, Math.sin(a) * 8.2), lite ? 8 : 14, 2.2, [0.9, 1.0, 1.35]);
      }),
      ...ringDots(264.5, 25.6, lite ? 14 : 24, 2.4, [0.5, 1.1, 1.8]),
      ...ringDots(283, 21.6, lite ? 12 : 20, 2.2, [1.3, 1.25, 1.5]),
      ...dots(V(0, 292, 0), V(0, 344, 0), lite ? 4 : 7, 2, [1.3, 1.2, 1.5]),
    ],
  };
}

/** Twin glass towers just south of the hotel, with lit vertical edges. */
function twinGlass(): Model {
  const P: THREE.BufferGeometry[] = [];
  for (const [x, z, h] of [[0, -22, 184], [8, 26, 178]] as const) {
    P.push(part(boxAt(x, 0, z, 34, h, 26), KIND.facade, [0.6, 0.8, 1.6], 1 * 4 + ((x + z) & 3), 0.3, h));
    for (const s of [-1, 1]) P.push(part(boxAt(x + s * 17, 0, z - 13, 0.8, h, 0.8), KIND.neon, [0.6, 0.7, 1.4]));
  }
  return { parts: P, radius: 50, height: 184, lights: [] };
}

// --- Placement ---------------------------------------------------------------------------

/** Real bearings (degrees from north) and distances (metres) from the hotel, and the model scale. */
interface Site {
  model: (lite: boolean) => Model;
  bearing: number;
  dist: number;
  scale: number;
  /** Extra turn of the model (radians, about its foot), after facing it to the frame. */
  turn?: number;
  /** Turn the model so its local west / +z faces back toward the hotel. */
  face?: 'west' | 'z';
}

const SITES: Site[] = [
  { model: eiffel, bearing: 94, dist: 380, scale: 0.72 },
  { model: balloon, bearing: 101, dist: 372, scale: 0.85 },
  { model: parisHotel, bearing: 82, dist: 470, scale: 0.85, turn: 0.1 },
  { model: twinGlass, bearing: 142, dist: 330, scale: 0.8 },
  { model: classical, bearing: 0, dist: 430, scale: 0.8 },
  { model: bigWheel, bearing: 46, dist: 790, scale: 0.85, face: 'z' },
  { model: campanile, bearing: 33, dist: 1150, scale: 0.95 },
  { model: orb, bearing: 55, dist: 1580, scale: 1.0 },
  { model: (lite) => curvedGold(187, 0), bearing: 32, dist: 1800, scale: 0.95, face: 'west' },
  { model: (lite) => curvedGold(192, 1), bearing: 30, dist: 2100, scale: 0.95, face: 'west', turn: 0.4 },
  { model: manhattan, bearing: 171, dist: 1180, scale: 1.0 },
  { model: castle, bearing: 176, dist: 1560, scale: 1.0 },
  { model: pyramidHotel, bearing: 179, dist: 1910, scale: 1.35 },
  { model: goldY, bearing: 181, dist: 2420, scale: 1.0 },
  { model: needleTower, bearing: 24, dist: 4240, scale: 1.0 },
];

/** How a city's frame relates to the map: where the hotel is, and which way is east. */
export interface Frame {
  origin: THREE.Vector2;
  /** Turn (radians about +y) from the map frame (x east, z south) to the scene's. */
  rot: number;
}
/** Map distances to scene distances. */
export const DIST_K = 0.55;

/** Scene (x, z) of a point `east`, `south` metres (map) from the hotel, already shrunk. */
export function mapToScene(f: Frame, east: number, south: number): [number, number] {
  const c = Math.cos(f.rot),
    s = Math.sin(f.rot);
  return [f.origin.x + east * c + south * s, f.origin.y - east * s + south * c];
}
export function bearingToScene(f: Frame, bearingDeg: number, dist: number): [number, number] {
  const b = THREE.MathUtils.degToRad(bearingDeg);
  return mapToScene(f, Math.sin(b) * dist, -Math.cos(b) * dist);
}

export interface Placed {
  x: number;
  z: number;
  /** Keep-out radius for generic towers (scene metres). */
  radius: number;
  height: number;
}

/**
 * Builds every landmark into `out` (city-attribute geometries in scene space) and returns
 * the additive lights (scene space) and where each one stands.
 */
export function buildLandmarks(G: number, f: Frame, lite: boolean, out: THREE.BufferGeometry[]): { lights: Light[]; placed: Placed[] } {
  const lights: Light[] = [];
  const placed: Placed[] = [];
  for (const s of SITES) {
    const m = s.model(lite);
    const [x, z] = bearingToScene(f, s.bearing, s.dist * DIST_K);
    const b = THREE.MathUtils.degToRad(s.bearing);
    let yaw = s.turn ?? 0;
    if (s.face === 'west') yaw += Math.PI / 2 - b;
    if (s.face === 'z') yaw += -b;
    const mat = new THREE.Matrix4()
      .makeTranslation(x, G, z)
      .multiply(new THREE.Matrix4().makeRotationY(f.rot + yaw))
      .multiply(new THREE.Matrix4().makeScale(s.scale, s.scale, s.scale));
    for (const g of m.parts) {
      g.applyMatrix4(mat);
      out.push(g);
    }
    for (const l of m.lights) {
      if (l.type === 'halo') lights.push({ ...l, at: l.at.clone().applyMatrix4(mat), size: l.size * s.scale });
      else if (l.type === 'beam') lights.push({ ...l, at: l.at.clone().applyMatrix4(mat), to: l.to.clone().applyMatrix4(mat), width: l.width * s.scale });
    }
    placed.push({ x, z, radius: m.radius * s.scale, height: m.height * s.scale });
  }
  return { lights, placed };
}

/** The Strip's line on the map (east, north metres from the hotel), south end to the north tower. */
const STRIP_LINE: [number, number][] = [
  [330, -2700],
  [300, -1200],
  [280, 0],
  [330, 900],
  [560, 1800],
  [950, 2800],
  [1500, 3700],
  [1750, 4100],
];

/** Spots along the Strip (scene x, z), 90–350 m (map) either side of it and at least `minDist` (map) from the hotel, for generic towers. */
export function stripSpots(f: Frame, rnd: () => number, step: number, minDist: number): { x: number; z: number; far: number }[] {
  const out: { x: number; z: number; far: number }[] = [];
  for (let i = 0; i < STRIP_LINE.length - 1; i++) {
    const [e0, n0] = STRIP_LINE[i],
      [e1, n1] = STRIP_LINE[i + 1];
    const len = Math.hypot(e1 - e0, n1 - n0);
    const te = (e1 - e0) / len,
      tn = (n1 - n0) / len;
    for (let d = 0; d < len; d += step * (0.6 + rnd() * 0.8)) {
      const side = rnd() < 0.5 ? -1 : 1;
      const off = side * (90 + rnd() * 260);
      const e = e0 + te * d + tn * off,
        n = n0 + tn * d - te * off;
      const far = Math.hypot(e, n);
      if (far < minDist) continue;
      const [x, z] = mapToScene(f, e * DIST_K, -n * DIST_K);
      out.push({ x, z, far: far * DIST_K });
    }
  }
  return out;
}

/**
 * The horizon: mountain ridges (into `out`, city attributes), the warm light dome over the
 * valley and, unless lite, aircraft coming down toward the airport to the south-east.
 */
export function buildHorizon(G: number, f: Frame, lite: boolean, out: THREE.BufferGeometry[], lights: Light[]): void {
  const R = 3000;
  const seg = lite ? 72 : 144;
  // Elevation (degrees) of the ridge line by bearing: the Spring Mountains west, Frenchman
  // Mountain east, lower ranges north and south.
  const ridge = (bDeg: number) => {
    const b = ((bDeg % 360) + 360) % 360;
    const bump = (c: number, w: number, h: number) => {
      let d = Math.abs(b - c);
      d = Math.min(d, 360 - d);
      return h * Math.exp(-(d * d) / (2 * w * w));
    };
    const n = Math.sin(b * 0.31) * 0.25 + Math.sin(b * 0.83 + 1.3) * 0.18 + Math.sin(b * 2.1 + 0.4) * 0.09;
    return 0.6 + n + bump(275, 38, 2.4) + bump(250, 10, 1.1) + bump(300, 8, 0.9) + bump(70, 9, 2.6) + bump(82, 14, 1.0) + bump(0, 30, 0.8) + bump(160, 25, 0.7);
  };
  const pos: number[] = [];
  for (let i = 0; i < seg; i++) {
    const b0 = (i / seg) * 360,
      b1 = ((i + 1) / seg) * 360;
    const [x0, z0] = bearingToScene(f, b0, R),
      [x1, z1] = bearingToScene(f, b1, R);
    const h0 = G + R * Math.tan(THREE.MathUtils.degToRad(ridge(b0))),
      h1 = G + R * Math.tan(THREE.MathUtils.degToRad(ridge(b1)));
    const y0 = G - 40;
    // Facing in (toward the hotel).
    pos.push(x0, y0, z0, x1, y0, z1, x1, h1, z1, x0, y0, z0, x1, h1, z1, x0, h0, z0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // Wind it to face the centre whichever way the frame is turned.
  const a = new THREE.Vector3().fromArray(pos, 0),
    b = new THREE.Vector3().fromArray(pos, 3),
    c = new THREE.Vector3().fromArray(pos, 6);
  const nrm = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
  const toC = new THREE.Vector3(f.origin.x - a.x, 0, f.origin.y - a.z);
  if (nrm.dot(toC) < 0) {
    const p = g.attributes.position.array as Float32Array;
    for (let i = 0; i < p.length; i += 9)
      for (let k = 0; k < 3; k++) {
        const t = p[i + 3 + k];
        p[i + 3 + k] = p[i + 6 + k];
        p[i + 6 + k] = t;
      }
    g.computeVertexNormals();
  }
  out.push(part(g, KIND.mountain, [0.012, 0.01, 0.018]));
  // The city's glow over the valley, behind the ridges: warm, strongest up and down the Strip.
  lights.push({ type: 'band', center: new THREE.Vector3(f.origin.x, G - 60, f.origin.y), radius: R + 400, height: (R + 400) * Math.tan(THREE.MathUtils.degToRad(10)), color: [0.42, 0.22, 0.1], seg: lite ? 48 : 96 });
  // The aircraft: a landing light and a red beacon each, gliding down toward the airport.
  if (!lite) {
    const [ax, az] = bearingToScene(f, 150, 3700 * DIST_K);
    for (let k = 0; k < 3; k++) {
      const [sx, sz] = bearingToScene(f, 110 + k * 9, 2900 - k * 200);
      const start = new THREE.Vector3(sx, G + 520 - k * 60, sz),
        end = new THREE.Vector3(ax, G + 30, az);
      const period = 70 + k * 9,
        phase = k * 0.33;
      lights.push({ type: 'mover', at: start, to: end, size: 2.2, color: [2.2, 2.1, 1.9], period, phase, blink: false });
      const up3 = new THREE.Vector3(0, 3, 0);
      lights.push({ type: 'mover', at: start.clone().add(up3), to: end.clone().add(up3), size: 1.4, color: [2.4, 0.25, 0.2], period, phase, blink: true });
    }
  }
}

// --- The additive pass -------------------------------------------------------------------

/**
 * Depth only: pulls anything past ~300 m back inside the far plane (400 m) along its line of
 * sight, so the picture is unchanged. The curve bends smoothly (no kink: depth is interpolated
 * per vertex, and the ground is tiled finer where it bends) and keeps a long gentle tail so
 * things kilometres apart still sort: d -> 300 + 0.97·40·(1 − e^(−x/40)) + 0.0215·2500·(1 − e^(−x/2500)), x = d − 300.
 */
export const COMPRESS_GLSL = /* glsl */ `
  vec4 compressView(vec4 mv) {
    float d = length(mv.xyz);
    if (d > 300.0) {
      float x = d - 300.0;
      mv.xyz *= (300.0 + 38.8 * (1.0 - exp(-x / 40.0)) + 53.75 * (1.0 - exp(-x / 2500.0))) / d;
    }
    return mv;
  }`;

/** The orb's colour show (shared by its surface and its glow): slow gradients, never a picture. */
export const LED_GLSL = /* glsl */ `
  vec3 ledPal(float t) { return 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + t)); }
  vec3 ledColor(vec3 n, float time) {
    float phase = time * 0.025;
    float mode = mod(floor(time / 24.0), 3.0);
    float az = atan(n.z, n.x) / 6.2831;
    float u;
    if (mode < 0.5) u = n.y * 0.45 + phase;                       // vertical gradient
    else if (mode < 1.5) u = az + n.y * 0.3 + phase * 2.0;          // a slow swirl
    else u = sin(n.y * 6.0 - time * 0.6) * 0.12 + phase + az * 0.2; // rippling bands
    vec3 c = ledPal(u);
    return c * c * 1.5 + 0.06;
  }`;

/** One additive mesh for every halo, beam and aircraft light (one draw). */
export function lightsMesh(lights: Light[], time: { value: number }, haze: { near: number; far: number }, f: Frame): THREE.Mesh | null {
  // Where north lies round the band (its angle is atan2(z, x) in the scene).
  const [nx, nz] = mapToScene({ origin: new THREE.Vector2(0, 0), rot: f.rot }, 0, -1);
  const stripAngle = -Math.atan2(nz, nx);
  if (!lights.length) return null;
  const pos: number[] = [],
    end: number[] = [],
    corner: number[] = [],
    info: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  let v = 0;
  for (const l of lights) {
    if (l.type === 'band') {
      for (let i = 0; i < l.seg; i++) {
        const a0 = (i / l.seg) * Math.PI * 2,
          a1 = ((i + 1) / l.seg) * Math.PI * 2;
        const c = l.center;
        const ring: [number, number, number][] = [
          [a0, 0, 0],
          [a1, 0, 1],
          [a1, 1, 1],
          [a0, 1, 0],
        ];
        for (const [a, up, k] of ring) {
          pos.push(c.x + Math.cos(a) * l.radius, c.y + up * l.height, c.z + Math.sin(a) * l.radius);
          end.push(0, 0, 0);
          // x: the angle round (0..1, for the brightness along the Strip), y: up the band.
          corner.push((i + k) / l.seg, up);
          info.push(2, 0, 0, 0);
          col.push(...l.color);
        }
        idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
        v += 4;
      }
      continue;
    }
    const to = l.type === 'halo' ? l.at : l.to;
    const kind = l.type === 'beam' ? 1 : l.type === 'mover' ? 3 : l.led ? 4 : 0;
    const size = l.type === 'beam' ? l.width : l.size;
    // Halo: blink period (0 steady). Mover: flight time, negative for the blinking beacon.
    const w = l.type === 'halo' ? (l.blink ?? 0) : l.type === 'mover' ? (l.blink ? -l.period : l.period) : 0;
    const seed = l.type === 'mover' ? l.phase : (v * 0.618) % 1;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(l.at.x, l.at.y, l.at.z);
      end.push(to.x, to.y, to.z);
      corner.push(cx, cy);
      info.push(kind, size, seed, w);
      col.push(...l.color);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aEnd', new THREE.Float32BufferAttribute(end, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uHazeNear: { value: haze.near }, uHazeFar: { value: haze.far }, uStripAngle: { value: stripAngle } },
    vertexShader: /* glsl */ `
      attribute vec3 aEnd;
      attribute vec2 aCorner;
      attribute vec4 aInfo;   // kind (0 halo, 1 beam, 3 moving light, 4 orb glow), size, seed, blink period / flight time
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uHazeNear;
      uniform float uHazeFar;
      varying vec2 vCorner;
      varying vec3 vColor;
      varying float vAlong;
      varying float vGain;
      varying float vLed;
      ${COMPRESS_GLSL}
      void main() {
        float kind = aInfo.x;
        vec3 p = position;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vGain = 1.0;
        vAlong = -1.0;
        if (kind > 0.5 && kind < 1.5) {
          // A vertical shaft of light, turned to face you about its own axis.
          float t = aCorner.y * 0.5 + 0.5;
          vec3 axis = aEnd - position;
          vec3 at = position + axis * t * t * t;
          vec3 side = normalize(cross(normalize(axis), cameraPosition - at));
          float d = distance(cameraPosition, at);
          p = at + side * aCorner.x * max(aInfo.y * (1.0 + t * 6.0), d * 0.0016);
          vAlong = t;
        } else {
          if (kind > 2.5 && kind < 3.5) {
            // Gliding down the approach; fades in and out at the ends of the run.
            float f = fract(uTime / abs(aInfo.w) + aInfo.z);
            p = mix(position, aEnd, f);
            vGain = smoothstep(0.0, 0.08, f) * smoothstep(1.0, 0.9, f);
            // The red one blinks.
            if (aInfo.w < 0.0) vGain *= step(0.8, fract(uTime * 1.1));
          } else if (aInfo.w > 0.0) {
            vGain = 0.55 + 0.45 * sin(uTime * 6.2831 / aInfo.w);
          }
          float d = distance(cameraPosition, p);
          float s = max(aInfo.y, d * (kind > 2.5 && kind < 3.5 ? 0.0035 : 0.0022));
          p += (right * aCorner.x + up * aCorner.y) * s;
        }
        vLed = kind > 3.5 ? 1.0 : 0.0;
        if (kind > 1.5 && kind < 2.5) { p = position; vLed = 2.0; vGain = 1.0; }
        vCorner = aCorner;
        vColor = aColor;
        float d0 = distance(cameraPosition, position);
        vGain *= 1.0 - 0.45 * smoothstep(uHazeNear, uHazeFar * 3.0, d0);
        gl_Position = projectionMatrix * compressView(viewMatrix * vec4(p, 1.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uStripAngle;
      varying vec2 vCorner;
      varying vec3 vColor;
      varying float vAlong;
      varying float vGain;
      varying float vLed;
      ${LED_GLSL}
      void main() {
        vec3 c;
        if (vLed > 1.5) {
          // The horizon glow: fades up the sky; brightest along the Strip, which runs north-south.
          float along = pow(abs(cos(vCorner.x * 6.2831 + uStripAngle)), 6.0);
          c = vColor * pow(1.0 - vCorner.y, 3.0) * (0.55 + 0.7 * along);
        } else if (vAlong >= 0.0) {
          float x = abs(vCorner.x);
          float core = exp(-x * x * 18.0) + exp(-x * x * 3.0) * 0.18;
          c = vColor * core * mix(1.0, 0.25, vAlong) * smoothstep(1.0, 0.7, vAlong);
        } else {
          float r2 = dot(vCorner, vCorner);
          float a = exp(-r2 * 5.0) + exp(-r2 * 18.0) * 1.4;
          c = vColor * a * smoothstep(1.0, 0.8, sqrt(r2));
          // The orb's glow takes its colour.
          if (vLed > 0.5) c = ledColor(normalize(vec3(0.3, 0.4, 1.0)), uTime) * vColor * exp(-r2 * 3.5) * smoothstep(1.0, 0.7, sqrt(r2));
        }
        gl_FragColor = vec4(c * vGain, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.name = 'skyline-lights';
  return mesh;
}
