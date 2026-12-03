/**
 * Matching by meaning, in the browser: a small sentence-embedding model
 * (all-MiniLM-L6-v2, int8, ~23 MB from the Hugging Face CDN, kept in the
 * browser's Cache API after the first visit) running in a worker
 * (meaningworker.ts), loaded after the game has started (never before the
 * intro), skipped on low-memory phones.
 *
 * Once it's ready:
 *  - intents.ts `classify` gets a semantic vote (`setSemanticVote`): what was
 *    heard against every intent's examples, so "is there somewhere I can wash
 *    my hands" is the bathroom though it shares no word with any example. The
 *    keywords still decide when they're sure (intents.ts `fuseSemantic`);
 *  - talk.ts picks, within the lines that fit the intent (and the person's mood
 *    and tone, tones.ts), the one that best answers what was said (`fitFor`),
 *    nudged by the last few turns, with lines said lately pushed down;
 *  - when no intent fits, their lines that answer it by meaning come first
 *    (`answersFor`), before a plain acknowledgement.
 *
 * Every step degrades: before the model is ready (or where it can't load) the
 * vote is absent, `fitFor` returns undefined and everything is exactly the
 * keyword pipeline it was. Nothing here speaks: talk.ts still only says
 * recorded lines, and the mouth still only moves with audio (voices.ts).
 *
 * The utterance is embedded between the recognizer's text and its consumers
 * (listen.ts `beforeResolve` → `prepare`, a few tens of ms, capped), so the
 * rest stays synchronous. Line vectors come precomputed (public/meaning/
 * vectors.bin, tools/meaning/embed.ts) when that file exists, else they are
 * embedded per person as you walk up to them (`warm`) and kept in the Cache
 * API for the next visit.
 *
 * `understand(utterance, context)` is the one-call interface (also for the
 * optional reply brain): the text, the intent and the ranked recorded lines.
 */

import { classify, setSemanticVote, type IntentHit, type SemanticVote } from './intents';
import { contextQuery, decodeVectorFile, dot, EMBED_MODEL, encodeVectorFile, intentExamples, rankLines, textKey, voteIntents, type IntentTable, type Vec } from './meaningcore';
import { isQuestion } from './question';
import { talkPool } from './talkpool';
import { toneOf, toneOk, type Tone } from './tones';
import { moodBand } from './mood';

/** Turns text into unit vectors (the worker; a stand-in in tests). */
export interface Embedder {
  embed(texts: string[]): Promise<Float32Array[]>;
}

export type MeaningState = 'off' | 'loading' | 'ready' | 'failed' | 'skipped';

export const MEANING = {
  /** How long the recognizer's text may wait for its vector (ms): past this it goes on with the keywords alone. */
  prepareWait: 350,
  /** A line answering what was heard by meaning, when no intent fit, needs at least this cosine. */
  answerMin: 0.5,
  /** Turns of context kept per person. */
  turns: 3,
  /** Texts per message to the worker. */
  batch: 32,
};

const CACHE_NAME = 'no-tomorrow-meaning-v1';

export class Meaning {
  state: MeaningState = 'off';
  /** For the help panel. */
  detail = '';
  /** Load time (ms), and the last utterance's embedding time (ms). */
  loadMs = 0;
  embedMs = 0;
  private vecs = new Map<string, Vec>();
  private table: IntentTable | null = null;
  private embedder: Embedder | null;
  private queue: string[] = [];
  private queued = new Set<string>();
  private pumping = false;
  private turns = new WeakMap<object, Vec[]>();
  private dirty = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  onState: ((s: MeaningState, detail: string) => void) | null = null;

  constructor(embedder?: Embedder) {
    this.embedder = embedder ?? null;
  }

  private set(s: MeaningState, detail: string) {
    this.state = s;
    this.detail = detail;
    this.onState?.(s, detail);
  }

