import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GUESTS, SPEAKERS, characterFor, elVoice } from '../src/client/cast';
import { CREW_VOICES, GUEST_FEMALE, GUEST_MALE, STAFF, guestVoice, sceneVoice } from '../src/client/speech';
import { PLAYER_STANDIN, PLAYER_VOICES, REACTIONS, SLAPPED } from '../src/client/reactlines';
import { nearLines } from '../src/client/nearlines';
import { talkLines } from '../src/client/talklines';
import { moodLines } from '../src/client/moodlines';
import { giveLines } from '../src/client/givelines';
import { mouthLines } from '../src/client/mouthlines';
import { CREW_DRUNK, GUEST_DRUNK } from '../src/client/drunklines';
import { CREW_FIGHT, CROWD_FIGHT, FIGHTER_LINES, PLAYER_FIGHT } from '../src/client/fight/fightlines';
import { promenadeLines } from '../src/client/promenadelines';
import { deskLines, STATION_SPEAKER } from '../src/client/frontdesklines';
import { finaleLines } from '../src/client/finale/lines';
import { CALLBACK, CONCERT, COUNTDOWN } from '../src/client/party/concertlines';
import { LAUGH_LINES } from '../src/client/laughs';
import { poolLook, randomLook, staffLook } from '../src/client/people';
import { Voices } from '../src/client/voices';
import { lineId } from '../src/client/speech';
import { EGGS, MORE_CREW, MORE_GUEST, MORE_NEAR, MORE_TALK, moreLines } from '../src/client/morelines';
import { HAIR_GREY, VOICE_PROFILES, bodyOld, bodySex, fitsBody, guestCharacter, staffVoices, voiceProfile, type BodyLook } from '../src/client/voiceprofile';

/**
 * The voice-fit audit: every voice a person can be heard in matches their body (sex always; an old
 * voice only from a grey-haired body and never from any other), whichever path picks the line.
 */

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const CAST: Record<string, { brief: string; name: string }> = json('tools/voices/eleven-cast.json');
const INDEX: Record<string, Record<string, number>> = json('public/voices/index.json').voices;
const EL_LINES: { voice: string; text: string }[] = json('tools/voices/eleven-lines.json');

/** What a casting brief says: its sex, and its age band. */
function briefProfile(brief: string) {
  const sex = /\bwoman\b/.test(brief) ? 'female' : /\bman\b/.test(brief) ? 'male' : null;
  const age = /\b(older|elderly|sixties|seventies)\b/.test(brief) ? 'old' : /\b(young|twenties)\b/.test(brief) ? 'young' : 'adult';
  return { sex, age };
}

const MALE_KINDS = ['male_suit', 'male_casual_2', 'male_beach'];
const FEMALE_KINDS = ['female_formal', 'female_suit', 'female_casual'];
const hairs = { grey: HAIR_GREY[0], young: 0x2e1f15 };

