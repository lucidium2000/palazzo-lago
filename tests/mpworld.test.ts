import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { room, type Room } from './helpers/sessionnet';
import { tickWorld, worldMachine, type WorldMachine } from './helpers/worldnet';
import { beats, next, UNCLAIMED } from '../src/client/net/claim';

/**
 * The shared world with friends (up to eight): real Sessions on a simulated
 * network (mesh, and the WebRTC host's star), each machine with the real
 * loose objects, lounge glasses and wardrobe on it. Everyone must see the
 * same thing: who holds what, where it flew and landed, how full a glass is,
 * what someone's wearing, and a friend who walks in late catches up.
 */

beforeAll(() => installFakeDom());

/** By the bar (Bar Lago's counter is at x ≈ −15, z 6.2-12.4). */
const SPOTS = [
  { x: -13.6, z: 7.0 },
  { x: -13.4, z: 8.2 },
  { x: -13.8, z: 9.4 },
];

async function world(shape: 'mesh' | 'star', n = 3): Promise<{ r: Room; ws: WorldMachine[]; run(frames: number): void }> {
  const r = await room(SPOTS.slice(0, n), shape);
  const ws: WorldMachine[] = [];
  for (const m of r.ms) ws.push(await worldMachine(m));
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      r.step(1);
      tickWorld(ws);
    }
  };
  run(30);
  return { r, ws, run };
}

const near = (a: THREE.Vector3, b: THREE.Vector3, tol: number) => a.distanceTo(b) < tol;

describe('who owns what (net/claim.ts)', () => {
  it('a later move wins, a follow-up is kept, and a race goes the same way whichever order it arrives in', () => {
    const a = next(UNCLAIMED, 'p0', true);
    const b = next(UNCLAIMED, 'p1', true);
    // Two takes at once: the lower id, both ways round.
    expect(beats(a, b)).toBe(true);
    expect(beats(b, a)).toBe(false);
    // A catch made knowing about the throw beats the thrower's landing (same player's follow-up keeps its generation).
    const thrown = next(a, 'p0', false);
    const caught = next(thrown, 'p2', true);
    expect(beats(caught, thrown)).toBe(true);
    expect(beats({ ...thrown }, caught)).toBe(false);
    expect(beats({ ...thrown }, thrown)).toBe(true);
    // A hand closing on it beats a knock at the same moment.
    expect(beats(next(a, 'p9', true), next(a, 'p1', false))).toBe(true);
  });
});

