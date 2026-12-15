import { describe, expect, it } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { MOUTH_REC_FILES, MOUTH_REC_GAIN } from '../src/client/audio';
import { MOUTH_SFX } from '../src/client/mouthsfx';

describe('recorded mouth sounds', () => {
  it('every mouth sound has recorded takes on disk and a level', () => {
    for (const k of MOUTH_SFX) {
      expect(MOUTH_REC_FILES[k].length).toBeGreaterThan(0);
      expect(MOUTH_REC_GAIN[k]).toBeGreaterThan(0);
      for (const f of MOUTH_REC_FILES[k]) {
        const path = `public/audio/mouth/${f}.mp3`;
        expect(existsSync(path), path).toBe(true);
        expect(statSync(path).size).toBeGreaterThan(1000);
      }
    }
  });
  it('mmph and cough have a man’s and a woman’s take', () => {
    for (const k of ['mmph', 'cough'] as const) {
      expect(MOUTH_REC_FILES[k].some((f) => f.includes('_f_'))).toBe(true);
      expect(MOUTH_REC_FILES[k].some((f) => f.includes('_m_'))).toBe(true);
    }
  });
});
