import * as THREE from 'three';

/**
 * Hit sparks: a small, quick burst where a punch lands (warm white for a
 * clean hit, a bigger gold burst for a crit, a few dull flecks off a block),
 * thrown along the punch. Subtle: a quarter of a second, a few centimetres.
 * One Points object, a fixed pool, no allocation per hit.
 *
 * The final uppercut (final.ts) gets its own: a camera-flash pop at the chin
 * (a bright sprite that blooms and is gone in a fifth of a second) and a big
 * gold spray that drifts in slow motion with the one it hit.
 */

const N = 96;
const LIFE = 0.26;
/** The final uppercut's flash (s). */
const FLASH_S = 0.2;

export class HitSparks {
  private pos = new Float32Array(N * 3);
  private vel = new Float32Array(N * 3);
  private col = new Float32Array(N * 3);
  private base = new Float32Array(N * 3);
  private age = new Float32Array(N).fill(99);
  /** Each spark's life (s) and its clock (1: real time; less: slow motion). */
  private lifeOf = new Float32Array(N).fill(LIFE);
  private slow = new Float32Array(N).fill(1);
  private flashSpr: THREE.Sprite | null = null;
  private flashT = 99;
  private scene: THREE.Scene;
  private geo = new THREE.BufferGeometry();
  private pts: THREE.Points;
  private next = 0;
  private live = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.pts = new THREE.Points(
      this.geo,
      new THREE.PointsMaterial({ size: 0.022, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: true }),
    );
    this.pts.frustumCulled = false;
    this.pts.renderOrder = 60;
    this.pts.raycast = () => {};
    this.pts.visible = false;
    scene.add(this.pts);
  }

  /** A burst at `at`, thrown along `dir` (world; any length). */
  burst(at: THREE.Vector3, dir: THREE.Vector3, kind: 'hit' | 'crit' | 'block' | 'final') {
    const fin = kind === 'final';
    const n = fin ? 40 : kind === 'crit' ? 18 : kind === 'hit' ? 9 : 5;
    const sp = fin ? 3 : kind === 'crit' ? 2.6 : kind === 'hit' ? 1.7 : 1.0;
    const l = dir.length() || 1;
    const [r, g, b] = fin ? [1, 0.88, 0.55] : kind === 'crit' ? [1, 0.82, 0.4] : kind === 'hit' ? [1, 0.95, 0.85] : [0.55, 0.5, 0.45];
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % N;
      const o = i * 3;
      this.pos[o] = at.x;
      this.pos[o + 1] = at.y;
      this.pos[o + 2] = at.z;
      // Mostly along the punch, sprayed out.
      const rx = Math.random() * 2 - 1,
        ry = Math.random() * 2 - 1,
        rz = Math.random() * 2 - 1;
      const s = sp * (0.4 + Math.random() * 0.8);
      this.vel[o] = ((dir.x / l) * 0.8 + rx) * s;
      this.vel[o + 1] = ((dir.y / l) * 0.8 + ry + 0.3) * s;
      this.vel[o + 2] = ((dir.z / l) * 0.8 + rz) * s;
      this.base[o] = r;
      this.base[o + 1] = g;
      this.base[o + 2] = b;
      this.age[i] = 0;
      // The final uppercut's: slow motion (a third of the speed, three times as long).
      this.slow[i] = fin ? 0.3 : 1;
      this.lifeOf[i] = fin ? LIFE * (0.9 + Math.random() * 0.5) : LIFE;
    }
    this.live = Math.max(this.live, fin ? (LIFE * 1.4) / 0.3 : LIFE);
    this.pts.visible = true;
    if (fin) this.flash(at);
  }

  /** A camera-flash pop at `at`: a bright bloom, gone in a fifth of a second. */
  private flash(at: THREE.Vector3) {
    if (!this.flashSpr) {
      let map: THREE.Texture | null = null;
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        if (g) {
          const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
          gr.addColorStop(0, 'rgba(255,255,255,1)');
          gr.addColorStop(0.25, 'rgba(255,244,210,0.85)');
          gr.addColorStop(1, 'rgba(255,220,150,0)');
          g.fillStyle = gr;
          g.fillRect(0, 0, 64, 64);
          map = new THREE.CanvasTexture(c);
        }
      } catch {
        map = null;
      }
      this.flashSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      this.flashSpr.renderOrder = 61;
      this.flashSpr.raycast = () => {};
      this.scene.add(this.flashSpr);
    }
    this.flashSpr.position.copy(at);
    this.flashSpr.visible = true;
    this.flashT = 0;
    this.stepFlash(0);
  }

  private stepFlash(dt: number) {
    const s = this.flashSpr;
    if (!s || !s.visible) return;
    this.flashT += dt;
    const k = this.flashT / FLASH_S;
    if (k >= 1) {
      s.visible = false;
      return;
    }
    s.scale.setScalar(0.12 + 0.5 * Math.sqrt(k));
    (s.material as THREE.SpriteMaterial).opacity = (1 - k) * (1 - k);
  }

  update(rdt: number) {
    this.stepFlash(rdt);
    if (this.live <= 0) return;
    this.live -= rdt;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (this.age[i] >= this.lifeOf[i]) {
        this.col[o] = this.col[o + 1] = this.col[o + 2] = 0;
        continue;
      }
      const dt = rdt * this.slow[i];
      this.age[i] += dt;
      const k = Math.max(0, 1 - this.age[i] / this.lifeOf[i]);
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      this.vel[o + 1] -= 6 * dt;
      this.col[o] = this.base[o] * k;
      this.col[o + 1] = this.base[o + 1] * k;
      this.col[o + 2] = this.base[o + 2] * k;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    if (this.live <= 0) this.pts.visible = false;
  }

  /** Is the flash up right now (tests)? */
  get flashing() {
    return !!this.flashSpr?.visible;
  }

  dispose() {
    this.pts.removeFromParent();
    this.geo.dispose();
    this.flashSpr?.removeFromParent();
  }
}
