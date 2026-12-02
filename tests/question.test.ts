import { describe, expect, it } from 'vitest';
import { classify, CONFIDENT } from '../src/client/intents';
import { isQuestion } from '../src/client/question';
import { newMem, respond } from '../src/client/talk';
import { MOOD_LINES } from '../src/client/moodlines';
import { STAFF_WHERE } from '../src/client/smalltalk';
import { TALK_LINES } from '../src/client/talklines';

/** Questions (question.ts, talk.ts): understood ones answered, the rest "I don't know, maybe ask someone else". */
describe('questions', () => {
  it('detects questions: what, who, where, when, why, how, which, can you, do you, is there, are you, a typed "?"', () => {
    for (const q of [
      'what is that',
      "what's your name",
      'who are you',
      "where's the bar",
      'when does it close',
      'why is it so loud',
      'how are you',
      'which way to poker',
      'can you help me',
      'do you like it here',
      'is there a bathroom',
      'are you having fun',
      'is the pool open',
      'any idea where the cashier is',
      'you know where the elevator is',
      'hey um where is the pool',
      'excuse me, who is that',
      'the bar, where is it',
      'pizza?',
      'nice weather | where is the bar',
    ])
      expect(isQuestion(q), q).toBe(true);
    for (const s of ['hello', 'nice suit', 'thanks', 'have a good night', 'me too', 'get lost', 'yes', 'you look great', 'i love this song', 'cheers', 'do it', 'is good'])
      expect(isQuestion(s), s).toBe(false);
  });

  const ask = (id: string, heard: string, mood?: number) => {
    const hit = classify(heard);
    return respond({ id, heard, hit, addressed: true, mem: newMem(), now: 100, has: () => true, rand: () => 0.1, mood });
  };

  it('a question with a topic they understand is answered (directions, their name, the time, how they are, what is going on)', () => {
    const table: [string, string, string][] = [
      ["where's the bar", 'bartender', 'where'],
      ['where is the pool', 'dealer', 'where'],
      ['is there a bathroom around here', 'waiter', 'where'],
      ['do you know where the elevator is', 'croupier', 'where'],
      ['which way to poker', 'dealer', 'where'],
      ['who are you', 'vinnie', 'ask_name'],
      ["what's your name", 'dale', 'ask_name'],
      ['what time is it', 'bartender', 'ask_time'],
      ['how are you', 'reggie', 'how_are_you'],
      ["what's going on", 'marcus', 'what_doing'],
    ];
    for (const [heard, id, intent] of table) {
      const hit = classify(heard);
      expect(hit?.id, heard).toBe(intent);
      expect(hit!.conf).toBeGreaterThanOrEqual(CONFIDENT);
      const out = ask(id, heard, 5)!;
      expect(out.intent).toBe(intent);
      expect(out.question).toBe(true);
      expect(out.line, heard).toBeTruthy();
    }
    expect(ask('dealer', 'where is the pool', 5)!.line).toBe(STAFF_WHERE.pool);
  });

  it("a question they don't understand: \"I don't know, maybe ask someone else\" (and the fed up: \"Ask someone else.\")", () => {
    for (const heard of ['what is the meaning of life', 'who won the super bowl', "what's your favorite color", 'why is the sky blue', 'how many floors does this hotel have', 'zorp blarg where flibber?']) {
      for (const id of ['vinnie', 'priya', 'bartender', 'security']) {
        const out = ask(id, heard, 5)!;
        expect(out, heard).toBeTruthy();
        expect(out.question, heard).toBe(true);
        const ok = [...MOOD_LINES[id].dunno, ...(TALK_LINES[id]?.dunno ?? [])];
        expect(ok, `${id}: ${heard} -> ${out.line}`).toContain(out.line);
        const cold = ask(id, heard, 2)!;
        expect([...MOOD_LINES[id].dunno_cold, ...MOOD_LINES[id].unhappy]).toContain(cold.line);
      }
    }
    // An unknown question with nothing matched at all: the new "I don't know" line first.
    expect(MOOD_LINES.vinnie.dunno).toContain(ask('vinnie', 'zorp blarg where flibber?', 5)!.line);
  });
});
