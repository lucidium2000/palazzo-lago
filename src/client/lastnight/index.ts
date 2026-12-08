import * as THREE from 'three';
import type { Sound } from '../audio';
import type { Crew } from '../crew';
import type { Goal, Hud } from '../hud';
import { FACADE_Z, onEntrance, REVOLVING } from '../areas/entranceplan';
import { STAGE } from '../areas/pool';
import { SUITE } from '../areas/suite';
import { goalsView } from '../goals';
import { freshMissions } from '../missions';
import { setDawn, syncSky } from './sky';
import {
  apply,
  COUNTERS,
  dawn,
  ENDINGS,
  ending,
  freshState,
  KEEPSAKES,
  keepsake,
  nextHint,
  ROOMS,
  roomsKept,
  secretsKept,
  skyLabel,
  type Counter,
  type KeepId,
  type RoomId,
  type StoryEvent,
  type StoryState,
} from './story';

/**
 * The Last Night in the running game: listens to what you do around the
 * resort (main.ts feeds it events and it polls a few things), hands out the
 * keepsakes, brings the dawn up, nudges now and then, and runs the finale out
 * front. Until you start it, it does nothing but mention the notice once.
 */

/**
 * Where an earlier build kept the night (localStorage). Every load is a fresh
 * night now, like the key card, the buzz and the arrival objectives: nothing
 * carries over, so it's never read back, only cleared.
 */
export const KEY = 'palazzo-lago.lastnight.v1';
/** Seconds without a new keepsake before the crew suggests a room, and between suggestions. */
const HINT_FIRST = 300;
const HINT_EVERY = 420;

export interface LastNightDeps {
  hud: Hud;
  sound: Sound;
  crew: Crew;
  scene: THREE.Scene;
  feet(): THREE.Vector3;
  inXR(): boolean;
  /** Which area the feet are in (areas.where). */
  where(f: THREE.Vector3): string;
  /** casino.setDawn: the light outdoors and in the suite. */
  lightDawn(k: number): void;
  hasKey(): boolean;
  wearing(): { shades: boolean; hat: boolean };
  /** Notes you've played on the grand piano (a running count), and whether you're at its keys. */
  pianoNotes(): number;
  atPiano(): boolean;
  swimming(): boolean;
  concertLive(): boolean;
  atDecks(): boolean;
  /** Busy with something that shouldn't be talked over (a fight). */
  busy(): boolean;
  /** Put you on the curb facing the hotel for the finale (a viewpoint, as the map does). */
  viewFinale(): void;
  /** The goals list should be redrawn (Night owns it). */
  refreshGoals(): void;
  /** The briefing card (briefing.ts): shown once per start, unless the start came from it. */
  brief?(): void;
  /** A keepsake's moment (missionfx.ts), in place of the plain fanfare and banner. */
  celebrate?(c: KeepsakeMoment): void;
  /** Chips for a keepsake (once each). */
  reward?(amount: number): void;
}

/** What a keepsake's celebration shows. */
export interface KeepsakeMoment {
  kind: 'keepsake' | 'milestone';
  tag: string;
  name: string;
  reward: number;
  next: { label: string; title: string; where?: string } | null;
}

/** Chips for a keepsake, and more for reaching an ending's threshold (5: Last Call, 10: Closed the Place Down, all 12). */
export const KEEPSAKE_REWARD = 100;
export const MILESTONE_REWARD = 250;
export const MILESTONES: Record<number, string> = { 5: 'LAST CALL ENDING UNLOCKED', 10: 'CLOSED THE PLACE DOWN UNLOCKED', 12: 'EVERY ROOM SAID GOODBYE' };

type Step = { at: number; run: () => void };

