/**
 * What you meant by what you said to someone (proximity listening and
 * conversations). Pure logic, no DOM, no three.js.
 *
 * `classify(heard)` reads what the recognizer heard (one transcript, or the
 * browser's alternatives joined by " | ": every one is tried, the best wins)
 * and returns the intent it most likely is, with a confidence 0..1 and the
 * slots it found (a place, a drink, a game, someone's name, a number, your
 * own name, where you're from). Null when nothing fits at all.
 *
 * The intents are data (`INTENTS`): each has many example phrasings, in which
 * a slot is written `<place>`, `<drink>`, `<game>`, `<person>`, `<number>`,
 * `<name>` (yours) or `<from>`. An example is scored against what was heard
 * by weighted token overlap, both ways (how much of the example was said, and
 * how much of what was said the example explains), with:
 *  - synonyms and stems (understand.ts `canonOf`: "amazing" is "great",
 *    "drinks" is "drink");
 *  - fuzzy spelling and sound-alike matching for recognizer slips ("crabs" is
 *    craps, "self he" is selfie, "nicks he" is Nixie);
 *  - word order (a little: "how are you" is not "are you how");
 *  - negation ("I'm not drunk", "I don't want a drink": no);
 *  - weights: question words count most, content words fully, pronouns and
 *    function words a little, fillers ("um", "hey", "man") almost nothing;
 *  - keywords.ts's hand-tuned rules as a strong hint for their kind (shouts,
 *    insults, flirting...).
 *
 * Fast: the examples are compiled once, an inverted index picks the intents
 * worth scoring, and similarities are cached per utterance (well under a
 * millisecond for a typical utterance: tests/talkcorpus.test.ts).
 */

import { keywordOf, type NearKind } from './keywords';
import type { NearGesture } from './nearlines';
import { DRINK_ALIASES } from './replylex';
import { canonOf, editDistance, normalize, phonetic, stem, type Place } from './understand';

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/** Places you can ask for (more than understand.ts's Place: the hotel's other floors). */
export type TalkPlace =
  | Place
  | 'lobby'
  | 'desk'
  | 'room'
  | 'bowling'
  | 'promenade'
  | 'stage'
  | 'exit'
  | 'casino';

export type SlotKind = 'place' | 'drink' | 'game' | 'person' | 'number' | 'name' | 'from';

export interface Slots {
  place?: TalkPlace;
  /** A drink, by its menu name (bar.ts DRINKS) or a plain word ("vodka"). */
  drink?: string;
  game?: string;
  /** Someone in the cast, by id (cast.ts GUESTS, crew_rocco, nixie, dj, bartender...). */
  person?: string;
  number?: number;
  /** Your own name ("I'm Chris"), capitalized. */
  name?: string;
  /** Where you said you're from ("I'm from Ohio"), capitalized. */
  from?: string;
}

/** Phrases for each place (normalized, most specific first). */
const PLACE_WORDS: [TalkPlace, string[]][] = [
  ['desk', ['front desk', 'reception', 'check in', 'checkin', 'concierge', 'the desk', 'check out', 'checkout', 'key card', 'room key']],
  ['room', ['my room', 'the room', 'hotel room', 'my suite', 'the suite', 'suite', 'rooms', 'upstairs', 'my bed']],
  ['lobby', ['lobby', 'entrance', 'main entrance', 'revolving door', 'front door']],
  ['elevator', ['elevator', 'elevators', 'lift', 'lifts']],
  ['bowling', ['bowling alley', 'bowling', 'lanes', 'bowling lanes']],
  ['bathroom', ['bathroom', 'bathrooms', 'restroom', 'restrooms', 'toilet', 'toilets', 'loo', 'washroom', 'mens room', 'ladies room', 'gents', 'lavatory', 'powder room', 'facilities', 'potty']],
  ['stage', ['the stage', 'stage', 'the show', 'the concert', 'concert', 'pool stage', 'dance floor']],
  ['pool', ['pool party', 'the pool', 'pool', 'pool deck', 'swimming pool', 'hot tub', 'jacuzzi', 'cabana', 'cabanas']],
  ['arcade', ['arcade', 'video games', 'game room', 'games room', 'air hockey', 'arcade games']],
  ['promenade', ['promenade', 'the shops', 'shopping', 'the mall', 'food court']],
  ['food', ['food', 'something to eat', 'restaurant', 'restaurants', 'pizza', 'burger', 'burgers', 'noodles', 'gelato', 'ice cream', 'snack', 'snacks', 'dinner', 'lunch', 'breakfast', 'buffet', 'grub', 'bite to eat', 'eat']],
  ['cashier', ['cashier', 'cage', 'cash out', 'cash in', 'atm', 'cash machine', 'chips']],
  ['terrace', ['terrace', 'fountain', 'fountains', 'balcony', 'patio', 'fresh air', 'the view']],
  ['shop', ['gift shop', 'boutique', 'shop', 'store', 'souvenirs', 'souvenir', 'lago luxe']],
  ['bar', ['bar lago', 'pool bar', 'the bar', 'bar', 'lounge', 'bartender']],
  ['craps', ['craps table', 'craps', 'dice table', 'crabs', 'dice']],
  ['roulette', ['roulette wheel', 'roulette', 'the wheel']],
  ['blackjack', ['blackjack', 'card table', 'card tables', 'twentyone']],
  ['poker', ['poker room', 'poker']],
  ['slots', ['slot machines', 'slot machine', 'slots', 'piggy slots', 'the pigs']],
  ['exit', ['the exit', 'exit', 'way out', 'outside', 'the door', 'parking', 'valet', 'taxi', 'cab']],
  ['casino', ['casino floor', 'the casino', 'casino', 'the tables', 'tables', 'gaming floor']],
];

const GAME_WORDS: [string, string[]][] = [
  ['craps', ['craps', 'dice', 'crabs']],
  ['roulette', ['roulette', 'the wheel', 'rule it']],
  ['blackjack', ['blackjack', 'twentyone', 'black jack']],
  ['poker', ['poker', 'holdem', 'texas holdem']],
  ['slots', ['slots', 'slot machines', 'slot machine', 'the pigs', 'piggy']],
  ['bowling', ['bowling']],
  ['arcade', ['arcade', 'air hockey', 'skee ball']],
  ['baccarat', ['baccarat']],
];

/** People you might name (cast ids). */
const PERSON_WORDS: [string, string[]][] = [
  ['vinnie', ['vinnie', 'vinny']],
  ['dale', ['dale']],
  ['marcus', ['marcus']],
  ['reggie', ['reggie', 'reginald']],
  ['tommy', ['tommy']],
  ['sal', ['sal']],
  ['margo', ['margo']],
  ['priya', ['priya']],
  ['destiny', ['destiny']],
  ['eleanor', ['eleanor']],
  ['kayla', ['kayla']],
  ['rosa', ['rosa']],
  ['crew_rocco', ['rocco']],
  ['crew_dev', ['dev']],
  ['crew_mikey', ['mikey', 'mike']],
  ['nixie', ['nixie vale', 'nixie', 'nixy', 'nixi', 'nicksy', 'nicky', 'nikki']],
  ['dj', ['the dj', 'dj', 'deejay']],
  ['bartender', ['gia']],
  ['croupier', ['laurent']],
  ['stickman', ['benny']],
  ['dealer', ['grace']],
  ['waitress', ['mia']],
  ['waiter', ['theo']],
  ['desk_elena', ['elena']],
  ['desk_marco', ['marco']],
];

/** Plain drink words that aren't menu names (still a drink slot). */
const DRINK_PLAIN = ['vodka', 'rum', 'gin', 'wine', 'red wine', 'white wine', 'cosmo', 'cosmopolitan', 'mai tai', 'long island', 'long island iced tea', 'old fashioned', 'manhattan', 'whiskey sour', 'mimosa', 'sangria', 'soda', 'coke', 'cola', 'sprite', 'lemonade', 'iced tea', 'coffee', 'juice', 'red bull', 'tonic', 'vodka soda', 'vodka tonic', 'gin and tonic', 'rum and coke', 'jack and coke', 'tequila'];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, grand: 1000,
};

/** First names people say ("I'm Chris": a bare "I'm ___" only counts for a name on this list). */
export const FIRST_NAMES = (
  'aaron adam alex alexa alice allison amanda amber amy andrea andrew angela anna anthony ashley austin ben benjamin beth bill bob brad brandon brian brittany bruce caleb carlos carol carter casey charles charlie chris christian christina christine christopher cindy claire cody colin connor craig dan daniel danny dave david dean derek diana diane donna doug drew dylan ed eddie edward elizabeth ellie emily emma eric erin ethan eva evan frank gabe gary george grace greg hannah harry heather henry ian isaac jack jackie jacob jake james jamie jane jason jay jeff jen jenna jennifer jenny jeremy jerry jess jessica jim jimmy joe joel john johnny jon jordan jose josh joshua julia julie justin karen kate katie kelly ken kevin kim kyle laura lauren leo liam lily linda lisa logan lucas luke maria mark mary matt matthew max megan melissa michael michelle mike molly monica nancy natalie nate nathan nick nicole noah olivia oscar owen pam pat patrick paul peter phil rachel ray rebecca rick rob robert ryan sam samantha sara sarah scott sean sophia stephanie steve steven sue susan taylor tim tina todd tom tony tyler victor will william zach zoe'
).split(' ');
const NAME_SET = new Set(FIRST_NAMES);

/** Words that are never a name ("call me crazy", "my name is not important"). */
const NOT_NAME = new Set(
  'a an the not so very just really here there back from going gonna done good fine great okay ok sure sorry tired drunk lost hungry bored crazy happy sad new old ready in out up down on off with your you me my it that this what who is am are was being being nobody somebody someone something nothing everything everyone well alright like kind sort totally about'.split(
    ' ',
  ),
);

// ---------------------------------------------------------------------------
// The intents
// ---------------------------------------------------------------------------

