import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, CONFIDENT, intentWords, INTENTS } from '../src/client/intents';
import { KEYWORD_VOCAB } from '../src/client/keywords';
import { voskGrammar } from '../src/client/listen';
import { GUESTS } from '../src/client/cast';
import { DRINK_ALIASES, FOOD_ALIASES, REPLY_LEX, SURPRISE } from '../src/client/replylex';
import { menuVocabulary, vocabulary } from '../src/client/understand';
import { lineId } from '../src/client/speech';
import { BARTENDER_CUTOFF, CREW_DRUNK } from '../src/client/drunklines';
import { STAFF_WHERE, WHERE_RECORDED } from '../src/client/smalltalk';
import { captionOk, newMem, respond, roleOf, TalkMemory, type TalkIn, type TalkMem } from '../src/client/talk';
import { bareLine, TALK_LINES, talkLines } from '../src/client/talklines';
import { MODEL, lexicon } from '../scripts/asrlexicon';
import ASR from '../src/client/asrvocab.json';

const index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices as Record<string, Record<string, number>>;
/** Recorded in their voice (the real index: public/voices). */
const recorded = (id: string) => (l: string) => index['el_' + id]?.[lineId('el_' + id, l)] !== undefined;

/** Everyone who can be talked to near you (dialogue.ts speakerOf ids). */
const SPEAKERS = [
  ...GUESTS.map((g) => g.id),
  'bartender',
  'waiter',
  'waitress',
  'dealer',
  'croupier',
  'stickman',
  'security',
  'desk_elena',
  'desk_marco',
  'crew_rocco',
  'crew_dev',
  'crew_mikey',
  'nixie',
  'cook_pizza',
  'cook_burger',
  'cook_noodles',
  'cook_gelato',
  'clerk',
];

function say(id: string, heard: string, mem: TalkMem = newMem(), o: Partial<TalkIn> = {}) {
  const has = o.has ?? recorded(id);
  return respond({ id, heard, hit: classify(heard), addressed: true, mem, now: o.now ?? 100, has, usable: (l) => has(bareLine(l)) || captionOk(l), rand: () => 0, ...o });
}

