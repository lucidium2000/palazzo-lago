/**
 * Proximity listening: when you're close to someone (one of the casino's
 * people within a couple of metres, more or less in front of you), the mic
 * listens in the background, with no button and no "listening…" badge (a
 * small mic dot in the HUD at most), for things you might say to them
 * (keywords.ts): a hello, a compliment, an insult, a laugh, a toast, "where's
 * the bar?"... The nearest person reacts (dialogue.ts nearReact), in their own
 * recorded voice or with body language alone.
 *
 * It doesn't overreact:
 * - one reaction per person every `perPerson` seconds, and at most `budget`
 *   in `window` seconds (with `gap` between any two) across everyone;
 * - not while a conversation is running or the recognizer is busy with
 *   something else (a conversation's replies, a menu, the stage mic: whoever's
 *   listening already comes first; this only starts when the recognizer is
 *   idle). A line playing nearby (`speaking`) doesn't start a listen, but it
 *   doesn't cut one short either: the casino is never quiet for long, and the
 *   echo filter is what keeps the game's own voices out;
 * - not when a friend is standing closer than the person (you're talking to
 *   your friend), nor while a friend nearby is talking to you on voice chat;
 * - not at the live show or by the PA (`noisy`), nor to the game's own voices
 *   coming back through the mic (the lines just played: `recentLines`), nor to
 *   long stretches of speech (a song's lyrics, a story: keywords.ts MAX_WORDS);
 *   a room so loud that the recognizer keeps hearing words that aren't for
 *   anyone rests a while.
 *
 * Privacy and performance: the recognizer only runs while someone's near (it
 * is stopped the moment nobody is), only with the voice settings on (voice
 * replies on, voice chat not turned off or muted) and only once the mic is
 * already allowed (it never asks for it). On the Quest's offline recognizer
 * (Vosk) it listens freely (no grammar: the model's whole vocabulary and its
 * language model, so ordinary talk gets through), or with the big grammar of
 * every word the game understands where free listening is too slow (listen.ts).
 *
 * What it heard is read by intents.ts (about a hundred intents, every
 * alternative tried); what they say back is talk.ts's. When it was plainly said
 * to them (close, square on, words aimed at someone or a back-and-forth going)
 * and nothing fit, they still acknowledge it; the little words ("yeah",
 * "wait") only count when plainly said to them.
 *
 * It keeps going: a listen that ends (silence, a phrase heard, the recognizer
 * giving up) is followed by the next one; one that ends at once, or a
 * recognizer that can't work right now, backs off (2 s, 4 s, 8 s... up to a
 * minute) instead of either hammering it or giving up for good.
 *
 * Every stage is traced (`trace`, and `debug` when given: main.ts shows it with
 * `?debug=near`): started, what was heard, the match, each gate's decision and
 * the reaction.
 *
 * Pure logic over small interfaces (no DOM, no three.js), so it's unit tested
 * with a fake recognizer (tests/nearlisten.test.ts).
 */

import { isQuestion } from './question';
import { CONFIDENT, classify, legacyPlace, type IntentHit } from './intents';
import { KEYWORD_VOCAB, MAX_WORDS, type NearKind } from './keywords';
import type { Place } from './understand';

/**
 * What was said to someone: its intent (intents.ts) and keywords.ts's kind for
 * it ('ack': nothing fit, but it was plainly said to them: they acknowledge it).
 */
export interface NearHit {
  /** keywords.ts's kind (or the intent's id when it has none, or 'ack'). */
  kind: NearKind | 'ack' | (string & {});
  text: string;
  place?: Place;
  /** The intent, when there is one (missing: an older caller with just a kind). */
  intent?: IntentHit | null;
  /** Plainly said to them (close, facing them, talking to them). */
  addressed?: boolean;
}

