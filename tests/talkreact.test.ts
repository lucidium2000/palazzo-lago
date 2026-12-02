import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { NearListen, type ListenerLike, type NearHit } from '../src/client/nearlisten';
import { classify } from '../src/client/intents';

describe('proximity listening: plainly said to them, nothing fits → they still answer (nearlisten.ts)', () => {
  const idle: ListenerLike = { enabled: true, state: 'idle', listen: () => new Promise(() => {}), stop() {} };
  function rig(at: { x: number; z: number }) {
    let t = 100;
    const hits: NearHit[] = [];
    const person = { pos: at };
    const n = new NearListen<{ pos: { x: number; z: number } }>({
      listener: idle,
      people: () => [person],
      eligible: () => true,
      feet: () => ({ x: 0, z: 0 }),
      forward: () => ({ x: 0, z: -1 }),
      voiceOn: () => true,
      micOk: () => true,
      busy: () => false,
      react: (_p, hit) => (hits.push(hit), true),
      now: () => t,
    });
    return { n, hits, tick: (s: number) => (t += s) };
  }

  it('close and square on, words aimed at them ("you", a question): an acknowledgement', () => {
    const { n, hits } = rig({ x: 0, z: -1.2 });
    expect(n.heard('so do you think it gets busier later')).toEqual({ did: 'react', kind: 'ack' });
    expect(hits[0]).toMatchObject({ kind: 'ack', addressed: true });
  });

  it('mumbling to yourself, or to someone off to the side: nothing (and "yeah" alone only in a back-and-forth with them)', () => {
    const near = rig({ x: 0, z: -1.2 });
    expect(near.n.heard('the paint was dry already').did).toBe('ignored');
    const side = rig({ x: 1.6, z: -1.0 });
    expect(side.n.heard('so do you think it gets busier later').did).toBe('ignored');
    expect(side.n.heard('yeah').did).toBe('ignored');
    expect(near.n.heard('yeah').did).toBe('ignored');
    expect(near.n.heard('hey you').did).toBe('react');
    near.tick(7);
    expect(near.n.heard('yeah')).toEqual({ did: 'react', kind: 'agree' });
  });

  it('a back-and-forth: once they answered you, the next words are for them too', () => {
    const { n, tick } = rig({ x: 0, z: -1.2 });
    expect(n.heard('hey').did).toBe('react');
    tick(8);
    expect(n.heard('the paint was dry already')).toEqual({ did: 'react', kind: 'ack' });
  });

  it('new intents go through with their slots (a drink, a place)', () => {
    const { n, hits, tick } = rig({ x: 0, z: -1.2 });
    expect(n.heard('can i get a negroni').did).toBe('react');
    expect(hits[0].intent?.slots.drink).toBe('Negroni');
    tick(10);
    expect(n.heard('where is the bowling alley').did).toBe('react');
    expect(hits[1].intent?.slots.place).toBe('bowling');
  });
});

describe('their reaction (dialogue.ts nearReact with talk.ts): real actions, captions until recorded', () => {
  beforeAll(() => installFakeDom());

  async function setup(role = 'wander') {
    const { Dialogue } = await import('../src/client/dialogue');
    const { Person } = await import('../src/client/people');
    const p = new Person(role as never, { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'female' } as never);
    p.pos.set(0, 0, -1.2);
    const tts: string[] = [];
    const said: string[] = [];
    const spoken: { kind: string; text: string; gesture?: string }[] = [];
    const orders: string[] = [];
    let selfies = 0;
    const dlg = new Dialogue({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      crowd: { people: [p], conversations: [], now: 0, speak() {} } as never,
      sound: { play() {}, say: (t: string) => tts.push(t) } as never,
      hud: { say: (_w: string, t: string) => said.push(t), presenting: false } as never,
      interaction: anything(),
      feet: () => new THREE.Vector3(),
      inXR: () => false,
      ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
      orderDrink: (h) => (orders.push(h), true),
      selfie: () => (selfies++, true),
    });
    dlg.onSpeak = (l) => spoken.push({ kind: l.kind, text: l.text, gesture: l.gesture });
    // The real takes (public/voices/index.json): what they say is what's recorded.
    const { voices } = await import('../src/client/voices');
    const { readFileSync } = await import('node:fs');
    (voices as unknown as { index: unknown }).index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices;
    return { dlg, p, tts, said, spoken, orders, selfies: () => selfies };
  }
  const hit = (heard: string): NearHit => {
    const it = classify(heard)!;
    return { kind: it.def.kind ?? it.id, text: it.text, intent: it, addressed: true };
  };

  it('the bartender: "a negroni, please" is poured (her own line for it comes from the bar)', async () => {
    const { dlg, p, orders, tts } = await setup('bartender');
    expect(dlg.nearReact(p, hit('a negroni please'), 'a negroni please')).toBe(true);
    expect(orders).toEqual(['a negroni please']);
    // "Another one": the same again.
    (dlg as unknown as { reactCool: WeakMap<object, number> }).reactCool = new WeakMap();
    dlg.nearReact(p, hit('another one'), 'another one');
    expect(orders).toEqual(['a negroni please', 'Negroni']);
    expect(tts).toEqual([]);
  });

  it('a regular asked for a joke: their recorded joke, never the browser voice', async () => {
    const { dlg, p, tts, spoken, said } = await setup();
    dlg.nearReact(p, hit('tell me a joke'), 'tell me a joke');
    const id = dlg.character(p).id;
    const { TALK_LINES } = await import('../src/client/talklines');
    expect(TALK_LINES[id].joke).toContain(dlg.lastNear?.line);
    expect(spoken.at(-1)).toMatchObject({ kind: 'line', gesture: 'laugh' });
    void said;
    expect(tts).toEqual([]);
  });

  it('"let\'s take a selfie": they pose and the photo is taken', async () => {
    const { dlg, p, selfies } = await setup();
    dlg.nearReact(p, hit("let's take a selfie"), "let's take a selfie");
    expect(selfies()).toBe(1);
    expect(p.cheer).toBeGreaterThan(1);
  });

  it('plainly talked to, nothing fit: an acknowledgement, not silence', async () => {
    const { dlg, p, spoken } = await setup();
    dlg.nearReact(p, { kind: 'ack', text: 'so do you think it gets busier', intent: classify('so do you think it gets busier'), addressed: true }, 'so do you think it gets busier');
    expect(dlg.lastNear?.line).toBeTruthy();
    expect(spoken.at(-1)?.kind).toBe('line');
  });

  it('they remember your name ("I\'m Chris"), and use it next time', async () => {
    const { dlg, p } = await setup('bartender');
    dlg.nearReact(p, hit("hi i'm chris"), "hi i'm chris");
    // (The take is recorded without your name: that's what's said, and heard.)
    expect(dlg.lastNear?.line).toBe('Got it. I never forget a name.');
    expect(dlg.talkMem.of(p).name).toBe('Chris');
  });
});
