import type * as THREE from 'three';

/**
 * `root.getObjectByName`, remembered. The scene holds ~9 000 objects, and three's lookup walks
 * them depth first until it finds the name: the frame loop's zone culling asked for nine areas
 * by name every frame, ~7 ms of the casino floor's frame (the biggest single CPU cost there).
 * A found object is kept while it's still attached; a name not there (yet) is asked for again
 * at most every `retryMs`.
 */
export function namedLookup(root: THREE.Object3D, retryMs = 1000, now: () => number = () => performance.now()) {
  const cache = new Map<string, { o: THREE.Object3D | undefined; at: number }>();
  return (name: string): THREE.Object3D | undefined => {
    const c = cache.get(name);
    if (c && (c.o ? c.o.parent !== null && c.o.name === name : now() - c.at < retryMs)) return c.o;
    const o = root.getObjectByName(name);
    cache.set(name, { o, at: now() });
    return o;
  };
}