export const NEAR = {
  /** How close (m, on the floor) someone must be. */
  range: 2.5,
  /** How far off the middle of your view they can be (radians). */
  facing: 1.1,
  /** Seconds between two reactions from the same person. */
  perPerson: 6,
  /** Seconds between any two reactions, and at most `budget` per `window` seconds. */
  gap: 2.5,
  budget: 6,
  window: 30,
  /** One background listen (s). */
  listenSeconds: 8,
  /** A listen that ended at once (or couldn't start): rest this long, doubling each time in a row (s)... */
  quickRest: 2,
  /** ...up to this (s), for one that ended at once... */
  quickRestMax: 16,
  /** ...and up to this when the recognizer can't work at all right now (s). */
  unavailableRest: 60,
  /** This many things heard that weren't for anyone within `noiseWindow` s: the room's too loud, rest `noiseRest` s. */
  noiseCount: 4,
  noiseWindow: 20,
  noiseRest: 25,
  /** A friend closer than this (and closer than them): you're talking to your friend. */
  friendClose: 1.6,
  /** A friend this close talking on voice chat: it's your conversation with them. */
  friendTalk: 3.5,
  /**
   * Plainly talking to them (an acknowledgement even when nothing fit): this
   * close (m) and this square on (radians), and either words aimed at someone
   * ("you", "hey", a question...) or a back-and-forth with them in the last
   * `exchange` seconds.
   */
  addressRange: 1.9,
  addressFacing: 0.6,
  exchange: 25,
};

/** Words aimed at someone: "you", a hello, "excuse me", a question. */
const AIMED = /(^|\s)(you|your|you're|youre|ya|u|ur|hey|hi|hello|yo|excuse|sir|maam|ma'am|miss|buddy|pal|man|dude|bro|mate|honey|darling)(\s|$)|^(what|whats|what's|how|hows|how's|where|wheres|where's|why|when|who|whos|who's|which|do|does|did|are|is|can|could|would|will|should|have|got|wanna|want)\b/i;

export interface ListenerLike {
  enabled: boolean;
  state: string;
  listen(vocab: string[], seconds?: number, opts?: { quiet?: boolean; free?: boolean }): Promise<string | null>;
  stop(): void;
}

interface Flat {
  x: number;
  z: number;
}

export interface NearPersonLike {
  pos: Flat;
}

export interface NearListenDeps<P extends NearPersonLike> {
  listener: ListenerLike | null | undefined;
  /** Everyone who might be talked to. */
  people(): readonly P[];
  /** Can this person react at all (not a friend's avatar, not performing, not mid-fight...)? */
  eligible(p: P): boolean;
  /** Your feet, and the way you're looking (flat). */
  feet(): Flat;
  forward(): Flat;
  /** Friends' avatars nearby, and whether each is talking (voice chat) right now. */
  friends?(): { pos: Flat; talking: boolean }[];
  /** The voice settings allow listening (voice replies on, voice chat not off or muted). */
  voiceOn(): boolean;
  /** The mic is already allowed (never asks for it). */
  micOk(): boolean;
  /** Something else is going on (a conversation, the stage mic...): stop listening. */
  busy(): boolean;
  /** A line is playing (someone's talking): don't start a listen now, but don't stop one either. */
  speaking?(): boolean;
  /** Too loud to listen (the live show, by the PA). */
  noisy?(): boolean;
  /** Lines the game just played (so its own voices coming back through the mic don't count). */
  recentLines?(): string[];
  /** The person reacts. False: they couldn't (nothing happened, nothing counted). */
  react(p: P, hit: NearHit, heard: string): boolean;
  /**
   * Something that isn't any one person's to answer, handled before anyone near reacts (true: handled):
   * asking to check in near the front desk goes to the desk itself (lobbydesk.ts ask), which knows whose
   * turn it is and whether you're at the counter.
   */
  intercept?(heard: string): boolean;
  /** Seconds. */
  now(): number;
  /** Each stage, for debugging (`?debug=near`). */
  debug?(msg: string): void;
  /** Something was heard and judged (the HUD's "heard: …" caption). */
  onHeard?(text: string, out: NearOutcome, source: 'voice' | 'chat'): void;
}

/** One reaction per person every so often, and only so many across everyone. */
export class RateLimit<K extends object> {
  private last = new WeakMap<K, number>();
  private recent: number[] = [];
  private lastAny = -Infinity;

  constructor(private o: { perPerson: number; gap: number; budget: number; window: number } = NEAR) {}

  allows(k: K, t: number): boolean {
    if (t - (this.last.get(k) ?? -Infinity) < this.o.perPerson) return false;
    if (t - this.lastAny < this.o.gap) return false;
    this.recent = this.recent.filter((x) => t - x < this.o.window);
    return this.recent.length < this.o.budget;
  }

