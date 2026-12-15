/**
 * Realistic WebXR hand joint sets (world positions by joint name) for tests:
 * a hand built from bone lengths and an orientation, with the fingers curled
 * and the thumb out, tucked or pinching.
 *
 * Two runtime conventions:
 *  - 'quest': all 25 joints, an adult hand.
 *  - 'aura': no finger metacarpal joints (some runtimes leave them out), a
 *    smaller hand, a few millimetres of jitter on every joint, and the
 *    thumb's base reported a little differently.
 */

export interface P {
  x: number;
  y: number;
  z: number;
}
export type Side = 'left' | 'right';
export type Convention = 'quest' | 'aura';

const add = (a: P, b: P, k = 1): P => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const scale = (a: P, k: number): P => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const cross = (a: P, b: P): P => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: P): P => scale(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));
const lerp = (a: P, b: P, k: number): P => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k });

export interface HandSpec {
  side?: Side;
  /** The wrist (world). */
  wrist?: P;
  /** Finger direction: wrist to knuckles (world). */
  fwd: P;
  /** The thumb side of the hand (world; made perpendicular to fwd). */
  thumbSide: P;
  /** Curl of index..pinky (0 open, 1 a fist), or one for all. */
  curl?: number | [number, number, number, number];
  thumb?: 'out' | 'tucked' | 'pinch';
  /** The thumb's lean toward the fingers' direction when out (0 straight out sideways). */
  thumbLean?: number;
  convention?: Convention;
  /** Seed for the jitter (aura). */
  seed?: number;
}

const FINGERS = [
  // name, knuckle along the thumb side (m), knuckle along fwd, bone lengths (proximal, intermediate, distal)
  ['index-finger', 0.022, 0.088, [0.043, 0.025, 0.022]],
  ['middle-finger', 0.003, 0.09, [0.047, 0.029, 0.024]],
  ['ring-finger', -0.015, 0.085, [0.044, 0.027, 0.023]],
  ['pinky-finger', -0.03, 0.077, [0.035, 0.02, 0.02]],
] as const;

/** A hand's joints (world). The palm faces fwd × thumbSide for a left hand (and the other way for a right). */
export function hand(s: HandSpec): Record<string, P> {
  const side = s.side ?? 'left';
  const conv = s.convention ?? 'quest';
  const k = conv === 'aura' ? 0.92 : 1;
  const w = s.wrist ?? { x: -0.12, y: 1.35, z: -0.38 };
  const f = norm(s.fwd);
  // Thumb side, perpendicular to fwd.
  const t0 = s.thumbSide;
  const tf = t0.x * f.x + t0.y * f.y + t0.z * f.z;
  const t = norm(add(t0, f, -tf));
  // Palm normal (out of the palm): left t = n × f → n = f × t; right t = f × n → n = t × f.
  const n = side === 'left' ? cross(f, t) : cross(t, f);
  const at = (df: number, dt: number, dn: number): P => add(add(add(w, f, df * k), t, dt * k), n, dn * k);
  const out: Record<string, P> = { wrist: w };
  const curls = typeof s.curl === 'number' || s.curl === undefined ? [s.curl ?? 0, s.curl ?? 0, s.curl ?? 0, s.curl ?? 0] : s.curl;
  FINGERS.forEach(([name, dt, df, bones], i) => {
    if (conv === 'quest') out[`${name}-metacarpal`] = at(0.025, dt * 0.5, 0);
    let p = at(df, dt, 0);
    out[`${name}-phalanx-proximal`] = p;
    // A relaxed open hand still curls a little.
    const c = Math.max(0.06, curls[i]);
    let a = 0;
    const bends = [1.5 * c, 1.65 * c, 1.0 * c];
    const names = ['phalanx-intermediate', 'phalanx-distal', 'tip'];
    for (let b = 0; b < 3; b++) {
      a += bends[b];
      p = add(p, add(scale(f, Math.cos(a)), n, Math.sin(a)), bones[b] * k);
      out[`${name}-${names[b]}`] = p;
    }
  });
  // The thumb: base (CMC) by the heel of the hand.
  const cmc = at(0.03, 0.022, 0.012);
  out['thumb-metacarpal'] = conv === 'aura' ? add(cmc, f, 0.006) : cmc;
  const lens = [0.045, 0.032, 0.027].map((l) => l * k);
  const mode = s.thumb ?? 'out';
  if (mode === 'out') {
    const d = norm(add(t, f, s.thumbLean ?? 0.3));
    let p = cmc;
    ['thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'].forEach((nm, i) => {
      p = add(p, d, lens[i]);
      out[nm] = p;
    });
  } else {
    // Tucked across the curled index and middle fingers, or onto the index tip (a pinch).
    const target =
      mode === 'pinch'
        ? add(out['index-finger-tip'], n, 0.006)
        : add(lerp(out['index-finger-phalanx-intermediate'], out['middle-finger-phalanx-intermediate'], 0.5), n, 0.014);
    const mcp = add(cmc, norm(add(add(scale(f, 0.6), n, 0.45), t, 0.1)), lens[0]);
    out['thumb-phalanx-proximal'] = mcp;
    out['thumb-phalanx-distal'] = lerp(mcp, target, 0.55);
    out['thumb-tip'] = target;
  }
  if (conv === 'aura') {
    // Deterministic jitter, ±3 mm.
    let seed = s.seed ?? 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (const key of Object.keys(out)) out[key] = add(out[key], { x: rnd(), y: rnd(), z: rnd() }, 0.003);
  }
  return out;
}

// --- Poses, for a head at the origin looking toward -Z (or rotated by `yaw`) ------------------

const rot = (p: P, yaw: number): P => ({ x: p.x * Math.cos(yaw) + p.z * Math.sin(yaw), y: p.y, z: -p.x * Math.sin(yaw) + p.z * Math.cos(yaw) });

/**
 * The left hand held up in front of you, the thumb tilted `deg` off straight up (+ toward your right)
 * by rolling the forearm (fingers pointing ahead). Rolled left that far turns the palm up; see `hitchhike`.
 */
export function rolled(deg: number, o: Partial<HandSpec> & { yaw?: number } = {}): Record<string, P> {
  const a = (deg * Math.PI) / 180;
  const yaw = o.yaw ?? 0;
  const head = { x: 0, y: 1.6, z: 0 };
  return hand({
    curl: 1,
    ...o,
    wrist: add(head, rot({ x: -0.12, y: -0.25, z: -0.33 }, yaw)),
    fwd: rot({ x: 0, y: 0.15, z: -1 }, yaw),
    thumbSide: rot({ x: Math.sin(a), y: Math.cos(a), z: 0 }, yaw),
  });
}

/** The left hand's thumb to the left, palm toward your face (a hitchhiker's thumb): fingers up. */
export function hitchhike(o: Partial<HandSpec> & { yaw?: number } = {}): Record<string, P> {
  const yaw = o.yaw ?? 0;
  return hand({
    curl: 1,
    ...o,
    wrist: add({ x: 0, y: 1.6, z: 0 }, rot({ x: -0.15, y: -0.3, z: -0.35 }, yaw)),
    fwd: rot({ x: 0.1, y: 1, z: -0.2 }, yaw),
    thumbSide: rot({ x: -1, y: 0, z: 0 }, yaw),
  });
}
