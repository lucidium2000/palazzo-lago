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
 *  - confetti bursting up low in front of you (a screen), never in your face,
 *    with a gold ring; in VR a small sparkle puff from the watch instead;
 *  - VR: the watch celebrates like a smartwatch notification: the left
 *    controller buzzes twice (WATCH_BUZZ; nothing with hand tracking: no
 *    haptics), a little two-note chime from your wrist, and for a few seconds
 *    the face bursts gold (watch.ts celebrate: rings, sparkles, the keepsake's
 *    star, its name and "+$X" sliding in) while the watch glows and its goals
 *    card ticks;
 *  - the boys cheering (only a recorded line: mouths never move without one).
 *
 * Once per goal (or secret): the same `id` again does nothing.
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
  /** Which goal or secret (lastnight/story.ts KeepId): celebrated once. */
  id?: string;
  secret?: boolean;
  /** What's next, revealed after the moment (null: nothing). */
  next?: { label: string; title: string; why?: string; where?: string } | null;
}

/**
 * A smartwatch notification on the left controller: two short pulses
 * (strength 0..1, ms, starting at ms): 60 ms at 0.6, a 90 ms gap, 120 ms at 0.9.
 */
export const WATCH_BUZZ: readonly [number, number, number][] = [
  [0.6, 60, 0],
  [0.9, 120, 150],
];

/** The chime from your wrist (VR): two quick high notes (sample, volume, rate, delay ms). */
export const WRIST_CHIME: readonly [string, number, number, number][] = [
  ['ding', 0.5, 1.5, 0],
  ['ding', 0.55, 2, 150],
];

/** How big each kind is: sounds (name, volume, delay ms), confetti (a screen) and the watch's puff (VR), haptic pulses (left), how long the card stays. */
export interface FxPlan {
  sounds: [string, number, number][];
  confetti: number;
  /** VR: sparkles puffing from the watch. */
  puff: number;
  haptics: readonly [number, number, number][];
  /** Seconds the "complete" card shows before the next one is revealed. */
  hold: number;
}

export function fxPlan(kind: FxKind): FxPlan {
  switch (kind) {
    case 'mission':
      return { sounds: [['winSmall', 0.6, 0], ['fanfare', 0.32, 220]], confetti: 70, puff: 28, haptics: WATCH_BUZZ, hold: 2.6 };
    case 'keepsake':
      return { sounds: [['winSmall', 0.55, 0], ['fanfare', 0.45, 180], ['bonus', 0.35, 900]], confetti: 120, puff: 36, haptics: WATCH_BUZZ, hold: 3 };
    case 'milestone':
      return { sounds: [['jackpot', 0.6, 0], ['fanfare', 0.5, 250], ['crowdCheer', 0.5, 600]], confetti: 220, puff: 60, haptics: WATCH_BUZZ, hold: 3.6 };
  }
}

