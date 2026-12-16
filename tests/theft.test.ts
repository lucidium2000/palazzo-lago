import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { THEFT, TheftWatch, canOwn, noticed, ownerOf, sees, theftPower, type OwnerLike, type Probe } from '../src/client/theft';
import { Anger, FIGHT_AT, provocation, temperament } from '../src/client/fight/anger';
import { MOOD_RULES, MoodBook } from '../src/client/mood';
import { MOOD_KEYS, MOOD_LINES } from '../src/client/moodlines';
import { Thefts, looseLoot } from '../src/client/theftwatch';
import type { Person } from '../src/client/people';
import type { Drink } from '../src/client/lounge';

/** Someone at (x, z) facing `yaw` (forward: sin, cos). */
const guy = (uid: number, x: number, z: number, yaw = 0, o: Partial<OwnerLike> = {}): OwnerLike => ({ pos: { x, y: 0, z }, yaw, uid, ...o });

describe('whose is it (theft.ts)', () => {
  it('a drink or chips on the table right in front of a guest are theirs; on the floor, overhead or a step away, nobody’s', () => {
    const a = guy(1, 0, 0),
      b = guy(2, 2, 0);
    expect(ownerOf([a, b], { x: 0, y: 0.75, z: 0.5 }, 'drink')).toBe(a);
    expect(ownerOf([a, b], { x: 1.6, y: 1.05, z: 0 }, 'money')).toBe(b);
    expect(ownerOf([a, b], { x: 0, y: 0.05, z: 0.5 }, 'drink')).toBeNull();
    expect(ownerOf([a, b], { x: 0, y: 2.1, z: 0.5 }, 'drink')).toBeNull();
    expect(ownerOf([a, b], { x: 1, y: 0.75, z: 0 }, 'drink')).toBeNull();
  });

  it('not a friend’s avatar, a performer, someone walking past; staff never own a drink in front of them, but do own chips', () => {
    expect(canOwn(guy(1, 0, 0, 0, { driven: true }), 'drink')).toBe(false);
    expect(canOwn(guy(1, 0, 0, 0, { performer: 'singer' }), 'drink')).toBe(false);
    expect(canOwn(guy(1, 0, 0, 0, { moving: 1 }), 'drink')).toBe(false);
    const bartender = guy(3, 0, 0.3, 0, { role: 'bartender' }),
      patron = guy(4, 0, -0.6, 0, { role: 'patron' });
    // The glass on the bar: nearer the bartender, but the patron's.
    expect(ownerOf([bartender, patron], { x: 0, y: 1.1, z: 0 }, 'drink')).toBe(patron);
    expect(ownerOf([guy(5, 0, 0.4, 0, { role: 'croupier' })], { x: 0, y: 0.8, z: 0 }, 'money')?.uid).toBe(5);
  });

  it('they notice what’s in front of them or right by them; behind their back, only if someone near them saw', () => {
    const o = guy(1, 0, 0, 0); // facing +z
    expect(sees(o, { x: 0, z: 3 })).toBe(true);
    expect(sees(o, { x: 0, z: -3 })).toBe(false);
    expect(sees(o, { x: 0, z: -0.8 })).toBe(true); // right by them
    expect(noticed(o, { x: 0, z: -3 }, [o])).toBeNull();
    const friend = guy(2, 1, -5, 0); // facing +z, toward it
    expect(noticed(o, { x: 0, z: -3 }, [o, friend])).toBe('told');
    expect(noticed(o, { x: 0, z: -3 }, [o, guy(3, 30, 0, 0)])).toBeNull();
  });

  it('a theft is more likely to come to blows than a shove: a hot-head goes for you on the first, anyone already annoyed on the next', () => {
    expect(provocation('stolen', theftPower('drink', 5))).toBeGreaterThan(provocation('pushed', 1) * 4);
    expect(theftPower('money', 5)).toBeGreaterThan(theftPower('drink', 5));
    expect(theftPower('drink', 2)).toBeGreaterThan(theftPower('drink', 5));
    // Sal (a hot-head): one stolen drink.
    expect(new Anger(temperament('sal')).add('stolen', theftPower('drink', 5))).toBe(true);
    // An average guest: annoyed, not yet...
    const a = new Anger(temperament('marcus'));
    expect(a.add('stolen', theftPower('drink', 5))).toBe(false);
    expect(a.annoyed).toBe(true);
    // ...but the next one (or chips, once fed up) and they come at you.
    expect(a.add('stolen', theftPower('money', 2))).toBe(true);
    expect(a.level).toBeGreaterThanOrEqual(FIGHT_AT);
    // Give it back: they calm down (+3, after -4).
    expect(MOOD_RULES.steal.delta).toBe(-4);
    expect(MOOD_RULES.returned.delta).toBe(3);
    const book = new MoodBook();
    const v0 = book.get(7);
    book.apply(7, 'steal', 'me', 0);
    book.apply(7, 'returned', 'me', 1);
    expect(book.get(7)).toBe(Math.min(10, Math.max(1, v0 - 4)) + 3);
  });
});

