import { describe, expect, it } from 'vitest';
import { GUITAR } from '../src/client/party/bandhit';
import { fretDist } from '../src/client/party/bandmotion';
import { STRINGS, barre, barreRoot, diatonic, fingerQuality, fretUnder, fretX, newPicked, newPicker, palmMuted, pickStep, pickVelocity, qualityName, stringY, toDamp } from '../src/client/party/guitarplay';

const Z = STRINGS.z;

describe('picking and strumming: the strings the pick crosses, at their depth', () => {
  it('a downstroke through all six plucks them low E first, as hard as it moved', () => {
    const pk = newPicker(),
      out = newPicked();
    const dt = 1 / 72;
    pickStep(pk, true, -0.04, 0.05, Z, dt, 0, out);
    pickStep(pk, true, -0.04, -0.05, Z - 0.004, dt, dt, out);
    expect(out.n).toBe(6);
    expect(Array.from(out.order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out.down).toBe(true);
    const hard = out.vel[0];
    // An upstroke, slower: high E first, softer.
    const pk2 = newPicker();
    pickStep(pk2, true, -0.04, -0.05, Z, dt, 1, out);
    pickStep(pk2, true, -0.04, 0.05, Z, dt * 4, 1 + dt * 4, out);
    expect(out.down).toBe(false);
    expect(out.order[0]).toBe(5);
    expect(out.n).toBe(6);
    expect(out.vel[0]).toBeLessThan(hard);
  });

  it('a small move over one string picks just that one', () => {
    const pk = newPicker(),
      out = newPicked();
    const y = stringY(3);
    pickStep(pk, true, -0.05, y + 0.004, Z, 1 / 72, 0, out);
    pickStep(pk, true, -0.05, y - 0.004, Z, 1 / 72, 1 / 72, out);
    expect(out.n).toBe(1);
    expect(out.order[0]).toBe(3);
    expect(out.vel[0]).toBeGreaterThan(0);
  });

  it('over the strings (not through them), off the end of the neck or past the bridge: nothing', () => {
    const out = newPicked();
    for (const [x, z] of [
      [-0.04, Z + 0.03],
      [-0.04, Z - 0.03],
      [-0.25, Z],
      [GUITAR.neck.x1 + 0.05, Z],
    ]) {
      const pk = newPicker();
      pickStep(pk, true, x, 0.05, z, 1 / 72, 0, out);
      pickStep(pk, true, x, -0.05, z, 1 / 72, 1 / 72, out);
      expect(out.n).toBe(0);
    }
    expect(pickVelocity(0.01)).toBe(0);
  });

  it('a pick resting on a string doesn’t re-pluck it with every tremor', () => {
    const pk = newPicker(),
      out = newPicked();
    const y = stringY(2);
    let n = 0;
    for (let i = 0; i < 6; i++) {
      pickStep(pk, true, -0.05, y + (i % 2 ? -0.002 : 0.002), Z, 1 / 120, i / 120, out);
      n += out.n;
    }
    expect(n).toBeLessThanOrEqual(2);
  });

  it('the heel of the strumming hand on the strings at the bridge mutes them', () => {
    expect(palmMuted(-0.17, 0.0, Z + 0.02)).toBe(true);
    expect(palmMuted(-0.04, 0.0, Z + 0.02)).toBe(false);
    expect(palmMuted(-0.17, 0.0, Z + 0.12)).toBe(false);
  });
});

describe('the fretting hand', () => {
  it('the fret under the index finger, by the real fret spacing', () => {
    expect(fretUnder(GUITAR.neck.x1 + 0.02)).toBe(0);
    for (let f = 1; f <= 12; f++) {
      expect(fretUnder(fretX(f))).toBe(f);
      // Between fret f-1 and fret f: holding f.
      const mid = GUITAR.neck.x1 - (fretDist(f - 1) + fretDist(f)) / 2;
      expect(fretUnder(mid)).toBe(f);
    }
  });

  it('barre chords in the E shape: the root on the low E at the fret', () => {
    const v = new Int16Array(6);
    // A major at the 5th: 5 7 7 6 5 5.
    expect(Array.from(barre(5, 'maj', v)).map((m, k) => m - GUITAR.open[k])).toEqual([5, 7, 7, 6, 5, 5]);
    expect(barreRoot(5)).toBe(9);
    // G minor at the 3rd: 3 5 5 3 3 3; a G7: 3 5 3 4 3 3; a power chord: three strings.
    expect(Array.from(barre(3, 'min', v)).map((m, k) => m - GUITAR.open[k])).toEqual([3, 5, 5, 3, 3, 3]);
    expect(Array.from(barre(3, '7', v)).map((m, k) => m - GUITAR.open[k])).toEqual([3, 5, 3, 4, 3, 3]);
    expect(Array.from(barre(3, 'power', v))).toEqual([43, 50, 55, -1, -1, -1]);
    // Open: an E major.
    expect(Array.from(barre(0, 'maj', v))).toEqual([40, 47, 52, 56, 59, 64]);
    expect(qualityName(barreRoot(5), 'min')).toBe('Am');
    expect(qualityName(barreRoot(3), 'power')).toBe('G5');
  });

  it('the fingers pressed say the chord (hand tracking): 1 power, 2 minor, 3 major, 4 seventh, flat mutes', () => {
    // Thumb, index, middle, ring, little.
    expect(fingerQuality([0.3, 0.8, 0.1, 0.1, 0.1])).toBe('power');
    expect(fingerQuality([0.3, 0.8, 0.8, 0.1, 0.1])).toBe('min');
    expect(fingerQuality([0.3, 0.8, 0.8, 0.8, 0.1])).toBe('maj');
    expect(fingerQuality([0.3, 0.8, 0.8, 0.8, 0.8])).toBe('7');
    expect(fingerQuality([0.3, 0.1, 0.1, 0.05, 0.1])).toBe('flat');
    // Half curled: can't tell (the song's key decides).
    expect(fingerQuality([0.3, 0.4, 0.4, 0.4, 0.4])).toBe(null);
  });

  it('without finger shapes, the song’s key says major or minor', () => {
    const C = { tonic: 0, minor: false },
      Am = { tonic: 9, minor: true };
    expect(diatonic(0, C)).toBe('maj');
    expect(diatonic(9, C)).toBe('min');
    expect(diatonic(2, C)).toBe('min');
    expect(diatonic(7, C)).toBe('maj');
    expect(diatonic(9, Am)).toBe('min');
    expect(diatonic(0, Am)).toBe('maj');
    expect(diatonic(4, Am)).toBe('min');
  });

  it('changing the chord or lifting the hand stops the fretted strings; open ones ring on', () => {
    const was = barre(5, 'maj', new Int16Array(6));
    const ringing = Int16Array.from(was);
    // To a G at the 3rd: every fretted string changes.
    expect(toDamp(was, barre(3, 'maj', new Int16Array(6)), ringing)).toBe(0b111111);
    // Lifted off: the open strings would ring, but the fretted notes stop.
    expect(toDamp(was, GUITAR.open, ringing)).toBe(0b111111);
    // Open strings ringing open: nothing to stop when you then fret.
    expect(toDamp(GUITAR.open, was, GUITAR.open)).toBe(0);
    // Nothing ringing: nothing to stop.
    expect(toDamp(was, GUITAR.open, [-1, -1, -1, -1, -1, -1])).toBe(0);
  });
});

describe('the recorded guitar and the wire', () => {
  it('its manifest is good: every third semitone from the low E, two layers and a staccato each, in the sprite', async () => {
    const { readFileSync, statSync } = await import('node:fs');
    const { guitarManifestOk, planNote } = await import('../src/client/party/guitarsampler');
    const m = JSON.parse(readFileSync('public/audio/guitar/guitar.json', 'utf8'));
    expect(guitarManifestOk(m)).toBe(true);
    expect(m.notes[0].midi).toBe(40);
    expect(m.notes[m.notes.length - 1].midi).toBeGreaterThanOrEqual(79);
    // Modest: under a megabyte.
    expect(statSync('public/audio/guitar/guitar.ogg').size).toBeLessThan(1_000_000);
    // Every note a guitar here plays has a take within a semitone and a half; hard notes the hard take, brighter.
    for (let midi = 40; midi <= 80; midi++) {
      const p = planNote(m, midi, 0.5, false)!;
      expect(p).not.toBe(null);
      expect(Math.abs(Math.log2(p.rate) * 12)).toBeLessThanOrEqual(1.5);
    }
    const soft = { ...planNote(m, 52, 0.3, false)! },
      hard = { ...planNote(m, 52, 0.95, false)! };
    expect(hard.take).not.toBe(soft.take);
    expect(hard.cutoff).toBeGreaterThan(soft.cutoff);
    expect(hard.gain * hard.take.peak).toBeGreaterThan(soft.gain * soft.take.peak);
    // A palm mute: the staccato.
    expect(planNote(m, 52, 0.7, true)!.take.len).toBeLessThan(0.6);
  });

  it('strings go over the wire one at a time (v3), and stop; a v2 client would drop them', async () => {
    const { INST, decodeBand, encodeBand, readString, stringCode } = await import('../src/client/net/bandwire');
    const evs = [
      { t: 0, inst: INST.strings, a: stringCode(0, 45), v: 90 },
      { t: 12, inst: INST.strings, a: stringCode(3, 57, true), v: 60 },
      { t: 30, inst: INST.strings, a: stringCode(3, -1), v: 0 },
    ];
    const back = decodeBand(encodeBand(evs as never));
    expect(back.length).toBe(3);
    expect(readString(back[0].a)).toEqual({ string: 0, midi: 45, muted: false });
    expect(readString(back[1].a)).toEqual({ string: 3, midi: 57, muted: true });
    expect(readString(back[2].a).string).toBe(3);
    expect(back[2].v).toBe(0);
    // Out of range: a seventh string, a note no guitar has, a stop with a note in it.
    expect(decodeBand({ b: [0, INST.strings, stringCode(6, 45), 90] }).length).toBe(0);
    expect(decodeBand({ b: [0, INST.strings, stringCode(2, 120), 90] }).length).toBe(0);
    expect(decodeBand({ b: [0, INST.strings, stringCode(2, 50), 0] }).length).toBe(0);
  });
});
