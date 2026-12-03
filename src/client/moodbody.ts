import * as THREE from 'three';
import { moodBand, type MoodBand } from './mood';
import { orientHand, reach } from './net/embody';
import type { Person } from './people';
import { Presence } from './presence';

/**
 * Their mood with you (mood.ts), readable from across the floor: body
 * language scaled by the band, on top of the face (faces.ts smile / frown).
 *
 *  - Unhappy (1–3), standing near you (within `near`): arms crossed or hands
 *    on hips (one hand on a hip while holding a drink or a phone), the chest
 *    turned a shoulder away from you, a short annoyed shake of the head as you
 *    come up, and a step back when you get within `tooClose`. Staff stay
 *    professional: no crossed arms, only a cooler half-turn and the frown.
 *  - Happy (8–10): open posture (chest up a touch), a wave when you come
 *    within `waveAt` and look at them (once per approach: presence.ts, so a
 *    step back, a lean or a look away isn't a new approach), a beaming smile
 *    with it, more nods while you talk with them, and now and then a recorded
 *    laugh (laughs.ts: only with a take of their own).
 *  - Neutral (4–7): nothing added.
 *
 * Pure selection (`moodBodyPose`, `moodCues`: tests/moodbody.test.ts), the
 * per-frame driver (`MoodBody`, main.ts) that writes the person's posture
 * weights and starts the one-off cues, and the pose itself (`applyMoodPose`,
 * people.ts), done in the world's frame with two-bone IK and world-axis turns
 * from the clip's own pose every frame (clipbase.ts: nothing accumulates; a
 * local rotateX on an arm bone swings it sideways on most models).
 */
export const MOOD_BODY = {
  /** Unhappy posture within this (m). */
  near: 3.5,
  /** Closer than this (m): they step back from you. */
  tooClose: 1.0,
  stepDist: 0.4,
  /** Seconds between two steps back. */
  stepGap: 4,
  /** Coming within this (m): the annoyed head shake (at most every `shakeGap` s). */
  shakeAt: 2.2,
  shakeGap: 9,
  /** Chest turned this far away from you (rad); staff half of it. */
  turn: 0.4,
  /** Happy: a wave when you come within this (m) looking at them (within `waveLook` rad of the middle of your view). */
  waveAt: 3.0,
  waveLook: 0.35,
  waveGap: 25,
  /**
   * Gone further than this (m) for `goneFor` s in a row, and away `rewave` s in all: the next
   * approach may get a wave again (presence.ts; a step back or a lean isn't leaving).
   */
  resetAt: 5,
  goneFor: 8,
  rewave: 45,
  /** In conversation: a nod every this many seconds (while they're listening), a laugh now and then. */
  nodGap: [4, 7] as const,
  laughGap: [14, 22] as const,
  laughChance: 0.35,
  /** The beaming smile with a wave or a rise to happy (s). */
  beamT: 2.2,
  /** The head shake (s). */
  shakeT: 0.9,
  /** Only people this close (m) are looked at each frame. */
  range: 6,
};

export type MoodArms = 'cross' | 'hips' | 'none';

export interface MoodBodyIn {
  mood: number;
  /** Floor distance to you (m). */
  dist: number;
  /** Staff (bartender, waiter, croupier, security): professional, no crossed arms. */
  staff: boolean;
  prop: 'none' | 'glass' | 'phone';
  /** 0..1, stable per person (cross or hips). */
  seed: number;
  /** Where you are from where they face (rad, + to their left: yaw grows that way). */
  rel: number;
  /** Seated, fighting, walking, performing, busy at work: no posture. */
  busy: boolean;
}

export interface MoodBodyPose {
  band: MoodBand;
  arms: MoodArms;
  /** The chest's turn about the world's up (rad, + to their left). */
  turn: number;
  /** Happy: open posture 0..1. */
  open: number;
}

/** The standing posture their mood gives them, here and now. */
export function moodBodyPose(i: MoodBodyIn): MoodBodyPose {
  const band = moodBand(i.mood);
  if (band === 'unhappy' && i.dist < MOOD_BODY.near && !i.busy) {
    const arms: MoodArms = i.staff ? 'none' : i.prop !== 'none' ? 'hips' : i.seed < 0.5 ? 'cross' : 'hips';
    // A shoulder to you: turned away from the side you're on (straight in front: their own way).
    const away = Math.abs(i.rel) < 0.15 ? (i.seed < 0.5 ? 1 : -1) : -Math.sign(i.rel);
    // Deeper in the band, a little more of it (1: the most).
    const k = 0.75 + 0.125 * (3 - Math.max(1, Math.min(3, i.mood)));
    return { band, arms, turn: away * MOOD_BODY.turn * k * (i.staff ? 0.5 : 1), open: 0 };
  }
  if (band === 'happy' && i.dist < MOOD_BODY.near + 0.5 && !i.busy) return { band, arms: 'none', turn: 0, open: 1 };
  return { band, arms: 'none', turn: 0, open: 0 };
}

