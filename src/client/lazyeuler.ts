import type * as THREE from 'three';

/**
 * three keeps every object's `rotation` (Euler angles) in step with its
 * `quaternion`, working the angles out again on every change of the
 * quaternion. A character's bones change quaternion several times a frame
 * (the clips' pose put back, the animation mixer, the procedural turns), and
 * nothing reads their Euler angles, so for a hundred-odd bodies of ~60 bones
 * that was a good share of the crowd's time.
 *
 * `lazyEuler(o)`: the angles are worked out only when `rotation` is read
 * (exactly as three would have them then). Setting them works as always
 * (three turns the quaternion to match).
 */
export function lazyEuler(o: THREE.Object3D): void {
  const q = o.quaternion;
  const e = o.rotation;
  let stale = false;
  q._onChange(() => {
    stale = true;
  });
  Object.defineProperty(o, 'rotation', {
    configurable: true,
    enumerable: true,
    get() {
      if (stale) {
        stale = false;
        // (Not telling the quaternion: it's where the angles came from.)
        e.setFromQuaternion(q, undefined, false);
      }
      return e;
    },
  });
}