/** Something that really happens when they understand you (dialogue.ts wires these to the game's hooks). */
export type TalkAction = 'order' | 'another' | 'water' | 'point' | 'toast' | 'selfie' | 'highfive' | 'dance' | 'makeWay' | 'security' | 'provoke';

export interface IntentDef {
  id: string;
  /** keywords.ts's kind it belongs to (its body language and the older lines that fit), if any. */
  kind?: NearKind;
  /** Example phrasings ("|"-separated; slots as <place> etc.). */
  say: string;
  /** Body language (else the kind's, else a nod). */
  gesture?: NearGesture;
  act?: TalkAction;
  /** A slot it's about: required ones (`need`) score much lower without it. */
  slot?: SlotKind;
  need?: boolean;
  /** Said in the negative it still means this (its examples carry the "not"): don't block on negation. */
  negOk?: boolean;
  /** Scores a little lower or higher than its words alone (a tie-break between near twins). */
  bias?: number;
  /** Little words ("yeah", "wait", "damn"): only answered when plainly said to them (nearlisten.ts). */
  weak?: boolean;
}

/**
 * About 110 intents that fit the night: small talk, the party, drinks, the
 * games, directions, compliments and teasing, jokes, flirting, photos, high
 * fives, dancing, your buzz, fighting talk, security, goodbyes and the rest.
 */