describe('who answers what (talk.ts): the same words, a different person, a different answer', () => {
  it('knows roles', () => {
    expect(roleOf('bartender')).toBe('bartender');
    expect(roleOf('waitress')).toBe('server');
    expect(roleOf('stickman')).toBe('dealer');
    expect(roleOf('crew_dev')).toBe('crew');
    expect(roleOf('vinnie')).toBe('regular');
    expect(roleOf('desk_elena')).toBe('desk');
    expect(roleOf('nixie')).toBe('nixie');
    expect(roleOf('cook_pizza')).toBe('staff');
  });

  it('a drink by name: the bartender pours it (and remembers it, so "another one" pours it again); a regular points you to the bar', () => {
    const mem = newMem();
    const a = say('bartender', 'can i get a negroni', mem);
    expect(a).toMatchObject({ intent: 'order_drink', act: 'order', drink: 'Negroni' });
    expect(mem.drink).toBe('Negroni');
    const b = say('bartender', 'another one', mem, { now: 130 });
    expect(b).toMatchObject({ intent: 'another', act: 'another', drink: 'Negroni' });
    // "Another one" with nothing ordered yet: "another what?".
    const c = say('bartender', 'another one');
    expect(c?.act).toBeUndefined();
    expect(c?.line).toMatch(/Another what|What are we having/);
    const v = say('vinnie', 'can i get a negroni');
    expect(v?.act).toBe('point');
    expect(v?.act).not.toBe('order');
    // A server takes it to the bar.
    expect(say('waitress', 'can i get a beer')?.line).toMatch(/grab that from the bar/);
  });

  it('"I\'m drunk": water from the bartender, "whoa, easy" from your crew, the regular\'s own line', () => {
    expect(say('bartender', "i'm so drunk")).toMatchObject({ act: 'water', drink: 'Water', line: BARTENDER_CUTOFF[1] });
    expect(CREW_DRUNK.crew_dev.drunk).toContain(say('crew_dev', "i'm wasted")?.line);
    expect(say('kayla', "i'm drunk")?.line).toMatch(/water/i);
    expect(say('bartender', 'water please')).toMatchObject({ act: 'water' });
  });

  it('"how do I play?": the rules from a dealer, their own game; your crew shrugs', () => {
    expect(say('dealer', 'how do i play blackjack')?.line).toMatch(/twenty-one/);
    expect(say('stickman', 'how does this work')?.line).toMatch(/pass line/);
    expect(say('croupier', 'teach me roulette')?.line).toMatch(/number, a color/);
    const crew = say('crew_rocco', 'how do i play craps');
    expect(crew?.line).not.toMatch(/pass line/);
  });

  it('directions: staff know the way, a regular gives the one they know or sends you to staff, and everyone points', () => {
    expect(say('bartender', "where's the bathroom")).toMatchObject({ line: STAFF_WHERE.bathroom, act: 'point', gesture: 'point' });
    expect(say('vinnie', "where's the bathroom")?.line).toBe(WHERE_RECORDED.bathroom);
    expect(say('dealer', 'where is the bowling alley')?.line).toMatch(/[Bb]owling/);
    expect(say('desk_marco', 'where do i check in')?.line).toMatch(/desk/);
  });

  it('actions with real hooks: a clink, a photo (not with security), a high five, a dance, stepping aside, a hot-head\'s temper', () => {
    expect(say('vinnie', 'cheers')?.act).toBe('toast');
    expect(say('priya', "let's take a selfie")?.act).toBe('selfie');
    expect(say('security', "let's take a selfie")?.act).toBeUndefined();
    expect(say('crew_mikey', 'high five')?.act).toBe('highfive');
    expect(say('destiny', "let's dance")?.act).toBe('dance');
    expect(say('reggie', 'excuse me')?.act).toBe('makeWay');
    expect(say('sal', 'you suck')?.act).toBe('provoke');
    expect(say('security', 'come at me')).toMatchObject({ act: 'provoke' });
    expect(say('security', 'come at me')?.line).toMatch(/Not in here|leaving/);
  });

  it('Nixie between sets: thanks for the love, her show is soon; at the party nobody talks about the games', () => {
    expect(say('nixie', 'i love your music')?.line).toMatch(/means so much|Thank/);
    expect(say('nixie', 'when is the show')?.line).toMatch(/back on soon/);
    const party = say('marcus', 'i won big', newMem(), { party: true, phase: 'dj' });
    expect(party?.line ?? '').not.toMatch(/\b(win|won|winning|luck|bet|money)\b/i);
  });

  it('jokes, birthdays, what time it is: their own lines', () => {
    expect(say('crew_dev', 'tell me a joke')?.line).toMatch(/house always wins/);
    expect(say('bartender', "it's my birthday")?.line).toMatch(/birthday/i);
    expect(say('bartender', 'what time is it')?.line).toMatch(/clocks/);
  });
});

