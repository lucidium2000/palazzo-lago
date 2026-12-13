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

  it('a recognizer that can’t work right now backs off (2 s, 4 s, 8 s... up to a minute), never gives up for good', async () => {
    const { L, n, flush, tick } = rig();
    const waits: number[] = [];
    for (let k = 0; k < 8; k++) {
      n.update();
      expect(L.calls.length).toBe(k + 1);
      L.say(null);
      await flush();
      waits.push(Math.round(n.resting));
      tick(n.resting - 0.1);
      n.update();
      expect(L.calls.length, 'still resting').toBe(k + 1);
      tick(0.2);
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
    // Once it works, the backoff starts over.
    n.update();
    L.say('');
    await flush();
    tick(3);
    n.update();
    L.say(null);
    await flush();
    expect(n.resting).toBe(2);
  });

  it('keeps listening: each listen that ends is followed by the next; one that ends at once backs off a little', async () => {
    const { L, n, flush, tick } = rig();
    for (let k = 0; k < 5; k++) {
      n.update();
      tick(NEAR.listenSeconds);
      L.say('');
      await flush();
    }
    expect(L.calls.length).toBe(5);
    // Ending the moment it starts, over and over: 2 s, 4 s, 8 s rests.
    const rests: number[] = [];
    for (let k = 0; k < 3; k++) {
      tick(20);
      n.update();
      L.say('');
      await flush();
      rests.push(n.resting);
    }
    expect(rests).toEqual([2, 4, 8]);
  });

  it('a line playing nearby holds off the next listen but never cuts one short (the echo filter handles it)', async () => {
    let speaking = false;
    const { L, n, reacted, flush } = rig({ speaking: () => speaking });
    speaking = true;
    n.update();
    expect(L.calls.length).toBe(0);
    expect(n.why).toBe('a line is playing');
    speaking = false;
    n.update();
    expect(L.calls.length).toBe(1);
    speaking = true;
    n.update();
    expect(L.stops).toBe(0);
    L.say('hello');
    await flush();
    expect(reacted.length).toBe(1);
  });

  it('traces every stage (debug), and reports what it heard (the HUD caption)', async () => {
    const lines: string[] = [];
    const heard: [string, string][] = [];
    const { L, n, flush } = rig({ debug: (m) => lines.push(m), onHeard: (t, o) => heard.push([t, o.did]) });
    n.update();
    L.say('hey');
    await flush();
    expect(lines).toEqual(['listen', 'heard "hey"', 'matched greet in "hey"', '→ react (greet)']);
    expect(heard).toEqual([['hey', 'react']]);
    expect(n.trace.length).toBe(4);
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
    // No laugh take in their voice: no laugh at all (never a silent "ha ha"), a nod instead.
    expect(p.laughT).toBe(0);
    expect(p.nodT).toBeGreaterThan(0);
  });

  it('with their laugh take recorded: the laugh is heard, and its bounce comes with the sound', async () => {
    const { dlg, p, voices } = await setup();
    const { lineId } = await import('../src/client/speech');
    const { LAUGH_TEXTS } = await import('../src/client/laughs');
    const v = 'el_' + dlg.character(p).id;
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = { [v]: { [lineId(v, LAUGH_TEXTS[0])]: 1.1 } };
    const before = voices.log.length;
    dlg.gesture(p, 'laugh');
    expect(voices.log.slice(before)).toMatchObject([{ text: LAUGH_TEXTS[0], voice: v, recorded: true }]);
    expect(p.laughT).toBeCloseTo(1.1, 5);
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = {};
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

  it('with no take: still plainly visible: they turn to face you (head, and body when standing), a real nod, a laugh even seated', async () => {
    const { dlg, p } = await setup();
    const { Crowd, NOD_T } = await import('../src/client/people');
    (p as { role: string }).role = 'watch'; // standing still, watching a game
    p.yaw = Math.PI / 2; // side-on to you (you're at the origin, they're at z = -1.2)
    dlg.nearReact(p, { kind: 'compliment', text: 'nice suit' }, 'nice suit');
    expect(dlg.lastNear?.line).toBeNull();
    expect(p.nodT).toBe(NOD_T);
    expect(p.attendUntil).toBeGreaterThan(2);
    expect(p.faceYou).not.toBeNull();
    // The body turns to you, then back.
    const step = (Crowd.prototype as unknown as { faceYouStep(this: unknown, q: unknown, dt: number, at: THREE.Vector3, t: number): void }).faceYouStep;
    const you = new THREE.Vector3(0, 1.6, 0);
    for (let t = 0; t < 2; t += 0.05) step.call({}, p, 0.05, you, t);
    expect(Math.abs(Math.atan2(Math.sin(p.yaw), Math.cos(p.yaw)))).toBeLessThan(0.05); // (yaw 0: facing +z, toward you)
    for (let t = 4; t < 7 && p.faceYou; t += 0.05) step.call({}, p, 0.05, you, t);
    expect(p.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(p.faceYou).toBeNull();
    // Seated: the head turns (no body turn), and (no laugh take) a nod, not a silent laugh.
    const { dlg: d2, p: q } = await setup();
    q.seated = true;
    d2.nearReact(q, { kind: 'laugh', text: 'haha' }, 'haha');
    expect(q.faceYou).toBeNull();
    expect(q.laughT).toBe(0);
    expect(q.nodT).toBeGreaterThan(0);
    expect(q.attendUntil).toBeGreaterThan(2);
  });

  it('every recorded proximity line is really in public/voices (v318): the first choice for each kind plays a take', async () => {
    const { readFileSync } = await import('node:fs');
    const { lineId } = await import('../src/client/speech');
    const { NEAR_LINES } = await import('../src/client/nearlines');
    const { elVoice } = await import('../src/client/cast');
    // (Lines added since (morelines.ts) wait for their takes: until then, never heard.)
    const { moreLines } = await import('../src/client/morelines');
    const waiting = moreLines();
    const index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices as Record<string, Record<string, number>>;
    const missing: string[] = [];
    let n = 0;
    for (const [id, kinds] of Object.entries(NEAR_LINES))
      for (const lines of Object.values(kinds as Record<string, string[]>))
        for (const l of lines) {
          n++;
          const v = elVoice(id);
          if (!index[v]?.[lineId(v, l)] && !waiting.has(l)) missing.push(`${id}: ${l}`);
        }
    expect(n).toBeGreaterThan(150);
    expect(missing).toEqual([]);
  });

  it('an insult: a frown, and a hot-head gets a little angrier (less than a shove in the face)', async () => {
    const { dlg, p, provoked } = await setup();
    // Find a seed played by a hot-head (Sal or Vinnie: in a suit, as a regular is played by their body: voiceprofile.ts).
    (p.look as { kind?: string }).kind = 'male_suit';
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
    // And on a friend's machine, the guest laughs: out loud with their laugh take, else a nod (never a silent laugh).
    const { dlg, p, voices } = await setup();
    expect(dlg.hear(back!, p, p.pos)).toBe(0);
    expect(p.laughT).toBe(0);
    expect(p.nodT).toBeGreaterThan(0);
    const { lineId } = await import('../src/client/speech');
    const { LAUGH_TEXTS } = await import('../src/client/laughs');
    const v = 'el_' + dlg.character(p).id;
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = { [v]: { [lineId(v, LAUGH_TEXTS[1])]: 0.9 } };
    dlg.hear(back!, p, p.pos);
    expect(p.laughT).toBeCloseTo(0.9, 5);
    (voices as unknown as { index: Record<string, Record<string, number>> }).index = {};
  });
});

describe('what the recognizer hands over (keywords.ts on real transcripts)', () => {
  it('Web Speech and Vosk style transcripts: case, punctuation, fillers, contractions, numbers, alternatives', async () => {
    const { keywordOf } = await import('../src/client/keywords');
    const cases: [string, string][] = [
      ['Hey.', 'greet'],
      ['HEY!', 'greet'],
      ['hey there', 'greet'],
      ['um hello', 'greet'],
      ['the hey', 'greet'], // Vosk's grammar likes a stray "the"/"a"
      ['a hello', 'greet'],
      ['what is up', 'greet'],
      ["What's up?", 'greet'],
      ['whats up', 'greet'],
      ['ha ha ha', 'laugh'],
      ['hahaha', 'laugh'],
      ['nice outfit', 'compliment'],
      ['where is the bar', 'where'],
      ["Where's the bathroom?", 'where'],
      ['come on 7', 'gamble'],
      ['come on seven', 'gamble'],
      ['i am feeling lucky', 'gamble'],
      ["I'm feeling lucky", 'gamble'],
      ['cheers', 'cheers'],
      ['thank you', 'thanks'],
      ['see you later', 'bye'],
      ['excuse me', 'excuse'],
      ['hay | hey', 'greet'],
    ];
    for (const [t, k] of cases) expect(keywordOf(t)?.kind, t).toBe(k);
    expect(keywordOf('[unk]')).toBeNull();
    expect(keywordOf('')).toBeNull();
  });
});

describe('gates that must not block a real hello', () => {
  it('no friends at all, no session: the nearest person reacts', () => {
    const { n, reacted } = rig({ friends: undefined });
    expect(n.heard('hey').did).toBe('react');
    const r2 = rig({ friends: () => [] });
    expect(r2.n.heard('hello there').did).toBe('react');
    expect(reacted.length).toBe(1);
  });

  it('the echo filter lets new words through (and nothing at all when nothing was played)', () => {
    expect(isEcho('hey', [])).toBe(false);
    expect(isEcho('hello there', ['Past the slots, on the left.'])).toBe(false);
    expect(isEcho('nice outfit', ['Welcome to the Palazzo Lago, enjoy your evening.'])).toBe(false);
    // But the game's own one-word line coming back is an echo, every alternative of it.
    expect(isEcho('hello', ['Hello!'])).toBe(true);
    expect(isEcho('hello | hollow', ['Hello!', 'Hollow?'])).toBe(true);
    expect(isEcho('hello', ['Hello, welcome to the casino, the tables are open'])).toBe(false);
  });
});

describe('the listening dot (nearmic.ts): beside the reply strip', () => {
  beforeAll(() => installFakeDom());

  it('VR: just right of the reply strip, at the bottom of the lower-centre column, inside both headsets’ view', async () => {
    const { NEAR_DOT, NearMicDot } = await import('../src/client/nearmic');
    const { corner } = await import('../src/client/hudcorner');
    const { INFO } = await import('../src/client/vrinfo');
    // Right of the strip's edge (±12.5°), by a little, not off on its own.
    expect(NEAR_DOT.right).toBeGreaterThan(INFO.halfWidth);
    expect(NEAR_DOT.right - INFO.halfWidth).toBeLessThanOrEqual(3);
    // Level with the column's bottom row, below the middle of your view.
    expect(NEAR_DOT.up).toBeGreaterThan(INFO.bottom);
    expect(NEAR_DOT.up).toBeLessThan(INFO.bottom + 3);
    // Inside the XREAL Aura budget (±20° across, 15° down), even at the large size.
    expect(INFO.halfWidth * INFO.large + (NEAR_DOT.right - INFO.halfWidth)).toBeLessThanOrEqual(INFO.budget.h);
    expect(-NEAR_DOT.up).toBeLessThanOrEqual(INFO.budget.v);
    const scene = new THREE.Scene();
    const dot = new NearMicDot(scene);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 1.6, 0);
    cam.updateMatrixWorld();
    corner.reset();
    corner.update(0, cam);
    for (let i = 0; i < 30; i++) dot.update(0.05, 'listening', cam, true);
    expect(dot.mesh.visible).toBe(true);
    const rel = dot.mesh.position.clone().sub(cam.position);
    const right = THREE.MathUtils.radToDeg(Math.atan2(rel.x, -rel.z));
    const up = THREE.MathUtils.radToDeg(Math.atan2(rel.y, Math.hypot(rel.x, rel.z)));
    expect(right).toBeCloseTo(NEAR_DOT.right, 0);
    expect(up).toBeCloseTo(NEAR_DOT.up, 0);
    // Not in VR: no mesh (the page's dot instead).
    for (let i = 0; i < 30; i++) dot.update(0.05, 'listening', cam, false);
    expect(dot.mesh.visible).toBe(false);
  });

  it('desktop: the CSS puts it in the top-right corner (not the middle), under the top bar, clear of the version label', async () => {
    const { readFileSync } = await import('node:fs');
    const css = new TextDecoder().decode(readFileSync('src/client/style.css'));
    const rule = css.match(/#near-mic \{([^}]*)\}/)![1];
    expect(rule).toMatch(/right:\s*\d+px/);
    expect(rule).toMatch(/top:\s*\d+px/);
    expect(rule).not.toMatch(/left:\s*50%/);
    expect(rule).not.toMatch(/bottom:/);
    const top = +rule.match(/top:\s*(\d+)px/)![1];
    expect(top).toBeGreaterThan(20); // the version label is at the very top
  });

  it('the "heard" caption: short, the first alternative only', async () => {
    const { heardCaption } = await import('../src/client/nearmic');
    expect(heardCaption('hey there | hay there')).toBe('heard: “hey there”');
    expect(heardCaption('a'.repeat(80)).length).toBeLessThan(50);
  });
});