export class LastNight {
  state: StoryState;
  private hadKey: boolean;
  private toldNotice = false;
  private sinceProgress = 0;
  private hintAt = HINT_FIRST;
  private lastHint: RoomId | null = null;
  private pianoBase = 0;
  private pianoSeen = 0;
  private dwell = { front: 0, decks: 0, window: 0 };
  /** Awards queue up so their lines never talk over each other. */
  private queue: KeepId[] = [];
  private showing = 0;
  private dawnShown = -1;
  private finaleT = -1;
  private finaleSteps: Step[] = [];
  private dust: Dust | null = null;
  private panel: HTMLDivElement | null = null;
  /** Times the night's been started this load (tests). */
  starts = 0;
  /** Shown/hidden with the state (the desktop menu button). */
  onChange: (() => void) | null = null;
  /**
   * The ending (finale/): when set, "Watch it come down" (and the automatic
   * ending once everything's done) runs it instead of the old curbside
   * finale; `endNight()` closes the night when its credits roll.
   */
  runFinale: (() => void) | null = null;
  /** The ending is under way (finale/): nothing more to earn, the menu says so. */
  watching = false;
  /** The banner when the twelfth room's done: what happens next (main.ts: the missions still to do, or the alarm). */
  firstLight: (() => string) | null = null;
  /** The crew just suggested a room (goalscard.ts: the watch buzzes, the list highlights it). */
  onHint: ((room: RoomId) => void) | null = null;

  /** The room the crew last suggested (the goals list's current item while it's still to do). */
  get hinted(): RoomId | null {
    return this.lastHint;
  }

