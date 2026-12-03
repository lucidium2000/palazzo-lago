import { describe, expect, it } from 'vitest';
import { bystanders, clampMood, MOOD_DRIFT, MoodBook, moodBand, speakers, startMood, WITNESS_R } from '../src/client/mood';
import { moodFrown, moodSmile } from '../src/client/faces';

/** The happiness scale (mood.ts). */
describe('mood: the rules', () => {
  it('everyone starts at 4, 5 or 6, the same on every machine (from their uid), and all three happen', () => {
    const seen = new Set<number>();
    for (let u = 0; u < 300; u++) {
      const v = startMood(u);
      expect([4, 5, 6]).toContain(v);
      expect(startMood(u)).toBe(v);
      expect(new MoodBook().get(u)).toBe(v);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([4, 5, 6]);
  });

  it('bands: 1-3 unhappy, 4-7 neutral, 8-10 happy; clamped to 1..10', () => {
    expect([1, 2, 3].map(moodBand)).toEqual(['unhappy', 'unhappy', 'unhappy']);
    expect([4, 5, 6, 7].map(moodBand)).toEqual(['neutral', 'neutral', 'neutral', 'neutral']);
    expect([8, 9, 10].map(moodBand)).toEqual(['happy', 'happy', 'happy']);
    expect(clampMood(-4)).toBe(1);
    expect(clampMood(14)).toBe(10);
  });

  it('each event: bump -1, nice +1, insult -1, slap -2, punch -3, theft -2, witness -1', () => {
    const cases: [Parameters<MoodBook['apply']>[1], number][] = [
      ['bump', -1],
      ['nice', 1],
      ['insult', -1],
      ['slap', -2],
      ['punch', -3],
      ['steal', -2],
      ['witness', -1],
    ];
    for (const [ev, d] of cases) {
      const b = new MoodBook();
      b.set(7, 5);
      expect(b.apply(7, ev, 'me', 100)).toBe(5 + d);
    }
  });

  it('fights: you win and they go all the way down to 1; they win and they come back to 5', () => {
    const b = new MoodBook();
    b.set(3, 9);
    expect(b.apply(3, 'fightWin', 'me', 1)).toBe(1);
    expect(b.apply(3, 'fightLoss', 'me', 2)).toBe(5);
    b.set(3, 2);
    expect(b.apply(3, 'fightLoss', 'me', 3)).toBe(5);
  });

  it('clamps at both ends', () => {
    const b = new MoodBook();
    b.set(1, 2);
    expect(b.apply(1, 'punch', 'me', 0)).toBe(1);
    expect(b.apply(1, 'punch', 'me', 1)).toBe(1);
    b.set(1, 10);
    expect(b.apply(1, 'nice', 'me', 50)).toBe(10);
  });

  it('debounce: a bump counts once per 2 s per person per player; "nice" once per 8 s per person whoever says it; slaps and punches every time', () => {
    const b = new MoodBook();
    b.set(1, 6);
    expect(b.apply(1, 'bump', 'a', 10)).toBe(5);
    expect(b.apply(1, 'bump', 'a', 11)).toBeNull();
    expect(b.apply(1, 'bump', 'b', 11)).toBe(4); // another player's bump
    expect(b.apply(1, 'bump', 'a', 12.1)).toBe(3);
    b.set(2, 5);
    expect(b.apply(2, 'nice', 'a', 0)).toBe(6);
    for (let t = 1; t < 8; t++) expect(b.apply(2, 'nice', t % 2 ? 'a' : 'b', t)).toBeNull();
    expect(b.apply(2, 'nice', 'a', 8)).toBe(7);
    b.set(3, 10);
    expect(b.apply(3, 'slap', 'a', 0)).toBe(8);
    expect(b.apply(3, 'slap', 'a', 0.1)).toBe(6);
    expect(b.apply(3, 'punch', 'a', 0.2)).toBe(3);
  });

  it('a theft is one hit (3 s per person per player)', () => {
    const b = new MoodBook();
    b.set(9, 6);
    expect(b.apply(9, 'steal', 'a', 0)).toBe(4);
    expect(b.apply(9, 'steal', 'a', 0.5)).toBeNull();
    expect(b.apply(9, 'steal', 'a', 3.5)).toBe(2);
  });

  it('drifts slowly back toward 5: a point per three minutes left alone', () => {
    const b = new MoodBook();
    b.set(1, 2, 'set', 0);
    b.set(2, 9, 'set', 0);
    b.drift(MOOD_DRIFT - 10);
    expect(b.get(1)).toBe(2);
    b.drift(MOOD_DRIFT + 1);
    expect(b.get(1)).toBe(3);
    expect(b.get(2)).toBe(8);
    b.drift(MOOD_DRIFT + 30);
    expect(b.get(1)).toBe(3);
    b.drift(2 * MOOD_DRIFT + 2);
    expect(b.get(1)).toBe(4);
  });

  it('snapshot: only who changed from where they started', () => {
    const b = new MoodBook();
    b.set(4, startMood(4));
    b.set(5, 1);
    expect(b.snapshot()).toEqual([[5, 1]]);
  });

  it('witnesses: people within about three feet of the one you hurt (not the victim, not your crew or friends), the nearest speak', () => {
    const P = (x: number, z: number, uid = 1, extra: Record<string, unknown> = {}) => ({ pos: { x, z }, uid, ...extra });
    const victim = P(0, 0, 10);
    const a = P(0.5, 0, 11),
      b = P(0, -0.85, 12),
      far = P(1.5, 0, 13),
      crew = P(0.3, 0, -1),
      friend = P(0.2, 0.2, 14, { driven: true }),
      singer = P(0.1, 0.1, 15, { performer: 'singer' });
    const near = bystanders([victim, a, b, far, crew, friend, singer], victim);
    expect(near).toEqual([a, b]);
    expect(WITNESS_R).toBeCloseTo(0.9);
    expect(speakers(near, victim, 1)).toEqual([a]);
    expect(speakers(near, victim, 2)).toEqual([a, b]);
  });

  it('faces: a soft smile when happy, a frown when fed up, nothing in between', () => {
    expect(moodSmile(5)).toBe(0);
    expect(moodSmile(8)).toBeGreaterThan(0);
    expect(moodSmile(10)).toBeGreaterThan(moodSmile(8));
    expect(moodSmile(10)).toBeLessThan(0.5); // a smile, never a laugh's grin (beamSmile is the brief bigger one)
    expect(moodFrown(4)).toBe(0);
    expect(moodFrown(1)).toBeGreaterThan(moodFrown(3));
  });
});
