import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';
import { captionPriority, classify, FollowAxis, followBands, fovFromProjections, INFO, InfoQueue, readingMs, type InfoMsg } from '../src/client/vrinfo';
import { NO_KEY } from '../src/client/keycard';

const D = Math.PI / 180;
const deg = (r: number) => r / D;

/** A head at standing height looking `yaw`° left and `pitch`° up, with `roll`° of roll. */
function head(cam: THREE.PerspectiveCamera, yaw: number, pitch: number, roll = 0) {
  cam.position.set(0, 1.6, 0);
  cam.quaternion.setFromEuler(new THREE.Euler(pitch * D, yaw * D, roll * D, 'YXZ'));
  cam.updateMatrixWorld();
}

/** Where `obj` is relative to the head (degrees: right of / up from where the head faces), and how far. */
function relAngles(obj: THREE.Object3D, cam: THREE.PerspectiveCamera) {
  const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
  const rel = obj.position.clone().sub(cam.position);
  const az = Math.atan2(-rel.x, -rel.z);
  const el = Math.atan2(rel.y, Math.hypot(rel.x, rel.z));
  return { right: -deg(az - e.y), up: deg(el - e.x), dist: rel.length() };
}

const msg = (text: string, priority: InfoMsg['priority'] = 'normal', kind: InfoMsg['kind'] = 'info'): InfoMsg => ({ text, kind, priority });