  /** They were cut off mid-line to listen to you: their answer to what you say isn't held back by their last one. */
  forgive(k: K) {
    this.last.delete(k);
    this.lastAny = -Infinity;
  }

  mark(k: K, t: number) {
    this.last.set(k, t);
    this.lastAny = t;
    this.recent.push(t);
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z' ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

/** Is `heard` mostly one of the lines the game just played (its own voice coming back through the mic)? */
export function isEcho(heard: string, lines: readonly string[]): boolean {
  // (Each alternative on its own: the recognizer's " | ".)
  const alts = heard.split('|');
  if (alts.length > 1) return alts.every((a) => isEcho(a, lines));
  const h = words(heard);
  if (!h.length) return false;
  if (h.length === 1) {
    // One word ("hello"): an echo only if a line just played was little more than that word.
    return lines.some((l) => {
      const w = words(l);
      return w.length <= 2 && w.includes(h[0]);
    });
  }
  for (const l of lines) {
    const set = new Set(words(l));
    if (!set.size) continue;
    const n = h.filter((w) => set.has(w)).length;
    if (n >= 2 && n / h.length >= 0.6) return true;
  }
  return false;
}

export type NearOutcome =
  | { did: 'react'; kind: NearHit['kind'] }
  | { did: 'ignored'; why: 'busy' | 'echo' | 'long' | 'nothing' | 'friend' | 'nobody' | 'rate' | 'refused' };

export class NearListen<P extends NearPersonLike> {
  /** Our background listen is in flight. */
  private running = false;
  /** Asked it to stop (the listen resolves a moment later). */
  private stopping = false;
  private startedAt = 0;
  private restUntil = -Infinity;
  /** Listens in a row that ended at once / couldn't start (the backoff doubles with each). */
  private quickRun = 0;
  private failRun = 0;
  private noise: number[] = [];
  private limit = new RateLimit<P>();
  /** When each person last reacted to you (a back-and-forth: they know you're talking to them). */
  private lastWith = new WeakMap<P, number>();
  /** Who'd answer now (the nearest person in front of you), if anyone. */
  target: P | null = null;
  /** What it did with what it heard (tests and debugging; newest last). */
  readonly log: { heard: string; out: NearOutcome; source: 'voice' | 'chat' }[] = [];
  /** Starts and stops of the recognizer (tests and debugging). */
  starts = 0;
  stops = 0;
  /** The last steps (newest last): what `debug` printed. */
  readonly trace: string[] = [];
  /** Why it isn't listening right now (debugging), and the last reason traced. */
  why = '';

  constructor(private d: NearListenDeps<P>) {}

  private dbg(msg: string) {
    this.trace.push(`${this.d.now().toFixed(1)} ${msg}`);
    if (this.trace.length > 80) this.trace.shift();
    this.d.debug?.(msg);
  }

  /** The words it listens for (Vosk's grammar). */
  get vocab(): readonly string[] {
    return KEYWORD_VOCAB;
  }

  /** Seconds left of a rest (backoff), 0 if none. */
  get resting() {
    return Math.max(0, this.restUntil - this.d.now());
  }

  /** For the HUD: 'off' (nobody near or not allowed), 'near' (armed), 'listening' (the mic is on for them). */
  get indicator(): 'off' | 'near' | 'listening' {
    if (this.running && this.d.listener?.state === 'listening') return 'listening';
    return this.target && this.allowed() ? 'near' : 'off';
  }

  /** Is our background listen running? */
  get listening() {
    return this.running;
  }

  /** Voice settings, mic permission and the recognizer itself. */
  private allowed(): boolean {
    const l = this.d.listener;
    return !!l && l.enabled && this.d.voiceOn() && this.d.micOk();
  }

  /**
   * Who'd answer: the one you're plainly facing up close (the addressee), else the nearest eligible person
   * within range and in front of you (or null, e.g. a friend's closer). The mic cue sits on them (chestmic.ts).
   */
  pick(forVoice = true): P | null {
    return this.nearest(forVoice, NEAR.addressRange, NEAR.addressFacing) ?? this.nearest(forVoice, NEAR.range, NEAR.facing);
  }

  /** Is `p` plainly who you're talking to: close, square on, with words aimed at someone or a back-and-forth going? */
  addressed(p: P, text: string): boolean {
    if (this.nearest(true, NEAR.addressRange, NEAR.addressFacing) !== p) return false;
    const t = this.d.now();
    if (t - (this.lastWith.get(p) ?? -Infinity) < NEAR.exchange) return true;
    // A question to the person you're square on with is for them (talk.ts: an answer, or "no idea, ask someone else").
    return isQuestion(text) || text.split('|').some((a) => AIMED.test(a.trim().replace(/[.,!?]/g, '')));
  }

  /** Who you'd plainly be talking to if you spoke now: the nearest eligible person close and square on (attention.ts). */
  addressee(): P | null {
    return this.nearest(true, NEAR.addressRange, NEAR.addressFacing);
  }

  /**
   * You started talking to `p` and they stopped to listen (attention.ts,
   * dialogue.ts interrupt): what you say next is for them (a back-and-forth),
   * their answer isn't held back by the line they were saying, and the mic
   * starts listening at once (no rest) so the dot shows it.
   */
  engage(p: P) {
    const t = this.d.now();
    this.lastWith.set(p, t);
    this.limit.forgive(p);
    this.restUntil = Math.min(this.restUntil, t);
    this.quickRun = 0;
    this.dbg('engaged: they stopped to listen');
  }

  private nearest(forVoice: boolean, range: number, facing: number): P | null {
    const f = this.d.feet();
    const fw = this.d.forward();
    const fl = Math.hypot(fw.x, fw.z) || 1;
    let best: P | null = null,
      bd = range;
    for (const p of this.d.people()) {
      const dx = p.pos.x - f.x,
        dz = p.pos.z - f.z;
      const d = Math.hypot(dx, dz);
      if (d > bd || d < 0.2) continue;
      const cos = (dx * fw.x + dz * fw.z) / (d * fl);
      if (Math.acos(Math.max(-1, Math.min(1, cos))) > facing) continue;
      if (!this.d.eligible(p)) continue;
      best = p;
      bd = d;
    }
    if (!best) return null;
    if (forVoice) {
      for (const fr of this.d.friends?.() ?? []) {
        const d = Math.hypot(fr.pos.x - f.x, fr.pos.z - f.z);
        // Standing right by a friend (closer than the person): you're talking to them.
        if (d < NEAR.friendClose && d < bd) return null;
        // A friend nearby talking on voice chat: it's your conversation with them.
        if (fr.talking && d < NEAR.friendTalk) return null;
      }
    }
    return best;
  }

  update() {
    const t = this.d.now();
    const L = this.d.listener;
    this.target = this.pick();
    const why = !this.target ? 'nobody near' : !this.allowed() ? 'not allowed (voice/mic settings)' : this.d.busy() ? 'busy' : this.d.noisy?.() ? 'noisy' : '';
    if (this.running && why) {
      // Nobody near any more (or something else came up): the recognizer stops now.
      if (!this.stopping) {
        this.stopping = true;
        this.stops++;
        this.dbg(`stop: ${why}`);
        L?.stop();
      }
      return;
    }
    if (this.running) return;
    const wait = why || (!L ? 'no recognizer' : L.state !== 'idle' ? `recognizer ${L.state} (someone else's)` : t < this.restUntil ? 'resting' : this.d.speaking?.() ? 'a line is playing' : '');
    if (wait !== this.why) {
      this.why = wait;
      if (wait && this.target) this.dbg(`waiting: ${wait}`);
    }
    if (wait || !L) return;
    this.running = true;
    this.starts++;
    this.startedAt = t;
    this.dbg('listen');
    // Free listening (Vosk: no grammar, so nothing you say is thrown away as "[unk]"; the big grammar where that's too slow).
    void L.listen(KEYWORD_VOCAB, NEAR.listenSeconds, { quiet: true, free: true }).then(
      (heard) => this.done(heard),
      () => this.done(null),
    );
  }

  private done(heard: string | null) {
    const t = this.d.now();
    const wasStopping = this.stopping;
    this.running = false;
    this.stopping = false;
    if (heard === null) {
      // Can't listen right now (no recognizer, no mic, audio that won't start): back off, longer each time.
      const rest = Math.min(NEAR.unavailableRest, NEAR.quickRest * 2 ** this.failRun++);
      this.restUntil = t + rest;
      this.dbg(`unavailable: retry in ${rest} s`);
      return;
    }
    this.failRun = 0;
    if (!heard) {
      // Nothing heard (or stopped); straight away means it gave up at once: a rest, longer each time in a row.
      if (t - this.startedAt < 1 && !wasStopping) {
        const rest = Math.min(NEAR.quickRestMax, NEAR.quickRest * 2 ** this.quickRun++);
        this.restUntil = t + rest;
        this.dbg(`ended at once: retry in ${rest} s`);
      } else {
        this.quickRun = 0;
        this.dbg('heard nothing');
      }
      return;
    }
    this.quickRun = 0;
    this.dbg(`heard "${heard}"`);
    this.heard(heard, 'voice');
  }

  /** You said (or typed, in chat) something: the nearest person reacts if it's one of the library's phrases. */
  heard(text: string, source: 'voice' | 'chat' = 'voice'): NearOutcome {
    const out = this.judge(text, source);
    this.log.push({ heard: text, out, source });
    if (this.log.length > 30) this.log.shift();
    this.dbg(out.did === 'react' ? `→ react (${out.kind})` : `→ ignored (${out.why})`);
    this.d.onHeard?.(text, out, source);
    return out;
  }

  /** Typed in chat near someone (the same keywords). */
  typed(text: string): NearOutcome {
    return this.heard(text, 'chat');
  }

  private judge(text: string, source: 'voice' | 'chat'): NearOutcome {
    const t = this.d.now();
    if (this.d.busy()) return { did: 'ignored', why: 'busy' };
    if (source === 'voice') {
      if (isEcho(text, this.d.recentLines?.() ?? [])) return { did: 'ignored', why: 'echo' };
      if (text.split('|').every((a) => a.trim().split(/\s+/).length > MAX_WORDS)) {
        this.noisy(t);
        return { did: 'ignored', why: 'long' };
      }
    }
    if (this.d.intercept?.(text)) return { did: 'react', kind: 'check_in' };
    // What it means (every alternative tried: intents.ts), and whether it was plainly said to them.
    const it = classify(text);
    const sure = !!it && it.conf >= CONFIDENT;
    const p = this.pick(source === 'voice');
    const addressed = !!p && this.addressed(p, text);
    // The little words ("yeah", "wait", "damn"...) only count when they're plainly said to them.
    const hit: NearHit | null =
      sure && (!it!.def.weak || addressed)
        ? { kind: it!.def.kind ?? it!.id, text: it!.text, intent: it, addressed, ...(it!.slots.place ? { place: legacyPlace(it!.slots.place) } : {}) }
        : addressed
          ? { kind: 'ack', text: it?.text ?? text.split('|')[0].trim(), intent: it, addressed }
          : null;
    this.dbg(hit ? (hit.kind === 'ack' ? `addressed, no intent ("${hit.text}"${it ? `: ${it.id} ${it.conf.toFixed(2)}` : ''}): acknowledge` : `matched ${hit.kind}${hit.kind !== it!.id ? ` (${it!.id} ${it!.conf.toFixed(2)})` : ''} in "${hit.text}"`) : 'no keyword');
    if (!hit) {
      if (source === 'voice') this.noisy(t);
      return { did: 'ignored', why: 'nothing' };
    }
    if (!p) return { did: 'ignored', why: this.pick(false) ? 'friend' : 'nobody' };
    if (!this.limit.allows(p, t)) return { did: 'ignored', why: 'rate' };
    if (!this.d.react(p, hit, text)) return { did: 'ignored', why: 'refused' };
    this.limit.mark(p, t);
    this.lastWith.set(p, t);
    return { did: 'react', kind: hit.kind };
  }

  /** Heard something that wasn't for anyone: too much of that and the room's too loud to bother for a while. */
  private noisy(t: number) {
    this.noise = this.noise.filter((x) => t - x < NEAR.noiseWindow);
    this.noise.push(t);
    if (this.noise.length >= NEAR.noiseCount) {
      this.noise = [];
      this.restUntil = t + NEAR.noiseRest;
      this.dbg(`noisy room: resting ${NEAR.noiseRest} s`);
    }
  }

  /** Stop listening (leaving, a setting turned off). */
  stop() {
    if (this.running && !this.stopping) {
      this.stopping = true;
      this.stops++;
      this.d.listener?.stop();
    }
  }
}