  constructor(private d: LastNightDeps) {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* private mode */
    }
    this.state = freshState();
    this.hadKey = d.hasKey();
    this.applyDawn(true);
    this.buildPanel();
  }

  get started() {
    return this.state.started && !this.state.ended;
  }

  /** The state changed: redraw what shows it (nothing is saved: every load is a fresh night). */
  private save() {
    this.d.refreshGoals();
    this.renderPanel();
    this.onChange?.();
  }

  // ---- starting, pausing, ending ---------------------------------------------------------------

  /** Start the night. `briefed`: started from the briefing card itself (no second card). */
  start(opts: { briefed?: boolean } = {}) {
    if (this.finaleT >= 0 || this.watching) return;
    if (this.state.started && !this.state.ended) {
      if (this.state.paused) this.resume();
      return;
    }
    this.state = { ...freshState(), started: true };
    this.starts++;
    if (!opts.briefed) this.d.brief?.();
    this.sinceProgress = 0;
    this.hintAt = HINT_FIRST;
    this.d.hud.banner('THE LAST NIGHT', 'Palazzo Lago comes down at first light');
    this.d.sound.play('fanfare', undefined, { volume: 0.4 });
    const rocco = this.buddy('Rocco');
    if (rocco) setTimeout(() => this.d.crew.say(rocco, "Last night this place exists. Let's give it a proper goodbye.", true), 1800);
    this.save();
    this.applyDawn(true);
    // Already checked in, already dressed for it: those count now.
    if (this.d.hasKey()) this.event({ kind: 'checkin' });
    this.event({ kind: 'wearing', ...this.d.wearing() });
  }

  pause() {
    if (!this.started || this.state.paused || this.finaleT >= 0) return;
    this.state = { ...this.state, paused: true };
    this.d.hud.toast('The last night is on hold. Pick it up from the menu any time.', 'info');
    this.save();
  }

  resume() {
    if (!this.state.started || !this.state.paused) return;
    this.state = { ...this.state, paused: false };
    this.sinceProgress = 0;
    this.d.hud.toast('Back to the last night.', 'info');
    this.save();
  }

  /** The menu's one button: start, pause or resume. */
  toggle() {
    if (this.finaleT >= 0 || this.watching) return;
    if (!this.started) this.start();
    else if (this.state.paused) this.resume();
    else this.pause();
  }

  menuLabel(): string {
    if (this.finaleT >= 0 || this.watching) return 'The last night: watching';
    if (!this.started) return this.state.ended ? 'Start another last night' : 'Start the last night';
    if (this.state.paused) return `Resume the last night (${roomsKept(this.state)}/${ROOMS.length})`;
    return `Last night: ${roomsKept(this.state)}/${ROOMS.length} · pause`;
  }

  /** You're out front, the night's on: walk out to the lakefront and watch it come down. */
  canFinale(): boolean {
    return this.started && !this.state.paused && this.finaleT < 0 && !this.watching && this.outFront(this.d.feet());
  }

  /** The ending's begun (finale/: the alarm, or "Watch it come down"). */
  beginWatching() {
    if (this.watching) return;
    this.watching = true;
    this.closePanel();
    this.onChange?.();
  }

  /** The credits roll: the night's over (nothing saved: the next load is a fresh night). */
  endNight() {
    this.watching = false;
    this.state = { ...this.state, ended: true };
    this.save();
  }

  /** The sky, set by the ending (0 night, 1 first light). */
  setSky(k: number) {
    if (Math.abs(k - this.dawnShown) > 1e-3) this.dawnTo(k);
  }

  get sky() {
    return Math.max(0, this.dawnShown);
  }

  finale() {
    if (!this.canFinale()) return;
    if (this.runFinale) {
      this.runFinale();
      return;
    }
    this.finaleT = 0;
    this.closePanel();
    const s0 = this.state;
    const steps: Step[] = [];
    const say = (who: 'Rocco' | 'Dev' | 'Mikey', line: string) => {
      const b = this.buddy(who);
      if (b) this.d.crew.say(b, line, true);
      else this.d.hud.say(who, line);
    };
    steps.push({ at: 0, run: () => say('Rocco', "Let's go watch it.") });
    // Out from under the canopy, to the curb where you can see the tower.
    steps.push({ at: 1.5, run: () => this.d.viewFinale() });
    steps.push({ at: 2.5, run: () => this.d.hud.banner('FIRST LIGHT', 'The crowd gathers on the lakefront') });
    steps.push({ at: 7, run: () => this.d.hud.say('Security', 'Everybody back behind the line, please. Two minutes.') });
    steps.push({ at: 11, run: () => say('Mikey', 'I can\'t believe they\'re actually doing it.') });
    for (let i = 10; i >= 1; i--) steps.push({ at: 15 + (10 - i), run: () => { this.d.hud.banner(String(i)); this.d.sound.play('ding', undefined, { volume: 0.35, rate: 0.8 }); } });
    steps.push({
      at: 25,
      run: () => {
        this.d.sound.play('thunk', undefined, { volume: 1, rate: 0.5 });
        this.d.sound.play('shatter', undefined, { volume: 0.5, rate: 0.6 });
        this.d.sound.play('crowdCheer', undefined, { volume: 1 });
        this.dust = new Dust(this.d.scene);
        if (!this.d.inXR()) flash();
        this.d.hud.banner('NO TOMORROW', 'Goodbye, Palazzo Lago');
      },
    });
    steps.push({ at: 31, run: () => say('Dev', 'Thirty-one years. Gone in ten seconds.') });
    steps.push({
      at: 37,
      run: () => {
        const e = ENDINGS[ending(s0)];
        this.d.hud.banner(e.title.toUpperCase(), `${roomsKept(s0)} of ${ROOMS.length} keepsakes`);
      },
    });
    steps.push({
      at: 41,
      run: () => {
        this.state = { ...this.state, ended: true };
        this.save();
        this.finaleT = -1;
        this.showEndCard(s0);
      },
    });
    this.finaleSteps = steps;
  }

  // ---- events -------------------------------------------------------------------------------

  /** Something happened in the resort. */
  event(e: StoryEvent) {
    const o = apply(this.state, e);
    if (o.state === this.state) return;
    this.state = o.state;
    if (o.newCounter && !o.earned) {
      const n = this.state.ate.length;
      this.d.hud.toast(`Food court: ${n}/${COUNTERS.length} counters (${label(o.newCounter)} ✓)`, 'info');
    }
    if (o.earned) {
      this.queue.push(o.earned);
      this.sinceProgress = 0;
      this.hintAt = HINT_FIRST;
    }
    this.save();
  }

  ate(counter: string) {
    if ((COUNTERS as readonly string[]).includes(counter)) this.event({ kind: 'ate', counter: counter as Counter });
  }

  // ---- every frame --------------------------------------------------------------------------

  update(dt: number) {
    const f = this.d.feet();
    // The key card: the moment you check in (and, unstarted, the notice is mentioned once).
    const key = this.d.hasKey();
    if (key && !this.hadKey) {
      this.event({ kind: 'checkin' });
      if (!this.state.started && !this.toldNotice) this.mentionNotice();
    }
    this.hadKey = key;

    // The dawn veils follow their domes through the portal culler (also while on hold).
    syncSky();
    this.dust?.update(dt);
    if (this.dust?.done) this.dust = null;
    if (this.watching) return;
    if (this.finaleT >= 0) {
      this.finaleT += dt;
      this.dawnTo(Math.min(1, dawn(this.state) + this.finaleT / 6));
      while (this.finaleSteps.length && this.finaleSteps[0].at <= this.finaleT) this.finaleSteps.shift()!.run();
      return;
    }
    if (!this.started || this.state.paused) return;

    // The piano: a few bars played yourself.
    const notes = this.d.pianoNotes();
    if (this.d.atPiano()) {
      if (this.pianoSeen === 0 || notes < this.pianoBase) this.pianoBase = notes;
      this.pianoSeen = 1;
      if (notes - this.pianoBase >= 12) this.event({ kind: 'pianoPlayed' });
    } else this.pianoSeen = 0;

    if (this.d.swimming()) this.event({ kind: 'swim' });
    // Shades and a hat, paid for and on (polled: paying for what you already wear changes nothing visible).
    this.event({ kind: 'wearing', ...this.d.wearing() });

    // Somewhere for a few seconds: the front row while she's on, the decks, the suite's glass.
    this.dwell.front = this.d.concertLive() && this.frontRow(f) ? this.dwell.front + dt : 0;
    if (this.dwell.front > 4) this.event({ kind: 'concertFront' });
    this.dwell.decks = this.d.atDecks() ? this.dwell.decks + dt : 0;
    if (this.dwell.decks > 20) this.event({ kind: 'decks' });
    this.dwell.window = this.d.where(f) === 'suite' && this.atSuiteGlass(f) ? this.dwell.window + dt : 0;
    if (this.dwell.window > 3) this.event({ kind: 'suiteWindow' });
    if (this.outFront(f)) this.event({ kind: 'outFront' });

    // One award at a time.
    this.showing = Math.max(0, this.showing - dt);
    if (this.showing === 0 && this.queue.length && !this.d.busy()) this.present(this.queue.shift()!);

    // A rare nudge after a long wander.
    this.sinceProgress += dt;
    if (this.sinceProgress > this.hintAt && this.showing === 0 && !this.d.busy()) {
      this.hintAt = this.sinceProgress + HINT_EVERY;
      const h = nextHint(this.state, this.lastHint);
      if (h) {
        this.lastHint = h.id as RoomId;
        const b = this.buddy(h.crew) ?? this.d.crew.buddies[0];
        if (b) this.d.crew.say(b, h.hint, true);
        else this.d.hud.say(h.crew, h.hint);
        this.onHint?.(h.id as RoomId);
      }
    }
    this.applyDawn(false);
  }

  // ---- presenting ---------------------------------------------------------------------------

  private present(id: KeepId) {
    const k = keepsake(id);
    this.showing = 9;
    const n = roomsKept(this.state);
    const cel = this.d.celebrate;
    if (cel) {
      const mile = !k.secret ? MILESTONES[n] : undefined;
      const amount = KEEPSAKE_REWARD + (mile ? MILESTONE_REWARD : 0);
      this.d.reward?.(amount);
      const v = goalsView({ missions: freshMissions(), story: this.state, hinted: this.lastHint });
      cel({
        kind: mile ? 'milestone' : 'keepsake',
        tag: mile ?? (k.secret ? 'SECRET KEEPSAKE' : `KEEPSAKE ${n}/${ROOMS.length}`),
        name: mile ? `${k.name} · ${n}/${ROOMS.length}` : k.name,
        reward: amount,
        next: v.current ? { label: `${skyLabel(this.state)} · next`, title: v.current.detail ?? v.current.label, where: v.current.where } : null,
      });
    } else {
      this.d.sound.play('fanfare', undefined, { volume: 0.45 });
      this.d.hud.banner(k.secret ? 'SECRET KEEPSAKE' : 'KEEPSAKE', k.name);
    }
    setTimeout(() => this.d.hud.say(k.staff, k.staffLine, { direct: true }), 1400);
    setTimeout(() => {
      const b = this.buddy(k.crew);
      if (b) this.d.crew.say(b, k.crewLine, true);
      else this.d.hud.say(k.crew, k.crewLine);
    }, 5200);
    if (!k.secret) {
      setTimeout(() => {
        if (n === ROOMS.length) this.d.hud.banner('FIRST LIGHT', this.firstLight?.() ?? 'Every room said goodbye. Walk out front when you\'re ready.');
        else if (!cel) {
          // Ticked off the list (goals.ts): a check, and what's next.
          const v = goalsView({ missions: freshMissions(), story: this.state, hinted: this.lastHint });
          this.d.sound.play('winSmall', undefined, { volume: 0.4 });
          this.d.hud.toast(`✓ ${k.place} · ${n}/${ROOMS.length} · ${skyLabel(this.state)}${v.current ? ` · Next: ${v.current.label}` : ''}`, 'win');
        }
      }, 8000);
    }
  }

  private mentionNotice() {
    this.toldNotice = true;
    setTimeout(() => {
      this.d.hud.toast('A notice on the desk: Palazzo Lago\'s last night. It comes down at first light. (Menu: Last Night)', 'info');
    }, 3500);
  }

  // ---- where you are ------------------------------------------------------------------------

  private frontRow(f: THREE.Vector3) {
    return f.x > STAGE.x0 - 1 && f.x < STAGE.x1 + 1 && f.z > STAGE.z1 && f.z - STAGE.z1 < 3.2;
  }

  private atSuiteGlass(f: THREE.Vector3) {
    return f.z < SUITE.z0 + 1.3 || f.x < SUITE.x0 + 1.3;
  }

  /** Out under the canopy or on the drive, outside the glass. */
  private outFront(f: THREE.Vector3) {
    return onEntrance(f.x) && f.z > FACADE_Z + 1.5;
  }

  private buddy(name: string) {
    return this.d.crew.buddies.find((b) => b.name === name) ?? null;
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

  // ---- the goals list -----------------------------------------------------------------------

  /** While the night is on, the goals list is the twelve rooms. */
  goals(): { title: string; goals: Goal[] } | null {
    if (!this.started) return null;
    const s = this.state;
    // The twelve rooms (the secrets show in the box, not the list).
    const goals = KEEPSAKES.filter((k) => !k.secret).map((k) => ({
      id: 'ln-' + k.id,
      label: k.id === 'food' && !s.kept.includes('food') && s.ate.length ? `${k.place} (${s.ate.length}/${COUNTERS.length})` : k.place,
      done: s.kept.includes(k.id),
    }));
    return { title: s.paused ? 'Last night (on hold)' : 'Last night', goals };
  }

  // ---- the desktop / phone panel ------------------------------------------------------------

  private buildPanel() {
    if (typeof document === 'undefined') return;
    injectStyle();
    const btn = document.createElement('button');
    btn.id = 'lastnight-btn';
    btn.textContent = 'Last Night';
    document.querySelector('#hud .actions')?.insertBefore(btn, document.getElementById('help-btn'));
    const panel = document.createElement('div');
    panel.id = 'lastnight';
    panel.addEventListener('click', (e) => {
      if (e.target === panel) this.closePanel();
    });
    document.body.appendChild(panel);
    this.panel = panel;
    btn.onclick = () => {
      this.renderPanel();
      panel.classList.add('open');
      document.exitPointerLock?.();
    };
  }

  private closePanel() {
    this.panel?.classList.remove('open');
  }

  private renderPanel() {
    const p = this.panel;
    if (!p) return;
    const s = this.state;
    const box = KEEPSAKES.filter((k) => !k.secret || s.kept.includes(k.id))
      .map((k) => `<li class="${s.kept.includes(k.id) ? 'kept' : ''}${k.secret ? ' secret' : ''}"><b>${s.kept.includes(k.id) ? k.name : k.place}</b><span>${s.kept.includes(k.id) ? k.place : 'Floor ' + k.floor}</span></li>`)
      .join('');
    const out = this.outFront(this.d.feet());
    let body: string;
    if (!this.started) {
      body = `<p class="notice"><b>Notice to all guests.</b> Palazzo Lago closes for good tonight and will be imploded at first light. Thank you for 31 years.</p>
        <p>Play the resort as it is, as long as you like. Or start the last night: each room gives you its goodbye when you take part in it, in any order, with no clock. The sky follows you toward dawn, and the night ends only when you walk out front and choose to watch it come down.</p>
        ${s.ended ? `<p class="dim">Your last night: ${ENDINGS[ending(s)].title}, ${roomsKept(s)} of ${ROOMS.length} keepsakes.</p>` : ''}
        <div class="row"><button data-a="start">${s.ended ? 'Start another last night' : 'Start the last night'}</button><button data-a="close" class="ghost">Not now</button></div>`;
    } else {
      body = `<p class="dim">${s.paused ? 'On hold. Nothing changes until you resume.' : skyLabel(s)} · ${roomsKept(s)} of ${ROOMS.length} rooms${secretsKept(s) ? ` · ${secretsKept(s)} secret` : ''}</p>
        <ul class="box">${box}</ul>
        <div class="row">
          ${s.paused ? '<button data-a="toggle">Resume</button>' : '<button data-a="toggle" class="ghost">Put it on hold</button>'}
          <button data-a="finale" ${out && !s.paused ? '' : 'disabled'}>Watch it come down</button>
          <button data-a="close" class="ghost">Close</button>
        </div>
        ${out ? '' : '<p class="dim small">To end the night, walk out the front doors to the porte-cochère.</p>'}`;
    }
    p.innerHTML = `<div class="card"><h2>The Last Night</h2>${body}</div>`;
    p.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => {
      b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'start') this.start();
        else if (a === 'toggle') this.toggle();
        else if (a === 'finale') this.finale();
        if (a === 'close' || a === 'start' || a === 'finale') this.closePanel();
        else this.renderPanel();
      };
    });
  }

  private showEndCard(s: StoryState) {
    const e = ENDINGS[ending(s)];
    if (this.d.inXR() || !this.panel) {
      this.d.hud.toast(e.line, 'win');
      return;
    }
    const kept = KEEPSAKES.filter((k) => s.kept.includes(k.id));
    this.panel.innerHTML = `<div class="card end"><h2>${e.title}</h2><p>${e.line}</p>
      <ul class="box">${kept.map((k) => `<li class="kept${k.secret ? ' secret' : ''}"><b>${k.name}</b><span>${k.place}</span></li>`).join('') || '<li><b>Nothing but the memory</b></li>'}</ul>
      <p class="dim">A cab to the airport. Sleep on the plane.</p>
      <div class="row"><button data-a="close" class="ghost">Keep wandering</button><button data-a="start">Start another last night</button></div></div>`;
    this.panel.classList.add('open');
    this.panel.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.a === 'start') this.start();
        this.closePanel();
      };
    });
    document.exitPointerLock?.();
  }
}

