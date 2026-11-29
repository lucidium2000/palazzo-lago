import * as THREE from 'three';
import { RelayHub, RELAY_TICK } from '../../src/client/net/scale';
import type { Transport, Wire } from '../../src/client/net/transport';
import type { Session, SessionDeps } from '../../src/client/net/session';

/**
 * Real Sessions (net/session.ts) on a simulated network, with stand-in crowd,
 * player and HUD (the same stand-ins as tests/dapsync.test.ts), for any number
 * of players. Two shapes of network:
 *
 *  - 'mesh': every packet reaches everyone a few frames later (the claude.ai
 *    room and same-browser tabs);
 *  - 'star': the WebRTC host's relay (scale.ts RelayHub): guests send to the
 *    host, and each relay tick every guest gets one batch.
 *
 * Call `installDom()` in a beforeAll first (name tags draw on a canvas).
 */

export function installDom() {
  const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : () => {}), set: () => true });
  (globalThis as unknown as { document: unknown }).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, style: {} }),
  };
}

export function fakePerson(at: THREE.Vector3, yaw: number) {
  return { pos: at.clone(), yaw, look: { height: 1.8, kind: 'male_suit' }, moving: 0, walkPhase: 0, rig: null, cheer: 0, dabT: 0, headYaw: 0, headPitch: 0, homeYaw: yaw, seated: false, swimHead: null, seatY: 0 } as Record<string, unknown> & { pos: THREE.Vector3; cheer: number; moving: number };
}

export interface Machine {
  id: string;
  name: string;
  session: Session;
  player: { rig: THREE.Group; feet(): THREE.Vector3; seated: unknown };
  log: { toasts: string[]; said: string[]; published: { t: number; w: Wire }[] };
  /** Your tracked hands (VR) or null (a screen). */
  hands: { now: { l: THREE.Vector3 | null; r: THREE.Vector3 | null } | null };
  deliver(id: string, w: Wire | null): void;
  /** Move them (feet on the floor). */
  moveTo(x: number, z: number): void;
  /** Run after their session each frame (their games, syncs): `fn(dt)`. */
  tick: ((dt: number) => void)[];
}

export interface Opts {
  /** Which part of the resort a point is in (default: x > 100 is the pool, else the casino). */
  where?: (p: THREE.Vector3) => string;
  /** VR players (tracked hands and fingers), by index. */
  vr?: number[];
  /** Player i's crowd (default: room for everyone). `fakePerson` makes a body. */
  crowd?: (i: number) => { add(k: string, l: unknown, p: THREE.Vector3, y: number): unknown; setLook(p: unknown, l: unknown): void; react?(): void };
  /** Extra or replaced session deps for player i (a real bankroll, say). */
  deps?: (i: number) => Partial<SessionDeps>;
}

const AREA = (p: THREE.Vector3) => (p.x > 100 ? 'pool' : 'casino');

export async function machine(id: string, name: string, at: THREE.Vector3, host: boolean, publish: (w: Wire) => void, opts: Opts = {}, vr = false, index = 0, real?: Transport): Promise<Machine> {
  const { Session } = await import('../../src/client/net/session');
  const camera = new THREE.PerspectiveCamera();
  const rig = new THREE.Group();
  rig.add(camera);
  rig.position.copy(at);
  camera.position.set(0, 1.62, 0);
  rig.updateMatrixWorld(true);
  let onRemote: ((id: string, w: Wire | null) => void) | null = null;
  const log = { toasts: [] as string[], said: [] as string[], published: [] as { t: number; w: Wire }[] };
  const hands: Machine['hands'] = { now: vr ? { l: new THREE.Vector3(), r: new THREE.Vector3() } : null };
  const player = {
    camera,
    rig,
    seated: null,
    stool: null,
    feetY: 0,
    floorY: 0,
    swimming: false,
    crouch: { drop: 0 },
    inXR: vr,
    feet: () => rig.position.clone(),
  };
  const transport = real ?? { kind: 'local', code: 'TEST', self: id, publish: (w: Wire) => publish(JSON.parse(JSON.stringify(w))), onRemote: (fn: (id: string, w: Wire | null) => void) => (onRemote = fn), leave() {} };
  const where = opts.where ?? AREA;
  const session = new Session({
    transport: transport as never,
    host,
    name,
    avatar: 0,
    crowd: (opts.crowd?.(index) ?? { add: (_k: string, _l: unknown, p: THREE.Vector3, y: number) => fakePerson(p, y), setLook() {}, react() {} }) as never,
    player: player as never,
    hud: { toast: (t: string) => log.toasts.push(t), say: (who: string, t: string) => log.said.push(`${who}: ${t}`) } as never,
    scene: new THREE.Scene(),
    bankroll: { balance: 1000, onChange() {} } as never,
    cheer() {},
    listener: {} as never,
    onRoster() {},
    where: where as never,
    hands: () => (hands.now ? { l: hands.now.l?.clone() ?? null, r: hands.now.r?.clone() ?? null } : null),
    grip: () => ({ l: 0.3, r: 0.6 }),
    fingers: vr ? () => ({ l: [0.1, 0.2, 0.3, 0.4, 0.5], r: [0.5, 0.4, 0.3, 0.2, 0.1] }) : undefined,
    wrists: vr ? () => ({ l: { p: rig.position.clone().setY(1.1), q: new THREE.Quaternion() }, r: { p: rig.position.clone().setY(1.1), q: new THREE.Quaternion() } }) : undefined,
    ...(opts.deps?.(index) ?? {}),
  });
  return {
    id,
    name,
    session,
    player,
    log,
    hands,
    deliver: (from, w) => onRemote?.(from, w),
    tick: [],
    moveTo(x, z) {
      rig.position.set(x, 0, z);
      rig.updateMatrixWorld(true);
      if (hands.now) hands.now = { l: rig.position.clone().add(new THREE.Vector3(-0.3, 1.1, 0)), r: rig.position.clone().add(new THREE.Vector3(0.3, 1.1, 0)) };
    },
  };
}

