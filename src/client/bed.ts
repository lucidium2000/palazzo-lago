/**
 * Lying down on a bed (pure numbers, no three.js: tested). Walk onto the bed
 * (or point at it and select) and you lie on your back, head on the pillow
 * nearest where you got on; walk (or select the bed again) and you get up,
 * standing beside the bed on that side.
 *
 * On a screen the camera really lies back: eyes just over the pillow, looking
 * up at the ceiling with the foot of the bed at the bottom of the view. In VR
 * your real head stays where it is (nothing rotates it): behind a short fade
 * the rig is turned and lowered so your eyes are at the pillow, facing down
 * the bed, and your body lies flat on the mattress under you. Friends see your
 * avatar lying there (net/session.ts `ly`).
 */

export interface XZ {
  x: number;
  z: number;
}

export interface Bed {
  /** The head spot on each pillow (floor x, z), and where you stand up on that side. */
  pillows: { head: XZ; out: XZ }[];
  /** The way your feet point lying down (a heading: forward = (sin yaw, cos yaw)). */
  yaw: number;
  /** The mattress top, and the pillow's (m above the floor). */
  top: number;
  pillowTop: number;
}

/** Suite 3201's king bed (areas/suite.ts): headboard to the south (+z), two pillows. */
export const SUITE_BED: Bed = {
  pillows: [
    { head: { x: 592.6, z: 4.72 }, out: { x: 591.5, z: 3.55 } },
    { head: { x: 593.8, z: 4.72 }, out: { x: 594.9, z: 3.55 } },
  ],
  yaw: Math.PI,
  top: 0.61,
  pillowTop: 0.79,
};

/** Flat on your back (the body tipped back this far about the hips: people.ts recline). */
export const LIE_FLAT = Math.PI / 2;
/** Your eyes over the pillow's top, lying on it (m). */
export const EYE_OVER_PILLOW = 0.09;
/** Your hips from your head along the bed, and above the mattress (the bone is inside the pelvis). */
export const HEAD_TO_HIPS = 0.88;
export const HIP_OVER_MATTRESS = 0.1;
/** On a screen, lying back: looking up at the ceiling, a little down the bed (radians). */
export const LIE_PITCH = 1.3;
/** Seconds stopped on the bed before you lie down (walking across it doesn't). */
export const LIE_DWELL = 0.35;
/** After lying down, walking input gets you up only once released and pushed again, and not before this (s). */
export const GETUP_AFTER = 0.5;

/** Where you lie on the bed: the head spot, your eyes, your hips, and where you get up. */
export interface LieSpot {
  head: XZ;
  yaw: number;
  top: number;
  eyeY: number;
  hips: XZ;
  hipY: number;
  out: XZ;
  /** Standing up: facing away from the bed. */
  outYaw: number;
}

const forward = (yaw: number) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

/** The spot on `bed` for someone who got on at `at` (the nearest pillow). */
export function lieSpot(bed: Bed, at: XZ): LieSpot {
  let best = bed.pillows[0];
  for (const p of bed.pillows) if (Math.hypot(p.head.x - at.x, p.head.z - at.z) < Math.hypot(best.head.x - at.x, best.head.z - at.z)) best = p;
  const f = forward(bed.yaw);
  const hips = { x: best.head.x + f.x * HEAD_TO_HIPS, z: best.head.z + f.z * HEAD_TO_HIPS };
  // (Facing away from the bed: the way from the hips out to the stand-up spot.)
  const outYaw = Math.atan2(best.out.x - hips.x, best.out.z - hips.z);
  return { head: { ...best.head }, yaw: bed.yaw, top: bed.top, eyeY: bed.pillowTop + EYE_OVER_PILLOW, hips, hipY: bed.top + HIP_OVER_MATTRESS, out: { ...best.out }, outYaw };
}

/**
 * The screen view lying there: the rig's spot and turn (three.js: the camera
 * looks along -z, so its yaw is the feet's heading turned round), the pitch up
 * at the ceiling, and the eye height.
 */
export function deskLieView(s: LieSpot): { x: number; z: number; yaw: number; pitch: number; eye: number } {
  return { x: s.head.x, z: s.head.z, yaw: s.yaw + Math.PI, pitch: LIE_PITCH, eye: s.eyeY };
}

/** VR: how far to lower the rig (world comes up) so a headset `camY` above the rig's floor has its eyes at the pillow. */
export const vrLieDrop = (camY: number, s: LieSpot) => Math.max(-0.6, Math.min(2.2, camY - s.eyeY));

/** VR: the rig's turn for lying (your gaze down the bed, toward your feet). A camera yaw, like headYaw. */
export const vrLieYaw = (s: LieSpot) => s.yaw + Math.PI;

/** For your state on the wire: [feet heading, mattress top]. */
export const lieWire = (s: LieSpot): [number, number] => [Math.round(s.yaw * 100) / 100, Math.round(s.top * 100) / 100];

/** A friend's `ly` from the wire, or null (not lying; anything malformed). */
export function readLie(v: unknown): { yaw: number; top: number } | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [yaw, top] = v.map(Number);
  if (!Number.isFinite(yaw) || !Number.isFinite(top) || top < 0 || top > 1.5) return null;
  return { yaw, top };
}

/**
 * Getting up by walking: the input has to be let go once after lying down
 * (you were still holding it as you walked onto the bed) and then pushed, and
 * not in the first moment.
 */
export class GetUpIntent {
  private t = 0;
  private released = false;

  reset() {
    this.t = 0;
    this.released = false;
  }

  /** `pushing`: walking input this frame. True when that means "get up". */
  update(dt: number, pushing: boolean): boolean {
    this.t += dt;
    if (!pushing) {
      this.released = true;
      return false;
    }
    return this.released && this.t >= GETUP_AFTER;
  }
}

/** Lies you down once you've stopped on the bed a moment (walking across it doesn't). */
export class LieTrigger {
  private t = 0;

  /**
   * `onBed`: the bed seat you're on (world.ts, kind 'bed'), or null; `speed`:
   * walking speed. Returns the spot to lie on, the frame it's time.
   */
  update(dt: number, f: { lying: boolean; onBed: XZ | null; speed: number }, bed: Bed = SUITE_BED): LieSpot | null {
    if (f.lying || !f.onBed || f.speed > 0.3) {
      this.t = 0;
      return null;
    }
    this.t += dt;
    if (this.t < LIE_DWELL) return null;
    this.t = 0;
    return lieSpot(bed, f.onBed);
  }
}
