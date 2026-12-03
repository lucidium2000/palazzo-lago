/**
 * The brain Worker's request handling, without the model call (index.ts
 * passes the real one, tests pass fakes): CORS for the game's own origins
 * only, an optional room token, a size limit, a per-IP rate limit, a daily
 * cap, strict validation of the request and of the model's answer. Errors
 * say as little as possible (never a key, never the upstream's message).
 */

import { LIMITS, validateReply, validateRequest, type BrainRequest, type BrainResponse } from '../../src/client/brain/wire';
import { SYSTEM_PROMPT, userMessage } from './prompt';

export interface Env {
  /** `wrangler secret put ANTHROPIC_API_KEY`: never in the repo, never sent to the game. */
  ANTHROPIC_API_KEY?: string;
  /** Comma-separated origins allowed to call (default: the GitHub Pages site and localhost dev servers). */
  ALLOWED_ORIGINS?: string;
  /** Optional shared word the game sends as `x-room-token` (`wrangler secret put ROOM_TOKEN`). */
  ROOM_TOKEN?: string;
  /** Requests per day for the whole Worker (default 3000). */
  DAILY_CAP?: string;
  /** Requests per minute per IP (default 20). */
  PER_IP_PER_MIN?: string;
  /** Model id (default claude-haiku-5-5). */
  MODEL?: string;
  /** Optional Cloudflare rate limiting binding (wrangler.toml [[ratelimits]]). */
  RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Optional KV namespace: makes the daily cap count across all of Cloudflare's machines (else per machine). */
  BRAIN_KV?: { get(k: string): Promise<string | null>; put(k: string, v: string, o?: { expirationTtl?: number }): Promise<void> };
}

export interface ModelResult {
  /** The parsed JSON the model answered with (or anything: it's validated). */
  json: unknown;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export type CallModel = (o: { system: string; user: string; model: string; apiKey: string }) => Promise<ModelResult>;

export const DEFAULT_ORIGINS = ['https://lucidium2000.github.io', 'http://localhost:5173', 'https://localhost:5173', 'http://localhost:4173', 'http://127.0.0.1:5173'];
export const DEFAULT_MODEL = 'claude-haiku-5-5';

/** Per-isolate state (Workers keep an isolate warm between requests; good enough without a Durable Object). */
const memory = { ip: new Map<string, number[]>(), day: '', count: 0 };
export function resetMemory() {
  memory.ip.clear();
  memory.day = '';
  memory.count = 0;
}

const origins = (env: Env) => (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS);

function cors(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-room-token',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function ipAllowed(env: Env, ip: string, nowMs: number): Promise<boolean> {
  if (env.RATE_LIMITER) {
    try {
      return (await env.RATE_LIMITER.limit({ key: ip })).success;
    } catch {
      /* fall through to the in-memory limit */
    }
  }
  const per = Math.max(1, Number(env.PER_IP_PER_MIN) || 20);
  const list = (memory.ip.get(ip) ?? []).filter((t) => nowMs - t < 60_000);
  if (list.length >= per) {
    memory.ip.set(ip, list);
    return false;
  }
  list.push(nowMs);
  memory.ip.set(ip, list);
  if (memory.ip.size > 5000) memory.ip.clear();
  return true;
}

async function underDailyCap(env: Env, nowMs: number): Promise<boolean> {
  const cap = Math.max(0, Number(env.DAILY_CAP) || 3000);
  const day = new Date(nowMs).toISOString().slice(0, 10);
  if (env.BRAIN_KV) {
    try {
      const k = `count:${day}`;
      const n = Number((await env.BRAIN_KV.get(k)) ?? 0);
      if (n >= cap) return false;
      await env.BRAIN_KV.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
      return true;
    } catch {
      /* fall through */
    }
  }
  if (memory.day !== day) {
    memory.day = day;
    memory.count = 0;
  }
  if (memory.count >= cap) return false;
  memory.count++;
  return true;
}

/** Read the body, refusing anything over the limit (whatever Content-Length claims). */
async function readBody(req: Request, max: number): Promise<string | null> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function handle(req: Request, env: Env, callModel: CallModel, nowMs: number = Date.now()): Promise<Response> {
  const origin = req.headers.get('origin') ?? '';
  const allowed = origins(env).includes(origin);
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname === '/') return new Response('No Tomorrow brain: ok\n', { status: 200, headers: { 'content-type': 'text/plain' } });
  if (!allowed) return json(403, { error: 'origin' });
  const h = cors(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST' || (url.pathname !== '/' && url.pathname !== '/reply')) return json(405, { error: 'method' }, h);
  if (env.ROOM_TOKEN && !sameText(req.headers.get('x-room-token') ?? '', env.ROOM_TOKEN)) return json(401, { error: 'token' }, h);
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json(415, { error: 'type' }, h);
  const text = await readBody(req, LIMITS.body);
  if (text === null) return json(413, { error: 'size' }, h);
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  if (!(await ipAllowed(env, ip, nowMs))) return json(429, { error: 'slow down' }, { ...h, 'retry-after': '10' });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json(400, { error: 'json' }, h);
  }
  const r: BrainRequest | null = validateRequest(parsed);
  if (!r) return json(400, { error: 'request' }, h);
  if (!(await underDailyCap(env, nowMs))) return json(429, { error: 'daily cap' }, h);
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: 'not configured' }, h);
  const t0 = Date.now();
  let res: ModelResult;
  try {
    res = await callModel({ system: SYSTEM_PROMPT, user: userMessage(r), model: env.MODEL || DEFAULT_MODEL, apiKey: env.ANTHROPIC_API_KEY });
  } catch {
    return json(502, { error: 'upstream' }, h);
  }
  const reply = validateReply(res.json, r);
  if (!reply) return json(502, { error: 'answer' }, h);
  const body: BrainResponse = { ...reply, usage: res.usage, ms: Date.now() - t0 };
  return json(200, body, h);
}
