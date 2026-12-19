import { describe, expect, it } from 'vitest';
import { anchorPx, puckPx, regionAt } from '../src/client/craps/felt';

const NUMS = [4, 5, 6, 8, 9, 10];

describe('craps layout: the number boxes read 4 → 10 left to right on both halves', () => {
  it('right half (in front of the player): ascending left to right, and chips land in their own box', () => {
    const xs = NUMS.map((n) => anchorPx(`place${n}`)[0]);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    for (const n of NUMS) {
      const [x, y] = anchorPx(`place${n}`);
      expect(x).toBeGreaterThan(1024);
      expect(regionAt(x, y)).toBe(`place${n}`);
    }
  });
  it('left half: ascending left to right too', () => {
    const found: number[] = [];
    for (let x = 230; x < 724; x += 20) {
      const r = regionAt(x, 150);
      const n = r ? Number(r.replace('place', '')) : NaN;
      if (!found.includes(n)) found.push(n);
    }
    expect(found).toEqual(NUMS);
  });
  it('right half by hit test: ascending left to right', () => {
    const found: number[] = [];
    for (let x = 2048 - 720; x < 2048 - 225; x += 20) {
      const r = regionAt(x, 150);
      const n = r ? Number(r.replace('place', '')) : NaN;
      if (!found.includes(n)) found.push(n);
    }
    expect(found).toEqual(NUMS);
  });
  it('the puck sits on the point’s own box on both halves', () => {
    for (const n of NUMS) {
      const [l, r] = puckPx(n);
      expect(regionAt(l[0], l[1])).toBe(`place${n}`);
      expect(regionAt(r[0], r[1])).toBe(`place${n}`);
    }
  });
  it('come and don’t-come points on a number sit in that number’s box', () => {
    for (const n of NUMS) {
      for (const id of [`come${n}`, `comeOdds${n}`, `dontCome${n}`, `dontComeOdds${n}`]) {
        const [x, y] = anchorPx(id);
        expect(regionAt(x, y)).toBe(`place${n}`);
      }
    }
  });
});