describe('carried off, drunk or pocketed (TheftWatch)', () => {
  const owner = guy(1, 0, 0, 0);
  const from = { x: 0, y: 0.75, z: 0.5 };
  const thing = {};
  const run = (w: TheftWatch<OwnerLike>, t: number, p: Probe | null, people: OwnerLike[] = [owner]) => w.update(t, () => p, people);
  const at = (x: number, z: number, held = true, used = false): Probe => ({ at: { x, y: 0.9, z }, held, used, gone: false });

  it('picked up and put straight back: nothing', () => {
    const w = new TheftWatch<OwnerLike>();
    w.took(thing, 'drink', owner, from);
    expect(run(w, 0.1, at(0.1, 0.6))).toEqual([]);
    expect(run(w, 0.5, at(0.1, 0.55, false))).toEqual([]);
    expect(w.size).toBe(0);
  });

  it('carried more than half a metre away: stolen (they see it), the same reaction as a snatch', () => {
    const w = new TheftWatch<OwnerLike>();
    w.took(thing, 'drink', owner, from);
    expect(run(w, 0.1, at(0.2, 0.7))).toEqual([]);
    const e = run(w, 0.3, at(0.2, 0.5 + THEFT.carry + 0.05));
    expect(e).toEqual([{ k: 'theft', owner, loot: 'drink', how: 'self', key: thing }]);
  });

  it('drunk from right there, or a chip pocketed: stolen', () => {
    const w = new TheftWatch<OwnerLike>();
    w.took(thing, 'drink', owner, from);
    expect(run(w, 0.5, at(0.1, 0.6, true, true))[0]).toMatchObject({ k: 'theft', how: 'self' });
    const chip = {};
    w.took(chip, 'money', owner, from);
    expect(w.update(1, (k) => (k === chip ? { at: from, held: false, used: true, gone: true } : null), [owner])[0]).toMatchObject({ k: 'theft', loot: 'money' });
  });

  it('behind their back: a witness tells them a moment later; nobody saw it: you got away with it', () => {
    const back = guy(1, 0, 0, Math.PI); // facing -z, the drink behind them at +z
    const far = { x: 0, y: 0.75, z: 1.5 };
    const w = new TheftWatch<OwnerLike>();
    w.took(thing, 'drink', back, far);
    const saw = guy(2, 2, 4, Math.PI * 1.2);
    expect(run(w, 1, at(1, 3), [back, saw])).toEqual([]);
    expect(run(w, 1 + THEFT.tellS - 0.1, at(1, 3), [back, saw])).toEqual([]);
    expect(run(w, 1 + THEFT.tellS + 0.1, at(1, 3), [back, saw])).toEqual([{ k: 'theft', owner: back, loot: 'drink', how: 'told', key: thing }]);
    const w2 = new TheftWatch<OwnerLike>();
    w2.took(thing, 'drink', back, far);
    expect(run(w2, 1, at(1, 3), [back])).toEqual([]);
    expect(w2.size).toBe(0);
  });

  it('given back in time (put back where it was, or handed to them) calms them; too late, it stays stolen', () => {
    const w = new TheftWatch<OwnerLike>();
    w.took(thing, 'drink', owner, from);
    run(w, 0, at(2, 2));
    expect(run(w, 2, at(0.1, 0.6, false))).toEqual([{ k: 'returned', owner, loot: 'drink', key: thing }]);
    const k2 = {};
    w.took(k2, 'money', owner, from);
    w.update(10, () => at(2, 2), [owner]);
    expect(w.gave(owner, 12)).toMatchObject({ k: 'returned', loot: 'money' });
    const k3 = {};
    w.took(k3, 'money', owner, from);
    w.update(20, () => at(2, 2), [owner]);
    expect(w.gave(owner, 20 + THEFT.backS + 1)).toBeNull();
    // Out of their hand: only handing it back counts.
    const k4 = {};
    w.stole(k4, 'drink', owner, null, 30);
    expect(w.update(31, () => at(0, 0.5, false), [owner])).toEqual([]);
    expect(w.gave(owner, 32)?.key).toBe(k4);
  });
});

