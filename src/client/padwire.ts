import type * as THREE from 'three';
import { BTN, dispatchKey, GamepadInput, IDLE_CONTEXT, padShared, savePadSettings, SENSITIVITY_STEPS, type PadContext, type PadLike } from './gamepad';
import type { GoalsView } from './goals';
import type { Hud } from './hud';
import type { Interaction } from './interaction';
import { GazeDot, PadGoalsCard } from './padvr';
import { focusables, PadUI, usable, type PadItem, type PadScope } from './padui';
import type { Player } from './player';

/**
 * Game controllers, wired into the game (main.ts calls setupGamepad once):
 * what the buttons do comes from gamepad.ts; this supplies the game's side
 * (its panels for padui.ts, the table's buttons, the crosshair, VR's gaze and
 * goals card, the toast and the rumble).
 */

export interface PadWireDeps {
  player: Player;
  interaction: Interaction;
  hud: Hud;
  camera: THREE.Camera;
  scene: THREE.Object3D;
  renderer: THREE.WebGLRenderer;
  /** Past the start screen. */
  started(): boolean;
  /** Is a game you could sit at within reach (E would sit)? */
  nearSeat(): boolean;
  fight(): boolean;
  holding(): boolean;
  canSlap(): boolean;
  bowling(): boolean;
  /** At craps, hands free: LT tosses a chip into the middle (to call a bet). */
  toss?(): boolean;
  /** Reply suggestions up (VR answers them with A / B / X); dialogue.ts replyCount. */
  replies(): number;
  /** You're picking a reply on screen (they stay up while you do). */
  replyEngaged(on: boolean): void;
  goals(): GoalsView | null;
  goalsOpen(): boolean;
  toggleGoals(open?: boolean): void;
  closeChat(): void;
  toast(text: string): void;
}

/** The table buttons RT presses (the game's main move: roll, spin, deal, hit, check / call, sit), in the order they're looked for. */
export const PRIMARY_IDS = ['roll', 'spin', 'bjdeal', 'bjhit', 'pkcheck', 'pkcall', 'pkrebuy', 'bjsit', 'pksit', 'psit'];

