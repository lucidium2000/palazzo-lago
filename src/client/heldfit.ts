import type * as THREE from 'three';

/**
 * Where something held in front of you on a screen sits in the view (the
 * camera's frame), pulled into view on a phone: on a narrow screen (held
 * upright) toward the middle, on a short one (on its side) up from the bottom
 * edge, at most `frac` of the way from the middle to the edge at its depth.
 * Only while your hands are showing (fphands.ts turns it on): elsewhere a
 * desktop holds things exactly where it always did.
 */
export const HELD_FIT = { on: false };

const half = (cam: THREE.Camera, z: number, across: boolean): number | null => {
  const c = cam as Partial<Pick<THREE.PerspectiveCamera, 'fov' | 'aspect'>>;
  if (!HELD_FIT.on || typeof c.fov !== 'number' || typeof c.aspect !== 'number') return null;
  return Math.tan((c.fov * Math.PI) / 360) * (across ? c.aspect : 1) * Math.abs(z);
};

export function heldX(cam: THREE.Camera, x: number, z: number, frac = 0.6): number {
  const h = half(cam, z, true);
  return h === null ? x : Math.sign(x) * Math.min(Math.abs(x), h * frac);
}

export function heldY(cam: THREE.Camera, y: number, z: number, frac = 0.62): number {
  const h = half(cam, z, false);
  return h === null ? y : Math.max(y, -h * frac);
}
