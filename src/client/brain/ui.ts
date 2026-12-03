/**
 * The "AI conversations (beta)" row in the help & settings panel: a toggle,
 * the endpoint URL (your own brain Worker: worker/README.md) and an optional
 * room token, with a small "AI on" mark when it's really on. Off and empty
 * by default. (In VR, the wrist menu's settings tab has the toggle:
 * vrmenu.ts; the URL is typed here, in the 2D page.)
 */

import type { BrainClient } from './client';
import { endpointOk } from './settings';

/** The VR menu's line for it. */
export function brainMenuLabel(b: BrainClient): string {
  if (!b.settings.enabled) return 'AI conversations: off';
  return b.active ? 'AI conversations: on' : 'AI conversations: no URL set';
}

export function mountBrainSettings(b: BrainClient, help: HTMLElement | null, changed: () => void = () => {}): HTMLElement | null {
  const card = help?.querySelector('.card');
  if (!card) return null;
  const row = document.createElement('div');
  row.className = 'hint-row ai-talk';
  row.innerHTML = `AI conversations (beta): people answer with help from an AI you set up (<a href="https://github.com/lucidium2000/palazzo-lago/blob/main/worker/README.md" target="_blank" rel="noopener">how</a>). Off by default; free without it.
    <button type="button" class="ai-toggle">AI off</button><span class="ai-on fine" hidden>AI on</span>
    <label class="fine" style="display:block;margin-top:4px">Endpoint URL <input class="ai-url" type="url" inputmode="url" placeholder="https://…workers.dev" spellcheck="false" autocomplete="off" style="width:100%"></label>
    <label class="fine" style="display:block">Room token (optional) <input class="ai-token" type="text" spellcheck="false" autocomplete="off" style="width:100%"></label>
    <span class="ai-why fine"></span>`;
  const toggle = row.querySelector<HTMLButtonElement>('.ai-toggle')!;
  const on = row.querySelector<HTMLElement>('.ai-on')!;
  const url = row.querySelector<HTMLInputElement>('.ai-url')!;
  const token = row.querySelector<HTMLInputElement>('.ai-token')!;
  const why = row.querySelector<HTMLElement>('.ai-why')!;
  url.value = b.settings.url;
  token.value = b.settings.token;
  const show = () => {
    toggle.textContent = b.settings.enabled ? 'AI on' : 'AI off';
    on.hidden = !b.active;
    why.textContent = b.settings.enabled && !b.active ? (b.settings.url ? ' That URL won’t do (https only).' : ' Add your endpoint URL to turn it on.') : '';
  };
  show();
  // (The panel closes on a click anywhere in it: not on these.)
  for (const ev of ['click', 'pointerdown', 'keydown', 'keyup'] as const) row.addEventListener(ev, (e) => e.stopPropagation());
  toggle.addEventListener('click', () => {
    b.set({ enabled: !b.settings.enabled });
    show();
    changed();
  });
  const commit = () => {
    const u = url.value.trim();
    b.set({ url: u === '' || endpointOk(u) ? u : b.settings.url, token: token.value.trim() });
    if (u && !endpointOk(u)) url.value = b.settings.url;
    show();
    changed();
  };
  url.addEventListener('change', commit);
  token.addEventListener('change', commit);
  const fine = card.querySelector('p.fine');
  card.insertBefore(row, fine ?? null);
  return row;
}