const label = (c: Counter) => ({ pizza: 'pizza', burger: 'burgers', noodles: 'noodles', gelato: 'gelato' })[c];

/** A white flash on the screen for the blast (never in a headset). */
function flash() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;background:#fff6e8;z-index:70;pointer-events:none;opacity:0.85;transition:opacity 1.8s ease-out';
  document.body.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => (el.style.opacity = '0')));
  setTimeout(() => el.remove(), 2200);
}

/** The dust cloud rising where the tower stood, seen from out front: a few big soft sprites. */
class Dust {
  private sprites: THREE.Sprite[] = [];
  private t = 0;
  done = false;
  constructor(private scene: THREE.Scene) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(214,196,176,1)');
    grd.addColorStop(0.6, 'rgba(184,166,150,0.55)');
    grd.addColorStop(1, 'rgba(160,144,130,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const map = new THREE.CanvasTexture(c);
    for (let i = 0; i < 26; i++) {
      const m = new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0, fog: false });
      const s = new THREE.Sprite(m);
      const a = Math.random() * Math.PI * 2;
      s.position.set(REVOLVING.x + Math.cos(a) * (3 + Math.random() * 18), 22 + Math.random() * 60, FACADE_Z - 12 + Math.sin(a) * 6);
      s.userData.v = new THREE.Vector3(Math.cos(a) * 2.2, 1.5 + Math.random() * 2.5, Math.sin(a) * 0.8 + 0.8);
      s.userData.s0 = 12 + Math.random() * 12;
      s.scale.setScalar(s.userData.s0);
      s.renderOrder = 5;
      scene.add(s);
      this.sprites.push(s);
    }
  }
  update(dt: number) {
    this.t += dt;
    const fadeIn = Math.min(1, this.t / 1.5);
    const fadeOut = Math.max(0, 1 - Math.max(0, this.t - 10) / 10);
    for (const s of this.sprites) {
      s.position.addScaledVector(s.userData.v as THREE.Vector3, dt);
      s.scale.setScalar((s.userData.s0 as number) * (1 + this.t * 0.18));
      (s.material as THREE.SpriteMaterial).opacity = 0.75 * fadeIn * fadeOut;
    }
    if (this.t > 20) {
      for (const s of this.sprites) {
        this.scene.remove(s);
        (s.material as THREE.SpriteMaterial).dispose();
      }
      this.sprites = [];
      this.done = true;
    }
  }
}

