/**
 * The voice upgrade: Whisper hearing (hearing.ts) and matching by meaning
 * (meaning.ts), started in the background a few seconds after you're in the
 * game (never during the intro), each falling back on its own to what was
 * there before (Vosk / Web Speech, keyword matching). Its status and an on/off
 * switch are in the help panel only (no HUD).
 *
 * Off by default (a beta: tens of MB of models, untried on headsets): the
 * help panel's switch or the VR menu's item turns it on, and it's remembered.
 *
 * Address flags: `?hear=off` (neither), `?hear=on` (on), `?models=local` (model files from
 * public/models/ instead of the Hugging Face CDN: testing offline).
 */

import { hasWebGPU, hearing, pickWhisper } from './hearing';
import type { Listener } from './listen';
import { meaning } from './meaning';
import { setSemanticVote } from './intents';
import type { TierName } from './quality';

const KEY = 'palazzo-lago.voiceUpgrade';
/** Seconds after you're in before the downloads start (the world's own assets first). */
const DELAY = 6;

export function upgradeWanted(): boolean {
  try {
    const q = new URLSearchParams(location.search).get('hear');
    if (q === 'off') return false;
    if (q === 'on') return true;
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

/** The VR menu's line and switch for it (startVoiceUpgrade hands it back). */
export interface VoiceUpgradeSwitch {
  label(): string;
  toggle(): void;
}

export function startVoiceUpgrade(o: { listener: Listener; tier: TierName; standalone: boolean; started(): boolean; wantVoice(): boolean }): VoiceUpgradeSwitch {
  const btn = document.getElementById('voice-upgrade-toggle');
  const status = document.getElementById('voice-upgrade-status');
  let on = upgradeWanted();
  const render = () => {
    if (btn) btn.textContent = on ? 'Upgrade on' : 'Upgrade off';
    if (!status) return;
    if (!on) {
      status.textContent = 'Off: the built-in recognizer and keyword matching.';
      return;
    }
    const h = hearing.state === 'off' ? 'waiting to load' : hearing.detail;
    const m = meaning.state === 'off' ? 'waiting to load' : meaning.detail;
    status.textContent = `Hearing: ${h}. Understanding: ${m}.`;
  };
  hearing.onState = render;
  meaning.onState = render;
  const apply = () => {
    o.listener.setWhisper(on ? hearing : null);
    o.listener.beforeResolve = on ? (heard) => meaning.prepare(heard) : null;
    meaning.paused = !on;
    if (!on) setSemanticVote(null);
    else if (meaning.state === 'ready') setSemanticVote((t) => meaning.vote(t));
    render();
  };
  const toggle = () => {
    on = !on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
    apply();
    if (on) kick();
  };
  btn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggle();
  });
  apply();
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  let started = false;
  let since = -1;
  const kick = () => {
    if (started || !on) return;
    started = true;
    void (async () => {
      // Understanding first (small, ~23 MB), then hearing (~40–80 MB), one download at a time.
      await meaning.start({
        skip: o.tier === 'mobile' && !o.standalone && mem !== undefined && mem <= 2 ? `${mem} GB of memory: keyword matching kept` : undefined,
        vectorsUrl: new URL('meaning/vectors.bin', document.baseURI).href,
      });
      if (!o.wantVoice()) {
        // Voice off: no point in a speech model; it loads if voice comes on later (the next check).
        started = false;
        return;
      }
      await hearing.start(pickWhisper({ tier: o.tier, webgpu: await hasWebGPU(), deviceMemory: mem, standalone: o.standalone }));
    })();
  };
  const timer = setInterval(() => {
    if (!on || started) return;
    if (!o.started()) return;
    const t = performance.now() / 1000;
    if (since < 0) since = t;
    if (t - since >= DELAY && (meaning.state === 'off' || o.wantVoice())) {
      if (meaning.state !== 'off' && hearing.state !== 'off') return clearInterval(timer);
      kick();
    }
  }, 1000);
  (window as unknown as { casino?: Record<string, unknown> }).casino ??= {};
  Object.assign((window as unknown as { casino: Record<string, unknown> }).casino, { hearing, meaning, listener: o.listener });
  return {
    label: () => {
      if (!on) return 'Voice upgrade (beta): off';
      const h = hearing.state;
      const what = h === 'loading' || h === 'testing' || meaning.state === 'loading' ? 'loading' : h === 'ready' ? 'Whisper' : h === 'slow' || h === 'failed' || h === 'skipped' ? 'built-in hearing' : 'waiting';
      return `Voice upgrade (beta): on · ${what}`;
    },
    toggle,
  };
}
