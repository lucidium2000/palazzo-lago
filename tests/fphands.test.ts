import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

/**
 * Your hands on a screen (fphands.ts) with a stand-in hand model (the real
 * one loads a glTF): a slap's hand gets to the face and the blow lands then,
 * once; friends get the acting hand only while it acts; a held glass sits in
 * the right hand. And the fights (fight/fights.ts) wait for the hand.
 */

vi.mock('../src/client/posedhand', () => {
  class PosedHand {
    readonly root = new THREE.Group();
    readonly holder = new THREE.Group();
    ready = true;
    poses = 0;
    constructor(readonly side: 'left' | 'right') {
      this.root.add(this.holder);
    }
    // The WebXR hand's rest joints, flat: fingers along -Z, palm down (-Y).
    joint(name: string) {
      const q = new THREE.Quaternion();
      const at: Record<string, [number, number, number]> = {
        wrist: [0, 0, 0],
        'middle-finger-phalanx-proximal': [0, 0, -0.09],
        'index-finger-phalanx-proximal': [this.side === 'right' ? -0.025 : 0.025, 0, -0.085],
        'pinky-finger-phalanx-proximal': [this.side === 'right' ? 0.03 : -0.03, 0, -0.075],
      };
      const p = at[name];
      return p ? { p: new THREE.Vector3(...p), q } : undefined;
    }
    setPose() {
      this.poses++;
    }
    setColor() {}
  }
  return { PosedHand, skinTone: () => null, CURL: {}, GRIP_HOLD: {} };
});

function fakeEl(): Record<string, unknown> {
  return {
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    textContent: '',
    innerHTML: '',
    appendChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => fakeEl(),
    getContext: () => new Proxy({}, { get: (_t, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}) }),
  };
}

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { createElement: () => fakeEl(), getElementById: () => null, body: fakeEl() };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
});

async function rig(opts: { held?: THREE.Object3D | null } = {}) {
  const { FpHands } = await import('../src/client/fphands');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(92, 390 / 844, 0.03, 100);
  camera.position.set(0, 1.65, 0);
  scene.add(camera);
  camera.updateMatrixWorld(true);
  let held = opts.held ?? null;
  if (held) camera.add(held);
  const hands = new FpHands({ camera, scene, held: () => held, speed: () => 0, guard: () => false });
  hands.enabled = true;
  hands.update(1 / 60, true);
  return { hands, camera, scene, setHeld: (o: THREE.Object3D | null) => (held = o) };
}

describe('first-person hands', () => {
  it('rest in view, both, and give the body wrists to reach', async () => {
    const { hands, camera } = await rig();
    expect(hands.visible).toBe(true);
    for (const s of ['l', 'r'] as const) {
      const w = hands.wrist(s);
      expect(w).not.toBeNull();
      const ndc = w!.p.clone().project(camera);
      expect(Math.abs(ndc.x)).toBeLessThan(1.2);
      expect(ndc.y).toBeLessThan(-0.3);
      expect(ndc.z).toBeLessThan(1);
    }
    // Nothing to send at rest: friends see your avatar's own arms.
    expect(hands.syncSide()).toBeNull();
  });

  it('a slap: the hand reaches the face, and the blow lands at that moment, once', async () => {
    const { hands, camera } = await rig();
    const face = new THREE.Vector3(0, 1.62, -0.75);
    let hits = 0;
    let handAtHit = Infinity;
    expect(
      hands.play('slap', {
        target: face,
        onContact: () => {
          hits++;
          // Where the palm is when it lands: on the face (the cheek, a few cm to your side of its middle).
          const w = hands.wrist('r')!;
          handAtHit = w.p.distanceTo(face);
        },
      }),
    ).toBe(true);
    expect(hands.syncSide()).toBe('r');
    let t = 0;
    while (hands.acting && t < 3) {
      hands.update(1 / 60, true);
      t += 1 / 60;
      // Not before the hand gets there; by the next frame after, always.
      if (t < 0.25 - 1e-6) expect(hits).toBe(0);
      else if (t > 0.25 + 1 / 60) expect(hits).toBe(1);
    }
    expect(hits).toBe(1);
    // (The wrist is the palm's length back from the palm on the cheek.)
    expect(handAtHit).toBeLessThan(0.2);
    void camera;
    expect(hands.syncSide()).toBeNull();
  });

  it('out of reach, the hand goes to arm’s length and the blow still resolves (a miss there)', async () => {
    const { hands } = await rig();
    let hits = 0;
    hands.play('jab', { target: new THREE.Vector3(0, 1.6, -4), onContact: () => hits++ });
    for (let i = 0; i < 60; i++) hands.update(1 / 60, true);
    expect(hits).toBe(1);
  });

  it('a high five is shown, not sent as an arm (the gesture itself goes as an emote)', async () => {
    const { hands } = await rig();
    hands.play('highfive');
    hands.update(0.4, true);
    expect(hands.acting).toBe(true);
    expect(hands.syncSide()).toBeNull();
  });

  it('hidden (VR, a cutscene): a move in progress lands at once, nothing shows', async () => {
    const { hands } = await rig();
    let hits = 0;
    hands.play('slap', { onContact: () => hits++ });
    hands.update(0.05, false);
    expect(hits).toBe(1);
    expect(hands.wrist('r')).toBeNull();
    expect(hands.play('slap', { onContact: () => hits++ })).toBe(false);
  });

  it('holding a glass: the right hand is round it; a slap is the left hand', async () => {
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.14), new THREE.MeshBasicMaterial());
    glass.position.set(0.1, -0.2, -0.42);
    const { hands } = await rig({ held: glass });
    hands.update(1 / 60, true);
    const w = hands.wrist('r')!;
    const g = glass.getWorldPosition(new THREE.Vector3());
    expect(w.p.distanceTo(g)).toBeLessThan(0.14);
    hands.play('slap', { target: new THREE.Vector3(0, 1.62, -0.7) });
    expect(hands.act?.side).toBe('l');
  });

  it('a throw carries the glass with the hand until it lets go', async () => {
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.14), new THREE.MeshBasicMaterial());
    glass.position.set(0.1, -0.2, -0.42);
    const { hands, camera } = await rig({ held: glass });
    const rest = glass.position.clone();
    let released: THREE.Vector3 | null = null;
    hands.play('throw', { onContact: () => (released = glass.position.clone()) });
    for (let i = 0; i < 12; i++) hands.update(1 / 60, true);
    // Wound back: up and toward you.
    expect(glass.position.y).toBeGreaterThan(rest.y + 0.05);
    while (hands.acting) hands.update(1 / 60, true);
    expect(released).not.toBeNull();
    // Let go of ahead of where it was held; and back where it was if it's still in hand.
    expect(released!.z).toBeLessThan(rest.z - 0.1);
    expect(glass.position.distanceTo(rest)).toBeLessThan(1e-6);
    void camera;
  });
});

