/**
 * Proximity listening's new lines (src/client/nearlines.ts NEAR_LINES) for the
 * ElevenLabs session: every line, who says it (their voice id, character and
 * gender), what it answers, with its take's id (public/voices/<voice>/<id>.mp3,
 * the id the game looks up: speech.ts lineId). Lines already recorded in that
 * voice are left out. Grouped by voice, so each voice is one short batch.
 *
 *   npx tsx scripts/near-lines.ts      # writes scripts/near-lines.json
 *
 * (scripts/voice-lines.ts lists them for tools/voices/render_eleven.py too.)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { GUESTS, SPEAKERS, elVoice } from '../src/client/cast';
import { NEAR_LINES } from '../src/client/nearlines';
import { lineId } from '../src/client/speech';

const CONTEXT: Record<string, string> = {
  greet: 'the player just said hello to them in passing: a friendly hello back',
  compliment: 'the player just complimented their outfit or look: flattered',
  laugh: 'the player just laughed or said "that\'s funny": laughing along',
  gamble: 'the player just said "let\'s play" / "I\'m feeling lucky" / "jackpot": reacting to the gambling talk',
  party: 'the player just said "let\'s dance" / "turn it up" / "Nixie": up for the party',
  flirt: 'the player just flirted with them: a playful brush-off, good-natured',
  thanks: 'the player just said thank you: "you\'re welcome"',
  conference: 'the player just mentioned the conference / keynote / the boss / expense reports (a Vegas conference crowd)',
  excuse: 'the player just said "excuse me" / "move" trying to get past: stepping aside',
  cheers: 'the player just said "cheers" / "let\'s drink": a toast back',
};

const recorded: Record<string, Record<string, number>> = existsSync('public/voices/index.json') ? JSON.parse(readFileSync('public/voices/index.json', 'utf8')).voices : {};
const voices: Record<string, { character: string; gender: string; brief: string; lines: { id: string; context: string; text: string }[] }> = {};
let n = 0;
for (const [id, set] of Object.entries(NEAR_LINES)) {
  const g = GUESTS.find((c) => c.id === id);
  const sp = SPEAKERS.find((x) => x.id === id);
  const v = elVoice(id);
  const female = g ? g.gender === 'female' : /woman/.test(sp?.voiceHint ?? '');
  const entry = (voices[v] ??= { character: g?.name ?? sp?.name ?? id, gender: female ? 'female' : 'male', brief: g?.voiceHint ?? sp?.voiceHint ?? '', lines: [] });
  for (const [kind, list] of Object.entries(set)) {
    for (const text of list ?? []) {
      const lid = lineId(v, text);
      if (recorded[v]?.[lid] !== undefined) continue;
      entry.lines.push({ id: lid, context: CONTEXT[kind] ?? kind, text });
      n++;
    }
  }
}
writeFileSync(
  'scripts/near-lines.json',
  JSON.stringify(
    {
      about:
        'New proximity-listening lines (src/client/nearlines.ts) to record with ElevenLabs (eleven_v3: [tags] are performance directions, not words), grouped by voice. Each take goes to public/voices/<voice>/<id>.mp3 and into public/voices/index.json (tools/voices/render_eleven.py does both; scripts/voice-lines.ts lists these in tools/voices/eleven-lines.json). Until a take is in, the person reacts with an existing recorded line that fits, or body language alone (a wave, a laugh, a nod), never browser TTS.',
      count: n,
      voices,
    },
    null,
    1,
  ),
);
console.log(n, 'new near lines in', Object.keys(voices).length, 'voices');
