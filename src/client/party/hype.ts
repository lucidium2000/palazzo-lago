import * as THREE from 'three';
import type { Sound } from '../audio';
import type { Crowd, Person } from '../people';
import { atParty, hashKey, pick, seededCheer } from './crowdseed';
import { elVoice } from '../cast';
import { voices } from '../voices';
import { STAGE } from '../areas/pool';
import type { Audience } from './audience';
import { BackCrowd, backCount } from './backcrowd';
import type { Beat } from './beat';
import { CALLBACK, COUNTDOWN, countLine, type PartyPhase } from './concertlines';
import type { MicReaction } from './michype';
import { anticipation } from './countdown';
import type { DjPose } from './djcrowd';
import { onStage, phaseAt } from './partytalk';
import { OVATION } from './schedule';
import { bodySex } from '../voiceprofile';

/**
 * The concert's hype: what makes her set feel like a real show around you.
 *
 * - The crowd's sound, from the audience in front of her stage (positional):
 *   a cheer as the DJ calls her ("in one minute": called()), then
 *   a murmuring bed that swells as her set gets close and with the song's
 *   energy; the crowd clapping together on the beat in the build-ups (and the
 *   last bars before she walks on, with a "hey!" on each bar); wordless
 *   whoops from men and women all through it, thicker in the choruses; a roar
 *   as she walks on and as a song ends (crowdsfx.ts); and as her set fades
 *   out, the night's loudest moment: the ovation (ovation(): the recorded
 *   applause layered with roars, cheers and whoops, through a limiter).
 * - The crowd's bodies: hands up in the choruses, phones up filming her
 *   (people.ts draws the phone, dance.ts holds it up), and dozens more fans
 *   filling the deck behind them (backcrowd.ts).
 * - Who may talk: she's hushed from her walk-on to the end of her set, the
 *   band and the DJ always (partytalk.ts); the night's moment (`phase`) for
 *   everyone else's chatter.
 *
 * Driven by the party's beat clock and the shared running order, so a room
 * hears and sees the same show.
 */

/** Where the crowd's sound comes from: the middle of her audience, head height. */
const CROWD_AT = new THREE.Vector3(STAGE.spot.x, 1.6, STAGE.z1 + 3.2);
/** At most this many whoops at once (they share the effects' voices with everything else). */
const MAX_WHOOPS = 4;

export interface HypeDeps {
  scene: THREE.Scene;
  sound: Sound;
  crowd: Crowd;
  audience: Audience | null;
  singer: Person | null;
  band: (Person | null)[];
  dj: Person | null;
  isFree?: (x: number, z: number) => boolean;
  /** Where the crowd looks: her, or her mic while she's backstage. */
  her?: () => THREE.Vector3;
}

export interface HypeUpdate {
  beat: Beat;
  onBeat: boolean;
  onBar: boolean;
  /** Her music is loaded, her set is on (and which song, -1 between), seconds until her next set, one bar (s). */
  ready: boolean;
  live: boolean;
  song: number;
  into: number;
  toLive: number;
  bar: number;
  /** The DJ's called her for this set ("in one minute"): the crowd's on "one minute!" now. */
  called?: boolean;
  /** 0..1: how much you're out at the party. */
  presence: number;
  /** Your feet (people step aside for you). */
  you: THREE.Vector3;
  /** Seconds until she walks on (countdown.ts toWalkOn; Infinity / negative: not counting). */
  toWalkOn?: number;
  /** Seconds since her last set ended on the room's night clock (schedule.ts nightAt: the fans at the back leave by it). */
  since?: number;
  /** The DJ's crowd control (djcrowd.ts): how worked up he's got them, hushed ("get down"), and each back-row fan's move. */
  dj?: { energy: number; quiet: number; fan: ((x: number, z: number, yaw: number, seed: number) => DjPose | null) | null } | null;
}

