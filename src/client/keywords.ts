/**
 * Things you say near someone (proximity listening: nearlisten.ts). Pure logic, no DOM.
 *
 * `keywordOf(heard)` reads what the recognizer heard (one transcript, or its
 * alternatives joined by " | ") and returns the kind of thing you said: a
 * hello, a compliment, an insult, a laugh, a toast, gambling or party talk, a
 * question (the way somewhere, their name, how they're doing), flirting, a
 * goodbye, thanks, conference talk, a shout for security or help, or "excuse
 * me". Anything else is null: near someone, most of what you say is to your
 * friends, so only clear phrases count (whole short exclamations for the loud
 * ones, "you ..." framing for insults, no negated compliments).
 *
 * `KEYWORDS` is the library, phrase by phrase (the table the tests check
 * entry by entry); the rules below are what actually matches, so paraphrases
 * of a phrase count too. Reuses understand.ts's normalizer and its directions
 * ("where's the bathroom?" → the place).
 */

import { intentOf, normalize, placeIn, type Place } from './understand';

export type NearKind =
  | 'greet'
  | 'compliment'
  | 'insult'
  | 'laugh'
  | 'cheers'
  | 'gamble'
  | 'party'
  | 'where'
  | 'name'
  | 'how'
  | 'flirt'
  | 'bye'
  | 'thanks'
  | 'conference'
  | 'security'
  | 'help'
  | 'excuse';

export const NEAR_KINDS: readonly NearKind[] = ['greet', 'compliment', 'insult', 'laugh', 'cheers', 'gamble', 'party', 'where', 'name', 'how', 'flirt', 'bye', 'thanks', 'conference', 'security', 'help', 'excuse'];

export interface KeywordHit {
  kind: NearKind;
  /** For 'where': the place asked about. */
  place?: Place;
  /** The alternative (normalized) it was found in. */
  text: string;
}

