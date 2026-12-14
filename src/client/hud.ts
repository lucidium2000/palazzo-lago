import * as THREE from 'three';
import { corner, highAnchor, InfoHud } from './hudcorner';
import { captionPriority, classify, readingMs, type InfoPriority } from './vrinfo';
import type { Bankroll } from '../rules/bankroll';
import { money } from './game';
import type { Interaction } from './interaction';
import { CanvasPanel, GOLD, GOLD_LIGHT, roundRect, SERIF } from './panel';
import type { Viewpoint } from './player';
import { replyPrompt } from './replyhud';

export type ToastKind = 'info' | 'win' | 'warn';

/** Optional extras for a caption (all optional: `say(speaker, text)` works as before). */
export interface SayOpts {
  /** Where the speaker is (their mouth, or their position): far-off people don't flood the VR strip, and one out of view gets an arrow. */
  at?: (() => { x: number; y: number; z: number } | null) | { x: number; y: number; z: number } | null;
  /** You're talking with them (always shown). */
  direct?: boolean;
  /** Overrides the VR priority (vrinfo.ts): e.g. the MC's countdown call is critical. */
  priority?: InfoPriority;
}

/** A button in the on-screen game controls (chips, SPIN, bet −/+ …). */
export interface Control {
  id: string;
  label: string;
  sub?: string;
  kind?: 'chip' | 'primary' | 'plain' | 'slider';
  color?: [string, string];
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  /** Sliders: range, step, current value and what to do as it moves. */
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  onInput?: (v: number) => void;
}

export interface Goal {
  id: string;
  label: string;
  done: boolean;
}

export interface NavItem {
  id: string;
  label: string;
  viewpoint?: Viewpoint;
  disabled?: string;
}

/**
 * Browser HUD (HTML overlay) plus its VR twin: a wrist menu on the left hand
 * and toasts that float in front of the player.
 */
export class Hud {
  station: string | null = null;
  private pending = new Map<string, number>();
  private root: HTMLElement;
  private balanceEl: HTMLElement;
  private toastEl: HTMLElement;
  private navEl: HTMLElement;
  /** VR: what people say (captions), lower centre of your view, with the reply strip (hudcorner.ts, vrinfo.ts). */
  readonly info: InfoHud;
  /**
   * VR: what the game tells you (toasts, goals and keepsakes, nudges, banners,
   * first-time tips): up to two lines, above the heads of the people in front
   * of you, never in the middle of your view (hudcorner.ts 'high', vrinfo.ts HIGH).
   */
  readonly notes: InfoHud;
  private lastUpdate = 0;
  readonly wrist: CanvasPanel;
  /** Draws the wrist menu (the VR menu takes this over). */
  wristBuilder: (() => void) | null = null;
  private wristAttached = false;
  /** Where the wrist menu floats when there's no left hand to wear it (scene). */
  private floatScene: THREE.Object3D | null = null;
  /** The wrist menu opens and closes with Y on the left Touch controller. */
  private wristOpen = false;
  private yWas = false;
  private nav: NavItem[] = [];
  onNavigate: ((item: NavItem) => void) | null = null;

  constructor(
    private bankroll: Bankroll,
    scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
    private interaction: Interaction,
  ) {
    this.root = document.getElementById('hud')!;
    this.balanceEl = this.root.querySelector('#balance')!;
    this.toastEl = this.root.querySelector('#toasts')!;
    this.navEl = this.root.querySelector('#nav')!;
    bankroll.onChange(() => this.renderBalance());
    this.renderBalance();

    this.info = new InfoHud(scene);
    this.notes = new InfoHud(scene, 'high');

    this.wrist = new CanvasPanel(0.22, 600, 900);
    this.wrist.mesh.visible = false;
    this.floatScene = scene;
    this.wrist.register(interaction);
    renderer.xr.addEventListener('sessionend', () => {
      this.wristOpen = false;
      this.wrist.mesh.visible = false;
      this.info.clear();
      this.notes.clear();
      corner.reset();
      highAnchor.reset();
    });
  }

