import * as THREE from 'three';

/**
 * The pool, shared: a friend jumping in (off the side, off the stage, a
 * cannonball off the diving edge) makes the same splash, droplets and rings and
 * the same sound on your machine as on theirs (`spl`: where and how hard), and
 * a friend swimming leaves rings behind them as they go (from their state:
 * swimming and moving, so no traffic of its own).
 */

/** A splash further than this (m) isn't seen or heard. */
const SEE = 45;
/** A swimming friend's rings: one every this often (s) while they move. */
const RING_EVERY = 0.65;

export interface PoolSyncSession {
  emit(k: string, data?: unknown): void;
  on(kind: string, fn: (friend: { id: string; person: { pos: THREE.Vector3 } | null }, d: Record<string, unknown>) => void): void;
  friendList(): readonly { id: string; person: { pos: THREE.Vector3; moving?: number } | null; state: { sw?: number } }[];
}

export interface PoolSyncDeps {
  session: PoolSyncSession;
  /** Splash here: the droplets and rings, and the sound (strength 0..1). */
  splash(at: THREE.Vector3, k: number): void;
  /** A ring on the water. */
  ripple(at: THREE.Vector3, size: number): void;
  /** Where you are (feet). */
  feet(): THREE.Vector3;
  /** The water's surface at a point (null: no water there). */
  waterAt?(x: number, z: number): number | null;
}

export class PoolSync {
  /** Friends' splashes shown here (tests, the curious). */
  readonly seen: { from: string; at: number[]; k: number }[] = [];
  private rings = new Map<string, { t: number; at: THREE.Vector3 }>();

  constructor(private d: PoolSyncDeps) {
    d.session.on('spl', (f, m) => {
      const p = m.p as number[] | undefined;
      const k = Math.min(1, Math.max(0, Number(m.k) || 0));
      if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return;
      const at = new THREE.Vector3(p[0], p[1], p[2]);
      if (at.distanceTo(d.feet()) > SEE) return;
      this.seen.push({ from: f.id, at: p, k });
      if (this.seen.length > 16) this.seen.shift();
      d.splash(at, k);
    });
  }

  /** You hit the water (player.onSplash): your friends see it too. */
  mine(at: THREE.Vector3, k: number) {
    const r = (x: number) => Math.round(x * 100) / 100;
    this.d.session.emit('spl', { p: [r(at.x), r(at.y), r(at.z)], k: Math.round(k * 100) / 100 });
  }

  /** Each frame: rings behind friends swimming along. */
  update(dt: number) {
    const feet = this.d.feet();
    const live = new Set<string>();
    for (const f of this.d.session.friendList()) {
      const p = f.person;
      if (!p || !f.state.sw || p.pos.distanceTo(feet) > SEE) continue;
      live.add(f.id);
      let r = this.rings.get(f.id);
      if (!r) this.rings.set(f.id, (r = { t: 0, at: p.pos.clone() }));
      r.t -= dt;
      const moved = Math.hypot(p.pos.x - r.at.x, p.pos.z - r.at.z);
      if (r.t <= 0 && moved > 0.25) {
        r.t = RING_EVERY;
        r.at.copy(p.pos);
        const y = this.d.waterAt?.(p.pos.x, p.pos.z);
        if (y !== null) this.d.ripple(new THREE.Vector3(p.pos.x, y ?? p.pos.y + 1.2, p.pos.z), 0.45);
      }
    }
    for (const id of [...this.rings.keys()]) if (!live.has(id)) this.rings.delete(id);
  }
}
