import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakedom';
import { Person, randomLook } from '../src/client/people';
import { MouthPlay, type MouthPlayDeps } from '../src/client/mouthplay';
import type { MoodEvent } from '../src/client/mood';
import { mouthOf } from '../src/client/voices';
import { tiltToDrink } from '../src/client/sipping';
import { SIP_MAX_S } from '../src/client/mouthreact';
import { mouthOwn } from '../src/client/mouthlines';

beforeAll(() => installFakeDom());
afterEach(() => vi.restoreAllMocks());

/** A MouthPlay with stand-ins for the world: one guest (Vinnie by default) in front of you, alone (no room). */
function world(o: { id?: string; role?: Person['role']; mood?: number | null } = {}) {
  const p = new Person(o.role ?? 'wander', { ...randomLook(), kind: 'male_suit', dress: false, hair: 0x2e1f15, height: 1.8 });
  p.uid = 12;
  p.pos.set(0, 0, 0);
  p.yaw = 0;
  const moods: [Person, MoodEvent][] = [];
  const fed: { bites: number }[] = [];
  const toasts: string[] = [];
  const sounds: string[] = [];
  const right = { index: 1, carried: null as THREE.Object3D | null, held: null, ctrl: { userData: { handedness: 'right', connected: true } }, grip: new THREE.Group(), pos: new THREE.Vector3() };
  const friendsList: { id: string; name: string; person: Person | null }[] = [];
  const crowd = { people: [p], now: 0, speak: () => {} };
  const deps = {
    hands: { hands: [right], onHaptic: () => {}, fingertips: () => null, palmPos: () => false },
    crowd,
    faces: { layoutOf: () => null, openOf: new WeakMap() },
    loose: {
      itemOf: () => null,
      scaleOf: () => 1,
      feed: (it: { bites: number }) => {
        it.bites--;
        fed.push(it);
        return true;
      },
    },
    dialogue: {
      speakerOf: () => ({ id: o.id ?? 'vinnie', voice: 'el_' + (o.id ?? 'vinnie'), alt: 'am_onyx' }),
      character: () => ({ id: o.id ?? 'vinnie' }),
      title: () => 'Vinnie',
      laugh: () => false,
      witnessed: () => 0,
    },
    sound: { play: (n: string) => sounds.push(n), playLocal: (n: string) => sounds.push(n) },
    hud: { toast: (t: string) => toasts.push(t) },
    inXR: () => true,
    feet: () => new THREE.Vector3(0, 0, 0.6),
    moodOf: () => (o.mood === undefined ? 5 : o.mood),
    moodEvent: (q: Person, ev: MoodEvent) => moods.push([q, ev]),
    crewName: () => 'Rocco',
    friends: () => friendsList,
  } as unknown as MouthPlayDeps;
  const mp = new MouthPlay(deps);
  return { p, mp, moods, fed, toasts, sounds, right, friendsList };
}

/** A glass held to their lips, tipped `tilt` from upright toward them. */
function glassAt(p: Person, tilt: number) {
  const group = new THREE.Group();
  const drink = { group, rimHeight: 0.1, rimRadius: 0.04, level: 1, strength: 1, feeding: false, remote: false, setLevel(l: number) { this.level = Math.max(0, l); } };
  group.rotation.x = -tilt;
  group.updateMatrixWorld(true);
  const lips = mouthOf(p)()!.clone().add(new THREE.Vector3(0, 0, 0.012));
  const rim = group.localToWorld(new THREE.Vector3(0, drink.rimHeight, 0));
  group.position.add(lips.sub(rim));
  group.updateMatrixWorld(true);
  return drink;
}

const frames = (mp: MouthPlay, s: number) => {
  for (let t = 0; t < s; t += 1 / 72) mp.update(1 / 72);
};

