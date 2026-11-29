import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_PLAYERS, PLAYER_COLORS } from '../src/client/net/party';
import { coarseState, FAR_INTERVAL, Glide, isNear, opusVoiceSdp, pickVoicePeers, RelayHub, sendPlan, VOICE_CAP, type VoiceCandidate } from '../src/client/net/scale';
import { pickSeat, seatsFullMessage } from '../src/client/net/seats';
import { PAUSE_DROP, Voice } from '../src/client/net/voice';
import { LaneGame, MAX_PLAYERS as LANE_MAX } from '../src/client/bowling/score';
import { djController } from '../src/client/party/djcrowd';
import type { PlayerState, Wire } from '../src/client/net/transport';
import { installDom, room, type Machine } from './helpers/sessionnet';

/**
 * Eight players in one room: the door, colours, events reaching everyone, the
 * WebRTC host's batched relay, thinner updates for far friends (and smooth
 * avatars at that rate), who keeps a voice call with whom, and full tables.
 * The room tests run real Sessions over a simulated network (helpers/sessionnet.ts).
 */

// --- A stand-in WebRTC peer connection (voice) ------------------------------------------

interface FakeSender {
  track: unknown;
  params: { encodings: { maxBitrate?: number }[] };
  replaceTrack(t: unknown): Promise<void>;
  getParameters(): { encodings: { maxBitrate?: number }[] };
  setParameters(p: { encodings: { maxBitrate?: number }[] }): Promise<void>;
}
const SDP = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n';
class FakePC {
  static made = 0;
  senders: FakeSender[] = [];
  localDescription: { type: string; sdp: string } | null = null;
  signalingState = 'stable';
  iceGatheringState = 'complete';
  connectionState = 'new';
  closed = false;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  constructor() {
    FakePC.made++;
  }
  addTrack(t: unknown) {
    const s: FakeSender = {
      track: t,
      params: { encodings: [{}] },
      replaceTrack(x) {
        this.track = x;
        return Promise.resolve();
      },
      getParameters() {
        return this.params;
      },
      setParameters(p) {
        this.params = p;
        return Promise.resolve();
      },
    };
    this.senders.push(s);
    return s;
  }
  addTransceiver() {}
  getSenders() {
    return this.senders;
  }
  async createOffer() {
    return { type: 'offer', sdp: SDP };
  }
  async createAnswer() {
    return { type: 'answer', sdp: SDP };
  }
  async setLocalDescription(d: { type: string; sdp: string }) {
    this.localDescription = d;
    if (d.type === 'offer') this.signalingState = 'have-local-offer';
  }
  async setRemoteDescription() {}
  addEventListener() {}
  removeEventListener() {}
  close() {
    this.closed = true;
  }
}
const mic = () => {
  const track = { enabled: true, stop() {} };
  return { track, stream: { getAudioTracks: () => [track], getTracks: () => [track] } };
};
/** Voice switched on without asking for a real microphone. */
function fakeVoiceOn(v: Voice) {
  const m = mic();
  (v as unknown as { stream: unknown }).stream = m.stream;
  v.enabled = true;
  return m.track;
}

let savedPC: unknown;
beforeAll(() => {
  installDom();
  savedPC = (globalThis as Record<string, unknown>).RTCPeerConnection;
  (globalThis as Record<string, unknown>).RTCPeerConnection = FakePC;
});
afterAll(() => {
  (globalThis as Record<string, unknown>).RTCPeerConnection = savedPC;
});

const flushAsync = () => new Promise((r) => setTimeout(r, 15));
const remoteOf = (m: Machine, id: string) => m.session.friendList().find((f) => f.id === id)!;

/** Four friends round a table, four more each on their own across the resort. */
const SPREAD = [
  { x: 0, z: 0 },
  { x: 1.5, z: 0 },
  { x: 0, z: 1.5 },
  { x: 1.5, z: 1.5 },
  { x: 40, z: 0 },
  { x: -40, z: 0 },
  { x: 0, z: 40 },
  { x: 0, z: -40 },
];

