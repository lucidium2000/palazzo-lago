import * as THREE from 'three';
import { infoText } from './hudcorner';
import { nextDrunkFx } from './buzz';
import type { Comfort } from './player';
import { money } from './game';
import type { Control, Hud, NavItem } from './hud';
import { CHIP_COLORS, CHIP_DENOMS, chipLabel, type ChipDenom } from './textures';
import { greedyBreakdown } from '../rules/chiprack';
import type { Interaction } from './interaction';
import { CanvasPanel, GOLD, GOLD_LIGHT, INK, roundRect, SERIF, type PanelButton } from './panel';
import { AVATARS } from './net/avatars';
import { cssColor, MAX_PLAYERS, signedMoney } from './net/party';
import type { Session } from './net/session';

/**
 * Everything the screen menus offer, in VR: a tabbed panel on the left
 * wrist (point with the right controller and pull the trigger).
 *  - Go:   jump to any game, the bar or the terrace (the map).
 *  - Room: host a room (up to eight) or join one with a code keypad; in a
 *          room, tonight's scoreboard with where each friend is and a Go
 *          button to jump to them, voice chat on/mute, quick chat phrases,
 *          change your character, leave the room.
 *  - Menu: music, sound, comfort, graphics quality, help, reset chips, exit VR.
 *  - Chips: your wallet. What you have, broken into chips; touch one to pick
 *          it, then point at a betting spot and press to put that chip down
 *          (an open hand on the felt bets nothing). The quicker way is the
 *          tray over your open left palm (chiptray.ts). At a table, its controls (spin / roll, undo, take down,
 *          rebet, double, odds) are here too, so nothing floats over the felt.
 */

type Tab = 'chips' | 'go' | 'room' | 'menu' | 'keypad';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PHRASES = ["Let's go!", 'Come to roulette', 'Craps time', 'Drinks at the bar?', 'Nice!', 'One more spin'];
/** In a room the scoreboard takes space: fewer quick phrases. */
const ROOM_PHRASES = ["Let's go!", 'Come to roulette', 'Drinks at the bar?', 'Nice!'];
const BOARD_Y = 286;
const ROW_H = 54;
/** A full room (more than four on the board): slimmer one-line rows, no quick phrases, so it all fits on the wrist. */
const ROW_H_SLIM = 40;
const rowH = (n: number) => (n > 4 ? ROW_H_SLIM : ROW_H);

export interface VrMenuDeps {
  hud: Hud;
  interaction: Interaction;
  scene: THREE.Scene;
  camera: THREE.Camera;
  nav(): NavItem[];
  navigate(item: NavItem): void;
  session(): Session | null;
  host(): Promise<void>;
  join(code: string): Promise<void>;
  leaveRoom(): void;
  avatar(): number;
  setAvatar(i: number): void;
  toggleMusic(): void;
  toggleSound(): void;
  musicOn(): boolean;
  soundOn(): boolean;
  comfort(): Comfort;
  voiceReplies(): boolean;
  giveCamera(): void;
  toggleVoiceReplies(): void;
  /** AI conversations (beta, brain/): its line and its switch (the URL is set in the 2D settings). */
  aiTalk?: { label(): string; toggle(): void };
  /** The voice upgrade (beta, upgrade.ts): Whisper hearing and matching by meaning, off by default. */
  voiceUpgrade?: { label(): string; toggle(): void };
  /** Shows what the game sees of game controllers right now (a Bluetooth pad in VR: padwire.ts diagnose). */
  padCheck?(): void;
  /** Walking in place (headwalk.ts): a live readout for a while (bob size, steps per second, why it isn't walking). */
  walkCheck?(): void;
  setComfort(c: Partial<Comfort>): void;
  captionsOn(): boolean;
  toggleCaptions(): void;
  /** Hear yourself through the pool stage's PA when you're on its mic. */
  stageMonitor(): boolean;
  toggleStageMonitor(): void;
  resetChips(): void;
  exitVR(): void;
  /** The Last Night (lastnight/): skip its intro while it runs, and end it out front. */
  lastNight?: { introRunning: boolean; skipIntro(): void; canFinale(): boolean; finale(): void };
  /** The suggested goal, when it may be skipped (your room, or relaxed after being stuck): its menu line; null: none. */
  mission?: { skipLabel(): string | null; skip(): void };
  helpText(): string[];
  /** The chip you bet with (touch a table to put one down). */
  betChip(): ChipDenom;
  setBetChip(d: ChipDenom): void;
  /** Your balance (what the wallet holds). */
  balance(): number;
  /** The controls for the game you're at (or null away from a table), and what it says. */
  tableControls(): Control[] | null;
  tableStatus(): string;
  /** First-time hints (hints.ts): the Show hints setting and Reset hints. */
  hints?: { enabled: boolean; reset(): void };
  /** Graphics quality (quality.ts): the button's label (what's running, and the picker's choice) and the next choice. */
  quality?: { label(): string; next(): void };
}

