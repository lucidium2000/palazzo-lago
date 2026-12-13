import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { handTo } from '../gestures';
import type { Person } from '../people';
import type { World } from '../world';
import type { Gather } from './plan';
import type { XZ } from './route';

/**
 * Out front for the implosion: the boulevard closed, a line of steel
 * barricades across it with police cars at each end (light bars going), a
 * fire engine on the drive and a news van across the street; the crowd
 * behind the line (the guests who got out, turning up as you get there,
 * more streaming out of the doors), every one of them turned to the tower.
 *
 * Their moments, on the ending's cues: phones up for the count, a flinch at
 * the blast, hands up cheering, a hush, then the dust rolling in over the
 * street (a haze round you, low clouds drifting through the crowd), people
 * coughing into their elbows and covering their faces; afterwards they start
 * to drift off (Keep wandering).
 */

/** The crowd outside, by quality. */
export const CROWD_OUT: Record<string, number> = { mobile: 18, quest2: 22, quest3: 36, desktop: 56 };

/** The hedge along the boulevard (entrance.ts draws it): walked round, not through. */
const HEDGE = { x: 300, z: 20.1, w: 64, d: 1.0 };

interface Watcher {
  p: Person;
  spot: XZ;
  /** Walking out from the doors to their spot (waypoints), or standing there. */
  path: XZ[] | null;
  i: number;
  /** A hand at the face (coughing, covering up): 0..1, and until when. */
  cover: number;
  coverUntil: number;
  phoneUntil: number;
  seed: number;
}

export interface OutsideDeps {
  scene: THREE.Scene;
  world: World;
  quality: { name: string };
  /** The implosion's centre (they all face it). */
  center(): THREE.Vector3;
  /** Guests who've gone from inside, to stand out here (Evacuees.takeGone). */
  takeGone(n: number): Person[];
  /** New people for the crowd when not enough got out (the street's own onlookers), as room allows. */
  spawn?(n: number): Person[];
  /** Out of your sight. */
  unseen(p: Person): boolean;
  /** A cough, from someone in the crowd (a short sound; recorded voices are the ending's to play). */
  cough?(at: THREE.Vector3): void;
}

export class Outside {
  readonly group = new THREE.Group();
  readonly watchers: Watcher[] = [];
  private built = false;
  private beacons: { s: THREE.Sprite; phase: number; color: 'r' | 'b' | 'a' }[] = [];
  private beaconMats = { r: null as THREE.SpriteMaterial | null, b: null as THREE.SpriteMaterial | null, a: null as THREE.SpriteMaterial | null };
  private lights: THREE.PointLight[] = [];
  private t = 0;
  private g: Gather | null = null;
  private dust: { s: THREE.Sprite; v: THREE.Vector3; s0: number }[] = [];
  private dustT = -1;
  private haze: THREE.Mesh | null = null;
  private dispersing = false;
  /** Waiting to come out of the doors (a few at a time). */
  private queue: Person[] = [];
  private nextOut = 0;

  constructor(private d: OutsideDeps) {
    this.group.name = 'evac-outside';
    this.group.visible = false;
    d.scene.add(this.group);
  }

  get gather() {
    return this.g;
  }

  /** The street set for it (once): the barricades, the vehicles, the ground opened up to walk on. */
  setup(g: Gather) {
    if (this.built) return;
    this.built = true;
    this.g = g;
    this.group.visible = true;
    const w = this.d.world;
    // The east ramp's gap through the hedge, the boulevard's sidewalk and the closed road behind the line.
    w.addWalkable(g.gapX - 3, g.gapX + 3.5, 18.5, g.lineZ + 8);
    w.addWalkable(g.x0 - 6, g.gapX + 3.5, 21, g.lineZ + 8);
    w.addBox(HEDGE.x, HEDGE.z, HEDGE.w, HEDGE.d, 0, 'hedge');
    this.barricades(g);
    this.vehicles(g);
  }

