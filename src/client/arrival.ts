import * as THREE from 'three';
import { pickRecorded } from './frontdesklines';
import { claimReward, currentMission, freshMissions, missionEvent, missionLine, mission, NIXIE_DWELL, skip, tickMissions, type Mission, type MissionEvent, type MissionId, type MissionState } from './missions';

/**
 * Your night, as it goes: arriving at the curb (the valet's welcome), then the
 * missions that carry you through it (missions.ts: check in, your room, a win
 * at craps, a big one on the piggy slot, a hand of blackjack, a spin at
 * roulette, a pot at poker, $300 won, Nixie's set), each ticked off by what you really
 * do: your key card's issued, a bet of yours wins, you buy the round.
 *
 * Where it shows: on a screen a small line under "Tonight" in the HUD; in VR
 * once in the info strip ("Mission: …"), then on your watch (persistent
 * status belongs on the body, not in your view); and, until you've checked in,
 * a soft gold marker over the check-in line in the lobby (world-space, never
 * head-locked), visible from the doors. A mission done pays its chips once and
 * celebrates (missionfx.ts), then the next is revealed.
 *
 * Nothing is saved: every load is a fresh night, like the key card.
 */

/**
 * The valet's welcome as you arrive at the curb (el_waiter's voice: a young
 * man, polished and charming; the valets have none of their own). The first
 * is the welcome; the others point you to the front desk (straight ahead
 * through the doors, at the back of the lobby). Listed for recording by
 * scripts/voice-lines.ts.
 */
export const VALET_SPEAKER = 'waiter';
export const VALET_WELCOME: readonly string[] = [
  'Welcome to the Palazzo Lago!',
  "Welcome to the Palazzo Lago! Check-in's straight ahead, right through the doors.",
  'Evening, and welcome to the Palazzo Lago! The front desk is just inside, straight ahead.',
];

/** Where an earlier build kept the objectives (localStorage): never read back now, only cleared. */
const STORE = 'palazzo-lago.objectives';

/** Someone the valet's welcome can come from (a crowd person). */
export interface ValetLike {
  pos: THREE.Vector3;
  yaw: number;
  seated: boolean;
  look: { height: number };
  waveT: number;
  attendUntil: number;
  faceYou: { yaw: number; until: number } | null;
}

export interface ArrivalDeps {
  /** Your key card (keycard.ts). */
  keyCard: { readonly has: boolean };
  /** Your feet (VR: your head over the floor). */
  feet(): THREE.Vector3;
  /** Which area you're in (casino.ts envZoneAt). */
  zone(f: THREE.Vector3): string;
  /** Where your bag is (luggage.ts: 'suite' once it's inside Suite 3201); null: no bag. */
  bagZone?(): string | null;
  /** On the front entrance (the curb, the lobby). */
  onEntrance(x: number): boolean;
  /** The game's started (the start screen's gone). */
  started(): boolean;
  /** In VR now. */
  presenting(): boolean;
  /** The valets out front (entrance.ts cast). */
  valets(): ValetLike[];
  /** The crowd's clock (s) and its mouths (speech). */
  crowdNow(): number;
  speak(p: ValetLike, seconds: number): void;
  /** Says a line from someone (voices.ts talk: positional, a caption until it's recorded). Returns how long it takes. */
  say(p: ValetLike, text: string): number;
  /** Has the valet's voice recorded this line? */
  recorded(text: string): boolean;
  /** HUD: the objective line (null: none), the watch's quiet line, a toast, the VR info strip. */
  setObjective(label: string | null, watch: string | null): void;
  toast(text: string, kind: 'info' | 'win'): void;
  vrInfo(text: string): void;
  /** What comes after the last mission (goals.ts: start the Last Night), for its toast; null: the night's yours. */
  finalNext?(): string | null;
  /** Nixie's on stage now (party.onAir === 'live'). */
  concertLive?(): boolean;
  /** Pay a mission's chips (bankroll, once per mission). */
  reward?(amount: number, m: Mission): void;
  /** The celebration (missionfx.ts): what was done, what it paid, what's next (null: the chain's over). */
  celebrate?(m: Mission, amount: number, next: Mission | null): void;
  /** Stuck too long: the mission relaxed (the watch pulses, a line says what counts now). */
  relaxed?(m: Mission): void;
  /** The last mission's done (the Last Night's briefing is offered). Once. */
  chainDone?(): void;
  /** Where the check-in line's sign is (the marker hangs over it). */
  marker: { x: number; z: number };
  scene: THREE.Scene;
}