export class VrMenu {
  private tab: Tab = 'chips';
  private code = '';
  private busy = '';
  private help: CanvasPanel;
  private helpOpen = false;

  constructor(
    private w: CanvasPanel,
    private d: VrMenuDeps,
  ) {
    d.hud.wristBuilder = () => this.build();
    this.help = new CanvasPanel(1.1, 1400, 1100, { transparent: false });
    this.help.mesh.visible = false;
    this.help.onSurface = () => this.toggleHelp(false);
    this.help.register(d.interaction);
    d.scene.add(this.help.mesh);
  }

  redraw() {
    this.build();
  }

  /** Refresh the room tab (distances and scores move) when it's the one showing. */
  redrawRoom() {
    if (this.tab === 'room' && this.w.mesh.visible) this.build();
  }

  private go(tab: Tab) {
    this.tab = tab;
    this.build();
  }

  private build() {
    const w = this.w;
    w.buttons.length = 0;
    const d = this.d;
    const s = d.session();
    w.background = (ctx) => {
      roundRect(ctx, 4, 4, w.pxW - 8, w.pxH - 8, 36);
      ctx.fillStyle = 'rgba(14,10,8,0.94)';
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = GOLD_LIGHT;
      ctx.textAlign = 'center';
      ctx.font = `italic 600 36px ${SERIF}`;
      ctx.fillText('No Tomorrow', w.pxW / 2, 50);
      ctx.font = `600 46px ${SERIF}`;
      ctx.fillText(money(d.hud.balanceShown()), w.pxW / 2, 104);
      if (this.tab === 'room' || this.tab === 'keypad') {
        ctx.font = `600 30px ${SERIF}`;
        ctx.fillStyle = '#f6e7c3';
        if (this.tab === 'keypad') {
          ctx.fillText('Enter the room code', w.pxW / 2, 238);
          ctx.font = `bold 58px ${SERIF}`;
          ctx.fillStyle = '#fff3d0';
          ctx.fillText(`LAGO-${(this.code + '____').slice(0, 4)}`, w.pxW / 2, 300);
        } else if (s) {
          const f = s.friends;
          ctx.fillText(`Room LAGO-${s.code} · ${f.length + 1}/${MAX_PLAYERS}`, w.pxW / 2, 232);
          ctx.font = `italic 24px ${SERIF}`;
          const voice = s.voice.enabled ? (s.voice.muted ? 'voice muted' : s.voice.connectedCount ? `voice live (${s.voice.connectedCount})` : 'voice on, connecting…') : 'voice off';
          ctx.fillText(`${f.length ? 'Tonight' : 'Waiting for friends'} · ${voice}`, w.pxW / 2, 264);
          if (f.length) this.paintBoard(ctx, s);
        } else {
          ctx.fillText(`Play with friends (up to ${MAX_PLAYERS})`, w.pxW / 2, 236);
          ctx.font = `italic 24px ${SERIF}`;
          ctx.fillText('Host to get a code for your friends, or join theirs', w.pxW / 2, 272);
        }
        if (this.busy) {
          ctx.font = `italic 26px ${SERIF}`;
          ctx.fillStyle = '#ffd98a';
          ctx.fillText(this.busy, w.pxW / 2, w.pxH - 30);
        }
      }
    };
    // Tabs.
    const tabs: [Tab, string][] = [
      ['chips', 'Chips'],
      ['go', 'Go'],
      ['room', 'Room'],
      ['menu', 'Menu'],
    ];
    const tw = (w.pxW - 80 - 30) / 4;
    tabs.forEach(([t, label], i) =>
      w.add({ id: `tab-${t}`, x: 40 + i * (tw + 10), y: 130, w: tw, h: 66, label, active: () => this.tab === t || (t === 'room' && this.tab === 'keypad'), onPress: () => this.go(t) }),
    );
    const col = (i: number, n = 2) => 40 + (i % n) * ((w.pxW - 80 - 12 * (n - 1)) / n + 12);
    const cw = (n = 2) => (w.pxW - 80 - 12 * (n - 1)) / n;

    if (this.tab === 'chips') this.buildChips(col, cw);
    else if (this.tab === 'go') {
      d.nav()
        .filter((n) => !n.disabled)
        .forEach((item, i) => {
          w.add({ id: `go-${item.id}`, x: col(i), y: 218 + Math.floor(i / 2) * 84, w: cw(), h: 72, label: item.label, active: () => d.hud.station === item.id, onPress: () => d.navigate(item) });
        });
    } else if (this.tab === 'menu') {
      const ln = d.lastNight;
      const ms = d.mission;
      const items: [string, () => string, () => void][] = [
        ...(ms?.skipLabel() ? ([['skipmission', () => ms.skipLabel() ?? 'Mission skipped', () => ms.skip()]] as [string, () => string, () => void][]) : []),
        ...(ln
          ? ([
              ...(ln.introRunning ? ([['skipintro', () => 'Skip the intro', () => ln.skipIntro()]] as [string, () => string, () => void][]) : []),
              ...(ln.canFinale() ? ([['implode', () => 'Watch it come down', () => ln.finale()]] as [string, () => string, () => void][]) : []),
            ] as [string, () => string, () => void][])
          : []),
        ['music', () => (d.musicOn() ? 'Music on' : 'Music off'), () => d.toggleMusic()],
        ['sound', () => (d.soundOn() ? 'Sound on' : 'Sound off'), () => d.toggleSound()],
        ['captions', () => (d.captionsOn() ? 'Captions on' : 'Captions off'), () => d.toggleCaptions()],
        // The VR info strip's text (hudcorner.ts): normal, or 1.3× for easier reading.
        ['infosize', () => `Info text: ${infoText.large ? 'large' : 'normal'}`, () => (infoText.large = !infoText.large)],
        ['turn', () => (d.comfort().smoothTurn ? 'Turning: smooth' : 'Turning: snap'), () => d.setComfort({ smoothTurn: !d.comfort().smoothTurn })],
        ['tspeed', () => (d.comfort().smoothTurn ? `Turn speed: ${['slow', 'medium', 'fast'][speedIx(d.comfort().turnSpeed)]}` : `Snap: ${Math.round((d.comfort().snapAngle * 180) / Math.PI)}°`), () => {
          const c = d.comfort();
          if (c.smoothTurn) d.setComfort({ turnSpeed: [1.4, 2.2, 3.2][(speedIx(c.turnSpeed) + 1) % 3] });
          else d.setComfort({ snapAngle: Math.abs(c.snapAngle - Math.PI / 6) < 0.01 ? Math.PI / 4 : Math.abs(c.snapAngle - Math.PI / 4) < 0.01 ? Math.PI / 8 : Math.PI / 6 });
        }],
        // Hand tracking with no controller: the left thumb walks (thumbwalk.ts); bobbing on the spot can too (headwalk.ts, off by default).
        ['walkinplace', () => (d.comfort().walkInPlace ? 'Walk in place (bob): on' : 'Walk in place (bob): off'), () => d.setComfort({ walkInPlace: !d.comfort().walkInPlace })],
        ['vignette', () => (d.comfort().vignette ? 'Comfort vignette: on' : 'Comfort vignette: off'), () => d.setComfort({ vignette: !d.comfort().vignette })],
        ['lasers', () => (d.comfort().lasers ? 'Laser pointers: on' : 'Hands only (no lasers)'), () => d.setComfort({ lasers: !d.comfort().lasers })],
        // At betting / card tables: point and pinch (or pull the trigger) to bet and play (tablepointer.ts).
        ['tablepointer', () => `Table pointer: ${d.comfort().tablePointer === 'off' ? 'off' : 'auto'}`, () => d.setComfort({ tablePointer: d.comfort().tablePointer === 'off' ? 'auto' : 'off' })],
        // Drunk visual effects (haze, blur): full, mild or off; the luck, the slower legs and the breather stay.
        ['drunkfx', () => `Drunk effects: ${d.comfort().drunkFx}`, () => d.setComfort({ drunkFx: nextDrunkFx(d.comfort().drunkFx) })],
        ['moodmarks', () => (d.comfort().moodMarks ? 'Show mood changes: on' : 'Show mood changes: off'), () => d.setComfort({ moodMarks: !d.comfort().moodMarks })],
        // The evacuation alarm's strobes (finale/alarm.ts): a headset gets gentle at most anyway.
        ['flashes', () => `Alarm flashes: ${d.comfort().flashes === 'full' ? 'gentle (VR)' : d.comfort().flashes}`, () => d.setComfort({ flashes: d.comfort().flashes === 'off' ? 'gentle' : 'off' })],
        ...(d.hints
          ? ([
              ['hints', () => (d.hints!.enabled ? 'Show hints: on' : 'Show hints: off'), () => (d.hints!.enabled = !d.hints!.enabled)],
              ['hintsreset', () => 'Reset hints', () => d.hints!.reset()],
            ] as [string, () => string, () => void][])
          : []),
        ...(d.quality ? ([['quality', () => d.quality!.label(), () => d.quality!.next()]] as [string, () => string, () => void][]) : []),
        ['camera', () => 'Get a camera', () => d.giveCamera()],
        ['stagemon', () => (d.stageMonitor() ? 'Stage mic monitor: on' : 'Stage mic monitor: off'), () => d.toggleStageMonitor()],
        ['voicereply', () => (d.voiceReplies() ? 'Answer by voice: on' : 'Answer by voice: off'), () => d.toggleVoiceReplies()],
        ...(d.voiceUpgrade ? ([['voiceupgrade', () => d.voiceUpgrade!.label(), () => d.voiceUpgrade!.toggle()]] as [string, () => string, () => void][]) : []),
        ...(d.aiTalk ? ([['aitalk', () => d.aiTalk!.label(), () => d.aiTalk!.toggle()]] as [string, () => string, () => void][]) : []),
        ...(d.padCheck ? ([['padcheck', () => 'Controller check', () => d.padCheck!()]] as [string, () => string, () => void][]) : []),
        ...(d.walkCheck ? ([['walkcheck', () => 'Hand walk check', () => d.walkCheck!()]] as [string, () => string, () => void][]) : []),
        ['help', () => 'Help', () => this.toggleHelp()],
        ['reset', () => 'Reset chips', () => d.resetChips()],
        ['exit', () => 'Exit VR', () => d.exitVR()],
      ];
      // Rows closer together when there are many (it all fits on the wrist).
      const rows = Math.ceil(items.length / 2);
      const step = rows > 8 ? Math.min(84, Math.floor((w.pxH - 230 - 16) / rows)) : 84;
      items.forEach(([id, label, fn], i) =>
        w.add({ id, x: col(i), y: 218 + Math.floor(i / 2) * step, w: cw(), h: step - 12, label, onPress: () => {
          fn();
          this.build();
        } }),
      );
    } else if (this.tab === 'room') {
      let y = 300;
      if (!s) {
        w.add({ id: 'host', x: col(0), y, w: cw(), h: 78, label: 'Host a room', enabled: () => !this.busy, onPress: () => void this.run('Opening a room…', () => d.host()) });
        w.add({ id: 'join', x: col(1), y, w: cw(), h: 78, label: 'Join a friend', enabled: () => !this.busy, onPress: () => {
          this.code = '';
          this.go('keypad');
        } });
        y += 96;
      } else {
        // Tonight's scoreboard (painted in the background) with a Go button on each friend's row.
        const board = s.friends.length ? s.scoreboard() : [];
        const rh = rowH(board.length);
        board.forEach((r, i) => {
          if (r.me) return;
          w.add({ id: `goto-${i}`, x: w.pxW - 40 - 96, y: BOARD_Y + i * rh + 4, w: 96, h: rh - 8, label: 'Go', onPress: () => {
            const err = s.goToFriend(r.id);
            if (err) d.hud.toast(err, 'warn');
          } });
        });
        y = board.length ? BOARD_Y + board.length * rh + 10 : 300;
        const v = s.voice;
        w.add({ id: 'voice', x: col(0), y, w: cw(), h: 78, label: v.enabled ? 'Voice off' : 'Voice on', active: () => v.enabled, onPress: () => {
          if (v.enabled) v.disable();
          else void this.run('Asking for the microphone…', async () => {
            const err = await s.enableVoice();
            if (err) d.hud.toast(err, 'warn');
          });
          this.build();
        } });
        w.add({ id: 'mute', x: col(1), y, w: cw(), h: 78, label: v.muted ? 'Unmute' : 'Mute', enabled: () => v.enabled, active: () => v.muted, onPress: () => {
          v.setMuted(!v.muted);
          this.build();
        } });
        y += 88;
        // A full room's board takes the space the quick phrases had (chat is still on T / the keyboard).
        const phrases = board.length > 4 ? [] : board.length ? ROOM_PHRASES : PHRASES;
        const ph = board.length > 2 ? 54 : 62;
        phrases.forEach((p, i) => w.add({ id: `say-${i}`, x: col(i), y: y + Math.floor(i / 2) * (ph + 10), w: cw(), h: ph, label: p, onPress: () => s.say(p) }));
        y += Math.ceil(phrases.length / 2) * (ph + 10) + 4;
      }
      // Character picker.
      w.add({ id: 'av-prev', x: 40, y, w: 90, h: 72, label: '‹', onPress: () => {
        d.setAvatar((d.avatar() + AVATARS.length - 1) % AVATARS.length);
        this.build();
      } });
      w.add({ id: 'av-name', x: 140, y, w: w.pxW - 280, h: 72, label: () => AVATARS[d.avatar()].label, enabled: () => false, onPress: () => {} });
      w.add({ id: 'av-next', x: w.pxW - 130, y, w: 90, h: 72, label: '›', onPress: () => {
        d.setAvatar((d.avatar() + 1) % AVATARS.length);
        this.build();
      } });
      y += 86;
      if (s) w.add({ id: 'leave', x: 40, y, w: w.pxW - 80, h: 66, label: 'Leave room', onPress: () => {
        d.leaveRoom();
        this.build();
      } });
    } else if (this.tab === 'keypad') {
      const kw = (w.pxW - 80 - 7 * 8) / 8;
      [...ALPHABET].forEach((ch, i) =>
        w.add({ id: `k-${ch}`, x: 40 + (i % 8) * (kw + 8), y: 330 + Math.floor(i / 8) * 76, w: kw, h: 66, label: ch, enabled: () => this.code.length < 4, onPress: () => {
          this.code += ch;
          this.build();
        } }),
      );
      const y = 330 + 4 * 76 + 6;
      w.add({ id: 'k-del', x: col(0, 3), y, w: cw(3), h: 72, label: '⌫', onPress: () => {
        this.code = this.code.slice(0, -1);
        this.build();
      } });
      w.add({ id: 'k-cancel', x: col(1, 3), y, w: cw(3), h: 72, label: 'Cancel', onPress: () => this.go('room') });
      w.add({ id: 'k-join', x: col(2, 3), y, w: cw(3), h: 72, label: 'Join', enabled: () => this.code.length === 4 && !this.busy, onPress: () => void this.run('Joining…', async () => {
        await d.join(this.code);
        this.tab = 'room';
      }) });
    }
    w.redraw();
  }

