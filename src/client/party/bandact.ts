import * as THREE from 'three';
import { STAGE } from '../areas/pool';
import type { Person } from '../people';
import { KEY_LAYOUT, LOW } from '../pianokeys';
import { GUITAR, KIT as KITN, PAD, PADS, PEDALS, THRONE_Y } from './bandhit';
import { chordOn, songKey, type Chord, type Key } from './bandchords';
import {
  LOOK,
  chordShape,
  fretDist,
  groove,
  handFret,
  keysNote,
  keysVoicing,
  lastIndex,
  lookAt,
  newGroove,
  newShape,
  newStroke,
  newStrumHand,
  pedal,
  smooth,
  stroke,
  strumAt,
  strumPlan,
  type ChordShape,
  type GrooveStyle,
  type StrumPlan,
} from './bandmotion';
import { Limbs, STICK_GRIP, follow } from './bandpose';
import { gripFingers } from './micgrip';
import { turnWorld } from './showanim';
import { DRUM, type SongMaps } from './songmaps';

/**
 * Her band playing (party/band.ts places them and draws the instruments;
 * bandmotion.ts is the timing, bandpose.ts the limbs). Each frame a player is
 * posed (after their clip): the groove through the body first, then the
 * arms to what they're playing, then the fingers; their eyes and head to
 * whatever they're watching (Person.lookAt: people.ts turns the head,
 * faces.ts the eyes).
 *
 * - The drummer, sitting, leaning into the kit: each stick in his fist at
 *   the angle a stick sits in a hand, the tip on the drum at each strike
 *   (songmaps.ts: his hands' strikes, read off the recording), lifted
 *   before it by the wrist and, for an accent or a crash, the arm; the
 *   right hand crossed over the left to the hi-hat, both round the toms in
 *   a fill; his shoulders turning toward where the sticks are; the right
 *   foot rocking the kick pedal heel-up on every kick, the left keeping
 *   time on the hi-hat pedal; a nod a moment after the backbeat.
 * - The guitarist, standing: her weight shifting foot to foot, knees giving
 *   a little after each beat (her feet stay planted), the guitar on its
 *   strap moving with her body; her fretting hand round the neck at the
 *   chord's place (an open chord at the nut, a barre up the neck), sliding
 *   there just before the change, fingers lifting off as it moves; her
 *   picking hand strumming down on the eighths and up on the ands, through
 *   the strings on the notes the guitar plays, clear of them between.
 * - The keys player: the left hand's triad on each chord (the nearest
 *   inversion: it barely moves), the right hand's notes over it, a finger
 *   for each, the hand moving only when the note's out of its reach; the
 *   keys going down under them; a sway with the phrase.
 *
 * Detail by distance (the crowd's rule: people.ts already poses far people
 * less often): fingers and feet only close up.
 */

/** What the posing needs of the band. */
export interface BandHost {
  readonly kitFrame: THREE.Matrix4;
  readonly keyFrame: THREE.Object3D;
  readonly guitar: THREE.Mesh;
  readonly sticks: THREE.Mesh[];
  readonly npcKeys: Int16Array;
  hideNpcSticks: boolean;
  /** Where you are (for detail by distance). */
  readonly viewer: THREE.Vector3;
  /** The drummer struck a drum or cymbal (it swings, it shivers). */
  struck(pad: number, vel: number): void;
  /** A guitar string sounded (it shimmers). */
  pluckString(k: number, vel: number): void;
}

/** Seat height of the drum throne (its top, over the riser). */
export const THRONE = THRONE_Y;
/** The stick's length (m). */
export const STICK_LEN = 0.4;
/** The kit's keys origin offset (pianokeys' frame): the stage keyboard's middle. */
interface Ctx {
  T: number;
  beat: number;
  dt: number;
  t: number;
  w: number;
  energy: number;
  /** 0 far .. 2 close. */
  detail: number;
}

type Side = 'L' | 'R';
const UP = new THREE.Vector3(0, 1, 0);

/** Each player's groove (never three copies of one loop). */
const STYLES: Record<'keys' | 'drums' | 'bass', GrooveStyle> = {
  keys: { lag: 0.07, tau: 0.16, nodLag: 0.05, weights: [1, 0.55, 0.8, 0.55], phase: 0.7, breath: 0.24 },
  drums: { lag: 0.045, tau: 0.11, nodLag: 0.035, weights: [0.75, 1, 0.7, 1], phase: 2.3, breath: 0.3 },
  bass: { lag: 0.085, tau: 0.13, nodLag: 0.05, weights: [1, 0.7, 0.9, 0.7], phase: 4.1, breath: 0.27 },
};

/** Per player: their limbs and what moves smoothly from frame to frame. */
interface Member {
  limbs: Limbs;
  role: 'keys' | 'drums' | 'bass';
  seed: number;
  /** The fretting hand's place (frets) and its speed; the keys' right hand's place (m along the keys) and its speed. */
  fret: number;
  fretV: { v: number };
  rx: number;
  rxV: { v: number };
  lx: number;
  lxV: { v: number };
  /** The last chord voiced (keys) and its notes. */
  triad: Int16Array;
  look: THREE.Vector3;
  lookV: THREE.Vector3;
  lookSet: boolean;
  lastBeam: number;
  shape: ChordShape;
  nextShape: ChordShape;
  /** Where the guitarist's pick is in her hand (the wrist's frame), once measured. */
  pick: THREE.Vector3;
  pickSet: boolean;
  /** The guitarist's last strum (index into the plan). */
  lastStrum: number;
  /** The drummer's last strikes seen (each hand). */
  lastR: number;
  lastL: number;
}