export function setupGamepad(w: PadWireDeps) {
  const { player, interaction, hud } = w;
  const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
  const enter = $('#enter')!;
  const help = $('#help')!;

  const controls = () => $('#controls.on');
  const primaryControl = (): HTMLButtonElement | null => {
    const c = controls();
    if (!c) return null;
    for (const id of PRIMARY_IDS) {
      const b = c.querySelector<HTMLButtonElement>(`button[data-id="${id}"]`);
      if (b && !b.disabled) return b;
    }
    return null;
  };
  const chipButtons = () => [...(controls()?.querySelectorAll<HTMLButtonElement>('button.ctl.chip') ?? [])];

  const escape = () => dispatchKey('Escape', true, window);
  const scopes = {
    entry: {
      name: 'entry',
      modal: true,
      items: () => focusables(enter.querySelector('.card')),
      first: (items: PadItem[]) => Math.max(0, items.findIndex((i) => (i as HTMLElement).id === 'enter-btn')),
      bumper: (dir: -1 | 1) => $(dir < 0 ? '#av-prev' : '#av-next')?.click(),
      scroll: (dy: number) => enter.querySelector('.card')?.scrollBy(0, dy),
    },
    help: {
      name: 'help',
      modal: true,
      toggle: BTN.START,
      items: () => focusables(help.querySelector('.card')),
      // The settings at the bottom: start on the first of them (the card scrolls to it as you move).
      close: () => help.classList.remove('open'),
      scroll: (dy: number) => {
        help.scrollBy(0, dy);
        help.querySelector('.card')?.scrollBy(0, dy);
      },
    },
    goals: { name: 'goals', modal: true, toggle: BTN.Y, items: () => focusables($('#goals-card')), close: () => w.toggleGoals(false), scroll: (dy: number) => $('#goals-card')?.scrollBy(0, dy) },
    map: { name: 'map', modal: true, toggle: BTN.BACK, items: () => focusables($('#nav')), close: () => hud.toggleMap(false) },
    photos: { name: 'photos', modal: true, items: () => focusables($('#photos'), 'a'), close: () => $('#photos')?.classList.remove('open') },
    bar: { name: 'bar', modal: true, items: () => focusables($('.bar-menu.on')), close: escape, scroll: (dy: number) => $('.bar-menu.on')?.scrollBy(0, dy) },
    brief: { name: 'brief', modal: true, items: () => focusables($('#ln-brief.open')), close: escape },
    lastnight: { name: 'lastnight', modal: true, items: () => focusables($('#lastnight.open')), close: () => $('#lastnight')?.classList.remove('open') },
    chat: { name: 'chat', modal: true, items: () => focusables($('#chat'), 'button'), close: () => w.closeChat() },
  } satisfies Record<string, PadScope>;
  const replies: PadScope = {
    name: 'replies',
    modal: false,
    items: () => focusables($('#replies.on:not(.voice)'), 'button.reply'),
    engaged: (on) => w.replyEngaged(on),
  };
  const table: PadScope = {
    name: 'table',
    modal: false,
    items: () => focusables(controls(), '.ctl'),
    first: (items) => {
      const p = primaryControl();
      const i = p ? items.indexOf(p) : -1;
      return i >= 0 ? i : 0;
    },
  };
  const isOpen = (sel: string) => {
    const el = $(sel);
    return !!el && usable(el);
  };

  const modal = (): PadScope | null => {
    if (!w.started() && !enter.classList.contains('gone')) return scopes.entry;
    if (player.inXR) return null;
    if (isOpen('#ln-brief.open')) return scopes.brief;
    if (isOpen('#lastnight.open')) return scopes.lastnight;
    if ($('.bar-menu.on')) return scopes.bar;
    const chat = $('#chat');
    if (chat && !chat.hidden) return scopes.chat;
    if ($('#photos.open')) return scopes.photos;
    if (help.classList.contains('open')) return scopes.help;
    if (w.goalsOpen()) return scopes.goals;
    if ($('#nav.open')) return scopes.map;
    return null;
  };
  const soft = (): PadScope | null => {
    if (player.inXR) return null;
    if ($('#replies.on:not(.voice)')) return replies;
    if (controls()) return table;
    return null;
  };

  /** A headset's own controller or hand (tracked, held in a hand): never the pad. */
  const spatial = (src: XRInputSource) => !!src.hand || ((src.handedness === 'left' || src.handedness === 'right') && src.targetRayMode === 'tracked-pointer');
  const padExtra: (PadLike | null)[] = [];

  const gazeDot = new GazeDot(w.camera);
  const goalsCard = new PadGoalsCard(w.scene, () => w.goals());
  let toasted = false;

  const input = new GamepadInput({
    getGamepads: () => {
      const list = typeof navigator !== 'undefined' && navigator.getGamepads ? (navigator.getGamepads() as unknown as (PadLike | null)[]) : [];
      // In VR a headset may hand a Bluetooth pad over as an XR input source that isn't a hand or a tracked
      // controller (no handedness / no pointer): read it like any pad.
      if (!player.inXR) return list;
      padExtra.length = 0;
      for (const gp of list) padExtra.push(gp);
      const s = w.renderer.xr.getSession?.();
      if (s) for (const src of s.inputSources) if (src.gamepad && !spatial(src)) padExtra.push(src.gamepad as unknown as PadLike);
      return padExtra;
    },
    xrGamepads: (into) => {
      // (Only a headset has them: nothing to look at on a screen.) Its own spatial controllers only.
      if (!player.inXR) return;
      for (const g of interaction.gamepads()) into.add(g.gamepad);
      const s = w.renderer.xr.getSession?.();
      if (s) for (const src of s.inputSources) if (src.gamepad && spatial(src)) into.add(src.gamepad);
    },
    inXR: () => player.inXR,
    started: w.started,
    context: (): PadContext => {
      if (!w.started()) return IDLE_CONTEXT;
      const chips = chipButtons();
      return {
        aimTarget: interaction.aimTarget(),
        nearSeat: !player.seated && w.nearSeat(),
        seated: !!player.seated,
        atGame: !player.jumpAllowed(),
        bowling: w.bowling(),
        fight: w.fight(),
        holding: w.holding(),
        canSlap: w.canSlap(),
        chips: chips.length > 1,
        primary: !!primaryControl(),
        toss: !!w.toss?.(),
      };
    },
    key: (code, down) => dispatchKey(code, down, window),
    move: (x, y, run) => {
      player.padStick.set(x, y);
      player.padRun = run;
    },
    look: (dyaw, dpitch) => player.lookBy(dyaw, dpitch),
    use: () => interaction.useAim(),
    chip: (dir) => {
      const chips = chipButtons();
      if (!chips.length) return;
      const at = chips.findIndex((b) => b.classList.contains('active'));
      const next = chips[Math.max(0, Math.min(chips.length - 1, (at < 0 ? 0 : at) + dir))];
      if (next && !next.disabled) next.click();
    },
    primary: () => primaryControl()?.click(),
    help: () => help.classList.toggle('open'),
    arcade: () => document.body.classList.contains('arc-on'),
    claimed: () => performance.now() / 1000 < padShared.claimedUntil,
    ui: (e, gp, dt) => ui.update(e, gp, dt),
    uiSoft: (e, gp, dt) => ui.soft(e, gp, dt),
    vrMove: (mx, my, tx, sprint) => {
      const l = player.padLoco;
      l.moveX = mx;
      l.moveY = my;
      l.turnX = tx;
      l.sprint = sprint;
    },
    crouch: (on) => (player.padLoco.crouch = on),
    gaze: (on) => {
      const hit = interaction.updateGaze(on);
      gazeDot.set(on, !!hit);
      return !!hit;
    },
    replies: () => w.replies(),
    vr: (a) => {
      switch (a) {
        case 'reply1':
        case 'reply2':
        case 'reply3':
          dispatchKey(`Digit${a.slice(-1)}`, true, window);
          dispatchKey(`Digit${a.slice(-1)}`, false, window);
          break;
        case 'gaze':
          interaction.gazeSelect();
          break;
        case 'jump':
          player.jump();
          break;
        case 'goals':
          goalsCard.toggle(w.camera);
          break;
        case 'menu':
          hud.toggleWrist();
          break;
        case 'back':
          if (goalsCard.open) goalsCard.toggle(w.camera, false);
          else if (hud.wristMenuOpen) hud.toggleWrist(false);
          break;
        case 'sprint':
          break;
      }
    },
    onConnect: (gp, on) => {
      if (on && !toasted) {
        toasted = true;
        w.toast(player.inXR ? 'Controller connected · left stick walks, A presses what the dot is on, Start for the menu' : 'Controller connected · Start for the controls (Help)');
      } else if (!on) {
        player.padStick.set(0, 0);
        Object.assign(player.padLoco, { moveX: 0, moveY: 0, turnX: 0, sprint: false, crouch: false });
      }
      void gp;
    },
    onActive: (on) => {
      document.body.classList.toggle('pad', on);
      interaction.aimCenter = on && !player.inXR;
      if (!on) ui.clear();
    },
  });
  const ui = new PadUI(input, {
    modal,
    soft,
    isText: (el) => (el as HTMLElement).tagName === 'INPUT' && ['text', 'search', ''].includes((el as HTMLInputElement).type),
    text: {
      get: (el) => (el as HTMLInputElement).value,
      set: (el, v) => {
        const i = el as HTMLInputElement;
        i.value = v.slice(0, i.maxLength > 0 ? i.maxLength : 64);
        i.dispatchEvent(new Event('input', { bubbles: true }));
      },
      enter: (el) => {
        const i = el as HTMLInputElement;
        if (i.form) i.form.requestSubmit();
        i.blur();
      },
      focus: (el, on) => (on ? (el as HTMLElement).focus() : (el as HTMLElement).blur()),
    },
    slide: (el, dir) => {
      const r = el as HTMLInputElement;
      if (r.type !== 'range') return false;
      const step = Number(r.step) || 1;
      const span = Number(r.max) - Number(r.min);
      r.value = String(Number(r.value) + dir * Math.max(step, Math.round(span / 20 / step) * step));
      r.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
  });
  padShared.input = input;

  // The mouse, keys or a touch: the pad steps back (the hints go back to keys, the cursor aims again).
  const other = (e: Event) => {
    if (e.isTrusted) input.otherInput();
  };
  // (Only a real move: browsers send a still mousemove when the page changes under the cursor.)
  addEventListener(
    'mousemove',
    (e) => {
      if (e.movementX || e.movementY) other(e);
    },
    { passive: true },
  );
  addEventListener('pointerdown', other, { passive: true });
  addEventListener('keydown', other, { passive: true });
  addEventListener('blur', () => input.releaseAll());
  if (typeof addEventListener === 'function') {
    // Hot-plug: Chrome only lists a pad after a button press on it; the poll catches it either way.
    addEventListener('gamepadconnected', () => input.update(0));
    addEventListener('gamepaddisconnected', () => input.update(0));
  }
  // Wins rumble the pad (a short double kick on a big one).
  hud.onToast = (kind) => {
    if (kind === 'win') input.rumble(0.6, 220);
  };

  // Settings, in the Help panel: invert Y and the look speed (saved on this device).
  mountPadSettings(help, input);

  /** What the game sees right now (VR menu "Controller check"): every gamepad and XR input source, and which one it reads. */
  const diagnose = (): string => {
    const short = (id?: string) => (id ?? '?').replace(/\(.*?\)/g, '').trim().slice(0, 28) || '?';
    const parts: string[] = [];
    let pads: (PadLike | null)[] = [];
    try {
      pads = typeof navigator !== 'undefined' && navigator.getGamepads ? (navigator.getGamepads() as unknown as (PadLike | null)[]) : [];
    } catch {
      pads = [];
    }
    const listed = pads.filter((g): g is PadLike => !!g);
    parts.push(listed.length ? `Gamepads: ${listed.map((g) => `${short(g.id)} [${g.mapping || 'no map'} ${g.buttons.length}b]`).join(', ')}` : 'Gamepads: none listed');
    const s = w.renderer.xr.getSession?.();
    if (s) {
      const srcs = Array.from(s.inputSources);
      parts.push(`XR inputs: ${srcs.map((x) => `${x.hand ? 'hand' : x.handedness}/${x.targetRayMode}${x.gamepad ? ` ${x.gamepad.mapping || 'no map'} ${x.gamepad.buttons.length}b` : ''}`).join(', ') || 'none'}`);
    }
    parts.push(input.connected ? `Reading: ${short(input.connected)}` : 'Reading: no controller');
    if (s && Array.from(s.inputSources).some((x) => x.hand) && !input.connected) parts.push('Tip: lower your hands out of view, or turn off hand tracking, while using the pad');
    return parts.join(' · ');
  };

  /**
   * The live check (after "Controller check"): for LIVE_SECS, once a second, how often the pad's readings
   * actually change while you push the stick (a headset that only updates them now and then shows as a low
   * "fresh" count), the stick's values and the buttons held. Where each pad comes from: the page (Gamepad API)
   * or the VR session (an XR input).
   */
  const LIVE_SECS = 20;
  let liveLeft = 0;
  let liveT = 0;
  let liveFrames = 0;
  const liveFresh = new Map<string, number>();
  const liveLast = new Map<string, string>();
  const liveVals = new Map<string, string>();
  const BTN_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L3', 'R3', '↑', '↓', '←', '→'];
  const liveFrame = (dt: number) => {
    liveLeft -= dt;
    liveT += dt;
    liveFrames++;
    const seen: [string, PadLike][] = [];
    try {
      const nav = typeof navigator !== 'undefined' && navigator.getGamepads ? (navigator.getGamepads() as unknown as (PadLike | null)[]) : [];
      for (const g of nav) if (g && g.buttons.length >= 10) seen.push([`page:${g.index ?? 0}`, g]);
    } catch {
      /* none */
    }
    const s = w.renderer.xr.getSession?.();
    if (s) {
      let i = 0;
      for (const src of s.inputSources) if (src.gamepad && !spatial(src)) seen.push([`vr:${i++}`, src.gamepad as unknown as PadLike]);
    }
    for (const [k, g] of seen) {
      const sig = `${g.timestamp ?? 0}|${g.axes.map((a) => a.toFixed(2)).join(',')}`;
      if (liveLast.get(k) !== sig) liveFresh.set(k, (liveFresh.get(k) ?? 0) + 1);
      liveLast.set(k, sig);
      const held = g.buttons.map((b, i) => (b?.pressed ? BTN_NAMES[i] ?? `b${i}` : '')).filter(Boolean).join(' ');
      liveVals.set(k, `${k.startsWith('vr') ? 'VR input' : 'page'} ${(g.id ?? '?').replace(/\(.*?\)/g, '').trim().slice(0, 18)} · stick ${(g.axes[0] ?? 0).toFixed(2)},${(g.axes[1] ?? 0).toFixed(2)}${held ? ` · ${held}` : ''}`);
    }
    if (liveT >= 1 || liveLeft <= 0) {
      const lines = [...liveVals.entries()].map(([k, v]) => `${v} · fresh ${liveFresh.get(k) ?? 0}/${liveFrames} frames`);
      hud.vrInfo(lines.length ? `Live (push the left stick): ${lines.join(' | ')}` : 'Live: no controller seen at all');
      liveT = 0;
      liveFrames = 0;
      liveFresh.clear();
      liveVals.clear();
    }
  };

  return {
    input,
    ui,
    diagnose: () => {
      liveLeft = LIVE_SECS;
      liveT = 0;
      liveFrames = 0;
      liveFresh.clear();
      liveLast.clear();
      liveVals.clear();
      return diagnose();
    },
    /** Once a frame, before the player moves. */
    update(dt: number) {
      input.update(dt);
      if (liveLeft > 0) liveFrame(dt);
      goalsCard.update(dt);
      if (!player.inXR && goalsCard.open) goalsCard.toggle(w.camera, false);
      if (!input.active || !player.inXR) gazeDot.set(false, false);
    },
    /** The haptics the game already has (wins, hits, celebrations): rumble the pad too. */
    rumble: (side: 'left' | 'right', strength: number, ms: number) => input.rumble(strength, ms, side),
    /** Is the pad what you're using (screens: crosshair hints in pad glyphs, aiming from the centre)? */
    get active() {
      return input.active && !player.inXR;
    },
  };
}

function mountPadSettings(help: HTMLElement, input: GamepadInput) {
  const card = help.querySelector('.card');
  if (!card) return;
  const row = document.createElement('div');
  row.className = 'hint-row';
  row.innerHTML = 'Game controller: <button id="pad-invert" type="button"></button><button id="pad-sens" type="button"></button>';
  const anchor = card.querySelector('#stage-monitor')?.closest('.hint-row');
  if (anchor) card.insertBefore(row, anchor);
  else card.appendChild(row);
  const inv = row.querySelector<HTMLButtonElement>('#pad-invert')!;
  const sens = row.querySelector<HTMLButtonElement>('#pad-sens')!;
  const show = () => {
    inv.textContent = input.settings.invertY ? 'Invert look on' : 'Invert look off';
    sens.textContent = `Look speed ${input.settings.sensitivity}×`;
  };
  show();
  inv.addEventListener('click', (e) => {
    e.stopPropagation();
    input.settings.invertY = !input.settings.invertY;
    savePadSettings(input.settings);
    show();
  });
  sens.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = SENSITIVITY_STEPS.indexOf(input.settings.sensitivity);
    input.settings.sensitivity = SENSITIVITY_STEPS[(i + 1) % SENSITIVITY_STEPS.length];
    savePadSettings(input.settings);
    show();
  });
}
