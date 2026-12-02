import * as THREE from 'three';
import type { Sound } from './audio';
import { money } from './game';
import type { Quality } from './quality';

/**
 * Win celebrations, in tiers: the bigger the win (against the bet, and in
 * dollars), the bigger the moment at the table it was won at.
 *
 *  - small:   a crisp chime and a chip clink, a few chips hop, "+$X" pops up.
 *  - medium:  a brighter jingle, a coin/chip burst over the table, a glow ring
 *             on the felt, the table's light swells, guests around cheer (the
 *             recorded crowd).
 *  - big:     a brass fanfare, a light beam and firework sparks over the table,
 *             gold confetti, a slow chip rain, a big counting "+$X", the area's
 *             light pulses, the crowd and your crew go up, the controllers buzz.
 *  - jackpot: all of that, longer, with a siren beacon (the Pig's jackpots).
 *
 * VR comfort: nothing here moves the camera or covers the view; every effect
 * lives above or on the table and is over within 4 s; particles that come
 * within 0.4 m of your head are dropped. Particle counts follow the quality
 * tier. Everything is pooled: one set of meshes, made once, reused.
 *
 * Sounds are the game's own (audio.ts: synthesized jingles and fanfare, the
 * recorded crowd cheer, applause and jackpot bells); nobody's mouth moves.
 */

export type Tier = 'none' | 'small' | 'medium' | 'big' | 'jackpot';
export const TIER_ORDER: readonly Tier[] = ['none', 'small', 'medium', 'big', 'jackpot'];
export const tierRank = (t: Tier) => TIER_ORDER.indexOf(t);

export type WinGame = 'roulette' | 'craps' | 'blackjack' | 'poker' | 'slots' | 'piggy' | 'bowling' | 'arcade';

/** What happened: the money in and out, and anything special about the win. */
export interface WinFacts {
  game: WinGame;
  /** Settled stakes (0 for a free spin / a bonus total: then `bet` is the base). */
  staked: number;
  /** Paid back, stakes included. */
  returned: number;
  /** The base bet when nothing was staked (free spins, bonus totals, jackpots). */
  bet?: number;
  /** Blackjack: a natural (A + ten) that paid. */
  natural?: boolean;
  /** Craps: the shooter made the point (and you were paid). */
  pointMade?: boolean;
  /** Craps: made the point the hard way (doubles). */
  hardPoint?: boolean;
  /** Roulette: a straight-up number hit. */
  straightUp?: boolean;
  /** Slots: a jackpot (the Pig's Mini…Mega). */
  jackpot?: boolean;
  /** Bowling: what the ball was. */
  roll?: 'spare' | 'strike' | 'double' | 'turkey';
  /** Arcade: your initials on a high-score table. */
  highScore?: boolean;
}

/** Profit as a multiple of the bet, and in dollars, for each tier. */
export const THRESHOLDS = { smallX: 1, mediumX: 5, mediumAbs: 200, bigX: 20, bigAbs: 1000 } as const;

const num = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** How big a moment a win is (pure; tests/celebrate.test.ts). */
export function classifyWin(w: WinFacts): Tier {
  if (w.game === 'bowling') return w.roll === 'turkey' ? 'big' : w.roll === 'strike' || w.roll === 'double' ? 'medium' : w.roll === 'spare' ? 'small' : 'none';
  if (w.game === 'arcade') return w.highScore ? 'medium' : 'none';
  const staked = num(w.staked),
    returned = num(w.returned);
  if (w.jackpot && returned > 0) return 'jackpot';
  const base = staked > 0 ? staked : num(w.bet);
  const profit = staked > 0 ? returned - staked : returned;
  if (!(profit > 0.005)) return 'none';
  // (No base at all: only the dollar thresholds count.)
  const x = base > 0 ? profit / base : 0;
  if (x >= THRESHOLDS.bigX || profit >= THRESHOLDS.bigAbs || w.natural || w.hardPoint || w.straightUp) return 'big';
  if (x >= THRESHOLDS.mediumX || profit >= THRESHOLDS.mediumAbs || w.pointMade) return 'medium';
  if (x >= THRESHOLDS.smallX - 1e-9) return 'small';
  return 'none';
}

/** Win amount shown in the "+$X": the profit (a free spin's or bonus's whole win). */
export function winProfit(w: WinFacts): number {
  const staked = num(w.staked),
    returned = num(w.returned);
  return Math.max(0, staked > 0 ? returned - staked : returned);
}

// ----------------------------------------------------------------------------
// Each game's result, as WinFacts (what main.ts hands over; pure, tested).
// ----------------------------------------------------------------------------

/** Roulette: your bets as the ball went in and the pocket's label ('17', '0', '00'). */
export function rouletteFacts(staked: number, returned: number, bets: ReadonlyMap<string, number> | Iterable<string>, pocketLabel: string): WinFacts {
  const keys = bets instanceof Map ? [...bets.keys()] : [...(bets as Iterable<string>)];
  return { game: 'roulette', staked, returned, straightUp: returned > 0 && keys.includes(`straight:${pocketLabel}`) };
}

