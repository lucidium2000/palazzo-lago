import * as THREE from 'three';
import { Buzz, meterGlasses, paceFor, stageLabel, viewFx, type BuzzEvent, type DrunkFxMode, type ViewFx } from './buzz';
import { CREW_DRUNK, type DrunkMoment } from './drunklines';
import { TIPSY_LINES } from './speech';
import type { Person } from './people';
import type { Sound } from './audio';
import { luckFor, luckPct, luckToWire } from '../rules/luck';
import { luckHub } from './luckhub';

/**
 * How the drinks show (buzz.ts has the numbers): your view, your legs, your
 * hands, what people say, the HUD meter, being sick and the breather after,
 * the save, and what your friends see.
 *
 * Comfort in VR comes first: a headset never gets camera motion, roll, lag or
 * a full-screen blur. There it's a head-locked soft vignette with a warm haze
 * (two cheap meshes, the middle one only once it's hazy), dimmer while you're
 * sick. Screens get the real thing (post.ts: blur, double vision, smeared
 * colour, the room swaying, lazy turning); phones without post-processing get
 * the overlay and a light CSS blur. The comfort setting turns the visuals to
 * mild or off; the luck, the slower legs, the wobble and the breather stay.
 *
 * Every drink in you: +10% luck at every game (rules/luck.ts; luckHub tells the
 * games), shown beside the glasses ("Luck +30%") and toasted as it goes up;
 * but wobbly, stumbling legs (buzz.ts paceFor) and weaker punches (buzz.ts fistsFor).
 */

/**
 * The overlay's distance in front of your eyes (m), where its edge softening
 * starts and is full, and how far out it's drawn (degrees off centre). A
 * headset's view is wider: there the ring starts further out, so it covers
 * (and costs) less of the view.
 */
const OVERLAY_D = 0.25;
const EDGE_FROM = 28;
const EDGE_FULL = 68;
const OVERLAY_TO = 78;
const XR_EDGE_FROM = 38;
const XR_EDGE_FULL = 72;
const OVERLAY_LAYER = 3;
const SAVE_KEY = 'palazzo-lago.buzz.v1';

