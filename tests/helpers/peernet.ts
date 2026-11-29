import * as THREE from 'three';
import { vi } from 'vitest';
import { Star } from '../../src/client/net/star';
import { FakeBroker } from './fakepeer';
import { machine, type Machine, type Opts } from './sessionnet';

/**
 * Real Sessions on the real WebRTC star (net/star.ts: the host's relay,
 * heartbeats, host migration), over PeerJS on an in-memory broker
 * (fakepeer.ts). Call `vi.useFakeTimers()` first: the network and the
 * transports' timers run on them, one frame (1/60 s) at a time.
 */

export interface PeerMachine extends Machine {
  star: Star;
}

export interface PeerRoom {
  broker: FakeBroker;
  ms: PeerMachine[];
  /** Run `n` frames (sessions update, then the network and timers move on 1/60 s). */
  step(n?: number): Promise<void>;
  /** Run for `s` seconds. */
  run(s: number): Promise<void>;
  /** A friend walks in (joins by the code; as `id` if given: the same player coming back). */
  join(spot: { x: number; z: number }, id?: string): Promise<PeerMachine>;
  /** Close a tab (its session leaves: its PeerJS peer is destroyed, its channels close). */
  close(m: PeerMachine): void;
  /** A machine that vanished (asleep, network gone): it stops running, nothing more in or out. */
  vanish(m: PeerMachine): void;
}

const DT = 1 / 60;

/** Waits (on fake timers) for a promise that needs the network to move. */
export async function settle<T>(p: Promise<T>, maxMs = 60000): Promise<T> {
  let done = false;
  let out: T | undefined;
  let err: unknown;
  p.then(
    (v) => ((done = true), (out = v)),
    (e) => ((done = true), (err = e)),
  );
  for (let t = 0; !done && t < maxMs; t += 20) await vi.advanceTimersByTimeAsync(20);
  if (!done) throw new Error('never settled');
  if (err) throw err;
  return out as T;
}

export async function peerRoom(spots: { x: number; z: number }[], opts: Opts = {}, code = 'TEST'): Promise<PeerRoom> {
  const broker = new FakeBroker();
  const ms: PeerMachine[] = [];
  const stopped = new Set<PeerMachine>();
  let n = 0;
  const add = async (spot: { x: number; z: number }, host: boolean, id?: string) => {
    const i = n++;
    const self = id ?? `p${i}`;
    const star = await settle(Star.open(code, host, broker.factory, { self }));
    const m = (await machine(self, `P${self.slice(1)}`, new THREE.Vector3(spot.x, 0, spot.z), host, () => {}, opts, opts.vr?.includes(i) ?? false, i, star)) as PeerMachine;
    m.star = star;
    ms.push(m);
    return m;
  };
  const step = async (k = 1) => {
    for (let f = 0; f < k; f++) {
      for (const m of ms) {
        if (stopped.has(m)) continue;
        m.session.update(DT);
        for (const fn of m.tick) fn(DT);
      }
      await vi.advanceTimersByTimeAsync(1000 * DT);
    }
  };
  for (let i = 0; i < spots.length; i++) {
    await add(spots[i], i === 0);
    await step(30);
  }
  for (const m of ms) m.session.say('hi');
  await step(60);
  return {
    broker,
    ms,
    step,
    run: (s) => step(Math.round(s / DT)),
    async join(spot, id) {
      const m = await add(spot, false, id);
      return m;
    },
    close(m) {
      stopped.add(m);
      ms.splice(ms.indexOf(m), 1);
      m.session.leave();
    },
    vanish(m) {
      stopped.add(m);
      ms.splice(ms.indexOf(m), 1);
      broker.vanish((m.star as unknown as { peer: never }).peer);
    },
  };
}