/** What a song's maps give each player, worked out once per song. */
interface Plan {
  key: Key;
  rAcc: Float32Array;
  lAcc: Float32Array;
  beats: Float32Array;
  hatFoot: Float32Array;
  strum: StrumPlan;
  chords: Float32Array;
  /** Bars where a section starts (after a fill). */
  starts: Float32Array;
}

const plans = new WeakMap<SongMaps, Plan>();

function planOf(m: SongMaps): Plan {
  let p = plans.get(m);
  if (p) return p;
  const key = songKey(m);
  const acc = (hits: Float32Array, drums: Uint8Array) => {
    const a = new Float32Array(hits.length);
    for (let i = 0; i < hits.length; i++) {
      const d = drums[i];
      const b = hits[i] / m.beat;
      const onBeat = Math.abs(b - Math.round(b)) < 0.12;
      const fill = m.fill[Math.max(0, Math.min(m.fill.length - 1, Math.floor(b + 0.05)))] === 1;
      a[i] = d === DRUM.crash ? 1 : d === DRUM.ride ? 0.55 : d === DRUM.hat ? (onBeat ? 0.48 : 0.34) : d === DRUM.snare ? (fill ? 0.6 : onBeat ? 0.78 : 0.3) : 0.72;
    }
    return a;
  };
  const nBeats = Math.max(1, Math.ceil(m.length / m.beat) + 1);
  const beats = new Float32Array(nBeats);
  for (let i = 0; i < nBeats; i++) beats[i] = i * m.beat;
  // The hi-hat foot: on the 2 and the 4 (a chick), and on every beat where the hands are off the hat.
  const hf: number[] = [];
  for (let i = 0; i < nBeats; i++) if (i % 2 === 1) hf.push(i * m.beat);
  const chords: number[] = [];
  for (let b = 0; b < m.chordChange.length; b++) if (m.chordChange[b] || b % 4 === 0) chords.push(b * m.beat);
  const starts: number[] = [];
  for (let b = 4; b < m.fill.length; b++) if (m.fill[b - 1] === 1 && m.fill[b] === 0) starts.push(b * m.beat);
  p = { key, rAcc: acc(m.rHits, m.rDrum), lAcc: acc(m.lHits, m.lDrum), beats, hatFoot: Float32Array.from(hf), strum: strumPlan(m.bass, m.beat, m.length), chords: Float32Array.from(chords), starts: Float32Array.from(starts) };
  plans.set(m, p);
  return p;
}

/** A steady groove to play when there are no maps yet (her song's still being worked out, or between songs): 16 bars, looped. */
function fakeMaps(beat: number): SongMaps {
  const bars = 16;
  const len = bars * 4 * beat;
  const e = beat / 2;
  const r: number[] = [],
    rd: number[] = [],
    l: number[] = [],
    ld: number[] = [],
    kick: number[] = [],
    bass: number[] = [],
    keys: number[] = [];
  const fill = new Uint8Array(bars * 4);
  // (One bar either side, so a stroke across the loop's end sees its neighbours.)
  for (let k = -8; k < bars * 8 + 8; k++) {
    const t = k * e;
    const bar = Math.floor(k / 8);
    const inBar = ((k % 8) + 8) % 8;
    const fillBar = ((bar % 8) + 8) % 8 === 7 && inBar >= 4;
    if (fillBar) {
      (k % 2 === 0 ? r : l).push(t);
      (k % 2 === 0 ? rd : ld).push([DRUM.tom1, DRUM.tom1, DRUM.tom2, DRUM.floor][inBar - 4]);
    } else {
      r.push(t);
      rd.push(inBar === 0 && ((bar % 8) + 8) % 8 === 0 ? DRUM.crash : DRUM.hat);
      if (inBar === 2 || inBar === 6) {
        l.push(t);
        ld.push(DRUM.snare);
      }
    }
    if (inBar === 0 || inBar === 4 || inBar === 5) kick.push(t);
    if (inBar % 2 === 0 || inBar === 3) bass.push(t);
    if (inBar === 1 || inBar === 3 || inBar === 6) keys.push(t);
  }
  for (let b = 0; b < bars * 4; b++) fill[b] = Math.floor(b / 4) % 8 === 7 && b % 4 >= 2 ? 1 : 0;
  const prog = [9, 5, 0, 7];
  const chord = new Uint8Array(bars * 4),
    chordChange = new Uint8Array(bars * 4);
  for (let b = 0; b < bars * 4; b++) {
    chord[b] = prog[Math.floor(b / 4) % 4];
    chordChange[b] = b % 4 === 0 ? 1 : 0;
  }
  const f = (a: number[]) => Float32Array.from(a);
  return {
    length: len,
    beat,
    vocal: new Uint8Array(0),
    vowel: new Uint8Array(0),
    steady: new Uint8Array(0),
    beatVocal: new Uint8Array(0),
    phrases: new Float32Array(0),
    kick: f(kick),
    snare: f(l),
    hat: f(r),
    crash: new Float32Array(0),
    bass: f(bass),
    bassNote: Uint8Array.from(bass.map((_t, i) => 45 + [0, 0, 7, 5][i % 4])),
    keys: f(keys),
    chord,
    chordChange,
    fill,
    rHits: f(r),
    rDrum: Uint8Array.from(rd),
    lHits: f(l),
    lDrum: Uint8Array.from(ld),
  };
}

