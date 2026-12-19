import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { DapCue } from '../src/client/dap';
import type { Wire } from '../src/client/net/transport';

/**
 * A phone player's slap, as their friend sees it: while the hand acts it out
 * (fphands.ts) its wrist goes over the network like a VR player's hand does,
 * so the friend's avatar of them swings its arm to the same spot; at rest
 * nothing is sent and the avatar's own arms hang as ever. (Two real Sessions
 * back to back, as tests/dapsync.test.ts; a stand-in hand model.)
 */

vi.mock('../src/client/posedhand', () => {
  class PosedHand {
    readonly root = new THREE.Group();
    readonly holder = new THREE.Group();
    ready = true;
    constructor(readonly side: 'left' | 'right') {
      this.root.add(this.holder);
    }
    joint(name: string) {
      const at: Record<string, [number, number, number]> = {
        wrist: [0, 0, 0],
        'middle-finger-phalanx-proximal': [0, 0, -0.09],
        'index-finger-phalanx-proximal': [this.side === 'right' ? -0.025 : 0.025, 0, -0.085],
        'pinky-finger-phalanx-proximal': [this.side === 'right' ? 0.03 : -0.03, 0, -0.075],
      };
      const p = at[name];
      return p ? { p: new THREE.Vector3(...p), q: new THREE.Quaternion() } : undefined;
    }
    setPose() {}
    setColor() {}
    placeByWrist() {}
    set visible(v: boolean) {
      this.root.visible = v;
    }
    get visible() {
      return this.root.visible;
    }
  }
  return { PosedHand, skinTone: () => null, CURL: {}, GRIP_HOLD: {} };
});

beforeAll(() => {
  // Name tags draw on a canvas: a do-nothing 2D context is enough here.
  const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : () => {}), set: () => true });
  (globalThis as unknown as { document: unknown }).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, style: {} }),
  };
});

type Hands = { l: THREE.Vector3 | null; r: THREE.Vector3 | null };

function fakePerson(at: THREE.Vector3, yaw: number) {
  return { pos: at.clone(), yaw, look: { height: 1.8, kind: 'male_suit' }, moving: 0, walkPhase: 0, rig: null, cheer: 0, dabT: 0, headYaw: 0, headPitch: 0, homeYaw: yaw, seated: false, swimHead: null, seatY: 0 } as Record<string, unknown> & { pos: THREE.Vector3; cheer: number };
}

/** One player's machine: a Session and what it did. */
async function machine(name: string, at: THREE.Vector3, facing: number, link: { out: Wire[][]; self: string }, host: boolean) {
  const { Session } = await import('../src/client/net/session');
  const camera = new THREE.PerspectiveCamera();
  const rig = new THREE.Group();
  rig.add(camera);
  rig.position.copy(at);
  camera.position.set(0, 1.62, 0);
  // Camera looks down −z: face heading `facing` (atan2(dx, dz)).
  rig.rotation.y = facing + Math.PI;
  rig.updateMatrixWorld(true);
  let onRemote: ((id: string, w: Wire | null) => void) | null = null;
  const log = { cues: [] as DapCue[], buzz: [] as string[], toasts: [] as string[], gest: [] as string[] };
  const hands: { now: Hands | null; grip: { l: number; r: number } } = { now: null, grip: { l: 0, r: 0 } };
  const player = {
    camera,
    rig,
    seated: null,
    stool: null,
    feetY: at.y,
    floorY: at.y,
    swimming: false,
    crouch: { drop: 0 },
    inXR: false,
    feet: () => rig.position.clone(),
  };
  const transport = {
    kind: 'local',
    code: 'TEST',
    self: link.self,
    publish: (w: Wire) => link.out.push([JSON.parse(JSON.stringify(w))]),
    onRemote: (fn: (id: string, w: Wire | null) => void) => (onRemote = fn),
    leave() {},
  };
  const session = new Session({
    transport: transport as never,
    host,
    name,
    avatar: host ? 0 : 1,
    crowd: { add: (_k: string, _l: unknown, p: THREE.Vector3, y: number) => fakePerson(p, y), setLook() {}, react() {} } as never,
    player: player as never,
    hud: { toast: (t: string) => log.toasts.push(t), say() {} } as never,
    scene: new THREE.Scene(),
    bankroll: { balance: 1000, onChange() {} } as never,
    cheer() {},
    listener: {} as never,
    onRoster() {},
    hands: () => hands.now,
    grip: () => hands.grip,
    haptic: (side, s, ms) => log.buzz.push(`${side}:${s}:${ms}`),
    dapCue: (c) => log.cues.push(c),
  });
  const emit = session.emit.bind(session);
  session.emit = (k: string, d?: unknown) => {
    if (k === 'gest') log.gest.push(String((d as { k: string }).k));
    emit(k, d);
  };
  return { session, player, log, hands, deliver: (id: string, w: Wire | null) => onRemote?.(id, w) };
}

