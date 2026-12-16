import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GestureReader, type DjGesture, type GestureOut, type HandIn } from '../src/client/party/djgesture';
import { DeskGesture, DjBrain, FOLLOW, IDLE_DJ, SwayTrack, caughtOn, clapAlong, djController, isDrunkGuy, mirrorOf, respond, traits, type DjState } from '../src/client/party/djcrowd';
import { packDj, unpackDj } from '../src/client/party/deckwire';
import { COUNT_FROM, WALK_ON_BARS, anticipation, backstage, clock, countdownAt, toWalkOn } from '../src/client/party/countdown';
import { NIGHT, makePlan, nightAt, nightTimes, type Timing } from '../src/client/party/schedule';
import { onStage } from '../src/client/party/partytalk';
import { addPerformers, SINGER_WING } from '../src/client/party/performers';
import { COUNTDOWN, countLine, GAMBLING } from '../src/client/party/concertlines';
import { Person, cheerPlan } from '../src/client/people';
import { STAGE } from '../src/client/areas/pool';

// --- Synthetic hands ------------------------------------------------------------------------------
// Head at the origin's eye height facing +z (yaw 0): your right is the world's -x.
const HEAD = { x: 0, y: 1.6, z: 0 };
/** A hand at (right, up, forward) from your eyes. */
const at = (x: number, y: number, z: number, extra: Partial<HandIn> = {}): HandIn => ({ x: -x, y: HEAD.y + y, z, ...extra });
const FIST = [0.7, 0.85, 0.9, 0.9, 0.9];
const DOWN_L = at(-0.2, -0.75, 0.05);
const DOWN_R = at(0.2, -0.75, 0.05);

/** Runs a hand path at 72 Hz for `secs`, returning every output (and when each was). */
function run(path: (t: number) => { l: HandIn | null; r: HandIn | null }, secs: number, r = new GestureReader(), t0 = 0) {
  const outs: { t: number; o: GestureOut }[] = [];
  for (let t = t0; t < t0 + secs; t += 1 / 72) {
    const p = path(t);
    outs.push({ t, o: { ...r.update({ t, head: HEAD, yaw: 0, ...p }) } });
  }
  return { outs, reader: r, last: outs[outs.length - 1].o, first: (g: DjGesture) => outs.find((x) => x.o.g === g)?.t ?? Infinity };
}