/** The library: what you might say → what kind of response it gets. */
export const KEYWORDS: readonly { say: string; kind: NearKind }[] = [
  // Greetings.
  { say: 'hey', kind: 'greet' },
  { say: 'hello', kind: 'greet' },
  { say: 'hi there', kind: 'greet' },
  { say: "what's up", kind: 'greet' },
  { say: 'yo', kind: 'greet' },
  { say: 'howdy', kind: 'greet' },
  { say: 'good evening', kind: 'greet' },
  { say: 'nice to meet you', kind: 'greet' },
  // Compliments → flattered.
  { say: 'nice outfit', kind: 'compliment' },
  { say: 'looking good', kind: 'compliment' },
  { say: 'love your shoes', kind: 'compliment' },
  { say: 'nice suit', kind: 'compliment' },
  { say: 'you look amazing', kind: 'compliment' },
  { say: 'great dress', kind: 'compliment' },
  { say: 'you have great style', kind: 'compliment' },
  // Insults → annoyed (and a hot-head's anger: fight/anger.ts).
  { say: 'you suck', kind: 'insult' },
  { say: 'loser', kind: 'insult' },
  { say: 'ugly', kind: 'insult' },
  { say: 'you idiot', kind: 'insult' },
  { say: 'shut up', kind: 'insult' },
  { say: 'get lost', kind: 'insult' },
  { say: "you're so annoying", kind: 'insult' },
  { say: 'nobody likes you', kind: 'insult' },
  // Jokes and laughter → a laugh.
  { say: 'haha', kind: 'laugh' },
  { say: "that's funny", kind: 'laugh' },
  { say: 'lol', kind: 'laugh' },
  { say: 'good one', kind: 'laugh' },
  { say: 'you crack me up', kind: 'laugh' },
  // Drinks → a clink and a toast.
  { say: 'cheers', kind: 'cheers' },
  { say: "let's drink", kind: 'cheers' },
  { say: 'shots', kind: 'cheers' },
  { say: 'bottoms up', kind: 'cheers' },
  { say: 'a toast', kind: 'cheers' },
  // Gambling.
  { say: "let's play", kind: 'gamble' },
  { say: "I'm feeling lucky", kind: 'gamble' },
  { say: 'jackpot', kind: 'gamble' },
  { say: 'all in', kind: 'gamble' },
  { say: 'let it ride', kind: 'gamble' },
  { say: 'hit me', kind: 'gamble' },
  { say: 'double down', kind: 'gamble' },
  { say: 'come on seven', kind: 'gamble' },
  // The party → dance and cheer.
  { say: "let's dance", kind: 'party' },
  { say: 'this song', kind: 'party' },
  { say: 'turn it up', kind: 'party' },
  { say: 'Nixie', kind: 'party' },
  { say: "let's party", kind: 'party' },
  { say: 'what a banger', kind: 'party' },
  // Asking the way.
  { say: "where's the bathroom", kind: 'where' },
  { say: "where's the pool", kind: 'where' },
  { say: "where's the bar", kind: 'where' },
  { say: 'how do I get to the elevators', kind: 'where' },
  // Asking about them.
  { say: "what's your name", kind: 'name' },
  { say: 'who are you', kind: 'name' },
  { say: 'how are you', kind: 'how' },
  { say: 'are you winning', kind: 'how' },
  // Flirting → a playful line.
  { say: "you're cute", kind: 'flirt' },
  { say: 'are you single', kind: 'flirt' },
  { say: 'can I buy you a drink', kind: 'flirt' },
  { say: "what's your number", kind: 'flirt' },
  { say: 'come here often', kind: 'flirt' },
  // Goodbyes.
  { say: 'see you', kind: 'bye' },
  { say: 'later', kind: 'bye' },
  { say: 'goodnight', kind: 'bye' },
  { say: 'bye', kind: 'bye' },
  { say: 'catch you later', kind: 'bye' },
  // Thanks → "you're welcome".
  { say: 'thank you', kind: 'thanks' },
  { say: 'thanks', kind: 'thanks' },
  { say: 'appreciate it', kind: 'thanks' },
  // The Vegas conference.
  { say: 'conference', kind: 'conference' },
  { say: 'keynote', kind: 'conference' },
  { say: 'the boss', kind: 'conference' },
  { say: 'expense report', kind: 'conference' },
  { say: 'networking', kind: 'conference' },
  { say: 'team building', kind: 'conference' },
  // Shouts.
  { say: 'security!', kind: 'security' },
  { say: 'call security', kind: 'security' },
  { say: 'help!', kind: 'help' },
  { say: 'somebody help', kind: 'help' },
  // Getting by.
  { say: 'excuse me', kind: 'excuse' },
  { say: 'move', kind: 'excuse' },
  { say: 'coming through', kind: 'excuse' },
  { say: 'pardon me', kind: 'excuse' },
  { say: 'out of the way', kind: 'excuse' },
];

// ---------------------------------------------------------------------------
// Rules (on normalize()d text: lower case, "what's" → "what is", "let's" → "let us")
// ---------------------------------------------------------------------------

/** A whole short utterance (an exclamation), optionally with a friendly word around it. */
const whole = (core: string) => new RegExp(`^((hey|oh|um|uh|ah|er|hmm|well|okay|ok|please|so|a|the) )*(${core})( (please|now|man|guys|dude|buddy|pal|everyone|everybody|all|then|again|friend|my friend|mate|bro|folks))*$`);