  private controlsEl = document.getElementById('controls')!;
  private controlsSig = '';
  private controlsFns = new Map<string, () => void>();
  private subtitleEl = document.getElementById('subtitle')!;
  private subtitleTimer = 0;
  private bannerEl = document.getElementById('banner')!;
  private bannerTimer = 0;
  private goalsEl = document.getElementById('goals')!;
  private goalsSig = '';

  private statusEl: HTMLElement | null = null;
  /**
   * A quiet line in the top-right corner (the countdown to her walk-on while
   * you're out at the pool): on a screen under the top bar; in VR on your
   * watch (persistent status belongs on the body, not in your view: see
   * watchLine). null clears it.
   */
  setStatus(text: string | null) {
    if (!this.statusEl && text) {
      this.statusEl = document.createElement('div');
      this.statusEl.id = 'showclock';
      this.statusEl.setAttribute('aria-live', 'off');
      this.root.appendChild(this.statusEl);
    }
    if (this.statusEl) {
      this.statusEl.textContent = text ?? '';
      this.statusEl.classList.toggle('on', !!text);
    }
    if (text && !this.info.statusLine && this.presenting) this.vrPush(text, 'info', 'ambient');
    this.info.setStatus(text);
  }

  /** The last ambient VR message (for the watch) and until when (ms). */
  private note: { text: string; until: number } | null = null;

  /**
   * The watch's quiet line (VR): the latest ambient message for a few seconds
   * (luck, the DJ, a friend's win), otherwise the status (the countdown).
   */
  watchLine(): string | null {
    if (this.note && performance.now() < this.note.until) return this.note.text;
    return this.info.statusLine ?? this.objectiveWatch;
  }

  private objectiveEl: HTMLElement | null = null;
  /** The night's objective, short, for the watch (arrival.ts): under the status and the latest note. */
  private objectiveWatch: string | null = null;

  /**
   * What to do next tonight (arrival.ts): on a screen a small line under "Tonight" (top left); in VR it's on
   * your watch (`watch`, short) after showing once in the info strip. null: nothing (the night's yours).
   */
  setObjective(label: string | null, watch: string | null = label) {
    this.objectiveWatch = watch;
    if (!this.objectiveEl && label) {
      this.objectiveEl = document.createElement('div');
      this.objectiveEl.id = 'objective';
      this.objectiveEl.setAttribute('aria-live', 'polite');
      this.root.appendChild(this.objectiveEl);
    }
    if (!this.objectiveEl) return;
    this.objectiveEl.innerHTML = label ? `<b>Objective</b><span>${label.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</span>` : '';
    this.objectiveEl.classList.toggle('on', !!label);
  }

  /** VR: a quiet line in the info strip now (the objective, once: arrival.ts). */
  vrInfo(text: string) {
    this.vrPush(text, 'info', 'normal');
  }

  /** VR: one message into the info strip (ambient ones also go to the watch). */
  private vrPush(text: string, kind: 'info' | 'win' | 'warn' | 'caption', priority: InfoPriority, speaker?: string, at?: SayOpts['at']) {
    if (!this.presenting) return;
    if (priority === 'ambient') this.note = { text: speaker ? `${speaker}: ${text}` : text, until: performance.now() + 12000 };
    const fn = typeof at === 'function' ? at : at ? () => at : null;
    // Speech low with the replies; everything the game tells you up high.
    (kind === 'caption' ? this.info : this.notes).push(text, kind, undefined, { priority, speaker, at: fn });
  }