/** Craps: a roll's settled bets (what came down and what was paid), point made / the hard way. */
export function crapsFacts(r: {
  dice: [number, number];
  pointMade: boolean;
  results: readonly { stake: number; outcome: 'win' | 'lose' | 'push' | 'move'; returned: number; staysUp?: boolean }[];
}): WinFacts {
  const staked = r.results.filter((x) => x.outcome !== 'move').reduce((s, x) => s + (x.outcome === 'lose' || !x.staysUp ? x.stake : 0), 0);
  const returned = r.results.reduce((s, x) => s + x.returned, 0);
  const paid = r.results.some((x) => x.outcome === 'win');
  const pointMade = r.pointMade && paid;
  // A winning bet that stays up (a pass line on the come-out) isn't in `staked`: it's the base the win is measured by.
  const bet = r.results.filter((x) => x.outcome === 'win').reduce((s, x) => s + x.stake, 0);
  return { game: 'craps', staked, returned, bet, pointMade, hardPoint: pointMade && r.dice[0] === r.dice[1] };
}

export const blackjackFacts = (staked: number, returned: number, natural: boolean): WinFacts => ({ game: 'blackjack', staked, returned, natural });
export const pokerFacts = (put: number, won: number): WinFacts => ({ game: 'poker', staked: put, returned: won });
export const slotFacts = (staked: number, won: number, bet: number): WinFacts => ({ game: 'slots', staked, returned: won, bet });
export const piggyFacts = (staked: number, won: number, bet: number): WinFacts => ({ game: 'piggy', staked, returned: won, bet });
export const piggyJackpotFacts = (amount: number, bet: number): WinFacts => ({ game: 'piggy', staked: 0, returned: amount, bet, jackpot: true });
export const bowlFacts = (kind: string): WinFacts => ({ game: 'bowling', staked: 0, returned: 0, roll: kind === 'spare' || kind === 'strike' || kind === 'double' || kind === 'turkey' ? kind : undefined });
export const arcadeFacts = (): WinFacts => ({ game: 'arcade', staked: 0, returned: 0, highScore: true });

// ----------------------------------------------------------------------------
// The celebration itself.
// ----------------------------------------------------------------------------

type SoundName = Parameters<Sound['play']>[0];

export interface CelebrateRequest {
  tier: Tier;
  game: WinGame;
  /** The table top's centre (or the slot's top): effects rise from here. */
  at: THREE.Vector3;
  /** The "+$X" (0: no label). */
  amount?: number;
  /** A friend's win (their name): quieter, no haptics, nothing sent on. */
  friend?: string;
  /** The game already played its own win jingle (slots): crowd and fanfare only. */
  ownJingle?: boolean;
  /** Where the glow ring goes (default: on the table at `at`, 0.75 m). */
  ring?: { y: number; r: number };
}

export interface CelebrateDeps {
  scene: THREE.Scene;
  quality: Pick<Quality, 'name'>;
  sound?: { play(name: SoundName, at?: THREE.Vector3 | THREE.Object3D, opts?: { volume?: number; rate?: number; ref?: number; rolloff?: number; loud?: boolean }): unknown };
  /** Guests near a point cheer (people.ts Crowd.react). */
  crowdReact?(at: THREE.Vector3, radius: number): void;
  /** Your crew react (crew.ts; their lines are recorded). */
  crewReact?(tier: Tier): void;
  haptic?(side: 'left' | 'right', strength: number, ms: number): void;
  /** Lights that may swell (the point lights over the tables). */
  lights?(): readonly THREE.PointLight[];
  /** Your head (particles keep clear of it; friends' wins only within earshot). */
  head?(): THREE.Vector3;
  /** Send your celebration to your friends (net/session.ts emit). */
  broadcast?(e: CelebrateWire): void;
}

/** On the wire: { g: game, t: tier, a: amount, p: [x, y, z] }. */
export interface CelebrateWire {
  g: WinGame;
  t: Tier;
  a: number;
  p: [number, number, number];
}

const GAMES: readonly WinGame[] = ['roulette', 'craps', 'blackjack', 'poker', 'slots', 'piggy', 'bowling', 'arcade'];

/** A friend's celebration as it came in, checked (null: ignore it). */
export function readCelebrateWire(d: Record<string, unknown>): CelebrateWire | null {
  const g = d.g as WinGame,
    t = d.t as Tier;
  if (!GAMES.includes(g) || !TIER_ORDER.includes(t) || t === 'none') return null;
  const p = d.p;
  if (!Array.isArray(p) || p.length !== 3 || !p.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 5000)) return null;
  const a = Number(d.a);
  return { g, t, a: Number.isFinite(a) ? Math.max(0, Math.min(1e9, a)) : 0, p: [p[0], p[1], p[2]] as [number, number, number] };
}

/** How much of everything each quality tier gets. */
export const FX_SCALE: Record<Quality['name'], number> = { desktop: 1, quest3: 0.7, quest2: 0.45, mobile: 0.4 };

