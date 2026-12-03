/**
 * Test clips for the recognizers (tools/hearing/*): the game's own recorded
 * lines, decoded to 16 kHz mono WAV with ffmpeg. All of the player's recorded
 * replies (el_you_m / el_you_f: what a player says, in a man's and a woman's
 * voice) and a fixed sample of the regulars' and staff's short lines (other
 * voices, accents, energy), with their words (stage directions dropped).
 *
 *   npx tsx tools/hearing/make-clips.ts [outDir=/tmp/hear-clips] [npcSample=150]
 *
 * Writes <outDir>/clips.json ([{ id, voice, text, wav, seconds }]) and the WAVs.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] ?? '/tmp/hear-clips';
const npcN = Number(process.argv[3] ?? 150);
mkdirSync(out, { recursive: true });

type Line = { id: string; voice: string; text: string };
const lines = JSON.parse(readFileSync('tools/voices/eleven-lines.json', 'utf8')) as Line[];
const words = (t: string) => t.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
const mp3 = (l: Line) => join('public/voices', l.voice, `${l.id}.mp3`);

const you = lines.filter((l) => /^el_you_[mf]$/.test(l.voice) && words(l.text) && existsSync(mp3(l)));
// The regulars and staff: short conversational lines (2–12 words), a fixed spread across voices.
const npcVoices = new Set(['el_vinnie', 'el_marcus', 'el_priya', 'el_rosa', 'el_sal', 'el_dale', 'el_destiny', 'el_kayla', 'el_tommy', 'el_eleanor', 'el_margo', 'el_reggie', 'el_bartender', 'el_dealer', 'el_waitress', 'el_crew_rocco', 'el_crew_mikey', 'el_crew_dev', 'el_nixie', 'el_security']);
const npcAll = lines.filter((l) => npcVoices.has(l.voice) && existsSync(mp3(l)) && /^[^{}]*$/.test(l.text)).filter((l) => {
  const n = words(l.text).split(' ').length;
  return n >= 2 && n <= 12;
});
const step = Math.max(1, Math.floor(npcAll.length / npcN));
const npc = npcAll.filter((_, i) => i % step === 0).slice(0, npcN);

const clips = [];
for (const l of [...you, ...npc]) {
  const wav = join(out, `${l.voice}-${l.id}.wav`);
  if (!existsSync(wav) || statSync(wav).size < 100) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp3(l), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
  const seconds = (statSync(wav).size - 44) / 32000;
  clips.push({ id: l.id, voice: l.voice, text: words(l.text), wav, seconds, player: l.voice.startsWith('el_you') });
}
writeFileSync(join(out, 'clips.json'), JSON.stringify(clips, null, 1));
console.log(`${clips.length} clips (${you.length} player lines, ${npc.length} regulars and staff), ${clips.reduce((s, c) => s + c.seconds, 0).toFixed(0)} s of audio → ${out}`);
