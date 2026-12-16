import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { COUNT_FROM_S, NIGHT, OVATION, afterAt, cycleLength, fadeGain, liveSlot, makePlan, needsPlan, newer, nightAt, nightTimes, ovationAt, ovationDue, packPlan, programAt, riseGain, unpackPlan, type Plan, type Timing } from '../src/client/party/schedule';
import { countdownAt, toWalkOn } from '../src/client/party/countdown';
import { packDecks, unpackDecks } from '../src/client/party/deckwire';
import { measureTrack } from '../src/client/party/tempo';
import { Audience, GATHER_OVER, audienceSpots } from '../src/client/party/audience';
import { AFTER_PLAN, HOUSE_PLAN, INDEX_SONGS, SET_CUT, SET_FADE, concertLength, playedBars, setFade, setLength } from '../src/client/party/setlist';
import { DeckDSP } from '../src/client/party/scratch';
import { STAGE } from '../src/client/areas/pool';
import { Person } from '../src/client/people';

const N = nightTimes(HOUSE_PLAN.length, HOUSE_PLAN.bar);
// (As the party has it: her music cut at SET_CUT, the ovation's hold before the DJ's back.)
const T: Timing = { bar: HOUSE_PLAN.bar, liveLen: setLength(INDEX_SONGS), lead: N.lead, after: AFTER_PLAN?.length ?? 0, ovation: OVATION.hold };

