import * as THREE from 'three';
import type { Wire } from '../../src/client/net/transport';
import { RelayHub, RELAY_TICK } from '../../src/client/net/scale';
import { machine, type Machine } from './sessionnet';
import { PartySync } from '../../src/client/party/partysync';
import { CTLS, applyMix, type Ctl, type DeckMix, type DeckView, type PlatterNow } from '../../src/client/party/deckshare';
import { DeckDSP, OMEGA, Platter } from '../../src/client/party/scratch';

/**
 * The pool party on a room of real Sessions (sessionnet.ts's machines), with
 * players joining late: each machine runs the party's own share of the room
 * (partysync.ts: the room's clock, the night's plan, the decks) on a wall clock
 * of its own (skewed, as real machines' are), a stand-in for the decks (the
 * same rules as decks.ts: a hand on a control, a control taken off you let go,
 * a friend's platter followed) and the decks' real audio engine (scratch.ts
 * DeckDSP) on a test record, so what each machine would play can be compared.
 */

/** A richer stand-in for the page than sessionnet's (gradients for the beach balls' textures). */
export function installRichDom() {
  const ctx: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'canvas' ? undefined : () => ctx),
    set: () => true,
    apply: () => ctx,
  });
  (globalThis as unknown as { document: unknown }).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx, addEventListener() {}, style: {} }),
  };
}

/** The decks' stand-in (decks.ts's sharing rules, without the meshes and the hands). */
export class TestDecks implements DeckView {
  at = false;
  xf = 0;
  volA = 1;
  volB = 1;
  occupied = false;
  readonly platters = [new Platter(), new Platter()];
  readonly by: Record<Ctl, boolean> = { xf: false, volA: false, volB: false, pA: false, pB: false };
  /** Taken off me: no grabbing it back until I let go. */
  readonly blocked = new Set<Ctl>();
  private followed = [false, false];

  /** My hand lands on a control (a platter at `angle` round its spindle). */
  grab(c: Ctl, angle = 0) {
    if (this.blocked.has(c)) return false;
    this.by[c] = true;
    if (c === 'pA' || c === 'pB') this.platters[c === 'pA' ? 0 : 1].touch(angle);
    return true;
  }

  /** My hand lifts off. */
  release(c: Ctl) {
    this.by[c] = false;
    this.blocked.delete(c);
    if (c === 'pA' || c === 'pB') this.platters[c === 'pA' ? 0 : 1].release();
  }

  holding() {
    return { ...this.by };
  }

  drop(c: Ctl) {
    if (this.by[c]) this.blocked.add(c);
    this.by[c] = false;
    if (c === 'pA' || c === 'pB') this.platters[c === 'pA' ? 0 : 1].release();
  }

  setFader(id: 'xf' | 'volA' | 'volB', v: number) {
    if (!this.by[id]) this[id] = v;
  }

  follow(k: number, s: PlatterNow | null) {
    const p = this.platters[k];
    if (!s) {
      if (this.followed[k] && !this.by[k ? 'pB' : 'pA']) p.release();
      this.followed[k] = false;
      return;
    }
    this.followed[k] = true;
    p.angle = s.angle;
    p.omega = s.rate * OMEGA;
    p.held = s.held;
  }

  /** The motor and physics (decks.ts update), before the room's mix. */
  step(dt: number) {
    for (let k = 0; k < 2; k++) {
      const c: Ctl = k ? 'pB' : 'pA';
      if (this.followed[k] && !this.by[c]) continue;
      if (!this.by[c]) this.platters[k].release();
      this.platters[k].update(dt);
    }
  }
}

/** One record for the audio engine: 20 s of a ramp (its sample value says where in the record it is). */
const REC_SR = 4000;
const REC_LEN = 20;
const record = () => {
  const d = new Float32Array(REC_SR * REC_LEN);
  for (let i = 0; i < d.length; i++) d[i] = i / d.length;
  return { data: d, sr: REC_SR, loop: REC_LEN };
};

export interface PartyMachine extends Machine {
  net: PartySync;
  decks: TestDecks;
  dsp: DeckDSP;
  /** This machine's own wall clock (ms; skewed). */
  wall(): number;
  /** The room's mix this frame. */
  mix: DeckMix | null;
  /** Where the records are as this machine plays them (s: the offsets), and its own record of them. */
  off: [number, number];
  /** Per frame: [sim time, platter A angle, rate A, scratch position A (s into the record, while scratching)]. */
  trace: { t: number; angle: number; rate: number; pos: number; scratching: boolean }[];
  /** Hooks run each frame (before the Session's own update). */
  frame: ((dt: number) => void)[];
}

export interface PartyRoom {
  ms: PartyMachine[];
  step(n?: number): void;
  time(): number;
  /** A late joiner (machine i of `spots` order continues): `before` runs on its own before it connects. */
  join(spot: { x: number; z: number }, skewMs: number, before?: (m: PartyMachine) => void): Promise<PartyMachine>;
  hub: RelayHub | null;
}

const DT = 1 / 60;
const OUT_SR = 4000;

