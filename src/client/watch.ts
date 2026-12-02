import * as THREE from 'three';
import { meterGlasses } from './buzz';
import type { GoalsView } from './goals';
import { drawGoalsCard } from './goalscard';
import type { Hands } from './hands';
import type { Interaction } from './interaction';
import { VERSION } from './version';

/**
 * A gold wristwatch on your left wrist (VR). Turn your wrist to look at it:
 * the face wakes up and shows the time, your chips and where your friends are
 * (an arrow, distance and area for each), and beside the dial a card with
 * your goals checklist (goals.ts). Tap the face with your other index finger
 * to open the full menu. Hands first: no floating panels to summon.
 */

export interface WatchFriend {
  name: string;
  color: string;
  /** Bearing relative to where you face (radians, 0 = ahead, + = to your left). */
  bearing: number;
  distance: number;
  area?: string;
  talking?: boolean;
}

export interface WatchDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  hands: Hands;
  interaction: Interaction;
  chips(): number;
  /** How drunk you are (buzz.ts): standard drinks in you, being sick / on a breather, and the luck it brings (+%). Drawn as glasses filling in, "luck … +30%" either side. */
  buzz?(): { level: number; sick: boolean; luck?: number };
  friends(): WatchFriend[];
  /**
   * A quiet line at the top of the dial (VR): the countdown to her walk-on, or
   * the latest ambient news (luck, the DJ, a friend's win) that the info strip
   * in your view leaves out. Persistent status lives on the body, not in your view.
   */
  note?(): string | null;
  /**
   * Your goals (goals.ts): a card beside the dial while you look at the watch
   * (raise your wrist), across the wrist from 12 o'clock so it floats off your
   * arm. Hidden while the wrist menu's open (it sits there).
   */
  goals?(): GoalsView | null;
  menuOpen?(): boolean;
  onTap(): void;
}

/** The goals card: size (m), canvas (px), and where it sits in the dial's frame (beyond 12 o'clock, toward the elbow). */
const CARD_W = 0.12,
  CARD_H = 0.09,
  CARD_PX_W = 512,
  CARD_PX_H = 384,
  /** Seconds a mission's check stamp shows on the card. */
  STAMP_S = 2.4;
export const CARD_AT = new THREE.Vector3(-0.022, 0.021 + 0.008 + CARD_H / 2, 0.0045);

const FACE = 256;

/**
 * The dial's turn in the face's own plane (radians, about the face normal):
 * a quarter turn counter-clockwise as you look at it, so the crown and
 * 3 o'clock point at your hand and 12 o'clock across the wrist, like a real
 * watch: raise your forearm across your chest to read it and the dial is
 * upright. (Without it 12 o'clock pointed at your fingers and the dial read
 * sideways.)
 */
export const DIAL_TURN = Math.PI / 2;

/**
 * The watch's orientation on a wrist joint (WebXR / OpenXR joint frame: -Z
 * toward the fingers, +Y out of the back of the hand). Group axes: +Y along
 * the forearm toward the fingers (the strap's axis), +Z out of the back of the
 * wrist (the face looks this way), +X across the wrist.
 */
export function watchQuat(wristQ: THREE.Quaternion, out = new THREE.Quaternion()): THREE.Quaternion {
  const back = new THREE.Vector3(0, 1, 0).applyQuaternion(wristQ);
  const fingers = new THREE.Vector3(0, 0, -1).applyQuaternion(wristQ);
  const x = new THREE.Vector3().crossVectors(fingers, back).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, fingers, back));
}

/** Where the dial's 12 o'clock points (world), for a watch group at orientation `q`. */
export function dialTwelve(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(-Math.sin(DIAL_TURN), Math.cos(DIAL_TURN), 0).applyQuaternion(q);
}

/**
 * How far round the dial's 12 o'clock points from where you face (radians,
 * clockwise seen from above): the dial draws "ahead" this much
 * counter-clockwise of 12 so its arrows point the right way in the world.
 * It fades to 0 (ahead = 12, like a map held up) as the dial turns upright
 * and 12 stops pointing anywhere along the ground.
 */
export function dialYaw(twelve: THREE.Vector3, ahead: THREE.Vector3): number {
  const ux = twelve.x,
    uz = twelve.z,
    fx = ahead.x,
    fz = ahead.z;
  const h = Math.hypot(ux, uz),
    hf = Math.hypot(fx, fz);
  if (h < 1e-6 || hf < 1e-6) return 0;
  // (u × f).y over u · f, in the ground plane.
  const yaw = Math.atan2(uz * fx - ux * fz, ux * fx + uz * fz);
  const k = THREE.MathUtils.smoothstep(h, 0.3, 0.7);
  return yaw * k;
}

