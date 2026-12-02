import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { namedLookup } from '../src/client/named';

describe('namedLookup (zone culling asks for areas by name every frame)', () => {
  const scene = () => {
    const s = new THREE.Scene();
    for (let i = 0; i < 50; i++) s.add(new THREE.Group());
    const pool = new THREE.Group();
    pool.name = 'pool';
    s.add(pool);
    return { s, pool };
  };

  it('finds the object once and then answers without walking the scene', () => {
    const { s, pool } = scene();
    const spy = vi.spyOn(s, 'getObjectByName');
    const byName = namedLookup(s);
    for (let i = 0; i < 100; i++) expect(byName('pool')).toBe(pool);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('looks again once the object has left the scene (or been renamed)', () => {
    const { s, pool } = scene();
    const byName = namedLookup(s);
    expect(byName('pool')).toBe(pool);
    s.remove(pool);
    const pool2 = new THREE.Group();
    pool2.name = 'pool';
    s.add(pool2);
    expect(byName('pool')).toBe(pool2);
    pool2.name = 'deck';
    expect(byName('pool')).toBeUndefined();
  });

  it('a name not there yet is retried, but at most every retryMs', () => {
    const { s } = scene();
    let t = 0;
    const spy = vi.spyOn(s, 'getObjectByName');
    const byName = namedLookup(s, 1000, () => t);
    expect(byName('party-lights')).toBeUndefined();
    t = 500;
    expect(byName('party-lights')).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    const lights = new THREE.Group();
    lights.name = 'party-lights';
    s.add(lights);
    t = 1200;
    expect(byName('party-lights')).toBe(lights);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
