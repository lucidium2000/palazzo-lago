import * as THREE from 'three';
import { bindInverse } from './armik';

/**
 * The skin of a character's forearm near the wrist, as it is drawn this
 * frame: how far its surface is from the forearm's axis in any direction
 * across it. The watch (watch.ts) sits on it and its strap fits round it.
 *
 * The triangles round the forearm's lower part are picked once (from the
 * bind pose); each query skins just those (the forearm's own bones as posed,
 * stretched and twisted by armik.ts) and casts a ray out from the axis.
 */
export class ForearmSkin {
  /** Vertex indices of the triangles round the forearm's lower part (three per triangle). */
  private tris: number[] = [];
  private verts: number[] = [];
  private world = new Map<number, THREE.Vector3>();
  private stamp = -1;

  constructor(
    private skin: THREE.SkinnedMesh,
    lower: THREE.Bone,
    end: THREE.Bone,
  ) {
    const sk = skin.skeleton;
    const li = sk.bones.indexOf(lower),
      ei = sk.bones.indexOf(end);
    if (li < 0) return;
    const g = skin.geometry;
    const pos = g.attributes.position,
      si = g.attributes.skinIndex,
      sw = g.attributes.skinWeight;
    const idx = g.index;
    if (!idx) return;
    // In the forearm bone's own (bind, unstretched) frame: its axis runs to the wrist bone.
    const toLocal = bindInverse(skin, li).clone().multiply(skin.bindMatrix);
    const wristAt = ei >= 0 ? new THREE.Vector3().setFromMatrixPosition(bindInverse(skin, li).clone().multiply(bindInverse(skin, ei).clone().invert())) : end.position.clone();
    const L = wristAt.length();
    const ax = wristAt.clone().normalize();
    const n = pos.count;
    const keep = new Uint8Array(n);
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      let w = 0;
      for (let j = 0; j < 4; j++) {
        const b = si.getComponent(i, j);
        if (b === li || b === ei) w += sw.getComponent(i, j);
      }
      if (w < 0.2) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
      const t = v.dot(ax) / L;
      const r = v.addScaledVector(ax, -v.dot(ax)).length();
      if (t > 0.25 && t < 1.15 && r < 0.4 * L) keep[i] = 1;
    }
    const used = new Set<number>();
    for (let f = 0; f < idx.count; f += 3) {
      const a = idx.getX(f),
        b = idx.getX(f + 1),
        c = idx.getX(f + 2);
      // Triangles with a vertex on the forearm (the rest may hang off the elbow or the wrist).
      if (!keep[a] && !keep[b] && !keep[c]) continue;
      this.tris.push(a, b, c);
      used.add(a), used.add(b), used.add(c);
    }
    this.verts = [...used];
  }

  /** Skins the forearm's vertices as posed now (world). Call after the skeleton's world matrices are up to date. */
  refresh(frame: number) {
    if (frame === this.stamp) return;
    this.stamp = frame;
    const s = this.skin;
    const pos = s.geometry.attributes.position;
    s.updateMatrixWorld(true);
    for (const i of this.verts) {
      const p = this.world.get(i) ?? new THREE.Vector3();
      p.fromBufferAttribute(pos, i);
      s.applyBoneTransform(i, p);
      p.applyMatrix4(s.matrixWorld);
      this.world.set(i, p);
    }
  }

  /**
   * How far the forearm's surface is from `from` (on its axis) along `dir`
   * (unit, across the arm): the outermost skin it meets, or null if the ray
   * meets none (within `maxR`).
   */
  radius(from: THREE.Vector3, dir: THREE.Vector3, maxR = 0.12): number | null {
    let best = -1;
    const t = this.tris,
      W = this.world;
    for (let k = 0; k < t.length; k += 3) {
      const d = rayTri(from, dir, W.get(t[k])!, W.get(t[k + 1])!, W.get(t[k + 2])!);
      if (d !== null && d <= maxR && d > best) best = d;
    }
    return best >= 0 ? best : null;
  }
}

const _e1 = new THREE.Vector3(),
  _e2 = new THREE.Vector3(),
  _p = new THREE.Vector3(),
  _s = new THREE.Vector3(),
  _q = new THREE.Vector3();

/** Ray–triangle distance (two-sided), or null. */
function rayTri(o: THREE.Vector3, d: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number | null {
  _e1.subVectors(b, a);
  _e2.subVectors(c, a);
  _p.crossVectors(d, _e2);
  const det = _e1.dot(_p);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  _s.subVectors(o, a);
  const u = _s.dot(_p) * inv;
  if (u < 0 || u > 1) return null;
  _q.crossVectors(_s, _e1);
  const v = d.dot(_q) * inv;
  if (v < 0 || u + v > 1) return null;
  const tt = _e2.dot(_q) * inv;
  return tt > 0 ? tt : null;
}
