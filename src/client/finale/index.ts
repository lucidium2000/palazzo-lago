import * as THREE from 'three';
import type { Crew } from '../crew';
import type { Hud } from '../hud';
import type { Interaction } from '../interaction';
import type { Crowd, Person } from '../people';
import type { MissionState } from '../missions';
import type { World } from '../world';
import { ending, type Ending, type StoryState } from '../lastnight/story';
import { countLine } from '../party/concertlines';
import { elVoice } from '../cast';
import { Alarm, type Flashes } from './alarm';
import { leadGoals, type LeadState } from './crewlead';
import { CreditsRoll } from './credits';
import { Evacuees, Nav } from './evacuees';
import { Guide } from './guide';
import { IMPLOSION_TIMES, Implosion, type ImplosionDeps } from './implosion';
import { CREW_EVAC, CREW_REFLECT, CROWD_REACT, CROWD_VOICES, FOREMAN, FOREMAN_LINES, PA, SECURITY_LINES, foremanCount, paLine, type CrewId } from './lines';
import { Outside, CROWD_OUT } from './outside';
import { AutoTrigger, atSpot, clock, credits, CueRunner, cueList, everythingDone, gatherPlan, implosionMarks, lineDistance, phaseAt, timeLeft, TOWER, type Cue, type FinalePhase, type FinaleStats, type Gather } from './plan';
import { DOORS, inLobby, nextStep, outFront, type Bank, type XZ } from './route';
import { FinaleNet, type FriendState, type Where } from './sync';

/**
 * The ending (see plan.ts for the shape of it): set off automatically once
 * you've done everything (or "Watch it come down" out front), on the room's
 * clock for everyone in a shared room (sync.ts). This class puts it in the
 * world: the alarm, the PA, your crew leading you out, everyone else getting
 * out, the way out on the floor, the street outside, the foreman's count, the
 * implosion (implosion.ts), the crowd, the dust, the reflection, the credits.
 *
 * Nothing ever moves or turns your view, except the one fade-and-place when
 * security walk a straggler out (or a late joiner arrives outside).
 */

/** What to say a line with (voices.ts). */
export interface Talker {
  talk(o: { who: string; text: string; voice: string; alt?: string; at?: (() => THREE.Vector3 | null) | null; speaker?: object; volume?: number; priority?: boolean; group?: string; captionFallback?: boolean; recordedOnly?: boolean }): number;
  has(voice: string, text: string): boolean;
  prefetch(voice: string, text: string): void;
  /** Does this voice fit this person's body (voices.ts fits)? Absent: anyone. */
  fits?(speaker: object, voice: string): boolean;
}

export interface FinaleDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  quality: { name: string };
  hud: Hud;
  sound: ImplosionDeps['sound'] & { listener: THREE.AudioListener };
  voices: Talker;
  crew: Crew;
  crowd: Crowd;
  world: World;
  interaction: Interaction | null;
  feet(): THREE.Vector3;
  inXR(): boolean;
  where(f: XZ): string;
  /** The lift banks (their call spots) and their cars' slots. */
  banks(): Bank[];
  slots(b: Bank): number[];
  /** A guest rides down to the Lobby (npclifts.ts). */
  ride?(p: Person, slot: number, done: () => void): boolean;
  /** You in a lift car on the way out: send it to the Lobby (true if it went). */
  express?(): boolean;
  /** The room's clock (s): the host's (party/roomclock.ts). */
  roomNow(): number;
  /** The shared room, if any. */
  session(): { host: boolean; friendStates(): FriendState[] } | null;
  story(): StoryState;
  missions(): MissionState;
  stats(): FinaleStats;
  /** Your voice: sir, ma'am, or neither (security's word to you). */
  you(): 'm' | 'f' | 'x';
  /** The sky (lastnight/sky.ts via LastNight): 0 night, 1 first light; and where it is now. */
  setDawn(k: number): void;
  dawn(): number;
  flashes(): Flashes;
  haptic(strength: number, ms: number): void;
  /** A fade through black and back, running `fn` in the dark (net/fade.ts). */
  fade(fn: () => void): void;
  /** Put you somewhere (a viewpoint cut, in the dark of the fade), facing `yaw`, looking up `pitch` (flat screens). */
  place(x: number, z: number, yaw: number, pitch: number): void;
  /** Out of your sight. */
  unseen(p: Person): boolean;
  /** New onlookers for the crowd outside (crowd.add, as room allows). */
  spawn?(n: number): Person[];
  /** The ending started / was seen through (LastNight: the menu, the night's over). */
  onBegin?(): void;
  onEnd?(): void;
  /** The street's traffic (closed for the demolition). */
  streetTraffic?(on: boolean): void;
  /** The players in the room (you and friends) for the crowd's elbow room. */
  presenting(): boolean;
  /** Play again: a fresh night. */
  again(): void;
  /** Builds the implosion (tests pass a stand-in). */
  implosion?(d: ImplosionDeps): Implosion;
  /** The implosion's timing (tests: the stand-in's). */
  times?: typeof IMPLOSION_TIMES;
}