describe('reading the DJ’s arms', () => {
  it('arms hanging by your sides: nothing', () => {
    expect(run(() => ({ l: DOWN_L, r: DOWN_R }), 2).outs.every((x) => x.o.g === 'none')).toBe(true);
  });

  it('both hands up over your head: hands up, within 0.3 s', () => {
    const r = run((t) => (t < 1 ? { l: DOWN_L, r: DOWN_R } : { l: at(-0.16, 0.22, 0.08), r: at(0.16, 0.22, 0.08) }), 3);
    expect(r.last.g).toBe('up');
    expect(r.first('up') - 1).toBeLessThan(0.3);
  });

  it('both arms up swaying side to side: a wave, and where the sway is (your right positive)', () => {
    const sway = (t: number) => 0.2 * Math.sin(Math.PI * Math.max(0, t - 1)); // a 2 s sway, starting at 1 s
    const r = run((t) => ({ l: at(-0.15 + sway(t), 0.2, 0.08), r: at(0.15 + sway(t), 0.2, 0.08) }), 4.5);
    expect(r.first('wave') - 1).toBeLessThan(0.3);
    // From the first sway on, it stays a wave, and the sway follows your arms (sign and size).
    const after = r.outs.filter((x) => x.t > 1.4);
    expect(after.every((x) => x.o.g === 'wave')).toBe(true);
    for (const x of after) expect(x.o.sway).toBeCloseTo(Math.max(-1, Math.min(1, sway(x.t) / 0.28)), 1);
  });

  it('a fist pumping up and down: a pump, counting each top', () => {
    const y = (t: number) => -0.15 - 0.2 * Math.cos(2 * Math.PI * 1.8 * t);
    const r = run((t) => ({ l: DOWN_L, r: at(0.2, y(t), 0.25, { curl: FIST }) }), 3);
    expect(r.last.g).toBe('pump');
    expect(r.first('pump')).toBeLessThan(0.9);
    expect(r.last.pumps).toBeGreaterThanOrEqual(4);
    // An open hand waved up and down isn't a fist pump.
    const open = run((t) => ({ l: DOWN_L, r: at(0.2, y(t), 0.25, { curl: [0, 0, 0, 0, 0] }) }), 3);
    expect(open.outs.some((x) => x.o.g === 'pump')).toBe(false);
  });

  it('hands meeting over your head again and again: a clap each time', () => {
    const gap = (t: number) => 0.02 + 0.13 * (0.5 + 0.5 * Math.cos(2 * Math.PI * 2 * t));
    const r = run((t) => ({ l: at(-gap(t), 0.15, 0.15), r: at(gap(t), 0.15, 0.15) }), 2.6);
    expect(r.last.g).toBe('clap');
    expect(r.last.claps).toBeGreaterThanOrEqual(5);
    expect(r.last.clapP).toBeCloseTo(0.5, 1);
    // Recognised soon after the second clap (the hands first meet at 0.25 s, then 0.75 s).
    expect(r.first('clap')).toBeLessThan(0.75 + 0.3);
  });

  it('one arm out straight at the crowd: pointing, and which way (world yaw)', () => {
    const r = run(() => ({ l: DOWN_L, r: at(0.35, -0.12, 0.55, { curl: [0.5, 0.1, 0.9, 0.9, 0.9] }) }), 1.5);
    expect(r.last.g).toBe('point');
    // Your right is world -x: pointing forward and right is a small negative yaw.
    expect(r.last.point).toBeCloseTo(Math.atan2(-0.35, 0.55), 2);
    // Both arms out isn't pointing at anyone.
    const both = run(() => ({ l: at(-0.35, -0.12, 0.55), r: at(0.35, -0.12, 0.55) }), 1.5);
    expect(both.last.g).not.toBe('point');
  });

  it('both hands low in front, palms down, pressing: get down', () => {
    const y = (t: number) => -0.4 - 0.15 * Math.min(1, t);
    const r = run((t) => ({ l: at(-0.2, y(t), 0.3, { palmY: -0.9 }), r: at(0.2, y(t), 0.3, { palmY: -0.9 }) }), 1.5);
    expect(r.last.g).toBe('push');
    expect(r.first('push')).toBeLessThan(0.3);
    // Palms up (a shrug): no.
    const up = run(() => ({ l: at(-0.2, -0.45, 0.3, { palmY: 0.9 }), r: at(0.2, -0.45, 0.3, { palmY: 0.9 }) }), 1.5);
    expect(up.outs.some((x) => x.o.g === 'push')).toBe(false);
  });

  it('a hand cupped to your ear: ear', () => {
    const r = run(() => ({ l: DOWN_L, r: at(0.1, -0.03, -0.01, { curl: [0.3, 0.4, 0.4, 0.4, 0.4] }) }), 1);
    expect(r.last.g).toBe('ear');
    expect(r.first('ear')).toBeLessThan(0.3);
  });

  it('lets go a moment after you stop (no flicker), and forgets it all when you step off', () => {
    const r = run((t) => (t < 1 ? { l: at(-0.16, 0.22, 0.08), r: at(0.16, 0.22, 0.08) } : { l: DOWN_L, r: DOWN_R }), 1.6);
    const off = r.outs.find((x) => x.t > 1 && x.o.g === 'none')!.t;
    expect(off - 1).toBeGreaterThan(0.2);
    expect(off - 1).toBeLessThan(0.5);
    r.reader.reset();
    expect(r.reader.update({ t: 2, head: HEAD, yaw: 0, l: DOWN_L, r: DOWN_R }).g).toBe('none');
  });

  it('turns with your head: the same gesture facing the other way', () => {
    const r = new GestureReader();
    let o: GestureOut | null = null;
    // Facing -z (yaw π): your right is +x now; a pointing arm to your right.
    for (let t = 0; t < 1.2; t += 1 / 72) o = r.update({ t, head: HEAD, yaw: Math.PI, l: { x: 0.2, y: 0.85, z: -0.05 }, r: { x: 0.35, y: 1.48, z: -0.55, curl: [0.5, 0.1, 0.9, 0.9, 0.9] } });
    expect(o!.g).toBe('point');
    expect(o!.point).toBeCloseTo(Math.atan2(0.35, -0.55), 2);
  });
});

