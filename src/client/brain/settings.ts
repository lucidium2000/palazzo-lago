/**
 * "AI conversations (beta)": off by default, and only ever on with an
 * endpoint you set (your own brain Worker's URL, worker/README.md). Kept in
 * localStorage (a setting, not game progress). The optional room token is a
 * shared word your Worker checks, not an API key: the Anthropic key lives only
 * in the Worker as a secret.
 */

export interface BrainSettings {
  enabled: boolean;
  /** https://…workers.dev (or `mock`: the built-in deterministic stand-in, for trying it without a Worker). */
  url: string;
  token: string;
}

export const BRAIN_SETTINGS_KEY = 'palazzo-lago.aiTalk';

export const defaultBrainSettings = (): BrainSettings => ({ enabled: false, url: '', token: '' });

/** An endpoint the game will call: https anywhere, http only on this machine, or `mock`. */
export function endpointOk(url: string): boolean {
  if (url === 'mock') return true;
  try {
    const u = new URL(url);
    if (u.username || u.password) return false;
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

export function loadBrainSettings(store: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): BrainSettings {
  const d = defaultBrainSettings();
  try {
    const raw = store?.getItem(BRAIN_SETTINGS_KEY);
    if (!raw) return d;
    const o = JSON.parse(raw) as Partial<BrainSettings>;
    const url = typeof o.url === 'string' ? o.url.trim().slice(0, 300) : '';
    const token = typeof o.token === 'string' ? o.token.trim().slice(0, 100) : '';
    return { enabled: o.enabled === true, url, token };
  } catch {
    return d;
  }
}

export function saveBrainSettings(s: BrainSettings, store: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null) {
  try {
    store?.setItem(BRAIN_SETTINGS_KEY, JSON.stringify({ enabled: s.enabled, url: s.url, token: s.token }));
  } catch {
    /* private mode */
  }
}
