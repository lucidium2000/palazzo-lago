import * as THREE from 'three';

/**
 * Dawn over the resort, for the Last Night. Every sky dome registers here; a
 * dawn veil (one transparent sphere just inside each dome) fades in as the
 * night goes on. Changing a transparent material's opacity never recompiles a
 * shader, and at zero the veils are hidden, so an unstarted night costs nothing.
 */

const domes: THREE.Mesh[] = [];
const veils: THREE.Mesh[] = [];
let veilMat: THREE.MeshBasicMaterial | null = null;
let level = 0;

function material(): THREE.MeshBasicMaterial {
  if (veilMat) return veilMat;
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 256);
  // Top of the sky to the horizon (the dome's lower half is under the ground anyway).
  grd.addColorStop(0, '#1c2350');
  grd.addColorStop(0.3, '#3a3068');
  grd.addColorStop(0.42, '#8a4a78');
  grd.addColorStop(0.49, '#f08a6a');
  grd.addColorStop(0.52, '#ffc488');
  grd.addColorStop(1, '#ffc488');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  veilMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false });
  return veilMat;
}

/** A sky dome to put dawn on. */
export function registerSky(dome: THREE.Mesh) {
  domes.push(dome);
  if (level > 0) veilFor(dome);
}

function veilFor(dome: THREE.Mesh) {
  const geo = dome.geometry as THREE.SphereGeometry;
  const r = geo.parameters?.radius ?? 100;
  const v = new THREE.Mesh(new THREE.SphereGeometry(r * 0.985, 24, 12), material());
  v.renderOrder = dome.renderOrder;
  v.raycast = () => {};
  v.matrixAutoUpdate = false;
  v.updateMatrix();
  dome.add(v);
  veils.push(v);
}

/** 0 = deep night, 1 = first light. */
export function setDawn(k: number) {
  k = Math.max(0, Math.min(1, k));
  if (k === level) return;
  if (level === 0 && k > 0 && veils.length < domes.length) {
    const have = new Set(veils.map((v) => v.parent));
    for (const d of domes) if (!have.has(d)) veilFor(d);
  }
  level = k;
  // Mostly night until the last few rooms; then the colour comes up fast.
  const m = material();
  m.opacity = Math.pow(k, 1.6) * 0.92;
  for (const v of veils) v.visible = k > 0;
}

/** Each frame while dawn shows: a veil is drawn only where its dome is (the portal culler moves domes between layers). */
export function syncSky() {
  if (level === 0) return;
  for (const v of veils) if (v.parent) v.layers.mask = v.parent.layers.mask;
}

export const dawnLevel = () => level;