describe('never silent when you talk to them, never the same line twice in a row', () => {
  const nothing = ['so yeah', 'the thing about the stuff', 'my cousin had a boat like that once in florida i think', 'mm'];

  it('plainly said to them and nothing fits: everyone answers something, for a word or for a long ramble, with or without takes', () => {
    for (const id of SPEAKERS)
      for (const text of nothing)
        for (const party of [false, true])
          for (const hasAny of [true, false]) {
            const has = hasAny ? recorded(id) : () => false;
            const out = say(id, text, newMem(), { party, has });
            expect(out, `${id}: "${text}"`).not.toBeNull();
            expect(out!.line, `${id}: "${text}" party=${party} takes=${hasAny}`).toBeTruthy();
            expect(out!.gesture).toBeTruthy();
          }
  });

  it('not said to them and nothing fits: nothing (it was for someone else)', () => {
    expect(respond({ id: 'vinnie', heard: 'so yeah', hit: classify('so yeah'), addressed: false, mem: newMem(), now: 0, has: () => true })).toBeNull();
  });

  it('a person never says the same line twice in a row (and cycles through their acknowledgements)', () => {
    for (const id of ['vinnie', 'bartender', 'crew_rocco', 'security', 'dealer']) {
      const mem = newMem();
      let last: string | null = null;
      for (let i = 0; i < 12; i++) {
        const out = say(id, i % 2 ? 'the thing about the stuff' : 'hmm so anyway', mem, { now: 100 + i * 10, rand: Math.random });
        expect(out?.line, `${id} #${i}`).toBeTruthy();
        expect(out!.line, `${id} #${i}`).not.toBe(last);
        last = out!.line;
      }
    }
  });

  it('"what?" right after a line: they say it again', () => {
    const mem = newMem();
    const a = say('bartender', 'what time is it', mem);
    const b = say('bartender', 'what', mem, { now: 105 });
    expect(b?.line).toBe(a?.line);
  });
});

describe('memory: your name, your hello, your drink', () => {
  it('"I\'m Chris": they say it back, and remember it next time ("back again, Chris?")', () => {
    const mem = newMem();
    const met = say('bartender', "hi i'm chris", mem, { has: () => false });
    expect(mem.name).toBe('Chris');
    expect(met?.line).toBe('Got it, Chris. I never forget a name.');
    const again = say('bartender', 'hey', mem, { now: 400, has: () => false });
    expect(again?.line).toBe('Back again, Chris? What are we having?');
    expect(say('bartender', 'do you remember me', mem, { now: 500, has: () => false })?.line).toBe('Of course I remember you, Chris.');
    // Someone else never heard it.
    const other = newMem();
    expect(say('bartender', 'do you remember me', other, { has: () => false })?.line).toMatch(/Remind me/);
  });

  it('recorded, the take is the line without your name (one take for everyone)', () => {
    const mem = newMem();
    say('vinnie', 'my name is chris', mem);
    const take = 'Hey! My friend! Back again!';
    const out = say('vinnie', 'hello', mem, { now: 500, has: (l) => l === take });
    expect(out?.take).toBe(take);
    expect(out?.line).toBe(take);
  });

  it('a second hello a moment later is just a wave, not "back again"', () => {
    const mem = newMem();
    say('vinnie', 'hey', mem, { now: 100 });
    const out = say('vinnie', 'hello', mem, { now: 110 });
    expect(out?.gesture).toBe('wave');
    expect(out?.line ?? '').not.toMatch(/Back again/);
  });

  it('memory is per person', () => {
    const m = new TalkMemory<object>();
    const a = {},
      b = {};
    m.of(a).name = 'Chris';
    expect(m.of(a).name).toBe('Chris');
    expect(m.of(b).name).toBeUndefined();
  });
});

