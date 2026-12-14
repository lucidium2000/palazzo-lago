import * as THREE from 'three';
import { assets, spawnCharacter } from './assets';
import { strideOf } from './retarget';
import { AVATARS, avatarLook } from './net/avatars';
import { setFingers } from './net/embody';
import { ARM_INTO_HAND, armsOf, type ArmBody } from './armik';
import type { FingerPose } from './fingers';
import { skinTone } from './posedhand';
import { POSE, lookPaint } from './people';
import { crouchLegs, feetOnShins, hipOnSeat, leanToward, lieLegs, sitLegs, standLegs } from './sitpose';
import { LIE_FLAT } from './bed';
import type { Seat } from './world';
import { bodyYaw as facing, chestYaw, neckPivot } from './bodyframe';
import { DAB_SECONDS, dabWeight, poseDab } from './dab';
import { leanChest } from './dap';
import { tuckStride } from './stride';
import { StandingHeight } from './xrheight';
import { GAIT_SWING, KeepBehind, MOVE_MARGIN, makeHull, reachAlong, upright, type Hull } from './behind';
import { ForearmSkin } from './forearm';

/** Your forearm as your body draws it this frame (world): the elbow, where it ends (inside the hand), and its skin. */
export interface Forearm {
  elbow: THREE.Vector3;
  end: THREE.Vector3;
  skin: ForearmSkin | null;
}

/**
 * Your own body in VR: the character you picked, standing under your headset
 * with its head hidden (so you look out of its eyes), arms reaching to your
 * real controllers, hands closing into fists when you squeeze grip, and legs
 * walking when you move. Look down and it's you.
 */
/**
 * How far (metres, at your size) the body's root sits behind your neck's pivot
 * (bodyframe.ts: about 9 cm behind and 10 cm below your eyes). The body hangs
 * from the neck, so nodding doesn't push it ahead of you: look straight down
 * and you look down your own chest, centred under your head.
 */
