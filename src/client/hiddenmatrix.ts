import type * as THREE from 'three';

/**
 * three works out the world matrix of every object in the scene every frame,
 * shown or not. The crowd is ~60 bones a body times a hundred-odd bodies, and
 * most of them are out of sight at any moment (culled: too far, behind walls),
 * so most of that was work for nobody: about 5,600 bones a frame from the
 * casino floor.
 *
 * `skipHiddenChildren(group)`: the group's hidden children keep the world
 * matrices they last had (worked out at least once, so nothing reads an
 * identity), and are brought up to date the first frame they're shown again
 * (before they're drawn: the renderer updates the scene's matrices first).
 * Anyone reading a hidden body's bones in the world still gets them right with
 * `getWorldPosition` and friends (they update their own parents first).
 */
export function skipHiddenChildren(group: THREE.Object3D): void {
  const done = new WeakSet<THREE.Object3D>();
  group.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.matrixWorldNeedsUpdate || force) {
      if (this.matrixWorldAutoUpdate === true) {
        if (this.parent === null) this.matrixWorld.copy(this.matrix);
        else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
      }
      this.matrixWorldNeedsUpdate = false;
      force = true;
    }
    const children = this.children;
    for (let i = 0, l = children.length; i < l; i++) {
      const child = children[i];
      if (!child.visible && done.has(child)) {
        // (Shown again: all of it, whatever moved meanwhile.)
        child.matrixWorldNeedsUpdate = true;
        continue;
      }
      child.updateMatrixWorld(force);
      done.add(child);
    }
  };
}