describe('VR info strip placement (hudcorner.ts, vrinfo.ts)', () => {
  beforeAll(() => installFakeDom());

  it('sits lower centre, about 12° below your gaze, 1.4 m away (Meta: 1.25–2 m, 10–15° down)', async () => {
    const { corner, CORNER } = await import('../src/client/hudcorner');
    expect(CORNER.dist).toBeGreaterThanOrEqual(1.25);
    expect(CORNER.dist).toBeLessThanOrEqual(2);
    expect(CORNER.dist).toBeCloseTo(1.4, 5);
    expect(CORNER.right).toBe(0);
    expect(-CORNER.infoUp).toBeGreaterThanOrEqual(10);
    expect(-CORNER.infoUp).toBeLessThanOrEqual(15);
    const cam = new THREE.PerspectiveCamera();
    head(cam, 30, 0);
    corner.reset();
    corner.update(0, cam);
    const o = new THREE.Object3D();
    corner.place(o, 0, CORNER.infoUp);
    const r = relAngles(o, cam);
    expect(r.right).toBeCloseTo(0, 3);
    expect(r.up).toBeCloseTo(-12, 3);
    expect(r.dist).toBeCloseTo(1.4, 5);
  });

  it('never rolls: level with the horizon however your head tilts', async () => {
    const { corner } = await import('../src/client/hudcorner');
    const cam = new THREE.PerspectiveCamera();
    const o = new THREE.Object3D();
    corner.reset();
    for (const [y, p, r] of [
      [0, 0, 25],
      [40, -20, -30],
      [-120, 10, 45],
      [170, -40, 15],
    ]) {
      head(cam, y, p, r);
      for (let i = 0; i < 60; i++) corner.update(1 / 60, cam);
      corner.place(o, 5, -12);
      const x = new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion);
      expect(Math.abs(x.y)).toBeLessThan(1e-9);
      // And faces your eyes.
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
      const toEye = cam.position.clone().sub(o.position).normalize();
      expect(n.dot(toEye)).toBeGreaterThan(0.999);
    }
  });

  it('dead zone: small head turns and nods leave it where it is', async () => {
    const { corner } = await import('../src/client/hudcorner');
    const cam = new THREE.PerspectiveCamera();
    corner.fov = { h: 50, v: 45 };
    head(cam, 0, 0);
    corner.reset();
    corner.update(0, cam);
    for (const [y, p] of [
      [10, 0],
      [-12, 4],
      [8, -8],
      [0, 7],
    ]) {
      head(cam, y, p);
      for (let i = 0; i < 120; i++) corner.update(1 / 60, cam);
      expect(deg(corner.yaw.value)).toBeCloseTo(0, 6);
      expect(deg(corner.pitch.value)).toBeCloseTo(0, 6);
    }
  });

  it('past the dead zone it glides back to centre in about 0.3–0.5 s, critically damped (no overshoot, no jitter)', async () => {
    const { corner } = await import('../src/client/hudcorner');
    const cam = new THREE.PerspectiveCamera();
    corner.fov = { h: 50, v: 45 };
    head(cam, 0, 0);
    corner.reset();
    corner.update(0, cam);
    head(cam, 40, 0);
    let t = 0,
      settled = -1,
      max = 0;
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) {
      corner.update(1 / 72, cam);
      t += 1 / 72;
      const y = deg(corner.yaw.value);
      seen.push(y);
      max = Math.max(max, y);
      if (settled < 0 && Math.abs(40 - y) < 0.8) settled = t;
    }
    expect(settled).toBeGreaterThan(0.25);
    expect(settled).toBeLessThan(0.6);
    expect(max).toBeLessThanOrEqual(40 + 1e-6);
    // Monotonic: never backs up.
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1] - 1e-9);
    // Settled: still.
    expect(corner.yaw.following).toBe(false);
    expect(deg(corner.yaw.value)).toBeCloseTo(40, 0);
  });

  it('looking down at a table doesn’t bury it: its pitch only follows to 25° down, and it stays 6–22° below your gaze', async () => {
    const { corner } = await import('../src/client/hudcorner');
    const cam = new THREE.PerspectiveCamera();
    corner.fov = { h: 50, v: 45 };
    head(cam, 0, 0);
    corner.reset();
    corner.update(0, cam);
    for (const look of [-20, -35, -60, 12, 30]) {
      head(cam, 0, look);
      for (let i = 0; i < 120; i++) corner.update(1 / 60, cam);
      const bottom = deg(corner.pitch.value) + INFO.bottom - look;
      expect(bottom).toBeLessThanOrEqual(-INFO.highest + 1e-6);
      expect(bottom).toBeGreaterThanOrEqual(-INFO.lowest - 1e-6);
      // It rests where its pitch can follow to (never below 25° down unless the band holds it in view).
      if (look >= INFO.pitchMin && look <= INFO.pitchMax) expect(deg(corner.pitch.value)).toBeCloseTo(look, 0);
    }
  });

  it('the XREAL Aura: at rest it fits ±20° across and 15° down, and whatever your head does it stays inside the ~±31° × ±19° view', async () => {
    const { corner, infoText } = await import('../src/client/hudcorner');
    // Aura-like eyes: ~70° diagonal, 16:9.
    const eye = new THREE.PerspectiveCamera(38, 16 / 9, 0.05, 100);
    const f = fovFromProjections([eye.projectionMatrix, eye.projectionMatrix])!;
    expect(f.h).toBeCloseTo(31.5, 0);
    expect(f.v).toBeCloseTo(19, 0);
    // At rest: the column (25° wide, 2 two-line messages tall at most ~10.5°) and the dot inside the budget.
    for (const s of [1, INFO.large]) {
      expect(INFO.halfWidth * s).toBeLessThanOrEqual(INFO.budget.h);
      expect(-INFO.bottom).toBeLessThanOrEqual(INFO.budget.v);
    }
    for (const large of [false, true]) {
      infoText._large = large;
      const halfW = INFO.halfWidth * corner.scale;
      corner.fov = f;
      const cam = new THREE.PerspectiveCamera();
      head(cam, 0, 0);
      corner.reset();
      corner.update(0, cam);
      // Quick turns, nods, a look at the floor, a look up at the stage.
      let yaw = 0,
        pitch = 0;
      for (let i = 0; i < 2000; i++) {
        const t = i / 90;
        yaw = 70 * Math.sin(t * 1.7) + 30 * Math.sin(t * 5.3);
        pitch = 25 * Math.sin(t * 0.9) - 15 + 10 * Math.sin(t * 4.1);
        head(cam, yaw, pitch);
        corner.update(1 / 90, cam);
        const relYaw = deg(corner.yaw.value) - yaw;
        const wrapped = ((relYaw + 540) % 360) - 180;
        expect(Math.abs(wrapped) + halfW).toBeLessThanOrEqual(f.h + 1e-6);
        const bottom = deg(corner.pitch.value) + INFO.bottom - pitch;
        expect(bottom).toBeGreaterThanOrEqual(-f.v + 1 - 1e-6);
        expect(bottom).toBeLessThanOrEqual(-INFO.highest + 1e-6);
      }
      // And the dead zone fits the narrow view.
      const b = followBands(f, halfW);
      expect(b.deadYaw + halfW).toBeLessThanOrEqual(f.h);
    }
    infoText._large = false;
  });
});

