import * as THREE from 'three';
import { NOD_T, type Crowd, type Person, type Talk } from './people';
import type { Sound } from './audio';
import type { Hud } from './hud';
import type { Interaction } from './interaction';
import { SpeakCue, type SpeakCueState } from './speakcue';
import { micWorking, PinchHold, pinchFinger, REPLY_TIMING, ReplyHud, ReplyTimer, replyButtons, replyPrompt, SPEAK_PROMPT, VOICE_TIMING, type ReplyInput } from './replyhud';
import type { NearHit } from './nearlisten';
import { NEAR_GESTURES, type NearGesture } from './nearlines';
import { asIntent, classify, CONFIDENT } from './intents';
import { respond, TalkMemory, type TalkMem } from './talk';
import type { TalkWorld } from './reason';
import { meaning } from './meaning';
import { talkPool } from './talkpool';
import { bareLine } from './talklines';
import { laughLine } from './laughs';
import { EXCHANGES, OPENERS, PASSING, WIN_REACTIONS, type Audience, type Ctx, type Exchange, type Node, type Reply } from './dialogueLines';
import { CONVO_BYE, HUH_LINES, STAFF, sceneVoice, type VoiceId } from './speech';
import { stance as stanceOf, understand, vocabulary, type Intent } from './understand';
import { GUEST_TALK, HOW_RECORDED, RUDE_COMEBACKS, STAFF_TALK, STAFF_WHERE, WHERE_RECORDED, type StaffId } from './smalltalk';
import { temperament } from './fight/anger';
import { elVoice, SPEAKERS, spoken, type Character } from './cast';
import { bodySex, guestCharacter, staffVoices } from './voiceprofile';
import type { Listener } from './listen';
import { mouthOf, voices } from './voices';
import { PLAYER_STANDIN, PLAYER_VOICES, REACTIONS, SLAPPED, type ReactKind } from './reactlines';
import { NIXIE, type PartyPhase } from './party/concertlines';
import { chatterGap, chatterPool, concertSet, partyReactions, partySafe, silent, whoopShare, type PartyTalk } from './party/partytalk';
import { GUEST_DRUNK } from './drunklines';
import { ATTEND, conversational } from './attention';
import { attend } from './gaze';
import { moodBand } from './mood';
import { moodOwn, type MoodKey } from './moodlines';
import { DrinkOffers } from './drinkoffer';
import type { BrainClient } from './brain/client';
import { captionPoint, speechBubbles } from './abovehead';

/**
 * Who's speaking out loud right now. One voice at a time across the whole
 * game: your crew, the guests and the staff all check in here first.
 */
export const voiceArbiter = {
  until: 0,
  now() {
    return performance.now() / 1000;
  },
  busy() {
    return this.now() < this.until;
  },
  /** Reserve the voice for about `seconds`. */
  claim(seconds: number) {
    this.until = Math.max(this.until, this.now() + seconds);
  },
  /** Whoever had it stopped mid-line (you started talking to them): it's free now. */
  release() {
    this.until = Math.min(this.until, this.now());
  },
};

/** A line your game just played out loud, for your friends to hear too (net/npcsync.ts). */
export interface SpokenLine {
  /** Who said it (null: you, a reply in a conversation). */
  p: Person | null;
  kind: ReactKind | 'gasp' | 'line' | 'reply' | 'cue';
  text: string;
  voice: VoiceId;
  alt?: VoiceId;
  who: string;
  volume: number;
  /** Body language with it (a wave, a laugh, a frown...: nearlines.ts), so friends see it too. A 'cue' is that alone. */
  gesture?: NearGesture;
}

/** Roughly how long a line takes to say. */
export const lineTime = (text: string) => 0.9 + text.length * 0.06;

interface Scene {
  ex: Exchange;
  /** Which exchange (voices are recorded per exchange and part). */
  key: number;
  cast: Person[];
  turn: number;
  nextAt: number;
  /** At the party: lines about the show, recorded takes only (never the robot voice). */
  party?: boolean;
}

interface Convo {
  npc: Person;
  replies: Reply[] | null;
  /** When the NPC finishes the current line (replies show then). */
  readyAt: number;
  waitingSince: number;
  ending: boolean;
  /** Times you've talked about something else (asked their name, said hi...) while the replies were up. */
  side: number;
  /** At the party (the show's lines; recorded takes only). */
  party: boolean;
  /** The replies' clock (they go away by themselves: replyhud.ts ReplyTimer), while they're up for answering. */
  timer: ReplyTimer | null;
  /** The strip (and chips) are showing; once they've gone a spoken answer still counts until the timer closes. */
  stripUp: boolean;
  /** The mic works: no suggestions, only the prompt to say it out loud (replyhud.ts micWorking). */
  voice: boolean;
  /** Listening came back "can't listen here" in this conversation: the suggestions, then. */
  micFailed: boolean;
}

export interface DialogueDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  crowd: Crowd;
  sound: Sound;
  hud: Hud;
  interaction: Interaction;
  feet(): THREE.Vector3;
  inXR(): boolean;
  ctx(): Ctx;
  /** Places the conversation can't happen from (e.g. while riding an elevator). */
  enabled?(): boolean;
  /** Listens for your spoken answers (voice replies). */
  listener?: Listener;
  /** Is your character a woman (for your voice)? */
  playerFemale?(): boolean;
  /** You asked the bartender for a drink by name (true: it's being made). */
  orderDrink?(heard: string): boolean;
  /**
   * May this member of staff open a conversation with you now? (presence.ts:
   * at a game or a bar the staff greet you once when you walk up, again only
   * after you've really been away, not every minute while you play or each
   * time you lean, look round or step back.) Missing: always.
   */
  mayGreet?(p: Person): boolean;
  /** A member of staff just greeted you. */
  greeted?(p: Person): void;
  /** Not greeting you now (mayGreet said no): back soon after you left, they may nod instead (once). */
  welcomeBack?(p: Person): void;
  /** One of your crew (their name and stand-in voice), for their own voice when they react. */
  crewOf?(p: Person): { name: string; voice: VoiceId } | null;
  /** Someone steps aside out of your way ("excuse me": bodies.ts makeWay). */
  makeWay?(p: Person): void;
  /** "Let's take a selfie": a photo of you with them (photocam.ts). True if one was taken. */
  selfie?(p: Person): boolean;
  /** Said in a conversation but for the place, not the person (asking to check in at the front desk): true, handled. */
  intercept?(heard: string): boolean;
  /** How happy this person is with you, 1..10 (mood.ts; null: they don't keep a mood). */
  mood?(p: Person): number | null;
  /** Something you said to them counts toward their mood: a nice word or an answer (+1), an insult (-1). */
  onMood?(p: Person, ev: 'nice' | 'insult'): void;
  /** They bought you a drink: a real glass for you (stock.ts gift). True if it's yours. */
  giftDrink?(p: Person): boolean;
  /** AI conversations (beta, brain/client.ts): asked when it's on; its pick, or the local one. */
  brain?: BrainClient;
  /** Where they are, in a few words (for the brain). */
  place?(p: Person): string;
  /** What people know of your night (the goals still left: your crew's "what's next?"; reason.ts). */
  world?(): TalkWorld;
  /** Your VR hands (hand tracking answers replies with a pinch). */
  hands?: {
    tracked(side: 'left' | 'right'): boolean;
    fingertips(side: 'left' | 'right', out: THREE.Vector3[], has: boolean[]): 'hand' | 'ctrl' | null;
  };
}

/**
 * Guests talk to each other (speech bubbles near you, the closest voiced) and
 * sometimes to you: look at someone up close and they may strike up a short
 * conversation, with two or three replies to pick (chips on screen, keys 1-3,
 * or a head-locked strip low in your view in VR: say it, press A/B/X, or
 * pinch). Staff speak in role.
 */
export class Dialogue {
  private scenes = new Map<Talk, Scene>();
  private idleUntil = new Map<Talk, number>();
  private passing = new Map<Person, Scene>();
  private bubbles = new Map<Person, { sprite: THREE.Sprite; until: number }>();
  private convo: Convo | null = null;
  private lookAt: Person | null = null;
  private lookFor = 0;
  private scanT = 0;
  private globalCd = 8;
  private talkedTo = new Map<Person, number>();
  private chips: HTMLElement;
  /** VR replies: a head-locked strip low in your view (see replyhud.ts). */
  private vrReplies: ReplyHud;
  private replyPads: [boolean, boolean, boolean] = [true, true, true];
  private pinches = { left: new PinchHold(), right: new PinchHold() };
  private tips = Array.from({ length: 5 }, () => new THREE.Vector3());
  private tipsHas = [false, false, false, false, false];
  private replyInput: ReplyInput = 'buttons';
  private time = 0;
  /** Called with every line you'd want your friends to hear (reactions, conversation lines, your replies). */
  onSpeak: ((l: SpokenLine) => void) | null = null;
  /** You insulted a hot-head: it adds to their anger (fights.provoke), `power` 0..1 (words near them count less than in their face). */
  onProvoke: ((p: Person, power?: number) => void) | null = null;
  /** The last thing said near someone that they reacted to (proximity listening: tests and debugging). */
  lastNear: { heard: string; kind: string; who: string; line: string | null; gesture: NearGesture; intent?: string | null; band?: string; question?: boolean } | null = null;
  /** What each person remembers of you (talk.ts): your name, your hello, your drink, their last lines. */
  readonly talkMem = new TalkMemory<Person>();
  /** You're hovering a reply chip (desktop): the strip stays while you pick. */
  private chipsHover = false;
  /** Mid-pick in VR (a pinch or a face button held). */
  private vrEngaged = false;
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The mic works: the brief "Speak now" cue, then a tiny mic dot (speakcue.ts). */
  readonly speakCue = new SpeakCue();
  /** What the on-screen cue shows now (it's redrawn only when this changes). */
  private chipsCue: string = '';
  /** The last thing understood from your voice (tests and debugging). */
  lastHeard: { heard: string; reply?: string; intent?: Intent; talk?: string } | null = null;
  /**
   * The pool party (party/index.ts sets it): out on the deck everyone talks about the show, in
   * recorded takes only; the performers keep quiet while they perform (party/partytalk.ts).
   */
  party: PartyTalk | null = null;
  /** A wordless whoop from someone in the crowd (the party's hype: party/hype.ts), for a shout with no take yet. */
  whoop: ((at: THREE.Vector3, female: boolean, volume: number) => void) | null = null;

  constructor(private d: DialogueDeps) {
    // The crowd's circles laugh only out loud (circleLaugh).
    d.crowd.onLaugh = (ms) => this.circleLaugh(ms);
    this.chips = document.createElement('div');
    this.chips.id = 'replies';
    document.getElementById('hud')?.appendChild(this.chips);
    this.chips.addEventListener('pointerenter', () => (this.chipsHover = true));
    this.chips.addEventListener('pointerleave', () => (this.chipsHover = false));
    this.vrReplies = new ReplyHud(d.scene);
    // Keys 1-3 answer while replies are up (before the tables' chip hotkeys).
    addEventListener(
      'keydown',
      (e) => {
        if (!this.convo?.replies || !this.convo.stripUp || this.convo.voice || e.target instanceof HTMLInputElement) return;
        const m = e.code.match(/^Digit([1-3])$/);
        if (!m) return;
        const r = this.convo.replies[Number(m[1]) - 1];
        if (!r) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        this.pick(r);
      },
      true,
    );
  }

  /** Someone near `at` just won big: a guest nearby comments. */
  overheard(at: THREE.Vector3) {
    const near = this.d.crowd.people.filter((p) => !p.driven && p.role !== 'buddy' && !p.culled && !p.performer && !this.atParty(p) && p.pos.distanceTo(at) < 5 && p !== this.convo?.npc);
    const p = near[Math.floor(Math.random() * near.length)];
    if (!p) return;
    const lines = voices.recordedOf(this.isGuest(p) && Math.random() < 0.7 ? this.character(p).win : WIN_REACTIONS, ...this.voicesOf(p));
    this.line(p, lines[Math.floor(Math.random() * lines.length)], { voice: p.pos.distanceTo(this.d.feet()) < 9 });
  }

