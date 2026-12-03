import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import type { NearHit } from '../src/client/nearlisten';
import { classify } from '../src/client/intents';
import { toneOf } from '../src/client/tones';
import { MOOD_LINES } from '../src/client/moodlines';
import { REACTIONS } from '../src/client/reactlines';

/** Moods in the game's conversations (dialogue.ts): what counts, what they say, theft, witnesses, drink offers. */
describe('moods in conversation (dialogue.ts)', () => {
  beforeAll(() => installFakeDom());

  async function setup(role = 'bartender', mood = 5) {
    const { Dialogue } = await import('../src/client/dialogue');
    const { Person } = await import('../src/client/people');
    const p = new Person(role as never, { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'female' } as never);
    p.pos.set(0, 0, -1.2);
    p.uid = 40;
    const st = { mood, events: [] as string[], gifts: 0 };
    const crowd = { people: [p], conversations: [], now: 0, speak() {} };
    const dlg = new Dialogue({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      crowd: crowd as never,
      sound: { play() {}, say() {} } as never,
      hud: { say() {}, presenting: false } as never,
      interaction: anything(),
      feet: () => new THREE.Vector3(),
      inXR: () => false,
      ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
      orderDrink: () => true,
      mood: () => st.mood,
      onMood: (_p, ev) => st.events.push(ev),
      giftDrink: () => (st.gifts++, true),
    });
    const spoken: { kind: string; text: string }[] = [];
    dlg.onSpeak = (l) => spoken.push({ kind: l.kind, text: l.text });
    const { voices } = await import('../src/client/voices');
    const { readFileSync } = await import('node:fs');
    (voices as unknown as { index: unknown }).index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices;
    const fresh = () => ((dlg as unknown as { reactCool: WeakMap<object, number> }).reactCool = new WeakMap());
    return { dlg, p, st, spoken, crowd, fresh };
  }
  const hit = (heard: string): NearHit => {
    const it = classify(heard);
    return it && it.conf >= 0.55 ? { kind: it.def.kind ?? it.id, text: it.text, intent: it, addressed: true } : { kind: 'ack', text: heard, intent: it, addressed: true };
  };

  it('what you say counts: a nice word or a question +1, an insult -1', async () => {
    const { dlg, p, st, fresh } = await setup('bartender', 5);
    dlg.nearReact(p, hit('thank you'), 'thank you');
    fresh();
    dlg.nearReact(p, hit('you suck'), 'you suck');
    fresh();
    dlg.nearReact(p, hit("what's your name"), "what's your name");
    expect(st.events).toEqual(['nice', 'insult', 'nice']);
  });

  it('fed up (mood 2): only unhappy lines (or nothing but a frown), no drink poured, and they turn their back on you', async () => {
    const { dlg, p, spoken, fresh } = await setup('bartender', 2);
    for (const heard of ['hello', 'can i get a negroni', 'where is the bathroom', 'what is the meaning of life', 'you look great']) {
      fresh();
      spoken.length = 0;
      p.faceYou = null;
      expect(dlg.nearReact(p, hit(heard), heard)).toBe(true);
      for (const s of spoken.filter((x) => x.kind === 'line')) expect(toneOf(s.text), `${heard}: ${s.text}`).toBe('unhappy');
      expect(dlg.lastNear?.band).toBe('unhappy');
      expect((p.faceYou as { away?: boolean } | null)?.away).toBe(true);
      expect(p.angry).toBeGreaterThan(0.4);
    }
  });

  it('stealing their drink: they turn on you (a frown, looking at you) and say so (their recorded "hey" until the new line is in)', async () => {
    const { dlg, p, spoken } = await setup('bartender', 6);
    const d = dlg.stolenFrom(p);
    expect(d).toBeGreaterThan(0);
    expect(p.angry).toBeGreaterThanOrEqual(0.8);
    expect(p.faceYou?.away).toBeFalsy();
    const said = spoken.find((s) => s.kind === 'line' || s.kind === 'pushed' || s.kind === 'gasp');
    expect(said).toBeTruthy();
    if (said!.kind === 'line') expect(MOOD_LINES.bartender.steal).toContain(said!.text);
    else if (said!.kind === 'pushed') expect(REACTIONS.bartender.pushed).toContain(said!.text);
  });

  it('witnesses: a startled, disapproving look; only the ones told to speak say anything', async () => {
    const { dlg, p, spoken } = await setup('bartender', 6);
    expect(dlg.witnessed(p, { x: 0.5, z: -1.2 }, false)).toBe(0);
    expect(p.gaspT).toBeGreaterThan(0);
    expect(p.angry).toBeGreaterThan(0.4);
    expect(p.attendUntil).toBeGreaterThan(0);
    expect(spoken.length).toBe(0);
    // Asked to speak: their "Whoa! Take it easy!" once it's recorded; until then a look and nothing said (no silent mouth).
    const d = dlg.witnessed(p, { x: 0.5, z: -1.2 }, true);
    if (d > 0) expect(MOOD_LINES.bartender.witness).toContain(dlg.lastMoodLine?.text);
    else expect(spoken.length).toBe(0);
  });

  it('a happy person offers a drink: "sure" gets you a real glass and +1; "no thanks" is fine (no mood change)', async () => {
    const { dlg, p, st, crowd } = await setup('bartender', 9);
    dlg.offers.offered(p, 0);
    crowd.now = 3;
    expect(dlg.nearReact(p, hit('sure'), 'sure')).toBe(true);
    expect(st.gifts).toBe(1);
    expect(st.events).toEqual(['nice']);
    expect(dlg.lastOffer).toEqual({ who: p, yes: true });
    expect(dlg.lastNear?.intent).toBe('offer_yes');
    // Another person, later: declined.
    st.events.length = 0;
    dlg.offers.offered(p, 400);
    crowd.now = 402;
    dlg.nearReact(p, hit('no thanks'), 'no thanks');
    expect(st.gifts).toBe(1);
    expect(st.events).toEqual([]);
    expect(dlg.lastOffer).toEqual({ who: p, yes: false });
  });

  it('an unhappy person does not strike up a conversation', async () => {
    const { dlg, p } = await setup('bartender', 1);
    expect(dlg.unhappy(p)).toBe(true);
    const { dlg: d2, p: p2 } = await setup('bartender', 5);
    expect(d2.unhappy(p2)).toBe(false);
    void dlg;
  });

  /** Time passes for the band-change lines (dialogue.ts shiftLines). */
  const later = (dlg: unknown, secs: number) => {
    const d = dlg as { time: number; shiftLines(): void };
    d.time += secs;
    d.shiftLines();
  };

  it('a drop into unhappy shows: a glare (turned to you, brows down, a head shake) and one of their recorded unhappy lines', async () => {
    const { dlg, p, spoken } = await setup('bartender', 2);
    expect(dlg.moodShift(p, 5, 4)).toBeNull(); // same band: nothing
    expect(dlg.moodShift(p, 4, 2)).toBe('glare');
    // (The line waits a moment: the slap's "ow!" goes first.)
    expect(spoken.filter((s) => s.kind === 'line')).toEqual([]);
    later(dlg, 1);
    expect(p.angry).toBeGreaterThanOrEqual(0.8);
    expect(p.shakeT).toBeGreaterThan(0);
    expect(p.faceYou?.away).toBeFalsy();
    const line = spoken.find((s) => s.kind === 'line');
    expect(line, 'a recorded unhappy line').toBeTruthy();
    expect(MOOD_LINES.bartender.unhappy).toContain(line!.text);
    expect(dlg.lastShift?.line).toBe(line!.text);
  });

  it('a rise into happy shows: a beaming smile, a nod and a warm recorded line', async () => {
    const { dlg, p, spoken } = await setup('bartender', 9);
    expect(dlg.moodShift(p, 7, 8)).toBe('beam');
    later(dlg, 1);
    expect(p.beamT).toBeGreaterThan(1);
    expect(p.nodT).toBeGreaterThan(0);
    const line = spoken.find((s) => s.kind === 'line');
    expect(MOOD_LINES.bartender.happy).toContain(line?.text);
  });

  it("someone else's doing (a friend's slap: speak false): the look, but the line is left to their machine", async () => {
    const { dlg, p, spoken } = await setup('bartender', 2);
    expect(dlg.moodShift(p, 4, 2, false)).toBe('glare');
    later(dlg, 1);
    expect(p.angry).toBeGreaterThanOrEqual(0.8);
    expect(spoken.filter((s) => s.kind === 'line')).toEqual([]);
  });

  it('a happy person greets you warmly as a conversation starts (wave, beam, their recorded hello)', async () => {
    const { dlg, p, spoken } = await setup('bartender', 9);
    (dlg as unknown as { prefetchTree(): void }).prefetchTree = () => {};
    (dlg as unknown as { startConvo(p: unknown): void }).startConvo(p);
    expect(p.waveT).toBeGreaterThan(0);
    expect(p.beamT).toBeGreaterThan(0);
    expect(MOOD_LINES.bartender.happy).toContain(spoken.find((s) => s.kind === 'line')?.text);
    expect(dlg.talkingWith).toBe(p);
  });

  it('an open drink offer is answered from anywhere you speak (answerOffer: before the conversation or the near listener)', async () => {
    const { dlg, p, st, crowd } = await setup('bartender', 9);
    expect(dlg.answerOffer('sure')).toBe(false); // nothing offered
    dlg.offers.offered(p, 0);
    crowd.now = 2;
    expect(dlg.answerOffer('what time is it')).toBe(false);
    expect(dlg.answerOffer('yes please')).toBe(true);
    expect(st.gifts).toBe(1);
    expect(dlg.lastOffer?.yes).toBe(true);
  });
});