export const INTENTS: IntentDef[] = [
  // --- Hellos, names, small talk -------------------------------------------------------------
  { id: 'greet', kind: 'greet', say: 'hi|hey|hello|hello there|hi there|hey there|howdy|yo|hiya|good evening|evening|good morning|good afternoon|what is up|whats up|sup|wassup|hey what is up|hey <person>|hi <person>|hello <person>|what is happening|what is good|greetings|hola|aloha|hey hey|hey you|well hello' },
  { id: 'how_are_you', kind: 'how', say: 'how are you|how are you doing|how you doing|how is it going|how is your night|how is your night going|how are things|how have you been|you good|you alright|you okay|how is everything|how is your evening|how do you feel|how are you holding up|how is vegas treating you|how is the night treating you|you doing okay|how about you|and you' },
  { id: 'ask_luck', kind: 'how', say: 'are you winning|you winning|any luck|are you up|how is your luck|how much are you up|are you lucky tonight|winning anything|how are the tables treating you|are you having any luck|did you win' },
  { id: 'ask_name', kind: 'name', say: 'what is your name|who are you|what do i call you|what should i call you|i did not catch your name|i forgot your name|your name again|what is your name again|and you are|introduce yourself|tell me your name|who am i talking to|what do people call you|have we met' },
  { id: 'tell_name', say: 'my name is <name>|i am <name>|call me <name>|name is <name>|the name is <name>|it is <name>|this is <name>|i am <name> by the way|hi i am <name>|hey i am <name>|you can call me <name>|everybody calls me <name>', slot: 'name', need: true, gesture: 'nod', bias: 0.05 },
  { id: 'nice_to_meet', kind: 'greet', say: 'nice to meet you|pleased to meet you|good to meet you|great to meet you|pleasure to meet you|pleasure|nice meeting you|lovely to meet you|the pleasure is mine', gesture: 'nod' },
  { id: 'ask_from', say: 'where are you from|where you from|are you from around here|where is home|where is home for you|are you local|do you live here|are you from here|are you from vegas|where did you come from|where do you live|what brings you to vegas|what brings you here', gesture: 'nod' },
  { id: 'tell_from', say: 'i am from <from>|we are from <from>|i came from <from>|i flew in from <from>|i live in <from>|i am visiting from <from>|we came from <from>|originally from <from>|i drove in from <from>', slot: 'from', need: true, gesture: 'nod' },
  { id: 'ask_fun', say: 'are you having fun|having fun|you having fun|are you having a good time|having a good night|enjoying yourself|are you enjoying yourself|are you enjoying the party|good night so far|having a blast|is it fun', gesture: 'nod' },
  { id: 'ask_good_here', say: 'what is good here|what do you recommend|what should i do|what is fun around here|what is there to do|anything fun to do|what is the best thing here|what should i check out|what is worth doing|any recommendations|where is the fun|what is the move|what would you recommend|what would you recommend doing', gesture: 'point' },
  { id: 'ask_job', say: 'what do you do|do you work here|how long have you worked here|do you like your job|is this your job|what is your job|are you working|are you on break|when do you get off|how long is your shift|long shift', gesture: 'nod' },
  { id: 'ask_first_time', say: 'is this your first time in vegas|first time here|first time in vegas|do you come here a lot|have you been here before|are you a regular|been here long|how long have you been here|how long are you in town', gesture: 'nod' },
  { id: 'tell_first_time', say: 'it is my first time in vegas|first time in vegas|my first time here|i have never been here|i just got here|we just got here|i just arrived|just landed|this is my first time', gesture: 'cheer', bias: -0.03 },
  { id: 'ask_remember', say: 'do you remember me|remember me|what is my name|do you know my name|do you know who i am|you remember my name|have we met before|did you forget me|you forgot me|do you recognize me|you remember me', gesture: 'nod', bias: 0.04 },
  { id: 'ask_staying', say: 'are you staying here|are you staying at the hotel|which room are you in|where are you staying|you staying here|is this your hotel|nice hotel', gesture: 'nod' },
  { id: 'tell_birthday', say: 'it is my birthday|today is my birthday|it is my birthday today|birthday boy|birthday girl|i am celebrating my birthday|it is my friends birthday|i am turning <number>|i turn <number> today|i am <number> today', gesture: 'cheer' },
  { id: 'tell_bachelor', say: 'it is my bachelor party|bachelor party|we are here for a bachelor party|bachelorette party|i am getting married|i am the groom|i am the bride|my buddy is getting married|last night of freedom', gesture: 'cheer' },
  { id: 'ask_time', say: 'what time is it|do you have the time|how late is it|is it late|what is the time|is it midnight yet|how late does it go|when does it close|what time does it close', gesture: 'nod' },
  { id: 'tell_tired', weak: true, say: 'i am tired|i am exhausted|i am so tired|long day|i need sleep|i need a nap|i could sleep|i am beat|i am wiped|so sleepy|i am sleepy|i am dead', gesture: 'nod' },
  { id: 'tell_good', weak: true, say: 'i am good|i am great|doing great|doing good|i am doing well|having a blast|i am having a great time|i am having fun|not bad|pretty good|can not complain|living the dream|never better|i am awesome|best night ever|i am fine thanks', gesture: 'nod', negOk: true, bias: -0.05 },
  { id: 'tell_bad', say: 'not great|i am not great|rough night|bad night|i am sad|not so good|i am not doing well|i have had better nights|terrible night|i am miserable|worst night ever|i am having a bad night|not good|it has been rough|it has been a rough one', gesture: 'nod', negOk: true },
  { id: 'tell_bored', weak: true, say: 'i am bored|this is boring|so boring|nothing to do|i am so bored|this is dead|it is dead in here|there is nothing to do|i am bored out of my mind', gesture: 'nod' },
  { id: 'what_doing', say: 'what are you doing|what are you up to|whatcha doing|what are you doing here|what you up to|what is going on|what is going on here|what is happening here|what is the occasion', gesture: 'nod' },
  { id: 'ask_alone', say: 'are you here alone|who are you with|where are your friends|are you by yourself|you here with anyone|who did you come with|are you with someone|where is your group', gesture: 'nod' },
  { id: 'ask_opinion', weak: true, say: 'what do you think|what is your opinion|do you like it|what do you think of this place|do you like vegas|how do you like vegas|do you like it here|is it good|is it worth it', gesture: 'nod' },
  { id: 'tell_about_self', weak: true, say: 'i am a teacher|i work in tech|i am an accountant|i am a nurse|i do sales|i am in town for work|i am a student|i work in finance|i am an engineer|i am a lawyer', gesture: 'nod' },
  { id: 'ask_story', say: 'tell me a story|tell me something|tell me about yourself|what is your story|what is your deal|tell me something interesting|any good stories|what is the craziest thing you have seen|tell me about vegas', gesture: 'laugh' },
  // --- The party, the DJ, the music ----------------------------------------------------------
  { id: 'love_song', kind: 'party', say: 'i love this song|love this song|this song is fire|what a banger|this is a banger|great song|this is my jam|this is my song|this song slaps|good music|great music|this song is great|i love this track|the music is great|nice music|love the music', gesture: 'cheer' },
  { id: 'what_song', kind: 'party', say: 'what song is this|who sings this|what is this song|what is playing|what is this track|who is this|what is this music|do you know this song|what song is playing|name of this song', gesture: 'nod', bias: 0.04 },
  { id: 'turn_up', kind: 'party', say: 'turn it up|louder|crank it up|turn up the music|pump it up|turn the music up|make it louder|play it louder|turn up|volume up|bass', gesture: 'cheer' },
  { id: 'turn_down', say: 'turn it down|it is too loud|too loud|it is so loud|i can not hear you|i can not hear anything|it is loud in here|the music is too loud|my ears|so loud', gesture: 'nod', bias: 0.03 },
  { id: 'when_nixie', kind: 'party', say: 'where is nixie playing|where is nixie|where does nixie play|where is the show|where is the concert|when is nixie on|when does nixie play|when does the show start|what time is the show|what time is nixie playing|is nixie playing tonight|when is the concert|when does she go on|when is the show|is the show tonight|is nixie on yet|how long until the show|when does nixie start', gesture: 'point', bias: 0.06 },
  { id: 'who_playing', kind: 'party', say: 'who is playing tonight|who is the dj|who is performing|who is nixie|who is on stage|who is the singer|who is that on stage|who is headlining|who is the band|is there a show tonight', gesture: 'point', bias: 0.03 },
  { id: 'love_nixie', kind: 'party', say: 'i love nixie|nixie is amazing|she is amazing|she is incredible|best singer ever|your show is amazing|you are amazing|i love your music|i am a huge fan|i am your biggest fan|great show|amazing show|you were amazing|loved the show|what a voice|you sound amazing', gesture: 'cheer' },
  { id: 'lets_dance', kind: 'party', say: 'let us dance|want to dance|dance with me|come dance|shall we dance|do you dance|can you dance|let us hit the dance floor|show me your moves|dance party|i want to dance|you dance', gesture: 'cheer', act: 'dance', bias: 0.03 },
  { id: 'lets_party', kind: 'party', say: 'let us party|let us go|woo|woohoo|party time|let us get this party started|this party is crazy|party|let us get crazy|let us rage|turn up|let us get lit|it is going down|this is lit', gesture: 'cheer' },
  { id: 'great_party', kind: 'party', say: 'great party|this party is amazing|love this place|this place is awesome|this place is amazing|best party ever|this is incredible|what a night|this is the best|this place is insane|this is unreal|i love vegas|vegas baby|what a vibe|great vibe|the vibes are great', gesture: 'cheer' },
  { id: 'request_song', kind: 'party', say: 'play some <from>|can you play something|play my song|can i make a request|take a request|play something else|play something good|change the song|next song|play another one|encore|one more song', gesture: 'nod' },
  { id: 'lets_swim', say: 'let us go swimming|is the pool open|want to jump in the pool|let us go in the pool|can i swim|pool time|jump in|let us hit the pool|cannonball', gesture: 'cheer' },
  // --- Drinks ------------------------------------------------------------------------------
  { id: 'order_drink', say: 'can i get a <drink>|i will have a <drink>|give me a <drink>|one <drink> please|a <drink> please|<drink> please|i want a <drink>|i would like a <drink>|can i have a <drink>|make me a <drink>|let me get a <drink>|how about a <drink>|i will take a <drink>|<drink>|two <drink>|get me a <drink>|could i get a <drink>|i will do a <drink>', slot: 'drink', need: true, gesture: 'nod', act: 'order', bias: 0.06 },
  { id: 'order_generic', say: 'can i get a drink|i need a drink|i want a drink|drink please|let us get a drink|get me a drink|i could use a drink|i am thirsty|something to drink|pour me something|what are you pouring|can i order|can i order a drink|i would like to order|surprise me|make me something good|whatever you recommend', gesture: 'nod', bias: 0.02 },
  { id: 'another', say: 'another one|same again|one more|another round|hit me again|refill|give me another|i will have another|the same|same thing|another drink|can i get another|another please|one more please|again|keep them coming|make it two', gesture: 'nod', act: 'another', bias: 0.03 },
  { id: 'make_strong', say: 'what is the strongest thing you have|what is your strongest drink|something strong|make it strong|make it a double|extra strong|heavy pour|double shot|make it stiff|strong one|easy on the ice|go heavy|do not be shy with it|a double|top shelf|the good stuff', gesture: 'laugh' },
  { id: 'want_water', say: 'can i get a water|i need water|water please|glass of water|can i have some water|some water|just water|a water|i should drink water|water|i need some water|bottle of water|hydrate', gesture: 'nod', act: 'water', bias: 0.08 },
  { id: 'menu', say: 'what do you have|what is on the menu|what drinks do you have|what is good to drink|recommend a drink|what do you recommend to drink|what is your best drink|what is the house special|what is popular|what is your specialty|what cocktails do you have|what beers do you have|do you have a menu|what is the special', gesture: 'point', bias: 0.03 },
  { id: 'buy_you_drink', kind: 'flirt', say: 'can i buy you a drink|let me buy you a drink|let me get you a drink|drinks on me|this one is on me|i got this round|next round is on me|want a drink|do you want a drink|can i get you anything|have a drink with me|join me for a drink', gesture: 'laugh' },
  { id: 'cheers', kind: 'cheers', say: 'cheers|bottoms up|to vegas|a toast|here is to us|here is to you|salud|salute|let us toast|toast|clink|drink up|chin chin|to the best night ever|to tonight|here is to tonight|here is to a great night|to a great night|here is to the night|skol|prost', gesture: 'toast', act: 'toast' },
  { id: 'shots', kind: 'cheers', say: 'shots|let us do shots|shots shots shots|tequila shots|shot time|let us take shots|who wants shots|round of shots|let us do a shot|shots for everyone', gesture: 'toast', act: 'toast' },
  { id: 'tab', say: 'put it on my tab|how much do i owe you|can i pay|check please|start a tab|close my tab|what do i owe|how much is that|how much|is it free|put it on my room|charge it to my room|can i pay with card', gesture: 'nod' },
  { id: 'tip', say: 'keep the change|here is a tip|this is for you|that is for you|a little something for you|thanks for the drink|you earned it|here you go|great service', kind: 'thanks', gesture: 'nod' },
  // --- The casino ----------------------------------------------------------------------------
  { id: 'how_play', say: 'rules|the rules|what are the rules here|when should i hit|should i hit|should i stand|when do i stand|how do i split|how do i fold|how do i check|how do i raise|how do i place a bet|how do the slots work|how does the wheel work|how do i play at the tables|how do i play <game>|how does <game> work|teach me <game>|what are the rules of <game>|explain <game>|how do you play <game>|how do i play|what are the rules|teach me how to play|how does this work|how does this game work|can you teach me|how do i bet|how do i win at <game>|i do not know how to play <game>|show me how to play', slot: 'game', gesture: 'nod', bias: 0.03 },
  { id: 'whats_hot', kind: 'gamble', say: 'what is hot|which table is hot|where is the action|which game should i play|what are the best odds|what should i play|which game is best|what game is lucky|any hot tables|is the table hot|where should i play|what is paying|which slots pay|is <game> hot', gesture: 'point', bias: 0.02 },
  { id: 'i_won', kind: 'gamble', say: 'i won|i just won|i hit the jackpot|i am up|i am winning|big win|i won big|we won|i am on a roll|i am on fire|i just hit|i hit big|check it out i won|i won a thousand|i won <number>|i am up <number>|i doubled my money|jackpot', gesture: 'cheer', bias: 0.02 },
  { id: 'i_lost', kind: 'gamble', say: 'i lost|i lost everything|i am broke|i am down|i lost all my money|bad luck|i just lost|i keep losing|i lost <number>|i am down <number>|the house took everything|i am busted|i lost my shirt|cleaned me out|i blew it|i am out of money|i got wiped out', gesture: 'nod', negOk: false },
  { id: 'lend_money', say: 'can you lend me money|spot me|can i borrow some chips|give me money|loan me a hundred|lend me <number>|can you spot me|can i borrow some money|i need money|can i have some chips|got any chips|spare some change|can you cover me|front me some cash|lend me some chips', gesture: 'laugh', bias: 0.03 },
  { id: 'tips_advice', kind: 'gamble', say: 'what is the best game|what is the best game to play|what game should i play|which game should i play|which game is best|what should i play|what should i bet on|what should i bet|how do i win more|any tips|give me some advice|what is the strategy|how do i win|any secrets|any advice|what is the trick|give me a tip|how do i beat the house|what is your strategy|got any tips|tips for <game>|best strategy', gesture: 'nod', bias: 0.03 },
  // A bet called to the craps dealers with a chip tossed into the middle (rules/crapscalls.ts reads which; craps/calldesk.ts books it).
  { id: 'craps_bet', kind: 'gamble', say: 'place the <number>|place <number>|hard <number>|the hard <number>|<number> the hard way|hardway <number>|yo eleven|yo leven|any seven|any craps|horn bet|on the horn|the horn|the hardways|all the hardways|in the field|field bet|come bet|c and e|craps and eleven|big red|boxcars|snake eyes|ace deuce|big six|big eight|place the six|place the eight|hard eight|hard ten', slot: 'number', gesture: 'nod', bias: -0.02 },
  { id: 'lets_play', kind: 'gamble', say: 'let us play|let us gamble|feeling lucky|i feel lucky|let it ride|all in|hit me|double down|come on seven|roll the dice|place your bets|let us win some money|deal me in|want to play|let us hit the tables|let us play <game>|i am feeling lucky|big money|baby needs new shoes', gesture: 'cheer' },
  { id: 'cash_chips', say: 'where do i get chips|i need chips|how do i buy chips|how do i cash out|i want to cash out|where do i cash in|buy in|can i buy in|change please|color me up|how much is the minimum|what is the minimum bet|table minimum', gesture: 'point' },
  { id: 'rigged', kind: 'gamble', say: 'is this rigged|this game is rigged|the house always wins|it is rigged|the odds are terrible|this is a scam|the machine is cheating|the dealer is cheating|can i count cards|is card counting allowed', gesture: 'laugh' },
  // --- Directions ----------------------------------------------------------------------------
  { id: 'where', kind: 'where', say: 'i want to go bowling|let us go bowling|let us go see the <place>|where can i get a drink|where do i get a drink|where can i get a <drink>|where is the <place>|where is <place>|how do i get to the <place>|which way to the <place>|i am looking for the <place>|where can i find the <place>|where are the <place>|take me to the <place>|show me the <place>|point me to the <place>|where do i find the <place>|is there a <place>|is there a <place> around here|i need the <place>|i need to find the <place>|how do i find the <place>|where would the <place> be|which way is the <place>|where can i <place>|directions to the <place>|where is a good <place>|where do i <place>|can you take me to the <place>|<place>', slot: 'place', need: true, gesture: 'point', act: 'point', bias: 0.04 },
  { id: 'lost', say: 'i am lost|i do not know where i am|i can not find anything|help me find my way|i am turned around|i got lost|which way do i go|where am i|i am so lost|this place is a maze|how do i get out of here|where do i go', gesture: 'point', act: 'point', bias: 0.02 },
  { id: 'need_bathroom', kind: 'where', say: 'i need to pee|i have to pee|i need the bathroom|i have to go to the bathroom|nature calls|i need to use the bathroom|i gotta go|i really have to go|i need to go to the restroom|i need a restroom', gesture: 'point', act: 'point', bias: 0.03 },
  { id: 'hungry', kind: 'where', say: 'i am hungry|i am starving|where can i get food|where can i eat|what is good to eat|i need food|i could eat|i want pizza|where is the food|anything to eat around here|i need a snack|where should i eat', gesture: 'point', act: 'point' },
  { id: 'check_in', say: 'id like to check in|i would like to check in please|i need to check in|i would like to check in|i want to check in|check in|checking in|check in please|can i check in|i am here to check in|key card|my key card|room key|can i get my room|i have a reservation|can i get my key|can i have my key card|do you have my room|is my room ready|i am here for my key|i have a booking|my reservation|room key please|where is my key|where do i check in|how do i check in|my key card does not work|i lost my key|i need a room|can i get a room|i need a new key|my room key is broken|check out|i want to check out|i want an upgrade|room upgrade', gesture: 'point', act: 'point', bias: 0.03 },
  // --- Compliments, jokes, flirting, teasing -------------------------------------------------
  { id: 'compliment', kind: 'compliment', say: 'nice suit|nice outfit|looking good|love your shoes|you look amazing|great dress|nice hat|love your hat|you have great style|nice jacket|cool shirt|sharp suit|i like your style|great outfit|you look sharp|love the look|you clean up nice|nice shoes|you look great|great hair|nice watch|love your dress', gesture: 'nod' },
  { id: 'compliment_person', kind: 'compliment', say: 'you are awesome|you are the best|you are funny|you are cool|you are hilarious|you are a legend|you are great|you are so nice|you are sweet|i like you|you are a good guy|you are fun|you are a star|you rock|you are a gem|you are so kind', gesture: 'nod' },
  { id: 'laugh', kind: 'laugh', say: 'haha|ha ha|lol|that is funny|that is hilarious|good one|you crack me up|so funny|very funny|hilarious|nice one|ha|hahaha|lmao|you are killing me|i am dying|stop it', gesture: 'laugh' },
  { id: 'joke_req', say: 'tell me a joke|say something funny|know any jokes|make me laugh|got any jokes|tell me another joke|do you know any jokes|another joke|tell me a funny story|be funny|you got a joke', gesture: 'laugh', bias: 0.05 },
  { id: 'flirt', kind: 'flirt', say: 'you are cute|are you single|what is your number|come here often|you are hot|can i get your number|you are beautiful|you are gorgeous|you have beautiful eyes|are you seeing anyone|you are my type|you are pretty|marry me|did it hurt when you fell|do you have a boyfriend|do you have a girlfriend|you are sexy', gesture: 'laugh' },
  { id: 'flirt_date', kind: 'flirt', say: 'want to get out of here|go out with me|be my date|let us get out of here|want to go somewhere|what are you doing later|are you free later|dinner with me|come to my room|what time do you get off|want to hang out later|let me take you out', gesture: 'laugh' },
  { id: 'tease', weak: true, kind: 'laugh', say: 'nice try|you wish|yeah right|sure you did|whatever|as if|oh please|you are full of it|i do not believe you|prove it|no you are not|you are lying|liar|get out of here|shut the front door', gesture: 'laugh' },
  // --- Photos, high fives, hugs ---------------------------------------------------------------
  { id: 'selfie', say: 'let us take a selfie|take a picture with me|can i get a photo|picture time|say cheese|selfie|let us take a picture|can i take a picture|photo|take my picture|can you take a picture of me|picture please|smile for the camera|get in the picture|group photo|let us get a photo', gesture: 'cheer', act: 'selfie', bias: 0.03 },
  { id: 'highfive', say: 'high five|up top|give me five|fist bump|pound it|dap me up|give me some skin|bump it|gimme five|up high|down low|put it there|give me a high five|knuckles', gesture: 'cheer', act: 'highfive', bias: 0.03 },
  { id: 'hug', say: 'give me a hug|hug|bring it in|bring it in for a hug|can i get a hug|i need a hug|come here you|group hug|i love you|love you man|i love you guys|you are my best friend|best friends', gesture: 'cheer' },
  // --- Your buzz -----------------------------------------------------------------------------
  { id: 'drunk', say: 'how do i sober up|how do i sober up fast|i need to sober up|i am drunk|i am wasted|i am so drunk|everything is spinning|i am hammered|i am tipsy|i am buzzed|i am feeling it|i have had too much|i think i am drunk|i am trashed|the room is spinning|i am smashed|how drunk am i|am i drunk|i had too many', gesture: 'laugh', bias: 0.03 },
  { id: 'sick', say: 'i feel sick|i am going to throw up|i think i am going to be sick|i need to puke|i am going to puke|i do not feel good|i feel terrible|my stomach hurts|i am going to hurl|i feel awful|i need to sit down', gesture: 'gasp', bias: 0.02 },
  { id: 'smoke', say: 'got a light|can i smoke here|do you have a cigarette|where can i smoke|is there a smoking area|can i vape here|cigarette', gesture: 'nod' },
  // --- Agreeing, disagreeing, little words ---------------------------------------------------
  { id: 'agree', weak: true, say: 'yeah i got it|i got it|got it|i already did|yes i did|already done|i did|yes please|sure why not|yeah let us do it|uhhuh|yeah|totally|exactly|for sure|right|true|i agree|absolutely|definitely|yes|yep|same|me too|you got it|of course|that is right|you are right|good point|fair enough|i know right|so true|amen|preach|facts|word|bet|no doubt|sure|okay|cool|nice', gesture: 'nod', negOk: true, bias: -0.06 },
  { id: 'disagree', weak: true, say: 'no i am good|nothing thanks|no thanks|no thank you|nothing for me|not right now|maybe later|i am all set|not yet|i have not|no i have not|not yet no|no way|nah|i do not think so|that is not true|you are wrong|no|nope|not really|i disagree|that is wrong|not at all|no chance|i doubt it|not me|absolutely not|no not really', gesture: 'nod', negOk: true, bias: -0.04 },
  { id: 'surprise', weak: true, say: 'wow|no way really|seriously|are you serious|oh my god|holy cow|really|get out|unbelievable|crazy|that is crazy|that is insane|wait what|for real|no kidding|whoa|are you kidding me|you are kidding|you are joking|shut up really', gesture: 'gasp', bias: -0.04 },
  { id: 'repeat', weak: true, say: 'what|huh|say that again|sorry what|come again|pardon|what did you say|i did not hear you|can you repeat that|excuse me what|sorry i missed that|what was that|say again', gesture: 'nod', bias: -0.02 },
  { id: 'wait', weak: true, say: 'wait|hold on|one second|one sec|give me a minute|hang on|just a sec|wait a minute|wait for me|hold up|not yet|be right back|brb', gesture: 'nod', bias: -0.02 },
  { id: 'lets_go', weak: true, say: 'come on let us go|let us go come on|let us get going|let us go|come on|follow me|come with me|let us move|let us roll|this way|over here|let us bounce|let us head out|come over here|let us go somewhere else', gesture: 'nod', bias: -0.03 },
  { id: 'crew_plan', say: 'what is on the list|what is on our list|what is next on the list|what is next on our list|what are the goals|what are the goals tonight|what is the goal|what mission is next|what is our mission|what do we still have to do|what is left to do|what is left|what do we do next|what should we do next|where to now|what else do we have to do|what is the plan|what should we do|where to next|what next|what do we do now|where are we going|what are we doing tonight|where should we go|what now|what is next|any ideas', gesture: 'nod' },
  { id: 'ask_person', say: 'where is <person>|have you seen <person>|where did <person> go|do you know <person>|is <person> here|where are the guys|where is everyone|where did everybody go|have you seen my friends', slot: 'person', gesture: 'point', bias: 0.04 },
  { id: 'curse', weak: true, say: 'damn|shit|fuck|oh shit|holy shit|son of a bitch|god damn|what the hell|what the fuck|crap|dammit|fuck me|bullshit', gesture: 'gasp', bias: -0.04 },
  { id: 'calm_down', weak: true, say: 'relax|calm down|chill|chill out|take it easy|easy|no offense|my bad|i was joking|just kidding|i am kidding|no hard feelings|we are cool|it is all good|sorry man|i did not mean it|peace', gesture: 'nod', bias: -0.02 },
  { id: 'sorry', weak: true, say: 'sorry|i am sorry|my apologies|i apologize|oops|sorry about that|my mistake|forgive me|pardon me sorry', gesture: 'nod', bias: -0.03 },
  { id: 'ask_help', kind: 'help', say: 'can you help me|i need some help|could you help me|help me out|can i ask you something|can i ask you a question|quick question|i have a question|do you work here|excuse me can you help me', gesture: 'nod', bias: 0.02 },
  // --- The night itself: what the regulars, the staff and your crew know (reason.ts answers from their lines) ----
  { id: 'ask_luck_drinks', say: 'do drinks make me lucky|does drinking help|does drinking help my luck|do drinks help|how does luck work|how does the luck thing work|how does luck work here|how much luck do drinks give|how much luck do the drinks give|how many drinks is too many|how many drinks should i have|how many drinks can i have|what does drinking do|do i get luckier if i drink|does being drunk help|what happens if i drink too much|what happens after five drinks|is the water free|is water free|does the luck wear off|how do i get luckier|how do i get more luck|how do i get lucky|should i have another drink|should i drink more|is it lucky to drink', gesture: 'nod', bias: 0.04 },
  { id: 'ask_implosion', say: 'is this hotel closing|is the hotel closing down|is this hotel closing down|are they closing the hotel|what is happening to the building|what is going to happen to the building|why is this the last night|why is it the last night|when is the implosion|implosion|demolition|what is this about a demolition|when do they blow it up|when do they blow the place up|are they blowing it up|are they tearing this place down|are they really tearing this place down|what happens at first light|is the casino closing|why is it closing|is this place closing|when does the building come down|are they knocking it down|what happens tomorrow|why are they closing it', gesture: 'nod', bias: 0.04 },
  { id: 'ask_keycard', say: 'what is the key card for|what is the key card|what does the key card do|do i need a key card|do i need a key|how do i get a key card|where do i get a key card|where do we get the key card|my key card is not working|my key card does not work|why will the elevator not work|why does the elevator not work|why wont the elevator work|the elevator will not work|the elevator is not working|how do i use the elevator|how do the elevators work|i need my key card|i lost my key card|the lift will not go up|the elevator will not go up', gesture: 'nod', bias: 0.03 },
  { id: 'ask_bag', say: 'what floor|which floor|what floor is it|what floor is my room|what floor is the suite|what room am i in|what is my room number|which room is mine|what do i do with the bag|what do i do with my bag|where does the bag go|where does my bag go|what about my bag|where do i take my luggage|where do i take my bag|can my bag come up|can my bag come up with me|what is the bag for|where do i put my suitcase|where do i put my bag|my luggage|my suitcase|the bag|whose bag is this|where do i bring the bag|what about the luggage', gesture: 'point', bias: 0.03 },
  { id: 'ask_sim', say: 'are we in a simulation|is this a simulation|is this real|is any of this real|are you real|are you an npc|is this a video game|is this a game|do you think this is a video game|are you a robot|are you an ai|are you human|do you feel like someone is controlling you|is someone controlling you|do you ever feel like someone is controlling you|are we in the matrix|is this the matrix|none of this is real|do you know you are in a game|are you a computer|are you alive|do you dream|wake up', gesture: 'nod', bias: 0.03 },
  // --- Following up what was just said (reason.ts: about the last thing talked about) -------------------
  { id: 'why', weak: true, say: 'why|why not|how come|why is that|what for|why do you say that|but why|why though|why would i|why is that|why do you think that|what is it for|whats it for|what is that for|what for', gesture: 'nod', bias: -0.02 },
  { id: 'follow_where', weak: true, say: 'where at|where exactly|where is it|where is that|how do i get there|which way|where is that again|how do i find it|where do i go for that|where can i find it|where would that be|which way is it|where is it again|how do i get there from here', gesture: 'point', act: 'point', bias: 0.02 },
  { id: 'what_about', weak: true, say: 'what about <place>|how about <place>|and <place>|and the <place>|what about the <place>|how about the <place>|what about <game>|how about <game>|what about at <game>', slot: 'place', need: true, gesture: 'nod', bias: -0.02 },
  { id: 'tell_more', weak: true, say: 'tell me more|go on|like what|what else|and then|keep going|more|say more|explain|what do you mean|meaning what|such as|for example|and if i lose|what if i lose|what then', gesture: 'nod', bias: -0.02 },
  { id: 'how_much', weak: true, say: 'how much|how much is it|how much does it cost|how much does it pay|what does it pay|how many|how much do i get|how much does a number pay|what does a number pay|what are the odds|is it expensive|what does that cost|what does it cost', gesture: 'nod', bias: 0.03 },
  { id: 'tell_number', weak: true, say: '<number>|<number> drinks|like <number>|about <number>|maybe <number>|just <number>|only <number>|none|zero|not one|a couple|a few|too many|lots|a lot|just one|only one|<number> or <number>', slot: 'number', gesture: 'nod', bias: -0.05 },
  // --- Questions they can't answer -----------------------------------------------------------
  { id: 'ask_unknown', say: 'who is the president|who is president|what is the meaning of life|do you believe in god|who is going to win the game|what is the weather|what is the wifi password|what is the score|do you know the president|is it going to rain|what is two plus two|how old are you|what year is it|what is your favorite color|what is your favorite movie|what is your favorite song|what is your favorite animal|who won the game|who won the super bowl|how many floors are there|how many floors does this hotel have|how tall is this building|why is the sky blue|can you juggle|is there a gym|where is the gym|what is the capital of france|who built this place|how big is this place|do you have kids|are you married|what is your sign', gesture: 'nod' },
  // --- Older kinds (keywords.ts), kept as intents --------------------------------------------
  { id: 'insult', kind: 'insult', say: 'you suck|loser|you are ugly|you idiot|shut up|get lost|you are so annoying|nobody likes you|you are stupid|you are a loser|screw you|go away|leave me alone|you are boring|you are pathetic|get out of my face|you are an idiot|you are lame|you are dumb|you stink', gesture: 'frown', act: 'provoke', negOk: true },
  { id: 'fight_talk', kind: 'insult', say: 'want to fight|you want to fight|come at me|step outside|you want some|let us go outside|i will knock you out|let us fight|fight me|square up|put em up|i will kick your butt|you want a piece of me|bring it|what are you looking at|you looking at me|i will take you|meet me outside|let us take this outside', gesture: 'frown', act: 'provoke', bias: 0.03 },
  { id: 'bye', kind: 'bye', say: 'bye|goodbye|see you|see you later|catch you later|good night|goodnight|take care|later|i am out|got to go|i have to go|peace out|see you around|have a good night|enjoy your night|talk to you later|i am heading out|i am off|nice talking to you|so long|ciao|adios|later man', gesture: 'wave' },
  { id: 'thanks', kind: 'thanks', say: 'thanks|thank you|thank you so much|appreciate it|thanks a lot|much appreciated|cheers for that|thank you very much|thanks man|i owe you one|you are a lifesaver|grazie|merci|gracias', gesture: 'nod' },
  { id: 'conference', kind: 'conference', say: 'conference|keynote|the boss|expense report|networking|team building|the convention|trade show|my boss|business trip|work trip|company card|the meeting|breakout session|lanyard', gesture: 'laugh' },
  { id: 'security', kind: 'security', say: 'security|call security|get security|where is security|i need security|somebody call security|guards|police|call the cops', gesture: 'gasp', act: 'security' },
  { id: 'help', kind: 'help', say: 'help|help me|somebody help|i need help|help us|someone help me|anybody help', gesture: 'gasp', act: 'security' },
  { id: 'excuse', kind: 'excuse', say: 'excuse me|move|coming through|pardon me|out of the way|make way|move over|scoot over|let me through|can i get by|can i squeeze by|step aside|behind you|watch your back', gesture: 'step', act: 'makeWay' },
  { id: 'gamble', kind: 'gamble', say: 'jackpot|winner winner|high roller|baby needs a new pair of shoes|chicken dinner|show me the money|money money money|big money no whammies|let us make some money|let us win', gesture: 'cheer', bias: -0.02 },
];

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Almost nothing on their own (said around everything). */
const FILLER = new Set('um uh er erm hmm oh ah well like so okay ok hey yo man dude bro buddy pal guys please just really actually alright sir maam honey babe mate friend my friend unk then now look listen yeah'.split(' '));
/** Function words: they count, a little. */
const LIGHT = new Set(
  'the a an is am are was were be been being it its to of and or for in on at with by from this that these those there here do does did have has had can could would will should shall get got go going some any about up out into too also than as if but our their them they he she him her his us we'.split(' '),
);
const PRONOUN = new Set(['i', 'me', 'my', 'you', 'your', 'yours', 'mine', 'myself', 'yourself']);
/** Question words: they decide what kind of question it is. */
const ANCHOR = new Set(['where', 'how', 'who', 'what', 'why', 'when', 'which', 'whats']);

