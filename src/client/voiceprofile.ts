import { GUESTS, SPEAKERS, characterFor, elVoice, type AgeBand, type Character, type Sex } from './cast';
import { STAFF, type VoiceId } from './speech';

/**
 * Who a voice sounds like, and whether it fits the body it comes out of: the one place that decides.
 *
 * Every recorded voice (the ElevenLabs cast, el_*, and the Kokoro stand-ins) has a profile: its sex
 * and age band. Every person's body shows a sex (its character model: female_* or male_*) and, by
 * its hair, whether they're old (grey hair) or not. A voice fits a body when the sexes agree and the
 * voice is an old one exactly when the body is. voices.ts refuses any line whose voice doesn't fit
 * its speaker's body (the stand-in if that fits, else silence: a caption at most, never a mouth), so
 * no path can put a woman's voice in a man, or an old man's voice in a young one.
 *
 * The cast's sex and age live in cast.ts (GUESTS' gender/age, SPEAKERS' sex/age); the el_ voices'
 * profiles come from there. tests/voicefit.test.ts audits it all against tools/voices/eleven-cast.json.
 */

export interface VoiceProfile {
  sex: Sex;
  age: AgeBand;
}

/** The Kokoro voices (tools/voices/render.py): only stand-ins now, recorded before the ElevenLabs cast. */
export const KOKORO_PROFILES: Record<string, VoiceProfile> = {
  am_adam: { sex: 'male', age: 'adult' },
  am_echo: { sex: 'male', age: 'adult' },
  am_eric: { sex: 'male', age: 'adult' },
  am_fenrir: { sex: 'male', age: 'adult' },
  am_liam: { sex: 'male', age: 'young' },
  am_michael: { sex: 'male', age: 'adult' },
  am_onyx: { sex: 'male', age: 'adult' },
  am_puck: { sex: 'male', age: 'young' },
  am_santa: { sex: 'male', age: 'old' },
  bm_daniel: { sex: 'male', age: 'adult' },
  bm_fable: { sex: 'male', age: 'young' },
  bm_george: { sex: 'male', age: 'adult' },
  bm_lewis: { sex: 'male', age: 'adult' },
  af_aoede: { sex: 'female', age: 'young' },
  af_bella: { sex: 'female', age: 'young' },
  af_heart: { sex: 'female', age: 'adult' },
  af_jessica: { sex: 'female', age: 'young' },
  af_kore: { sex: 'female', age: 'adult' },
  af_nicole: { sex: 'female', age: 'adult' },
  af_nova: { sex: 'female', age: 'young' },
  af_river: { sex: 'female', age: 'young' },
  af_sarah: { sex: 'female', age: 'adult' },
  af_sky: { sex: 'female', age: 'young' },
  bf_emma: { sex: 'female', age: 'adult' },
  bf_isabella: { sex: 'female', age: 'young' },
};

/** The ending's two voices with no body of their own (finale/lines.ts PA, FOREMAN). */
const VOICE_ONLY: Record<string, VoiceProfile> = {
  el_pa: { sex: 'female', age: 'adult' },
  el_foreman: { sex: 'male', age: 'adult' },
};

/** Every recorded voice's profile, by voice id. */
export const VOICE_PROFILES: Record<VoiceId, VoiceProfile> = {
  ...KOKORO_PROFILES,
  ...Object.fromEntries(GUESTS.map((g) => [elVoice(g.id), { sex: g.gender, age: g.age }])),
  ...Object.fromEntries(SPEAKERS.map((s) => [elVoice(s.id), { sex: s.sex, age: s.age }])),
  ...VOICE_ONLY,
};

export function voiceProfile(voice: VoiceId | undefined | null): VoiceProfile | null {
  return (voice && VOICE_PROFILES[voice]) || null;
}

/** The grey hair colours (people.ts hairFor): a body with one is an old person's. */
export const HAIR_GREY: readonly number[] = [0x8a847c, 0xb4aea6, 0xd2cdc4, 0x5e5650];

/** The bits of a look that say who a body is (people.ts Look). */
export interface BodyLook {
  kind?: string;
  dress?: boolean;
  hair?: number;
}

/** The character model a look wears (as people.ts spawns it). */
export const bodyKind = (look: BodyLook): string => look.kind ?? (look.dress ? 'female_formal' : 'male_suit');

/** The body's sex: its character model's (female_* / male_*), never the `dress` flag alone. */
export const bodySex = (look: BodyLook): Sex => (bodyKind(look).startsWith('female') ? 'female' : 'male');

/** Does the body look old (grey hair)? */
export const bodyOld = (look: BodyLook): boolean => look.hair !== undefined && HAIR_GREY.includes(look.hair);

/** Does this voice fit this body? Same sex; an old voice only from an old body, and an old body only with an old voice. */
export function fitsBody(voice: VoiceId, look: BodyLook): boolean {
  const v = voiceProfile(voice);
  if (!v) return false;
  return v.sex === bodySex(look) && (v.age === 'old') === bodyOld(look);
}

/** Does a voice fit a profile (a cast member's own: exact sex and age band)? */
export const sameVoice = (a: VoiceProfile, b: VoiceProfile) => a.sex === b.sex && a.age === b.age;

/** The regular a guest is played by: by their body (sex, grey hair, what they wear), then their seed. */
export function guestCharacter(p: { seed: number; look: BodyLook }): Character {
  return characterFor(p.seed, bodySex(p.look) === 'female', { old: bodyOld(p.look), kind: bodyKind(p.look) });
}

/** The voices of the staff by job (dialogue.ts voicesOf): what their audience hears, by their body's sex. */
export type StaffAudience = 'dealer-roulette' | 'dealer-craps' | 'other';

/**
 * A staff member's recorded voice and its stand-in: by `speaker` (their own), else by role, with the
 * one chosen for their body's sex (a waiter or a waitress; a man dealing cards speaks as the house's
 * male croupier, never with Grace's voice). Null: not staff (a guest: guestCharacter).
 */
export function staffVoices(p: { role: string; speaker?: string | null; look: BodyLook }, audience: StaffAudience): [VoiceId, VoiceId] | null {
  const female = bodySex(p.look) === 'female';
  if (p.speaker) return [elVoice(p.speaker), (STAFF as Record<string, VoiceId>)[p.speaker] ?? elVoice(p.speaker)];
  if (p.role === 'bartender') return [elVoice('bartender'), STAFF.bartender];
  if (p.role === 'waiter') return female ? [elVoice('waitress'), STAFF.waitress] : [elVoice('waiter'), STAFF.waiter];
  if (p.role === 'croupier') {
    if (audience === 'dealer-roulette') return [elVoice('croupier'), STAFF.croupier];
    if (audience === 'dealer-craps') return [elVoice('stickman'), STAFF.stickman];
    return female ? [elVoice('dealer'), STAFF.dealer] : [elVoice('croupier'), STAFF.croupier];
  }
  return null;
}
