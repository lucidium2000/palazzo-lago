/**
 * Scores recognizer results on the test clips (tools/hearing/make-clips.ts):
 * word error rate against the line's real words, and how often the intent
 * read from what was heard (intents.ts) matches the intent of the real words.
 *
 *   npx tsx tools/hearing/score.ts /tmp/hear-clips vosk.json whisper-tiny.en.json ...
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIDENT, classifyWords } from '../../src/client/intents';
import { normalize } from '../../src/client/understand';

const dir = process.argv[2] ?? '/tmp/hear-clips';
const files = process.argv.slice(3);
const clips = JSON.parse(readFileSync(join(dir, 'clips.json'), 'utf8')) as { id: string; text: string; seconds: number; player: boolean }[];
const words = (t: string) =>
  normalize(t)
    .split(' ')
    .filter((w) => w && w !== ',');

function edits(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const intent = (t: string) => {
  const h = classifyWords(t);
  return h && h.conf >= CONFIDENT ? h.id : null;
};

for (const f of files) {
  const res = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, { text: string; ms: number }>;
  for (const subset of ['all', 'player', 'npc'] as const) {
    const cs = clips.filter((c) => res[c.id] && (subset === 'all' || c.player === (subset === 'player')));
    let e = 0,
      n = 0,
      same = 0,
      ms = 0,
      audio = 0;
    for (const c of cs) {
      const ref = words(c.text);
      e += edits(ref, words(res[c.id].text));
      n += ref.length;
      if (intent(res[c.id].text) === intent(c.text)) same++;
      ms += res[c.id].ms;
      audio += c.seconds;
    }
    console.log(`${f.padEnd(26)} ${subset.padEnd(6)} clips ${String(cs.length).padStart(3)}  WER ${((100 * e) / n).toFixed(1)}%  same intent ${((100 * same) / cs.length).toFixed(1)}%  ${(ms / cs.length).toFixed(0)} ms/clip (x${(ms / 1000 / audio).toFixed(2)} real time)`);
  }
}