export interface DrunkDeps {
  buzz: Buzz;
  camera: THREE.Camera;
  player: {
    inXR: boolean;
    speed: number;
    seated: unknown;
    stool: unknown;
    lying: unknown;
    comfort: { drunkFx: DrunkFxMode };
    pace: { walk: number; run: number; stumble?: number };
    swayRoll: number;
    swayPitch: number;
    lookLag: number;
    feet(): THREE.Vector3;
  };
  hands: { wobble: number };
  hud: { toast(text: string, kind?: 'info' | 'win' | 'warn'): void };
  sound: Pick<Sound, 'playLocal' | 'play'>;
  /** The flat-screen post pass (null in VR, or none on this device). */
  post?: { canDrunk: boolean; active: boolean; setDrunk(o: { blur: number; ghost: number; smear: number; glow: number; dim: number; haze: number; edge: number; t: number }): void } | null;
  /** Your crew says one of his own lines (crew.ts sayOwn). */
  crewSay?(lines: (id: string) => string[]): boolean;
  /** A regular near you remarks (dialogue.ts remark); the crowd to find one in. */
  remark?(p: Person, moment: 'buzz' | 'drunk'): number;
  people?(): Person[];
  /** The page's canvas (phones without post-processing: a light CSS blur). */
  canvas?: HTMLCanvasElement | null;
  /** Saved per device (null: not saved, e.g. in tests). */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export class Drunk {
  /** What the view is doing this frame (buzz.ts viewFx). */
  fx: ViewFx = viewFx(0, 'ok', { xr: false, mode: 'full', t: 0 });
  private t = 0;
  private overlay: THREE.Group;
  private ring: THREE.Mesh;
  private disc: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private meter: HTMLElement | null = null;
  private meterSig = '';
  private saveIn = 5;
  private guestIn = 25;
  /** The luck last toasted, in whole tens of percent (a toast each time it goes up a step). */
  private luckStep = 0;
  /** Your body hunched over (0..1): being sick (self body, your avatar for friends). */
  hunch = 0;
  /** Smoothed sway for your avatar (0..1). */
  private sway = 0;
  private cssBlur = '';
  /** Stage changes and the like, for whoever's listening (tests; main.ts). */
  onEvent: ((e: BuzzEvent) => void) | null = null;

  constructor(private d: DrunkDeps) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        haze: { value: 0 },
        edge: { value: 0 },
        dim: { value: 0 },
        inner: { value: Math.tan(THREE.MathUtils.degToRad(EDGE_FROM)) },
        outer: { value: Math.tan(THREE.MathUtils.degToRad(EDGE_FULL)) },
        warm: { value: new THREE.Color(1.0, 0.78, 0.52) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vT;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vT = mv.xy / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float haze;
        uniform float edge;
        uniform float dim;
        uniform float inner;
        uniform float outer;
        uniform vec3 warm;
        varying vec2 vT;
        void main() {
          // vT: tangent of the angle off centre (so the rings are the same whatever the field of view).
          float r = length(vT);
          float e = smoothstep(inner, outer, r);
          // A warm haze (more at the edges), darkening and softening further out, and dimmer while sick.
          float aw = clamp((haze + edge * e * 0.45) * (1.0 - 0.8 * dim), 0.0, 0.6);
          float ad = clamp(edge * e * e * 0.5 + dim * (0.55 + 0.45 * e), 0.0, 0.9);
          // A faint colour fringe at the edges: warmer on the left, cooler on the right.
          float side = clamp(vT.x / outer, -1.0, 1.0) * e;
          vec3 tint = warm + vec3(0.05 * -side, 0.0, 0.1 * side);
          gl_FragColor = vec4(tint * aw * (1.0 - ad), aw + ad - aw * ad);
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      premultipliedAlpha: true,
      toneMapped: false,
      fog: false,
    });
    const inR = Math.tan(THREE.MathUtils.degToRad(EDGE_FROM)) * OVERLAY_D;
    const outR = Math.tan(THREE.MathUtils.degToRad(OVERLAY_TO)) * OVERLAY_D;
    // The ring covers the edges only (the middle of the view stays untouched); the disc fills the middle once it's hazy.
    this.ring = new THREE.Mesh(new THREE.RingGeometry(inR, outR, 48, 4), this.mat);
    // (The same number of segments as the ring's inner edge: no seam where they meet.)
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(inR, 48), this.mat);
    this.overlay = new THREE.Group();
    this.overlay.name = 'drunk-overlay';
    for (const m of [this.ring, this.disc]) {
      m.renderOrder = 1997;
      m.frustumCulled = false;
      m.raycast = () => {};
      m.layers.set(OVERLAY_LAYER);
      m.userData.overlay = true;
      m.userData.noLand = true;
      this.overlay.add(m);
    }
    this.overlay.position.z = -OVERLAY_D;
    this.overlay.visible = false;
    d.camera.add(this.overlay);
    this.restore();
    if (typeof addEventListener === 'function') addEventListener('pagehide', () => this.save());
    // The games ask here for your luck (rules/luck.ts).
    luckHub.level = () => this.d.buzz.level;
    this.luckStep = Math.floor(luckPct(this.luck) / 10);
  }

  /** Your luck right now: +10% a drink in you, at most +50% (rules/luck.ts). */
  get luck(): number {
    return luckFor(this.d.buzz.level);
  }

  get buzz() {
    return this.d.buzz;
  }

  /** The frame: the buzz's clock, then what it does to you. */
  update(dt: number) {
    this.t += dt;
    const b = this.d.buzz;
    const p = this.d.player;
    const sitting = !!(p.seated || p.stool || p.lying);
    for (const e of b.update(dt, { sitting })) this.event(e);
    // Legs: up to 10% slower and stumbling the drunker you are (sober: as ever, no limit); sick or on a breather, fully drunk.
    const pace = paceFor(b.level, b.phase);
    p.pace.walk = pace.walk;
    p.pace.run = pace.run;
    p.pace.stumble = pace.stumble ?? 0;
    // Luck: a toast each time it goes up another 10%.
    const step = Math.floor(luckPct(this.luck) / 10);
    if (step > this.luckStep) this.d.hud.toast(`Luck +${luckPct(this.luck)}% · but wobbly legs and weaker punches`, 'win');
    this.luckStep = step;
    // The view and your hands.
    const breather = b.phase === 'breather' ? b.phaseLeft / Math.max(1, b.breatherLen) : b.phase === 'sick' ? 1 : 0;
    this.fx = viewFx(b.level, b.phase, { xr: p.inXR, mode: p.comfort.drunkFx, t: this.t, breather });
    this.apply(this.fx);
    // Your body: hunched over while you're sick (and a moment after); a sway a few drinks in.
    const wantHunch = b.phase === 'sick' ? 1 : b.phase === 'breather' && b.breatherLen - b.phaseLeft < 2 ? 0.5 : 0;
    this.hunch += (wantHunch - this.hunch) * Math.min(1, dt * 3);
    this.sway = THREE.MathUtils.clamp((b.level - 1.5) / 3.5, 0, 1);
    // Regulars notice now and then while you're properly drunk.
    if (b.stage >= 2 && b.phase === 'ok') {
      this.guestIn -= dt;
      if (this.guestIn <= 0) {
        this.guestIn = 50 + Math.random() * 40;
        this.guestRemark(b.stage >= 3 ? 'drunk' : 'buzz');
      }
    }
    this.saveIn -= dt;
    if (this.saveIn <= 0) {
      this.saveIn = 5;
      this.save();
    }
    this.updateMeter();
  }

  private event(e: BuzzEvent) {
    this.onEvent?.(e);
    const b = this.d.buzz;
    if (e.k === 'stage') {
      if (e.stage > e.was) {
        if (e.stage === 2) {
          this.crew('buzz', TIPSY_LINES[2]);
          this.d.hud.toast('A good buzz · luckier, a little slower', 'win');
        } else if (e.stage === 3) {
          this.crew('drunk', TIPSY_LINES[1]);
          this.d.hud.toast("You're drunk · lucky, but slow and sloppy (water helps)", 'warn');
          this.guestIn = Math.min(this.guestIn, 8);
        }
      }
    } else if (e.k === 'sick') {
      this.d.hud.toast("You don't feel so good…", 'warn');
      this.d.sound.playLocal('retch', 0.55);
      // A splash, down by your feet (by a planter, you'd like to think).
      setTimeout(() => {
        if (b.phase === 'sick') this.d.sound.play('splash', this.d.player.feet(), { volume: 0.3, rate: 0.8 });
      }, 1400);
      setTimeout(() => {
        if (b.phase === 'sick') this.d.sound.playLocal('retch', 0.35, 1.08);
      }, 3200);
      this.crew('sick');
    } else if (e.k === 'breather') {
      this.d.hud.toast('You need a breather. Grab some water.', 'warn');
      setTimeout(() => this.crew('breather', TIPSY_LINES[3]), 1500);
    } else if (e.k === 'recovered') {
      this.d.hud.toast('Feeling a bit better', 'info');
    }
    this.save();
  }

  /** Your crew says something about it (his own line, or the older recorded one). */
  private crew(m: DrunkMoment, older?: string) {
    this.d.crewSay?.((id) => [...(CREW_DRUNK[id]?.[m] ?? []), ...(older ? [older] : [])]);
  }

  /** The nearest regular within a few metres says something about the state of you. */
  private guestRemark(m: 'buzz' | 'drunk') {
    if (!this.d.remark || !this.d.people) return;
    const f = this.d.player.feet();
    const near = this.d.people()
      .filter((p) => !p.culled && p.role !== 'buddy' && p.pos.distanceTo(f) < 3.5)
      .sort((a, b) => a.pos.distanceTo(f) - b.pos.distanceTo(f));
    for (const p of near.slice(0, 3)) if (this.d.remark(p, m) > 0) return;
  }

  /** Puts the view effects on: the overlay (VR, and screens without post), the post pass, the sway, the hands. */
  private apply(fx: ViewFx) {
    const p = this.d.player;
    const post = this.d.post;
    const usePost = !p.inXR && !!post?.canDrunk && post.active;
    // VR and phones: the overlay. Screens with post-processing: the post pass does it all.
    const hazeO = usePost ? 0 : fx.haze;
    const edgeO = usePost ? 0 : fx.edge;
    const dimO = usePost ? 0 : fx.dim;
    this.fitOverlay(p.inXR);
    const u = this.mat.uniforms;
    u.haze.value = hazeO;
    u.edge.value = edgeO;
    u.dim.value = dimO;
    this.ring.visible = edgeO > 0.004 || hazeO > 0.004 || dimO > 0.004;
    // The middle only once it's properly hazy (in VR a full-view blend costs fill rate: not for a slight haze).
    this.disc.visible = hazeO > (p.inXR ? 0.06 : 0.01) || dimO > 0.004;
    this.overlay.visible = this.ring.visible || this.disc.visible;
    // (Its layer: your view draws it, photos and mirrors don't.)
    if (this.overlay.visible) this.d.camera.layers.enable(OVERLAY_LAYER);
    post?.setDrunk({ blur: usePost ? fx.blur : 0, ghost: usePost ? fx.ghost : 0, smear: usePost ? fx.smear : 0, glow: p.inXR ? 0 : fx.glow, dim: usePost ? fx.dim : 0, haze: usePost ? fx.haze : 0, edge: usePost ? fx.edge : 0, t: this.t });
    // Phones without post: a light CSS blur once you're properly drunk.
    const c = this.d.canvas;
    if (c) {
      const blur = !usePost && !p.inXR && fx.blur > 1 ? `blur(${(fx.blur * 0.35).toFixed(2)}px)` : '';
      if (blur !== this.cssBlur) {
        this.cssBlur = blur;
        c.style.filter = blur;
      }
    }
    // Screens only (viewFx gives 0 in VR): the room sways, turning lags.
    p.swayRoll = p.inXR ? 0 : fx.swayRoll;
    p.swayPitch = p.inXR ? 0 : fx.swayPitch;
    p.lookLag = p.inXR ? 0 : fx.lookLag;
    this.d.hands.wobble = fx.wobble;
  }

  /** The meter (screens): five little glasses filling in by the chips, and a word for the stage. */
  private updateMeter() {
    if (typeof document === 'undefined') return;
    const b = this.d.buzz;
    const glasses = meterGlasses(b.level);
    const pct = luckPct(this.luck);
    const sig = glasses.map((g) => Math.round(g * 4)).join('') + b.phase + b.stage + pct;
    if (sig === this.meterSig) return;
    this.meterSig = sig;
    if (!this.meter) {
      const host = document.querySelector('#hud .bar.top .brand') ?? document.getElementById('hud');
      if (!host) return;
      this.meter = document.createElement('span');
      this.meter.className = 'buzz-meter';
      host.appendChild(this.meter);
    }
    const show = b.level > 0.15 || b.phase !== 'ok';
    this.meter.hidden = !show;
    if (!show) return;
    const label = stageLabel(b.stage, b.phase);
    this.meter.title = `${label} · about ${b.level.toFixed(1)} drinks in you · luck +${pct}% at every game, but wobbly legs and weaker punches`;
    this.meter.setAttribute('aria-label', this.meter.title);
    this.meter.className = `buzz-meter s${b.stage}${b.phase !== 'ok' ? ' sick' : ''}`;
    this.meter.innerHTML = glasses.map((g) => `<i style="--f:${Math.round(g * 100)}%"></i>`).join('') + `<em>${label}</em>` + (pct > 0 ? `<b class="luck">Luck +${pct}%</b>` : '');
  }

  /** The level for the watch (VR) and the meter: standard drinks in you, and whether you're sick. */
  get level() {
    return this.d.buzz.level;
  }

  /**
   * What your friends see (net/drinksync.ts): how much you sway (0-9), 0 fine /
   * 1 being sick / 2 on a breather, and your luck (+%, 0-50: the machine running
   * the tables deals your cards with it; it never trusts more than +50).
   */
  wire(): { bz: number; sk: number; lk: number } {
    const b = this.d.buzz;
    return { bz: Math.round(this.sway * 9), sk: b.phase === 'sick' ? 1 : b.phase === 'breather' ? 2 : 0, lk: luckToWire(this.luck) };
  }

  /** Your own body in VR: bent forward a little while you're sick (the chest, never your view). */
  selfLean(facing: THREE.Vector3): { dir: THREE.Vector3; angle: number } | null {
    if (this.hunch < 0.02) return null;
    return { dir: facing.clone().setY(0).normalize(), angle: 0.4 * this.hunch };
  }

  save() {
    try {
      // Nothing carries over to the next load (the buzz and its luck restart with the game).
      this.d.storage?.setItem(SAVE_KEY, '');
    } catch {
      /* private mode */
    }
  }

  private restore() {
    try {
      // Every load starts sober, with no drink luck: last game's buzz is wiped, never read back.
      this.d.storage?.setItem(SAVE_KEY, '');
    } catch {
      /* private mode */
    }
  }

  private overlayXR: boolean | null = null;
  /** Fits the overlay to a headset's wider view (or a screen's). */
  fitOverlay(xr: boolean) {
    if (this.overlayXR === xr) return;
    this.overlayXR = xr;
    const tan = (d: number) => Math.tan(THREE.MathUtils.degToRad(d));
    this.overlay.scale.setScalar(xr ? tan(XR_EDGE_FROM) / tan(EDGE_FROM) : 1);
    this.mat.uniforms.inner.value = tan(xr ? XR_EDGE_FROM : EDGE_FROM);
    this.mat.uniforms.outer.value = tan(xr ? XR_EDGE_FULL : EDGE_FULL);
  }

  /** The overlay (for the frame-cost check and tests). */
  get overlayObject() {
    return this.overlay;
  }
}