  private barricades(g: Gather) {
    // One barrier: two rails, uprights, feet (2.4 m long), instanced along the line.
    const parts = [
      new THREE.BoxGeometry(2.3, 0.05, 0.05).translate(0, 1.05, 0),
      new THREE.BoxGeometry(2.3, 0.05, 0.05).translate(0, 0.25, 0),
      ...[-1.1, 1.1].map((x) => new THREE.BoxGeometry(0.05, 1.05, 0.05).translate(x, 0.55, 0)),
      ...[-1.1, 1.1].map((x) => new THREE.BoxGeometry(0.06, 0.04, 0.7).translate(x, 0.02, 0)),
      ...[-0.7, -0.35, 0, 0.35, 0.7].map((x) => new THREE.BoxGeometry(0.02, 0.8, 0.02).translate(x, 0.65, 0)),
      new THREE.BoxGeometry(1.0, 0.28, 0.02).translate(0, 0.82, 0.03),
    ];
    const geo = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
    const mat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.6, roughness: 0.45 });
    const n = Math.floor((g.x1 - g.x0) / 2.4);
    const inst = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      m.makeTranslation(g.x0 + 1.2 + i * 2.4, 0, g.lineZ);
      inst.setMatrixAt(i, m);
    }
    inst.name = 'evac-barricades';
    this.group.add(inst);
    // A "POLICE LINE — DO NOT CROSS" tape along the top (one long strip).
    const tape = new THREE.Mesh(new THREE.PlaneGeometry(g.x1 - g.x0, 0.08), new THREE.MeshBasicMaterial({ map: tapeTexture(), side: THREE.DoubleSide, toneMapped: false }));
    (tape.material as THREE.MeshBasicMaterial).map!.repeat.set((g.x1 - g.x0) / 3, 1);
    tape.position.set((g.x0 + g.x1) / 2, 1.12, g.lineZ);
    this.group.add(tape);
    // Solid to walk into (people walk round the ends).
    this.d.world.addBox((g.x0 + g.x1) / 2, g.lineZ, g.x1 - g.x0, 0.5, 0, 'barricade');
  }

  private vehicles(g: Gather) {
    const hi = this.d.quality.name === 'desktop' || this.d.quality.name === 'quest3';
    const car = (x: number, z: number, yaw: number) => this.policeCar(x, z, yaw);
    // Police cars across the closed westbound lanes in front of the line (the median between), one at each end;
    // another on the drive. The fire engine on the drive, the news van on the far sidewalk behind the crowd.
    const cA = { x: g.x0 - 1.5, z: g.lineZ - 6.2 },
      cB = { x: g.x1 - 4, z: g.lineZ - 6.6 };
    car(cA.x, cA.z, 0.35);
    car(cB.x, cB.z, -0.2);
    car(282, 9.8, Math.PI / 2);
    this.fireTruck(312, 10.2, -Math.PI / 2);
    this.newsVan(g.x0 + 8, g.lineZ + 9.5, 0.1);
    if (hi) {
      for (const [x, z, c] of [
        [cA.x, cA.z, 0xff2030],
        [cB.x, cB.z, 0x2050ff],
        [312, 10.2, 0xff3020],
      ] as [number, number, number][]) {
        const l = new THREE.PointLight(c, 0, 18, 2);
        l.position.set(x, 2.2, z);
        this.group.add(l);
        this.lights.push(l);
      }
    }
    this.d.world.addBox(cA.x, cA.z, 4.8, 2.0, -0.35, 'car');
    this.d.world.addBox(cB.x, cB.z, 4.8, 2.0, 0.2, 'car');
    this.d.world.addBox(282, 9.8, 2.0, 4.8, 0, 'car');
    this.d.world.addBox(312, 10.2, 2.5, 8.2, 0, 'car');
  }

  private beacon(parent: THREE.Object3D, x: number, y: number, z: number, color: 'r' | 'b' | 'a', phase: number) {
    const mat = (this.beaconMats[color] ??= new THREE.SpriteMaterial({ map: glow(), color: color === 'r' ? 0xff2030 : color === 'b' ? 0x3060ff : 0xffa020, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
    const s = new THREE.Sprite(mat.clone());
    s.position.set(x, y, z);
    s.scale.setScalar(0.9);
    parent.add(s);
    this.beacons.push({ s, phase, color });
  }

  private policeCar(x: number, z: number, yaw: number) {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4, metalness: 0.3 });
    const black = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.4, metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1a2430, roughness: 0.1, metalness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.7, 1.9), white);
    body.position.y = 0.65;
    const doors = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 1.92), black);
    doors.position.set(0.1, 0.7, 0);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 1.7), glass);
    cab.position.set(-0.2, 1.27, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 1.3), black);
    bar.position.set(-0.1, 1.6, 0);
    const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.25, 14).rotateX(Math.PI / 2);
    for (const [wx, wz] of [[1.5, 0.85], [1.5, -0.85], [-1.5, 0.85], [-1.5, -0.85]]) {
      const w = new THREE.Mesh(wheel, black);
      w.position.set(wx, 0.34, wz);
      g.add(w);
    }
    g.add(body, doors, cab, bar);
    this.beacon(g, -0.1, 1.72, 0.42, 'r', 0);
    this.beacon(g, -0.1, 1.72, -0.42, 'b', 0.5);
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    this.group.add(g);
  }

  private fireTruck(x: number, z: number, yaw: number) {
    const g = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0xb01010, roughness: 0.4, metalness: 0.3 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.2, metalness: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(8, 1.9, 2.4), red);
    body.position.y = 1.35;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 2.4), red);
    cab.position.set(2.9, 2.75, 0);
    const ladder = new THREE.Mesh(new THREE.BoxGeometry(7, 0.22, 0.7), chrome);
    ladder.position.set(-0.6, 2.45, 0);
    const wheel = new THREE.CylinderGeometry(0.5, 0.5, 0.35, 14).rotateX(Math.PI / 2);
    for (const wx of [2.8, -1.5, -2.8])
      for (const wz of [1.1, -1.1]) {
        const w = new THREE.Mesh(wheel, dark);
        w.position.set(wx, 0.5, wz);
        g.add(w);
      }
    g.add(body, cab, ladder);
    this.beacon(g, 3.6, 3.35, 0.7, 'r', 0);
    this.beacon(g, 3.6, 3.35, -0.7, 'r', 0.5);
    this.beacon(g, -3.9, 2.4, 0.9, 'a', 0.25);
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    this.group.add(g);
  }

  private newsVan(x: number, z: number, yaw: number) {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xe8e8ea, roughness: 0.5 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x1f4fa8, roughness: 0.5 });
    const van = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.0, 2.0), white);
    van.position.y = 1.3;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(5.22, 0.3, 2.02), blue);
    stripe.position.y = 1.1;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6, 8), white);
    mast.position.set(-1.2, 5.2, 0);
    const dish = new THREE.Mesh(new THREE.CircleGeometry(0.55, 18), white);
    dish.position.set(-1.2, 8.3, 0.1);
    dish.rotation.x = -0.4;
    g.add(van, stripe, mast, dish);
    this.beacon(g, -1.2, 8.25, 0.2, 'a', 0);
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    this.group.add(g);
  }

  // ---- the crowd ---------------------------------------------------------------------------

  /** Brings the crowd out: `standing` already at the line, the rest coming out of the doors over the next minute. */
  fill(standing: number, streaming: number, doors: XZ[]) {
    const g = this.g;
    if (!g) return;
    const people = this.d.takeGone(standing + streaming);
    // Onlookers from up and down the street make up the rest.
    if (people.length < standing + streaming && this.d.spawn) people.push(...this.d.spawn(standing + streaming - people.length));
    // (Called again as more get out: the next places out from you.)
    const base = this.watchers.length;
    const spots = crowdSpots(g, base + people.length).slice(base);
    people.forEach((p, i) => {
      const spot = spots[i];
      if (!spot) return;
      const w: Watcher = { p, spot, path: null, i: 0, cover: 0, coverUntil: 0, phoneUntil: 0, seed: p.seed };
      p.away = false;
      p.steered = true;
      p.seated = false;
      p.route = [];
      p.onUpdate = (q, dt) => this.stand(w, q, dt);
      p.onPose = (q) => {
        if (w.cover > 0.01) handTo(q, 'R', faceAt(q), w.cover, PALM_IN);
      };
      if (i < standing) {
        p.pos.set(spot.x, 0, spot.z);
        p.yaw = p.homeYaw = this.facing(spot);
      } else {
        const d = doors[i % doors.length];
        w.path = [
          { x: d.x + ((i % 3) - 1) * 0.5, z: d.z + 1.2 },
          { x: g.gapX - 1 + (i % 2), z: 18.8 },
          { x: g.gapX + ((i % 3) - 1) * 0.6, z: g.lineZ + 1.4 },
          spot,
        ];
        p.away = true;
        this.queue.push(p);
      }
      this.watchers.push(w);
    });
    this.nextOut = Math.min(this.nextOut, 0.5);
  }

  /** Facing the tower from a spot. */
  private facing(s: XZ) {
    const c = this.d.center();
    return Math.atan2(c.x - s.x, c.z - s.z);
  }

  private stand(w: Watcher, p: Person, dt: number) {
    // (Out of the queue, they're here: nothing else sends them away now.)
    if (!this.queue.includes(p) && !this.dispersing) p.away = false;
    if (w.path) {
      if (p.away) return;
      const to = w.path[w.i];
      if (!to) {
        w.path = null;
        return;
      }
      const dx = to.x - p.pos.x,
        dz = to.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.35) {
        w.i++;
        return;
      }
      p.moving += (1.7 - p.moving) * Math.min(1, dt * 4);
      const s = Math.min(d, p.moving * dt);
      p.pos.x += (dx / d) * s;
      p.pos.z += (dz / d) * s;
      let dy = Math.atan2(dx, dz) - p.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.yaw += dy * Math.min(1, dt * 8);
      p.walkPhase += p.moving * dt * 5;
      return;
    }
    if (this.dispersing) {
      // Drifting off down the boulevard, gone once out of sight.
      const dir = w.seed % 1 < 0.5 ? -1 : 1;
      p.moving += (1.2 - p.moving) * Math.min(1, dt * 2);
      p.pos.x += dir * p.moving * dt;
      p.yaw += (Math.atan2(dir, 0) - p.yaw) * Math.min(1, dt * 3);
      p.walkPhase += p.moving * dt * 5;
      if (this.d.unseen(p) || Math.abs(p.pos.x - w.spot.x) > 60) p.away = true;
      return;
    }
    p.moving += (0 - p.moving) * Math.min(1, dt * 5);
    // Facing the tower (with a little turn of their own now and then).
    const want = this.facing(w.spot) + Math.sin(this.t * 0.3 + w.seed) * 0.12;
    let dy = want - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * 2);
    p.homeYaw = p.yaw;
    if (this.t > w.phoneUntil && p.photo) {
      p.photo = false;
      p.prop = 'none';
    }
    const covering = this.t < w.coverUntil;
    w.cover += ((covering ? 1 : 0) - w.cover) * Math.min(1, dt * 4);
  }

  /** The crowd's moments. */
  react(kind: 'phones' | 'gasp' | 'cheer' | 'cough' | 'disperse') {
    const n = this.watchers.length;
    this.watchers.forEach((w, i) => {
      const p = w.p;
      if (p.away || w.path) return;
      const r = (w.seed * 13.7 + i * 0.37) % 1;
      if (kind === 'phones' && r < 0.45) {
        p.prop = 'phone';
        p.photo = true;
        w.phoneUntil = this.t + 40 + r * 20;
      } else if (kind === 'gasp') {
        p.gaspT = 0.6 + r * 0.6;
      } else if (kind === 'cheer' && !p.photo) {
        p.cheerNext = 1.2 + r * 1.6;
        p.cheerWait = r * 1.2;
      } else if (kind === 'cough' && r < 0.6) {
        w.coverUntil = this.t + 4 + r * 9;
        if (r < 0.25) this.d.cough?.(p.pos.clone().setY(1.5));
      } else if (kind === 'disperse' && i % 3 !== 0) {
        // (A third stay a while longer.)
        void n;
      }
    });
    if (kind === 'disperse') this.dispersing = true;
  }

  /** Someone in the crowd near `i` (for a voice to come from). */
  voiceAt(k: number, fits: (p: Person) => boolean = () => true): THREE.Vector3 | null {
    // (Only someone whose body fits the voice: a regular's take never comes out of the wrong person.)
    const here = this.watchers.filter((w) => !w.p.away && !w.path && fits(w.p));
    if (!here.length) return null;
    const w = here[(k * 7) % here.length];
    return w.p.pos.clone().setY(1.6);
  }

  /** The dust rolling in over the street, and a haze round you (`head`) that thickens then clears. */
  dustIn(head: THREE.Object3D) {
    if (this.dustT >= 0 || !this.g) return;
    this.dustT = 0;
    const g = this.g;
    const map = glow(true);
    const n = this.d.quality.name === 'mobile' || this.d.quality.name === 'quest2' ? 14 : 26;
    for (let i = 0; i < n; i++) {
      const m = new THREE.SpriteMaterial({ map, color: 0xc8b8a4, transparent: true, depthWrite: false, opacity: 0, fog: false });
      const s = new THREE.Sprite(m);
      const x = g.x0 + Math.random() * (g.x1 - g.x0 + 10);
      s.position.set(x, 1 + Math.random() * 4, g.lineZ - 22 - Math.random() * 14);
      const s0 = 8 + Math.random() * 8;
      s.scale.setScalar(s0);
      s.raycast = () => {};
      this.group.add(s);
      this.dust.push({ s, v: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.15 + Math.random() * 0.2, 2.2 + Math.random() * 1.4), s0 });
    }
    // The haze: a soft sphere on your head (no motion of its own: nothing moves you).
    const mat = new THREE.MeshBasicMaterial({ color: 0xbfae98, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
    this.haze = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 10), mat);
    this.haze.renderOrder = 9990;
    this.haze.frustumCulled = false;
    this.haze.raycast = () => {};
    head.add(this.haze);
  }

  update(dt: number) {
    this.t += dt;
    // People still to come out of the doors: one every so often.
    if (this.queue.length) {
      this.nextOut -= dt;
      if (this.nextOut <= 0) {
        const p = this.queue.shift()!;
        const w = this.watchers.find((x) => x.p === p);
        if (w?.path) p.pos.set(w.path[0].x, 0, w.path[0].z - 1.6);
        p.away = false;
        this.nextOut = 0.8 + Math.random() * 1.6;
      }
    }
    for (const b of this.beacons) {
      const on = ((this.t * 2 + b.phase) % 1) < 0.5;
      const k = on ? 1 : 0.08;
      (b.s.material as THREE.SpriteMaterial).opacity = k;
    }
    for (let i = 0; i < this.lights.length; i++) this.lights[i].intensity = ((this.t * 2 + i * 0.5) % 1 < 0.5 ? 6 : 0.4);
    if (this.dustT >= 0) {
      this.dustT += dt;
      const t = this.dustT;
      const fadeIn = Math.min(1, t / 3);
      const fadeOut = Math.max(0, 1 - Math.max(0, t - 30) / 25);
      for (const d of this.dust) {
        d.s.position.addScaledVector(d.v, dt);
        d.s.scale.setScalar(d.s0 * (1 + t * 0.05));
        (d.s.material as THREE.SpriteMaterial).opacity = 0.42 * fadeIn * fadeOut;
      }
      if (this.haze) {
        // Up to a thin veil a few seconds in, clearing over half a minute.
        const k = Math.min(1, Math.max(0, (t - 4) / 5)) * Math.max(0, 1 - Math.max(0, t - 14) / 30);
        (this.haze.material as THREE.MeshBasicMaterial).opacity = 0.34 * k;
        this.haze.visible = k > 0.002;
      }
      if (t > 58 && this.dust.length) {
        for (const d of this.dust) {
          d.s.removeFromParent();
          d.s.material.dispose();
        }
        this.dust = [];
      }
    }
  }

  /** The tower's gone: the doors are no way in any more. */
  sealDoors(doors: XZ[]) {
    for (const d of doors) this.d.world.addBox(d.x, d.z + 0.9, 3.2, 1.0, 0, 'barricade');
  }

  dispose() {
    this.haze?.removeFromParent();
    this.group.removeFromParent();
  }
}