describe('putting things in mouths (mouthplay.ts)', () => {
  it('a finger: the recoil, the spit, a swat, -3, their line (a caption until recorded)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const w = world();
    w.mp.poke(w.p, 'finger');
    expect(w.p.mouthAct?.kind).toBe('recoil');
    expect(w.p.snapX).toBeGreaterThan(0.2);
    expect(w.p.angry).toBeGreaterThan(0.5);
    expect(w.sounds).toContain('spit');
    expect(w.moods).toEqual([[w.p, 'finger']]);
    expect(w.mp.log.at(-1)).toMatchObject({ obj: 'finger', react: 'recoil', mine: true });
    expect(mouthOwn('vinnie', 'finger')).toContain(w.mp.log.at(-1)!.line);
    // A second touch straight after doesn't count (they're still reacting).
    w.mp.poke(w.p, 'finger');
    frames(w.mp, 2);
  });

  it('food: they take a bite (the food loses one), chew, +1; fed again and again they\'re stuffed', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    const w = world();
    const slice = { bites: 3, kind: { food: { bites: 3 }, key: 'pizza' } };
    w.mp.poke(w.p, 'food', { item: slice as never });
    expect(slice.bites).toBe(2);
    expect(w.p.chewT).toBeGreaterThan(1);
    expect(w.p.mouthAct?.kind).toBe('chew');
    expect(w.sounds).toContain('chew');
    expect(w.moods.map((m) => m[1])).toEqual(['fed']);
    for (let i = 0; i < 2; i++) {
      frames(w.mp, 3);
      w.mp.poke(w.p, 'food', { item: slice as never });
    }
    expect(slice.bites).toBe(0);
    frames(w.mp, 3);
    w.mp.poke(w.p, 'food', { item: slice as never });
    expect(w.mp.log.at(-1)!.react).toBe('stuffed');
    expect(w.mp.stats.bites).toBe(3);
  });

  it('a drink tipped to their lips: they sip, the level goes down, it goes to their head; staff on duty say no', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    const w = world();
    const d = glassAt(w.p, tiltToDrink(1) + 0.15);
    w.right.carried = d.group;
    w.mp.poke(w.p, 'drink', { drink: d as never, hand: w.right as never });
    expect(w.mp.log.at(-1)!.react).toBe('sip');
    expect(w.mp.sipping(w.p)).toBe(true);
    frames(w.mp, 1.5);
    expect(d.level).toBeLessThan(0.95);
    expect(d.level).toBeGreaterThan(0.6);
    expect(d.feeding).toBe(true);
    expect(w.mp.tipsyOf(w.p)).toBeGreaterThan(0);
    expect(w.p.mouthAct?.kind).toBe('sip');
    frames(w.mp, SIP_MAX_S);
    expect(w.mp.sipping(w.p)).toBe(false);
    expect(d.feeding).toBe(false);
    expect(w.mp.stats.splutters).toBe(0);
    const staff = world({ id: 'bartender', role: 'bartender' });
    staff.mp.poke(staff.p, 'drink', { drink: glassAt(staff.p, 1) as never });
    expect(staff.mp.log.at(-1)!.react).toBe('refuse');
    expect(staff.p.mouthAct?.kind).toBe('lean');
  });

  it('poured down them too fast: they splutter and cough, wet in the face, -2', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    const w = world();
    const d = glassAt(w.p, Math.PI * 0.75);
    w.right.carried = d.group;
    w.mp.poke(w.p, 'drink', { drink: d as never, hand: w.right as never });
    frames(w.mp, 2);
    expect(w.mp.stats.splutters).toBe(1);
    expect(w.mp.log.at(-1)!.react).toBe('splutter');
    expect(w.p.wetT).toBeGreaterThan(0);
    expect(w.sounds).toContain('cough');
    expect(w.moods.map((m) => m[1])).toContain('splutter');
  });

  it("a hand over the mouth: \"mmph\", pushed off; your crew make a joke of it (and keep no mood)", () => {
    const w = world();
    w.mp.poke(w.p, 'hand');
    expect(w.sounds).toContain('mmph');
    expect(w.p.mouthAct?.kind).toBe('push');
    expect(w.moods.map((m) => m[1])).toEqual(['gag']);
    const c = world({ id: 'crew_rocco', role: 'buddy', mood: null });
    c.p.uid = -1;
    c.mp.poke(c.p, 'finger');
    expect(c.mp.log.at(-1)).toMatchObject({ react: 'laughOff' });
    expect(c.moods).toEqual([]);
  });

  it("a friend's avatar: their head jolts, you hear it, and nothing's decided for them", () => {
    const w = world();
    w.p.driven = true;
    w.friendsList.push({ id: 'f1', name: 'Mikey', person: w.p });
    w.mp.poke(w.p, 'finger');
    expect(w.p.snapX).toBeGreaterThan(0.1);
    expect(w.mp.stats.friends).toBe(1);
    expect(w.mp.log.length).toBe(0);
    expect(w.moods).toEqual([]);
  });
});