describe('the new lines (talklines.ts)', () => {
  it('about 650 lines (doubled: morelines.ts; what reasoning found missing: reasonlines.ts), under 32,000 characters, short, spread across the voices', () => {
    const all = Object.entries(talkLines()).flatMap(([id, l]) => l.map((t) => ({ id, t })));
    const chars = all.reduce((n, l) => n + l.t.length, 0);
    console.log(`talk lines: ${all.length} lines, ${chars} characters, ${Object.keys(TALK_LINES).length} voices`);
    expect(all.length).toBeGreaterThan(200);
    expect(all.length).toBeLessThanOrEqual(700);
    expect(chars).toBeLessThan(32000);
    for (const l of all) expect(l.t.length, l.t).toBeLessThan(130);
    expect(Object.keys(TALK_LINES).length).toBeGreaterThan(20);
  });

  it('every one is in the recording list (tools/voices/eleven-lines.json), as recorded (no {name})', () => {
    const el = JSON.parse(new TextDecoder().decode(readFileSync('tools/voices/eleven-lines.json'))) as { id: string; voice: string; text: string }[];
    const have = new Set(el.map((l) => l.voice + '/' + l.id));
    for (const [id, list] of Object.entries(talkLines()))
      for (const t of list) {
        expect(t).not.toMatch(/\{/);
        expect(have.has(`el_${id}/${lineId('el_' + id, t)}`), `${id}: ${t}`).toBe(true);
      }
  });

  it('no line at the party or in the crowd pushes gambling (only the dealers talk about their game)', () => {
    const push = /\b(bet|gamble|play (the|some)|hit the tables|let it ride|all in|double down)\b/i;
    for (const [id, set] of Object.entries(TALK_LINES)) {
      if (roleOf(id) === 'dealer') continue;
      for (const [k, list] of Object.entries(set)) for (const l of list ?? []) expect(push.test(l), `${id}.${k}: ${l}`).toBe(false);
    }
  });
});

describe("the recognizer's vocabulary stays in the model's lexicon (asrvocab.json)", () => {
  const lex = lexicon();
  const words = new Set(ASR.words);
  const dropped = new Set(ASR.dropped);

  it(`every word it listens for is one ${MODEL.split('/').pop()} knows, and there are about 2,000-3,000 of them`, () => {
    expect(ASR.words.length).toBeGreaterThan(1500);
    expect(ASR.words.length).toBeLessThan(3500);
    for (const w of ASR.words) expect(lex.has(w), w).toBe(true);
    for (const w of ASR.dropped) expect(lex.has(w), w).toBe(false);
  });

  it('is up to date: every word the understanding layer and the grammars use is in it (or known to be missing from the model)', () => {
    const toks = (s: string) => s.toLowerCase().replace(/[’]/g, "'").match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
    const need = new Set<string>();
    for (const s of [...intentWords(), ...KEYWORD_VOCAB, ...vocabulary(Object.keys(REPLY_LEX).map((label) => ({ label }))), ...menuVocabulary(Object.keys(DRINK_ALIASES), DRINK_ALIASES), ...menuVocabulary(Object.keys(FOOD_ALIASES), FOOD_ALIASES, SURPRISE)])
      for (const w of toks(s)) need.add(w);
    const missing = [...need].filter((w) => !words.has(w) && !dropped.has(w));
    expect(missing, 'run npx tsx scripts/asr-vocab.ts').toEqual([]);
  });

  it('a grammar built through it only holds words the model knows (so Kaldi never refuses it)', () => {
    const g = JSON.parse(voskGrammar([...vocabulary(Object.keys(REPLY_LEX).map((label) => ({ label }))), 'selfie', 'aperol spritz'], words)!) as string[];
    for (const w of g) if (w !== '[unk]') expect(lex.has(w), w).toBe(true);
    expect(g).not.toContain('selfie');
    expect(g).toContain('spritz');
    // The big grammar (background listening where free listening is too slow): all of it.
    const big = JSON.parse(voskGrammar(ASR.words, words)!) as string[];
    expect(big.length).toBe(ASR.words.length + 1);
  });

  it('every intent can be heard: its examples are made of words the model knows (or sound-alikes it reads anyway)', () => {
    for (const d of INTENTS) {
      const ex = d.say.split('|').filter((s) => s.replace(/<[a-z]+>/g, '').trim());
      const heard = ex.filter((s) => s.split(/\s+/).every((w) => w.startsWith('<') || words.has(w) || !/^[a-z']+$/.test(w)));
      expect(heard.length, d.id).toBeGreaterThan(0);
    }
    // "selfie" isn't in the model: it says "self he" or "self e", which reads as a selfie.
    expect(classify('let us take a self he')?.id).toBe('selfie');
    expect(classify('self e')!.conf).toBeGreaterThanOrEqual(CONFIDENT);
  });
});
