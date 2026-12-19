import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { QuatSmoother, TiltLook, deviceQuaternion, splitHeading } from '../src/client/gyrolook';

const DEG = Math.PI / 180;

/**
 * The deviceorientation reading a real phone gives when its camera (the view)
 * has the world quaternion `cam` with the screen rotated `angle` degrees.
 * Built from the spec, independently of deviceQuaternion: the reading is the
 * device frame (x right, y top, z out of the screen, in its natural portrait)
 * in east-north-up as Rz(alpha) Rx(beta) Ry(gamma).
 */
function reading(cam: THREE.Quaternion, angle: number) {
  // The device's frame in three's world: the screen's own frame turned back by the screen's rotation.
  const dev = cam.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle * DEG));
  const m3 = new THREE.Matrix4().makeRotationFromQuaternion(dev);
  // World axes from three's (x east, y up, z south) to ENU (x east, y north, z up); the device's own axes stay.
  const P = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  const enu = P.clone().multiply(m3);
  const e = new THREE.Euler().setFromRotationMatrix(enu, 'ZXY');
  return { alpha: e.z / DEG, beta: e.x / DEG, gamma: e.y / DEG };
}

const view = (yaw: number, pitch: number, roll = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
const same = (a: THREE.Quaternion, b: THREE.Quaternion) => a.angleTo(b);

describe('deviceQuaternion', () => {
  it('a phone held upright in portrait looks at the horizon, heading with alpha', () => {
    const q = deviceQuaternion(0, 90, 0, 0);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    expect(f.distanceTo(new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-6);
    // alpha grows turning the phone to the left (counter-clockwise from above): the view turns left.
    const l = new THREE.Vector3(0, 0, -1).applyQuaternion(deviceQuaternion(90, 90, 0, 0));
    expect(l.x).toBeCloseTo(-1, 6);
    // Tipping the top back past upright looks up.
    const up = new THREE.Vector3(0, 0, -1).applyQuaternion(deviceQuaternion(0, 120, 0, 0));
    expect(up.y).toBeCloseTo(0.5, 6);
  });

  for (const angle of [0, 90, -90, 180, 270]) {
    it(`reproduces the view with the screen at ${angle}°`, () => {
      for (const [yaw, pitch, roll] of [
        [0, 0, 0],
        [0.7, 0.3, 0],
        [-2.1, -0.5, 0.1],
        [3, 0.9, -0.2],
        [1.2, -1.2, 0],
      ]) {
        const want = view(yaw, pitch, roll);
        const r = reading(want, angle);
        const got = deviceQuaternion(r.alpha, r.beta, r.gamma, angle);
        expect(same(got, want)).toBeLessThan(1e-5);
        // And the screen's up is the world's up when there's no roll, landscape or not.
        if (roll === 0 && Math.abs(pitch) < 0.01) expect(new THREE.Vector3(0, 1, 0).applyQuaternion(got).y).toBeCloseTo(1, 5);
      }
    });
  }
});

describe('splitHeading', () => {
  it('takes the heading off and leaves the tilt', () => {
    const out = { yaw: 0, pitch: 0, rest: new THREE.Quaternion() };
    splitHeading(view(1.1, 0.4), out);
    expect(out.yaw).toBeCloseTo(1.1, 6);
    expect(out.pitch).toBeCloseTo(0.4, 6);
    // Put back together, it's the same view.
    const back = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), out.yaw).multiply(out.rest);
    expect(same(back, view(1.1, 0.4))).toBeLessThan(1e-6);
  });

  it('is steady looking straight down (the top of the screen points the way you face)', () => {
    const out = { yaw: 0, pitch: 0, rest: new THREE.Quaternion() };
    splitHeading(view(0.8, -Math.PI / 2 + 1e-4), out);
    expect(out.yaw).toBeCloseTo(0.8, 3);
    splitHeading(view(0.8, -Math.PI / 2 - 1e-4 + 2e-4), out);
    expect(out.yaw).toBeCloseTo(0.8, 3);
  });
});

