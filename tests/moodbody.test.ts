import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOOD_BODY, MoodBody, freshCueState, moodBodyPose, moodCues, type MoodBodyIn, type MoodCueIn } from '../src/client/moodbody';

const base: MoodBodyIn = { mood: 5, dist: 1.5, staff: false, prop: 'none', seed: 0.2, rel: 0, busy: false };
const cue = (o: Partial<MoodCueIn>): MoodCueIn => ({ band: 'neutral', dist: 3, prevDist: 3, looking: false, talking: false, speaking: false, busy: false, staff: false, now: 100, ...o });

describe('mood body language by band (moodbody.ts)', () => {
  it('neutral: nothing added', () => {
    for (const mood of [4, 5, 6, 7]) expect(moodBodyPose({ ...base, mood })).toEqual({ band: 'neutral', arms: 'none', turn: 0, open: 0 });
  });

  it('unhappy and near you: arms crossed (or hands on hips) and a shoulder turned away from you', () => {
    const p = moodBodyPose({ ...base, mood: 2, seed: 0.2 });
    expect(p.band).toBe('unhappy');
    expect(p.arms).toBe('cross');
    expect(Math.abs(p.turn)).toBeGreaterThan(0.25);
    expect(moodBodyPose({ ...base, mood: 2, seed: 0.8 }).arms).toBe('hips');
    // A drink in hand: one hand on the hip, not folded arms.
    expect(moodBodyPose({ ...base, mood: 2, prop: 'glass' }).arms).toBe('hips');
    // You on their left (rel > 0): they turn to their right (turn < 0), and the other way round.
    expect(moodBodyPose({ ...base, mood: 2, rel: 0.6 }).turn).toBeLessThan(0);
    expect(moodBodyPose({ ...base, mood: 2, rel: -0.6 }).turn).toBeGreaterThan(0);
    // Deeper in the band: a little more of it.
    expect(Math.abs(moodBodyPose({ ...base, mood: 1 }).turn)).toBeGreaterThan(Math.abs(moodBodyPose({ ...base, mood: 3 }).turn));
  });

  it('unhappy staff stay professional: no crossed arms, only a cooler half-turn', () => {
    const p = moodBodyPose({ ...base, mood: 1, staff: true });
    expect(p.arms).toBe('none');
    expect(Math.abs(p.turn)).toBeGreaterThan(0);
    expect(Math.abs(p.turn)).toBeLessThan(MOOD_BODY.turn * 0.6);
  });

  it('unhappy but far away, busy, seated or walking: no posture', () => {
    expect(moodBodyPose({ ...base, mood: 1, dist: 6 }).arms).toBe('none');
    expect(moodBodyPose({ ...base, mood: 1, busy: true })).toMatchObject({ arms: 'none', turn: 0 });
  });

  it('happy: an open posture near you, nothing far off', () => {
    expect(moodBodyPose({ ...base, mood: 9 })).toEqual({ band: 'happy', arms: 'none', turn: 0, open: 1 });
    expect(moodBodyPose({ ...base, mood: 9, dist: 7 }).open).toBe(0);
  });
});

