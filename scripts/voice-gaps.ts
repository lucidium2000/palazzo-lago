/**
 * Cross-checks every line the game can choose for a person against the
 * recorded takes (public/voices/index.json and the mp3s on disk), per voice,
 * and lists the gaps: lines that would be said with no take (a caption, and
 * before the talkfix, a mouth moving with no sound), and body language that
 * needs a sound it doesn't have (a laugh with no laugh take).
 *
 * Run: npx tsx scripts/voice-gaps.ts [--json out.json]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { GUESTS, SPEAKERS, elVoice } from '../src/client/cast';
import { INTENTS, type IntentHit, type TalkPlace } from '../src/client/intents';
import { lineId, STAFF, CREW_VOICES } from '../src/client/speech';
import { captionOk, respond, newMem, type TalkMem } from '../src/client/talk';
import { bareLine } from '../src/client/talklines';
import { laughLine, LAUGH_LINES } from '../src/client/laughs';

const idx: Record<string, Record<string, number>> = JSON.parse(readFileSync('public/voices/index.json', 'utf8')).voices;
const onDisk = (v: string, id: string) => existsSync(`public/voices/${v}/${id}.mp3`);
const has = (v: string, t: string) => {
  const id = lineId(v, t);
  return idx[v]?.[id] !== undefined && onDisk(v, id);
};

// 1. Index vs disk.
let idxNoFile = 0;
for (const [v, d] of Object.entries(idx)) for (const id of Object.keys(d)) if (!onDisk(v, id)) idxNoFile++;

// 2. The recording scripts (scripts/voice-lines.ts output) vs the takes.
const listGaps: Record<string, number> = {};
for (const f of ['tools/voices/eleven-lines.json', 'tools/voices/lines.json']) {
  const L: { id: string; voice: string; text: string }[] = JSON.parse(readFileSync(f, 'utf8'));
  listGaps[f] = L.filter((l) => !(idx[l.voice]?.[l.id] !== undefined && onDisk(l.voice, l.id))).length;
}

// 3. What respond() (talk.ts: proximity listening and off-script answers in a conversation) can choose, per speaker.
const CREW_STAND: Record<string, string> = { crew_rocco: CREW_VOICES[0], crew_dev: CREW_VOICES[1], crew_mikey: CREW_VOICES[2] };
function voicesOf(id: string): [string, string] {
  const g = GUESTS.find((c) => c.id === id);
  if (g) return [elVoice(id), g.fallback];
  if (CREW_STAND[id]) return [elVoice(id), CREW_STAND[id]];
  if (id === 'nixie') return [elVoice(id), elVoice(id)];
  return [elVoice(id), (STAFF as Record<string, string>)[id] ?? STAFF.bartender];
}
const speakers = [...new Set([...GUESTS.map((g) => g.id), ...SPEAKERS.map((s) => s.id)])].filter((id) => !['announcer', 'dj'].includes(id) && !id.startsWith('you_'));
const PLACES: (TalkPlace | undefined)[] = [undefined, 'bar', 'bathroom', 'cashier', 'roulette', 'craps', 'food', 'bowling', 'exit', 'casino', 'desk', 'pool', 'terrace'];
const mems = (): TalkMem[] => [newMem(), { ...newMem(), name: 'Chris', talks: 2, greetedAt: -1e9 }];

// `before`: as dialogue.ts called it before the talkfix (a new talk line or a staff direction with no take allowed, as a
// caption, and the mouth flapped for its estimated length); `after`: recorded lines only.
const mode = process.argv.includes('--before') ? 'before' : 'after';
interface Gap { voice: string; id: string; text: string; speaker: string; intents: Set<string> }
const gaps = new Map<string, Gap>();
const laughs = new Map<string, { voice: string; count: number; alone: number; take: boolean }>();
let chosen = 0,
  silent = 0;
for (const sp of speakers) {
  const [v0, v1] = voicesOf(sp);
  const hasL = (l: string) => has(v0, l) || has(v1, l);
  const hits: (IntentHit | null)[] = [null];
  for (const def of INTENTS) {
    const places = def.slot === 'place' || ['where', 'lost', 'check_in'].includes(def.id) ? PLACES : [undefined];
    for (const place of places) hits.push({ id: def.id, def, conf: 1, slots: place ? { place } : {}, text: def.id, words: def.id === 'greet' ? 1 : 4 });
  }
  for (const hit of hits)
    for (const party of [false, true])
      for (const words of [1, 4, 9])
        for (let k = 0; k < 12; k++)
          for (const mem of mems()) {
            const h = hit ? { ...hit, words } : null;
            const r = (k + 0.5) / 12;
            const usable = mode === 'before' ? (l: string) => hasL(bareLine(l)) || captionOk(l) : (l: string) => hasL(bareLine(l));
            const out = respond({ id: sp, heard: 'x '.repeat(words).trim(), hit: h, addressed: true, party, phase: 'dj', mem, now: 1000, has: hasL, usable, rand: () => r });
            if (!out) continue;
            chosen++;
            if (out.gesture === 'laugh') {
              const key = v0;
              const l = laughs.get(key) ?? { voice: v0, count: 0, alone: 0, take: !!laughLine(hasL) };
              l.count++;
              // (With a recorded line, the line is the laugh's sound; alone, it needs a laugh take.)
              if (!out.line || !hasL(bareLine(out.line))) l.alone++;
              laughs.set(key, l);
            }
            if (!out.line) continue;
            const bare = bareLine(out.line);
            if (hasL(bare)) continue;
            silent++;
            const key = v0 + '|' + bare;
            const g = gaps.get(key) ?? { voice: v0, id: lineId(v0, bare), text: bare, speaker: sp, intents: new Set<string>() };
            g.intents.add(hit?.id ?? '(ack)');
            gaps.set(key, g);
          }
}

const byVoice: Record<string, number> = {};
for (const g of gaps.values()) byVoice[g.voice] = (byVoice[g.voice] ?? 0) + 1;
console.log('index entries with no mp3:', idxNoFile);
console.log('recording-script lines with no take:', JSON.stringify(listGaps));
console.log(`mode: ${mode}`);
console.log(`respond(): ${chosen} choices simulated, ${silent} with no take (${gaps.size} distinct lines):`, JSON.stringify(byVoice));
for (const g of [...gaps.values()].sort((a, b) => a.voice.localeCompare(b.voice))) console.log(`  ${g.voice} ${g.id} "${g.text}" [${[...g.intents].slice(0, 6).join(', ')}${g.intents.size > 6 ? ', ...' : ''}]`);
const laughNo = [...laughs.values()].filter((l) => !l.take);
const sum = (f: (l: { count: number; alone: number }) => number) => [...laughs.values()].reduce((n, l) => n + f(l), 0);
console.log(`laugh gestures: ${sum((l) => l.count)} chosen across ${laughs.size} voices, ${sum((l) => l.alone)} with no recorded line to carry them; voices with no laugh take: ${laughNo.length}`, laughNo.map((l) => `${l.voice}(${l.alone})`).join(' '));
const laughLinesMissing = Object.entries(LAUGH_LINES).filter(([v, list]) => !list.some((t) => has(v, t)));
console.log(`laugh lines scripted: ${Object.keys(LAUGH_LINES).length} voices; not recorded yet: ${laughLinesMissing.length}`);

// The takes to record: every line in the ElevenLabs script (scripts/voice-lines.ts) with no take yet, and why it's needed.
const j = process.argv.indexOf('--json');
if (j > 0) {
  const laughText = new Set<string>(Object.values(LAUGH_LINES).flat());
  const script: { id: string; voice: string; text: string; p: number }[] = JSON.parse(readFileSync('tools/voices/eleven-lines.json', 'utf8'));
  const need = script
    .filter((l) => !(idx[l.voice]?.[l.id] !== undefined && onDisk(l.voice, l.id)))
    .map((l) => ({
      ...l,
      why: laughText.has(l.text)
        ? 'laugh take: the laugh (bounce and "ha ha" mouth) only plays with a laugh sound in this voice'
        : gaps.has(l.voice + '|' + l.text) || mode === 'after'
          ? 'a line talk.ts can answer with in this voice (directions): until recorded, the nearest recorded line answers instead'
          : 'in the recording script, no take yet',
    }));
  writeFileSync(process.argv[j + 1], JSON.stringify(need, null, 1));
  console.log('wrote', need.length, 'needed lines to', process.argv[j + 1]);
}