describe('the night (schedule)', () => {
  const now = 1_765_000_000.123;
  const plan = makePlan(now, T, '7');
  const at = (u: number) => nightAt(now + u, plan, T, N);

  it('is "No Tomorrow": the countdown lights at exactly 1:00 a beat before the call (~1:00 in), her walk-on a minute later, her set on a bar line', () => {
    expect(HOUSE_PLAN.title).toBe('No Tomorrow');
    expect(AFTER_PLAN?.title).toBe('One More Drop');
    expect(HOUSE_PLAN.bpm).toBeCloseTo(132.823, 3);
    // The exact night for "No Tomorrow" (bar 1.8069 s): the board at 59.26 s, his voice at 60.01 s (30 s sooner than
    // the old 1:30), her walk-on at 1:59.26 (a minute after the board lit), her set at 2:02.87 (68 bars), the fade 1:49.87-1:55.87.
    expect(N.countAt).toBeCloseTo(59.2565, 3);
    expect(N.announce).toBeCloseTo(60.0065, 3);
    expect(N.walkOnAt).toBeCloseTo(119.2565, 3);
    expect(N.lead).toBeCloseTo(122.8703, 3);
    expect(N.fadeAt).toBeCloseTo(109.8703, 3);
    expect(Math.abs(N.announce - NIGHT.announce)).toBeLessThanOrEqual(HOUSE_PLAN.bar / 2);
    expect(N.walkOnAt - N.countAt).toBeCloseTo(COUNT_FROM_S, 9);
    expect(N.lead - N.walkOnAt).toBeCloseTo(NIGHT.walkOnBars * HOUSE_PLAN.bar, 9);
    expect(HOUSE_PLAN.length).toBeGreaterThan(N.fadeAt + NIGHT.fadeLen);
    expect(N.fadeLen).toBeGreaterThanOrEqual(4);
    // A few seconds between the decks falling silent and her set (the crowd, the band, her walk-on): never dead air for long.
    expect(N.lead - N.fadeAt - N.fadeLen).toBeCloseTo(NIGHT.walkOn, 9);
    // The fade ends before her walk-on.
    expect(N.fadeAt + N.fadeLen).toBeLessThan(N.walkOnAt);
    // Her set on the house record's bar line, counted from its top.
    expect(Math.abs(N.lead / HOUSE_PLAN.bar - Math.round(N.lead / HOUSE_PLAN.bar))).toBeLessThan(1e-9);
  });

  it('the board reads exactly 1:00 as it lights up with the call, and counts a minute down to her walk-on', () => {
    const bar = HOUSE_PLAN.bar;
    const cd = (u: number) => countdownAt(at(u), bar, 'NIXIE VALE');
    expect(cd(N.countAt - 0.02).on).toBe(false);
    expect(cd(N.countAt + 1e-4).label).toBe('NIXIE VALE IN 1:00');
    expect(cd(N.countAt + 1e-4).secs).toBe(60);
    // As his voice starts ("in one minute"), the board still says 1:00.
    expect(cd(N.announce + 1e-4).label).toBe('NIXIE VALE IN 1:00');
    expect(cd(N.countAt + 1.01).label).toBe('NIXIE VALE IN 0:59');
    expect(cd(N.countAt + 30.5).label).toBe('NIXIE VALE IN 0:30');
    expect(cd(N.walkOnAt - 0.5).big).toBe(1);
    expect(cd(N.walkOnAt + 0.01).now).toBe(true);
    expect(toWalkOn(at(N.walkOnAt), bar)).toBeCloseTo(0, 6);
  });

  it('starts the party as the first of you arrives: "No Tomorrow" from its top, her set `lead` later', () => {
    expect(needsPlan(null)).toBe(true);
    expect(needsPlan(plan)).toBe(false);
    expect(plan.start - now).toBeCloseTo(N.lead, 5);
    const n = at(0);
    expect(n).toMatchObject({ phase: 'dj', round: 0, gain: 1, gather: -1, sinceCall: -1 });
    expect(n.party).toBeCloseTo(0, 5);
    expect(n.anchor).toBeCloseTo(now, 5);
    expect(n.toSet).toBeCloseTo(N.lead, 4);
    expect(nightAt(now, null, T, N).phase).toBe('none');
  });

  it('calls her about a minute in, the crowd drifts over from a few seconds later, the fade, her set, then One More Drop', () => {
    const A = N.announce,
      F = N.fadeAt;
    // The countdown (and the call phase) a beat before his voice.
    expect(N.countAt).toBeCloseTo(A - NIGHT.countEarly, 9);
    expect(at(N.countAt - 0.1).phase).toBe('dj');
    expect(at(N.countAt + 0.01)).toMatchObject({ phase: 'called', sinceCall: -1 });
    expect(at(A + 1e-6).phase).toBe('called');
    expect(at(A + 1e-6).sinceCall).toBeCloseTo(0, 4);
    expect(at(A + 2.9).gather).toBe(-1);
    expect(at(A + 3.5).gather).toBeCloseTo(0.5, 4);
    expect(at(F - 0.1)).toMatchObject({ phase: 'called', gain: 1 });
    // The fade: six seconds, a fader's curve, down to nothing.
    expect(at(F + 0.001)).toMatchObject({ phase: 'fade' });
    expect(at(F + 0.001).gain).toBeCloseTo(1, 3);
    expect(at(F + 3).gain).toBeCloseTo(0.25, 4);
    expect(at(F + 5.9).gain).toBeLessThan(0.01);
    for (let u = F; u < F + 6; u += 0.25) expect(at(u + 0.25).gain).toBeLessThanOrEqual(at(u).gain + 1e-12);
    expect(at(F + 6.001)).toMatchObject({ phase: 'walkon', gain: 0 });
    expect(at(N.lead - 0.01)).toMatchObject({ phase: 'walkon', gain: 0 });
    // Her set, on the stage's PA (the decks silent through it); the crowd still in front of her.
    const s = at(N.lead + 0.001);
    expect(s).toMatchObject({ phase: 'live', gain: 0, toSet: 0 });
    expect(s.gather).toBeCloseTo(N.lead - N.gatherAt, 2);
    expect(programAt(now + N.lead + 10, plan, T)).toMatchObject({ live: true, set: 0 });
    expect(programAt(now + N.lead + 10, plan, T).into).toBeCloseTo(10, 4);
    // Her set's over: the DJ kicks back in with One More Drop, the crowd heads back.
    const slot = liveSlot(T);
    const e = at(N.lead + slot + 1);
    expect(e).toMatchObject({ phase: 'after', gather: -1 });
    // (The DJ pushing his fader back up over NIGHT.djIn.)
    expect(e.gain).toBeCloseTo(riseGain(1, N), 6);
    expect(at(N.lead + slot + N.djIn + 0.01).gain).toBe(1);
    expect(e.since).toBeCloseTo(1, 4);
    expect(afterAt(now + N.lead + slot + 1, plan, T, T.after)).toBeCloseTo(1, 4);
    expect(afterAt(now + N.lead + slot - 0.01, plan, T, T.after)).toBe(-1);
  });

  it('goes round again: "No Tomorrow" from its top as One More Drop ends, the call about a minute in again', () => {
    const C = cycleLength(T);
    expect(C).toBeCloseTo(N.lead + liveSlot(T) + T.after, 4);
    // From the last second of her set the house record is on the next round's grid (silent under her).
    expect(at(N.lead + liveSlot(T) - 2).anchor).toBeCloseTo(now, 4);
    expect(at(N.lead + liveSlot(T) - 0.5).anchor).toBeCloseTo(now + C, 4);
    expect(afterAt(now + C - 0.01, plan, T, T.after)).toBeGreaterThan(0);
    expect(afterAt(now + C + 0.01, plan, T, T.after)).toBe(-1);
    const r = at(C + 0.01);
    expect(r).toMatchObject({ phase: 'dj', round: 1, gain: 1 });
    expect(r.party).toBeCloseTo(0.01, 4);
    expect(at(C + N.announce + 0.5)).toMatchObject({ phase: 'called', round: 1 });
    expect(programAt(now + C + N.lead + 1, plan, T)).toMatchObject({ live: true, set: 1 });
  });

  it('a late joiner lands where the night is: the same bar of the record, or her set in progress', () => {
    // Someone arriving 1:40 in hears "No Tomorrow" 1:40 in (the house record plays from the anchor round its loop).
    const late = nightAt(now + 100, unpackPlan(packPlan(plan)), T, N);
    expect(late.phase).toBe('called');
    expect(late.party).toBeCloseTo(100, 2);
    expect(now + 100 - late.anchor).toBeCloseTo(100, 2);
    expect(late.gather).toBeCloseTo(100 - N.gatherAt, 2);
    const mid = programAt(now + N.lead + 61, plan, T);
    expect(mid.live).toBe(true);
    expect(mid.into).toBeCloseTo(61, 2);
  });

  it('copes with a house record too short for the fade: the fade ends just before the record does', () => {
    const n = nightTimes(110, 2);
    expect(n.fadeAt + n.fadeLen).toBeLessThanOrEqual(110 - NIGHT.tail);
    expect(n.fadeAt + n.fadeLen).toBeGreaterThan(110 - NIGHT.tail - 2);
    // Still a whole minute's countdown, a beat before the call.
    expect(n.walkOnAt - n.countAt).toBeCloseTo(60, 9);
    expect(n.announce).toBeCloseTo(n.countAt + NIGHT.countEarly, 9);
    expect(n.lead).toBeCloseTo(n.fadeAt + n.fadeLen + NIGHT.walkOn, 9);
    expect(n.lead % 2).toBeCloseTo(0, 9);
    // A long enough record isn't touched.
    expect(nightTimes(400, 2)).toEqual(nightTimes(0, 2));
    expect(fadeGain(n.lead - n.fadeAt + 1, n)).toBe(1);
    expect(fadeGain(n.lead - n.fadeAt - n.fadeLen, n)).toBe(0);
    // Very short: the call at the top.
    expect(nightTimes(40, 2).announce).toBe(0);
    expect(nightTimes(40, 2).countAt).toBe(0);
  });

  it('fades the booth\'s stacks on the audio thread on the same schedule, and keeps them silent through her set', () => {
    const SR = 8000;
    const d = new DeckDSP(SR);
    d.recs[0] = { data: new Float32Array(SR * 5).map((_, i) => Math.sin(i * 0.3) * 0.5), sr: SR, loop: 4 };
    d.live = { data: new Float32Array(SR * 30), sr: SR };
    const lead = 30,
      fadeAt = 10;
    d.sched = { on: 1, start: 1000 + lead, slot: 20, cycle: 200, after: 0, fadeTo: lead - fadeAt, fadeLen: 6 };
    const rms = (w: number) => {
      const out = new Float32Array(400),
        live = new Float32Array(400);
      for (let k = 0; k < 3; k++) d.process(out, 400, w + (k * 400) / SR - 1000, live);
      return Math.sqrt(out.reduce((s, x) => s + x * x, 0) / out.length);
    };
    d.t0 = 0;
    d.w0 = 1000;
    const full = rms(1005);
    expect(full).toBeGreaterThan(0.2);
    expect(rms(1013) / full).toBeCloseTo(0.25, 1);
    expect(rms(1017)).toBeLessThan(0.01);
    expect(rms(1031)).toBeLessThan(0.01);
    // After her set: back up (the DJ's on again).
    expect(rms(1000 + lead + 21) / full).toBeGreaterThan(0.9);
    // Without her music loaded: the DJ plays on.
    d.live = { data: null, sr: SR };
    expect(rms(1017) / full).toBeGreaterThan(0.9);
    expect(d.djGain(1017)).toBe(1);
  });

  it('runs DJ, her set, DJ, her again, round and round', () => {
    const p: Plan = { start: 1000, rev: 1, by: '1' };
    const slot = liveSlot(T),
      C = cycleLength(T);
    expect(slot).toBeGreaterThanOrEqual(T.liveLen + OVATION.hold);
    expect(slot - T.liveLen - OVATION.hold).toBeLessThan(T.bar);
    expect(programAt(900, p, T)).toMatchObject({ live: false, next: 100, set: -1 });
    expect(programAt(1010, p, T)).toMatchObject({ live: true, set: 0 });
    const after = programAt(1000 + slot + 5, p, T);
    expect(after.live).toBe(false);
    expect(after.next).toBeCloseTo(C - slot - 5, 6);
    expect(programAt(1000 + C + 1, p, T)).toMatchObject({ live: true, set: 1 });
    expect(programAt(5, null, T).next).toBe(Infinity);
  });

  it('agrees across a room: the newest plan wins (then the larger tag), and survives the wire', () => {
    const a: Plan = { start: 2000, rev: 10, by: '5' };
    const b: Plan = { start: 2050, rev: 11, by: '3' };
    const c: Plan = { start: 2100, rev: 11, by: '9' };
    expect(newer(a, b)).toBe(b);
    expect(newer(b, a)).toBe(b);
    expect(newer(b, c)).toBe(c);
    expect(newer(c, b)).toBe(c);
    expect(newer(null, a)).toBe(a);
    // Everyone folding everyone's plans in, in any order, ends on the same one.
    const orders = [[a, b, c], [c, b, a], [b, a, c]];
    for (const o of orders) expect(o.reduce<Plan | null>((x, y) => newer(x, y), null)).toBe(c);
    const back = unpackPlan(packPlan(c));
    expect(back).toEqual({ start: 2100, rev: 11, by: '9' });
    expect(unpackPlan('nope')).toBeNull();
  });
});

