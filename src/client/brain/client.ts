/**
 * The AI reply brain, client side (optional, off by default: "AI
 * conversations (beta)" in the settings, with your own endpoint). The local
 * pipeline always decides first (talk.ts respond); when the brain is on, the
 * game also asks it, with a compact request (wire.ts) and a shortlist of the
 * speaker's recorded lines (candidates.ts), and plays what it picks:
 *
 *  - a recorded line: their own take (the mouth moves with the audio);
 *  - no line fits: a short in-character caption with a gesture (no mouth
 *    movement, never the browser's voice);
 *  - anything wrong (off, no URL, too soon after the last ask, over the
 *    session's cap, slower than 2.5 s, an error, a bad answer): null, and
 *    the game says its own pick at once. Nothing is shown about it.
 *
 * Mood rules hold whatever the brain says: someone unhappy never says a happy
 * line or laughs at you (checked again here, after the Worker checked it).
 * Only the player who's talking asks; what they say reaches friends through
 * the usual line sync (net/npcsync.ts). Pure logic over an injected fetch
 * (tests/brain.test.ts).
 */

import type { NearGesture } from '../nearlines';
import { textTone, toneOf, toneOk } from '../tones';
import { shortlist, type Candidate } from './candidates';
import { BrainContext } from './context';
import { mockFetch } from './mock';
import { personaOf } from './personas';
import { endpointOk, loadBrainSettings, saveBrainSettings, type BrainSettings } from './settings';
import { BRAIN_VERSION, LIMITS, bandOf, validateReply, type BrainGesture, type BrainReply, type BrainRequest, type MoodBandName } from './wire';

/** The brain's gestures as the game's body language (nearlines.ts NearGesture; what friends see too). */
export const GESTURE_MAP: Record<BrainGesture, NearGesture> = {
  nod: 'nod',
  shake: 'frown',
  laugh: 'laugh',
  shrug: 'nod',
  point: 'point',
  wave: 'wave',
  frown: 'frown',
  smile: 'nod',
};

/** What the local matcher (whisper + meaning matching) made of it, when it's there: its candidate lines help the shortlist. */
export interface LocalUnderstanding {
  text?: string;
  intent?: string | null;
  candidates?: readonly (string | { text?: string; line?: string })[];
}

export interface AskIn {
  /** Who (their Person: the turns are remembered per person). */
  key: object;
  /** Their mood number's owner (Person.uid; -1: none). */
  uid: number;
  /** talk.ts speaker id (a cast id, bartender, crew_rocco, nixie…). */
  speakerId: string;
  heard: string;
  /** talk.ts / intents.ts intent id, or null. */
  intent: string | null;
  /** 1..10; null: they don't keep one (your crew): neutral. */
  mood: number | null;
  party?: boolean;
  place: string;
  /** Is this take recorded in their voice? */
  has(take: string): boolean;
  /** Their last few lines. */
  recent: readonly string[];
  /** The local pick (its take), first in the shortlist. */
  local?: string | null;
  /** Seconds (game time: events' ages). */
  now: number;
}

export type BrainOutcome =
  | { kind: 'line'; take: string; text: string; gesture: NearGesture; moodDelta: -1 | 0 | 1 }
  | { kind: 'caption'; text: string; gesture: NearGesture; moodDelta: -1 | 0 | 1 };

export const BRAIN_TIMEOUT_MS = 2500;
/** At most one ask per this long (ms), and this many per session (per player). */
export const BRAIN_MIN_GAP_MS = 2000;
export const BRAIN_SESSION_CAP = 150;
const MAX_RESPONSE = 4096;

/** The request for one utterance (no secrets: nothing but what the brain needs; bounded: wire.ts LIMITS). */
export function buildRequest(a: AskIn, cands: readonly Candidate[], turns: BrainRequest['turns'], events: string[]): BrainRequest {
  const p = personaOf(a.speakerId);
  const value = Math.max(1, Math.min(10, Math.round(a.mood ?? 5)));
  const one = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  return {
    v: BRAIN_VERSION,
    speaker: { id: a.speakerId.slice(0, 32), name: one(p.name, LIMITS.name), role: p.role, persona: one(p.persona, LIMITS.persona) },
    mood: { value, band: bandOf(value) },
    place: one(a.place, LIMITS.place),
    turns: turns.slice(-LIMITS.turns).map((t) => ({ who: t.who, text: one(t.text, LIMITS.turn) })),
    events: events.slice(-LIMITS.events).map((e) => one(e, LIMITS.event)),
    utterance: one(a.heard, LIMITS.utterance),
    intent: a.intent && /^[a-z0-9_]{1,40}$/.test(a.intent) ? a.intent : null,
    candidates: cands.map((c) => ({ id: c.id, text: one(c.text, LIMITS.line), tone: c.tone })),
  };
}