  /** The wallet: your chips (touch one to bet with it) and the controls of the table you're at. */
  private buildChips(col: (i: number, n?: number) => number, cw: (n?: number) => number) {
    const w = this.w;
    const d = this.d;
    const counts = greedyBreakdown(Math.floor(d.balance()), CHIP_DENOMS).counts;
    const R = 52;
    const per = 4;
    CHIP_DENOMS.forEach((den, i) => {
      const row = Math.floor(i / per);
      const inRow = Math.min(per, CHIP_DENOMS.length - row * per);
      const gap = (w.pxW - 80 - inRow * 2 * R) / Math.max(1, inRow - 1);
      const x = 40 + (i % per) * (2 * R + gap) + (inRow < per ? (w.pxW - 80 - inRow * 2 * R - (inRow - 1) * gap) / 2 : 0);
      w.add({
        id: `chip-${den}`,
        x,
        y: 214 + row * 150,
        w: 2 * R,
        h: 2 * R + 34,
        label: chipLabel(den),
        active: () => d.betChip() === den,
        paint: (ctx, b, st) => paintChip(ctx, b, den, counts[i], st.active, st.hover),
        onPress: () => {
          d.setBetChip(den);
          this.build();
        },
      });
    });
    const controls = (d.tableControls() ?? []).filter((c) => c.kind !== 'chip' && c.kind !== 'slider');
    const top = 214 + 2 * 150 + 6;
    w.background = ((bg) => (ctx: CanvasRenderingContext2D) => {
      bg?.(ctx);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f6e7c3';
      ctx.font = `italic 26px ${SERIF}`;
      const lines = controls.length ? [d.tableStatus()] : ['Pick a chip, then point and press a spot.'];
      lines.forEach((l, i) => ctx.fillText(fit(ctx, l, w.pxW - 70), w.pxW / 2, top + 26 + i * 32));
    })(w.background);
    let y = top + 76;
    const add = (c: Control, x: number, width: number) =>
      w.add({ id: `tc-${c.id}`, x, y, w: width, h: 66, label: c.label, sub: c.sub, enabled: () => !c.disabled, active: () => !!c.active, onPress: () => {
        c.onPress();
        this.build();
      } });
    // The main action (spin, roll, deal…) across the panel, then the rest two by two.
    for (const c of controls.filter((c) => c.kind === 'primary')) {
      add(c, 40, w.pxW - 80);
      y += 76;
    }
    controls
      .filter((c) => c.kind !== 'primary')
      .forEach((c, i, all) => {
        add(c, col(i), i === all.length - 1 && i % 2 === 0 ? w.pxW - 80 : cw());
        if (i % 2 === 1) y += 76;
      });
  }

