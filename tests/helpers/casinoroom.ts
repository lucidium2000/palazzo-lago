import * as THREE from 'three';
import { Bankroll } from '../../src/rules/bankroll';
import type { Rng } from '../../src/rules/rng';
import { installDom, room, type Machine, type Room } from './sessionnet';

/**
 * The casino's real tables (roulette, craps, a blackjack table, the poker
 * table, the slot machines and the Porkbelly pig) on every machine of a
 * simulated room (tests/helpers/sessionnet.ts), shared the way main.ts shares
 * them: CasinoNet (the runner, the wheel, the dice, the card tables) and
 * Mirror (each other's chips, slot spins). Built headless: canvases are
 * stand-ins, nothing renders.
 */

export const QUALITY = { name: 'mobile', label: 'Mobile', texSize: 256, pixelRatio: 1, shadows: false, pointLights: 0, crystals: 16, flowers: 0, people: 10, rowMachines: 4, minPixelRatio: 1, xrFramebufferScale: 1, antialias: false, anisotropy: 1, post: 'none', xrFoveation: 1 } as const;

export const ROULETTE_AT = new THREE.Vector3(0, 0, 0);
export const CRAPS_AT = new THREE.Vector3(12, 0, 0);
export const BJ_AT = { x: 24, z: 0 };

/** Dice / numbers the next `rng.int` calls give (then random). */
export class ScriptRng implements Rng {
  queue: number[] = [];
  int(n: number): number {
    if (this.queue.length) return Math.min(n - 1, this.queue.shift()!);
    return Math.floor(Math.random() * n);
  }
  next(): number {
    return Math.random();
  }
}

export interface Casino {
  m: Machine;
  bank: Bankroll;
  rng: ScriptRng;
  roulette: import('../../src/client/roulette/table').RouletteTable;
  craps: import('../../src/client/craps/table').CrapsTable;
  bj: import('../../src/client/blackjackplay').BlackjackPlay;
  poker: import('../../src/client/pokerplay').PokerPlay;
  machines: import('../../src/client/slots/machine').SlotMachineView[];
  piggy: import('../../src/client/slots/piggy').PiggyMachineView;
  net: import('../../src/client/net/casinonet').CasinoNet;
  mirror: import('../../src/client/net/mirror').Mirror;
  /** Regular throws seen here (craps.spots().players index). */
  npcThrows: number[];
  toasts: string[];
}

export interface CasinoRoom {
  room: Room;
  cs: Casino[];
  /** A new player walks in at `spot` (with their own tables). */
  join(spot: { x: number; z: number }): Promise<Casino>;
  /** Player `c` leaves the room. */
  leave(c: Casino): void;
  /** Run until `ok()` or `max` frames; returns the frames taken (throws on timeout). */
  until(ok: () => boolean, max?: number, what?: string): number;
}

const sound = { play() {}, loop: () => ({ stop() {}, set() {}, setVolume() {}, setRate() {} }) } as never;
const interaction = { register() {}, gamepads: () => [], pokers: () => [] } as never;