/** The crew's run speed, in step with crewlead.ts (m/s). */
const FIND_R = 7;

export class Finale {
  readonly net: FinaleNet;
  readonly auto = new AutoTrigger();
  private runner = new CueRunner();
  private cues: Cue[] = [];
  private cueKey = '';
  readonly alarm: Alarm;
  readonly guide: Guide;
  readonly outside: Outside;
  readonly evacuees: Evacuees;
  readonly credits: CreditsRoll;
  readonly nav: Nav;
  implosion: Implosion | null = null;
  gather: Gather | null = null;
  /** Your ending (from your keepsakes as it began). */
  tier: Ending = 'passing';
  everything = false;
  /** Where you are: inside, out front, at the line. */
  where: Where = 'inside';
  /** You started it inside (the evacuation's yours to run). */
  evacuating = false;
  /** Cues that ran (tests, debugging). */
  readonly log: string[] = [];
  private lead: LeadState[] = [];
  private crewOwned = false;
  private crewPaths = new Map<Person, { path: XZ[]; i: number; t: number; goal: XZ }>();
  private crewPrev = new Map<Person, Person['onUpdate']>();
  private waitSaid = -99;
  private t = 0;
  private guideT = 0;
  private lastRegion = '';
  private guard: { p: Person; prev: Person['onUpdate'] } | null = null;
  private dawn0 = 0;
  private wandering = false;
  private inCabT = 0;
  private fastForwarded = false;
  private outsideFilled = false;
  private topUp = 0;
  private settled = false;
  /** 0..1: the casino's music (cut while it's on). */
  musicMix = 1;
  /** 0..1: the indoor murmur (emptying out). */
  ambienceMix = 1;
  /** Debug (casino.implosion.hold): the implosion stops on its own clock, to be stepped by hand. */
  holdImplosion = false;

  constructor(private d: FinaleDeps) {
    this.net = new FinaleNet(() => d.roomNow());
    this.alarm = new Alarm({ scene: d.scene, listener: d.sound.listener, inXR: d.inXR, flashes: d.flashes });
    this.guide = new Guide(d.scene);
    this.nav = new Nav(d.crowd, d.world);
    this.outside = new Outside({
      scene: d.scene,
      world: d.world,
      quality: d.quality,
      center: () => this.implosion?.center ?? new THREE.Vector3(TOWER.center.x, TOWER.center.y, TOWER.center.z),
      takeGone: (n) => this.evacuees.takeGone(n),
      spawn: d.spawn,
      unseen: d.unseen,
      cough: (at) => d.sound.play('gasp', at, { volume: 0.25, rate: 0.6 + Math.random() * 0.2 }),
    });
    this.evacuees = new Evacuees({
      crowd: d.crowd,
      nav: this.nav,
      where: d.where,
      banks: d.banks,
      gather: () => this.gather!,
      keep: (p) => d.crew.buddies.some((b) => b.person === p) || p.role === 'guard' || p.role === 'buddy' || !!p.performer,
      unseen: d.unseen,
      you: () => d.feet(),
      ride: d.ride,
      slots: d.slots,
    });
    this.credits = new CreditsRoll({
      scene: d.scene,
      camera: d.camera,
      interaction: d.interaction,
      presenting: d.presenting,
      again: () => d.again(),
      wander: () => this.keepWandering(),
    });
  }

  get started() {
    return this.net.started;
  }

  /** Where you are in it now. */
  get phase(): FinalePhase {
    const m = this.marks();
    return phaseAt(this.d.roomNow(), this.net.S, this.net.F, m.done, this.where);
  }

  /**
   * The implosion's moments (plan.ts implosionMarks): its own times, and when
   * the cloud's thin edge gets to your line (from how far the line is).
   */
  private marks() {
    const im = this.implosion,
      g = this.gather;
    const line = im && g ? { dist: lineDistance(g, im.center), reach: im.dustReach ?? TOWER.dustReach, danger: im.dangerRadius } : undefined;
    return implosionMarks(this.d.times ?? IMPLOSION_TIMES, line);
  }

  /** Set it off: everything's done, or "Watch it come down" (a guest asks the host). */
  request() {
    this.net.request();
  }

