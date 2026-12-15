import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakedom';
import { room, type Machine } from './helpers/sessionnet';
import { MouthSync, type MouthAsk, type MouthResult } from '../src/client/net/mouthsync';
import type { MouthObj } from '../src/client/mouthreact';

beforeAll(() => installFakeDom());

/** Things in mouths are the room's (net/mouthsync.ts): the host decides, everyone plays it, the one who did it applies it. */
describe('mouths in a room', () => {
  const rig = (ms: Machine[]) =>
    ms.map((m) => {
      const decided: { a: MouthAsk; by: string }[] = [];
      const played: { r: MouthResult; mine: boolean }[] = [];
      const friends: { to: string; obj: MouthObj; from: string | null; me: boolean }[] = [];
      const sync = new MouthSync({
        decide: (a, by) => {
          decided.push({ a, by });
          return { uid: a.uid, role: a.role, pos: a.pos, obj: a.obj, alcohol: a.alcohol, react: a.obj === 'finger' ? 'recoil' : a.flood ? 'splutter' : 'eat', line: a.obj === 'finger' ? '[spits] Hey! Get your finger outta my mouth!' : '', mood: a.obj === 'finger' ? 'finger' : null, by };
        },
        play: (r, mine) => played.push({ r, mine }),
        friend: (to, obj, from, me) => friends.push({ to, obj, from: from?.id ?? null, me }),
      });
      sync.connect(m.session);
      return { m, sync, decided, played, friends };
    });

  for (const shape of ['mesh', 'star'] as const)
    it(`${shape}: a guest's finger in a guest's mouth is decided by the host, played everywhere, applied by the one who did it`, async () => {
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
      expect(h.m.session.host).toBe(true);
      a.sync.ask({ uid: 42, role: 'wander', pos: [1, 0, 1], obj: 'finger' });
      // Not decided on the guest's own machine.
      expect(a.decided.length).toBe(0);
      r.step(40);
      expect(h.decided.length).toBe(1);
      expect(h.decided[0].by).toBe(a.m.session.selfId);
      for (const x of [h, a, b]) {
        expect(x.played.length, x.m.id).toBe(1);
        expect(x.played[0].r).toMatchObject({ uid: 42, react: 'recoil', mood: 'finger', line: '[spits] Hey! Get your finger outta my mouth!' });
      }
      // Only the one who did it applies the mood and the item.
      expect(a.played[0].mine).toBe(true);
      expect(h.played[0].mine).toBe(false);
      expect(b.played[0].mine).toBe(false);
      expect(b.sync.log.some((e) => e.k === 'mtr')).toBe(true);
    });

  it("the host's own touch: decided and played at once, everyone else hears it; a drink poured down them goes as a flood", async () => {
    const r = await room([
      { x: 0, z: 0 },
      { x: 2, z: 0 },
    ]);
    const [h, a] = rig(r.ms);
    r.step(60);
    h.sync.ask({ uid: 7, role: 'bartender', pos: [0, 0, 1], obj: 'drink', flood: true, alcohol: true });
    expect(h.played.length).toBe(1);
    expect(h.played[0].mine).toBe(true);
    r.step(40);
    expect(a.played.at(-1)!.r).toMatchObject({ uid: 7, role: 'bartender', obj: 'drink', alcohol: true, react: 'splutter' });
    expect(a.decided.length).toBe(0);
  });

  it("a friend's avatar: everyone sees it, and that friend is told it was them", async () => {
    const r = await room([
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 4, z: 0 },
    ]);
    const [h, a, b] = rig(r.ms);
    r.step(60);
    h.sync.touchFriend(a.m.session.selfId, 'food');
    r.step(40);
    expect(h.friends.at(-1)).toMatchObject({ to: a.m.session.selfId, obj: 'food', me: false });
    expect(a.friends.at(-1)).toMatchObject({ obj: 'food', from: h.m.session.selfId, me: true });
    expect(b.friends.at(-1)).toMatchObject({ obj: 'food', me: false });
  });

  it('alone: decided here, nothing sent; junk messages are ignored', async () => {
    const played: MouthResult[] = [];
    const s = new MouthSync({ decide: (a, by) => ({ ...a, react: 'spit', line: '', mood: 'gag', by }), play: (r) => played.push(r) });
    expect(s.deciding).toBe(true);
    s.ask({ uid: 3, role: 'wander', pos: [0, 0, 0], obj: 'thing' });
    expect(played[0]).toMatchObject({ uid: 3, react: 'spit', by: 'me' });
    const r = await room([
      { x: 0, z: 0 },
      { x: 2, z: 0 },
    ]);
    const [h] = rig(r.ms);
    r.step(60);
    r.ms[1].session.emit('mth', { u: -4, r: 'wander', p: [0, 0, 0], o: 0 });
    r.ms[1].session.emit('mth', { u: 4, r: 'nobody', p: [0, 0, 0], o: 0 });
    r.ms[1].session.emit('mth', { u: 4, r: 'wander', p: [0, 0], o: 0 });
    r.step(40);
    expect(h.decided.length).toBe(0);
  });
});