export interface MoodCueIn {
  band: MoodBand;
  dist: number;
  /** Last frame's distance (m). */
  prevDist: number;
  /** You're looking at them (they're near the middle of your view). */
  looking: boolean;
  /** You're talking with them (a conversation, or they're answering you). */
  talking: boolean;
  /** They're saying something themselves. */
  speaking: boolean;
  busy: boolean;
  staff: boolean;
  now: number;
}

export interface MoodCueState {
  stepAt: number;
  shakeAt: number;
  wavedAt: number;
  /** You walking up to them and away (presence.ts): a wave is due once per real approach. */
  near: Presence;
  nodAt: number;
  laughAt: number;
  /** Talking with you last frame. */
  talking: boolean;
}

export const freshCueState = (): MoodCueState => ({
  stepAt: -1e9,
  shakeAt: -1e9,
  wavedAt: -1e9,
  near: new Presence({ enter: MOOD_BODY.waveAt, leave: MOOD_BODY.resetAt, leaveAfter: MOOD_BODY.goneFor, regreet: MOOD_BODY.rewave, settle: 0, brief: false }),
  nodAt: 0,
  laughAt: 0,
  talking: false,
});

export interface MoodCues {
  wave?: boolean;
  shake?: boolean;
  stepBack?: boolean;
  nod?: boolean;
  laugh?: boolean;
}

const between = (r: () => number, [a, b]: readonly [number, number]) => a + (b - a) * r();

/** The one-off things their mood makes them do now (updates `s`). */
export function moodCues(i: MoodCueIn, s: MoodCueState, r: () => number = Math.random): MoodCues {
  const out: MoodCues = {};
  const B = MOOD_BODY;
  s.near.update(i.now, i.dist);
  if (i.talking && !s.talking) {
    s.nodAt = i.now + between(r, B.nodGap) * 0.5;
    s.laughAt = i.now + between(r, B.laughGap) * 0.5;
  }
  s.talking = i.talking;
  if (i.band === 'unhappy') {
    if (i.busy) return out;
    if (i.dist < B.tooClose && !i.staff && i.now - s.stepAt >= B.stepGap) {
      s.stepAt = i.now;
      out.stepBack = true;
    }
    const came = i.dist < B.shakeAt && (i.prevDist >= B.shakeAt || out.stepBack);
    if (came && i.now - s.shakeAt >= B.shakeGap && !i.speaking) {
      s.shakeAt = i.now;
      out.shake = true;
    }
    return out;
  }
  if (i.band !== 'happy') return out;
  if (s.near.due() === 'full' && !i.busy && !i.talking && i.looking && i.dist < B.waveAt && i.now - s.wavedAt >= B.waveGap) {
    s.near.greeted('full', i.now);
    s.wavedAt = i.now;
    out.wave = true;
  }
  if (i.talking && !i.speaking) {
    if (i.now >= s.nodAt) {
      s.nodAt = i.now + between(r, B.nodGap);
      out.nod = true;
    }
    if (i.now >= s.laughAt) {
      s.laughAt = i.now + between(r, B.laughGap);
      if (r() < B.laughChance) out.laugh = true;
    }
  }
  return out;
}

const STAFF = new Set(['bartender', 'waiter', 'croupier', 'guard', 'pianist']);

export interface MoodBodyDeps {
  people(): readonly Person[];
  /** Their mood, or null (no mood: your crew, friends, performers). */
  mood(p: Person): number | null;
  feet(): THREE.Vector3;
  /** Where you're looking (flat). */
  forward(): THREE.Vector3;
  now(): number;
  /** You're talking with them (the conversation's partner, or they're answering you). */
  talkingWith(p: Person): boolean;
  speaking(p: Person): boolean;
  /** A step back from you (bodies.ts). */
  stepBack(p: Person, fromX: number, fromZ: number, dist: number): void;
  /** Their recorded laugh (false: none). */
  laugh(p: Person): boolean;
}

/** The per-frame driver: posture weights onto each person near you, and the cues. */
export class MoodBody {
  private st = new WeakMap<Person, MoodCueState>();
  private prev = new WeakMap<Person, number>();
  /** Cues started (tests, debugging). */
  readonly stats = { wave: 0, shake: 0, stepBack: 0, nod: 0, laugh: 0 };
  /** The last cue per kind: who and when (debugging). */
  readonly last: Partial<Record<keyof MoodCues, { uid: number; at: number }>> = {};