async function attach(m: Machine, bank: Bankroll): Promise<Casino> {
  const { RouletteTable } = await import('../../src/client/roulette/table');
  const { CrapsTable } = await import('../../src/client/craps/table');
  const { buildBlackjack } = await import('../../src/client/pit');
  const { BlackjackPlay } = await import('../../src/client/blackjackplay');
  const { buildPokerRoom } = await import('../../src/client/pokerroom');
  const { PokerPlay } = await import('../../src/client/pokerplay');
  const { SlotMachineView } = await import('../../src/client/slots/machine');
  const { PiggyMachineView } = await import('../../src/client/slots/piggy');
  const { DIAMOND_SEVENS, LAGO_FORTUNA, ROYAL_CONSERVATORY } = await import('../../src/rules/machines');
  const { CasinoNet } = await import('../../src/client/net/casinonet');
  const { Mirror } = await import('../../src/client/net/mirror');
  const toasts = m.log.toasts;
  const rng = new ScriptRng();
  const hud = { toast: (t: string) => toasts.push(t), say() {}, setPending() {}, station: null };
  const ctx = { scene: new THREE.Scene(), interaction, sound, bankroll: bank, hud, rng, quality: QUALITY } as never;
  const roulette = new RouletteTable(ctx, ROULETTE_AT.clone());
  const craps = new CrapsTable(ctx, CRAPS_AT.clone());
  const bt = buildBlackjack(QUALITY as never, { x: BJ_AT.x, z: BJ_AT.z, yaw: 0, felt: '#123f6a', min: 25, max: 5000 });
  const toast = (t: string) => toasts.push(t);
  const bj = new BlackjackPlay({ sound, bankroll: bank, toast, rng }, bt, null, [{ seat: 0, person: null }, { seat: 5, person: null }], 25, 5000, 0);
  const pr = buildPokerRoom(QUALITY as never);
  const poker = new PokerPlay({ sound, bankroll: bank, rng, toast }, pr, null, pr.seats.map(() => ({ person: null, female: false })));
  const machines = [DIAMOND_SEVENS, LAGO_FORTUNA, ROYAL_CONSERVATORY].map((mm, i) => new SlotMachineView(ctx, mm, new THREE.Vector3(-10, 0, i * 2), 0, THEME));
  const piggy = new PiggyMachineView(ctx, new THREE.Vector3(-14, 0, 0), 0);
  const npcThrows: number[] = [];
  const net = new CasinoNet({ session: m.session, roulette, craps, blackjacks: [bj], poker, feet: () => m.player.feet(), toast, npcThrow: (k) => npcThrows.push(k) });
  const mirror = new Mirror({ session: m.session, roulette, craps, machines, piggy, hud: hud as never, shadows: false });
  roulette.others = () => mirror.rouletteOthers();
  m.tick.push((dt) => {
    const feet = m.player.feet();
    roulette.update(dt);
    craps.update(dt);
    bj.update(dt, feet);
    poker.update(dt, feet);
    for (const x of machines) x.update(dt);
    piggy.update(dt);
    net.update(dt);
    mirror.update(dt);
  });
  return { m, bank, rng, roulette, craps, bj, poker, machines, piggy, net, mirror, npcThrows, toasts };
}

/** The slot cabinets' look (any will do headless). */
const THEME = { body: 0x7a0c14, accent: 0xff3a3a, screenBg: ['#2a0608', '#0c0203'] as [string, string], reelBg: ['#fffaf0', '#c9bfa8'] as [string, string] };

/** A canvas stand-in that's enough for the textures the tables paint (pixels, gradients, text). */
function installCanvas() {
  const g = globalThis as unknown as { document?: { createElement?: unknown; __casino?: boolean } };
  if (g.document?.__casino) return;
  const gradient = { addColorStop() {} };
  const make = () => {
    const el = { width: 1, height: 1, style: {}, addEventListener() {}, getContext: () => ctx2d } as Record<string, unknown>;
    const image = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
    const ctx2d: Record<string, unknown> = new Proxy(
      {
        canvas: el,
        measureText: (t: string) => ({ width: String(t).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
        createImageData: (w: number, h: number) => image(w, h),
        getImageData: (_x: number, _y: number, w: number, h: number) => image(w, h),
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        createConicGradient: () => gradient,
        createPattern: () => ({}),
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        isPointInPath: () => false,
      } as Record<string, unknown>,
      { get: (t, k) => (k in t ? t[k as string] : () => {}), set: (t, k, v) => ((t[k as string] = v), true) },
    );
    return el;
  };
  (globalThis as unknown as { document: unknown }).document = { __casino: true, createElement: make, createElementNS: make, body: { appendChild() {} }, addEventListener() {} };
  const w = globalThis as unknown as Record<string, unknown>;
  w.addEventListener ??= () => {};
  w.removeEventListener ??= () => {};
  w.performance ??= { now: () => Date.now() };
  w.requestAnimationFrame ??= () => 0;
}

export async function casinoRoom(spots: { x: number; z: number }[], shape: 'mesh' | 'star' = 'mesh'): Promise<CasinoRoom> {
  installCanvas();
  installDom();
  const banks: Bankroll[] = [];
  const r = await room(spots, shape, { deps: (i) => ({ bankroll: (banks[i] = new Bankroll({ balance: 5000 })) }) });
  const cs: Casino[] = [];
  for (const m of r.ms) cs.push(await attach(m, banks[Number(m.id.slice(1))]));
  const until = (ok: () => boolean, max = 60 * 90, what = 'condition') => {
    for (let n = 0; n < max; n++) {
      if (ok()) return n;
      r.step(1);
    }
    if (ok()) return max;
    throw new Error(`timed out waiting for ${what}`);
  };
  return {
    room: r,
    cs,
    until,
    async join(spot) {
      const m = await r.join(spot);
      const c = await attach(m, banks[Number(m.id.slice(1))]);
      cs.push(c);
      return c;
    },
    leave(c) {
      r.leave(c.m.id);
      cs.splice(cs.indexOf(c), 1);
    },
  };
}
