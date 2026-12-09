import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EtaSmoother, frontLoad, HOLD, OptimisticProgress, StagePacer } from '../src/client/introprogress';
import { sceneMarkup, STAGE_LINES, tipsFor } from '../src/client/introscenes';
import { IntroSong, type SongBackend } from '../src/client/introsong';
import { TRIP, tripStage } from '../src/client/intro';

/** The loading screen: the bar, the time left, the stages and scenes, the title song (intro.ts and its parts). */

describe('the loading bar (introprogress.ts)', () => {
  /** Real milestones like the game's: assets in big uneven steps, a build with no news for a while, the lighting, ready. */
  const run = (milestones: [number, number][], until: number, dt = 1 / 30) => {
    const p = new OptimisticProgress();
    const seen: number[] = [];
    let m = 0;
    for (let t = 0; t <= until; t += dt) {
      while (m < milestones.length && milestones[m][0] <= t) p.set(milestones[m++][1], p.time);
      seen.push(p.tick(dt));
    }
    return { p, seen };
  };
  const GAME: [number, number][] = [
    [0.5, 0.02],
    [3, 0.1],
    [6, 0.35],
    [6.1, 0.36],
    [18, 0.55], // twelve seconds of building with no news
    [20, 0.6],
    [22, 0.66],
    [24, 0.72],
    [26, 0.78],
    [28, 0.83],
    [30, 0.89],
    [32, 0.94],
    [34, 1],
  ];

  it('never goes backwards, and only fills once the game is ready', () => {
    const { seen } = run(GAME, 40);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    // Before ready (34 s): never full, never past the hold.
    const before = seen.slice(0, Math.floor(34 * 30) - 2);
    expect(Math.max(...before)).toBeLessThanOrEqual(HOLD);
    expect(Math.max(...before)).toBeLessThan(1);
    // After: it gets to 100% (quickly).
    expect(seen[seen.length - 1]).toBe(1);
    const at = seen.findIndex((v) => v === 1) / 30;
    expect(at).toBeLessThan(36);
  });

  it('is optimistic: ahead of the real progress early on, and quick to show something', () => {
    const { seen } = run(GAME, 34);
    const at = (t: number) => seen[Math.round(t * 30)];
    expect(at(1)).toBeGreaterThan(0.02);
    expect(at(7)).toBeGreaterThan(0.36); // the assets look further along than they are
    expect(frontLoad(0.35)).toBeGreaterThan(0.37);
    expect(frontLoad(0.95)).toBeLessThan(0.96);
  });

  it('never stalls visibly: through a long step with no news it keeps creeping on', () => {
    const { seen } = run(GAME, 18);
    // Each second of the twelve-second build moves the bar a little.
    for (let t = 7; t < 16.5; t++) expect(seen[Math.round((t + 1) * 30)] - seen[Math.round(t * 30)]).toBeGreaterThan(0.0012);
    // But it doesn't run away from the truth.
    expect(seen[Math.round(17.9 * 30)]).toBeLessThan(frontLoad(0.36) + 0.18);
  });

  it('a page that never finishes loading still never shows 100%', () => {
    const { seen } = run([[1, 0.5]], 600, 0.25);
    expect(seen[seen.length - 1]).toBeLessThanOrEqual(HOLD);
    expect(seen[seen.length - 1]).toBeGreaterThan(0.8);
  });

  it('time left counts down steadily and leans optimistic', () => {
    const e = new EtaSmoother();
    expect(e.update(0.5, 0.01)).toBeNull();
    // Linear loading over 40 s: the honest answer at 10 s is 30 s.
    const at10 = e.update(10, 0.25)!;
    expect(at10).toBeLessThan(30);
    expect(at10).toBeGreaterThan(15);
    let last = at10;
    for (let t = 10.5; t < 38; t += 0.5) {
      const v = e.update(t, t / 40)!;
      expect(v).toBeLessThanOrEqual(last + 1);
      last = v;
    }
    expect(e.update(40, 1)).toBeNull();
  });
});