export class ConcertHype {
  /** Where the night is (partytalk.ts): the crowd's chatter follows it. */
  phase: PartyPhase = 'dj';
  /** 0..1: how hard the crowd's going. */
  energy = 0;
  readonly back: BackCrowd | null;
  private bed: THREE.PositionalAudio | null = null;
  private bedAnchor = new THREE.Object3D();
  private stage = false;
  private wasLive = false;
  private prevPart = '';
  private prevSong = -1;
  private endedAt = -Infinity;
  private time = 0;
  private whoopIn = 1;
  private whoops: number[] = [];
  private cheerIn = -1;
  private filmers = new Map<Person, Person['prop']>();
  private avoid: { x: number; z: number }[] = [];
  private v = new THREE.Vector3();
  /** What the crowd's done (for the curious: window.casino.party.hype). */
  readonly log: string[] = [];

  constructor(private d: HypeDeps) {
    this.bedAnchor.position.copy(CROWD_AT);
    this.bedAnchor.name = 'concert-crowd';
    d.scene.add(this.bedAnchor);
    this.back = d.isFree ? new BackCrowd(d.scene, backCount(d.crowd.tierPeople), d.isFree) : null;
    // The DJ and the band are always at work.
    for (const p of [d.dj, ...d.band]) if (p) p.hush = true;
  }

  private note(what: string) {
    this.log.push(what);
    if (this.log.length > 24) this.log.shift();
  }

  /** A sound from the crowd, near `at` (or its middle). */
  private crowdSound(name: Parameters<Sound['play']>[0], volume: number, at?: THREE.Vector3, rate = 1) {
    return this.d.sound.play(name, (at ?? CROWD_AT).clone(), { volume, ref: 6, rolloff: 1, rate });
  }

  /** A crowd sound from the audience (the DJ's crowd control, the countdown). */
  shout(name: Parameters<Sound['play']>[0], volume: number, at?: THREE.Vector3, rate = 1) {
    return this.crowdSound(name, volume, at, rate);
  }

  /** A few whoops from around the crowd (or near `at`). */
  whoops_(n: number, volume: number, spread = 140) {
    for (let k = 0; k < n; k++) setTimeout(() => this.randomWhoop(volume), k * (spread * 0.6 + Math.random() * spread));
  }

  /** One person in the crowd whoops (a woman's or a man's voice), from where they stand. */
  whoop(at: THREE.Vector3 | null, female: boolean, volume = 0.5) {
    const now = this.time;
    this.whoops = this.whoops.filter((t) => t > now);
    if (this.whoops.length >= MAX_WHOOPS) return false;
    const a = this.crowdSound(female ? 'whooF' : 'whooM', volume, at ?? undefined, 0.92 + Math.random() * 0.16);
    if (!a) return false;
    this.whoops.push(now + 0.9);
    return true;
  }

  /** A burst of whoops and hands up all over the crowd (she walks on, a chorus lands, a song ends). */
  private burst(n: number, volume: number, key: number) {
    for (let k = 0; k < n; k++) setTimeout(() => this.randomWhoop(volume), k * (90 + Math.random() * 160));
    // (Who cheers: the same guests on every machine, from the moment's key: crowdseed.ts.)
    seededCheer(this.d.crowd.people, CROWD_AT, 9, key);
  }

  private randomWhoop(volume: number) {
    const fan = this.back?.someone(Math.random());
    const p = this.audiencePerson();
    const useFan = fan && (!p || Math.random() < 0.6);
    if (useFan) return this.whoop(this.v.set(fan.x, 1.65, fan.z), fan.female, volume);
    if (p) return this.whoop(this.v.copy(p.pos).setY(p.pos.y + 1.65), bodySex(p.look) === 'female', volume);
    return this.whoop(null, Math.random() < 0.5, volume);
  }

  private audiencePerson(): Person | null {
    const ps = this.d.audience?.people.filter((p) => !p.away) ?? [];
    return ps.length ? ps[Math.floor(Math.random() * ps.length)] : null;
  }

  /** Someone on the stage mic just got the crowd going (lifts the crowd's energy for a while). */
  private micLift = 0;

