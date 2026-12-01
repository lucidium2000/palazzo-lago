/**
 * A rolling suitcase (the guests checking in pull them): where it goes and
 * how it tilts (pure numbers, no three.js, so tests can check them), and its
 * shape.
 *
 * The bag's own frame: x across it, y up, +z its handle side (the side the
 * wheels and the telescoping handle are on), which faces whoever pulls it.
 * Its origin is where its wheels touch the floor. Pulled along, it trails
 * behind on its wheels, tipped TOWARD the person (a positive turn about its x,
 * so its top leans to +z) with the handle rising up and forward into their
 * hand; stood beside them, it's upright.
 */

/** The wheels: radius, and how far toward the handle side of the bag's middle they sit (m). */
export const WHEEL_R = 0.035;
export const WHEEL_Z = 0.09;
/** The body: width, height, depth (m), its bottom a little off the floor. */
export const BODY = { w: 0.4, h: 0.58, d: 0.24, y0: 0.07 };
/** The handle's grip (the bar across its top), from the wheels' contact with the floor: up, and toward the handle side. */
// (Its handle telescoped right out: the characters' hands hang about a metre up, so it tips a good 30° to reach one.)
export const GRIP = { y: 1.12, z: 0.105 - WHEEL_Z };

export interface BagPose {
  /** Where its wheels touch the floor. */
  x: number;
  z: number;
  /** Which way its handle side faces (like a person's yaw: +z of the bag along (sin, cos)). */
  yaw: number;
  /** Tipped toward its handle side (rad, 0 upright). */
  tilt: number;
}

/** Where the bag's grip is for a pose (world). */
export function gripOf(b: BagPose): { x: number; y: number; z: number } {
  const c = Math.cos(b.tilt),
    s = Math.sin(b.tilt);
  const fwd = GRIP.y * s + GRIP.z * c;
  return { x: b.x + Math.sin(b.yaw) * fwd, y: GRIP.y * c - GRIP.z * s, z: b.z + Math.cos(b.yaw) * fwd };
}

/**
 * Pulled along by someone at (x, z) facing `yaw`, their hand `back` metres
 * behind them, `side` to their right (both in their frame) and `h` off the floor:
 * the bag trails behind with its handle side to them, tipped toward them just
 * so its grip is in that hand.
 */
export function pulledBag(x: number, z: number, yaw: number, hand: { back: number; side: number; h: number }): BagPose {
  const R = Math.hypot(GRIP.y, GRIP.z),
    phi = Math.atan2(GRIP.z, GRIP.y);
  const tilt = Math.acos(Math.max(0.2, Math.min(1, hand.h / R))) - phi;
  const reach = R * Math.sin(tilt + phi);
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  // Their right: forward × up.
  const rx = -fz,
    rz = fx;
  const hx = x - fx * hand.back + rx * hand.side,
    hz = z - fz * hand.back + rz * hand.side;
  return { x: hx - fx * reach, z: hz - fz * reach, yaw, tilt };
}

/** Stood upright on its wheels beside someone (at their right hand), its handle side to their side. */
export function stoodBag(x: number, z: number, yaw: number): BagPose {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  return { x: x - fz * 0.42 - fx * 0.05, z: z + fx * 0.42 - fz * 0.05, yaw: yaw + Math.PI / 2, tilt: 0 };
}

/** Between stood (k = 0) and pulled (k = 1). */
export function blendBag(a: BagPose, b: BagPose, k: number): BagPose {
  const dy = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + dy * k, tilt: a.tilt + (b.tilt - a.tilt) * k };
}

/** A guest's hand on the handle without a measured arm: from their height (m). */
export function defaultHand(height: number): { back: number; side: number; h: number } {
  return { back: 0.24, side: 0.18 * (height / 1.78), h: Math.max(0.6, Math.min(1.05, 0.53 * height)) };
}

/** The bag's boxes and wheels, in its own frame (centre x, y, z and size x, y, z; wheels: centre and radius, across x). */
export function bagParts(): { boxes: [number, number, number, number, number, number][]; wheels: [number, number, number][] } {
  const zMid = -WHEEL_Z;
  const hz = GRIP.z;
  const top = BODY.y0 + BODY.h;
  return {
    boxes: [
      [0, BODY.y0 + BODY.h / 2, zMid, BODY.w, BODY.h, BODY.d],
      // The handle: two rods up out of the top on the handle side, and the grip bar across.
      [-0.1, (top + GRIP.y) / 2, hz, 0.03, GRIP.y - top, 0.03],
      [0.1, (top + GRIP.y) / 2, hz, 0.03, GRIP.y - top, 0.03],
      [0, GRIP.y, hz, 0.24, 0.035, 0.045],
    ],
    wheels: [
      [-0.14, WHEEL_R, 0],
      [0.14, WHEEL_R, 0],
    ],
  };
}