  /** The wallet page while it's open (bets and the table move on). */
  redrawChips() {
    if (this.tab === 'chips' && this.w.mesh.visible) this.build();
  }

  /** Tonight's scoreboard rows: colour, name, where they are and how far, chips won or lost. */
  private paintBoard(ctx: CanvasRenderingContext2D, s: Session) {
    const w = this.w;
    const dirs = new Map(s.friendDirections().map((f) => [f.id, f]));
    const board = s.scoreboard();
    const rh = rowH(board.length);
    const slim = rh === ROW_H_SLIM;
    board.forEach((r, i) => {
      const y = BOARD_Y + i * rh;
      roundRect(ctx, 40, y, w.pxW - 80, rh - 4, slim ? 10 : 14);
      ctx.fillStyle = r.me ? 'rgba(212,169,78,0.16)' : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.fillStyle = cssColor(r.color);
      ctx.beginPath();
      ctx.arc(64, y + rh / 2 - 2, slim ? 8 : 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff1d0';
      const f = dirs.get(r.id);
      if (slim) {
        // One line: the name, then how far (where they are is on the watch and the screen board).
        ctx.font = `${r.me ? 'italic ' : ''}600 22px ${SERIF}`;
        const name = fit(ctx, r.me ? `${r.name} (you)` : r.name, 150);
        ctx.fillText(name, 80, y + 26);
        if (f) {
          const nw = ctx.measureText(name).width;
          ctx.font = `18px ${SERIF}`;
          ctx.fillStyle = f.talking ? '#ffffff' : '#b9a77e';
          ctx.fillText(fit(ctx, `${Math.round(f.distance)} m${f.talking ? ' · talking' : ''}`, 120), 80 + nw + 10, y + 26);
        }
      } else {
        ctx.font = `${r.me ? 'italic ' : ''}600 26px ${SERIF}`;
        ctx.fillText(fit(ctx, r.me ? `${r.name} (you)` : r.name, 190), 84, y + 24);
        ctx.font = `20px ${SERIF}`;
        ctx.fillStyle = '#b9a77e';
        if (f) ctx.fillText(`${f.area} · ${Math.round(f.distance)} m${f.talking ? ' · talking' : ''}`, 84, y + 45);
      }
      ctx.textAlign = 'right';
      ctx.font = `600 ${slim ? 22 : 26}px ${SERIF}`;
      ctx.fillStyle = r.net > 0 ? '#9fe08a' : r.net < 0 ? '#ff9a8a' : '#f6e7c3';
      ctx.fillText(signedMoney(r.net), w.pxW - 40 - (r.me ? 16 : 108), y + (slim ? 27 : 34));
    });
    ctx.textAlign = 'center';
  }

  private async run(label: string, fn: () => Promise<void>) {
    this.busy = label;
    this.build();
    try {
      await fn();
    } catch (e) {
      this.d.hud.toast((e as Error).message, 'warn');
    }
    this.busy = '';
    this.build();
  }

  private toggleHelp(open = !this.helpOpen) {
    this.helpOpen = open;
    const p = this.help;
    if (open) {
      const ctx = p.ctx;
      ctx.fillStyle = '#120c08';
      ctx.fillRect(0, 0, p.pxW, p.pxH);
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, p.pxW - 16, p.pxH - 16);
      ctx.fillStyle = GOLD_LIGHT;
      ctx.textAlign = 'center';
      ctx.font = `italic 600 64px ${SERIF}`;
      ctx.fillText('How to play', p.pxW / 2, 90);
      ctx.textAlign = 'left';
      ctx.font = `30px ${SERIF}`;
      ctx.fillStyle = '#efe3c6';
      let y = 160;
      for (const para of this.d.helpText()) {
        for (const line of wrap(ctx, para, p.pxW - 120)) {
          ctx.fillText(line, 60, y);
          y += 38;
        }
        y += 14;
        if (y > p.pxH - 80) break;
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b9a77e';
      ctx.font = `italic 28px ${SERIF}`;
      ctx.fillText('Point here and pull the trigger to close', p.pxW / 2, p.pxH - 36);
      p.texture.needsUpdate = true;
      // In front of you, at eye level.
      const cam = this.d.camera;
      const head = cam.getWorldPosition(new THREE.Vector3());
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
      fwd.y = 0;
      fwd.normalize();
      p.mesh.position.copy(head).addScaledVector(fwd, 1.2);
      p.mesh.position.y = head.y - 0.1;
      p.mesh.lookAt(head.x, p.mesh.position.y, head.z);
    }
    p.mesh.visible = open;
  }

  /** Hide the floating help when VR ends. */
  close() {
    this.toggleHelp(false);
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const t = line ? line + ' ' + word : word;
    if (ctx.measureText(t).width > width && line) {
      lines.push(line);
      line = word;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function fit(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > width) t = t.slice(0, -1);
  return t + '…';
}

/** A casino chip button: the denomination's colours, its value, and how many of it your money makes. */
function paintChip(ctx: CanvasRenderingContext2D, b: PanelButton, den: ChipDenom, count: number, active: boolean, hover: boolean) {
  const [base, accent] = CHIP_COLORS[den];
  const r = b.w / 2;
  const cx = b.x + r,
    cy = b.y + r;
  if (active) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 7, 0, Math.PI * 2);
    ctx.fillStyle = GOLD_LIGHT;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = base;
  ctx.fill();
  // Edge spots.
  ctx.fillStyle = accent;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r * 0.82, cy + Math.sin(a) * r * 0.82, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2);
  ctx.fillStyle = hover ? '#fffaf0' : '#f4ead4';
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.font = `bold ${den >= 1000 ? 24 : 28}px ${SERIF}`;
  ctx.fillText(chipLabel(den), cx, cy + 9);
  ctx.fillStyle = count ? '#f6e7c3' : '#8a7a5c';
  ctx.font = `600 24px ${SERIF}`;
  ctx.fillText(`×${count}`, cx, b.y + b.h - 4);
}

function speedIx(v: number) {
  return v < 1.8 ? 0 : v < 2.7 ? 1 : 2;
}
