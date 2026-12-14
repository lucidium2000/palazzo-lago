import * as THREE from 'three';
import type { Sound } from '../audio';
import type { Crew } from '../crew';
import type { Goal as HudGoal, Hud } from '../hud';
import { FACADE_Z, onEntrance } from '../areas/entranceplan';
import { STAGE } from '../areas/pool';
import { setDawn, syncSky } from './sky';
import {
  claimReward,
  currentGoal,
  dawn,
  everythingDone,
  freshNight,
  goal,
  goalLine,
  GOALS,
  goalsDone,
  INTRO,
  keepsake,
  MILESTONE_REWARD,
  MILESTONES,
  nightEvent,
  SECRET_REWARD,
  skip,
  tickNight,
  type CrewName,
  type Goal,
  type GoalId,
  type KeepId,
  type NightEvent,
  type NightState,
} from './story';

/**
 * The Last Night in the running game: it's on from the moment you arrive.
 * Listens to what you do around the resort (main.ts feeds it events and it
 * polls a few things itself), ticks the goals off the one list (story.ts),
 * hands out each goal's keepsake with its staff and crew lines and pays its
 * chips (one event: one goal, one keepsake, once), relaxes a goal you're stuck
 * on, brings the dawn up, frames the night as you walk in (the intro) and
 * hands over to the ending (finale/) out front or once everything's done.
 *
 * Nothing is saved: every load is a fresh night.
 */

/**
 * Where earlier builds kept the night and the arrival objectives
 * (localStorage): never read back now, only cleared.
 */
export const KEY = 'palazzo-lago.lastnight.v1';
export const OLD_KEYS = [KEY, 'palazzo-lago.objectives'];

/** The intro's beats (s after it starts). */
export const INTRO_BEATS = { lead: 1.5, list: 6.5, close: 11, done: 13 } as const;
/** The intro waits this long after the game starts (the valet's welcome first) ... */
export const INTRO_MIN = 6;
/** ... and starts by this long at the latest, wherever you are. */
export const INTRO_MAX = 40;

export interface LastNightDeps {
  hud: Hud;
  sound: Sound;
  crew: Crew;
  feet(): THREE.Vector3;
  inXR(): boolean;
  /** Which area the feet are in (areas.where: 'pool', 'suite', …). */
  where(f: THREE.Vector3): string;
  /** casino.setDawn: the light outdoors and in the suite. */
  lightDawn(k: number): void;
  hasKey(): boolean;
  /** Where your bag is (luggage.ts: 'suite' once it's inside Suite 3201); null: no bag. */
  bagZone?(): string | null;
  wearing(): { shades: boolean; hat: boolean };
  /** Notes you've played on the grand piano (a running count), and whether you're at its keys. */
  pianoNotes(): number;
  atPiano(): boolean;
  swimming(): boolean;
  concertLive(): boolean;
  atDecks(): boolean;
  /** Busy with something that shouldn't be talked over (a fight). */
  busy(): boolean;
  /** The game's started (the start screen's gone). */
  started(): boolean;
  /** The list should be redrawn (the Goals board, the HUD's list). */
  refreshGoals(): void;
  /** A keepsake's moment (missionfx.ts): what it is, what it paid, what's next. */
  celebrate?(c: KeepsakeMoment): void;
  /** Chips for a goal (once each), a milestone, a secret. */
  reward?(amount: number): void;
  /** Stuck too long: the goal relaxed (the watch pulses, a line says what counts now). */
  relaxed?(g: Goal): void;
  /** The intro's done (the watch pulses: the list is there). */
  introDone?(): void;
}

/** What a keepsake's celebration shows. */
export interface KeepsakeMoment {
  kind: 'keepsake' | 'milestone';
  /** Which goal or secret (celebrated once each). */
  id: KeepId;
  secret?: boolean;
  tag: string;
  name: string;
  reward: number;
  next: { label: string; title: string; why?: string; where?: string } | null;
}

/** An award waiting its turn (they never talk over each other). */
interface Award {
  id: KeepId;
  amount: number;
}

export class LastNight {
  state: NightState = freshNight();
  private zoneT = 0;
  private pianoBase = 0;
  private pianoSeen = 0;
  private dwell = { front: 0, decks: 0 };
  private queue: Award[] = [];
  private showing = 0;
  private dawnShown = -1;
  private sinceStart = 0;
  private toldOutFront = false;
  /** The intro: not yet (-1), running (s since it began), or over (Infinity). */
  private introT = -1;
  private introEl: HTMLDivElement | null = null;
  /** Something changed (the wrist menu, the HUD). */
  onChange: (() => void) | null = null;
  /** The ending (finale/): "Watch it come down" out front runs it. */
  runFinale: (() => void) | null = null;
  /** The ending is under way (finale/): nothing more to earn. */
  watching = false;
  /** Keepsakes presented (tests). */
  presented: KeepId[] = [];

