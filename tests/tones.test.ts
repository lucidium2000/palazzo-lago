import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUESTS } from '../src/client/cast';
import { classify, INTENTS } from '../src/client/intents';
import { MOOD_KEYS, MOOD_LINES, moodLines } from '../src/client/moodlines';
import { lineId } from '../src/client/speech';
import { newMem, respond } from '../src/client/talk';
import { classified, replyPools, textTone, toneCounts, toneOf } from '../src/client/tones';

const index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices as Record<string, Record<string, number>>;
const recorded = (id: string) => (l: string) => index['el_' + id]?.[lineId('el_' + id, l)] !== undefined;

const SPEAKERS = [...GUESTS.map((g) => g.id), 'bartender', 'waiter', 'waitress', 'dealer', 'croupier', 'stickman', 'security', 'desk_elena', 'desk_marco', 'nixie'];

/** Things you might say (an example of every intent, plus questions nobody understands and mumbles). */
const SAID = [
  ...INTENTS.map((d) => d.say.split('|')[0].replace(/<place>/, 'bar').replace(/<drink>/, 'negroni').replace(/<game>/, 'craps').replace(/<person>/, 'vinnie').replace(/<number>/, 'five').replace(/<name>/, 'Chris').replace(/<from>/, 'Ohio')),
  'who won the super bowl',
  'zorp blarg where flibber?',
  'mumble mumble',
  'what do you think about the weather today honestly',
];

describe('tones (tones.ts): every reply line is happy, neutral or unhappy', () => {
  it('every line in every reply pool has a tone, as data (no pool is empty, and each tone is used)', () => {
    const pools = replyPools();
    expect(pools.length).toBeGreaterThan(200);
    let n = 0;
    for (const p of pools)
      for (const l of p.lines) {
        expect(classified(l), `${p.name}: ${l}`).toBe(true);
        expect(['happy', 'neutral', 'unhappy']).toContain(toneOf(l));
        n++;
      }
    expect(n).toBeGreaterThan(1500);
    const c = toneCounts();
    for (const fam of ['talk', 'near', 'mood', 'guest', 'react']) expect(c[fam], fam).toBeTruthy();
    expect(c.react.happy + c.react.neutral).toBe(0);
    expect(c.mood.unhappy).toBeGreaterThan(100);
  });

  it('the new mood lines carry their key tone: unhappy, "ask someone else", theft and witness lines are unhappy; offers and greetings happy', () => {
    for (const [id, set] of Object.entries(MOOD_LINES)) {
      for (const k of MOOD_KEYS) expect(set[k].length, `${id}.${k}`).toBeGreaterThan(0);
      for (const l of [...set.unhappy, ...set.dunno_cold, ...set.steal, ...set.witness]) expect(toneOf(l), `${id}: ${l}`).toBe('unhappy');
      for (const l of [...set.happy, ...set.offer, ...set.offer_ok]) expect(toneOf(l), `${id}: ${l}`).toBe('happy');
      for (const l of set.dunno) expect(toneOf(l), `${id}: ${l}`).toBe('neutral');
    }
    // 8–16 lines per voice.
    for (const [id, list] of Object.entries(moodLines())) expect(list.length, id).toBeGreaterThanOrEqual(8);
  });

  it('reads tone from words where a pool is mixed', () => {
    expect(textTone('Get away from me.')).toBe('unhappy');
    expect(textTone('[annoyed] Ugh, seriously?')).toBe('unhappy');
    expect(textTone('[laughs] Look at you.')).toBe('happy');
    expect(textTone('Evening.')).toBe('neutral');
  });

  const draws = (mood: number, has: (id: string) => (l: string) => boolean, n: number, check: (line: string, id: string, heard: string) => void) => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let said = 0;
    for (let k = 0; k < n; k++) {
      const id = SPEAKERS[k % SPEAKERS.length];
      const heard = SAID[Math.floor(rnd() * SAID.length)];
      const h = has(id);
      const out = respond({ id, heard, hit: classify(heard), addressed: true, mem: newMem(), now: 100 + k, has: h, usable: h, rand: rnd, mood });
      if (out?.line) {
        said++;
        check(out.line, id, heard);
      }
    }
    return said;
  };

  it('an unhappy person (1-3) only ever says unhappy lines (with every line available, and with only what is recorded today)', () => {
    for (const mood of [1, 2, 3]) {
      const n = draws(mood, () => () => true, 700, (l, id, heard) => expect(toneOf(l), `${id} at ${mood}, "${heard}": ${l}`).toBe('unhappy'));
      expect(n).toBeGreaterThan(450);
      draws(mood, recorded, 400, (l, id, heard) => expect(toneOf(l), `${id} at ${mood}, "${heard}": ${l}`).toBe('unhappy'));
    }
  });

  it('a happy person (8-10) never says an unhappy line, except a sharp answer to an insult (and never a happy one then)', () => {
    for (const mood of [8, 10]) {
      const n = draws(mood, () => () => true, 700, (l, id, heard) => {
        const it = classify(heard);
        if (it && ['insult', 'fight_talk', 'security', 'help'].includes(it.id)) expect(toneOf(l)).not.toBe('happy');
        else expect(toneOf(l), `${id} at ${mood}, "${heard}": ${l}`).not.toBe('unhappy');
      });
      expect(n).toBeGreaterThan(450);
    }
  });

  it('neutral (4-7): no unhappy lines either (outside an insult), and happy people pick happy lines first', () => {
    draws(5, () => () => true, 600, (l, id, heard) => {
      const it = classify(heard);
      if (!it || !['insult', 'fight_talk', 'security', 'help'].includes(it.id)) expect(toneOf(l), `${id}: "${heard}": ${l}`).not.toBe('unhappy');
    });
    let happy = 0,
      total = 0;
    for (let k = 0; k < 200; k++) {
      const out = respond({ id: 'vinnie', heard: 'hello', hit: classify('hello'), addressed: true, mem: newMem(), now: 1, has: () => true, mood: 9, rand: () => (k % 10) / 10 });
      total++;
      if (out?.line && toneOf(out.line) === 'happy') happy++;
    }
    expect(happy / total).toBeGreaterThan(0.45); // (half the time their new "glad to see you" line; else their usual hello)
  });

  it('fed up: no favours (no drink poured, no selfie, no high five), a frown, and they turn away', () => {
    for (const heard of ['can i get a negroni', 'let us take a selfie', 'high five']) {
      const id = heard.includes('negroni') ? 'bartender' : 'vinnie';
      const out = respond({ id, heard, hit: classify(heard), addressed: true, mem: newMem(), now: 1, has: () => true, mood: 2, rand: () => 0.3 })!;
      expect(out.act, heard).toBeUndefined();
      expect(out.gesture).toBe('frown');
      expect(out.turnAway).toBe(true);
      expect(out.band).toBe('unhappy');
    }
    const glad = respond({ id: 'bartender', heard: 'can i get a negroni', hit: classify('can i get a negroni'), addressed: true, mem: newMem(), now: 1, has: () => true, mood: 6 })!;
    expect(glad.act).toBe('order');
  });

  it('with nothing unhappy recorded in their voice, a fed-up person shows it with body language only (never silent mouth, never a happy line)', () => {
    const out = respond({ id: 'vinnie', heard: 'hello', hit: classify('hello'), addressed: true, mem: newMem(), now: 1, has: () => false, usable: () => false, mood: 1 })!;
    expect(out.line).toBeNull();
    expect(out.gesture).toBe('frown');
  });
});
