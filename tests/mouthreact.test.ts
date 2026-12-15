import { describe, expect, it } from 'vitest';
import { decideMouth, floodStep, makeMemory, npcSipRate, outcome, recent, REACT_FX, STUFFED_BITES, tipsyAfter, FLOOD_S, FLOOD_TILT, NPC_GULP, NPC_SIP, type MouthCase, type MouthObj, type MouthWho } from '../src/client/mouthreact';
import { MoodBook, MOOD_EVENTS, MOOD_RULES } from '../src/client/mood';

const never = () => 0.999;
const always = () => 0;
const c = (obj: MouthObj, who: MouthWho, id: string, o: Partial<MouthCase> = {}): MouthCase => ({ obj, who, id, mood: 5, tipsy: 0, mem: makeMemory(), now: 100, ...o });

describe('a finger in the mouth', () => {
  it('a guest recoils, spits, swats and says so: -3, and the people beside them see it', () => {
    const o = decideMouth(c('finger', 'guest', 'reggie'), always);
    expect(o.react).toBe('recoil');
    expect(o.line).toBe('finger');
    expect(o.mood).toBe('finger');
    expect(o.sfx).toBe('spit');
    expect(o.anim).toBe('recoil');
    expect(o.witness).toBe(true);
    expect(MOOD_RULES.finger.delta).toBe(-3);
  });

  it('a flirty or tipsy regular may laugh it off (never someone fed up with you, never twice)', () => {
    expect(decideMouth(c('finger', 'guest', 'destiny'), () => 0.3).react).toBe('laughOff');
    expect(decideMouth(c('finger', 'guest', 'destiny'), () => 0.3).mood).toBeNull();
    expect(decideMouth(c('finger', 'guest', 'reggie'), () => 0.3).react).toBe('recoil');
    expect(decideMouth(c('finger', 'guest', 'reggie', { tipsy: 1 }), () => 0.3).react).toBe('laughOff');
    expect(decideMouth(c('finger', 'guest', 'destiny', { mood: 2 }), () => 0.01).react).toBe('recoil');
    const mem = makeMemory();
    decideMouth(c('finger', 'guest', 'destiny', { mem }), () => 0.3);
    expect(decideMouth(c('finger', 'guest', 'destiny', { mem, now: 105 }), () => 0.3).react).toBe('recoil');
  });

  it('staff are professionally offended, security warns you, your crew make a joke of it', () => {
    expect(decideMouth(c('finger', 'staff', 'bartender'), never)).toMatchObject({ react: 'offended', mood: 'finger', line: 'finger' });
    expect(decideMouth(c('finger', 'security', 'security'), never)).toMatchObject({ react: 'warn', mood: 'finger' });
    expect(decideMouth(c('finger', 'crew', 'crew_dev', { mood: null }), never)).toMatchObject({ react: 'laughOff', mood: null, line: 'finger' });
  });
});

describe('a hand over the mouth', () => {
  it('a muffled "mmph", a push: -1; again soon after: angry, -2', () => {
    const mem = makeMemory();
    const a = decideMouth(c('hand', 'guest', 'vinnie', { mem }), never);
    expect(a).toMatchObject({ react: 'muffled', mood: 'gag', sfx: 'mmph', anim: 'push' });
    const b = decideMouth(c('hand', 'guest', 'vinnie', { mem, now: 110 }), never);
    expect(b).toMatchObject({ react: 'muffledAngry', mood: 'smother' });
    // Long after: just muffled again.
    expect(decideMouth(c('hand', 'guest', 'vinnie', { mem, now: 200 }), never).react).toBe('muffled');
  });
});

describe('food', () => {
  it('who takes a bite: friendly and hungry yes, a stiff stranger no, staff never, crew nearly always', () => {
    expect(decideMouth(c('food', 'guest', 'vinnie'), () => 0.5)).toMatchObject({ react: 'eat', line: 'accept', mood: 'fed', sfx: 'chew', anim: 'chew' });
    expect(decideMouth(c('food', 'guest', 'reggie'), () => 0.5)).toMatchObject({ react: 'refuse', line: 'refuse', mood: null, anim: 'lean' });
    expect(decideMouth(c('food', 'staff', 'waiter'), always).react).toBe('refuse');
    expect(decideMouth(c('food', 'crew', 'crew_rocco', { mood: null }), () => 0.5)).toMatchObject({ react: 'eat', mood: null });
  });

  it('by mood: fed up with you, never; very happy with you, a stiff stranger might', () => {
    expect(decideMouth(c('food', 'guest', 'vinnie', { mood: 2 }), always).react).toBe('refuse');
    expect(decideMouth(c('food', 'guest', 'reggie', { mood: 9 }), () => 0.3).react).toBe('eat');
    expect(decideMouth(c('food', 'guest', 'reggie', { mood: 5 }), () => 0.3).react).toBe('refuse');
  });

  it("feeding the same person again and again: \"I'm stuffed\"", () => {
    const mem = makeMemory();
    for (let i = 0; i < STUFFED_BITES; i++) expect(decideMouth(c('food', 'guest', 'vinnie', { mem, now: 100 + i * 3 }), always).react).toBe('eat');
    expect(recent(mem.bites, 110, 90)).toBe(STUFFED_BITES);
    expect(decideMouth(c('food', 'guest', 'vinnie', { mem, now: 112 }), always)).toMatchObject({ react: 'stuffed', line: 'stuffed', mood: null });
    // A couple of minutes later they could eat again.
    expect(decideMouth(c('food', 'guest', 'vinnie', { mem, now: 300 }), always).react).toBe('eat');
  });

  it('pushing it on someone who said no: -1', () => {
    const mem = makeMemory();
    expect(decideMouth(c('food', 'guest', 'eleanor', { mem }), never).mood).toBeNull();
    expect(decideMouth(c('food', 'guest', 'eleanor', { mem, now: 104 }), never)).toMatchObject({ react: 'refuse', mood: 'gag' });
  });
});

