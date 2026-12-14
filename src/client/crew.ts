import * as THREE from 'three';
import { voiceArbiter } from './dialogue';
import type { Sound } from './audio';
import type { Hud } from './hud';
import type { Crowd, Look, Person } from './people';
import type { Player } from './player';
import type { World } from './world';
import { CREW_LINES, CREW_VOICES, type CrewMoment, type VoiceId } from './speech';
import { mouthOf, voices } from './voices';
import { elVoice } from './cast';
import { crewPartyLines, type PartyTalk } from './party/partytalk';
import { BOARD_SPEED, cabSlot, inCab, stepToward, waypoint, withYou, type CabRef } from './crewlift';

/**
 * Your crew for the night: three buddies who stick with you, crowd around
 * whatever you're playing, hype your wins, razz your losses and suggest where
 * to go next. Each has his own recorded voice (speech.ts).
 */

export type { CrewMoment } from './speech';
const LINES = CREW_LINES;

interface Buddy {
  person: Person;
  name: string;
  pitch: number;
  rate: number;
  voice: number;
  /** His recorded voice. */
  voiceId: VoiceId;
  /** Where he stands relative to you: right, back (metres). */
  slot: [number, number];
  /** Where he hangs out (and the spot he faces when you're not near). */
  home: THREE.Vector3;
  face: THREE.Vector3;
  /** The car he's stepping into (you're in it), or null. */
  board: CabRef | null;
  /** Walking somewhere (into a car, back out to his spot): the frame's goal, or null (standing). */
  goal: { x: number; z: number } | null;
}

const LOOKS: Partial<Look>[] = [
  { main: 0x1e2c4a, second: 0xf2ece0, hair: 0x2e1d12, hairStyle: 'short' },
  { main: 0x5a1820, second: 0x101010, hair: 0x1a120c, hairStyle: 'short' },
  { main: 0x3a3a40, second: 0xdfe6ee, hair: 0x8a6a40, hairStyle: 'short' },
];

export class Crew {
  readonly buddies: Buddy[] = [];
  /** How each of the boys looks (in buddies' order): friends draw your crew the same (net/crewsync.ts). */
  readonly looks: Look[] = [];
  private cooldown = 4;
  private idleIn = 30;
  private lastLine = '';
  /** The pool party (party/index.ts): out on the deck the boys talk about the show (recorded takes only). */
  party: PartyTalk | null = null;

  constructor(
    private crowd: Crowd,
    private world: World,
    private player: Player,
    _hud: Hud,
    _sound: Sound,
    lookFor: () => Look,
  ) {
    const names = ['Rocco', 'Dev', 'Mikey'];
    const slots: [number, number][] = [
      [1.25, 0.9],
      [-1.25, 0.9],
      [0.35, 1.9],
    ];
    const tones = [
      { pitch: 0.85, rate: 1.05, voice: 1 },
      { pitch: 1.1, rate: 1.12, voice: 2 },
      { pitch: 0.95, rate: 0.98, voice: 3 },
    ];
    const start = player.feet();
    names.forEach((name, i) => {
      // The boys are men (their voices are): never a gown from the random look.
      const look = { ...lookFor(), ...LOOKS[i], kind: (['male_suit', 'male_casual_2', 'male_suit'] as const)[i % 3], dress: false, height: 1.76 + i * 0.04 };
      const p = crowd.add('buddy', look, start.clone().add(new THREE.Vector3(slots[i][0], 0, slots[i][1])), player.rig.rotation.y);
      if (!p) return;
      const b: Buddy = { person: p, name, slot: slots[i], voiceId: CREW_VOICES[i % CREW_VOICES.length], ...tones[i], home: p.pos.clone(), face: p.pos.clone(), board: null, goal: null };
      this.looks.push(look);
      p.speed = 1;
      p.onUpdate = (pp, dt) => this.hangOut(b, pp, dt);
      this.buddies.push(b);
    });
  }

  private placed = false;

