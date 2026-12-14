import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';
import { DEFAULT_FOV, HIGH, highBottom, INFO, INFO_HIGH_ELEV } from '../src/client/vrinfo';

/**
 * The info strip up high (hudcorner.ts InfoHud 'high', vrinfo.ts HIGH): the
 * game's messages above the heads of the people in front of you, out of the
 * middle of your view, up to two lines, readable, clear of speech bubbles.
 */

const D = Math.PI / 180;

function head(cam: THREE.PerspectiveCamera, yaw: number, pitch: number) {
  cam.position.set(0, 1.6, 0);
  cam.quaternion.setFromEuler(new THREE.Euler(pitch * D, yaw * D, 0, 'YXZ'));
  cam.updateMatrixWorld();
}

/** Where `obj` is relative to the head (degrees right of / up from where the head faces), and how far. */
function relAngles(obj: THREE.Object3D, cam: THREE.PerspectiveCamera) {
  const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
  const rel = obj.position.clone().sub(cam.position);
  const az = Math.atan2(-rel.x, -rel.z);
  const el = Math.atan2(rel.y, Math.hypot(rel.x, rel.z));
  return { right: -(az - e.y) / D, up: (el - e.x) / D, elev: el / D, dist: rel.length() };
}

beforeAll(() => installFakeDom());

async function rigHigh() {
  const { corner, highAnchor, InfoHud } = await import('../src/client/hudcorner');
  const scene = new THREE.Scene();
  const info = new InfoHud(scene, 'high');
  const cam = new THREE.PerspectiveCamera();
  corner.reset();
  highAnchor.reset();
  corner.fov = { h: 45, v: 45 };
  const frame = (yaw: number, pitch: number, dt = 1 / 60) => {
    head(cam, yaw, pitch);
    corner.update(dt, cam);
    // (InfoHud times itself with performance.now: step it by hand.)
    (info as unknown as { lastT: number }).lastT = performance.now() - dt * 1000;
    info.update(true);
  };
  const card = () => [...(info as unknown as { cards: Map<number, { mesh: THREE.Mesh }> }).cards.values()][0].mesh;
  return { info, cam, frame, card, scene };
}