  update(dt: number) {
    this.time += dt;
    const feet = this.d.feet();
    const on = this.d.enabled?.() ?? true;
    this.ambient(feet);
    this.partyChatter(dt, feet);
    this.updateConvo(dt, feet, on);
    this.updateVrReplies(dt);
    if (on) this.passBy(dt, feet);
    this.shiftLines();
    // Bubbles ride above heads (their bottom over the head as you see it, over the ear and a mood mark: abovehead.ts) and fade out.
    if (this.bubbles.size) this.d.camera.getWorldPosition(_eye);
    for (const [p, b] of this.bubbles) {
      captionPoint(p, this.d.camera, b.sprite.position);
      // Its size in the room past 2 m (as before); nearer it shrinks a little, so close up it stays in view over their head.
      const k = THREE.MathUtils.clamp(b.sprite.position.distanceTo(_eye) / BUBBLE_FULL, BUBBLE_MIN, 1);
      b.sprite.scale.set(b.sprite.userData.w * k, b.sprite.userData.h * k, 1);
      const left = b.until - this.time;
      (b.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, left * 2.5);
      if (left <= 0 || p.culled) this.clearBubble(p);
    }
  }

  // ---------------------------------------------------------------------------
  // Ambient: guests talking among themselves
  // ---------------------------------------------------------------------------

  private ambient(feet: THREE.Vector3) {
    const now = this.time;
    // The closest live scene gets the voice.
    let nearest: { s: Scene; d: number } | null = null;
    const centre = (ps: Person[]) => {
      const c = new THREE.Vector3();
      for (const p of ps) c.add(p.pos);
      return c.divideScalar(ps.length);
    };
    for (const t of this.d.crowd.conversations) {
      const d = centre(t.members).distanceTo(feet);
      let s = this.scenes.get(t);
      if (d > 10 || t.members.some((m) => m === this.convo?.npc)) {
        if (s) this.scenes.delete(t);
        continue;
      }
      if (!s && now > (this.idleUntil.get(t) ?? 0)) {
        if (t.members.every((m) => this.atParty(m))) s = this.partyScene(t.members, now + 0.6);
        else {
          const pool = EXCHANGES.filter((e) => e.cast <= t.members.length);
          const ex = pool[Math.floor(Math.random() * pool.length)];
          const cast = [...t.members].sort(() => Math.random() - 0.5).slice(0, ex.cast);
          s = { ex, key: EXCHANGES.indexOf(ex), cast, turn: 0, nextAt: now + 0.6 };
        }
        this.prefetchScene(s);
        this.scenes.set(t, s);
      }
      if (s && (!nearest || d < nearest.d)) nearest = { s, d };
    }
    // Passing chats between two people who stopped to talk.
    for (const p of this.d.crowd.people) {
      const o = p.chatWith;
      if (!o || this.passing.has(o)) continue;
      const d = p.pos.distanceTo(feet);
      let s = this.passing.get(p);
      if (!s && d < 10) {
        if (this.atParty(p) && this.atParty(o)) s = this.partyScene([p, o], now + 0.5);
        else {
          const ex = PASSING[Math.floor(Math.random() * PASSING.length)];
          s = { ex, key: 100 + PASSING.indexOf(ex), cast: [p, o], turn: 0, nextAt: now + 0.5 };
        }
        this.prefetchScene(s);
        this.passing.set(p, s);
      }
      if (s && (!nearest || d < nearest.d)) nearest = { s, d };
    }
    for (const p of [...this.passing.keys()]) if (!p.chatWith) this.passing.delete(p);

    const run = (s: Scene, d: number, done: () => void) => {
      if (now < s.nextAt) return;
      const turn = s.ex.turns[s.turn];
      if (!turn) return done();
      const [k, text, laugh] = turn;
      const who = s.cast[k];
      if (!who) return done();
      // Everyone within earshot talks out loud (3D sound does the rest); the
      // crowd quiets under staff, your crew and anyone talking to you.
      // (Only voices that fit their body: their own, its stand-in, the scene's part; none of them recorded: a bubble.)
      const fit = [elVoice(this.character(who).id), this.character(who).fallback, sceneVoice(s.key, k, isFemale(who))].filter((v) => voices.fits(who, v));
      const voice = voices.pick(text, ...fit) ?? MISFIT_VOICE;
      const recorded = voices.has(voice, text);
      let dur = voices.duration(voice, text) ?? lineTime(text);
      if (recorded && d < 9) dur = voices.talk({ who: 'Guest', text, voice, at: mouthOf(who), volume: 0.85, captionFallback: false });
      // (A line with no take is a bubble, never the robot voice. Their mouth only moves with a sound: faces.ts.)
      this.d.crowd.speak(who, dur);
      if (d < 6.5 && (voices.captions || !recorded)) this.bubble(who, text, dur + 0.4);
      // A shared laugh: out loud (their laugh takes), within earshot; none recorded, none seen.
      if (laugh && d < 9) setTimeout(() => s.cast.forEach((m) => this.laugh(m)), dur * 1000);
      s.turn++;
      s.nextAt = now + dur + 0.35 + Math.random() * 0.4;
    };
    for (const [t, s] of this.scenes) {
      const d = centre(t.members).distanceTo(feet);
      run(s, d, () => {
        this.scenes.delete(t);
        this.idleUntil.set(t, now + 5 + Math.random() * 9);
      });
    }
    for (const [p, s] of this.passing) {
      run(s, p.pos.distanceTo(feet), () => {
        s.turn = 999;
      });
    }
  }

  private passT = 0;
  private quipped = new Map<Person, number>();