describe('the info strip (hudcorner.ts InfoHud): a short stack, lower centre', () => {
  beforeAll(() => installFakeDom());

  it('stacks up to two cards upward from the bottom edge, newest on top, within 25° across', async () => {
    const { corner, InfoHud } = await import('../src/client/hudcorner');
    const scene = new THREE.Scene();
    const info = new InfoHud(scene);
    const cam = new THREE.PerspectiveCamera();
    head(cam, 0, 0);
    corner.reset();
    corner.replyDeg = 0;
    corner.update(0, cam);
    info.push('First message', 'info');
    info.push('Second message', 'win');
    info.push('Third message', 'warn');
    info.update(true);
    const cards = info.layout();
    expect(cards.length).toBe(3); // two up, one fading out
    const live = info.queue.visible();
    expect(live.map((e) => e.text)).toEqual(['Second message', 'Third message']);
    for (const c of cards) expect(c.w).toBeLessThanOrEqual(2 * INFO.halfWidth + 1e-6);
    expect(cards[0].y - cards[0].h / 2).toBeCloseTo(INFO.bottom, 3);
    expect(cards[1].y).toBeGreaterThan(cards[0].y);
    // Not in VR: nothing.
    info.update(false);
    expect(info.layout().length).toBe(0);
  });
});