describe('the info strip up high', () => {
  it('a two-line message sits about 9° above eye level (read with a glance up, no craning), 1.25–2 m away, level (horizon-anchored, not at your face)', async () => {
    const r = await rigHigh();
    r.frame(0, 0, 0);
    r.info.push('★ KEEPSAKE 3/14 · The cancelled dice · +$150 and a second line of words to wrap onto it', 'win');
    r.frame(0, 0);
    const a = relAngles(r.card(), r.cam);
    // (The test canvas measures every line the same: one line here, its middle a little under a two-line one's.)
    expect(a.up).toBeGreaterThanOrEqual(7.5);
    expect(a.up).toBeLessThanOrEqual(10);
    expect(a.dist).toBeGreaterThanOrEqual(1.25);
    expect(a.dist).toBeLessThanOrEqual(2);
    expect(Math.abs(a.right)).toBeLessThan(0.5);
    // Level: never rolls with your head.
    const e = new THREE.Euler().setFromQuaternion(r.card().quaternion, 'YXZ');
    expect(Math.abs(e.z)).toBeLessThan(1e-6);
    // Its bottom edge is above your line of sight (out of the middle of your view), its top within 20° of it.
    const c = r.info.layout()[0];
    expect(c.y - c.h / 2).toBeCloseTo(HIGH.bottom, 1);
    expect(c.y - c.h / 2 + HIGH.twoLine / 2).toBeCloseTo(INFO_HIGH_ELEV, 1);
    expect(c.y - c.h / 2).toBeGreaterThanOrEqual(3);
    expect(c.y + c.h / 2).toBeLessThanOrEqual(20);
    // Lower than it was (its middle was about 15.5° up): some 40% of the way down to eye level.
    expect(c.y).toBeLessThan(15.5 * 0.85);
  });

  it('a nod or a glance down at a table does not drag it into the middle of your view; it stays above where you look', async () => {
    const r = await rigHigh();
    r.frame(0, 0, 0);
    r.info.push('Next: Win a bet at craps · Craps table · Casino floor', 'info');
    for (const pitch of [-35, -20, -8, 0, 8, 20]) {
      for (let i = 0; i < 90; i++) r.frame(0, pitch);
      const a = relAngles(r.card(), r.cam);
      const c = r.info.layout()[0];
      // Its bottom edge above your gaze, its top within reach.
      expect(a.up - c.h / 2, `pitch ${pitch}`).toBeGreaterThan(HIGH.aboveGaze - 0.5);
      expect(a.up + c.h / 2, `pitch ${pitch}`).toBeLessThanOrEqual(HIGH.maxAbove + 0.5);
    }
  });

  it('a small nod does not move it (it is anchored to the horizon, not your face)', async () => {
    const r = await rigHigh();
    r.frame(0, 0, 0);
    r.info.push('Next: Win a spin at roulette', 'info');
    for (let i = 0; i < 60; i++) r.frame(0, 0);
    const e0 = relAngles(r.card(), r.cam).elev;
    for (let i = 0; i < 60; i++) r.frame(0, -6);
    expect(relAngles(r.card(), r.cam).elev).toBeCloseTo(e0, 1);
  });

  it('follows your yaw lazily (a dead zone, then a glide), never head-locked', async () => {
    const r = await rigHigh();
    r.frame(0, 0, 0);
    r.info.push('Mission line', 'info');
    for (let i = 0; i < 30; i++) r.frame(0, 0);
    // A glance 10° aside: it stays where it was.
    for (let i = 0; i < 30; i++) r.frame(10, 0);
    expect(relAngles(r.card(), r.cam).right).toBeCloseTo(10, 0);
    // Turned 40°: it glides round to the front again.
    for (let i = 0; i < 120; i++) r.frame(40, 0);
    expect(Math.abs(relAngles(r.card(), r.cam).right)).toBeLessThan(1);
  });

  it('rises over a speech bubble above someone in front of you rather than covering it', async () => {
    const { speechBubbles } = await import('../src/client/abovehead');
    const r = await rigHigh();
    const bubble = new THREE.Sprite();
    bubble.center.set(0.5, 0);
    // Someone 3.5 m in front of you, their bubble's top 0.6 m over your eyes (about 9.7°).
    bubble.position.set(0, 1.85, -3.5);
    bubble.scale.set(0.5, 0.35, 1);
    r.scene.add(bubble);
    speechBubbles.add(bubble);
    try {
      r.frame(0, 0, 0);
      r.info.push('Next: Tip the pianist, or play a few bars', 'info');
      for (let i = 0; i < 60; i++) r.frame(0, 0);
      const top = Math.atan2(1.85 + 0.35 - 1.6, 3.5) / D;
      const c = r.info.layout()[0];
      expect(c.y - c.h / 2).toBeGreaterThanOrEqual(top + HIGH.bubbleGap - 0.3);
      // ... but never way up: a bubble high over someone close lifts it no further than the cap.
      bubble.position.set(0, 2.6, -1.2);
      for (let i = 0; i < 120; i++) r.frame(0, 0);
      const d = r.info.layout()[0];
      expect(d.y - d.h / 2 + HIGH.twoLine / 2).toBeLessThanOrEqual(HIGH.bubbleCap + 0.3);
    } finally {
      speechBubbles.delete(bubble);
    }
  });

  it('highBottom: horizon-anchored, over bubbles, above your gaze, in view', () => {
    expect(highBottom({ gaze: 0, fovV: 45, h: 5 })).toBe(HIGH.bottom);
    expect(HIGH.bottom + HIGH.twoLine / 2).toBe(INFO_HIGH_ELEV);
    expect(highBottom({ gaze: 0, fovV: 45, h: 5, bubbleTops: [9] })).toBe(9 + HIGH.bubbleGap);
    // A bubble lifts it only so far: a two-line message's middle at most bubbleCap up.
    expect(highBottom({ gaze: 0, fovV: 45, h: 5, bubbleTops: [20] })).toBeCloseTo(HIGH.bubbleCap - HIGH.twoLine / 2);
    // Never down over your gaze, nor too far above it.
    expect(HIGH.aboveGaze).toBeGreaterThanOrEqual(3);
    expect(HIGH.maxAbove).toBeLessThanOrEqual(20);
    expect(highBottom({ gaze: 15, fovV: 45, h: 5 })).toBe(15 + HIGH.aboveGaze);
    // Looking down at a table: it comes down with you (its top no more than maxAbove over your gaze).
    expect(highBottom({ gaze: -40, fovV: 45, h: 5 })).toBe(-40 + HIGH.maxAbove - 5);
    // A narrow view (XREAL): kept inside it.
    expect(highBottom({ gaze: 0, fovV: 18, h: 5.2 }) + 5.2).toBeLessThanOrEqual(17 + 1e-9);
  });

  it('readable: the same text size as the lower strip (cap height ≥ 1.1°), at most 40° across, inside the narrowest view even with large text', async () => {
    const { InfoHud, PPD, CARD_TEXT } = await import('../src/client/hudcorner');
    expect((CARD_TEXT.font * 0.71) / PPD).toBeGreaterThanOrEqual(INFO.capDeg - 0.02);
    const hi = new InfoHud(new THREE.Scene(), 'high');
    const lo = new InfoHud(new THREE.Scene(), 'low');
    expect(hi.halfW).toBe(HIGH.halfWidth);
    expect(hi.cw).toBeGreaterThan(lo.cw * 1.4);
    expect(2 * HIGH.halfWidth).toBeLessThanOrEqual(40);
    for (const s of [1, INFO.large]) expect(HIGH.halfWidth * s).toBeLessThanOrEqual(DEFAULT_FOV.h - 1);
    // Two lines of text, not three (the card's height).
    const r = await rigHigh();
    r.frame(0, 0, 0);
    r.info.push('x', 'info');
    r.frame(0, 0);
    expect(r.info.layout()[0].h).toBeLessThanOrEqual((2 * CARD_TEXT.line + 2 * CARD_TEXT.padY) / PPD + 1e-6);
  });

  it("the night's messages fit in two lines, and a short one on one (no mid-phrase wrapping)", async () => {
    const { wrapLines, CARD_TEXT, PPD } = await import('../src/client/hudcorner');
    const { GOALS, INTRO, goalLine, freshNight, relaxedNote } = await import('../src/client/lastnight/story');
    // A conservative measure: semibold system sans averages about 0.53 em a character; take 0.56.
    const g = { measureText: (t: string) => ({ width: t.length * CARD_TEXT.font * 0.56 }) } as unknown as CanvasRenderingContext2D;
    const room = Math.round(2 * HIGH.halfWidth * PPD) - 2 * CARD_TEXT.padX - Math.round(CARD_TEXT.font * 1.15);
    const msgs = [
      INTRO.card,
      ...GOALS.map((x) => `★ KEEPSAKE 12/14 · ${x.name} · +$${x.reward + 250}`),
      ...GOALS.map((x) => `Next: ${goalLine(x, freshNight())} · ${x.where}`),
      ...GOALS.map(relaxedNote),
    ];
    for (const m of msgs) expect(wrapLines(g, m, room).length, m).toBeLessThanOrEqual(2);
    // A short one on a single line (measured at a typical 0.5 em a character).
    const typ = { measureText: (t: string) => ({ width: t.length * CARD_TEXT.font * 0.5 }) } as unknown as CanvasRenderingContext2D;
    for (const m of ['★ KEEPSAKE 3/14 · The cancelled dice · +$150', 'Skipped · Next: Win a bet at craps', 'Not enough chips · table minimum $10']) expect(wrapLines(typ, m, room).length, m).toBe(1);
  });

  it('routing: speech stays low with the replies, everything else goes up high', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/client/hud.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/kind === 'caption' \? this\.info : this\.notes/);
  });
});
