import * as THREE from 'three';
import { along, pathLength, type XZ } from './route';

/**
 * The way out, on the floor: soft green chevrons a step apart along the way
 * from just ahead of you, a pulse running through them toward the exit (the
 * low-level way-finding strips real buildings have). A screen and a headset
 * alike; nothing on your face, nothing moves you.
 */

const MAX = 22;
const STEP = 1.3;
const FROM = 1.1;

export class Guide {
  readonly mesh: THREE.InstancedMesh;
  private t = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private c = new THREE.Color();
  private shown = 0;

  constructor(scene: THREE.Scene) {
    // A flat chevron pointing +z, 0.5 m wide.
    const shape = new THREE.Shape();
    shape.moveTo(-0.26, -0.1);
    shape.lineTo(0, 0.14);
    shape.lineTo(0.26, -0.1);
    shape.lineTo(0.26, -0.22);
    shape.lineTo(0, 0.02);
    shape.lineTo(-0.26, -0.22);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
    // (ShapeGeometry's +y becomes −z after the turn: flip so the point leads along +z.)
    geo.rotateY(Math.PI);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.raycast = () => {};
    this.mesh.name = 'evac-guide';
    scene.add(this.mesh);
  }

  /** Lay the chevrons along `path` (from you), `floor(x, z)` the floor's height there. null: none. */
  show(path: readonly XZ[] | null, floor: (x: number, z: number) => number) {
    if (!path || path.length < 2) {
      this.mesh.count = this.shown = 0;
      return;
    }
    const L = pathLength(path);
    let n = 0;
    for (let d = FROM; d < L - 0.3 && n < MAX; d += STEP) {
      const a = along(path, d),
        b = along(path, d + 0.3);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), yaw);
      this.v.set(a.x, floor(a.x, a.z) + 0.025, a.z);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      n++;
    }
    this.mesh.count = this.shown = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number) {
    if (!this.shown) return;
    this.t += dt;
    // A pulse running along toward the exit, over a steady glow.
    for (let i = 0; i < this.shown; i++) {
      const p = Math.max(0, Math.cos((i * 0.55 - this.t * 3.2) % (Math.PI * 2)));
      const k = 0.22 + 0.6 * Math.pow(p, 6);
      this.c.setRGB(0.15 * k, k, 0.35 * k);
      this.mesh.setColorAt(i, this.c);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  hide() {
    this.mesh.count = this.shown = 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