describe('mood cues (moodbody.ts moodCues)', () => {
  it('unhappy: a head shake as you come up, and a step back when you get within a metre (not too often)', () => {
    const s = freshCueState();
    expect(moodCues(cue({ band: 'unhappy', dist: 3, prevDist: 3.2 }), s)).toEqual({});
    expect(moodCues(cue({ band: 'unhappy', dist: 2, prevDist: 2.3 }), s)).toEqual({ shake: true });
    const c = moodCues(cue({ band: 'unhappy', dist: 0.8, prevDist: 1.1, now: 102 }), s);
    expect(c.stepBack).toBe(true);
    expect(c.shake).toBeUndefined(); // the shake had its turn just now
    expect(moodCues(cue({ band: 'unhappy', dist: 0.8, prevDist: 0.8, now: 103 }), s).stepBack).toBeUndefined();
    expect(moodCues(cue({ band: 'unhappy', dist: 0.8, prevDist: 0.8, now: 102 + MOOD_BODY.stepGap }), s).stepBack).toBe(true);
    // Staff don't step back.
    expect(moodCues(cue({ band: 'unhappy', dist: 0.8, staff: true }), freshCueState()).stepBack).toBeUndefined();
  });

  it('happy: a wave when you come within 3 m looking at them, once per approach', () => {
    const s = freshCueState();
    expect(moodCues(cue({ band: 'happy', dist: 2.5, looking: false }), s).wave).toBeUndefined();
    expect(moodCues(cue({ band: 'happy', dist: 2.5, looking: true }), s).wave).toBe(true);
    expect(moodCues(cue({ band: 'happy', dist: 2, looking: true, now: 200 }), s).wave).toBeUndefined();
    // A step back (or a lean) and straight back in: no second wave.
    for (let t = 201; t < 206; t += 0.1) moodCues(cue({ band: 'happy', dist: 6, now: t }), s);
    expect(moodCues(cue({ band: 'happy', dist: 2.5, looking: true, now: 206 }), s).wave).toBeUndefined();
    // Walk off for a minute and come back: another wave.
    for (let t = 207; t < 270; t += 0.1) moodCues(cue({ band: 'happy', dist: 8, now: t }), s);
    expect(moodCues(cue({ band: 'happy', dist: 2.5, looking: true, now: 270 }), s).wave).toBe(true);
  });

  it('happy and talking with you: nods while they listen, and now and then a laugh', () => {
    const s = freshCueState();
    let nods = 0,
      laughs = 0;
    for (let t = 0; t < 120; t += 0.5) {
      const c = moodCues(cue({ band: 'happy', dist: 1.2, talking: true, now: 1000 + t }), s, () => 0.3);
      if (c.nod) nods++;
      if (c.laugh) laughs++;
    }
    expect(nods).toBeGreaterThan(12);
    expect(laughs).toBeGreaterThan(3);
    // Not while they're talking.
    const q = freshCueState();
    for (let t = 0; t < 30; t += 0.5) expect(moodCues(cue({ band: 'happy', dist: 1.2, talking: true, speaking: true, now: 2000 + t }), q)).toEqual({});
  });

  it('neutral: no cues', () => {
    const s = freshCueState();
    for (const dist of [0.5, 1.5, 2.5]) expect(moodCues(cue({ band: 'neutral', dist, prevDist: dist + 1, looking: true, talking: true }), s)).toEqual({});
  });

  it('the driver writes the posture onto the person near you and starts the cues', () => {
    const mk = (uid: number, x: number, z: number) =>
      ({ uid, pos: new THREE.Vector3(x, 0, z), yaw: Math.PI, role: 'watch', prop: 'none', moving: 0, seated: false, fight: null, performer: null, show: null, driven: false, lie: 0, swimHead: null, moodArms: 0, moodArmsKind: 'cross', moodTurn: 0, moodOpen: 0, shakeT: 0, beamT: 0, waveT: 0, nodT: 0, angry: 0, attendUntil: 0 }) as never as import('../src/client/people').Person;
    const sad = mk(1, 0, -2.0);
    const glad = mk(2, 0.3, -2.6);
    const far = mk(3, 0, -20);
    const moods = new Map([
      [sad, 2],
      [glad, 9],
      [far, 1],
    ]);
    const stepped: number[] = [];
    let now = 0;
    const body = new MoodBody({
      people: () => [sad, glad, far],
      mood: (p) => moods.get(p) ?? null,
      feet: () => new THREE.Vector3(0, 0, 0),
      forward: () => new THREE.Vector3(0, 0, -1),
      now: () => now,
      talkingWith: () => false,
      speaking: () => false,
      stepBack: (p) => stepped.push(p.uid),
      laugh: () => false,
    });
    for (let i = 0; i < 40; i++) {
      now += 0.05;
      body.update(0.05);
    }
    expect(sad.moodArms).toBeGreaterThan(0.9);
    expect(Math.abs(sad.moodTurn)).toBeGreaterThan(0.2);
    expect(glad.moodOpen).toBeGreaterThan(0.9);
    expect(glad.waveT).toBeGreaterThan(0); // you're looking their way, within 3 m
    expect(glad.beamT).toBeGreaterThan(0);
    expect(far.moodArms).toBe(0);
    // You come right up to the unhappy one: a step back (and a shake).
    sad.pos.set(0, 0, -0.7);
    now += 0.05;
    body.update(0.05);
    expect(stepped).toEqual([1]);
    expect(body.stats.stepBack).toBe(1);
    expect(body.stats.wave).toBe(1);
  });
});