  /** Walk past a guest and they may say something to you (in character). */
  private passBy(dt: number, feet: THREE.Vector3) {
    this.passT -= dt;
    if (this.passT > 0 || this.convo || voiceArbiter.busy() || voices.priorityBusy) return;
    this.passT = 0.5;
    for (const p of this.d.crowd.people) {
      if (!this.isGuest(p) || p.driven || p.culled || p.talk || p.chatWith || silent(p)) continue;
      const d = Math.hypot(p.pos.x - feet.x, p.pos.z - feet.z);
      if (d > 1.9 || d < 0.4) continue;
      if (this.time < (this.quipped.get(p) ?? -1e9) + 90) continue;
      this.quipped.set(p, this.time);
      if (Math.random() > 0.35) continue;
      // At the party: about the show (she, between sets, says hello).
      const party = this.atParty(p);
      const q = voices.recordedOf(p.performer === 'singer' ? NIXIE.greet : party ? this.partyOf(p)?.quips ?? [] : this.character(p).quips, ...this.voicesOf(p));
      if (!q.length) continue;
      p.attendUntil = this.d.crowd.now + 2.5;
      this.line(p, q[Math.floor(Math.random() * q.length)], { voice: true, quiet: party });
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // The pool party: everyone talks about the show
  // ---------------------------------------------------------------------------

  /** Out on the party's deck (your crew aside). */
  private atParty(p: Person): boolean {
    return !!this.party && p.role !== 'buddy' && this.party.at(p.pos.x, p.pos.z);
  }

  /** A guest's lines at the party (their regular's concert set), or null for staff. */
  private partyOf(p: Person) {
    return this.isGuest(p) && !p.performer ? concertSet(this.character(p).id) : null;
  }

  /** Something they'd say about the show right now. */
  private partyLine(p: Person): string | null {
    const s = this.partyOf(p);
    if (!s) return null;
    const pool = chatterPool(this.character(p).id, this.party?.phase() ?? 'dj');
    return pool[Math.floor(Math.random() * pool.length)] ?? null;
  }

  /** How they take their leave (in a conversation at the party: about the show). */
  private byeOf(p: Person): { walkedOff: string; timedOut: string } {
    if (this.convo?.party && p.performer === 'singer') return NIXIE.bye;
    const show = this.convo?.party ? this.partyOf(p) : null;
    if (show) return show.bye;
    return this.isGuest(p) ? this.character(p).bye : CONVO_BYE;
  }

  /** A short back-and-forth between guests at the party: each says a line of their own about the show. */
  private partyScene(members: Person[], at: number): Scene {
    const phase: PartyPhase = this.party?.phase() ?? 'dj';
    const cast = [...members].sort(() => Math.random() - 0.5).slice(0, Math.min(3, members.length));
    const used = new Set<string>();
    const turns: Exchange['turns'] = [];
    const n = cast.length === 2 ? 2 + Math.floor(Math.random() * 2) : cast.length;
    for (let i = 0; i < n; i++) {
      const k = i % cast.length;
      const pool = chatterPool(this.character(cast[k]).id, phase).filter((t) => !used.has(t));
      const t = pool[Math.floor(Math.random() * pool.length)];
      if (!t) break;
      used.add(t);
      turns.push([k, t]);
    }
    return { ex: { cast: cast.length, turns }, key: -1, cast, turn: 0, nextAt: at, party: true };
  }

  private chatterIn = 4;
  /** The crowd near you: shouts, whoops and words about the show (more of them the closer she is to coming on). */
  private partyChatter(dt: number, feet: THREE.Vector3) {
    const party = this.party;
    if (!party || !party.at(feet.x, feet.z)) return;
    this.chatterIn -= dt;
    if (this.chatterIn > 0) return;
    const phase = party.phase();
    this.chatterIn = chatterGap(phase) * (0.5 + Math.random());
    const now = this.d.crowd.now;
    const near: Person[] = [];
    for (const p of this.d.crowd.people) {
      if (!this.isGuest(p) || p.driven || p.culled || p.away || p.talk || p.chatWith || p.performer || p === this.convo?.npc || now < p.speakUntil) continue;
      const d = Math.hypot(p.pos.x - feet.x, p.pos.z - feet.z);
      if (d > 12 || d < 0.6 || !this.atParty(p)) continue;
      near.push(p);
    }
    if (!near.length) return;
    const p = near[Math.floor(Math.random() * near.length)];
    const d = Math.hypot(p.pos.x - feet.x, p.pos.z - feet.z);
    const female = isFemale(p);
    const head = p.pos.clone().setY(p.pos.y + 1.65 * (p.look.height / 1.8));
    // Mostly a wordless whoop while she's on (it's a concert), else a word.
    if (phase !== 'dj' && Math.random() < whoopShare(phase)) {
      this.whoop?.(head, female, 0.45);
      p.cheer = Math.max(p.cheer, 0.9);
      return;
    }
    const pool = chatterPool(this.character(p).id, phase);
    const text = pool[Math.floor(Math.random() * pool.length)];
    if (!text) return;
    const [v0, v1] = this.voicesOf(p);
    const voice = voices.pick(text, v0, v1);
    if (voices.has(voice, text)) {
      if (voices.priorityBusy) return;
      const dur = voices.talk({ who: this.title(p), text, voice, at: mouthOf(p), volume: phase === 'live' ? 1 : 0.85, captionFallback: false });
      this.d.crowd.speak(p, dur);
      if (voices.captions && d < 7) this.bubble(p, spoken(text), dur + 0.6);
      return;
    }
    // No take yet: never the robot voice, and no talking without a sound. A bubble if you're close, and for a shout, a whoop.
    const dur = lineTime(spoken(text));
    if (d < 7) this.bubble(p, spoken(text), dur + 0.6);
    if (phase === 'live' || /\[(shouting|cheering|screaming|squealing|hollering|whistles)/i.test(text)) this.whoop?.(head, female, 0.4);
  }

  /** The angry lines someone can shout in a fight (recorded only; at the party, about the show). */
  angryLines(p: Person): { lines: string[]; voice: VoiceId; alt: VoiceId } {
    const [voice, alt] = this.voicesOf(p);
    if (silent(p)) return { lines: [], voice, alt };
    const id = voice.replace(/^el_/, '');
    const has = (l: string) => voices.has(voice, l) || voices.has(alt, l);
    const usual = [...(REACTIONS[id]?.doused ?? []), ...(REACTIONS[id]?.hit ?? [])];
    const show = this.atParty(p) ? this.partyOf(p) : null;
    const lines = show ? partyReactions([...show.react.doused, ...show.react.hit], usual, has) : usual.filter(has);
    return { lines, voice, alt };
  }

  // ---------------------------------------------------------------------------
  // Talking with the player
  // ---------------------------------------------------------------------------

  private audience(p: Person): Audience {
    const { x, z } = p.pos;
    if (p.role === 'croupier') {
      if (Math.hypot(x + 8.2, z - 1.5) < 3.2) return 'dealer-roulette';
      if (Math.hypot(x + 7.5, z + 7) < 3.6) return 'dealer-craps';
      return 'croupier';
    }
    if (p.role === 'bartender') return 'bartender';
    if (p.role === 'waiter') return 'waiter';
    if (x > 21 && z < 0) return 'pool';
    if (x < -11 && z > 5) return 'bar';
    return 'guest';
  }

  private updateConvo(dt: number, feet: THREE.Vector3, on: boolean) {
    const c = this.convo;
    if (c) {
      const d = c.npc.pos.distanceTo(feet);
      attend(c.npc, this.d.crowd.now, 1.5);
      // (She's due on stage: the chat's over, without a word.)
      if (silent(c.npc)) return this.endConvo(null);
      if (!on || d > 3.6) return this.endConvo(d < 6 ? this.byeOf(c.npc).walkedOff : null);
      if (this.time >= c.readyAt) {
        if (c.ending) return this.endConvo(null);
        if (c.replies && c.waitingSince === 0) {
          c.waitingSince = this.time;
          c.voice = this.micOk(c);
          c.timer = new ReplyTimer(c.voice ? VOICE_TIMING : REPLY_TIMING);
          c.stripUp = true;
          this.showReplies(c.replies, c.voice);
          this.listenFor(c, 2);
        } else if (c.replies && c.stripUp) {
          // The mic starts working (you allowed it) or turns out not to: the prompt to speak, or the suggestions, on a fresh clock.
          const v = this.micOk(c);
          if (v !== c.voice) {
            c.voice = v;
            c.timer = new ReplyTimer(v ? VOICE_TIMING : REPLY_TIMING);
            this.showReplies(c.replies, v);
          }
        }
        // The replies go away by themselves (a moment longer while you're mid-pick or talking); a spoken
        // answer still counts a little after, then they shrug it off with their own goodbye and move on.
        if (c.replies && c.timer) {
          const phase = c.timer.step(dt, this.replyEngaged(), !!this.d.listener?.hearing);
          // (The prompt to speak stays up for as long as your spoken answer counts.)
          if (phase !== 'shown' && c.stripUp && !c.voice) {
            c.stripUp = false;
            this.hideReplies(-1, true);
          }
          if (phase === 'closed') return this.endConvo(this.byeOf(c.npc).timedOut, true);
        }
      }
      // "Speak now" while they wait for your spoken answer: once a conversation, then just the dot (speakcue.ts).
      this.speakCue.wait(!!c.replies && c.stripUp && c.voice && c.waitingSince > 0);
      this.showCue(this.speakCue.step(dt, !!this.d.listener?.hearing), this.speakCue.heard);
      return;
    }
    this.globalCd -= dt;
    if (!on || this.globalCd > 0) return;
    this.scanT -= dt;
    if (this.scanT > 0) return;
    this.scanT = 0.2;
    // Who are you looking at, up close?
    const cam = this.d.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    fwd.y = 0;
    fwd.normalize();
    let best: Person | null = null,
      bestScore = 0.5;
    for (const p of this.d.crowd.people) {
      if (p.driven || p.role === 'buddy' || p.role === 'pianist' || p.speaker || p.culled || p.photo || silent(p)) continue;
      const to = new THREE.Vector3(p.pos.x - feet.x, 0, p.pos.z - feet.z);
      const dist = to.length();
      const reach = p.role === 'croupier' || p.role === 'bartender' ? 3.0 : 2.2;
      if (dist > reach || dist < 0.3) continue;
      const ang = Math.acos(THREE.MathUtils.clamp(to.normalize().dot(fwd), -1, 1));
      if (ang > 0.45) continue;
      const score = 1 - ang;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (best !== this.lookAt) {
      this.lookAt = best;
      this.lookFor = 0;
    }
    if (!best) return;
    this.lookFor += 0.2;
    const staff = best.role === 'croupier' || best.role === 'bartender' || best.role === 'waiter';
    if (this.lookFor < (staff ? 0.6 : 1.0)) return;
    if (this.time < (this.talkedTo.get(best) ?? -1e9) + (staff ? 60 : 150)) return;
    if (staff && this.d.mayGreet && !this.d.mayGreet(best)) {
      this.d.welcomeBack?.(best);
      return;
    }
    // Fed up with you: they don't strike up a conversation (a look, and they turn away).
    if (this.unhappy(best)) {
      this.talkedTo.set(best, this.time);
      this.coldShoulder(best, 3);
      return;
    }
    if (voiceArbiter.busy() || voices.priorityBusy) return;
    if (staff) this.d.greeted?.(best);
    this.startConvo(best);
  }

  private startConvo(p: Person) {
    const aud = this.audience(p);
    const party = this.atParty(p);
    // Guests mostly talk like themselves (their own openers), sometimes small talk. At the party: the show.
    const own = this.isGuest(p) && (aud === 'guest' || aud === 'pool' || aud === 'bar') && Math.random() < 0.75;
    const mine = this.partyOf(p);
    let list: Node[];
    if (p.performer === 'singer') list = NIXIE.openers;
    else if (party && mine) list = own ? [mine.opener] : OPENERS.pool;
    else list = own ? this.character(p).openers : OPENERS[aud];
    const node = list[Math.floor(Math.random() * list.length)];
    this.talkedTo.set(p, this.time);
    this.prefetchTree(node, this.voiceOf(p));
    // Their circle pauses while they talk to you.
    if (p.talk) this.scenes.delete(p.talk);
    this.convo = { npc: p, replies: null, readyAt: 0, waitingSince: 0, ending: false, side: 0, party, timer: null, stripUp: false, voice: false, micFailed: false };
    this.speakCue.start();
    // Glad to see you (mood 8–10): a wave and a beaming smile, and (recorded) their warm hello first.
    if (!party && !p.performer && (this.d.mood?.(p) ?? 0) >= 8) {
      this.gesture(p, 'wave');
      p.beamT = Math.max(p.beamT, 2.2);
      const dur = this.moodLine(p, 'happy', { recorded: true });
      if (dur > 0) {
        const c = this.convo;
        c.readyAt = this.time + dur + 30;
        voices.later(p, dur + 0.35, () => {
          if (this.convo === c) this.say(node);
        });
        return;
      }
    }
    this.say(node);
  }

  private say(node: Node) {
    const c = this.convo!;
    const text = typeof node.say === 'function' ? node.say(this.d.ctx()) : node.say;
    const dur = this.line(c.npc, text, { voice: true, priority: true, subtitle: true, recordedOnly: c.party });
    c.readyAt = this.time + Math.min(dur, 2.2);
    c.replies = node.replies ?? null;
    c.waitingSince = 0;
    c.timer = null;
    c.stripUp = false;
    c.ending = !node.replies;
    if (c.ending) c.readyAt = this.time + dur;
  }

  /**
   * Voice replies: while the replies are up, listen for your answer. A clear
   * answer picks that reply (by its words, a paraphrase, its position, yes or
   * no: understand.ts). Anything else you might say gets a sensible reaction:
   * hello, thanks, a compliment or a laugh carry on as a friendly answer; a
   * goodbye ends it; an insult offends them; asking their name, the way
   * somewhere or how they're doing gets an answer, and the replies come back.
   * Something they didn't catch gets a laugh-it-off line and they carry on as
   * if you'd said one of the replies.
   */
  private listenFor(c: Convo, tries: number) {
    const l = this.d.listener;
    const replies = c.replies;
    if (!l?.enabled || !replies) return;
    void l.listen(vocabulary(replies), 7, { free: true }).then((heard) => {
      if (this.convo !== c || c.replies !== replies) return;
      if (heard === null) {
        // Can't listen here: the suggestions (and the reply buttons) instead.
        c.micFailed = true;
        return;
      }
      if (!heard) {
        if (tries > 1) this.listenFor(c, tries - 1);
        return;
      }
      this.heard(heard);
    });
  }

  /**
   * You said something to the person you're talking to (from the listener, or
   * `casino.dialogue.heard(...)` to try it without a mic).
   */
  heard(heard: string) {
    const c = this.convo;
    const replies = c?.replies;
    if (!c || !replies) return;
    // The answer to a drink offer that's still open (drinkoffer.ts): theirs, whoever you're talking with.
    if (this.answerOffer(heard)) {
      this.lastHeard = { heard, reply: 'offer' };
      return;
    }
    // Asking to check in, near the front desk: the desk answers it (and the conversation wraps up).
    if (this.d.intercept?.(heard)) {
      this.lastHeard = { heard, reply: 'check_in' };
      this.d.listener?.stop();
      this.hideReplies();
      c.replies = null;
      this.endConvo(null);
      return;
    }
    // The bartender: a drink by name is an order.
    if (this.isBartender(c.npc) && this.d.orderDrink?.(heard)) {
      this.lastHeard = { heard, intent: undefined, reply: 'order' };
      this.d.listener?.stop();
      this.hideReplies();
      c.replies = null;
      this.endConvo(null);
      return;
    }
    const u = understand(heard, replies);
    if (u && 'reply' in u) {
      this.lastHeard = { heard, reply: replies[u.reply].label };
      return this.pick(replies[u.reply], true);
    }
    if (u && c.side < 3) {
      this.lastHeard = { heard, intent: u.intent };
      return this.intent(c, replies, u.intent);
    }
    // Something else they can answer (talk.ts: a joke, the time, the way to the bowling, "I'm drunk"...): an aside, and back to it.
    const it = c.side < 3 ? classify(heard) : null;
    const sp = it && it.conf >= CONFIDENT ? this.speakerOf(c.npc) : null;
    if (it && sp) {
      const has = (l: string) => voices.has(sp.voice, l) || voices.has(sp.alt, l);
      // (Recorded lines only: one with no take falls through to the nearest that has one.)
      this.d.onMood?.(c.npc, it.id === 'insult' || it.id === 'fight_talk' ? 'insult' : 'nice');
      const mem = this.talkMem.of(c.npc);
      const out = respond({ id: sp.id, heard, hit: it, addressed: true, party: c.party, phase: this.party?.phase(), mem, now: this.d.crowd.now, has, usable: (l) => has(bareLine(l)), mood: this.d.mood?.(c.npc) ?? undefined, world: this.d.world?.(), ...this.byMeaning(sp.id, heard, mem, c.party) });
      meaning.remember(mem, heard, out?.line);
      if (out?.intent && out.line) {
        this.lastHeard = { heard, talk: out.intent };
        if (out.gesture) this.gesture(c.npc, out.gesture);
        return this.aside(c, out.line);
      }
    }
    this.lastHeard = { heard };
    // Didn't catch it: roll with it.
    const pool = voices.recordedOf(c.party ? [c.npc.performer === 'singer' ? NIXIE.huh : (this.partyOf(c.npc)?.huh ?? HUH_LINES[1])] : this.isGuest(c.npc) && Math.random() < 0.7 ? this.character(c.npc).huh : HUH_LINES, ...this.voicesOf(c.npc));
    const huh = pool[Math.floor(Math.random() * pool.length)];
    this.hideReplies();
    c.replies = null;
    const dur = this.line(c.npc, huh, { voice: true, priority: true, recordedOnly: c.party });
    const r = replies[Math.floor(Math.random() * replies.length)];
    // (Queued in their mouth: dropped if they're cut off or say something else first. One voice per person.)
    voices.later(c.npc, dur + 0.3, () => {
      if (this.convo !== c) return;
      // Carry on down a random branch (its follow-up line), or wrap up.
      if (r.next) this.say(r.next);
      else this.endConvo(null);
    });
    c.readyAt = this.time + dur + 9;
  }

  /** What they do when you said something other than a reply. */
  private intent(c: Convo, replies: Reply[], it: Intent) {
    const p = c.npc;
    // Words count toward their mood: an insult -1, anything friendly they understood +1.
    this.d.onMood?.(p, it.kind === 'insult' ? 'insult' : 'nice');
    const guest = this.isGuest(p);
    const ch = guest ? this.character(p) : null;
    const staff = guest ? null : this.staffId(p);
    // At the party: their show lines for a toast and how they're doing.
    const show = c.party && guest ? (p.performer === 'singer' ? NIXIE : this.partyOf(p)) : null;
    if (show && it.kind === 'cheers') return this.aside(c, show.cheers);
    if (show && it.kind === 'how') return this.aside(c, show.how);
    switch (it.kind) {
      case 'bye':
        return this.endConvo(ch ? ch.bye.walkedOff : CONVO_BYE.walkedOff);
      case 'insult':
        return this.insulted(p);
      case 'cheers':
        if (ch) return this.aside(c, this.recordedFirst(p, ch.cheers, []));
        return this.friendly(c, replies);
      case 'name':
        if (ch) return this.aside(c, GUEST_TALK[ch.id]?.name ?? ch.huh[0]);
        return this.aside(c, staff ? STAFF_TALK[staff].name : HUH_LINES[0]);
      case 'how':
        if (ch) return this.aside(c, this.recordedFirst(p, [GUEST_TALK[ch.id]?.how ?? ch.quips[0]], HOW_RECORDED[ch.id] ?? []));
        return this.aside(c, staff ? STAFF_TALK[staff].how : HUH_LINES[0]);
      case 'where': {
        if (ch) {
          const known = it.place ? WHERE_RECORDED[it.place] : undefined;
          return this.aside(c, this.recordedFirst(p, known ? [known] : [], [GUEST_TALK[ch.id]?.where ?? ch.huh[0]]));
        }
        return this.aside(c, STAFF_WHERE[it.place ?? 'unknown']);
      }
      case 'laugh':
        // (Laughing along, out loud: only with a laugh take. Their answer comes right after and cuts it short.)
        this.laugh(p);
        return this.friendly(c, replies);
      case 'compliment':
        p.cheer = Math.max(p.cheer, 0.8);
        return this.friendly(c, replies);
      case 'greet':
      case 'thanks':
        return this.friendly(c, replies);
    }
  }

  /** A friendly word (hello, thanks, a compliment, a laugh): they take it as the warm answer and carry on. */
  private friendly(c: Convo, replies: Reply[]) {
    const i = Math.max(0, replies.findIndex((r) => stanceOf(r.label) === 'yes'));
    this.pick(replies[i], true);
  }

  /**
   * They answer something you asked off-script (their name, the way
   * somewhere, how they're doing), then the replies come back up. A line that
   * isn't recorded yet is a caption, never the robot voice.
   */
  private aside(c: Convo, text: string) {
    this.d.listener?.stop();
    this.hideReplies();
    c.side++;
    const dur = this.line(c.npc, text, { voice: true, priority: true, subtitle: true, recordedOnly: true });
    // The replies (and listening) return once they've said it (updateConvo), on a fresh clock.
    c.readyAt = this.time + dur + 0.3;
    c.waitingSince = 0;
    c.timer = null;
    c.stripUp = false;
  }

  /** Rude words: an annoyed comeback in their own recorded voice, the talk is over, and a hot-head gets angrier. */
  private insulted(p: Person) {
    const id = this.isGuest(p) ? this.character(p).id : this.staffId(p);
    const list = (id && RUDE_COMEBACKS[id]) || [];
    const [v0, v1] = this.voicesOf(p);
    const rec = list.filter((l) => voices.has(v0, l.text) || voices.has(v1, l.text));
    const pickFrom = rec.length ? rec : list;
    const say = pickFrom[Math.floor(Math.random() * pickFrom.length)];
    this.d.listener?.stop();
    this.hideReplies();
    if (this.convo?.npc === p) this.convo = null;
    this.globalCd = Math.max(this.globalCd, 20);
    this.lookAt = null;
    this.reactCool.delete(p);
    if (say) this.react(p, say.kind, undefined, say.text);
    p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 3);
    if (id && temperament(id).fuse >= 1.5) this.onProvoke?.(p);
  }

  /** The recorded line to use: the first of `prefer` that's recorded, else of `fallback`, else `prefer`'s first (a caption). */
  private recordedFirst(p: Person, prefer: string[], fallback: string[]): string {
    const [v0, v1] = this.voicesOf(p);
    const rec = (t: string) => voices.has(v0, t) || voices.has(v1, t);
    return prefer.find(rec) ?? fallback.find(rec) ?? prefer[0] ?? fallback[0];
  }

  /** A staff member's speaker id (their lines in smalltalk.ts / reactlines.ts). */
  private staffId(p: Person): StaffId | null {
    if (p.role !== 'bartender' && p.role !== 'waiter' && p.role !== 'croupier') return null;
    return this.voicesOf(p)[0].replace(/^el_/, '') as StaffId;
  }

  private isBartender(p: Person) {
    return p.role === 'bartender';
  }

  private pick(r: Reply, spokenAloud = false) {
    const c = this.convo;
    if (!c) return;
    // Answering them (their opener asks you something): a nice word (mood.ts +1).
    this.d.onMood?.(c.npc, 'nice');
    this.d.listener?.stop();
    // Naming a drink to the bartender (a reply or a click) orders it.
    if (this.isBartender(c.npc) && this.d.orderDrink?.(r.label)) {
      this.hideReplies(c.replies?.indexOf(r) ?? -1);
      c.replies = null;
      if (!spokenAloud) this.sayMine(r.label);
      this.endConvo(null);
      return;
    }
    this.hideReplies(c.replies?.indexOf(r) ?? -1);
    if (voices.captions) this.d.hud.say('You', r.label);
    // You say it (unless you already did, into the mic); they answer once you're done.
    const mine = spokenAloud ? 0 : this.sayMine(r.label);
    const wait = Math.max(500, mine * 1000 + 250);
    c.replies = null;
    if (r.next) this.prefetchTree(r.next, this.voiceOf(c.npc));
    else if (r.end) voices.prefetch(this.voiceOf(c.npc), r.end);
    // Their answer waits in their mouth (dropped if they're cut off or say something else first).
    if (r.next) {
      voices.later(c.npc, wait / 1000, () => this.convo === c && this.say(r.next!));
      c.readyAt = this.time + 9;
    } else {
      voices.later(c.npc, 0.5, () => {
        if (this.convo !== c) return;
        if (r.end) this.say({ say: r.end });
        else this.endConvo(null);
      });
      c.readyAt = this.time + 9;
    }
  }

  /** `recordedOnly`: their goodbye only if it's recorded (a caption otherwise, never the robot voice). */
  private endConvo(last: string | null, recordedOnly = false) {
    const c = this.convo;
    if (!c) return;
    if (last) this.line(c.npc, last, { voice: c.npc.pos.distanceTo(this.d.feet()) < 4, priority: true, recordedOnly: c.party || recordedOnly });
    // (They keep looking at you a few seconds after, then ease back.)
    attend(c.npc, this.d.crowd.now, 3);
    this.d.listener?.stop();
    this.convo = null;
    this.hideReplies();
    this.speakCue.end();
    this.globalCd = 12 + Math.random() * 10;
    this.lookAt = null;
    // Happy with you: now and then, "let me buy you a drink!" as it wraps up (drinkoffer.ts).
    const p = c.npc;
    const now = this.d.crowd.now;
    if (!c.party && !p.performer && this.d.giftDrink && this.offers.may(p, (this.d.mood?.(p) ?? 0) >= 8, now)) {
      const after = (last ? (voices.duration(this.voiceOf(p), last) ?? lineTime(last)) : 0) + 0.5;
      voices.later(p, after, () => {
        if (this.convo || (this.d.mood?.(p) ?? 0) < 8) return;
        if (this.moodLine(p, 'offer', { caption: true, near: true }) > 0) this.offers.offered(p, this.d.crowd.now);
      });
    }
  }

  /**
   * Your answer to a drink offer ("sure!", "no thanks"), whoever it's to (main.ts: before anything else
   * hears it, in or out of a conversation). True when it was the answer.
   */
  answerOffer(heard: string): boolean {
    const ans = this.offers.answer(heard, this.d.crowd.now);
    if (!ans) return false;
    const q = ans.who;
    if (ans.yes) {
      const given = !!this.d.giftDrink?.(q);
      this.d.onMood?.(q, 'nice');
      this.gesture(q, 'cheer');
      this.lastNear = { heard, kind: 'offer', who: this.title(q), line: null, gesture: 'cheer', intent: given ? 'offer_yes' : 'offer_failed' };
      this.moodLine(q, 'offer_ok', { caption: true, near: true });
    } else {
      this.gesture(q, 'nod');
      this.lastNear = { heard, kind: 'offer', who: this.title(q), line: null, gesture: 'nod', intent: 'offer_no' };
    }
    this.lastOffer = { who: q, yes: ans.yes };
    return true;
  }

  /**
   * Their mood with you crossed into another band (mood.ts; main.ts, for someone near you): the moment
   * shows. Down to unhappy: a glare (they turn to you, brows down, a shake of the head) and one of their
   * recorded unhappy lines ("Get away from me.") unless they're already saying something (the slap's
   * "ow!"). Up to happy: a beaming smile, a nod, and a warm recorded line. Returns what showed.
   */
  moodShift(p: Person, from: number, to: number, speak = true): 'glare' | 'beam' | null {
    const was = moodBand(from),
      now = moodBand(to);
    if (was === now || silent(p) || p.driven) return null;
    const t = this.d.crowd.now;
    if (now === 'unhappy') {
      attend(p, t, 3.5);
      p.angry = Math.max(p.angry, 0.85);
      p.shakeT = Math.max(p.shakeT, 0.9);
      if (!p.seated && !p.fight && p !== this.convo?.npc) p.faceYou = { yaw: p.faceYou?.yaw ?? p.yaw, until: t + 2.5 };
      this.lastShift = { who: this.title(p), band: now, line: null };
      // (Their "ow!" to the slap that did it comes first: the line waits for it.)
      if (speak && !p.fight) this.queueShift(p, 'unhappy', 0.5);
      return 'glare';
    }
    if (now === 'happy') {
      attend(p, t, 3);
      p.beamT = Math.max(p.beamT, 2.5);
      p.angry = 0;
      p.nodT = NOD_T;
      this.lastShift = { who: this.title(p), band: now, line: null };
      if (speak && p !== this.convo?.npc) this.queueShift(p, 'happy', 0.3);
      return 'beam';
    }
    return null;
  }

  /** Band-change lines waiting for their moment (moodShift): said once they're not talking, or dropped. */
  private shifts: { p: Person; key: 'unhappy' | 'happy'; at: number; until: number }[] = [];
  private queueShift(p: Person, key: 'unhappy' | 'happy', delay: number) {
    this.shifts = this.shifts.filter((x) => x.p !== p);
    this.shifts.push({ p, key, at: this.time + delay, until: this.time + delay + 5 });
  }
  private shiftLines() {
    if (!this.shifts.length) return;
    this.shifts = this.shifts.filter((x) => {
      if (this.time < x.at) return true;
      const p = x.p;
      // Gone off it again (a nice word right after), out of it, or never got a quiet moment: dropped.
      const band = moodBand(this.d.mood?.(p) ?? 5);
      if (this.time > x.until || band !== x.key || silent(p) || p.fight || p.culled) return false;
      if (voices.speaking(p) || voices.mouths.queued(p) > 0) return true;
      const dur = this.moodLine(p, x.key, { recorded: true });
      if (dur > 0) {
        if (x.key === 'unhappy') this.reactCool.set(p, this.time + dur + 1);
        if (this.lastShift) this.lastShift.line = this.lastMoodLine?.text ?? null;
      }
      return false;
    });
  }
  /** The last band change shown (tests, debugging). */
  lastShift: { who: string; band: string; line: string | null } | null = null;

  /** Someone says a line: their own recorded voice from where they stand (bubble and caption if wanted). */
  /** `recordedOnly`: a line nobody has recorded yet is a caption, never the browser's voice. */
  private line(p: Person, text: string, o: { voice?: boolean; priority?: boolean; subtitle?: boolean; recordedOnly?: boolean; quiet?: boolean } = {}) {
    // Performing: not a word.
    if (silent(p)) return 0;
    // At the party, nothing about the casino's games (a show line instead), and never the robot voice.
    if (this.atParty(p)) {
      if (!partySafe(text)) text = this.partyLine(p) ?? text;
      if (!partySafe(text)) return 0;
      o = { ...o, recordedOnly: true };
    }
    const voice = voices.pick(text, ...this.voicesOf(p));
    const recorded = voices.has(voice, text);
    let dur = voices.duration(voice, text) ?? lineTime(text);
    if (o.priority && o.voice) this.onSpeak?.({ p, kind: 'line', text, voice, alt: this.voicesOf(p)[1], who: this.title(p), volume: 1 });
    // Said to you: what they remember saying last (reason.ts reads "yes", "why?", "where is it?" against it).
    if (o.priority && o.voice) {
      const m = this.talkMem.of(p);
      m.lastLine = text;
      m.lastAt = this.d.crowd.now;
      m.topics = undefined;
    }
    if (recorded && o.voice) {
      dur = voices.talk({ who: this.title(p), text, voice, at: mouthOf(p), priority: o.priority, group: o.priority ? 'convo' : undefined, captionFallback: false });
      if (o.priority) voiceArbiter.claim(dur);
      this.d.crowd.speak(p, dur);
    } else {
      // No take (or too far to be heard): a caption, never the browser's voice, and no talking without a sound.
      if (o.subtitle || ((o.recordedOnly || o.voice) && !o.quiet)) this.d.hud.say(this.title(p), spoken(text), { at: p.pos, direct: p === this.convo?.npc });
    }
    if (voices.captions || !recorded) this.bubble(p, spoken(text), dur + 0.8);
    return dur;
  }

  private reactCool = new WeakMap<Person, number>();
  /** The last reaction line chosen by react() (what your friends were sent). */
  lastReaction: string | null = null;

  /**
   * Someone you got physical with answers back, out loud, in their own voice: a word when bumped or
   * pushed, a loud "ouch" when punched, anger when doused or hit by something thrown. `crew` names
   * one of your boys (rocco, dev, mikey) with their stand-in voice. Returns how long they talk.
   */
  react(p: Person, kindIn: ReactKind, crew?: { name: string; voice: VoiceId }, say?: string): number {
    const kind = kindIn;
    const t = this.time;
    // Performing (she's on; the band, the DJ): no words, no gasp, just the body: a glance, a flinch, and on with the show.
    if (silent(p)) {
      p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 0.9);
      if (kind !== 'pushed') p.gaspT = Math.max(p.gaspT, 0.5);
      this.reactCool.set(p, t + 1.2);
      return 0.4;
    }
    // Pushed, poked, hit: whatever they were saying stops (their reaction, if any, is their next line).
    if (kind !== 'security') this.interrupt(p, 'poke');
    // One reaction at a time per person (a punch always gets its yell).
    if ((this.reactCool.get(p) ?? -9) > t && kind !== 'punched' && kind !== 'slapped' && kind !== 'security') return 0;
    let id: string;
    let alt: VoiceId;
    if (crew) {
      id = 'crew_' + crew.name.toLowerCase();
      alt = crew.voice;
    } else if (p.speaker) {
      // Staff with their own voice (the Promenade's cooks and clerk).
      id = p.speaker;
      alt = this.voicesOf(p)[1];
    } else if (p.performer === 'singer') {
      // Her, between sets (only about the show).
      id = 'nixie';
      alt = elVoice('nixie');
    } else if (p.role === 'pianist') {
      // The pianist has no lines of his own: the roulette croupier's voice (a man in black tie), minus his table talk.
      id = 'croupier';
      alt = STAFF.croupier;
    } else if (p.role === 'guard') {
      id = 'security';
      alt = STAFF.security;
    } else if (p.role === 'bartender' || p.role === 'waiter' || p.role === 'croupier') {
      const v = this.voicesOf(p);
      id = v[0].replace(/^el_/, '');
      alt = v[1];
    } else {
      const ch = this.character(p);
      id = ch.id;
      alt = ch.fallback;
    }
    const has = (l: string) => voices.has(elVoice(id), l) || voices.has(alt, l);
    // Slapped: their "did you just slap me?!" line once it's recorded; until then, the punched yell.
    if (kind === 'slapped') {
      const sl = (SLAPPED[id] ?? []).filter(has);
      if (sl.length && !silent(p)) {
        const text = say && sl.includes(say) ? say : sl[Math.floor(Math.random() * sl.length)];
        this.lastReaction = text;
        this.onSpeak?.({ p, kind, text, voice: elVoice(id), alt, who: this.title(p), volume: 1.5 });
        const dur = voices.talk({ who: this.title(p), text, voice: elVoice(id), alt, at: mouthOf(p), priority: true, group: 'react', volume: 1.5, recordedOnly: true });
        this.reactCool.set(p, t + Math.max(1.2, dur));
        this.d.crowd.speak(p, dur);
        p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + dur + 4);
        this.globalCd = Math.max(this.globalCd, 12);
        return dur;
      }
    }
    return this.reactAs(p, kind === 'slapped' ? 'punched' : kind, id, alt, has, t, crew, say);
  }

  private reactAs(p: Person, kind: Exclude<ReactKind, 'slapped'>, id: string, alt: VoiceId, has: (l: string) => boolean, t: number, crew?: { name: string; voice: VoiceId }, say?: string): number {
    // At the party (crew excepted): the show's lines (a shove from someone trying to see the stage).
    const party = !crew && this.atParty(p) && kind !== 'security';
    const showLines = id === 'nixie' ? (kind === 'security' ? [] : NIXIE.react[kind]) : party ? concertSet(id)?.react[kind] : undefined;
    const set = party || id === 'nixie' ? showLines : REACTIONS[id]?.[kind]?.filter((l) => p.role !== 'pianist' || !/wheel|table|play elsewhere/i.test(l));
    if (!set?.length && !party) return 0;
    // Recorded lines only (never the robot voice): until they're in, a gasp or a yelp.
    const said = party ? partyReactions(set, id === 'nixie' ? undefined : REACTIONS[id]?.[kind], has) : (set ?? []).filter(has);
    if (!said.length) {
      if (kind === 'pushed') return 0;
      this.onSpeak?.({ p, kind: 'gasp', text: '', voice: alt, who: this.title(p), volume: kind === 'punched' ? 1 : 0.6 });
      this.d.sound.play('gasp', p.pos.clone().setY(p.pos.y + 1.5), { volume: kind === 'punched' ? 1 : 0.6, rate: kind === 'punched' ? 0.9 : 1.1 });
      this.reactCool.set(p, t + 1.2);
      return 0.8;
    }
    // `say`: a line already chosen (the same one everyone in the room hears).
    const text = say && (said.includes(say) || (party && has(say) && partySafe(say))) ? say : said[Math.floor(Math.random() * said.length)];
    this.lastReaction = text;
    // Offended: whatever you were talking about is over.
    if (kind !== 'pushed' && this.convo?.npc === p) {
      this.hideReplies();
      this.d.listener?.stop();
      this.convo = null;
    }
    const loud = kind === 'punched' ? 1.5 : kind === 'security' ? 1.6 : kind === 'pushed' ? 0.85 : 1.35;
    this.onSpeak?.({ p, kind, text, voice: elVoice(id), alt, who: this.title(p), volume: loud });
    const dur = voices.talk({ who: this.title(p), text, voice: elVoice(id), alt, at: mouthOf(p), priority: kind !== 'pushed', group: 'react', volume: loud, fallback: { rate: kind === 'punched' ? 1.15 : 1.05, pitch: kind === 'punched' ? 1.15 : 1 } });
    this.reactCool.set(p, t + Math.max(1.2, dur));
    this.d.crowd.speak(p, dur);
    p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + dur + (kind === 'pushed' ? 1 : 4));
    // Nobody chats you up for a while after that.
    if (kind !== 'pushed') this.globalCd = Math.max(this.globalCd, 12);
    return dur;
  }

