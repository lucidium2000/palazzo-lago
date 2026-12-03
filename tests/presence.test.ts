import { describe, expect, it } from 'vitest';
import { boxGap, circleGap, Presence, PRESENCE, PresenceBook, staffGreeter, tableVenue, type Greeting } from '../src/client/presence';

const DT = 1 / 30;

/** Runs a presence over `secs` with your distance at time t; returns every greeting given (given as soon as it's due). */
function run(p: Presence, from: number, secs: number, dist: (t: number) => number | null, give = true) {
  const got: { t: number; kind: Greeting }[] = [];
  for (let t = from; t < from + secs; t += DT) {
    p.update(t, dist(t));
    const due = p.due();
    if (due && give) {
      got.push({ t, kind: due });
      p.greeted(due, t);
    }
  }
  return got;
}

describe('Presence (presence.ts): walking up and away, with slack', () => {
  it('defaults: leave 1.5 m past enter, 8 s out to leave, 45 s away to be greeted again', () => {
    expect(PRESENCE).toMatchObject({ margin: 1.5, leaveAfter: 8, regreet: 45 });
    const p = new Presence({ enter: 1 });
    expect(p.leave).toBe(2.5);
  });

  it('arrives within the enter radius after settling a moment; walking straight past is not arriving', () => {
    const p = new Presence({ enter: 1 });
    // Through the radius in 0.3 s (a brisk walk past).
    expect(run(p, 0, 3, (t) => (t > 1 && t < 1.3 ? 0.5 : 4))).toEqual([]);
    expect(p.here).toBe(false);
    const g = run(p, 10, 3, () => 0.5);
    expect(g.map((x) => x.kind)).toEqual(['full']);
    expect(g[0].t).toBeGreaterThanOrEqual(10 + PRESENCE.settle - 1e-9);
  });

  it('hysteresis: hovering between the enter and leave radii, or out past it for under 8 s, is not leaving', () => {
    const p = new Presence({ enter: 1 });
    run(p, 0, 2, () => 0.3);
    expect(p.here).toBe(true);
    // Back and forth across the enter radius for a minute (never past 2.5 m).
    expect(run(p, 2, 60, (t) => 1.75 + 0.7 * Math.sin(t * 3))).toEqual([]);
    expect(p.here).toBe(true);
    // Out to 4 m for 7.5 s, then back.
    expect(run(p, 62, 10, (t) => (t < 69.5 ? 4 : 0.3))).toEqual([]);
    expect(p.here).toBe(true);
    expect(p.stats.leave).toBe(0);
    // Out past it for 8 s: that's leaving (counted from when you stepped out).
    run(p, 72, 9, () => 4);
    expect(p.here).toBe(false);
    expect(p.away(81)).toBeCloseTo(9, 0);
  });

  it('greeted in full on arrival; back within 45 s a nod once, then nothing; back after 45 s in full again', () => {
    const p = new Presence({ enter: 1 });
    expect(run(p, 0, 5, () => 0.3).map((g) => g.kind)).toEqual(['full']);
    // Away 20 s (well past the leave radius), back: a nod.
    run(p, 5, 20, () => 6);
    expect(run(p, 25, 5, () => 0.3).map((g) => g.kind)).toEqual(['brief']);
    // Away 20 s again, back: nothing this time.
    run(p, 30, 20, () => 6);
    expect(run(p, 50, 5, () => 0.3)).toEqual([]);
    // Away a minute: the full greeting again (and a nod may come once more after it).
    run(p, 55, 60, () => 6);
    expect(run(p, 115, 5, () => 0.3).map((g) => g.kind)).toEqual(['full']);
    run(p, 120, 15, () => 6);
    expect(run(p, 135, 5, () => 0.3).map((g) => g.kind)).toEqual(['brief']);
  });

  it('without the nod (brief: false), a quick return gets nothing', () => {
    const p = new Presence({ enter: 1, brief: false });
    run(p, 0, 5, () => 0.3);
    run(p, 5, 20, () => 6);
    expect(run(p, 25, 5, () => 0.3)).toEqual([]);
  });

  it('a greeting that was due but never given is still owed when you come back soon', () => {
    const p = new Presence({ enter: 1 });
    run(p, 0, 5, () => 0.3, false);
    expect(p.due()).toBe('full');
    run(p, 5, 20, () => 6, false);
    expect(p.due()).toBe(null);
    expect(run(p, 25, 3, () => 0.3).map((g) => g.kind)).toEqual(['full']);
  });

  it('another area or floor (null) is leaving at once', () => {
    const p = new Presence({ enter: 1 });
    run(p, 0, 3, () => 0.3);
    expect(p.update(3, null)).toBe('leave');
    expect(p.here).toBe(false);
  });

  it('claim (you opened the menu yourself): what is due when here; from afar, in full only if not greeted lately', () => {
    const p = new Presence({ enter: 1 });
    expect(p.claim(0)).toBe('full');
    p.greeted('full', 0);
    expect(p.claim(30)).toBe(null);
    expect(p.claim(50)).toBe('full');
    // Greeted from across the room, then you walk up: no second hello on arrival.
    p.greeted('full', 50);
    expect(run(p, 55, 3, () => 0.3).map((g) => g.kind)).toEqual(['brief']);
  });

  it('a VR head leaning in and out over the edge does not flap: measured from the body, and the head would not flap it either', () => {
    // You stand 0.35 m from the table's edge; your head leans 0.9 m in over the felt and 1.2 m back, every 4 s.
    const body = (t: number) => 0.35 + 0.08 * Math.sin(t * 0.7);
    const head = (t: number) => Math.max(0, body(t) + 1.05 * Math.sin(t * Math.PI * 0.5) + 0.15);
    for (const at of [body, head]) {
      const p = new Presence({ enter: 1 });
      const g = run(p, 0, 180, at);
      expect(g.map((x) => x.kind)).toEqual(['full']);
      expect(p.stats).toMatchObject({ arrive: 1, leave: 0 });
    }
  });
});