const NEGATORS = new Set(['not', 'never', 'no', 'nobody', 'nothing', 'without']);
const NO_EXEMPT = new Set(['way', 'idea', 'problem', 'worries', 'doubt', 'kidding', 'chance', 'offense', 'hard', 'more', 'big', 'joke', 'whammies']);
const BREAKS = new Set(['but', 'and', 'or', 'so', 'because', 'though', 'instead']);

function weightOf(w: string): number {
  if (w.startsWith('<')) return 1.2;
  if (ANCHOR.has(w)) return 1.3;
  if (FILLER.has(w)) return 0.12;
  if (PRONOUN.has(w)) return 0.45;
  if (LIGHT.has(w)) return 0.3;
  if (NEGATORS.has(w)) return 0.8;
  return 1;
}

/** Extra synonyms for talk (on top of replylex.ts SYNONYMS). */
const TALK_SYN: string[][] = [
  ['picture', 'photo', 'pic', 'snap', 'photograph', 'selfie', 'selfy'],
  ['song', 'track', 'tune', 'jam', 'banger'],
  ['loud', 'noisy'],
  ['drunk', 'wasted', 'hammered', 'smashed', 'trashed', 'plastered', 'sloshed', 'tipsy', 'buzzed', 'lit'],
  ['bathroom', 'restroom', 'toilet', 'loo', 'washroom'],
  ['hungry', 'starving', 'famished'],
  ['tired', 'exhausted', 'sleepy', 'beat', 'wiped'],
  ['joke', 'jokes', 'funny'],
  ['hilarious', 'funny'],
  ['money', 'cash', 'dough', 'bucks', 'dollars'],
  ['borrow', 'lend', 'loan', 'spot', 'front'],
  ['cute', 'hot', 'sexy', 'adorable'],
  ['party', 'rave', 'rager'],
  ['dance', 'dancing', 'boogie'],
  ['bye', 'goodbye', 'cya', 'ciao'],
  ['hi', 'hello', 'hey', 'howdy', 'hiya', 'heya', 'hay'],
  // ("Hi five" is a high five; "your awesome" is "you're awesome".)
  ['high', 'hi'],
  ['you', 'your', 'ya', 'ye', 'ur', 'u'],
  ['anyone', 'anybody', 'someone', 'somebody'],
  ['broke', 'busted', 'skint'],
  ['strong', 'stiff', 'heavy'],
  ['wow', 'whoa', 'woah'],
  ['sick', 'nauseous', 'queasy'],
  ['nixie', 'nixy', 'nixi', 'nicksy'],
];
const TALK_CANON = new Map<string, string>();
for (const g of TALK_SYN) for (const w of g) TALK_CANON.set(stem(w), g[0]);
const meaning = (w: string) => TALK_CANON.get(stem(w)) ?? TALK_CANON.get(w) ?? canonOf(w);

