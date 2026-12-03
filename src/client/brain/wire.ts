/**
 * The AI reply brain's wire format (optional, off by default): what the game
 * sends the brain endpoint (a Cloudflare Worker, worker/) when you talk to
 * someone, and what comes back. Pure data and validation, no DOM, no game
 * imports: the worker bundles this same file (worker/src/handler.ts), so both
 * sides check the same limits (tests/brain.test.ts, worker/test/).
 *
 * The request carries no secrets and nothing about the player but what they
 * just said: who they're talking to (a persona card), that person's mood, the
 * place, the last few turns, a few recent events, and a shortlist of the
 * speaker's recorded lines (`c0`..`c39`). The brain answers with one of those
 * ids (the game plays the recorded take), or a short in-character caption
 * when none fits (shown as text: no mouth, no browser voice), plus a gesture
 * and an optional nudge to their mood.
 */

export const BRAIN_VERSION = 1;

/** Body language the brain may ask for (mapped onto the game's gestures: brain/client.ts). */
export const BRAIN_GESTURES = ['nod', 'shake', 'laugh', 'shrug', 'point', 'wave', 'frown', 'smile'] as const;
export type BrainGesture = (typeof BRAIN_GESTURES)[number];

export const MAX_CANDIDATES = 40;
/** Candidate ids are fixed (`c0`..`c39`): the JSON schema the model answers in never changes (it stays cached). */
export const CANDIDATE_IDS: readonly string[] = Array.from({ length: MAX_CANDIDATES }, (_, i) => `c${i}`);

export const LIMITS = {
  utterance: 200,
  line: 200,
  turns: 4,
  turn: 160,
  events: 6,
  event: 80,
  persona: 320,
  name: 32,
  place: 48,
  intent: 40,
  caption: 140,
  captionWords: 20,
  /** The whole request body (bytes). */
  body: 16 * 1024,
} as const;

export type MoodBandName = 'unhappy' | 'neutral' | 'happy';

export interface BrainCandidate {
  id: string;
  text: string;
  /** Its tone (tones.ts): the brain is told, and both sides check it against the mood. */
  tone: MoodBandName;
}

export interface BrainTurn {
  /** 'player': you; 'npc': the speaker. */
  who: 'player' | 'npc';
  text: string;
}

export interface BrainRequest {
  v: number;
  speaker: { id: string; name: string; role: string; persona: string };
  mood: { value: number; band: MoodBandName };
  place: string;
  turns: BrainTurn[];
  events: string[];
  utterance: string;
  /** What the local pipeline took it to mean (intents.ts / the local matcher), if anything. */
  intent: string | null;
  candidates: BrainCandidate[];
}

export interface BrainReply {
  choice: string | null;
  caption: string | null;
  gesture: BrainGesture;
  moodDelta: -1 | 0 | 1;
}

/** What the worker returns: the reply, and (for the eval harness) what it cost. */
export interface BrainResponse extends BrainReply {
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  ms?: number;
}

/** The JSON schema the model answers in (structured outputs: output_config.format). */
export const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    choice: { anyOf: [{ type: 'string', enum: [...CANDIDATE_IDS] }, { type: 'null' }] },
    caption: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    gesture: { type: 'string', enum: [...BRAIN_GESTURES] },
    moodDelta: { type: 'integer', enum: [-1, 0, 1] },
  },
  required: ['choice', 'caption', 'gesture', 'moodDelta'],
  additionalProperties: false,
} as const;

const ID = /^[a-z0-9_]{1,32}$/;
const BANDS: readonly MoodBandName[] = ['unhappy', 'neutral', 'happy'];
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
/** No control characters (newlines included): nothing in a field can pose as prompt structure. */
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();

/** A band from a 1..10 mood (mood.ts moodBand, repeated here so the worker needs nothing else). */
export const bandOf = (v: number): MoodBandName => (v <= 3 ? 'unhappy' : v >= 8 ? 'happy' : 'neutral');

/**
 * A request as it arrives (worker side): every field checked, every string
 * bounded and flattened to one line. Null: reject it.
 */