export class Watch {
  readonly group = new THREE.Group();
  private face: THREE.Mesh;
  /** The face and crown, turned as a unit by DIAL_TURN (the case and strap stay put). */
  readonly dial = new THREE.Group();
  /** Clockwise yaw of 12 o'clock from where you face, for the arrows (see dialYaw). */
  private yaw = 0;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private faceMat: THREE.MeshBasicMaterial;
  private redrawIn = 0;
  private awake = 0;
  /** The goals card beside the dial (see WatchDeps.goals). */
  readonly card: THREE.Mesh;
  private cardCanvas = document.createElement('canvas');
  private cardCtx: CanvasRenderingContext2D | null;
  private cardTex: THREE.CanvasTexture;
  private cardMat: THREE.MeshBasicMaterial;
  private cardSig = '';
  /** A nudge: the dial's ring glows and the card's edge with it (s left). */
  private pulseT = 0;
  private stampT = 0;

  constructor(private d: WatchDeps) {
    this.canvas.width = this.canvas.height = FACE;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.28 });
    const strap = new THREE.MeshStandardMaterial({ color: 0x2a1610, roughness: 0.7 });
    // Case, bezel, a strap round the wrist, the crown.
    const caseM = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.008, 28).rotateX(Math.PI / 2), gold);
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.0205, 0.0016, 8, 32), gold);
    bezel.position.z = 0.004;
    // The strap: a band around the wrist (the group's Y axis runs along the forearm).
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.017, 24, 1, true), strap);
    band.material.side = THREE.DoubleSide;
    band.scale.set(1, 1, 0.78);
    band.position.z = -0.027;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.004, 10).rotateZ(Math.PI / 2), gold);
    crown.position.x = 0.023;
    this.faceMat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true });
    this.face = new THREE.Mesh(new THREE.CircleGeometry(0.019, 32), this.faceMat);
    this.face.position.z = 0.0042;
    this.dial.rotation.z = DIAL_TURN;
    this.cardCanvas.width = CARD_PX_W;
    this.cardCanvas.height = CARD_PX_H;
    this.cardCtx = this.cardCanvas.getContext('2d');
    this.cardTex = new THREE.CanvasTexture(this.cardCanvas);
    this.cardTex.colorSpace = THREE.SRGBColorSpace;
    this.cardTex.anisotropy = 4;
    this.cardMat = new THREE.MeshBasicMaterial({ map: this.cardTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.card = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W, CARD_H), this.cardMat);
    this.card.name = 'watch-goals';
    this.card.position.copy(CARD_AT);
    this.card.renderOrder = 2;
    this.card.visible = false;
    this.dial.add(crown, this.face, this.card);
    this.group.add(caseM, bezel, band, this.dial);
    this.group.traverse((o) => {
      o.userData.noLand = true;
      if (o !== this.face) o.raycast = () => {};
    });
    // Named, so the zone culler's sweep of unnamed scene-root groups (main.ts casinoThings) never takes it for casino furniture.
    this.group.name = 'watch';
    this.group.visible = false;
    d.scene.add(this.group);
    // Tap the face (touch with your other index finger) for the menu.
    d.interaction.register({ object: this.face, kind: 'button', onSelect: () => d.onTap(), enabled: () => this.group.visible });
  }

  /** A gentle nudge (goalscard.ts): the ring and the goals card glow a few seconds, and a light buzz on a controller. */
  pulse() {
    this.pulseT = 3;
    this.redrawIn = 0;
    this.cardSig = '';
    for (const g of this.d.interaction.gamepads?.() ?? []) {
      if (g.handedness !== 'left') continue;
      (g.gamepad as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[] }).hapticActuators?.[0]?.pulse(0.25, 60);
    }
  }

  /** A mission (or keepsake) done (missionfx.ts): the card glows and a gold check stamps onto it. */
  tick() {
    this.stampT = STAMP_S;
    this.pulseT = Math.max(this.pulseT, 1.5);
    this.redrawIn = 0;
    this.cardSig = '';
  }

  /** The goals card is showing (you're looking at the watch). */
  get goalsShown() {
    return this.card.visible;
  }

  /** You're looking at it (raised to your eyes). */
  get lookedAt() {
    return this.group.visible && this.awake > 0.6;
  }

  update(dt: number, inXR: boolean) {
    const w = inXR ? this.d.hands.wristPose('left') : null;
    this.group.visible = !!w;
    if (!w) return;
    // On the back of the wrist, a little up the forearm (wrist joint: -Z to the fingers, -Y out of the palm).
    const back = new THREE.Vector3(0, 1, 0).applyQuaternion(w.q);
    const up = new THREE.Vector3(0, 0, 1).applyQuaternion(w.q);
    this.group.position.copy(w.p).addScaledVector(back, 0.024).addScaledVector(up, 0.035);
    // Face looks out of the back of the wrist, the strap round it; the dial turned so it reads like a real watch.
    watchQuat(w.q, this.group.quaternion);
    // Raise to wake: brighter (and redrawn more often) when you look at it.
    const eye = this.d.camera.getWorldPosition(new THREE.Vector3());
    const toEye = eye.sub(this.group.position);
    const looking = toEye.length() < 0.7 && toEye.normalize().dot(back) > 0.55;
    this.awake += ((looking ? 1 : 0) - this.awake) * Math.min(1, dt * 8);
    this.faceMat.opacity = 0.45 + 0.55 * this.awake;
    this.pulseT = Math.max(0, this.pulseT - dt);
    this.stampT = Math.max(0, this.stampT - dt);
    this.updateCard();
    this.redrawIn -= dt;
    if (this.redrawIn <= 0) {
      this.redrawIn = looking || this.pulseT > 0 ? 0.25 : 2;
      const ahead = this.d.camera.getWorldDirection(new THREE.Vector3());
      this.yaw = dialYaw(dialTwelve(this.group.quaternion), ahead);
      this.draw(looking);
    }
  }

  /** The goals card: fades in as you look at the watch, redrawn when the list (or the glow) changes. */
  private updateCard() {
    const v = this.d.goals?.() ?? null;
    const k = THREE.MathUtils.smoothstep(this.awake, 0.45, 0.85);
    const show = !!v && !!this.cardCtx && k > 0.01 && !this.d.menuOpen?.();
    this.card.visible = show;
    if (!show) return;
    this.cardMat.opacity = k;
    const glow = this.pulseT > 0 ? 0.5 + 0.5 * Math.sin(this.pulseT * 6) : 0;
    const stamp = this.stampT / STAMP_S;
    const sig = JSON.stringify(v) + (this.pulseT > 0 ? Math.round(glow * 4) : '') + (stamp > 0 ? '|' + Math.round(stamp * 12) : '');
    if (sig === this.cardSig) return;
    this.cardSig = sig;
    drawGoalsCard(this.cardCtx!, v!, CARD_PX_W, CARD_PX_H, glow, stamp);
    this.cardTex.needsUpdate = true;
  }

  private draw(bright: boolean) {
    const g = this.ctx;
    const c = FACE / 2;
    g.clearRect(0, 0, FACE, FACE);
    const bg = g.createRadialGradient(c, c * 0.8, 10, c, c, c);
    bg.addColorStop(0, bright ? '#1d1a2a' : '#0e0c14');
    bg.addColorStop(1, '#05040a');
    g.fillStyle = bg;
    g.beginPath();
    g.arc(c, c, c, 0, Math.PI * 2);
    g.fill();
    // A nudge: the rim glows.
    if (this.pulseT > 0) {
      g.strokeStyle = `rgba(255, 215, 122, ${0.45 + 0.45 * Math.sin(this.pulseT * 6)})`;
      g.lineWidth = 10;
      g.beginPath();
      g.arc(c, c, c - 5, 0, Math.PI * 2);
      g.stroke();
    }
    // Hour ticks.
    g.strokeStyle = '#d4a94e';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.lineWidth = i % 3 === 0 ? 5 : 2;
      g.beginPath();
      g.moveTo(c + Math.sin(a) * (c - 8), c - Math.cos(a) * (c - 8));
      g.lineTo(c + Math.sin(a) * (c - (i % 3 === 0 ? 24 : 16)), c - Math.cos(a) * (c - (i % 3 === 0 ? 24 : 16)));
      g.stroke();
    }
    const note = this.d.note?.();
    if (note) {
      g.textAlign = 'center';
      g.fillStyle = '#e4e6f2';
      g.font = '600 17px system-ui, "Segoe UI", Roboto, Arial, sans-serif';
      let t = note;
      while (t.length > 4 && g.measureText(t).width > 176) t = t.slice(0, -2).trimEnd() + '…';
      g.fillText(t, c, 44);
    }
    const now = new Date();
    g.textAlign = 'center';
    g.fillStyle = '#f6e7c1';
    g.font = '700 40px Georgia, serif';
    g.fillText(now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), c, 82);
    g.fillStyle = '#d4a94e';
    g.font = '600 28px Georgia, serif';
    g.fillText('$' + Math.round(this.d.chips()).toLocaleString('en-US'), c, 118);
    // Friends: a coloured pip round the dial toward each of them (pointing their way in
    // the world: see dialYaw; ahead = 12 when the dial is upright), then the nearest with
    // an arrow, distance and where they are (up to seven friends: the nearest two and
    // "+N more" when there are more than three).
    const all = [...this.d.friends()].sort((a, b) => a.distance - b.distance);
    for (const f of all) {
      const a = -f.bearing - this.yaw;
      g.fillStyle = f.color;
      g.beginPath();
      g.arc(c + Math.sin(a) * (c - 32), c - Math.cos(a) * (c - 32), 5, 0, Math.PI * 2);
      g.fill();
    }
    const fr = all.length > 3 ? all.slice(0, 2) : all;
    if (all.length > 3) {
      g.textAlign = 'center';
      g.fillStyle = '#b9a77e';
      g.font = 'italic 18px Georgia, serif';
      g.fillText(`+${all.length - 2} more`, c, 150 + 2 * 34 - 4);
    }
    fr.forEach((f, i) => {
      const y = 150 + i * 34;
      const ax = 62;
      g.save();
      g.translate(ax, y - 8);
      g.rotate(-f.bearing - this.yaw);
      g.fillStyle = f.color;
      g.beginPath();
      g.moveTo(0, -12);
      g.lineTo(8, 8);
      g.lineTo(0, 3);
      g.lineTo(-8, 8);
      g.closePath();
      g.fill();
      g.restore();
      g.textAlign = 'left';
      g.fillStyle = f.talking ? '#ffffff' : '#e8dcc0';
      g.font = '600 20px Georgia, serif';
      const where = f.distance < 25 ? `${Math.round(f.distance)} m` : f.area ?? `${Math.round(f.distance)} m`;
      g.fillText(`${f.name.slice(0, 7)} ${where}`, ax + 16, y);
    });
    if (!fr.length) {
      g.textAlign = 'center';
      g.fillStyle = '#9c8f74';
      g.font = 'italic 18px Georgia, serif';
      g.fillText('tap for menu', c, 176);
    }
    // How drunk you are: five little glasses filling in, low on the dial (red while you're sick).
    const bz = this.d.buzz?.();
    if (bz && (bz.level > 0.15 || bz.sick)) {
      const gl = meterGlasses(bz.level);
      const w = 14,
        gap = 6,
        h = 18,
        y0 = 196;
      const x0 = c - (gl.length * w + (gl.length - 1) * gap) / 2;
      gl.forEach((f, i) => {
        const x = x0 + i * (w + gap);
        g.fillStyle = bz.sick ? '#d0605a' : '#e8b860';
        if (f > 0) g.fillRect(x + 1.5, y0 + h - 1.5 - (h - 3) * f, w - 3, (h - 3) * f);
        g.strokeStyle = '#d4a94e';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, y0);
        g.lineTo(x + 2, y0 + h);
        g.lineTo(x + w - 2, y0 + h);
        g.lineTo(x + w, y0);
        g.stroke();
      });
      // The luck it brings (rules/luck.ts): "luck" to the left of the glasses, "+30%" to the right.
      if (bz.luck && bz.luck > 0) {
        g.fillStyle = '#9fd28a';
        g.font = '600 15px Georgia, serif';
        g.textAlign = 'right';
        g.fillText('luck', x0 - 6, y0 + h - 3);
        g.textAlign = 'left';
        g.fillText(`+${bz.luck}%`, x0 + gl.length * (w + gap) - gap + 6, y0 + h - 3);
      }
    }
    // The build's version, small, at the bottom of the dial.
    g.textAlign = 'center';
    g.fillStyle = '#7d6f55';
    g.font = '600 15px Georgia, serif';
    g.fillText(VERSION, c, FACE - 20);
    this.tex.needsUpdate = true;
  }
}