/** Everyone strolls a little each frame (so states change and get sent). */
function stroll(ms: Machine[], t: number) {
  ms.forEach((m, i) => m.moveTo(SPREAD[i].x + Math.sin(t * 0.8 + i) * 0.5, SPREAD[i].z + 1.4 * ((t * 0.5) % 1)));
}

// ---------------------------------------------------------------------------

describe('eight players: colours', () => {
  it('eight distinct, readable colours, the first four as they were', () => {
    expect(MAX_PLAYERS).toBe(8);
    expect(PLAYER_COLORS.length).toBe(MAX_PLAYERS);
    expect(PLAYER_COLORS.slice(0, 4)).toEqual([0xffc94a, 0x2fd8ff, 0xff6ad5, 0xa6ff4a]);
    const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const rgb = (h: number) => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map(lin);
    const lum = (h: number) => {
      const [r, g, b] = rgb(h);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const lab = (h: number) => {
      const [r, g, b] = rgb(h);
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047),
        Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b),
        Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
      return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
    };
    // Readable on the dark tag and board backings (WCAG AA for text: 4.5:1).
    const dark = lum(0x140c08);
    for (const c of PLAYER_COLORS) expect((lum(c) + 0.05) / (dark + 0.05)).toBeGreaterThan(4.5);
    // Clearly different from each other (CIELAB distance), in the dark and in the pool's daylight.
    for (let i = 0; i < 8; i++)
      for (let j = i + 1; j < 8; j++) {
        const a = lab(PLAYER_COLORS[i]),
          b = lab(PLAYER_COLORS[j]);
        expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(30);
      }
  });
});