  /**
   * Load the model (once): `skip` with a reason where it shouldn't run (a
   * low-memory phone). Resolves when the intents are ready (or it failed).
   */
  async start(o: { skip?: string; embedder?: Embedder; vectorsUrl?: string } = {}): Promise<boolean> {
    if (this.state !== 'off') return this.state === 'ready';
    if (o.skip) {
      this.set('skipped', o.skip);
      return false;
    }
    this.set('loading', 'loading the meaning model…');
    const t0 = performance.now();
    try {
      this.embedder ??= o.embedder ?? (await workerEmbedder());
      // Vectors computed at build time, then the ones this browser computed last time.
      if (o.vectorsUrl) await this.loadFile(o.vectorsUrl);
      await this.loadCache();
      const ex = intentExamples();
      await this.ensure(ex.map((e) => e.text));
      this.table = { ids: ex.map((e) => e.id), vecs: ex.map((e) => this.vecs.get(textKey(e.text))!) };
      this.loadMs = performance.now() - t0;
      if (!this.paused) setSemanticVote((text) => this.vote(text));
      this.set('ready', `ready (${(this.loadMs / 1000).toFixed(1)} s to load)`);
      this.scheduleSave();
      return true;
    } catch (err) {
      setSemanticVote(null);
      this.set('failed', `couldn't load (${(err as Error)?.message ?? err}): keyword matching`);
      return false;
    }
  }

  /** Switched off in the help panel: everything as if it weren't loaded. */
  paused = false;

  get ready() {
    return this.state === 'ready' && !this.paused;
  }

  /** The vector for a text, if it has one. */
  vec(text: string): Vec | undefined {
    return this.vecs.get(textKey(text));
  }

  /** Embed whatever of these isn't known yet (in batches). */
  private async ensure(texts: string[]) {
    const keys = [...new Set(texts.map(textKey))].filter((k) => k && !this.vecs.has(k));
    for (let i = 0; i < keys.length; i += MEANING.batch) {
      const part = keys.slice(i, i + MEANING.batch);
      const out = await this.embedder!.embed(part);
      part.forEach((k, j) => this.vecs.set(k, out[j]));
      this.dirty += part.length;
    }
  }

  /**
   * Get the vector for what was heard (first alternative), waiting at most
   * `wait` ms. True when it's there.
   */
  async prepare(heard: string, wait = MEANING.prepareWait): Promise<boolean> {
    if (!this.ready) return false;
    const text = heard.split('|')[0].trim();
    if (!text) return false;
    if (this.vec(text)) return true;
    const t0 = performance.now();
    const job = this.ensure([text]).then(
      () => {
        this.embedMs = performance.now() - t0;
        return true;
      },
      () => false,
    );
    return Promise.race([job, new Promise<boolean>((r) => setTimeout(() => r(false), wait))]);
  }

