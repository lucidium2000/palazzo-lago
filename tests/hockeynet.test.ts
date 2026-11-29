import { describe, expect, it } from 'vitest';
import { aiTarget, RINK } from '../src/client/arcade/hockeyphys';
import { HockeyMatch, HOCKEY_TO, type Side } from '../src/client/arcade/hockeynet';

/**
 * PUCK PALAZZO between machines over a simulated network: every message
 * arrives `lag` seconds later (plus jitter, in order per sender, like the
 * room's reliable events). Players are bots whose hand chases the puck as
 * THEIR OWN machine shows it, like a person looking at their headset.
 */

interface Net {
  ms: HockeyMatch[];
  ids: string[];
  /** Who's still in the room. */
  live: Set<string>;
  time: number;
  /** Per machine: whose hand plays which side (a bot), or nothing. */
  bots: Map<string, { side: Side; skill: number }>;
  step(n?: number): void;
  goals: Map<string, string[]>;
  /** Per frame: the drawn puck on each machine. */
  trace: { x: number; z: number }[][];
  /** When any machine saw a mallet hit the puck, or a goal or serve (s). */
  touches: number[];
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function net(n: number, lag: number, jitter = 0, seed = 1): Net {
  const r = rng(seed);
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const live = new Set(ids);
  const q: {
    at: number;
    from: string;
    to: string;
    d: Record<string, unknown>;
  }[] = [];
  const lastAt = new Map<string, number>();
  const goals = new Map<string, string[]>();
  const o: Net = {
    ms: [],
    ids,
    live,
    time: 0,
    bots: new Map(),
    goals,
    trace: [],
    touches: [],
    step(k = 1) {
      for (let f = 0; f < k; f++) {
        o.time += 1 / 60;
        // Bots: the hand goes where they'd hit the puck they see (a person's reaction, not a perfect one).
        for (const [id, b] of o.bots) {
          const m = o.ms[ids.indexOf(id)];
          if (m.mySide !== b.side) continue;
          const puck = {
            x: m.view.x,
            z: m.view.z,
            vx: m.puck.vx,
            vz: m.puck.vz,
          };
          const t = aiTarget(puck, m.mallets[b.side], b.side, b.skill);
          m.target[b.side] = { x: t.x, z: t.z };
        }
        for (let i = 0; i < o.ms.length; i++) if (live.has(ids[i])) o.ms[i].step(1 / 60);
        o.trace.push(o.ms.map((m) => ({ x: m.view.x, z: m.view.z })));
        const due = q.filter((p) => p.at <= o.time + 1e-9);
        for (const p of due) {
          q.splice(q.indexOf(p), 1);
          if (!live.has(p.to) || !live.has(p.from)) continue;
          o.ms[ids.indexOf(p.to)].receive(p.from, JSON.parse(JSON.stringify(p.d)));
        }
      }
    },
  };
  ids.forEach((id) => {
    const m = new HockeyMatch({
      self: id,
      send: (d) => {
        for (const to of ids) {
          if (to === id) continue;
          const key = `${id}>${to}`;
          // In order per sender (the room's events are), with a little jitter.
          const at = Math.max(lastAt.get(key) ?? 0, o.time + lag + r() * jitter);
          lastAt.set(key, at);
          q.push({ at, from: id, to, d });
        }
      },
      here: (x) => live.has(x),
    });
    const g: string[] = [];
    goals.set(id, g);
    m.onEvent = (e) => {
      if (e.k === 'scored') g.push(`${e.sc[0]}-${e.sc[1]}`);
      if (e.k === 'hit' || e.k === 'scored' || e.k === 'goal') o.touches.push(o.time);
    };
    o.ms.push(m);
  });
  return o;
}

/** The drawn puck's biggest move in one frame (m), leaving out the jump to the serve after a goal. */
function worstJump(o: Net, i: number, from = 1): number {
  let worst = 0;
  for (let f = Math.max(1, from); f < o.trace.length; f++) {
    const b = o.trace[f - 1][i],
      c = o.trace[f][i];
    const serve = Math.abs(c.x) < 1e-6 && Math.abs(Math.abs(c.z) - 0.3) < 1e-6;
    const fromGoal = Math.abs(b.z) > RINK.halfL - 0.05;
    if (!serve && !fromGoal) worst = Math.max(worst, Math.hypot(c.x - b.x, c.z - b.z));
  }
  return worst;
}

/** The puck's top speed, a frame of it (m). */
const TOP = RINK.maxSpeed / 60;

describe('air hockey between headsets', () => {
  for (const lag of [0.05, 0.1, 0.15]) {
    it(`two players at ${lag * 1000} ms: one puck, the same goals, no snapping`, () => {
      const o = net(3, lag, 0.02, 7);
      const [a, b, c] = o.ms;
      expect(a.start(0)).toBe('new');
      o.step(Math.ceil((lag * 2 + 0.1) * 60));
      expect(c.phase).toBe('play'); // the spectator sees the game
      expect(b.start(1)).toBe('asked');
      o.step(Math.ceil((lag * 2 + 0.1) * 60));
      expect(a.sides).toEqual(['p0', 'p1']);
      expect(b.sides).toEqual(['p0', 'p1']);
      expect(c.sides).toEqual(['p0', 'p1']);
      o.bots.set('p0', { side: 0, skill: 0.35 });
      o.bots.set('p1', { side: 1, skill: 0.15 });
      const from = o.trace.length;
      let frames = 0;
      while (frames < 60 * 240 && o.ms.some((m) => m.phase === 'play')) {
        o.step(1);
        frames++;
      }
      expect(a.phase).not.toBe('play');
      // Everyone saw the same goals in the same order, and the same final score.
      const ga = o.goals.get('p0')!;
      expect(ga.length).toBeGreaterThanOrEqual(HOCKEY_TO);
      expect(o.goals.get('p1')).toEqual(ga);
      expect(o.goals.get('p2')).toEqual(ga);
      expect(b.score).toEqual(a.score);
      expect(c.score).toEqual(a.score);
      expect(Math.max(...a.score)).toBe(HOCKEY_TO);
      // The puck really changed hands (by half, or by a hit), and both hit it.
      expect(a.stats.handoffs + b.stats.handoffs + a.stats.claims + b.stats.claims).toBeGreaterThan(4);
      // Both players (and the spectator) see one puck: news of a hit takes the lag to cross the network
      // (nothing can beat that), but once it has, every machine's puck is the same puck to a few cm.
      // (After a handoff the new authority starts talking once it has heard, so allow the lag twice.)
      const settle = 2 * lag + 0.03 + 0.2;
      const d: number[] = [];
      const dc: number[] = [];
      const t0 = o.time - o.trace.length / 60;
      let k = 0;
      for (let f = 0; f < o.trace.length; f++) {
        const t = t0 + (f + 1) / 60;
        while (k < o.touches.length && o.touches[k] < t - settle) k++;
        if (k < o.touches.length && o.touches[k] <= t) continue;
        const [pa, pb, pc] = o.trace[f];
        if (Math.abs(pa.z) > RINK.halfL - 0.1) continue;
        d.push(Math.hypot(pa.x - pb.x, pa.z - pb.z));
        dc.push(Math.hypot(pa.x - pc.x, pa.z - pc.z));
      }
      expect(d.length).toBeGreaterThan(150);
      d.sort((x, y) => x - y);
      const median = d[Math.floor(d.length / 2)];
      const p90 = d[Math.floor(d.length * 0.9)];
      console.log(
        `hockey ${lag * 1000} ms: settled puck gap median ${median.toFixed(3)} m, p90 ${p90.toFixed(3)} m; worst frame move ${[0, 1, 2].map((i) => worstJump(o, i, from).toFixed(3)).join('/')} m`,
      );
      expect(median).toBeLessThan(0.03);
      expect(p90).toBeLessThan(0.1);
      // The spectator: no round trip of their own to run ahead by, so a touch behind, but the same puck.
      dc.sort((x, y) => x - y);
      expect(dc[Math.floor(dc.length / 2)]).toBeLessThan(0.05);
      // Nobody's drawn puck jumps: it never moves much faster than the puck's own top speed plus the
      // correction's glide (itself capped below the top speed): no blinks across the table.
      for (let i = 0; i < 3; i++) expect(worstJump(o, i, from)).toBeLessThan(TOP * 2.2);
    });
  }

  it('alone against the house; a second player walks up and takes the house mallet mid-game, score as it was', () => {
    const o = net(2, 0.1, 0.01, 3);
    const [a, b] = o.ms;
    a.start(0);
    a.skill = 0.2;
    o.bots.set('p0', { side: 0, skill: 0.3 });
    // Play until the score moves.
    for (let f = 0; f < 60 * 120 && a.score[0] + a.score[1] < 1; f++) o.step(1);
    expect(a.score[0] + a.score[1]).toBeGreaterThanOrEqual(1);
    expect(b.sides).toEqual(['p0', 'ai']);
    o.step(30);
    const before = [...a.score];
    const ai = { ...a.mallets[1] };
    expect(b.start(1)).toBe('asked');
    let jump = 0;
    let last = { ...a.mallets[1] };
    for (let f = 0; f < 30; f++) {
      o.step(1);
      jump = Math.max(jump, Math.hypot(a.mallets[1].x - last.x, a.mallets[1].z - last.z));
      last = { ...a.mallets[1] };
    }
    expect(a.sides).toEqual(['p0', 'p1']);
    expect(b.mySide).toBe(1);
    // Seamless: same game (score kept, still playing), and the mallet carries on from where the house had it.
    expect(a.phase).toBe('play');
    expect(a.score[0] + a.score[1]).toBeGreaterThanOrEqual(before[0] + before[1]);
    expect(Math.hypot(b.mallets[1].x - ai.x, b.mallets[1].z - ai.z)).toBeLessThan(0.5);
    expect(jump).toBeLessThan(0.15);
    // Now they play it out together.
    o.bots.set('p1', { side: 1, skill: 0.2 });
    for (let f = 0; f < 60 * 240 && o.ms.some((m) => m.phase === 'play'); f++) o.step(1);
    expect(b.score).toEqual(a.score);
    expect(o.goals.get('p1')!.slice(-3)).toEqual(o.goals.get('p0')!.slice(-3));
  });

  it('the friend walks away: the house takes their mallet back; they vanish: the same', () => {
    const o = net(3, 0.08, 0, 5);
    const [a, b, c] = o.ms;
    a.start(1);
    o.step(20);
    b.start(0);
    o.step(30);
    expect(a.sides).toEqual(['p1', 'p0']);
    b.leave();
    o.step(30);
    for (const m of o.ms) expect(m.sides).toEqual(['ai', 'p0']);
    expect(a.phase).toBe('play');
    // c takes it, then closes the tab.
    c.start(0);
    o.step(30);
    expect(a.sides).toEqual(['p2', 'p0']);
    o.live.delete('p2');
    o.step(60 * 3);
    expect(a.sides).toEqual(['ai', 'p0']);
    expect(b.sides).toEqual(['ai', 'p0']);
    expect(a.auth).toBe('p0');
  });

  it('the player who started walks away: the friend carries on against the house; a friend at their end takes it instead', () => {
    const o = net(3, 0.08, 0, 9);
    const [a, b, c] = o.ms;
    a.start(0);
    o.step(20);
    b.start(1);
    o.step(30);
    a.score[0] = 3; // (just so we can see the score carry over)
    a.leave('p2'); // c is standing at a's end
    o.step(30);
    for (const m of o.ms) expect(m.sides).toEqual(['p2', 'p1']);
    expect(c.mySide).toBe(0);
    c.leave();
    o.step(30);
    for (const m of o.ms) expect(m.sides).toEqual(['ai', 'p1']);
    expect(b.iAmMaster).toBe(true);
    // Alone now: b leaving ends the game for everyone.
    b.leave();
    o.step(30);
    for (const m of o.ms) expect(m.phase).toBe('idle');
  });

  it('two people press START at once: one game, the lower id runs it, the other gets the far mallet', () => {
    const o = net(2, 0.1, 0, 11);
    const [a, b] = o.ms;
    a.start(0);
    b.start(1);
    o.step(60);
    expect(a.sides).toEqual(['p0', 'p1']);
    expect(b.sides).toEqual(['p0', 'p1']);
    expect(a.gby).toBe('p0');
    expect(b.gby).toBe('p0');
  });

  it('a spectator who walks in mid-game gets the game, the score and the puck within a second', () => {
    const o = net(3, 0.1, 0, 13);
    const [a, , c] = o.ms;
    o.live.delete('p2');
    a.start(0);
    a.skill = 0.2;
    o.bots.set('p0', { side: 0, skill: 0.3 });
    for (let f = 0; f < 60 * 120 && a.score[0] + a.score[1] < 2; f++) o.step(1);
    o.live.add('p2');
    o.step(80);
    expect(c.phase).toBe('play');
    expect(c.sides).toEqual(['p0', 'ai']);
    expect(c.score).toEqual(a.score);
    // And from then on the same puck: a spectator has no clock of the player's to run ahead by, so theirs
    // may trail a few hundredths of a second, but it's the same puck on the same path.
    const d: number[] = [];
    for (let f = 0; f < 120; f++) {
      o.step(1);
      const tr = o.trace;
      let best = Infinity;
      for (let k = 0; k < 8; k++) {
        const pa = tr[tr.length - 1 - k][0];
        best = Math.min(best, Math.hypot(c.view.x - pa.x, c.view.z - pa.z));
      }
      d.push(best);
    }
    d.sort((x, y) => x - y);
    expect(d[60]).toBeLessThan(0.08);
  });
});