describe('eight players in one room (real sessions, simulated network)', () => {
  it('everyone joins, gets their own slot and colour, and a ninth is kept out', async () => {
    const r = await room(SPREAD);
    r.step(90);
    for (const m of r.ms) expect(m.session.friends.length).toBe(7);
    const slots = r.ms.map((m) => m.session.slot);
    expect(slots[0]).toBe(0);
    expect([...slots].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(r.ms.map((m) => m.session.color)).size).toBe(8);
    // Everyone agrees on everyone's colour (the scoreboard, the name tags).
    const colours = (m: Machine) => Object.fromEntries(m.session.scoreboard().map((row) => [row.id, row.color]));
    const ref = colours(r.ms[0]);
    for (const m of r.ms) expect(colours(m)).toEqual(ref);
    expect(r.ms[0].session.scoreboard().length).toBe(8);
    // A ninth player's packets (a transport that let one in by mistake) don't make a ninth avatar.
    r.ms[0].deliver('p8', { s: { name: 'Nine', host: false, look: 0, x: 0, z: 0, yaw: 0, pitch: 0, moving: 0, seat: null, chips: 0 }, e: [] });
    expect(r.ms[0].session.friends.length).toBe(7);
    expect(r.ms[0].session.friends).not.toContain('Nine');
  });

  for (const shape of ['mesh', 'star'] as const) {
    it(`every event reaches all seven friends, near or far (${shape})`, async () => {
      const r = await room(SPREAD, shape);
      r.ms.forEach((m, i) => m.session.say(`hello from ${i}`));
      for (let f = 0; f < 60; f++) {
        stroll(r.ms, r.time());
        r.step();
      }
      r.ms.forEach((m, i) => {
        const heard = m.log.said.filter((s) => s.includes('hello from') && !s.startsWith(`P${i}:`));
        expect(heard.length).toBe(7);
        for (let j = 0; j < 8; j++) if (j !== i) expect(heard).toContain(`P${j}: hello from ${j}`);
      });
    });
  }

  it('far friends get ~3 Hz without hand detail; near ones the full rate with every finger', async () => {
    const r = await room(SPREAD, 'mesh', { vr: [1, 5] });
    for (let f = 0; f < 60 * 4; f++) {
      stroll(r.ms, r.time());
      r.step();
    }
    const near = r.ms[1],
      far = r.ms[5];
    expect(near.session.rates.near.sort()).toEqual(['p0', 'p2', 'p3']);
    expect(far.session.rates).toEqual({ near: [], coarse: true });
    const last3 = (m: Machine) => m.log.published.filter((p) => p.t > r.time() - 3);
    const farRate = last3(far).length / 3;
    const nearRate = last3(near).length / 3;
    expect(farRate).toBeGreaterThan(2);
    expect(farRate).toBeLessThan(1 / FAR_INTERVAL + 0.7);
    expect(nearRate).toBeGreaterThan(8);
    // The far player's packets carry no finger curls, grip or wrist poses; the near one's do.
    for (const p of last3(far)) for (const k of ['lf', 'rf', 'lw', 'rw', 'lg', 'rg']) expect(p.w.s).not.toHaveProperty(k);
    expect(last3(near).every((p) => typeof p.w.s.lf === 'string' && Array.isArray(p.w.s.lw))).toBe(true);
    // Their hands are still there (the arms point the right way), just not the fingers.
    expect(last3(far).every((p) => Array.isArray(p.w.s.lh))).toBe(true);
  });

  it('the host relays in batches: one packet per guest per tick, far pairs thinned and coarse', async () => {
    const r = await room(SPREAD, 'star', { vr: [1, 2] });
    const hub = r.hub!;
    const before = { ...hub.stats };
    const got = new Map<string, number>();
    const startLen = new Map(r.ms.map((m) => [m.id, r.received.get(m.id)?.length ?? 0]));
    const ticks = Math.round(3 / 0.05);
    for (let f = 0; f < 180; f++) {
      stroll(r.ms, r.time());
      r.step();
    }
    const batches = hub.stats.batches - before.batches;
    const relayed = hub.stats.relayed - before.relayed;
    // At most one batch per guest per tick, each carrying several friends' states.
    expect(batches).toBeLessThanOrEqual(7 * (ticks + 1));
    expect(relayed / batches).toBeGreaterThan(1.5);
    expect(hub.stats.coarse).toBeGreaterThan(0);
    expect(hub.stats.held).toBeGreaterThan(0);
    for (const m of r.ms) got.set(m.id, (r.received.get(m.id) ?? []).slice(startLen.get(m.id)).length);
    // p1 (in the group, VR) as heard by p2 (beside them) and by p5 (40 m off).
    const from = (to: string, f: string) => (r.received.get(to) ?? []).slice(startLen.get(to)).filter((x) => x === f).length / 3;
    expect(from('p2', 'p1')).toBeGreaterThan(8);
    expect(from('p5', 'p1')).toBeGreaterThan(2);
    expect(from('p5', 'p1')).toBeLessThan(4.5);
    // What reaches p5 from p1 has no finger detail; what reaches p2 does.
    expect(remoteOf(r.ms[5], 'p1').state.lf).toBeUndefined();
    expect(typeof remoteOf(r.ms[2], 'p1').state.lf).toBe('string');
  });

  it('a far friend at ~3 Hz still walks smoothly on your screen (no hops, no backing up)', async () => {
    const r = await room(SPREAD);
    const walker = r.ms[5];
    const seen: THREE.Vector3[] = [];
    for (let f = 0; f < 60 * 4; f++) {
      const t = r.time();
      walker.moveTo(-40 + 1.4 * t, 0);
      r.step();
      if (f > 60) seen.push(remoteOf(r.ms[0], 'p5').person!.pos.clone());
    }
    expect(r.ms[5].session.rates.coarse).toBe(true);
    let maxStep = 0;
    for (let i = 1; i < seen.length; i++) {
      const dx = seen[i].x - seen[i - 1].x;
      expect(dx).toBeGreaterThan(-1e-3);
      maxStep = Math.max(maxStep, Math.hypot(dx, seen[i].z - seen[i - 1].z));
    }
    // 1.4 m/s is 0.023 m a frame: steady, never a 0.47 m jump every third of a second.
    expect(maxStep).toBeLessThan(0.06);
    // And it keeps up (a beat behind, no more).
    expect(walker.player.feet().x - seen[seen.length - 1].x).toBeLessThan(1.4 * 0.6);
  });

  it('voice: calls only with the nearest five in hearing range, plus the stage mic', async () => {
    // Seven friends in a line 2..14 m away, all in the casino, everyone's voice on.
    const line = [{ x: 0, z: 0 }, ...[2, 4, 6, 8, 10, 12, 14].map((d) => ({ x: d, z: 0 }))];
    const r = await room(line);
    for (const m of r.ms) fakeVoiceOn(m.session.voice);
    r.step(90);
    await flushAsync();
    const me = r.ms[0].session.voice;
    expect([...me.allowed!].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    // p0 places the calls (the smaller id): only to those five.
    expect(me.calls.map((c) => c.id).sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    // p7 gets up on the stage mic: everyone keeps a call with them, whatever the distance.
    const p7 = r.ms[7].session;
    p7.extraState = () => ({ onMic: true });
    // p2 wanders off to the far end of the floor.
    r.ms[2].moveTo(60, 0);
    r.step(90);
    await flushAsync();
    expect([...me.allowed!].sort()).toEqual(['p1', 'p3', 'p4', 'p5', 'p6', 'p7']);
    expect(me.calls.find((c) => c.id === 'p2')?.paused).toBe(true);
    // On the mic yourself, the whole room hears you.
    expect(p7.voice.allowed!.size).toBe(7);
    // Paused long enough, the call's hung up on both sides.
    me.tick(r.time() + PAUSE_DROP + 1);
    expect(me.calls.find((c) => c.id === 'p2')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

describe('the relay hub', () => {
  const st = (x: number, extra: Partial<PlayerState> = {}): PlayerState => ({ name: 'x', host: false, look: 0, x, z: 0, yaw: 0, pitch: 0, moving: 0, seat: null, chips: 0, lf: '55555', lw: [0, 1, 0, 0, 0, 0, 1], lh: [0, 1, 0], ...extra });
  const w = (x: number, e: Wire['e'] = [], extra: Partial<PlayerState> = {}): Wire => ({ s: st(x, extra), e });

  it('one batch per guest per tick, the latest state only, far ones thinned and coarse', () => {
    const hub = new RelayHub();
    for (const g of ['b', 'c', 'd']) hub.add(g);
    hub.inbound('a', w(0));
    hub.inbound('b', w(1));
    hub.inbound('c', w(2));
    hub.inbound('d', w(60));
    // Three packets from b in one tick: only the last goes.
    hub.inbound('b', w(1.1));
    hub.inbound('b', w(1.2));
    let out = hub.tick(0);
    expect([...out.keys()].sort()).toEqual(['b', 'c', 'd']);
    const toC = out.get('c')!;
    expect(toC.map((x) => x.f).sort()).toEqual(['a', 'b', 'd']);
    expect(toC.find((x) => x.f === 'b')!.w!.s.x).toBe(1.2);
    // d is 60 m away: what c gets of d is coarse; of b (near), every finger.
    expect(toC.find((x) => x.f === 'd')!.w!.s.lf).toBeUndefined();
    expect(toC.find((x) => x.f === 'b')!.w!.s.lf).toBe('55555');
    // Next tick: b moved again (near: goes), d moved (far: held for a third of a second).
    hub.inbound('b', w(1.3));
    hub.inbound('d', w(60.1));
    out = hub.tick(0.05);
    expect(out.get('c')!.map((x) => x.f)).toEqual(['b']);
    // A new event from d goes at once, far or not.
    hub.inbound('d', w(60.2, [{ n: 1, k: 'say', d: { t: 'hi' } }]));
    out = hub.tick(0.1);
    expect(out.get('c')!.map((x) => x.f)).toEqual(['d']);
    expect(out.get('c')![0].w!.e.length).toBe(1);
    // d at the DJ decks: the full rate, every detail, far or not.
    hub.inbound('d', w(60.3, [{ n: 1, k: 'say', d: { t: 'hi' } }], { dj: [1, 2, 3] }));
    out = hub.tick(0.15);
    expect(out.get('c')![0].w!.s.lf).toBe('55555');
    // After a third of a second a far plain state goes again.
    hub.inbound('d', w(60.4));
    expect(hub.tick(0.2).get('c')).toBeUndefined();
    expect(hub.tick(0.5).get('c')!.map((x) => x.f)).toEqual(['d']);
    // b leaves: everyone hears at the next tick.
    hub.remove('b');
    out = hub.tick(0.55);
    expect(out.get('c')).toEqual([{ f: 'b', w: null }]);
    expect(out.get('d')).toEqual([{ f: 'b', w: null }]);
  });

  it('coarse states keep where the hands are, drop the fingers and wrists', () => {
    const c = coarseState(st(0, { rf: '11111', lg: 0.5, rg: 0.2, rw: [1, 1, 1, 0, 0, 0, 1], rh: [1, 1, 1] }));
    for (const k of ['lf', 'rf', 'lg', 'rg', 'lw', 'rw']) expect(c).not.toHaveProperty(k);
    expect(c.lh).toEqual([0, 1, 0]);
    expect(c.rh).toEqual([1, 1, 1]);
  });

  it('near: same area, same floor, within 15 m (18 m to stop being near)', () => {
    expect(isNear({ x: 0, z: 0 }, { x: 14, z: 0 })).toBe(true);
    expect(isNear({ x: 0, z: 0 }, { x: 16, z: 0 })).toBe(false);
    expect(isNear({ x: 0, z: 0 }, { x: 16, z: 0 }, true)).toBe(true);
    expect(isNear({ x: 0, z: 0, area: 'casino' }, { x: 3, z: 0, area: 'pool' })).toBe(false);
    expect(isNear({ x: 0, z: 0, y: 0 }, { x: 3, z: 0, y: 12 })).toBe(false);
    expect(sendPlan(0, 7, false, true)).toEqual({ interval: FAR_INTERVAL, coarse: true });
    expect(sendPlan(0, 7, true, true).coarse).toBe(false);
    expect(sendPlan(2, 7, false, false).interval).toBeCloseTo(0.115);
  });
});

describe('smooth avatars at any rate', () => {
  it('plays a 3 Hz walk back steadily, a beat behind', () => {
    const g = new Glide();
    const out: number[] = [];
    for (let f = 0; f <= 60 * 4; f++) {
      const t = f / 60;
      if (f % 20 === 0) g.push(t, 1.4 * t, 0, 0);
      const p = g.at(t);
      if (f > 30) out.push(p!.x);
    }
    expect(g.gap).toBeCloseTo(1 / 3, 1);
    for (let i = 1; i < out.length; i++) {
      expect(out[i] - out[i - 1]).toBeGreaterThanOrEqual(-1e-9);
      expect(out[i] - out[i - 1]).toBeLessThan(0.05);
    }
    expect(g.speed).toBeCloseTo(1.4, 1);
  });

  it('snaps on a long jump (go to a friend)', () => {
    const g = new Glide();
    g.push(0, 0, 0, 0);
    g.push(0.1, 0.1, 0, 0);
    g.push(0.2, 30, 0, 0);
    expect(g.at(0.25)!.x).toBe(30);
  });
});

describe('voice calls in a full room', () => {
  const cand = (id: string, x: number, extra: Partial<VoiceCandidate> = {}): VoiceCandidate => ({ id, x, z: 0, on: true, area: 'casino', ...extra });
  const me = { x: 0, z: 0, area: 'casino' };

  it('the nearest five within 25 m, same area, voice on', () => {
    const fr = [cand('a', 3), cand('b', 22), cand('c', 7), cand('d', 26), cand('e', 1), cand('f', 9, { on: false }), cand('g', 12), cand('h', 2, { area: 'pool' }), cand('i', 15)];
    const s = pickVoicePeers(me, fr, new Set());
    expect(s.size).toBe(VOICE_CAP);
    expect([...s].sort()).toEqual(['a', 'c', 'e', 'g', 'i']);
  });

  it('keeps a call to 30 m and over a newcomer a little nearer; the stage mic always', () => {
    const prev = new Set(['a', 'b', 'c', 'd', 'e']);
    const fr = [cand('a', 27), cand('b', 5), cand('c', 6), cand('d', 7), cand('e', 8), cand('n', 7.5), cand('m', 80, { mic: true, area: 'pool' })];
    // (Four calls at most here: e, already live at 8 m, keeps its place over n, new at 7.5 m.)
    const s = pickVoicePeers(me, fr, prev, { cap: 4 });
    expect([...s].sort()).toEqual(['b', 'c', 'd', 'e', 'm']);
    expect(pickVoicePeers(me, [cand('a', 29)], prev).has('a')).toBe(true);
    expect(pickVoicePeers(me, [cand('a', 31)], prev).has('a')).toBe(false);
    // On the mic myself: everyone with voice on.
    expect(pickVoicePeers(me, fr, prev, { onMic: true }).size).toBe(7);
  });

  it('a Voice places calls only to the allowed, pauses the rest and asks for 24 kbps mono', async () => {
    const sent: { k: string; d: Record<string, unknown> }[] = [];
    const v = new Voice((k, d) => sent.push({ k, d: d as Record<string, unknown> }), {} as never, new THREE.Scene(), 'a');
    const track = fakeVoiceOn(v);
    v.setAllowed(new Set(['b', 'c']));
    for (const id of 'bcdefgh') v.sync(id, true);
    await flushAsync();
    expect(v.calls.map((c) => c.id).sort()).toEqual(['b', 'c']);
    const offers = sent.filter((m) => m.k === 'vsig' && m.d.type === 'offer');
    expect(offers.map((m) => m.d.to).sort()).toEqual(['b', 'c']);
    expect(String(offers[0].d.s)).toContain('maxaveragebitrate=24000');
    expect(String(offers[0].d.s)).toContain('stereo=0');
    const pcOf = (id: string) => (v as unknown as { links: Map<string, { pc: FakePC }> }).links.get(id)!.pc;
    expect(pcOf('b').senders[0].params.encodings[0].maxBitrate).toBe(24000);
    // b walks off, d comes near: b's call pauses (the mic comes off it), d's is placed.
    v.tick(10);
    v.setAllowed(new Set(['c', 'd']));
    await flushAsync();
    expect(pcOf('b').senders[0].track).toBeNull();
    expect(pcOf('c').senders[0].track).toBe(track);
    expect(v.calls.map((c) => c.id).sort()).toEqual(['b', 'c', 'd']);
    // b back in range before long: resumed, same call.
    v.setAllowed(new Set(['b', 'c', 'd']));
    await flushAsync();
    expect(pcOf('b').senders[0].track).toBe(track);
    // Push-to-talk still works on every live call (it's the one mic track).
    v.setMuted(true);
    expect(track.enabled).toBe(false);
    v.setMuted(false);
    // Out of range again and paused too long: hung up, and b is told.
    v.setAllowed(new Set(['c', 'd']));
    v.tick(10 + PAUSE_DROP + 1);
    expect(v.calls.map((c) => c.id).sort()).toEqual(['c', 'd']);
    expect(sent.some((m) => m.k === 'vsig' && m.d.to === 'b' && m.d.bye)).toBe(true);
    // The other side hangs up too when told.
    const w = new Voice(() => {}, {} as never, new THREE.Scene(), 'b');
    fakeVoiceOn(w);
    await w.signal('a', 'b', { to: 'b', key: 'k', type: 'offer', i: 0, n: 1, s: SDP });
    expect(w.calls.length).toBe(1);
    await w.signal('a', 'b', { to: 'b', key: '', type: 'offer', i: 0, n: 0, s: '', bye: 1 });
    expect(w.calls.length).toBe(0);
  });

  it('opus SDP: adds or merges the voice parameters', () => {
    const merged = opusVoiceSdp(SDP);
    expect(merged).toContain('a=fmtp:111 minptime=10;useinbandfec=1;maxaveragebitrate=24000;stereo=0;sprop-stereo=0');
    const bare = opusVoiceSdp('v=0\r\na=rtpmap:109 opus/48000/2\r\na=rtpmap:0 PCMU/8000\r\n');
    expect(bare).toBe('v=0\r\na=rtpmap:109 opus/48000/2\r\na=fmtp:109 maxaveragebitrate=24000;stereo=0;sprop-stereo=0;useinbandfec=1\r\na=rtpmap:0 PCMU/8000\r\n');
    expect(opusVoiceSdp('v=0\r\n')).toBe('v=0\r\n');
  });
});

describe('full tables with eight players', () => {
  it('blackjack and poker: a taken seat moves you to a free one; when all are taken, a clear no', () => {
    const bj = ['bj0s1', 'bj0s3', 'bj0s5', 'bj1s0', 'bj1s2'];
    const taken = new Set<string>();
    const got: (string | null)[] = [];
    // Eight friends all asking for the first seat of table 0.
    for (let i = 0; i < 8; i++) {
      const s = pickSeat('bj0s1', taken, bj);
      got.push(s);
      if (s) taken.add(s);
    }
    expect(got).toEqual(['bj0s1', 'bj0s3', 'bj0s5', 'bj1s0', 'bj1s2', null, null, null]);
    expect(seatsFullMessage('bj0s1', bj.length)).toMatch(/blackjack seat is taken \(5\)/);
    const pk = ['pk0', 'pk1', 'pk2', 'pk3', 'pk4', 'pk5'];
    const ptaken = new Set<string>();
    const pgot = Array.from({ length: 8 }, (_v, i) => {
      const s = pickSeat(pk[i % 6], ptaken, pk);
      if (s) ptaken.add(s);
      return s;
    });
    expect(pgot.filter(Boolean).length).toBe(6);
    expect(new Set(pgot.filter(Boolean)).size).toBe(6);
    expect(pgot.slice(6)).toEqual([null, null]);
    expect(seatsFullMessage('pk2', 6)).toMatch(/poker table is full \(6 chairs\)/);
    // Not a numbered seat (roulette, craps, the bar): everyone's welcome.
    expect(pickSeat('roulette', new Set(['roulette']), bj)).toBe('roulette');
  });

  it('bowling: four to a lane, eight spread over two lanes', () => {
    expect(LANE_MAX).toBe(4);
    const lanes = [new LaneGame(), new LaneGame()];
    const placed = Array.from({ length: 8 }, (_v, i) => (lanes[0].join(`p${i}`, `P${i}`) ? 0 : lanes[1].join(`p${i}`, `P${i}`) ? 1 : -1));
    expect(placed).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(lanes[0].join('p9', 'Nine')).toBe(false);
    expect(lanes.map((l) => l.players.length)).toEqual([4, 4]);
  });

  it('the DJ booth: one controller among eight, the same on every machine', () => {
    const all = Array.from({ length: 8 }, (_v, i) => ({ id: `p${i}`, booth: i % 2 === 0, decks: i === 6 }));
    const views = all.map((me) => djController(me, all.filter((x) => x !== me)));
    expect(new Set(views)).toEqual(new Set(['p6']));
  });
});
