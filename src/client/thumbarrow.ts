import * as THREE from 'three';
import type { V3 } from './locofallback';

/**
 * The little arrow just above your thumb while you walk with it
 * (thumbwalk.ts): it faces you and points the way you're going (up is
 * ahead, tilted for a sidestep). One chevron walks, two run; faint while
 * you're holding the pose before it starts. Lives in the rig (it follows you).
 */

const GOLD = 0xf3dc9a;
const RUN = 0xffb04a;

function chevron(): THREE.ShapeGeometry {
  // About 3.4 cm wide, pointing up (+Y), centred on the origin.
  const s = new THREE.Shape();
  const w = 0.017,
    h = 0.011,
    t = 0.0055;
  s.moveTo(0, h);
  s.lineTo(w, -h + t);
  s.lineTo(w, -h);
  s.lineTo(0, h - t * 1.4);
  s.lineTo(-w, -h);
  s.lineTo(-w, -h + t);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

export interface ArrowState {
  /** Where (world): the thumb tip. */
  at: V3;
  /** Your head (world), for facing you. */
  head: V3;
  /** Heading off straight ahead (degrees, + right). */
  heading: number;
  run: boolean;
  /** 0 hidden, 1 moving, in between: arming. */
  on: number;
}

export class ThumbArrow {
  readonly group = new THREE.Group();
  private mats: THREE.MeshBasicMaterial[] = [];
  private second: THREE.Mesh;
  private fade = 0;
  private tmp = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private pq = new THREE.Quaternion();

  constructor() {
    this.group.name = 'thumb-arrow';
    this.group.visible = false;
    this.group.renderOrder = 998;
    const geo = chevron();
    const make = (y: number) => {
      const mat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
      this.mats.push(mat);
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.renderOrder = 998;
      m.raycast = () => {};
      this.group.add(m);
      return m;
    };
    make(0);
    this.second = make(0.013);
  }

  hide() {
    this.fade = 0;
    this.group.visible = false;
  }

  /** Per frame (`s` null: no hand). `rig`: the arrow's parent. */
  update(dt: number, s: ArrowState | null, rig: THREE.Object3D) {
    const want = s ? s.on : 0;
    this.fade += (want - this.fade) * Math.min(1, dt * 14);
    if (!s || this.fade < 0.02) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    // Just above the thumb tip, a little toward you.
    const at = this.tmp.set(s.at.x, s.at.y + 0.04, s.at.z);
    const toHead = new THREE.Vector3(s.head.x - at.x, s.head.y - at.y, s.head.z - at.z);
    if (toHead.lengthSq() < 1e-6) return;
    toHead.normalize();
    at.addScaledVector(toHead, 0.015);
    // Face your eyes, upright, then turned to the heading (+ right: clockwise as you see it).
    const x = new THREE.Vector3(0, 1, 0).cross(toHead);
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const y = new THREE.Vector3().crossVectors(toHead, x);
    this.m.makeBasis(x, y, toHead);
    this.q.setFromRotationMatrix(this.m).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (-s.heading * Math.PI) / 180));
    rig.updateWorldMatrix(true, false);
    rig.getWorldQuaternion(this.pq).invert();
    this.group.quaternion.copy(this.pq).multiply(this.q);
    this.group.position.copy(rig.worldToLocal(at));
    this.second.visible = s.run;
    const op = 0.85 * this.fade;
    for (const mat of this.mats) {
      mat.opacity = op;
      mat.color.setHex(s.run ? RUN : GOLD);
    }
  }
}