describe('her set cut to 3:00, the ovation, and the DJ back', () => {
  const now = 1_765_000_000.5;
  const plan = makePlan(now, T, '3');
  const at = (u: number) => nightAt(now + u, plan, T, N);
  const slot = liveSlot(T);

  it('is 180 s of her music in the schedule (the song is longer), faded out over its last few seconds', () => {
    expect(concertLength(INDEX_SONGS)).toBeGreaterThan(200);
    expect(SET_CUT).toBe(180);
    expect(T.liveLen).toBe(180);
    expect(SET_FADE).toBeGreaterThanOrEqual(4);
    expect(SET_FADE).toBeLessThanOrEqual(6);
    // The fade ends at the cut: full until 175 s, a fader's curve down, nothing from 180 s.
    expect(setFade(100)).toBe(1);
    expect(setFade(SET_CUT - SET_FADE)).toBe(1);
    expect(setFade(SET_CUT - SET_FADE / 2)).toBeCloseTo(0.25, 6);
    expect(setFade(SET_CUT - 0.01)).toBeLessThan(0.001);
    expect(setFade(SET_CUT)).toBe(0);
    expect(setFade(SET_CUT + 20)).toBe(0);
    for (let u = SET_CUT - SET_FADE; u < SET_CUT; u += 0.25) expect(setFade(u + 0.25)).toBeLessThanOrEqual(setFade(u));
    // Her routine: the bars before the cut.
    const p = INDEX_SONGS[0]!;
    expect(playedBars(INDEX_SONGS, 0)).toBe(Math.floor(180 / p.bar));
    expect(playedBars(INDEX_SONGS, 0, 1000)).toBe(p.bars);
    // She's performing (sung) to the cut; the rest of her slot is the ovation.
    expect(programAt(now + N.lead + 179.9, plan, T)).toMatchObject({ live: true, sung: true });
    expect(programAt(now + N.lead + 180.1, plan, T)).toMatchObject({ live: true, sung: false });
    expect(at(N.lead + 180.1).phase).toBe('live');
  });

  it('brings the DJ back on the bar line after the ovation\'s hold, a cycle shorter by the rest of the song', () => {
    expect(slot).toBeCloseTo(Math.ceil((180 + OVATION.hold) / T.bar - 1e-6) * T.bar, 9);
    // (Before the cut, her slot ran to the end of the whole song.)
    const full: Timing = { ...T, liveLen: concertLength(INDEX_SONGS), ovation: 0 };
    expect(liveSlot(full) - slot).toBeGreaterThan(60);
    expect(cycleLength(T)).toBeCloseTo(N.lead + slot + T.after, 6);
    expect(afterAt(now + N.lead + slot - 0.01, plan, T, T.after)).toBe(-1);
    expect(afterAt(now + N.lead + slot + 0.5, plan, T, T.after)).toBeCloseTo(0.5, 4);
    expect(at(N.lead + slot - 0.01)).toMatchObject({ phase: 'live', gain: 0 });
    expect(at(N.lead + slot + 0.01).phase).toBe('after');
    // The crowd's walk back starts with the DJ.
    expect(at(N.lead + slot + 2).since).toBeCloseTo(2, 4);
    // The ovation's still going as he comes back in (its tail under his fade-in).
    expect(OVATION.len).toBeGreaterThan(slot - 180 + 1);
    expect(at(N.lead + slot + 1).ovation).toBeGreaterThan(0);
  });

  it('fires the ovation once at the end of each set, from the shared timeline, loud', () => {
    expect(OVATION.gain).toBeGreaterThan(1.2);
    expect(OVATION.gain).toBeLessThanOrEqual(1.6);
    expect(OVATION.len).toBeGreaterThanOrEqual(6);
    expect(OVATION.len).toBeLessThanOrEqual(10);
    expect(at(N.lead + 179.9).ovation).toBe(-1);
    expect(at(N.lead + 180.001).ovation).toBeCloseTo(0, 2);
    expect(at(N.lead + 180 + OVATION.len + 0.1).ovation).toBe(-1);
    expect(ovationAt(now + N.lead + 181, plan, T)).toBeCloseTo(1, 4);
    expect(ovationAt(now + 10, plan, T)).toBe(-1);
    // Frame by frame through two rounds of the night (and a joiner's first frame): one ovation a round, at the cut.
    const C = cycleLength(T);
    let fired = -1;
    const fires: number[] = [];
    for (let u = 0; u < 2 * C; u += 1 / 30) {
      const n = at(u);
      if (ovationDue(n, fired)) {
        fired = n.round;
        fires.push(u);
      }
    }
    expect(fires).toHaveLength(2);
    expect(fires[0] - N.lead).toBeCloseTo(180, 1);
    expect(fires[1] - C - N.lead).toBeCloseTo(180, 1);
    // Two machines, one a frame behind: the same moment.
    expect(ovationDue(at(N.lead + 180.02), -1)).toBe(true);
    expect(ovationDue(at(N.lead + 180.02), 0)).toBe(false);
  });

  it('fades her music out on the audio thread (the stage PA bus everyone hears), and the DJ back in after her slot', () => {
    const SR = 8000;
    const d = new DeckDSP(SR);
    d.recs[0] = { data: new Float32Array(SR * 5).map((_, i) => Math.sin(i * 0.3) * 0.5), sr: SR, loop: 4 };
    // Her song, longer than the cut.
    d.live = { data: new Float32Array(SR * 60).map((_, i) => Math.sin(i * 0.21) * 0.5), sr: SR };
    const lead = 30,
      fadeAt = 10,
      cut = 40,
      slot = 44;
    d.sched = { on: 1, start: 1000 + lead, slot, cycle: 300, after: 0, fadeTo: lead - fadeAt, fadeLen: 6, cut, cutFade: 5, rise: 3 };
    d.t0 = 0;
    d.w0 = 1000;
    const rms = (w: number) => {
      const out = new Float32Array(400),
        live = new Float32Array(400);
      let o = 0,
        l = 0;
      for (let k = 0; k < 3; k++) {
        d.process(out, 400, w + (k * 400) / SR - 1000, live);
        o += out.reduce((s, x) => s + x * x, 0);
        l += live.reduce((s, x) => s + x * x, 0);
      }
      return { decks: Math.sqrt(o / 1200), live: Math.sqrt(l / 1200) };
    };
    const S = 1000 + lead;
    const full = rms(S + 20).live;
    expect(full).toBeGreaterThan(0.2);
    expect(rms(S + cut - 6).live / full).toBeGreaterThan(0.95);
    expect(rms(S + cut - 2.5).live / full).toBeCloseTo(0.25, 1);
    expect(rms(S + cut + 0.5).live).toBeLessThan(1e-4);
    expect(rms(S + slot - 1).live).toBeLessThan(1e-4);
    // The decks: silent through the ovation's hold, back up over `rise` after her slot.
    expect(rms(S + cut + 1).decks).toBeLessThan(0.01);
    expect(d.djGain(S + slot + 1.5)).toBeCloseTo(riseGain(1.5, { djIn: 3 }), 6);
    expect(d.djGain(S + slot + 3.5)).toBe(1);
    const dj = rms(S + slot + 5).decks;
    expect(dj).toBeGreaterThan(0.2);
    expect(rms(S + slot + 0.3).decks / dj).toBeLessThan(0.4);
    expect(d.cutGain(cut - 2.5)).toBeCloseTo(setFade(cut - 2.5, cut, 5), 9);
  });
});

