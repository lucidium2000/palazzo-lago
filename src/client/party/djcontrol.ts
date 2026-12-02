import * as THREE from 'three';
import type { Sound } from '../audio';
import type { Hands } from '../hands';
import type { Interaction } from '../interaction';
import { cheersAlong, type Crowd, type Person } from '../people';
import { atParty, hashKey, seededCheer } from './crowdseed';
import { DJ, STAGE } from '../areas/pool';
import { replyPrompt } from '../replyhud';
import type { Beat } from './beat';
import type { Move } from './dance';
import { packDj, unpackDj, type DjWire } from './deckwire';
import { DESK_GESTURES, DeskGesture, DjBrain, IDLE_DJ, MOVE_GESTURE, SwayTrack, caughtOn, djController, isDrunkGuy, mirrorOf, respond, traits, type DjPose, type DjState, type Traits } from './djcrowd';
import { DJ_GESTURES, GestureReader, type DjGesture, type GestureOut, type HandIn } from './djgesture';
import type { ConcertHype } from './hype';
import type { PartyLights } from './lights';

/**
 * You're the DJ: up on the booth (at the decks, or anywhere on the booth's
 * end of the riser) your arms drive the crowd (djgesture.ts reads them,
 * djcrowd.ts says what the crowd does). On a screen the keys 1-7 (or the
 * gesture bar along the bottom, or the party moves on J) stand in for your
 * arms. Only one player at a time is the DJ (whoever's at the decks, then the
 * smaller id); what they're doing goes to the room as `dj` in their state, so
 * everyone sees the same crowd follow the same DJ and hears it answer.
 *
 * Who follows: the dancers on the DJ's floor and her audience (party/index.ts
 * poses them with poseFor), the fans at the back of her crowd, and anyone
 * else around cheering along (crowdseed.ts, seeded: never the performers, staff at work,
 * swimmers or your friends' avatars).
 */

/** Where the booth's crowd is (its sound): the DJ's floor in front of the booth. */
const FLOOR_AT = new THREE.Vector3(DJ.x - 1, 1.5, DJ.z + 6);
/** People this far from the booth (and in front of it) can see the DJ. */
const SEE = 26;
/** A friend's sway reaches us this much later than it happened (s): we read it this far back. */
const REMOTE_BEHIND = 0.3;

export interface DjControlDeps {
  camera: THREE.Camera;
  sound: Sound;
  crowd: Crowd;
  hype: ConcertHype;
  lights: PartyLights;
  hands?: Hands;
  interaction?: Interaction;
  /** The room's wall clock (s: roomclock.ts), so gesture times mean the same on every machine. */
  now?: () => number;
}

export interface DjFrame {
  beat: Beat;
  /** The music's tempo now. */
  bpm: number;
  feet: THREE.Vector3;
  xr: boolean;
  atDecks: boolean;
  deskMove: Move | null;
  presence: number;
  /** Friends' states (session.friendStates()) and your id in the room (null: solo). */
  friends: readonly { id: string; state: { dj?: unknown; dk?: unknown } }[];
  selfId: string | null;
}

/** On the booth's end of the riser (behind the decks, or anywhere up there by them). */
export function onBooth(feet: THREE.Vector3): boolean {
  return feet.y > STAGE.y - 0.25 && feet.x > STAGE.x1 - 0.2 && feet.x < DJ.x + 3.1 && feet.z > STAGE.z0 - 0.1 && feet.z < STAGE.z1 + 0.25;
}

export class DjControl {
  /** You're up on the booth, and you're the one driving the crowd. */
  booth = false;
  local = false;
  /** The DJ's state as the crowd follows it (yours, a friend's, or idle). */
  state: DjState = { ...IDLE_DJ };
  /** Who's driving ('me', a friend's id, or null). */
  who: string | null = null;
  /** 0..1: the crowd hushed ("get down"). */
  quiet = 0;
  /** What you're doing with your arms (the reader's output), for the curious. */
  read: GestureOut | null = null;
  /** Your crowd control on the wire, while you're on the booth. */
  wire: number[] | undefined;
  /** The screen's chosen gesture (keys 1-7, the gesture bar). */
  deskPick: DjGesture = 'none';