  /** Embed these lines in the background (someone you're walking up to: their pool). */
  warm(lines: readonly string[]) {
    if (!this.ready) return;
    for (const l of lines) {
      const k = textKey(l);
      if (!k || this.vecs.has(k) || this.queued.has(k)) continue;
      this.queued.add(k);
      this.queue.push(k);
    }
    void this.pump();
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        const part = this.queue.splice(0, MEANING.batch);
        await this.ensure(part);
        part.forEach((k) => this.queued.delete(k));
        // (A breath between batches: an utterance waiting for its vector goes first.)
        await new Promise((r) => setTimeout(r, 30));
      }
    } catch {
      this.queue = [];
      this.queued.clear();
    } finally {
      this.pumping = false;
      this.scheduleSave();
    }
  }

  /** The semantic vote for what was heard (null until its vector is known). */
  vote(text: string): SemanticVote | null {
    if (this.paused) return null;
    const u = this.vec(text);
    return u && this.table ? voteIntents(u, this.table) : null;
  }

  /** The query for what was heard: its vector nudged toward the last turns with this person. */
  private query(heard: string, mem?: object): Vec | undefined {
    const u = this.vec(heard.split('|')[0].trim());
    if (!u) return undefined;
    return mem ? contextQuery(u, this.turns.get(mem) ?? []) : u;
  }

  /** How well each line answers what was heard (talk.ts `fit`), or undefined when it can't tell. */
  fitFor(heard: string, mem?: object): ((line: string) => number | undefined) | undefined {
    const q = this.query(heard, mem);
    if (!q) return undefined;
    const question = isQuestion(heard);
    return (line: string) => {
      const v = this.vec(line);
      if (!v) return undefined;
      return dot(q, v) - (question && /\?\s*$/.test(line) ? 0.04 : 0);
    };
  }

  /**
   * Their lines that answer what was heard by meaning (talk.ts `answers`),
   * best first: only ones above `MEANING.answerMin`, at most `n`.
   */
  answersFor(id: string, heard: string, o: { party?: boolean; mem?: object; recent?: readonly string[]; n?: number } = {}): string[] {
    const q = this.query(heard, o.mem);
    if (!q) return [];
    const pool = talkPool(id, !!o.party);
    this.warm(pool);
    return rankLines(q, pool, (l) => this.vec(l), { recent: o.recent, question: isQuestion(heard) })
      .filter((x) => x.score >= MEANING.answerMin)
      .slice(0, o.n ?? 4)
      .map((x) => x.line);
  }

  /** Remember a turn with this person (what you said, what they said back): the context for the next. */
  remember(mem: object, ...texts: (string | null | undefined)[]) {
    const list = this.turns.get(mem) ?? [];
    for (const t of texts) {
      const v = t ? this.vec(t.split('|')[0].trim()) : undefined;
      if (v) list.push(v);
    }
    this.turns.set(mem, list.slice(-MEANING.turns));
    for (const t of texts) if (t && !this.vec(t)) this.warm([t]);
  }

  // --- storage ----------------------------------------------------------------------------------

  private async loadFile(url: string) {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const f = decodeVectorFile(await res.arrayBuffer());
      if (!f || f.model !== EMBED_MODEL) return;
      f.texts.forEach((t, i) => this.vecs.set(t, f.vecs[i]));
    } catch {
      /* not there: computed here instead */
    }
  }

  private async loadCache() {
    try {
      if (typeof caches === 'undefined') return;
      const c = await caches.open(CACHE_NAME);
      const res = await c.match('vectors');
      if (!res) return;
      const f = decodeVectorFile(await res.arrayBuffer());
      if (!f || f.model !== EMBED_MODEL) return;
      f.texts.forEach((t, i) => this.vecs.has(t) || this.vecs.set(t, f.vecs[i]));
    } catch {
      /* private mode, no Cache API */
    }
  }

  private scheduleSave() {
    if (!this.dirty || this.saveTimer || typeof caches === 'undefined') return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.dirty = 0;
      const texts = [...this.vecs.keys()];
      const file = encodeVectorFile(EMBED_MODEL, texts, texts.map((t) => this.vecs.get(t)!));
      void caches
        .open(CACHE_NAME)
        .then((c) => c.put('vectors', new Response(file as BlobPart, { headers: { 'content-type': 'application/octet-stream' } })))
        .catch(() => {});
    }, 15000);
  }
}

/** The one in the game. */
export const meaning = new Meaning();

// ---------------------------------------------------------------------------
// The one-call interface
// ---------------------------------------------------------------------------

export interface MeaningContext {
  /** Who you're talking to (talk.ts speaker id): their lines are the candidates. */
  speaker?: string;
  /** At the pool party (their show talk counts, the games don't). */
  party?: boolean;
  /** Their memory of you (talk.ts TalkMem): the last turns, and lines said lately. */
  mem?: { recent?: string[] } & object;
  /** Their mood with you (1..10): only lines that suit it (unhappy: only unhappy ones). */
  mood?: number;
  /** Candidate lines to rank instead of their whole pool (e.g. talk.ts's tiers for the intent). */
  lines?: readonly string[];
  /** Is this line recorded in their voice? Only those are candidates (nothing is ever spoken without a take). */
  has?(line: string): boolean;
  /** How many candidates (default 8). */
  n?: number;
}