  /**
   * The crowd answers whoever's on the stage mic (michype.ts decides what, on
   * their machine; every machine's crowd does it): cheers and whoops for a
   * phrase, a roar for a shout, applause for a pause after a speech; for the
   * hype lines a roar and hands up, "YEAH!" / "HEY!" shouted back (the
   * regulars' recorded takes, when they're in), applause for a thank-you.
   * Hands go up near the stage (cheerPlan: never performers, staff, swimmers
   * or friends). `here`: you're out at the party (else only the energy).
   */
  micReact(r: MicReaction, here: boolean, key = 0) {
    const a = Math.min(1, Math.max(0, r.amount));
    const big = r.cue === 'cheer' ? 0.3 + 0.3 * a : r.cue === 'applause' ? 0.4 : 0.6 + 0.3 * a;
    this.micLift = Math.max(this.micLift, big);
    this.note(`mic ${r.cue} ${a.toFixed(2)}`);
    if (!here) return;
    const applause = (v: number) => this.d.sound.play('applause', CROWD_AT.clone(), { volume: v, ref: 6, rolloff: 1 });
    const cheer = (v: number) => this.d.sound.play('crowdCheer', CROWD_AT.clone(), { volume: v, ref: 6, rolloff: 1 });
    switch (r.cue) {
      case 'cheer':
        // A phrase: whoops from around the front, a few hands, a cheer for a big one.
        this.whoops_(2 + Math.round(3 * a), 0.3 + 0.25 * a, 120);
        if (a > 0.55) cheer(0.25 + 0.35 * a);
        this.handsUp(10, 0.25 + 0.45 * a, key);
        break;
      case 'roar':
        this.crowdSound('crowdRoar', 0.55 + 0.4 * a);
        this.whoops_(5, 0.5, 90);
        this.handsUp(14, 0.7 + 0.3 * a, key);
        break;
      case 'applause':
        applause(0.4 + 0.45 * a);
        this.whoops_(2, 0.35, 260);
        break;
      case 'hands':
        this.crowdSound('crowdRoar', 1);
        cheer(0.8);
        this.whoops_(8, 0.6, 90);
        this.handsUp(16, 1.15, key);
        break;
      case 'yeah':
      case 'hey': {
        // Shouted straight back, together; a "hey!" has the synthesized group shout under it.
        const n = this.chant(r.cue === 'yeah' ? CALLBACK.yeah : CALLBACK.hey, 0.75, 0.25);
        if (r.cue === 'hey') this.crowdSound('crowdHey', 0.75);
        else if (!n) this.whoops_(6, 0.6, 35);
        setTimeout(() => this.crowdSound('crowdRoar', 0.45), 650);
        this.handsUp(14, 1, key);
        break;
      }
      case 'thanks':
        applause(0.9);
        cheer(0.5);
        this.whoops_(4, 0.45, 160);
        this.handsUp(10, 0.4, key);
        break;
    }
  }

  /** Hands up in the crowd in front of the stage: a share of those within `radius` (bigger with `boost`). */
  private handsUp(radius: number, boost: number, key: number) {
    seededCheer(this.d.crowd.people, CROWD_AT, radius, hashKey(key, 7), boost, 1, 1.2);
  }

  /**
   * The night's key (party/index.ts: its plan and round): the crowd's choices
   * at its moments (who cheers on the call, the walk-on, a chorus, the count)
   * are seeded from it, so they're the same on every machine.
   */
  seed = 0;

  /** The ovation's end (this crowd's clock, s): the crowd's at full tilt until then. */
  private ovationUntil = -Infinity;