export interface Room {
  ms: Machine[];
  /** Run `n` frames of 1/60 s. */
  step(n?: number): void;
  time(): number;
  /** The star's relay (null for a mesh). */
  hub: RelayHub | null;
  /** Packets delivered to each machine, by receiver id: sender ids (one entry per packet). */
  received: Map<string, string[]>;
  /** Host → guest sends (batches in a star, one per packet in a mesh). */
  sends: { n: number };
  /** A friend walks in late (a guest at `spot`); they're on the network from the next frame. */
  join(spot: { x: number; z: number }): Promise<Machine>;
  /** A friend leaves (their machine stops, and everyone hears they've gone). */
  leave(m: Machine): void;
}

/** `n` players: machine 0 hosts. `spots[i]` is where player i stands. */
export async function room(spots: { x: number; z: number }[], shape: 'mesh' | 'star' = 'mesh', opts: Opts = {}, lag = 3): Promise<Room> {
  const dt = 1 / 60;
  let frame = 0;
  const inFlight: { at: number; from: string; to: string; w: Wire | null }[] = [];
  const received = new Map<string, string[]>();
  const sends = { n: 0 };
  const hub = shape === 'star' ? new RelayHub() : null;
  const ms: Machine[] = [];
  const ids = spots.map((_s, i) => `p${i}`);
  const send = (from: string, to: string, w: Wire | null) => inFlight.push({ at: frame + lag, from, to, w });
  const publish = (from: string) => (w: Wire) => {
    const m = ms.find((x) => x.id === from);
    m?.log.published.push({ t: frame * dt, w });
    if (!hub) {
      for (const to of ids) if (to !== from && ms.some((x) => x.id === to)) send(from, to, w), sends.n++;
      return;
    }
    // Star: the host hears guests directly; everything else goes through the hub's batches.
    if (from !== ids[0]) send(from, ids[0], w);
    hub.inbound(from, w);
  };
  const add = async (i: number, spot: { x: number; z: number }) => {
    ids[i] = `p${i}`;
    const m = await machine(ids[i], `P${i}`, new THREE.Vector3(spot.x, 0, spot.z), i === 0, publish(ids[i]), opts, opts.vr?.includes(i) ?? false, i);
    ms.push(m);
    if (i > 0) hub?.add(ids[i]);
    return m;
  };
  for (let i = 0; i < spots.length; i++) await add(i, spots[i]);
  let nextTick = 0;
  const step = (n = 1) => {
    for (let k = 0; k < n; k++) {
      frame++;
      for (const m of ms) {
        m.session.update(dt);
        for (const fn of m.tick) fn(dt);
      }
      if (hub && frame * dt >= nextTick) {
        nextTick = frame * dt + RELAY_TICK;
        for (const [to, batch] of hub.tick(frame * dt)) {
          sends.n++;
          for (const r of batch) send(r.f, to, r.w);
        }
      }
      const due = inFlight.filter((p) => p.at <= frame);
      for (const p of due) {
        inFlight.splice(inFlight.indexOf(p), 1);
        const to = ms.find((x) => x.id === p.to);
        if (!to) continue;
        // A friend who left sends nothing more (what was still on its way is dropped with the connection).
        if (p.w && !ms.some((x) => x.id === p.from)) continue;
        (received.get(p.to) ?? received.set(p.to, []).get(p.to)!).push(p.from);
        to.deliver(p.from, p.w);
      }
    }
  };
  for (const m of ms) m.session.say('hi');
  step(60);
  const join = (spot: { x: number; z: number }) => add(ids.length, spot);
  const leave = (m: Machine) => {
    const i = ms.indexOf(m);
    if (i < 0) return;
    ms.splice(i, 1);
    for (let k = inFlight.length - 1; k >= 0; k--) if (inFlight[k].from === m.id || inFlight[k].to === m.id) inFlight.splice(k, 1);
    hub?.remove(m.id);
    m.session.leave();
    for (const o of ms) o.deliver(m.id, null);
  };
  return { ms, step, time: () => frame * dt, hub, received, sends, join, leave };
}
