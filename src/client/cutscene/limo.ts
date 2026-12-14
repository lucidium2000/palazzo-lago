import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The opening's stretch limo: stylized but finished. A long black body with
 * chrome trim, tinted glass all round (you see the Strip go by, and on a
 * screen the boys inside), an oxblood leather rear bench and a facing bench
 * against the driver's partition, a little bar between them with glowing
 * bottles, LED strips (magenta up top, cyan along the floor), a starlit
 * headliner, the driver's dash with its glowing map, headlights with pools
 * of light on the road ahead, tail lights, wheels that turn, and the curb-side
 * rear door (yours) that swings open at the end.
 *
 * Cheap: every part of one material merged into one mesh (about fifteen
 * draws in all), no real lights (emissive only), shadows off; shown only
 * during the opening.
 *
 * Car frame: +z forward, +x to the car's LEFT (Object3D.rotation.y = yaw
 * turns +z to the heading: atan2(dx, dz)), y up from the road. Seats (and
 * where everyone sits) are in SEATS.
 */

/** The cabin floor's height above the road, and the seats' (cushion tops). */
export const FLOOR_Y = 0.36;
export const SEAT_TOP = 0.78;
/** Overall size. */
export const LIMO = { len: 7.0, wid: 2.04, roof: 1.86 } as const;

/** Where everyone sits (car frame; yaw 0 faces forward, π faces back). Hips over (x, z). */
export const SEATS = {
  /** You: the rear bench, curb side (the car's right: −x), by the door that opens. Your eyes at `eye` over the road. */
  you: { x: -0.45, z: -1.85, yaw: 0, eye: 1.5 },
  Dev: { x: 0.45, z: -1.85, yaw: 0 },
  /** The facing bench (backs to the driver's partition): Rocco across from you, Mikey across from Dev. */
  Rocco: { x: -0.45, z: 0.35, yaw: Math.PI },
  Mikey: { x: 0.45, z: 0.35, yaw: Math.PI },
  driver: { x: 0.42, z: 1.22, yaw: 0 },
} as const;
export type SeatName = keyof typeof SEATS;

/** The curb-side rear door: its hinge (front edge, car frame) and how far it swings open (rad). */
export const DOOR = { x: -LIMO.wid / 2, z: -1.15, len: 1.15, open: 1.15 } as const;

const W = LIMO.wid / 2;

type Parts = Map<THREE.Material, THREE.BufferGeometry[]>;

function box(parts: Parts, m: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  push(parts, m, g);
}

function push(parts: Parts, m: THREE.Material, g: THREE.BufferGeometry) {
  let list = parts.get(m);
  if (!list) parts.set(m, (list = []));
  list.push(g);
}

