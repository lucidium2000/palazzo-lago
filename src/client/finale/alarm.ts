import * as THREE from 'three';

/**
 * The building's fire alarm for the evacuation: a horn sounding the
 * evacuation pattern (three long blasts, a pause: temporal-three, synthesized,
 * heard all through the building and muffled once you're out the doors),
 * strobe units flashing above every lift bank and the Lobby's doors with
 * green EXIT signs beside them, and the lights flickering onto emergency
 * power (the frame's exposure: main.ts multiplies by `exposure()` around the
 * render, so nothing accumulates).
 *
 * Comfort (`flashes`): 'full' is a short bright flash once a second; 'gentle'
 * a soft half-second swell every two seconds, the flicker a slow dip; 'off'
 * a steady red glow and no flicker. A headset never gets more than 'gentle'.
 */

export type Flashes = 'full' | 'gentle' | 'off';

export interface AlarmDeps {
  scene: THREE.Scene;
  listener: THREE.AudioListener;
  inXR(): boolean;
  flashes(): Flashes;
}

export interface Fixture {
  x: number;
  y: number;
  z: number;
  /** Which way the wall faces (radians about y; 0: +z). */
  yaw: number;
  /** An EXIT sign beside it ('LOBBY ▸' on the lifts, 'EXIT' at the doors). */
  sign?: string;
}

/** The pattern (s): three 0.5 s blasts 0.5 s apart, then 1.5 s quiet. */
export const HORN = { on: 0.5, gap: 0.5, blasts: 3, rest: 1.5 } as const;
export const HORN_LOOP = HORN.blasts * (HORN.on + HORN.gap) - HORN.gap + HORN.rest;

/** How bright the strobes are at `t` seconds in (0..1), for a flashes setting. */
export function strobeLevel(t: number, mode: Flashes): number {
  if (mode === 'off') return 0.35;
  if (mode === 'gentle') {
    const p = t % 2;
    return p < 0.5 ? Math.sin((p / 0.5) * Math.PI) * 0.6 : 0;
  }
  return t % 1 < 0.08 ? 1 : 0;
}

/** The lights on emergency power: a dip now and then (seeded by the time), never in 'off'. */
export function flicker(t: number, mode: Flashes, sinceStart: number): number {
  if (mode === 'off') return 0.9;
  const base = 0.86;
  // The first few seconds: the power stutters as it switches over.
  if (sinceStart < 3.5) {
    const k = Math.sin(sinceStart * (mode === 'full' ? 23 : 7)) > 0.3 ? 1 : mode === 'full' ? 0.35 : 0.7;
    return base * k;
  }
  // Later a short dip every so often.
  const w = Math.sin(t * 0.73) * Math.sin(t * 1.91);
  if (w > 0.93) return base * (mode === 'full' ? 0.6 : 0.85);
  return base;
}

export class Alarm {
  readonly group = new THREE.Group();
  private horn: THREE.Audio | null = null;
  private strobes: THREE.Sprite[] = [];
  private units: THREE.Mesh[] = [];
  private unitMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  private glowMat: THREE.SpriteMaterial;
  private t = 0;
  private since = 0;
  on = false;
  /** 1 inside, lower outside (through the doors), 0 far away. */
  private indoors = 1;
  private vol = 0;