  /**
   * Her music's faded out (the end of her set, on the shared timeline: every
   * machine at once): the whole audience goes wild for ~OVATION.len s. The
   * recorded applause (twice, overlapping, to carry it) layered with the
   * crowd's roar, the recorded cheer and a run of whoops, all hot (up to
   * OVATION.gain) through the loud bus's limiter; and every guest's hands up
   * (cheerPlan: never performers, staff, swimmers or friends), the same ones
   * on every machine (`key`). `here`: you're out at the party (else only the energy).
   */
  ovation(here: boolean, key: number) {
    this.energy = 1;
    this.ovationUntil = this.time + OVATION.len;
    this.note('ovation');
    // Hands up all over the deck: nearly everyone, and they stay up through it.
    seededCheer(this.d.crowd.people, CROWD_AT, 60, hashKey(key, 1), 3, 0.5, OVATION.len - 2);
    if (!here) return;
    const G = OVATION.gain;
    const loud = (name: Parameters<Sound['play']>[0], v: number, at: THREE.Vector3, rate = 1, delay = 0) => {
      const go = () => this.d.sound.play(name, at.clone(), { volume: Math.min(G, v), ref: 6, rolloff: 1, rate, loud: true });
      if (delay > 0) setTimeout(go, delay * 1000);
      else go();
    };
    const left = this.v.copy(CROWD_AT).setX(CROWD_AT.x - 2.5).clone(),
      right = this.v.copy(CROWD_AT).setX(CROWD_AT.x + 2.5).clone(),
      back = this.v.copy(CROWD_AT).setZ(CROWD_AT.z + 4).clone();
    loud('applause', G, CROWD_AT);
    loud('crowdRoar', G, CROWD_AT);
    loud('crowdCheer', G * 0.9, right, 1.02);
    loud('crowdRoar', G * 0.8, back, 0.95, 1.6);
    // The recorded applause again, a little slower from the other side, to carry it on past its own six seconds.
    loud('applause', G * 0.95, left, 0.97, 2.6);
    loud('crowdCheer', G * 0.75, back, 0.97, 3.8);
    loud('crowdRoar', G * 0.6, CROWD_AT, 1, 4.2);
    this.whoops_(14, 0.8, 300);
  }

  /** The DJ's just called her ("in one minute"): a cheer, whoops and hands up all over. */
  called(here: boolean) {
    this.energy = Math.max(this.energy, 0.6);
    if (!here) return;
    this.crowdSound('crowdRoar', 0.75);
    this.burst(9, 0.5, hashKey(this.seed, 1));
    this.note('called');
  }

