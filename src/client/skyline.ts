import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TierName } from './quality';
import { buildHorizon, buildLandmarks, COMPRESS_GLSL, type Frame, KIND, LED_GLSL, lightsMesh, type Placed, stripSpots } from './vegas';

/**
 * A cheap 3D Strip skyline for the views from the terrace, the pool deck, the
 * lake windows and the suite. Two draw calls per city (three by the lake):
 *
 *  1. one merged mesh, in world space, of everything solid: the towers (and
 *     their setbacks), the dark city ground with its street grid, the glowing
 *     boulevards with moving traffic, the Strip's landmarks (vegas.ts: the
 *     lattice tower across the lake, the glass pyramid and its sphinx, the
 *     Manhattan cluster, the castle, the classical towers, the bell tower, the
 *     bronze curves, the wheel, the LED orb, the tower at the north end) and the
 *     mountain ridges, all told apart by a per-vertex `aInfo.x` kind. Only the
 *     faces that can be seen (no tower floors; the ground as its top), ordered
 *     front to back from the hotel so what's hidden is never shaded;
 *  2. one additive mesh: the pyramid's beam, beacons, glows, aircraft;
 *  3. by the lake, its reflection (mirrorMesh): what can show in the water,
 *     with a light shader, nearest surface only.
 *
 * Landmarks stand at their real bearings from the hotel (the Bellagio's place
 * on the Strip), kilometres out where they really are far: the vertex shader
 * pulls anything past ~330 m back inside the camera's far plane (depth only).
 *
 * Windows come from a small canvas atlas (4x4 facade styles) mapped in world
 * units, so every face of any shape gets real-sized floors and bays; mip
 * levels are chosen from the unwrapped coordinate (textureGrad) so the tiles
 * don't shimmer or seam at a distance. Everything is unlit (it's night, the
 * city is its lights) with a distance haze, and parallax is real.
 */

export interface CityOptions {
  /** World height of the city's ground. */
  ground: number;
  /**
   * 'lake': the Strip across the lake north of the casino; 'ring': all round a high-rise suite;
   * 'strip': at street level on the Strip (the front entrance): the hotel's tower rising behind,
   * resorts and their neon across the boulevard, the city further out all round.
   */
  layout: 'lake' | 'ring' | 'strip';
  center: THREE.Vector2;
  seed: number;
  /** Haze distances (m) from the viewer. */
  hazeNear: number;
  hazeFar: number;
  /** Mirror the city in water at this height (an additive, rippled reflection pass). */
  mirrorY?: number;
  name?: string;
  /** Quality tier: mobile and Quest 2 get fewer far towers and simpler landmarks. Defaults to the last one given. */
  detail?: TierName;
}

/** The tier the first city was built for (the casino's): the other cities follow it. */
let defaultDetail: TierName = 'quest3';

/**
 * The hotel's own tower in the 'strip' city (its group's `userData.hotelTower`): the boxes it was
 * built from (world space, as the city drew them), the city's material (its window atlas and haze),
 * and the hole that stops the city drawing them: a box round them (min above max is no hole) and
 * their seeds (aInfo.z; -9 unused), so only their own boxes go.
 */
export interface HotelTower {
  boxes: { x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number; tile: number; seed: number; top: number; color: [number, number, number] }[];
  ground: number;
  material: THREE.ShaderMaterial;
  hole: { min: THREE.Vector3; max: THREE.Vector3; seeds: THREE.Vector4 };
}

export interface City {
  group: THREE.Group;
  update(t: number): void;
}


let atlasTex: THREE.Texture | null = null;
/** One clock for every city's traffic (the casino's update drives it). */
const cityTime = { value: 0 };

