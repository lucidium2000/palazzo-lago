import * as THREE from 'three';
import { dawnLevel } from '../lastnight/sky';
import type { HotelTower } from '../skyline';

/**
 * The hotel tower coming down, seen from out front (the curb at the
 * porte-cochère, across the drive): a controlled implosion, start to finish.
 *
 *  1. Charges (IMPLOSION_TIMES.charges): the tower's lights go out top to
 *     bottom, then the charges ripple floor by floor, band by band, across the
 *     facade: a flash, a pop (heard a quarter of a second late: sound takes
 *     its time over 80 m), a puff of white smoke and the windows blowing out
 *     in glints.
 *  2. Collapse: the tower drops straight down and folds a little at a kink a
 *     third of the way up, its top tilting away from the street; the wings go
 *     a beat later, leaning in. It's the city's own tower, rebuilt as a few
 *     hundred floor slabs that look exactly like it (the same window atlas,
 *     mapped where each piece stood, so the swap is seamless): they buckle as
 *     it falls, the floors telescope into the ground, the edges break away and
 *     tumble onto a growing rubble pile. The PALAZZO LAGO sign rides the top
 *     down, flickering. A ground shock: a low rumble (synthesized) and a
 *     haptic pulse, both arriving when sound would.
 *  3. Dust: the cloud billows up the faces and rolls outward from the base,
 *     toward the street and over the viewing line, lit by the dawn from behind
 *     you, then hangs, thins and settles for half a minute; fine dust drifts in
 *     the air and a pale layer settles on the street. Never into your face: the
 *     puffs fade out before they reach your head (more so in a headset).
 *
 * Never touches the camera (no shake, no moving you), no full-screen flash in
 * a headset (on a flat screen a small one). Every particle is pooled and
 * instanced (four draws for the effects), nothing is allocated per frame, and
 * dispose() takes all of it away. Afterwards the tower stays gone: the city
 * keeps the hole where it stood (restore() puts it back).
 */

export interface ImplosionDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  quality: { name: string };
  inXR(): boolean;
  sound: { play(name: string, at?: THREE.Object3D | THREE.Vector3, o?: { volume?: number; rate?: number; ref?: number; rolloff?: number }): unknown };
  haptic?(strength: number, ms: number): void;
  /**
   * Where to play the synthesized blasts and rumble (WebAudio). Optional: by default the sound's own
   * `listener` (THREE.AudioListener) if it has one; without either, the game's own samples stand in.
   */
  audio?: { context: BaseAudioContext; destination: AudioNode } | null;
}

export type ImplosionPhase = 'idle' | 'primed' | 'charges' | 'collapse' | 'dust' | 'done';

/** Seconds: the charges, the collapse (the tower is down at the end of it), the dust, and all of it. */
export const IMPLOSION_TIMES: { readonly charges: number; readonly collapse: number; readonly dust: number; readonly total: number } = {
  charges: 4,
  collapse: 8.5,
  dust: 37.5,
  total: 50,
};

const T_COLLAPSE = IMPLOSION_TIMES.charges;
const T_DUST = IMPLOSION_TIMES.charges + IMPLOSION_TIMES.collapse;
const T_END = IMPLOSION_TIMES.total;
const FLOOR = 3.3;
const G_LOOSE = 9.8;
const SOUND_SPEED = 343;

/** Particle budgets and how finely the tower breaks, per quality tier. */
interface Tier {
  puffs: number;
  sparks: number;
  motes: number;
  floorsPerBand: number;
  colW: number;
  deep: number;
}
const TIERS: Record<string, Tier> = {
  desktop: { puffs: 760, sparks: 320, motes: 1400, floorsPerBand: 2, colW: 11.5, deep: 2 },
  quest3: { puffs: 340, sparks: 200, motes: 600, floorsPerBand: 2, colW: 11.5, deep: 2 },
  quest2: { puffs: 190, sparks: 120, motes: 300, floorsPerBand: 3, colW: 15, deep: 1 },
  mobile: { puffs: 230, sparks: 140, motes: 420, floorsPerBand: 3, colW: 15, deep: 1 },
};

type Box = HotelTower['boxes'][number];

/** Without the entrance's city (tests), the hotel as skyline.ts builds it. */
const FALLBACK_GROUND = -0.08;
const FALLBACK_BOXES: Box[] = [
  { x: 300, y: FALLBACK_GROUND + 59, z: -52, sx: 92, sy: 118, sz: 26, yaw: 0, tile: 1, seed: 0.41, top: FALLBACK_GROUND + 118, color: [1, 0.68, 0.2] },
  { x: 242, y: FALLBACK_GROUND + 48, z: -44, sx: 40, sy: 96, sz: 24, yaw: -0.35, tile: 2, seed: 0.63, top: FALLBACK_GROUND + 96, color: [0, 0, 0] },
  { x: 358, y: FALLBACK_GROUND + 48, z: -44, sx: 40, sy: 96, sz: 24, yaw: 0.35, tile: 0, seed: 0.27, top: FALLBACK_GROUND + 96, color: [0, 0, 0] },
];

// ---------------------------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------------------------

/** Concrete and rubble, lit by the dawn from the east (+z, behind the viewers) and the city's glow. */
const CONCRETE_GLSL = /* glsl */ `
  uniform float uDawn;
  float h31(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  vec3 concrete(vec3 n, vec3 p, float dusty) {
    vec3 cell = floor(p * 0.9);
    float r = h31(cell);
    vec3 base = mix(vec3(0.30, 0.29, 0.28), vec3(0.42, 0.38, 0.33), r);
    base = mix(base, vec3(0.12, 0.11, 0.11), step(0.86, r));
    base = mix(base, vec3(0.62, 0.55, 0.47), dusty);
    vec3 L = normalize(vec3(0.25, 0.55, 0.8));
    float sun = max(0.0, dot(n, L));
    vec3 amb = mix(vec3(0.07, 0.06, 0.08), vec3(0.30, 0.30, 0.36), uDawn);
    vec3 key = mix(vec3(0.16, 0.09, 0.05), vec3(0.95, 0.72, 0.52), uDawn);
    return base * (amb * (0.7 + 0.3 * n.y) + key * sun);
  }`;

const HAZE_GLSL = /* glsl */ `
  uniform vec3 uHaze;
  uniform float uHazeNear;
  uniform float uHazeFar;
  vec3 hazed(vec3 col, vec3 w) {
    float d = distance(cameraPosition, w);
    float haze = smoothstep(uHazeNear, uHazeFar, d);
    return mix(col, uHaze, haze * mix(0.75, 0.6, smoothstep(uHazeFar, uHazeFar * 3.0, d)));
  }`;

const chunkVertex = /* glsl */ `
  attribute vec4 iRest;  // where the piece stood (world centre), and its tower's yaw
  attribute vec3 iSize;
  attribute vec4 iLook;  // which faces were the tower's outside (bits +x 1, -x 2, +y 4, +z 8, -z 16), atlas tile, seed, top
  attribute vec3 iNeon;
  varying vec3 vRest;
  varying vec3 vRestN;
  varying vec3 vWorld;
  varying vec3 vN;
  varying float vExt;
  varying vec4 vLook;
  varying vec3 vNeon;
  void main() {
    vec3 local = position * iSize;
    float c = cos(iRest.w), s = sin(iRest.w);
    vRest = iRest.xyz + vec3(c * local.x + s * local.z, local.y, -s * local.x + c * local.z);
    vRestN = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);
    vec4 w = modelMatrix * instanceMatrix * vec4(local, 1.0);
    vWorld = w.xyz;
    vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    float b = normal.x > 0.5 ? 1.0 : normal.x < -0.5 ? 2.0 : normal.y > 0.5 ? 4.0 : normal.y < -0.5 ? 0.0 : normal.z > 0.5 ? 8.0 : 16.0;
    vExt = b > 0.5 ? mod(floor(iLook.x / b), 2.0) : 0.0;
    vLook = iLook;
    vNeon = iNeon;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

/** The city's own facade (skyline.ts), mapped where each piece stood; inside faces are broken concrete. */
const chunkFragment = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uGround;
  uniform float uOutY;
  uniform float uDust;
  varying vec3 vRest;
  varying vec3 vRestN;
  varying vec3 vWorld;
  varying vec3 vN;
  varying float vExt;
  varying vec4 vLook;
  varying vec3 vNeon;
  ${CONCRETE_GLSL}
  ${HAZE_GLSL}
  vec3 facade(vec3 n, float tile, float seed, float top) {
    if (n.y > 0.6) return vec3(0.012, 0.012, 0.02);
    vec2 t = normalize(vec2(-n.z, n.x));
    float along = dot(vRest.xz, t);
    float h = vRest.y - uGround;
    vec2 cell = vec2(along / 2.4, h / 3.3) + floor(vec2(seed * 7.0, seed * 13.0) * 8.0);
    vec2 g = cell / vec2(8.0, 16.0);
    vec2 off = vec2(mod(tile, 4.0), floor(tile / 4.0)) * 0.25;
    vec2 f = fract(g);
    vec2 uv = off + (vec2(0.002) + f * 0.246);
    vec2 gs = g * 0.246;
    vec3 win = textureGrad(uAtlas, vec2(uv.x, 1.0 - uv.y), dFdx(gs), dFdy(gs)).rgb;
    win *= 0.8;
    win += vec3(0.16, 0.09, 0.04) * exp(-h / 14.0);
    if (top > 0.0 && dot(vNeon, vNeon) > 0.0) {
      float band = smoothstep(2.6, 2.2, top - vRest.y) * step(vRest.y, top);
      win = mix(win, vNeon * 2.2, band);
    }
    // The power's cut from the top down before the charges: dark glass and stone in the dawn.
    // Dark, the windows still read: unlit glass catching a little of the dawn sky, the stone between them.
    float on = step(vRest.y, uOutY);
    vec3 raw = textureGrad(uAtlas, vec2(uv.x, 1.0 - uv.y), dFdx(gs), dFdy(gs)).rgb;
    float pane = clamp((dot(raw, vec3(0.3, 0.5, 0.2)) - 0.045) * 30.0, 0.0, 1.0);
    float face = max(0.0, n.z * 0.6 + 0.4);
    vec3 stone = vec3(0.026, 0.024, 0.027) + vec3(0.030, 0.026, 0.028) * uDawn * face;
    vec3 glass = vec3(0.010, 0.011, 0.017) + vec3(0.06, 0.042, 0.05) * uDawn * face;
    return mix(mix(stone, glass, pane), win, on);
  }
  void main() {
    vec3 col;
    if (vExt > 0.5) col = facade(normalize(vRestN), vLook.y, vLook.z, vLook.w);
    else col = concrete(normalize(vN), vRest, 0.0) * 0.6;
    col = mix(col, concrete(normalize(vN), vRest, 1.0), uDust * 0.55);
    gl_FragColor = vec4(hazed(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }`;