describe('TiltLook', () => {
  const feed = (t: TiltLook, yaw: number, pitch: number, angle = 0, roll = 0) => t.onReading(reading(view(yaw, pitch, roll), angle), angle);

  it('turns the view by the turn of the phone, not to its compass heading', () => {
    const t = new TiltLook();
    feed(t, 2.5, 0);
    t.update(1 / 60);
    expect(t.takeYaw()).toBe(0);
    // Turn the phone 30° left over half a second.
    let total = 0;
    for (let i = 1; i <= 30; i++) {
      feed(t, 2.5 + (0.52 * i) / 30, 0);
      t.update(1 / 60);
      total += t.takeYaw();
    }
    for (let i = 0; i < 60; i++) {
      t.update(1 / 60);
      total += t.takeYaw();
    }
    expect(total).toBeCloseTo(0.52, 3);
  });

  it('wraps round past ±180°', () => {
    const t = new TiltLook();
    feed(t, Math.PI - 0.05, 0);
    t.update(1 / 60);
    feed(t, -Math.PI + 0.05, 0);
    for (let i = 0; i < 120; i++) t.update(1 / 60);
    expect(t.takeYaw()).toBeCloseTo(0.1, 3);
  });

  it('landscape either way, pitch comes from the phone', () => {
    for (const angle of [90, -90, 270, 180]) {
      const t = new TiltLook();
      feed(t, 0.3, 0.35, angle);
      t.update(1 / 60);
      expect(t.pitch).toBeCloseTo(0.35, 4);
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(t.local);
      // (The heading's in the turn, not the local view: it looks straight ahead, up a little.)
      expect(f.x).toBeCloseTo(0, 4);
      expect(f.y).toBeCloseTo(Math.sin(0.35), 4);
    }
  });

  it('recenter makes the way you hold it level; a drag shifts it', () => {
    const t = new TiltLook();
    feed(t, 0, -0.6);
    t.update(1 / 60);
    expect(t.pitch).toBeCloseTo(-0.6, 4);
    t.recenter();
    t.update(1 / 60);
    expect(t.pitch).toBeCloseTo(0, 4);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(t.local);
    expect(f.y).toBeCloseTo(0, 4);
    t.dragPitch(0.2);
    t.update(1 / 60);
    expect(t.pitch).toBeCloseTo(0.2, 4);
    // Never further than a set amount.
    t.dragPitch(5);
    t.update(1 / 60);
    expect(t.zero).toBeGreaterThanOrEqual(-1);
  });

  it('stops while hidden or turned off, and starts again without a jump', () => {
    const t = new TiltLook();
    feed(t, 0, 0);
    t.update(1 / 60);
    t.visible = false;
    expect(t.active).toBe(false);
    feed(t, 1.5, 0);
    t.update(1 / 60);
    expect(t.takeYaw()).toBe(0);
    t.visible = true;
    t.update(1 / 60);
    expect(t.takeYaw()).toBe(0);
    t.wanted = false;
    expect(t.active).toBe(false);
  });

  it('ignores empty readings (a desktop fires one with nulls)', () => {
    const t = new TiltLook();
    t.onReading({ alpha: null, beta: null, gamma: null }, 0);
    expect(t.available).toBe(false);
    expect(t.active).toBe(false);
  });
});

describe('QuatSmoother', () => {
  it('takes the jitter out held still', () => {
    const s = new QuatSmoother();
    const base = view(0.2, 0.1);
    s.update(base, 1 / 60);
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      const j = view(0.2 + (i % 2 ? 0.004 : -0.004), 0.1 + (i % 3 ? 0.003 : -0.003));
      worst = Math.max(worst, same(s.update(j, 1 / 60), base));
    }
    // ±0.25° of sensor noise in, a good deal less out.
    expect(worst).toBeLessThan(0.0025);
  });

  it('keeps up with a quick turn (little lag)', () => {
    const s = new QuatSmoother();
    s.update(view(0, 0), 1 / 60);
    // 2 rad/s for a quarter second.
    let yaw = 0;
    for (let i = 0; i < 15; i++) {
      yaw += 2 / 60;
      s.update(view(yaw, 0), 1 / 60);
    }
    expect(same(s.q, view(yaw, 0))).toBeLessThan(0.05);
  });
});
