import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { NEAR, NearListen, RateLimit, isEcho, type ListenerLike, type NearListenDeps } from '../src/client/nearlisten';
import { decodeNpcLine, encodeNpcLine } from '../src/client/net/npcCodec';

/** A recognizer that never hears anything by itself: `say()` resolves the listen in flight. */
class FakeListener implements ListenerLike {
  enabled = true;
  state = 'idle';
  calls: { vocab: string[]; quiet: boolean }[] = [];
  stops = 0;
  private resolve: ((s: string | null) => void) | null = null;
  listen(vocab: string[], _s?: number, opts?: { quiet?: boolean }) {
    this.calls.push({ vocab, quiet: !!opts?.quiet });
    this.state = 'listening';
    return new Promise<string | null>((r) => (this.resolve = r));
  }
  stop() {
    this.stops++;
    this.finish('');
  }
  say(t: string | null) {
    this.finish(t);
  }
  private finish(t: string | null) {
    const r = this.resolve;
    this.resolve = null;
    this.state = 'idle';
    r?.(t);
  }
}

interface P {
  pos: { x: number; z: number };
  name: string;
}

function rig(over: Partial<NearListenDeps<P>> = {}) {
  const L = new FakeListener();
  let t = 100;
  const guest: P = { pos: { x: 0, z: -1.5 }, name: 'guest' };
  const people: P[] = [guest];
  const reacted: { who: string; kind: string }[] = [];
  const st = { voiceOn: true, micOk: true, busy: false, noisy: false, feet: { x: 0, z: 0 }, friends: [] as { pos: { x: number; z: number }; talking: boolean }[] };
  const n = new NearListen<P>({
    listener: L,
    people: () => people,
    eligible: () => true,
    feet: () => st.feet,
    forward: () => ({ x: 0, z: -1 }),
    friends: () => st.friends,
    voiceOn: () => st.voiceOn,
    micOk: () => st.micOk,
    busy: () => st.busy,
    noisy: () => st.noisy,
    recentLines: () => ['Past the slots, on the left.'],
    react: (p, hit) => {
      reacted.push({ who: p.name, kind: hit.kind });
      return true;
    },
    now: () => t,
    ...over,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { L, n, st, people, guest, reacted, flush, tick: (s: number) => (t += s) };
}

describe('proximity gating (nearlisten.ts)', () => {
  it('starts the recognizer (quietly, with the keyword grammar) when someone is near and in front, stops it when nobody is', async () => {
    const { L, n, st, flush } = rig();
    n.update();
    expect(L.calls.length).toBe(1);
    expect(L.calls[0].quiet).toBe(true);
    expect(L.calls[0].vocab).toContain('hello');
    expect(n.indicator).toBe('listening');
    // Walk away: stopped at once.
    st.feet = { x: 10, z: 10 };
    n.update();
    expect(L.stops).toBe(1);
    await flush();
    expect(n.listening).toBe(false);
    n.update();
    expect(L.calls.length).toBe(1);
    expect(n.indicator).toBe('off');
  });

  it('does not listen to someone behind you or too far away', () => {
    const { L, n, guest } = rig();
    guest.pos = { x: 0, z: 1.5 };
    n.update();
    guest.pos = { x: 0, z: -NEAR.range - 0.3 };
    n.update();
    expect(L.calls.length).toBe(0);
  });

  it('muted / voice off / voice replies off / no mic permission: never listens', () => {
    for (const k of ['voiceOn', 'micOk', 'enabled'] as const) {
      const { L, n, st } = rig();
      if (k === 'enabled') L.enabled = false;
      else st[k] = false;
      n.update();
      n.update();
      expect(L.calls.length, k).toBe(0);
      expect(n.indicator).toBe('off');
    }
  });

  it('no recognizer at all (desktop without a mic): nothing happens, nothing breaks', () => {
    const { n } = rig({ listener: null });
    expect(() => n.update()).not.toThrow();
    expect(n.indicator).toBe('off');
  });

  it('a conversation running, the stage mic, the live show: no listening (and a running listen stops)', async () => {
    const { L, n, st, flush } = rig();
    st.busy = true;
    n.update();
    expect(L.calls.length).toBe(0);
    st.busy = false;
    n.update();
    expect(L.calls.length).toBe(1);
    st.noisy = true;
    n.update();
    expect(L.stops).toBe(1);
    await flush();
    n.update();
    expect(L.calls.length).toBe(1);
  });

  it("doesn't take the recognizer from whoever's using it (a conversation's replies come first)", () => {
    const { L, n } = rig();
    L.state = 'listening';
    n.update();
    expect(L.calls.length).toBe(0);
  });

  it('a recognizer that can’t work here rests a minute before trying again', async () => {
    const { L, n, flush, tick } = rig();
    n.update();
    L.say(null);
    await flush();
    tick(30);
    n.update();
    expect(L.calls.length).toBe(1);
    tick(NEAR.unavailableRest);
    n.update();
    expect(L.calls.length).toBe(2);
  });

  it('hearing a keyword makes the nearest person react', async () => {
    const { L, n, reacted, flush } = rig();
    n.update();
    L.say('hey there');
    await flush();
    expect(reacted).toEqual([{ who: 'guest', kind: 'greet' }]);
    // And it listens again.
    n.update();
    expect(L.calls.length).toBe(2);
  });

  it('ignores your conversation with a friend standing by you, or talking to you on voice chat', () => {
    const { n, st, reacted } = rig();
    st.friends = [{ pos: { x: 0.5, z: -0.6 }, talking: false }];
    expect(n.heard('hey')).toEqual({ did: 'ignored', why: 'friend' });
    st.friends = [{ pos: { x: 2, z: 2 }, talking: true }];
    expect(n.heard('hey')).toEqual({ did: 'ignored', why: 'friend' });
    st.friends = [{ pos: { x: 2, z: 2 }, talking: false }];
    expect(n.heard('hey').did).toBe('react');
    expect(reacted.length).toBe(1);
  });

  it("ignores the game's own voice coming back through the mic, and long stretches of speech", () => {
    const { n, reacted } = rig();
    expect(isEcho('past the slots on the left', ['Past the slots, on the left.'])).toBe(true);
    expect(n.heard('past the slots on the left')).toEqual({ did: 'ignored', why: 'echo' });
    expect(n.heard('hello from the other side I must have called a thousand times to tell you hello').did).toBe('ignored');
    expect(reacted.length).toBe(0);
  });

  it('a room so loud the recognizer keeps hearing words for nobody: it rests', async () => {
    const { L, n, flush, tick } = rig();
    for (let i = 0; i < NEAR.noiseCount; i++) {
      n.update();
      L.say('blah blah something random');
      await flush();
      tick(1.5);
    }
    const before = L.calls.length;
    n.update();
    expect(L.calls.length).toBe(before);
    tick(NEAR.noiseRest);
    n.update();
    expect(L.calls.length).toBe(before + 1);
  });

  it('typing in chat near someone triggers the same keywords', () => {
    const { n, reacted } = rig();
    expect(n.typed('cheers!')).toEqual({ did: 'react', kind: 'cheers' });
    expect(reacted[0].kind).toBe('cheers');
  });
});

describe('rate limit', () => {
  it('one reaction per person every few seconds, a gap between any two, and a global cap', () => {
    const a = {},
      b = {},
      c = {};
    const r = new RateLimit<object>({ perPerson: 6, gap: 2.5, budget: 3, window: 30 });
    expect(r.allows(a, 0)).toBe(true);
    r.mark(a, 0);
    expect(r.allows(b, 1)).toBe(false); // the gap
    expect(r.allows(b, 3)).toBe(true);
    r.mark(b, 3);
    expect(r.allows(a, 5.5)).toBe(false); // a again too soon
    expect(r.allows(a, 6.5)).toBe(true);
    r.mark(a, 6.5);
    expect(r.allows(c, 10)).toBe(false); // the budget (3 in 30 s)
    expect(r.allows(c, 31)).toBe(true);
  });

  it('through the listener: saying hello over and over gets one reaction', () => {
    const { n, reacted, tick } = rig();
    expect(n.heard('hello').did).toBe('react');
    tick(1);
    expect(n.heard('hello')).toEqual({ did: 'ignored', why: 'rate' });
    tick(3);
    expect(n.heard('hey')).toEqual({ did: 'ignored', why: 'rate' });
    tick(NEAR.perPerson);
    expect(n.heard('hey').did).toBe('react');
    expect(reacted.length).toBe(2);
  });
});

describe('reactions (dialogue.ts nearReact): own voice, body language, never TTS', () => {
  beforeAll(() => installFakeDom());

  async function setup() {
    const { Dialogue } = await import('../src/client/dialogue');
    const { Person } = await import('../src/client/people');
    const { voices } = await import('../src/client/voices');
    const p = new Person('wander', { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'male' } as never);
    p.pos.set(0, 0, -1.2);
    const tts: string[] = [];
    const spoken: { kind: string; text: string; gesture?: string }[] = [];
    const provoked: number[] = [];
    const ways: unknown[] = [];
    const dlg = new Dialogue({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      crowd: { people: [p], conversations: [], now: 0, speak() {} } as never,
      sound: { play() {}, say: (t: string) => tts.push(t) } as never,
      hud: { say() {}, presenting: false } as never,
      interaction: anything(),
      feet: () => new THREE.Vector3(),
      inXR: () => false,
      ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
      makeWay: (q) => ways.push(q),
    });
    dlg.onSpeak = (l) => spoken.push({ kind: l.kind, text: l.text, gesture: l.gesture });
    dlg.onProvoke = (_q, power) => provoked.push(power ?? 0.6);
    return { dlg, p, tts, spoken, provoked, ways, voices };
  }

  it('with no takes recorded: body language only (a wave back), never the browser voice', async () => {
    const { dlg, p, tts, spoken } = await setup();
    expect(dlg.nearReact(p, { kind: 'greet', text: 'hey' }, 'hey')).toBe(true);
    expect(p.waveT).toBeGreaterThan(1);
    expect(spoken.at(-1)).toMatchObject({ kind: 'cue', gesture: 'wave' });
    for (const k of ['compliment', 'laugh', 'cheers', 'gamble', 'party', 'flirt', 'thanks', 'conference', 'bye', 'name', 'how', 'where', 'excuse'] as const) {
      (dlg as unknown as { reactCool: WeakMap<object, number> }).reactCool = new WeakMap();
      dlg.nearReact(p, { kind: k, text: k }, k);
    }
    expect(tts).toEqual([]);
    expect(p.laughT).toBeGreaterThan(0);
  });

  it('with their take recorded: that line, in their own voice, with the gesture, sent to friends', async () => {
    const { dlg, p, tts, spoken, voices } = await setup();
    const { lineId } = await import('../src/client/speech');
    const { nearChoices } = await import('../src/client/nearlines');
    const ch = dlg.character(p);
    const line = nearChoices(ch.id, 'compliment').lines[0];
    const v = 'el_' + ch.id;
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = { [v]: { [lineId(v, line)]: 2 } };
    dlg.nearReact(p, { kind: 'compliment', text: 'nice suit' }, 'nice suit');
    expect(dlg.lastNear?.line).toBe(line);
    expect(spoken.at(-1)).toMatchObject({ kind: 'line', text: line, gesture: 'nod' });
    expect(tts).toEqual([]);
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = {};
  });

  it('an insult: a frown, and a hot-head gets a little angrier (less than a shove in the face)', async () => {
    const { dlg, p, provoked } = await setup();
    // Find a seed played by a hot-head (Sal or Vinnie).
    for (let s = 0; s < 400 && !['sal', 'vinnie'].includes(dlg.character(p).id); s++) p.seed = s * 0.37;
    dlg.nearReact(p, { kind: 'insult', text: 'you suck' }, 'you suck');
    expect(p.angry).toBeGreaterThan(0.5);
    expect(provoked).toEqual([0.3]);
  });

  it('"excuse me": they step aside', async () => {
    const { dlg, p, ways } = await setup();
    dlg.nearReact(p, { kind: 'excuse', text: 'excuse me' }, 'excuse me');
    expect(ways).toEqual([p]);
  });

  it('nobody reacts while a conversation is running, nor a friend’s avatar, nor a performer on stage', async () => {
    const { dlg, p } = await setup();
    (dlg as unknown as { startConvo(q: unknown): void }).startConvo(p);
    expect(dlg.nearReact(p, { kind: 'greet', text: 'hey' }, 'hey')).toBe(false);
    const { dlg: d2, p: q } = await setup();
    q.driven = true;
    expect(d2.nearEligible(q)).toBe(false);
    q.driven = false;
    q.performer = 'band';
    expect(d2.nearEligible(q)).toBe(false);
  });

  it('friends see it: the gesture rides on the wire (npc `cue`)', async () => {
    const wire = encodeNpcLine({ kind: 'cue', uid: 3, role: 'wander', pos: [1, 0, 2], text: '', voice: '', who: 'Vinnie', volume: 0, gesture: 'laugh' });
    const back = decodeNpcLine(JSON.parse(JSON.stringify(wire)));
    expect(back).toMatchObject({ kind: 'cue', gesture: 'laugh', uid: 3 });
    // A cue with no gesture is junk.
    expect(decodeNpcLine({ ...wire, g: 99 })).toBeNull();
    // And on a friend's machine, the guest laughs.
    const { dlg, p } = await setup();
    expect(dlg.hear(back!, p, p.pos)).toBe(0);
    expect(p.laughT).toBeGreaterThan(0);
  });
});