/** Your arrival and the night's missions (see the top of this file). */
export class ArrivalGuide {
  state: MissionState = freshMissions();
  private cur: Mission | null = null;
  private vrShown: MissionId | null = null;
  private zoneT = 0;
  private nixieT = 0;
  private sinceStart = -1;
  private ended = false;
  welcomed = false;
  /** The line the valet said (tests, screenshots). */
  welcome: string | null = null;
  /** Something changed (the goals list redraws). */
  onChange: (() => void) | null = null;
  private marker: THREE.Group;
  private markerMats: THREE.Material[] = [];
  private markerA = 0;
  private t = 0;

  constructor(private d: ArrivalDeps) {
    try {
      // Every load is a fresh night: an earlier build's saved objectives are dropped.
      localStorage.removeItem(STORE);
    } catch {
      /* private mode */
    }
    this.marker = this.buildMarker();
    d.scene.add(this.marker);
    this.refresh();
  }

  /** What to do now (null: all done). */
  get current(): Mission | null {
    return this.cur;
  }

  /** The missions done. */
  get done(): ReadonlySet<MissionId> {
    return new Set(this.state.done);
  }

  /** Something happened that a mission may want (a game settled, a round bought, …). */
  event(e: MissionEvent) {
    const o = missionEvent(this.state, e);
    if (o.state === this.state) return;
    this.state = o.state;
    this.finish(o.completed);
  }

  /** Ticks one off directly (tests, debugging): as if its condition happened. */
  complete(id: MissionId) {
    if (this.state.done.includes(id)) return;
    this.state = { ...this.state, done: [...this.state.done, id] };
    this.finish([id]);
  }

  /** Skip the current (or a named) mission, if it may be (optional, or relaxed after being stuck). */
  skip(id: MissionId | null = this.cur?.id ?? null): boolean {
    if (!id) return false;
    const s = skip(this.state, id);
    if (s === this.state) return false;
    this.state = s;
    this.refresh();
    if (this.cur && this.d.started()) {
      this.d.toast(`Skipped · Next: ${missionLine(this.cur, this.state)}`, 'info');
      this.vrShown = this.cur.id;
    }
    this.checkEnd();
    return true;
  }

  private finish(ids: MissionId[]) {
    this.refresh();
    for (const id of ids) {
      const r = claimReward(this.state, id);
      this.state = r.state;
      const m = mission(id);
      if (r.amount > 0) this.d.reward?.(r.amount, m);
      if (!this.d.started()) continue;
      if (this.d.celebrate) this.d.celebrate(m, r.amount, this.cur);
      else {
        const after = this.cur ? null : (this.d.finalNext?.() ?? null);
        this.d.toast(this.cur ? `✓ ${m.done} · Next: ${this.cur.title}` : after ? `✓ ${m.done} · Next: ${after}` : `✓ ${m.done} · The night is yours`, 'win');
      }
      // The celebration revealed what's next: no need to show it again in the strip.
      if (this.cur) this.vrShown = this.cur.id;
    }
    this.checkEnd();
  }

  private checkEnd() {
    if (this.cur || this.ended || !this.d.started()) return;
    this.ended = true;
    this.d.chainDone?.();
  }

  update(dt: number) {
    this.t += dt;
    const started = this.d.started();
    if (this.d.keyCard.has && !this.state.done.includes('checkin')) this.event({ kind: 'checkin' });
    const f = this.d.feet();
    if (started && (this.zoneT -= dt) <= 0) {
      this.zoneT = 0.5;
      this.event({ kind: 'zone', zone: this.d.zone(f) });
      const bz = this.d.bagZone?.();
      if (bz) this.event({ kind: 'bag', zone: bz });
    }
    if (started) {
      // Nixie's set: a few seconds out on the pool deck while she's on.
      this.nixieT = this.d.concertLive?.() && this.d.zone(f) === 'pool' ? this.nixieT + dt : 0;
      if (this.nixieT > NIXIE_DWELL) this.event({ kind: 'nixie' });
      // Stuck on a win mission a long while: it relaxes.
      const k = tickMissions(this.state, dt);
      this.state = k.state;
      if (k.relaxedNow) {
        const m = mission(k.relaxedNow);
        if (k.completed.length) this.finish(k.completed);
        else {
          this.refresh();
          this.d.relaxed?.(m);
        }
      }
      if (this.sinceStart < 0) this.sinceStart = 0;
      this.sinceStart += dt;
      this.arrive(f);
      // VR: the mission once in the info strip (after the valet's welcome), then it lives on the watch.
      if (this.cur && this.d.presenting() && this.vrShown !== this.cur.id && this.sinceStart > 4.5) {
        this.vrShown = this.cur.id;
        this.d.vrInfo(`Mission: ${missionLine(this.cur, this.state)}`);
      }
      this.checkEnd();
    }
    this.updateMarker(dt, f);
  }

