import * as THREE from 'three';

/**
 * STUB of the tower's implosion (the real one is built on the `implode`
 * branch and replaces this file whole). Same shape: the evacuation and the
 * gathering (finale/) only ever use this API. The stub draws nothing; it runs
 * its phases on the clock and calls back, so the ending can be played through
 * end to end before the real implosion lands.
 */

export interface ImplosionDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  quality: { name: string };
  inXR(): boolean;
  sound: { play(name: string, at?: THREE.Object3D | THREE.Vector3, o?: { volume?: number; rate?: number }): unknown };
  haptic?(strength: number, ms: number): void;
}

/** How long each part lasts (s): the charges going off, the tower coming down, the dust rolling out; the whole. */
export const IMPLOSION_TIMES = { charges: 2.5, collapse: 9.5, dust: 18, total: 30 };

type Phase = 'idle' | 'primed' | 'charges' | 'collapse' | 'dust' | 'done';

export class Implosion {
  private t = -1;
  private delay = 0;
  private cbs: { onCharges?(): void; onCollapsed?(): void; onSettled?(): void } = {};
  private _phase: Phase = 'idle';
  readonly center = new THREE.Vector3(300, 0, -50);
  readonly dangerRadius = 70;

  constructor(private d: ImplosionDeps) {}

  get phase(): Phase {
    return this._phase;
  }

  /** 0..1 through the whole sequence (0 before the fire). */
  get progress(): number {
    return this.t < 0 ? 0 : Math.min(1, this.t / IMPLOSION_TIMES.total);
  }

  prime() {
    if (this._phase === 'idle') this._phase = 'primed';
  }

  fire(o: { delay?: number; onCharges?(): void; onCollapsed?(): void; onSettled?(): void } = {}) {
    if (this.t >= 0 || this._phase === 'done') return;
    this.cbs = o;
    this.delay = o.delay ?? 0;
    this.t = 0;
    this._phase = 'primed';
  }

  update(dt: number) {
    if (this.t < 0 || this._phase === 'done') return;
    if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay > 0) return;
      dt = -this.delay;
      this.delay = 0;
    }
    const T = IMPLOSION_TIMES;
    const was = this.t;
    this.t += dt;
    const crossed = (at: number) => was < at && this.t >= at;
    if (crossed(0) || (was === 0 && this._phase === 'primed')) {
      this._phase = 'charges';
      this.d.haptic?.(0.6, 120);
      this.cbs.onCharges?.();
    }
    if (crossed(T.charges)) this._phase = 'collapse';
    if (crossed(T.charges + T.collapse)) {
      this._phase = 'dust';
      this.cbs.onCollapsed?.();
    }
    if (this.t >= T.total) {
      this._phase = 'done';
      this.cbs.onSettled?.();
    }
  }

  dispose() {
    this._phase = 'done';
  }
}
