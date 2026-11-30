import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { room } from './helpers/sessionnet';
import { LIE_FLAT, lieSpot, lieWire, SUITE_BED } from '../src/client/bed';

/** Your avatar lying on the bed, as a friend sees it (net/session.ts `ly`). */

beforeAll(() => installFakeDom());

describe('friends see you lying (net/session.ts)', () => {
  it("lying on the bed: on a friend's machine your avatar is down on the mattress, flat, feet down the bed; up again, standing", async () => {
    const r = await room([
      { x: 591.5, z: 3.5 },
      { x: 596, z: 0 },
    ]);
    const [a, b] = r.ms;
    const spot = lieSpot(SUITE_BED, { x: 592.6, z: 4 });
    (a.player as unknown as { lying: unknown }).lying = spot;
    r.step(90);
    const f = b.session.friendList().find((x) => x.id === a.id)!;
    expect(f.state.seat).toBe('bed'); // (older builds show you sitting on the bed)
    expect(f.state.ly).toEqual(lieWire(spot));
    const p = f.person as unknown as { pos: THREE.Vector3; seated: boolean; lie: number; yaw: number; seatY: number };
    expect(p.seated).toBe(true);
    expect(p.lie).toBeCloseTo(LIE_FLAT);
    expect(Math.cos(p.yaw - spot.yaw)).toBeGreaterThan(0.99);
    expect(p.pos.x).toBeCloseTo(spot.hips.x, 1);
    expect(p.pos.z).toBeCloseTo(spot.hips.z, 1);
    expect(p.seatY).toBeCloseTo(spot.hipY, 2);
    (a.player as unknown as { lying: unknown }).lying = null;
    a.moveTo(591.5, 3.55);
    r.step(90);
    expect(p.lie).toBe(0);
    expect(p.seated).toBe(false);
  });
});