const SECURITY = [whole('security( security)*|(somebody |someone )?(call|get) security|where is security|guards?'), /\b(call|get|need) (the )?security\b/];
const HELP = [whole('help( help)*|help me|(somebody|someone|anybody|anyone) help( me)?|i need help|help us')];
const EXCUSE = [
  /\b(excuse me|scuse me|pardon me|coming through|make way|out of the way|outta the way|move over|step aside|scoot over|let me (pass|through|by)|can i (get|squeeze) (by|past|through)|mind if i (get|squeeze) (by|past|through))\b/,
  whole('move|move it|move aside|pardon|excuse|sorry coming through'),
];
// Insults: "you ..." framing, or a bare insult on its own (not "I'm such a loser").
const INSULT_WORDS = 'loser|idiot|moron|ugly|stupid|dumb|jerk|clown|creep|creepy|pathetic|lame|dumbass|weirdo|freak|trash|garbage|boring|annoying|tacky|cheap';
/** Said about yourself ("I'm such a loser tonight"): not an insult. */
const SELF = new RegExp(`\\b(i am|i feel|i look|i was|we are|i felt|me)( so| such| a| an| like| total| complete| really| kind of| the biggest| big)* (${INSULT_WORDS})\\b`);
const INSULT = [
  /\b(shut up|shut it|shut your mouth|get lost|piss off|buzz off|back off|beat it|screw you|fuck you|fuck off|go to hell|bite me|get a life|nobody asked|who asked you|nobody cares|nobody likes you|you suck|you stink|you smell|go away|leave me alone|get out of my face|zip it|stop talking|you talk too much)\b/,
  new RegExp(`\\byou( are| look)?( so| really| such| a| an| kind of| pretty| very| total| complete| big| absolute)* (${INSULT_WORDS}|an idiot|a loser|a jerk|the worst|a joke|terrible|awful|ridiculous)\\b`),
  new RegExp(`\\b(what an?|such an?|total|big) (${INSULT_WORDS})\\b`),
  whole(`(${INSULT_WORDS})`),
];
/** Directions only for a real question (or a need): "show me the money" isn't one. */
const ASKING = /\b(where|which way|how do i get|how can i get|how to get|how would i get|directions|looking for|trying to find|need to find|can not find|take me|point me|is there an?|way to|i need the|i need to|i have to|i am hungry|i am starving|nature calls|i want to)\b/;
const WHERE_TOO = /^((so|and|um|uh|hey|excuse me|sorry|okay|ok) )*where is (the |a )?\w+/;
const NAME = [/\b(what is your name|whats your name|who are you|what do (they|people) call you|what should i call you|what can i call you|and you are|who am i talking to|what are you called|tell me your name|your name again)\b/];
const HOW = [/\b(how are you|how are ya|how you doing|how are you doing|how is your (night|evening|day|luck)( going)?|how are things|how have you been|are you winning|you winning|are you having fun|you having fun|having a good (night|time)|how is it going|how is the night|how is vegas treating you|any luck|how do you feel|you doing okay|you okay)\b/];
const FLIRT = [
  /\b(you are (so |really |very |pretty )*(cute|hot|sexy|adorable|a cutie|a babe|a snack)|you are a cutie|are you single|you single|can i (buy|get) you a drink|buy you a drink|what is your number|can i (get|have) your number|give me your number|come here often|you come here often|do you come here often|are you free (later|tonight)|wanna get out of here|want to get out of here|go out with me|are you seeing anyone|you have (beautiful|pretty|lovely|gorgeous) eyes|marry me|be my date|you are my type|did it hurt when you fell|you and me tonight|want to dance with me|dance with me)\b/,
];
const COMPLIMENT_THINGS =
  'suit|jacket|dress|hat|outfit|shirt|shoes|tie|look|style|watch|hair|sash|veil|pearls|boots|necklace|earrings|glasses|smile|accent|voice|tux|tuxedo|bow tie|vest|uniform|threads|getup|sequins|cowboy hat|bracelet|ring|heels|nails|fit';