interface Tok {
  w: string;
  c: string;
  p: string;
  wt: number;
  neg: boolean;
  /** In an example: the slot it stands for (<place>). Heard: the slots covering it ("front desk" is a <place>). */
  slot?: SlotKind;
  slots?: SlotKind[];
}

/** Normalized words of what was heard ("[unk]" kept as a gap the recognizer couldn't place). */
function words(text: string): string[] {
  return normalize(text.replace(/\[unk\]/gi, ' unk ').replace(/<unk>/gi, ' unk '))
    .replace(/\b(uh huh|uh hum|mm hmm|mhm|mmhm|mm hm)\b/g, 'uhhuh')
    .split(' ')
    .filter((w) => w && w !== ',');
}

function mark(raw: string[]): Tok[] {
  const out: Tok[] = [];
  let scope = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    if (BREAKS.has(w)) scope = 0;
    const neg = scope > 0 && !NEGATORS.has(w) && weightOf(w) >= 0.45;
    out.push({ w, c: meaning(w), p: phonetic(w), wt: weightOf(w), neg });
    if (scope > 0 && weightOf(w) >= 1) scope--;
    if (w === 'not' || w === 'never' || w === 'without' || w === 'nothing') scope = 3;
    else if (w === 'no' && raw[i + 1] && !NO_EXEMPT.has(raw[i + 1])) scope = 2;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Slot finding
// ---------------------------------------------------------------------------

interface Phrase {
  words: string[];
  value: string;
}
const phrases = (list: [string, string[]][]): Phrase[] =>
  list
    .flatMap(([value, ps]) => ps.map((p) => ({ words: normalize(p).split(' '), value })))
    .sort((a, b) => b.words.length - a.words.length);

const PLACE_PHRASES = phrases(PLACE_WORDS);
const GAME_PHRASES = phrases(GAME_WORDS);
const PERSON_PHRASES = phrases(PERSON_WORDS);
/** (A bare "shot" or "shots" is a toast more often than an order: the shots intent has it.) */
const NOT_DRINK = new Set(['a shot', 'shot', 'shots', 'neat', 'on the rocks', 'hazy', 'tropical', 'something sweet', 'something frozen', 'something fruity', 'something bitter', 'something orange', 'something virgin', 'something tropical', 'something with coffee', 'something with coconut', 'something hoppy', 'something sparkling', 'something without alcohol', 'a cold one']);
const DRINK_PHRASES = phrases([...Object.entries(DRINK_ALIASES).map(([k, v]) => [k, [k, ...v].filter((x) => !NOT_DRINK.has(x))] as [string, string[]]), ...DRINK_PLAIN.map((d) => [d, [d]] as [string, string[]])]);

/** Two words alike enough for a slot phrase (a recognizer slip on a longer word). */
function slotSim(a: string, b: string): boolean {
  if (a === b) return true;
  if (a[0] !== b[0] && !(a.length >= 6 && b.length >= 6)) return false;
  if (stem(a) === stem(b)) return true;
  const short = Math.min(a.length, b.length);
  if (short >= 5) {
    const d = closeDistance(a, b, 3);
    const same = phonetic(a) === phonetic(b) && phonetic(a).length >= 3;
    // A slip of a letter on a long word, or a sound-alike that's close in spelling too ("lager" isn't "later").
    if (short >= 6 && d <= (short >= 8 ? 2 : 1)) return true;
    if (same && d <= Math.ceil(short / 3)) return true;
  }
  return false;
}

/** Every word in a slot phrase, and which of them each heard word is near enough to (cached: it never changes). */
let slotVocab: string[] | null = null;
const slotNear = new Map<string, Set<string>>();
/** Heard words that are never a slot, however close they sound ("oh crap" isn't the craps table). */
const NEVER_SLOT = new Set(['crap', 'damn', 'later', 'here', 'there']);
function nearSlotWords(w: string): Set<string> {
  let s = slotNear.get(w);
  if (s) return s;
  if (NEVER_SLOT.has(w)) return new Set();
  slotVocab ??= [...new Set([...DRINK_PHRASES, ...PLACE_PHRASES, ...GAME_PHRASES, ...PERSON_PHRASES].flatMap((p) => p.words))];
  s = new Set();
  for (const v of slotVocab) if (Math.abs(v.length - w.length) <= 2 && slotSim(v, w)) s.add(v);
  if (slotNear.size > 4000) slotNear.clear();
  slotNear.set(w, s);
  return s;
}

/** Slot words two heard words run together sound like ("self he" → selfie). Cached. */
const joinNear = new Map<string, Set<string>>();
function nearJoined(j: string): Set<string> {
  let s = joinNear.get(j);
  if (s) return s;
  slotVocab ??= [...new Set([...DRINK_PHRASES, ...PLACE_PHRASES, ...GAME_PHRASES, ...PERSON_PHRASES].flatMap((p) => p.words))];
  s = new Set();
  const pj = phonetic(j);
  for (const v of slotVocab) if (v.length >= 6 && (v === j || (closeDistance(j, v, 2) <= 2 && phonetic(v) === pj))) s.add(v);
  if (joinNear.size > 4000) joinNear.clear();
  joinNear.set(j, s);
  return s;
}

const hasSlot = (t: Tok, k: SlotKind) => !!t.slots?.includes(k);
const addSlot = (t: Tok, k: SlotKind) => (t.slots ??= []).push(k);

/** Finds the slot phrases in the words (longest first; each kind on its own), marking the tokens they cover. */
function findSlots(toks: Tok[], slots: Slots): void {
  const ws = toks.map((t) => t.w);
  const near = ws.map(nearSlotWords);
  const joined = ws.map((w, i) => (i + 1 < ws.length ? nearJoined(w + ws[i + 1]) : null));
  const take = (list: Phrase[], kind: SlotKind, set: (v: string) => void) => {
    for (const ph of list) {
      const n = ph.words.length;
      for (let i = 0; i + n <= ws.length; i++) {
        let ok = true;
        for (let j = 0; j < n && ok; j++) ok = near[i + j].has(ph.words[j]);
        if (ok) {
          for (let j = 0; j < n; j++) addSlot(toks[i + j], kind);
          set(ph.value);
          return;
        }
        // A run-together pair ("self he" for "selfie", "pinacolada"): the two heard words sound like it.
        if (n === 1 && joined[i]?.has(ph.words[0])) {
          {
            addSlot(toks[i], kind);
            addSlot(toks[i + 1], kind);
            set(ph.value);
            return;
          }
        }
      }
    }
  };
  take(DRINK_PHRASES, 'drink', (v) => (slots.drink = v));
  take(PLACE_PHRASES, 'place', (v) => (slots.place = v as TalkPlace));
  take(GAME_PHRASES, 'game', (v) => (slots.game = v));
  take(PERSON_PHRASES, 'person', (v) => (slots.person = v));
  for (let i = 0; i < toks.length; i++) {
    const n = NUMBER_WORDS[toks[i].w];
    if (n !== undefined) {
      slots.number = slots.number ?? n;
      addSlot(toks[i], 'number');
    }
  }
  // Your name: "my name is X", "call me X", "I'm X" (a known first name).
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const nameAt = (i: number, strict: boolean) => {
    const w = ws[i];
    if (!w || NOT_NAME.has(w) || w === 'unk' || w.length < 2) return false;
    if (strict && !NAME_SET.has(w)) return false;
    if (FILLER.has(w) || LIGHT.has(w) || PRONOUN.has(w) || ANCHOR.has(w)) return false;
    slots.name = cap(w);
    addSlot(toks[i], 'name');
    return true;
  };
  for (let i = 0; i < ws.length && !slots.name; i++) {
    if (ws[i] === 'name' && ws[i + 1] === 'is') nameAt(i + 2, false);
    else if (ws[i] === 'names' && ws[i - 1] === 'my') nameAt(i + 1, false);
    else if ((ws[i] === 'call' || ws[i] === 'calls') && ws[i + 1] === 'me') nameAt(i + 2, false);
    else if (ws[i] === 'i' && ws[i + 1] === 'am') nameAt(i + 2, true);
    else if ((ws[i] === 'it' || ws[i] === 'this') && ws[i + 1] === 'is' && i === 0) nameAt(i + 2, true);
  }
  // Where you're from: "from X" (one or two words that aren't function words).
  const plain = (w: string | undefined) => !!w && !LIGHT.has(w) && !PRONOUN.has(w) && !FILLER.has(w) && !ANCHOR.has(w) && !NEGATORS.has(w) && w !== 'unk';
  for (let i = 0; i < ws.length; i++) {
    if (ws[i] !== 'from' && !(ws[i] === 'in' && ws[i - 1] === 'live')) continue;
    const a = ws[i + 1];
    if (!plain(a)) continue;
    const b = plain(ws[i + 2]) ? ws[i + 2] : '';
    slots.from = [a, b].filter(Boolean).map(cap).join(' ');
    addSlot(toks[i + 1], 'from');
    if (b) addSlot(toks[i + 2], 'from');
    break;
  }
}

// ---------------------------------------------------------------------------
// Compiled examples and the index
// ---------------------------------------------------------------------------

interface Example {
  toks: Tok[];
  /** Total weight (for recall). */
  total: number;
  /** All its words are fillers ("hey", "yo man"): then each counts fully. */
  allFiller: boolean;
}
interface Compiled {
  def: IntentDef;
  examples: Example[];
}

let compiled: Compiled[] | null = null;
/** Meaning → the intents with an example using it (content words only). */
let index: Map<string, Set<number>> | null = null;
/** Phonetic key → meanings in the index (for sound-alike lookups). */
let byPhon: Map<string, string[]> | null = null;
/** Intents with no content word at all (always scored). */
let always: number[] = [];

function compile() {
  if (compiled) return;
  compiled = [];
  index = new Map();
  byPhon = new Map();
  always = [];
  INTENTS.forEach((def, i) => {
    const examples: Example[] = [];
    let indexed = false;
    for (const s of def.say.split('|')) {
      const raw = s
        .trim()
        .split(/\s+/)
        .flatMap((w) => (w.startsWith('<') ? [w] : normalize(w).split(' ')))
        .filter(Boolean);
      const toks = mark(raw);
      for (const t of toks) if (t.w.startsWith('<')) t.slot = t.w.slice(1, -1) as SlotKind;
      const allFiller = toks.every((t) => t.wt < 0.2);
      const total = toks.reduce((n, t) => n + (allFiller ? 1 : t.wt), 0);
      examples.push({ toks, total, allFiller });
      for (const t of toks) {
        if (t.slot || t.wt < 0.8) continue;
        indexed = true;
        let set = index!.get(t.c);
        if (!set) {
          set = new Set();
          index!.set(t.c, set);
          if (t.p.length >= 2) byPhon!.set(t.p, [...(byPhon!.get(t.p) ?? []), t.c]);
        }
        set.add(i);
      }
    }
    compiled!.push({ def, examples });
    if (!indexed || examples.some((e) => e.allFiller || e.toks.every((t) => t.slot || t.wt < 0.8))) always.push(i);
  });
}

/** The index meanings a heard word might be (itself, or a sound-alike / slip of a longer word). */
const fuzzyCache = new Map<string, string[]>();
function lookups(t: Tok): string[] {
  const hit = fuzzyCache.get(t.w);
  if (hit) return hit;
  const out = new Set<string>();
  if (index!.has(t.c)) out.add(t.c);
  if (t.w.length >= 4) {
    for (const c of byPhon!.get(t.p) ?? []) out.add(c);
    if (t.w.length >= 5)
      for (const c of index!.keys()) {
        if (Math.abs(c.length - t.c.length) > 2 || c[0] !== t.c[0]) continue;
        const max = t.c.length >= 8 ? 2 : 1;
        if (closeDistance(c, t.c, max) <= max) out.add(c);
      }
  }
  const res = [...out];
  if (fuzzyCache.size > 2000) fuzzyCache.clear();
  fuzzyCache.set(t.w, res);
  return res;
}

/** Levenshtein distance with adjacent swaps, giving up (returning max + 1) once it's over `max`. */
const rowA = new Int32Array(64),
  rowB = new Int32Array(64),
  rowC = new Int32Array(64);
export function closeDistance(a: string, b: string, max: number): number {
  const m = a.length,
    n = b.length;
  if (Math.abs(m - n) > max) return max + 1;
  if (m >= 63 || n >= 63) return editDistance(a, b);
  let prev2 = rowC,
    prev = rowA,
    cur = rowB;
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    let low = cur[0];
    for (let j = 1; j <= n; j++) {
      const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return prev[n];
}

/** Word-to-word similarity, cached (the same pairs come up again and again). */
const simMemo = new Map<string, number>();
function wordSim(ew: string, ep: string, uw: string, up: string): number {
  const short = Math.min(ew.length, uw.length);
  if (short < 4) return 0;
  const key = ew + ' ' + uw;
  const hit = simMemo.get(key);
  if (hit !== undefined) return hit;
  let v = 0;
  if (short === 4) v = ew[0] === uw[0] && closeDistance(ew, uw, 1) <= 1 ? 0.7 : 0;
  // (A sound-alike that's a short word only counts when it's close in spelling too: "thing" isn't "thanks".)
  else if (ep.length >= 3 && ep === up && (short >= 7 || closeDistance(ew, uw, 2) <= 2)) v = 0.85;
  else {
    const max = short >= 8 ? 2 : 1;
    if (closeDistance(stem(ew), stem(uw), max) <= max) v = 0.75;
  }
  if (simMemo.size > 50000) simMemo.clear();
  simMemo.set(key, v);
  return v;
}

/** How alike an example's word and a heard word are, 0..1. */
function sim(e: Tok, u: Tok): number {
  if (e.w === u.w || e.c === u.c) return 1;
  if (e.wt < 0.8 || u.wt < 0.8) return 0;
  return wordSim(e.w, e.p, u.w, u.p);
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export interface IntentHit {
  id: string;
  def: IntentDef;
  /** 0..1. */
  conf: number;
  slots: Slots;
  /** The alternative it was found in (normalized). */
  text: string;
  /** Words heard (not fillers): how much was said. */
  words: number;
  /** keywords.ts's kind for it, if its rules matched too. */
  rule?: NearKind;
  /** The runner-up (debugging, tests). */
  second?: { id: string; conf: number };
  /** The semantic vote's cosine for this intent, when there was one (meaning.ts). */
  semantic?: number;
}

const BETA2 = 1.4 * 1.4;

/** An example word's similarity to each heard word, then each heard pair (cached per utterance). */
type SimCache = Map<string, Float32Array>;
function simsOf(e: Tok, u: Tok[], pairs: Tok[], cache: SimCache): Float32Array {
  let a = cache.get(e.w);
  if (!a) {
    a = new Float32Array(u.length + pairs.length);
    for (let j = 0; j < u.length; j++) a[j] = sim(e, u[j]);
    if (e.wt >= 0.8) for (let j = 0; j < pairs.length; j++) a[u.length + j] = sim(e, pairs[j]) * 0.95;
    cache.set(e.w, a);
  }
  return a;
}

function scoreExample(ex: Example, u: Tok[], uTotal: number, pairs: Tok[], cache: SimCache): { s: number; negHit: boolean } {
  const used = new Array<number>(u.length).fill(0);
  let rec = 0;
  let negHit = false;
  let prevAt = -1,
    inOrder = 0,
    pairsN = 0;
  for (const e of ex.toks) {
    const w = ex.allFiller ? 1 : e.wt;
    let best = 0,
      at = -1,
      span = 1;
    if (e.slot) {
      for (let j = 0; j < u.length; j++)
        if (hasSlot(u[j], e.slot) && at < 0) {
          best = 1;
          at = j;
          span = 1;
          while (at + span < u.length && hasSlot(u[at + span], e.slot)) span++;
        }
    } else {
      const a = simsOf(e, u, pairs, cache);
      for (let j = 0; j < u.length; j++) {
        const v = a[j];
        // (Ties go to the first one after the last match: word order.)
        if (v > best || (v === best && v > 0 && j > prevAt && at <= prevAt)) (best = v), (at = j);
      }
      if (best < 1 && e.wt >= 0.8)
        for (let j = 0; j < pairs.length; j++) {
          const v = a[u.length + j];
          if (v > best) (best = v), (at = j), (span = 2);
        }
    }
    if (best > 0 && at >= 0) {
      rec += w * best;
      for (let k = 0; k < span; k++) used[at + k] = Math.max(used[at + k], best);
      if (prevAt >= 0) {
        pairsN++;
        if (at > prevAt) inOrder++;
      }
      prevAt = at;
      const ut = u[at];
      if (e.wt >= 0.45 && !e.slot && ut.neg !== e.neg) negHit = true;
      if (e.slot && ut.neg) negHit = true;
    }
  }
  if (rec <= 0) return { s: 0, negHit: false };
  let prec = 0;
  for (let j = 0; j < u.length; j++) prec += u[j].wt * used[j];
  const R = rec / ex.total;
  const P = uTotal > 0 ? Math.min(1, prec / uTotal) : 0;
  if (R <= 0 || P <= 0) return { s: 0, negHit };
  const f = ((1 + BETA2) * P * R) / (BETA2 * P + R);
  const order = pairsN ? inOrder / pairsN : 1;
  return { s: f * (0.88 + 0.12 * order), negHit };
}

/** Scores one alternative: every intent worth scoring, best first. */
function scoreAlt(alt: string): { hits: { i: number; s: number }[]; toks: Tok[]; slots: Slots; text: string } | null {
  const raw = words(alt);
  if (!raw.length) return null;
  const toks = mark(raw);
  const slots: Slots = {};
  findSlots(toks, slots);
  const u = toks;
  const uTotal = u.reduce((n, t) => n + t.wt, 0);
  if (uTotal <= 0) return null;
  const pairs: Tok[] = [];
  for (let i = 0; i + 1 < u.length; i++) {
    // (Index i is the pair of words i and i+1; two fillers run together mean nothing.)
    const w = u[i].w + u[i + 1].w;
    const filler = u[i].wt < 0.3 && u[i + 1].wt < 0.3;
    pairs.push({ w, c: filler ? '' : meaning(w), p: filler ? '' : phonetic(w), wt: filler ? 0.1 : 1, neg: u[i].neg || u[i + 1].neg });
  }
  // Which intents to score: the index (with sound-alikes and slips), the slots' intents, and the always ones.
  const cand = new Set<number>(always);
  for (const t of [...u, ...pairs]) {
    if (t.wt < 0.8 && !ANCHOR.has(t.w)) continue;
    for (const c of lookups(t)) for (const i of index!.get(c) ?? []) cand.add(i);
  }
  const haveSlots = new Set(u.flatMap((t) => t.slots ?? []));
  compiled!.forEach((c, i) => {
    if (c.def.slot && haveSlots.has(c.def.slot)) cand.add(i);
  });
  const hits: { i: number; s: number }[] = [];
  const cache: SimCache = new Map();
  for (const i of cand) {
    const c = compiled![i];
    let best = 0,
      neg = false;
    for (const ex of c.examples) {
      const r = scoreExample(ex, u, uTotal, pairs, cache);
      if (r.s > best) (best = r.s), (neg = r.negHit);
    }
    if (best <= 0) continue;
    if (neg && !c.def.negOk) best *= 0.3;
    if (c.def.slot && c.def.need && !haveSlots.has(c.def.slot)) best *= 0.55;
    best += c.def.bias ?? 0;
    // Your name said ("my name is Alex, what's yours?"): telling it comes first. Water is its own thing.
    if (c.def.id === 'tell_name' && slots.name) best += 0.12;
    if (c.def.id === 'order_drink' && slots.drink === 'Water') best -= 0.12;
    hits.push({ i, s: Math.max(0, Math.min(1, best)) });
  }
  hits.sort((a, b) => b.s - a.s);
  return { hits, toks, slots, text: raw.join(' ') };
}

/** The intent ids, for tests and tools. */
export const INTENT_IDS = INTENTS.map((d) => d.id);

/** How sure is sure: at or above this, an intent is acted on. */
export const CONFIDENT = 0.55;

/**
 * The best intent for what was heard (alternatives " | " each tried; the most
 * confident wins), or null if nothing scores at all.
 */
export function classify(heard: string): IntentHit | null {
  const kw = classifyWords(heard);
  return semanticVote ? fuseSemantic(kw, heard) : kw;
}

/** The keyword reading alone (no semantic vote): the fallback, and the baseline the eval compares against. */
export function classifyWords(heard: string): IntentHit | null {
  compile();
  let best: IntentHit | null = null;
  for (const alt of heard.split('|')) {
    if (!alt.trim()) continue;
    const r = scoreAlt(alt);
    if (!r) continue;
    const rule = keywordOf(alt)?.kind;
    // keywords.ts's rules: a strong hint for their kind (they're tuned for precision).
    if (rule) {
      for (const h of r.hits) if (compiled![h.i].def.kind === rule) h.s = Math.min(1, h.s + (h.s >= 0.3 ? 0.25 : 0.15));
      if (!r.hits.some((h) => compiled![h.i].def.kind === rule)) {
        const i = compiled!.findIndex((c) => c.def.id === (rule === 'name' ? 'ask_name' : rule === 'how' ? 'how_are_you' : rule === 'party' ? 'lets_party' : rule));
        if (i >= 0) r.hits.push({ i, s: 0.62 });
      }
      r.hits.sort((a, b) => b.s - a.s);
    }
    const top = r.hits[0];
    if (!top) continue;
    const def = compiled![top.i].def;
    const nWords = r.toks.filter((t) => t.wt >= 0.3 && t.w !== 'unk').length;
    // A runner-up of another kind close behind: less sure.
    const second = r.hits.find((h) => compiled![h.i].def.id !== def.id);
    let conf = top.s;
    if (second && second.s > top.s - 0.04 && (compiled![second.i].def.kind ?? second.i) !== (def.kind ?? top.i)) conf -= 0.05;
    const hit: IntentHit = { id: def.id, def, conf: Math.max(0, Math.min(1, conf)), slots: r.slots, text: r.text, words: nWords, ...(rule ? { rule } : {}), ...(second ? { second: { id: compiled![second.i].def.id, conf: second.s } } : {}) };
    if (!best || hit.conf > best.conf) best = hit;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Meaning (a sentence-embedding vote: meaning.ts)
// ---------------------------------------------------------------------------

/**
 * What a sentence-embedding model thinks was meant: intents ranked by the
 * cosine similarity of what was heard to their closest example (meaning.ts).
 */
export interface SemanticVote {
  /** Best first; one entry per intent (its best example), a handful at most. */
  ranked: { id: string; cos: number }[];
}

/**
 * How the vote and the keywords are combined (tuned with tools/meaning/eval.ts on
 * tests/heareval.ts; all-MiniLM-L6-v2 cosines: paraphrases ~0.6–0.9, unrelated ~0–0.3).
 */
export const SEMANTIC = {
  /** The vote alone is acted on at or above this (when the keywords aren't sure)... */
  act: 0.6,
  /** ...a little word (`weak`) needs this much more... */
  weakExtra: 0.08,
  /** ...and the runner-up of another intent at least this far behind. */
  margin: 0.03,
  /** The vote overrules sure keywords that disagree only this sure... */
  override: 0.74,
  /** ...and only keywords below this (strong keyword hits and keywords.ts's rules stand). */
  keywordFirm: 0.8,
  /** Nothing in the vote even this close: keywords below `doubt` are dropped (nonsense that shared a word). */
  none: 0.32,
  doubt: 0.68,
};

let semanticVote: ((text: string) => SemanticVote | null) | null = null;
/** Plug in (or out, with null) the semantic vote (meaning.ts, once its model is ready). */
export function setSemanticVote(f: ((text: string) => SemanticVote | null) | null) {
  semanticVote = f;
}

/** A hit for an intent the vote picked: its slots read from the words, its confidence from the cosine. */
function semanticHit(id: string, cos: number, heard: string, kw: IntentHit | null, second?: { id: string; conf: number }): IntentHit | null {
  compile();
  const def = INTENTS.find((d) => d.id === id);
  if (!def) return null;
  const alt = heard.split('|')[0];
  const r = scoreAlt(alt);
  const slots = r?.slots ?? {};
  // An intent that's about a slot ("can I get a <drink>") without one: not that.
  if (def.slot && def.need && !slots[def.slot]) return null;
  const conf = Math.min(0.95, CONFIDENT + 0.05 + (cos - SEMANTIC.act));
  const words = r ? r.toks.filter((t) => t.wt >= 0.3 && t.w !== 'unk').length : alt.trim().split(/\s+/).length;
  return { id, def, conf, slots, text: r?.text ?? alt.trim(), words, semantic: cos, ...(kw?.rule ? { rule: kw.rule } : {}), ...(second ? { second } : {}) };
}

/** The keywords' reading and the vote, combined (`SEMANTIC`): the vote fills in where the keywords aren't sure. */
export function fuseSemantic(kw: IntentHit | null, heard: string): IntentHit | null {
  const vote = semanticVote?.(heard.split('|')[0].trim());
  if (!vote || !vote.ranked.length) return kw;
  const [s1] = vote.ranked;
  const s2 = vote.ranked.find((v) => v.id !== s1.id);
  const def = INTENTS.find((d) => d.id === s1.id);
  const need = SEMANTIC.act + (def?.weak ? SEMANTIC.weakExtra : 0);
  const sure = s1.cos >= need && s1.cos - (s2?.cos ?? 0) >= SEMANTIC.margin;
  const kc = kw?.conf ?? 0;
  const second = s2 ? { id: s2.id, conf: s2.cos } : undefined;
  if (kw && kc >= CONFIDENT) {
    // Nothing like anything anyone says here, and the keywords only half sure: a shared word, not a meaning.
    // (A little word, "three", "where", needs the vote to be surer still: it's said in passing all the time.)
    if (s1.cos < SEMANTIC.none && kc < SEMANTIC.doubt + (kw.def.weak ? 0.2 : 0) && !kw.rule) return { ...kw, conf: Math.min(kc, CONFIDENT - 0.05), semantic: s1.cos };
    if (kw.id === s1.id || vote.ranked.slice(0, 2).some((v) => v.id === kw.id)) return { ...kw, conf: Math.max(kc, Math.min(0.95, kc + 0.05)), semantic: vote.ranked.find((v) => v.id === kw.id)?.cos };
    // keywords.ts's rules (tuned for precision) stand, unless the vote agrees with them and not with the intent picked.
    const ruleOk = !kw.rule || (def?.kind === kw.rule && kw.def.kind !== kw.rule);
    if (sure && s1.cos >= SEMANTIC.override && kc < SEMANTIC.keywordFirm && ruleOk) return semanticHit(s1.id, s1.cos, heard, kw, { id: kw.id, conf: kc }) ?? kw;
    return kw;
  }
  // (A rule of another kind than the vote's: the keywords' reading, however unsure.)
  if (kw?.rule && def?.kind !== kw.rule && kc >= CONFIDENT - 0.1) return kw;
  if (sure) return semanticHit(s1.id, s1.cos, heard, kw, second) ?? kw;
  return kw;
}

/** Every word the intents use (examples and slot phrases): the recognizer must know them (asrvocab.ts). */
export function intentWords(): string[] {
  const set = new Set<string>();
  const add = (s: string) => {
    for (const w of normalize(s).split(' ')) if (w && w !== ',' && !w.startsWith('<')) set.add(w);
  };
  for (const d of INTENTS) for (const s of d.say.split('|')) add(s.replace(/<[a-z]+>/g, ' '));
  for (const list of [PLACE_WORDS, GAME_WORDS, PERSON_WORDS]) for (const [, ps] of list) ps.forEach(add);
  for (const [k, v] of Object.entries(DRINK_ALIASES)) [k, ...v].forEach(add);
  DRINK_PLAIN.forEach(add);
  FIRST_NAMES.forEach(add);
  Object.keys(NUMBER_WORDS).forEach(add);
  return [...set];
}

/** Understand.ts's Place for a talk place (the older answers: smalltalk.ts STAFF_WHERE). */
export function legacyPlace(p: TalkPlace | undefined): Place | undefined {
  if (!p) return undefined;
  if (p === 'lobby' || p === 'desk' || p === 'room') return 'elevator';
  if (p === 'promenade') return 'food';
  if (p === 'stage') return 'pool';
  if (p === 'bowling' || p === 'exit' || p === 'casino') return undefined;
  return p;
}

/** keywords.ts's kind → the intent that stands for it (an older caller that only knows the kind). */
const KIND_INTENT: Record<NearKind, string> = {
  greet: 'greet',
  compliment: 'compliment',
  insult: 'insult',
  laugh: 'laugh',
  cheers: 'cheers',
  gamble: 'lets_play',
  party: 'lets_party',
  where: 'where',
  name: 'ask_name',
  how: 'how_are_you',
  flirt: 'flirt',
  bye: 'bye',
  thanks: 'thanks',
  conference: 'conference',
  security: 'security',
  help: 'help',
  excuse: 'excuse',
};

/** A sure hit for a kind (keywords.ts) or an intent id, when that's all a caller has. */
export function asIntent(kind: string, text = '', place?: Place): IntentHit | null {
  const id = KIND_INTENT[kind as NearKind] ?? kind;
  const def = INTENTS.find((d) => d.id === id);
  if (!def) return null;
  return { id, def, conf: 1, slots: place ? { place } : {}, text, words: text.split(/\s+/).filter(Boolean).length };
}
