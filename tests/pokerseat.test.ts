import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dealIn } from '../src/client/pokerplay';
import { OPEN_SEAT, SEATS, seatAngle } from '../src/client/pokerroom';

/** The poker room keeps a chair open for you (pokerplay.ts regular, main.ts: no regular there). */
describe('poker: a free seat', () => {
  const regular = Array.from({ length: SEATS }, (_, k) => k !== OPEN_SEAT);

  it('the regulars play every chair but the open one; it stays out of the hand until someone sits there', () => {
    const stacks = new Array(SEATS).fill(1000);
    const { entries, humans } = dealIn(new Map(), regular, stacks);
    expect(entries.map((e) => e.seat)).toEqual([...Array(SEATS).keys()].filter((k) => k !== OPEN_SEAT));
    expect(entries.length).toBe(SEATS - 1);
    expect(humans.size).toBe(0);
  });

  it('you sit in the open chair: you are dealt in, with the five regulars', () => {
    const stacks = new Array(SEATS).fill(1000);
    const { entries, humans } = dealIn(new Map([[OPEN_SEAT, { token: 'me', stack: 1000 }]]), regular, stacks);
    expect(entries.length).toBe(SEATS);
    expect(humans.get(OPEN_SEAT)).toBe('me');
    expect(entries.find((e) => e.seat === OPEN_SEAT)!.stack).toBe(1000);
  });

  it('with friends, the regulars give up their chairs as needed (and reload when short)', () => {
    const stacks = new Array(SEATS).fill(1000);
    stacks[0] = 30;
    const owners = new Map([
      [OPEN_SEAT, { token: 'a', stack: 1000 }],
      [1, { token: 'b', stack: 800 }],
      [4, { token: 'c', stack: 5 }], // under a big blind: sits out
    ]);
    const { entries, humans } = dealIn(owners, regular, stacks);
    expect([...humans.keys()].sort()).toEqual([1, OPEN_SEAT].sort());
    expect(entries.find((e) => e.seat === 4)).toBeUndefined();
    expect(entries.find((e) => e.seat === 0)!.stack).toBe(1000);
    // All six can be people.
    const full = new Map([...Array(SEATS).keys()].map((k) => [k, { token: `p${k}`, stack: 500 }]));
    expect(dealIn(full, regular, stacks).humans.size).toBe(SEATS);
  });

  it('the open chair is on the near side from the door, facing the dealer, and main.ts seats no regular there', () => {
    // Table-local: the dealer is on -z, the door side is +z.
    expect(Math.sin(seatAngle(OPEN_SEAT))).toBeGreaterThan(0.5);
    const main = readFileSync(new URL('../src/client/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/if \(k === PK_OPEN_SEAT\) return \{ person: null, female: false, open: true \}/);
  });
});