const COMPLIMENT = [
  new RegExp(`\\b(nice|great|cool|sharp|beautiful|lovely|fancy|snazzy|classy|awesome|amazing|fabulous|gorgeous|sick|fire|fresh|stunning|killer|wicked|slick) (${COMPLIMENT_THINGS})\\b`),
  new RegExp(`\\b(love|loving|i like|i dig|digging|dig) (your|the|that) (${COMPLIMENT_THINGS})\\b`),
  /\b(you look (so |really |very |pretty |absolutely )*(great|good|nice|sharp|amazing|fantastic|beautiful|lovely|gorgeous|stunning|fabulous|classy|elegant|dapper|handsome|pretty|cool|fancy|wonderful|lucky|incredible|fresh)|looking (good|great|sharp|fine|fancy|dapper|fresh|amazing)|you have (great|good|amazing) (taste|style)|you clean up nice|dapper|you are (so |really |very )*(stylish|classy|elegant|charming|awesome|the best|a legend|a star|a delight|amazing|great|cool))\b/,
];
const THANKS = [/\b(thanks|thank you|thankyou|thx|appreciate (it|that|you)|much appreciated|grazie|merci|gracias|much obliged|cheers for that)\b/];
const BYE = [
  /\b(bye|goodbye|good bye|bye bye|see you (later|around|soon|tomorrow|next time|guys)|catch you later|catch you around|talk to you later|take care|farewell|good night|goodnight|night night|peace out|cheerio|ciao|adios|so long|got to go|have to go|got to run|have a good (one|night|evening)|enjoy your (night|evening))\b/,
  whole('see you|later|laters|later then|see you then|night|nite|peace|i am out|i am off'),
];
const CHEERS = [
  /\b(cheers|salud|salute|skol|prost|bottoms up|chin chin|to your health|here is to (you|us|vegas|tonight|that|the night)|a toast|let us toast|toast to|kanpai|slainte|clink|let us (drink|get a drink|grab a drink|get drinks|do shots|take shots|do a shot)|do shots|take shots|shots for everyone|shots on me|drink up|another round|round on me|drinks on me|let us get drunk)\b/,
  whole('shots|shots shots( shots)*|shot|shot time|one more round'),
];
const GAMBLE = [
  /\b(let us (play|gamble|roll|bet|go win|hit the tables|spin)|want to play|wanna play|ready to play|feeling lucky|i feel lucky|lucky night|jackpot|all in|let it ride|hit me|double down|place your bets|come on seven|come on baby|big money|baby needs a new pair of shoes|roll the dice|winner winner|i am on fire|i am on a roll|on a heater|let us win|let us make some money|high roller)\b/,
];
const PARTY = [
  /\b(let us (dance|party|go dancing|get this party started|rage)|want to dance|wanna dance|this song|love this song|my song|this track|turn it up|turn up|crank it|party time|time to party|party hard|party on|what a banger|this is a banger|banger|drop the beat|the drop|nixie|nixy|nixi|nicksy|nixie vale|pool party|dance floor)\b/,
  whole('party|dance|woo|woohoo|louder'),
];
const CONFERENCE = [
  /\b(conference|keynote|key note|the boss|my boss|your boss|expense report|expense it|expenses|networking|team building|the panel|breakout session|the convention|convention|trade show|lanyard|name badge|powerpoint|slide deck|quarterly|synergy|the meeting|work trip|business trip|company card|corporate card)\b/,
];
const LAUGH = [
  /(^|\s)(ha( ha)+|haha+|hah|ahaha+|hahaha+|lol|lmao|rofl|hehe+|he he( he)*|that is (so |really |pretty )?(funny|hilarious)|so funny|very funny|hilarious|good one|nice one|you crack me up|you are (so |really )?funny|you are hilarious|i am dying|that is a good one|tell me a joke|tell me another one)(\s|$)/,
  whole('ha|heh'),
];
const GREET = [
  whole('hi|hey|hello|howdy|hiya|heya|yo|sup|what is up|whats up|wassup|what up|hey there|hi there|hello there|hey hey|good evening|evening|good morning|good afternoon|greetings|hola|aloha|ahoy|hey you|hello hello'),
  /^((hey|hi|hello|yo|howdy|oh) )*(nice to meet you|pleased to meet you|good to see you|great to see you|long time no see|what is up|what is happening|what is new|what is good|how goes it|hey there|hello there|hi there|good evening)\b/,
  /^(hi|hey|hello|howdy|hiya|heya|yo) (there |you |gorgeous |handsome |sir |miss |maam |everyone |everybody |guys |folks |friend |buddy |pal |beautiful )*$/,
];

