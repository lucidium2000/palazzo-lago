import { describe, expect, it } from 'vitest';
import { DrinkOffers, OFFER, offerAnswer } from '../src/client/drinkoffer';

/** Happy people offer to buy you a drink (drinkoffer.ts). */
describe('drink offers', () => {
  it('reads yes and no', () => {
    for (const y of ['yes', 'sure', 'okay', 'yeah please', "I'd love one", 'thank you', 'why not', 'ok | oh hey']) expect(offerAnswer(y), y).toBe('yes');
    for (const n of ['no thanks', 'nah', "I'm good", 'no thank you', 'maybe later', 'nope']) expect(offerAnswer(n), n).toBe('no');
    expect(offerAnswer('where is the bar')).toBeNull();
  });

  it('only happy people offer; each at most once a night; nobody within three minutes of the last offer', () => {
    const o = new DrinkOffers<string>();
    expect(o.may('a', false, 0, 0)).toBe(false);
    expect(o.may('a', true, 0, 0)).toBe(true);
    expect(o.may('a', true, 0, 0.99)).toBe(false); // (the dice)
    o.offered('a', 0);
    o.answer('no thanks', 1);
    expect(o.may('b', true, 60, 0)).toBe(false);
    expect(o.may('b', true, OFFER.gap + 1, 0)).toBe(true);
    expect(o.may('a', true, OFFER.gap + 1, 0)).toBe(false); // already offered tonight
    // Gone off you and back to happy much later: again.
    o.mood('a', false, true);
    expect(o.may('a', true, OFFER.again + 1, 0)).toBe(true);
  });

  it('a yes within the window takes it (and only once); a late answer or something else does not', () => {
    const o = new DrinkOffers<string>();
    o.offered('a', 10);
    expect(o.answer('where is the pool', 11)).toBeNull();
    expect(o.pending).not.toBeNull();
    expect(o.answer('sure', 12)).toEqual({ who: 'a', yes: true });
    expect(o.answer('sure', 12.5)).toBeNull();
    o.offered('b', 300);
    expect(o.answer('no thanks', 302)).toEqual({ who: 'b', yes: false });
    o.offered('c', 600);
    expect(o.answer('yes', 600 + OFFER.window + 1)).toBeNull();
  });

  it('an offer goes when they stop being happy before you answer', () => {
    const o = new DrinkOffers<string>();
    o.offered('a', 0);
    o.mood('a', false, false);
    expect(o.answer('yes', 1)).toBeNull();
  });
});