  /** On-screen controls for the game you are at (re-rendered only when they change). */
  setControls(list: Control[] | null) {
    const sig = list ? JSON.stringify(list.map((c) => [c.id, c.label, c.sub, c.active, c.disabled, c.min, c.max])) : '';
    for (const c of list ?? []) {
      this.controlsFns.set(c.id, c.onPress);
      if (c.onInput) this.inputFns.set(c.id, c.onInput);
    }
    if (sig === this.controlsSig) return;
    this.controlsSig = sig;
    // Same controls, new labels: update them in place (keeps a slider being dragged alive).
    const shape = list ? list.map((c) => `${c.id}:${c.kind ?? ''}`).join() : '';
    if (shape && shape === this.controlsShape) {
      list!.forEach((c, i) => {
        const el = this.controlsEl.children[i] as HTMLElement;
        if (c.kind === 'slider') {
          const r = el.querySelector('input') as HTMLInputElement;
          r.min = String(c.min ?? 0);
          r.max = String(c.max ?? 100);
          if (document.activeElement !== r) r.value = String(c.value ?? 0);
          return;
        }
        const b = el as HTMLButtonElement;
        b.className = `ctl ${c.kind ?? 'plain'}${c.active ? ' active' : ''}`;
        b.disabled = !!c.disabled;
        b.innerHTML = `<span>${c.label}</span>${c.sub ? `<small>${c.sub}</small>` : ''}`;
      });
      return;
    }
    this.controlsShape = shape;
    this.controlsEl.innerHTML = '';
    this.controlsEl.classList.toggle('on', !!list);
    for (const c of list ?? []) {
      if (c.kind === 'slider') {
        const wrap = document.createElement('label');
        wrap.className = 'ctl slider';
        const r = document.createElement('input');
        r.dataset.id = c.id;
        r.type = 'range';
        r.min = String(c.min ?? 0);
        r.max = String(c.max ?? 100);
        r.step = String(c.step ?? 1);
        r.value = String(c.value ?? 0);
        r.addEventListener('input', (e) => {
          e.stopPropagation();
          this.inputFns.get(c.id)?.(Number(r.value));
        });
        for (const ev of ['pointerdown', 'click', 'mousedown', 'touchstart'] as const) r.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
        wrap.appendChild(r);
        this.controlsEl.appendChild(wrap);
        continue;
      }
      const b = document.createElement('button');
      b.className = `ctl ${c.kind ?? 'plain'}${c.active ? ' active' : ''}`;
      b.dataset.id = c.id;
      b.disabled = !!c.disabled;
      if (c.kind === 'chip' && c.color) {
        b.style.background = `radial-gradient(circle, ${c.color[0]} 52%, ${c.color[1]} 54%, ${c.color[1]} 62%, ${c.color[0]} 64%)`;
        b.style.color = c.color[1];
      }
      b.innerHTML = `<span>${c.label}</span>${c.sub ? `<small>${c.sub}</small>` : ''}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.controlsFns.get(c.id)?.();
      });
      this.controlsEl.appendChild(b);
    }
  }
  private controlsShape = '';
  private inputFns = new Map<string, (v: number) => void>();

  /**
   * A spoken line from a person, shown as a subtitle (and as a caption in VR,
   * if they're near you or you're talking with them: see SayOpts).
   */
  say(speaker: string, text: string, opts: SayOpts = {}) {
    this.subtitleEl.innerHTML = `<b>${speaker}</b> ${text}`;
    this.subtitleEl.classList.add('on');
    clearTimeout(this.subtitleTimer);
    this.subtitleTimer = window.setTimeout(() => this.subtitleEl.classList.remove('on'), 3800);
    if (!this.presenting) return;
    let pr: InfoPriority | null | undefined = opts.priority;
    if (!pr) {
      const p = typeof opts.at === 'function' ? opts.at() : opts.at;
      pr = captionPriority(speaker, p ? Math.hypot(p.x - corner.head.x, p.z - corner.head.z) : null, opts.direct);
    }
    if (pr) this.vrPush(text, 'caption', pr, speaker, opts.at);
  }

  /** Someone stopped talking mid-line (cut off, or you started talking to them): their caption goes. */
  unsay(speaker: string) {
    if (this.subtitleEl.classList.contains('on') && this.subtitleEl.querySelector('b')?.textContent === speaker) {
      clearTimeout(this.subtitleTimer);
      this.subtitleEl.classList.remove('on');
    }
    this.info.queue.hush(speaker, performance.now());
  }

  /** The big moment: BIG WIN, ON FIRE, goal complete. */
  banner(title: string, sub = '') {
    this.bannerEl.innerHTML = `<span>${title}</span>${sub ? `<small>${sub}</small>` : ''}`;
    this.bannerEl.classList.remove('on');
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('on'), 3000);
    this.vrPush(sub ? `${title} · ${sub}` : title, 'win', 'normal');
  }

  setGoals(goals: Goal[], title = 'Tonight') {
    const sig = title + goals.map((g) => g.id + (g.done ? 1 : 0) + g.label).join();
    if (sig === this.goalsSig) return;
    this.goalsSig = sig;
    const done = goals.filter((g) => g.done).length;
    this.goalsEl.innerHTML =
      `<button class="head">${title} · ${done}/${goals.length}</button><ul>` +
      goals.map((g) => `<li class="${g.done ? 'done' : ''}">${g.label}</li>`).join('') +
      '</ul>';
    (this.goalsEl.querySelector('.head') as HTMLElement).onclick = () => this.goalsEl.classList.toggle('open');
  }

  private crosshair = document.getElementById('crosshair')!;
  private promptEl = document.getElementById('prompt')!;

  /** Desktop crosshair (first-person mode) and the hint under it. */
  setAim(locked: boolean, label: string | null) {
    this.crosshair.classList.toggle('on', locked);
    this.crosshair.classList.toggle('active', locked && !!label);
    const text = label ?? '';
    if (this.promptEl.textContent !== text) this.promptEl.textContent = text;
    this.promptEl.classList.toggle('on', !!label);
    if (!locked) this.promptEl.style.top = '';
  }

  toggleMap(open?: boolean) {
    this.navEl.classList.toggle('open', open);
  }

  setNav(items: NavItem[]) {
    this.nav = items;
    this.navEl.innerHTML = '';
    for (const item of items) {
      const b = document.createElement('button');
      b.textContent = item.label;
      b.dataset.id = item.id;
      if (item.disabled) {
        b.disabled = true;
        b.title = item.disabled;
      }
      b.onclick = () => {
        this.onNavigate?.(item);
        this.toggleMap(false);
      };
      this.navEl.appendChild(b);
    }
    this.buildWrist();
  }

  setStation(id: string | null) {
    this.station = id;
    this.navEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
    this.wrist.redraw();
  }

  /** Hides a win from the balance until the reels show it. */
  setPending(key: string, amount: number) {
    if (amount > 0) this.pending.set(key, amount);
    else this.pending.delete(key);
    this.renderBalance();
  }

  balanceShown() {
    return this.shownBalance();
  }

  get navItems() {
    return this.nav;
  }

  private shownBalance() {
    let p = 0;
    for (const v of this.pending.values()) p += v;
    return this.bankroll.balance - p;
  }

  private renderBalance() {
    this.balanceEl.textContent = money(this.shownBalance());
    if (this.wristBuilder) this.wristBuilder();
    else this.wrist?.redraw();
  }

  /** Every toast (gamepad.ts rumbles on a win). */
  onToast: ((kind: ToastKind) => void) | null = null;

  toast(text: string, kind: ToastKind = 'info') {
    this.onToast?.(kind);
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toastEl.prepend(el);
    while (this.toastEl.children.length > 3) this.toastEl.lastElementChild!.remove();
    // Up as long as it takes to read (vrinfo.ts readingMs: 2.5–6 s).
    const ms = readingMs(text);
    setTimeout(() => el.classList.add('out'), ms);
    setTimeout(() => el.remove(), ms + 600);

    this.vrMessage(text, kind);
  }

  /** VR: a message in the info strip, as important as its text says (vrinfo.ts PRIORITY_RULES). */
  private vrMessage(text: string, kind: ToastKind) {
    this.vrPush(text, kind, classify(text, kind));
  }

  /** Are you in VR right now? */
  get presenting() {
    return this.renderer.xr.isPresenting;
  }


  private buildWrist() {
    if (this.wristBuilder) return this.wristBuilder();
    const w = this.wrist;
    w.buttons.length = 0;
    w.background = (ctx) => {
      roundRect(ctx, 4, 4, w.pxW - 8, w.pxH - 8, 36);
      ctx.fillStyle = 'rgba(14,10,8,0.92)';
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = GOLD_LIGHT;
      ctx.textAlign = 'center';
      ctx.font = `italic 600 40px ${SERIF}`;
      ctx.fillText('No Tomorrow', w.pxW / 2, 58);
      ctx.font = `600 52px ${SERIF}`;
      ctx.fillText(money(this.shownBalance()), w.pxW / 2, 120);
    };
    const items = this.nav.filter((n) => !n.disabled);
    items.forEach((item, i) => {
      w.add({
        id: item.id,
        x: 40,
        y: 160 + i * 92,
        w: w.pxW - 80,
        h: 78,
        label: item.label,
        active: () => this.station === item.id,
        onPress: () => this.onNavigate?.(item),
      });
    });
    w.redraw();
  }

  /** Opens or closes the wrist menu (Y button, or tapping your watch). */
  toggleWrist(open = !this.wristOpen) {
    this.wristOpen = open;
    if (open) this.wristBuilder?.();
  }

  get wristMenuOpen() {
    return this.wristOpen;
  }

  /** Per-frame VR placement for the wrist menu and toasts. */
  update(camera: THREE.Camera) {
    if (!this.renderer.xr.isPresenting) return;
    if (!this.wristAttached) {
      const left = this.interaction.controller('left');
      if (left) {
        left.add(this.wrist.mesh);
        this.wrist.mesh.scale.setScalar(1);
        this.wrist.mesh.position.set(0, 0.1, 0.05);
        this.wrist.mesh.rotation.set(-1.0, 0, 0);
        this.wristAttached = true;
      }
    }
    // Y (left controller, xr-standard button 5) toggles the menu. With hand tracking
    // there are no buttons, so the menu simply stays on the wrist.
    const gp = this.interaction.gamepads().find((g) => g.handedness === 'left')?.gamepad;
    const y = !!gp?.buttons[5]?.pressed;
    // (Not while Y answers a reply, see replyhud.ts.)
    if (y && !this.yWas && !replyPrompt.busy()) {
      this.wristOpen = !this.wristOpen;
      if (this.wristOpen) this.wristBuilder?.();
      (gp as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[] }).hapticActuators?.[0]?.pulse(0.4, 40);
    }
    this.yWas = y;
    // The menu shows when opened (Y, or a tap on your watch).
    if (this.wristAttached) this.wrist.mesh.visible = this.wristOpen;
    else if (this.wristOpen && !this.wrist.mesh.parent) {
      // No left controller or hand (a game controller opened it): it floats in front of you, a little low.
      const p = camera.getWorldPosition(new THREE.Vector3());
      const f = camera.getWorldDirection(new THREE.Vector3()).setY(0);
      if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
      f.normalize();
      this.wrist.mesh.position.copy(p).addScaledVector(f, 0.45).add(new THREE.Vector3(0, -0.12, 0));
      this.wrist.mesh.lookAt(p);
      this.wrist.mesh.scale.setScalar(1.6);
      this.floatScene?.add(this.wrist.mesh);
      this.wrist.mesh.visible = true;
    } else if (!this.wristOpen && this.wrist.mesh.parent && this.wrist.mesh.parent === this.floatScene) {
      this.wrist.mesh.removeFromParent();
      this.wrist.mesh.scale.setScalar(1);
      this.wrist.mesh.visible = false;
    }
    // (Where the menu is: a first-time hint by the watch, see hints.ts.)

    // The heads-up column (lower centre of your view): it follows your gaze lazily, then the info strip takes its place.
    const now = performance.now();
    const dt = this.lastUpdate ? Math.min(0.1, (now - this.lastUpdate) / 1000) : 0;
    this.lastUpdate = now;
    if (this.renderer.xr.isPresenting) {
      corner.setView(this.renderer.xr.getCamera());
      corner.update(dt, camera);
    }
    this.info.update(this.renderer.xr.isPresenting);
    this.notes.update(this.renderer.xr.isPresenting);
  }
}