for (const shape of ['mesh', 'star'] as const) {
  describe(`loose things in a shared world (${shape})`, () => {
    it('a bottle picked up leaves the bar everywhere and shows in the hand; thrown, it lands in the same place for all', async () => {
      const { ws, run } = await world(shape);
      const [a, b, c] = ws;
      a.loose.pickUpDesk(a.item('bottle1'));
      run(30);
      for (const w of [b, c]) {
        const it = w.item('bottle1');
        expect(it.holder).toBe('remote');
        expect(it.heldBy).toBe('p0');
        // Drawn in A's hand there (the stand-in at their wrist).
        expect(w.looseSync['shown'].get('p0')?.mesh.visible).toBe(true);
      }
      // Throw it: everyone sees the same arc and where it ends up.
      a.loose.throwDesk();
      const flying: THREE.Vector3[][] = [[], [], []];
      for (let i = 0; i < 600; i++) {
        run(1);
        // (From when each machine has it in the air: before that it's in A's hand there.)
        ws.forEach((w, k) => w.item('bottle1').holder === null && flying[k].push(w.item('bottle1').body.pos.clone()));
      }
      const ends = ws.map((w) => w.item('bottle1'));
      for (const it of ends) {
        expect(it.holder).toBe(null);
        expect(it.gone).toBe(false);
        expect(it.body.awake).toBe(false);
      }
      expect(near(ends[1].body.pos, ends[0].body.pos, 0.02)).toBe(true);
      expect(near(ends[2].body.pos, ends[0].body.pos, 0.02)).toBe(true);
      // It went somewhere (not dropped where it was), and B's flight followed A's path (a few frames behind).
      expect(ends[0].body.pos.distanceTo(new THREE.Vector3(-13.6, 0, 7.0))).toBeGreaterThan(1);
      const peak = (path: THREE.Vector3[]) => Math.max(...path.map((p) => p.y));
      expect(Math.abs(peak(flying[1]) - peak(flying[0]))).toBeLessThan(0.05);
      // All the way along (bounces and the roll too), B and C are never far off A's path: the thrower's
      // machine keeps nudging their copies back onto it, so nothing jumps when it comes to rest.
      for (const k of [1, 2])
        for (const p of flying[k]) expect(Math.min(...flying[0].map((q) => q.distanceTo(p)))).toBeLessThan(0.25);
      // Everyone agrees who moved it last.
      expect(ends.map((it) => it.claim.g)).toEqual([ends[0].claim.g, ends[0].claim.g, ends[0].claim.g]);
    });

    it('two players grabbing the same thing at once: the same winner everywhere, the other hand comes away empty', async () => {
      const { ws, run } = await world(shape);
      const [a, b, c] = ws;
      // B and A close on the same bottle in the same frame (neither has heard of the other's yet).
      b.loose.pickUpDesk(b.item('bottle2'));
      a.loose.pickUpDesk(a.item('bottle2'));
      expect(a.item('bottle2').holder).toBe('desk');
      expect(b.item('bottle2').holder).toBe('desk');
      run(40);
      expect(a.item('bottle2').holder).toBe('desk');
      expect(a.loose.holding).toBe(true);
      expect(b.loose.holding).toBe(false);
      expect(b.item('bottle2').holder).toBe('remote');
      expect(b.item('bottle2').heldBy).toBe('p0');
      expect(c.item('bottle2').heldBy).toBe('p0');
      expect(b.toasts.some((t) => /P0 got the gin first/.test(t))).toBe(true);
      // B's hand shows nothing to the others.
      expect(c.m.session.friendList().find((f) => f.id === 'p1')?.state.lo ?? null).toBe(null);
    });

    it('a throw is caught out of the air, then taken off the catcher\'s hand by a third player (VR)', async () => {
      const { ws, run } = await world(shape);
      const [a, b, c] = ws;
      b.loose.pickUpDesk(b.item('bottle0'));
      run(20);
      b.loose.throwDesk();
      run(8);
      // C closes a hand on it while it's in the air (on C's machine).
      const flyingOnC = c.item('bottle0');
      expect(flyingOnC.body.awake).toBe(true);
      expect(c.grab(c.loose.grabbableOf(flyingOnC))).not.toBe(null);
      run(60);
      for (const w of [a, b]) {
        expect(w.item('bottle0').holder).toBe('remote');
        expect(w.item('bottle0').heldBy).toBe('p2');
      }
      // The catch stands: B's landing (it never landed) doesn't take it back.
      expect(c.item('bottle0').holder).toBe('vr');
      // A reaches into C's hand (it's drawn there on A's machine) and takes it.
      const onA = a.item('bottle0');
      expect(a.grab(a.loose.grabbableOf(onA))).not.toBe(null);
      run(40);
      expect(c.item('bottle0').holder).toBe('remote');
      expect(c.item('bottle0').heldBy).toBe('p0');
      expect(b.item('bottle0').heldBy).toBe('p0');
      expect(c.toasts.some((t) => /P0 got the champagne first/.test(t))).toBe(true);
    });
  });
}

describe('glasses in a shared world', () => {
  it('a glass picked up off a lounge table leaves it everywhere; set down after a sip, it stands there as full as it is', async () => {
    const { ws, run } = await world('mesh');
    const [a, b, c] = ws;
    expect(b.drink('lt0a')?.group.parent).toBe(b.scene);
    a.clickDrink('lt0a');
    run(20);
    expect(a.lounge.holdingDrink).toBe(true);
    for (const w of [b, c]) {
      expect(w.drink('lt0a')?.group.parent).toBe(null);
      // In A's hand there, at A's level.
      expect(w.drinkSync['shown'].get('p0')?.drink.group.visible).toBe(true);
    }
    // A sip, then down on the table.
    a.lounge.sipHeld();
    const level = a.drink('lt0a')!.level;
    expect(level).toBeCloseTo(0.4, 2);
    (a.lounge as unknown as { putDownDesktop(): void }).putDownDesktop();
    run(80);
    for (const w of [b, c]) {
      const d = w.drink('lt0a')!;
      expect(d.group.parent).toBe(w.scene);
      expect(d.level).toBeCloseTo(level, 2);
      expect(d.group.position.distanceTo(a.drink('lt0a')!.group.position)).toBeLessThan(0.05);
    }
  });

  it('pouring into a glass standing on a table fills it, in the new colour, on every machine', async () => {
    const { ws, run } = await world('star');
    const [a, b, c] = ws;
    // A's stream lands in the champagne on the first table (drinkphysics.ts does this as the drops arrive).
    const target = a.drink('lt0b')!;
    const before = target.level;
    for (let i = 0; i < 10; i++) {
      target.addLiquid(0.02, 0x6a0a1a);
      run(3);
    }
    run(40);
    const after = target.level;
    expect(after).toBeGreaterThan(before + 0.15);
    for (const w of [b, c]) {
      const d = w.drink('lt0b')!;
      expect(d.level).toBeCloseTo(after, 1);
      expect(d.mixedColor).toBe(target.mixedColor);
    }
    // And B picking it up now carries that mix in hand (C sees B's glass with it).
    b.clickDrink('lt0b');
    run(20);
    const shown = c.drinkSync['shown'].get('p1')!.drink;
    expect(shown.mixedColor).toBe(target.mixedColor);
    expect(shown.level).toBeCloseTo(after, 1);
  });

  it('two players grabbing the same glass at once: one winner, the same everywhere', async () => {
    const { ws, run } = await world('mesh');
    const [a, b, c] = ws;
    c.clickDrink('lt1a');
    b.clickDrink('lt1a');
    run(40);
    expect(b.lounge.holdingDrink).toBe(true);
    expect(c.lounge.holdingDrink).toBe(false);
    expect(c.toasts.some((t) => /P1 got the .* first/.test(t))).toBe(true);
    expect(a.drink('lt1a')!.heldBy).toBe('p1');
    expect(c.drink('lt1a')!.heldBy).toBe('p1');
    expect(a.drink('lt1a')!.group.parent).toBe(null);
    expect(c.drink('lt1a')!.group.parent).toBe(null);
  });
});