describe('the crowd follows the DJ', () => {
  const wave = (since = 0): DjState => ({ ...IDLE_DJ, g: 'wave', since, energy: 0.6 });

  it('mirrored: facing the booth, their left goes with your right', () => {
    // The booth faces +z; someone in the crowd facing it faces -z (yaw π).
    expect(mirrorOf(Math.PI)).toBeCloseTo(1);
    expect(mirrorOf(0)).toBeCloseTo(-1);
    // In the world: the DJ's right (yaw 0: -x) is their left (yaw π: (cos π, 0, -sin π) = -x).
    const djRight = new THREE.Vector3(-1, 0, 0);
    const theirLeft = new THREE.Vector3(Math.cos(Math.PI), 0, -Math.sin(Math.PI));
    expect(djRight.dot(theirLeft)).toBeCloseTo(mirrorOf(Math.PI));
    const tr = traits(3.3, false);
    const p = respond(wave(), () => 0.8, { traits: tr, mirror: mirrorOf(Math.PI), bearing: 0 }, 5, 0);
    expect(p.sway).toBeGreaterThan(0);
    expect(p.handsUp).toBeCloseTo(1);
    const away = respond(wave(), () => 0.8, { traits: tr, mirror: mirrorOf(0), bearing: 0 }, 5, 0);
    expect(away.sway).toBeLessThan(0);
  });

  it('in time with your sway, each their own lag behind', () => {
    const sway = (t: number) => Math.sin(Math.PI * t);
    for (const seed of [1.1, 7.7, 23.4, 51.9]) {
      const tr = traits(seed, false);
      // Their sway crosses zero going up `lag` after yours does (at t = 10).
      let cross = NaN;
      let prev = -1;
      for (let t = 9.8; t < 10.9; t += 0.001) {
        const v = respond(wave(), sway, { traits: tr, mirror: 1, bearing: 0 }, t, 0).sway;
        if (prev < 0 && v >= 0) {
          cross = t;
          break;
        }
        prev = v;
      }
      expect(cross - 10).toBeCloseTo(tr.lag, 2);
    }
  });

  it('not everyone identical: their own lag and size, some late, the drunk guys overdo it', () => {
    const all = Array.from({ length: 400 }, (_, i) => traits(i * 0.731 + 0.1, false));
    const lags = all.map((t) => t.lag);
    const mean = lags.reduce((a, b) => a + b, 0) / lags.length;
    const sd = Math.sqrt(lags.reduce((a, b) => a + (b - mean) ** 2, 0) / lags.length);
    expect(sd).toBeGreaterThan(0.05);
    const late = all.filter((t) => t.late).length / all.length;
    expect(late).toBeGreaterThan(FOLLOW.lateShare * 0.6);
    expect(late).toBeLessThan(FOLLOW.lateShare * 1.5);
    expect(new Set(all.map((t) => t.amp.toFixed(4))).size).toBeGreaterThan(300);
    // Most have caught on within 0.3 s; the late ones haven't yet.
    const on = all.filter((t) => caughtOn(0.3, t.lag) > 0.5).length / all.length;
    expect(on).toBeGreaterThan(0.6);
    expect(all.filter((t) => t.late).every((t) => caughtOn(0.3, t.lag) < 0.5)).toBe(true);
    // The drunk guys: bigger, and they bounce on a plain hands up.
    const sober = traits(9.9, false),
      drunk = traits(9.9, true);
    expect(drunk.amp).toBeGreaterThan(sober.amp * 1.4);
    const up: DjState = { ...IDLE_DJ, g: 'up', since: 0, energy: 0.5 };
    expect(respond(up, () => 0, { traits: drunk, mirror: 1, bearing: 0 }, 5, 0).jump).toBeGreaterThan(0);
    expect(respond(up, () => 0, { traits: sober, mirror: 1, bearing: 0 }, 5, 0).jump).toBe(0);
    // Only men, and likelier with a drink.
    expect(isDrunkGuy(0.05, false, true)).toBe(false);
    const men = Array.from({ length: 1000 }, (_, i) => i * 0.137);
    const withGlass = men.filter((s) => isDrunkGuy(s, true, true)).length;
    const without = men.filter((s) => isDrunkGuy(s, true, false)).length;
    expect(withGlass).toBeGreaterThan(without * 2);
  });

  it('each gesture its own answer', () => {
    const tr = traits(4.2, false);
    const P = (g: DjState['g'], extra: Partial<DjState> = {}, bearing = 0) => respond({ ...IDLE_DJ, g, since: 0, energy: 0.5, ...extra }, () => 0, { traits: tr, mirror: 1, bearing }, 3, 0);
    expect(P('pump').pump).toBe(1);
    expect(P('push').crouch).toBeGreaterThan(0.6);
    expect(P('ear').handsUp).toBeGreaterThan(0.4);
    expect(P('clap', { clapAt: 3 - tr.lag, clapP: 0.5 }).clap).toBeCloseTo(1);
    // Pointing: the section you point at jumps, the rest don't.
    expect(P('point', { point: 0.3 }, 0.35).jump).toBeGreaterThan(0.5);
    expect(P('point', { point: 0.3 }, -0.9).jump).toBe(0);
    // Nothing going on: nothing.
    expect(P('none').w).toBe(0);
  });

  it('claps along in your rhythm (on your next clap too)', () => {
    expect(clapAlong(10.1, 0.1, 10, 0.5)).toBeCloseTo(1);
    expect(clapAlong(10.6, 0.1, 10, 0.5)).toBeCloseTo(1);
    expect(clapAlong(10.35, 0.1, 10, 0.5)).toBeLessThan(0.01);
  });

  it('get down... JUMP!: crouched while you hold them down, exploding when you throw your hands up', () => {
    const b = new DjBrain();
    const out = (g: DjGesture): GestureOut => ({ g, held: 0, sway: 0, claps: 0, clapAt: -Infinity, clapP: 0, pumps: 0, point: NaN });
    let w = 100;
    for (let k = 0; k < 60; k++) b.update(out('push'), (w += 1 / 60), 1 / 60);
    expect(b.state.g).toBe('push');
    for (let k = 0; k < 20; k++) b.update(out('none'), (w += 1 / 60), 1 / 60);
    b.update(out('up'), (w += 1 / 60), 1 / 60);
    expect(b.state.jumpAt).toBeCloseTo(w);
    const p = respond(b.state, () => 0, { traits: traits(2, false), mirror: 1, bearing: 0 }, w + 0.6, 0);
    expect(p.jump).toBeGreaterThan(0.8);
    // A quick dip isn't enough to arm it.
    const c = new DjBrain();
    w = 0;
    for (let k = 0; k < 10; k++) c.update(out('push'), (w += 1 / 60), 1 / 60);
    c.update(out('up'), (w += 1 / 60), 1 / 60);
    expect(c.state.jumpAt).toBe(-Infinity);
  });

  it('the energy builds with what you do and drains when you stop', () => {
    const b = new DjBrain();
    const out = (g: DjGesture): GestureOut => ({ g, held: 0, sway: 0, claps: 0, clapAt: -Infinity, clapP: 0, pumps: 0, point: NaN });
    let w = 0;
    for (let k = 0; k < 300; k++) b.update(out('wave'), (w += 1 / 60), 1 / 60);
    const high = b.state.energy;
    expect(high).toBeGreaterThan(0.6);
    for (let k = 0; k < 600; k++) b.update(out('none'), (w += 1 / 60), 1 / 60);
    expect(b.state.energy).toBeLessThan(high - 0.3);
  });

  it('the screen’s gestures land on the beat', () => {
    const d = new DeskGesture();
    let o: GestureOut | null = null;
    for (let k = 0; k <= 80; k++) o = d.update('clap', k / 20, k / 10, 0.5, 0);
    expect(o!.claps).toBe(8);
    expect(o!.clapP).toBe(0.5);
    const w = new DeskGesture();
    expect(w.update('wave', 0, 1, 0.5, 0).sway).toBeCloseTo(1);
    expect(w.update('wave', 0, 3, 0.5, 0).sway).toBeCloseTo(-1);
  });

  it('never the performers, staff, swimmers or friends (cheerPlan), and a bigger share when boosted', () => {
    const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8 };
    const ps = Array.from({ length: 200 }, (_, i) => {
      const q = new Person('watch', look);
      q.pos.set(i * 0.045, 0, 0);
      return q;
    });
    ps[0].performer = 'singer';
    (ps[1] as { role: string }).role = 'bartender';
    ps[2].swimHead = 0;
    ps[3].driven = true;
    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = cheerPlan(ps, new THREE.Vector3(), 10, rnd).length;
    seed = 1;
    const plan = cheerPlan(ps, new THREE.Vector3(), 10, rnd, 1.6);
    expect(plan.length).toBeGreaterThan(base * 1.3);
    for (const k of [0, 1, 2, 3]) expect(plan.some((c) => c.p === ps[k])).toBe(false);
  });
});

