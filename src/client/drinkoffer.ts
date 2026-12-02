/**
 * Happy people offer to buy you a drink (mood.ts happy: 8–10). Pure logic
 * (tests/drinkoffer.test.ts); dialogue.ts says the offer and hears your
 * answer, main.ts puts the drink in your hand (stock.ts gift).
 *
 *  - Someone happy you're talking with now and then offers ("Let me buy you a
 *    drink!"), at most once a night each (again only if they've gone from
 *    unhappy back to happy much later: `OFFER.again`), and nobody offers within
 *    `OFFER.gap` of the last offer anyone made.
 *  - Say yes within `OFFER.window` ("yes", "sure", "okay", "please", "thanks",
 *    a nod of the head counts as a yes on a screen too: dialogue.ts) and you
 *    get a real glass, free; say no and that's fine (no change in mood).
 */

export const OFFER = {
  /** Chance a happy person offers when you talk with them (once everything else allows it). */
  chance: 0.35,
  /** Seconds between anyone's offers (to you). */
  gap: 180,
  /** Seconds you have to answer. */
  window: 8,
  /** The same person again only after this long, and only after they'd stopped being happy. */
  again: 900,
};

const YES = /\b(yes|yeah|yea|yep|yup|sure|okay|ok|please|absolutely|definitely|why not|love to|love one|sounds good|go on then|alright|all right|thanks|thank you|cheers|i would|id love|of course|deal)\b/;
const NO = /\b(no|nah|nope|not now|im good|i am good|no thanks|no thank you|pass|maybe later|another time|im fine|i am fine)\b/;

/** Your answer to an offer: yes, no, or neither (something else). */
export function offerAnswer(heard: string): 'yes' | 'no' | null {
  for (const alt of heard.split('|')) {
    const t = alt.toLowerCase().replace(/[’']/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (NO.test(t)) return 'no';
    if (YES.test(t)) return 'yes';
  }
  return null;
}

export interface Pending<K> {
  who: K;
  at: number;
}

export class DrinkOffers<K> {
  private lastAny = -Infinity;
  private offeredAt = new Map<K, number>();
  /** Stopped being happy since their offer (so a later return to happy may offer again). */
  private soured = new Set<K>();
  pending: Pending<K> | null = null;

  /** May `who` (happy or not) offer you a drink now? `r`: 0..1 for the dice. */
  may(who: K, happy: boolean, now: number, r = Math.random()): boolean {
    if (!happy || this.pending) return false;
    if (now - this.lastAny < OFFER.gap) return false;
    const was = this.offeredAt.get(who);
    if (was !== undefined && !(this.soured.has(who) && now - was >= OFFER.again)) return false;
    return r < OFFER.chance;
  }

  /** They offered. */
  offered(who: K, now: number) {
    this.lastAny = now;
    this.offeredAt.set(who, now);
    this.soured.delete(who);
    this.pending = { who, at: now };
  }

  /** Their mood now (they can go off the idea). */
  mood(who: K, happy: boolean, unhappy: boolean) {
    if (unhappy && this.offeredAt.has(who)) this.soured.add(who);
    if (!happy && this.pending?.who === who) this.pending = null;
  }

  /** You said something: the answer to the open offer, if there is one (and it's still open). */
  answer(heard: string, now: number): { who: K; yes: boolean } | null {
    const p = this.pending;
    if (!p) return null;
    if (now - p.at > OFFER.window) {
      this.pending = null;
      return null;
    }
    const a = offerAnswer(heard);
    if (!a) return null;
    this.pending = null;
    return { who: p.who, yes: a === 'yes' };
  }
}
