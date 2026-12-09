import * as THREE from 'three';
import { reach } from '../net/embody';
import { MIC, MicGrip, gripFingers, palmFrame, type Bones, type PalmFrame } from '../party/micgrip';

/**
 * The stickman's stick in his fist: gripped in the palm, the fingers wrapped
 * round it, the shaft running out of the fist on the thumb side (as a fist
 * holds any stick), never laid on top of the hand.
 *
 * The same grip as the singer's mic (party/micgrip.ts), worked out from the
 * hand's own bones (wrist, knuckles: their world positions, never the bones'
 * local axes, which differ between the character models): calibrated once
 * per rig into the wrist bone's frame, the stick is then a child of the wrist,
 * so it can't lag or float off the hand whatever the clip or the frame skipping
 * does. Each frame his wrist is placed and turned so the stick's grip is in
 * his palm and its hook out over the felt (two-bone IK on the arm, in the
 * world frame), his fingers closed round the handle, and the stick rolled
 * about its own axis so the hook's foot lies flat toward the felt.
 */

/** The hook's foot: tipped this far down from level (rad). */
const FOOT_TIP = 0.3;

/** How far out his arm goes for the stick, at most (of its full length: never locked straight). */
const REACH = 0.93;

/** Where his fist closes on the stick: this far up from its butt end (m; craps/table.ts makeCrapsStick's grip). */
export const STICK_GRIP_AT = 0.055;

export class StickHold {
  readonly grip = new MicGrip('R');
  /** In the wrist, at the grip (MicGrip's frame: +z along the stick toward the hook; z = MIC.grip is the grip point). */
  readonly holder = new THREE.Group();
  /** Turns the stick about its own axis (the hook's foot down). */
  readonly roller = new THREE.Group();
  private rig: unknown = null;
  /** Where his fist is on the stick, and the stick's direction, as posed (world): the aim, or nearer his shoulder when that was out of reach. */
  readonly at = new THREE.Vector3();
  readonly dir = new THREE.Vector3();
  private readonly pf: PalmFrame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
  private v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();

  /** `stick`: built along +Y from its butt (y = 0), its hook bending off along +X (makeCrapsStick). */
  constructor(
    readonly stick: THREE.Object3D,
    /** Grip to hook (m). */
    readonly hookLen = 1.07,
  ) {
    this.holder.name = 'stick-grip';
    this.holder.add(this.roller);
    this.roller.add(stick);
    // Stick +Y → the grip's +z; its grip point onto the fist's.
    stick.rotation.set(Math.PI / 2, 0, 0);
    stick.position.set(0, 0, MIC.grip - STICK_GRIP_AT);
  }

  /** Is it in a hand? */
  get held(): boolean {
    return !!this.holder.parent;
  }

  /**
   * The stick in his right fist: grip point `grip` (world), the stick running
   * along `axis` (world, unit, grip → hook), the elbow toward `pole`. `bones`:
   * the character's (world matrices current: the clip has posed him). Returns
   * false (and the stick isn't held) if the rig hasn't the bones.
   */
  pose(rig: { bones: Bones; root: THREE.Object3D }, grip: THREE.Vector3, axis: THREE.Vector3, pole: THREE.Vector3): boolean {
    const b = rig.bones;
    const wrist = b.WristR,
      lower = b.LowerArmR,
      upper = b.UpperArmR;
    if (!wrist || !lower || !upper) return false;
    if (rig !== this.rig) {
      // His grip: worked out once from his hand at rest (fingers open).
      gripFingers(b, 'R', 0);
      rig.root.updateMatrixWorld(true);
      if (!this.grip.calibrate(b)) return false;
      this.rig = rig;
    }
    rig.root.updateMatrixWorld(true);
    const [head, along, W, sh] = this.v;
    this.at.copy(grip);
    this.dir.copy(axis);
    // The hand runs on along the arm (shoulder → grip): a straight wrist, as near as the grip allows.
    upper.getWorldPosition(sh);
    along.subVectors(grip, sh);
    if (along.lengthSq() < 1e-8) along.set(0, -1, 0);
    along.normalize();
    head.copy(grip).addScaledVector(axis, MIC.head - MIC.grip);
    const scale = this.v[4].setFromMatrixScale(wrist.matrixWorld).x;
    this.grip.wristFor(axis, along, head, scale, W, this.q);
    // Out of his reach: the fist comes back toward his shoulder (the stick still aimed at the same hook spot).
    const E = lower.getWorldPosition(this.v[4]);
    const arm = sh.distanceTo(E) + E.distanceTo(wrist.getWorldPosition(this.v[5]));
    const far = W.distanceTo(sh);
    if (far > arm * REACH) {
      const shift = this.v[5].subVectors(W, sh).multiplyScalar(arm * REACH / far - 1);
      const hookAt = this.v[4].copy(grip).addScaledVector(axis, this.hookLen);
      this.at.add(shift);
      this.dir.subVectors(hookAt, this.at).normalize();
      head.copy(this.at).addScaledVector(this.dir, MIC.head - MIC.grip);
      along.subVectors(this.at, sh).normalize();
      this.grip.wristFor(this.dir, along, head, scale, W, this.q);
    }
    reach(upper, lower, wrist, W, pole, 1);
    // The wrist turned (world), then the fingers round the handle.
    const cur = this.q2.copy(this.q);
    if (wrist.parent) cur.premultiply(wrist.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    wrist.quaternion.copy(cur).normalize();
    wrist.updateMatrixWorld(true);
    gripFingers(b, 'R', 1);
    if (this.holder.parent !== wrist) this.grip.attach(this.holder, wrist);
    // The hook's foot flat over the felt: roll the stick about its axis so the L of its hook lies level, off to
    // his right and tipped a little down (its foot just clear of the felt), never standing up in the air.
    this.holder.updateMatrixWorld(true);
    const e = this.holder.matrixWorld.elements;
    const hx = this.v[5].set(e[0], e[1], e[2]).normalize();
    const hy = this.v[4].set(e[4], e[5], e[6]).normalize();
    const want = this.v[3].set(-this.dir.z, 0, this.dir.x);
    if (want.lengthSq() < 1e-6) want.set(1, 0, 0);
    want.normalize().multiplyScalar(Math.cos(FOOT_TIP)).y -= Math.sin(FOOT_TIP);
    this.roller.rotation.z = Math.atan2(want.dot(hy), want.dot(hx));
    this.holder.updateMatrixWorld(true);
    return true;
  }

  /** Where his palm grips (the fist's centre), now (world). */
  palm(rig: { bones: Bones }): PalmFrame | null {
    return palmFrame(rig.bones, 'R', this.pf);
  }

  /** Puts the stick down (out of his hand), e.g. the rig went away. */
  drop() {
    this.holder.removeFromParent();
    this.rig = null;
  }
}

/** The grip and the hook (world) for a stick of `hookAt` from grip to hook: aimed from `grip` toward `toward` (flat), the hook `above` the felt at `feltY`. */
export function stickAim(grip: THREE.Vector3, toward: THREE.Vector3, feltY: number, hookAt: number, out: THREE.Vector3): THREE.Vector3 {
  const dy = grip.y - feltY;
  const flat = Math.sqrt(Math.max(0.01, hookAt * hookAt - dy * dy));
  const dx = toward.x - grip.x,
    dz = toward.z - grip.z;
  const l = Math.hypot(dx, dz) || 1;
  return out.set((dx / l) * flat, -Math.min(dy, hookAt * 0.99), (dz / l) * flat).normalize();
}