const pileVertex = /* glsl */ `
  attribute float aTower;
  uniform vec3 uPileH;
  uniform float uGround;
  varying vec3 vWorld;
  void main() {
    float h = aTower < 0.5 ? uPileH.x : aTower < 1.5 ? uPileH.y : uPileH.z;
    vec3 p = vec3(position.x, uGround + position.y * h - 0.4, position.z);
    vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }`;

const pileFragment = /* glsl */ `
  uniform float uDust;
  varying vec3 vWorld;
  ${CONCRETE_GLSL}
  ${HAZE_GLSL}
  void main() {
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (n.y < 0.0) n = -n;
    vec3 col = concrete(n, vWorld * 1.6, uDust * 0.7);
    gl_FragColor = vec4(hazed(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }`;

/** Camera-facing quads (dust puffs, flashes, glints): per instance a centre and size, alpha, spin, shade, variant. */
const billboardVertex = /* glsl */ `
  attribute vec4 iPos;
  attribute vec4 iDat;
  uniform vec2 uNear;
  uniform float uGround;
  uniform vec3 uLit;
  uniform vec3 uShade;
  varying vec2 vLocal;
  varying float vA;
  varying float vRot;
  varying float vVar;
  varying float vY;
  varying float vSize;
  varying vec3 vLitC;
  varying vec3 vShadeC;
  void main() {
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wp = iPos.xyz + (right * position.x + up * position.y) * iPos.w;
    vLocal = position.xy * 2.0;
    // Never in your face: a puff fades out as its near side comes within reach of your head.
    float d = distance(cameraPosition, iPos.xyz) - iPos.w * 0.4;
    vA = iDat.x * smoothstep(uNear.x, uNear.y, d);
    vRot = iDat.y;
    vVar = iDat.w;
    vY = wp.y - uGround;
    vSize = iPos.w;
    // Higher in the cloud catches more of the low sun; deep at the base it's in its own shadow.
    float h = clamp((iPos.y - uGround) / 70.0, 0.0, 1.0);
    float lit = clamp(iDat.z * (0.55 + 0.6 * h), 0.0, 1.4);
    vLitC = uLit * lit;
    vShadeC = mix(uShade, uLit * 0.45, clamp(lit - 0.7, 0.0, 1.0));
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;

const dustFragment = /* glsl */ `
  uniform sampler2D uTex;
  varying vec2 vLocal;
  varying float vA;
  varying float vRot;
  varying float vVar;
  varying float vY;
  varying float vSize;
  varying vec3 vLitC;
  varying vec3 vShadeC;
  void main() {
    float c = cos(vRot), s = sin(vRot);
    vec2 r = vec2(c * vLocal.x - s * vLocal.y, s * vLocal.x + c * vLocal.y) * 0.5 + 0.5;
    if (r.x < 0.0 || r.x > 1.0 || r.y < 0.0 || r.y > 1.0) discard;
    vec2 uv = (r + vec2(mod(vVar, 2.0), floor(vVar / 2.0))) * 0.5;
    vec4 t = texture2D(uTex, uv);
    // A ball lit from above and in front (the sun's low behind you), the texture's own lumps on it.
    float rr = dot(vLocal, vLocal);
    vec3 n = vec3(vLocal, sqrt(max(0.0, 1.0 - rr)));
    float l = clamp(0.5 + 0.5 * (n.y * 0.75 + n.z * 0.25), 0.0, 1.0) * (0.7 + 0.6 * t.g);
    vec3 col = mix(vShadeC, vLitC, l);
    // Soft where it meets the ground (the one surface it's always against).
    float a = t.a * vA * smoothstep(0.0, 0.16 * vSize, vY);
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }`;

const sparkFragment = /* glsl */ `
  varying vec2 vLocal;
  varying float vA;
  varying vec3 vLitC;
  void main() {
    float rr = dot(vLocal, vLocal);
    float a = (exp(-rr * 5.0) + exp(-rr * 40.0) * 1.5) * vA;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vLitC * a, 1.0);
    #include <colorspace_fragment>
  }`;

const moteVertex = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uScale;
  uniform vec2 uNear;
  uniform vec3 uCenter;
  uniform vec3 uExtent;
  varying float vA;
  void main() {
    vec3 p = uCenter + (aSeed.xyz - 0.5) * uExtent;
    p.y = uCenter.y + aSeed.y * uExtent.y;
    float ph = aSeed.w * 6.2831;
    p += vec3(sin(uTime * 0.21 + ph) * 3.0 + uTime * 0.35, -uTime * 0.12 * (0.4 + aSeed.w), cos(uTime * 0.17 + ph * 1.3) * 3.0 + uTime * 0.5);
    p.y = max(p.y, uCenter.y + 0.3);
    vec4 mv = viewMatrix * vec4(p, 1.0);
    float d = -mv.z;
    vA = smoothstep(uNear.x * 0.5, uNear.y * 0.5, d) * (0.45 + 0.55 * aSeed.w);
    gl_PointSize = clamp(uScale * (0.06 + 0.08 * aSeed.w) / max(d, 0.1), 1.0, 6.0);
    gl_Position = projectionMatrix * mv;
  }`;

const moteFragment = /* glsl */ `
  uniform float uAlpha;
  uniform vec3 uColor;
  varying float vA;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float a = (1.0 - dot(q, q)) * vA * uAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`;

const groundVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }`;

const groundFragment = /* glsl */ `
  uniform float uAmt;
  uniform vec3 uCenter;
  uniform float uReach;
  uniform vec3 uColor;
  varying vec3 vWorld;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 d = vWorld.xz - uCenter.xz;
    // Further toward the street (+z), where the surge rolled.
    d.y *= d.y > 0.0 ? 0.82 : 1.2;
    float r = length(d) / uReach;
    float n = vnoise(vWorld.xz * 0.15) * 0.6 + vnoise(vWorld.xz * 0.9) * 0.4;
    float a = uAmt * (1.0 - smoothstep(0.45, 1.0, r + (n - 0.5) * 0.25)) * (0.55 + 0.45 * n);
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`;

// ---------------------------------------------------------------------------------------------
// Textures (made in code, no canvas: they work anywhere)
// ---------------------------------------------------------------------------------------------

function makeRand(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** Four lumpy puffs in a 2x2 atlas: alpha the density, green the lumps' light. */
function puffAtlas(size = 256): THREE.DataTexture {
  const T = size / 2;
  const data = new Uint8Array(size * size * 4);
  const rnd = makeRand(7331);
  const lat = new Float32Array(17 * 17 * 4);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const noise = (x: number, y: number, v: number) => {
    const xi = Math.floor(x) & 15,
      yi = Math.floor(y) & 15,
      xf = x - Math.floor(x),
      yf = y - Math.floor(y);
    const u = xf * xf * (3 - 2 * xf),
      w = yf * yf * (3 - 2 * yf);
    const at = (a: number, b: number) => lat[((b & 15) * 17 + (a & 15)) * 4 + v];
    return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - w) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * w;
  };
  const fbm = (x: number, y: number, v: number) => noise(x, y, v) * 0.5 + noise(x * 2.03, y * 2.03, v) * 0.27 + noise(x * 4.1, y * 4.1, v) * 0.15 + noise(x * 8.3, y * 8.3, v) * 0.08;
  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * T,
      oy = Math.floor(tile / 2) * T;
    for (let y = 0; y < T; y++)
      for (let x = 0; x < T; x++) {
        const u = (x + 0.5) / T - 0.5,
          v = (y + 0.5) / T - 0.5;
        const r = Math.hypot(u, v) * 2;
        const sx = u * 4 + tile * 3.7,
          sy = v * 4 + tile * 5.3;
        const n1 = fbm(sx, sy, tile);
        const n2 = fbm(sx * 1.7 + 9, sy * 1.7 + 4, (tile + 1) & 3);
        // Cauliflower edges: the radius pushed in and out by the noise.
        const edge = r + (n1 - 0.5) * 0.7;
        const k = Math.max(0, Math.min(1, (0.98 - edge) / 0.75));
        const dens = Math.pow(k * k * (3 - 2 * k), 1.6) * (0.35 + 0.65 * n2);
        const i = ((oy + y) * size + ox + x) * 4;
        data[i] = 255;
        data[i + 1] = Math.round(Math.max(0, Math.min(1, n1 * 1.3 - 0.15)) * 255);
        data[i + 2] = 255;
        data[i + 3] = Math.round(dens * 255);
      }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A plain window atlas for when there's no city to borrow it from (tests). */
function plainAtlas(): THREE.DataTexture {
  const S = 16;
  const data = new Uint8Array(S * S * 4);
  const rnd = makeRand(91);
  for (let i = 0; i < S * S; i++) {
    const lit = rnd() < 0.35;
    data.set(lit ? [255, 215, 154, 255] : [26, 28, 42, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------------------------

/**
 * A pool of camera-facing quads in one draw. Dust: drag, a little lift, growing, sorted back to front.
 * Sparks (flashes and glass glints): gravity, additive, unsorted.
 */
class Billboards {
  readonly mesh: THREE.Mesh;
  readonly geo: THREE.InstancedBufferGeometry;
  private aPos: THREE.InstancedBufferAttribute;
  private aDat: THREE.InstancedBufferAttribute;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly size: Float32Array;
  readonly grow: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly alpha: Float32Array;
  readonly rot: Float32Array;
  readonly spin: Float32Array;
  readonly shade: Float32Array;
  readonly variant: Float32Array;
  readonly kind: Uint8Array;
  readonly alive: Uint8Array;
  private order: Int32Array;
  private depth: Float32Array;
  private cursor = 0;
  live = 0;
  /** Spawned over the pool's life (tests). */
  spawned = 0;
  /** The centre the dust rolls out from, and how far it may get (soft). */
  center = new THREE.Vector3();
  reach = 1e9;

  constructor(
    readonly cap: number,
    mat: THREE.ShaderMaterial,
    private dust: boolean,
  ) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.aDat = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aDat.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos);
    g.setAttribute('iDat', this.aDat);
    g.instanceCount = 0;
    quad.dispose();
    this.geo = g;
    const f = () => new Float32Array(cap);
    this.px = f();
    this.py = f();
    this.pz = f();
    this.vx = f();
    this.vy = f();
    this.vz = f();
    this.size = f();
    this.grow = f();
    this.age = f();
    this.life = f();
    this.alpha = f();
    this.rot = f();
    this.spin = f();
    this.shade = f();
    this.variant = f();
    this.kind = new Uint8Array(cap);
    this.alive = new Uint8Array(cap);
    this.order = new Int32Array(cap);
    this.depth = new Float32Array(cap);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.raycast = () => {};
    this.mesh.renderOrder = dust ? 6 : 7;
  }

  /** A new particle (the oldest gives way when the pool is full). */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, alpha: number, shade: number, kind: number, rnd: () => number) {
    let i = -1;
    if (this.live < this.cap)
      for (let k = 0; k < this.cap; k++) {
        const j = (this.cursor + k) % this.cap;
        if (!this.alive[j]) {
          i = j;
          break;
        }
      }
    if (i < 0) i = this.cursor;
    this.cursor = (i + 1) % this.cap;
    if (!this.alive[i]) this.live++;
    this.alive[i] = 1;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.size[i] = size;
    this.grow[i] = grow;
    this.age[i] = 0;
    this.life[i] = life;
    this.alpha[i] = alpha;
    this.rot[i] = rnd() * Math.PI * 2;
    this.spin[i] = (rnd() - 0.5) * (this.dust ? 0.25 : 0);
    this.shade[i] = shade;
    this.variant[i] = Math.floor(rnd() * 4);
    this.kind[i] = kind;
    this.spawned++;
  }

  step(dt: number, ground: number) {
    const cx = this.center.x,
      cz = this.center.z;
    const dragH = Math.exp(-dt * 0.38);
    for (let i = 0; i < this.cap; i++) {
      if (!this.alive[i]) continue;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.alive[i] = 0;
        this.live--;
        continue;
      }
      if (this.dust) {
        let vx = this.vx[i] * dragH,
          vz = this.vz[i] * dragH;
        // The surge spends itself past its reach.
        const dx = this.px[i] - cx,
          dz = this.pz[i] - cz;
        const r = Math.hypot(dx, dz);
        if (r > this.reach) {
          const k = Math.exp(-dt * 3 * Math.min(3, (r - this.reach) / 8));
          if (dx * vx + dz * vz > 0) {
            vx *= k;
            vz *= k;
          }
        }
        this.vx[i] = vx;
        this.vz[i] = vz;
        // Warm dust rises slowly and keeps rising; the surge's lift dies away.
        this.vy[i] += (0.35 - this.vy[i]) * Math.min(1, dt * 0.45);
        this.px[i] += vx * dt;
        this.py[i] += this.vy[i] * dt;
        this.pz[i] += vz * dt;
        const s = this.size[i];
        if (this.py[i] < ground + s * 0.28) this.py[i] = ground + s * 0.28;
        this.size[i] = s + this.grow[i] * dt * (1 - 0.7 * (this.age[i] / this.life[i]));
        this.rot[i] += this.spin[i] * dt;
      } else {
        if (this.kind[i] === 2) {
          this.vy[i] -= G_LOOSE * dt;
          this.vx[i] *= Math.exp(-dt * 0.4);
          this.vz[i] *= Math.exp(-dt * 0.4);
        }
        this.px[i] += this.vx[i] * dt;
        this.py[i] += this.vy[i] * dt;
        this.pz[i] += this.vz[i] * dt;
        if (this.py[i] < ground + 0.05) {
          this.py[i] = ground + 0.05;
          this.vy[i] = 0;
        }
      }
    }
  }

  /** Into the instance buffers (the dust sorted far to near from the eye). */
  write(eye: THREE.Vector3, fade: number) {
    let n = 0;
    for (let i = 0; i < this.cap; i++) if (this.alive[i]) this.order[n++] = i;
    const ord = this.order,
      dep = this.depth;
    if (this.dust) {
      for (let k = 0; k < n; k++) {
        const i = ord[k];
        const dx = this.px[i] - eye.x,
          dy = this.py[i] - eye.y,
          dz = this.pz[i] - eye.z;
        dep[i] = dx * dx + dy * dy + dz * dz;
      }
      // Insertion sort (far first): cheap enough for a few hundred, and mostly in order already.
      for (let k = 1; k < n; k++) {
        const i = ord[k],
          d = dep[i];
        let j = k - 1;
        while (j >= 0 && dep[ord[j]] < d) {
          ord[j + 1] = ord[j];
          j--;
        }
        ord[j + 1] = i;
      }
    }
    const P = this.aPos.array as Float32Array,
      D = this.aDat.array as Float32Array;
    for (let k = 0; k < n; k++) {
      const i = ord[k];
      const u = this.age[i] / this.life[i];
      let a: number;
      if (this.dust) {
        const fin = Math.min(1, this.age[i] / 0.6);
        a = this.alpha[i] * fin * Math.pow(1 - u, 1.35) * fade;
      } else if (this.kind[i] === 1) a = this.alpha[i] * (1 - u) * (1 - u) * fade;
      else a = this.alpha[i] * (1 - u) * (0.35 + 0.65 * Math.abs(Math.sin(this.age[i] * 37 + i))) * fade;
      P[k * 4] = this.px[i];
      P[k * 4 + 1] = this.py[i];
      P[k * 4 + 2] = this.pz[i];
      P[k * 4 + 3] = this.size[i];
      D[k * 4] = a;
      D[k * 4 + 1] = this.rot[i];
      D[k * 4 + 2] = this.shade[i];
      D[k * 4 + 3] = this.variant[i];
    }
    this.geo.instanceCount = n;
    this.aPos.needsUpdate = true;
    this.aDat.needsUpdate = true;
  }

  clear() {
    this.alive.fill(0);
    this.live = 0;
    this.geo.instanceCount = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// The tower
// ---------------------------------------------------------------------------------------------

/** One standing box of the hotel (the slab, a wing) and how it comes down. */
interface Tower {
  base: THREE.Vector3;
  yaw: number;
  sx: number;
  sz: number;
  H: number;
  kinkY: number;
  /** Seconds after the collapse begins that it starts to drop. */
  start: number;
  accel: number;
  tiltAxis: THREE.Vector3;
  pivot: THREE.Vector3;
  tiltMax: number;
  pileH: number;
  pileA: number;
  pileB: number;
  /** Where its charges go (heights above the ground). */
  bands: number[];
  /** The face toward the street (+z local), for the charges. */
  drop: number;
  speed: number;
  t: number;
  upper: THREE.Matrix4;
  lower: THREE.Matrix4;
  qUpper: THREE.Quaternion;
  qLower: THREE.Quaternion;
  // Dust spawning accumulators.
  accBase: number;
  accWall: number;
  kinked: boolean;
}

const enum State {
  Attached = 0,
  Loose = 1,
  Settled = 2,
  Gone = 3,
}

export class Implosion {
  private d: ImplosionDeps;
  private tier: Tier;
  private _phase: ImplosionPhase = 'idle';
  private T = 0;
  private wait = 0;
  private fired = false;
  private disposed = false;
  private cb: { onCharges?(): void; onCollapsed?(): void; onSettled?(): void } = {};
  private told = { charges: false, collapsed: false, settled: false };
  private events: { at: number; run: () => void }[] = [];
  private rnd = makeRand(20261208);

  readonly center = new THREE.Vector3();
  /** How far the debris and the dense dust reach from `center` along the ground (m): the safe line goes beyond. */
  readonly dangerRadius = 62;
  /** How far the thin edge of the surge rolls (m): over the viewing line, faded before your face. */
  readonly dustReach = 84;

  private group = new THREE.Group();
  private hotel: HotelTower | null = null;
  private ground = FALLBACK_GROUND;
  private towers: Tower[] = [];
  private chunks: THREE.InstancedMesh | null = null;
  private chunkMat: THREE.ShaderMaterial | null = null;
  private pile: THREE.Mesh | null = null;
  private pileMat: THREE.ShaderMaterial | null = null;
  private groundDust: THREE.Mesh | null = null;
  private dust: Billboards | null = null;
  private sparks: Billboards | null = null;
  private motes: THREE.Points | null = null;
  private sign: THREE.Mesh | null = null;
  private textures: THREE.Texture[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  // Per chunk (structure of arrays).
  private n = 0;
  private cTower!: Uint8Array;
  private cUpper!: Uint8Array;
  private cEdge!: Uint8Array;
  private cState!: Uint8Array;
  private cLocal!: Float32Array; // xyz rest offset from its tower's base, tower frame
  private cHalf!: Float32Array; // half height
  private cJit!: Float32Array; // axis xyz, angle, offset xyz
  private cPos!: Float32Array;
  private cVel!: Float32Array;
  private cQuat!: Float32Array;
  private cSpin!: Float32Array;
  private cAge!: Float32Array;
  private cScale!: Float32Array;
  private cTrail!: Float32Array;

  // Scratch (no allocation per frame).
  private m4 = new THREE.Matrix4();
  private m4b = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private sc = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private signState = { loose: false, gone: false, vy: 0, vz: 0, spin: 0 };
  private signLocal = new THREE.Vector3();
  private signQ = new THREE.Quaternion();
  private signP = new THREE.Vector3();
  private audioOut: { context: BaseAudioContext; destination: AudioNode } | null = null;
  private bufs: { pops: AudioBuffer[]; rumble: AudioBuffer; roar: AudioBuffer } | null = null;
  private flashEl: HTMLDivElement | null = null;

  constructor(d: ImplosionDeps) {
    this.d = d;
    this.tier = TIERS[d.quality.name] ?? TIERS.quest3;
    this.group.name = 'implosion';
    this.group.userData.dynamic = true;
  }

  get phase(): ImplosionPhase {
    return this._phase;
  }

  /** 0..1 through the whole sequence (0 until it fires, after any delay). */
  get progress(): number {
    return this.fired ? Math.min(1, this.T / T_END) : 0;
  }

  /** Seconds since the charges began (tests, the debug hook). */
  get time(): number {
    return this.T;
  }

  /** How much there is (tests): the slabs, the pools' sizes, the drifting motes. */
  get counts() {
    return { chunks: this.n, puffs: this.tier.puffs, sparks: this.tier.sparks, motes: this.tier.motes, puffsLive: this.dust?.live ?? 0, puffsSpawned: this.dust?.spawned ?? 0 };
  }

  // ---- priming ------------------------------------------------------------------------------

  prime(): void {
    if (this.disposed || this._phase !== 'idle') return;
    this.findHotel();
    this.buildTowers();
    this.buildChunks();
    this.buildPile();
    this.buildEffects();
    this.buildSign();
    this.d.scene.add(this.group);
    // The swap: the city stops drawing its tower, ours stands exactly where it was.
    this.cutHole(true);
    this.prepareAudio();
    this._phase = 'primed';
  }

  private findHotel() {
    const hold: { h: HotelTower | null } = { h: null };
    this.d.scene.traverse((o) => {
      if (!hold.h && o.userData.hotelTower) hold.h = o.userData.hotelTower as HotelTower;
    });
    this.hotel = hold.h;
    this.ground = hold.h ? hold.h.ground : FALLBACK_GROUND;
  }

  private boxes(): Box[] {
    return this.hotel?.boxes.length ? this.hotel.boxes : FALLBACK_BOXES;
  }

  /** The boxes standing on the ground are the towers; a setback rides the tower it stands on. */
  private hostOf(b: Box, all: Box[]): number {
    const bottom = b.y - b.sy / 2;
    if (bottom < this.ground + 1) return all.indexOf(b);
    let best = 0,
      bd = Infinity;
    all.forEach((o, i) => {
      if (o.y - o.sy / 2 > this.ground + 1) return;
      const dd = Math.hypot(o.x - b.x, o.z - b.z) + Math.abs(o.y + o.sy / 2 - bottom);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    return best;
  }

  private buildTowers() {
    const all = this.boxes();
    const G = this.ground;
    const grounded = all.filter((b) => b.y - b.sy / 2 < G + 1);
    const main = grounded.reduce((a, b) => (b.sx * b.sy * b.sz > a.sx * a.sy * a.sz ? b : a));
    // The top of each tower including what stands on it.
    const topOf = (b: Box) => Math.max(...all.filter((o) => this.hostOf(o, all) === all.indexOf(b)).map((o) => o.y + o.sy / 2));
    let wing = 0;
    for (const b of grounded) {
      const isMain = b === main;
      const H = topOf(b) - G;
      // The way the top leans: the slab away from the street (-z), the wings in toward it and back.
      const dir = new THREE.Vector3(0, 0, -1);
      if (!isMain) dir.set(main.x - b.x, 0, main.z - b.z - 0.5 * Math.hypot(main.x - b.x, main.z - b.z)).normalize();
      const local = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -b.yaw);
      const axis = new THREE.Vector3(0, 1, 0).cross(local).normalize();
      const reach = Math.abs(local.x) * (b.sx / 2) + Math.abs(local.z) * (b.sz / 2);
      const kinkY = H * (isMain ? 0.32 : 0.36);
      const t: Tower = {
        base: new THREE.Vector3(b.x, G, b.z),
        yaw: b.yaw,
        sx: b.sx,
        sz: b.sz,
        H,
        kinkY,
        start: isMain ? 0 : 0.35 + 0.3 * wing++,
        accel: isMain ? 7.2 : 6.8,
        tiltAxis: axis,
        pivot: local.clone().multiplyScalar(reach).setY(kinkY),
        tiltMax: isMain ? 0.2 : 0.24,
        pileH: Math.min(20, 0.14 * H),
        pileA: b.sx / 2 + 9,
        pileB: b.sz / 2 + 11,
        bands: isMain ? [2.5, 6.4, kinkY, H * 0.55, H * 0.77] : [2.5, kinkY, H * 0.62],
        drop: 0,
        speed: 0,
        t: -1,
        upper: new THREE.Matrix4(),
        lower: new THREE.Matrix4(),
        qUpper: new THREE.Quaternion(),
        qLower: new THREE.Quaternion(),
        accBase: 0,
        accWall: 0,
        kinked: false,
      };
      this.towers.push(t);
    }
    const m = this.towers[0] ? this.towers.find((t) => t.base.x === main.x && t.base.z === main.z)! : null;
    // Main first (its pile height is uPileH.x).
    if (m) this.towers = [m, ...this.towers.filter((t) => t !== m)].slice(0, 3);
    this.center.set(main.x, G + (m ? m.H * 0.45 : 50), main.z);
  }

  private buildChunks() {
    const all = this.boxes();
    const G = this.ground;
    const tier = this.tier;
    const bandH = FLOOR * tier.floorsPerBand;
    type C = { tower: number; local: THREE.Vector3; size: THREE.Vector3; bits: number; box: Box; upper: boolean; edge: boolean };
    const list: C[] = [];
    for (const b of all) {
      const host = all[this.hostOf(b, all)];
      const ti = this.towers.findIndex((t) => t.base.x === host.x && t.base.z === host.z);
      if (ti < 0) continue;
      const tw = this.towers[ti];
      const nx = Math.max(1, Math.round(b.sx / tier.colW));
      const nz = b.sz > 14 ? tier.deep : 1;
      const ny = Math.max(1, Math.round(b.sy / bandH));
      const hy = b.sy / ny;
      const isTop = (iy: number) => iy === ny - 1;
      // Relative to its host's base (a setback shares its host's centre and yaw).
      const c = Math.cos(-host.yaw),
        s = Math.sin(-host.yaw);
      const dx = b.x - host.x,
        dz = b.z - host.z;
      const ox = c * dx + s * dz,
        oz = -s * dx + c * dz;
      const y0 = b.y - b.sy / 2 - G;
      for (let iy = 0; iy < ny; iy++)
        for (let ix = 0; ix < nx; ix++)
          for (let iz = 0; iz < nz; iz++) {
            let bits = 0;
            if (ix === nx - 1) bits |= 1;
            if (ix === 0) bits |= 2;
            if (isTop(iy)) bits |= 4;
            if (iz === nz - 1) bits |= 8;
            if (iz === 0) bits |= 16;
            const local = new THREE.Vector3(ox - b.sx / 2 + (ix + 0.5) * (b.sx / nx), y0 + (iy + 0.5) * hy, oz - b.sz / 2 + (iz + 0.5) * (b.sz / nz));
            list.push({ tower: ti, local, size: new THREE.Vector3(b.sx / nx, hy, b.sz / nz), bits, box: b, upper: local.y >= tw.kinkY, edge: (bits & (1 | 2 | 8 | 16)) !== 0 });
          }
    }
    const n = list.length;
    this.n = n;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const iRest = new Float32Array(n * 4),
      iSize = new Float32Array(n * 3),
      iLook = new Float32Array(n * 4),
      iNeon = new Float32Array(n * 3);
    this.cTower = new Uint8Array(n);
    this.cUpper = new Uint8Array(n);
    this.cEdge = new Uint8Array(n);
    this.cState = new Uint8Array(n);
    this.cLocal = new Float32Array(n * 3);
    this.cHalf = new Float32Array(n);
    this.cJit = new Float32Array(n * 7);
    this.cPos = new Float32Array(n * 3);
    this.cVel = new Float32Array(n * 3);
    this.cQuat = new Float32Array(n * 4);
    this.cSpin = new Float32Array(n * 3);
    this.cAge = new Float32Array(n);
    this.cScale = new Float32Array(n).fill(1);
    this.cTrail = new Float32Array(n);
    const rnd = this.rnd;
    list.forEach((c, i) => {
      const tw = this.towers[c.tower];
      this.v.copy(c.local).applyAxisAngle(this.v2.set(0, 1, 0), tw.yaw).add(tw.base);
      iRest.set([this.v.x, this.v.y, this.v.z, tw.yaw], i * 4);
      iSize.set([c.size.x, c.size.y, c.size.z], i * 3);
      iLook.set([c.bits, c.box.tile, c.box.seed, c.box.top], i * 4);
      iNeon.set(c.box.color, i * 3);
      this.cTower[i] = c.tower;
      this.cUpper[i] = c.upper ? 1 : 0;
      // Edge pieces: about a third break away and are thrown out onto the pile (2), the rest go down with it.
      this.cEdge[i] = c.edge ? (rnd() < 0.32 ? 2 : 1) : 0;
      this.cLocal.set([c.local.x, c.local.y, c.local.z], i * 3);
      this.cHalf[i] = c.size.y / 2;
      const ax = this.v.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
      this.cJit.set([ax.x, ax.y, ax.z, (rnd() - 0.3) * 0.12, (rnd() - 0.5) * 1.2, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 1.2], i * 7);
    });
    geo.setAttribute('iRest', new THREE.InstancedBufferAttribute(iRest, 4));
    geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(iSize, 3));
    geo.setAttribute('iLook', new THREE.InstancedBufferAttribute(iLook, 4));
    geo.setAttribute('iNeon', new THREE.InstancedBufferAttribute(iNeon, 3));
    const cityU = this.hotel?.material.uniforms;
    let atlas: THREE.Texture;
    if (cityU?.uAtlas?.value) atlas = cityU.uAtlas.value as THREE.Texture;
    else {
      atlas = plainAtlas();
      this.textures.push(atlas);
    }
    const shared = {
      uHaze: cityU?.uHaze ?? { value: new THREE.Color(0x2a2240) },
      uHazeNear: cityU?.uHazeNear ?? { value: 70 },
      uHazeFar: cityU?.uHazeFar ?? { value: 380 },
    };
    this.chunkMat = new THREE.ShaderMaterial({
      name: 'implosion-tower',
      uniforms: {
        uAtlas: { value: atlas },
        uGround: { value: this.ground },
        uOutY: { value: 1e5 },
        uDust: { value: 0 },
        uDawn: { value: 0 },
        ...shared,
      },
      vertexShader: chunkVertex,
      fragmentShader: chunkFragment,
      toneMapped: false,
    });
    this.materials.push(this.chunkMat);
    this.geometries.push(geo);
    const mesh = new THREE.InstancedMesh(geo, this.chunkMat, n);
    mesh.name = 'implosion-tower';
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.raycast = () => {};
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chunks = mesh;
    this.group.add(mesh);
    for (let i = 0; i < n; i++) this.attachedPose(i, 0);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private buildPile() {
    const pos: number[] = [],
      tw: number[] = [],
      idx: number[] = [];
    const rnd = makeRand(5150);
    const RINGS = 9,
      SEG = 36;
    this.towers.forEach((t, k) => {
      const base = pos.length / 3;
      const c = Math.cos(t.yaw),
        s = Math.sin(t.yaw);
      for (let r = 0; r <= RINGS; r++)
        for (let a = 0; a < SEG; a++) {
          const rr = r / RINGS;
          const ang = (a / SEG) * Math.PI * 2;
          const jag = r === 0 ? 0 : (rnd() - 0.5) * 0.12;
          const lx = Math.cos(ang) * (rr + jag) * t.pileA,
            lz = Math.sin(ang) * (rr + jag) * t.pileB;
          const y = r === RINGS ? 0 : Math.pow(Math.max(0, 1 - rr * rr), 0.6) * (0.85 + rnd() * 0.3);
          pos.push(t.base.x + c * lx + s * lz, y, t.base.z - s * lx + c * lz);
          tw.push(k);
        }
      for (let r = 0; r < RINGS; r++)
        for (let a = 0; a < SEG; a++) {
          const i0 = base + r * SEG + a,
            i1 = base + r * SEG + ((a + 1) % SEG),
            i2 = i0 + SEG,
            i3 = i1 + SEG;
          idx.push(i0, i2, i1, i1, i2, i3);
        }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aTower', new THREE.Float32BufferAttribute(tw, 1));
    g.setIndex(idx);
    const cityU = this.hotel?.material.uniforms;
    this.pileMat = new THREE.ShaderMaterial({
      name: 'implosion-pile',
      uniforms: {
        uPileH: { value: new THREE.Vector3() },
        uGround: { value: this.ground },
        uDust: { value: 0 },
        uDawn: { value: 0 },
        uHaze: cityU?.uHaze ?? { value: new THREE.Color(0x2a2240) },
        uHazeNear: cityU?.uHazeNear ?? { value: 70 },
        uHazeFar: cityU?.uHazeFar ?? { value: 380 },
      },
      vertexShader: pileVertex,
      fragmentShader: pileFragment,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(g, this.pileMat);
    m.name = 'implosion-pile';
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.raycast = () => {};
    m.visible = false;
    this.pile = m;
    this.geometries.push(g);
    this.materials.push(this.pileMat);
    this.group.add(m);
  }

  private buildEffects() {
    const tier = this.tier;
    const tex = puffAtlas(this.d.quality.name === 'desktop' ? 256 : 128);
    this.textures.push(tex);
    const near = this.nearFade();
    const common = () => ({
      uNear: { value: new THREE.Vector2(near[0], near[1]) },
      uGround: { value: this.ground },
      uLit: { value: new THREE.Color(1, 1, 1) },
      uShade: { value: new THREE.Color(0.3, 0.3, 0.3) },
    });
    const dustMat = new THREE.ShaderMaterial({
      name: 'implosion-dust',
      uniforms: { ...common(), uTex: { value: tex } },
      vertexShader: billboardVertex,
      fragmentShader: dustFragment,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const sparkMat = new THREE.ShaderMaterial({
      name: 'implosion-sparks',
      uniforms: { ...common(), uLit: { value: new THREE.Color(2.4, 1.9, 1.3) } },
      vertexShader: billboardVertex,
      fragmentShader: sparkFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.dust = new Billboards(tier.puffs, dustMat, true);
    this.dust.mesh.name = 'implosion-dust';
    this.dust.center.copy(this.center);
    this.dust.reach = this.dangerRadius - 6;
    this.sparks = new Billboards(tier.sparks, sparkMat, false);
    this.sparks.mesh.name = 'implosion-sparks';
    this.materials.push(dustMat, sparkMat);
    this.geometries.push(this.dust.geo, this.sparks.geo);
    this.group.add(this.dust.mesh, this.sparks.mesh);

    // Fine dust hanging in the air, drifting with the breeze toward the street.
    const seeds = new Float32Array(tier.motes * 4);
    const rnd = makeRand(4242);
    for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4));
    mg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(tier.motes * 3), 3));
    const moteMat = new THREE.ShaderMaterial({
      name: 'implosion-motes',
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 900 },
        uNear: { value: new THREE.Vector2(near[0], near[1]) },
        uCenter: { value: new THREE.Vector3(this.center.x, this.ground, this.center.z + 30) },
        uExtent: { value: new THREE.Vector3(150, 55, 110) },
        uAlpha: { value: 0 },
        uColor: { value: new THREE.Color(0.8, 0.7, 0.6) },
      },
      vertexShader: moteVertex,
      fragmentShader: moteFragment,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const motes = new THREE.Points(mg, moteMat);
    motes.name = 'implosion-motes';
    motes.frustumCulled = false;
    motes.matrixAutoUpdate = false;
    motes.raycast = () => {};
    motes.visible = false;
    motes.renderOrder = 8;
    this.motes = motes;
    this.geometries.push(mg);
    this.materials.push(moteMat);
    this.group.add(motes);

    // A pale layer settling on the street and the drive.
    const R = this.dustReach + 20;
    const gg = new THREE.PlaneGeometry(R * 2, R * 2).rotateX(-Math.PI / 2).translate(this.center.x, this.ground + 0.035, this.center.z + R * 0.35);
    const gm = new THREE.ShaderMaterial({
      name: 'implosion-ground-dust',
      uniforms: {
        uAmt: { value: 0 },
        uCenter: { value: new THREE.Vector3(this.center.x, this.ground, this.center.z) },
        uReach: { value: this.dustReach + 6 },
        uColor: { value: new THREE.Color(0.55, 0.49, 0.42) },
      },
      vertexShader: groundVertex,
      fragmentShader: groundFragment,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });
    const gd = new THREE.Mesh(gg, gm);
    gd.name = 'implosion-ground-dust';
    gd.matrixAutoUpdate = false;
    gd.raycast = () => {};
    gd.visible = false;
    gd.renderOrder = 2;
    this.groundDust = gd;
    this.geometries.push(gg);
    this.materials.push(gm);
    this.group.add(gd);
  }

  /** How near a puff may come before it's gone (m): further in a headset. */
  private nearFade(): [number, number] {
    return this.d.inXR() ? [6, 28] : [4, 22];
  }

  /** PALAZZO LAGO in gold across the top of the slab, the last light on it. */
  private buildSign() {
    if (typeof document === 'undefined' || !this.towers.length) return;
    const t = this.towers[0];
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 160;
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, 1024, 160);
    g.font = 'bold 118px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(255, 190, 90, 0.9)';
    g.shadowBlur = 22;
    g.fillStyle = '#ffd98a';
    g.fillText('PALAZZO  LAGO', 512, 84);
    g.shadowBlur = 0;
    g.fillStyle = '#fff4d8';
    g.fillText('PALAZZO  LAGO', 512, 84);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    const w = Math.min(t.sx * 0.62, 60);
    const geo = new THREE.PlaneGeometry(w, w * (160 / 1024));
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.name = 'implosion-sign';
    m.matrixAutoUpdate = false;
    m.raycast = () => {};
    m.renderOrder = 3;
    this.signLocal.set(0, t.H - 7.5, t.sz / 2 + 0.35);
    this.sign = m;
    this.geometries.push(geo);
    this.materials.push(mat);
    this.group.add(m);
    this.poseSign(0);
  }

  /** Stop (or resume) the city drawing its own tower. */
  private cutHole(on: boolean) {
    const h = this.hotel?.hole;
    if (!h) return;
    if (!on) {
      h.min.set(1e9, 1e9, 1e9);
      h.max.set(-1e9, -1e9, -1e9);
      h.seeds?.set(-9, -9, -9, -9);
      return;
    }
    const seeds = [...new Set(this.boxes().map((b) => b.seed))];
    h.seeds?.set(seeds[0] ?? -9, seeds[1] ?? -9, seeds[2] ?? -9, seeds[3] ?? -9);
    // Down past the towers' feet: every corner of their boxes must be in (a triangle half in would be stretched across the view).
    h.min.set(Infinity, this.ground - 2, Infinity);
    h.max.set(-Infinity, -Infinity, -Infinity);
    for (const b of this.boxes()) {
      const c = Math.cos(b.yaw),
        s = Math.sin(b.yaw);
      for (const [ax, az] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const lx = (ax * b.sx) / 2,
          lz = (az * b.sz) / 2;
        const x = b.x + c * lx + s * lz,
          z = b.z - s * lx + c * lz;
        h.min.x = Math.min(h.min.x, x - 0.5);
        h.min.z = Math.min(h.min.z, z - 0.5);
        h.max.x = Math.max(h.max.x, x + 0.5);
        h.max.z = Math.max(h.max.z, z + 0.5);
      }
      h.max.y = Math.max(h.max.y, b.y + b.sy / 2 + 1);
    }
  }

  // ---- firing -------------------------------------------------------------------------------

  fire(o: { delay?: number; onCharges?(): void; onCollapsed?(): void; onSettled?(): void } = {}): void {
    if (this.disposed || this.fired) return;
    if (this._phase === 'idle') this.prime();
    this.fired = true;
    this.cb = o;
    this.wait = Math.max(0, o.delay ?? 0);
    this.T = 0;
    this.schedule();
    if (this.wait === 0) this.begin();
  }

  private begin() {
    this._phase = 'charges';
    if (!this.told.charges) {
      this.told.charges = true;
      this.cb.onCharges?.();
    }
  }

  /** The charges, the sounds and the shocks, on the sequence's clock. */
  private schedule() {
    const ev: { at: number; run: () => void }[] = [];
    const rnd = this.rnd;
    const delayOf = (p: THREE.Vector3) => {
      this.d.camera.getWorldPosition(this.eye);
      return this.eye.distanceTo(p) / SOUND_SPEED;
    };
    const tw0 = this.towers[0];
    const far = tw0 ? delayOf(this.v.copy(tw0.base).setY(this.ground + 20)) : 0.25;
    // Bands in the order they go: the slab's base, the wings' bases, the kink, the upper floors, then the
    // kickers at the base again; each a ripple across the face a few hundredths apart.
    const order: [number, number, number][] = [];
    if (tw0) {
      order.push([0, 0, 0.9], [0, 1, 1.15]);
      this.towers.slice(1).forEach((_, k) => order.push([k + 1, 0, 1.35 + k * 0.18]));
      order.push([0, 2, 1.75]);
      this.towers.slice(1).forEach((_, k) => order.push([k + 1, 1, 2.0 + k * 0.15]));
      order.push([0, 3, 2.35], [0, 4, 2.7]);
      this.towers.slice(1).forEach((_, k) => order.push([k + 1, 2, 2.85 + k * 0.12]));
      order.push([0, 0, 3.45]);
      this.towers.slice(1).forEach((_, k) => order.push([k + 1, 0, 3.6 + k * 0.1]));
    }
    for (const [ti, bi, at] of order) {
      const t = this.towers[ti];
      const y = t.bands[bi];
      const n = ti === 0 ? 9 : 4;
      for (let k = 0; k < n + 2; k++) {
        const when = at + k * 0.045 + rnd() * 0.02;
        // Across the street face, then one round each end.
        const face = k < n ? 0 : k === n ? 1 : -1;
        const lx = face === 0 ? -t.sx / 2 + ((k + 0.5) / n) * t.sx : (face * t.sx) / 2;
        const lz = face === 0 ? t.sz / 2 : (rnd() - 0.5) * t.sz * 0.8;
        ev.push({ at: when, run: () => this.charge(t, lx, y, lz, face) });
        if (k % 2 === 0) ev.push({ at: when + far, run: () => this.pop(0.55 + rnd() * 0.45, 0.85 + rnd() * 0.3) });
      }
      ev.push({ at: at + far + 0.05, run: () => this.d.haptic?.(0.18, 30) });
      ev.push({ at: at + far + 0.1, run: () => this.glass(0.22) });
    }
    // The last kicker, a beat before it goes: a small flash on a flat screen (never in a headset).
    ev.push({ at: 3.47, run: () => this.screenFlash() });
    // The ground shock and the rumble, as sound would bring them.
    ev.push({ at: T_COLLAPSE + 0.3 + far, run: () => this.rumble() });
    ev.push({ at: T_COLLAPSE + 1.1 + far, run: () => this.d.haptic?.(0.9, 450) });
    for (let k = 0; k < 12; k++) ev.push({ at: T_COLLAPSE + 1.6 + far + k * 0.35, run: () => this.d.haptic?.(0.65 * (1 - k / 12) + 0.08, 260) });
    ev.push({ at: T_COLLAPSE + 3.2 + far, run: () => this.roar() });
    ev.push({ at: T_COLLAPSE + 4.2 + far, run: () => this.glass(0.3) });
    ev.sort((a, b) => a.at - b.at);
    this.events = ev;
  }

  // ---- every frame --------------------------------------------------------------------------

  update(dt: number): void {
    if (this.disposed || !this.fired || this._phase === 'idle') return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (this.wait > 0) {
      this.wait -= dt;
      if (this.wait > 0) return;
      dt = -this.wait;
      this.wait = 0;
      this.begin();
    }
    if (this._phase === 'done' && !this.dust?.live && !this.sparks?.live) return;
    this.T += dt;
    const T = this.T;
    while (this.events.length && this.events[0].at <= T) this.events.shift()!.run();

    const dawn = dawnLevel();
    this.d.camera.getWorldPosition(this.eye);
    const cm = this.chunkMat!,
      pm = this.pileMat!;
    cm.uniforms.uDawn.value = dawn;
    pm.uniforms.uDawn.value = dawn;
    // The lights go out, top floor to bottom, before the first charge.
    const top = this.ground + (this.towers[0]?.H ?? 120) + 2;
    const k = THREE.MathUtils.smoothstep(T, 0.1, 0.85);
    cm.uniforms.uOutY.value = T < 0.1 ? 1e5 : THREE.MathUtils.lerp(top, this.ground - 1, k);

    if (T >= T_COLLAPSE) this.collapse(T - T_COLLAPSE, dt);
    const dusty = THREE.MathUtils.smoothstep(T, T_COLLAPSE + 1, T_COLLAPSE + 7);
    cm.uniforms.uDust.value = dusty;
    pm.uniforms.uDust.value = dusty;

    this.updateParticles(T, dt, dawn);

    if (this._phase === 'charges' && T >= T_COLLAPSE) {
      this._phase = 'collapse';
      if (this.pile) this.pile.visible = true;
    }
    if (this._phase === 'collapse' && T >= T_DUST) {
      this._phase = 'dust';
      if (!this.told.collapsed) {
        this.told.collapsed = true;
        this.cb.onCollapsed?.();
      }
    }
    if (this._phase === 'dust' && T >= T_END) {
      this._phase = 'done';
      // What's left: the rubble. The air's clear.
      this.dust?.clear();
      this.sparks?.clear();
      if (this.motes) this.motes.visible = false;
      if (!this.told.settled) {
        this.told.settled = true;
        this.cb.onSettled?.();
      }
    }
  }

  /** One charge going off at a point on a tower's face (tower frame), facing out along `face`. */
  private charge(t: Tower, lx: number, ly: number, lz: number, face: number) {
    const rnd = this.rnd;
    const c = Math.cos(t.yaw),
      s = Math.sin(t.yaw);
    const nx = face === 0 ? 0 : face,
      nz = face === 0 ? 1 : 0;
    const wx = c * nx + s * nz,
      wz = -s * nx + c * nz;
    const x = t.base.x + c * lx + s * lz + wx * 0.6,
      y = t.base.y + ly,
      z = t.base.z - s * lx + c * lz + wz * 0.6;
    const sp = this.sparks!;
    const big = this.d.quality.name === 'desktop' ? 1 : 1.25;
    sp.spawn(x, y, z, 0, 0, 0, (4 + rnd() * 3) * big, 0, 0.14 + rnd() * 0.06, 1, 1, 1, rnd);
    const glints = this.tier.sparks >= 300 ? 5 : this.tier.sparks >= 200 ? 3 : 2;
    for (let i = 0; i < glints; i++) {
      const v = 6 + rnd() * 9;
      sp.spawn(x, y + (rnd() - 0.5) * 2, z, wx * v + (rnd() - 0.5) * 6, 2 + rnd() * 5, wz * v + (rnd() - 0.5) * 6, 0.35 + rnd() * 0.35, 0, 1.6 + rnd() * 1.2, 0.9, 1, 2, rnd);
    }
    const du = this.dust!;
    const sm = this.sizeMul();
    // One small puff a charge (every other one on the lighter tiers: the pool is for the big cloud).
    if (this.rate() < 0.6 && rnd() < 0.5) return;
    const v = 4 + rnd() * 5;
    du.spawn(x + wx * 1.5, y + (rnd() - 0.5) * 1.5, z + wz * 1.5, wx * v + (rnd() - 0.5) * 2, 0.5 + rnd() * 1.5, wz * v + (rnd() - 0.5) * 2, (1.6 + rnd() * 1.4) * sm, 0.5 + rnd() * 0.5, 4 + rnd() * 2.5, 0.6, 1.35, 0, rnd);
  }

  /** Lower tiers have fewer puffs: each one a little bigger, so the cloud has the same volume. */
  private sizeMul() {
    return Math.pow(760 / this.tier.puffs, 0.45);
  }

  /** Emission scaled to the budget (fewer puffs, fewer spawns). */
  private rate() {
    return this.tier.puffs / 760;
  }

  private collapse(tt: number, dt: number) {
    const G = this.ground;
    const rnd = this.rnd;
    for (const t of this.towers) {
      const tk = tt - t.start;
      t.t = tk;
      t.drop = tk > 0 ? 0.5 * t.accel * tk * tk : 0;
      t.speed = tk > 0 ? t.accel * tk : 0;
      const tilt = tk > 0 ? t.tiltMax * THREE.MathUtils.smoothstep(tk, 0.2, 4.2) : 0;
      // Lower: straight down. Upper: folded about the kink's far edge, then down.
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), t.yaw);
      t.qLower.copy(this.q);
      t.lower.compose(this.v2.copy(t.base).setY(G - t.drop), this.q, this.one);
      this.q2.setFromAxisAngle(t.tiltAxis, tilt);
      t.qUpper.copy(this.q).multiply(this.q2);
      this.m4.makeTranslation(t.pivot.x, t.pivot.y, t.pivot.z);
      this.m4b.makeRotationFromQuaternion(this.q2);
      this.m4.multiply(this.m4b);
      this.m4b.makeTranslation(-t.pivot.x, -t.pivot.y, -t.pivot.z);
      this.m4.multiply(this.m4b);
      t.upper.copy(t.lower).multiply(this.m4);
      // The kink blows out a beat in.
      if (!t.kinked && tk > 0.12) {
        t.kinked = true;
        this.kinkDust(t);
      }
    }
    const pm = this.pileMat!.uniforms.uPileH.value as THREE.Vector3;
    const ph = (i: number) => {
      const t = this.towers[i];
      return t ? t.pileH * THREE.MathUtils.smoothstep(t.drop / (t.H + 8), 0, 1) : 0;
    };
    pm.set(ph(0), ph(1), ph(2));

    const mesh = this.chunks!;
    const n = this.n;
    const P = this.cPos,
      V = this.cVel,
      Q = this.cQuat,
      W = this.cSpin;
    const du = this.dust!;
    const sm = this.sizeMul();
    for (let i = 0; i < n; i++) {
      const st = this.cState[i];
      if (st === State.Gone) continue;
      const t = this.towers[this.cTower[i]];
      if (st === State.Attached) {
        if (t.t <= 0) continue;
        this.attachedPose(i, t.t);
        const yb = this.v.y - this.cHalf[i];
        const kink = this.cUpper[i] === 0 && Math.abs(this.cLocal[i * 3 + 1] - t.kinkY) < this.cHalf[i] * 2.2 && this.cEdge[i] && t.t > 0.15 && t.t < 0.5;
        if (kink && rnd() < dt * 6) this.loosen(i, t, 7 + rnd() * 5);
        else if (yb < this.pileTop(this.v.x, this.v.z) + 0.5) {
          // Crushed into the ground, or broken off the edge and thrown out onto the pile.
          if (this.cEdge[i] === 2) this.loosen(i, t, 3 + rnd() * 6);
          else if (this.v.y + this.cHalf[i] < G - 0.5) {
            this.cState[i] = State.Gone;
            this.m4.makeScale(0, 0, 0);
            mesh.setMatrixAt(i, this.m4);
          }
        }
        continue;
      }
      // Loose: thrown, tumbling, breaking up as it goes, onto the pile.
      this.cAge[i] += dt;
      const j = i * 3;
      if (st === State.Loose) {
        V[j + 1] -= G_LOOSE * dt;
        const dr = Math.exp(-dt * 0.15);
        V[j] *= dr;
        V[j + 2] *= dr;
        P[j] += V[j] * dt;
        P[j + 1] += V[j + 1] * dt;
        P[j + 2] += V[j + 2] * dt;
        this.spinQuat(i, dt);
        this.cScale[i] = 1 - 0.45 * Math.min(1, this.cAge[i] / 1.6);
        const half = this.cHalf[i] * this.cScale[i];
        const floor = this.pileTop(P[j], P[j + 2]);
        if (P[j + 1] - half < floor) {
          P[j + 1] = floor + half * 0.4;
          const hit = Math.abs(V[j + 1]);
          V[j + 1] = hit * 0.12;
          V[j] *= 0.35;
          V[j + 2] *= 0.35;
          W[j] *= 0.4;
          W[j + 1] *= 0.4;
          W[j + 2] *= 0.4;
          if (hit > 6 && rnd() < 0.5 * this.rate() + 0.15) du.spawn(P[j], P[j + 1] + 1, P[j + 2], V[j] * 2, 2 + rnd() * 2, V[j + 2] * 2, (5 + rnd() * 4) * sm, 2.5, 14 + rnd() * 8, 0.7, 0.95, 0, rnd);
          if (hit < 2.5) this.cState[i] = State.Settled;
        }
        // A thin trail of dust off what's flying.
        this.cTrail[i] -= dt;
        if (this.cTrail[i] <= 0 && V[j + 1] < -3) {
          this.cTrail[i] = 0.6 / Math.max(0.3, this.rate());
          du.spawn(P[j], P[j + 1], P[j + 2], V[j] * 0.2, V[j + 1] * 0.1, V[j + 2] * 0.2, (2.5 + rnd() * 2) * sm, 1.5, 7 + rnd() * 5, 0.55, 1.05, 0, rnd);
        }
      } else {
        // Settled: sinking into the rubble as the pile takes it.
        const half = this.cHalf[i] * this.cScale[i];
        const floor = this.pileTop(P[j], P[j + 2]);
        P[j + 1] = Math.max(floor - half * 0.6, P[j + 1] - dt * 0.6);
      }
      this.q.set(Q[i * 4], Q[i * 4 + 1], Q[i * 4 + 2], Q[i * 4 + 3]);
      const s = this.cScale[i];
      this.m4.compose(this.v.set(P[j], P[j + 1], P[j + 2]), this.q, this.sc.set(s, s * 0.8, s));
      mesh.setMatrixAt(i, this.m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.poseSign(tt, dt);
    this.collapseDust(dt);
  }

  /** Where a standing piece is now: its tower's segment, buckling a little more as it goes. */
  private attachedPose(i: number, tk: number) {
    const t = this.towers[this.cTower[i]];
    const L = this.cLocal,
      J = this.cJit;
    const j = i * 3,
      jj = i * 7;
    const crumple = tk > 0 ? THREE.MathUtils.smoothstep(tk, 0.25, 3.5) : 0;
    this.v.set(L[j] + J[jj + 4] * crumple, L[j + 1] + J[jj + 5] * crumple, L[j + 2] + J[jj + 6] * crumple);
    const up = this.cUpper[i] === 1 && tk > 0;
    this.v.applyMatrix4(up ? t.upper : tk > 0 ? t.lower : this.m4b.compose(t.base, this.q2.setFromAxisAngle(this.v2.set(0, 1, 0), t.yaw), this.one));
    if (tk > 0) this.q.copy(up ? t.qUpper : t.qLower);
    else this.q.setFromAxisAngle(this.v2.set(0, 1, 0), t.yaw);
    if (crumple > 0) {
      this.q2.setFromAxisAngle(this.v2.set(J[jj], J[jj + 1], J[jj + 2]), J[jj + 3] * crumple);
      this.q.multiply(this.q2);
    }
    this.m4.compose(this.v, this.q, this.one);
    this.chunks!.setMatrixAt(i, this.m4);
    this.cPos[j] = this.v.x;
    this.cPos[j + 1] = this.v.y;
    this.cPos[j + 2] = this.v.z;
    this.cQuat.set([this.q.x, this.q.y, this.q.z, this.q.w], i * 4);
  }

  /** A standing piece breaks away: falling as fast as the tower was, thrown outward. */
  private loosen(i: number, t: Tower, out: number) {
    const rnd = this.rnd;
    const j = i * 3;
    let dx = this.cPos[j] - t.base.x,
      dz = this.cPos[j + 2] - t.base.z;
    const r = Math.hypot(dx, dz) || 1;
    dx /= r;
    dz /= r;
    this.cVel[j] = dx * out + (rnd() - 0.5) * 3;
    this.cVel[j + 1] = -t.speed * 0.8 + rnd() * 3;
    this.cVel[j + 2] = dz * out + (rnd() - 0.5) * 3;
    this.cSpin[j] = (rnd() - 0.5) * 2.4;
    this.cSpin[j + 1] = (rnd() - 0.5) * 1.2;
    this.cSpin[j + 2] = (rnd() - 0.5) * 2.4;
    this.cAge[i] = 0;
    this.cTrail[i] = rnd() * 0.3;
    this.cState[i] = State.Loose;
  }

  private spinQuat(i: number, dt: number) {
    const Q = this.cQuat,
      W = this.cSpin;
    const k = i * 4,
      j = i * 3;
    const wx = W[j],
      wy = W[j + 1],
      wz = W[j + 2];
    let x = Q[k],
      y = Q[k + 1],
      z = Q[k + 2],
      w = Q[k + 3];
    const h = dt * 0.5;
    x += h * (wx * w + wy * z - wz * y);
    y += h * (wy * w + wz * x - wx * z);
    z += h * (wz * w + wx * y - wy * x);
    w += h * (-wx * x - wy * y - wz * z);
    const l = Math.hypot(x, y, z, w) || 1;
    Q[k] = x / l;
    Q[k + 1] = y / l;
    Q[k + 2] = z / l;
    Q[k + 3] = w / l;
  }

  /** The rubble's height here (the ground away from it). */
  private pileTop(x: number, z: number): number {
    const pm = this.pileMat!.uniforms.uPileH.value as THREE.Vector3;
    let h = this.ground;
    for (let k = 0; k < this.towers.length; k++) {
      const t = this.towers[k];
      const H = k === 0 ? pm.x : k === 1 ? pm.y : pm.z;
      if (H <= 0) continue;
      const c = Math.cos(t.yaw),
        s = Math.sin(t.yaw);
      const dx = x - t.base.x,
        dz = z - t.base.z;
      const lx = (c * dx - s * dz) / t.pileA,
        lz = (s * dx + c * dz) / t.pileB;
      const r2 = lx * lx + lz * lz;
      if (r2 < 1) h = Math.max(h, this.ground + H * Math.pow(1 - r2, 0.6) - 0.4);
    }
    return h;
  }

  private poseSign(tt: number, dt = 0) {
    const m = this.sign;
    if (!m) return;
    const t = this.towers[0];
    const st = this.signState;
    const mat = m.material as THREE.MeshBasicMaterial;
    if (st.gone) return;
    if (!st.loose) {
      this.signP.copy(this.signLocal).applyMatrix4(tt > 0 && t.t > 0 ? t.upper : this.m4b.compose(t.base, this.q2.setFromAxisAngle(this.v2.set(0, 1, 0), t.yaw), this.one));
      this.signQ.copy(tt > 0 && t.t > 0 ? t.qUpper : this.q2.setFromAxisAngle(this.v2.set(0, 1, 0), t.yaw));
      m.matrix.compose(this.signP, this.signQ, this.one);
      if (tt > 0.4) {
        // Flickering as the power to it fails.
        const f = Math.sin(tt * 53) * Math.sin(tt * 31.7) > 0.25 ? 0.35 : 1;
        mat.color.setScalar(f);
      }
      if (tt > 0 && this.signP.y < this.pileTop(this.signP.x, this.signP.z) + 6) {
        st.loose = true;
        st.vy = -t.speed;
        st.vz = -2;
        st.spin = -0.6;
        mat.color.setScalar(0.12);
        const rnd = this.rnd;
        for (let i = 0; i < 6; i++) this.sparks!.spawn(this.signP.x + (rnd() - 0.5) * 20, this.signP.y, this.signP.z + 1, (rnd() - 0.5) * 6, 3 + rnd() * 4, 2 + rnd() * 3, 0.5, 0, 1.2, 1, 1, 2, rnd);
      }
      return;
    }
    st.vy -= G_LOOSE * dt;
    this.signP.y += st.vy * dt;
    this.signP.z += st.vz * dt;
    this.q2.setFromAxisAngle(this.v2.set(1, 0, 0), st.spin * dt);
    this.signQ.multiply(this.q2);
    m.matrix.compose(this.signP, this.signQ, this.one);
    if (this.signP.y < this.pileTop(this.signP.x, this.signP.z) - 3) {
      st.gone = true;
      m.visible = false;
    }
  }

  private kinkDust(t: Tower) {
    const rnd = this.rnd;
    const du = this.dust!;
    const sm = this.sizeMul();
    const count = Math.round(22 * Math.max(0.5, this.rate()));
    for (let i = 0; i < count; i++) this.wallPuff(t, this.ground + t.kinkY - t.drop + (rnd() - 0.5) * 6, 6 + rnd() * 6, 1 + rnd() * 2, (5 + rnd() * 4) * sm, du);
  }

  /** A puff at a point round a tower's footprint (tower frame perimeter), thrown outward. */
  private wallPuff(t: Tower, y: number, out: number, up: number, size: number, du: Billboards) {
    const rnd = this.rnd;
    // A point on the perimeter: more along the long faces.
    const per = 2 * (t.sx + t.sz);
    let u = rnd() * per;
    let lx: number, lz: number, nx: number, nz: number;
    if (u < t.sx) {
      lx = -t.sx / 2 + u;
      lz = t.sz / 2;
      nx = 0;
      nz = 1;
    } else if ((u -= t.sx) < t.sx) {
      lx = -t.sx / 2 + u;
      lz = -t.sz / 2;
      nx = 0;
      nz = -1;
    } else if ((u -= t.sx) < t.sz) {
      lx = t.sx / 2;
      lz = -t.sz / 2 + u;
      nx = 1;
      nz = 0;
    } else {
      u -= t.sz;
      lx = -t.sx / 2;
      lz = -t.sz / 2 + u;
      nx = -1;
      nz = 0;
    }
    const c = Math.cos(t.yaw),
      s = Math.sin(t.yaw);
    const wx = c * nx + s * nz,
      wz = -s * nx + c * nz;
    // The street side gets more of it (the surge rolls toward you along the drive).
    const bias = wz > 0.3 ? 1.25 : wz < -0.3 ? 0.75 : 1;
    const tx = -wz,
      tz = wx;
    const tang = (rnd() - 0.5) * 0.5 * out;
    du.spawn(t.base.x + c * lx + s * lz + wx * 2, Math.max(this.ground + size * 0.3, y), t.base.z - s * lx + c * lz + wz * 2, (wx * out + tx * tang) * bias, up, (wz * out + tz * tang) * bias, size, 1.1 + rnd() * 1.1, 24 + rnd() * 12, 0.75, 0.75 + rnd() * 0.3, 0, rnd);
  }

  /** The base surge and the dust climbing the faces while the tower goes down into it. */
  private collapseDust(dt: number) {
    const rnd = this.rnd;
    const du = this.dust!;
    const sm = this.sizeMul();
    const r = this.rate();
    for (const t of this.towers) {
      if (t.t <= 0 || t.drop > t.H + 12) continue;
      const weight = (t.sx * t.sz) / (92 * 26);
      const crushing = Math.min(1, t.speed / 20);
      // Puffs per second: the slab's base sends out ~45 at full crush on desktop, the faces ~25.
      t.accBase += dt * 30 * r * crushing * Math.sqrt(weight) + dt * 4 * r;
      t.accWall += dt * 18 * r * crushing * Math.sqrt(weight);
      while (t.accBase >= 1) {
        t.accBase -= 1;
        this.wallPuff(t, this.ground + 2 + rnd() * 6, 13 + rnd() * 13, 0.5 + rnd() * 3, (7 + rnd() * 5) * sm, du);
      }
      while (t.accWall >= 1) {
        t.accWall -= 1;
        // Climbing the faces: as high as the crush has reached (the floors going in at the ground).
        const y = this.ground + rnd() * Math.min(40, 8 + t.drop * 0.35);
        this.wallPuff(t, y, 2 + rnd() * 5, 5 + rnd() * 9, (6 + rnd() * 5) * sm, du);
      }
    }
  }

  private updateParticles(T: number, dt: number, dawn: number) {
    const du = this.dust!,
      sp = this.sparks!;
    du.step(dt, this.ground);
    sp.step(dt, this.ground);
    // Dawn-lit dust: warm peach on the sunny side, cool grey in its own shade; at night the city's glow.
    const dm = du.mesh.material as THREE.ShaderMaterial;
    (dm.uniforms.uLit.value as THREE.Color).setRGB(0.32 + 0.62 * dawn, 0.25 + 0.53 * dawn, 0.2 + 0.43 * dawn);
    (dm.uniforms.uShade.value as THREE.Color).setRGB(0.07 + 0.27 * dawn, 0.065 + 0.265 * dawn, 0.075 + 0.305 * dawn);
    const fade = T > T_END - 8 ? Math.max(0, (T_END - T) / 8) : 1;
    du.write(this.eye, fade);
    sp.write(this.eye, 1);
    // The fine dust: in after the crash, hanging, gone by the end.
    const mo = this.motes!;
    const mm = mo.material as THREE.ShaderMaterial;
    const a = THREE.MathUtils.smoothstep(T, T_COLLAPSE + 2, T_COLLAPSE + 8) * (1 - THREE.MathUtils.smoothstep(T, T_END - 14, T_END - 1));
    mo.visible = a > 0.002;
    mm.uniforms.uTime.value = Math.max(0, T - T_COLLAPSE);
    mm.uniforms.uAlpha.value = a * 0.55;
    (mm.uniforms.uColor.value as THREE.Color).setRGB(0.35 + 0.55 * dawn, 0.3 + 0.48 * dawn, 0.26 + 0.4 * dawn);
    // The street dusts over.
    const gd = this.groundDust!;
    const gm = gd.material as THREE.ShaderMaterial;
    const amt = 0.42 * THREE.MathUtils.smoothstep(T, T_COLLAPSE + 3, T_DUST + 14);
    gd.visible = amt > 0.002;
    gm.uniforms.uAmt.value = amt;
    (gm.uniforms.uColor.value as THREE.Color).setRGB(0.25 + 0.38 * dawn, 0.22 + 0.33 * dawn, 0.19 + 0.27 * dawn);
  }

  // ---- sound, haptics, the screen ----------------------------------------------------------

  private prepareAudio() {
    const own = this.d.audio ?? null;
    const listener = (this.d.sound as { listener?: THREE.AudioListener }).listener;
    // (A listener with no running context, a stand-in: the game's samples instead.)
    this.audioOut = own ?? (listener?.context && typeof listener.getInput === 'function' ? { context: listener.context, destination: listener.getInput() } : null);
    if (!this.audioOut) return;
    try {
      this.bufs = synthBuffers(this.audioOut.context);
    } catch {
      this.audioOut = null;
    }
  }

  private playBuf(buf: AudioBuffer, volume: number, rate = 1) {
    const a = this.audioOut;
    if (!a || a.context.state !== 'running') return false;
    const ctx = a.context;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(a.destination);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
    src.start();
    return true;
  }

  /** Where the game's own samples play from when there's no synth: toward the tower, near enough to hear. */
  private near(): THREE.Vector3 {
    this.d.camera.getWorldPosition(this.eye);
    return this.v2.copy(this.center).setY(this.eye.y + 6).sub(this.eye).setLength(14).add(this.eye);
  }

  private pop(volume: number, rate: number) {
    const b = this.bufs;
    if (b && this.playBuf(b.pops[Math.floor(this.rnd() * b.pops.length)], volume * 0.9, rate)) return;
    this.d.sound.play('thunk', this.near(), { volume: volume, rate: 0.45 * rate, ref: 30, rolloff: 0.5 });
  }

  private glass(volume: number) {
    this.d.sound.play('shatter', this.near(), { volume, rate: 0.7 + this.rnd() * 0.2, ref: 30, rolloff: 0.5 });
  }

  private rumble() {
    const b = this.bufs;
    if (b && this.playBuf(b.rumble, 1)) return;
    this.d.sound.play('thunk', this.near(), { volume: 1, rate: 0.3, ref: 40, rolloff: 0.4 });
    this.d.sound.play('shatter', this.near(), { volume: 0.5, rate: 0.5, ref: 40, rolloff: 0.4 });
  }

  private roar() {
    const b = this.bufs;
    if (b) this.playBuf(b.roar, 0.7);
  }

  /** A small warm flash on a flat screen; never in a headset. */
  private screenFlash() {
    if (this.d.inXR() || typeof document === 'undefined' || !document.body?.appendChild) return;
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 35%, rgba(255,236,200,0.22), rgba(255,236,200,0) 60%);z-index:70;pointer-events:none;opacity:1;transition:opacity 0.6s ease-out';
    document.body.appendChild(el);
    this.flashEl = el;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => (el.style.opacity = '0')));
    setTimeout(() => {
      el.remove();
      if (this.flashEl === el) this.flashEl = null;
    }, 800);
  }

  // ---- the end ------------------------------------------------------------------------------

  /** Remove everything (no leaks). The tower stays gone once it's been fired; before that it's put back. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.fired) this.cutHole(false);
    this.group.removeFromParent();
    this.group.clear();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.chunks?.dispose();
    this.geometries = [];
    this.materials = [];
    this.textures = [];
    this.events = [];
    this.flashEl?.remove();
    this.flashEl = null;
    this.bufs = null;
    this.audioOut = null;
  }

  /** Dispose, and put the city's own tower back (another night). */
  restore(): void {
    this.dispose();
    this.cutHole(false);
  }
}

// ---------------------------------------------------------------------------------------------
// Synthesized sound: the charges' cracks, the collapse's rumble, the dust's roar
// ---------------------------------------------------------------------------------------------

function synthBuffers(ctx: BaseAudioContext) {
  const sr = ctx.sampleRate;
  const rnd = makeRand(8080);
  const white = () => rnd() * 2 - 1;
  const lp = (a: number) => {
    let y = 0;
    return (x: number) => (y += a * (x - y));
  };
  const make = (seconds: number, channels: number, fn: (t: number, ch: number) => number) => {
    const len = Math.floor(seconds * sr);
    const buf = ctx.createBuffer(channels, len, sr);
    for (let c = 0; c < channels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = fn(i / sr, c);
    }
    // Normalize to a safe peak.
    let peak = 0;
    for (let c = 0; c < channels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
    }
    if (peak > 0)
      for (let c = 0; c < channels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] *= 0.9 / peak;
      }
    return buf;
  };
  const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));
  // A charge 80 m away: a sharp crack dulled by the distance, a thump, and its slap off the towers across the road.
  const pop = (seed: number) => {
    const f1 = lp(0.35 + seed * 0.1),
      f2 = lp(0.08),
      f3 = lp(0.12);
    const thump = 55 + seed * 25;
    return make(1.1, 1, (t) => {
      const crack = f1(white()) * env(t, 0.0008, 0.012) * 1.6;
      const body = Math.sin(2 * Math.PI * thump * t * (1 - t * 0.6)) * env(t, 0.002, 0.07) * 0.9;
      const tail = f2(white()) * env(t, 0.01, 0.12) * 1.4;
      const e1 = t > 0.21 ? f3(white()) * env(t - 0.21, 0.002, 0.05) * 0.45 : 0;
      const e2 = t > 0.47 ? f3(white()) * env(t - 0.47, 0.004, 0.09) * 0.25 : 0;
      return crack + body + tail + e1 + e2;
    });
  };
  const pops = [pop(0), pop(0.5), pop(1)];
  // The collapse: a long, deep rumble with the crumbling and crashing in it (stereo, a little wide).
  const rb = [lp(0.004), lp(0.004)],
    rb2 = [lp(0.02), lp(0.02)],
    cr = [lp(0.18), lp(0.18)];
  // Crumbling: a stream of hits, densest early (an envelope per channel, laid down hit by hit).
  const RL = 14;
  const hitsEnv = [new Float32Array(Math.floor(RL * sr)), new Float32Array(Math.floor(RL * sr))];
  const tail = Math.floor(0.25 * sr);
  for (let c = 0; c < 2; c++)
    for (let k = 0; k < 140; k++) {
      const at = Math.floor(Math.pow(rnd(), 1.6) * 9 * sr);
      const e = hitsEnv[c];
      for (let i = 0; i < tail && at + i < e.length; i++) e[at + i] += Math.exp(-i / (0.04 * sr));
    }
  const rumble = make(RL, 2, (t, c) => {
    const shape = Math.min(1, t / 0.5) * (t < 5 ? 1 : Math.exp(-(t - 5) / 3.2));
    const deep = rb[c](white()) * 22 + Math.sin(2 * Math.PI * 31 * t + c) * 0.25 * shape + Math.sin(2 * Math.PI * 47 * t) * 0.15 * shape;
    const mid = rb2[c](white()) * 4;
    const hits = hitsEnv[c][Math.min(hitsEnv[c].length - 1, Math.floor(t * sr))];
    const crumble = cr[c](white()) * hits * 0.5;
    return (deep * 0.8 + mid * 0.6) * shape + crumble * Math.min(1, shape * 1.5);
  });
  // The dust rolling in: a broad hiss that swells and dies away.
  const ra = [lp(0.06), lp(0.06)],
    rl = [lp(0.008), lp(0.008)];
  const roar = make(10, 2, (t, c) => {
    const x = white();
    const band = ra[c](x) - rl[c](x);
    const shape = Math.sin(Math.PI * Math.min(1, t / 10)) ** 1.5 * (0.8 + 0.2 * Math.sin(t * 2.3 + c));
    return band * shape;
  });
  return { pops, rumble, roar };
}