/** 16 facade styles, 8 bays x 16 floors each, on a 512 px canvas. */
function windowAtlas(): THREE.Texture {
  if (atlasTex) return atlasTex;
  const S = 512,
    T = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  let s = 91;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let tile = 0; tile < 16; tile++) {
    const ox = (tile % 4) * T,
      oy = Math.floor(tile / 4) * T;
    const style = Math.floor(tile / 4);
    const cw = T / 8,
      ch = T / 16;
    // Facade between the windows.
    g.fillStyle = ['#0b0a10', '#070b14', '#100c0a', '#14100a'][style];
    g.fillRect(ox, oy, T, T);
    for (let row = 0; row < 16; row++) {
      // Offices light whole floors; hotels light room by room.
      const floorLit = rnd() < (style === 1 ? 0.3 : 0.9);
      for (let col = 0; col < 8; col++) {
        const x = ox + col * cw,
          y = oy + row * ch;
        let lit: boolean;
        let colr: string;
        const warm = rnd();
        if (style === 0) {
          // Punched hotel windows, warm and cool rooms.
          lit = rnd() < 0.3;
          colr = warm < 0.6 ? '#ffd79a' : warm < 0.88 ? '#ffb468' : '#bcd8ff';
          g.fillStyle = lit ? colr : '#1a1c2a';
          g.fillRect(x + 3, y + 1.5, cw - 6, ch - 3);
        } else if (style === 1) {
          // Glass curtain wall: ribbon windows, cool office light on lit floors.
          lit = floorLit && rnd() < 0.9;
          g.fillStyle = lit ? (warm < 0.7 ? '#cfe4ff' : '#fff1cf') : '#121a2c';
          g.fillRect(x + 0.5, y + 1, cw - 1, ch - 2.5);
        } else if (style === 2) {
          // Tall narrow hotel windows with curtains half drawn.
          lit = rnd() < 0.4;
          colr = warm < 0.7 ? '#ffc27a' : warm < 0.9 ? '#ffe2b0' : '#ff9a6a';
          g.fillStyle = lit ? colr : '#1c1612';
          g.fillRect(x + 4, y + 1, cw - 8, ch - 2);
          if (col === 3 || col === 4) {
            // A lit vertical feature fin up the middle.
            g.fillStyle = '#ffe9c0';
            g.fillRect(col === 3 ? x + cw - 1.5 : x, y, 1.5, ch);
          }
        } else {
          // Gold glass: the whole facade glows faintly gold, brighter rooms on top.
          g.fillStyle = '#2a1c0e';
          g.fillRect(x, y, cw, ch);
          lit = rnd() < 0.35;
          g.fillStyle = lit ? (warm < 0.8 ? '#ffd27a' : '#fff0c8') : '#2a1c0c';
          g.fillRect(x + 1, y + 1, cw - 2, ch - 2.5);
        }
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  // Sharper windows on walls seen edge-on. 4x on desktop only: on the headsets 2x looks all but the
  // same, and the lookups were the biggest part of drawing the city (a third to a half of it).
  t.anisotropy = defaultDetail === 'desktop' ? 4 : 2;
  atlasTex = t;
  return t;
}

const vertexShader = /* glsl */ `
  attribute vec4 aInfo;   // kind, atlas tile, seed, top height (towers) / centre (boulevard)
  attribute vec3 aColor;  // crown neon (towers), colour (neon/solid parts)
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec4 vInfo;
  varying vec3 vColor;
  uniform vec3 uHoleMin;
  uniform vec3 uHoleMax;
  uniform vec4 uHoleSeeds;
  ${COMPRESS_GLSL}
  void main() {
    mat4 m = modelMatrix;
    vec4 w = m * vec4(position, 1.0);
    // A hole in the city (finale/implosion.ts: the hotel's own tower, once it's been swapped for the
    // one that comes down): the boxes with its seeds, inside its box, are dropped behind the near plane
    // (whole boxes only, so no triangle is left half in, half out, stretched across the view).
    vec4 ds = abs(uHoleSeeds - aInfo.z);
    bool hotel = min(min(ds.x, ds.y), min(ds.z, ds.w)) < 1e-5;
    if (aInfo.x < 0.5 && hotel && all(greaterThan(w.xyz, uHoleMin)) && all(lessThan(w.xyz, uHoleMax))) {
      gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
      return;
    }
    vWorld = w.xyz;
    vN = normalize(mat3(m) * normal);
    vInfo = aInfo;
    vColor = aColor;
    gl_Position = projectionMatrix * compressView(viewMatrix * w);
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uTime;
  uniform float uGround;
  uniform vec3 uHaze;
  uniform float uHazeNear;
  uniform float uHazeFar;
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec4 vInfo;
  varying vec3 vColor;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  ${LED_GLSL}

  // A soft line of half-width w around multiples of 'period', faded to its average
  // brightness once a pixel covers too much of the period (no shimmer at grazing angles).
  float gridLine(float x, float period, float w) {
    float d = abs(fract(x / period + 0.5) - 0.5) * period;
    float fw = fwidth(x);
    float l = 1.0 - smoothstep(w - fw, w + fw, d);
    return mix(l, 2.0 * w / period, clamp(fw / (period * 0.35), 0.0, 1.0));
  }

  vec3 facade(vec3 n, float tile, float seed, float top) {
    if (n.y > 0.6) return vec3(0.012, 0.012, 0.02);
    if (n.y < -0.6) return vec3(0.0);
    vec2 t = normalize(vec2(-n.z, n.x));
    float along = dot(vWorld.xz, t);
    float h = vWorld.y - uGround;
    // 2.4 m bays, 3.3 m floors; the atlas tile repeats every 8 x 16 of them.
    vec2 cell = vec2(along / 2.4, h / 3.3) + floor(vec2(seed * 7.0, seed * 13.0) * 8.0);
    vec2 g = cell / vec2(8.0, 16.0);
    vec2 off = vec2(mod(tile, 4.0), floor(tile / 4.0)) * 0.25;
    vec2 f = fract(g);
    vec2 uv = off + (vec2(0.002) + f * 0.246);
    // Mip level from the continuous coordinate, so the wrap doesn't seam.
    vec2 gs = g * 0.246;
    vec3 win = textureGrad(uAtlas, vec2(uv.x, 1.0 - uv.y), dFdx(gs), dFdy(gs)).rgb;
    // Street glow washing up the lowest floors.
    win *= 0.8;
    win += vec3(0.16, 0.09, 0.04) * exp(-h / 14.0);
    // Neon crown band at the top of towers that have one.
    if (top > 0.0 && dot(vColor, vColor) > 0.0) {
      float band = smoothstep(2.6, 2.2, top - vWorld.y) * step(vWorld.y, top);
      win = mix(win, vColor * 2.2, band);
    }
    return win;
  }

  void main() {
    float kind = vInfo.x;
    vec3 n = normalize(vN);
    vec3 col;
    if (kind < 0.5 || abs(kind - 4.0) < 0.5) {
      col = facade(n, vInfo.y, vInfo.z, vInfo.w);
    } else if (kind < 1.5) {
      // City ground: dark blocks, amber avenues and streets, scattered lights.
      vec2 p = vWorld.xz;
      float av = max(gridLine(p.x, 90.0, 3.0), gridLine(p.y, 60.0, 2.0));
      vec2 cell = floor(p / 6.0);
      float r = hash(cell + vInfo.z);
      float dots = step(0.93, r);
      float fw = max(fwidth(p.x), fwidth(p.y));
      dots = mix(dots, 0.07, clamp(fw / 4.0, 0.0, 1.0));
      col = vec3(0.012, 0.01, 0.018) + vec3(1.0, 0.62, 0.3) * av * 0.55 + mix(vec3(1.0, 0.8, 0.55), vec3(0.6, 0.75, 1.0), r) * dots * 0.35;
    } else if (kind < 2.5) {
      // Boulevard: a glowing median, white headlights one way, red tail lights the other.
      // The strip runs along x for aInfo.y = 0, along z for 1; aInfo.w is its centre line.
      bool alongX = vInfo.y < 0.5;
      float along = alongX ? vWorld.x : vWorld.z;
      float across = (alongX ? vWorld.z : vWorld.x) - vInfo.w;
      float a = abs(across);
      float fwA = fwidth(along);
      float glow = exp(-a * a / 60.0);
      float lane = smoothstep(1.6, 0.6, abs(a - 5.0));
      float dir = sign(across);
      float flow = fract(along / 14.0 + dir * uTime * 0.9 + hash(vec2(floor(along / 14.0), dir)) * 0.3);
      float car = smoothstep(0.0, 0.08, flow) * smoothstep(0.3, 0.12, flow);
      car = mix(car, 0.22, clamp(fwA / 6.0, 0.0, 1.0));
      vec3 lights = dir > 0.0 ? vec3(1.0, 0.95, 0.85) : vec3(1.0, 0.12, 0.08);
      float median = smoothstep(1.4, 0.4, a);
      float sideLamps = smoothstep(1.2, 0.4, abs(a - 11.0)) * mix(step(0.7, fract(along / 9.0)), 0.3, clamp(fwA / 4.0, 0.0, 1.0));
      col = vec3(0.05, 0.03, 0.02) + vec3(1.0, 0.6, 0.28) * (glow * 0.45 + median * 0.9 + sideLamps * 0.9) + lights * lane * car * 1.6;
    } else if (kind < 5.5) {
      col = vColor;
    } else if (kind < 6.5) {
      col = vColor * (0.6 + 0.4 * smoothstep(-0.2, 0.8, n.y));
    } else if (kind < 7.5) {
      // Gold lattice; for a few seconds every 50 s it sparkles all over.
      col = vColor * (0.78 + 0.22 * abs(n.x));
      float cyc = fract(uTime / 50.0);
      float show = smoothstep(0.0, 0.01, cyc) * (1.0 - smoothstep(0.2, 0.22, cyc));
      vec3 cell = floor(vWorld * 1.4);
      float tw = step(0.88, hash(cell.xz + cell.y * 17.0 + floor(uTime * 9.0)));
      tw = mix(tw, 0.12, clamp(length(fwidth(vWorld)) / 1.2, 0.0, 1.0));
      col += vec3(2.6, 2.5, 2.3) * tw * show;
    } else if (kind < 8.5) {
      col = ledColor(n, uTime);
    } else if (kind < 9.5) {
      // Colour chasing round the wheel (aInfo.y, .w: cos and sin of the angle round the hub).
      float a = atan(vInfo.w, vInfo.y) / 6.2831;
      col = vColor * (ledPal(a * 2.0 - uTime * 0.08) * 1.5 + 0.12);
    } else if (kind < 10.5) {
      col = vColor;
    } else if (kind < 11.5) {
      // Black glass: faint rows of rooms up the slope, a cool sheen.
      vec2 t = normalize(vec2(-n.z, n.x) + 1e-4);
      vec2 cell = vec2(dot(vWorld.xz, t) / 3.2, (vWorld.y - uGround) / 3.0);
      float lit = step(0.8, hash(floor(cell) + vInfo.z));
      float fw = max(fwidth(cell.x), fwidth(cell.y));
      lit = mix(lit, 0.08, clamp(fw * 2.0, 0.0, 1.0));
      col = vColor + vec3(1.0, 0.75, 0.45) * lit * 0.16 + vec3(0.006, 0.008, 0.018) * smoothstep(0.0, 1.0, n.y);
    } else {
      // The balloon: blue gores, gold seams, a ring of chasing bulbs round its widest part.
      float az = atan(n.z, n.x) / 6.2831;
      float gore = abs(fract(az * 12.0) - 0.5);
      float seam = smoothstep(0.4, 0.48, gore);
      float chase = step(0.5, fract(az * 40.0 - uTime * 1.5));
      chase = mix(chase, 0.5, clamp(fwidth(az * 40.0) * 2.0, 0.0, 1.0));
      float band = smoothstep(0.12, 0.06, abs(n.y - 0.1));
      col = mix(vColor * (0.6 + 0.4 * n.y), vec3(1.6, 1.05, 0.4), seam) + vec3(2.0, 1.5, 0.7) * chase * band;
    }
    float d = distance(cameraPosition, vWorld);
    float haze = smoothstep(uHazeNear, uHazeFar, d);
    bool light = abs(kind - 5.0) < 0.5 || (kind > 6.5 && kind < 9.5) || kind > 12.5;
    if (abs(kind - 10.0) < 0.5) {
      // Ridges: no haze, just dark against the glow.
    } else if (abs(kind - 11.0) < 0.5) {
      // Black glass stays black.
      col = mix(col, uHaze, haze * 0.12);
    } else if (light) col = col * (1.0 - 0.25 * haze) + uHaze * haze * 0.15;
    // The landmarks' own walls (facade, solid) keep more of their light than the generic towers.
    else col = mix(col, uHaze, haze * (kind > 3.5 ? 0.35 : mix(0.75, 0.6, smoothstep(uHazeFar, uHazeFar * 3.0, d))));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

function cityMaterial(o: CityOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: windowAtlas() },
      uTime: cityTime,
      uGround: { value: o.ground },
      uHaze: { value: new THREE.Color(0x2a2240) },
      uHazeNear: { value: o.hazeNear },
      uHazeFar: { value: o.hazeFar },
      // Empty (min above max) until something cuts a hole (HotelTower.hole).
      uHoleMin: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
      uHoleMax: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
      uHoleSeeds: { value: new THREE.Vector4(-9, -9, -9, -9) },
    },
    vertexShader,
    fragmentShader,
    toneMapped: false,
  });
}

interface Inst {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  yaw: number;
  info: [number, number, number, number];
  color: [number, number, number];
}

const NEONS: [number, number, number][] = [
  [1.0, 0.18, 0.5],
  [0.2, 0.75, 1.0],
  [1.0, 0.68, 0.2],
  [0.65, 0.35, 1.0],
  [0.3, 1.0, 0.6],
  [1.0, 0.42, 0.15],
];

export function buildCity(o: CityOptions): City {
  let s = o.seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const G = o.ground;
  const insts: Inst[] = [];
  const cx = o.center.x,
    cz = o.center.y;
  if (o.detail) defaultDetail = o.detail;
  const lite = (o.detail ?? defaultDetail) === 'mobile' || (o.detail ?? defaultDetail) === 'quest2';
  /** The hotel's own tower boxes (the 'strip' layout), for the finale's implosion. */
  let hotel: Inst[] = [];

  // The Strip's landmarks at their real bearings from the hotel. The lake and the suite look
  // east across the water (east is -z, north -x); the entrance faces the boulevard (east +z).
  const frame: Frame =
    o.layout === 'lake'
      ? { origin: new THREE.Vector2(5, -16), rot: Math.PI / 2 }
      : o.layout === 'ring'
        ? { origin: new THREE.Vector2(cx, cz), rot: Math.PI / 2 }
        : { origin: new THREE.Vector2(cx, cz), rot: -Math.PI / 2 };
  const landmarks: THREE.BufferGeometry[] = [];
  const { lights, placed } = buildLandmarks(G, frame, lite, landmarks);
  buildHorizon(G, frame, lite, landmarks, lights);
  const keep: [number, number, number][] = placed.map((p) => [p.x, p.z, p.radius]);
  // The viewer's height above the city's ground, for the view corridors.
  const eyeH = o.layout === 'ring' ? 101 : o.layout === 'lake' ? 8.6 : 1.7;
  /** Would a generic tower here hide most of a landmark from the hotel? */
  const blocks = (x: number, z: number, h: number) => blocksView(placed, frame, eyeH, x, z, h);

  const tower = (x: number, z: number, w: number, d: number, h: number, yaw: number, tile: number, neon: boolean) => {
    const seed = rnd();
    if (blocks(x, z, h)) return;
    const col = neon ? NEONS[Math.floor(rnd() * NEONS.length)] : ([0, 0, 0] as [number, number, number]);
    insts.push({ x, y: G + h / 2, z, sx: w, sy: h, sz: d, yaw, info: [KIND.tower, tile, seed, G + h], color: col });
    // A setback tier on some taller towers.
    if (h > 45 && rnd() < 0.45) {
      const h2 = h * (0.15 + rnd() * 0.2);
      insts.push({ x, y: G + h + h2 / 2, z, sx: w * 0.62, sy: h2, sz: d * 0.7, yaw, info: [KIND.tower, tile, seed, G + h + h2], color: col });
    }
  };
  // Y-shaped resort tower: three wings round a core.
  const yTower = (x: number, z: number, h: number, yaw: number, tile: number) => {
    const col = NEONS[Math.floor(rnd() * NEONS.length)];
    const seed = rnd();
    if (blocks(x, z, h)) return;
    for (let k = 0; k < 3; k++) {
      const a = yaw + (k * Math.PI * 2) / 3;
      const len = 34,
        hk = h * (1 - k * 0.08);
      insts.push({ x: x + Math.sin(a) * len * 0.5, y: G + hk / 2, z: z + Math.cos(a) * len * 0.5, sx: 14, sy: hk, sz: len, yaw: a, info: [KIND.tower, tile, seed + k, G + hk], color: col });
    }
  };
  const tileFor = (style: number) => style * 4 + Math.floor(rnd() * 4);
  /**
   * Splits a ground rectangle into tiles that get smaller toward where the shader starts pulling
   * the distance in (~300 m): its depth is per vertex, so big triangles reaching past it would
   * be drawn too near (over what stands on them).
   */
  const ox = frame.origin.x,
    oz = frame.origin.y;
  const tiles = (x0: number, x1: number, z0: number, z1: number, out: [number, number, number, number][]) => {
    const dx = Math.max(Math.abs(x0 - ox), Math.abs(x1 - ox)),
      dz = Math.max(Math.abs(z0 - oz), Math.abs(z1 - oz));
    const nx = ox < x0 ? x0 - ox : ox > x1 ? ox - x1 : 0,
      nz = oz < z0 ? z0 - oz : oz > z1 ? oz - z1 : 0;
    const dMin = Math.hypot(nx, nz),
      size = Math.max(x1 - x0, z1 - z0);
    if (Math.hypot(dx, dz) < 280 || size <= Math.max(40, dMin * 0.25)) {
      out.push([x0, x1, z0, z1]);
      return;
    }
    if (x1 - x0 >= z1 - z0) {
      const m = (x0 + x1) / 2;
      tiles(x0, m, z0, z1, out);
      tiles(m, x1, z0, z1, out);
    } else {
      const m = (z0 + z1) / 2;
      tiles(x0, x1, z0, m, out);
      tiles(x0, x1, m, z1, out);
    }
  };
  /** Every stretch of ground laid (before tiling): a tile's edge is seen only where none lies beyond it. */
  const rects: [number, number, number, number][] = [];
  const flat = (x0: number, x1: number, z0: number, z1: number) => {
    rects.push([x0, x1, z0, z1]);
    const seed = rnd() * 50;
    const out: [number, number, number, number][] = [];
    tiles(x0, x1, z0, z1, out);
    for (const [a0, a1, b0, b1] of out)
      insts.push({ x: (a0 + a1) / 2, y: G - 0.5, z: (b0 + b1) / 2, sx: a1 - a0, sy: 1, sz: b1 - b0, yaw: 0, info: [KIND.ground, 0, seed, 0], color: [0, 0, 0] });
  };
  const boulevard = (alongX: boolean, centre: number, a0: number, a1: number) => {
    // In pieces, like the ground (see tiles).
    const out: [number, number, number, number][] = [];
    if (alongX) tiles(a0, a1, centre - 13, centre + 13, out);
    else tiles(centre - 13, centre + 13, a0, a1, out);
    for (const [x0, x1, z0, z1] of out)
      insts.push(
        alongX
          ? { x: (x0 + x1) / 2, y: G + 0.02, z: centre, sx: x1 - x0, sy: 0.1, sz: 26, yaw: 0, info: [KIND.boulevard, 0, 0, centre], color: [0, 0, 0] }
          : { x: centre, y: G + 0.02, z: (z0 + z1) / 2, sx: 26, sy: 0.1, sz: z1 - z0, yaw: 0, info: [KIND.boulevard, 1, 0, centre], color: [0, 0, 0] },
      );
  };

  const free = (x: number, z: number, keep: [number, number, number][]) => keep.every(([kx, kz, r]) => Math.hypot(x - kx, z - kz) > r);

  if (o.layout === 'lake') {
    // The lake (|x| < 80, z -14..-86) and the resort (pool, hotel) stay clear; the ground frames the lake
    // (never under it: the fountains' reflections draw below the water line).
    const R = 335;
    // The lake (|x| < 150, z -14..-164) and the resort stay clear; the ground frames the lake
    // (never under it: reflections draw below the water line).
    const SHORE = -164;
    flat(-R, R, -R, SHORE);
    flat(-R, -150, SHORE, 70);
    flat(150, R, SHORE, 70);
    flat(66, 150, -14, 70);
    flat(-150, -20, -14, 70);
    // The boulevard along the far shore, and the Strip itself running away from the lake.
    const SX = 62;
    boulevard(true, SHORE - 9, -R, R);
    boulevard(false, SX, -R, SHORE - 9);
    boulevard(false, -170, -R, SHORE - 9);
    const inRange = (x: number, z: number) => Math.hypot(x - cx, z - cz) < R;
    // Resort towers lining both sides of the Strip.
    for (const side of [-1, 1])
      for (let z = SHORE - 30; z > -R; z -= 28 + rnd() * 24) {
        const x = SX + side * (32 + rnd() * 14);
        if (!free(x, z, keep) || !inRange(x, z)) continue;
        const h = 40 + rnd() * 70;
        if (rnd() < 0.22) yTower(x + side * 10, z, h, rnd() * Math.PI, tileFor(2));
        else tower(x, z, 18 + rnd() * 24, 30 + rnd() * 26, h, 0, tileFor(rnd() < 0.5 ? 2 : rnd() < 0.5 ? 3 : 0), rnd() < 0.5);
      }
    // Along the shore boulevard.
    for (let x = -R + 20; x < R - 20; x += 20 + rnd() * 24) {
      const z = SHORE - 26 - rnd() * 18;
      if (!free(x, z, keep) || Math.abs(x - SX) < 28 || Math.abs(x + 170) < 18 || !inRange(x, z)) continue;
      tower(x, z, 16 + rnd() * 26, 14 + rnd() * 14, 16 + rnd() * 45, 0, tileFor(Math.floor(rnd() * 4)), rnd() < 0.3);
    }
    // Off-Strip: a field of lower towers further back.
    for (let k = 0; k < 300; k++) {
      const x = (rnd() * 2 - 1) * R,
        z = SHORE - 60 - rnd() * (R + SHORE);
      if (!inRange(x, z) || !free(x, z, keep) || Math.abs(x - SX) < 26 || Math.abs(x + 170) < 18) continue;
      tower(x, z, 12 + rnd() * 24, 12 + rnd() * 24, 10 + rnd() * rnd() * 70, rnd() < 0.2 ? rnd() * 0.6 : 0, tileFor(Math.floor(rnd() * 4)), rnd() < 0.12);
    }
    // East and west of the lake (seen from the pool deck and along the terrace).
    for (let k = 0; k < 140; k++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const x = side * (162 + rnd() * (R - 160)),
        z = SHORE + rnd() * 230;
      if (!inRange(x, z)) continue;
      tower(x, z, 14 + rnd() * 24, 14 + rnd() * 24, 10 + rnd() * rnd() * 60, 0, tileFor(Math.floor(rnd() * 4)), rnd() < 0.15);
    }
    // A few low blocks beyond the pool deck.
    for (let k = 0; k < 18; k++) {
      const x = 84 + rnd() * 60,
        z = -6 + rnd() * 70;
      tower(x, z, 14 + rnd() * 20, 14 + rnd() * 20, 8 + rnd() * 18, 0, tileFor(Math.floor(rnd() * 4)), false);
    }
  } else if (o.layout === 'strip') {
    // Street level. North (−z): the hotel's own tower over its podium; south (+z), across the
    // boulevard (which the entrance builds itself, up to z + 56), the resorts lining it.
    const R = 360;
    flat(cx - R, cx + R, cz + 56, cz + R);
    flat(cx - R, cx + R, cz - R, cz - 34);
    flat(cx - R, cx - 150, cz - 34, cz + 56);
    flat(cx + 150, cx + R, cz - 34, cz + 56);
    // The cross streets running away from the boulevard, and a parallel avenue far behind.
    boulevard(false, cx - 230, cz + 70, cz + R);
    boulevard(false, cx + 210, cz + 70, cz + R);
    boulevard(true, cz + 260, cx - R, cx + R);
    // The Strip itself running on past the entrance's own stretch of it, both ways.
    boulevard(true, cz + 38, cx - R, cx + R);
    // The hotel: a broad curving slab in three stepped wings behind the entrance, warm room lights.
    const h0 = insts.length;
    tower(cx, cz - 52, 92, 26, 118, 0, 0 * 4 + 1, true);
    tower(cx - 58, cz - 44, 40, 24, 96, -0.35, 0 * 4 + 2, false);
    tower(cx + 58, cz - 44, 40, 24, 96, 0.35, 0 * 4 + 0, false);
    hotel = insts.slice(h0).map((it) => ({ ...it, info: [...it.info] as Inst['info'], color: [...it.color] as Inst['color'] }));
    keep.push([cx, cz - 48, 80]);
    // Resorts across the boulevard: big neon-crowned towers set back behind their own forecourts.
    for (let x = cx - 220; x < cx + 220; x += 34 + rnd() * 26) {
      const z = cz + 78 + rnd() * 26;
      if (!free(x, z, keep) || Math.abs(x - (cx - 230)) < 22 || Math.abs(x - (cx + 210)) < 22) continue;
      const h = 34 + rnd() * 90;
      if (rnd() < 0.25) yTower(x, z + 12, h, rnd() * Math.PI, tileFor(2));
      else tower(x, z, 22 + rnd() * 26, 18 + rnd() * 20, h, 0, tileFor(rnd() < 0.5 ? 2 : 0), rnd() < 0.8);
      // Low casino podiums along the street, lit (neon trim).
      tower(x + 8, cz + 64, 28 + rnd() * 12, 10, 8 + rnd() * 6, 0, tileFor(rnd() < 0.5 ? 0 : 3), rnd() < 0.3);
    }
    // Neighbouring towers along this side of the boulevard, beyond the hotel's grounds.
    for (const side of [-1, 1])
      for (let x = cx + side * 165; Math.abs(x - cx) < R - 20; x += side * (30 + rnd() * 30)) {
        const z = cz - 10 - rnd() * 30;
        if (!free(x, z, keep)) continue;
        tower(x, z, 20 + rnd() * 26, 18 + rnd() * 22, 30 + rnd() * 90, 0, tileFor(rnd() < 0.5 ? 0 : 2), rnd() < 0.5);
      }
    // The city further out, all round.
    for (let k = 0; k < 340; k++) {
      const a = rnd() * Math.PI * 2,
        r = 150 + Math.sqrt(rnd()) * (R - 170);
      const x = cx + Math.cos(a) * r,
        z = cz + Math.sin(a) * r;
      if (!free(x, z, keep) || (z > cz - 34 && z < cz + 70 && Math.abs(x - cx) < 150) || (z > cz + 16 && z < cz + 60) || Math.abs(x - (cx - 230)) < 20 || Math.abs(x - (cx + 210)) < 20 || Math.abs(z - (cz + 260)) < 20) continue;
      const tall = rnd() < 0.2;
      tower(x, z, 14 + rnd() * 26, 14 + rnd() * 26, tall ? 80 + rnd() * 120 : 12 + rnd() * rnd() * 70, 0, tileFor(Math.floor(rnd() * 4)), tall ? rnd() < 0.5 : rnd() < 0.1);
    }
  } else {
    // From the 32nd floor: the city all round, down below and rising past the windows.
    const R0 = 120,
      R = 360;
    flat(cx - R, cx + R, cz - R, cz + R);
    boulevard(false, cx - 190, cz - R, cz + R);
    boulevard(true, cz + 150, cx - R, cx + R);
    boulevard(true, cz - 240, cx - R, cx + R);
    for (let k = 0; k < 420; k++) {
      const a = rnd() * Math.PI * 2,
        r = R0 + Math.sqrt(rnd()) * (R - R0 - 20);
      const x = cx + Math.cos(a) * r,
        z = cz + Math.sin(a) * r;
      if (!free(x, z, keep) || Math.abs(x - (cx - 190)) < 22 || Math.abs(z - (cz + 150)) < 22 || Math.abs(z - (cz - 240)) < 22) continue;
      const tall = rnd() < 0.25;
      const h = tall ? 90 + rnd() * 150 : 14 + rnd() * rnd() * 90;
      if (tall && rnd() < 0.2) yTower(x, z, h, rnd() * Math.PI, tileFor(2));
      else tower(x, z, 14 + rnd() * 30, 14 + rnd() * 30, h, rnd() < 0.25 ? rnd() * 0.8 : 0, tileFor(Math.floor(rnd() * 4)), tall ? rnd() < 0.6 : rnd() < 0.1);
    }
  }

  // The city's own extent (what it was before the far ground and the far Strip were added): its
  // bounds for frustum and portal culling (cull.ts), shared by the landmarks and the lights, so
  // all of the skyline is culled together, as before. (You're always inside it when you see it.)
  const near = new THREE.Box3();
  for (const it of insts) {
    const r = Math.hypot(it.sx, it.sz) / 2;
    near.expandByPoint(new THREE.Vector3(it.x - r, it.y - it.sy / 2, it.z - r));
    near.expandByPoint(new THREE.Vector3(it.x + r, it.y + it.sy / 2, it.z + r));
  }
  const nearSphere = near.getBoundingSphere(new THREE.Sphere());
  // The valley's lights out to the ridges, round the city's own ground (never under the lake).
  {
    const F = 3200;
    const [x0, x1, z0, z1] = o.layout === 'lake' ? [-335, 335, -335, 70] : [cx - 360, cx + 360, cz - 360, cz + 360];
    flat(-F + cx, x0, -F + cz, F + cz);
    flat(x1, F + cx, -F + cz, F + cz);
    flat(x0, x1, -F + cz, z0);
    if (o.layout !== 'lake') flat(x0, x1, z1, F + cz);
  }
  // Resorts lining the Strip beyond the city's own blocks, north and south to the far landmarks.
  for (const sp of stripSpots(frame, rnd, lite ? 80 : 40, 360 / 0.55)) {
    if (!free(sp.x, sp.z, keep)) continue;
    const h = 35 + rnd() * 95;
    if (rnd() < 0.2) yTower(sp.x, sp.z, h, rnd() * Math.PI, tileFor(2));
    else tower(sp.x, sp.z, 22 + rnd() * 30, 22 + rnd() * 30, h, rnd() * Math.PI, tileFor(rnd() < 0.4 ? 2 : rnd() < 0.5 ? 3 : 0), rnd() < 0.55);
  }

  // One draw for the whole city: the towers, the ground, the boulevards and the landmarks merged
  // into one plain mesh in world space (it was an InstancedMesh of 12-triangle boxes and a separate
  // landmark mesh). Only faces that can be seen: no tower floors, the ground and the roads as their
  // top faces (plus the edges nothing lies beyond: the lake shore). Front to back from the hotel, so
  // the depth test throws away what stands behind before it's shaded.
  const mat = cityMaterial(o);
  const dist = (x: number, z: number) => Math.hypot(x - frame.origin.x, z - frame.origin.y);
  const towers = insts.filter((it) => it.info[0] === KIND.tower);
  const flats = insts.filter((it) => it.info[0] !== KIND.tower);
  const items: { d: number; g: THREE.BufferGeometry }[] = towers.map((t) => ({ d: dist(t.x, t.z), g: boxesGeometry([t], rects) }));
  for (const g of landmarks) {
    if (!g.boundingSphere) g.computeBoundingSphere();
    const c = g.boundingSphere!.center;
    // The ridges behind everything, even the ground.
    const far = (g.getAttribute('aInfo') as THREE.BufferAttribute).getX(0) === KIND.mountain;
    items.push({ d: far ? 1e9 : dist(c.x, c.z), g: mergeVertices(g) });
  }
  items.sort((a, b) => a.d - b.d);
  const ridges = items.length && items[items.length - 1].d === 1e9 ? items.pop()! : null;
  const cityGeo = mergeGeometries([...items.map((i) => i.g), boxesGeometry(flats, rects), ...(ridges ? [ridges.g] : [])]);
  const mesh = new THREE.Mesh(cityGeo, mat);
  mesh.name = 'city';
  // Its bounds reach the ridges kilometres out, past the far plane: always drawn (portal culling
  // goes by the city's own extent).
  mesh.frustumCulled = false;
  mesh.userData.cullSphere = nearSphere;

  const group = new THREE.Group();
  group.name = o.name ?? 'skyline';
  group.add(mesh);
  if (o.mirrorY !== undefined) {
    const refl = mirrorMesh(o, towers, landmarks, rects);
    if (refl) group.add(refl);
  }
  const glow = lightsMesh(lights, cityTime, { near: o.hazeNear, far: o.hazeFar }, frame);
  if (glow) {
    glow.userData.cullSphere = nearSphere;
    group.add(glow);
  }
  if (hotel.length) {
    const u = mat.uniforms;
    const tag: HotelTower = {
      boxes: hotel.map((it) => ({ x: it.x, y: it.y, z: it.z, sx: it.sx, sy: it.sy, sz: it.sz, yaw: it.yaw, tile: it.info[1], seed: it.info[2], top: it.info[3], color: it.color })),
      ground: G,
      material: mat,
      hole: { min: u.uHoleMin.value as THREE.Vector3, max: u.uHoleMax.value as THREE.Vector3, seeds: u.uHoleSeeds.value as THREE.Vector4 },
    };
    group.userData.hotelTower = tag;
  }
  // Never merged into the static batches (they keep only position/normal/uv), never picked.
  group.userData.dynamic = true;
  group.traverse((c) => {
    c.userData.dynamic = true;
    c.raycast = () => {};
    c.matrixAutoUpdate = false;
    c.updateMatrix();
  });
  return {
    group,
    update(t: number) {
      cityTime.value = t;
    },
  };
}

/** The unit box's corners and normals: six faces (+x, -x, +y, -y, +z, -z) of 4 corners each. */
const BOX = (() => {
  const b = new THREE.BoxGeometry(1, 1, 1);
  return { p: b.attributes.position.array as Float32Array, n: b.attributes.normal.array as Float32Array };
})();
const FACE = { px: 0, nx: 1, py: 2, ny: 3, pz: 4, nz: 5 } as const;

/**
 * The city's boxes as one plain indexed geometry in world space, only the faces that can be seen:
 * a tower's walls and roof (never its floor), the ground's and the roads' top faces, and a ground
 * tile's edge only where no ground lies beyond it (the lake shore).
 */
function boxesGeometry(list: Inst[], rects: [number, number, number, number][]): THREE.BufferGeometry {
  const covered = (x: number, z: number) => rects.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
  const pos: number[] = [],
    nrm: number[] = [],
    info: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    v = new THREE.Vector3(),
    nv = new THREE.Vector3();
  for (const it of list) {
    q.setFromAxisAngle(up, it.yaw);
    m4.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
    const kind = it.info[0];
    let faces: number[];
    if (kind === KIND.tower) faces = [FACE.px, FACE.nx, FACE.py, FACE.pz, FACE.nz];
    else if (kind === KIND.ground) {
      faces = [FACE.py];
      const hx = it.sx / 2 + 0.5,
        hz = it.sz / 2 + 0.5;
      if (!covered(it.x + hx, it.z)) faces.push(FACE.px);
      if (!covered(it.x - hx, it.z)) faces.push(FACE.nx);
      if (!covered(it.x, it.z + hz)) faces.push(FACE.pz);
      if (!covered(it.x, it.z - hz)) faces.push(FACE.nz);
    } else faces = [FACE.py];
    for (const f of faces) {
      const base = pos.length / 3;
      for (let k = 0; k < 4; k++) {
        const i = (f * 4 + k) * 3;
        v.set(BOX.p[i], BOX.p[i + 1], BOX.p[i + 2]).applyMatrix4(m4);
        nv.set(BOX.n[i], BOX.n[i + 1], BOX.n[i + 2]).applyQuaternion(q);
        pos.push(v.x, v.y, v.z);
        nrm.push(nv.x, nv.y, nv.z);
        info.push(...it.info);
        col.push(...it.color);
      }
      idx.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

const mirrorVertex = /* glsl */ `
  attribute vec4 aInfo;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uMirrorY;
  uniform float uGround;
  uniform vec3 uHaze;
  uniform float uHazeNear;
  uniform float uHazeFar;
  varying vec2 vCell;
  varying vec2 vTile;
  varying float vH;
  varying vec4 vCrown;   // crown neon (rgb), its top above the ground (a; 0 for none)
  varying vec3 vMul;     // windows x vMul + vAdd
  varying vec3 vAdd;
  varying float vWin;
  ${COMPRESS_GLSL}
  ${LED_GLSL}
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vec3 n = normalize(mat3(modelMatrix) * normal);
    float kind = aInfo.x;
    float d = distance(cameraPosition, w.xyz);
    float haze = smoothstep(uHazeNear, uHazeFar, d);
    vH = w.y - uGround;
    vWin = 0.0;
    vCell = vec2(0.0);
    vTile = vec2(0.0);
    vCrown = vec4(0.0);
    vMul = vec3(0.0);
    vAdd = vec3(0.0);
    bool light = abs(kind - 5.0) < 0.5 || (kind > 6.5 && kind < 9.5) || kind > 12.5;
    if (kind < 0.5 || abs(kind - 4.0) < 0.5) {
      // Windows: the facade's cell, worked out here (it runs straight across a flat wall) and
      // looked up per pixel; the roofs are black.
      if (abs(n.y) < 0.6) {
        vec2 t = normalize(vec2(-n.z, n.x));
        vec2 cell = vec2(dot(w.xz, t) / 2.4, vH / 3.3) + floor(vec2(aInfo.z * 7.0, aInfo.z * 13.0) * 8.0);
        vCell = cell / vec2(8.0, 16.0);
        vTile = vec2(mod(aInfo.y, 4.0), floor(aInfo.y / 4.0)) * 0.25;
        vWin = 1.0;
        if (aInfo.w > 0.0 && dot(aColor, aColor) > 0.0) vCrown = vec4(aColor * 2.2, aInfo.w - uGround);
        float k = haze * (kind > 3.5 ? 0.35 : mix(0.75, 0.6, smoothstep(uHazeFar, uHazeFar * 3.0, d)));
        vMul = vec3(1.0 - k);
        vAdd = uHaze * k;
      }
    } else {
      vec3 c = aColor;
      if (kind > 5.5 && kind < 6.5) c = aColor * (0.6 + 0.4 * smoothstep(-0.2, 0.8, n.y));
      else if (kind > 6.5 && kind < 7.5) {
        // The lattice and its sparkle show (on average, from here).
        float cyc = fract(uTime / 50.0);
        float show = smoothstep(0.0, 0.01, cyc) * (1.0 - smoothstep(0.2, 0.22, cyc));
        c = aColor * (0.78 + 0.22 * abs(n.x)) + vec3(2.6, 2.5, 2.3) * 0.12 * show;
      } else if (kind > 7.5 && kind < 8.5) c = ledColor(n, uTime);
      else if (kind > 8.5 && kind < 9.5) c = aColor * (ledPal(atan(aInfo.w, aInfo.y) / 6.2831 * 2.0 - uTime * 0.08) * 1.5 + 0.12);
      else if (kind > 12.5) c = mix(aColor * (0.6 + 0.4 * n.y), vec3(1.6, 1.05, 0.4), 0.2) + vec3(2.0, 1.5, 0.7) * 0.5 * smoothstep(0.12, 0.06, abs(n.y - 0.1));
      vAdd = light ? c * (1.0 - 0.25 * haze) + uHaze * haze * 0.15 : mix(c, uHaze, haze * 0.35);
    }
    // Reflected in the lake: flip about the water line, with a ripple that grows with depth.
    float below = max(w.y - uMirrorY, 0.0);
    w.y = 2.0 * uMirrorY - w.y;
    w.x += sin(w.y * 0.45 + uTime * 1.7) * (0.15 + below * 0.012);
    gl_Position = projectionMatrix * compressView(viewMatrix * w);
  }`;

const mirrorFragment = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uGain;
  varying vec2 vCell;
  varying vec2 vTile;
  varying float vH;
  varying vec4 vCrown;
  varying vec3 vMul;
  varying vec3 vAdd;
  varying float vWin;
  void main() {
    vec3 col = vAdd;
    if (vWin > 0.5) {
      vec2 uv = vTile + (vec2(0.002) + fract(vCell) * 0.246);
      vec3 win = texture2D(uAtlas, vec2(uv.x, 1.0 - uv.y)).rgb * 0.8 + vec3(0.16, 0.09, 0.04) * exp(-vH / 14.0);
      if (vCrown.a > 0.0) win = mix(win, vCrown.rgb, smoothstep(2.6, 2.2, vCrown.a - vH) * step(vH, vCrown.a));
      col += win * vMul;
    }
    // Dimmer, and fading the further down the reflection goes.
    gl_FragColor = vec4(col * uGain * exp(-max(vH, 0.0) / 160.0), 1.0);
    #include <colorspace_fragment>
  }`;

/**
 * The lake's reflection of the city: one draw, of what stands up (never the ground, the roads,
 * the ridges or the black glass, which give it nothing), with a light shader
 * (the window pattern and the colours worked out per vertex, one texture lookup per pixel).
 * It writes depth and is drawn nearest first, like a real reflection: only the nearest surface
 * shows on each pixel (it used to add up every mirrored building behind it, double-sided, a
 * dozen layers deep over the water).
 */
function mirrorMesh(o: CityOptions, towers: Inst[], landmarks: THREE.BufferGeometry[], rects: [number, number, number, number][]): THREE.Mesh | null {
  const my = o.mirrorY!;
  const ex = o.center.x,
    ez = o.center.y;
  const items: { d: number; g: THREE.BufferGeometry }[] = towers.map((t) => ({ d: Math.hypot(t.x - ex, t.z - ez), g: boxesGeometry([t], rects) }));
  for (const g of landmarks) {
    const kind = (g.getAttribute('aInfo') as THREE.BufferAttribute).getX(0);
    if (kind === KIND.mountain || kind === KIND.glass) continue;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const c = g.boundingSphere!.center;
    items.push({ d: Math.hypot(c.x - ex, c.z - ez), g: mergeVertices(g) });
  }
  if (!items.length) return null;
  items.sort((a, b) => a.d - b.d);
  const geo = mergeGeometries(items.map((i) => i.g));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: windowAtlas() },
      uTime: cityTime,
      uGround: { value: o.ground },
      uHaze: { value: new THREE.Color(0x2a2240) },
      uHazeNear: { value: o.hazeNear },
      uHazeFar: { value: o.hazeFar },
      uMirrorY: { value: my },
      uGain: { value: MIRROR_GAIN },
    },
    vertexShader: mirrorVertex,
    fragmentShader: mirrorFragment,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: true,
    // Mirrored, the outward faces wind the other way.
    side: THREE.BackSide,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  // Its bounds: the geometry's, mirrored (and the ripple).
  geo.computeBoundingSphere();
  const s = geo.boundingSphere!.clone();
  s.center.y = 2 * my - s.center.y;
  s.radius += 6;
  geo.boundingSphere = s;
  // After the city's glows (they'd be hidden where it writes depth over the water: theirs add up the same).
  mesh.renderOrder = 4;
  mesh.name = 'city-reflection';
  return mesh;
}