describe('voice profiles', () => {
  it('every recorded voice, cast voice and line voice has a profile', () => {
    const all = new Set([...Object.keys(INDEX), ...Object.keys(CAST), ...EL_LINES.map((l) => l.voice)]);
    const missing = [...all].filter((v) => !voiceProfile(v));
    expect(missing).toEqual([]);
  });

  it("each ElevenLabs voice's casting brief agrees with its profile (sex and age band)", () => {
    const bad: string[] = [];
    for (const [v, c] of Object.entries(CAST)) {
      const b = briefProfile(c.brief);
      const p = VOICE_PROFILES[v];
      if (b.sex !== p.sex || b.age !== p.age) bad.push(`${v}: brief "${c.brief}" says ${b.sex}/${b.age}, profile ${p.sex}/${p.age}`);
    }
    expect(bad).toEqual([]);
  });

  it("the regulars' briefs, voices and stand-ins agree with who they are", () => {
    for (const g of GUESTS) {
      const own = VOICE_PROFILES[elVoice(g.id)];
      expect(own, g.id).toEqual({ sex: g.gender, age: g.age });
      expect(briefProfile(g.voiceHint), g.id).toEqual({ sex: g.gender, age: g.age });
      // The stand-in: the same sex and age band exactly.
      expect(VOICE_PROFILES[g.fallback], `${g.id} stand-in ${g.fallback}`).toEqual({ sex: g.gender, age: g.age });
    }
  });

  it("staff, crew and the player: their briefs, and their Kokoro stand-ins' sex and age", () => {
    for (const s of SPEAKERS) expect(briefProfile(s.voiceHint), s.id).toEqual({ sex: s.sex, age: s.age });
    for (const [id, v] of Object.entries(STAFF)) {
      const own = VOICE_PROFILES[elVoice(id)];
      const st = VOICE_PROFILES[v];
      expect(st.sex, `${id} stand-in ${v}`).toBe(own.sex);
      expect(st.age === 'old', `${id} stand-in ${v}`).toBe(own.age === 'old');
    }
    ['crew_rocco', 'crew_dev', 'crew_mikey'].forEach((id, i) => {
      expect(VOICE_PROFILES[CREW_VOICES[i]].sex).toBe(VOICE_PROFILES[elVoice(id)].sex);
      expect(VOICE_PROFILES[CREW_VOICES[i]].age).not.toBe('old');
    });
    expect(VOICE_PROFILES[elVoice(PLAYER_VOICES.male)].sex).toBe('male');
    expect(VOICE_PROFILES[elVoice(PLAYER_VOICES.female)].sex).toBe('female');
    expect(VOICE_PROFILES[PLAYER_STANDIN.male].sex).toBe('male');
    expect(VOICE_PROFILES[PLAYER_STANDIN.female].sex).toBe('female');
  });

  it('the guest voice pools and ambient scene parts are of the sex asked for, never old', () => {
    for (const v of GUEST_MALE) expect(VOICE_PROFILES[v]).toMatchObject({ sex: 'male' });
    for (const v of GUEST_FEMALE) expect(VOICE_PROFILES[v]).toMatchObject({ sex: 'female' });
    for (let ex = 0; ex < 200; ex++)
      for (let part = 0; part < 4; part++)
        for (const f of [false, true]) expect(VOICE_PROFILES[sceneVoice(ex, part, f)].sex).toBe(f ? 'female' : 'male');
    for (let s = 0; s < 100; s += 0.37) for (const f of [false, true]) expect(VOICE_PROFILES[guestVoice(s, f)].sex).toBe(f ? 'female' : 'male');
  });

  it('every line pool keyed by speaker names a voice with a profile', () => {
    const pools: Record<string, Record<string, unknown>> = {
      REACTIONS, SLAPPED, near: nearLines(), talk: talkLines(), mood: moodLines(), give: giveLines(), mouth: mouthLines(), CREW_DRUNK, GUEST_DRUNK,
      FIGHTER_LINES, CREW_FIGHT, CROWD_FIGHT, PLAYER_FIGHT, promenade: promenadeLines(), desk: deskLines(), CONCERT,
    };
    const bad: string[] = [];
    for (const [name, pool] of Object.entries(pools)) for (const id of Object.keys(pool)) if (!voiceProfile(elVoice(id))) bad.push(`${name}.${id}`);
    for (const [id] of finaleLines()) if (!voiceProfile(elVoice(id))) bad.push(`finale.${id}`);
    for (const id of [...COUNTDOWN.voices, ...CALLBACK.voices]) if (!voiceProfile(elVoice(id))) bad.push(`party.${id}`);
    for (const v of Object.keys(LAUGH_LINES)) if (!voiceProfile(v)) bad.push(`laugh.${v}`);
    expect(bad).toEqual([]);
  });
});

describe('guests: the character (and so every line and voice) fits the body', () => {
  it('every sex x hair x outfit has a regular of a fitting age, and suits it', () => {
    for (const kind of [...MALE_KINDS, ...FEMALE_KINDS])
      for (const hair of [hairs.grey, hairs.young])
        for (let s = 0; s < 100; s += 0.71) {
          const look = { kind, hair, dress: kind.startsWith('female') };
          const ch = guestCharacter({ seed: s, look });
          expect(ch.gender).toBe(bodySex(look));
          expect(ch.age === 'old').toBe(bodyOld(look));
          if (ch.wears) expect(ch.wears).toContain(kind);
          // Their own voice fits the body; their stand-in too.
          expect(fitsBody(elVoice(ch.id), look), `${ch.id} on ${kind}`).toBe(true);
          expect(fitsBody(ch.fallback, look), `${ch.id} stand-in on ${kind}`).toBe(true);
        }
  });

  it('the crowd as generated (casino and pool looks): every guest is a fitting regular', () => {
    for (let i = 0; i < 1500; i++) {
      const look = i % 3 ? randomLook() : poolLook();
      const ch = guestCharacter({ seed: (i * 0.618) % 100, look });
      expect(fitsBody(elVoice(ch.id), look), `${ch.id} on ${look.kind}/${look.hair.toString(16)}`).toBe(true);
    }
  });

  it('the old sex-only pick (no body) is no longer what plays a guest', () => {
    // A young-looking man played by Sal or Dale was the "old man's voice on a young guy" bug.
    const look = { kind: 'male_beach', hair: hairs.young, dress: false };
    for (let s = 0; s < 100; s += 0.13) expect(guestCharacter({ seed: s, look }).age).not.toBe('old');
    // (Without a body, by sex alone: only for callers that have none.)
    expect(characterFor(0, false).gender).toBe('male');
  });
});