/** Where a stick lands on each piece (kit frame), a little in from the centre toward the drummer (a cymbal's edge or bow). */
const LAND: THREE.Vector3[] = [];
const NORMAL: THREE.Vector3[] = [];
for (const p of PADS) {
  const c = new THREE.Vector3(p.c.x, p.c.y, p.c.z);
  const toward = new THREE.Vector3(-c.x, 0, -c.z).normalize();
  const n = new THREE.Vector3(p.n.x, p.n.y, p.n.z);
  toward.addScaledVector(n, -toward.dot(n)).normalize();
  const k = p.id === PAD.hat ? 0.55 : p.id === PAD.crash ? 0.78 : p.id === PAD.ride ? 0.55 : p.id === PAD.kick ? 0 : 0.22;
  LAND[p.id] = c.addScaledVector(toward, p.r * k);
  NORMAL[p.id] = n;
}

/** The fingers round a stick (index, middle, ring, little, thumb: the index and thumb the fulcrum, the back fingers wrapped); round a pick. */
const STICK_FINGERS = Float32Array.from([0.88, 0.95, 1, 1, 0.85]);
const PICK_FINGERS = Float32Array.from([0.78, 0.82, 0.92, 0.95, 0.8]);
/** The right hand's fingers from the thumb (low) to the little finger (high), as `per` indexes them. */
const RH_ORDER = [4, 0, 1, 2, 3];
/** Who the others are for each player (keys, drums, guitar), the nearest first. */
const OTHERS = [[1, 2], [2, 0], [1, 0]];

/** The fulcrum's distance from the tip. */
const TIP = STICK_LEN - STICK_GRIP.fulcrum;