  update(dt: number, o: HypeUpdate) {
    this.time += dt;
    const b = o.beat;
    // She's hushed from her walk-on to the end of her set.
    this.stage = onStage({ ready: o.ready, live: o.live, toLive: o.toLive, bar: o.bar });
    if (this.d.singer) this.d.singer.hush = this.stage;
    if (this.wasLive && !o.live) this.endedAt = this.time;
    const since = this.time - this.endedAt;
    this.phase = phaseAt({ live: o.live, song: o.song, toLive: o.toLive, sinceEnd: since, called: o.called });

    // How hard the crowd's going.
    let want: number;
    if (o.live) want = o.song >= 0 ? 0.35 + 0.6 * b.intensity + (b.part === 'chorus' ? 0.15 : 0) : 0.55;
    else if (this.stage) want = 0.85;
    else if (this.phase === 'after') want = 0.5 * Math.exp(-since / 20);
    else if (this.phase === 'soon') want = 0.3 + 0.4 * THREE.MathUtils.clamp(1 - o.toLive / 75, 0, 1);
    else want = 0.1;
    // The DJ working the crowd, and the wait for her over the last seconds.
    const dj = o.dj ?? null;
    const ant = anticipation(o.toWalkOn ?? Infinity);
    if (dj) want = Math.max(want, 0.15 + 0.8 * dj.energy);
    // Someone on the stage mic's got them going.
    this.micLift = Math.max(0, this.micLift - dt * 0.08);
    want = Math.max(want, this.micLift);
    want = Math.max(want, ant.level);
    // The ovation: flat out.
    const ovation = this.time < this.ovationUntil;
    if (ovation) want = 1;
    if (dj && dj.quiet > 0 && !ovation) want *= 1 - 0.85 * dj.quiet;
    want = Math.min(1, want);
    this.energy += (want - this.energy) * Math.min(1, dt * (want > this.energy ? 2 : dj && dj.quiet > 0.5 ? 3 : 0.5));

    // The bed: the crowd murmuring, louder with the energy (only out at the party).
    const here = o.presence > 0.05;
    if (!this.bed && here) this.bed = this.d.sound.ambientAt('crowdBed', this.bedAnchor, { volume: 0, ref: 7, rolloff: 1 });
    if (this.bed) {
      const ctx = this.d.sound.listener.context;
      const hush = dj ? 1 - 0.8 * dj.quiet : 1;
      this.bed.gain.gain.setTargetAtTime((0.05 + 0.4 * this.energy) * hush * Math.min(1, o.presence * 1.5), ctx.currentTime, dj && dj.quiet > 0.5 ? 0.12 : 0.25);
    }

    // The big moments: she walks on, a song's music ends, her set's over.
    const walkOn = this.stage && !this.prevStage;
    if (walkOn && here) {
      // She's on: the biggest roar of the night, a cheer wave rolling back through the whole crowd, the regulars screaming.
      this.crowdSound('crowdRoar', 1);
      this.crowdSound('crowdRoar', 0.8, this.v.copy(CROWD_AT).setZ(CROWD_AT.z + 4), 0.94);
      this.d.sound.play('crowdCheer', CROWD_AT.clone(), { volume: 1, ref: 6, rolloff: 1 });
      this.burst(14, 0.6, hashKey(this.seed, 2));
      seededCheer(this.d.crowd.people, CROWD_AT, 18, hashKey(this.seed, 3));
      this.chantWalkOn();
      this.note('walk-on');
    }
    // The last ten seconds before she walks on: the crowd counts her in.
    this.anticipate(ant, here);
    if (o.live && b.part === 'outro' && this.prevPart !== 'outro' && here) {
      this.crowdSound('crowdRoar', 0.85);
      this.burst(6, 0.5, hashKey(this.seed, 4, o.song));
      this.note('song-end');
    }
    if (o.live && o.song !== this.prevSong && this.prevSong >= 0 && here) {
      this.crowdSound('crowdRoar', 0.8);
      this.note('next-song');
    }
    // (Her set's over: the ovation, from the shared timeline: party/index.ts calls ovation().)
    if (this.wasLive && !o.live && here) this.note('set-end');
    // A chorus lands: whoops and hands up.
    const chorus = o.live && b.part === 'chorus';
    if (chorus && this.prevPart !== 'chorus' && here) {
      this.burst(5, 0.45, hashKey(this.seed, 6, o.song, Math.floor(o.into / 4)));
      this.note('chorus');
    }

    // Clapping along: the build-ups (every beat), the quieter parts (2 and 4), and the last bars before she's on (every beat, "hey!" each bar).
    const pre = !o.live && o.ready && o.toLive > 0 && o.toLive < 8 * o.bar;
    const build = o.live && (b.part === 'pre-chorus' || b.section === 'build');
    const backbeat = o.live && (b.part === 'bridge' || b.part === 'intro') && b.intensity < 0.7;
    const clap = pre || build || backbeat;
    if (o.onBeat && here && (pre || build || (backbeat && b.beatInBar % 2 === 1))) {
      const v = pre ? 0.5 : 0.42;
      this.crowdSound('crowdClap', v, this.v.copy(CROWD_AT).setX(CROWD_AT.x - 1.6));
      this.crowdSound('crowdClap', v * 0.85, this.v.copy(CROWD_AT).setX(CROWD_AT.x + 1.6));
      if (pre && b.beatInBar === 3) this.crowdSound('crowdHey', 0.55);
    }

    // Whoops all through it: more as the energy rises (a few even during the DJ's stretch; none while he's got them hushed).
    this.whoopIn -= dt;
    if (this.whoopIn <= 0) {
      let rate = here ? (o.live ? 0.4 + 2.4 * this.energy : this.phase === 'soon' ? 0.25 + 0.8 * this.energy : this.phase === 'after' ? 0.6 * this.energy : 0.08) : 0;
      if (here && dj) rate = Math.max(rate, 0.1 + 2 * dj.energy);
      if (here && ant.count !== null) rate = Math.max(rate, 0.8 + 3 * ant.level);
      if (dj && dj.quiet > 0.5) rate = 0;
      this.whoopIn = rate > 0 ? -Math.log(1 - Math.random()) / rate : 1;
      if (rate > 0) this.randomWhoop(0.25 + 0.3 * this.energy);
    }

    // Their bodies: hands up through a chorus, phones up filming her.
    // (Every 0.35 s of her set someone else, the same one on every machine: seeded from where her set is.)
    const slot = chorus ? Math.floor(o.into / 0.35) : -1;
    if (chorus && slot !== this.cheerIn) {
      this.cheerIn = slot;
      // (Only those out on the deck: one walking back in through the doors isn't at the party any more.)
      const ps = this.d.audience?.people.filter((q) => !q.away) ?? [];
      const key = hashKey(this.seed, 8, o.song, slot);
      const p = ps[pick(ps.length, key)];
      if (p && p.cheer < 0.3 && atParty(p.pos.x, p.pos.z)) p.cheer = 1.2 + (key % 1000) / 1250;
    }
    this.film(o.live || ant.phones, chorus || b.intensity > 0.6 || ant.count !== null);

    // The fans at the back.
    if (this.back) {
      this.avoid.length = 0;
      this.avoid.push({ x: o.you.x, z: o.you.z });
      for (const q of this.d.crowd.people) {
        if (q.away || q.performer) continue;
        if (q.pos.x < STAGE.x0 - 3.5 || q.pos.x > STAGE.x1 + 2.5 || q.pos.z < STAGE.z1 + 2.5 || q.pos.z > STAGE.z1 + 8) continue;
        this.avoid.push(q.pos);
      }
      const into = o.live ? o.into : NaN;
      this.back.update(dt, {
        beat: b,
        into,
        toLive: o.toLive,
        since: o.since ?? (Number.isFinite(this.endedAt) ? since : Infinity),
        energy: this.energy,
        clap,
        chorus,
        her: this.d.her?.() ?? this.d.singer?.pos ?? this.v.set(STAGE.spot.x, STAGE.y, STAGE.spot.z),
        avoid: this.avoid,
        show: here,
        dj: dj?.fan ?? null,
        count: ant.count !== null,
      });
    }

    this.prevStage = this.stage;
    this.wasLive = o.live;
    this.prevPart = o.live ? b.part : '';
    this.prevSong = o.live ? o.song : -1;
  }
  private prevStage = false;