/** Machines in a room (A, B, and C when `third` is given), packets taking `lag` frames. A and B face each other `gap` m apart. */
async function room(gap = 1.0, lag = 6, third?: THREE.Vector3, before?: () => void) {
  const outs: Record<string, Wire[][]> = { A: [], B: [], C: [] };
  const A = await machine('Ana', new THREE.Vector3(0, 0, 0), 0, { out: outs.A, self: 'A' }, true);
  const B = await machine('Ben', new THREE.Vector3(0, 0, gap), Math.PI, { out: outs.B, self: 'B' }, false);
  const C = third ? await machine('Cal', third, 0, { out: outs.C, self: 'C' }, false) : null;
  const all: Record<string, Awaited<ReturnType<typeof machine>>> = { A, B, ...(C ? { C } : {}) };
  const inFlight: { at: number; from: string; to: string; w: Wire }[] = [];
  let frame = 0;
  const dt = 1 / 60;
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      frame++;
      before?.();
      for (const m of Object.values(all)) m.session.update(dt);
      for (const from of Object.keys(all))
        for (const [w] of outs[from].splice(0)) for (const to of Object.keys(all)) if (to !== from) inFlight.push({ at: frame + lag, from, to, w });
      const due = inFlight.filter((p) => p.at <= frame);
      for (const p of due) {
        inFlight.splice(inFlight.indexOf(p), 1);
        all[p.to].deliver(p.from, p.w);
      }
    }
  };
  // Say hello (each publishes once things change; nudge everyone).
  for (const m of Object.values(all)) m.session.say('hi');
  step(30);
  return { A, B, C, step, dt };
}


const remoteOf = (s: unknown) => [...(s as { remotes: Map<string, { hands: { l: THREE.Vector3 | null; r: THREE.Vector3 | null }; wrists: { l: unknown; r: unknown } }> }).remotes.values()][0];

describe('a phone player\'s hands, as friends see them', () => {
  it('the slap\'s hand goes over the wire while it swings, and nothing at rest', async () => {
    const { FpHands } = await import('../src/client/fphands');
    let fp: InstanceType<typeof FpHands> | null = null;
    let A: Awaited<ReturnType<typeof machine>> | null = null;
    const seen: (THREE.Vector3 | null)[] = [];
    const r = await room(0.9, 3, undefined, () => {
      if (!fp || !A) return;
      fp.update(1 / 60, true);
      A.hands.now = fp.syncHands();
    });
    A = r.A;
    const scene = new THREE.Scene();
    scene.add(A.player.rig);
    A.player.rig.updateMatrixWorld(true);
    fp = new FpHands({ camera: A.player.camera, scene, held: () => null, speed: () => 0, guard: () => false });
    fp.enabled = true;
    r.step(20);
    // At rest: B's avatar of A has no tracked hands.
    expect(remoteOf(r.B.session).hands.r).toBeNull();
    expect(remoteOf(r.B.session).hands.l).toBeNull();
    // A slaps B's face (B stands 0.9 m ahead).
    const face = new THREE.Vector3(0, 1.6, 0.9);
    let landed = false;
    fp.play('slap', { target: face, onContact: () => (landed = true) });
    for (let i = 0; i < 40; i++) {
      r.step(1);
      seen.push(remoteOf(r.B.session).hands.r?.clone() ?? null);
    }
    expect(landed).toBe(true);
    // B saw A's right hand come up to their face during the swing.
    const near = seen.filter((v): v is THREE.Vector3 => !!v).map((v) => v.distanceTo(face));
    expect(near.length).toBeGreaterThan(5);
    expect(Math.min(...near)).toBeLessThan(0.25);
    // And let go of again once it's over.
    r.step(40);
    expect(remoteOf(r.B.session).hands.r).toBeNull();
  });
});