  /** The Goals card's last item: where the ending stands. */
  goalState(): 'off' | 'evac' | 'outside' | 'done' {
    if (!this.started) return 'off';
    if (this.settled) return 'done';
    return this.where === 'inside' ? 'evac' : 'outside';
  }

  // ---- every frame ------------------------------------------------------------------------------

  update(dt: number) {
    const d = this.d;
    this.t += dt;
    const s = d.session();
    const host = !s || s.host;
    const friends = s ? s.friendStates() : [];
    if (!this.net.started && this.auto.update(dt, everythingDone(d.missions(), d.story()), true)) this.request();
    const f = d.feet();
    // Where you are (before the room hears it).
    if (this.net.started) this.where = this.gather && atSpot(this.gather, f) ? 'gathered' : outFront(f) ? 'outside' : 'inside';
    this.net.where = this.where;
    const ev = this.net.update(friends, host);
    if (ev === 'start') this.begin();
    if (!this.net.started) return;
    const now = d.roomNow();
    const key = `${this.net.S}|${this.net.F}`;
    if (key !== this.cueKey) {
      this.cueKey = key;
      this.cues = cueList(this.net.S!, this.net.F, this.marks());
    }
    if (this.where !== 'inside' && this.evacuating) this.cameOut();
    for (const c of this.runner.due(this.cues, now, this.where === 'inside')) this.cue(c);

    // The alarm: loud inside, muffled out front, faint at the line; gone once it's down.
    this.alarm.setIndoors(this.where === 'inside' ? 1 : this.where === 'outside' ? 0.22 : 0.08);
    this.alarm.update(dt);
    // Inside: the way out, your crew leading, the lifts going straight down, the timer.
    if (this.where !== 'gathered' && !this.runner.ran('fire')) this.guideOut(dt, f);
    else this.guide.hide();
    this.guide.update(dt);
    if (this.crewOwned) this.leadCrew(dt, f);
    if (this.where === 'inside' && this.evacuating) {
      if (d.express && this.inCabT >= 0) {
        this.inCabT += dt;
        if (this.inCabT > 1.2 && d.express()) {
          this.inCabT = -1;
          d.hud.toast('Express to the Lobby', 'info');
          this.crewSay('lift', ['crew_dev', 'crew_mikey']);
        }
      }
      const region = d.where(f);
      if (this.lastRegion && region !== this.lastRegion) this.crewCatchUp(f);
      this.lastRegion = region;
    }
    const left = timeLeft(now, this.net.S!, this.where === 'inside');
    const F = this.net.F;
    if (F !== null && now >= F - 10 && now < F) d.hud.setStatus(`Demolition in ${Math.ceil(F - now)}`);
    else if (left !== null && this.evacuating) d.hud.setStatus(`Get out · ${clock(left)}`);
    else if (this.where === 'outside' && !this.settled) d.hud.setStatus('Behind the police line, across the street');
    else if (!this.settled) d.hud.setStatus(F === null ? 'Waiting for everyone to get out' : null);
    // The sky coming up to first light as the night ends.
    if (!this.settled) d.setDawn(Math.max(d.dawn(), this.dawn0 + (1 - this.dawn0) * Math.min(1, (now - this.net.S!) / 150)));
    this.musicMix += (0 - this.musicMix) * Math.min(1, dt * 3);
    this.ambienceMix += ((this.where === 'inside' ? 0.25 : 1) - this.ambienceMix) * Math.min(1, dt * 1.5);
    // The implosion, on the room's clock: a late joiner catches it up at once; a slow frame (its own steps are
    // capped at 0.1 s) catches up over the next few, so the tower falls with the count and the crowd everywhere.
    const im = this.implosion;
    if (im && !this.holdImplosion) {
      if (F !== null && this.runner.ran('fire') && im.phase !== 'done') {
        const first = !this.fastForwarded;
        this.fastForwarded = true;
        let behind = Math.min(90, now - F) - im.time;
        const step = first ? 1 / 30 : 0.1;
        for (let k = first ? 2700 : 6; k > 0 && behind > 1e-3; k--) {
          const s = Math.min(step, behind);
          im.update(s);
          behind -= s;
        }
      } else im.update(dt);
    }
    this.outside.update(dt);
    this.credits.update(dt);
    // The crowd outside, once you're out there to see them; topped up as more get out (out of the doors).
    if (this.where !== 'inside' && this.gather && !this.settled) {
      const n = CROWD_OUT[d.quality.name] ?? 30;
      if (!this.outsideFilled) {
        this.outsideFilled = true;
        this.topUp = now + 1.5;
        this.outside.fill(Math.round(n * 0.6), Math.round(n * 0.4), DOORS);
      } else if (now >= this.topUp) {
        this.topUp = now + 1.5;
        const need = n - this.outside.watchers.length;
        if (need > 0) this.outside.fill(0, Math.min(4, need), DOORS);
      }
    }
  }