describe('theft, wired (theftwatch.ts)', () => {
  /** Guests round a table, and what the thief did. */
  function scene() {
    const scn = new THREE.Scene();
    const mk = (uid: number, x: number, z: number, yaw: number, extra: Partial<Person> = {}) => Object.assign({ uid, pos: new THREE.Vector3(x, 0, z), yaw, role: 'patron', mood: 5, moving: 0, driven: false, culled: false, away: false, performer: null, fight: null }, extra) as unknown as Person;
    const vinnie = mk(1, 0, 0, 0);
    const pal = mk(2, 1, 0.2, 0);
    const dealer = mk(3, 3, 3, Math.PI, { role: 'croupier' } as Partial<Person>);
    const people = [vinnie, pal, dealer];
    const log: string[] = [];
    const t = new Thefts({
      people: () => people,
      isMine: () => false,
      moodEvent: (p, ev) => log.push(`mood:${p.uid}:${ev}`),
      provoke: (p, k, w) => log.push(`provoke:${p.uid}:${k}:${w.toFixed(1)}`),
      calm: (p) => log.push(`calm:${p.uid}`),
      summonSecurity: (p) => log.push(`security:${p.uid}`),
      crew: () => false,
      stolenFrom: (p, loot) => (log.push(`line:${p.uid}:${loot}`), 1),
      witnessed: (p) => (log.push(`witness:${p.uid}`), 1),
    });
    const glass = () => {
      const g = new THREE.Group();
      g.position.set(0, 0.76, 0.55);
      scn.add(g);
      return { group: g, level: 0.8, remote: false } as unknown as Drink;
    };
    return { scn, people, vinnie, pal, dealer, t, log, glass };
  }

  it('their drink on the table, carried off: "Hey! That\'s mine!", -4, the one beside them -2, and a fight more likely', () => {
    const s = scene();
    const d = s.glass();
    s.t.tookDrink(d);
    const hand = new THREE.Group();
    s.scn.add(hand);
    hand.attach(d.group);
    s.t.update(0.1);
    expect(s.log).toEqual([]);
    hand.position.set(0.3, 0.2, 1.2);
    s.t.update(0.1);
    expect(s.log).toContain('mood:1:steal');
    expect(s.log).toContain('provoke:1:stolen:0.6');
    expect(s.log).toContain('line:1:drink');
    expect(s.log).toContain('mood:2:witness');
    expect(s.log).toContain('witness:2');
    expect(s.log.some((l) => l.startsWith('security'))).toBe(false);
    // Put back where it was within a few seconds: they calm down.
    s.scn.attach(d.group);
    d.group.position.set(0.05, 0.76, 0.5);
    s.t.update(2);
    expect(s.log.slice(-2)).toEqual(['mood:1:returned', 'calm:1']);
    // Theirs again: take it off again and it's a theft again.
    s.log.length = 0;
    s.t.tookDrink(d);
    hand.attach(d.group);
    hand.position.set(2, 0, 3);
    s.t.update(10);
    expect(s.log).toContain('mood:1:steal');
  });

  it('a glass served to you, or one you set down yourself, is yours wherever it stands', () => {
    const s = scene();
    const d = s.glass();
    s.t.tookDrink(d, true);
    s.t.tookDrink(d);
    expect(s.t.watch.size).toBe(0);
  });

  it('chips in front of a guest, pocketed with the dealer watching: they get mad and the dealer calls security', () => {
    const s = scene();
    // The dealer right beside them.
    s.dealer.pos.set(0.5, 0, 1.2);
    const it = { id: 'c1', kind: { key: 'chip25' }, liquid: null, level: 0, bites: 0, gone: false, holder: null as string | null, proxy: null, body: { pos: new THREE.Vector3(0.1, 0.77, 0.5) } };
    expect(looseLoot(it as never)).toBe('money');
    s.t.tookItem(it as never);
    it.holder = 'vr';
    s.t.update(0.1);
    // Into your wallet.
    it.gone = true;
    s.t.update(0.1);
    expect(s.log).toContain('mood:1:steal');
    expect(s.log).toContain('line:1:money');
    expect(s.log).toContain('provoke:1:stolen:0.9');
    expect(s.log).toContain('security:3');
  });

  it('snatched out of a guest’s hand: the same reaction at once; handed back quickly, they calm down', () => {
    const s = scene();
    const d = s.glass();
    s.t.snatched(s.vinnie, d);
    expect(s.log).toContain('mood:1:steal');
    expect(s.log).toContain('provoke:1:stolen:0.6');
    s.t.update(1);
    expect(s.t.gave(s.vinnie)).toBe(true);
    expect(s.log.slice(-2)).toEqual(['mood:1:returned', 'calm:1']);
  });
});

describe('lines for money taken (moodlines.ts)', () => {
  it('every speaker has one, recorded-only until it is (dialogue.moodLine), short', () => {
    expect(MOOD_KEYS).toContain('steal_money');
    let chars = 0;
    for (const [id, set] of Object.entries(MOOD_LINES)) {
      expect(set.steal_money.length, id).toBeGreaterThan(0);
      for (const l of set.steal_money) {
        expect(l).toMatch(/chips|money|tip/i);
        chars += l.length;
      }
    }
    expect(chars).toBeLessThan(3000);
  });
});