export class Performers {
  private members = new Map<Person, Member>();
  private fake = new Map<number, SongMaps>();
  private g = newGroove();
  private sR = newStroke();
  private sL = newStroke();
  private sK = newStroke();
  private sH = newStroke();
  private strum = newStrumHand();
  private chord: Chord = { root: 0, minor: false };
  private v = Array.from({ length: 12 }, () => new THREE.Vector3());
  private q = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private per = new Float32Array(5);
  private fwd = new THREE.Vector3();
  private left = new THREE.Vector3();
  /** The drummer's strikes this frame (for the curious and the tests): song time, each tip's height over its surface. */
  readonly strike = { t: -1, r: 0, l: 0, kick: 0 };
  /** Who's where (heads), for where they look: keys, drums, guitar, and the singer's spot. */
  readonly heads = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(STAGE.spot.x, STAGE.y + 1.6, STAGE.spot.z)];

  constructor(private host: BandHost) {}

  private member(p: Person, role: Member['role']): Member | null {
    let mb = this.members.get(p);
    if (mb && mb.limbs.rig === p.rig) return mb;
    if (!p.rig) return null;
    const female = (p.look.kind ?? '').startsWith('female');
    const h = female ? 1.72 : 1.82;
    mb = {
      limbs: new Limbs(p.rig, h, p.look.height / h),
      role,
      seed: role === 'keys' ? 1 : role === 'drums' ? 2 : 3,
      fret: 2,
      fretV: { v: 0 },
      rx: 0,
      rxV: { v: 0 },
      lx: 0,
      lxV: { v: 0 },
      triad: Int16Array.from([57, 60, 64]),
      look: new THREE.Vector3(),
      lookV: new THREE.Vector3(),
      lookSet: false,
      lastBeam: -99,
      shape: newShape(),
      nextShape: newShape(),
      lastR: -1,
      lastL: -1,
      lastStrum: -1,
      pick: new THREE.Vector3(),
      pickSet: false,
    };
    this.members.set(p, mb);
    return mb;
  }

  /** The song's maps, or a stand-in groove at `beat` while there are none; and the time into them. */
  mapsFor(m: SongMaps | null, T: number, beat: number): { m: SongMaps; T: number } {
    if (m && T >= 0) return { m, T };
    const key = Math.round(beat * 1000);
    let f = this.fake.get(key);
    if (!f) this.fake.set(key, (f = fakeMaps(beat)));
    return { m: f, T: ((T % f.length) + f.length) % f.length };
  }

  private ctx: Ctx = { T: 0, beat: 0.5, dt: 1 / 60, t: 0, w: 1, energy: 0.6, detail: 2 };

  /**
   * Poses a band member `p` (role) playing: `m` the song's maps (else a
   * stand-in groove), `T` song time, `beat` the beat (s), `w` how much
   * they're playing (0..1), `t` the band's clock, `dt` since their last pose.
   */
  pose(p: Person, role: Member['role'], maps: SongMaps | null, T: number, beat: number, w: number, t: number, dt: number, intensity: number): number {
    const mb = this.member(p, role);
    if (!mb || !p.rig) return -1;
    const mm = this.mapsFor(maps, T, beat);
    const c = this.ctx;
    c.T = mm.T;
    c.beat = mm.m.beat;
    c.t = t;
    c.dt = Math.max(1e-3, Math.min(0.1, dt));
    c.w = w;
    c.energy = 0.45 + 0.55 * intensity;
    const d = Math.hypot(this.host.viewer.x - p.pos.x, this.host.viewer.z - p.pos.z);
    c.detail = d < 9 ? 2 : d < 16 ? 1 : 0;
    const yaw = p.yaw;
    this.fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.left.set(Math.cos(yaw), 0, -Math.sin(yaw));
    p.rig.root.updateMatrixWorld(true);
    groove(c.T, c.beat, STYLES[role], t, this.g);
    const plan = planOf(mm.m);
    if (role === 'drums') this.drummer(p, mb, mm.m, plan, c);
    else if (role === 'bass') this.guitarist(p, mb, mm.m, plan, c);
    else this.keysPlayer(p, mb, mm.m, plan, c);
    this.looking(p, mb, mm.m, plan, c);
    return mm.T;
  }

  /** Off their spot or not playing: no look of ours (people.ts's own gaze), the keys up. */
  rest(p: Person) {
    p.lookAt = null;
    const mb = this.members.get(p);
    if (mb) mb.lookSet = false;
  }

  // --- Where they look ------------------------------------------------------------------

  private looking(p: Person, mb: Member, m: SongMaps, plan: Plan, c: Ctx) {
    const head = p.rig?.bones.Head;
    const me = mb.role === 'keys' ? 0 : mb.role === 'drums' ? 1 : 2;
    if (head) head.getWorldPosition(this.heads[me]);
    const bar = c.beat * 4;
    const si = lastIndex(plan.starts, c.T);
    const change = si >= 0 ? c.T - plan.starts[si] : Infinity;
    const busy = mb.role === 'keys' ? 0.75 : mb.role === 'bass' ? 0.45 : 0.35;
    const what = lookAt(c.T, bar, mb.seed, busy, change);
    const to = this.v[11];
    const others = OTHERS[me];
    if (what === LOOK.instrument) {
      if (mb.role === 'drums') to.set(0.1, 0.78, 0.45).applyMatrix4(this.host.kitFrame);
      else if (mb.role === 'keys') to.set(0, 0, -0.08).applyMatrix4(this.host.keyFrame.matrixWorld);
      else to.set(GUITAR.neck.x1 - fretDist(mb.fret), 0, 0.02).applyMatrix4(this.host.guitar.matrix);
    } else if (what === LOOK.crowd) {
      to.copy(p.pos).addScaledVector(this.fwd, 7).addScaledVector(this.left, Math.sin(c.T * 0.11 + mb.seed) * 3);
      to.y = 1.6;
    } else if (what === LOOK.singer) to.copy(this.heads[3]);
    else to.copy(this.heads[others[what === LOOK.a ? 0 : 1]]);
    // (Eyes jump, the head follows: people.ts eases the head; here the point glides a little so it never snaps.)
    if (!mb.lookSet) {
      mb.look.copy(to);
      mb.lookSet = true;
    } else mb.look.lerp(to, Math.min(1, c.dt * 9));
    p.lookAt = mb.look;
    // A grin now and then: on a new section, now and then at the crowd.
    if (change < 0.1 || (what === LOOK.crowd && c.T - mb.lastBeam > 12 && Math.sin(c.T * 0.37 + mb.seed * 5) > 0.97)) {
      if (c.T - mb.lastBeam > 6) {
        p.beamT = 1.6;
        mb.lastBeam = c.T;
      }
    }
    void m;
  }

  // --- The drummer -----------------------------------------------------------------------

  /** A point in the kit's frame (x his left, y up from the riser, z ahead) into world. */
  private kit(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(this.host.kitFrame);
  }

  private drummer(p: Person, mb: Member, m: SongMaps, plan: Plan, c: Ctx) {
    const rig = p.rig!,
      b = rig.bones,
      L = mb.limbs,
      g = this.g,
      w = c.w;
    const fwd = this.fwd,
      left = this.left;
    // Strokes now (both hands, the feet).
    stroke(m.rHits, plan.rAcc, c.T, this.sR);
    stroke(m.lHits, plan.lAcc, c.T, this.sL);
    const kick = pedal(m.kick, c.T, this.sK);
    const hat = pedal(plan.hatFoot, c.T, this.sH);
    // Where each hand's stick is headed (kit frame), for the shoulders' turn.
    const dR = this.drumOf(m.rDrum, this.sR.i, DRUM.hat),
      dR1 = this.drumOf(m.rDrum, this.sR.i + 1, dR);
    const dL = this.drumOf(m.lDrum, this.sL.i, DRUM.snare),
      dL1 = this.drumOf(m.lDrum, this.sL.i + 1, dL);
    const aimR = this.v[0].copy(LAND[dR]).lerp(LAND[dR1], this.sR.travel);
    const aimL = this.v[1].copy(LAND[dL]).lerp(LAND[dL1], this.sL.travel);
    // The body: leaning into the kit, a dip after the backbeat, turned toward the sticks, breathing.
    const mx = (aimR.x + aimL.x) / 2,
      mz = (aimR.z + aimL.z) / 2;
    const twist = 0.3 * Math.atan2(mx, Math.max(0.15, mz)) * w;
    const big = Math.max(this.sR.big, this.sL.big);
    const lean = (0.05 + 0.05 * g.bob * c.energy + 0.02 * big) * w;
    // (Sitting back on the throne: his hips over its middle, not perched on its front edge, and up on its
    // cushion: the hip joints a hand's width over the seat, not sunk into it.)
    const sc = rig.root.scale.x;
    rig.root.position.addScaledVector(fwd, -0.07 * sc);
    if (b.Hips) {
      rig.root.updateMatrixWorld(true);
      const kitY = this.v[3].setFromMatrixPosition(this.host.kitFrame).y;
      rig.root.position.y += kitY + THRONE + 0.085 * sc - b.Hips.getWorldPosition(this.v[2]).y;
    }
    rig.root.updateMatrixWorld(true);
    turnWorld(b.Abdomen, left, lean * 0.5);
    turnWorld(b.Torso ?? b.Chest, left, lean * 0.5 + 0.012 * g.breathe);
    turnWorld(b.Abdomen, UP, twist * 0.45);
    turnWorld(b.Chest, UP, twist * 0.55);
    turnWorld(b.Chest, fwd, 0.04 * g.sway * w);
    turnWorld(b.Neck, left, (0.06 * g.nod * c.energy - lean * 0.6) * w);
    rig.root.updateMatrixWorld(true);
    L.frame(p.yaw);
    // The hands: each stick's tip over its drum, lifted by the stroke; the hand a fulcrum's length back along it.
    const shoulderY = (b.UpperArmR ?? b.Chest)?.getWorldPosition(this.v[2]).y ?? 0;
    const kitY = this.v[3].setFromMatrixPosition(this.host.kitFrame).y;
    const sh = shoulderY - kitY;
    const tipR = this.v[4],
      tipL = this.v[5];
    this.stickPose(p, mb, 'R', aimR, dR, dR1, this.sR, sh, tipR, c);
    this.stickPose(p, mb, 'L', aimL, dL, dL1, this.sL, sh, tipL, c);
    // Each strike as it lands: the cymbal swings, the head shivers.
    if (this.sR.i !== mb.lastR && this.sR.i >= 0 && this.sR.since < 0.1) this.host.struck(dR, 0.4 + 0.5 * plan.rAcc[this.sR.i]);
    if (this.sL.i !== mb.lastL && this.sL.i >= 0 && this.sL.since < 0.1) this.host.struck(dL, 0.4 + 0.5 * plan.lAcc[this.sL.i]);
    mb.lastR = this.sR.i;
    mb.lastL = this.sL.i;
    this.strike.t = c.T;
    this.strike.r = this.sR.h;
    this.strike.l = this.sL.h;
    this.strike.kick = kick;
    // Fingers round the sticks (the index and thumb the fulcrum, the back fingers wrapped).
    if (c.detail >= 1) {
      gripFingers(b, 'R', 0.95, STICK_FINGERS);
      gripFingers(b, 'L', 0.95, STICK_FINGERS);
    }
    // The sticks in his hands.
    const st = this.host.sticks;
    if (this.host.hideNpcSticks) st[0].visible = st[1].visible = false;
    else {
      if (!L.placeStick('R', st[0], tipR)) st[0].visible = false;
      if (!L.placeStick('L', st[1], tipL)) st[1].visible = false;
    }
    // The feet: the right on the kick pedal (heel up, the toe driving it down on each kick), the left on the hi-hat's.
    if (c.detail >= 1) {
      const kp = this.v[6],
        pole = this.v[7];
      const heel = 0.11;
      this.kit(PEDALS.kick.x - 0.02, 0.085 + heel * 0.35 + 0.05 * (1 - kick), PEDALS.kick.z - 0.1, kp);
      this.kit(-0.28, 0.9, 0.9, pole);
      L.leg('R', kp, pole, (-0.18 + 0.34 * kick) * w, left);
      this.kit(PEDALS.hat.x + 0.02, 0.09 + 0.03 * (1 - hat), PEDALS.hat.z - 0.1, kp);
      this.kit(0.5, 0.9, 0.9, pole);
      L.leg('L', kp, pole, (-0.1 + 0.2 * hat) * w, left);
    }
  }

  /**
   * A hand's fist (palm centre) to `fist` (world), the fingers along `fwd` and
   * the palm toward `palm` as near as a wrist allows: the arm reaches once,
   * then the hand is bent from the forearm as it came out toward what's
   * wanted, at most `bend` rad, and the arm reaches again (the fist exactly
   * there, the wrist never wrung).
   */
  private handTo(p: Person, L: Limbs, S: Side, fist: THREE.Vector3, fwd: THREE.Vector3, palm: THREE.Vector3, bend: number, c: Ctx, local: THREE.Vector3 | null = null) {
    // Twice: the arm to where the hand would go, then the hand bent from that forearm toward the wanted (at most `bend`).
    for (let pass = 0; pass < 2; pass++) {
      let f = fwd;
      if (L.hasForearm[S]) {
        const fa = L.forearm[S];
        const ang = Math.acos(THREE.MathUtils.clamp(fa.dot(fwd), -1, 1));
        if (ang > bend) {
          this.hq.setFromUnitVectors(fa, fwd);
          this.hq2.identity().slerp(this.hq, bend / ang);
          f = this.hb.copy(fa).applyQuaternion(this.hq2);
        }
      }
      if (!L.handQ(S, f, palm, this.q)) return;
      L.reach(S, local ? L.wristForPoint(fist, local, this.q, this.hw) : L.wristFor(S, fist, this.q, this.hw), pass ? this.q : null, c.dt);
      if (c.detail < 1) {
        L.reach(S, this.hw, this.q, 0);
        break;
      }
    }
    void p;
  }
  private hw = new THREE.Vector3();
  private hb = new THREE.Vector3();
  private hq = new THREE.Quaternion();
  private hq2 = new THREE.Quaternion();

  private drumOf(list: Uint8Array, i: number, dflt: number): number {
    return i >= 0 && i < list.length ? list[i] : dflt;
  }

  /**
   * One hand: the stick's tip over `aim` (kit frame; its drums d0 → d1),
   * `s.h` up off the surface; its fulcrum back toward his shoulder and up;
   * the hand turned to hold it, palm down and in; the arm to the hand.
   */
  private stickPose(p: Person, mb: Member, S: Side, aim: THREE.Vector3, d0: number, d1: number, s: { h: number; big: number; travel: number }, sh: number, tipOut: THREE.Vector3, c: Ctx) {
    const L = mb.limbs;
    const n = this.v[8].copy(NORMAL[d0]).lerp(NORMAL[d1], s.travel).normalize();
    // In the kit's frame: the tip, and the hand a fulcrum's length back from it toward his shoulder.
    const side = S === 'R' ? -1 : 1;
    const ax = side * 0.42,
      az = -0.1;
    const hx = aim.x - ax,
      hz = aim.z - az;
    const hl = Math.hypot(hx, hz) || 1;
    // The stick's slope at the strike: down to the drum from a hand a little above it, never above the shoulder.
    const gy = Math.min(aim.y + 0.11, sh - 0.04);
    const drop = THREE.MathUtils.clamp((gy - aim.y) / TIP, -0.6, 0.6);
    const flat = Math.sqrt(1 - drop * drop);
    // The lift: the wrist takes most of it (the stick rocks up about the fulcrum), the arm the rest (more for a big one).
    const h = s.h * c.w + (1 - c.w) * 0.15;
    const wristShare = 0.8 - 0.25 * THREE.MathUtils.clamp(s.big, 0, 1);
    const tip = this.v[9].set(aim.x + n.x * h, aim.y + n.y * h, aim.z + n.z * h);
    const gx0 = aim.x - (hx / hl) * TIP * flat,
      gz0 = aim.z - (hz / hl) * TIP * flat;
    const rise = Math.min(0.07, h * (1 - wristShare));
    const grip = this.v[10].set(gx0 - (hx / hl) * rise * 0.35, gy + rise, gz0 - (hz / hl) * rise * 0.35);
    // (Exactly a fulcrum's length from the tip, along the line from the grip.)
    const axis = this.v[2].copy(tip).sub(grip).normalize();
    grip.copy(tip).addScaledVector(axis, -TIP);
    // Into the world.
    tip.applyMatrix4(this.host.kitFrame);
    grip.applyMatrix4(this.host.kitFrame);
    axis.transformDirection(this.host.kitFrame);
    tipOut.copy(tip);
    // The arm: the elbow where a drummer's hangs (armik.ts chooses it, down by his side); the hand then
    // turned to hold the stick at its own angle in the fist, the hand straight on from that forearm (the
    // wrist bends only to rock the stick), and the arm reaching again for that hand.
    if (!L.hasForearm[S]) {
      const up = p.rig!.bones[`UpperArm${S}`];
      if (!up) return;
      const sc = p.rig!.root.scale.x;
      L.forearm[S].copy(grip).sub(up.getWorldPosition(this.v[3]).addScaledVector(UP, -0.25 * sc)).normalize();
    }
    if (!L.stickAlong(S, axis, L.forearm[S], this.q)) return;
    L.reach(S, L.wristFor(S, grip, this.q, this.v[6]), null, c.dt);
    if (!L.stickAlong(S, axis, L.forearm[S], this.q)) return;
    L.reach(S, L.wristFor(S, grip, this.q, this.v[6]), this.q, c.dt);
    void p;
  }

  // --- The guitarist ----------------------------------------------------------------------

  private guitarist(p: Person, mb: Member, m: SongMaps, plan: Plan, c: Ctx) {
    const rig = p.rig!,
      b = rig.bones,
      L = mb.limbs,
      g = this.g,
      w = c.w;
    const fwd = this.fwd,
      left = this.left;
    const sc = rig.root.scale.x;
    // The body: knees giving after each beat (feet planted), weight foot to foot, hips and shoulders against each other.
    if (c.detail >= 1) L.holdFeet();
    rig.root.position.y -= (0.028 * g.bob * c.energy + 0.008 * (1 + g.sway) * 0.5) * w * sc;
    rig.root.position.addScaledVector(left, 0.022 * g.shift * w * sc);
    rig.root.updateMatrixWorld(true);
    turnWorld(b.Hips, fwd, -0.045 * g.shift * w);
    turnWorld(b.Abdomen, fwd, 0.03 * g.shift * w);
    const lean = (0.07 + 0.05 * c.energy + 0.035 * g.bob) * w;
    turnWorld(b.Abdomen, left, lean * 0.6);
    turnWorld(b.Torso ?? b.Chest, left, lean * 0.4 + 0.01 * g.breathe);
    turnWorld(b.Chest, UP, (0.05 * g.sway - 0.06) * w);
    turnWorld(b.Neck, left, (0.08 * g.nod * c.energy - 0.25 * lean) * w);
    rig.root.updateMatrixWorld(true);
    if (c.detail >= 1) L.plantFeet(fwd);
    L.frame(p.yaw);
    // The guitar on her: against her belly, moving with her (a little behind her chest's sway), the strum rocking it.
    strumAt(plan.strum, c.T, this.strum);
    // Her strums set the strings shimmering (the sound is the recording's).
    if (this.strum.k !== mb.lastStrum) {
      if (mb.lastStrum >= 0 && this.strum.sound && w > 0.5 && c.detail >= 1) for (let k = 0; k < 6; k++) this.host.pluckString(k, 0.35 + 0.35 * c.energy);
      mb.lastStrum = this.strum.k;
    }
    const belly = (b.Abdomen ?? b.Hips)!.getWorldPosition(this.v[0]);
    guitarOn(belly, p.yaw - 0.06 * w + 0.03 * g.sway * w, lean * 0.85, 0.02 * this.strum.y * w, sc, this.m, this.v);
    this.host.guitar.matrix.copy(this.m);
    this.host.guitar.matrixWorldNeedsUpdate = true;
    this.host.guitar.visible = true;
    const ax = this.v[1],
      ay = this.v[3],
      az = this.v[2],
      body = this.v[0];
    // The chord: its place on the neck, the hand there a moment before the change (gliding, fingers lifting as it goes).
    const bi = Math.max(0, Math.min(m.chord.length - 1, Math.floor((c.T + 0.16) / c.beat)));
    chordOn(m.chord[bi], plan.key, this.chord);
    chordShape(this.chord.root, this.chord.minor, mb.nextShape);
    const want = handFret(mb.nextShape);
    const was = mb.fret;
    mb.fret = follow(mb.fret, mb.fretV, want, 26, c.dt);
    const moving = Math.min(1, Math.abs(mb.fretV.v) / 6);
    if (Math.abs(mb.fret - want) < 0.4) for (let i = 0; i < 5; i++) mb.shape.curl[i] = mb.nextShape.curl[i];
    void was;
    // Fretting hand: palm under the neck (thumb behind it), fingers round over the fretboard.
    const x = GUITAR.neck.x1 - fretDist(mb.fret);
    const fist = this.v[4].copy(body).addScaledVector(ax, x).addScaledVector(ay, -0.045).addScaledVector(az, 0.004);
    const fF = this.v[5].copy(az).multiplyScalar(0.9).addScaledVector(ay, 0.35).addScaledVector(ax, 0.12).normalize();
    const fP = this.v[6].copy(ay).multiplyScalar(0.95).addScaledVector(az, -0.32).normalize();
    this.handTo(p, L, 'L', fist, fF, fP, 0.75, c);
    // Picking hand: the pick through the strings over the pickups, down on the eighths and up on the ands.
    const A = 0.05 + 0.012 * c.energy;
    const sy = this.strum.y * A;
    const pick = this.v[8]
      .copy(body)
      .addScaledVector(ax, -0.035 - 0.012 * this.strum.y)
      .addScaledVector(ay, sy)
      .addScaledVector(az, 0.034 + 0.026 * (1 - this.strum.near) + 0.012 * this.strum.y * this.strum.y);
    // (Where the pick is in her hand: between the thumb's tip and the index's side, measured once her fingers hold it.)
    const pfist = mb.pickSet ? pick : this.v[9].copy(pick).addScaledVector(az, 0.03).addScaledVector(ay, 0.03).addScaledVector(ax, -0.01);
    const roll = (this.strum.down ? 1 : -1) * 0.22 * Math.sin(Math.PI * this.strum.u);
    const pF = this.v[10].copy(ay).multiplyScalar(-0.75).addScaledVector(az, -0.5).addScaledVector(ax, -0.25 + roll * 0.4).normalize();
    const pP = this.v[11].copy(az).multiplyScalar(-0.6).addScaledVector(ax, 0.75).addScaledVector(ay, roll).normalize();
    this.handTo(p, L, 'R', pfist, pF, pP, 0.8, c, mb.pickSet ? mb.pick : null);
    if (c.detail >= 2) {
      // The fretting fingers in the chord's shape (lifting while the hand slides), the pick between thumb and index.
      for (let i = 0; i < 5; i++) this.per[i] = mb.shape.curl[i] * (1 - 0.6 * moving);
      gripFingers(b, 'L', 1, this.per);
      gripFingers(b, 'R', 1, PICK_FINGERS);
      if (!mb.pickSet && b.Thumb3R && b.Thumb2R && b.Index3R) {
        const t3 = b.Thumb3R.getWorldPosition(this.v[9]),
          t2 = b.Thumb2R.getWorldPosition(this.v[10]);
        const tipAt = this.v[11].copy(t3).addScaledVector(t2.sub(t3).negate(), 0.7);
        tipAt.lerp(b.Index3R.getWorldPosition(this.v[10]), 0.3);
        mb.pickSet = L.onHand('R', tipAt, mb.pick);
      }
    }
  }

  // --- The keys player -----------------------------------------------------------------------

  private keysPlayer(p: Person, mb: Member, m: SongMaps, plan: Plan, c: Ctx) {
    const rig = p.rig!,
      b = rig.bones,
      L = mb.limbs,
      g = this.g,
      w = c.w;
    const fwd = this.fwd,
      left = this.left;
    const sc = rig.root.scale.x;
    if (c.detail >= 1) L.holdFeet();
    rig.root.position.y -= 0.018 * g.bob * c.energy * w * sc;
    rig.root.position.addScaledVector(left, 0.015 * g.sway * w * sc);
    rig.root.updateMatrixWorld(true);
    // Leaning over the keys, swaying with the phrase.
    const lean = (0.16 + 0.03 * g.bob) * w;
    turnWorld(b.Abdomen, left, lean * 0.55);
    turnWorld(b.Torso ?? b.Chest, left, lean * 0.45 + 0.01 * g.breathe);
    turnWorld(b.Abdomen, fwd, 0.04 * g.sway * w);
    turnWorld(b.Neck, left, (0.1 + 0.06 * g.nod * c.energy) * w);
    rig.root.updateMatrixWorld(true);
    if (c.detail >= 1) L.plantFeet(fwd);
    L.frame(p.yaw);
    this.host.keyFrame.updateMatrixWorld(true);
    const keys = this.host.npcKeys;
    keys.fill(-1);
    // Left hand: the chord (nearest inversion), struck on each change and bar.
    const ci = lastIndex(plan.chords, c.T + 0.05);
    const cb = Math.max(0, Math.min(m.chord.length - 1, Math.round((ci >= 0 ? plan.chords[ci] : 0) / c.beat)));
    chordOn(m.chord[cb], plan.key, this.chord);
    const near = (mb.triad[0] + mb.triad[1] + mb.triad[2]) / 3;
    keysVoicing(this.chord.root, this.chord.minor, near, mb.triad);
    stroke(plan.chords, null, c.T, this.sL);
    const liftL = Math.min(0.03, this.sL.h * 0.22);
    const lx = (KEY_LAYOUT[mb.triad[0] - LOW].x + KEY_LAYOUT[mb.triad[2] - LOW].x) / 2 - STAGE_KEYS_MID;
    mb.lx = follow(mb.lx, mb.lxV, lx, 22, c.dt);
    const pressL = liftL < 0.004 ? 1 : 0;
    // Right hand: the synths' notes over the chord, a finger each, the hand moving only when one's out of reach.
    const ri = lastIndex(m.keys, c.T + 0.03);
    const note = keysNote(this.chord.root, this.chord.minor, ri);
    stroke(m.keys, null, c.T, this.sR);
    const liftR = Math.min(0.025, this.sR.h * 0.2);
    const nx = KEY_LAYOUT[note - LOW].x - STAGE_KEYS_MID;
    const span = 0.035;
    let cx = mb.rx;
    if (nx > cx + span) cx = nx - span * 0.6;
    else if (nx < cx - span) cx = nx + span * 0.6;
    mb.rx = follow(mb.rx, mb.rxV, cx, 18, c.dt);
    const pressR = liftR < 0.004 ? 1 : 0;
    // The hands: fingertips a few centimetres in on the keys, the palm behind and over them, wrists relaxed.
    for (const S of ['L', 'R'] as const) {
      const x = S === 'L' ? mb.lx : mb.rx;
      const lift = S === 'L' ? liftL : liftR;
      const kf = this.host.keyFrame.matrixWorld;
      const fist = this.v[0].set(x, 0.045 + lift, 0.035).applyMatrix4(kf);
      // Fingers ahead into the keys and down; the palm down, the hand turned out a touch (the little finger lower).
      const fF = this.v[1].set(0, -0.42, -1).transformDirection(kf);
      const fP = this.v[2].set((S === 'L' ? 1 : -1) * 0.12, -1, 0.15).transformDirection(kf);
      this.handTo(p, L, S, fist, fF, fP, 0.6, c);
    }
    // Fingers: the left's three on the chord (thumb on top, pinky at the bottom), the right's one on its note.
    if (c.detail >= 2) {
      const pl = pressL ? 1 : 0.4;
      const per = this.per;
      per[0] = 0.35;
      per[1] = 0.5 * pl + 0.2;
      per[2] = 0.3;
      per[3] = 0.5 * pl + 0.2;
      per[4] = 0.45 * pl + 0.25;
      gripFingers(b, 'L', 1, this.per);
      // Which of the right hand's fingers: by where the note is in the hand (thumb low, little finger high).
      const off = (nx - mb.rx) / span;
      const fi = THREE.MathUtils.clamp(Math.round((off + 1) * 2), 0, 4);
      per[0] = 0.28;
      per[1] = per[2] = per[3] = per[4] = 0.3;
      per[RH_ORDER[fi]] = 0.3 + 0.35 * (1 - smooth(liftR / 0.02));
      gripFingers(b, 'R', 1, this.per);
    }
    // The keys under them go down.
    if (pressL && w > 0.5) for (let i = 0; i < 3; i++) keys[i] = mb.triad[i];
    if (pressR && w > 0.5) keys[5] = note;
  }
}