  constructor(private d: LastNightDeps) {
    try {
      for (const k of OLD_KEYS) localStorage.removeItem(k);
    } catch {
      /* private mode */
    }
    this.applyDawn(true);
  }

  /** The night is on (always, until the credits roll). */
  get started() {
    return !this.state.ended;
  }

  /** What the crew suggests now (null: all done). */
  get current(): Goal | null {
    return currentGoal(this.state);
  }

  private changed() {
    this.d.refreshGoals();
    this.onChange?.();
  }

  // ---- the intro ------------------------------------------------------------------------------

  /** The intro is showing (its beats still to come). */
  get introRunning() {
    return this.introT >= 0 && this.introT !== Infinity;
  }

  /** Has the intro been (or is it being) shown. */
  get introStarted() {
    return this.introT !== -1;
  }

  /** The night begins: a short framing as you walk in. Non-blocking; skippable. */
  startIntro() {
    if (this.introT !== -1) return;
    this.introT = 0;
    this.d.sound.play('fanfare', undefined, { volume: 0.3 });
    if (this.d.inXR()) this.d.hud.vrInfo(INTRO.card);
    else this.showIntroCard();
  }

  /** The opening (cutscene/) told the premise already: no lobby intro this night. */
  introSeen() {
    if (this.introT === -1) this.introT = Infinity;
  }

  /** Cut the intro short (its card goes, the lines not yet said aren't). */
  skipIntro() {
    if (!this.introRunning) return;
    this.introT = Infinity;
    this.hideIntroCard();
    this.d.introDone?.();
  }

  private introBeat(prev: number, now: number) {
    const at = (t: number) => prev < t && now >= t;
    const say = (b: { who: CrewName; line: string }) => this.crewSay(b.who, b.line);
    if (at(INTRO_BEATS.lead)) say(INTRO.lead);
    if (at(INTRO_BEATS.list)) say(INTRO.list);
    if (at(INTRO_BEATS.close)) say(INTRO.close);
    if (at(INTRO_BEATS.done)) {
      this.introT = Infinity;
      this.hideIntroCard();
      this.d.introDone?.();
    }
  }

