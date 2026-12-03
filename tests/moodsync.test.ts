import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { room, type Machine } from './helpers/sessionnet';
import { MoodSync } from '../src/client/net/moodsync';
import { startMood } from '../src/client/mood';

beforeAll(() => installFakeDom());

/** Moods are the room's (net/moodsync.ts): the host applies everyone's reports, everyone mirrors it. */
describe('moods in a room', () => {
  const rig = (ms: Machine[]) => {
    let t = 0;
    const syncs = ms.map((m) => {
      const s = new MoodSync(() => t);
      s.connect(m.session);
      m.tick.push((dt) => {
        if (m === ms[0]) t += dt;
        s.update();
      });
      return s;
    });
    return syncs;
  };

  for (const shape of ['mesh', 'star'] as const)
    it(`${shape}: a guest's slap and the host's bump land on the host's book, and every machine shows the same value`, async () => {
      const r = await room(
        [
          { x: 0, z: 0 },
          { x: 2, z: 0 },
          { x: 4, z: 0 },
        ],
        shape,
      );
      const [h, a, b] = rig(r.ms);
      r.step(60);
      h.book.set(12, 6);
      r.step(30);
      expect(a.get(12)).toBe(6);
      // The guest slaps: predicted at once there, applied on the host, mirrored everywhere.
      expect(a.report(12, 'slap')).toBe(2);
      r.step(40);
      expect(h.get(12)).toBe(2);
      expect(b.get(12)).toBe(2);
      expect(a.get(12)).toBe(2);
      // The host bumps them; the other guest punches.
      h.report(12, 'bump');
      b.report(12, 'punch');
      r.step(40);
      for (const s of [h, a, b]) expect(s.get(12)).toBe(1);
      // A fight the guest lost to them: back to 5 for everyone.
      a.report(12, 'fightLoss');
      r.step(40);
      for (const s of [h, a, b]) expect(s.get(12)).toBe(5);
      expect(h.log.some((e) => e.k === 'mdr' && e.ev === 'slap')).toBe(true);
    });

  it('the host debounces everyone\'s "nice" for a person (no spamming them happy from two machines)', async () => {
    const r = await room([
      { x: 0, z: 0 },
      { x: 2, z: 0 },
    ]);
    const [h, a] = rig(r.ms);
    r.step(60);
    h.book.set(30, 5);
    r.step(20);
    a.report(30, 'nice');
    r.step(5);
    h.report(30, 'nice');
    a.report(30, 'nice');
    r.step(40);
    expect(h.get(30)).toBe(6);
    expect(a.get(30)).toBe(6);
  });

  it('a friend who walks in late gets everyone who changed (a snapshot); untouched people start where they would anyway', async () => {
    const r = await room([
      { x: 0, z: 0 },
      { x: 2, z: 0 },
    ]);
    const syncs = rig(r.ms);
    r.step(60);
    const h = syncs[0];
    h.report(5, 'punch');
    h.book.set(7, 9);
    const want5 = h.get(5);
    r.step(30);
    const late = await r.join({ x: 3, z: 1 });
    const s = new MoodSync(() => 0);
    s.connect(late.session);
    late.tick.push(() => s.update());
    expect(s.get(7)).toBe(startMood(7));
    r.step(120);
    expect(s.get(5)).toBe(want5);
    expect(s.get(7)).toBe(9);
    expect(s.get(8)).toBe(startMood(8));
    expect(s.log.some((e) => e.k === 'mdS')).toBe(true);
  });

  it('alone (no room), your book is the truth', () => {
    const s = new MoodSync(() => 0);
    s.book.set(1, 9);
    expect(s.report(1, 'steal')).toBe(5);
    expect(s.report(1, 'witness')).toBe(3);
    expect(s.report(-1, 'slap')).toBeNull(); // (your crew: no mood)
  });
});