  /** They hang out together where you came in (a little circle in front of you), not on your heels. */
  private settle() {
    this.placed = true;
    const f = this.player.feet();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.player.camera.getWorldQuaternion(new THREE.Quaternion()));
    dir.y = 0;
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
    dir.normalize();
    const c = f.clone().addScaledVector(dir, 2.4);
    const free = this.world.settle(c.x, c.z, 0.6, true);
    if (free) c.set(free[0], 0, free[1]);
    this.spot.copy(c);
    this.buddies.forEach((b, i) => {
      const a = (i / Math.max(1, this.buddies.length)) * Math.PI * 2;
      const at = new THREE.Vector3(c.x + Math.sin(a) * 0.75, 0, c.z + Math.cos(a) * 0.75);
      const f = this.world.settle(at.x, at.z, 0.3, true);
      if (f) at.set(f[0], 0, f[1]);
      b.person.pos.copy(at);
      b.person.yaw = Math.atan2(c.x - at.x, c.z - at.z);
      b.home.copy(at);
      b.face.copy(c);
    });
  }

  /** Where the crew hangs out. */
  readonly spot = new THREE.Vector3();

  /** The buddy nearest you, if he's close enough to hear and be heard. */
  private nearest(range = 9): Buddy | null {
    const f = this.player.feet();
    let best: Buddy | null = null,
      bd = range;
    for (const b of this.buddies) {
      const d = Math.hypot(b.person.pos.x - f.x, b.person.pos.z - f.z);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * The car you're standing in (or in the doorway of), if any, with its doors
   * (main.ts wires it to the elevators). The boys close by walk in after you.
   */
  lift: () => CabRef | null = () => null;

  /**
   * The opening (cutscene/) seats the boys in the limo: called for each (his index: Rocco, Dev, Mikey)
   * every frame while set; true: he's seated, nothing else moves him. Null: they're back to normal.
   */
  seat: ((i: number, p: Person) => boolean) | null = null;

  /** Stand round you again where you are now (the opening's over: you're at the curb). */
  resettle() {
    this.placed = false;
    for (const b of this.buddies) {
      b.goal = null;
      b.board = null;
    }
  }

  /** Standing with the others; turns to you when you come over. Or walking into (out of) a lift. */
  private hangOut(b: Buddy, p: Person, dt: number) {
    if (this.seat?.(this.buddies.indexOf(b), p)) return;
    if (b.goal) {
      const to = b.board ? waypoint(b.board, p.pos, b.goal) : this.walkOut ? waypoint(this.walkOut, p.pos, b.goal) : b.goal;
      if (to) {
        const left = stepToward(p.pos, to, BOARD_SPEED, dt);
        if (left > 0.01) {
          p.moving += (1 - p.moving) * Math.min(1, dt * 6);
          p.walkPhase += p.moving * dt * 5;
          let dy = Math.atan2(to.x - p.pos.x, to.z - p.pos.z) - p.yaw;
          dy = Math.atan2(Math.sin(dy), Math.cos(dy));
          p.yaw += dy * Math.min(1, dt * 8);
          return;
        }
        if (to === b.goal) b.goal = null;
      }
    }
    p.moving += (0 - p.moving) * Math.min(1, dt * 5);
    const f = this.player.feet();
    const dYou = Math.hypot(f.x - p.pos.x, f.z - p.pos.z);
    const ty = dYou < 4.5 ? Math.atan2(f.x - p.pos.x, f.z - p.pos.z) : Math.atan2(b.face.x - p.pos.x, b.face.z - p.pos.z);
    let dy = ty - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * 2.5);
  }

  /** (The crew used to follow you everywhere; now they stay where they hang out.) */
  regroup() {}

  /**
   * You rode an elevator from the car at `from` to the one at `to` (door
   * lines; cabs extend +x, landings lie -x). Only the boys standing in the cab
   * with you rode along: they're in the car at the other end, where they
   * stood, and step out after you to wait in a loose group in front of the
   * doors (and hang out there from now on). Whoever didn't make it in stays
   * on the floor you left (back at his spot). Returns the buddies who rode.
   */
  rideAlong(from: THREE.Vector3, to: THREE.Vector3): Buddy[] {
    const along = this.buddies.filter((b) => inCab(from, b.person.pos));
    for (const b of this.buddies) {
      if (along.includes(b)) continue;
      // Left behind (walking in, or never with you): back to where he was.
      b.board = null;
      b.goal = b.person.pos.distanceTo(b.home) > 0.05 ? { x: b.home.x, z: b.home.z } : null;
    }
    if (!along.length) return along;
    const c = new THREE.Vector3(to.x - 1.7, 0, to.z);
    const free = this.world.settle(c.x, c.z, 0.6, true);
    if (free) c.set(free[0], 0, free[1]);
    this.spot.copy(c);
    along.forEach((b, i) => {
      // In the car at the other end, where he stood.
      b.person.pos.x += to.x - from.x;
      b.person.pos.z += to.z - from.z;
      b.person.moving = 0;
      b.goal = null;
      // (Still boarded: he waits in the cab until you step out, then walks out to here.)
      b.board = this.lift();
      if (!b.board) this.walkOut = { x: to.x, z: to.z, open: 1 };
      // His spot out there: either side of the doors (alternating, the next pair a step further out), leaving the doorway clear.
      const side = i % 2 ? 1 : -1;
      const at = new THREE.Vector3(c.x + 0.4 - Math.floor(i / 2) * 0.5, 0, c.z + side * (1.15 + Math.floor(i / 2) * 0.55));
      const f = this.world.settle(at.x, at.z, 0.3, true);
      if (f) at.set(f[0], 0, f[1]);
      b.home.copy(at);
      b.face.set(to.x, 0, to.z);
      if (!b.board) b.goal = { x: at.x, z: at.z };
    });
    return along;
  }

  /** The car the boys last walked out of (left behind when it went), for the way out. */
  private walkOut: CabRef | null = null;

  /** One of the boys is somewhere else now (`at`, or as near as there's room), and hangs out there. */
  relocate(p: Person, at: THREE.Vector3) {
    const b = this.buddies.find((x) => x.person === p);
    if (!b) return;
    const i = this.buddies.indexOf(b);
    const a = (i / Math.max(1, this.buddies.length)) * Math.PI * 2;
    const spot = new THREE.Vector3(at.x + Math.sin(a) * 0.75, 0, at.z + Math.cos(a) * 0.75);
    const f = this.world.settle(spot.x, spot.z, 0.3, true);
    if (f) spot.set(f[0], 0, f[1]);
    p.pos.set(spot.x, p.pos.y, spot.z);
    p.moving = 0;
    b.home.copy(spot);
    b.face.copy(at);
    b.board = null;
    b.goal = null;
  }

  /** Buddies on their way in or out of a lift (the doors don't shut on them). */
  inTransit(): { x: number; z: number }[] {
    return this.buddies.filter((b) => b.board || b.goal).map((b) => b.person.pos);
  }

  /** Buddies walking into the car `car` (not in its cab yet): the doors of a ride wait for them. */
  boarding(car: { x: number; z: number }): { x: number; z: number }[] {
    return this.buddies.filter((b) => b.board && b.board.x === car.x && b.board.z === car.z && !inCab(car, b.person.pos)).map((b) => b.person.pos);
  }

  /** Who walks into the car you're in, and who walks back out when you step out without riding. */
  private boardLift() {
    const car = this.lift();
    let n = 0;
    for (const b of this.buddies) {
      const p = b.person.pos;
      if (car && (b.board === car || (!b.board && withYou(car, p)))) {
        // (The first time: he leaves his spot; it's where he'll go back to if you get out again.)
        if (!b.board && !b.goal && !inCab(car, p)) b.home.copy(p);
        b.board = car;
        b.goal = cabSlot(car, n++);
      } else if (b.board && b.board !== car) {
        // You stepped out (and didn't ride): back out to his spot.
        this.walkOut = b.board;
        b.board = null;
        b.goal = { x: b.home.x, z: b.home.z };
      }
    }
  }

  /** Something happened: maybe one of the boys says something. */
  react(moment: CrewMoment, opts: { chance?: number; force?: boolean; cheer?: boolean } = {}) {
    if (opts.cheer || moment === 'bigwin' || moment === 'streak' || moment === 'round' || moment === 'legend' || moment === 'finale') {
      for (const b of this.buddies) b.person.cheer = 1.6 + Math.random() * 0.6;
    }
    if (moment === 'bigloss') for (const b of this.buddies) b.person.gaspT = 1.0;
    if (moment === 'round' || moment === 'order') {
      for (const b of this.buddies) {
        b.person.actionKind = 'sip';
        b.person.action = 1.4;
      }
    }
    if (!opts.force && (this.cooldown > 0 || Math.random() > (opts.chance ?? 1))) return;
    // Don't talk over a guest or the staff (forced lines still cut in, like friends do).
    if (!opts.force && (voiceArbiter.busy() || voices.priorityBusy)) return;
    const f = this.player.feet();
    const atParty = moment === 'idle' && !!this.party?.at(f.x, f.z);
    // Only the boys within earshot say anything.
    const b = this.nearest();
    if (!b) return;
    // (Of his lines, the recorded ones: a new one waiting for its take is never picked over them.)
    const lines = voices.recordedOf(atParty ? crewPartyLines(this.party!.phase()) : LINES[moment], elVoice('crew_' + b.name.toLowerCase()), b.voiceId);
    let line = lines[Math.floor(Math.random() * lines.length)];
    if (line === this.lastLine) line = lines[(lines.indexOf(line) + 1) % lines.length];
    this.lastLine = line;
    // At the party: only a recorded take (no robot voice over her show).
    if (atParty && !voices.has(elVoice('crew_' + b.name.toLowerCase()), line) && !voices.has(b.voiceId, line)) {
      this.idleIn = 35 + Math.random() * 30;
      return;
    }
    this.cooldown = 5;
    this.idleIn = 35 + Math.random() * 30;
    this.say(b, line);
    b.person.headYaw = 0;
  }

  /**
   * The boys cheer, and the nearest one says one of `lines`, but only one he
   * has a recorded take of (never a stand-in voice). False if nobody spoke.
   */
  hypeRecorded(lines: readonly string[]): boolean {
    for (const b of this.buddies) b.person.cheer = 1.4 + Math.random() * 0.5;
    const b = this.nearest();
    if (!b || voiceArbiter.busy() || voices.priorityBusy) return false;
    const el = elVoice('crew_' + b.name.toLowerCase());
    const ok = lines.filter((l) => voices.has(el, l) || voices.has(b.voiceId, l));
    if (!ok.length) return false;
    this.cooldown = 5;
    this.say(b, ok[Math.floor(Math.random() * ok.length)]);
    return true;
  }

  /** The nearest buddy (if you're with them) says a line. */
  sayNear(line: string) {
    const b = this.nearest();
    if (b) this.say(b, line);
  }

  /**
   * The nearest buddy (if you're with him) says one of `lines(his id)`: a
   * recorded one if any is, else the first as a caption only (never the robot
   * voice). False if nobody's near or someone's already talking.
   */
  sayOwn(lines: (id: string) => string[]): boolean {
    const b = this.nearest();
    if (!b || voiceArbiter.busy() || voices.priorityBusy) return false;
    const id = 'crew_' + b.name.toLowerCase();
    const all = lines(id).filter(Boolean);
    if (!all.length) return false;
    const rec = all.filter((l) => voices.has(elVoice(id), l) || voices.has(b.voiceId, l));
    this.cooldown = 5;
    this.say(b, rec.length ? rec[Math.floor(Math.random() * rec.length)] : all[0], true);
    return true;
  }

  /** A buddy says something, in his own voice, from where he stands (`recordedOnly`: a caption until it's recorded). */
  say(b: Buddy, line: string, recordedOnly = false) {
    const dur = voices.talk({ who: b.name, text: line, voice: elVoice('crew_' + b.name.toLowerCase()), alt: b.voiceId, at: mouthOf(b.person), priority: true, group: 'crew', recordedOnly, fallback: { pitch: b.pitch, rate: b.rate, voice: b.voice } });
    this.crowd.speak(b.person, dur);
    voiceArbiter.claim(dur);
    return dur;
  }

  update(dt: number) {
    // (In the limo: no settling at the curb yet, no idle chatter over the script.)
    if (this.seat) return;
    if (!this.placed) this.settle();
    this.boardLift();
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.idleIn -= dt;
    if (this.idleIn <= 0) this.react('idle');
  }
}