describe('the DJ’s gestures reach the room', () => {
  it('packs and unpacks the gesture state', () => {
    const s: DjState = { g: 'wave', since: 1764300000.25, energy: 0.734, point: NaN, claps: 12, clapAt: 1764300001.5, clapP: 0.48, pumps: 3, jumpAt: -Infinity };
    const w = unpackDj(JSON.parse(JSON.stringify(packDj({ ...s, g: 1 }, -0.42, 1764300002))))!;
    expect(w.g).toBe(1);
    expect(w.since).toBeCloseTo(s.since, 3);
    expect(w.energy).toBeCloseTo(0.73, 2);
    expect(w.point).toBeNaN();
    expect(w.claps).toBe(12);
    expect(w.clapAt).toBeCloseTo(s.clapAt, 3);
    expect(w.clapP).toBeCloseTo(0.48, 3);
    expect(w.jumpAt).toBe(-Infinity);
    expect(w.sway).toBeCloseTo(-0.42);
    expect(w.t).toBeCloseTo(1764300002);
    const pt = unpackDj(packDj({ ...s, g: 5, point: -1.234 }, 0, 1))!;
    expect(pt.point).toBeCloseTo(-1.234, 3);
    expect(unpackDj([1, 2, 3])).toBeNull();
    expect(unpackDj([99, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(unpackDj('wave')).toBeNull();
  });

  it('only one DJ: whoever’s at the decks, else the smaller id; nobody up there, nobody', () => {
    expect(djController({ id: 'b', booth: false, decks: false }, [])).toBeNull();
    expect(djController({ id: 'b', booth: true, decks: false }, [{ id: 'a', booth: true, decks: false }])).toBe('a');
    expect(djController({ id: 'b', booth: true, decks: true }, [{ id: 'a', booth: true, decks: false }])).toBe('b');
    // Everyone works it out the same.
    const players = [
      { id: 'p1', booth: true, decks: false },
      { id: 'p2', booth: true, decks: true },
      { id: 'p3', booth: false, decks: false },
    ];
    const answers = players.map((me) => djController(me, players.filter((x) => x !== me)));
    expect(new Set(answers)).toEqual(new Set(['p2']));
  });

  it('a friend’s sway, as it arrives, follows theirs in time (interpolated), easing out when it stops', () => {
    const tr = new SwayTrack();
    for (let t = 0; t <= 2; t += 0.1) tr.push(100 + t, Math.sin(Math.PI * t));
    expect(tr.at(100.55)).toBeCloseTo(Math.sin(Math.PI * 0.55), 1);
    expect(tr.at(105)).toBeCloseTo(0);
    // Out-of-order and repeated samples don't break it.
    tr.push(100.5, 9);
    expect(tr.at(100.5)).toBeCloseTo(Math.sin(Math.PI * 0.5), 5);
  });

  it('two machines driving the same crowd move it the same way', () => {
    // The DJ's machine follows its own sway; a friend's follows the wire's samples.
    const djSway = (t: number) => Math.sin(Math.PI * t);
    const wire = new SwayTrack(10);
    for (let t = 0; t <= 6; t += 0.1) wire.push(t, unpackDj(packDj({ ...IDLE_DJ, g: 1 }, djSway(t), t))!.sway);
    const tr = traits(12.3, false);
    const st: DjState = { ...IDLE_DJ, g: 'wave', since: 0, energy: 0.5 };
    for (const now of [2.2, 3.05, 4.6]) {
      const here = respond(st, djSway, { traits: tr, mirror: 1, bearing: 0 }, now, 0).sway;
      const there = respond(st, (t) => wire.at(t), { traits: tr, mirror: 1, bearing: 0 }, now, 0).sway;
      expect(there).toBeCloseTo(here, 1);
    }
  });
});

describe('the countdown to her walk-on', () => {
  const bar = 240 / 130;
  const n = nightTimes(200, bar);
  const t: Timing = { bar, liveLen: 200, lead: n.lead, after: 120 };
  const plan = makePlan(1000, t, '1', 1);
  const P0 = plan.start - t.lead;
  const walkAt = n.lead - WALK_ON_BARS * bar;
  const cd = (u: number) => countdownAt(nightAt(P0 + u, plan, t, n), bar, 'NIXIE VALE');

  it('starts with the DJ’s call and counts to her walk-on, from the shared timeline', () => {
    expect(cd(n.announce - 1).on).toBe(false);
    const c = cd(n.announce + 0.5);
    expect(c.on).toBe(true);
    expect(c.secs).toBe(Math.ceil(walkAt - n.announce - 0.5));
    expect(c.label).toBe(`NIXIE VALE IN ${clock(walkAt - n.announce - 0.5)}`);
    expect(cd(walkAt - 59.5).label).toBe('NIXIE VALE IN 1:00');
    // Lit at exactly a minute to her walk-on.
    expect(walkAt - n.countAt).toBeCloseTo(60, 9);
    expect(cd(n.countAt + 1e-4).label).toBe('NIXIE VALE IN 1:00');
    expect(cd(walkAt - 58.5).label).toBe('NIXIE VALE IN 0:59');
    // Her walk-on: two bars before her set, where the stage puts it (and nowhere near a second either side).
    expect(walkAt).toBeCloseTo(n.lead - 2 * bar);
    expect(toWalkOn(nightAt(P0 + walkAt, plan, t, n), bar)).toBeCloseTo(0, 6);
  });

  it('lights up a beat before the DJ starts speaking: the clock is already running as he calls her', () => {
    expect(n.countAt).toBeCloseTo(n.announce - NIGHT.countEarly, 9);
    expect(NIGHT.countEarly).toBeGreaterThanOrEqual(0.5);
    expect(NIGHT.countEarly).toBeLessThanOrEqual(1);
    expect(cd(n.countAt - 0.05).on).toBe(false);
    const first = cd(n.countAt + 0.01);
    expect(first.on).toBe(true);
    // Before his voice: on, and already counting down (to the same walk-on).
    const pre = cd(n.announce - 0.05);
    expect(pre.on).toBe(true);
    expect(pre.secs).toBeLessThanOrEqual(first.secs);
    expect(pre.secs).toBe(Math.ceil(walkAt - n.announce + 0.05));
    expect(nightAt(P0 + n.announce - 0.05, plan, t, n)).toMatchObject({ phase: 'called', sinceCall: -1 });
    expect(nightAt(P0 + n.announce, plan, t, n).sinceCall).toBeCloseTo(0, 6);
  });

  it('the last ten seconds: each number huge', () => {
    expect(cd(walkAt - 10.5).big).toBeNull();
    expect(cd(walkAt - 9.5).big).toBe(10);
    expect(cd(walkAt - 0.2).big).toBe(1);
    const now = cd(walkAt + 0.3);
    expect(now.now).toBe(true);
    expect(now.label).toContain('LIVE NOW');
    // Once her set's on, only if she walked on just now.
    expect(cd(n.lead + 30).on).toBe(false);
  });

  it('agrees with the stage: she walks on exactly when it reaches zero', () => {
    for (const u of [walkAt - 0.05, walkAt + 0.05]) {
      const night = nightAt(P0 + u, plan, t, n);
      const w = toWalkOn(night, bar);
      expect(onStage({ ready: true, live: night.phase === 'live', toLive: night.toSet, bar })).toBe(w <= 0);
    }
  });

  it('the anticipation builds over the last ten seconds', () => {
    expect(anticipation(30)).toEqual({ level: 0, count: null, hands: 0, phones: false });
    expect(anticipation(COUNT_FROM + 1).phones).toBe(true);
    let lv = 0,
      hands = 0;
    for (let w = 10; w > 0; w -= 0.25) {
      const a = anticipation(w);
      expect(a.count).toBe(Math.ceil(w));
      expect(a.level).toBeGreaterThanOrEqual(lv);
      expect(a.hands).toBeGreaterThanOrEqual(hands);
      lv = a.level;
      hands = a.hands;
    }
    expect(lv).toBeGreaterThan(0.9);
    expect(anticipation(-1).count).toBeNull();
  });

  it('the crowd’s count is recorded lines (one take per number per voice), never a made-up voice', () => {
    expect(COUNTDOWN.numbers).toHaveLength(10);
    expect(countLine(10)).toMatch(/TEN!$/);
    expect(countLine(1)).toMatch(/ONE!$/);
    expect(COUNTDOWN.voices).toHaveLength(8);
    for (const v of COUNTDOWN.voices) expect(COUNTDOWN.walkOn[v]).toBeTruthy();
    for (const l of [...COUNTDOWN.numbers, ...Object.values(COUNTDOWN.walkOn)]) expect(GAMBLING.test(l)).toBe(false);
  });
});

describe('Nixie is out of sight until she walks on', () => {
  it('starts backstage (away: not drawn, not posed, nobody can talk to her)', () => {
    const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8 };
    const crowd = { add: () => new Person('watch', look) };
    const into = { dj: null, singer: null, band: [], extras: [] } as never as Parameters<typeof addPerformers>[1];
    addPerformers(crowd as never, into);
    expect(into.singer!.away).toBe(true);
    expect(into.singer!.performer).toBe('singer');
    // The wing's at the stage's west end, on the stage.
    expect(SINGER_WING.x).toBeLessThan(STAGE.x0 + 0.5);
    expect(SINGER_WING.z).toBeGreaterThan(STAGE.z0);
    expect(SINGER_WING.z).toBeLessThan(STAGE.z1);
  });

  it('through a whole night: hidden until the walk-on, out from the wing, gone again after', () => {
    const bar = 240 / 130;
    const n = nightTimes(200, bar);
    const t: Timing = { bar, liveLen: 120, lead: n.lead, after: 100 };
    const plan = makePlan(5000, t, '1', 1);
    const P0 = plan.start - t.lead;
    const walkAt = n.lead - WALK_ON_BARS * bar;
    const her = { away: true, x: 0, waveT: 0 };
    const WING = 0,
      MIC = 3.5;
    let firstSeen = NaN,
      gone = NaN,
      wasLive = false;
    for (let u = 0; u < n.lead + 120 + 30; u += 0.05) {
      const night = nightAt(P0 + u, plan, t, n);
      const live = night.phase === 'live';
      const on = onStage({ ready: true, live, toLive: live ? 0 : night.toSet, bar });
      if (wasLive && !live) her.waveT = 1.6;
      wasLive = live;
      const s = backstage({ away: her.away, atWing: Math.abs(her.x - WING) < 0.1, waving: her.waveT >= 0.2 }, on, live && night.toSet <= 0);
      her.away = s.away;
      if (s.place) her.x = s.place === 'mic' ? MIC : WING;
      if (!her.away && Number.isNaN(firstSeen)) firstSeen = u;
      // Walking (1.2 m/s) to the mic, or back to the wing once she's done waving.
      her.waveT = Math.max(0, her.waveT - 0.05);
      if (!her.away && her.waveT < 0.3) {
        const goal = on ? MIC : WING;
        her.x += Math.sign(goal - her.x) * Math.min(Math.abs(goal - her.x), 1.2 * 0.05);
      }
      if (u < walkAt - 0.06) expect(her.away, `hidden at ${u.toFixed(2)} s`).toBe(true);
      if (Number.isFinite(firstSeen) && her.away && Number.isNaN(gone)) gone = u;
    }
    expect(firstSeen).toBeGreaterThanOrEqual(walkAt - 0.06);
    expect(firstSeen).toBeLessThan(walkAt + 0.06);
    // Gone again a few seconds after her set (a wave goodbye and the walk off).
    expect(gone).toBeGreaterThan(n.lead + 120);
    expect(gone).toBeLessThan(n.lead + 120 + 10);
  });

  it('arriving mid-set, you find her at the mic (not walking on from the wing)', () => {
    expect(backstage({ away: true, atWing: true, waving: false }, true, true)).toEqual({ away: false, place: 'mic' });
    expect(backstage({ away: true, atWing: true, waving: false }, true, false)).toEqual({ away: false, place: 'wing' });
    expect(backstage({ away: true, atWing: false, waving: false }, false, false)).toEqual({ away: true, place: null });
    // Still waving goodbye in the wing: not yet.
    expect(backstage({ away: false, atWing: true, waving: true }, false, false).away).toBe(false);
  });
});