describe("a friend's decks on the wire", () => {
  it('round-trips the faders, the records and the platters', () => {
    const v = { xf: 0.37, volA: 0.8, volB: 1, offA: 12.345, offB: -0.5, rateA: 1, rateB: -1.5, holdA: 0, holdB: 1 };
    const u = unpackDecks(packDecks(v))!;
    expect(u.xf).toBeCloseTo(0.37, 3);
    expect(u.volA).toBeCloseTo(0.8, 3);
    expect(u.offA).toBeCloseTo(12.345, 3);
    expect(u.offB).toBeCloseTo(-0.5, 3);
    expect(u.rateB).toBeCloseTo(-1.5, 2);
    expect([u.holdA, u.holdB]).toEqual([0, 1]);
    expect(unpackDecks([1, 2])).toBeNull();
  });
});

describe('measuring a dropped-in song (tempo.ts)', () => {
  it('finds the tempo, the first downbeat and the bars of a beat', () => {
    const sr = 11025,
      bpm = 126,
      first = 0.4,
      secs = 40;
    const x = new Float32Array(sr * secs);
    const beat = 60 / bpm;
    let seed = 1;
    for (let k = 0; first + k * beat < secs; k++) {
      const t0 = Math.round((first + k * beat) * sr);
      // A kick on every beat (louder on the one), a hat on the off-beats.
      const amp = k % 4 === 0 ? 1 : 0.6;
      for (let i = 0; i < sr * 0.12 && t0 + i < x.length; i++) x[t0 + i] += amp * Math.sin(2 * Math.PI * 60 * (i / sr)) * Math.exp(-i / (sr * 0.04));
      const h = Math.round((first + (k + 0.5) * beat) * sr);
      for (let i = 0; i < sr * 0.03 && h + i < x.length; i++) {
        seed = (seed * 16807) % 2147483647;
        x[h + i] += 0.15 * (seed / 1073741823 - 1) * Math.exp(-i / (sr * 0.008));
      }
    }
    const m = measureTrack(x, sr);
    expect(m.bpm).toBeCloseTo(bpm, 0);
    // (Its grid sits a touch after the onsets, like index.json's.)
    const offBeats = (m.firstBeat - first) / beat;
    expect(Math.abs(offBeats - Math.round(offBeats))).toBeLessThan(0.15);
    expect(m.bars).toBeGreaterThan(18);
    expect(m.perBar).toHaveLength(m.bars);
  });
});

