import * as THREE from 'three';

/**
 * The mission-complete moment (and a Last Night keepsake's, scaled up): short,
 * bright, never in the way. About two and a half seconds:
 *
 *  - a chime then a fanfare (existing samples: winSmall, fanfare; a keepsake
 *    adds the bonus sting, a milestone the jackpot and a crowd cheer);
 *  - a small gold "MISSION COMPLETE · +$150" in the lower centre (a screen: a
 *    card that pops and fades; VR: the info strip, the same place as every
 *    other message), then the next mission with its line of why;
 *  - confetti bursting up from your watch hand (VR) or low in front of you (a
 *    screen), never in your face, with a gold ring;
 *  - a double haptic pulse, the watch's card ticking, the boys cheering (only
 *    a recorded line: mouths never move without one).
 *
 * The camera is never touched. Non-blocking: nothing waits on it, nothing
 * takes input. Its own module, apart from the games' win celebrations.
 */

export type FxKind = 'mission' | 'keepsake' | 'milestone';

export interface Celebration {
  kind: FxKind;
  /** "MISSION COMPLETE", "KEEPSAKE 5/12", "LAST CALL UNLOCKED". */
  tag: string;
  /** What was done ("Won at craps"), or the keepsake's name. */
  name: string;
  /** Chips paid (0: none shown). */
  reward: number;
  /** What's next, revealed after the moment (null: nothing). */
  next?: { label: string; title: string; why?: string; where?: string } | null;
}

/** How big each kind is: sounds (name, volume, delay ms), confetti, haptic pulses, how long the card stays. */
export interface FxPlan {
  sounds: [string, number, number][];
  confetti: number;
  haptics: [number, number, number][];
  /** Seconds the "complete" card shows before the next one is revealed. */
  hold: number;
}

export function fxPlan(kind: FxKind): FxPlan {
  switch (kind) {
    case 'mission':
      return { sounds: [['winSmall', 0.6, 0], ['fanfare', 0.32, 220]], confetti: 70, haptics: [[0.5, 70, 0], [0.9, 120, 160]], hold: 2.6 };
    case 'keepsake':
      return { sounds: [['winSmall', 0.55, 0], ['fanfare', 0.45, 180], ['bonus', 0.35, 900]], confetti: 120, haptics: [[0.6, 80, 0], [1, 140, 170]], hold: 3 };
    case 'milestone':
      return { sounds: [['jackpot', 0.6, 0], ['fanfare', 0.5, 250], ['crowdCheer', 0.5, 600]], confetti: 220, haptics: [[0.7, 90, 0], [1, 160, 180], [1, 220, 520]], hold: 3.6 };
  }
}

export interface MissionFxDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  presenting(): boolean;
  /** Your watch hand's wrist (VR), null on a screen or without hands. */
  wrist(): THREE.Vector3 | null;
  play(name: string, volume: number): void;
  haptic(side: 'left' | 'right', strength: number, ms: number): void;
  /** A line in the VR info strip (win-coloured or plain). */
  vrLine(text: string, win: boolean): void;
  /** The boys cheer (bodies), and the nearest says a recorded line if `line`. */
  cheer(line: boolean): void;
  /** The watch's card ticks (a glow, a stamp). */
  tickWatch(): void;
  /** Wait (setTimeout; tests run it straight away). */
  later?(ms: number, fn: () => void): void;
}

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');

export class MissionFx {
  /** Celebrations run (tests, debugging). */
  count = 0;
  /** The last one (tests, screenshots). */
  last: Celebration | null = null;
  private confetti: Confetti;
  private card: FxCard | null = typeof document !== 'undefined' && typeof document.createElement === 'function' && !!document.body?.appendChild ? new FxCard() : null;

  constructor(private d: MissionFxDeps) {
    this.confetti = new Confetti(d.scene);
  }

  private later(ms: number, fn: () => void) {
    if (this.d.later) this.d.later(ms, fn);
    else if (ms <= 0) fn();
    else setTimeout(fn, ms);
  }