  constructor(private d: MoodBodyDeps) {}

  update(dt: number) {
    const f = this.d.feet();
    const fw = this.d.forward();
    const fl = Math.hypot(fw.x, fw.z) || 1;
    const now = this.d.now();
    const k = Math.min(1, dt * 4);
    const R = MOOD_BODY.range;
    for (const p of this.d.people()) {
      const dx = p.pos.x - f.x,
        dz = p.pos.z - f.z;
      const mood = Math.abs(dx) < R && Math.abs(dz) < R ? this.d.mood(p) : null;
      if (mood === null) {
        // Out of range: still walking away from them (a wave due again only after a real absence).
        this.st.get(p)?.near.update(now, Math.hypot(dx, dz));
        // Out of range (or no mood): back to their own posture.
        if (p.moodArms > 0.001 || Math.abs(p.moodTurn) > 0.001 || p.moodOpen > 0.001) {
          p.moodArms += (0 - p.moodArms) * k;
          p.moodTurn += (0 - p.moodTurn) * k;
          p.moodOpen += (0 - p.moodOpen) * k;
        }
        continue;
      }
      const dist = Math.hypot(dx, dz);
      const staff = STAFF.has(p.role);
      const busy = p.seated || !!p.fight || !!p.performer || !!p.show || p.driven || p.moving > 0.3 || p.lie > 0 || p.swimHead !== null || (staff && p.role !== 'waiter' && p.role !== 'guard');
      // You, from where they face (+: to their left).
      const toYou = Math.atan2(-dx, -dz);
      let rel = toYou - p.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      const pose = moodBodyPose({ mood, dist, staff, prop: p.prop, seed: ((p.uid * 0.6180339) % 1 + 1) % 1, rel, busy });
      const wantArms = pose.arms === 'none' ? 0 : 1;
      if (pose.arms !== 'none' && p.moodArms < 0.05) p.moodArmsKind = pose.arms;
      p.moodArms += (wantArms - p.moodArms) * k;
      p.moodTurn += (pose.turn - p.moodTurn) * k;
      p.moodOpen += (pose.open - p.moodOpen) * k;
      // The cues.
      let s = this.st.get(p);
      if (!s) this.st.set(p, (s = freshCueState()));
      const prev = this.prev.get(p) ?? dist;
      this.prev.set(p, dist);
      const cos = dist > 0.05 ? (dx * fw.x + dz * fw.z) / (dist * fl) : 1;
      const looking = Math.acos(Math.max(-1, Math.min(1, cos))) < MOOD_BODY.waveLook;
      const talking = this.d.talkingWith(p);
      const cues = moodCues({ band: pose.band, dist, prevDist: prev, looking, talking, speaking: this.d.speaking(p), busy: busy && !talking, staff, now }, s);
      if (cues.stepBack && dist > 0.05) {
        this.d.stepBack(p, f.x, f.z, MOOD_BODY.stepDist);
        p.angry = Math.max(p.angry, 0.6);
        this.mark('stepBack', p, now);
      }
      if (cues.shake) {
        p.shakeT = MOOD_BODY.shakeT;
        p.angry = Math.max(p.angry, 0.55);
        p.attendUntil = Math.max(p.attendUntil, now + 1.5);
        this.mark('shake', p, now);
      }
      if (cues.wave) {
        p.waveT = Math.max(p.waveT, 1.6);
        p.beamT = Math.max(p.beamT, MOOD_BODY.beamT);
        p.attendUntil = Math.max(p.attendUntil, now + 2);
        this.mark('wave', p, now);
      }
      if (cues.nod) {
        p.nodT = Math.max(p.nodT, 0.9);
        this.mark('nod', p, now);
      }
      if (cues.laugh && this.d.laugh(p)) this.mark('laugh', p, now);
    }
  }

  private mark(k: keyof MoodCues, p: Person, at: number) {
    this.stats[k]++;
    this.last[k] = { uid: p.uid, at };
  }
}

// ---------------------------------------------------------------------------
// The pose (people.ts, after the clips and the social overlays)
// ---------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);
const _sl = new THREE.Vector3();
const _sr = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _t = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _left = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _hf = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

/** A bone turned by `a` about a world axis (from wherever the clip left it this frame). */
function worldTurn(bone: THREE.Object3D | undefined, axis: THREE.Vector3, a: number) {
  if (!bone?.parent || Math.abs(a) < 1e-4) return;
  bone.parent.getWorldQuaternion(_pq);
  _q.setFromAxisAngle(axis, a);
  // world' = R * world  =>  local' = parent^-1 * R * parent * local.
  bone.quaternion.premultiply(_pq.clone().invert().multiply(_q).multiply(_pq)).normalize();
  bone.updateMatrixWorld(true);
}