describe('the trip on the loading screen: stages and scenes', () => {
  it('the stages move on with the bar, one at a time, each shown for a moment at least', () => {
    const pacer = new StagePacer(2.2);
    const shown: [number, number][] = [];
    // A fast load: the bar races through all four stages in two seconds.
    for (let t = 0; t <= 12; t += 0.1) {
      const p = Math.min(0.97, t / 2);
      const st = pacer.update(tripStage(p), t);
      if (!shown.length || shown[shown.length - 1][1] !== st) shown.push([t, st]);
    }
    expect(shown.map((x) => x[1])).toEqual([0, 1, 2, 3]);
    for (let i = 1; i < shown.length; i++) expect(shown[i][0] - shown[i - 1][0]).toBeGreaterThanOrEqual(2.2 - 1e-9);
    // Ready: straight to "made it", whatever stage it was on.
    expect(pacer.update(TRIP.length, 12.1, true)).toBe(TRIP.length);
    // A slow load: each stage arrives when the bar gets there.
    const slow = new StagePacer(2.2);
    expect(slow.update(tripStage(0.1), 0)).toBe(0);
    expect(slow.update(tripStage(0.3), 10)).toBe(1);
    expect(slow.update(tripStage(0.3), 20)).toBe(1);
    expect(slow.update(tripStage(0.6), 30)).toBe(2);
  });

  it('a scene for every stage (and one for arriving), lines for each, tips for each kind of device', () => {
    const svg = sceneMarkup();
    for (let i = 0; i <= TRIP.length; i++) expect(svg).toContain(`data-stage="${i}"`);
    // The flight, the landing, the ride along the neon, the porte-cochère, the key card.
    for (const bit of ['class="flyer"', 'class="lander"', 'class="runway"', 'class="ride"', 'class="sign"', 'PALAZZO LAGO', 'class="arrive"', 'class="valet"', 'class="card"']) expect(svg).toContain(bit);
    // Nothing fetched: no images or links.
    expect(svg).not.toMatch(/<image|href=|url\((?!#)/);
    expect(STAGE_LINES.length).toBe(TRIP.length + 1);
    for (const l of STAGE_LINES) expect(l.length).toBeGreaterThan(0);
    expect(tipsFor('vr').join(' ')).toMatch(/walk in place/i);
    expect(tipsFor('desktop').join(' ')).toMatch(/WASD/);
    expect(tipsFor('touch').join(' ')).toMatch(/drag/i);
    for (const d of ['vr', 'touch', 'desktop'] as const) expect(tipsFor(d).join(' ')).toMatch(/craps table and call your number/);
  });

  it('the loading screen has the scene box, and its styles animate only the stage that is on', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain('class="trip-scene"');
    const css = readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.trip-svg \.scene\.on \.flyer \{ animation:/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*#loading \.trip-svg \.scene \* \{ animation: none/);
  });
});

describe('the title song (introsong.ts)', () => {
  class FakeSong implements SongBackend {
    log: string[] = [];
    level = 0;
    playing = false;
    released = false;
    allow = true;
    async play() {
      this.log.push('play');
      if (!this.allow) throw new Error('NotAllowedError');
      this.playing = true;
    }
    pause() {
      this.log.push('pause');
      this.playing = false;
    }
    ramp(v: number, s: number) {
      this.log.push(`ramp ${v} ${s}`);
      this.level = v;
    }
    release() {
      this.log.push('release');
      this.released = true;
    }
  }
  const make = (o: { muted?: boolean; allow?: boolean } = {}) => {
    const fake = new FakeSong();
    fake.allow = o.allow ?? true;
    const timers: { fn: () => void; ms: number }[] = [];
    const remembered: boolean[] = [];
    let made = 0;
    const song = new IntroSong(
      () => {
        made++;
        return fake;
      },
      { muted: o.muted, later: (fn, ms) => timers.push({ fn, ms }), remember: (on) => remembered.push(on) },
    );
    const flush = () => timers.splice(0).forEach((t) => t.fn());
    return { song, fake, timers, flush, remembered, made: () => made };
  };

  it('nothing until a gesture (no download), then it fades in', async () => {
    const { song, fake, made } = make();
    expect(song.state).toBe('idle');
    expect(made()).toBe(0);
    song.gesture();
    await Promise.resolve();
    expect(made()).toBe(1);
    expect(song.on).toBe(true);
    expect(fake.playing).toBe(true);
    expect(fake.log[0]).toMatch(/^ramp 0\.3\d* 2\.5$/);
    // More gestures change nothing.
    song.gesture();
    expect(fake.log.filter((l) => l === 'play').length).toBe(1);
  });

  it('fades out as you go in, then lets the audio go', async () => {
    const { song, fake, flush, timers } = make();
    song.gesture();
    await Promise.resolve();
    song.leave(4);
    expect(song.state).toBe('leaving');
    expect(fake.log).toContain('ramp 0 4');
    expect(fake.released).toBe(false);
    expect(timers[0].ms).toBeGreaterThanOrEqual(4000);
    flush();
    expect(fake.log.slice(-2)).toEqual(['pause', 'release']);
    expect(song.state).toBe('gone');
    // Gone is gone: no restarting.
    song.gesture();
    song.toggle();
    expect(song.state).toBe('gone');
  });

  it('the Music button: off fades it and is remembered, on plays again; off from last time means no song at the gesture', async () => {
    const { song, fake, flush, remembered } = make();
    song.gesture();
    await Promise.resolve();
    expect(song.toggle()).toBe(false);
    expect(fake.level).toBe(0);
    flush();
    expect(fake.playing).toBe(false);
    expect(remembered).toEqual([false]);
    expect(song.toggle()).toBe(true);
    await Promise.resolve();
    expect(fake.playing).toBe(true);
    expect(remembered).toEqual([false, true]);

    const muted = make({ muted: true });
    muted.song.gesture();
    expect(muted.made()).toBe(0);
    expect(muted.song.state).toBe('idle');
    // Leaving without ever playing: nothing to fade.
    muted.song.leave();
    expect(muted.song.state).toBe('gone');
  });

  it('blocked by the browser (no gesture yet): waits for one', async () => {
    const { song, fake } = make({ allow: false });
    song.gesture();
    await new Promise((r) => setTimeout(r, 0));
    expect(song.state).toBe('idle');
    expect(fake.level).toBe(0);
    fake.allow = true;
    song.gesture();
    await Promise.resolve();
    expect(song.on).toBe(true);
  });
});

describe('no fountain sound at startup', () => {
  it("the lake's fountain show has no sound source, and nothing plays water at the start", () => {
    const main = readFileSync(new URL('../src/client/main.ts', import.meta.url), 'utf8');
    expect(main).not.toMatch(/fountainVoice/);
    expect(main).not.toMatch(/ambientAt\('water',\s*casino\.fountainAnchor/);
    // The only water ambience left is the pool's own lapping, quiet and close (ref 6 m), out at the pool.
    const areas = readFileSync(new URL('../src/client/areas/index.ts', import.meta.url), 'utf8');
    const waters = [...(main + areas).matchAll(/ambientAt\('water'[^)]*\)/g)].map((m) => m[0]);
    expect(waters).toEqual(["ambientAt('water', pool.anchor, { volume: 0.45, ref: 6, rolloff: 1.4 })"]);
  });
});

describe('time left, when the last steps are slower than the first', () => {
  it("doesn't sit on 'almost there': once the count runs out early, a fresh estimate takes over", () => {
    const e = new EtaSmoother();
    // Fast to 55% in 8 s, then 5% every 2.5 s.
    let v: number | null = null;
    for (let t = 0; t <= 8; t += 0.5) v = e.update(t, (0.55 * t) / 8);
    for (let t = 8.5; t < 30; t += 0.5) {
      const real = Math.min(0.99, 0.55 + 0.02 * (t - 8));
      v = e.update(t, real);
      if (real < 0.85 && t > 14) expect(v!).toBeGreaterThan(2);
    }
  });
});