  private lastCount: number | null = null;
  private chanters: THREE.PositionalAudio[] = [];
  private fetched = false;

  /**
   * The last ten seconds: each second the board flips, the crowd shouts the
   * number (the regulars' recorded voices, layered from around the crowd, when
   * the takes are in) and claps it, the whoops thicken, the hands go up (a
   * bigger share each second), and the roar builds. No recorded voices yet:
   * claps, rising whoops and the roar, under the board's huge numbers.
   */
  private anticipate(a: ReturnType<typeof anticipation>, here: boolean) {
    if (a.count !== null && !this.fetched) {
      this.fetched = true;
      for (const id of COUNTDOWN.voices) {
        for (let n = 1; n <= 10; n++) voices.prefetch(elVoice(id), countLine(n));
        const w = COUNTDOWN.walkOn[id];
        if (w) voices.prefetch(elVoice(id), w);
      }
    }
    if (a.count === null) {
      this.lastCount = null;
      return;
    }
    if (a.count === this.lastCount) return;
    this.lastCount = a.count;
    if (!here) return;
    const n = a.count;
    this.chant(countLine(n), 0.55 + 0.04 * (10 - n));
    // Clapping each number, louder as it goes.
    const v = 0.4 + 0.035 * (10 - n);
    this.crowdSound('crowdClap', v, this.v.copy(CROWD_AT).setX(CROWD_AT.x - 1.6));
    this.crowdSound('crowdClap', v * 0.85, this.v.copy(CROWD_AT).setX(CROWD_AT.x + 1.6));
    // Rising whoops, and the roar building over the last few.
    this.whoops_(1 + Math.floor((10 - n) / 3), 0.35 + 0.025 * (10 - n), 90);
    if (n === 3) this.crowdSound('crowdRoar', 0.55, undefined, 0.97);
    if (n === 1) this.crowdSound('crowdRoar', 0.75);
    // Hands up: a bigger share of the crowd each second (cheerPlan: never performers, staff, swimmers or friends).
    seededCheer(this.d.crowd.people, CROWD_AT, 14, hashKey(this.seed, 9, n), 0.6 + a.hands, 0.5, 1.2);
    this.note(`count ${n}`);
  }