describe('drinks', () => {
  it('a sip (thanks, +1), a no from staff on duty, a splutter when poured down them (-2)', () => {
    expect(decideMouth(c('drink', 'guest', 'destiny', { alcohol: true }), () => 0.5)).toMatchObject({ react: 'sip', line: 'sip', mood: 'fed', sfx: 'swallow', anim: 'sip' });
    expect(decideMouth(c('drink', 'staff', 'bartender'), always)).toMatchObject({ react: 'refuse', line: 'refuse' });
    expect(decideMouth(c('drink', 'guest', 'destiny', { flood: true }), always)).toMatchObject({ react: 'splutter', mood: 'splutter', sfx: 'cough', anim: 'cough' });
    expect(decideMouth(c('drink', 'crew', 'crew_mikey', { mood: null, flood: true }), always).mood).toBeNull();
    expect(MOOD_RULES.splutter.delta).toBe(-2);
  });

  it('water or a soda is an easier yes than a stranger\'s cocktail', () => {
    const r = () => 0.4;
    expect(decideMouth(c('drink', 'guest', 'priya', { alcohol: true }), r).react).toBe('refuse');
    expect(decideMouth(c('drink', 'guest', 'priya', { alcohol: false }), r).react).toBe('sip');
  });

  it('the sip rate: none until tipped to the drink, faster tipped further; a gulp held too long, or too much, floods', () => {
    const need = 0.8;
    expect(npcSipRate(0.3, need)).toBe(0);
    expect(npcSipRate(need, need)).toBeCloseTo(NPC_SIP, 5);
    expect(npcSipRate(need + 2, need)).toBeCloseTo(NPC_GULP, 5);
    const gentle = { t: 0, gulp: 0, amount: 0 };
    let flooded = false;
    for (let i = 0; i < 100; i++) flooded ||= floodStep(gentle, need + 0.1, need, 0.001, 1 / 72);
    expect(flooded).toBe(false);
    const fast = { t: 0, gulp: 0, amount: 0 };
    let at = -1;
    for (let i = 0; i < 200 && at < 0; i++) if (floodStep(fast, need + FLOOD_TILT + 0.2, need, 0.001, 1 / 72)) at = i;
    expect(at / 72).toBeCloseTo(FLOOD_S, 1);
    expect(floodStep({ t: 0, gulp: 0, amount: 0.49 }, need, need, 0.02, 0.01)).toBe(true);
  });

  it('a drink goes to their head a little (about three to the full sway)', () => {
    expect(tipsyAfter(0, 1)).toBeCloseTo(0.33, 2);
    expect(tipsyAfter(0.9, 1)).toBe(1);
  });
});

describe('other things, and the mood book', () => {
  it('a chip or a menu: "What is that?!", spat out, -1 (your crew: no mood)', () => {
    expect(decideMouth(c('thing', 'guest', 'sal'), always)).toMatchObject({ react: 'spit', line: 'what', mood: 'gag', sfx: 'spit', anim: 'spit' });
    expect(decideMouth(c('thing', 'crew', 'crew_rocco', { mood: null }), always).mood).toBeNull();
  });

  it('performers on stage: no word, no mood, just the flinch', () => {
    expect(decideMouth(c('finger', 'performer', 'nixie', { mood: null }), always)).toMatchObject({ react: 'recoil', line: null, mood: null });
  });

  it('every reaction has its sound and body (the table every machine plays from)', () => {
    for (const [k, fx] of Object.entries(REACT_FX)) expect(outcome(k as keyof typeof REACT_FX, null, null).anim, k).toBe(fx.anim);
  });

  it('the new mood events: a finger -3, smothered -2, gagged -1, fed +1 (once per 12 s, whoever feeds them), splutter -2; sent by index', () => {
    const b = new MoodBook();
    b.set(7, 6);
    expect(b.apply(7, 'finger', 'a', 1)).toBe(3);
    b.set(7, 6);
    expect(b.apply(7, 'smother', 'a', 10)).toBe(4);
    expect(b.apply(7, 'gag', 'a', 20)).toBe(3);
    expect(b.apply(7, 'fed', 'a', 30)).toBe(4);
    expect(b.apply(7, 'fed', 'b', 35)).toBeNull();
    expect(b.apply(7, 'fed', 'a', 43)).toBe(5);
    expect(b.apply(7, 'splutter', 'a', 50)).toBe(3);
    // The old events keep their indices (friends on another build still agree).
    expect(MOOD_EVENTS.slice(0, 9)).toEqual(['bump', 'nice', 'insult', 'slap', 'punch', 'steal', 'witness', 'fightWin', 'fightLoss']);
  });
});