/** The reflection's brightness: one surface deep now, where the front and back of every layer used to add up. */
const MIRROR_GAIN = 0.8;

/**
 * Would a generic tower at (x, z), h high, stand in front of a landmark and hide most of it
 * from the hotel? (Then it's left out: a view corridor.)
 */
function blocksView(placed: Placed[], f: Frame, eyeH: number, x: number, z: number, h: number): boolean {
  const ox = f.origin.x,
    oz = f.origin.y;
  const dt = Math.hypot(x - ox, z - oz);
  const bt = Math.atan2(z - oz, x - ox);
  for (const p of placed) {
    const dp = Math.hypot(p.x - ox, p.z - oz);
    // Looking down from high up, the near ones stand clear anyway.
    if (eyeH > 50 && dp < 400) continue;
    let da = Math.abs(Math.atan2(p.z - oz, p.x - ox) - bt);
    da = Math.min(da, Math.PI * 2 - da);
    // (From high up, narrower corridors: you see over most of the city anyway.)
    if (da > (eyeH > 50 ? Math.atan2(p.radius * 0.5, dp) + 0.012 : Math.atan2(p.radius * 0.8 + 14, dp) + 0.05)) continue;
    const el = Math.atan2(h - eyeH, dt);
    if (dt < dp - p.radius * 0.5) {
      // In front: far ones should stand clear above it; near ones may have their feet hidden.
      const frac = eyeH > 50 ? 0.85 : dp > 500 ? 0.25 : 0.45;
      if (el > Math.atan2(p.height * frac - eyeH, dp)) return true;
    } else if (dt < dp + 300 && el > Math.atan2(p.height * 0.7 - eyeH, dp)) {
      // Just behind and as tall: it would swallow the silhouette.
      return true;
    }
  }
  return false;
}