describe('VR message rules (vrinfo.ts)', () => {
  it('reading time: 1.2 s + 60 ms a character, 2.5–6 s', () => {
    expect(readingMs('OK')).toBe(2500);
    expect(readingMs('x'.repeat(30))).toBe(3000);
    expect(readingMs('x'.repeat(50))).toBe(4200);
    expect(readingMs('x'.repeat(200))).toBe(6000);
  });

  it('at most two up at once; a third pushes out the oldest', () => {
    const q = new InfoQueue();
    q.push(msg('a'), 0);
    q.push(msg('b'), 10);
    expect(q.push(msg('c'), 20)).toBe('shown');
    expect(q.visible().map((e) => e.text)).toEqual(['b', 'c']);
    q.tick(20);
    expect(q.entries.length).toBe(3); // 'a' still fading out
    q.tick(1000);
    expect(q.entries.map((e) => e.text)).toEqual(['b', 'c']);
  });

  it('repeats merge instead of stacking (and stay up longer)', () => {
    const q = new InfoQueue();
    q.push(msg('Not enough chips'), 0);
    const until = q.entries[0].until;
    expect(q.push(msg('Not enough chips'), 1500)).toBe('merged');
    expect(q.push(msg('Not enough chips'), 2000)).toBe('merged');
    expect(q.entries.length).toBe(1);
    expect(q.entries[0].count).toBe(3);
    expect(q.entries[0].until).toBeGreaterThan(until);
  });

  it('priorities: critical always shows, normal never pushes out critical, ambient only into an empty strip', () => {
    const q = new InfoQueue();
    expect(q.push(msg('quiet news', 'ambient'), 0)).toBe('shown');
    expect(q.push(msg('k1', 'critical'), 10)).toBe('shown');
    expect(q.push(msg('k2', 'critical'), 20)).toBe('shown');
    // The ambient one went first.
    expect(q.visible().map((e) => e.text)).toEqual(['k1', 'k2']);
    expect(q.push(msg('more quiet news', 'ambient'), 30)).toBe('quiet');
    expect(q.push(msg('a normal one', 'normal'), 40)).toBe('queued');
    expect(q.push(msg('k3', 'critical'), 50)).toBe('shown');
    expect(q.visible().map((e) => e.text)).toEqual(['k2', 'k3']);
    // The waiting normal one comes up when there's room.
    q.tick(readingMs('k3') + 60);
    expect(q.visible().some((e) => e.text === 'a normal one')).toBe(true);
  });

  it('one at a time while the reply strip is up (the oldest non-critical bows out)', () => {
    const q = new InfoQueue();
    q.push(msg('crit', 'critical'), 0);
    q.push(msg('norm'), 10);
    q.capacity = 1;
    q.tick(20);
    expect(q.visible().map((e) => e.text)).toEqual(['crit']);
  });

  it('long captions turn pages (each page its own reading time) instead of being cut off', () => {
    const q = new InfoQueue((m) => (m.text.length > 20 ? [m.text.slice(0, 20), m.text.slice(20)] : [m.text]));
    q.push({ text: 'This is a long line that goes on.', kind: 'caption', priority: 'normal', speaker: 'Bartender' }, 0);
    const e = q.entries[0];
    expect(e.pages.length).toBe(2);
    expect(e.until).toBe(readingMs(e.pages[0]));
    q.tick(e.until + 1);
    expect(e.page).toBe(1);
    expect(q.visible().length).toBe(1);
  });

  it('fades in and out', () => {
    const q = new InfoQueue();
    q.push(msg('hello'), 0);
    const e = q.entries[0];
    expect(q.alpha(e, 0)).toBe(0);
    expect(q.alpha(e, 100)).toBeCloseTo(0.5, 5);
    expect(q.alpha(e, 1000)).toBe(1);
    expect(q.alpha(e, e.until + 150)).toBeCloseTo(0.5, 5);
    expect(q.alpha(e, e.until + 400)).toBe(0);
  });

  it('classifies the game’s messages (critical / normal / ambient)', () => {
    expect(classify(NO_KEY)).toBe('critical');
    expect(classify('Knocked out!')).toBe('critical');
    expect(classify('Tony knocked you out!')).toBe('critical');
    expect(classify('Vinnie wants to fight you!')).toBe('critical');
    expect(classify('Place a bet first')).toBe('normal');
    expect(classify('Red 7 · You win $200')).toBe('normal');
    expect(classify("The DJ's fading out: Nixie Vale is on next")).toBe('ambient');
    expect(classify('Luck +30% · but wobbly legs and weaker punches')).toBe('ambient');
    expect(classify('A good buzz · luckier, a little slower')).toBe('ambient');
    expect(classify('Now playing: Lounge')).toBe('ambient');
    expect(classify('Sam left the casino')).toBe('ambient');
    expect(classify('Pool Deck')).toBe('ambient');
    expect(classify('“Thank you, sir.”')).toBe('ambient');
    expect(classify('heard: “hey”')).toBe('ambient');
  });

  it('captions: the person you talk with and people near you show; further off they are quiet; far away, dropped', () => {
    expect(captionPriority('Bartender', 12, true)).toBe('normal');
    expect(captionPriority('Dealer', null)).toBe('normal');
    expect(captionPriority('Guest', 2.5)).toBe('normal');
    expect(captionPriority('Guest', 6)).toBe('ambient');
    expect(captionPriority('Guest', 20)).toBeNull();
    expect(captionPriority('You', 0)).toBe('ambient');
  });

  it('follow axis: wraps around ±180° the short way', () => {
    const a = new FollowAxis(15 * D, undefined, true);
    a.reset(170 * D);
    for (let i = 0; i < 100; i++) a.step(-170 * D, 1 / 60);
    expect(Math.abs(deg(a.value))).toBeGreaterThan(169);
  });
});