  // ---------------------------------------------------------------------------
  // Things you say near someone (proximity listening: nearlisten.ts)
  // ---------------------------------------------------------------------------

  /**
   * A regular nearby remarks on how you're doing (drunk.ts: a good buzz, or
   * really drunk): their own line, recorded or as a caption (never the robot
   * voice). Returns how long they talk (0: they had nothing to say, or are busy).
   */
  remark(p: Person, moment: 'buzz' | 'drunk'): number {
    const sp = this.speakerOf(p);
    // (Fed up with you: no friendly remarks.)
    if (this.unhappy(p)) return 0;
    const set = sp ? GUEST_DRUNK[sp.id]?.[moment] : undefined;
    if (!sp || !set?.length || silent(p) || p.talk || this.convo?.npc === p || voiceArbiter.busy()) return 0;
    const t = this.time;
    if ((this.reactCool.get(p) ?? -9) > t) return 0;
    const text = set[Math.floor(Math.random() * set.length)];
    const dur = voices.talk({ who: this.title(p), text, voice: sp.voice, alt: sp.alt, at: mouthOf(p), group: 'react', recordedOnly: true });
    this.reactCool.set(p, t + Math.max(1.2, dur) + 20);
    this.d.crowd.speak(p, dur);
    p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + dur + 2);
    voiceArbiter.claim(dur);
    return dur;
  }

  /** Whose lines a person speaks with (cast.ts / smalltalk.ts / reactlines.ts ids), and their two voices. */
  speakerOf(p: Person): { id: string; voice: VoiceId; alt: VoiceId } | null {
    const crew = p.role === 'buddy' ? this.d.crewOf?.(p) : null;
    if (crew) {
      const id = 'crew_' + crew.name.toLowerCase();
      return { id, voice: elVoice(id), alt: crew.voice };
    }
    if (p.role === 'buddy' || p.driven) return null;
    if (p.performer === 'singer') return { id: 'nixie', voice: elVoice('nixie'), alt: elVoice('nixie') };
    if (p.role === 'guard') return { id: 'security', voice: elVoice('security'), alt: STAFF.security };
    if (p.role === 'pianist') return { id: 'croupier', voice: elVoice('croupier'), alt: STAFF.croupier };
    const [voice, alt] = this.voicesOf(p);
    if (p.speaker || p.role === 'bartender' || p.role === 'waiter' || p.role === 'croupier') return { id: voice.replace(/^el_/, ''), voice, alt };
    return { id: this.character(p).id, voice, alt };
  }

  /** Can this person react to something said near them right now? */
  nearEligible(p: Person): boolean {
    if (p.driven || p.culled || p.away || p.fight || p.photo || silent(p)) return false;
    if (p.role === 'pianist') return false;
    if (p === this.convo?.npc) return false;
    const sp = this.speakerOf(p);
    // Close enough to talk to: their lines' meanings get ready in the background (meaning.ts), once.
    if (sp && meaning.ready && !this.warmed.has(p)) {
      this.warmed.add(p);
      meaning.warm(talkPool(sp.id, this.atParty(p)));
    }
    return !!sp;
  }
  private warmed = new WeakSet<Person>();

  /**
   * What meaning.ts adds to talk.ts's choice (once its model is ready): how well
   * each line answers what was heard, and their lines that answer it when no
   * intent fit. Nothing before then (the keyword pipeline as it was).
   */
  private byMeaning(id: string, heard: string, mem: TalkMem, party: boolean): { fit?: (l: string) => number | undefined; answers?: string[] } {
    if (!meaning.ready) return {};
    const fit = meaning.fitFor(heard, mem);
    return fit ? { fit, answers: meaning.answersFor(id, heard, { party, mem, recent: mem.recent }) } : {};
  }

  /**
   * You said something near `p` (proximity listening: intents.ts, or a
   * keywords.ts kind from an older caller): they react, facing you, with what
   * talk.ts picks for who they are and what they remember of you: their own
   * recorded line (a new line not recorded yet is a caption, never the robot
   * voice), body language, and what it really does (the bartender pours the
   * drink you named, a point for directions, a clink, a photo, a high five, a
   * dance, a step aside). "Security!" and "help!" get their shout for security
   * (react), an insult their comeback (and a hot-head's anger, a little).
   * When it was plainly said to them and nothing fit, an acknowledgement.
   * Your friends see and hear the same. False when they can't react now.
   */
  nearReact(p: Person, hit: NearHit, heard: string): boolean {
    if (this.convo || !this.nearEligible(p)) return false;
    const sp = this.speakerOf(p)!;
    const who = this.title(p);
    const now = this.d.crowd.now;
    attend(p, now, 3);
    // They turn to you (standing still: the body too, then back; people.ts faceYou).
    if (!p.seated && !p.faceYou) p.faceYou = { yaw: p.yaw, until: now + 3.5 };
    else if (p.faceYou) p.faceYou.until = now + 3.5;
    this.lookAt = null;
    // Shouts: their own shout for security (the reaction system), a gasp until it's recorded.
    if (hit.kind === 'security' || hit.kind === 'help') {
      this.gesture(p, 'gasp');
      const dur = this.react(p, 'security');
      this.lastNear = { heard, kind: hit.kind, who, line: dur > 0 ? this.lastReaction : null, gesture: 'gasp' };
      if (dur <= 0) this.onSpeak?.({ p, kind: 'cue', text: '', voice: sp.voice, who, volume: 0, gesture: 'gasp' });
      return true;
    }
    const party = this.atParty(p);
    const has = (l: string) => voices.has(sp.voice, l) || voices.has(sp.alt, l);
    // Their offer of a drink, answered: yes, a real glass (and they're glad); no, that's fine.
    if (this.answerOffer(heard)) return true;
    this.answeredAt.set(p, now);
    const intent = hit.intent !== undefined ? hit.intent : hit.kind === 'ack' ? null : asIntent(hit.kind, hit.text, hit.place);
    const mood = this.d.mood?.(p) ?? undefined;
    const asked = now - (this.askedAt.get(p) ?? -99) < 8;
    const iid = intent && intent.conf >= CONFIDENT ? intent.id : null;
    const mem = this.talkMem.of(p);
    const out = respond({
      mood: mood ?? undefined,
      id: sp.id,
      heard,
      hit: intent,
      addressed: !!hit.addressed,
      party,
      phase: this.party?.phase(),
      mem,
      now,
      has,
      // Recorded lines only: one with no take falls through to the nearest that has one (talk.ts tiers, then an acknowledgement).
      usable: (l) => has(bareLine(l)),
      // What they know of your night (the goals left), and the line that best answers what you said (meaning.ts).
      world: this.d.world?.(),
      ...this.byMeaning(sp.id, heard, mem, party),
    });
    if (!out) return false;
    meaning.remember(mem, heard, out.line);
    // What you said counts toward how they feel about you: an insult -1, anything else they understood (or an
    // answer to their question, or a question of yours) +1. (After their answer, which was in the mood they were
    // in: a nice word to someone fed up still gets the cold answer, and slowly wins them back.)
    if (iid === 'insult' || iid === 'fight_talk') this.d.onMood?.(p, 'insult');
    else if (iid || asked || out.question) this.d.onMood?.(p, 'nice');
    // At the party: about the show (their concert lines for a hello, a toast, the music), nothing about the games.
    let text = out.line;
    if (party && !out.take && (hit.kind === 'party' || hit.kind === 'greet' || hit.kind === 'cheers')) {
      const show = p.performer === 'singer' ? NIXIE : this.partyOf(p);
      const extra = show && (hit.kind === 'party' || hit.kind === 'greet') ? ('quips' in show ? show.quips : show.greet) : show && hit.kind === 'cheers' ? [show.cheers] : [];
      text = extra.filter((l) => partySafe(l)).find(has) ?? text;
    }
    // A line counts only when it's recorded (their mouth never moves without the sound).
    if (text && !has(text)) text = null;
    const gesture = out.gesture;
    this.lastNear = { heard, kind: String(hit.kind), who, line: text, gesture, intent: out.intent };
    let acted = false;
    switch (out.act) {
      case 'makeWay':
        this.d.makeWay?.(p);
        break;
      case 'provoke': {
        // Annoyed: a hot-head's temper rises a little (words count less than a shove: fight/anger.ts).
        const id = sp.id;
        if (!id.startsWith('crew_') && temperament(p.role === 'guard' ? 'guard' : this.isGuest(p) ? id : 'staff').fuse >= 1.5) this.onProvoke?.(p, 0.3);
        this.globalCd = Math.max(this.globalCd, 15);
        break;
      }
      case 'order':
      case 'another':
      case 'water':
        // The bartender pours it (lounge.ts voiceOrder: she says her own line for it).
        acted = !!this.d.orderDrink?.(out.act === 'order' ? heard : (out.drink ?? 'water'));
        if (acted) text = null;
        else if (!text) text = this.recordedFirst(p, ['Evening! What can I get you?'], []);
        break;
      case 'selfie':
        acted = !!this.d.selfie?.(p);
        p.cheer = Math.max(p.cheer, 1.6);
        break;
      case 'dance':
        p.cheer = Math.max(p.cheer, 3.5);
        break;
      case 'highfive':
        p.cheer = Math.max(p.cheer, 1.0);
        this.d.sound.play('dab', p.pos.clone().setY(p.pos.y + 1.5), { volume: 0.6 });
        break;
    }
    void acted;
    if (text && !has(text)) text = null;
    this.lastNear.line = text;
    // AI conversations (beta, brain/: off unless you turn it on with your own endpoint): it may pick a better
    // recorded line of theirs, or a short caption; slow, failing or rate-limited, their own pick right away.
    const brain = this.d.brain;
    if (brain?.ready() && !out.act && !voices.priorityBusy) {
      const local = text;
      const localMood = !!(iid || asked || out.question);
      const mem = this.talkMem.of(p);
      const ask = brain.ask({ key: p, uid: p.uid, speakerId: sp.id, heard, intent: out.intent, mood: mood ?? null, party, place: this.d.place?.(p) ?? '', has, recent: mem.recent, local, now });
      void ask.then((r) => {
        // (Gone quiet meanwhile, or in a conversation now: nothing.)
        if (this.convo || !this.nearEligible(p)) return;
        brain.context.turn(p, 'player', heard);
        if (r && r.moodDelta && !localMood) this.d.onMood?.(p, r.moodDelta < 0 ? 'insult' : 'nice');
        if (r?.kind === 'line') {
          mem.recent = [...mem.recent.filter((l) => l !== r.take), r.take].slice(-4);
          mem.lastLine = r.take;
          mem.lastAt = this.d.crowd.now;
        }
        const said = r ? r.text : text;
        if (said) brain.context.turn(p, 'npc', said);
        if (r) this.lastNear = { ...this.lastNear!, line: r.kind === 'line' ? r.take : null, gesture: r.gesture };
        this.nearSay(p, sp, who, r?.kind === 'line' ? r.take : r ? null : text, r ? r.gesture : gesture, out, party, has, r?.kind === 'caption' ? r.text : null);
      });
      return true;
    }
    if (brain?.active) {
      brain.context.turn(p, 'player', heard);
      if (text) brain.context.turn(p, 'npc', text);
    }
    this.nearSay(p, sp, who, text, gesture, out, party, has, null);
    return true;
  }

  /**
   * Their answer near you, out loud (nearReact, or the AI brain's pick when it's on): a recorded line
   * (`text`), or (`caption`) words shown with body language and no moving mouth, or body language alone.
   */
  private nearSay(p: Person, sp: { voice: VoiceId; alt: VoiceId }, who: string, text: string | null, gesture: NearGesture, out: { act?: string; band?: string; question?: boolean; turnAway?: boolean }, party: boolean, has: (l: string) => boolean, caption: string | null) {
    const now = this.d.crowd.now;
    if (caption) {
      // A caption the brain wrote (no take): their gesture, the words over their head, no mouth, no voice.
      this.gesture(p, gesture);
      this.onSpeak?.({ p, kind: 'line', text: caption, voice: sp.voice, alt: sp.alt, who, volume: 1, gesture });
      const dur = voices.talk({ who, text: caption, voice: sp.voice, at: mouthOf(p), priority: true, group: 'near', captionFallback: true, recordedOnly: true });
      attend(p, now, dur + 3);
      this.bubble(p, caption, dur + 0.6);
      this.globalCd = Math.max(this.globalCd, dur + 4);
      this.lastNear = { ...this.lastNear!, line: null, gesture, band: out.band, question: out.question };
      if (out.turnAway) this.coldShoulder(p, 4);
      return;
    }
    const saying = !!text && !voices.priorityBusy;
    // Body language. A laugh with a line: the line is its sound (the bounce starts with the clip); alone, their laugh take.
    if (!(saying && gesture === 'laugh')) this.gesture(p, out.act === 'highfive' ? 'wave' : gesture);
    let lineDur = 0;
    if (text && saying) {
      const voice = voices.has(sp.voice, text) ? sp.voice : sp.alt;
      this.onSpeak?.({ p, kind: 'line', text, voice, alt: sp.alt, who, volume: 1, gesture });
      // Recorded: their voice. Not yet: a caption (never the robot voice).
      const dur = voices.talk({ who, text, voice, alt: sp.alt, at: mouthOf(p), priority: true, group: 'near', captionFallback: true, recordedOnly: true, onStart: gesture === 'laugh' ? () => this.laughing(p) : undefined });
      voiceArbiter.claim(dur);
      lineDur = dur;
      // Looking at you while they answer, and a few seconds after.
      attend(p, now, dur + 3);
      this.d.crowd.speak(p, dur);
      if (voices.captions || !has(text)) this.bubble(p, spoken(text), dur + 0.6);
      // Nobody strikes up a conversation over it.
      this.globalCd = Math.max(this.globalCd, dur + 4);
    } else {
      if (this.lastNear) this.lastNear.line = null;
      this.onSpeak?.({ p, kind: 'cue', text: '', voice: sp.voice, who, volume: 0, gesture });
    }
    if (this.lastNear) {
      this.lastNear.band = out.band;
      this.lastNear.question = out.question;
    }
    // Their own question to you (a line ending in "?"): your answer in the next few seconds counts.
    if (text && /\?\s*$/.test(spoken(text))) this.askedAt.set(p, now);
    // Fed up: they turn their back on you.
    if (out.turnAway) this.coldShoulder(p, 2.5 + (text ? 1.5 : 0));
    // Happy: now and then, "let me buy you a drink!" (once a night each; nobody within three minutes of the last).
    else if (out.band === 'happy' && !party && !p.performer && this.d.giftDrink && this.offers.may(p, true, now)) {
      const after = lineDur > 0 ? lineDur + 0.5 : 0.4;
      voices.later(p, after, () => {
        if (this.convo || (this.d.mood?.(p) ?? 0) < 8) return;
        if (this.moodLine(p, 'offer', { caption: true, near: true }) > 0) this.offers.offered(p, this.d.crowd.now);
      });
    }
  }

  /** When each person last answered something you said near them (a back-and-forth: moodbody.ts nods and laughs). */
  private answeredAt = new WeakMap<Person, number>();
  /** Have they answered you in the last few seconds (you're talking with them, outside a conversation)? */
  answeredLately(p: Person, secs = 12): boolean {
    return this.d.crowd.now - (this.answeredAt.get(p) ?? -1e9) < secs;
  }

  /** Drink offers from happy people (drinkoffer.ts). */
  readonly offers = new DrinkOffers<Person>();
  /** The last offer answered (tests, debugging). */
  lastOffer: { who: Person; yes: boolean } | null = null;
  /** When each person last asked you something (their line ended in "?"). */
  private askedAt = new WeakMap<Person, number>();

  /** Is this person fed up with you (mood 1–3)? */
  unhappy(p: Person): boolean {
    const m = this.d.mood?.(p);
    return m !== null && m !== undefined && moodBand(m) === 'unhappy';
  }

  /** They turn their back on you for a few seconds (and frown). */
  coldShoulder(p: Person, secs: number) {
    if (p.seated || p.driven || p.fight) {
      p.angry = Math.max(p.angry, 0.5);
      return;
    }
    const now = this.d.crowd.now;
    p.faceYou = { yaw: p.faceYou?.yaw ?? p.yaw, until: now + secs, away: true };
    p.angry = Math.max(p.angry, 0.5);
  }

  /**
   * One of their mood lines (moodlines.ts) out loud: the recorded take, or (`caption`: a new line that's
   * fine as a caption until it's recorded, like an offer of a drink) a caption with no moving mouth.
   * Returns how long they talk (0: nothing said).
   */
  moodLine(p: Person, key: MoodKey, o: { caption?: boolean; near?: boolean; recorded?: boolean; group?: string; only?: (line: string) => boolean } = {}): number {
    const sp = this.speakerOf(p);
    if (!sp || silent(p)) return 0;
    const has = (l: string) => voices.has(sp.voice, l) || voices.has(sp.alt, l);
    const list = o.only ? moodOwn(sp.id, key).filter(o.only) : moodOwn(sp.id, key);
    const rec = list.filter(has);
    const text = rec.length ? rec[Math.floor(Math.random() * rec.length)] : o.caption && !o.recorded && list.length ? list[Math.floor(Math.random() * list.length)] : null;
    if (!text) return 0;
    const who = this.title(p);
    const voice = voices.has(sp.voice, text) ? sp.voice : sp.alt;
    this.onSpeak?.({ p, kind: 'line', text, voice, alt: sp.alt, who, volume: 1 });
    const dur = voices.talk({ who, text, voice, alt: sp.alt, at: mouthOf(p), priority: true, group: o.group ?? (o.near ? 'near' : 'react'), captionFallback: !!o.caption, recordedOnly: true });
    attend(p, this.d.crowd.now, dur + 3);
    this.d.crowd.speak(p, has(text) ? dur : 0);
    if (voices.captions || !has(text)) this.bubble(p, spoken(text), dur + 0.6);
    this.lastMoodLine = { who, key, text, recorded: has(text) };
    return Math.max(dur, 0.8);
  }
  /** The last mood line said (tests, debugging). */
  lastMoodLine: { who: string; key: MoodKey; text: string; recorded: boolean } | null = null;

  /**
   * You took their drink (or their dinner, or their money: theftwatch.ts): they turn on you, arms out, a frown, and say so (their
   * "Hey! What do you think you're doing?" once it's recorded; until then their recorded "hey, watch it").
   */
  stolenFrom(p: Person, loot: 'drink' | 'money' = 'drink'): number {
    if (silent(p)) return 0;
    const now = this.d.crowd.now;
    attend(p, now, 4);
    if (!p.seated && !p.driven && !p.fight) p.faceYou = { yaw: p.yaw, until: now + 3.5 };
    p.angry = Math.max(p.angry, 0.8);
    p.gaspT = Math.max(p.gaspT, 0.5);
    p.snapX = 0.1;
    // Their money: "Hey! That's my money!" once recorded; meanwhile their theft lines that don't name a drink.
    const dur = loot === 'money' ? this.moodLine(p, 'steal_money') || this.moodLine(p, 'steal', { only: (l) => !/drink|water|glass/i.test(l) }) : this.moodLine(p, 'steal');
    if (dur > 0) return dur;
    return this.react(p, 'pushed');
  }

  /**
   * Someone right next to a person you hurt: a startled, disapproving look (main.ts steps them back), and (`speak`:
   * one or two of them, not everyone at once) a "Whoa! Take it easy!" once it's recorded.
   */
  witnessed(p: Person, victim: { x: number; z: number }, speak: boolean): number {
    if (silent(p) || p.driven) return 0;
    const now = this.d.crowd.now;
    p.gaspT = Math.max(p.gaspT, 0.7);
    p.angry = Math.max(p.angry, 0.45);
    attend(p, now, 2.5);
    void victim;
    if (!speak || (this.reactCool.get(p) ?? -9) > this.time) return 0;
    // (Its own group: the one who was hit answers at the same moment, and neither cuts the other off.)
    const dur = this.moodLine(p, 'witness', { group: 'witness' });
    if (dur > 0) this.reactCool.set(p, this.time + dur + 2);
    return dur;
  }

  /** Someone was cut off mid-line by you (attention.ts): the proximity listener gets ready for what you say (main.ts). */
  onInterrupted: ((p: Person) => void) | null = null;

  /**
   * You started talking to `p` (your voice, close and facing them: attention.ts) or poked
   * them: they stop mid-line (a short fade, its caption gone, anything they had queued
   * dropped), pause, look at you and listen. No word of their own (there's no short recorded
   * "oh—" for everyone, so silence). Then their answer comes as usual: the conversation's
   * replies come up now, or, between lines, the conversation's over and the proximity
   * listener (nearlisten.ts) answers what you say. Performers, the announcer, dealers calling
   * the game and the like are never cut off (attention.ts conversational). True if they were
   * saying something.
   */
  interrupt(p: Person, why: 'voice' | 'poke' = 'voice'): boolean {
    if (!conversational(p, voices.lineGroup(p))) return false;
    attend(p, this.d.crowd.now, ATTEND.hold);
    if (!voices.speaking(p) && !voices.mouths.queued(p)) return false;
    if (!voices.hush(p)) return false;
    this.d.crowd.speak(p, 0);
    this.clearBubble(p);
    voiceArbiter.release();
    // Their circle's chat pauses (the rest of the exchange isn't said over you).
    if (p.talk && this.scenes.delete(p.talk)) this.idleUntil.set(p.talk, this.time + 8 + Math.random() * 6);
    for (const [k, s] of this.passing) if (k === p || s.cast.includes(p)) s.turn = 999;
    const c = this.convo;
    if (c && c.npc === p) {
      // Replies up: they're listening now. Between lines (their next one was just dropped): it's over, and they listen.
      if (c.replies && !c.ending) c.readyAt = Math.min(c.readyAt, this.time);
      else {
        this.convo = null;
        this.d.listener?.stop();
        this.hideReplies();
        this.globalCd = Math.max(this.globalCd, 12);
        this.lookAt = null;
      }
    }
    this.onInterrupted?.(p);
    return true;
  }

  /** Body language (nearlines.ts NearGesture): here, and for a friend's game showing the same moment. */
  gesture(p: Person, g: NearGesture) {
    switch (g) {
      case 'wave':
        p.waveT = Math.max(p.waveT, 1.6);
        break;
      case 'nod':
        p.nodT = NOD_T;
        break;
      case 'laugh':
        // Out loud (their laugh take), or not at all: a nod instead.
        if (!this.laugh(p)) p.nodT = NOD_T;
        break;
      case 'frown':
        p.angry = Math.max(p.angry, 0.6);
        p.snapX = 0.08;
        break;
      case 'toast':
        p.actionKind = 'sip';
        p.action = 1.4;
        this.d.sound.play('clink', p.pos.clone().setY(p.pos.y + (p.seated ? 1.0 : 1.3)), { volume: 0.5 });
        break;
      case 'cheer':
        p.cheer = Math.max(p.cheer, 1.2);
        break;
      case 'point':
        p.actionKind = 'reach';
        p.action = 1.0;
        break;
      case 'gasp':
        p.gaspT = Math.max(p.gaspT, 0.7);
        break;
      case 'step':
        p.snapX = -0.12;
        break;
    }
    p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 2.5);
  }

  /**
   * A line a friend's game played (someone reacting to them, talking to them, or the friend's own
   * reply): the same recorded take, from that person here (`p`) or else from the spot (`at`, feet).
   * Returns how long it lasts.
   */
  hear(l: { kind: SpokenLine['kind']; text: string; voice: string; alt?: string; who: string; volume: number; gesture?: NearGesture }, p: Person | null, at: THREE.Vector3, speaker?: Person | null): number {
    // Performing: not a word (whatever a friend's game played).
    if ((p && silent(p)) || (speaker && silent(speaker))) return 0;
    const anchor = p ?? speaker ?? { pos: at, seated: false, look: { height: 1.75 } };
    // Body language with it (a wave, a laugh, a frown): what your friend's guest did, done here too.
    const g = l.gesture && NEAR_GESTURES.includes(l.gesture) ? l.gesture : null;
    // (A laugh with a recorded line: the line is its sound, the bounce starts with the clip.)
    const laughWithLine = g === 'laugh' && l.kind !== 'cue' && l.kind !== 'gasp' && (voices.has(l.voice, l.text) || (!!l.alt && voices.has(l.alt, l.text)));
    if (p && g && !laughWithLine) this.gesture(p, g);
    if (l.kind === 'cue') return 0;
    if (l.kind === 'gasp') {
      this.d.sound.play('gasp', anchor.pos.clone().setY(anchor.pos.y + 1.5), { volume: l.volume, rate: l.volume >= 1 ? 0.9 : 1.1 });
      return 0.8;
    }
    const react = l.kind === 'pushed' || l.kind === 'punched' || l.kind === 'slapped' || l.kind === 'doused' || l.kind === 'hit';
    const dur = voices.talk({
      who: l.who,
      text: l.text,
      voice: l.voice as VoiceId,
      alt: l.alt as VoiceId | undefined,
      at: mouthOf(anchor),
      priority: react && l.kind !== 'pushed',
      group: 'friend-' + l.kind,
      volume: l.volume,
      // A line nobody has recorded yet: a caption for staff talking (what your friend saw), never the robot voice.
      captionFallback: l.kind === 'line',
      recordedOnly: true,
      onStart: p && laughWithLine ? () => this.laughing(p) : undefined,
    });
    if (p) {
      this.d.crowd.speak(p, dur);
      if (react) this.reactCool.set(p, this.time + Math.max(1.2, dur));
      if (voices.captions) this.bubble(p, spoken(l.text), dur + 0.8);
    }
    return dur;
  }

  /** Your chosen reply, out loud, in your own character's voice (so it's a conversation, not a menu). */
  private sayMine(label: string) {
    const fem = this.d.playerFemale?.() ?? false;
    const voice = elVoice(fem ? PLAYER_VOICES.female : PLAYER_VOICES.male);
    const alt = fem ? PLAYER_STANDIN.female : PLAYER_STANDIN.male;
    if (!voices.has(voice, label) && !voices.has(alt, label)) return 0;
    this.onSpeak?.({ p: null, kind: 'reply', text: label, voice, alt, who: 'You', volume: 0.75 });
    return voices.talk({ who: 'You', text: label, voice, alt, at: null, volume: 0.75, group: 'me', captionFallback: false });
  }

  /** The recorded voice a person speaks with (staff by job, guests their own). */
  voiceOf(p: Person): VoiceId {
    return this.voicesOf(p)[0];
  }

  /** A person's voices: their own (ElevenLabs) first, then the stand-in recorded before it. */
  voicesOf(p: Person): [VoiceId, VoiceId] {
    if (p.performer === 'singer') return [elVoice(NIXIE.id), elVoice(NIXIE.id)];
    // Staff by job and their body's sex (voiceprofile.ts staffVoices); guests their own character's.
    const a = p.role === 'croupier' ? this.audience(p) : null;
    const staff = staffVoices(p, a === 'dealer-roulette' || a === 'dealer-craps' ? a : 'other');
    if (staff) return staff;
    const ch = this.character(p);
    return [elVoice(ch.id), ch.fallback];
  }

  /** The regular a guest is played by (their personality and lines). */
  character(p: Person): Character {
    return guestCharacter(p);
  }

  private isGuest(p: Person) {
    return p.role !== 'bartender' && p.role !== 'waiter' && p.role !== 'croupier' && p.role !== 'buddy';
  }

  private prefetchScene(s: Scene) {
    for (const [k, text] of s.ex.turns) {
      const who = s.cast[k];
      if (who) for (const v of s.party ? [this.voiceOf(who)] : [elVoice(this.character(who).id), sceneVoice(s.key, k, isFemale(who))]) if (voices.fits(who, v)) voices.prefetch(v, text);
    }
  }

  private prefetchTree(n: Node, voice: VoiceId) {
    if (typeof n.say === 'string') voices.prefetch(voice, n.say);
    else voices.prefetch(voice, n.say(this.d.ctx()));
    for (const r of n.replies ?? []) if (r.end) voices.prefetch(voice, r.end);
  }

  title(p: Person) {
    if (p.performer === 'singer') return NIXIE.name;
    if (p.speaker) return SPEAKERS.find((s) => s.id === p.speaker)?.name ?? 'Staff';
    if (p.role === 'croupier') return 'Dealer';
    if (p.role === 'bartender') return 'Bartender';
    if (p.role === 'waiter') return 'Waiter';
    if (p.role === 'pianist') return 'Pianist';
    // Your crew: Rocco, Dev or Mikey (never the guest character their look happens to share).
    if (p.role === 'buddy') return this.d.crewOf?.(p)?.name ?? 'Your crew';
    return this.character(p).name;
  }

  /**
   * They laugh out loud: their recorded laugh (laughs.ts) from where they
   * stand, and the laugh's bounce and "ha ha" mouth start with the sound. No
   * laugh take in their voice (or they're mid-line, or performing): no laugh
   * at all, never a silent one. True if they laugh.
   */
  laugh(p: Person): boolean {
    if (silent(p) || p.driven || voices.speaking(p)) return false;
    const sp = this.speakerOf(p);
    const [v0, v1] = sp ? [sp.voice, sp.alt] : this.voicesOf(p);
    const text = laughLine((t) => voices.has(v0, t) || voices.has(v1, t));
    if (!text) return false;
    voices.talk({ who: this.title(p), text, voice: v0, alt: v1, at: mouthOf(p), group: 'laugh', volume: 0.8, recordedOnly: true, captionFallback: false, onStart: (sec) => this.laughing(p, sec) });
    return true;
  }

  /** The laugh's body language, now that its sound is playing (a laugh take, or a line said laughing). */
  private laughing(p: Person, seconds = 1.2 + Math.random() * 0.4) {
    p.laughT = Math.max(p.laughT, Math.min(1.8, seconds));
    // (The laugh's body bounce is a standing pose: seated, a nod with it.)
    if (p.seated) p.nodT = NOD_T;
  }

  /** A circle's shared laugh (people.ts): out loud within earshot, else none. */
  private circleLaugh(members: Person[]) {
    const feet = this.d.feet();
    for (const m of members) if (m.pos.distanceTo(feet) < 9) this.laugh(m);
  }

  private bubble(p: Person, text: string, seconds: number) {
    // VR: the words go in the info strip with the other captions, not over their head (only from someone near you, or the one you're talking with).
    if (this.d.hud.presenting) {
      this.d.hud.say(this.title(p), text, { at: p.pos, direct: p === this.convo?.npc });
      return;
    }
    this.clearBubble(p);
    const sprite = bubbleSprite(text);
    this.d.scene.add(sprite);
    speechBubbles.add(sprite);
    this.bubbles.set(p, { sprite, until: this.time + seconds });
  }

  private clearBubble(p: Person) {
    const b = this.bubbles.get(p);
    if (!b) return;
    speechBubbles.delete(b.sprite);
    this.d.scene.remove(b.sprite);
    b.sprite.material.map?.dispose();
    b.sprite.material.dispose();
    this.bubbles.delete(p);
  }

  // ---------------------------------------------------------------------------
  // Reply UI: chips on screen, a head-locked strip in VR
  // ---------------------------------------------------------------------------

  /** Can you answer this conversation out loud right now (replyhud.ts micWorking)? */
  private micOk(c: Convo) {
    const l = this.d.listener;
    if (!l) return false;
    return micWorking({ enabled: l.enabled, state: l.state, allowed: l.micAllowed(), dead: l.nextEngine(false) === 'none', failed: c.micFailed });
  }

  /** `voice`: the mic works, so no suggestions: one obvious prompt to say your answer out loud. */
  private showReplies(replies: Reply[], voice = false) {
    clearTimeout(this.fadeTimer);
    this.chips.classList.remove('fading');
    this.chips.classList.toggle('voice', voice);
    this.chipsHover = false;
    this.chips.innerHTML = '';
    this.chipsCue = '';
    if (voice) {
      // A small pill ("🎤 Speak now") that shrinks into a dot (showCue).
      const d = document.createElement('div');
      d.className = 'reply speak';
      d.innerHTML = `<span class="mic">🎤</span><b>${SPEAK_PROMPT.title}</b>`;
      this.chips.appendChild(d);
    }
    if (!voice) replies.forEach((r, i) => {
      const b = document.createElement('button');
      b.className = 'reply';
      b.innerHTML = `<b>${i + 1}</b> ${escapeHtml(r.label)}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.pick(r);
      });
      this.chips.appendChild(b);
    });
    this.chips.classList.add('on');
    document.body.classList.add('replying');
    // The subtitle sits just above the strip (style.css).
    document.body.style.setProperty('--replies-h', `${this.chips.offsetHeight}px`);
  }

  /** On screen: the "Speak now" pill, the dot it shrinks into (pulsing while it hears you), or nothing. */
  private showCue(state: SpeakCueState, hearing: boolean) {
    const key = `${state}/${hearing}/${this.cueOnChest}`;
    if (key === this.chipsCue || !this.chips.classList.contains('voice')) return;
    this.chipsCue = key;
    // On the listener's chest instead (chestmic.ts): the pill at the bottom of the screen stands down.
    this.chips.classList.toggle('on-chest', this.cueOnChest);
    this.chips.classList.toggle('cue-dot', state === 'dot');
    this.chips.classList.toggle('cue-off', state === 'hidden');
    this.chips.classList.toggle('hearing', hearing);
  }

  /** `fade`: they went by themselves (a quick fade on screen; the VR strip always fades). */
  private hideReplies(picked = -1, fade = false) {
    clearTimeout(this.fadeTimer);
    const clear = () => {
      this.chips.classList.remove('on', 'fading', 'voice', 'cue-dot', 'cue-off', 'hearing', 'on-chest');
      this.chipsCue = '';
      this.chips.innerHTML = '';
      document.body.classList.remove('replying');
      this.chipsHover = false;
    };
    if (fade && this.chips.classList.contains('on')) {
      this.chips.classList.add('fading');
      this.fadeTimer = setTimeout(clear, REPLY_TIMING.fade * 1000);
    } else clear();
    this.vrReplies.hide(picked);
    replyPrompt.set(false);
  }

  /** Are you mid-pick on the replies (hovering a chip, pinching or holding a reply button in VR)? */
  private replyEngaged() {
    return this.chipsHover || this.vrEngaged;
  }

  /** Debug/test: are the reply suggestions showing, and is a spoken answer still taken? */
  get replyState(): { shown: boolean; answering: boolean } {
    const c = this.convo;
    return { shown: !!c?.replies && c.stripUp, answering: !!c?.replies && !!c.timer };
  }

  /** How many reply suggestions are up to pick from (0: none, or the mic answers): a game controller's buttons answer them. */
  get replyCount(): number {
    const c = this.convo;
    return c?.replies && c.stripUp && !c.voice ? c.replies.length : 0;
  }

  /** Debug/test: what's up while you answer: the suggestions, or (the mic works) the prompt to speak. */
  get replyMode(): 'suggest' | 'voice' | null {
    const c = this.convo;
    return c?.replies && c.stripUp ? (c.voice ? 'voice' : 'suggest') : null;
  }

  /** Debug/test: as if you were hovering the chips (or pinching in VR). */
  set replyHover(on: boolean) {
    this.chipsHover = on;
  }

  /**
   * VR: while replies are up, the strip shows them low in your view and the
   * controller buttons (A, B, X/Y) or a held pinch (thumb to index, middle,
   * ring) answer. Nothing in the room to touch.
   */
  private updateVrReplies(dt: number) {
    const c = this.convo;
    // The mic works: the strip only shows the "Speak now" cue, then its dot (the buttons and pinches go back to what they do).
    const mode = c?.voice ? 'voice' : 'suggest';
    // (The "Speak now" cue on their chest in the room instead, while they're in view: chestmic.ts.)
    const up = c?.replies && c.waitingSince > 0 && c.stripUp && this.d.inXR() && (mode === 'suggest' || (this.speakCue.state !== 'hidden' && !this.cueOnChest)) ? c.replies : null;
    const replies = up && mode === 'suggest' ? up : null;
    const hud = this.vrReplies;
    if (up && (!hud.isShown || hud.mode !== mode)) {
      hud.show(up.map((r) => r.label), mode);
      // Buttons or pinches already held don't count: let go and press again.
      this.replyPads = [true, true, true];
      this.pinches.left.block();
      this.pinches.right.block();
    } else if (!up && hud.isShown) hud.hide();
    replyPrompt.set(!!replies);
    let input: ReplyInput = replies ? 'buttons' : this.replyInput;
    const progress = [0, 0, 0];
    this.vrEngaged = false;
    if (replies) {
      this.replyInput = 'buttons';
      // Controller buttons: a fresh press answers.
      const now = replyButtons(this.d.interaction.gamepads());
      // (A button already down, or a pinch on its way: mid-pick, the strip waits.)
      if (now.some((b, i) => b && i < replies.length)) this.vrEngaged = true;
      const hit = now.findIndex((down, i) => down && !this.replyPads[i] && i < replies.length);
      this.replyPads = now;
      if (hit >= 0) return this.pick(replies[hit]);
      // Hand tracking: hold a pinch.
      for (const side of ['left', 'right'] as const) {
        const hold = this.pinches[side];
        const h = this.d.hands;
        const src = h?.tracked(side) ? h.fingertips(side, this.tips, this.tipsHas) : null;
        if (src !== 'hand') {
          hold.step(0, dt);
          continue;
        }
        input = this.replyInput = 'pinch';
        const got = hold.step(pinchFinger(this.tips, this.tipsHas, hold.finger), dt);
        if (got !== null && got < replies.length) return this.pick(replies[got]);
        for (let i = 0; i < 3; i++) progress[i] = Math.max(progress[i], hold.progress(i));
        if (hold.finger && hold.finger <= replies.length) this.vrEngaged = true;
      }
    }
    if (!hud.visible && !hud.isShown) return;
    const l = this.d.listener;
    hud.update(dt, this.d.camera, { input, mic: !l?.enabled ? 'off' : l.state === 'listening' ? 'listening' : 'on', progress, cue: this.speakCue.state, hearing: this.speakCue.heard });
  }

  /** The mic cue shows on the chest of whoever's hearing you (main.ts sets it each frame: chestmic.ts); the HUD's own cue stands down. */
  cueOnChest = false;

  /** The conversation's "Speak now" cue now ('hidden' with no conversation), and whether it hears you (chestmic.ts). */
  get micCue(): { state: SpeakCueState; hearing: boolean } {
    return this.convo ? { state: this.speakCue.state, hearing: this.speakCue.heard } : { state: 'hidden', hearing: false };
  }

  /** Is a conversation with you going on? */
  get inConversation() {
    return !!this.convo;
  }

  /** Who you're in a conversation with, if anyone. */
  get talkingWith(): Person | null {
    return this.convo?.npc ?? null;
  }

  /** Debug/test: the VR reply strip. */
  get replyHud() {
    return this.vrReplies;
  }
}

/** Their body's sex (its character model: voiceprofile.ts). */
function isFemale(p: Person) {
  return bodySex(p.look) === 'female';
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** A speech bubble keeps its size in the room from this far (m); nearer it shrinks, to at least BUBBLE_MIN of it. */
const BUBBLE_FULL = 2;

/** No voice that fits them (never recorded): a scene line they can only show as a bubble. */
const MISFIT_VOICE = '(none)';
const BUBBLE_MIN = 0.5;
const _eye = new THREE.Vector3();

/** A speech bubble sprite (cream card with a tail), sized to its text. */
function bubbleSprite(text: string): THREE.Sprite {
  const font = '30px Georgia, serif';
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = font;
  // Wrap long lines onto two rows.
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (g.measureText(t).width > 420 && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  const w = Math.min(500, Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + 44);
  const h = 22 + lines.length * 36 + 18;
  c.width = w;
  c.height = h + 16;
  g.font = font;
  g.fillStyle = 'rgba(250,244,230,0.96)';
  g.beginPath();
  g.roundRect(2, 2, w - 4, h - 4, 22);
  g.fill();
  g.beginPath();
  g.moveTo(w / 2 - 12, h - 3);
  g.lineTo(w / 2, h + 14);
  g.lineTo(w / 2 + 12, h - 3);
  g.fill();
  g.strokeStyle = '#d4a94e';
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(2, 2, w - 4, h - 4, 22);
  g.stroke();
  g.fillStyle = '#2a1a10';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, 22 + i * 36 + 12));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true }));
  const scale = 0.0024;
  s.scale.set(c.width * scale, c.height * scale, 1);
  s.userData.w = s.scale.x;
  s.userData.h = s.scale.y;
  s.center.set(0.5, 0);
  s.raycast = () => {};
  s.renderOrder = 10;
  return s;
}