export const BODY_BACK = 0.1;
/** On a stool, your hips stay on the seat but follow your head this far (metres) from its centre. */
const SEAT_SHIFT = 0.12;
/** The forearm runs this far into the hand model, past the tracked wrist joint (metres; armik.ts). */
export { ARM_INTO_HAND };
const FIST: FingerPose = [1, 1, 1, 1, 1];
const _target = new THREE.Vector3();
/** Bones the clips animate that the body bends after them while you move. */
const CLIP_BONES = ['Abdomen', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR'];

export class SelfBody {
  private rig: ReturnType<typeof spawnCharacter> | null = null;
  private kind = '';
  private bodyYaw = 0;
  private swimBlend = 0;
  /** 0..1: how far you've sat down on a stool, the stool, and your size when you sat. */
  private sitBlend = 0;
  private sitOn: Seat | null = null;
  private standScale = 1;
  /** Your standing eye height over your feet, steady through glances, bobs and crouches. */
  private steady = new StandingHeight();
  /** Skin tone of the character you wear (your hands are tinted to match). */
  skin: THREE.Color | null = null;
  /** Called when you change character (to re-tint your hands). */
  onSkin: ((c: THREE.Color) => void) | null = null;
  private avatar = -1;
  /** Seconds left in a dab with a friend (dab.ts). */
  private dabLeft = 0;
  /** Your character's outline, and how far back it's held while you move (behind.ts). */
  private hull: Hull | null = null;
  private keep = new KeepBehind();
  /** The clips' own pose of the bones we bend (see update: the mixer only writes a value that changed). */
  private clipPose: { bone: THREE.Object3D; q: THREE.Quaternion; p: THREE.Vector3 }[] = [];
  readonly root = new THREE.Group();
  /** Each forearm reached its tracked hand this frame (armik.ts), and its skin (see forearm()). */
  private reached = { l: false, r: false };
  private skins: { l: ForearmSkin | null; r: ForearmSkin | null } = { l: null, r: null };
  private frame = 0;
  /** Dancing (party/index.ts): bends the knees and sways the hips after the clip, before the arms reach your hands. */
  onDance: ((rig: { root: THREE.Object3D; bones: Record<string, THREE.Object3D | undefined> }, yaw: number, dt: number) => void) | null = null;

  constructor(scene: THREE.Scene) {
    scene.add(this.root);
    this.root.visible = false;
  }

  /**
   * You dabbed with a friend. In VR your arms are your real ones (they keep
   * following your controllers) and your head is the headset: so only the body
   * below the neck leans into the elbow, the comfortable part of the pose.
   */
  dab() {
    this.dabLeft = DAB_SECONDS;
  }

  /** The character you wear (its root and bones), or null before it's loaded: the boutique's mirror shows it. */
  get figure(): { root: THREE.Object3D; bones: Record<string, THREE.Object3D | undefined> } | null {
    return this.rig;
  }

  /**
   * Your forearm as drawn this frame, when it reached a tracked hand (your
   * watch sits on the left one: watch.ts); null when the body's hidden or the
   * arm isn't following the hand (lying down, not loaded).
   */
  forearm(side: 'l' | 'r'): Forearm | null {
    const rig = this.rig;
    if (!rig || !this.root.visible || !this.reached[side]) return null;
    const arm = armsOf(rig)[side === 'l' ? 'L' : 'R'];
    if (!arm) return null;
    let skin = this.skins[side];
    if (!skin && rig.mesh) skin = this.skins[side] = new ForearmSkin(rig.mesh, arm.lower, arm.end);
    // (The hand's bones were shrunk into the wrist after the arm was posed: their matrices, then the skin.)
    arm.lower.updateWorldMatrix(true, true);
    skin?.refresh(this.frame);
    return { elbow: arm.lower.getWorldPosition(new THREE.Vector3()), end: arm.end.getWorldPosition(new THREE.Vector3()), skin };
  }

  /** How far into a dab you are (0..1), for the screen players' camera nod (main.ts). */
  get dabbing() {
    return dabWeight(this.dabLeft);
  }

  /** Wears the character at AVATARS[i]. */
  setAvatar(i: number) {
    if (!assets.people || i === this.avatar) return;
    this.avatar = i;
    const a = AVATARS[((i % AVATARS.length) + AVATARS.length) % AVATARS.length];
    if (this.rig) this.root.remove(this.rig.root);
    this.skins = { l: null, r: null };
    this.kind = a.kind;
    const rig = spawnCharacter(assets.people, a.kind, lookPaint(avatarLook(i)));
    rig.root.traverse((o) => {
      o.frustumCulled = false;
      (o as THREE.Mesh).castShadow = false;
    });
    for (const [name, act] of Object.entries(rig.actions)) {
      act.play();
      act.setEffectiveWeight(name === 'Idle_Neutral' ? 1 : 0);
    }
    this.root.add(rig.root);
    this.rig = rig;
    this.hull = rig.mesh ? makeHull(rig.mesh) : null;
    this.clipPose = CLIP_BONES.flatMap((n) => (rig.bones[n] ? [{ bone: rig.bones[n], q: rig.bones[n].quaternion.clone(), p: rig.bones[n].position.clone() }] : []));
    this.keep.held = 0;
    this.skin = skinTone(rig.mesh);
    if (this.skin) this.onSkin?.(this.skin);
  }

  /**
   * Runs `fn` with your head shown (it's normally collapsed so you don't see the inside of it):
   * a photo of you, a selfie, gets your face.
   */
  private posedAt = -1e9;
  withHead<T>(fn: () => T): T {
    const neck = this.rig?.bones.Neck;
    // (On a screen the body is posed but hidden, for mirrors and selfies: show it for the shot if it was posed just now.)
    const posed = performance.now() - this.posedAt < 250;
    if (!neck || (!this.root.visible && !posed)) return fn();
    const was = this.root.visible;
    this.root.visible = true;
    neck.scale.setScalar(1);
    this.root.updateMatrixWorld(true);
    try {
      return fn();
    } finally {
      neck.scale.setScalar(0.001);
      this.root.visible = was;
      this.root.updateMatrixWorld(true);
    }
  }

  /**
   * Poses the body for this frame. `head` is the headset (camera) world
   * position/direction, `hands` the controllers (null if not tracked), `grip`
   * how hard each grip is squeezed, `speed` walking speed, `move` the way
   * you're walking (level, unit; your facing if not given).
   */
  update(dt: number, o: { on: boolean; head: THREE.Vector3; dir: THREE.Vector3; up?: THREE.Vector3; floorY: number; hands: { l: THREE.Vector3 | null; r: THREE.Vector3 | null }; poses: { l: FingerPose; r: FingerPose }; wrists?: { l: { p: THREE.Vector3; q: THREE.Quaternion } | null; r: { p: THREE.Vector3; q: THREE.Quaternion } | null }; speed: number; move?: THREE.Vector3 | null; swim?: number; seat?: Seat | null; eyeY?: number; crouch?: number; lean?: { dir: THREE.Vector3; angle: number } | null; lie?: { hips: THREE.Vector3; yaw: number; top: number } | null }) {
    this.root.visible = o.on && !!this.rig;
    this.reached.l = this.reached.r = false;
    this.frame++;
    this.posedAt = performance.now();
    this.dabLeft = Math.max(0, this.dabLeft - dt);
    const rig = this.rig;
    if (!o.on || !rig) return;
    const female = this.kind.startsWith('female');
    // Scale the character so its eyes sit at your real eye height.
    // (Dancing, your size follows your average head height, not each bob: the knees take the bob.)
    // (Crouching on the button: your size stays; the knees bend instead.)
    const button = o.crouch ?? 0;
    const raw = (o.eyeY ?? o.head.y) + button - o.floorY;
    // Sitting on a stool: your size stays what it was standing (your real head may be anywhere).
    if (o.seat) this.sitOn = o.seat;
    // Gone from the stool in a jump (a teleport, a viewpoint): no easing up from it over there.
    if (!o.seat && this.sitOn && Math.hypot(o.head.x - this.sitOn.x, o.head.z - this.sitOn.z) > 1) this.sitBlend = 0;
    this.sitBlend += ((o.seat ? 1 : 0) - this.sitBlend) * Math.min(1, dt * 5);
    if (this.sitBlend < 0.005 && !o.seat) this.sitBlend = 0;
    const sit = this.sitOn ? this.sitBlend : 0;
    // (Lying down your head is at the pillow: your size stays what it was.)
    const lie = o.lie ?? null;
    // Your size comes from a steady standing height (xrheight.ts StandingHeight), not each frame's head:
    // looking down at a table, leaning in or a real crouch used to shrink the whole body (and standing
    // up grew it back), so your body was a different height from one moment to the next. Now the
    // knees take the difference (the crouch below), as they do the button crouch.
    let dip = 0;
    if (sit === 0 && !lie) {
      const steady = this.steady.update(dt, raw);
      if ((o.swim ?? 0) < 0.5) dip = THREE.MathUtils.clamp(steady - raw, 0, 0.5);
      this.standScale = THREE.MathUtils.clamp(Math.max(0.9, steady) / ((female ? 1.72 : 1.82) * 0.93), 0.75, 1.25);
    }
    const crouch = button + dip;
    const sc = this.standScale;
    rig.root.scale.setScalar(sc);
    // The body turns with you when you look far to one side or walk.
    // (From the head's forward and up together: steady even looking straight down, see bodyframe.ts.)
    const up = o.up ?? new THREE.Vector3(0, 1, 0);
    const headYaw = facing(o.dir, up);
    const diff = Math.atan2(Math.sin(headYaw - this.bodyYaw), Math.cos(headYaw - this.bodyYaw));
    // With both hands in front of you, the chest turns part of the way toward them (bodyframe.ts chestYaw), lagging smoothly.
    const chest = o.wrists ? chestYaw(headYaw, neckPivot(o.head, o.dir, up, this.standScale), o.wrists.l?.p, o.wrists.r?.p) : null;
    if (lie) this.bodyYaw = lie.yaw;
    else if (Math.abs(diff) > 0.6 || o.speed > 0.2) this.bodyYaw += diff * Math.min(1, dt * (o.speed > 0.2 ? 8 : 3));
    else if (chest !== null) this.bodyYaw += Math.atan2(Math.sin(chest - this.bodyYaw), Math.cos(chest - this.bodyYaw)) * Math.min(1, dt * 2);
    const fwd = new THREE.Vector3(Math.sin(this.bodyYaw), 0, Math.cos(this.bodyYaw));
    // The body hangs from your neck's pivot (not your eyes, which swing forward
    // as you nod), set a little behind it as your real one is.
    const neckAt = neckPivot(o.head, o.dir, up, sc);
    rig.root.position.set(neckAt.x, o.floorY, neckAt.z).addScaledVector(fwd, -BODY_BACK * sc);
    if (sit > 0 && this.sitOn) {
      // Hips on the seat, toward its back edge (the stool swivels: you still face where you look),
      // shifted toward where your body really is so it never sits out in front of you.
      const hx = rig.root.position.x - this.sitOn.x,
        hz = rig.root.position.z - this.sitOn.z;
      const k = Math.min(1, SEAT_SHIFT / Math.max(1e-6, Math.hypot(hx, hz)));
      const seated = new THREE.Vector3(this.sitOn.x + hx * k, hipOnSeat(this.sitOn.y) - POSE.sitHips * sc * strideOf(rig.root), this.sitOn.z + hz * k).addScaledVector(fwd, -0.04);
      rig.root.position.lerp(seated, sit);
    }
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.y = this.bodyYaw;
    // Swimming: the body lies along the surface behind your head, legs kicking.
    this.swimBlend += ((o.swim ?? 0) - this.swimBlend) * Math.min(1, dt * 3);
    const sw = this.swimBlend;
    rig.root.rotation.x = 1.32 * sw;
    if (sw > 0.01) {
      const neck = 1.48 * sc;
      const flat = new THREE.Vector3(o.head.x, o.head.y - 0.16, o.head.z)
        .addScaledVector(fwd, -Math.sin(1.32) * neck - 0.1 * sc)
        .add(new THREE.Vector3(0, -Math.cos(1.32) * neck, 0));
      rig.root.position.lerp(flat, sw);
    }
    const a = rig.actions;
    // Gliding on the stick (not sitting, not swimming): how much your body keeps behind your eyes (behind.ts).
    const moving = sit === 0 && sw < 0.05 ? THREE.MathUtils.clamp((o.speed - 0.05) / 0.5, 0, 1) : 0;
    // Walk and run blend with your real speed, their swing shortened: the stick moves you, not your feet.
    const run = THREE.MathUtils.clamp((o.speed - 1.8) / 0.8, 0, 1) * GAIT_SWING;
    let walk = THREE.MathUtils.clamp(o.speed / 0.9, 0, 1) * (1 - run / GAIT_SWING) * (1 - sit) * GAIT_SWING;
    // A steady flutter kick while swimming (the walk cycle, quick and small).
    if (this.swimBlend > 0.3) walk = Math.max(walk, 0.7);
    a.Idle_Neutral?.setEffectiveWeight(1 - walk - run);
    a.Walk?.setEffectiveWeight(walk);
    a.Run?.setEffectiveWeight(run * (1 - sit));
    const stride = sc * strideOf(rig.root);
    if (a.Walk) a.Walk.timeScale = THREE.MathUtils.clamp(o.speed / (1.15 * stride), 0.45, 1.6);
    if (a.Run) a.Run.timeScale = THREE.MathUtils.clamp(o.speed / (3.2 * stride), 0.6, 1.5);
    // The mixer leaves a bone alone when its clip value hasn't changed since it last wrote it, so a
    // bend from last frame (the upright torso, the tucked stride) would stay on: start from the clips' pose.
    for (const c of this.clipPose) c.bone.quaternion.copy(c.q), c.bone.position.copy(c.p);
    rig.mixer.update(dt);
    feetOnShins(rig.bones);
    for (const c of this.clipPose) c.q.copy(c.bone.quaternion), c.p.copy(c.bone.position);
    const b = rig.bones;
    // Hide the head from the inside (collapse it), keep the neck. The
    // character's own hands collapse into the wrists too: you see the real
    // hand models on your controllers (posedhand.ts), and the arms reach them.
    // (The neck too: with the body set back you'd look down into it.)
    b.Neck?.scale.setScalar(0.001);
    rig.root.updateMatrixWorld(true);
    if (lie) {
      // Lying on a bed: flat on your back, hips on the mattress where the bed says, legs out along it
      // (the same pose friends see: people.ts recline). Your head is the headset, at the pillow.
      rig.root.rotation.x = -LIE_FLAT;
      rig.root.updateMatrixWorld(true);
      const ul = b.UpperLegL,
        ur = b.UpperLegR;
      if (ul && ur) {
        const mid = ul.getWorldPosition(new THREE.Vector3()).add(ur.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
        rig.root.position.add(lie.hips.clone().sub(mid));
        rig.root.updateMatrixWorld(true);
      }
      lieLegs(b, lie.yaw, lie.top);
      rig.root.updateMatrixWorld(true);
      if (this.sitOn) {
        this.sitOn = null;
        this.sitBlend = 0;
      }
    }
    // Moving: the torso upright (no running lean under your chin)...
    if (moving > 0) {
      upright(b, fwd, moving);
      rig.root.updateMatrixWorld(true);
    }
    // ...and your feet under you, the toes never out ahead of your eyes (stride.ts).
    // (Walking backwards, the back half of each step is the one ahead: shortened more.)
    const way = o.move && o.move.lengthSq() > 1e-6 ? o.move.clone().setY(0).normalize() : fwd;
    if (moving > 0) {
      const hull = this.hull;
      const ankle = new THREE.Vector3();
      const back = 0.7 - 0.4 * Math.max(0, -way.dot(fwd));
      tuckStride(b, o.head, fwd, sc, moving, (s) => {
        const foot = b[`Foot${s}`]!;
        foot.getWorldPosition(ankle);
        const toe = hull ? Math.max(0, reachAlong(hull, ankle, fwd, (n) => n === `Foot${s}`)) : 0.2 * sc;
        const ahead = (MOVE_MARGIN - 0.01 - toe) / sc;
        return { rest: ahead - 0.06, ahead, back };
      });
      rig.root.updateMatrixWorld(true);
    }
    if (lie) {
      // (Posed above.)
    } else if (sit > 0) {
      // Seated: thighs along the seat, shins down to the floor; the torso leans
      // from the hips toward your real head (under and a little behind your eyes).
      sitLegs(b, this.bodyYaw, o.floorY, sit);
      const neck = new THREE.Vector3(neckAt.x, neckAt.y, neckAt.z).addScaledVector(fwd, -0.04 * sc);
      leanToward(b, neck, 0.5, sit);
      rig.root.updateMatrixWorld(true);
    } else if (this.sitOn) {
      standLegs(b);
      this.sitOn = null;
    }
    if (!lie && sit === 0 && this.swimBlend < 0.05 && this.onDance) {
      this.onDance(rig, this.bodyYaw, dt);
      rig.root.updateMatrixWorld(true);
    }
    // Crouching: hips down, knees bent, feet still on the floor.
    if (!lie && sit === 0 && this.swimBlend < 0.05 && crouch > 0.005) crouchLegs(rig.root, b, this.bodyYaw, crouch, o.speed > 0.2);
    // Dabbing: the chest leans into the tucked elbow (the arms still reach your real hands, next).
    const dab = this.dabbing;
    if (dab > 0 && this.swimBlend < 0.05 && !lie) {
      poseDab(b, this.bodyYaw, sc, dab, { arms: false, head: false, lean: 0.18 });
      rig.root.updateMatrixWorld(true);
    }
    // Dapping up a friend: the chest leans in for the shoulder bump (your head and arms stay your own).
    if (o.lean && o.lean.angle > 0.001 && sit === 0 && this.swimBlend < 0.05 && !lie) {
      leanChest(b, o.lean.dir, o.lean.angle);
      rig.root.updateMatrixWorld(true);
    }
    // Moving: the whole body back along the way you go until none of it is ahead of your eyes (behind.ts).
    if (this.hull && !lie) {
      this.keep.apply(this.hull, rig.root, o.head, way, fwd, moving, dt);
    }
    const left = new THREE.Vector3(Math.cos(this.bodyYaw), 0, -Math.sin(this.bodyYaw));
    const arms = armsOf(rig);
    const body: ArmBody = { fwd, left, scale: sc, height: female ? 1.72 : 1.82, chest: b.Chest?.getWorldPosition(new THREE.Vector3()), top: b.Neck?.getWorldPosition(new THREE.Vector3()).y, bottom: b.Hips?.getWorldPosition(new THREE.Vector3()).y, eye: o.head };
    for (const [side, S] of [['l', 'L'], ['r', 'R']] as const) {
      const w0 = o.wrists?.[side];
      // With a hand model there, the forearm ends at its wrist joint, a little inside it (no gap, no seam).
      const target = w0 ? _target.set(0, 0, -1).applyQuaternion(w0.q).multiplyScalar(ARM_INTO_HAND).add(w0.p) : o.hands[side];
      const arm = arms[S];
      const end = b[`Wrist${S}`];
      // (Lying: your arms stay by your sides unless your hands come up off the mattress.)
      // Two-bone IK in the world's frame, elbow down and out, the arm lengthened to a person's and
      // stretched a little to meet the hand wherever it is (armik.ts).
      if (target && arm && !(lie && target.y < lie.top + 0.08)) {
        arm.solve(target, w0?.q ?? null, body, dt);
        this.reached[side] = !!w0;
      } else arm?.reset();
      // The character's own hand folds away into its wrist (armik.ts HandHide): the real hand model is
      // drawn there, and the end of the forearm (the cuff, the wrist) stays full width, turned with it.
      const w = o.wrists?.[side];
      if (arm) arm.showHand(!w);
      else if (end) end.scale.setScalar(w ? 0.001 : 1);
      if (w && end) setFingers(b, S, FIST);
    }
  }
}