/** The longest any celebration runs (s). */
export const MAX_FX_SECONDS = 4;

const GOLD = [0xffd45c, 0xffe9a8, 0xf2b02e, 0xfff4d0];
const CHIP = [0xd61a2a, 0x1f5fd6, 0x1a8f3a, 0x111111, 0xf5f1e6, 0x8a2bd6];
const CONFETTI = [0xffd45c, 0xffe9a8, 0xd61a2a, 0xffffff, 0xf2b02e];

/** A fixed-size particle pool drawn as one instanced mesh (dead slots: zero scale). */
class ParticlePool {
  readonly mesh: THREE.InstancedMesh;
  readonly cap: number;
  private p: Float32Array;
  private v: Float32Array;
  private r: Float32Array;
  private w: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private size: Float32Array;
  private alive: Uint8Array;
  private cursor = 0;
  private top = 0;
  live = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private t = new THREE.Vector3();
  private c = new THREE.Color();
  private static zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, private floorBounce: boolean) {
    this.cap = Math.max(1, cap);
    this.mesh = new THREE.InstancedMesh(geo, mat, this.cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.count = 0;
    this.mesh.renderOrder = 3;
    for (let i = 0; i < this.cap; i++) {
      this.mesh.setMatrixAt(i, ParticlePool.zero);
      this.mesh.setColorAt(i, this.c.set(0xffffff));
    }
    const n = this.cap;
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.r = new Float32Array(n * 3);
    this.w = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.size = new Float32Array(n);
    this.alive = new Uint8Array(n);
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, color: number, o: { grav?: number; drag?: number; size?: number } = {}) {
    // A free slot from the cursor on; the pool full, the oldest-placed slot is reused.
    let i = -1;
    for (let k = 0; k < this.cap; k++) {
      const j = (this.cursor + k) % this.cap;
      if (!this.alive[j]) {
        i = j;
        break;
      }
    }
    if (i < 0) i = this.cursor;
    this.cursor = (i + 1) % this.cap;
    if (!this.alive[i]) this.live++;
    this.alive[i] = 1;
    const i3 = i * 3;
    this.p[i3] = x;
    this.p[i3 + 1] = y;
    this.p[i3 + 2] = z;
    this.v[i3] = vx;
    this.v[i3 + 1] = vy;
    this.v[i3 + 2] = vz;
    this.r[i3] = Math.random() * 6.28;
    this.r[i3 + 1] = Math.random() * 6.28;
    this.r[i3 + 2] = Math.random() * 6.28;
    this.w[i3] = (Math.random() - 0.5) * 16;
    this.w[i3 + 1] = (Math.random() - 0.5) * 16;
    this.w[i3 + 2] = (Math.random() - 0.5) * 16;
    this.life[i] = life;
    this.max[i] = life;
    this.grav[i] = o.grav ?? 6;
    this.drag[i] = o.drag ?? 0.6;
    this.size[i] = o.size ?? 1;
    this.mesh.setColorAt(i, this.c.set(color));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (i + 1 > this.top) this.top = i + 1;
  }

  private kill(i: number) {
    this.alive[i] = 0;
    this.live--;
    this.mesh.setMatrixAt(i, ParticlePool.zero);
  }

  update(dt: number, head: THREE.Vector3 | null) {
    if (this.top === 0) return;
    let top = 0;
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i]) continue;
      const i3 = i * 3;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.kill(i);
        continue;
      }
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.v[i3 + 1] -= this.grav[i] * dt;
      this.v[i3] *= k;
      this.v[i3 + 1] *= k;
      this.v[i3 + 2] *= k;
      this.p[i3] += this.v[i3] * dt;
      this.p[i3 + 1] += this.v[i3 + 1] * dt;
      this.p[i3 + 2] += this.v[i3 + 2] * dt;
      if (this.floorBounce && this.p[i3 + 1] < 0.01) {
        this.p[i3 + 1] = 0.01;
        this.v[i3 + 1] = Math.abs(this.v[i3 + 1]) * 0.25;
        this.v[i3] *= 0.5;
        this.v[i3 + 2] *= 0.5;
      }
      // Out of your face: anything that drifts within 0.4 m of your head is gone.
      if (head) {
        const dx = this.p[i3] - head.x,
          dy = this.p[i3 + 1] - head.y,
          dz = this.p[i3 + 2] - head.z;
        if (dx * dx + dy * dy + dz * dz < 0.16) {
          this.kill(i);
          continue;
        }
      }
      this.r[i3] += this.w[i3] * dt;
      this.r[i3 + 1] += this.w[i3 + 1] * dt;
      this.r[i3 + 2] += this.w[i3 + 2] * dt;
      // Shrink away over the last third of a life (no per-instance alpha needed).
      const f = Math.min(1, (this.life[i] / this.max[i]) * 3) * this.size[i];
      this.e.set(this.r[i3], this.r[i3 + 1], this.r[i3 + 2]);
      this.q.setFromEuler(this.e);
      this.m.compose(this.t.set(this.p[i3], this.p[i3 + 1], this.p[i3 + 2]), this.q, this.s.set(f, f, f));
      this.mesh.setMatrixAt(i, this.m);
      top = i + 1;
    }
    this.top = top;
    this.mesh.count = top;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    for (let i = 0; i < this.cap; i++) if (this.alive[i]) this.kill(i);
    this.top = 0;
    this.mesh.count = 0;
  }
}