describe('distances to a place (presence.ts)', () => {
  it('boxGap: 0 inside or on the edge, straight out from a side, to a corner diagonally; turned boxes', () => {
    expect(boxGap(0, 0, 0, 0, 2, 1)).toBe(0);
    expect(boxGap(0, 1.5, 0, 0, 2, 1)).toBeCloseTo(0.5);
    expect(boxGap(3, 2, 0, 0, 2, 1)).toBeCloseTo(Math.SQRT2);
    // Turned a quarter: the long side now runs along z.
    expect(boxGap(0, 2.5, 0, 0, 2, 1, Math.PI / 2)).toBeCloseTo(0.5);
    expect(boxGap(1.5, 0, 0, 0, 2, 1, Math.PI / 2)).toBeCloseTo(0.5);
  });

  it('circleGap', () => {
    expect(circleGap(3, 4, 0, 0, 2)).toBeCloseTo(3);
    expect(circleGap(0.5, 0, 0, 0, 2)).toBe(0);
  });

  it('tables are measured from their edge, not their centre: the long craps table', () => {
    const v = tableVenue('craps', -7.5, -7, 3.75, 1.7);
    // At its end, 0.5 m from the edge, is as close as 0.5 m from its side.
    expect(v.dist(-7.5 + 3.75 / 2 + 0.5, -7)).toBeCloseTo(0.5);
    expect(v.dist(-7.5, -7 + 0.85 + 0.5)).toBeCloseTo(0.5);
  });
});

describe('PresenceBook: every place at once', () => {
  it('fed one point; another area is gone at once; hereKey and staffVenue', () => {
    const book = new PresenceBook();
    const craps = book.add({ ...tableVenue('craps', 0, 0, 3.75, 1.7), area: 'casino' });
    const bj = book.add({ ...tableVenue('bj0', 6, 0, 2.3, 1.36), area: 'casino' });
    for (let i = 0; i < 30; i++) book.update(DT, 0, 1.2, 'casino');
    expect(craps.here).toBe(true);
    expect(bj.here).toBe(false);
    expect(book.hereKey(0, 1.2)).toBe('craps');
    // A dealer behind the far side works craps; one at the blackjack table works that.
    expect(book.staffVenue(0, -1.2)).toBe(craps);
    expect(book.staffVenue(6, -0.9)).toBe(bj);
    expect(book.staffVenue(20, 20)).toBe(null);
    book.update(DT, 0, 1.2, 'pool');
    expect(craps.here).toBe(false);
  });

  it('staffGreeter: a full greeting only when due; a quick return gets a nod once; staff with no place greet as before', () => {
    const pr = new Presence({ enter: 1 });
    const nods: string[] = [];
    const g = staffGreeter<string>((who) => (who === 'dealer' ? pr : null), (who) => nods.push(who));
    expect(g.mayGreet('waiter')).toBe(true);
    expect(g.mayGreet('dealer')).toBe(false); // not here yet: no greeting from across the floor
    run(pr, 0, 2, () => 0.3, false);
    expect(g.mayGreet('dealer')).toBe(true);
    g.greeted('dealer');
    expect(g.mayGreet('dealer')).toBe(false);
    run(pr, 2, 20, () => 6, false);
    run(pr, 22, 2, () => 0.3, false);
    expect(g.mayGreet('dealer')).toBe(false);
    g.welcomeBack('dealer');
    g.welcomeBack('dealer');
    expect(nods).toEqual(['dealer']);
  });
});