  /** This frame's exposure factor (main.ts multiplies around the render). */
  exposure() {
    return this.alarm.exposure();
  }

  // ---- starting --------------------------------------------------------------------------------

  private begin() {
    const d = this.d;
    this.implosion = d.implosion ? d.implosion(this.implosionDeps()) : new Implosion(this.implosionDeps());
    this.implosion.prime();
    this.gather = gatherPlan(this.implosion.center, this.implosion.dangerRadius);
    this.outside.setup(this.gather);
    d.streetTraffic?.(false);
    const story = d.story();
    this.tier = ending(story);
    this.everything = everythingDone(d.missions(), story);
    this.dawn0 = d.dawn();
    this.alarm.addFixtures(this.fixtures());
    const f = d.feet();
    this.where = atSpot(this.gather, f) ? 'gathered' : outFront(f) ? 'outside' : 'inside';
    this.evacuating = this.where === 'inside' && !this.net.late;
    this.lastRegion = d.where(f);
    this.evacuees.start();
    this.takeCrew();
    // Already out front: the boys are out here with you.
    if (this.where !== 'inside') this.crewCatchUp(f);
    d.onBegin?.();
    this.log.push(`begin ${this.where}${this.net.late ? ' late' : ''}`);
    // Late, or arriving now: you join outside, at the line.
    if (this.net.late) this.walkOut(false);
  }

  private implosionDeps(): ImplosionDeps {
    const d = this.d;
    return { scene: d.scene, camera: d.camera, quality: d.quality, inXR: d.inXR, sound: d.sound, haptic: d.haptic };
  }