describe('what you wear', () => {
  it('sunglasses bought and put on leave the shop table everywhere and show on your face to your friends', async () => {
    const { ws, run } = await world('star');
    const [a, b, c] = ws;
    const shades = [...a.loose.items.values()].find((it) => it.kind.key === 'sunglasses')!;
    a.loose.pickUpDesk(shades);
    a.loose.markPaid(shades);
    a.loose.useDesk();
    expect(a.wardrobe.worn.eyes?.key).toBe('sunglasses');
    run(30);
    for (const w of [b, c]) {
      expect(w.item(shades.id).gone).toBe(true);
      const on = w.wearView['shown'].get('p0');
      expect(on?.eyes?.visible).toBe(true);
      // On A's face (their head, a touch forward).
      const head = new THREE.Vector3(w.m.session.friendList().find((f) => f.id === 'p0')!.person!.pos.x, 1.7, 0);
      expect(Math.abs(on!.eyes!.position.y - head.y)).toBeLessThan(0.2);
    }
  });
});

describe('a friend who walks in late', () => {
  it('gets every loose thing and glass where it is now: moved, held, eaten, gone', async () => {
    const { r, ws, run } = await world('star');
    const [a, b] = ws;
    // Things happen before they arrive.
    a.loose.pickUpDesk(a.item('bottle1'));
    run(10);
    a.loose.throwDesk();
    run(200);
    b.loose.pickUpDesk(b.item('bottle2'));
    const fruit = [...b.loose.items.values()].find((it) => it.kind.key === 'napkin')!;
    run(10);
    a.clickDrink('lt0a');
    run(10);
    a.lounge.sipHeld();
    (a.lounge as unknown as { putDownDesktop(): void }).putDownDesktop();
    run(60);
    // A fourth player joins.
    const late = await worldMachine(await r.join({ x: -13, z: 10.5 }));
    ws.push(late);
    run(300);
    const host = ws[0];
    const landed = late.item('bottle1');
    expect(landed.holder).toBe(null);
    expect(landed.body.pos.distanceTo(host.item('bottle1').body.pos)).toBeLessThan(0.02);
    expect(late.item('bottle2').holder).toBe('remote');
    expect(late.item('bottle2').heldBy).toBe('p1');
    expect(late.item(fruit.id).holder).toBe(null);
    const glass = late.drink('lt0a')!;
    expect(glass.group.parent).toBe(late.scene);
    expect(glass.level).toBeCloseTo(host.drink('lt0a')!.level, 2);
    expect(glass.group.position.distanceTo(host.drink('lt0a')!.group.position)).toBeLessThan(0.05);
    // And from now on they're in on it like anyone.
    b.loose.throwDesk();
    run(600);
    expect(late.item('bottle2').holder).toBe(null);
    expect(late.item('bottle2').body.pos.distanceTo(b.item('bottle2').body.pos)).toBeLessThan(0.02);
  });

  it('a friend who leaves holding something: it drops for everyone left', async () => {
    const { r, ws, run } = await world('mesh');
    const [a, b, c] = ws;
    c.loose.pickUpDesk(c.item('bottle0'));
    run(20);
    expect(a.item('bottle0').heldBy).toBe('p2');
    r.leave(c.m);
    ws.pop();
    run(120);
    for (const w of [a, b]) {
      expect(w.item('bottle0').holder).toBe(null);
      expect(w.item('bottle0').gone).toBe(false);
    }
    // And it's anyone's again.
    b.loose.pickUpDesk(b.item('bottle0'));
    run(20);
    expect(a.item('bottle0').heldBy).toBe('p1');
  });
});
