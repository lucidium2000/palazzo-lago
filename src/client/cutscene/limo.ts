import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * The opening's stretch limo: a modern black stretch (a Town Car / sedan
 * stretch, no badges) built to real proportions. 9 m long, 2 m wide, 1.70 m
 * to the top of the roof (a stock sedan is 1.5 m: limo builders raise the roof
 * ~15–20 cm so people can sit up in the back, and our tallest passenger needs
 * the metre of headroom), 0.70 m wheels in proper arches near the ends (1.0 m
 * front overhang, 1.2 m rear: a 6.8 m wheelbase), a 1.45 m hood, a raked
 * windscreen, a long flat roof, a short trunk deck, side glass the length of
 * the cabin with B, mid, door and wide formal C pillars, a chrome beltline and
 * side molding, door seams, mirrors, grille, head and tail lights, tinted
 * glass. Glossy clearcoat black paint, chrome.
 *
 * The body and the glasshouse are lofts: a cross-section (rounded at the
 * shoulders and sills, tumbling home toward the roof) swept along the car
 * through stations at every break (the arches, the hood, the door). Each face
 * is paint, glass, or the curb-side rear door's (which swings open at the
 * end). From inside the shell's faces are back-facing (unseen): the cabin is
 * its own trim: carpet, door cards, an oxblood leather rear bench and a facing
 * bench 1.9 m back to back (knees ≥ 0.6 m apart), a side bench and a bar,
 * a partition with an open window to the driver, LED strips (magenta up top,
 * cyan along the floor), a starlit headliner.
 *
 * Cheap: every part of one material merged into one mesh (about twenty
 * draws), no real lights (emissive only), shadows off; shown only during the
 * opening.
 *
 * Car frame: +z forward, +x to the car's LEFT (Object3D.rotation.y = yaw
 * turns +z to the heading: atan2(dx, dz)), y up from the road. Seats (and
 * where everyone sits) are in SEATS.
 */

/**
 * The cabin floor (carpet top) above the road, and the benches' cushion tops:
 * 0.47 m over the floor. A real seat is 0.40–0.45 m; these bodies' shins are
 * long (0.49–0.51 m knee to ankle against a real 1.8 m man's 0.43), so the
 * cushion is as high as their knees: thighs level along it, knees bent a
 * little past square (97–99°), feet flat.
 */
export const FLOOR_Y = 0.16;
export const SEAT_TOP = 0.63;
/** The driver's seat (0.43 m: his legs reach out to the pedals, knees ~105°). */
export const DRIVER_TOP = 0.59;
/** The headliner (the cabin's ceiling): 1.02 m over the cushions (the tallest of the boys has 3 cm to spare). */
export const HEADLINER = 1.65;

/** Overall size and the main stations along the car (z, m). */
export const LIMO = {
  len: 9.0,
  wid: 2.0,
  /** Top of the roof (its crown). */
  roof: 1.7,
  front: 4.5,
  rear: -4.5,
  /** Wheels: radius, axles, track (centre to centre). */
  wheelR: 0.35,
  axleF: 3.5,
  axleR: -3.3,
  track: 1.7,
  /** Arch radius (cut round the wheel). */
  archR: 0.4,
  /** The hood runs from its leading edge back to the cowl (the windscreen's foot). */
  hoodEdge: 4.4,
  cowl: 2.95,
  /** The roof's flat run, between the windscreen's head and the rear window's. */
  roofF: 2.0,
  roofR: -2.95,
  /** The trunk deck, from the foot of the rear window back to the tail. */
  deck: -3.7,
  deckEnd: -4.38,
  /** The beltline (bottom of the side glass), front and back. */
  beltF: 1.02,
  beltR: 1.05,
} as const;

/** The benches: their backrests' faces (at cushion height) and cushion fronts (z), and width. */
export const BENCH = {
  rear: { face: -2.66, front: -2.22 },
  facing: { face: -0.84, front: -1.28 },
  width: 1.76,
} as const;

export interface Seat {
  /** Hip joints over (x, z), car frame; facing yaw (0 forward, π back). */
  x: number;
  z: number;
  yaw: number;
  /** The cushion's top (y). */
  top: number;
  /** The thighs' slope down from the hips to the knees (degrees). */
  pitch: number;
  /** The knees' bend (interior angle, degrees: 90 is a vertical shin under a level thigh), kept within [min, max]. */
  knee: readonly [number, number];
  /** Your eyes (your seat only). */
  eye?: number;
  eyeZ?: number;
}

/** Where everyone sits (car frame). */
export const SEATS = {
  /** You: the rear bench, curb side (the car's right: −x), by the door that opens. Your eyes at (x, eye, eyeZ). */
  you: { x: -0.45, z: -2.56, yaw: 0, top: SEAT_TOP, pitch: 2, knee: [92, 108], eye: SEAT_TOP + 0.8, eyeZ: -2.5 },
  Dev: { x: 0.45, z: -2.56, yaw: 0, top: SEAT_TOP, pitch: 2, knee: [92, 108] },
  /** The facing bench: Rocco across from you, Mikey across from Dev (1.62 m hip to hip). */
  Rocco: { x: -0.45, z: -0.94, yaw: Math.PI, top: SEAT_TOP, pitch: 2, knee: [92, 108] },
  Mikey: { x: 0.45, z: -0.94, yaw: Math.PI, top: SEAT_TOP, pitch: 2, knee: [92, 108] },
  /** Left-hand drive: the car's left (+x). His feet reach for the pedals. */
  driver: { x: 0.4, z: 1.5, yaw: 0, top: DRIVER_TOP, pitch: 0, knee: [100, 110] },
} as const satisfies Record<string, Seat>;
export type SeatName = keyof typeof SEATS;

/** The steering wheel: its centre (car frame), radius, and tilt (rad: its top leans forward, its face up toward the driver). */
export const WHEEL = { x: SEATS.driver.x, y: 1.0, z: 2.06, r: 0.185, tilt: 0.45 } as const;

/** The curb-side rear door: its hinge (front edge, car frame), its length, and how far it swings open (rad). */
export const DOOR = { x: -LIMO.wid / 2, z: -1.22, len: 1.14, open: 1.15 } as const;

const W = LIMO.wid / 2;
const DOOR_REAR = DOOR.z - DOOR.len;