const PALM_IN = new THREE.Vector3(0, 0, 1);

/** In front of someone's mouth (for a hand over it). */
function faceAt(p: Person): THREE.Vector3 {
  const h = (p.look?.height ?? 1.75) * 0.9;
  return new THREE.Vector3(p.pos.x + Math.sin(p.yaw) * 0.16, p.pos.y + h, p.pos.z + Math.cos(p.yaw) * 0.16);
}

/**
 * Places behind the line: loose rows, leaving room for you and the crew at
 * your spot; the nearest to you first (a small crowd stands round you, not
 * off at one end of the line).
 */
export function crowdSpots(g: Gather, n: number): XZ[] {
  const out: XZ[] = [];
  let k = 0;
  for (let row = 0; row < 7; row++) {
    const z = g.crowd.z0 + 0.3 + row * 0.95;
    for (let x = g.crowd.x0 + (row % 2) * 0.45; x < g.crowd.x1; x += 0.9 + ((k * 0.37) % 0.4)) {
      k++;
      // (Your spot and the crew's, with elbow room.)
      if (Math.hypot(x - g.spot.x, z - g.spot.z) < 2.6) continue;
      out.push({ x: x + Math.sin(k * 1.7) * 0.15, z: z + Math.cos(k * 2.3) * 0.18 });
    }
  }
  // Nearest first (rows count a little more than across, so the front rows fill out wide).
  const d = (p: XZ) => Math.abs(p.x - g.spot.x) + (p.z - g.spot.z) * 2.2;
  return out.sort((a, b) => d(a) - d(b)).slice(0, n);
}

let glowTex: THREE.Texture | null = null;
let dustTex: THREE.Texture | null = null;
function glow(dust = false): THREE.Texture {
  if (dust ? dustTex : glowTex) return (dust ? dustTex : glowTex)!;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (dust) {
    grd.addColorStop(0, 'rgba(214,196,176,1)');
    grd.addColorStop(0.6, 'rgba(184,166,150,0.5)');
    grd.addColorStop(1, 'rgba(160,144,130,0)');
  } else {
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  if (dust) dustTex = t;
  else glowTex = t;
  return t;
}

function tapeTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2c400';
  g.fillRect(0, 0, 512, 32);
  g.fillStyle = '#111';
  g.font = '700 22px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('POLICE LINE  DO NOT CROSS  ', 8, 17);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