  private reader = new GestureReader();
  private desk = new DeskGesture();
  private brain = new DjBrain();
  private mine = new SwayTrack();
  private theirs = new SwayTrack();
  private theirWho = '';
  private traits = new Map<Person, Traits>();
  private time = 0;
  private now = 0;
  private active = false;
  private prev: DjState = { ...IDLE_DJ };
  private prevSection = NaN;
  private swellIn = 0;
  private roarAt = -Infinity;
  private heyAt = -Infinity;
  private bar: HTMLDivElement | null = null;
  private barSig = '';
  private l: HandIn = { x: 0, y: 0, z: 0 };
  private r: HandIn = { x: 0, y: 0, z: 0 };
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  /** What the crowd's done (for the curious: window.casino.party.dj). */
  readonly log: string[] = [];

  constructor(private d: DjControlDeps) {
    addEventListener('keydown', (e) => {
      if (!this.booth || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (replyPrompt.up) return; // (1-3 answer someone)
      const m = e.code.match(/^Digit([1-7])$/);
      if (!m) return;
      this.pick(DESK_GESTURES[Number(m[1]) - 1].g);
    });
  }

  /** The screen's gesture: pick one (again to stop). */
  pick(g: DjGesture) {
    this.deskPick = this.deskPick === g ? 'none' : g;
  }

  private note(what: string) {
    this.log.push(what);
    if (this.log.length > 24) this.log.shift();
  }

  update(dt: number, f: DjFrame) {
    this.time += dt;
    const wall = (this.now = this.d.now?.() ?? Date.now() / 1000);
    const booth = f.atDecks || onBooth(f.feet);
    if (!booth && this.booth) {
      this.reader.reset();
      this.brain.reset();
      this.mine.clear();
      this.deskPick = 'none';
    }
    this.booth = booth;

    // Your arms (or the screen's pick), while you're up there.
    if (booth) {
      let g: GestureOut;
      const head = this.d.camera.getWorldPosition(this.v);
      const dir = this.d.camera.getWorldDirection(this.v2);
      const yaw = Math.atan2(dir.x, dir.z);
      if (f.xr && this.d.hands) g = this.reader.update({ t: this.time, head, yaw, l: this.hand('left', this.l), r: this.hand('right', this.r) });
      else {
        const pick = this.deskPick !== 'none' ? this.deskPick : f.deskMove ? (MOVE_GESTURE[f.deskMove] ?? 'none') : 'none';
        const beatLen = 60 / Math.max(60, f.bpm || 120);
        g = this.desk.update(pick, this.time, f.beat.beats, beatLen, yaw);
      }
      this.read = g;
      this.brain.update(g, wall, dt);
      this.mine.push(wall, g.sway);
      const s = this.brain.state;
      this.wire = packDj({ ...s, g: DJ_GESTURES.indexOf(s.g) }, g.sway, wall);
    } else {
      this.read = null;
      this.wire = undefined;
    }

    // Who's driving: you, a friend up there, or nobody.
    const fr = f.friends.map(({ id, state }) => ({ id, dj: unpackDj(state.dj), decks: Array.isArray(state.dk) }));
    const me = f.selfId ?? 'me';
    const who = djController(
      { id: me, booth, decks: f.atDecks },
      fr.map((x) => ({ id: x.id, booth: !!x.dj, decks: x.decks && !!x.dj })),
    );
    this.who = who === me ? 'me' : who;
    this.local = who === me && booth;
    let swayAt: (t: number) => number;
    if (this.local) {
      this.state = this.brain.state;
      swayAt = (t) => this.mine.at(t);
    } else if (who) {
      const w = fr.find((x) => x.id === who)?.dj ?? null;
      if (w) {
        if (this.theirWho !== who) {
          this.theirs.clear();
          this.theirWho = who;
        }
        this.state = fromWire(w);
        this.theirs.push(w.t, w.sway);
      }
      swayAt = (t) => this.theirs.at(t - REMOTE_BEHIND);
    } else {
      this.state = { ...IDLE_DJ, energy: Math.max(0, this.state.energy - dt * 0.1), jumpAt: this.state.jumpAt };
      swayAt = () => 0;
    }
    this.swayAt = swayAt;
    const s = this.state;
    this.active = s.g !== 'none' || wall - s.jumpAt < 5;
    const qWant = s.g === 'push' ? caughtOn(wall - s.since, 0.1) : 0;
    this.quiet += (qWant - this.quiet) * Math.min(1, dt * (qWant > this.quiet ? 6 : 10));
    this.answer(s, f, dt);
    this.prev = { ...s };
    this.gestureBar(booth && !f.xr && this.local);
  }

  /** The DJ's sway at a wall time (yours, or a friend's as it reached us). */
  swayAt: (t: number) => number = () => 0;

  /** A hand for the reader: the palm, the fingers' curl and which way the palm faces. */
  private hand(side: 'left' | 'right', out: HandIn): HandIn | null {
    const hs = this.d.hands!;
    const h = hs.handFor(side);
    if (!h || !hs.palmPos(h, this.v2)) return null;
    out.x = this.v2.x;
    out.y = this.v2.y;
    out.z = this.v2.z;
    const gp = this.d.interaction?.gamepads().find((g) => g.handedness === side)?.gamepad;
    out.curl = hs.fingerPose(side, gp);
    out.palmY = hs.handAim(side)?.palm.y ?? null;
    return out;
  }

  /**
   * What one person in the crowd does now (dance.ts PoseOpts.dj), or null:
   * not following (nobody's working the crowd, they can't see the booth, or
   * they never cheer along: the performers, staff, swimmers, your friends).
   */
  poseFor(p: Person): DjPose | null {
    if (!this.active || !cheersAlong(p) || !atParty(p.pos.x, p.pos.z)) return null;
    const dx = p.pos.x - DJ.x,
      dz = p.pos.z - DJ.z;
    if (dz < -0.5 || dx * dx + dz * dz > SEE * SEE) return null;
    let tr = this.traits.get(p);
    if (!tr) {
      const male = !(p.look.kind ?? '').startsWith('female') && !p.look.dress;
      this.traits.set(p, (tr = traits(p.seed, isDrunkGuy(p.seed, male, p.prop === 'glass'))));
    }
    // The DJ faces the crowd (+z): his right is the world's -x; their left is (cos yaw, 0, -sin yaw).
    const mirror = mirrorOf(p.yaw);
    return respond(this.state, this.swayAt, { traits: tr, mirror, bearing: Math.atan2(dx, dz) }, this.now, 0);
  }

  /** The same for a fan at the back of her crowd (backcrowd.ts: no Person, just where they stand). */
  fanPose = (x: number, z: number, yaw: number, seed: number): DjPose | null => {
    if (!this.active) return null;
    const dx = x - DJ.x,
      dz = z - DJ.z;
    if (dz < -0.5 || dx * dx + dz * dz > SEE * SEE) return null;
    const tr = traits(seed, (seed * 1.37) % 1 < 0.08);
    return respond(this.state, this.swayAt, { traits: tr, mirror: mirrorOf(yaw), bearing: Math.atan2(dx, dz) }, this.now, 0);
  };

  /** The hype's view of it (the crowd's sound). */
  get hypeIn() {
    return this.active || this.state.energy > 0.02 ? { energy: this.state.energy, quiet: this.quiet, fan: this.active ? this.fanPose : null } : null;
  }

  /** The crowd answers out loud: claps with yours, a "hey!" with each pump, cheers, roars, the explosion. */
  private answer(s: DjState, f: DjFrame, dt: number) {
    const here = f.presence > 0.05;
    const p = this.prev;
    const hype = this.d.hype;
    const now = this.now;
    if (!here) return;
    const floor = (x = 0) => this.v.copy(FLOOR_AT).setX(FLOOR_AT.x + x);
    if (s.claps > p.claps && s.g === 'clap') {
      setTimeout(() => {
        hype.shout('crowdClap', 0.5, floor(-1.5));
        hype.shout('crowdClap', 0.45, floor(1.5));
        hype.shout('crowdClap', 0.3);
      }, 90);
    }
    if (s.pumps > p.pumps && s.g === 'pump' && now - this.heyAt > 0.3) {
      this.heyAt = now;
      setTimeout(() => hype.shout('crowdHey', 0.6, floor()), 120);
    }
    if (s.jumpAt !== p.jumpAt && now - s.jumpAt < 1) {
      // "...JUMP!": the whole floor explodes.
      hype.shout('crowdRoar', 1, floor());
      hype.shout('crowdRoar', 0.7);
      hype.whoops_(8, 0.6, 80);
      this.d.lights.drop(true);
      this.cheer(1.6, hashKey(s.jumpAt, 12));
      this.note('jump');
    }
    if (s.g !== p.g) {
      this.swellIn = 1.2;
      if (s.g === 'up') {
        this.d.sound.play('crowdCheer', floor(), { volume: 0.5, ref: 6, rolloff: 1 });
        this.cheer(1.2, hashKey(s.since, 13));
      } else if (s.g === 'wave') hype.whoops_(3, 0.45);
      else if (s.g === 'ear' && now - this.roarAt > 2) {
        this.roarAt = now;
        hype.shout('crowdRoar', 0.95, floor());
        hype.whoops_(5, 0.55, 90);
      }
      if (s.g !== 'none') this.note(s.g);
    }
    if (s.g === 'point' && Number.isFinite(s.point)) {
      // The section you point at: a cheer from right there (and everyone there jumps: respond()).
      const sec = Math.round(s.point / 0.6);
      if (sec !== this.prevSection) {
        this.prevSection = sec;
        const at = this.v.set(DJ.x + Math.sin(s.point) * 9, 1.5, DJ.z + Math.cos(s.point) * 9);
        this.d.sound.play('crowdCheer', at.clone(), { volume: 0.85, ref: 5, rolloff: 1 });
        hype.whoops_(4, 0.55, 80);
        // (The same people there jump on every machine: seeded from the gesture and the section.)
        seededCheer(this.d.crowd.people, at, 5, hashKey(s.since, sec, 11), 1.4, 0.5);
      }
    } else this.prevSection = NaN;
    // Holding it: the cheer swells (hands up), the roar comes again (ear), the whoops keep coming (wave).
    this.swellIn -= dt;
    if (this.swellIn <= 0 && (s.g === 'up' || s.g === 'ear' || s.g === 'wave')) {
      this.swellIn = s.g === 'ear' ? 2.6 : 1.4;
      const held = now - s.since;
      if (s.g === 'up') {
        this.cheer(1 + Math.min(1, held / 4), hashKey(s.since, Math.round(held / 1.4), 14));
        hype.whoops_(1 + Math.floor(Math.min(3, held)), 0.4 + 0.1 * Math.min(2, held / 2));
        if (held > 2.5 && now - this.roarAt > 4) {
          this.roarAt = now;
          hype.shout('crowdRoar', 0.6, floor());
        }
      } else if (s.g === 'ear') {
        this.roarAt = now;
        hype.shout('crowdRoar', 0.9 + 0.1 * s.energy, floor());
        hype.whoops_(3, 0.55);
      } else hype.whoops_(2, 0.4 + 0.2 * s.energy);
    }
  }

  /** Everyone else around (not the dancers: they're posed) puts their hands up: a bigger share as it builds. */
  private cheer(boost: number, key: number) {
    // (Seeded from the DJ's gesture times: the same people on every machine, crowdseed.ts.)
    seededCheer(this.d.crowd.people, FLOOR_AT, 12, key, boost, 0.6);
  }

  /** The screen's gesture bar along the bottom while you're the DJ (tap one; again to stop). */
  private gestureBar(show: boolean) {
    if (typeof document === 'undefined') return;
    if (!this.bar && show) {
      const el = document.createElement('div');
      el.id = 'djbar';
      el.setAttribute('role', 'toolbar');
      el.setAttribute('aria-label', 'DJ gestures');
      for (const g of DESK_GESTURES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.g = g.g;
        b.innerHTML = `<small>${g.key}</small>${g.label}`;
        b.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          this.pick(g.g);
        });
        b.addEventListener('click', (e) => e.stopPropagation());
        el.appendChild(b);
      }
      (document.getElementById('hud') ?? document.body).appendChild(el);
      this.bar = el;
    }
    if (!this.bar) return;
    const cur = this.read?.g ?? 'none';
    const sig = `${show}|${this.deskPick}|${cur}`;
    if (sig === this.barSig) return;
    this.barSig = sig;
    this.bar.classList.toggle('on', show);
    for (const b of this.bar.querySelectorAll('button')) b.classList.toggle('active', b.dataset.g === this.deskPick || (this.deskPick === 'none' && b.dataset.g === cur));
  }

  /** For the curious (window.casino.party.dj). */
  get debug() {
    const s = this.state;
    return { booth: this.booth, local: this.local, who: this.who, g: s.g, energy: +s.energy.toFixed(2), quiet: +this.quiet.toFixed(2), sway: +this.swayAt(this.now).toFixed(2), read: this.read?.g ?? null, pick: this.deskPick, log: this.log.slice(-8) };
  }
}

function fromWire(w: DjWire): DjState {
  return { g: DJ_GESTURES[w.g] ?? 'none', since: w.since, energy: w.energy, point: w.point, claps: w.claps, clapAt: w.clapAt, clapP: w.clapP, pumps: w.pumps, jumpAt: w.jumpAt };
}