export function validateRequest(x: unknown): BrainRequest | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (o.v !== BRAIN_VERSION) return null;
  const sp = o.speaker as Record<string, unknown> | undefined;
  if (!sp || typeof sp !== 'object') return null;
  const id = str(sp.id, 32);
  const name = str(sp.name, LIMITS.name);
  const role = str(sp.role, 24);
  const persona = str(sp.persona, LIMITS.persona);
  if (!id || !ID.test(id) || !name || !role || !ID.test(role) || persona === null) return null;
  const m = o.mood as Record<string, unknown> | undefined;
  const mv = m?.value;
  if (typeof mv !== 'number' || !Number.isInteger(mv) || mv < 1 || mv > 10) return null;
  const band = bandOf(mv);
  if (m?.band !== band) return null;
  const place = str(o.place, LIMITS.place);
  const utterance = str(o.utterance, LIMITS.utterance);
  if (place === null || !utterance || !clean(utterance)) return null;
  const intent = o.intent === null || o.intent === undefined ? null : str(o.intent, LIMITS.intent);
  if (o.intent && (intent === null || !ID.test(intent))) return null;
  if (!Array.isArray(o.turns) || o.turns.length > LIMITS.turns) return null;
  const turns: BrainTurn[] = [];
  for (const t of o.turns) {
    const tt = t as Record<string, unknown>;
    const text = str(tt?.text, LIMITS.turn);
    if ((tt?.who !== 'player' && tt?.who !== 'npc') || text === null) return null;
    turns.push({ who: tt.who, text: clean(text) });
  }
  if (!Array.isArray(o.events) || o.events.length > LIMITS.events) return null;
  const events: string[] = [];
  for (const e of o.events) {
    const s = str(e, LIMITS.event);
    if (s === null) return null;
    events.push(clean(s));
  }
  if (!Array.isArray(o.candidates) || o.candidates.length > MAX_CANDIDATES) return null;
  const candidates: BrainCandidate[] = [];
  const seen = new Set<string>();
  for (const c of o.candidates) {
    const cc = c as Record<string, unknown>;
    const cid = str(cc?.id, 4);
    const text = str(cc?.text, LIMITS.line);
    if (!cid || !CANDIDATE_IDS.includes(cid) || seen.has(cid) || !text || !BANDS.includes(cc.tone as MoodBandName)) return null;
    seen.add(cid);
    candidates.push({ id: cid, text: clean(text), tone: cc.tone as MoodBandName });
  }
  return {
    v: BRAIN_VERSION,
    speaker: { id, name: clean(name), role, persona: clean(persona) },
    mood: { value: mv, band },
    place: clean(place),
    turns,
    events,
    utterance: clean(utterance),
    intent,
    candidates,
  };
}

/** Never a happy line (or a laugh) from someone fed up with you. */
export function toneAllowed(band: MoodBandName, tone: MoodBandName): boolean {
  return band === 'unhappy' ? tone === 'unhappy' : tone !== 'unhappy';
}

const UNHAPPY_GESTURES = new Set<BrainGesture>(['laugh', 'smile', 'wave']);

/** A caption fit to show: one line, no markup, no links, at most 20 words / 140 characters. Null: not usable. */
export function cleanCaption(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  let t = clean(s)
    .replace(/\[[^\]]*\]|\*[^*]*\*|<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (!t || /https?:|www\.|[{}<>\\`]/i.test(t)) return null;
  if (t.split(/\s+/).length > LIMITS.captionWords || t.length > LIMITS.caption) return null;
  return t;
}

/**
 * The brain's answer, checked against the request that asked for it (both
 * sides run this): a known candidate id whose tone suits the mood, or a clean
 * caption; a gesture from the list (never a laugh, a smile or a wave from
 * someone unhappy: a frown); a mood nudge of -1, 0 or +1. Null: reject it
 * (the game falls back to its own pick).
 */
export function validateReply(x: unknown, req: Pick<BrainRequest, 'mood' | 'candidates'>): BrainReply | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const band = req.mood.band;
  let choice: string | null = null;
  if (o.choice !== null && o.choice !== undefined) {
    if (typeof o.choice !== 'string') return null;
    const c = req.candidates.find((k) => k.id === o.choice);
    if (!c || !toneAllowed(band, c.tone)) return null;
    choice = c.id;
  }
  let caption: string | null = null;
  if (!choice && o.caption !== null && o.caption !== undefined) {
    caption = cleanCaption(o.caption);
    if (!caption) return null;
  }
  if (!choice && !caption) return null;
  let gesture = BRAIN_GESTURES.includes(o.gesture as BrainGesture) ? (o.gesture as BrainGesture) : null;
  if (!gesture) return null;
  if (band === 'unhappy' && UNHAPPY_GESTURES.has(gesture)) gesture = 'frown';
  const md = o.moodDelta === undefined || o.moodDelta === null ? 0 : o.moodDelta;
  if (md !== -1 && md !== 0 && md !== 1) return null;
  return { choice, caption, gesture, moodDelta: md };
}