/** A "+$X" over the table: a canvas sprite, counting up for the big ones. */
interface Label {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement | null;
  tex: THREE.CanvasTexture | null;
  mat: THREE.SpriteMaterial;
  t: number;
  dur: number;
  amount: number;
  count: number;
  shown: number;
  y0: number;
  w: number;
  color: string;
  busy: boolean;
}

/** A light beam / glow ring / siren from the pool. */
interface Glow {
  mesh: THREE.Object3D;
  mats: THREE.MeshBasicMaterial[];
  t: number;
  dur: number;
  peak: number;
  busy: boolean;
  spin?: number;
}

interface Pulse {
  light: THREE.PointLight;
  base: number;
  t: number;
  dur: number;
  amp: number;
}

interface Later {
  at: number;
  fn: () => void;
}

export class Celebrations {
  readonly scale: number;
  private coins: ParticlePool;
  private confetti: ParticlePool;
  private sparks: ParticlePool;
  private labels: Label[] = [];
  private beams: Glow[] = [];
  private rings: Glow[] = [];
  private siren: Glow;
  private pulses: Pulse[] = [];
  private later: Later[] = [];
  private rains: { at: THREE.Vector3; until: number; acc: number; rate: number }[] = [];
  private time = 0;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private root = new THREE.Group();
  /** Celebrations played (by tier), for tests and the debug handle. */
  readonly count: Record<Tier, number> = { none: 0, small: 0, medium: 0, big: 0, jackpot: 0 };
  /** Called with every celebration played (tests, debug). */
  onCelebrate: ((r: CelebrateRequest) => void) | null = null;