function glowTex(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Limo {
  readonly group = new THREE.Group();
  /** The curb-side rear door's hinge (rotation.y opens it). */
  readonly door = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private doorK = 0;
  private doorWant = 0;
  private spin = 0;

  constructor() {
    const g = this.group;
    g.name = 'cutscene-limo';
    const paint = new THREE.MeshStandardMaterial({ color: 0x07080b, metalness: 0.75, roughness: 0.22, envMapIntensity: 1.4 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.12, envMapIntensity: 1.6 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1a2430, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 1.2 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x6a1a24, roughness: 0.5, emissive: 0x2a080c, emissiveIntensity: 0.6 });
    const piping = new THREE.MeshStandardMaterial({ color: 0xc89b4a, metalness: 0.8, roughness: 0.3, emissive: 0x3a2808, emissiveIntensity: 0.6 });
    const carpet = new THREE.MeshStandardMaterial({ color: 0x15111a, roughness: 0.95, emissive: 0x0a060e, emissiveIntensity: 0.6 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1a1216, roughness: 0.5, emissive: 0x120a0e, emissiveIntensity: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a1c10, roughness: 0.35, metalness: 0.1, emissive: 0x1a0a04, emissiveIntensity: 0.6 });
    const glow = (c: number) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
    const magenta = glow(0xff3cc8),
      cyan = glow(0x39d8ff),
      amber = glow(0xffb34a),
      head = glow(0xfff6e0),
      tail = glow(0xff2020),
      screen = glow(0x5fe1ff);
    const tire = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.9 });
    const stars = glowTex((x, w, h) => {
      x.fillStyle = '#0c0814';
      x.fillRect(0, 0, w, h);
      for (let i = 0; i < 140; i++) {
        const r = Math.random() < 0.15 ? 1.6 : 0.9;
        x.fillStyle = Math.random() < 0.3 ? '#ffd9f4' : '#e8f0ff';
        x.beginPath();
        x.arc(Math.random() * w, Math.random() * h, r, 0, Math.PI * 2);
        x.fill();
      }
    });
    const headliner = new THREE.MeshBasicMaterial({ color: 0xffffff, map: stars, toneMapped: false });
    const parts: Parts = new Map();
    const zR = -LIMO.len / 2,
      zF = LIMO.len / 2;
    // --- The body ----------------------------------------------------------------------------
    // Underbody and the sills, the floor pan.
    box(parts, paint, 0, 0.3, 0, LIMO.wid, 0.12, LIMO.len - 0.2);
    box(parts, carpet, 0, FLOOR_Y - 0.01, -0.9, LIMO.wid - 0.12, 0.02, 3.0);
    // Lower walls along both sides (the right one stops for the door: DOOR).
    const belt = 1.02;
    for (const s of [1, -1]) {
      const x = s * (W - 0.03);
      if (s > 0) box(parts, paint, x, (0.36 + belt) / 2, 0, 0.06, belt - 0.36, LIMO.len - 0.4);
      else {
        // Behind the door, and in front of it.
        box(parts, paint, x, (0.36 + belt) / 2, (zR + 0.2 + (DOOR.z - DOOR.len)) / 2, 0.06, belt - 0.36, DOOR.z - DOOR.len - (zR + 0.2));
        box(parts, paint, x, (0.36 + belt) / 2, (DOOR.z + zF - 0.2) / 2, 0.06, belt - 0.36, zF - 0.2 - DOOR.z);
      }
      // Inner door cards, chrome beltline.
      box(parts, trim, s * (W - 0.075), 0.7, -0.8, 0.03, 0.62, 3.0);
      box(parts, chrome, s * W, belt + 0.01, 0, 0.03, 0.025, LIMO.len - 0.5);
      box(parts, chrome, s * W, 0.42, 0, 0.025, 0.03, LIMO.len - 0.6);
    }
    // The hood and the trunk (solid: nobody's inside), the grille, bumpers.
    box(parts, paint, 0, 0.7, (2.0 + zF) / 2, LIMO.wid - 0.02, 0.62, zF - 2.0);
    box(parts, paint, 0, 1.02, (2.0 + zF - 0.3) / 2, LIMO.wid - 0.1, 0.04, zF - 2.3, -0.06);
    box(parts, paint, 0, 0.7, (zR + -2.35) / 2, LIMO.wid - 0.02, 0.66, -2.35 - zR);
    box(parts, chrome, 0, 0.66, zF + 0.01, 1.1, 0.34, 0.04);
    for (let i = 0; i < 5; i++) box(parts, paint, 0, 0.56 + i * 0.065, zF + 0.035, 1.04, 0.02, 0.02);
    box(parts, chrome, 0, 0.4, zF + 0.04, LIMO.wid - 0.1, 0.1, 0.08);
    box(parts, chrome, 0, 0.4, zR - 0.04, LIMO.wid - 0.1, 0.1, 0.08);
    // Lamps: headlights, tail lights, a third brake light.
    for (const s of [1, -1]) {
      box(parts, head, s * 0.74, 0.78, zF + 0.02, 0.36, 0.12, 0.03);
      box(parts, tail, s * 0.8, 0.86, zR - 0.02, 0.3, 0.14, 0.03);
    }
    box(parts, tail, 0, 1.8, -2.36, 0.4, 0.03, 0.02);
    // Pillars and the roof (with its starlit headliner underneath).
    const roofZ0 = -2.35,
      roofZ1 = 1.55;
    for (const z of [-2.35, -1.1, 0.02, 0.8, 1.55])
      for (const s of [1, -1]) {
        if (s < 0 && z === -1.1) continue;
        box(parts, paint, s * (W - 0.04), (belt + LIMO.roof) / 2, z, 0.08, LIMO.roof - belt, 0.1);
      }
    box(parts, paint, 0, LIMO.roof + 0.03, (roofZ0 + roofZ1) / 2, LIMO.wid - 0.04, 0.06, roofZ1 - roofZ0);
    const hl = new THREE.PlaneGeometry(LIMO.wid - 0.2, roofZ1 - roofZ0 - 0.1).rotateX(Math.PI / 2);
    hl.translate(0, LIMO.roof - 0.005, (roofZ0 + roofZ1) / 2);
    push(parts, headliner, hl);
    // Glass: the side windows (the right one in two: the door's is on the door), the rear window, the windshield.
    for (const s of [1, -1]) {
      if (s > 0) box(parts, glass, s * (W - 0.04), (belt + LIMO.roof) / 2, (roofZ0 + roofZ1) / 2, 0.01, LIMO.roof - belt, roofZ1 - roofZ0);
      else box(parts, glass, s * (W - 0.04), (belt + LIMO.roof) / 2, (DOOR.z + roofZ1) / 2, 0.01, LIMO.roof - belt, roofZ1 - DOOR.z);
    }
    box(parts, glass, 0, (belt + LIMO.roof) / 2, -2.36, LIMO.wid - 0.1, LIMO.roof - belt, 0.01);
    {
      const dz = 2.05 - roofZ1,
        dy = LIMO.roof - belt;
      const ws = new THREE.PlaneGeometry(LIMO.wid - 0.1, Math.hypot(dz, dy)).rotateX(-Math.atan2(dz, dy));
      ws.translate(0, (belt + LIMO.roof) / 2, (roofZ1 + 2.05) / 2);
      push(parts, glass, ws);
      // (Both sides of it: from inside you look out through the same glass.)
      const back = ws.clone().rotateY(Math.PI);
      back.translate(0, 0, 2 * ((roofZ1 + 2.05) / 2));
      push(parts, glass, back);
    }
    // --- Inside --------------------------------------------------------------------------------
    // The rear bench (facing forward) and the facing bench (backs to the partition).
    const benchW = LIMO.wid - 0.22;
    box(parts, leather, 0, (FLOOR_Y + SEAT_TOP) / 2, -1.92, benchW, SEAT_TOP - FLOOR_Y, 0.62);
    box(parts, leather, 0, SEAT_TOP + 0.34, -2.26, benchW, 0.7, 0.16, -0.12);
    box(parts, leather, 0, (FLOOR_Y + SEAT_TOP) / 2, 0.38, benchW, SEAT_TOP - FLOOR_Y, 0.6);
    box(parts, leather, 0, SEAT_TOP + 0.24, 0.7, benchW, 0.5, 0.14, 0.1);
    for (const z of [-1.61, 0.08]) box(parts, piping, 0, SEAT_TOP + 0.005, z, benchW, 0.02, 0.02);
    // The partition (and its open window: you can see the driver), the bar along the left side.
    box(parts, trim, 0, (FLOOR_Y + 1.06) / 2, 0.8, LIMO.wid - 0.1, 1.06 - FLOOR_Y, 0.06);
    box(parts, wood, 0, 1.07, 0.8, LIMO.wid - 0.1, 0.03, 0.1);
    box(parts, wood, W - 0.2, 0.58, -0.62, 0.26, 0.44, 1.05);
    box(parts, chrome, W - 0.2, 0.81, -0.62, 0.28, 0.02, 1.07);
    // Bottles (lit from below) and a champagne bucket.
    for (let i = 0; i < 5; i++) {
      const x = W - 0.2 + ((i % 2) - 0.5) * 0.07,
        z = -1.02 + i * 0.1;
      push(parts, amber, new THREE.CylinderGeometry(0.024, 0.026, 0.13, 8).translate(x, 0.885, z));
      push(parts, amber, new THREE.CylinderGeometry(0.009, 0.014, 0.07, 6).translate(x, 0.985, z));
    }
    push(parts, chrome, new THREE.CylinderGeometry(0.075, 0.06, 0.16, 12).translate(W - 0.2, 0.9, -0.3));
    // LED strips: magenta along the ceiling, cyan along the floor, amber under the bar.
    for (const s of [1, -1]) {
      box(parts, magenta, s * (W - 0.12), LIMO.roof - 0.04, -0.78, 0.02, 0.02, 3.0);
      box(parts, cyan, s * (W - 0.1), FLOOR_Y + 0.02, -0.8, 0.02, 0.015, 2.9);
    }
    box(parts, magenta, 0, LIMO.roof - 0.04, -2.2, LIMO.wid - 0.3, 0.02, 0.02);
    box(parts, amber, W - 0.34, 0.4, -0.62, 0.015, 0.012, 1.0);
    // The driver's end: seat, dash, its glowing map, the wheel.
    box(parts, trim, SEATS.driver.x, (FLOOR_Y + SEAT_TOP - 0.05) / 2, 1.2, 0.56, SEAT_TOP - 0.05 - FLOOR_Y, 0.55);
    box(parts, trim, SEATS.driver.x, SEAT_TOP + 0.3, 0.95, 0.56, 0.62, 0.1, 0.12);
    box(parts, trim, -SEATS.driver.x, (FLOOR_Y + SEAT_TOP - 0.05) / 2, 1.2, 0.56, SEAT_TOP - 0.05 - FLOOR_Y, 0.55);
    box(parts, trim, 0, 0.92, 1.95, LIMO.wid - 0.16, 0.3, 0.28);
    box(parts, screen, 0, 1.0, 1.805, 0.3, 0.16, 0.01, 0.25);
    {
      const wheel = new THREE.TorusGeometry(0.17, 0.02, 8, 24).rotateX(-0.35);
      wheel.translate(SEATS.driver.x, 1.02, 1.72);
      push(parts, chrome, wheel);
    }
    for (const [m, list] of parts) {
      const geo = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)), false);
      for (const x of list) x.dispose();
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, m);
      if (m === glass) mesh.renderOrder = 2;
      g.add(mesh);
    }
    // The door (its own pivot at the hinge: rotation.y opens it, the back edge swinging out to the curb).
    {
      const d = this.door;
      d.position.set(DOOR.x + 0.03, 0, DOOR.z);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.06, belt - 0.36, DOOR.len).translate(0, (0.36 + belt) / 2, -DOOR.len / 2), paint);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.01, LIMO.roof - belt - 0.04, DOOR.len - 0.08).translate(-0.01, (belt + LIMO.roof) / 2 - 0.02, -DOOR.len / 2), glass);
      pane.renderOrder = 2;
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.2).translate(-0.04, belt - 0.12, -DOOR.len + 0.25), chrome);
      const card = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.62, DOOR.len - 0.06).translate(0.045, 0.7, -DOOR.len / 2), trim);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.015, DOOR.len - 0.1).translate(0.06, FLOOR_Y + 0.06, -DOOR.len / 2), cyan);
      d.add(panel, pane, handle, card, strip);
      g.add(d);
    }
    // Wheels (they turn with the speed).
    const tireG = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 18).rotateZ(Math.PI / 2);
    const hubG = new THREE.CylinderGeometry(0.22, 0.22, 0.27, 12).rotateZ(Math.PI / 2);
    for (const z of [2.45, -2.55])
      for (const s of [1, -1]) {
        const w = new THREE.Mesh(tireG, tire);
        w.add(new THREE.Mesh(hubG, chrome));
        w.position.set(s * (W - 0.14), 0.4, z);
        this.wheels.push(w);
        g.add(w);
      }
    // Pools of light on the road ahead of the headlights (additive, flat).
    const pool = glowTex((x, w, h) => {
      const grd = x.createRadialGradient(w / 2, h * 0.15, 0, w / 2, h * 0.15, h * 0.9);
      grd.addColorStop(0, 'rgba(255,244,220,0.55)');
      grd.addColorStop(0.5, 'rgba(255,236,200,0.18)');
      grd.addColorStop(1, 'rgba(255,230,190,0)');
      x.fillStyle = grd;
      x.fillRect(0, 0, w, h);
    });
    if (pool) {
      const pm = new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const pg = new THREE.PlaneGeometry(3.4, 9).rotateX(-Math.PI / 2);
      pg.translate(0, 0.03, zF + 4.3);
      const m = new THREE.Mesh(pg, pm);
      m.renderOrder = 1;
      g.add(m);
    }
    g.traverse((o) => {
      o.raycast = () => {};
      o.userData.noLand = true;
      (o as THREE.Mesh).castShadow = false;
      (o as THREE.Mesh).receiveShadow = false;
    });
    g.visible = false;
  }

  /** Where it is (yaw: the heading), how fast it's going (the wheels), and the door opening (s). */
  update(dt: number, x: number, z: number, yaw: number, v: number) {
    this.group.position.set(x, 0, z);
    this.group.rotation.set(0, yaw, 0);
    this.spin += (v * dt) / 0.4;
    for (const w of this.wheels) w.rotation.x = this.spin;
    this.doorK += (this.doorWant - this.doorK) * Math.min(1, dt * 2.2);
    this.door.rotation.y = this.doorK * DOOR.open;
  }

  /** Open (or close) your door. */
  openDoor(open = true) {
    this.doorWant = open ? 1 : 0;
  }

  /** A point in the car's frame, in the world (out). */
  toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateMatrixWorld();
    return out.set(x, y, z).applyMatrix4(this.group.matrixWorld);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mat = m.material as THREE.Material & { map?: THREE.Texture | null };
        mat.map?.dispose();
        mat.dispose();
      }
    });
  }
}
