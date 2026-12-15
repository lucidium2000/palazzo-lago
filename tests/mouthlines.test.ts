import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MOUTH_KEYS, MOUTH_LINES, mouthChars, mouthLines, mouthOwn } from '../src/client/mouthlines';
import { elVoice, SPEAKERS, GUESTS } from '../src/client/cast';
import { VOICE_PROFILES, voiceProfile } from '../src/client/voiceprofile';
import { lineId } from '../src/client/speech';
import { Voices } from '../src/client/voices';
import { MOUTH_SFX, renderMouthSfx } from '../src/client/mouthsfx';
import { MouthPlay, type MouthPlayDeps } from '../src/client/mouthplay';
import { voices } from '../src/client/voices';
import { REACTIONS } from '../src/client/reactlines';

const EL_LINES: { voice: string; text: string }[] = JSON.parse(readFileSync(new URL('../tools/voices/eleven-lines.json', import.meta.url), 'utf8'));

describe('the new mouth lines (mouthlines.ts)', () => {
  it('are short, few, and under the budget (characters, tags included)', () => {
    const n = mouthChars();
    expect(n).toBeLessThan(6000);
    for (const list of Object.values(mouthLines())) for (const t of list) expect(t.length, t).toBeLessThanOrEqual(60);
  });

  it('every speaker is a cast voice with a profile: the regulars, your crew, the staff', () => {
    const ids = new Set([...GUESTS.map((g) => g.id), ...SPEAKERS.map((s) => s.id)]);
    for (const id of Object.keys(MOUTH_LINES)) {
      expect(ids.has(id), id).toBe(true);
      expect(voiceProfile(elVoice(id)), id).toBeTruthy();
    }
    // Every regular has every moment but the laugh-it-off; staff don't eat or drink on duty.
    for (const g of GUESTS) for (const k of MOUTH_KEYS.filter((k) => k !== 'fingerLaugh')) expect(mouthOwn(g.id, k).length, `${g.id} ${k}`).toBeGreaterThan(0);
    for (const id of ['bartender', 'waiter', 'waitress', 'dealer', 'croupier', 'stickman', 'security']) {
      expect(mouthOwn(id, 'accept'), id).toEqual([]);
      for (const k of ['finger', 'muffled', 'refuse', 'splutter', 'what'] as const) expect(mouthOwn(id, k).length, `${id} ${k}`).toBeGreaterThan(0);
    }
    // (The voice's own sex: a woman's lines in a woman's voice: the cast's profiles decide, not the words.)
    expect(VOICE_PROFILES[elVoice('waitress')].sex).toBe('female');
  });

  it('are listed for recording (tools/voices/eleven-lines.json) in their speaker\'s own voice', () => {
    const have = new Set(EL_LINES.map((l) => l.voice + '|' + l.text));
    for (const [id, list] of Object.entries(mouthLines())) for (const t of list) expect(have.has(elVoice(id) + '|' + t), `${id}: ${t}`).toBe(true);
  });

  it('the wordless parts are sounds, not lines (no "mmph" or "ptoo" spoken)', () => {
    for (const list of Object.values(mouthLines())) for (const t of list) expect(t).not.toMatch(/\bmmph\b|\bptoo\b/i);
  });
});

describe('no unrecorded playback', () => {
  const make = (lines: [string, string][]) => {
    const v = new Voices();
    const index: Record<string, Record<string, number>> = {};
    for (const [voice, text] of lines) (index[voice] ??= {})[lineId(voice, text)] = 1.5;
    (v as unknown as { index: typeof index }).index = index;
    return v;
  };
  const vinnie = { look: { kind: 'male_suit', hair: 0x2e1f15, dress: false } };

  it('an unrecorded mouth line is a caption at most: no sound, no moving mouth', () => {
    const v = make([]);
    const text = mouthOwn('vinnie', 'finger')[0];
    v.talk({ who: 'Vinnie', text, voice: elVoice('vinnie'), speaker: vinnie, recordedOnly: true });
    expect(v.log.at(-1)!.outcome).toBe('caption');
    expect(v.mouths.speaking(vinnie)).toBe(false);
  });

  it('once recorded, it plays in their own voice', () => {
    const text = mouthOwn('vinnie', 'finger')[0];
    const v = make([[elVoice('vinnie'), text]]);
    v.talk({ who: 'Vinnie', text, voice: elVoice('vinnie'), speaker: vinnie, recordedOnly: true });
    expect(v.log.at(-1)!.recorded).toBe(true);
    expect(v.log.at(-1)!.outcome).not.toBe('caption');
  });

  it('their line: the new take if recorded, else an older recorded line of the same tone, else the new one as a caption', () => {
    const deps = { dialogue: { speakerOf: () => ({ id: 'vinnie', voice: 'el_vinnie', alt: 'am_onyx' }) } } as unknown as MouthPlayDeps;
    const mp = new MouthPlay(deps);
    const idx = (voices as unknown as { index: Record<string, Record<string, number>> }).index;
    const was = JSON.stringify(idx);
    try {
      for (const k of Object.keys(idx)) delete idx[k];
      expect(mp.pickLine({} as never, 'finger')).toBe(mouthOwn('vinnie', 'finger')[0]);
      const old = REACTIONS.vinnie.pushed[0];
      idx['el_vinnie'] = { [lineId('el_vinnie', old)]: 1 };
      expect(mp.pickLine({} as never, 'finger')).toBe(old);
      const own = mouthOwn('vinnie', 'finger')[0];
      idx['el_vinnie'][lineId('el_vinnie', own)] = 1;
      expect(mp.pickLine({} as never, 'finger')).toBe(own);
    } finally {
      for (const k of Object.keys(idx)) delete idx[k];
      Object.assign(idx, JSON.parse(was));
    }
  });
});

describe('the mouth sounds (mouthsfx.ts)', () => {
  it('each renders some short, clean variants (finite, not silent, no clipping)', () => {
    for (const name of MOUTH_SFX) {
      const vs = renderMouthSfx(name, 24000);
      expect(vs.length, name).toBeGreaterThan(0);
      for (const d of vs) {
        expect(d.length / 24000, name).toBeGreaterThan(0.2);
        expect(d.length / 24000, name).toBeLessThan(2.5);
        let peak = 0,
          rms = 0;
        for (const x of d) {
          expect(Number.isFinite(x)).toBe(true);
          peak = Math.max(peak, Math.abs(x));
          rms += x * x;
        }
        expect(peak, name).toBeLessThanOrEqual(1);
        expect(Math.sqrt(rms / d.length), name).toBeGreaterThan(0.01);
      }
    }
  });
});