describe('staff: their voice fits their body', () => {
  const audiences = ['dealer-roulette', 'dealer-craps', 'other'] as const;
  it('dealers, croupiers, bartenders, waiters', () => {
    for (let i = 0; i < 60; i++) {
      for (const a of audiences) {
        for (const look of [staffLook('dealer'), staffLook('dealerF')]) {
          const [v] = staffVoices({ role: 'croupier', look }, a)!;
          // (Roulette's croupier and the craps stickman are men's voices: only men work those tables.)
          if (a !== 'other' && bodySex(look) === 'female') continue;
          expect(fitsBody(v, look), `${a} ${look.kind}: ${v}`).toBe(true);
        }
      }
      const bar = staffLook('bar');
      expect(fitsBody(staffVoices({ role: 'bartender', look: bar }, 'other')![0], bar)).toBe(true);
      const w = staffLook('waiter');
      expect(fitsBody(staffVoices({ role: 'waiter', look: w }, 'other')![0], w)).toBe(true);
      const man: BodyLook = { ...staffLook('waiter'), kind: 'male_suit', dress: false };
      expect(staffVoices({ role: 'waiter', look: man }, 'other')![0]).toBe(elVoice('waiter'));
      for (const k of ['dealer', 'dealerF', 'bar', 'waiter', 'pianist'] as const) expect(bodyOld(staffLook(k))).toBe(false);
    }
  });

  it('the Promenade cooks and clerk, the front desk: each speaker in a body of their sex', () => {
    // promenade.ts: Tony (pizza) and Duke (burgers) are men in male_suit; Mei, Lucia and Simone women in staffLook('bar').
    const body = (sex: 'male' | 'female'): BodyLook => (sex === 'male' ? { kind: 'male_suit', dress: false, hair: hairs.young } : { ...staffLook('bar') });
    for (const id of ['cook_pizza', 'cook_burger', 'cook_noodles', 'cook_gelato', 'clerk']) {
      const sex = ['cook_pizza', 'cook_burger'].includes(id) ? 'male' : 'female';
      const look = body(sex);
      const [v, alt] = staffVoices({ role: 'bartender', speaker: id, look }, 'other')!;
      expect(fitsBody(v, look), id).toBe(true);
      expect(fitsBody(alt, look), `${id} stand-in ${alt}`).toBe(true);
    }
    // lobbydesk.ts clerkLook: Elena in female_suit, Marco in male_suit.
    for (const id of new Set(STATION_SPEAKER)) {
      const look: BodyLook = { kind: id === 'desk_elena' ? 'female_suit' : 'male_suit', hair: hairs.young };
      expect(fitsBody(elVoice(id), look), id).toBe(true);
    }
  });
});