  constructor(private d: CelebrateDeps) {
    this.scale = FX_SCALE[d.quality.name] ?? 0.5;
    this.root.name = 'celebrations';
    d.scene.add(this.root);
    const s = this.scale;
    // Coins and chips: little discs, lit flat (no lights needed), double-sided.
    const coinGeo = this.geo(new THREE.CylinderGeometry(0.019, 0.019, 0.004, s >= 0.7 ? 12 : 8));
    const coinMat = this.mat(new THREE.MeshBasicMaterial({ toneMapped: false }));
    this.coins = new ParticlePool(coinGeo, coinMat, Math.round(260 * s), true);
    const paperGeo = this.geo(new THREE.PlaneGeometry(0.03, 0.018));
    const paperMat = this.mat(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }));
    this.confetti = new ParticlePool(paperGeo, paperMat, Math.round(320 * s), true);
    const sparkGeo = this.geo(new THREE.OctahedronGeometry(0.012, 0));
    const sparkMat = this.mat(new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.sparks = new ParticlePool(sparkGeo, sparkMat, Math.round(240 * s), false);
    this.root.add(this.coins.mesh, this.confetti.mesh, this.sparks.mesh);

    // Beams: an open cylinder, bright at the bottom and gone at the top.
    const fade = this.gradient();
    const beamGeo = this.geo(new THREE.CylinderGeometry(0.22, 0.42, 3.2, 20, 1, true).translate(0, 1.6, 0));
    for (let i = 0; i < 2; i++) {
      const m = this.mat(new THREE.MeshBasicMaterial({ color: 0xffd98a, alphaMap: fade, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })) as THREE.MeshBasicMaterial;
      const mesh = new THREE.Mesh(beamGeo, m);
      this.prep(mesh);
      this.beams.push({ mesh, mats: [m], t: 0, dur: 0, peak: 0, busy: false });
    }
    // Glow rings on the felt.
    const ringGeo = this.geo(new THREE.RingGeometry(0.82, 1, 48, 1).rotateX(-Math.PI / 2));
    for (let i = 0; i < 3; i++) {
      const m = this.mat(new THREE.MeshBasicMaterial({ color: 0xffcf6a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })) as THREE.MeshBasicMaterial;
      const mesh = new THREE.Mesh(ringGeo, m);
      this.prep(mesh);
      this.rings.push({ mesh, mats: [m], t: 0, dur: 0, peak: 0, busy: false });
    }
    // The siren: a red dome with two sweeping light fans.
    {
      const g = new THREE.Group();
      const domeMat = this.mat(new THREE.MeshBasicMaterial({ color: 0xff3020, transparent: true, opacity: 0, toneMapped: false })) as THREE.MeshBasicMaterial;
      const dome = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.09, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), domeMat);
      g.add(dome);
      const fanGeo = this.geo(new THREE.ConeGeometry(0.16, 1.1, 12, 1, true).rotateZ(Math.PI / 2).translate(0.55, 0, 0));
      const fanMat = this.mat(new THREE.MeshBasicMaterial({ color: 0xff5a2a, alphaMap: this.gradient(true), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })) as THREE.MeshBasicMaterial;
      const fan = new THREE.Mesh(fanGeo, fanMat);
      fan.position.y = 0.05;
      const fan2 = new THREE.Mesh(fanGeo, fanMat);
      fan2.position.y = 0.05;
      fan2.rotation.y = Math.PI;
      g.add(fan, fan2);
      this.prep(g);
      this.siren = { mesh: g, mats: [domeMat, fanMat], t: 0, dur: 0, peak: 0, busy: false, spin: 0 };
    }
    // Labels (made lazily: there's no canvas in tests).
    for (let i = 0; i < 3; i++) this.labels.push(this.makeLabel());
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }
  private mat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }
  private prep(o: THREE.Object3D) {
    o.visible = false;
    o.traverse((c) => {
      c.raycast = () => {};
      c.frustumCulled = false;
      c.renderOrder = 2;
    });
    this.root.add(o);
  }

  /** A vertical alpha ramp: bright at the bottom of a beam (v = 0), or at the top (a cone's tip, v = 1). */
  private gradient(top = false): THREE.Texture | null {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 64;
    const g = c.getContext('2d');
    if (!g) return null;
    const grad = top ? g.createLinearGradient(0, 0, 0, 64) : g.createLinearGradient(0, 64, 0, 0);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
    const t = new THREE.CanvasTexture(c);
    this.textures.push(t);
    return t;
  }

  private makeLabel(): Label {
    const mat = this.mat(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0, toneMapped: false }));
    let canvas: HTMLCanvasElement | null = null,
      tex: THREE.CanvasTexture | null = null;
    if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 160;
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(tex);
      mat.map = tex;
    }
    const sprite = new THREE.Sprite(mat);
    this.prep(sprite);
    sprite.renderOrder = 4;
    return { sprite, canvas, tex, mat, t: 0, dur: 0, amount: 0, count: 0, shown: -1, y0: 0, w: 0.3, color: '#ffd45c', busy: false };
  }

  private drawLabel(l: Label, v: number, sub?: string) {
    if (!l.canvas || !l.tex) return;
    const g = l.canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, 512, 160);
    const text = `+${money(v)}`;
    g.font = '800 92px system-ui, -apple-system, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 14;
    g.strokeStyle = 'rgba(40,18,0,0.85)';
    g.strokeText(text, 256, sub ? 66 : 80, 490);
    const grad = g.createLinearGradient(0, 20, 0, 130);
    grad.addColorStop(0, '#fff6c8');
    grad.addColorStop(0.5, l.color);
    grad.addColorStop(1, '#c98a16');
    g.fillStyle = grad;
    g.fillText(text, 256, sub ? 66 : 80, 490);
    if (sub) {
      g.font = '700 34px system-ui, -apple-system, Segoe UI, sans-serif';
      g.lineWidth = 8;
      g.strokeText(sub, 256, 134, 490);
      g.fillStyle = '#ffffff';
      g.fillText(sub, 256, 134, 490);
    }
    l.tex.needsUpdate = true;
  }

  private take<T extends { busy: boolean; t: number }>(list: T[]): T {
    const free = list.find((x) => !x.busy);
    if (free) return free;
    // All busy: the one furthest along.
    return list.reduce((a, b) => (b.t > a.t ? b : a));
  }

  /** Live particles and busy effects (tests: nothing leaks). */
  stats() {
    return {
      particles: this.coins.live + this.confetti.live + this.sparks.live,
      caps: { coins: this.coins.cap, confetti: this.confetti.cap, sparks: this.sparks.cap },
      labels: this.labels.filter((l) => l.busy).length,
      glows: [...this.beams, ...this.rings, this.siren].filter((g) => g.busy).length,
      pulses: this.pulses.length,
      pending: this.later.length + this.rains.length,
      objects: this.root.children.length,
      geometries: this.geos.length,
      materials: this.mats.length,
    };
  }

  /** Classify a win and celebrate it (once). Returns the tier. */
  report(facts: WinFacts, at: THREE.Vector3, opts: Omit<CelebrateRequest, 'tier' | 'game' | 'at' | 'amount'> = {}): Tier {
    const tier = classifyWin(facts);
    if (tier !== 'none') this.celebrate({ ...opts, tier, game: facts.game, at, amount: winProfit(facts) });
    return tier;
  }

  /** A friend's celebration, from the wire: only if you're near enough to see it. */
  fromFriend(name: string, d: Record<string, unknown>): boolean {
    const w = readCelebrateWire(d);
    if (!w) return false;
    const at = new THREE.Vector3(...w.p);
    const head = this.d.head?.();
    if (head && head.distanceTo(at) > 14) return false;
    this.celebrate({ tier: w.t, game: w.g, at, amount: w.a, friend: name, ownJingle: w.g === 'slots' || w.g === 'piggy' });
    return true;
  }

  celebrate(r: CelebrateRequest) {
    if (r.tier === 'none') return;
    this.count[r.tier]++;
    this.onCelebrate?.(r);
    const at = r.at.clone();
    const rank = tierRank(r.tier);
    const s = this.scale;
    const friend = !!r.friend;
    const vol = friend ? 0.6 : 1;
    if (!friend) this.d.broadcast?.({ g: r.game, t: r.tier, a: Math.round((r.amount ?? 0) * 100) / 100, p: [at.x, at.y, at.z] });

    // --- Sound ---------------------------------------------------------------
    const play = (name: SoundName, v: number, o: { rate?: number; ref?: number; rolloff?: number; loud?: boolean } = {}) => this.d.sound?.play(name, at, { volume: v * vol, ...o });
    const after = (sec: number, fn: () => void) => this.later.push({ at: this.time + sec, fn });
    if (r.tier === 'small') {
      if (!r.ownJingle) play('winSmall', 0.45);
      play('chips', 0.55);
    } else if (r.tier === 'medium') {
      if (!r.ownJingle) play('winBig', 0.6);
      play('chips', 0.75);
      after(0.25, () => play('crowdCheer', 0.4, { ref: 4, rolloff: 1 }));
    } else {
      const jp = r.tier === 'jackpot';
      // A slot that played its own win music (its bells, the Pig's fanfare) gets the crowd; a jackpot gets the fanfare too.
      if (!r.ownJingle || jp) play('fanfare', 0.95);
      if (!r.ownJingle) after(r.game === 'slots' || r.game === 'piggy' || jp ? 0.15 : 0.55, () => play(r.game === 'slots' || r.game === 'piggy' || jp ? 'jackpot' : 'winBig', 0.75));
      after(0.3, () => play('crowdCheer', jp ? 1.25 : 1, { ref: 6, rolloff: 0.9, loud: true }));
      after(1.6, () => play('applause', jp ? 0.8 : 0.55, { ref: 6, rolloff: 0.9 }));
      for (let k = 0; k < (jp ? 6 : 3); k++) after(0.9 + k * 0.32, () => play('chip', 0.5, { rate: 1.2 + Math.random() * 0.5 }));
      if (jp) after(1.3, () => play('fanfare', 0.8, { rate: 1.25 }));
    }

    // --- People --------------------------------------------------------------
    if (rank >= 2) this.d.crowdReact?.(at, rank >= 3 ? 5 : 3);
    if (!friend && rank >= 3) this.d.crewReact?.(r.tier);

    // --- Haptics -------------------------------------------------------------
    if (!friend && this.d.haptic) {
      const h = this.d.haptic;
      const both = (st: number, ms: number) => {
        h('left', st, ms);
        h('right', st, ms);
      };
      if (r.tier === 'small') both(0.25, 50);
      else if (r.tier === 'medium') {
        both(0.45, 90);
        after(0.18, () => both(0.3, 60));
      } else {
        const n = r.tier === 'jackpot' ? 6 : 3;
        for (let k = 0; k < n; k++) after(k * 0.2, () => both(k === 0 ? 0.9 : 0.55, k === 0 ? 180 : 90));
      }
    }

    // --- Particles -----------------------------------------------------------
    const pop = (pool: ParticlePool, n: number, colors: readonly number[], y: number, speed: [number, number], up: [number, number], life: [number, number], o: { grav?: number; drag?: number; size?: number; spread?: number } = {}) => {
      const cnt = Math.max(1, Math.round(n * s));
      for (let i = 0; i < cnt; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = speed[0] + Math.random() * (speed[1] - speed[0]);
        const rr = (o.spread ?? 0.15) * Math.sqrt(Math.random());
        pool.spawn(at.x + Math.cos(a) * rr, at.y + y, at.z + Math.sin(a) * rr, Math.cos(a) * sp, up[0] + Math.random() * (up[1] - up[0]), Math.sin(a) * sp, life[0] + Math.random() * (life[1] - life[0]), colors[i % colors.length], o);
      }
    };
    const chipColors = r.game === 'slots' || r.game === 'piggy' ? GOLD : [...GOLD, ...CHIP];
    if (r.tier === 'small') {
      pop(this.coins, 12, chipColors, 0.05, [0.2, 0.55], [1.6, 2.4], [0.9, 1.3], { grav: 7, drag: 0.4 });
    } else if (r.tier === 'medium') {
      pop(this.coins, 46, chipColors, 0.1, [0.4, 1.1], [2.4, 3.6], [1.6, 2.2], { grav: 6.5, drag: 0.5 });
      pop(this.sparks, 30, GOLD, 0.15, [0.6, 1.4], [1.2, 2.6], [0.6, 1.0], { grav: 1.5, drag: 1.4 });
    } else {
      const jp = r.tier === 'jackpot';
      pop(this.coins, jp ? 110 : 80, chipColors, 0.1, [0.5, 1.3], [3.2, 4.6], [2.0, 2.8], { grav: 6.5, drag: 0.45 });
      // Fireworks: a few bursts of sparks up over the table.
      const bursts = jp ? 5 : 3;
      for (let b = 0; b < bursts; b++) {
        after(0.25 + b * 0.45, () => {
          const cx = (Math.random() - 0.5) * 0.9,
            cz = (Math.random() - 0.5) * 0.9,
            cy = 1.7 + Math.random() * 0.6;
          const n = Math.max(6, Math.round(46 * s));
          const col = b % 2 ? 0xffe9a8 : jp ? 0xff6a3a : 0xffd45c;
          for (let i = 0; i < n; i++) {
            // Even directions over a sphere.
            const u = Math.random() * 2 - 1,
              th = Math.random() * Math.PI * 2,
              rr = Math.sqrt(1 - u * u),
              sp = 1.2 + Math.random() * 0.5;
            this.sparks.spawn(at.x + cx, at.y + cy, at.z + cz, rr * Math.cos(th) * sp, u * sp + 0.2, rr * Math.sin(th) * sp, 0.9 + Math.random() * 0.5, col, { grav: 1.2, drag: 1.6, size: 1.2 });
          }
          play('chip', 0.25, { rate: 2.2 });
        });
      }
      // Gold confetti from above.
      after(0.2, () => pop(this.confetti, jp ? 200 : 140, CONFETTI, 2.0, [0.4, 1.4], [0.6, 2.2], [2.6, 3.4], { grav: 4, drag: 1.8, spread: 0.5 }));
      // A slow chip rain for a couple of seconds.
      this.rains.push({ at, until: this.time + (jp ? 2.4 : 1.8), acc: 0, rate: (jp ? 70 : 45) * s });
    }

    // --- Light ---------------------------------------------------------------
    if (rank >= 2) {
      const ring = this.take(this.rings);
      ring.busy = true;
      ring.t = 0;
      ring.dur = rank >= 3 ? 3.4 : 1.8;
      ring.peak = rank >= 3 ? 0.85 : 0.6;
      const rad = r.ring?.r ?? 0.75;
      ring.mesh.position.set(at.x, r.ring?.y ?? at.y + 0.012, at.z);
      ring.mesh.scale.setScalar(rad);
      ring.mesh.visible = true;
      this.pulseLight(at, rank >= 3 ? 1.4 : 0.6, rank >= 3 ? 3.4 : 1.6);
    }
    if (rank >= 3) {
      const beam = this.take(this.beams);
      beam.busy = true;
      beam.t = 0;
      beam.dur = r.tier === 'jackpot' ? 3.9 : 3.2;
      beam.peak = r.tier === 'jackpot' ? 0.4 : 0.28;
      beam.mesh.position.set(at.x, at.y + 0.05, at.z);
      beam.mats[0].color.set(r.tier === 'jackpot' ? 0xffb070 : 0xffd98a);
      beam.mesh.visible = true;
    }
    if (r.tier === 'jackpot') {
      const sr = this.siren;
      sr.busy = true;
      sr.t = 0;
      sr.dur = MAX_FX_SECONDS;
      sr.peak = 0.35;
      sr.mesh.position.set(at.x, at.y + 0.12, at.z);
      sr.mesh.visible = true;
    }

    // --- "+$X" -----------------------------------------------------------------
    const amount = r.amount ?? 0;
    if (amount > 0) {
      const l = this.take(this.labels);
      l.busy = true;
      l.t = 0;
      l.amount = amount;
      l.count = rank >= 3 ? 1.6 : 0;
      l.dur = rank >= 3 ? 3.8 : rank === 2 ? 2.4 : 1.6;
      l.w = rank >= 4 ? 0.75 : rank === 3 ? 0.6 : rank === 2 ? 0.4 : 0.28;
      l.color = r.tier === 'jackpot' ? '#ff9a3c' : '#ffd45c';
      l.y0 = at.y + (rank >= 3 ? 0.75 : 0.45);
      l.shown = -1;
      l.sprite.position.set(at.x, l.y0, at.z);
      l.sprite.scale.set(l.w, l.w * (160 / 512), 1);
      l.sprite.visible = true;
      l.sprite.userData.sub = r.friend ?? (r.tier === 'jackpot' ? 'JACKPOT!' : r.tier === 'big' ? 'BIG WIN!' : undefined);
      this.drawLabel(l, l.count > 0 ? 0 : amount, l.sprite.userData.sub);
      l.shown = l.count > 0 ? 0 : amount;
    }
  }

  private pulseLight(at: THREE.Vector3, amp: number, dur: number) {
    const lights = this.d.lights?.() ?? [];
    let best: THREE.PointLight | null = null,
      bd = 9;
    const p = new THREE.Vector3();
    for (const l of lights) {
      const dist = l.getWorldPosition(p).distanceTo(at);
      if (dist < bd) {
        bd = dist;
        best = l;
      }
    }
    if (!best) return;
    const cur = this.pulses.find((x) => x.light === best);
    if (cur) {
      cur.t = 0;
      cur.dur = Math.max(cur.dur, dur);
      cur.amp = Math.max(cur.amp, amp);
      return;
    }
    this.pulses.push({ light: best, base: best.intensity, t: 0, dur, amp });
  }

  update(dt: number) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    if (this.later.length) {
      const due = this.later.filter((l) => l.at <= this.time);
      if (due.length) {
        this.later = this.later.filter((l) => l.at > this.time);
        for (const l of due) l.fn();
      }
    }
    for (const r of this.rains) {
      r.acc += r.rate * dt;
      while (r.acc >= 1) {
        r.acc--;
        const a = Math.random() * Math.PI * 2,
          rr = 0.7 * Math.sqrt(Math.random());
        this.coins.spawn(r.at.x + Math.cos(a) * rr, r.at.y + 2.1, r.at.z + Math.sin(a) * rr, 0, -0.4, 0, 1.4, GOLD[(Math.random() * GOLD.length) | 0], { grav: 1.4, drag: 0.8 });
      }
    }
    this.rains = this.rains.filter((r) => r.until > this.time);
    const head = this.d.head?.() ?? null;
    this.coins.update(dt, head);
    this.confetti.update(dt, head);
    this.sparks.update(dt, head);

    for (const g of [...this.rings, ...this.beams]) {
      if (!g.busy) continue;
      g.t += dt;
      const k = g.t / g.dur;
      if (k >= 1) {
        g.busy = false;
        g.mesh.visible = false;
        g.mats[0].opacity = 0;
        continue;
      }
      // In fast, a soft throb, out slowly.
      const env = Math.min(1, g.t / 0.15) * (1 - k) ** 0.7;
      g.mats[0].opacity = g.peak * env * (0.8 + 0.2 * Math.sin(g.t * 12));
      if (this.rings.includes(g)) g.mesh.scale.setScalar(g.mesh.scale.x * (1 + dt * 0.05));
    }
    {
      const g = this.siren;
      if (g.busy) {
        g.t += dt;
        const k = g.t / g.dur;
        if (k >= 1) {
          g.busy = false;
          g.mesh.visible = false;
          for (const m of g.mats) m.opacity = 0;
        } else {
          const env = Math.min(1, g.t / 0.2) * Math.min(1, (1 - k) * 4);
          g.mesh.rotation.y += dt * 7;
          g.mats[0].opacity = env * (0.7 + 0.3 * Math.sin(g.t * 20));
          g.mats[1].opacity = env * g.peak;
        }
      }
    }
    this.pulses = this.pulses.filter((p) => {
      p.t += dt;
      if (p.t >= p.dur) {
        p.light.intensity = p.base;
        return false;
      }
      const k = p.t / p.dur;
      p.light.intensity = p.base * (1 + p.amp * Math.abs(Math.sin(p.t * Math.PI * 2.2)) * (1 - k));
      return true;
    });
    for (const l of this.labels) {
      if (!l.busy) continue;
      l.t += dt;
      const k = l.t / l.dur;
      if (k >= 1) {
        l.busy = false;
        l.sprite.visible = false;
        l.mat.opacity = 0;
        continue;
      }
      // Pops in (a little overshoot), drifts up, fades at the end.
      const pop = l.t < 0.25 ? 0.6 + 0.55 * Math.sin((l.t / 0.25) * Math.PI * 0.75) : 1;
      l.sprite.scale.set(l.w * pop, l.w * pop * (160 / 512), 1);
      l.sprite.position.y = l.y0 + 0.12 * Math.min(1, l.t / l.dur) + (l.count > 0 ? 0 : 0.1 * k);
      l.mat.opacity = Math.min(1, l.t / 0.12) * Math.min(1, (1 - k) * 4);
      if (l.count > 0) {
        const c = Math.min(1, l.t / l.count);
        const v = c >= 1 ? l.amount : Math.floor(l.amount * (1 - (1 - c) ** 3));
        if (v !== l.shown && (c >= 1 || Math.floor(l.t * 20) !== Math.floor((l.t - dt) * 20))) {
          this.drawLabel(l, v, l.sprite.userData.sub);
          l.shown = v;
          if (c >= 1) this.d.sound?.play('chips', l.sprite.position, { volume: 0.4 });
        }
      }
    }
  }

  /** Stop everything at once (leaving a room, tests). */
  clear() {
    this.later = [];
    this.rains = [];
    this.coins.clear();
    this.confetti.clear();
    this.sparks.clear();
    for (const g of [...this.rings, ...this.beams, this.siren]) {
      g.busy = false;
      g.mesh.visible = false;
    }
    for (const l of this.labels) {
      l.busy = false;
      l.sprite.visible = false;
    }
    for (const p of this.pulses) p.light.intensity = p.base;
    this.pulses = [];
  }

  dispose() {
    this.clear();
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.textures) t.dispose();
    this.coins.mesh.dispose();
    this.confetti.mesh.dispose();
    this.sparks.mesh.dispose();
  }
}