  celebrate(c: Celebration) {
    this.count++;
    this.last = c;
    const plan = fxPlan(c.kind);
    for (const [name, vol, at] of plan.sounds) this.later(at, () => this.d.play(name, vol));
    for (const [s, ms, at] of plan.haptics) this.later(at, () => (['left', 'right'] as const).forEach((side) => this.d.haptic(side, s, ms)));
    this.d.tickWatch();
    // Keepsakes have their own staff and crew lines (lastnight/index.ts): the boys only cheer.
    this.d.cheer(c.kind === 'mission');
    this.burst(plan.confetti);
    const reward = c.reward > 0 ? ` · +${money(c.reward)}` : '';
    const vr = this.d.presenting();
    if (vr) this.d.vrLine(`★ ${c.tag} · ${c.name}${reward}`, true);
    else this.card?.show(c, plan.hold);
    if (c.next) {
      const n = c.next;
      this.later(plan.hold * 1000 + 200, () => {
        if (this.d.presenting()) this.d.vrLine(`${n.label}: ${n.title}${n.where ? ` · ${n.where}` : ''}`, false);
      });
    }
  }

  /** Confetti from your wrist (VR) or low in front of you (a screen): never at your eyes. */
  private burst(n: number) {
    const cam = this.d.camera;
    cam.updateWorldMatrix(true, false);
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const w = this.d.presenting() ? this.d.wrist() : null;
    const at = w ? w.clone().add(new THREE.Vector3(0, 0.1, 0)).addScaledVector(fwd, 0.05) : eye.clone().addScaledVector(fwd, 0.9).add(new THREE.Vector3(0, -0.42, 0));
    this.confetti.burst(at, n, eye);
  }

  update(dt: number) {
    this.confetti.update(dt);
  }
}

// ---- confetti (one instanced draw) and a gold ring ----------------------------------------------------

const COLORS = [0xffd76a, 0xffc23d, 0xfff1c2, 0xe8a530, 0xff6b6b, 0xffffff];

interface Bit {
  p: THREE.Vector3;
  v: THREE.Vector3;
  r: THREE.Euler;
  w: THREE.Vector3;
  life: number;
  max: number;
}

class Confetti {
  private mesh: THREE.InstancedMesh;
  private bits: Bit[] = [];
  private tmp = new THREE.Object3D();
  private max = 260;
  private ring: THREE.Mesh;
  private ringT = -1;

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.016, 0.01), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), this.max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.name = 'mission-confetti';
    const c = new THREE.Color();
    for (let i = 0; i < this.max; i++) this.mesh.setColorAt(i, c.setHex(COLORS[i % COLORS.length]));
    scene.add(this.mesh);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.075, 40), new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending }));
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    this.ring.raycast = () => {};
    scene.add(this.ring);
  }

  burst(at: THREE.Vector3, n: number, eye: THREE.Vector3) {
    for (let i = 0; i < n; i++) {
      if (this.bits.length >= this.max) this.bits.shift();
      const a = Math.random() * Math.PI * 2;
      const up = 0.9 + Math.random() * 1.1;
      const out = 0.25 + Math.random() * 0.55;
      const max = 1.3 + Math.random() * 0.9;
      this.bits.push({
        p: at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.04, 0, (Math.random() - 0.5) * 0.04)),
        v: new THREE.Vector3(Math.cos(a) * out, up, Math.sin(a) * out),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        w: new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18),
        life: 0,
        max,
      });
    }
    this.ring.position.copy(at);
    this.ring.lookAt(eye);
    this.ring.visible = true;
    this.ringT = 0;
  }

  update(dt: number) {
    if (this.ringT >= 0) {
      this.ringT += dt;
      const k = this.ringT / 0.55;
      this.ring.scale.setScalar(1 + k * 3.2);
      (this.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 * (1 - k));
      if (k >= 1) {
        this.ringT = -1;
        this.ring.visible = false;
      }
    }
    if (!this.bits.length) {
      this.mesh.count = 0;
      return;
    }
    this.bits = this.bits.filter((b) => (b.life += dt) < b.max);
    this.bits.forEach((b, i) => {
      // Floaty: light gravity and a lot of drag, so it hangs a moment around your hand.
      b.v.y -= 2.2 * dt;
      b.v.multiplyScalar(Math.max(0, 1 - 2.4 * dt));
      b.p.addScaledVector(b.v, dt);
      b.r.x += b.w.x * dt;
      b.r.y += b.w.y * dt;
      b.r.z += b.w.z * dt;
      this.tmp.position.copy(b.p);
      this.tmp.rotation.copy(b.r);
      this.tmp.scale.setScalar(Math.min(1, (b.max - b.life) / 0.4));
      this.tmp.updateMatrix();
      this.mesh.setMatrixAt(i, this.tmp.matrix);
    });
    this.mesh.count = this.bits.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---- the card on a screen (lower centre) ------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

class FxCard {
  private el: HTMLDivElement;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    injectStyle();
    this.el = document.createElement('div');
    this.el.id = 'mission-fx';
    this.el.setAttribute('aria-live', 'polite');
    document.body.appendChild(this.el);
  }

  show(c: Celebration, hold: number) {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    const reward = c.reward > 0 ? `<em>+${money(c.reward)}</em>` : '';
    this.set(`<b class="tag">${esc(c.tag)}</b><span class="name">${esc(c.name)}</span>${reward}`, `on ${c.kind}`);
    const n = c.next;
    this.timers.push(
      setTimeout(() => {
        if (!n) return this.set(this.el.innerHTML, `on ${c.kind} out`);
        this.set(`<b class="tag">${esc(n.label)}</b><span class="name">${esc(n.title)}</span>${n.why ? `<i>${esc(n.why)}</i>` : ''}${n.where ? `<small>${esc(n.where)}</small>` : ''}`, 'on next');
        this.timers.push(setTimeout(() => this.set(this.el.innerHTML, 'on next out'), 5200));
      }, hold * 1000),
    );
  }

  private set(html: string, cls: string) {
    this.el.innerHTML = html;
    this.el.className = '';
    void this.el.offsetWidth;
    this.el.className = cls;
  }
}

