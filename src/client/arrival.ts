import * as THREE from 'three';
import { STALE_MS } from './keycard';
import { pickRecorded } from './frontdesklines';

/**
 * Your night, as it goes: arriving at the curb (the valet's welcome), then the
 * objectives that carry you through it: check in at the front desk, head up to
 * your room (optional), hit the casino floor, find the pool party. Each ticks
 * off by itself (your key card's issued, you reach your room's floor, you walk
 * onto the casino floor, out onto the pool deck).
 *
 * Where it shows: on a screen a small line under "Tonight" in the HUD; in VR
 * once in the info strip ("Objective: …"), then on your watch (persistent
 * status belongs on the body, not in your view); and, until you've checked in,
 * a soft gold marker over the check-in line in the lobby (world-space, never
 * head-locked), visible from the doors.
 *
 * Kept with the key card (keycard.ts): the same night (STALE_MS) keeps your
 * progress across reloads; a new night (no card any more) starts over.
 *
 * The rules here are pure (tests); ArrivalGuide does the showing.
 */

export type ObjectiveId = 'checkin' | 'room' | 'casino' | 'pool';

export interface Objective {
  id: ObjectiveId;
  /** The HUD and the info strip. */
  label: string;
  /** The watch (its line is short: about 18 characters). */
  watch: string;
  /** Said when it's done ("Checked in"). */
  done: string;
  /** Can be skipped: once anything after it is done, it's not asked for any more. */
  optional?: boolean;
}

export const OBJECTIVES: readonly Objective[] = [
  { id: 'checkin', label: 'Check in at the front desk', watch: 'Check in at desk', done: 'Checked in' },
  { id: 'room', label: 'Head up to your room (optional)', watch: 'Up to your room', done: 'Made it to your room', optional: true },
  { id: 'casino', label: 'Hit the casino floor', watch: 'Hit the casino', done: 'On the casino floor' },
  { id: 'pool', label: 'Find the pool party', watch: 'Find the pool party', done: 'Found the pool party' },
];

/**
 * What to do next: the first objective not done yet, skipping an optional one
 * once something after it is done. Null: the night's yours (all done).
 */
export function currentObjective(done: ReadonlySet<ObjectiveId>): Objective | null {
  for (let i = 0; i < OBJECTIVES.length; i++) {
    const o = OBJECTIVES[i];
    if (done.has(o.id)) continue;
    if (o.optional && OBJECTIVES.slice(i + 1).some((x) => done.has(x.id))) continue;
    return o;
  }
  return null;
}

/** The objective reaching an area completes (casino.ts envZoneAt's zones): your room's floor, the casino, the pool deck. */
export function objectiveForZone(zone: string): ObjectiveId | null {
  return zone === 'suite' ? 'room' : zone === 'casino' ? 'casino' : zone === 'pool' ? 'pool' : null;
}

export interface ProgressSave {
  done: ObjectiveId[];
  /** When it last changed (ms since 1970). */
  at: number;
}

/** Saved progress still good now (tonight's: within STALE_MS), as the objectives done; [] for none or another night's. */
export function readProgress(raw: string | null, now: number): ObjectiveId[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw) as Partial<ProgressSave>;
    if (!Array.isArray(p.done) || typeof p.at !== 'number' || !Number.isFinite(p.at)) return [];
    if (now - p.at > STALE_MS || p.at > now + 60_000) return [];
    const ids = new Set(OBJECTIVES.map((o) => o.id));
    return p.done.filter((d): d is ObjectiveId => ids.has(d as ObjectiveId));
  } catch {
    return [];
  }
}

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
  /** What comes after the last objective (goals.ts: start the Last Night), for its toast; null: the night's yours. */
  finalNext?(): string | null;
  /** Where the check-in line's sign is (the marker hangs over it). */
  marker: { x: number; z: number };
  scene: THREE.Scene;
  now?: () => number;
}

/** Your arrival and the night's objectives (see the top of this file). */
export class ArrivalGuide {
  readonly done = new Set<ObjectiveId>();
  private cur: Objective | null = null;
  private vrShown: ObjectiveId | null = null;
  private zoneT = 0;
  private sinceStart = -1;
  welcomed = false;
  /** The line the valet said (tests, screenshots). */
  welcome: string | null = null;
  private marker: THREE.Group;
  private markerMats: THREE.Material[] = [];
  private markerA = 0;
  private t = 0;
  private readonly clock: () => number;

  constructor(private d: ArrivalDeps) {
    this.clock = d.now ?? (() => Date.now());
    try {
      // Tonight's progress (a new night, with no key card any more, starts over).
      if (d.keyCard.has) for (const id of readProgress(localStorage.getItem(STORE), this.clock())) this.done.add(id);
    } catch {
      /* private mode */
    }
    this.marker = this.buildMarker();
    d.scene.add(this.marker);
    this.refresh(false);
  }

  /** What to do now (null: all done). */
  get current(): Objective | null {
    return this.cur;
  }

  /** Ticks one off (once). */
  complete(id: ObjectiveId) {
    if (this.done.has(id)) return;
    this.done.add(id);
    this.save();
    this.refresh(true, OBJECTIVES.find((o) => o.id === id)!);
  }

  update(dt: number) {
    this.t += dt;
    const started = this.d.started();
    if (this.d.keyCard.has) this.complete('checkin');
    const f = this.d.feet();
    if (started && (this.zoneT -= dt) <= 0) {
      this.zoneT = 0.5;
      const z = objectiveForZone(this.d.zone(f));
      if (z) this.complete(z);
    }
    if (started) {
      if (this.sinceStart < 0) this.sinceStart = 0;
      this.sinceStart += dt;
      this.arrive(f);
      // VR: the objective once in the info strip (after the valet's welcome), then it lives on the watch.
      if (this.cur && this.d.presenting() && this.vrShown !== this.cur.id && this.sinceStart > 4.5) {
        this.vrShown = this.cur.id;
        this.d.vrInfo(`Objective: ${this.cur.label}`);
      }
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

  private refresh(announce: boolean, finished?: Objective) {
    this.cur = currentObjective(this.done);
    this.d.setObjective(this.cur ? this.cur.label : null, this.cur ? `→ ${this.cur.watch}` : null);
    if (!announce || !finished || !this.d.started()) return;
    // Done (and what's next): a toast on a screen, the same in the VR strip (so the next one needn't show again).
    const after = this.cur ? null : this.d.finalNext?.() ?? null;
    this.d.toast(this.cur ? `✓ ${finished.done} · Next: ${this.cur.label}` : after ? `✓ ${finished.done} · Next: ${after}` : `✓ ${finished.done} · The night is yours`, 'win');
    if (this.cur) this.vrShown = this.cur.id;
  }

  private save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({ done: [...this.done], at: this.clock() } satisfies ProgressSave));
    } catch {
      /* private mode */
    }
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