  /** At the curb, just arrived: the nearest valet turns to you, waves, and welcomes you to the Palazzo Lago. */
  private arrive(f: THREE.Vector3) {
    if (this.welcomed || this.sinceStart < 1.2) return;
    // Only on arriving (the first half-minute), out front on the sidewalk.
    if (this.sinceStart > 30 || !this.d.onEntrance(f.x) || f.z < 0) {
      if (this.sinceStart > 30) this.welcomed = true;
      return;
    }
    let best: ValetLike | null = null,
      bd = 14;
    for (const v of this.d.valets()) {
      const dd = Math.hypot(v.pos.x - f.x, v.pos.z - f.z);
      if (dd < bd) {
        bd = dd;
        best = v;
      }
    }
    if (!best) return;
    this.welcomed = true;
    const now = this.d.crowdNow();
    best.faceYou = { yaw: best.yaw, until: now + 6 };
    best.attendUntil = Math.max(best.attendUntil, now + 6);
    best.waveT = Math.max(best.waveT, 1.6);
    // The welcome; with check-in still to do, where it is (a recorded take first, else the first that fits as a caption).
    const lines = this.d.keyCard.has ? VALET_WELCOME.slice(0, 1) : VALET_WELCOME;
    const n = Math.floor(Math.random() * lines.length);
    const text = pickRecorded(lines, (t) => this.d.recorded(t), n) ?? lines[this.d.keyCard.has ? 0 : 1 + (n % (lines.length - 1))];
    this.welcome = text;
    const dur = this.d.say(best, text);
    this.d.speak(best, dur);
  }

  private refresh() {
    this.cur = currentMission(this.state);
    this.d.setObjective(this.cur ? missionLine(this.cur, this.state) : null, this.cur ? `→ ${this.cur.watch}` : null);
    this.onChange?.();
  }

  /** A soft gold marker over the check-in line's sign, turning and bobbing slowly, with a faint halo: two small draws. */
  private buildMarker(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'checkin-marker';
    const gold = new THREE.MeshBasicMaterial({ color: 0xffcf6a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.4, 4, 1), gold);
    cone.rotation.x = Math.PI;
    cone.rotation.y = Math.PI / 4;
    g.add(cone);
    let halo: THREE.Sprite | null = null;
    if (typeof document !== 'undefined' && typeof document.createElement('canvas').getContext === 'function') {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d');
      if (x) {
        const grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
        grd.addColorStop(0, 'rgba(255,214,130,0.9)');
        grd.addColorStop(0.35, 'rgba(255,190,90,0.35)');
        grd.addColorStop(1, 'rgba(255,170,60,0)');
        x.fillStyle = grd;
        x.fillRect(0, 0, 64, 64);
        const sm = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
        halo = new THREE.Sprite(sm);
        halo.scale.set(1.3, 1.3, 1);
        halo.position.y = 0.05;
        g.add(halo);
        this.markerMats.push(sm);
      }
    }
    this.markerMats.push(gold);
    g.traverse((o) => {
      o.raycast = () => {};
      o.frustumCulled = false;
    });
    g.position.set(this.d.marker.x, 2.65, this.d.marker.z);
    g.visible = false;
    return g;
  }

  /** Shown while you've still to check in and you're out front or in the lobby; fades out once you have. */
  private updateMarker(dt: number, f: THREE.Vector3) {
    const want = !this.done.has('checkin') && this.d.onEntrance(f.x) ? 1 : 0;
    this.markerA += (want - this.markerA) * Math.min(1, dt * (want ? 2.5 : 0.9));
    if (this.markerA < 0.01) {
      this.marker.visible = false;
      return;
    }
    this.marker.visible = true;
    const pulse = 0.75 + 0.25 * Math.sin(this.t * 2.2);
    this.marker.position.y = 2.65 + Math.sin(this.t * 1.6) * 0.06;
    this.marker.children[0].rotation.y = Math.PI / 4 + this.t * 0.6;
    const [halo, gold] = this.markerMats.length === 2 ? this.markerMats : [null, this.markerMats[0]];
    (gold as THREE.MeshBasicMaterial).opacity = 0.92 * this.markerA * (0.85 + 0.15 * pulse);
    if (halo) (halo as THREE.SpriteMaterial).opacity = 0.7 * this.markerA * pulse;
  }
}
