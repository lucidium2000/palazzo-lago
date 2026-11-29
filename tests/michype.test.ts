import { describe, expect, it } from 'vitest';
import { HYPE_VOCAB, MIC_REACT, MicTalk, hypeCue, type MicReaction } from '../src/client/party/michype';

const DT = 1 / 60;

/** Runs `secs` of the mic at `level` (talking while it's over the voice-activity threshold), collecting reactions. */
function run(m: MicTalk, secs: number, level: number, out: MicReaction[] = []) {
  for (let t = 0; t < secs; t += DT) {
    const r = m.update(DT, level >= 0.03, level);
    if (r) out.push(r);
  }
  return out;
}

describe('the crowd answering the stage mic', () => {
  it('a phrase gets a cheer when it ends, bigger for a longer, louder one', () => {
    const a = new MicTalk();
    run(a, 2, 0.002);
    const short = run(a, 0.8, 0.06);
    expect(short).toEqual([]);
    const r1 = run(a, 0.3, 0.002);
    expect(r1.map((r) => r.cue)).toEqual(['cheer']);
    const b = new MicTalk();
    run(b, 2, 0.002);
    run(b, 3, 0.15);
    const r2 = run(b, 0.3, 0.002);
    expect(r2[0].cue).toBe('cheer');
    expect(r2[0].amount).toBeGreaterThan(r1[0].amount + 0.2);
  });

  it("a cough or a 'hm' doesn't count", () => {
    const m = new MicTalk();
    run(m, 2, 0.002);
    const out = run(m, 0.2, 0.08);
    run(m, 3, 0.002, out);
    expect(out).toEqual([]);
  });

  it('a shout gets a roar while you are still shouting (and no cheer after it)', () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    const out = run(m, 0.2, 0.08);
    run(m, 0.6, 0.35, out);
    expect(out.map((r) => r.cue)).toEqual(['roar']);
    expect(out[0].amount).toBeGreaterThan(0.7);
    run(m, 0.5, 0.002, out);
    expect(out.map((r) => r.cue)).toEqual(['roar']);
  });

  it('a pause after a bit of a speech gets an applause swell', () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    const out: MicReaction[] = [];
    // Three phrases with short breaths between them: one cheer (then the gap holds the rest back)...
    for (let i = 0; i < 3; i++) {
      run(m, 1.4, 0.07, out);
      run(m, 0.5, 0.002, out);
    }
    // ...and the pause after: applause.
    run(m, 2, 0.002, out);
    const cues = out.map((r) => r.cue);
    expect(cues[0]).toBe('cheer');
    expect(cues).toContain('applause');
    expect(cues.filter((c) => c === 'applause').length).toBe(1);
  });

  it('rate-limited: a gap between answers, and a budget per half minute', () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    const out: MicReaction[] = [];
    // Two minutes of quick phrases, one every second.
    for (let i = 0; i < 120; i++) {
      run(m, 0.6, 0.08, out);
      run(m, 0.4, 0.002, out);
    }
    // Never two within the gap...
    const at: number[] = [];
    const m2 = new MicTalk();
    let t = 0;
    run(m2, 1, 0.002);
    for (let i = 0; i < 120; i++) {
      for (const [secs, lv] of [
        [0.6, 0.08],
        [0.4, 0.002],
      ] as const) {
        for (let s = 0; s < secs; s += DT) {
          t += DT;
          if (m2.update(DT, lv >= 0.03, lv)) at.push(t);
        }
      }
    }
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(MIC_REACT.gap - 1e-6);
    // ...nor more than the budget in any half minute.
    for (const a of at) expect(at.filter((b) => b >= a && b < a + MIC_REACT.window).length).toBeLessThanOrEqual(MIC_REACT.budget);
    expect(out.length).toBeLessThanOrEqual(Math.ceil(120 / MIC_REACT.window) * MIC_REACT.budget);
    expect(out.length).toBeGreaterThan(10);
  });

  it("deaf to a mic that never stops (the music leaking in) and to a level that doesn't rise over the room", () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    const out = run(m, MIC_REACT.stuck + 5, 0.06);
    run(m, 2, 0.002, out);
    expect(out).toEqual([]);
    // A noisy room (its floor high): a phrase barely over it doesn't count.
    const n = new MicTalk();
    const o2 = run(n, 10, 0.028);
    run(n, 1, 0.04, o2);
    run(n, 1, 0.028, o2);
    expect(o2).toEqual([]);
  });

  it('hype lines are answered at once, but not twice in a breath', () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    expect(m.keyword('yeah')).toEqual({ cue: 'yeah', amount: 1 });
    expect(m.keyword('hey')).toBeNull();
    run(m, MIC_REACT.keyGap + 0.1, 0.002);
    expect(m.keyword('hey')?.cue).toBe('hey');
  });

  it("a hype line is answered even after the crowd's used its budget, within its own", () => {
    const m = new MicTalk();
    run(m, 1, 0.002);
    const out: MicReaction[] = [];
    for (let i = 0; i < 40; i++) {
      run(m, 0.6, 0.08, out);
      run(m, 2.2, 0.002, out);
    }
    let n = 0;
    for (let i = 0; i < 20; i++) {
      if (m.keyword('hands')) n++;
      run(m, MIC_REACT.keyGap + 0.05, 0.002);
    }
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(MIC_REACT.keyBudget + 1);
  });
});

describe('hype lines', () => {
  it('knows the MC classics', () => {
    expect(hypeCue('Make some noise!')).toBe('hands');
    expect(hypeCue('put your hands up')).toBe('hands');
    expect(hypeCue('Put your hands in the air!')).toBe('hands');
    expect(hypeCue('let me hear you')).toBe('hands');
    expect(hypeCue("I can't hear you")).toBe('hands');
    expect(hypeCue('Are you ready?')).toBe('hands');
    expect(hypeCue('pool party are you ready')).toBe('hands');
    expect(hypeCue('Say yeah!')).toBe('yeah');
    expect(hypeCue('everybody say yeah')).toBe('yeah');
    expect(hypeCue('say hey')).toBe('hey');
    expect(hypeCue('Thank you!')).toBe('thanks');
    expect(hypeCue('thanks everybody')).toBe('thanks');
  });

  it('a call-back beats the rest; any of the recognizer alternatives will do', () => {
    expect(hypeCue('are you ready? say yeah!')).toBe('yeah');
    expect(hypeCue('stay here | say hey | say hay')).toBe('hey');
  });

  it("ordinary talk isn't a hype line", () => {
    for (const t of ['hello', 'yeah', 'hey there', 'I said it was ready', 'what a noisy place', 'hand me that', '', 'say what']) expect(hypeCue(t)).toBeNull();
  });

  it("the recognizer's vocabulary covers every hype line's words", () => {
    for (const t of ['make some noise', 'put your hands up', 'put your hands in the air', 'let me hear you', 'are you ready', 'say yeah', 'say hey', 'thank you']) {
      for (const w of t.split(' ')) expect(HYPE_VOCAB).toContain(w);
    }
  });
});