describe("her audience", () => {
  const free = () => true;
  const dancers = Array.from({ length: 6 }, (_, k) => {
    const p = new Person('watch', { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short', height: 1.8 });
    p.pos.set(k < 2 ? 42 + k : 48 + k, 0, k < 2 ? STAGE.z1 + 0.9 : -29.5);
    p.homeYaw = Math.PI;
    return p;
  });
  const extras = Array.from({ length: 4 }, () => new Person('watch', { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short', height: 1.8 }));

  it('has places in front of her stage, best first', () => {
    const s = audienceSpots(free);
    expect(s.length).toBeGreaterThan(20);
    for (const v of s) expect(v.y).toBeGreaterThan(STAGE.z1);
    expect(Math.abs(s[0].x - STAGE.spot.x)).toBeLessThan(0.5);
  });

  it('drifts over after the call, a few at a time, everyone in place by the fade, and goes home after: from the clock alone', () => {
    const a = new Audience(dancers, extras, free, Math.PI, GATHER_OVER);
    const her = new THREE.Vector3(STAGE.spot.x, STAGE.y, STAGE.spot.z);
    a.update(0.1, { gather: -1, since: Infinity }, her);
    expect(extras.every((p) => p.away)).toBe(true);
    const home = dancers.map((p) => p.pos.clone());
    // Staggered: each sets off at their own moment through the minute, not all at once at the end.
    const walkers = a.members.filter((m) => m.arrive > m.go);
    const go = walkers.map((m) => m.go).sort((x, y) => x - y);
    expect(go[go.length - 1] - go[0]).toBeGreaterThan(GATHER_OVER * 0.4);
    for (const g of go) expect(go.filter((h) => h >= g && h < g + 5).length).toBeLessThanOrEqual(Math.ceil(walkers.length / 3));
    for (const m of walkers) expect(m.arrive).toBeLessThanOrEqual(GATHER_OVER);
    // In their places by the end of the gathering (the DJ's faded out), and through her set.
    a.update(0.1, { gather: GATHER_OVER, since: Infinity }, her);
    expect(extras.every((p) => !p.away)).toBe(true);
    expect(a.here).toBe(4);
    for (const p of [...dancers, ...extras]) {
      expect(p.pos.z).toBeGreaterThan(STAGE.z1);
      expect(p.pos.z).toBeLessThan(STAGE.z1 + 3);
      expect(p.pos.x).toBeGreaterThan(STAGE.x0 - 0.5);
      expect(p.pos.x).toBeLessThan(STAGE.x1 + 0.5);
    }
    // Two clients at the same moment see the same crowd.
    a.update(0.1, { gather: 200, since: Infinity }, her);
    const again = dancers.map((p) => p.pos.clone());
    const b = new Audience(dancers, extras, free, Math.PI, GATHER_OVER);
    b.update(0.1, { gather: 200, since: Infinity }, her);
    dancers.forEach((p, i) => expect(p.pos.distanceTo(again[i])).toBeLessThan(1e-9));
    // Mid-gathering: the first extras are in, the last aren't yet.
    a.update(0.1, { gather: 20, since: Infinity }, her);
    expect(extras[0].away).toBe(false);
    expect(extras[3].away).toBe(true);
    // A minute after her set: everyone's home, the extras gone.
    a.update(0.1, { gather: -1, since: 60 }, her);
    expect(extras.every((p) => p.away)).toBe(true);
    dancers.forEach((p, i) => expect(p.pos.distanceTo(home[i])).toBeLessThan(1e-6));
  });
});