export interface MissionFxDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  presenting(): boolean;
  /** Your watch (VR: where it's worn, else the left wrist), null on a screen or without hands. */
  wrist(): THREE.Vector3 | null;
  play(name: string, volume: number): void;
  /** A sound from a point in the world (the chime from your wrist). */
  playAt?(name: string, at: THREE.Vector3, volume: number, rate: number): void;
  haptic(side: 'left' | 'right', strength: number, ms: number): void;
  /** A line in the VR info strip (win-coloured or plain). */
  vrLine(text: string, win: boolean): void;
  /** The boys cheer (bodies), and the nearest says a recorded line if `line`. */
  cheer(line: boolean): void;
  /** The watch celebrates it (watch.ts celebrate: the face bursts gold, it glows, the goals card ticks). */
  tickWatch(c: Celebration): void;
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
  /** Goals and secrets celebrated already (each once). */
  private seen = new Set<string>();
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
    if (c.id) {
      if (this.seen.has(c.id)) return;
      this.seen.add(c.id);
    }
    this.count++;
    this.last = c;
    const plan = fxPlan(c.kind);
    const vr = this.d.presenting();
    for (const [name, vol, at] of plan.sounds) this.later(at, () => this.d.play(name, vol));
    // The watch's buzz: the left controller only (the watch is on that wrist); a hand has none.
    for (const [s, ms, at] of plan.haptics) this.later(at, () => this.d.haptic('left', s, ms));
    const wrist = vr ? this.d.wrist() : null;
    if (wrist && this.d.playAt) for (const [name, vol, rate, at] of WRIST_CHIME) this.later(at, () => this.d.playAt!(name, wrist, vol, rate));
    this.d.tickWatch(c);
    // Keepsakes have their own staff and crew lines (lastnight/index.ts): the boys only cheer.
    this.d.cheer(c.kind === 'mission');
    this.burst(vr && wrist ? plan.puff : plan.confetti, wrist);
    const reward = c.reward > 0 ? ` · +${money(c.reward)}` : '';
    if (vr) this.d.vrLine(`${c.tag} · ${c.name}${reward}`, true);
    else this.card?.show(c, plan.hold);
    if (c.next) {
      const n = c.next;
      this.later(plan.hold * 1000 + 200, () => {
        if (this.d.presenting()) this.d.vrLine(`${n.label}: ${n.title}${n.where ? ` · ${n.where}` : ''}`, false);
      });
    }
  }

  /** A sparkle puff from the watch (VR) or confetti low in front of you (a screen): never at your eyes. */
  private burst(n: number, w: THREE.Vector3 | null) {
    const cam = this.d.camera;
    cam.updateWorldMatrix(true, false);
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const at = w ? w.clone().add(new THREE.Vector3(0, 0.02, 0)) : eye.clone().addScaledVector(fwd, 0.9).add(new THREE.Vector3(0, -0.42, 0));
    // From the watch: a small, slow puff (it hangs round your wrist, never up at your face), the ring small.
    this.confetti.burst(at, n, eye, w ? 0.32 : 1);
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
  /** Spent bits, reused (no garbage per burst). */
  private pool: Bit[] = [];
  private tmp = new THREE.Object3D();
  private max = 260;
  private ring: THREE.Mesh;
  private ringT = -1;
  private ringScale = 1;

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

  /** `speed`: 1 a full burst; less, a small puff that stays close (the ring smaller too). */
  burst(at: THREE.Vector3, n: number, eye: THREE.Vector3, speed = 1) {
    const sz = 0.03 * (1 - speed);
    for (let i = 0; i < n; i++) {
      if (this.bits.length >= this.max) this.pool.push(this.bits.shift()!);
      const a = Math.random() * Math.PI * 2;
      const up = (0.9 + Math.random() * 1.1) * speed;
      const out = (0.25 + Math.random() * 0.55) * speed;
      const b = this.pool.pop() ?? { p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0, max: 0 };
      b.p.copy(at).add(this.tmp.position.set((Math.random() - 0.5) * (0.04 + sz), 0, (Math.random() - 0.5) * (0.04 + sz)));
      b.v.set(Math.cos(a) * out, up, Math.sin(a) * out);
      b.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      b.w.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
      b.life = 0;
      b.max = (1.3 + Math.random() * 0.9) * (speed < 1 ? 0.75 : 1);
      this.bits.push(b);
    }
    this.ringScale = speed < 1 ? 0.45 : 1;
    this.ring.position.copy(at);
    this.ring.lookAt(eye);
    this.ring.visible = true;
    this.ringT = 0;
  }

  update(dt: number) {
    if (this.ringT >= 0) {
      this.ringT += dt;
      const k = this.ringT / 0.55;
      this.ring.scale.setScalar((1 + k * 3.2) * this.ringScale);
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
    let live = 0;
    for (const b of this.bits) {
      if ((b.life += dt) < b.max) this.bits[live++] = b;
      else this.pool.push(b);
    }
    this.bits.length = live;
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