  /** The regulars in the crowd shouting a take together, from around the crowd (the ones that are recorded). */
  private chant(text: string, volume: number, after = 0) {
    let k = 0;
    for (const id of COUNTDOWN.voices) {
      const v = elVoice(id);
      if (!voices.has(v, text)) continue;
      this.say(k++, v, text, volume, after + Math.random() * 0.07);
    }
    return k;
  }

  /** Fetches the crowd's shout-backs ahead of time (someone's stepped up to the stage mic). */
  prefetchCallbacks() {
    if (this.callbacksFetched) return;
    this.callbacksFetched = true;
    for (const id of CALLBACK.voices) for (const t of [CALLBACK.yeah, CALLBACK.hey]) voices.prefetch(elVoice(id), t);
  }
  private callbacksFetched = false;

  private chantWalkOn() {
    let k = 0;
    for (const id of COUNTDOWN.voices) {
      const t = COUNTDOWN.walkOn[id];
      if (t && voices.has(elVoice(id), t) && Math.random() < 0.7) this.say(k++, elVoice(id), t, 0.6, 0.15 + Math.random() * 0.6);
    }
  }

  private say(k: number, voice: string, text: string, volume: number, delay: number) {
    const ctx = this.d.sound.listener.context;
    if (ctx.state !== 'running') return;
    let a = this.chanters[k];
    if (!a) {
      a = new THREE.PositionalAudio(this.d.sound.listener);
      a.setRefDistance(6);
      a.setRolloffFactor(1);
      const anchor = new THREE.Object3D();
      // Spread through her audience: front rows and further back, both sides.
      anchor.position.set(CROWD_AT.x + ((k % 4) - 1.5) * 2.2, 1.6, CROWD_AT.z + (k < 4 ? -1.2 : 2.4));
      anchor.add(a);
      this.d.scene.add(anchor);
      this.chanters[k] = a;
    }
    const player = a;
    void voices.clip(voice, text).then((buf) => {
      if (!buf) return;
      setTimeout(() => {
        if (player.isPlaying) player.stop();
        player.setBuffer(buf);
        player.setVolume(volume);
        player.play();
      }, delay * 1000);
    });
  }

  /**
   * Phones up: about a third of her audience film her while she's on (the
   * keenest all the time, the rest when the song lifts); everyone puts them
   * away when her set's over.
   */
  private film(live: boolean, lifted: boolean) {
    const ps = this.d.audience?.people ?? [];
    for (const p of ps) {
      const keen = (p.seed * 7.31) % 1;
      const filming = live && !p.away && p.moving < 0.2 && atParty(p.pos.x, p.pos.z) && (keen < 0.14 || (lifted && keen < 0.34));
      if (filming && !this.filmers.has(p)) {
        this.filmers.set(p, p.prop);
        p.prop = 'phone';
        p.photo = true;
      } else if (!filming && this.filmers.has(p)) {
        p.prop = this.filmers.get(p)!;
        p.photo = false;
        this.filmers.delete(p);
      }
    }
  }

  /** For the curious (window.casino.party.hype). */
  get state() {
    return { phase: this.phase, energy: +this.energy.toFixed(2), onStage: this.stage, back: this.back?.here ?? 0, backOf: this.back?.size ?? 0, filming: this.filmers.size, log: this.log.slice(-8) };
  }
}