  constructor(private d: AlarmDeps) {
    this.group.name = 'evac-alarm';
    this.group.visible = false;
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xfff4f0, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, fog: false, toneMapped: false });
    d.scene.add(this.group);
  }

  /** The flashes setting in force (a headset: gentle at most). */
  mode(): Flashes {
    const m = this.d.flashes();
    return this.d.inXR() && m === 'full' ? 'gentle' : m;
  }

  /** Strobe units (and EXIT signs) on the walls. */
  addFixtures(list: readonly Fixture[]) {
    const box = new THREE.BoxGeometry(0.16, 0.1, 0.06);
    for (const f of list) {
      const m = new THREE.Mesh(box, this.unitMat);
      m.position.set(f.x, f.y, f.z);
      m.rotation.y = f.yaw;
      m.raycast = () => {};
      this.group.add(m);
      this.units.push(m);
      const s = new THREE.Sprite(this.glowMat);
      s.position.set(f.x + Math.sin(f.yaw) * 0.12, f.y, f.z + Math.cos(f.yaw) * 0.12);
      s.scale.setScalar(1.6);
      s.raycast = () => {};
      this.group.add(s);
      this.strobes.push(s);
      if (f.sign) {
        const sign = exitSign(f.sign);
        sign.position.set(f.x, f.y + 0.32, f.z);
        sign.position.x += Math.sin(f.yaw) * 0.03;
        sign.position.z += Math.cos(f.yaw) * 0.03;
        sign.rotation.y = f.yaw;
        this.group.add(sign);
      }
    }
  }

  start() {
    if (this.on) return;
    this.on = true;
    this.since = 0;
    this.group.visible = true;
    try {
      const ctx = this.d.listener.context;
      const a = new THREE.Audio(this.d.listener);
      a.setBuffer(hornBuffer(ctx));
      a.setLoop(true);
      a.setVolume(0);
      a.play();
      this.horn = a;
    } catch {
      /* no audio (tests, a muted page) */
    }
  }

  stop() {
    this.on = false;
    this.group.visible = false;
    try {
      this.horn?.stop();
    } catch {
      /* already stopped */
    }
    this.horn = null;
  }

  /** How loud the building's alarm is where you are: 1 inside, a muffled 0.22 out front, 0 at the line. */
  setIndoors(k: number) {
    this.indoors = k;
  }

  update(dt: number) {
    if (!this.on) return;
    this.t += dt;
    this.since += dt;
    const mode = this.mode();
    const lv = strobeLevel(this.t, mode);
    this.glowMat.opacity = mode === 'off' ? 0.25 : lv;
    this.glowMat.color.setHex(mode === 'off' ? 0xff4030 : 0xfff4f0);
    this.unitMat.color.setScalar(0.4 + lv * 0.6);
    // The horn eases between rooms (the doors), never snaps.
    const want = 0.32 * this.indoors;
    this.vol += (want - this.vol) * Math.min(1, dt * 2.5);
    this.horn?.setVolume(this.vol);
  }

  /** This frame's exposure factor (1: untouched). */
  exposure(): number {
    if (!this.on) return 1;
    const mode = this.mode();
    // Out of the building: the lights inside don't matter to you.
    const k = flicker(this.t, mode, this.since);
    const flash = mode === 'full' ? strobeLevel(this.t, mode) * 0.08 : 0;
    return 1 + (k * (1 + flash) - 1) * this.indoors;
  }

  dispose() {
    this.stop();
    this.group.removeFromParent();
  }
}

/** The horn: a harsh-ish 3-blast pattern (a square-ish tone with a high partial, soft edges). */
function hornBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(HORN_LOOP * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const k = Math.floor(t / (HORN.on + HORN.gap));
    const p = t - k * (HORN.on + HORN.gap);
    if (k >= HORN.blasts || p > HORN.on) continue;
    const edge = Math.min(1, p / 0.015, (HORN.on - p) / 0.02);
    const f = 520;
    const sq = Math.tanh(Math.sin(2 * Math.PI * f * t) * 3);
    const hi = Math.sin(2 * Math.PI * 3100 * t) * 0.25;
    d[i] = (sq * 0.5 + hi) * edge * 0.8;
  }
  return buf;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,250,245,0.6)');
  grd.addColorStop(1, 'rgba(255,240,230,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** A green EXIT sign (lit, double-sided enough: it faces out from its wall). */
function exitSign(text: string): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 80;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b5f2a';
  g.fillRect(0, 0, 256, 80);
  g.strokeStyle = '#d9ffe0';
  g.lineWidth = 4;
  g.strokeRect(4, 4, 248, 72);
  g.fillStyle = '#eaffef';
  g.font = `700 ${text.length > 6 ? 30 : 40}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 42, 232);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.2), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  m.raycast = () => {};
  return m;
}