export interface Candidate {
  line: string;
  /** Cosine to what was heard (with the conversation's context), less the recently-said penalty. */
  score: number;
  tone: Tone;
}

export interface Understanding {
  /** What was heard (the first alternative). */
  text: string;
  /** What it means (intents.ts `classify`: keywords, with the semantic vote when the model is ready). */
  intent: IntentHit | null;
  /** Their recorded lines that best answer it, best first (empty until the model is ready). */
  candidates: Candidate[];
  /** The model took part. */
  semantic: boolean;
}

/**
 * What was said and what they could say back: the intent (keywords plus
 * meaning), and their recorded lines ranked by how well they answer it,
 * filtered by their mood (tones.ts: unhappy only says unhappy lines), lines
 * said lately pushed down. Synchronous: uses the vectors already there
 * (`understandAsync` waits for the utterance's).
 */
export function understand(utterance: string, ctx: MeaningContext = {}, m: Meaning = meaning): Understanding {
  const text = utterance.split('|')[0].trim();
  const intent = classify(utterance);
  const q = m.ready ? m.vec(text) : undefined;
  let candidates: Candidate[] = [];
  if (q && (ctx.lines || ctx.speaker)) {
    const pool = ctx.lines ?? talkPool(ctx.speaker!, !!ctx.party);
    const band = ctx.mood === undefined ? undefined : moodBand(ctx.mood);
    const ok = (l: string) => (!ctx.has || ctx.has(l)) && (band === undefined || toneOk(band, l));
    const fit = m.fitFor(utterance, ctx.mem);
    candidates = pool
      .filter(ok)
      .map((line) => ({ line, score: fit?.(line) }))
      .filter((x): x is { line: string; score: number } => x.score !== undefined)
      .map((x) => ({ ...x, score: x.score - (ctx.mem?.recent?.includes(x.line) ? 0.15 : 0), tone: toneOf(x.line) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, ctx.n ?? 8);
    if (pool.length) m.warm(pool);
  }
  return { text, intent, candidates, semantic: !!q };
}

export async function understandAsync(utterance: string, ctx: MeaningContext = {}, m: Meaning = meaning): Promise<Understanding> {
  await m.prepare(utterance);
  return understand(utterance, ctx, m);
}

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------

/** Where the models come from: the Hugging Face CDN, or `?models=local` (public/models/, for testing offline). */
export function modelSource(): { local: boolean; base: string } {
  let local = false;
  try {
    local = new URLSearchParams(location.search).get('models') === 'local';
  } catch {
    /* no location (tests) */
  }
  return { local, base: typeof document !== 'undefined' ? new URL('models/', document.baseURI).pathname : '' };
}

async function workerEmbedder(): Promise<Embedder> {
  const w = new Worker(new URL('./meaningworker.ts', import.meta.url), { type: 'module' });
  let seq = 0;
  const waiting = new Map<number, { ok: (v: Float32Array[]) => void; no: (e: Error) => void }>();
  w.onmessage = (e: MessageEvent) => {
    const m = e.data as { id: number; vecs?: Float32Array; dims?: number; error?: string };
    const p = waiting.get(m.id);
    if (!p) return;
    waiting.delete(m.id);
    if (m.error || !m.vecs) return p.no(new Error(m.error ?? 'no vectors'));
    const out: Float32Array[] = [];
    for (let i = 0; i < m.vecs.length / m.dims!; i++) out.push(m.vecs.slice(i * m.dims!, (i + 1) * m.dims!));
    p.ok(out);
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.no(new Error(e.message || 'worker error'));
    waiting.clear();
  };
  const call = (msg: object) =>
    new Promise<Float32Array[]>((ok, no) => {
      const id = ++seq;
      waiting.set(id, { ok, no });
      w.postMessage({ ...msg, id });
    });
  const src = modelSource();
  await call({ type: 'load', model: EMBED_MODEL, local: src.local, base: src.base });
  return { embed: (texts) => call({ type: 'embed', texts }) };
}
