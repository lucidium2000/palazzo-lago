import type { CarPose } from './route';
import type { ShotId } from './script';
import { SEATS } from './limo';

/**
 * The opening's camera on a screen (desktop, phone): a few simple shots, cut
 * between on the script's lines (script.ts `shot`), each moving gently. In
 * VR there are no shots: you ride in the back seat the whole way (index.ts).
 * Pure (no three.js): tests check every shot keeps the horizon level and
 * looks at something sensible.
 *
 *   street  low, on the sidewalk ahead: the limo rolls toward you down the Strip
 *   pov     from your seat, looking at whoever's talking (a slow pan)
 *   side    tracking alongside on the hotel side, the boulevard's neon behind
 *   window  from your seat, out of the right-hand windows at the marquee
 *   hotel   from the drive's east end: the limo swings in off the Strip and rolls past
 *   arrive  from the sidewalk by the doors: it pulls up, your door opens
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface Shot {
  pos: V3;
  look: V3;
}

export interface ShotCtx {
  /** The limo now, and where it was when this shot began. */
  car: CarPose;
  from: CarPose;
  /** Seconds into the shot. */
  k: number;
  /** Whoever's talking (their head, world), if anyone. */
  speaker: V3 | null;
  /** The marquee (world). */
  sign: { x: number; z: number };
  /** Where the limo stops. */
  stop: { x: number; z: number };
}

/** A point in the limo's frame (x to its left, z forward) in the world. */
export function carPoint(c: { x: number; z: number; yaw: number }, x: number, y: number, z: number): V3 {
  const s = Math.sin(c.yaw),
    co = Math.cos(c.yaw);
  return { x: c.x + x * co + z * s, y, z: c.z - x * s + z * co };
}

/** Your eyes in the back seat (world). */
export function seatEye(c: { x: number; z: number; yaw: number }): V3 {
  return carPoint(c, SEATS.you.x, SEATS.you.eye, SEATS.you.z);
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export function shotCamera(id: ShotId, o: ShotCtx): Shot {
  const c = o.car;
  const head = { x: c.x, y: 1.15, z: c.z };
  switch (id) {
    case 'street': {
      // Planted on the near sidewalk ~18 m ahead of where the shot began, low; the limo comes to us.
      const p = carPoint(o.from, -4.2, 1.05, 18 + o.k * 0.4);
      return { pos: p, look: carPoint(c, 0, 1.0, 1.2) };
    }
    case 'side': {
      // Alongside on the car's right (the hotel side), drifting a little forward of it.
      const p = carPoint(c, -5.8, 1.7, 0.6 + Math.sin(o.k * 0.25) * 0.8);
      return { pos: p, look: carPoint(c, 0, 1.1, -0.3) };
    }
    case 'window': {
      const e = seatEye(c);
      // (Up at its face, but never craning more than ~25° up.)
      const d = Math.hypot(o.sign.x - e.x, o.sign.z - e.z);
      const sign = { x: o.sign.x, y: e.y + Math.min(5.2 - e.y, d * 0.45), z: o.sign.z };
      // Turned toward the sign, but never more than ~80° off the car's heading (a neck, not an owl).
      return { pos: e, look: clampLook(e, sign, c, 1.4) };
    }
    case 'hotel': {
      // From the east end of the drive, low, by the through lane: it swings in off the Strip and rolls past.
      return { pos: { x: 331.5, y: 1.35, z: 15.2 }, look: { x: head.x - 2, y: 1.5, z: head.z } };
    }
    case 'arrive': {
      // From the sidewalk by the doors, a little west: it pulls up; your door's on this side.
      return { pos: { x: o.stop.x - 6.5, y: 1.65, z: 3.4 }, look: { x: head.x + 0.8, y: 1.05, z: head.z - 0.6 } };
    }
    case 'pov':
    default: {
      const e = seatEye(c);
      // Ahead at the boys on the facing bench, leaning toward whoever's talking.
      const ahead = carPoint(c, 0, 1.25, 1.6);
      const look = o.speaker ? clampLook(e, { x: lerp(ahead.x, o.speaker.x, 0.7), y: lerp(ahead.y, o.speaker.y, 0.7), z: lerp(ahead.z, o.speaker.z, 0.7) }, c, 1.1) : ahead;
      return { pos: e, look };
    }
  }
}

/** Keeps a look within `max` radians of the car's heading (and a little down at most). */
function clampLook(e: V3, t: V3, c: CarPose, max: number): V3 {
  const dx = t.x - e.x,
    dz = t.z - e.z;
  let rel = Math.atan2(dx, dz) - c.yaw;
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  const r = Math.max(-max, Math.min(max, rel));
  const d = Math.max(1, Math.hypot(dx, dz));
  const a = c.yaw + r;
  return { x: e.x + Math.sin(a) * d, y: t.y, z: e.z + Math.cos(a) * d };
}

/** The camera's yaw (three.js: looking down −z at 0) and pitch for a shot. Never any roll. */
export function aim(s: Shot): { yaw: number; pitch: number } {
  const dx = s.look.x - s.pos.x,
    dy = s.look.y - s.pos.y,
    dz = s.look.z - s.pos.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.max(1e-3, Math.hypot(dx, dz))) };
}

/** Eases the camera from one frame's aim to the next (a slow pan; a new shot cuts). */
export function easeAim(prev: { yaw: number; pitch: number }, next: { yaw: number; pitch: number }, dt: number, rate = 3): { yaw: number; pitch: number } {
  let dy = next.yaw - prev.yaw;
  dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const k = 1 - Math.exp(-dt * rate);
  return { yaw: prev.yaw + dy * k, pitch: prev.pitch + (next.pitch - prev.pitch) * k };
}
