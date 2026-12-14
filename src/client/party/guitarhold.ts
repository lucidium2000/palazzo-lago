/**
 * Where the guitar hangs on you when you play it in VR (pure; tests in
 * tests/guitarhold.test.ts). There's no body to hang it from, only your head
 * (and your hands): your torso is estimated from your head, the guitar's
 * back against your belly, on its strap.
 *
 * - The torso: the spine a little behind your eyes, your belly a hand's
 *   depth in front of it, about 0.6 m below them.
 * - The guitar: its body against your belly, a touch to your right (the
 *   strumming hand's side), its top tipped up a little toward your eyes, the
 *   neck out to your left, rising, and angled a little forward, so the
 *   fretting hand reaches it with the elbow bent.
 * - Which way your body faces: it follows your head slowly, and only when
 *   you've turned a fair way (a glance at the neck doesn't swing the guitar);
 *   your hands, held in front of you, pull it toward where your chest faces.
 */

export type V3 = { x: number; y: number; z: number };

export const HOLD = {
  /** Eyes in front of the spine, belly in front of the spine (m). */
  eyeToSpine: 0.09,
  spineToBelly: 0.12,
  /** Belly below the eyes (m). */
  drop: 0.6,
  /** The guitar's back is this far behind its centre (half its depth, m). */
  back: 0.022,
  /** Its centre to your right of the belly's (m). */
  right: 0.07,
  /** Neck up from level, and forward from straight out to your left (radians); the top tipped up toward your eyes. */
  neckUp: 0.36,
  neckForward: 0.3,
  faceUp: 0.2,
};

/** The estimated front of your torso (belly) from your head and the way your body faces. */
export function torsoOf(head: V3, yaw: number, out: V3 = { x: 0, y: 0, z: 0 }): V3 {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  const ahead = HOLD.spineToBelly - HOLD.eyeToSpine;
  out.x = head.x + fx * ahead;
  out.y = head.y - HOLD.drop;
  out.z = head.z + fz * ahead;
  return out;
}

/**
 * The guitar's frame on you (bandhit.ts GUITAR's: x along the neck, y across
 * the strings toward the low E, z out of its top): its centre `pos` and axes.
 */
export function guitarHold(head: V3, yaw: number, out = { pos: { x: 0, y: 0, z: 0 }, ax: { x: 0, y: 0, z: 0 }, ay: { x: 0, y: 0, z: 0 }, az: { x: 0, y: 0, z: 0 } }) {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  // Your left: forward × up turned (as band.ts poses people).
  const lx = fz,
    lz = -fx;
  const belly = torsoOf(head, yaw, out.pos);
  // The neck: to your left, rising, a little forward.
  const cu = Math.cos(HOLD.neckUp),
    su = Math.sin(HOLD.neckUp),
    cf = Math.cos(HOLD.neckForward),
    sf = Math.sin(HOLD.neckForward);
  const ax = out.ax;
  ax.x = (lx * cf + fx * sf) * cu;
  ax.y = su;
  ax.z = (lz * cf + fz * sf) * cu;
  // The top: out in front of you (square to the neck), tipped up toward your eyes.
  let zx = fx * cf - lx * sf,
    zy = Math.sin(HOLD.faceUp),
    zz = fz * cf - lz * sf;
  // Square it to the neck.
  const d = zx * ax.x + zy * ax.y + zz * ax.z;
  zx -= d * ax.x;
  zy -= d * ax.y;
  zz -= d * ax.z;
  const zl = Math.hypot(zx, zy, zz);
  const az = out.az;
  az.x = zx / zl;
  az.y = zy / zl;
  az.z = zz / zl;
  // y = z × x (right-handed: across the strings, toward the low E, which is up).
  const ay = out.ay;
  ay.x = az.y * ax.z - az.z * ax.y;
  ay.y = az.z * ax.x - az.x * ax.z;
  ay.z = az.x * ax.y - az.y * ax.x;
  // Its back on your belly, a touch to your right.
  belly.x += az.x * HOLD.back - lx * HOLD.right;
  belly.y += az.y * HOLD.back;
  belly.z += az.z * HOLD.back - lz * HOLD.right;
  return out;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The body's yaw a frame on: toward the head's (and the hands', where
 * they're out in front: `handsYaw`, or null), slowly, and hardly at all for a
 * glance.
 */
export function followYaw(body: number, head: number, handsYaw: number | null, dt: number): number {
  let target = head;
  if (handsYaw !== null) target = head + wrap(handsYaw - head) * 0.6;
  const dy = wrap(target - body);
  const a = Math.abs(dy);
  const rate = a > 0.5 ? 2.5 : a > 0.15 ? 0.5 : 0;
  return wrap(body + dy * Math.min(1, dt * rate));
}
