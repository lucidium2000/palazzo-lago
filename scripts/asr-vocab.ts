/**
 * The words the offline recognizer (Vosk, listen.ts) may listen for, checked
 * against its model's own lexicon (a word the model doesn't know makes Kaldi
 * refuse the whole grammar, and listen.ts then listens freely for the rest of
 * the visit). Writes src/client/asrvocab.json:
 *  - `words`: every word the understanding layer uses (intents.ts examples
 *    and slots, keywords.ts, every reply label and its paraphrases, the menus,
 *    the cast's names), the words of the game's own lines (how people talk
 *    here), and a broad base of everyday conversational English, all of them
 *    in the model's lexicon;
 *  - `dropped`: the ones the model doesn't know (they can't be heard as such:
 *    "selfie" comes out as "self he", which intents.ts's sound-alike matching
 *    reads as selfie anyway).
 *
 *   npx tsx scripts/asr-vocab.ts
 *
 * The lexicon is the output symbol table embedded in the model's graph
 * (graph/Gr.fst inside public/asr/vosk-model-small-en-us-0.15.tar.gz).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { MODEL, lexicon } from './asrlexicon';
import { intentWords } from '../src/client/intents';
import { KEYWORD_VOCAB } from '../src/client/keywords';
import { DRINK_ALIASES, FOOD_ALIASES, REPLY_LEX, SURPRISE } from '../src/client/replylex';
import { menuVocabulary, vocabulary } from '../src/client/understand';
import { GUESTS, SPEAKERS } from '../src/client/cast';
import { BASE_WORDS } from '../src/client/asrbase';

const words = (t: string) =>
  t
    .replace(/\[[^\]]*\]/g, ' ')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .match(/[a-z]+(?:'[a-z]+)?/g) ?? [];

const lex = lexicon();
const want = new Set<string>();
const add = (list: Iterable<string>) => {
  for (const s of list) for (const w of words(s)) want.add(w);
};

// Everything the understanding layer reads.
add(intentWords());
add(KEYWORD_VOCAB);
add(vocabulary(Object.keys(REPLY_LEX).map((label) => ({ label }))));
add(menuVocabulary(Object.keys(DRINK_ALIASES), DRINK_ALIASES));
add(menuVocabulary(Object.keys(FOOD_ALIASES), FOOD_ALIASES, SURPRISE));
add(GUESTS.map((g) => g.name));
add(SPEAKERS.map((s) => s.name));
// How people talk here: the words of the game's own lines (said back and forth all night).
add((JSON.parse(readFileSync('tools/voices/eleven-lines.json', 'utf8')) as { text: string }[]).map((l) => l.text));
// Everyday conversational English.
add(BASE_WORDS.split(/\s+/));
// Contractions as the model spells them ("i'm", "don't"): the recognizer outputs them that way.
add(["i'm", "you're", "we're", "they're", "it's", "that's", "what's", "where's", "who's", "how's", "there's", "here's", "let's", "don't", "doesn't", "didn't", "can't", "won't", "isn't", "aren't", "wasn't", "i'll", "you'll", "we'll", "i've", "you've", "i'd", "you'd", 'gonna', 'wanna', 'gotta', 'kinda', 'yeah', 'nah', 'yep', 'nope', 'okay']);

const kept = [...want].filter((w) => lex.has(w)).sort();
const dropped = [...want].filter((w) => !lex.has(w)).sort();
writeFileSync(
  'src/client/asrvocab.json',
  JSON.stringify({ about: 'Words the offline recognizer listens for (scripts/asr-vocab.ts): all in the model lexicon.', model: MODEL.split('/').pop(), lexicon: lex.size, words: kept, dropped }, null, 0) + '\n',
);
console.log(`${kept.length} words kept (in the model's ${lex.size}-word lexicon), ${dropped.length} dropped: ${dropped.slice(0, 40).join(' ')}${dropped.length > 40 ? ' ...' : ''}`);
