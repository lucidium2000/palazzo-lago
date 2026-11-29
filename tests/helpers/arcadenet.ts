import * as THREE from 'three';
import { installFakeDom, anything } from './arcadedom';
import { installDom, room, type Room, type Opts } from './sessionnet';
import type { Arcade } from '../../src/client/arcade/index';
import type { Session } from '../../src/client/net/session';
import { blankPad, type RawPad } from '../../src/client/arcade/types';

/**
 * The real arcade (src/client/arcade/index.ts: every cabinet and floor game)
 * on each machine of a sessionnet room, joined to that machine's real
 * Session, as main.ts joins them. Players sit at a machine's spot the way a
 * screen player does (walk onto it), and their keys are a pad the test sets.
 */

export interface ArcadePlayer {
  arcade: Arcade;
  /** What their keys/stick hold this frame (the desk pad). */
  pad: RawPad;
  toasts: string[];
  /** Stand at a point (feet), on a screen (they sit down when it's a machine's spot). */
  walkTo(x: number, z: number): void;
}

export interface ArcadeRoom {
  room: Room;
  ps: ArcadePlayer[];
  /** `n` frames of 1/60 s: the network, every session, every arcade. */
  step(n?: number): void;
}

export async function arcadeRoom(n: number, shape: 'mesh' | 'star' = 'mesh', lagFrames = 3, opts: Opts = {}): Promise<ArcadeRoom> {
  installDom();
  installFakeDom();
  const { mountArcade } = await import('../../src/client/arcade/index');
  const { ARCADE_SLOTS } = await import('../../src/client/areas/promenade');
  // Everyone starts in the middle of the arcade (near enough to see every machine).
  const mid = ARCADE_SLOTS.reduce((a, s) => a.add(s.pos), new THREE.Vector3()).divideScalar(ARCADE_SLOTS.length);
  const spots = Array.from({ length: n }, (_, i) => ({ x: mid.x + i * 0.5, z: mid.z + 1 }));
  const r = await room(spots, shape, { where: () => 'promenade', ...opts }, lagFrames);
  const ps: ArcadePlayer[] = r.ms.map((m) => {
    const toasts: string[] = [];
    const pl = m.player as unknown as Record<string, unknown> & { rig: THREE.Group; seated: { id: string; position: THREE.Vector3 } | null };
    Object.assign(pl, {
      sit(vp: { id: string; position: THREE.Vector3 }) {
        pl.seated = { id: vp.id, position: vp.position.clone() };
        pl.rig.position.copy(vp.position);
        pl.rig.updateMatrixWorld(true);
      },
      stand() {
        pl.seated = null;
      },
      lockPointer() {},
      held: false,
      anchored: false,
      stick: { x: 0, y: 0 },
    });
    const camera = (pl as unknown as { camera: THREE.Camera }).camera;
    const handle = mountArcade(new THREE.Scene(), ARCADE_SLOTS, {
      interaction: { register: (x: unknown) => x, gamepads: () => [] } as never,
      hands: { register() {}, velocity: () => new THREE.Vector3() } as never,
      player: pl as never,
      sound: { listener: { context: { state: 'suspended' } } } as never,
      bankroll: { canAfford: () => true, debit() {} } as never,
      camera,
      world: anything,
      hud: { toast: (t: string) => toasts.push(t) } as never,
      root: new THREE.Group(),
      session: () => m.session as Session as never,
      name: () => m.name,
    });
    const a = handle.debug;
    const pad = blankPad();
    // The test's keys stand in for the keyboard.
    a.desk.poll = () => ({ ...pad });
    // (No on-screen touch controls to build here: just the station you're at.)
    const desk = a.desk as unknown as { station: unknown; enter(st: unknown): void; exit(): void };
    desk.enter = (st) => {
      desk.station = st;
    };
    desk.exit = () => {
      desk.station = null;
    };
    return {
      arcade: a,
      pad,
      toasts,
      walkTo(x: number, z: number) {
        pl.seated = null;
        m.moveTo(x, z);
      },
    };
  });
  return {
    room: r,
    ps,
    step(k = 1) {
      for (let i = 0; i < k; i++) {
        r.step(1);
        for (const p of ps) p.arcade.update(1 / 60);
      }
    },
  };
}