export class BrainClient {
  settings: BrainSettings;
  readonly context = new BrainContext<object>();
  /** The local matcher (part 1: whisper hearing + meaning matching), when the game has it. */
  understand: ((utterance: string, ctx: { speakerId: string }) => LocalUnderstanding | null) | null = null;
  timeoutMs = BRAIN_TIMEOUT_MS;
  minGapMs = BRAIN_MIN_GAP_MS;
  cap = BRAIN_SESSION_CAP;
  /** For tests and debugging. */
  readonly stats = { sent: 0, ok: 0, failed: 0, timeouts: 0, rejected: 0, limited: 0 };
  /** The last request and answer (debugging: casino.brain.last). */
  last: { req: BrainRequest; reply: BrainReply | null; ms: number } | null = null;
  private lastAsk = -Infinity;
  private inFlight = false;

  constructor(
    private o: { fetch?: typeof fetch; clock?: () => number; store?: Storage | null; settings?: BrainSettings } = {},
  ) {
    this.settings = o.settings ?? loadBrainSettings(o.store === undefined ? (globalThis.localStorage ?? null) : o.store);
  }

  /** On, with an endpoint the game will call. */
  get active(): boolean {
    return this.settings.enabled && endpointOk(this.settings.url);
  }

  set(s: Partial<BrainSettings>) {
    this.settings = { ...this.settings, ...s };
    saveBrainSettings(this.settings, this.o.store === undefined ? (globalThis.localStorage ?? null) : this.o.store);
  }

  private clock() {
    return this.o.clock?.() ?? Date.now();
  }

  /** May it ask now (on, not mid-ask, not too soon, under the cap)? */
  ready(): boolean {
    return this.active && !this.inFlight && this.clock() - this.lastAsk >= this.minGapMs && this.stats.sent < this.cap;
  }

  /** The shortlist for an ask (the local matcher's lines help rank it). */
  candidates(a: AskIn): Candidate[] {
    const band: MoodBandName = a.mood === null ? 'neutral' : bandOf(a.mood);
    let hints: string[] = [];
    let intent = a.intent;
    try {
      const u = this.understand?.(a.heard, { speakerId: a.speakerId });
      if (u) {
        intent ??= typeof u.intent === 'string' ? u.intent : null;
        hints = (u.candidates ?? []).map((c) => (typeof c === 'string' ? c : (c.line ?? c.text ?? ''))).filter(Boolean);
      }
    } catch {
      /* the matcher's trouble is not the brain's */
    }
    return shortlist({ has: a.has, band, intent, utterance: a.heard, recent: a.recent, party: a.party, local: a.local, hints, max: 32 });
  }

  /** Ask the brain what they say. Null: use the local pick (and nothing is shown about why). */
  async ask(a: AskIn): Promise<BrainOutcome | null> {
    if (!this.active) return null;
    if (!this.ready()) {
      this.stats.limited++;
      return null;
    }
    const cands = this.candidates(a);
    const req = buildRequest(a, cands, this.context.recentTurns(a.key), this.context.events(a.uid, a.now));
    const body = JSON.stringify(req);
    if (body.length > LIMITS.body) {
      this.stats.rejected++;
      return null;
    }
    this.lastAsk = this.clock();
    this.inFlight = true;
    this.stats.sent++;
    const ctl = new AbortController();
    const t0 = this.clock();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, this.timeoutMs);
    try {
      const url = this.settings.url;
      const f = url === 'mock' ? mockFetch(0) : (this.o.fetch ?? globalThis.fetch.bind(globalThis));
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.settings.token) headers['x-room-token'] = this.settings.token;
      const res = await f(url === 'mock' ? 'https://mock.invalid/' : url, { method: 'POST', headers, body, signal: ctl.signal, credentials: 'omit', mode: 'cors' });
      if (!res.ok) throw new Error(String(res.status));
      const text = await res.text();
      if (text.length > MAX_RESPONSE) throw new Error('too big');
      const reply = validateReply(JSON.parse(text), req);
      this.last = { req, reply, ms: this.clock() - t0 };
      const out = reply ? this.outcome(reply, req, cands) : null;
      if (out) this.stats.ok++;
      else this.stats.rejected++;
      return out;
    } catch {
      if (timedOut) this.stats.timeouts++;
      else this.stats.failed++;
      return null;
    } finally {
      clearTimeout(timer);
      this.inFlight = false;
    }
  }

  /** A checked reply as something to say (the mood rules again, on this side). */
  private outcome(r: BrainReply, req: BrainRequest, cands: readonly Candidate[]): BrainOutcome | null {
    const band = req.mood.band;
    const gesture = GESTURE_MAP[r.gesture];
    if (r.choice) {
      const c = cands.find((x) => x.id === r.choice);
      if (!c || !toneOk(band, c.take)) return null;
      if ((req.intent === 'insult' || req.intent === 'fight_talk') && toneOf(c.take) === 'happy') return null;
      return { kind: 'line', take: c.take, text: c.text, gesture, moodDelta: r.moodDelta };
    }
    if (!r.caption) return null;
    const tone = textTone(r.caption);
    if (band === 'unhappy' && tone === 'happy') return null;
    return { kind: 'caption', text: r.caption, gesture, moodDelta: r.moodDelta };
  }
}