/** `spots[i]`: where player i stands; `skews[i]`: how far their wall clock is off (ms). Machine 0 hosts. */
export async function partyRoom(spots: { x: number; z: number }[], skews: number[], shape: 'mesh' | 'star' = 'mesh', lag = 3): Promise<PartyRoom> {
  let frame = 0;
  const T0 = 1_800_000_000_000;
  const inFlight: { at: number; from: string; to: string; w: Wire | null }[] = [];
  const hub = shape === 'star' ? new RelayHub() : null;
  const ms: PartyMachine[] = [];
  const live = new Set<string>();
  const send = (from: string, to: string, w: Wire | null) => inFlight.push({ at: frame + lag, from, to, w });
  const publish = (from: string) => (w: Wire) => {
    if (!live.has(from)) return;
    if (!hub) {
      for (const m of ms) if (m.id !== from && live.has(m.id)) send(from, m.id, w);
      return;
    }
    if (from !== ms[0].id) send(from, ms[0].id, w);
    hub.inbound(from, w);
  };
  const make = async (i: number, at: { x: number; z: number }, skew: number) => {
    const id = `p${i}`;
    const base = await machine(id, `P${i}`, new THREE.Vector3(at.x, 0, at.z), i === 0, publish(id), { where: (p) => (p.x > 20 && p.z < 0 ? 'pool' : 'casino') });
    const wall = () => T0 + frame * DT * 1000 + skew;
    const net = new PartySync(wall);
    net.connect(base.session);
    const decks = new TestDecks();
    const dsp = new DeckDSP(OUT_SR);
    dsp.recs = [record(), record()];
    const m: PartyMachine = Object.assign(base, { net, decks, dsp, wall, mix: null, off: [0, 0] as [number, number], trace: [], frame: [] });
    base.session.extraState = () => net.fields();
    const out = new Float32Array(Math.ceil(OUT_SR * DT) + 2);
    let synced = NaN;
    m.frame.push((dt) => {
      net.hear(dt);
      const D = m.decks;
      D.step(dt);
      const P = D.platters;
      const mix = (m.mix = net.decks(dt, { at: D.at, xf: D.xf, volA: D.volA, volB: D.volB, off: [m.off[0], m.off[1]], holding: D.holding(), platters: [0, 1].map((k) => ({ angle: P[k].angle, rate: P[k].rate, held: P[k].held })) as [PlatterNow, PlatterNow] }));
      applyMix(D, mix);
      // The audio engine on the room's clock (re-lined up when the clock moves, as party/index.ts does).
      const now = net.now();
      if (!(Math.abs(net.room.offset - synced) <= 20)) {
        synced = net.room.offset;
        dsp.t0 = frame * DT;
        dsp.w0 = now;
      }
      for (let k = 0; k < 2; k++) if (!net.share.isMine(k ? 'pB' : 'pA')) m.off[k] = mix.off[k];
      for (let k = 0; k < 2; k++) if (Math.abs(dsp.off[k] - m.off[k]) > 1e-6 && !(net.share.isMine(k ? 'pB' : 'pA') && D.at)) dsp.setOffset(k, m.off[k]);
      dsp.params = { rateA: P[0].rate, rateB: P[1].rate, holdA: P[0].held ? 1 : 0, holdB: P[1].held ? 1 : 0, xf: mix.xf, volA: mix.volA, volB: mix.volB, lagA: mix.follow[0]?.lag ?? 0, lagB: mix.follow[1]?.lag ?? 0 };
      const n = Math.round(OUT_SR * dt);
      dsp.process(out, n, frame * DT);
      if (dsp.changed) {
        dsp.changed = false;
        for (let k = 0; k < 2; k++) if (D.at && net.share.isMine(k ? 'pB' : 'pA')) m.off[k] = dsp.off[k];
      }
      const D0 = dsp.decks[0];
      m.trace.push({ t: frame * DT, angle: P[0].angle, rate: P[0].rate, pos: D0.pos, scratching: D0.scratch });
    });
    return m;
  };
  for (let i = 0; i < spots.length; i++) {
    const m = await make(i, spots[i], skews[i] ?? 0);
    ms.push(m);
    live.add(m.id);
    if (i > 0) hub?.add(m.id);
  }
  let nextTick = 0;
  const step = (n = 1) => {
    for (let k = 0; k < n; k++) {
      frame++;
      for (const m of ms) {
        for (const f of m.frame) f(DT);
        if (live.has(m.id)) m.session.update(DT);
      }
      if (hub && frame * DT >= nextTick) {
        nextTick = frame * DT + RELAY_TICK;
        for (const [to, batch] of hub.tick(frame * DT)) for (const r of batch) send(r.f, to, r.w);
      }
      const due = inFlight.filter((p) => p.at <= frame);
      for (const p of due) {
        inFlight.splice(inFlight.indexOf(p), 1);
        const to = ms.find((x) => x.id === p.to);
        if (to && live.has(to.id)) to.deliver(p.from, p.w);
      }
    }
  };
  step(60);
  return {
    ms,
    step,
    time: () => frame * DT,
    hub,
    async join(spot, skew, before) {
      const m = await make(ms.length, spot, skew);
      ms.push(m);
      before?.(m);
      live.add(m.id);
      hub?.add(m.id);
      return m;
    },
  };
}

export { CTLS };
