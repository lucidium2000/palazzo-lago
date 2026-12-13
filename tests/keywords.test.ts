import nearJson from '../scripts/near-lines.json?raw';
import voiceIndex from '../public/voices/index.json?raw';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import { describe, expect, it } from 'vitest';
import { KEYWORDS, KEYWORD_VOCAB, NEAR_KINDS, keywordOf } from '../src/client/keywords';
import { NEAR_GESTURE, NEAR_LINES, nearChoices, nearLines } from '../src/client/nearlines';
import { GUESTS, elVoice } from '../src/client/cast';
import { lineId } from '../src/client/speech';

describe('keyword library (keywords.ts)', () => {
  it('has 50+ phrases covering every response type', () => {
    expect(KEYWORDS.length).toBeGreaterThanOrEqual(50);
    for (const k of NEAR_KINDS) expect(KEYWORDS.some((e) => e.kind === k), k).toBe(true);
  });

  for (const e of KEYWORDS)
    it(`"${e.say}" → ${e.kind}`, () => {
      expect(keywordOf(e.say)?.kind).toBe(e.kind);
    });

  it('works on a phrase inside a short sentence and with the recognizer’s alternatives', () => {
    expect(keywordOf('hey man, nice suit')?.kind).toBe('compliment');
    expect(keywordOf("excuse me, where's the pool?")).toMatchObject({ kind: 'where', place: 'pool' });
    expect(keywordOf("where's the bar")?.place).toBe('bar');
    expect(keywordOf("where's the bathroom")?.place).toBe('bathroom');
    expect(keywordOf('mumble mumble | hello there')?.kind).toBe('greet');
    expect(keywordOf("hey, you're such a loser")?.kind).toBe('insult');
    expect(keywordOf('thank you so much')?.kind).toBe('thanks');
    expect(keywordOf("I'm here for the conference")?.kind).toBe('conference');
    expect(keywordOf('SECURITY!')?.kind).toBe('security');
  });

  const ordinary = [
    "I'm going to the bathroom",
    "I'll play blackjack later",
    'can you move the chips',
    'the party starts at nine',
    'help yourself',
    'the security here is tight',
    'this morning I lost a hundred bucks',
    'I took some shots of the fountain',
    'what time is it',
    "I'm such a loser tonight",
    "you don't look good",
    "that's not funny",
    'name a number',
    'show me the money',
    'I think so',
    'no thanks',
    'are you going to the pool later',
    'my friend is over there',
    'she looks great',
    'they said hi to me',
    'where are my friends',
    'good luck',
    'red or black',
    'is there a problem',
    'what did you say',
    'okay',
    'yeah',
    'come on',
    'did you see that game last night',
    'I need to call my mom',
    'what should we do next',
    'let me check my phone',
    'this is my third time in Vegas',
    'the elevator was slow',
  ];
  it('ordinary sentences between friends trigger nothing', () => {
    for (const s of ordinary) expect(keywordOf(s), s).toBeNull();
  });

  it('negation and self-talk don’t trigger the wrong reaction', () => {
    expect(keywordOf("you don't look good")).toBeNull();
    expect(keywordOf('not funny')).toBeNull();
    expect(keywordOf("I'm so stupid")).toBeNull();
    expect(keywordOf('you look ugly')?.kind).toBe('insult');
    expect(keywordOf('you look great')?.kind).toBe('compliment');
  });

  it('ignores long stretches of speech (lyrics, a PA)', () => {
    expect(keywordOf('hello from the other side I must have called a thousand times to tell you I am sorry for everything')).toBeNull();
  });

  it('the Vosk grammar holds every keyword word', () => {
    expect(KEYWORD_VOCAB).toEqual(expect.arrayContaining(['hello', 'cheers', 'security', 'help', 'excuse', 'jackpot', 'conference', 'nixie']));
    expect(KEYWORD_VOCAB.length).toBeLessThan(250);
  });
});

describe('responses (nearlines.ts)', () => {
  const index: Record<string, Record<string, number>> = JSON.parse(voiceIndex).voices;
  const eleven: { voice: string; id: string; text: string }[] = JSON.parse(elevenJson);
  const recorded = (id: string, t: string) => index[elVoice(id)]?.[lineId(elVoice(id), t)] !== undefined;
  const speakers = [...GUESTS.map((g) => g.id), 'bartender', 'waiter', 'waitress', 'croupier', 'stickman', 'dealer', 'security', 'crew_rocco', 'crew_dev', 'crew_mikey'];

  it('every response type has body language, and every speaker has a line or a gesture for it', () => {
    for (const k of NEAR_KINDS) expect(NEAR_GESTURE[k]).toBeTruthy();
    for (const id of speakers) for (const k of NEAR_KINDS) expect(nearChoices(id, k).gesture).toBeTruthy();
  });

  it('until the new takes are in, the regulars already answer a hello, a toast, an insult, their name and the way with recorded lines', () => {
    for (const g of GUESTS)
      for (const k of ['greet', 'cheers', 'insult', 'name', 'how', 'bye'] as const) {
        const { lines } = nearChoices(g.id, k);
        expect(lines.some((l) => recorded(g.id, l)), `${g.id} ${k}`).toBe(true);
      }
    expect(nearChoices('vinnie', 'where', 'bathroom').lines.some((l) => recorded('vinnie', l))).toBe(true);
    for (const s of ['bartender', 'waitress', 'croupier', 'dealer', 'stickman', 'waiter']) expect(nearChoices(s, 'where', 'bar').lines.some((l) => recorded(s, l)), s).toBe(true);
    for (const c of ['crew_rocco', 'crew_dev', 'crew_mikey']) for (const k of ['greet', 'cheers', 'gamble'] as const) expect(nearChoices(c, k).lines.some((l) => recorded(c, l)), `${c} ${k}`).toBe(true);
  });

  it('the new lines are listed for recording in tools/voices/eleven-lines.json, grouped per voice', () => {
    const have = new Set(eleven.map((l) => l.voice + '/' + l.id));
    let n = 0,
      waiting = 0;
    const idx = JSON.parse(voiceIndex).voices as Record<string, Record<string, number>>;
    for (const [id, list] of Object.entries(nearLines()))
      for (const t of list) {
        n++;
        if (idx[elVoice(id)]?.[lineId(elVoice(id), t)] === undefined) waiting++;
        expect(have.has(elVoice(id) + '/' + lineId(elVoice(id), t)), `${id}: ${t}`).toBe(true);
      }
    expect(n).toBeGreaterThan(150);
    const json = JSON.parse(nearJson);
    // (scripts/near-lines.json lists the ones still waiting for their takes.)
    expect(json.count).toBe(waiting);
    expect(Object.keys(json.voices).length).toBe(Object.keys(NEAR_LINES).length);
  });
});