type Parts = Map<THREE.Material, THREE.BufferGeometry[]>;

function push(parts: Parts, m: THREE.Material, g: THREE.BufferGeometry) {
  let list = parts.get(m);
  if (!list) parts.set(m, (list = []));
  list.push(g);
}

function box(parts: Parts, m: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  push(parts, m, g);
}

/** A soft-edged box (cushions, the bar, the dash). */
function rbox(parts: Parts, m: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, r = 0.03, rx = 0) {
  const g = new RoundedBoxGeometry(sx, sy, sz, 2, Math.min(r, sx / 2 - 1e-3, sy / 2 - 1e-3, sz / 2 - 1e-3));
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  push(parts, m, g);
}

/** Piecewise linear through (z, v) keys (sorted by z). */
function keyed(keys: readonly (readonly [number, number])[], z: number): number {
  if (z <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [z1, v1] = keys[i];
    if (z <= z1) {
      const [z0, v0] = keys[i - 1];
      return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  }
  return keys[keys.length - 1][1];
}

// ---- the body's profile along the car ------------------------------------------------------------

/** Top of the lower body (bumpers, the hood, the beltline, the trunk) along z. */
const TOP_KEYS = [
  [-4.5, 0.62],
  [-4.46, 0.9],
  [-4.38, 1.0],
  [-4.3, 1.02],
  [LIMO.deck, LIMO.beltR],
  [LIMO.cowl, LIMO.beltF],
  [3.8, 0.97],
  [LIMO.hoodEdge, 0.9],
  [4.46, 0.84],
  [4.5, 0.66],
] as const;

/** The glasshouse's top (windscreen, roof, rear window) along z. */
const GLASS_KEYS = [
  [LIMO.deck, LIMO.beltR + 0.012],
  [-3.5, 1.25],
  [-3.25, 1.48],
  [-3.05, 1.63],
  [LIMO.roofR, 1.675],
  [LIMO.roofF, 1.675],
  [2.12, 1.65],
  [2.3, 1.555],
  [2.6, 1.33],
  [LIMO.cowl, LIMO.beltF + 0.012],
] as const;

/** Half-width (plan view: the nose and tail round off). */
function halfW(z: number): number {
  const a = Math.abs(z);
  if (a <= 4.15) return W;
  const k = Math.min(1, (a - 4.15) / 0.36);
  return 0.92 + (W - 0.92) * Math.sqrt(Math.max(0, 1 - k * k));
}

/** The bottom of the body (rocker, bumpers), not counting the arches. */
function baseBottom(z: number): number {
  if (z > 4.2) return 0.13 + ((z - 4.2) / 0.3) * 0.09;
  if (z < -4.2) return 0.13 + ((-4.2 - z) / 0.3) * 0.13;
  return 0.13;
}

/** The arch over a wheel at this z (its top's height), or null. */
function archAt(z: number): number | null {
  for (const za of [LIMO.axleF, LIMO.axleR]) {
    const d = z - za;
    if (Math.abs(d) < LIMO.archR - 1e-6) return LIMO.wheelR + Math.sqrt(LIMO.archR * LIMO.archR - d * d);
  }
  return null;
}

/** The lower body's top is open over the cabin (the glass sits on the sills). */
const openTop = (z: number) => z > LIMO.deck + 1e-6 && z < LIMO.cowl - 1e-6;

/** Crown of the hood and trunk lid. */
const crownAt = (z: number) => (z >= LIMO.cowl && z <= LIMO.hoodEdge ? 0.035 : z <= LIMO.deck && z >= LIMO.deckEnd ? 0.02 : 0);

/** The lower body's half cross-section (x ≥ 0), top centre round to bottom centre: 14 points. */
function lowerHalf(w: number, yb: number, yt: number, crown: number): [number, number][] {
  const rt = Math.min(0.1, (yt - yb) * 0.3),
    rb = Math.min(0.06, (yt - yb) * 0.2);
  const lip = w - rt - 0.07;
  const cr = (x: number) => yt + crown * (1 - (x / (w - rt)) ** 2);
  const pts: [number, number][] = [
    [0, cr(0)],
    [lip * 0.5, cr(lip * 0.5)],
    [lip, cr(lip)],
    [w - rt, yt],
  ];
  for (let i = 1; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    pts.push([w - rt + rt * Math.sin(a), yt - rt + rt * Math.cos(a)]);
  }
  const ys = yt - rt,
    ye = yb + rb;
  pts.push([w, ys + (ye - ys) * 0.5], [w, ye]);
  for (let i = 1; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push([w - rb + rb * Math.cos(a), yb + rb - rb * Math.sin(a)]);
  }
  pts.push([0, yb]);
  return pts;
}

/** The glasshouse's half cross-section (x ≥ 0), roof centre round to the belt: 7 points. */
function glassHalf(z: number, yb: number, yg: number): [number, number][] {
  const wb = halfW(z) - 0.035,
    wr = 0.86;
  const rr = Math.max(0.004, Math.min(0.09, (yg - yb) * 0.45));
  const crown = z >= LIMO.roofR && z <= LIMO.roofF ? 0.025 : 0.012;
  const pts: [number, number][] = [
    [0, yg + crown],
    [(wr - rr) * 0.5, yg + crown * 0.75],
    [wr - rr, yg],
  ];
  for (let i = 1; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push([wr - rr + rr * Math.sin(a), yg - rr + rr * Math.cos(a)]);
  }
  pts.push([wb, yb]);
  return pts;
}

/** Side glass breaks: pillars (z ranges painted) and where the formal C pillar starts. */
const PILLARS: [number, number][] = [
  [1.18, 1.28],
  [0.0, 0.08],
  [DOOR.z - 0.08, DOOR.z],
];
const C_PILLAR = -2.42;

type Kind = 'paint' | 'glass' | 'door' | 'doorGlass' | null;

/**
 * Sweeps cross-sections (rings of [x, y], the same count each) through
 * stations along z into quads, each sorted by `kind` into its own list
 * (null: no face). Consecutive stations at the same z (a step: an arch's
 * edge) make their own patch (hard edges there). `down`: the ring runs down
 * the +x side (else up), for outward faces.
 */
function loft(
  stations: { z: number; ring: [number, number][] }[],
  closed: boolean,
  down: boolean,
  kind: (seg: number, z0: number, z1: number) => Kind,
): Map<Exclude<Kind, null>, THREE.BufferGeometry[]> {
  const out = new Map<Exclude<Kind, null>, THREE.BufferGeometry[]>();
  const n = stations[0].ring.length;
  const segs = closed ? n : n - 1;
  // Split into patches at steps.
  const patches: (typeof stations)[] = [];
  let cur: typeof stations = [stations[0]];
  for (let s = 1; s < stations.length; s++) {
    const st = stations[s];
    if (Math.abs(st.z - cur[cur.length - 1].z) < 1e-6) {
      patches.push(cur, [cur[cur.length - 1], st]);
      cur = [st];
    } else cur.push(st);
  }
  patches.push(cur);
  for (const patch of patches) {
    if (patch.length < 2) continue;
    const pos: number[] = [];
    for (const st of patch) for (const [x, y] of st.ring) pos.push(x, y, st.z);
    const byKind = new Map<Exclude<Kind, null>, number[]>();
    for (let s = 0; s < patch.length - 1; s++)
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % n;
        const a = s * n + i,
          b = s * n + j,
          c = (s + 1) * n + j,
          d = (s + 1) * n + i;
        // (No face where it has no area: a step's sides.)
        const area = (p: number, q: number, r: number) => {
          const ax = pos[q * 3] - pos[p * 3],
            ay = pos[q * 3 + 1] - pos[p * 3 + 1],
            az = pos[q * 3 + 2] - pos[p * 3 + 2];
          const bx = pos[r * 3] - pos[p * 3],
            by = pos[r * 3 + 1] - pos[p * 3 + 1],
            bz = pos[r * 3 + 2] - pos[p * 3 + 2];
          return Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
        };
        if (area(a, d, b) + area(b, d, c) < 1e-7) continue;
        const k = kind(i, patch[s].z, patch[s + 1].z);
        if (!k) continue;
        let list = byKind.get(k);
        if (!list) byKind.set(k, (list = []));
        if (down) list.push(a, d, b, b, d, c);
        else list.push(a, b, d, b, c, d);
      }
    for (const [k, idx] of byKind) {
      // Only the vertices this kind uses (its normals from its own faces: a crisp edge where it meets another).
      const remap = new Map<number, number>();
      const p: number[] = [];
      const ix = idx.map((v) => {
        let r = remap.get(v);
        if (r === undefined) {
          r = remap.size;
          remap.set(v, r);
          p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        }
        return r;
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setIndex(ix);
      g.computeVertexNormals();
      let list = out.get(k);
      if (!list) out.set(k, (list = []));
      list.push(g);
    }
  }
  return out;
}

/** A flat cap closing a ring (the bumpers' ends), facing +z (front) or −z. */
function cap(ring: [number, number][], z: number, front: boolean): THREE.BufferGeometry {
  let cy = 0;
  for (const [, y] of ring) cy += y;
  cy /= ring.length;
  const p: number[] = [0, cy, z];
  for (const [x, y] of ring) p.push(x, y, z);
  const ix: number[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = 1 + i,
      b = 1 + ((i + 1) % n);
    if (front) ix.push(0, b, a);
    else ix.push(0, a, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

/** The full ring from a half (x ≥ 0) cross-section: round the +x side, then back up the −x side. */
function fullRing(half: [number, number][]): [number, number][] {
  const r = half.map(([x, y]) => [x, y] as [number, number]);
  for (let i = half.length - 2; i >= 1; i--) r.push([-half[i][0], half[i][1]]);
  return r;
}

/** An open ring over the roof: the +x belt up, over, down to the −x belt. */
function overRing(half: [number, number][]): [number, number][] {
  const r = half
    .slice()
    .reverse()
    .map(([x, y]) => [x, y] as [number, number]);
  for (let i = 1; i < half.length; i++) r.push([-half[i][0], half[i][1]]);
  return r;
}

/** Stations along the lower body, with the arches' edges doubled (a step: the arch's vertical side). */
function lowerStations(): { z: number; ring: [number, number][] }[] {
  const zs = new Set<number>();
  for (const [z] of TOP_KEYS) zs.add(z);
  for (const s of [1, -1]) for (const a of [4.15, 4.22, 4.3, 4.36, 4.42, 4.46, 4.48]) zs.add(s * a);
  for (const za of [LIMO.axleF, LIMO.axleR]) for (let k = 1; k < 8; k++) zs.add(za - LIMO.archR * Math.cos((k / 8) * Math.PI));
  for (const z of [DOOR.z, DOOR_REAR, LIMO.cowl, LIMO.deck, 0, -2.0, 2.0]) zs.add(z);
  const edges = new Set<number>();
  for (const za of [LIMO.axleF, LIMO.axleR])
    for (const s of [-1, 1]) {
      zs.add(za + s * LIMO.archR);
      edges.add(za + s * LIMO.archR);
    }
  const sorted = [...zs].sort((a, b) => a - b);
  const out: { z: number; ring: [number, number][] }[] = [];
  const ring = (z: number, yb: number) => fullRing(lowerHalf(halfW(z), yb, keyed(TOP_KEYS, z), crownAt(z)));
  for (const z of sorted) {
    if (edges.has(z)) {
      const low = ring(z, baseBottom(z)),
        high = ring(z, LIMO.wheelR);
      // Rear edge of an arch: up into it; its front edge: back down.
      const rising = [LIMO.axleF, LIMO.axleR].some((za) => Math.abs(z - (za - LIMO.archR)) < 1e-6);
      out.push(...(rising ? [{ z, ring: low }, { z, ring: high }] : [{ z, ring: high }, { z, ring: low }]));
    } else out.push({ z, ring: ring(z, archAt(z) ?? baseBottom(z)) });
  }
  return out;
}

function glassStations(): { z: number; ring: [number, number][] }[] {
  const zs = new Set<number>();
  for (const [z] of GLASS_KEYS) zs.add(z);
  for (const [a, b] of PILLARS) zs.add(a).add(b);
  for (const z of [C_PILLAR, DOOR.z, DOOR_REAR, -3.2, -3.4, -3.6, 2.2, 2.4, 2.8]) zs.add(z);
  return [...zs]
    .sort((a, b) => a - b)
    .map((z) => {
      const yb = keyed(TOP_KEYS, z) - 0.004;
      return { z, ring: overRing(glassHalf(z, yb, keyed(GLASS_KEYS, z))) };
    });
}

function glowTex(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Colours a geometry for the one glowing (vertex-coloured, unlit) material. */
function tint(g: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** Merges parts by material (non-indexed; only the attributes the material uses). */
function mergeParts(parts: Parts, into: THREE.Object3D, names: Map<THREE.Material, string>) {
  for (const [m, list] of parts) {
    const textured = !!(m as THREE.MeshBasicMaterial).map;
    const colored = !!(m as THREE.MeshBasicMaterial).vertexColors;
    const geos = list.map((x) => {
      const g = x.index ? x.toNonIndexed() : x;
      for (const k of Object.keys(g.attributes)) if (!(k === 'position' || k === 'normal' || (k === 'uv' && textured) || (k === 'color' && colored))) g.deleteAttribute(k);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      return g;
    });
    const geo = mergeGeometries(geos, false);
    for (const x of list) x.dispose();
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, m);
    mesh.name = names.get(m) ?? '';
    if (m.transparent) mesh.renderOrder = 2;
    into.add(mesh);
  }
}

export class Limo {
  readonly group = new THREE.Group();
  /** The curb-side rear door's hinge (rotation.y opens it). */
  readonly door = new THREE.Group();
  private wheels: THREE.InstancedMesh[] = [];
  private doorK = 0;
  private doorWant = 0;
  private spin = 0;

  constructor() {
    const g = this.group;
    g.name = 'cutscene-limo';
    const paint = new THREE.MeshPhysicalMaterial({ color: 0x040507, metalness: 0.35, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.5 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.1, envMapIntensity: 1.7 });
    const black = new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.6, metalness: 0.2 });
    const liner = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.95, side: THREE.DoubleSide });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0c1218, metalness: 0.3, roughness: 0.04, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.4 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x6a1a24, roughness: 0.45, emissive: 0x2a080c, emissiveIntensity: 0.6 });
    const piping = new THREE.MeshStandardMaterial({ color: 0xc89b4a, metalness: 0.8, roughness: 0.3, emissive: 0x3a2808, emissiveIntensity: 0.6 });
    const carpet = new THREE.MeshStandardMaterial({ color: 0x15111a, roughness: 0.95, emissive: 0x0a060e, emissiveIntensity: 0.6 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1a1216, roughness: 0.55, emissive: 0x120a0e, emissiveIntensity: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a1c10, roughness: 0.3, metalness: 0.1, emissive: 0x1a0a04, emissiveIntensity: 0.6 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const tire = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.85, side: THREE.DoubleSide });
    const rimChrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.12, envMapIntensity: 1.7, side: THREE.DoubleSide });
    const stars = glowTex((x, w, h) => {
      x.fillStyle = '#0c0814';
      x.fillRect(0, 0, w, h);
      for (let i = 0; i < 160; i++) {
        const r = Math.random() < 0.15 ? 1.5 : 0.8;
        x.fillStyle = Math.random() < 0.3 ? '#ffd9f4' : '#e8f0ff';
        x.beginPath();
        x.arc(Math.random() * w, Math.random() * h, r, 0, Math.PI * 2);
        x.fill();
      }
    });
    if (stars) {
      stars.wrapS = stars.wrapT = THREE.RepeatWrapping;
      stars.repeat.set(1, 3);
    }
    const headliner = new THREE.MeshBasicMaterial({ color: 0xffffff, map: stars, toneMapped: false });
    const names = new Map<THREE.Material, string>([
      [paint, 'limo-body'],
      [glass, 'limo-glass'],
      [chrome, 'limo-chrome'],
      [black, 'limo-black'],
      [liner, 'limo-liner'],
      [leather, 'limo-leather'],
      [glow, 'limo-glow'],
      [trim, 'limo-trim'],
      [carpet, 'limo-carpet'],
      [wood, 'limo-wood'],
      [headliner, 'limo-headliner'],
      [piping, 'limo-piping'],
    ]);
    const parts: Parts = new Map();
    const doorParts: Parts = new Map();
    const inDoor = (z0: number, z1: number) => Math.min(z0, z1) >= DOOR_REAR - 1e-6 && Math.max(z0, z1) <= DOOR.z + 1e-6;

    // --- The body: the lower shell (sides, sills, hood, trunk, bumpers) -------------------------
    const low = lowerStations();
    const half = 14;
    const n = low[0].ring.length;
    const lower = loft(low, true, true, (i, z0, z1) => {
      const side = i < half - 1 ? 1 : -1;
      const seg = side > 0 ? i : n - 1 - i;
      if (seg <= 1 && (openTop(z0) || openTop(z1))) return null;
      // The door: its skin from the shoulder down to the sill (the sill stays).
      if (side < 0 && seg >= 3 && seg <= 8 && inDoor(z0, z1)) return 'door';
      return 'paint';
    });
    for (const x of lower.get('paint') ?? []) push(parts, paint, x);
    for (const x of lower.get('door') ?? []) push(doorParts, paint, x);
    push(parts, paint, cap(low[low.length - 1].ring, low[low.length - 1].z, true));
    push(parts, paint, cap(low[0].ring, low[0].z, false));
    // --- The glasshouse: windscreen, side glass and pillars, the roof, the rear window ----------
    const gs = glassStations();
    const house = loft(gs, false, false, (i, z0, z1) => {
      const side = i <= 5 ? 1 : -1;
      const seg = side > 0 ? 5 - i : i - 6;
      const zm = (z0 + z1) / 2;
      if (seg <= 1) return zm >= LIMO.roofR - 1e-6 && zm <= LIMO.roofF + 1e-6 ? 'paint' : 'glass';
      if (seg <= 4) return 'paint';
      const pillar = zm < C_PILLAR || PILLARS.some(([a, b]) => zm > a && zm < b);
      if (side < 0 && inDoor(z0, z1)) return pillar ? 'door' : 'doorGlass';
      return pillar ? 'paint' : 'glass';
    });
    for (const x of house.get('paint') ?? []) push(parts, paint, x);
    for (const x of house.get('glass') ?? []) push(parts, glass, x);
    for (const x of house.get('door') ?? []) push(doorParts, paint, x);
    for (const x of house.get('doorGlass') ?? []) push(doorParts, glass, x);

    // --- Trim on the outside ------------------------------------------------------------------
    // Chrome along the beltline (the foot of the glass), the side molding (broken by the arches), door seams.
    const beltAt = (z: number) => keyed(TOP_KEYS, z);
    const strip = (into: Parts, m: THREE.Material, s: number, za: number, zb: number, y: number, h: number, out = 0.004, d = 0.012) => {
      const len = zb - za;
      if (len <= 0) return;
      box(into, m, s * (W + out - d / 2 + 0.002), y, (za + zb) / 2, d, h, len);
    };
    for (const s of [1, -1]) {
      const beltRun = (za: number, zb: number, into: Parts) => {
        const g2 = new THREE.BoxGeometry(0.02, 0.018, zb - za);
        const y0 = beltAt(za),
          y1 = beltAt(zb);
        g2.rotateX(-Math.atan2(y1 - y0, zb - za));
        g2.translate(s * (W - 0.03), (y0 + y1) / 2 + 0.006, (za + zb) / 2);
        push(into, chrome, g2);
      };
      const runs: [number, number][] =
        s > 0
          ? [[LIMO.deck + 0.05, LIMO.cowl - 0.05]]
          : [
              [LIMO.deck + 0.05, DOOR_REAR - 0.004],
              [DOOR.z + 0.004, LIMO.cowl - 0.05],
            ];
      for (const [a, b] of runs) beltRun(a, b, parts);
      if (s < 0) beltRun(DOOR_REAR + 0.004, DOOR.z - 0.004, doorParts);
      // The side molding (0.5 m up), round the arches.
      const mold: [number, number][] = [
        [-4.12, LIMO.axleR - LIMO.archR - 0.03],
        [LIMO.axleR + LIMO.archR + 0.03, LIMO.axleF - LIMO.archR - 0.03],
        [LIMO.axleF + LIMO.archR + 0.03, 4.12],
      ];
      for (const [a, b] of mold) {
        if (s < 0 && a < DOOR_REAR && b > DOOR.z) {
          strip(parts, chrome, s, a, DOOR_REAR - 0.004, 0.52, 0.035);
          strip(doorParts, chrome, s, DOOR_REAR + 0.004, DOOR.z - 0.004, 0.52, 0.035);
          strip(parts, chrome, s, DOOR.z + 0.004, b, 0.52, 0.035);
        } else strip(parts, chrome, s, a, b, 0.52, 0.035);
      }
      // Door seams (front door, rear door) and handles.
      for (const z of [2.62, 1.28, DOOR.z, DOOR_REAR]) strip(parts, black, s, z - 0.003, z + 0.003, (0.2 + beltAt(z)) / 2 + 0.01, beltAt(z) - 0.22, 0.003, 0.006);
      strip(parts, black, s, 1.28, 2.62, 0.205, 0.006, 0.003, 0.006);
      strip(parts, black, s, DOOR_REAR, DOOR.z, 0.205, 0.006, 0.003, 0.006);
      box(parts, chrome, s * (W + 0.008), 0.9, 1.45, 0.02, 0.028, 0.17);
      if (s > 0) box(parts, chrome, s * (W + 0.008), 0.9, DOOR_REAR + 0.22, 0.02, 0.028, 0.17);
      // The mirrors: on the front doors' front corners.
      rbox(parts, paint, s * (W + 0.1), 1.13, 2.48, 0.17, 0.11, 0.09, 0.035);
      box(parts, black, s * (W + 0.03), 1.08, 2.5, 0.08, 0.03, 0.06);
      box(parts, chrome, s * (W + 0.1), 1.13, 2.528, 0.15, 0.09, 0.01);
      // Side markers: amber at the front, red at the back.
      box(parts, glow, s * (halfW(4.25) + 0.002), 0.6, 4.25, 0.01, 0.04, 0.12);
      tint(parts.get(glow)![parts.get(glow)!.length - 1], 0xff9a2a);
      box(parts, glow, s * (halfW(-4.25) + 0.002), 0.7, -4.25, 0.01, 0.04, 0.12);
      tint(parts.get(glow)![parts.get(glow)!.length - 1], 0xc81818);
    }
    // The nose: grille (chrome frame, black between its bars), headlights, the bumper; the tail: lamps, bumper, plate.
    {
      const zA = 4.5,
        zB = 4.46,
        yA = 0.66,
        yB = 0.84;
      const tilt = Math.atan2(zA - zB, yB - yA);
      const face = (into: Parts, m: THREE.Material, x: number, y: number, sx: number, sy: number, out: number, color?: number) => {
        const k = (y - yA) / (yB - yA);
        const z = zA + (zB - zA) * k + out;
        const g2 = new THREE.BoxGeometry(sx, sy, 0.02);
        g2.rotateX(-tilt);
        g2.translate(x, y, z);
        if (color !== undefined) tint(g2, color);
        push(into, m, g2);
      };
      face(parts, chrome, 0, 0.75, 0.8, 0.17, 0.0);
      face(parts, black, 0, 0.75, 0.72, 0.13, 0.006);
      for (let i = 0; i < 4; i++) face(parts, chrome, 0, 0.7 + i * 0.033, 0.7, 0.008, 0.013);
      for (let i = 0; i < 7; i++) face(parts, chrome, -0.3 + i * 0.1, 0.75, 0.008, 0.12, 0.013);
      for (const s of [1, -1]) {
        face(parts, chrome, s * 0.66, 0.775, 0.38, 0.11, 0.0);
        face(parts, glow, s * 0.66, 0.775, 0.34, 0.075, 0.008, 0xfff3dc);
        face(parts, glow, s * 0.82, 0.715, 0.12, 0.018, 0.006, 0xffb040);
      }
      rbox(parts, chrome, 0, 0.53, 4.5, 1.7, 0.07, 0.07, 0.03);
      rbox(parts, black, 0, 0.37, 4.47, 1.6, 0.1, 0.08, 0.03);
      // Tail.
      for (const s of [1, -1]) {
        box(parts, glow, s * 0.6, 0.8, -4.485, 0.52, 0.1, 0.02);
        tint(parts.get(glow)![parts.get(glow)!.length - 1], 0xd81616);
        box(parts, glow, s * 0.6, 0.735, -4.488, 0.52, 0.02, 0.02);
        tint(parts.get(glow)![parts.get(glow)!.length - 1], 0xf4f0ea);
        push(parts, chrome, new THREE.CylinderGeometry(0.035, 0.035, 0.07, 12).rotateX(Math.PI / 2).translate(s * 0.62, 0.3, -4.49));
      }
      box(parts, chrome, 0, 0.8, -4.49, 0.6, 0.1, 0.02);
      rbox(parts, chrome, 0, 0.5, -4.5, 1.72, 0.06, 0.07, 0.025);
      rbox(parts, black, 0, 0.4, -4.48, 1.66, 0.12, 0.08, 0.03);
      box(parts, trim, 0, 0.6, -4.505, 0.32, 0.16, 0.01);
      // The third brake light, inside the top of the rear window.
      box(parts, glow, 0, 1.58, -3.06, 0.36, 0.025, 0.02);
      tint(parts.get(glow)![parts.get(glow)!.length - 1], 0xe01010);
    }
    // Wheel wells: dark liners round each tyre, and the arches' tunnel closed between the wheels.
    for (const za of [LIMO.axleF, LIMO.axleR]) {
      for (const s of [1, -1]) {
        const ln = new THREE.CylinderGeometry(LIMO.archR - 0.005, LIMO.archR - 0.005, 0.3, 18, 1, true, 0, Math.PI).rotateZ(Math.PI / 2);
        ln.translate(s * (W - 0.15), LIMO.wheelR, za);
        push(parts, liner, ln);
      }
      box(parts, liner, 0, 0.47, za, 2 * (W - 0.3), 0.56, 2 * LIMO.archR);
    }

    // --- Inside ---------------------------------------------------------------------------------
    const cabinR = -2.95,
      partition = 1.14,
      front = 2.45;
    // The floor, the walls (door cards) up to the beltline, the bulkhead behind the rear bench, the parcel shelf.
    box(parts, carpet, 0, FLOOR_Y - 0.015, (cabinR + front) / 2, 2 * (W - 0.06), 0.03, front - cabinR);
    for (const s of [1, -1]) {
      const wall = (za: number, zb: number, into: Parts) => box(into, trim, s * (W - 0.075), (FLOOR_Y + LIMO.beltF) / 2, (za + zb) / 2, 0.04, LIMO.beltF - FLOOR_Y, zb - za);
      if (s > 0) wall(cabinR, front, parts);
      else {
        wall(cabinR, DOOR_REAR - 0.01, parts);
        wall(DOOR.z + 0.01, front, parts);
        wall(DOOR_REAR + 0.02, DOOR.z - 0.02, doorParts);
        // The door's armrest and its pull.
        rbox(doorParts, leather, s * (W - 0.12), 0.82, (DOOR.z + DOOR_REAR) / 2, 0.07, 0.06, 0.7, 0.025);
        box(doorParts, chrome, s * (W - 0.1), 0.92, DOOR.z - 0.25, 0.02, 0.03, 0.14);
      }
      // Armrests along the cabin walls beside each bench; cyan LED along the floor; magenta along the headliner.
      rbox(parts, leather, s * (W - 0.12), SEAT_TOP + 0.2, BENCH.rear.face + 0.2, 0.08, 0.07, 0.45, 0.03);
      const cy = (za: number, zb: number, into: Parts) => {
        const gg = new THREE.BoxGeometry(0.02, 0.012, zb - za).translate(s * (W - 0.1), FLOOR_Y + 0.03, (za + zb) / 2);
        push(into, glow, tint(gg, 0x39d8ff));
      };
      if (s > 0) cy(cabinR, partition, parts);
      else {
        cy(cabinR, DOOR_REAR - 0.02, parts);
        cy(DOOR.z + 0.02, partition, parts);
        cy(DOOR_REAR + 0.03, DOOR.z - 0.03, doorParts);
      }
      push(parts, glow, tint(new THREE.BoxGeometry(0.02, 0.02, partition - cabinR).translate(s * 0.79, HEADLINER - 0.015, (cabinR + partition) / 2), 0xff3cc8));
    }
    box(parts, trim, 0, (FLOOR_Y + LIMO.beltR) / 2, cabinR - 0.03, 2 * (W - 0.05), LIMO.beltR - FLOOR_Y, 0.06);
    box(parts, trim, 0, LIMO.beltR - 0.01, (cabinR + LIMO.deck) / 2, 2 * (W - 0.06), 0.03, cabinR - LIMO.deck);
    push(parts, glow, tint(new THREE.BoxGeometry(2 * 0.78, 0.02, 0.02).translate(0, HEADLINER - 0.015, cabinR + 0.05), 0xff3cc8));
    // The starlit headliner (the cabin), plain over the driver.
    {
      const hl = new THREE.PlaneGeometry(1.6, partition - cabinR).rotateX(Math.PI / 2);
      hl.translate(0, HEADLINER, (cabinR + partition) / 2);
      push(parts, headliner, hl);
      box(parts, trim, 0, HEADLINER + 0.005, (partition + LIMO.roofF + 0.1) / 2, 1.6, 0.01, LIMO.roofF + 0.1 - partition);
    }
    // The benches: oxblood leather, gold piping along the cushions' front edges. Backrests lean back 8°.
    const bw = BENCH.width;
    const lean = 0.14;
    const bench = (face: number, frontZ: number, dir: 1 | -1) => {
      const depth = Math.abs(frontZ - face) + 0.04;
      const cz = (face - dir * 0.04 + frontZ) / 2;
      // Base (to the floor), cushion, backrest.
      box(parts, leather, 0, (FLOOR_Y + SEAT_TOP - 0.13) / 2, cz - dir * 0.04, bw, SEAT_TOP - 0.13 - FLOOR_Y, depth + 0.08);
      rbox(parts, leather, 0, SEAT_TOP - 0.075, cz, bw, 0.15, depth, 0.05);
      const back = new RoundedBoxGeometry(bw, 0.66, 0.16, 2, 0.05).translate(0, 0.33, -dir * 0.08);
      back.rotateX(-dir * lean);
      back.translate(0, SEAT_TOP - 0.04, face);
      push(parts, leather, back);
      // A tufted seam down the backrest between the two seats, piping on the cushion's nose.
      box(parts, piping, 0, SEAT_TOP - 0.005, frontZ + dir * 0.005, bw - 0.08, 0.018, 0.018);
      // Base behind the backrest to the floor.
      box(parts, leather, 0, (FLOOR_Y + SEAT_TOP) / 2, face - dir * 0.13, bw, SEAT_TOP - FLOOR_Y, 0.1);
    };
    bench(BENCH.rear.face, BENCH.rear.front, 1);
    bench(BENCH.facing.face, BENCH.facing.front, -1);
    // Behind the facing bench: a side bench along the curb side (facing in), the bar along the other.
    {
      const z0 = BENCH.facing.face + 0.24,
        z1 = partition - 0.04;
      const len = z1 - z0,
        cz = (z0 + z1) / 2;
      box(parts, leather, -W + 0.3, (FLOOR_Y + SEAT_TOP - 0.13) / 2, cz, 0.46, SEAT_TOP - 0.13 - FLOOR_Y, len);
      rbox(parts, leather, -W + 0.31, SEAT_TOP - 0.075, cz, 0.48, 0.15, len, 0.05);
      rbox(parts, leather, -W + 0.15, SEAT_TOP + 0.3, cz, 0.14, 0.62, len, 0.05);
      box(parts, piping, -W + 0.555, SEAT_TOP - 0.005, cz, 0.018, 0.018, len - 0.06);
      // The bar: a wooden cabinet, a chrome-edged top, bottles lit from below, glasses, an ice bucket.
      rbox(parts, wood, W - 0.26, (FLOOR_Y + 0.82) / 2, cz, 0.4, 0.82 - FLOOR_Y, len, 0.03);
      box(parts, chrome, W - 0.26, 0.83, cz, 0.42, 0.02, len + 0.02);
      push(parts, glow, tint(new THREE.BoxGeometry(0.012, 0.012, len - 0.1).translate(W - 0.465, 0.8, cz), 0xffb34a));
      for (let i = 0; i < 6; i++) {
        const x = W - 0.24 + ((i % 2) - 0.5) * 0.08,
          z = z0 + 0.25 + i * 0.1;
        push(parts, glow, tint(new THREE.CylinderGeometry(0.026, 0.028, 0.15, 10).translate(x, 0.915, z), i % 3 === 1 ? 0x6fd08a : 0xffb34a));
        push(parts, glow, tint(new THREE.CylinderGeometry(0.01, 0.015, 0.08, 8).translate(x, 1.03, z), i % 3 === 1 ? 0x6fd08a : 0xffb34a));
      }
      for (let i = 0; i < 4; i++) push(parts, glass, new THREE.CylinderGeometry(0.03, 0.022, 0.1, 10, 1, true).translate(W - 0.3 + (i % 2) * 0.08, 0.89, z1 - 0.55 + Math.floor(i / 2) * 0.09));
      push(parts, chrome, new THREE.CylinderGeometry(0.085, 0.065, 0.18, 16).translate(W - 0.26, 0.93, z1 - 0.25));
    }
    // The partition: solid to the beltline, an open window above it (you see the driver), wood capped.
    box(parts, trim, 0, (FLOOR_Y + LIMO.beltF + 0.02) / 2, partition + 0.03, 2 * (W - 0.06), LIMO.beltF + 0.02 - FLOOR_Y, 0.06);
    box(parts, wood, 0, LIMO.beltF + 0.035, partition + 0.03, 2 * (W - 0.06), 0.03, 0.1);
    box(parts, trim, 0, (1.5 + HEADLINER) / 2, partition + 0.03, 2 * (W - 0.1), HEADLINER - 1.5, 0.06);
    for (const s of [1, -1]) box(parts, trim, s * 0.84, (LIMO.beltF + 1.5) / 2, partition + 0.03, 0.14, 1.5 - LIMO.beltF, 0.06);
    // The driver's end: two front seats, the dash and its glow, the wheel, the pedals, the firewall.
    for (const s of [1, -1]) {
      const x = s * SEATS.driver.x;
      const face = SEATS.driver.z - 0.1;
      box(parts, trim, x, (FLOOR_Y + DRIVER_TOP - 0.12) / 2, face + 0.24, 0.5, DRIVER_TOP - 0.12 - FLOOR_Y, 0.42);
      rbox(parts, trim, x, DRIVER_TOP - 0.065, face + 0.24, 0.52, 0.13, 0.48, 0.05);
      const back = new RoundedBoxGeometry(0.52, 0.62, 0.13, 2, 0.05).translate(0, 0.31, -0.065);
      back.rotateX(-0.18);
      back.translate(x, DRIVER_TOP - 0.03, face);
      push(parts, trim, back);
      rbox(parts, trim, x, DRIVER_TOP + 0.74, face - 0.2, 0.26, 0.16, 0.09, 0.04);
    }
    rbox(parts, trim, 0, 0.88, 2.56, 2 * (W - 0.08), 0.3, 0.76, 0.06);
    box(parts, trim, 0, (FLOOR_Y + 0.74) / 2, 2.47, 2 * (W - 0.08), 0.74 - FLOOR_Y, 0.04);
    push(parts, glow, tint(new THREE.BoxGeometry(0.3, 0.13, 0.01).rotateX(-0.35).translate(0, 0.98, 2.19), 0x5fe1ff));
    push(parts, glow, tint(new THREE.BoxGeometry(0.28, 0.08, 0.01).rotateX(-0.3).translate(SEATS.driver.x, 1.0, 2.24), 0xffc070));
    {
      const ring = new THREE.TorusGeometry(WHEEL.r, 0.018, 8, 28).rotateX(WHEEL.tilt);
      ring.translate(WHEEL.x, WHEEL.y, WHEEL.z);
      push(parts, black, ring);
      const hub = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12).rotateX(Math.PI / 2 + WHEEL.tilt).translate(WHEEL.x, WHEEL.y, WHEEL.z);
      push(parts, chrome, hub);
      const col = new THREE.CylinderGeometry(0.03, 0.035, 0.32, 10).rotateX(Math.PI / 2 + WHEEL.tilt).translate(WHEEL.x, WHEEL.y - 0.07, WHEEL.z + 0.144);
      push(parts, black, col);
      for (const dx of [-0.04, 0.1]) box(parts, chrome, SEATS.driver.x + dx, FLOOR_Y + 0.1, 2.32, 0.07, 0.1, 0.02, -0.5);
    }

    mergeParts(parts, g, names);

    // The door (its own pivot at the hinge: rotation.y opens it, the back edge swinging out to the curb).
    {
      const d = this.door;
      d.name = 'limo-door';
      d.position.set(DOOR.x, 0, DOOR.z);
      for (const list of doorParts.values()) for (const x of list) x.translate(-DOOR.x, 0, -DOOR.z);
      mergeParts(doorParts, d, names);
      g.add(d);
    }
    // Wheels: tyres (rounded shoulders) and chrome rims with spokes; they turn with the speed.
    {
      const R = LIMO.wheelR;
      const prof: [number, number][] = [
        [0.235, -0.1],
        [0.3, -0.115],
        [R - 0.02, -0.11],
        [R - 0.003, -0.085],
        [R, 0],
        [R - 0.003, 0.085],
        [R - 0.02, 0.11],
        [0.3, 0.115],
        [0.235, 0.1],
        [0.235, -0.1],
      ];
      const tg = new THREE.LatheGeometry(
        prof.map(([r, y]) => new THREE.Vector2(r, y)),
        28,
      );
      const back = new THREE.CircleGeometry(0.236, 20).rotateX(Math.PI / 2).translate(0, -0.05, 0);
      const tyre = mergeGeometries([tg.toNonIndexed(), back.toNonIndexed()].map((x) => (x.deleteAttribute('uv'), x)))!;
      tyre.rotateZ(-Math.PI / 2);
      const rimP: [number, number][] = [
        [0.0, 0.122],
        [0.05, 0.12],
        [0.08, 0.1],
        [0.2, 0.09],
        [0.235, 0.104],
        [0.24, 0.1],
      ];
      const rg = [new THREE.LatheGeometry(
        rimP.map(([r, y]) => new THREE.Vector2(r, y)),
        24,
      ).toNonIndexed()];
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.BoxGeometry(0.035, 0.022, 0.14).translate(0, 0.108, 0.14);
        sp.rotateY((i / 6) * Math.PI * 2);
        rg.push(sp.toNonIndexed());
      }
      for (const x of rg) x.deleteAttribute('uv');
      const rim = mergeGeometries(rg)!;
      rim.rotateZ(-Math.PI / 2);
      const tm = new THREE.InstancedMesh(tyre, tire, 4),
        rm = new THREE.InstancedMesh(rim, rimChrome, 4);
      tm.name = 'limo-tyres';
      rm.name = 'limo-rims';
      for (const m of [tm, rm]) {
        m.frustumCulled = false;
        g.add(m);
        this.wheels.push(m);
      }
      this.placeWheels();
    }
    // A soft dark shadow on the road under it, and pools of light ahead of the headlights.
    const blob = glowTex((x, w, h) => {
      const grd = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      grd.addColorStop(0, 'rgba(0,0,0,0.75)');
      grd.addColorStop(0.7, 'rgba(0,0,0,0.5)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = grd;
      x.fillRect(0, 0, w, h);
    });
    if (blob) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 10).rotateX(-Math.PI / 2).translate(0, 0.012, 0), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity: 0.9 }));
      m.name = 'limo-shadow';
      m.renderOrder = 1;
      g.add(m);
    }
    const pool = glowTex((x, w, h) => {
      const grd = x.createRadialGradient(w / 2, h * 0.15, 0, w / 2, h * 0.15, h * 0.9);
      grd.addColorStop(0, 'rgba(255,244,220,0.55)');
      grd.addColorStop(0.5, 'rgba(255,236,200,0.18)');
      grd.addColorStop(1, 'rgba(255,230,190,0)');
      x.fillStyle = grd;
      x.fillRect(0, 0, w, h);
    });
    if (pool) {
      const pm = new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const pg = new THREE.PlaneGeometry(3.4, 9).rotateX(-Math.PI / 2);
      pg.translate(0, 0.03, LIMO.front + 4.3);
      const m = new THREE.Mesh(pg, pm);
      m.name = 'limo-beams';
      m.renderOrder = 1;
      g.add(m);
    }
    g.traverse((o) => {
      o.raycast = () => {};
      o.userData.noLand = true;
      (o as THREE.Mesh).castShadow = false;
      (o as THREE.Mesh).receiveShadow = false;
    });
    g.visible = false;
  }

  private tmpM = new THREE.Matrix4();
  private tmpQ = new THREE.Quaternion();
  private tmpE = new THREE.Euler();
  private one = new THREE.Vector3(1, 1, 1);

  private placeWheels() {
    let i = 0;
    for (const za of [LIMO.axleF, LIMO.axleR])
      for (const s of [1, -1]) {
        // The −x wheels are the +x ones turned round (their rims face out): they spin the other way about their own axle.
        this.tmpE.set(s > 0 ? this.spin : -this.spin, s > 0 ? 0 : Math.PI, 0, 'YXZ');
        this.tmpQ.setFromEuler(this.tmpE);
        this.tmpM.compose(new THREE.Vector3((s * LIMO.track) / 2, LIMO.wheelR, za), this.tmpQ, this.one);
        for (const m of this.wheels) m.setMatrixAt(i, this.tmpM);
        i++;
      }
    for (const m of this.wheels) m.instanceMatrix.needsUpdate = true;
  }

  /** Where it is (yaw: the heading), how fast it's going (the wheels), and the door opening (s). */
  update(dt: number, x: number, z: number, yaw: number, v: number) {
    this.group.position.set(x, 0, z);
    this.group.rotation.set(0, yaw, 0);
    if (v !== 0 && dt > 0) {
      this.spin = (this.spin + (v * dt) / LIMO.wheelR) % (Math.PI * 2);
      this.placeWheels();
    }
    this.doorK += (this.doorWant - this.doorK) * Math.min(1, dt * 2.2);
    this.door.rotation.y = this.doorK * DOOR.open;
  }

  /** Open (or close) your door. */
  openDoor(open = true) {
    this.doorWant = open ? 1 : 0;
  }

  /** A point in the car's frame, in the world (out). */
  toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateMatrixWorld();
    return out.set(x, y, z).applyMatrix4(this.group.matrixWorld);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mat = m.material as THREE.Material & { map?: THREE.Texture | null };
        mat.map?.dispose();
        mat.dispose();
      }
    });
  }
}
