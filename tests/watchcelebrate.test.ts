import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';

/**
 * A mission done, on the wrist (watch.ts celebrate): for CELEB_S the face
 * bursts gold (rings, sparkles, the keepsake's star, its name and "+$X"
 * sliding in), the watch glows, then it settles back to the dial.
 */

beforeAll(() => installFakeDom());

async function rig() {
  const { Watch } = await import('../src/client/watch');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  // Palm down, fingers ahead, the face up; you're looking down at it.
  const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)));
  let worn = true;
  const w = new Watch({
    scene,
    camera,
    hands: { wristPose: () => (worn ? { p: new THREE.Vector3(0, 1, -0.3), q: wq } : null) } as never,
    interaction: { register: () => {} } as never,
    chips: () => 2000,
    friends: () => [],
    forearm: () => ({ elbow: new THREE.Vector3(0, 1, -0.035 + 0.25), end: new THREE.Vector3(0, 1, -0.335), skin: null }),
    onTap() {},
  });
  camera.position.set(0, 1.4, -0.25);
  camera.lookAt(0, 1, -0.3);
  camera.updateMatrixWorld(true);
  const faceTex = () => (w as unknown as { tex: THREE.Texture }).tex;
  return { w, faceTex, unwear: () => (worn = false) };
}

describe('the watch celebrates a mission', () => {
  it('the beats: star, then the name, then "+$X" slide in; the glow fades; back to the dial at CELEB_S (about 3 s)', async () => {
    const { celebBeats, CELEB_S } = await import('../src/client/watch');
    expect(CELEB_S).toBeGreaterThanOrEqual(2.5);
    expect(CELEB_S).toBeLessThanOrEqual(3.5);
    const at0 = celebBeats(0);
    expect(at0).toMatchObject({ name: 0, reward: 0, show: 1 });
    expect(at0.icon).toBeLessThan(0.1);
    expect(at0.glow).toBeGreaterThan(0.9);
    // The star pops (overshoots a touch) then settles.
    expect(Math.max(...[0.2, 0.25, 0.3, 0.35].map((t) => celebBeats(t).icon))).toBeGreaterThan(1);
    expect(celebBeats(0.5).icon).toBeCloseTo(1, 5);
    // The name slides in before the reward does.
    expect(celebBeats(0.3).name).toBe(0);
    expect(celebBeats(0.5).name).toBeGreaterThan(0.3);
    expect(celebBeats(0.5).reward).toBe(0);
    expect(celebBeats(0.75).name).toBeCloseTo(1, 5);
    expect(celebBeats(1.05).reward).toBeCloseTo(1, 5);
    // The rings burst out and are gone within about a second and a quarter.
    expect(celebBeats(0.45).rings[0]).toBeCloseTo(0.5, 5);
    expect(celebBeats(1.3).rings).toEqual([1, 1]);
    // Showing until near the end, then fading back.
    expect(celebBeats(2.4).show).toBe(1);
    expect(celebBeats(CELEB_S - 0.2).show).toBeGreaterThan(0);
    expect(celebBeats(CELEB_S - 0.2).show).toBeLessThan(1);
    expect(celebBeats(CELEB_S)).toMatchObject({ show: 0, glow: 0 });
    expect(celebBeats(2.5).glow).toBeLessThan(celebBeats(0.5).glow);
  });

  it('celebrate: the face animates every frame for CELEB_S, the watch glows, the goals card ticks; then it is over', async () => {
    const { CELEB_S } = await import('../src/client/watch');
    const r = await rig();
    r.w.update(0.1, true);
    expect(r.w.celebration).toBeNull();
    expect(r.w.glow.visible).toBe(false);
    r.w.celebrate({ tag: 'KEEPSAKE 3/14', name: 'The cancelled dice', reward: 150 });
    expect(r.w.celebration).toMatchObject({ name: 'The cancelled dice', reward: 150, t: 0 });
    const v0 = r.faceTex().version;
    r.w.update(1 / 72, true);
    expect(r.w.glow.visible).toBe(true);
    // Redrawn each frame while it plays.
    for (let i = 0; i < 5; i++) r.w.update(1 / 72, true);
    expect(r.faceTex().version - v0).toBeGreaterThanOrEqual(6);
    let t = 6 / 72;
    for (; t < 1.5; t += 1 / 72) r.w.update(1 / 72, true);
    expect(r.w.celebration!.t).toBeCloseTo(t, 1);
    for (; t < CELEB_S - 0.05; t += 1 / 72) r.w.update(1 / 72, true);
    expect(r.w.celebration).not.toBeNull();
    r.w.update(0.1, true);
    expect(r.w.celebration).toBeNull();
    expect(r.w.glow.visible).toBe(false);
    // Back to the dial: no longer redrawn every frame.
    r.w.update(1 / 72, true);
    const v1 = r.faceTex().version;
    for (let i = 0; i < 5; i++) r.w.update(1 / 72, true);
    expect(r.faceTex().version - v1).toBeLessThanOrEqual(1);
  });

  it('runs its time even while the watch is not tracked (it never comes back stale), and a secret one shows too', async () => {
    const { CELEB_S } = await import('../src/client/watch');
    const r = await rig();
    r.w.celebrate({ tag: 'SECRET KEEPSAKE', name: 'A life ring', reward: 100, secret: true });
    r.unwear();
    for (let t = 0; t < CELEB_S + 0.1; t += 0.1) r.w.update(0.1, true);
    expect(r.w.group.visible).toBe(false);
    expect(r.w.celebration).toBeNull();
    const s = await rig();
    s.w.celebrate({ tag: 'SECRET KEEPSAKE', name: 'A life ring', reward: 100, secret: true });
    s.w.update(0.5, true);
    expect(s.w.celebration).toMatchObject({ secret: true, name: 'A life ring' });
  });
});