/**
 * Their mood's posture on top of this frame's clip pose: the chest turned a
 * shoulder away (`moodTurn`), arms crossed or hands on hips (`moodArms`), an
 * open, lifted chest (`moodOpen`), and the head shake (`shakeT`). `still`:
 * 1 standing, 0 walking (it fades out on the move).
 */
export function applyMoodPose(p: Person, still: number) {
  const rig = p.rig;
  if (!rig) return;
  const b = rig.bones as Record<string, THREE.Object3D | undefined>;
  const chest = b['Chest'] ?? b['Spine1'] ?? b['Spine'] ?? b['Abdomen'];
  const yaw = p.yaw;
  _left.set(Math.cos(yaw), 0, -Math.sin(yaw));
  _fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
  if (Math.abs(p.moodTurn) > 0.005) worldTurn(chest, UP, p.moodTurn * still);
  if (p.moodOpen > 0.01) {
    // Chest up and shoulders back a touch (a tilt back about their side axis), chin up a hair.
    worldTurn(chest, _left, -0.06 * p.moodOpen * still);
    worldTurn(b.Head, _left, -0.04 * p.moodOpen * still);
  }
  const w = p.moodArms * still;
  if (w > 0.01) {
    rig.root.updateMatrixWorld(true);
    const uL = b['UpperArmL'],
      uR = b['UpperArmR'];
    if (uL && uR) {
      uL.getWorldPosition(_sl);
      uR.getWorldPosition(_sr);
      _mid.addVectors(_sl, _sr).multiplyScalar(0.5);
      // Everything in shoulder widths (models and heights differ).
      const u = Math.max(0.6, Math.min(1.6, _sl.distanceTo(_sr) / 0.34));
      const holds = p.prop !== 'none';
      for (const [side, dir] of [
        ['L', 1],
        ['R', -1],
      ] as const) {
        // A drink or a phone stays in the right hand: only the left goes to its hip.
        if (side === 'R' && holds) continue;
        const up = b[`UpperArm${side}`],
          lo = b[`LowerArm${side}`],
          end = b[`Wrist${side}`] ?? b[`Hand${side}`];
        if (!up || !lo || !end) continue;
        const S = side === 'L' ? _sl : _sr;
        if (p.moodArmsKind === 'cross' && !holds) {
          // Folded: each wrist just past the middle, in front of the lower chest, the hand tucked back
          // against the other arm (fingers toward the body, not sticking out); the right arm over the left.
          const over = side === 'R' ? 0.025 : 0;
          _t.copy(_mid)
            .addScaledVector(UP, (-0.25 + over) * u)
            .addScaledVector(_fwd, (0.19 + over * 1.5) * u)
            .addScaledVector(_left, -dir * 0.03 * u);
          _pole.copy(S)
            .addScaledVector(_left, dir * 0.3 * u)
            .addScaledVector(UP, -0.4 * u)
            .addScaledVector(_fwd, 0.12 * u);
          reach(up, lo, end, _t, _pole, w);
          _hf.copy(_left).multiplyScalar(-dir * 0.55).addScaledVector(_fwd, -0.8).normalize();
          orientHand(b as Record<string, THREE.Object3D>, side, _hf, UP, w * 0.9);
        } else {
          // A hand on the hip: at the waist's side, the elbow out and back.
          _t.copy(S)
            .addScaledVector(UP, -0.42 * u)
            .addScaledVector(_left, -dir * 0.02 * u)
            .addScaledVector(_fwd, -0.01 * u);
          _pole.copy(S)
            .addScaledVector(_left, dir * 0.45 * u)
            .addScaledVector(UP, -0.18 * u)
            .addScaledVector(_fwd, -0.2 * u);
          reach(up, lo, end, _t, _pole, w);
          _hf.set(0, -1, 0);
          orientHand(b as Record<string, THREE.Object3D>, side, _hf, _left.clone().multiplyScalar(-dir), w * 0.7);
        }
      }
    }
  }
  if (p.shakeT > 0) {
    // A short "no" of the head: three swings, dying away.
    const k = 1 - p.shakeT / MOOD_BODY.shakeT;
    const a = Math.sin(k * Math.PI * 3) * 0.28 * (1 - k * 0.6);
    worldTurn(b.Neck, UP, a * 0.35);
    worldTurn(b.Head, UP, a * 0.65);
  }
}