function injectStyle() {
  if (document.getElementById('lastnight-style')) return;
  const st = document.createElement('style');
  st.id = 'lastnight-style';
  st.textContent = `
#lastnight { position: fixed; inset: 0; display: none; place-items: center; background: rgba(8, 6, 4, 0.72); z-index: 60; }
#lastnight.open { display: grid; }
#lastnight .card { background: #15100c; border: 1px solid #c8a050; border-radius: 14px; padding: 18px 22px; width: min(620px, 92vw); max-height: 86vh; overflow: auto; color: #f3e6c4; font-family: Georgia, serif; display: grid; gap: 12px; }
#lastnight h2 { margin: 0; font-style: italic; color: #e8c878; }
#lastnight p { margin: 0; line-height: 1.45; }
#lastnight .notice { background: #f3efe4; color: #201a14; padding: 10px 12px; border-top: 6px solid #d8402f; border-radius: 2px; }
#lastnight .dim { opacity: 0.75; }
#lastnight .small { font-size: 13px; }
#lastnight .box { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
#lastnight .box li { border: 1px dashed rgba(232, 200, 120, 0.35); border-radius: 6px; padding: 8px 10px; display: grid; gap: 2px; opacity: 0.7; }
#lastnight .box li.kept { border: 0; background: #e7d3a8; color: #3a2c1a; opacity: 1; }
#lastnight .box li.secret.kept { background: #f2c4d6; }
#lastnight .box b { font-size: 14px; }
#lastnight .box span { font-size: 12px; opacity: 0.75; }
#lastnight .row { display: flex; flex-wrap: wrap; gap: 8px; }
#lastnight button { font: inherit; padding: 8px 14px; border-radius: 999px; border: 1px solid #c8a050; background: #c8a050; color: #15100c; cursor: pointer; }
#lastnight button.ghost { background: transparent; color: #f3e6c4; }
#lastnight button:disabled { opacity: 0.4; cursor: default; }
`;
  document.head.appendChild(st);
}
