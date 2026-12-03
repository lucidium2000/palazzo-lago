import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Bankroll } from '../src/rules/bankroll';
import { ChipLedger } from '../src/rules/chipledger';
import { installFakeDom } from './helpers/fakedom';

/**
 * The left-palm chip tray (values on the chips, your balance in the middle)
 * and the wristwatch's dial (turned so it reads like a real watch, its
 * friend arrows still pointing the right way in the world).
 */

beforeAll(() => installFakeDom());

const load = async () => ({ ...(await import('../src/client/chiptray')), ...(await import('../src/client/textures')) });

describe('palm tray: chip values on the chips, the balance in the middle', () => {
  it('formats the balance: separators, cents only when small, abbreviated when long, never rounded up', async () => {
    const { trayMoney } = await load();
    expect(trayMoney(2000)).toBe('$2,000');
    expect(trayMoney(0)).toBe('$0');
    expect(trayMoney(5)).toBe('$5');
    expect(trayMoney(247.5)).toBe('$247.50');
    expect(trayMoney(1234.75)).toBe('$1,234');
    expect(trayMoney(12500)).toBe('$12,500');
    expect(trayMoney(99999.99)).toBe('$99,999');
    expect(trayMoney(100000)).toBe('$100K');
    expect(trayMoney(125550)).toBe('$125.5K');
    expect(trayMoney(999999)).toBe('$999.9K');
    expect(trayMoney(1250000)).toBe('$1.25M');
    expect(trayMoney(3000000)).toBe('$3M');
    expect(trayMoney(-4)).toBe('$0');
    expect(trayMoney(NaN)).toBe('$0');
  });

  it('draws each chip value centred in its own atlas cell, inked for contrast with the chip', async () => {
    const { drawChipLabels, labelInk, CHIP_DENOMS, CHIP_COLORS } = await load();
    const calls: { text: string; x: number; y: number; fill: string }[] = [];
    let fill = '';
    const ctx = new Proxy({ canvas: { width: 512, height: 256 } } as Record<string, unknown>, {
      get: (t, k) => {
        if (k in t) return t[k as string];
        if (k === 'measureText') return (s: string) => ({ width: s.length * 40 });
        if (k === 'fillText') return (text: string, x: number, y: number) => calls.push({ text, x, y, fill });
        return () => {};
      },
      set: (t, k, v) => {
        if (k === 'fillStyle') fill = v;
        t[k as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    drawChipLabels(ctx, CHIP_DENOMS, 128);
    expect(calls.map((c) => c.text)).toEqual(['1', '5', '25', '100', '500', '1K', '5K']);
    // One per cell, at its centre: 4 across, 2 down.
    calls.forEach((c, i) => {
      expect(c.x).toBe((i % 4) * 128 + 64);
      expect(Math.abs(c.y - (Math.floor(i / 4) * 128 + 64))).toBeLessThan(6);
    });
    // Dark ink on the light chips (white $1, yellow $1K), white on the dark ones.
    expect(labelInk(CHIP_COLORS[1][0]).fill).toBe('#15141b');
    expect(labelInk(CHIP_COLORS[1000][0]).fill).toBe('#15141b');
    for (const d of [5, 25, 100, 500, 5000] as const) expect(labelInk(CHIP_COLORS[d][0]).fill).toBe('#ffffff');
    expect(calls[0].fill).toBe('#15141b');
    expect(calls[3].fill).toBe('#ffffff');
  });

  it('the tray puts a label on every stack (faded on an empty pocket) and its balance follows the bankroll', async () => {
    const { ChipTray, ChipPopups, CHIP_DENOMS } = await load();
    const scene = new THREE.Scene();
    const bank = new Bankroll({ balance: 2000 });
    const ledger = new ChipLedger(bank, () => 0);
    const palm = new THREE.Vector3(0, 1.1, -0.3);
    const tray = new ChipTray({
      scene,
      hands: { reach: () => new THREE.Vector3(), velocity: () => new THREE.Vector3(), register() {} } as never,
      sound: { play() {}, playLocal() {} } as never,
      ledger,
      denoms: CHIP_DENOMS,
      selected: () => 25,
      select() {},
      palm: () => palm,
      wrist: () => null,
      head: () => new THREE.Vector3(0, 1.6, 0),
      placeAt: () => false,
      overRail: () => false,
      dropLoose: () => null,
      haptic() {},
      popups: new ChipPopups(scene),
    });
    tray.force = palm;
    tray.update(0.2, []);
    const labels = tray.group.children.filter((o) => o.name.startsWith('chip-label-'));
    expect(labels.map((o) => o.name)).toEqual(CHIP_DENOMS.map((d) => `chip-label-${d >= 1000 ? `${d / 1000}K` : d}`));
    // No floating sprite over the tray any more: the balance is on the tray's face.
    expect(tray.group.children.some((o) => (o as THREE.Sprite).isSprite)).toBe(false);
    expect(tray.balanceText).toBe('$2,000');
    // $5K: can't afford one, so its label sits on the empty pocket, faded; $25 sits on its stack.
    const op = (i: number) => ((labels[i] as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity;
    expect(op(6)).toBeLessThan(0.5);
    expect(op(2)).toBe(1);
    expect(labels[2].position.y).toBeGreaterThan(labels[6].position.y);
    // Win: it updates.
    bank.credit(10500, 'win');
    tray.update(0.016, []);
    expect(tray.balanceText).toBe('$12,500');
    expect(op(6)).toBe(1);
  });
});

describe('watch: the dial reads like a real watch, its arrows still point the right way', () => {
  // Wrist joint (WebXR): -Z toward the fingers, +Y out of the back of the hand.
  const wrist = (fingers: THREE.Vector3, back: THREE.Vector3) => {
    const y = back.clone().normalize();
    const z = fingers.clone().negate().normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  };

  it('left wrist, palm down, fingers ahead: face up, crown and 3 o\'clock toward the fingers, 12 across the wrist (pinky side)', async () => {
    const { watchQuat, dialTwelve, DIAL_TURN } = await import('../src/client/watch');
    expect(DIAL_TURN).toBeCloseTo(Math.PI / 2);
    const q = watchQuat(wrist(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
    // Face normal out of the back of the wrist.
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(q).y).toBeCloseTo(1);
    // The strap's axis still runs along the forearm.
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(q).z).toBeCloseTo(-1);
    // 12 o'clock: to the left, the pinky side of a left hand held palm down.
    const twelve = dialTwelve(q);
    expect(twelve.x).toBeCloseTo(-1);
    // 3 o'clock (90° clockwise of 12 seen from above): toward the fingers.
    const three = twelve.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
    expect(three.z).toBeCloseTo(-1);
  });

  it('forearm across the chest (fingers to the right): 12 points away from you, so the dial reads upright', async () => {
    const { watchQuat, dialTwelve } = await import('../src/client/watch');
    const q = watchQuat(wrist(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
    const twelve = dialTwelve(q);
    expect(twelve.z).toBeCloseTo(-1);
  });

  it('the friend arrows keep pointing their way in the world, whichever way the dial is turned', async () => {
    const { watchQuat, dialTwelve, dialYaw } = await import('../src/client/watch');
    const ahead = new THREE.Vector3(0, -0.5, -1).normalize();
    // Across the chest: 12 is ahead, nothing to correct (a friend ahead shows at 12).
    expect(dialYaw(dialTwelve(watchQuat(wrist(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)))), ahead)).toBeCloseTo(0);
    // Arm out ahead, palm down: 12 points left, so "ahead" is drawn a quarter turn clockwise of 12 (3 o'clock, at your fingers).
    const yaw = dialYaw(dialTwelve(watchQuat(wrist(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)))), ahead);
    expect(yaw).toBeCloseTo(-Math.PI / 2);
    const bearingAhead = 0; // (WatchFriend.bearing: 0 ahead, + to your left)
    expect(-bearingAhead - yaw).toBeCloseTo(Math.PI / 2);
    // Dial held upright (12 straight up): falls back to "ahead = 12".
    expect(dialYaw(new THREE.Vector3(0, 1, 0), ahead)).toBe(0);
  });

  it('the crown turns with the dial (toward your hand) and the face stays a tappable button', async () => {
    const { Watch } = await import('../src/client/watch');
    const items: { object: THREE.Object3D }[] = [];
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const wq = wrist(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
    const w = new Watch({
      scene,
      camera,
      hands: { wristPose: () => ({ p: new THREE.Vector3(0, 1, -0.3), q: wq }) } as never,
      interaction: { register: (it: { object: THREE.Object3D }) => items.push(it) } as never,
      chips: () => 2000,
      friends: () => [],
      // (Worn on the forearm: here straight back from the hand, so the strap's axis runs along -Z.)
      forearm: () => ({ elbow: new THREE.Vector3(0, 1, -0.035 + 0.25), end: new THREE.Vector3(0, 1, -0.335), skin: null }),
      onTap() {},
    });
    camera.position.set(0, 1.5, -0.2);
    camera.lookAt(0, 1, -0.3);
    camera.updateMatrixWorld(true);
    w.update(0.1, true);
    w.group.updateMatrixWorld(true);
    expect(items.length).toBe(1);
    expect(items[0].object.parent).toBe(w.dial);
    const crown = w.dial.children.find((o) => o !== items[0].object)!;
    const off = crown.getWorldPosition(new THREE.Vector3()).sub(w.group.getWorldPosition(new THREE.Vector3()));
    expect(off.z).toBeLessThan(-0.02);
    expect(Math.abs(off.x)).toBeLessThan(0.002);
  });
});