describe('fights wait for the hand (screens)', () => {
  async function fightsWith(target: THREE.Vector3) {
    const { Person } = await import('../src/client/people');
    const { Fights } = await import('../src/client/fight/fights');
    const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8, kind: 'male_suit' };
    const p = new Person('watch', look);
    p.pos.copy(target);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.65, 0);
    camera.updateMatrixWorld(true);
    const feet = new THREE.Vector3();
    const sounds: string[] = [];
    const fights = new Fights({
      crowd: { people: [p], now: 0, add: () => null, react() {}, speak() {}, setLook() {}, randomNode: () => new THREE.Vector3() } as never,
      world: { move: (x: number, z: number, dx: number, dz: number) => [x + dx, z + dz], settle: (x: number, z: number) => [x, z], groundAt: () => 0 } as never,
      player: { feet: () => feet, inXR: false, stunned: false } as never,
      hands: { wrist: () => null } as never,
      camera,
      scene: new THREE.Scene(),
      sound: { listener: null, play: (n: string) => void sounds.push(n), playLocal: (n: string) => void sounds.push('local:' + n) } as never,
      hud: { toast() {} } as never,
      dialogue: { character: () => ({ id: 'sal', name: 'Sal', gender: 'male' }), voiceOf: () => 'el_x', voicesOf: () => ['el_x'], angryLines: () => ({ lines: [], voice: 'el_x', alt: 'el_x' }) } as never,
      crew: { buddies: [], react() {} },
      react: () => 0,
      haptic() {},
      handsBusy: () => false,
      canvas: fakeEl() as never,
    });
    const hits: string[] = [];
    const orig = fights.hitPerson.bind(fights);
    fights.hitPerson = ((...a: Parameters<typeof orig>) => {
      hits.push(a[4] ? 'slap' : 'punch');
      return orig(...a);
    }) as typeof orig;
    return { fights, p, hits, sounds };
  }

  it('no hands: a slap lands at once (as ever)', async () => {
    const { fights, hits } = await fightsWith(new THREE.Vector3(0, 0, -0.8));
    fights.deskSlap();
    expect(hits).toEqual(['slap']);
  });

  it('with hands: the slap swings at their head and lands when the hand gets there', async () => {
    const { fights, p, hits } = await fightsWith(new THREE.Vector3(0, 0, -0.8));
    let land: (() => void) | null = null;
    let aim: THREE.Vector3 | null = null;
    fights.swing = (kind, at, go) => {
      expect(kind).toBe('slap');
      aim = at?.clone() ?? null;
      land = go;
      return true;
    };
    fights.deskSlap();
    expect(hits).toEqual([]);
    expect(aim).not.toBeNull();
    // At their head (no rig here: the height of one over where they stand).
    expect(Math.hypot(aim!.x - p.pos.x, aim!.z - p.pos.z)).toBeLessThan(0.01);
    expect(aim!.y).toBeGreaterThan(1.4);
    land!();
    expect(hits).toEqual(['slap']);
  });

  it('they stepped away before the hand got there: it whiffs', async () => {
    const { fights, p, hits, sounds } = await fightsWith(new THREE.Vector3(0, 0, -0.8));
    let land: (() => void) | null = null;
    fights.swing = (_k, _a, go) => ((land = go), true);
    fights.deskSlap();
    p.pos.set(0, 0, -3);
    land!();
    expect(hits).toEqual([]);
    expect(sounds).toContain('local:whoosh');
  });

  it('punches: a jab, a hook, an uppercut (the phone’s swipe up), each at contact', async () => {
    const { fights, hits } = await fightsWith(new THREE.Vector3(0, 0, -0.9));
    const kinds: string[] = [];
    const lands: (() => void)[] = [];
    fights.swing = (kind, _a, go) => (kinds.push(kind), lands.push(go), true);
    const cool = () => ((fights as unknown as { deskCool: number }).deskCool = 0);
    fights.deskPunch();
    cool();
    fights.deskPunch(true);
    cool();
    fights.deskPunch(true, 'uppercut');
    expect(kinds).toEqual(['jab', 'hook', 'uppercut']);
    expect(hits).toEqual([]);
    for (const l of lands) l();
    expect(hits).toEqual(['punch', 'punch', 'punch']);
  });
});
