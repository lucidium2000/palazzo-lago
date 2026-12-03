import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { MARK, MoodMarks, markAlpha, markOf } from '../src/client/moodmark';

describe('mood change marks (moodmark.ts, "Show mood changes")', () => {
  beforeAll(() => installFakeDom());
  const person = (x = 0) => ({ pos: new THREE.Vector3(x, 0, -2), look: { height: 1.8 }, rig: null, culled: false });

  it('the face is the band it went to, the arrow the way it went; no change, no mark', () => {
    expect(markOf(5, 2)).toEqual({ band: 'unhappy', dir: 'down' });
    expect(markOf(7, 8)).toEqual({ band: 'happy', dir: 'up' });
    expect(markOf(6, 5)).toEqual({ band: 'neutral', dir: 'down' });
    expect(markOf(5, 5)).toBeNull();
  });

  it('fades in, holds, fades out over about 1.5 s', () => {
    expect(markAlpha(0)).toBe(0);
    expect(markAlpha(MARK.in)).toBe(1);
    expect(markAlpha(0.8)).toBe(1);
    expect(markAlpha(MARK.show - 0.1)).toBeGreaterThan(0);
    expect(markAlpha(MARK.show - 0.1)).toBeLessThan(1);
    expect(markAlpha(MARK.show)).toBe(0);
  });

  it('shows over their head for a moment when their mood changes near you, then goes', () => {
    const scene = new THREE.Scene();
    const m = new MoodMarks(scene);
    const p = person();
    expect(m.changed(p, 5, 3, 2)).toBe(true);
    expect(m.count).toBe(1);
    const s = scene.getObjectByName('mood-mark') as THREE.Sprite;
    expect(s).toBeTruthy();
    expect(s.position.y).toBeGreaterThan(1.8);
    expect(s.scale.x).toBeLessThan(0.2); // small
    m.update(0.5);
    expect((s.material as THREE.SpriteMaterial).opacity).toBe(1);
    m.update(1.1);
    expect(m.count).toBe(0);
    expect(scene.getObjectByName('mood-mark')).toBeUndefined();
  });

  it('one per person (a new change replaces theirs), none far away, none with the setting off', () => {
    const scene = new THREE.Scene();
    const m = new MoodMarks(scene);
    const p = person();
    m.changed(p, 5, 4, 2);
    m.changed(p, 4, 3, 2);
    expect(m.count).toBe(1);
    expect(m.last).toEqual({ band: 'unhappy', dir: 'down' });
    expect(m.changed(person(1), 5, 6, MARK.range + 1)).toBe(false);
    m.enabled = false;
    expect(m.changed(person(2), 5, 6, 2)).toBe(false);
    // Turning it off clears what's up.
    m.update(0.1);
    expect(m.count).toBe(0);
  });
});