function injectStyle() {
  if (document.getElementById('mission-fx-style')) return;
  const st = document.createElement('style');
  st.id = 'mission-fx-style';
  st.textContent = `
#mission-fx { position: fixed; left: 50%; bottom: 27%; transform: translateX(-50%); display: none; flex-direction: column; align-items: center; gap: 2px; max-width: min(440px, calc(100vw - 32px)); padding: 10px 20px 11px; border-radius: 14px; background: rgba(14, 10, 6, 0.9); border: 1.5px solid #e6bc5c; box-shadow: 0 0 28px rgba(255, 200, 90, 0.35); color: #f6ecd2; text-align: center; pointer-events: none; z-index: 40; font-family: system-ui, "Segoe UI", Roboto, Arial, sans-serif; }
#mission-fx.on { display: flex; animation: mfx-pop 0.42s cubic-bezier(0.2, 1.6, 0.4, 1) both; }
#mission-fx.out { animation: mfx-out 0.5s ease-in both; }
#mission-fx .tag { font-size: 11px; letter-spacing: 0.22em; color: #ffd76a; text-transform: uppercase; }
#mission-fx .name { font-size: 17px; font-weight: 700; }
#mission-fx em { font-style: normal; font-size: 26px; font-weight: 800; color: #ffd76a; text-shadow: 0 0 14px rgba(255, 200, 90, 0.7); animation: mfx-chip 0.6s 0.15s cubic-bezier(0.2, 1.8, 0.4, 1) both; }
#mission-fx i { font-size: 13px; opacity: 0.85; }
#mission-fx small { font-size: 11.5px; color: #ffd77a; }
#mission-fx.milestone { border-width: 2.5px; box-shadow: 0 0 44px rgba(255, 200, 90, 0.6); }
#mission-fx.milestone .name { font-size: 20px; }
#mission-fx.next { border-color: rgba(230, 188, 92, 0.6); box-shadow: none; }
@keyframes mfx-pop { from { opacity: 0; transform: translateX(-50%) scale(0.6); } to { opacity: 1; transform: translateX(-50%) scale(1); } }
@keyframes mfx-out { from { opacity: 1; } to { opacity: 0; transform: translateX(-50%) translateY(8px); } }
@keyframes mfx-chip { from { opacity: 0; transform: scale(0.3); } to { opacity: 1; transform: scale(1); } }
`;
  document.head.appendChild(st);
}