  /** Strobes and EXIT signs: above every lift bank, and inside the front doors. */
  private fixtures() {
    const out: { x: number; y: number; z: number; yaw: number; sign?: string }[] = [];
    const seen = new Set<string>();
    for (const b of this.d.banks()) {
      if (b.landing === 'entrance') continue;
      const k = `${b.landing}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // On the landing wall (the cars extend +x; you stand to the −x side), between the call plate and the doors.
      out.push({ x: b.x - 0.08, y: 2.7, z: b.z + 1.3, yaw: -Math.PI / 2, sign: 'EXIT ▸ LOBBY' });
    }
    for (const dr of DOORS) out.push({ x: dr.x, y: 2.9, z: dr.z - 0.25, yaw: Math.PI, sign: 'EXIT' });
    return out;
  }

  // ---- the cues ---------------------------------------------------------------------------------

  private cue(c: Cue) {
    const d = this.d;
    this.log.push(c.id);
    const [id, arg] = c.id.split(':') as [string, string | undefined];
    const n = arg === undefined ? 0 : Number(arg);
    switch (id) {
      case 'alarm':
        this.alarm.start();
        d.hud.banner('EVACUATE', 'The demolition has been moved up');
        d.haptic(0.4, 120);
        break;
      case 'pa':
        this.pa(paLine(n));
        break;
      case 'crewFind':
        this.crewFind();
        break;
      case 'crewCall':
        this.crewSay('call', ['crew_rocco']);
        break;
      case 'warn':
        this.securityWarn(SECURITY_LINES.warn[d.you()]);
        break;
      case 'warn2':
        this.securityWarn(SECURITY_LINES.warn2);
        break;
      case 'escort':
        if (this.where === 'inside') this.walkOut(true);
        break;
      case 'foremanIntro':
        this.foreman(FOREMAN_LINES.intro);
        this.outside.react('phones');
        break;
      case 'foremanReady':
        this.foreman(FOREMAN_LINES.ready);
        break;
      case 'count': {
        this.foreman(foremanCount(n), true);
        d.hud.banner(String(n));
        this.chant(countLine(n), 0.5 + 0.04 * (10 - n));
        d.sound.play('crowdClap' as never, this.crowdAt(n), { volume: 0.35 + 0.04 * (10 - n) });
        if (n === 3 || n === 1) d.sound.play('crowdRoar' as never, this.crowdAt(n + 3), { volume: n === 1 ? 0.7 : 0.5 });
        if (n <= 3) d.haptic(0.15, 40);
        break;
      }
      case 'fire':
        this.alarm.stop();
        this.guide.hide();
        this.foreman(FOREMAN_LINES.fire, true);
        // (The blasts' flash on a flat screen, the pad's shocks and the rumble are the implosion's own, as sound brings them.)
        this.implosion?.fire({ onSettled: () => d.haptic(0.2, 120) });
        break;
      case 'charges':
        this.outside.react('gasp');
        break;
      case 'gasp':
        this.outside.react('gasp');
        this.crowdSay('gasp', 4);
        d.sound.play('gasp', this.crowdAt(2), { volume: 0.6 });
        for (const b of d.crew.buddies) b.person.gaspT = 1;
        break;
      case 'cheer':
        this.outside.react('cheer');
        d.sound.play('crowdCheer' as never, this.crowdAt(5), { volume: 0.9 });
        for (const b of d.crew.buddies) b.person.cheer = 2.2;
        break;
      case 'silence':
        this.ambienceMix = 0.4;
        break;
      case 'crewAwe':
        this.crewLine('crew_dev', CREW_EVAC.awe.crew_dev!);
        setTimeout(() => this.crewLine('crew_rocco', CREW_EVAC.awe.crew_rocco!), 4200);
        this.crowdSay('awe', 2);
        break;
      case 'dust':
        this.outside.dustIn(d.camera);
        d.haptic(0.25, 300);
        break;
      case 'cough':
        this.outside.react('cough');
        this.crowdSay('cough', 3);
        setTimeout(() => this.crewLine('crew_mikey', CREW_EVAC.awe.crew_mikey!), 2500);
        break;
      case 'settled':
        this.settled = true;
        d.setDawn(1);
        this.foreman(FOREMAN_LINES.after);
        this.outside.sealDoors(DOORS);
        d.hud.banner('NO TOMORROW', 'Goodbye, Palazzo Lago');
        d.hud.setStatus(null);
        break;
      case 'reflect': {
        const [who, line] = CREW_REFLECT[this.tier][n] ?? [];
        if (who) this.crewLine(who, line);
        break;
      }
      case 'group':
        this.groupMoment();
        break;
      case 'credits':
        d.onEnd?.();
        this.credits.show(credits(d.story(), d.stats(), this.everything));
        break;
    }
  }

  // ---- voices ----------------------------------------------------------------------------------

  /** The PA, through the building (a caption until it's recorded). Inside only. */
  private pa(text: string) {
    this.d.voices.talk({ who: PA.name, text, voice: elVoice(PA.id), at: null, priority: true, group: 'evac-pa', recordedOnly: true, captionFallback: true, volume: 0.9 });
  }

  /** The foreman on the bullhorn, from the line. `quick`: the count (no caption fallback beyond the banner). */
  private foreman(text: string, quick = false) {
    const g = this.gather;
    const at = g ? new THREE.Vector3(g.x0 + 4, 2, g.lineZ - 1.5) : null;
    this.d.voices.talk({ who: FOREMAN.name, text, voice: elVoice(FOREMAN.id), at: at ? () => at : null, priority: true, group: 'evac-foreman', recordedOnly: true, captionFallback: !quick, volume: 1 });
  }

  /** The regulars in the crowd shouting a take together (only the ones recorded: no captions for a crowd). */
  private chant(text: string, volume: number) {
    let k = 0;
    for (const id of CROWD_VOICES) {
      const v = elVoice(id);
      if (!this.d.voices.has(v, text)) continue;
      const at = this.outside.voiceAt(k, (p) => this.d.voices.fits?.(p, v) ?? true) ?? this.crowdAt(k);
      this.d.voices.talk({ who: '', text, voice: v, at: () => at, group: `evac-crowd-${k++}`, recordedOnly: true, captionFallback: false, volume });
    }
  }

  /** A few of the regulars react, each their own take (recorded ones only). */
  private crowdSay(kind: keyof typeof CROWD_REACT, n: number) {
    const ids = Object.keys(CROWD_REACT[kind]).filter((id) => this.d.voices.has(elVoice(id), CROWD_REACT[kind][id]));
    for (let k = 0; k < Math.min(n, ids.length); k++) {
      const id = ids[(k * 3 + Math.floor(this.t)) % ids.length];
      const at = this.outside.voiceAt(k + 2, (p) => this.d.voices.fits?.(p, elVoice(id)) ?? true) ?? this.crowdAt(k);
      setTimeout(() => this.d.voices.talk({ who: '', text: CROWD_REACT[kind][id], voice: elVoice(id), at: () => at, group: `evac-react-${k}`, recordedOnly: true, captionFallback: false, volume: 0.6 }), k * 450 + Math.random() * 300);
    }
  }

  private crowdAt(k: number): THREE.Vector3 {
    const g = this.gather;
    if (!g) return this.d.feet().clone().setY(1.6);
    return new THREE.Vector3(g.crowd.x0 + ((k * 7.3) % (g.crowd.x1 - g.crowd.x0)), 1.6, g.crowd.z0 + 1.5 + (k % 3));
  }

  private buddy(id: CrewId) {
    return this.d.crew.buddies.find((b) => 'crew_' + b.name.toLowerCase() === id) ?? null;
  }

  /** One of the boys says a line (his own voice; a caption until it's recorded, his mouth still). */
  private crewLine(id: CrewId, line: string) {
    const b = this.buddy(id);
    if (b) this.d.crew.say(b, line, true);
    else this.d.hud.say(id.slice(5, 6).toUpperCase() + id.slice(6), line);
  }

  /** The first of `who` with a line for the moment says it. */
  private crewSay(moment: keyof typeof CREW_EVAC, who: CrewId[]) {
    for (const id of who) {
      const line = CREW_EVAC[moment][id];
      if (line) return this.crewLine(id, line);
    }
  }

  // ---- your crew -------------------------------------------------------------------------------

  /** The boys are yours to lead out now (their own hanging-out steps aside). */
  private takeCrew() {
    if (this.crewOwned) return;
    this.crewOwned = true;
    for (const b of this.d.crew.buddies) {
      const p = b.person;
      this.crewPrev.set(p, p.onUpdate);
      p.onUpdate = () => {};
    }
  }

  /** Handing them back (hanging out where they stand now). */
  private releaseCrew() {
    if (!this.crewOwned) return;
    this.crewOwned = false;
    for (const b of this.d.crew.buddies) {
      const p = b.person;
      p.onUpdate = this.crewPrev.get(p);
      this.d.crew.relocate(p, p.pos.clone());
    }
  }

  /** They come looking for you: in from behind you (wherever they were), then shout. */
  private crewFind() {
    const f = this.d.feet();
    const fwd = this.d.camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    this.d.crew.buddies.forEach((b, i) => {
      const p = b.person;
      const same = this.d.where(p.pos) === this.d.where(f) && Math.hypot(p.pos.x - f.x, p.pos.z - f.z) < 25;
      if (same) return;
      p.pos.copy(this.spotNear(f, fwd, FIND_R + i * 0.8, i));
      p.away = false;
    });
    this.crewSay('find', ['crew_rocco']);
  }

  /** Free ground `r` behind you (out of sight if there's room), clear to walk to you. */
  private spotNear(f: THREE.Vector3, fwd: THREE.Vector3, r: number, i: number): THREE.Vector3 {
    const w = this.d.world;
    for (const a of [Math.PI, Math.PI + 0.6, Math.PI - 0.6, Math.PI / 2, -Math.PI / 2, 0]) {
      for (const rr of [r, r * 0.6, 2.5]) {
        const ang = Math.atan2(fwd.x, fwd.z) + a + (i - 1) * 0.15;
        const x = f.x + Math.sin(ang) * rr,
          z = f.z + Math.cos(ang) * rr;
        if (w.isFree(x, z, 0.3, true) && this.nav.path(f, { x, z })?.length === 2) return new THREE.Vector3(x, f.y, z);
      }
    }
    return new THREE.Vector3(f.x + 1 + i * 0.6, f.y, f.z + 1);
  }

  /** You took the lift: they came down with you (or in the next car), just behind you. */
  private crewCatchUp(f: THREE.Vector3) {
    const fwd = this.d.camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    this.d.crew.buddies.forEach((b, i) => {
      b.person.pos.copy(this.spotNear(f, fwd, 2.2 + i * 0.5, i));
      this.crewPaths.delete(b.person);
    });
    this.lead = [];
  }

  /** You're out the doors (or were walked out). */
  private cameOut() {
    this.evacuating = false;
    this.inCabT = -1;
    this.d.hud.setStatus(null);
    this.crewSay('outside', ['crew_mikey']);
    setTimeout(() => this.crewSay('outside', ['crew_rocco']), 3200);
    // They came out with you.
    const f = this.d.feet();
    if (this.d.crew.buddies.some((b) => Math.hypot(b.person.pos.x - f.x, b.person.pos.z - f.z) > 12)) this.crewCatchUp(f);
  }

  /** The way out from here (you first): the next step, then what follows it outside. */
  private wayOut(f: THREE.Vector3): XZ[] | null {
    const g = this.gather!;
    const step = nextStep(this.d.where(f), f, this.d.banks(), g);
    if (step.kind === 'lift' || (step.kind === 'door' && inLobby(f))) {
      return this.nav.path(f, step.at) ?? [{ x: f.x, z: f.z }, step.at];
    }
    // Outside: round the hedge and the barricades' end, to your place.
    const pts: XZ[] = [{ x: f.x, z: f.z }];
    if (step.kind === 'door') pts.push(step.at);
    let at: XZ = step.kind === 'door' ? step.at : f;
    for (let k = 0; k < 4; k++) {
      const s = nextStep('entrance', at, this.d.banks(), g);
      pts.push(s.at);
      if (s.kind === 'spot') break;
      at = s.at;
    }
    return pts;
  }

  private guideOut(dt: number, f: THREE.Vector3) {
    this.guideT -= dt;
    if (this.guideT > 0) return;
    this.guideT = 0.5;
    const path = this.wayOut(f);
    this.guide.show(path, (x, z) => this.d.world.groundAt(x, z));
    this.curPath = path;
  }
  private curPath: XZ[] | null = null;

  private leadCrew(dt: number, f: THREE.Vector3) {
    const bs = this.d.crew.buddies;
    let goals: { goal: XZ; speed: number; waiting: boolean; startedWaiting: boolean }[];
    if (this.where === 'gathered' || this.runner.ran('fire') || this.settled) {
      // At the line: either side of you.
      const g = this.gather!;
      goals = bs.map((b, i) => {
        const spot = Math.hypot(f.x - g.spot.x, f.z - g.spot.z) < 4 ? g.crew[i % 3] : { x: f.x + (i - 1) * 1.1, z: f.z + 0.4 };
        const dd = Math.hypot(spot.x - b.person.pos.x, spot.z - b.person.pos.z);
        return { goal: spot, speed: dd < 0.15 ? 0 : dd > 3 ? 3.2 : 1.4, waiting: false, startedWaiting: false };
      });
    } else {
      const path = this.curPath ?? [{ x: f.x, z: f.z }];
      goals = leadGoals(f, path, bs.map((b) => b.person.pos), this.lead);
      if (goals.some((g) => g.startedWaiting) && this.t - this.waitSaid > 9) {
        this.waitSaid = this.t;
        const i = goals.findIndex((g) => g.startedWaiting);
        const id = ('crew_' + bs[i].name.toLowerCase()) as CrewId;
        this.crewLine(id, CREW_EVAC.wait[id] ?? CREW_EVAC.wait.crew_rocco!);
      }
    }
    bs.forEach((b, i) => this.walkBuddy(b.person, goals[i], f, dt));
  }

  /** One of the boys toward his goal: along the routes when the straight way's blocked. */
  private walkBuddy(p: Person, o: { goal: XZ; speed: number; waiting: boolean }, you: THREE.Vector3, dt: number) {
    let to: XZ = o.goal;
    if (o.speed > 0) {
      let c = this.crewPaths.get(p);
      if (!c || (c.t -= dt) <= 0 || Math.hypot(c.goal.x - o.goal.x, c.goal.z - o.goal.z) > 1.5) {
        const path = this.nav.path(p.pos, o.goal) ?? [p.pos, o.goal];
        c = { path, i: 1, t: 0.7, goal: { ...o.goal } };
        this.crewPaths.set(p, c);
      }
      while (c.i < c.path.length - 1 && Math.hypot(c.path[c.i].x - p.pos.x, c.path[c.i].z - p.pos.z) < 0.4) c.i++;
      to = c.path[c.i] ?? o.goal;
    }
    const dx = to.x - p.pos.x,
      dz = to.z - p.pos.z;
    const dd = Math.hypot(dx, dz);
    const want = o.speed > 0 && dd > 0.1 ? o.speed : 0;
    p.moving += (want - p.moving) * Math.min(1, dt * 5);
    if (dd > 0.05 && p.moving > 0.02) {
      const s = Math.min(dd, p.moving * dt);
      p.pos.x += (dx / dd) * s;
      p.pos.z += (dz / dd) * s;
      p.walkPhase += p.moving * dt * 5;
    }
    // Facing where he's going, or you while he waits (or stands).
    const ty = want > 0 ? Math.atan2(dx, dz) : this.settled || this.runner.ran('fire') ? Math.atan2((this.implosion?.center.x ?? p.pos.x) - p.pos.x, (this.implosion?.center.z ?? p.pos.z - 1) - p.pos.z) : Math.atan2(you.x - p.pos.x, you.z - p.pos.z);
    let dy = ty - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * 6);
  }

  /** The group moment: the boys turn to you, hands up, high fives all round. */
  private groupMoment() {
    const f = this.d.feet();
    this.d.crew.buddies.forEach((b, i) => {
      const p = b.person;
      p.yaw = Math.atan2(f.x - p.pos.x, f.z - p.pos.z);
      setTimeout(() => {
        p.cheer = Math.max(p.cheer, 1.4);
        p.waveT = Math.max(p.waveT, 1.6);
        this.d.sound.play('dab', p.pos.clone().setY(1.5), { volume: 0.6 });
      }, 600 + i * 900);
    });
    this.crewLine('crew_rocco', CREW_EVAC.group.crew_rocco!);
    setTimeout(() => this.crewLine('crew_mikey', CREW_EVAC.group.crew_mikey!), 2400);
    setTimeout(() => this.crewLine('crew_dev', CREW_EVAC.group.crew_dev!), 4200);
    this.d.haptic(0.35, 80);
  }

  // ---- security ---------------------------------------------------------------------------------

  /** Security comes up to you (the nearest guard on your floor, else one from round the corner) and says so. */
  private securityWarn(text: string) {
    if (this.where !== 'inside') return;
    const f = this.d.feet();
    let g = this.guard?.p ?? null;
    if (!g) {
      const region = this.d.where(f);
      let best: Person | null = null,
        bd = 60;
      for (const p of this.d.crowd.people) {
        if (p.role !== 'guard' || p.away || this.d.where(p.pos) !== region) continue;
        const dd = Math.hypot(p.pos.x - f.x, p.pos.z - f.z);
        if (dd < bd) {
          bd = dd;
          best = p;
        }
      }
      if (best) {
        this.guard = { p: best, prev: best.onUpdate };
        best.steered = true;
        best.seated = false;
        // Too far to walk up in time: round the corner behind you.
        if (bd > 14) {
          const fwd = this.d.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
          best.pos.copy(this.spotNear(f, fwd, 6, 0));
        }
        best.onUpdate = (p, dt) => {
          const you = this.d.feet();
          if (this.where !== 'inside') return;
          const dd = Math.hypot(you.x - p.pos.x, you.z - p.pos.z);
          this.walkBuddy(p, { goal: dd > 1.6 ? { x: you.x + ((p.pos.x - you.x) / dd) * 1.4, z: you.z + ((p.pos.z - you.z) / dd) * 1.4 } : p.pos, speed: dd > 1.6 ? (dd > 5 ? 2.8 : 1.4) : 0, waiting: false }, you, dt);
        };
      }
      g = best;
    }
    if (g) this.d.voices.talk({ who: 'Security', text, voice: elVoice('security'), at: mouthAt(g), speaker: g, priority: true, group: 'evac-security', recordedOnly: true, captionFallback: true });
    else this.d.hud.say('Security', text);
  }

  /** Walked out: a fade, and you're at your place on the line (and so are the boys). */
  private walkOut(said: boolean) {
    const g = this.gather!;
    if (said) this.securityWarn(SECURITY_LINES.escort);
    const go = () => {
      this.d.place(g.spot.x, g.spot.z, g.yaw, g.pitch);
      this.d.crew.buddies.forEach((b, i) => {
        b.person.pos.set(g.crew[i % 3].x, 0, g.crew[i % 3].z);
        this.crewPaths.delete(b.person);
      });
      this.where = 'gathered';
      this.evacuating = false;
      if (this.guard) {
        this.guard.p.onUpdate = this.guard.prev;
        this.guard = null;
      }
      this.log.push('placed');
    };
    setTimeout(() => this.d.fade(go), said ? 1800 : 0);
  }

  // ---- after ------------------------------------------------------------------------------------

  /** Stay: the street dusty, the tower gone, the crowd drifting off; the boys hang out where they are. */
  keepWandering() {
    if (this.wandering) return;
    this.wandering = true;
    this.outside.react('disperse');
    this.releaseCrew();
    this.musicMix = 0;
    this.d.hud.toast('The street is yours. The tower is gone.', 'info');
  }

  /** Debug: jump straight to "everything done" (main.ts wires the state; this starts the beat). */
  get debug() {
    return { cues: this.cues, runner: this.runner, where: this.where, S: this.net.S, F: this.net.F, phase: this.phase, log: this.log.slice(-30) };
  }

  dispose() {
    this.alarm.dispose();
    this.guide.dispose();
    this.outside.dispose();
    this.implosion?.dispose();
  }
}

const mouthAt = (p: Person) => {
  const v = new THREE.Vector3();
  return Object.assign(() => v.set(p.pos.x, p.pos.y + 1.62 * ((p.look?.height ?? 1.8) / 1.8), p.pos.z), { speaker: p });
};