/** Kinds that a "not" in front of the match turns off ("you don't look good" isn't a compliment). */
const NEGATABLE = new Set<NearKind>(['compliment', 'laugh', 'thanks', 'flirt', 'party', 'gamble', 'greet']);
const NEG_BEFORE = /\b(not|never|no|nobody|hardly|do not|does not|did not|is not|are not|was not|isn t)\b/;

/** In order: shouts first, then insults (they win over a hello), questions, then the friendly stuff. */
const RULES: [NearKind, RegExp[]][] = [
  ['security', SECURITY],
  ['help', HELP],
  ['insult', INSULT],
  ['excuse', EXCUSE],
  ['name', NAME],
  ['flirt', FLIRT],
  ['how', HOW],
  ['compliment', COMPLIMENT],
  ['thanks', THANKS],
  ['bye', BYE],
  ['cheers', CHEERS],
  ['gamble', GAMBLE],
  ['party', PARTY],
  ['conference', CONFERENCE],
  ['laugh', LAUGH],
  ['greet', GREET],
];

/** The longest utterance still treated as said to someone nearby (a song's lyrics, a PA, a long story: no). */
export const MAX_WORDS = 12;

const tidy = (s: string) => normalize(s).replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').trim();

function negated(t: string, at: number): boolean {
  const before = t.slice(0, at).trim().split(' ').slice(-3).join(' ');
  return NEG_BEFORE.test(before);
}

function ruleOf(t: string): KeywordHit | null {
  // Asking the way: understand.ts's directions (a place, or "where is the ...").
  const it = intentOf(t);
  if (it?.kind === 'where' && ASKING.test(t) && (it.place || WHERE_TOO.test(t))) {
    // (But "where is security?!" is a shout, and insults still win.)
    if (!SECURITY.some((re) => re.test(t)) && !INSULT.some((re) => re.test(t))) return { kind: 'where', place: it.place ?? placeIn(t), text: t };
  }
  for (const [kind, res] of RULES) {
    for (const re of res) {
      const m = re.exec(t);
      if (!m) continue;
      if (kind === 'insult' && SELF.test(t)) continue;
      if (NEGATABLE.has(kind) && negated(t, m.index + (m[0].length - m[0].trimStart().length))) continue;
      return { kind, text: t };
    }
  }
  return null;
}

/** What kind of thing you said (null: nothing to react to). `heard` may hold alternatives joined by " | ". */
export function keywordOf(heard: string): KeywordHit | null {
  for (const alt of heard.split('|')) {
    const t = tidy(alt);
    if (!t) continue;
    if (t.split(' ').length > MAX_WORDS) continue;
    const hit = ruleOf(t);
    if (hit) return hit;
  }
  return null;
}

/** The words worth listening for (Vosk's small grammar: anything else is "[unk]"). */
export const KEYWORD_VOCAB: string[] = (() => {
  const set = new Set<string>();
  for (const k of KEYWORDS) for (const w of tidy(k.say).split(' ')) if (w) set.add(w);
  // A few more that the rules use often.
  for (const w of 'hi hey hello you are look looking nice great love your the a is where what how name thanks thank bye see later night security help me excuse move drink drinks shots play lucky dance party song nixie conference boss bar pool bathroom restroom elevator elevators slots craps roulette blackjack poker cashier food funny ha so really'.split(' ')) set.add(w);
  return [...set];
})();