describe('the gate (voices.ts): a voice that does not fit its speaker never plays', () => {
  const make = (lines: [string, string][]) => {
    const v = new Voices();
    const index: Record<string, Record<string, number>> = {};
    for (const [voice, text] of lines) (index[voice] ??= {})[lineId(voice, text)] = 1.5;
    (v as unknown as { index: typeof index }).index = index;
    return v;
  };
  const youngMan = { look: { kind: 'male_casual_2', hair: hairs.young, dress: false } };
  const oldMan = { look: { kind: 'male_suit', hair: hairs.grey, dress: false } };
  const woman = { look: { kind: 'female_formal', hair: hairs.young, dress: true } };

  it("refuses a woman's voice from a man, and an old man's from a young one (no sound, no mouth)", () => {
    const v = make([['el_destiny', 'Hi!'], ['el_sal', 'Hi!'], ['el_marcus', 'Hi!']]);
    v.talk({ who: 'x', text: 'Hi!', voice: 'el_destiny', speaker: youngMan, captionFallback: false });
    expect(v.log.at(-1)!.outcome).toBe('caption');
    v.talk({ who: 'x', text: 'Hi!', voice: 'el_sal', speaker: youngMan, captionFallback: false });
    expect(v.log.at(-1)!.outcome).toBe('caption');
    expect(v.voiced(youngMan)).toBe(false);
    v.talk({ who: 'x', text: 'Hi!', voice: 'el_marcus', speaker: oldMan, captionFallback: false });
    expect(v.log.at(-1)!.outcome).toBe('caption');
    expect(v.misfits).toBe(3);
    // The fitting ones play.
    v.talk({ who: 'x', text: 'Hi!', voice: 'el_marcus', speaker: youngMan });
    expect(v.log.at(-1)!.outcome).toBe('muted');
    v.talk({ who: 'x', text: 'Hi!', voice: 'el_destiny', speaker: woman });
    expect(v.log.at(-1)!.outcome).toBe('muted');
  });

  it('a stand-in that does not fit is dropped; one that fits stands in', () => {
    const v = make([['am_liam', 'Yo.'], ['af_nova', 'Yo.']]);
    // Marcus has no take of this; his stand-in (a young man) does.
    v.talk({ who: 'x', text: 'Yo.', voice: 'el_marcus', alt: 'am_liam', speaker: youngMan });
    expect(v.log.at(-1)).toMatchObject({ voice: 'am_liam', outcome: 'muted' });
    // A woman's take as his stand-in: never.
    v.talk({ who: 'x', text: 'Yo.', voice: 'el_marcus', alt: 'af_nova', speaker: youngMan, captionFallback: false });
    expect(v.log.at(-1)!.outcome).toBe('caption');
    // Sal (old) with a young man's stand-in: silence rather than the wrong age.
    v.talk({ who: 'x', text: 'Yo.', voice: 'el_sal', alt: 'am_liam', speaker: oldMan, captionFallback: false });
    expect(v.log.at(-1)!.outcome).toBe('caption');
  });

  it('every line in tools/voices/eleven-lines.json is refused from every body its voice does not fit', () => {
    const bodies = [...MALE_KINDS, ...FEMALE_KINDS].flatMap((kind) => [hairs.grey, hairs.young].map((hair) => ({ look: { kind, hair } })));
    const v = new Voices();
    for (const voice of new Set(EL_LINES.map((l) => l.voice)))
      for (const b of bodies) expect(v.fits(b, voice), `${voice} from ${b.look.kind}`).toBe(fitsBody(voice, b.look));
  });
});

describe('the second helping of lines (morelines.ts)', () => {
  const pools = (): [string, string][] => {
    const out: [string, string][] = [];
    for (const [id, g] of Object.entries(MORE_GUEST)) for (const l of Object.values(g)) for (const t of l) out.push([id, t]);
    for (const set of [MORE_TALK, MORE_NEAR]) for (const [id, s] of Object.entries(set)) for (const l of Object.values(s) as (string[] | undefined)[]) for (const t of l ?? []) out.push([id, t]);
    for (const l of Object.values(MORE_CREW)) for (const t of l ?? []) for (const id of ['crew_rocco', 'crew_dev', 'crew_mikey']) out.push([id, t]);
    return out;
  };

  it('each line goes to one speaker with a profiled voice, and is listed for recording in that voice', () => {
    const have = new Set(EL_LINES.map((l) => `${l.voice}/${(l as { id?: string }).id}`));
    const all = pools();
    expect(all.length).toBeGreaterThan(450);
    for (const [id, t] of all) {
      expect(voiceProfile(elVoice(id)), id).not.toBeNull();
      expect(have.has(`${elVoice(id)}/${lineId(elVoice(id), t)}`), `${id}: ${t}`).toBe(true);
      expect(t.length, t).toBeLessThan(130);
    }
  });

  it('fits the ElevenLabs budget (about 40,000 characters), and about a tenth are Easter eggs', () => {
    const all = pools();
    const chars = all.reduce((n, [, t]) => n + t.length, 0);
    expect(chars).toBeLessThan(40000);
    const unique = moreLines();
    const share = EGGS.size / unique.size;
    expect(share).toBeGreaterThan(0.07);
    expect(share).toBeLessThan(0.15);
  });

  it("nobody talks about a spouse of their own sex's opposite by mistake (a man's wife, a woman's husband)", () => {
    const sexOf = (id: string) => VOICE_PROFILES[elVoice(id)].sex;
    for (const [id, t] of pools()) {
      if (sexOf(id) === 'female') expect(/\bmy wife\b/i.test(t), `${id}: ${t}`).toBe(false);
      if (sexOf(id) === 'male') expect(/\bmy husband\b/i.test(t), `${id}: ${t}`).toBe(false);
    }
  });

  it('a new line still waiting for its take is never picked over a recorded one', () => {
    const v = new Voices();
    (v as unknown as { index: Record<string, Record<string, number>> }).index = { el_vinnie: { [lineId('el_vinnie', 'Old')]: 1 } };
    expect(v.recordedOf(['Old', 'New one'], 'el_vinnie')).toEqual(['Old']);
    expect(v.recordedOf(['New one'], 'el_vinnie')).toEqual(['New one']);
  });
});
