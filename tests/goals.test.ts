import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ObjectiveId } from '../src/client/arrival';
import { checkToast, goalsView, keepsakeWhere, newlyChecked, NUDGE_AFTER, Nudger } from '../src/client/goals';
import { drawGoalsCard, GoalsBoard } from '../src/client/goalscard';
import { KEY, LastNight } from '../src/client/lastnight';
import { apply, freshState, keepsake, ROOMS, type StoryEvent, type StoryState } from '../src/client/lastnight/story';
import { anything, installFakeDom } from './helpers/fakedom';

/** Your goals checklist (goals.ts): the arrival list, then the Last Night's rooms; checks, nudges, a fresh night every load. */

const mem = new Map<string, string>();
beforeAll(() => {
  installFakeDom();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

const ids = (...x: ObjectiveId[]) => new Set<ObjectiveId>(x);
const started = (): StoryState => ({ ...freshState(), started: true });
const run = (s: StoryState, ...es: StoryEvent[]) => es.reduce((st, e) => apply(st, e).state, s);
const view = (arrival = ids(), story = freshState(), hinted: string | null = null) => goalsView({ arrival, story, hinted: hinted as never });

describe('before the Last Night: the arrival list, then a nudge to start it', () => {
  it('lists the arrival objectives in order and ends with starting the Last Night', () => {
    const v = view();
    expect(v.kind).toBe('arrival');
    expect(v.items.map((x) => x.id)).toEqual(['a-checkin', 'a-room', 'a-casino', 'a-pool', 'ln-start']);
    expect(v.items.every((x) => !x.done)).toBe(true);
    expect(v.current?.id).toBe('a-checkin');
    expect(v.current?.where).toBe('Front desk · Lobby');
    expect(v.items.find((x) => x.id === 'a-room')!.label).toMatch(/optional/);
    expect(v.items.at(-1)!.where).toMatch(/front desk/i);
    expect(`${v.done}/${v.total}`).toBe('0/5');
    expect(v.hiddenSecrets).toBe(0);
  });

  it('checks off in order; the optional room is skipped once you move on; then the Last Night is next', () => {
    expect(view(ids('checkin')).current?.id).toBe('a-room');
    const v = view(ids('checkin', 'casino'));
    const room = v.items.find((x) => x.id === 'a-room')!;
    expect(room.done).toBe(false);
    expect(room.skipped).toBe(true);
    expect(v.current?.id).toBe('a-pool');
    expect(v.total).toBe(4);
    const all = view(ids('checkin', 'casino', 'pool'));
    expect(all.current?.id).toBe('ln-start');
    expect(all.current?.line).toMatch(/Last Night/);
    // Exactly one current item.
    for (const vv of [v, all, view()]) expect(vv.items.filter((x) => x.current)).toHaveLength(1);
  });

  it('a finished Last Night offers another', () => {
    const v = view(ids('checkin', 'casino', 'pool'), { ...started(), ended: true, kept: ['lobby'] });
    expect(v.kind).toBe('arrival');
    expect(v.current?.label).toBe('Start another Last Night');
  });
});

describe('once the Last Night is on: the twelve rooms', () => {
  it('lists the rooms with their checks, the count and the sky; secrets hidden until found', () => {
    const s = run(started(), { kind: 'checkin' }, { kind: 'shot' });
    const v = view(ids('checkin'), s);
    expect(v.title).toBe('The Last Night');
    expect(v.items.map((x) => x.id)).toEqual(ROOMS.map((r) => 'ln-' + r));
    expect(v.items.filter((x) => x.done).map((x) => x.id)).toEqual(['ln-lobby', 'ln-craps']);
    expect(`${v.done}/${v.total}`).toBe('2/12');
    expect(v.sub).toBe('The night is young');
    expect(v.hiddenSecrets).toBe(3);
    // Next: the first room still to do, with where it is.
    expect(v.current?.id).toBe('ln-boutique');
    expect(v.current?.where).toBe('Lago Luxe · Promenade');
    expect(keepsakeWhere(keepsake('poker'))).toBe('Poker room · Casino floor');
    expect(keepsakeWhere(keepsake('suite'))).toBe('Suite 3201 · Floor 32');
    // A secret shows once found (and the hidden count drops).
    const sw = view(ids(), run(s, { kind: 'swim' }));
    expect(sw.items.at(-1)).toMatchObject({ id: 'ls-swim', done: true, secret: true });
    expect(sw.hiddenSecrets).toBe(2);
    expect(sw.done).toBe(2);
  });

  it("the crew's suggestion is the current item while it's still to do", () => {
    const s = run(started(), { kind: 'checkin' });
    expect(view(ids(), s, 'bar').current?.id).toBe('ln-bar');
    expect(view(ids(), run(s, { kind: 'round' }), 'bar').current?.id).toBe('ln-boutique');
  });

  it('on hold: no current item, and it says so', () => {
    const v = view(ids(), { ...started(), paused: true });
    expect(v.current).toBeNull();
    expect(v.sub).toMatch(/hold/i);
  });

  it('says what was checked, and what is next', () => {
    const a = view(ids(), run(started(), { kind: 'checkin' }));
    const b = view(ids(), run(started(), { kind: 'checkin' }, { kind: 'shot' }));
    const fresh = newlyChecked(a, b);
    expect(fresh.map((x) => x.id)).toEqual(['ln-craps']);
    expect(checkToast(fresh[0], b)).toBe('✓ Craps · 2/12 · Next: Lago Luxe');
    expect(newlyChecked(null, b)).toEqual([]);
    const t = view(ids('checkin'));
    expect(checkToast(t.items[0], t)).toBe('✓ Check in at desk · Next: Up to your room (optional)');
  });

  it('draws on the watch card without throwing (both lists)', () => {
    const g = (document.createElement('canvas') as unknown as HTMLCanvasElement).getContext('2d')!;
    expect(() => drawGoalsCard(g, view(), 512, 384)).not.toThrow();
    expect(() => drawGoalsCard(g, view(ids(), run(started(), { kind: 'checkin' }, { kind: 'swim' })), 512, 384, 1)).not.toThrow();
  });
});

describe('the nudge', () => {
  const v0 = view();
  it('comes after a while without progress, once per goal, only when quiet', () => {
    const n = new Nudger();
    expect(n.update(NUDGE_AFTER - 1, v0, true)).toBeNull();
    // Something else is being said: it waits.
    expect(n.update(2, v0, false)).toBeNull();
    expect(n.update(0.1, v0, true)?.id).toBe('a-checkin');
    // Never twice for the same goal.
    expect(n.update(NUDGE_AFTER * 3, v0, true)).toBeNull();
    // Progress: the clock starts again for the next one.
    const v1 = view(ids('checkin'));
    expect(n.update(1, v1, true)).toBeNull();
    expect(n.since).toBeLessThan(2);
    expect(n.update(NUDGE_AFTER, v1, true)?.id).toBe('a-room');
  });

  it('nothing left to do: no nudge', () => {
    const n = new Nudger();
    expect(n.update(NUDGE_AFTER * 2, view(ids(), { ...started(), paused: true }), true)).toBeNull();
  });
});

describe('GoalsBoard', () => {
  function board() {
    const arrival = ids();
    let story = freshState();
    const out = { obj: [] as (string | null)[], watch: [] as (string | null)[], sounds: 0, vr: [] as string[], pulses: 0 };
    let presenting = true;
    const b = new GoalsBoard({
      input: () => ({ arrival, story }),
      setObjective: (l, w) => (out.obj.push(l), out.watch.push(w)),
      checkSound: () => out.sounds++,
      vrInfo: (t) => out.vr.push(t),
      pulseWatch: () => out.pulses++,
      started: () => true,
      presenting: () => presenting,
      quiet: () => true,
    });
    return { b, arrival, out, setStory: (s: StoryState) => (story = s), screen: () => (presenting = false) };
  }

  it('the objective line and the watch follow the current item; a check sounds once', () => {
    const e = board();
    expect(e.out.obj.at(-1)).toBe('Check in at the front desk');
    expect(e.out.watch.at(-1)).toBe('→ Check in at desk');
    e.arrival.add('checkin');
    e.b.update(0.1);
    e.b.update(0.1);
    expect(e.out.sounds).toBe(1);
    expect(e.out.obj.at(-1)).toBe('Head up to your room (optional)');
    // The Last Night starts: its rooms take over.
    e.setStory(run(started(), { kind: 'checkin' }));
    e.b.update(0.1);
    expect(e.out.watch.at(-1)).toBe('→ Lago Luxe');
    expect(e.out.obj.at(-1)).toBe('Last Night: Lago Luxe · Promenade');
    expect(e.b.current.title).toBe('The Last Night');
  });

  it('nudges: the watch pulses and (VR) the info strip says what is next, once', () => {
    const e = board();
    for (let t = 0; t < NUDGE_AFTER + 5; t += 1) e.b.update(1);
    expect(e.out.pulses).toBe(1);
    expect(e.out.vr).toEqual(['Next: Check in at desk · Front desk · Lobby']);
    for (let t = 0; t < NUDGE_AFTER * 2; t += 1) e.b.update(1);
    expect(e.out.vr.length).toBe(1);
  });
});

describe('every load is a fresh night', () => {
  const deps = () => ({
    hud: anything(),
    sound: anything(),
    crew: { buddies: [], say() {} } as never,
    scene: new THREE.Scene(),
    feet: () => new THREE.Vector3(),
    inXR: () => false,
    where: () => 'casino',
    lightDawn() {},
    hasKey: () => false,
    wearing: () => ({ shades: false, hat: false }),
    pianoNotes: () => 0,
    atPiano: () => false,
    swimming: () => false,
    concertLive: () => false,
    atDecks: () => false,
    busy: () => false,
    viewFinale() {},
    refreshGoals() {},
  });

  it('ignores (and clears) a night saved by an earlier build, and saves nothing as you go', () => {
    mem.set(KEY, JSON.stringify({ started: true, paused: false, ended: false, kept: ['lobby', 'poker', 'craps'], ate: ['pizza'] }));
    const ln = new LastNight(deps());
    expect(ln.state).toEqual(freshState());
    expect(ln.started).toBe(false);
    expect(mem.has(KEY)).toBe(false);
    expect(goalsView({ arrival: ids(), story: ln.state }).kind).toBe('arrival');
    ln.start();
    ln.event({ kind: 'shot' });
    expect(ln.state.kept).toEqual(['craps']);
    expect(mem.has(KEY)).toBe(false);
    // The next load: unstarted again.
    expect(new LastNight(deps()).state).toEqual(freshState());
  });
});