  private showIntroCard() {
    if (typeof document === 'undefined' || !document.body?.appendChild) return;
    injectStyle();
    const el = (this.introEl ??= document.createElement('div'));
    el.id = 'ln-intro';
    el.setAttribute('role', 'status');
    el.innerHTML = `<b>${INTRO.title}</b><span>${INTRO.cardScreen}</span><button type="button" aria-label="Skip the intro">Skip</button>`;
    // With the toasts, up top (never the middle of the view).
    const host = document.getElementById('toasts');
    if (host?.prepend) host.prepend(el);
    else (document.getElementById('hud') ?? document.body).appendChild(el);
    el.querySelector?.('button')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.skipIntro();
    });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => el.classList.add('on'));
    else el.classList.add('on');
  }

  private hideIntroCard() {
    const el = this.introEl;
    if (!el) return;
    el.classList.remove('on');
    setTimeout(() => el.remove(), 400);
  }

  // ---- the ending ------------------------------------------------------------------------------

  /** You're out front and the ending isn't under way: "Watch it come down". */
  canFinale(): boolean {
    return this.started && !this.watching && this.outFront(this.d.feet());
  }

  finale() {
    if (this.canFinale()) this.runFinale?.();
  }

  /** The ending's begun (finale/: the alarm, or "Watch it come down"). */
  beginWatching() {
    if (this.watching) return;
    this.watching = true;
    this.skipIntro();
    this.onChange?.();
  }

  /** The credits roll: the night's over (nothing saved: the next load is a fresh night). */
  endNight() {
    this.watching = false;
    this.state = { ...this.state, ended: true };
    this.changed();
  }

  /** Everything on the list done or skipped (the ending's trigger, finale/plan.ts). */
  get everything() {
    return everythingDone(this.state);
  }

  /** The sky, set by the ending (0 night, 1 first light). */
  setSky(k: number) {
    if (Math.abs(k - this.dawnShown) > 1e-3) this.dawnTo(k);
  }

  get sky() {
    return Math.max(0, this.dawnShown);
  }

  // ---- events -------------------------------------------------------------------------------

  /** Something happened in the resort. */
  event(e: NightEvent) {
    if (this.watching) return;
    const o = nightEvent(this.state, e);
    if (o.state === this.state) return;
    this.state = o.state;
    this.finish(o.completed);
    if (o.secret) this.queue.push({ id: o.secret, amount: SECRET_REWARD });
    this.changed();
  }

  ate(counter: string) {
    this.event({ kind: 'ate', counter });
  }

  /** Skip the suggested (or a named) goal, if it may be (your room, or relaxed after being stuck). */
  skip(id: GoalId | null = this.current?.id ?? null): boolean {
    if (!id) return false;
    const s = skip(this.state, id);
    if (s === this.state) return false;
    this.state = s;
    this.changed();
    const cur = this.current;
    this.d.hud.toast(cur ? `Skipped · Next: ${goalLine(cur, this.state)}` : 'Skipped', 'info');
    return true;
  }

  /** Ticks one off directly (tests, debugging): as if it happened. */
  complete(id: GoalId) {
    if (this.state.done.includes(id)) return;
    this.state = { ...this.state, done: [...this.state.done, id] };
    this.finish([id]);
    this.changed();
  }

  private finish(ids: GoalId[]) {
    for (const id of ids) {
      const r = claimReward(this.state, id);
      this.state = r.state;
      const n = this.state.done.indexOf(id) + 1;
      const mile = MILESTONES[n] ? MILESTONE_REWARD : 0;
      this.queue.push({ id, amount: r.amount + mile });
    }
  }

  /** The crew's nudge toward a goal (goalscard.ts Nudger): its hint from one of the boys. */
  hint(id: string) {
    const g = GOALS.find((x) => x.id === id);
    if (g?.hint) this.crewSay(g.crew, g.hint);
  }

  // ---- every frame --------------------------------------------------------------------------

  update(dt: number) {
    // The dawn veils follow their domes through the portal culler.
    syncSky();
    if (this.watching || this.state.ended) return;
    const f = this.d.feet();
    if (this.d.hasKey() && !this.state.done.includes('checkin')) this.event({ kind: 'checkin' });
    if (!this.d.started()) return;
    this.sinceStart += dt;

    // The intro: once you've walked in (or a while after arriving, wherever you are).
    if (this.introT === -1 && !this.d.busy() && this.sinceStart > INTRO_MIN && (!this.outFront(f) || this.sinceStart > INTRO_MAX)) this.startIntro();
    else if (this.introRunning) {
      const prev = this.introT;
      this.introT += dt;
      this.introBeat(prev, this.introT);
    }

    if ((this.zoneT -= dt) <= 0) {
      this.zoneT = 0.5;
      this.event({ kind: 'zone', zone: this.d.where(f) });
      const bz = this.d.bagZone?.();
      if (bz) this.event({ kind: 'bag', zone: bz });
      // Shades and a hat, paid for and on (polled: paying for what you already wear changes nothing visible).
      this.event({ kind: 'wearing', ...this.d.wearing() });
      if (this.d.swimming()) this.event({ kind: 'swim' });
    }

    // The piano: a few bars played yourself.
    const notes = this.d.pianoNotes();
    if (this.d.atPiano()) {
      if (this.pianoSeen === 0 || notes < this.pianoBase) this.pianoBase = notes;
      this.pianoSeen = 1;
      if (notes - this.pianoBase >= 12) this.event({ kind: 'pianoPlayed' });
    } else this.pianoSeen = 0;

    // Somewhere for a few seconds: the front row while she's on, the decks.
    this.dwell.front = this.d.concertLive() && this.frontRow(f) ? this.dwell.front + dt : 0;
    if (this.dwell.front > 4) this.event({ kind: 'concertFront' });
    this.dwell.decks = this.d.atDecks() ? this.dwell.decks + dt : 0;
    if (this.dwell.decks > 20) this.event({ kind: 'decks' });
    const out = this.outFront(f);
    if (out) this.event({ kind: 'outFront' });
    // Out front for the first time with something done: how to end it.
    if (out && !this.toldOutFront && goalsDone(this.state) > 0 && !this.introRunning) {
      this.toldOutFront = true;
      this.d.hud.toast('Out front. Watch it come down whenever you are ready: Goals (N) or the wrist menu.', 'info');
    }

    // Stuck on the suggested goal a long while: it relaxes (and may be skipped).
    const k = tickNight(this.state, dt);
    this.state = k.state;
    if (k.relaxedNow) {
      if (k.completed.length) this.finish(k.completed);
      this.changed();
      if (!k.completed.length) this.d.relaxed?.(goal(k.relaxedNow));
    }

    // One award at a time (not over the intro's lines, nor a fight).
    this.showing = Math.max(0, this.showing - dt);
    if (this.showing === 0 && this.queue.length && !this.d.busy() && !(this.introRunning && this.introT < INTRO_BEATS.close)) this.present(this.queue.shift()!);
    this.applyDawn(false);
  }

  // ---- presenting ---------------------------------------------------------------------------

  private present(a: Award) {
    const k = keepsake(a.id);
    this.presented.push(a.id);
    this.showing = 9;
    const n = goalsDone(this.state);
    const mile = !k.secret ? MILESTONES[this.state.done.indexOf(a.id as GoalId) + 1] : undefined;
    if (a.amount > 0) this.d.reward?.(a.amount);
    const cur = this.current;
    const moment: KeepsakeMoment = {
      kind: mile ? 'milestone' : 'keepsake',
      id: a.id,
      secret: !!k.secret,
      tag: mile ?? (k.secret ? 'SECRET KEEPSAKE' : `KEEPSAKE ${this.state.done.indexOf(a.id as GoalId) + 1}/${GOALS.length}`),
      name: k.name,
      reward: a.amount,
      next: cur ? { label: 'Next', title: goalLine(cur, this.state), why: cur.why, where: cur.where } : null,
    };
    if (this.d.celebrate) this.d.celebrate(moment);
    else {
      this.d.sound.play('fanfare', undefined, { volume: 0.45 });
      this.d.hud.toast(`★ ${moment.tag} · ${k.name}${cur ? ` · Next: ${cur.watch}` : ''}`, 'win');
    }
    setTimeout(() => this.d.hud.say(k.staff, k.staffLine, { direct: true }), 1400);
    setTimeout(() => this.crewSay(k.crew, k.crewLine), 5200);
    if (!k.secret && n === GOALS.length) setTimeout(() => this.d.hud.banner('FIRST LIGHT', 'Every room said goodbye.'), 8000);
  }

  /** One of the boys says a line (a caption until it's recorded), or the HUD does without him. */
  private crewSay(who: CrewName, line: string) {
    const b = this.d.crew.buddies.find((x) => x.name === who) ?? null;
    if (b) this.d.crew.say(b, line, true);
    else this.d.hud.say(who, line);
  }

  // ---- where you are ------------------------------------------------------------------------

  private frontRow(f: THREE.Vector3) {
    return f.x > STAGE.x0 - 1 && f.x < STAGE.x1 + 1 && f.z > STAGE.z1 && f.z - STAGE.z1 < 3.2;
  }

  /** Out under the canopy or on the drive, outside the glass. */
  outFront(f: THREE.Vector3) {
    return onEntrance(f.x) && f.z > FACADE_Z + 1.5;
  }

  // ---- dawn ---------------------------------------------------------------------------------

  private applyDawn(now: boolean) {
    const k = dawn(this.state);
    if (!now && k === this.dawnShown) return;
    this.dawnTo(k);
  }

  private dawnTo(k: number) {
    this.dawnShown = k;
    setDawn(k);
    this.d.lightDawn(k);
    syncSky();
  }

  // ---- the HUD's short list (hud.setGoals: the "Tonight" pill on a screen) ----------------------

  goals(): { title: string; goals: HudGoal[] } {
    const s = this.state;
    return { title: 'Last Night', goals: GOALS.map((g) => ({ id: 'g-' + g.id, label: g.watch, done: s.done.includes(g.id) })) };
  }
}

function injectStyle() {
  if (document.getElementById('ln-intro-style')) return;
  const st = document.createElement('style');
  st.id = 'ln-intro-style';
  st.textContent = `
#ln-intro { width: min(600px, 100%); box-sizing: border-box; display: grid; grid-template-columns: 1fr auto; column-gap: 12px; align-items: center; padding: 10px 14px 10px 18px; border-radius: 16px; background: rgba(16, 11, 8, 0.92); border: 1.5px solid #d8b25a; color: #f3e6c4; opacity: 0; transform: translateY(-8px); transition: opacity 0.4s, transform 0.4s; pointer-events: auto; }
#ln-intro.on { opacity: 1; transform: none; }
#ln-intro b { grid-column: 1; font-family: Georgia, serif; font-style: italic; font-size: 18px; letter-spacing: 0.08em; color: #f3dc9a; }
#ln-intro span { grid-column: 1; font-size: 15px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#ln-intro button { grid-column: 2; grid-row: 1 / span 2; font: inherit; font-size: 13px; padding: 4px 12px; border-radius: 999px; border: 1px solid #d8b25a; background: transparent; color: #f3e6c4; cursor: pointer; }
`;
  document.head.appendChild(st);
}
