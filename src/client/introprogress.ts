/**
 * The loading screen's clock (intro.ts), kept pure so it can be tested:
 *
 *  - `OptimisticProgress`: the bar. It runs ahead of the real loading (which
 *    comes in a few big, uneven steps) so it never sits still: front-loaded
 *    (the first steps look quick), creeping on between real milestones, never
 *    going backwards, and held under 99% until the game is really ready, when
 *    it runs to 100%.
 *  - `EtaSmoother`: "about 12 s to go", on the optimistic side and steady
 *    (it counts down rather than jumping about).
 *  - `StagePacer`: the trip's stage (flight, landing, ride, arrival) moves on
 *    with the bar, but no stage flashes by: each is shown for a moment at least.
 */

/** The bar while loading: never quite full until it's ready. */
export const HOLD = 0.985;

/** The real progress (0..1) as shown: front-loaded, so the early steps look quick. */
export function frontLoad(real: number): number {
  const r = Math.min(1, Math.max(0, real));
  // A lift early on (at most about 4%), none at the end, where the slow steps are.
  return r + 0.3 * r * (1 - r) * (1 - r);
}

export class OptimisticProgress {
  /** What the bar shows, 0..1. */
  shown = 0;
  /** The real progress, 0..1 (only goes up). */
  real = 0;
  /** The game is ready: the bar may finish. */
  ready = false;
  private t = 0;
  private since = 0;

  /** A real milestone (main.ts's loadProgress), at time t (s). */
  set(real: number, t = this.t) {
    if (real > this.real) {
      this.real = Math.min(1, real);
      this.since = t;
    }
    if (real >= 1) this.ready = true;
  }

  /** Where the bar heads now: the real progress, plus a creep that grows the longer a step takes. */
  goal(t = this.t): number {
    if (this.ready) return 1;
    const base = frontLoad(this.real);
    // Up to 14% ahead of the real progress (less near the end), reached slowly: never a visible stall.
    const gap = Math.min(0.14, (HOLD - base) * 0.55);
    const wait = Math.max(0, t - this.since);
    // Fast at first, slower and slower, but always still moving.
    const creep = gap * (1 - Math.exp(-wait / 5)) + Math.min(0.03, wait * 0.0012);
    return Math.min(HOLD, base + Math.max(0, creep));
  }

  /** Advance by dt seconds; returns the bar's value (never lower than before). */
  tick(dt: number): number {
    return this.advance(this.t + dt);
  }

  /** Advance to time t (s, the same clock as `set`: wall time, so a busy main thread doesn't slow it). */
  advance(t: number): number {
    const dt = Math.max(0, t - this.t);
    this.t = Math.max(this.t, t);
    const g = this.goal(this.t);
    const rate = this.ready ? 5 : 2.6;
    let next = this.shown + (g - this.shown) * (1 - Math.exp(-dt * rate));
    // Always a little motion while loading (a crawl, when it's caught up with its goal).
    if (!this.ready && next < HOLD) next = Math.min(HOLD, Math.max(next, this.shown + dt * 0.0015));
    if (this.ready && 1 - next < 0.002) next = 1;
    this.shown = Math.max(this.shown, Math.min(this.ready ? 1 : HOLD, next));
    return this.shown;
  }

  /** Seconds since the start (the bar's own clock). */
  get time() {
    return this.t;
  }
}

/**
 * Seconds left, as shown: from the recent pace of the real loading (the steps
 * differ a lot: the lighting is slower per percent than the downloads), a
 * little optimistic, counting down steadily rather than jumping about.
 */
export class EtaSmoother {
  private shown: number | null = null;
  private at = 0;
  private hist: [number, number][] = [];

  /**
   * @param elapsed seconds since loading began
   * @param real the real progress 0..1
   * @returns whole seconds to go, or null before it can tell (or once done)
   */
  update(elapsed: number, real: number): number | null {
    if (real >= 1) return (this.shown = null);
    const h = this.hist;
    if (!h.length || real > h[h.length - 1][1]) h.push([elapsed, real]);
    // The pace over the last ten seconds or so (or since the start).
    while (h.length > 2 && elapsed - h[1][0] > 10) h.shift();
    const [t0, k0] = h[0];
    if (real - k0 < 0.04 || elapsed - t0 < 1) return this.shown === null ? null : this.count(elapsed);
    const raw = Math.max(1, ((elapsed - t0) / (real - k0)) * (1 - real) * 0.85);
    if (this.shown === null) {
      this.shown = raw;
      this.at = elapsed;
      return Math.ceil(this.shown);
    }
    const counted = this.count(elapsed);
    // Count down; a better estimate pulls it lower at once, a worse one only creeps it up
    // (unless the count has run out well before the end: then the new estimate stands).
    this.shown = raw < counted ? raw : counted <= 2 && real < 0.9 ? raw : counted + Math.min(raw - counted, 0.25);
    return Math.ceil(this.shown);
  }

  private count(elapsed: number) {
    const c = Math.max(1, this.shown! - (elapsed - this.at));
    this.shown = c;
    this.at = elapsed;
    return Math.ceil(c);
  }
}

/** The trip's stage: follows `want`, one step at a time, each shown for `dwell` seconds at least. */
export class StagePacer {
  stage = -1;
  private at = -Infinity;
  constructor(private dwell = 2.2) {}

  update(want: number, t: number, final = false): number {
    if (this.stage < 0) {
      this.stage = 0;
      this.at = t;
    }
    // Ready: straight on to the end (no stage holds the game back).
    if (final) {
      if (this.stage !== want) this.at = t;
      this.stage = Math.max(this.stage, want);
      return this.stage;
    }
    if (want > this.stage && t - this.at >= this.dwell) {
      this.stage++;
      this.at = t;
    }
    return this.stage;
  }
}