/** The stage keyboard's middle in pianokeys' frame (band.ts STAGE_KEYS_X), kept here to avoid an import cycle. */
export let STAGE_KEYS_MID = 0;
export function setKeysMid(x: number) {
  STAGE_KEYS_MID = x;
}

/** How the guitar hangs on a player: the neck up this much (rad) from level, and forward this much from straight out to the side. */
export const HANG = { up: 0.55, forward: 0.28, faceUp: 0.12 };

/**
 * The guitar's frame on someone whose belly is at `belly` (world) facing
 * `yaw`, leaning forward `lean` (rad), rocked `roll` (rad) by the strum, at
 * size `sc`: its back against their belly a touch to their right, the neck
 * up and out to their left. `tmp`[0..3]: the body's centre, x along the
 * neck, z out of the top, y across the strings.
 */
export function guitarOn(belly: THREE.Vector3, yaw: number, lean: number, roll: number, sc: number, out: THREE.Matrix4, tmp: THREE.Vector3[]) {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  const lx = fz,
    lz = -fx;
  const cu = Math.cos(HANG.up),
    su = Math.sin(HANG.up),
    cf = Math.cos(HANG.forward),
    sf = Math.sin(HANG.forward);
  const ax = tmp[1].set((lx * cf + fx * sf) * cu, su, (lz * cf + fz * sf) * cu);
  const az = tmp[2].set(fx * cf - lx * sf, Math.sin(HANG.faceUp), fz * cf - lz * sf);
  az.addScaledVector(ax, -az.dot(ax)).normalize();
  // Leaning forward tips it with her (about her side axis); the strum rocks it about the neck.
  if (lean) {
    _ax.set(lx, 0, lz);
    ax.applyAxisAngle(_ax, lean);
    az.applyAxisAngle(_ax, lean);
  }
  if (roll) az.applyAxisAngle(ax, roll);
  const ay = tmp[3].crossVectors(az, ax).normalize();
  const c = tmp[0].copy(belly).addScaledVector(az, 0.14 * sc).addScaledVector(_ax.set(lx, 0, lz), -0.07 * sc);
  c.y -= 0.06 * sc;
  out.makeBasis(ax, ay, az).setPosition(c);
  return out;
}
const _ax = new THREE.Vector3();

void KITN;
