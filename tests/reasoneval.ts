/**
 * The reasoning eval: what players really say to someone in VR (as the
 * recognizer hands it over: lower case, no punctuation, sound-alikes, dropped
 * words, "[unk]"), who they say it to, what came just before (their last line,
 * or your last question to them), and what the night looks like (the goals
 * left), with what counts as a good answer:
 *  - `intent`: the acceptable intents ("/"-separated; "*": any, it's the reply
 *    that matters; null: nothing confident, a clarifying or easy answer);
 *  - `re`: the reply must say something like this (its topic: blackjack rules,
 *    the way to the bar, "I don't know"...), `not`: and nothing like this (the
 *    wrong game's rules, a tip out of the blue);
 *  - `act`: or it may be an action instead of a line (the bartender pours).
 *
 * Lines must be recorded in the speaker's own voice (public/voices/index.json),
 * an Easter egg only where the talk invites one (`egg`). The runner takes the
 * engine (talk.ts respond + intents.ts classify) and scores top-1 intent,
 * reply relevance (over several seeds), follow-ups and repetition: it's how the
 * engine was measured before and after (tests/reasoneval.test.ts).
 */

import { readFileSync } from 'node:fs';
import { classify } from '../src/client/intents';
import { EGGS } from '../src/client/morelines';
import { lineId, type VoiceId } from '../src/client/speech';
import { newMem, respond, type TalkMem } from '../src/client/talk';
import { bareLine } from '../src/client/talklines';

export interface World {
  /** Goal ids not done yet, in the list's order (lastnight/story.ts GOALS). */
  left?: string[];
  drinks?: number;
}

export interface Case {
  to: string;
  say: string;
  intent: string | null;
  re?: RegExp;
  not?: RegExp;
  /** The NPC's last line to you (a question of theirs, a moment ago). */
  npc?: string;
  /** What you said to them just before (run through the engine first). */
  prev?: string;
  world?: World;
  act?: string;
  egg?: boolean;
  /** A category for the report. */
  cat: string;
}

// What kinds of answer look like.
const DUNNO = "no idea|not sure|couldn'?t (tell|say)|don'?t (rightly )?know|beats me|no clue|dunno|foggiest|faintest|i just (pour|sing)|je ne sais|ask (the|a|at|security|someone|somebody|dev|one|staff)|front desk might|not my department";
const CLAR = "sorry|say (that |it )?again|what was that|didn'?t catch|catch that|hear|loud|pardon|come again|huh|eh\\?|slower|music|i'll nod|i have no idea what|caught none";
const R = (s: string) => new RegExp(s, 'i');
const ACKISH = R(`${CLAR}|right|totally|same|sure|ha\\b|indeed|mm|of course|you know it|exactly|said it|real talk|yep|good|love|nice|fair|you got it|okay|alright|ha!|\\[laughs\\]|that's|yeah|ya`);

const BJ = 'twenty-one|seventeen|three to two|blackjack|split|hit|stand';
const CRAPS = 'pass line|seven|eleven|point|dice|craps|chip|hard eight|stickman|field';
const ROUL = 'number|colou?r|red|black|wheel|ball|thirty-five|roulette|outside bets|double zero';
const POKER = 'poker|cards|fold|knock|blinds|pot|cup|peek|check';

/** ≥200 utterances, each with what counts as a good answer. */
export const CASES: Case[] = [
  // --- How do I play (the right dealer, the wrong one, the crew, the regulars) ----------------------
  { cat: 'games', to: 'dealer', say: 'how do i play blackjack', intent: 'how_play', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'how does this work', intent: 'how_play', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'what are the rules', intent: 'how_play', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'how do you play black jack', intent: 'how_play', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'when should i hit', intent: 'how_play/tips_advice', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'how do i play craps', intent: 'how_play', re: R(`${CRAPS}|${DUNNO}`), not: R('twenty-one|seventeen') },
  { cat: 'games', to: 'dealer', say: 'any tips', intent: 'tips_advice', re: R(BJ) },
  { cat: 'games', to: 'stickman', say: 'how do i play craps', intent: 'how_play', re: R(CRAPS) },
  { cat: 'games', to: 'stickman', say: 'how do i play crabs', intent: 'how_play', re: R(CRAPS) },
  { cat: 'games', to: 'stickman', say: 'how do you play this game', intent: 'how_play', re: R(CRAPS) },
  { cat: 'games', to: 'stickman', say: 'how do i make a bet', intent: 'how_play/tips_advice/craps_bet', re: R(CRAPS) },
  { cat: 'games', to: 'stickman', say: 'any tips for craps', intent: 'tips_advice', re: R(CRAPS) },
  { cat: 'games', to: 'stickman', say: 'how do i play blackjack', intent: 'how_play', re: R(`${BJ}|${DUNNO}`), not: R('pass line|seven or eleven') },
  { cat: 'games', to: 'croupier', say: 'how do i play roulette', intent: 'how_play', re: R(ROUL) },
  { cat: 'games', to: 'croupier', say: 'how do i play rule it', intent: 'how_play', re: R(ROUL) },
  { cat: 'games', to: 'croupier', say: 'how does the wheel work', intent: 'how_play', re: R(ROUL) },
  { cat: 'games', to: 'croupier', say: 'what should i bet on', intent: 'tips_advice/how_play', re: R(ROUL) },
  { cat: 'games', to: 'croupier', say: 'is this rigged', intent: 'rigged', re: R('fair|honest|never|rigged') },
  { cat: 'games', to: 'croupier', say: 'whats hot tonight', intent: 'whats_hot', re: R('wheel|memory|feeling') },
  { cat: 'games', to: 'crew_rocco', say: 'how do i play craps', intent: 'how_play', re: R(`${CRAPS}|${DUNNO}`), not: R('twenty-one|roulette') },
  { cat: 'games', to: 'crew_mikey', say: 'how do i play blackjack', intent: 'how_play', re: R(`${BJ}|${DUNNO}|dealer`), not: R('craps|roulette') },
  { cat: 'games', to: 'crew_dev', say: 'how do i play at the tables in vr', intent: 'how_play/tips_advice/*', re: R('point|pinch|felt|chip|vr|dealer|no idea|ask') },
  { cat: 'games', to: 'priya', say: 'any tips for blackjack', intent: 'tips_advice', re: R(`${BJ}|${DUNNO}`), not: R('craps|roulette|claw') },
  { cat: 'games', to: 'vinnie', say: 'any tips for blackjack', intent: 'tips_advice', re: R(`${BJ}|luck|drink|${DUNNO}`), not: R('craps|chip in the middle') },
  { cat: 'games', to: 'vinnie', say: 'how do i play poker', intent: 'how_play', re: R(`${POKER}|${DUNNO}`), not: R('craps|chip in the middle') },
  { cat: 'games', to: 'eleanor', say: 'how do i check at poker', intent: 'how_play/tips_advice', re: R(`knock|${POKER}|${DUNNO}`), not: R('front desk|key card') },
  { cat: 'games', to: 'rosa', say: 'any tips for poker', intent: 'tips_advice', re: R(`${POKER}|${DUNNO}`), not: R('craps') },
  { cat: 'games', to: 'rosa', say: 'any tips for craps', intent: 'tips_advice', re: R(`${CRAPS}|${DUNNO}`), not: R('poker') },
  { cat: 'games', to: 'dale', say: 'what about poker any tips', intent: 'tips_advice', re: R(`${POKER}|${DUNNO}`), not: R('craps') },
  { cat: 'games', to: 'kayla', say: 'how do the slots work', intent: 'how_play', re: R(`slot|pig|${DUNNO}`), not: R('craps|blackjack') },
  { cat: 'games', to: 'tommy', say: 'whats the best game to play', intent: 'tips_advice/ask_good_here/whats_hot', re: R('craps|poker|blackjack|roulette|slot|pig|bowling|arcade|game|luck|drink|table') },
  { cat: 'games', to: 'marcus', say: 'which table is hot', intent: 'whats_hot', not: R('simulation|joystick') },
  { cat: 'games', to: 'dealer', say: 'is the game rigged', intent: 'rigged', re: R('fair|shuffled|rigged|math') },
  { cat: 'games', to: 'stickman', say: 'is this table rigged', intent: 'rigged', re: R('rigged|dice|luck|physics|lie') },
  { cat: 'games', to: 'priya', say: 'how do i win more', intent: 'tips_advice', re: R('luck|drink|blackjack|seventeen|re-roll|claw|math|odds') },
  // --- Drinks and luck -----------------------------------------------------------------------------
  { cat: 'drinks', to: 'bartender', say: 'what do you have', intent: 'menu', re: R('spritz|negroni|cocktails|beer|shots|menu') },
  { cat: 'drinks', to: 'bartender', say: 'whats on the menu', intent: 'menu', re: R('spritz|negroni|cocktails|beer|shots') },
  { cat: 'drinks', to: 'bartender', say: 'can i get a beer', intent: 'order_drink', act: 'order' },
  { cat: 'drinks', to: 'bartender', say: 'a margarita please', intent: 'order_drink', act: 'order' },
  { cat: 'drinks', to: 'bartender', say: 'whats good here', intent: 'ask_good_here', re: R('spritz|everything|negroni|martini|drink') },
  { cat: 'drinks', to: 'bartender', say: 'do drinks make me lucky', intent: 'ask_luck_drinks', re: R('luck') },
  { cat: 'drinks', to: 'bartender', say: 'how many drinks is too many', intent: 'ask_luck_drinks', re: R('five|six|sick|cut you off|enough') },
  { cat: 'drinks', to: 'bartender', say: 'is water free', intent: 'want_water/ask_luck_drinks', re: R('free|water|house') },
  { cat: 'drinks', to: 'bartender', say: 'im so drunk', intent: 'drunk', act: 'water' },
  { cat: 'drinks', to: 'bartender', say: 'make it strong', intent: 'make_strong', re: R('heavy|strong|sixth') },
  { cat: 'drinks', to: 'bartender', say: 'another one', intent: 'another', re: R('another what|what are we having|what you\'re drinking') },
  { cat: 'drinks', to: 'bartender', say: 'can i get some water', intent: 'want_water', act: 'water' },
  { cat: 'drinks', to: 'bartender', say: 'put it on my tab', intent: 'tab', re: R('tab|worry') },
  { cat: 'drinks', to: 'bartender', say: 'what do you recommend', intent: 'ask_good_here', re: R('spritz|everything|drink') },
  { cat: 'drinks', to: 'bartender', say: 'how does the luck thing work', intent: 'ask_luck_drinks', re: R('luck|drink') },
  { cat: 'drinks', to: 'vinnie', say: 'does drinking help your luck', intent: 'ask_luck_drinks', re: R('luck|drink') },
  { cat: 'drinks', to: 'crew_dev', say: 'how much luck do the drinks give', intent: 'ask_luck_drinks', re: R(`luck|drink|percent|six|${DUNNO}`) },
  { cat: 'drinks', to: 'crew_rocco', say: 'should i have another drink', intent: 'ask_luck_drinks/*', re: R('drink|luck|water|six|double|cheers|round') },
  { cat: 'drinks', to: 'waitress', say: 'can i get a drink', intent: 'order_generic/order_drink', re: R('bar|grab|tray|got it') },
  { cat: 'drinks', to: 'waiter', say: 'can i have a martini', intent: 'order_drink', re: R('bar|course|right up') },
  { cat: 'drinks', to: 'security', say: 'where can i get a drink', intent: 'where/order_generic', re: R('bar|lago|west wall') },
  { cat: 'drinks', to: 'kayla', say: 'how do i sober up', intent: 'drunk/ask_luck_drinks/sick', re: R('water|sit') },
  { cat: 'drinks', to: 'dale', say: 'im really drunk', intent: 'drunk', re: R('water|easy|sit|five|plenty') },
  { cat: 'drinks', to: 'crew_mikey', say: 'i think im gonna be sick', intent: 'sick', re: R('water|sit|bathroom|whoa|easy|okay|breath|outside|let it out|spinning') },
  { cat: 'drinks', to: 'bartender', say: 'cheers', intent: 'cheers', act: 'toast' },
  { cat: 'drinks', to: 'marcus', say: 'lets do shots', intent: 'shots/cheers', act: 'toast' },
  // --- Where's ... ---------------------------------------------------------------------------------
  { cat: 'where', to: 'bartender', say: 'where is the bathroom', intent: 'where/need_bathroom', re: R('restroom|slots|left') },
  { cat: 'where', to: 'dealer', say: 'wheres the bar', intent: 'where', re: R('bar lago|west wall|piano') },
  { cat: 'where', to: 'security', say: 'where are the elevators', intent: 'where', re: R('elevator|lobby|lift') },
  { cat: 'where', to: 'desk_elena', say: 'where are the elevators', intent: 'where', re: R('lift|elevator|desk|there') },
  { cat: 'where', to: 'desk_marco', say: 'where is the bowling alley', intent: 'where', re: R('bowling|three|floor|B\\b') },
  { cat: 'where', to: 'waiter', say: 'where is the pool', intent: 'where', re: R('pool|lobby') },
  { cat: 'where', to: 'croupier', say: 'were is the craps table', intent: 'where', re: R('craps|pit|shouting') },
  { cat: 'where', to: 'vinnie', say: 'where is the poker room', intent: 'where', re: R(`poker|west wall|uniform|turned around|${DUNNO}`) },
  { cat: 'where', to: 'kayla', say: 'where do i get a key card', intent: 'ask_keycard/where/check_in', re: R('front desk|key card|lobby') },
  { cat: 'where', to: 'crew_rocco', say: 'where do we get the key card', intent: 'ask_keycard/where/check_in', re: R('front desk|lobby|key') },
  { cat: 'where', to: 'crew_mikey', say: 'wheres our suite', intent: 'where/ask_bag', re: R('suite|lift|elevator|32|floor|view|bag|front desk|key') },
  { cat: 'where', to: 'desk_marco', say: 'how do i get to my room', intent: 'where/ask_keycard', re: R('key|lift|elevator|suite|floor') },
  { cat: 'where', to: 'bartender', say: 'where can i get food', intent: 'hungry/where', re: R('promenade|pizza|food') },
  { cat: 'where', to: 'stickman', say: 'wheres the arcade', intent: 'where', re: R('promenade|arcade|elevator') },
  { cat: 'where', to: 'security', say: 'wheres the exit', intent: 'where', re: R('lobby|exit|entrance') },
  { cat: 'where', to: 'dealer', say: 'where can i cash out', intent: 'cash_chips/where', re: R('cashier|entrance') },
  { cat: 'where', to: 'waitress', say: 'where is the gift shop', intent: 'where', re: R('lago luxe|promenade|elevator') },
  { cat: 'where', to: 'bartender', say: 'where is nixie playing', intent: 'where/when_nixie/who_playing', re: R('pool') },
  { cat: 'where', to: 'crew_dev', say: 'wheres the pool party', intent: 'where', re: R(`pool|downstairs|lobby|${DUNNO}|where to`) },
  { cat: 'where', to: 'dealer', say: 'restroom', intent: 'where/need_bathroom', re: R('restroom|slots|left') },
  { cat: 'where', to: 'waitress', say: 'i need the bathroom', intent: 'need_bathroom/where', re: R('restroom|slots|left') },
  { cat: 'where', to: 'bartender', say: 'where are the slots', intent: 'where', re: R('slots|east') },
  { cat: 'where', to: 'stickman', say: 'where is the roulette', intent: 'where', re: R('roulette|pit|wheel') },
  { cat: 'where', to: 'bartender', say: 'how do i get to the terrace', intent: 'where', re: R('terrace|fountain|far end') },
  { cat: 'where', to: 'security', say: 'im lost', intent: 'lost', re: R('where to|need|help|key|lift|exit|lobby') },
  { cat: 'where', to: 'croupier', say: 'where is the bowling', intent: 'where', re: R('bowling|floor|lanes') },
  { cat: 'where', to: 'tommy', say: 'do you know where the bar is', intent: 'where', re: R(`bar|lost|${DUNNO}`) },
  { cat: 'where', to: 'dealer', say: 'where can i eat', intent: 'hungry/where', re: R('promenade|pizza|food') },
  { cat: 'where', to: 'bartender', say: 'where is the elevator', intent: 'where', re: R('elevator|lobby') },
  // --- The night: goals, Nixie, the implosion, the lifts, the suite, the bag ------------------------
  { cat: 'night', to: 'crew_rocco', say: 'whats the plan', intent: 'crew_plan', re: R('plan|check in|key|bar|tables|pool|nixie|drink') },
  { cat: 'night', to: 'crew_dev', say: 'what should we do next', intent: 'crew_plan', world: { left: ['piggy', 'roulette', 'pool'] }, re: R('pig|roulette|slot|quarters|spin') },
  { cat: 'night', to: 'crew_mikey', say: 'whats on the list', intent: 'crew_plan', world: { left: ['room', 'blackjack', 'arcade'] }, re: R('suite|view|blackjack|dealer|arcade|initials') },
  { cat: 'night', to: 'crew_rocco', say: 'what do we still have to do', intent: 'crew_plan', world: { left: ['checkin', 'craps'] }, re: R('check|front desk|key') },
  { cat: 'night', to: 'crew_rocco', say: 'whats next on our list', intent: 'crew_plan', world: { left: ['food', 'bowling'] }, re: R('kitchen|promenade|bite|lanes|bowling|strike') },
  { cat: 'night', to: 'crew_dev', say: 'what are the goals tonight', intent: 'crew_plan', world: { left: ['boutique', 'piano'] }, re: R('boutique|shades|hat|piano') },
  { cat: 'night', to: 'crew_mikey', say: 'what mission is next', intent: 'crew_plan', world: { left: ['poker'] }, re: R('poker|hands|showdown|sit') },
  { cat: 'night', to: 'crew_rocco', say: 'what now', intent: 'crew_plan/what_doing', world: { left: ['bar'] }, re: R('bar|drink|last call') },
  { cat: 'night', to: 'nixie', say: 'when are you on', intent: 'when_nixie', re: R('soon|on|stage|back') },
  { cat: 'night', to: 'crew_mikey', say: 'when is nixie playing', intent: 'when_nixie', re: R('nixie|pool|tonight|later|minute|soon') },
  { cat: 'night', to: 'bartender', say: 'who is nixie', intent: 'who_playing/when_nixie', re: R('nixie|pool|later|show') },
  { cat: 'night', to: 'waitress', say: 'is nixie here tonight', intent: 'when_nixie/who_playing', re: R('nixie|pool|tonight') },
  { cat: 'night', to: 'nixie', say: 'i love your music', intent: 'love_nixie', re: R('thank|best|stop|means|aw') },
  { cat: 'night', to: 'nixie', say: 'can you play chasing dawn', intent: 'request_song', re: R('see what i can do|promises|song|set') },
  { cat: 'night', to: 'crew_rocco', say: 'when is nicky on', intent: 'when_nixie', re: R('nixie|pool|later|minute|front|she') },
  { cat: 'night', to: 'crew_rocco', say: 'whats happening to the building', intent: 'ask_implosion', re: R('first light|blowing|last night|down|implo|demoli') },
  { cat: 'night', to: 'sal', say: 'are they really tearing this place down', intent: 'ask_implosion', re: R(`first light|bringing her down|old room|last|${DUNNO}`) },
  { cat: 'night', to: 'eleanor', say: 'when is the implosion', intent: 'ask_implosion', re: R(`first light|down|${DUNNO}`) },
  { cat: 'night', to: 'crew_dev', say: 'why is this the last night', intent: 'ask_implosion', re: R(`first light|last|down|palazzo|building|${DUNNO}`) },
  { cat: 'night', to: 'reggie', say: 'whats this about a demolition', intent: 'ask_implosion', re: R(`demolition|first light|down|palazzo|chandelier|${DUNNO}`) },
  { cat: 'night', to: 'vinnie', say: 'when do they blow the place up', intent: 'ask_implosion', re: R(`first light|down|palazzo|last|${DUNNO}`), not: R('craps|chip') },
  { cat: 'night', to: 'desk_elena', say: 'id like to check in', intent: 'check_in', re: R('key card|desk|step up') },
  { cat: 'night', to: 'desk_marco', say: 'whats the key card for', intent: 'ask_keycard', re: R('lift|elevator|key card') },
  { cat: 'night', to: 'security', say: 'how do i use the elevator', intent: 'ask_keycard/where', re: R('key card|front desk|lift|elevator|lobby') },
  { cat: 'night', to: 'crew_mikey', say: 'what do i do with the bag', intent: 'ask_bag', re: R('suite|bag') },
  { cat: 'night', to: 'crew_rocco', say: 'where does the bag go', intent: 'ask_bag', re: R('suite|bag') },
  { cat: 'night', to: 'desk_elena', say: 'can my bag come up with me', intent: 'ask_bag', re: R('bag|suite|lift') },
  { cat: 'night', to: 'kayla', say: 'why wont the elevator work', intent: 'ask_keycard', re: R(`key card|front desk|${DUNNO}`) },
  { cat: 'night', to: 'desk_marco', say: 'which floor is bowling', intent: 'where', re: R('bowling|three|B\\b|floor') },
  { cat: 'night', to: 'crew_dev', say: 'do i need a key card', intent: 'ask_keycard', re: R(`key|front desk|check in|${DUNNO}`) },
  { cat: 'night', to: 'desk_elena', say: 'my key card isnt working', intent: 'ask_keycard/check_in', re: R('key card|lift|desk|step up|help') },
  { cat: 'night', to: 'crew_mikey', say: 'lets go see the view from the suite', intent: 'ask_bag/lets_go/where', re: R('suite|view|go|wait for me|bag|windows') },
  // --- Hellos, who are you, small talk -------------------------------------------------------------
  { cat: 'social', to: 'vinnie', say: 'hey', intent: 'greet', not: R('chip in the middle|drink is ten percent') },
  { cat: 'social', to: 'bartender', say: 'hi there', intent: 'greet' },
  { cat: 'social', to: 'crew_rocco', say: 'yo whats up', intent: 'greet' },
  { cat: 'social', to: 'kayla', say: 'good evening', intent: 'greet' },
  { cat: 'social', to: 'dealer', say: 'hello', intent: 'greet' },
  { cat: 'social', to: 'vinnie', say: 'how are you', intent: 'how_are_you', re: R('up|down|time|night|bones|good|great|winning') },
  { cat: 'social', to: 'bartender', say: 'how is your night going', intent: 'how_are_you', re: R('busy|love|night|great|good|fly') },
  { cat: 'social', to: 'crew_dev', say: 'you good', intent: 'how_are_you', re: R('dream|good|fine|great|living|better') },
  { cat: 'social', to: 'dealer', say: 'how you doing', intent: 'how_are_you', re: R('great|good|cards|behaving|well') },
  { cat: 'social', to: 'priya', say: 'are you winning', intent: 'ask_luck', re: R('up|ahead|winning|three hundred|data|hot') },
  { cat: 'social', to: 'vinnie', say: 'whats your name', intent: 'ask_name', re: R('vinnie') },
  { cat: 'social', to: 'bartender', say: 'what is your name', intent: 'ask_name', re: R('gia') },
  { cat: 'social', to: 'dealer', say: 'who are you', intent: 'ask_name', re: R('grace|dealer') },
  { cat: 'social', to: 'croupier', say: 'whats your name', intent: 'ask_name', re: R('laurent') },
  { cat: 'social', to: 'kayla', say: 'my name is chris', intent: 'tell_name' },
  { cat: 'social', to: 'kayla', say: 'where are you from', intent: 'ask_from', re: R('duluth') },
  { cat: 'social', to: 'vinnie', say: 'where you from', intent: 'ask_from', re: R('jersey') },
  { cat: 'social', to: 'tommy', say: 'i am from ohio', intent: 'tell_from' },
  { cat: 'social', to: 'desk_elena', say: 'how are you tonight', intent: 'how_are_you', re: R('well|lovely|evening') },
  { cat: 'social', to: 'stickman', say: 'is this your first time in vegas', intent: 'ask_first_time', re: R('benny|hot|table|night|baby') },
  { cat: 'social', to: 'destiny', say: 'are you having fun', intent: 'ask_fun', re: R('best|happy|married|wedding|bachelorette|tipsy|yes|woo|cry') },
  { cat: 'social', to: 'marcus', say: 'its my first time in vegas', intent: 'tell_first_time', not: R('simulation|joystick') },
  { cat: 'social', to: 'reggie', say: 'what do you do for work', intent: 'ask_job', re: R('reggie|reginald|drink|forty') },
  { cat: 'social', to: 'bartender', say: 'do you like your job', intent: 'ask_job', re: R('busy|love|night|fly') },
  { cat: 'social', to: 'crew_rocco', say: 'tell me a joke', intent: 'joke_req', re: R('vegas|fortune|dev|laugh') },
  { cat: 'social', to: 'bartender', say: 'tell me a joke', intent: 'joke_req', re: R('whiskey|water|strong|laugh') },
  { cat: 'social', to: 'crew_mikey', say: 'know any jokes', intent: 'joke_req', re: R('knock|vegas') },
  { cat: 'social', to: 'vinnie', say: 'what time is it', intent: 'ask_time', not: R('chip in the middle') },
  { cat: 'social', to: 'bartender', say: 'what time is it', intent: 'ask_time', re: R('clock|time|night') },
  { cat: 'social', to: 'crew_rocco', say: 'its my birthday', intent: 'tell_birthday', re: R('birthday') },
  { cat: 'social', to: 'crew_mikey', say: 'im tired', intent: 'tell_tired', re: R('sit|me too|tired|same|minute') },
  { cat: 'social', to: 'kayla', say: 'im bored', intent: 'tell_bored', not: R('simulation|circle') },
  { cat: 'social', to: 'crew_dev', say: 'where is mikey', intent: 'ask_person', re: R('mikey|slot|no clue|security|know') },
  { cat: 'social', to: 'bartender', say: 'have we met', intent: 'ask_name/ask_remember', re: R('gia|remember|faces|name') },
  // --- Compliments, insults, jokes, flirting, favours ----------------------------------------------
  { cat: 'banter', to: 'margo', say: 'you look amazing', intent: 'compliment_person/compliment' },
  { cat: 'banter', to: 'bartender', say: 'youre awesome', intent: 'compliment_person/compliment', re: R('thank|aw|flattery|appreciate|sweet|love') },
  { cat: 'banter', to: 'crew_rocco', say: 'nice shirt', intent: 'compliment_person/compliment' },
  { cat: 'banter', to: 'vinnie', say: 'you suck', intent: 'insult', not: R('drink is ten percent|chip in the middle') },
  { cat: 'banter', to: 'dale', say: 'youre ugly', intent: 'insult' },
  { cat: 'banter', to: 'security', say: 'shut up', intent: 'insult' },
  { cat: 'banter', to: 'crew_dev', say: 'youre an idiot', intent: 'insult/tease' },
  { cat: 'banter', to: 'kayla', say: 'haha thats funny', intent: 'laugh' },
  { cat: 'banter', to: 'margo', say: 'youre cute', intent: 'flirt/compliment_person' },
  { cat: 'banter', to: 'destiny', say: 'can i buy you a drink', intent: 'buy_you_drink/flirt' },
  { cat: 'banter', to: 'crew_mikey', say: 'lets take a selfie', intent: 'selfie', act: 'selfie' },
  { cat: 'banter', to: 'crew_rocco', say: 'high five', intent: 'highfive', act: 'highfive' },
  { cat: 'banter', to: 'bartender', say: 'thank you', intent: 'thanks' },
  { cat: 'banter', to: 'dealer', say: 'thanks a lot', intent: 'thanks' },
  { cat: 'banter', to: 'vinnie', say: 'see you later', intent: 'bye' },
  { cat: 'banter', to: 'crew_mikey', say: 'goodnight', intent: 'bye', re: R('wait|where|come back|night|go') },
  { cat: 'banter', to: 'stickman', say: 'i won', intent: 'i_won', re: R('winner|nice|congrat|look at you|pay') },
  { cat: 'banter', to: 'crew_rocco', say: 'i lost everything', intent: 'i_lost', not: R('simulation') },
  { cat: 'banter', to: 'crew_dev', say: 'can i borrow some money', intent: 'lend_money', re: R('absolutely not|how much|no|spent') },
  { cat: 'banter', to: 'marcus', say: 'lets party', intent: 'lets_party' },
  { cat: 'banter', to: 'reggie', say: 'excuse me', intent: 'excuse', act: 'makeWay' },
  { cat: 'banter', to: 'kayla', say: 'sorry about that', intent: 'sorry' },
  { cat: 'banter', to: 'vinnie', say: 'wanna fight', intent: 'fight_talk', act: 'provoke' },
  { cat: 'banter', to: 'crew_rocco', say: 'come on lets go', intent: 'lets_go', re: R('go|lead|way|move') },
  // --- Answering their question ---------------------------------------------------------------------
  { cat: 'answer', to: 'bartender', npc: 'Evening! What can I get you?', say: 'a beer', intent: 'order_drink', act: 'order' },
  { cat: 'answer', to: 'bartender', npc: 'Evening! What can I get you?', say: 'nothing thanks', intent: 'disagree/thanks/decline', re: R('no rush|all good|no worries|anytime|here all night|enjoy|welcome|alright') },
  { cat: 'answer', to: 'bartender', npc: 'Evening! What can I get you?', say: 'what do you have', intent: 'menu', re: R('spritz|negroni|cocktails|beer') },
  { cat: 'answer', to: 'bartender', npc: 'Evening! What can I get you?', say: 'surprise me', intent: 'order_generic/order_drink/ask_good_here', re: R('spritz|negroni|cocktails|trust me|coming|good choice') },
  { cat: 'answer', to: 'bartender', npc: 'My friend! What are we having?', say: 'yes please', intent: 'agree/order_generic/menu', re: R('spritz|negroni|cocktails|what|menu|beer|shots') },
  { cat: 'answer', to: 'bartender', npc: 'Can I get you something while you\'re here?', say: 'no im good', intent: 'disagree/decline', re: R('no rush|all good|no worries|anytime|here all night|enjoy|alright') },
  { cat: 'answer', to: 'bartender', npc: 'Can I get you something while you\'re here?', say: 'yeah', intent: 'agree/order_generic/menu', re: R('spritz|negroni|cocktails|what sounds|beer|shots') },
  { cat: 'answer', to: 'crew_rocco', npc: 'Did you get the key card yet? Front desk, in the Lobby. Wait in line.', say: 'no', intent: 'disagree/ask_keycard', re: R('front desk|key|lobby|check') },
  { cat: 'answer', to: 'crew_rocco', npc: 'Did you get the key card yet? Front desk, in the Lobby. Wait in line.', say: 'yeah i got it', intent: 'agree/tell_good', not: R('did you get the key') },
  { cat: 'answer', to: 'crew_rocco', npc: "It's me, Rocco! How many drinks have you had?", say: 'three', intent: 'tell_number/tell_drinks', re: R('luck|drink|water|six|five|easy|good|feeling|keep') },
  { cat: 'answer', to: 'crew_rocco', npc: "It's me, Rocco! How many drinks have you had?", say: 'like ten', intent: 'tell_number/drunk/tell_drinks', re: R('water|easy|whoa|sick|sit|six|feeling') },
  { cat: 'answer', to: 'crew_rocco', npc: "It's me, Rocco! How many drinks have you had?", say: 'none', intent: 'tell_number/disagree/tell_drinks', re: R('drink|bar|luck|round|double|cheers|get|water|feeling') },
  { cat: 'answer', to: 'crew_mikey', npc: 'Me too. Can we sit down for, like, one minute?', say: 'sure', intent: 'agree', not: R('simulation|low poly') },
  { cat: 'answer', to: 'crew_mikey', npc: 'Happy birthday! Wooo! Cake! Is there cake?', say: 'no', intent: 'disagree' },
  { cat: 'answer', to: 'vinnie', npc: 'Hey! My friend! [laughs] You look like a winner. You feeling lucky tonight?', say: 'yeah', intent: 'agree/ask_luck/tell_good', not: R('chip in the middle') },
  { cat: 'answer', to: 'desk_elena', npc: 'Of course. How can I help?', say: 'i need my key card', intent: 'check_in/ask_keycard', re: R('key card|desk|step up') },
  { cat: 'answer', to: 'security', npc: 'What do you need?', say: 'the bathroom', intent: 'where/need_bathroom', re: R('restroom|slots|left|lobby|exit|key|lift') },
  { cat: 'answer', to: 'bartender', npc: 'Spritz, Negroni, martinis, beer, bourbon, shots. Or water. What sounds good?', say: 'negroni', intent: 'order_drink', act: 'order' },
  // --- Follow-ups ----------------------------------------------------------------------------------
  { cat: 'follow', to: 'stickman', prev: 'how do i play craps', say: 'why', intent: 'why/explain', re: R(CRAPS), not: R(`${DUNNO}|spooky|twice`) },
  { cat: 'follow', to: 'bartender', prev: 'where is the pool', say: 'how do i get there', intent: 'follow_where/where/lost', re: R('pool|lobby|elevator') },
  { cat: 'follow', to: 'crew_rocco', prev: 'i want to go bowling', say: 'where is it', intent: 'follow_where/where', re: R('bowling|lanes|floor|elevator|strike|league') },
  { cat: 'follow', to: 'bartender', prev: 'whats good here', say: 'how much', intent: 'tab/how_much', re: R('free|tab|house|worry') },
  { cat: 'follow', to: 'dealer', prev: 'how do i play blackjack', say: 'what about roulette', intent: 'what_about/how_play', re: R(`${ROUL}|${DUNNO}`), not: R('twenty-one|seventeen') },
  { cat: 'follow', to: 'dealer', prev: 'wheres the bar', say: 'and the bathroom', intent: 'where/what_about', re: R('restroom|slots|left') },
  { cat: 'follow', to: 'crew_dev', prev: 'is nixie playing tonight', say: 'when', intent: 'when_nixie/follow_when/*', re: R('later|soon|minute|tonight|pool|stage') },
  { cat: 'follow', to: 'bartender', prev: 'do drinks make me lucky', say: 'how many', intent: 'how_much/ask_luck_drinks', re: R('five|six|up to|cut you off') },
  { cat: 'follow', to: 'desk_marco', prev: 'where do i get a key card', say: 'whats it for', intent: 'ask_keycard/why/explain', re: R('lift|elevator|key card') },
  { cat: 'follow', to: 'bartender', prev: 'wheres the craps table', say: 'how do i play it', intent: 'how_play', re: R(`${CRAPS}|${DUNNO}`), not: R('twenty-one') },
  { cat: 'follow', to: 'croupier', prev: 'how do i play roulette', say: 'what', intent: 'repeat', re: R(ROUL) },
  { cat: 'follow', to: 'stickman', prev: 'how do i play craps', say: 'tell me more', intent: 'tell_more/explain', re: R(CRAPS) },
  { cat: 'follow', to: 'crew_rocco', prev: 'what happens at first light', say: 'why', intent: 'why/explain', re: R('first light|down|last|blow|palazzo|night|implo') },
  { cat: 'follow', to: 'dealer', prev: 'how do i play blackjack', say: 'what about craps', intent: 'what_about/how_play', re: R(`${CRAPS}|${DUNNO}`), not: R('twenty-one|seventeen') },
  { cat: 'follow', to: 'croupier', prev: 'where is the bar', say: 'what about the pool', intent: 'what_about/where', re: R('pool|lobby') },
  { cat: 'follow', to: 'bartender', prev: 'where is the elevator', say: 'thanks', intent: 'thanks' },
  { cat: 'follow', to: 'crew_mikey', prev: 'what do i do with the bag', say: 'where is it', intent: 'follow_where/where', re: R('suite|lift|elevator|32|floor|bag|front desk|key|view') },
  { cat: 'follow', to: 'stickman', prev: 'how do i play craps', say: 'and if i lose', intent: '*', re: R(`${CRAPS}|cold|come back|seven`) },
  { cat: 'follow', to: 'bartender', prev: 'can i get some water', say: 'is it free', intent: 'ask_luck_drinks/how_much/want_water/tab/*', re: R('free|house|tab|worry|water') },
  { cat: 'follow', to: 'eleanor', prev: 'when is the implosion', say: 'really', intent: 'surprise', not: R('poker|knock') },
  { cat: 'follow', to: 'priya', prev: 'any tips for blackjack', say: 'why', intent: 'why/explain', re: R(`${BJ}|math|odds|luck|data|${DUNNO}`), not: R('claw|craps') },
  { cat: 'follow', to: 'croupier', prev: 'how do i play roulette', say: 'how much does a number pay', intent: '*', re: R('thirty-five|number|pays') },
  // --- Short and one-word ----------------------------------------------------------------------------
  { cat: 'short', to: 'bartender', say: 'craps', intent: 'where', re: R('craps|pit') },
  { cat: 'short', to: 'dealer', say: 'bathroom', intent: 'where/need_bathroom', re: R('restroom|slots') },
  { cat: 'short', to: 'bartender', say: 'water', intent: 'want_water', act: 'water' },
  { cat: 'short', to: 'security', say: 'elevator', intent: 'where', re: R('elevator|lobby|lift') },
  { cat: 'short', to: 'vinnie', say: 'cool', intent: 'agree/tell_good/*', re: ACKISH, not: R('chip in the middle|drink is ten percent') },
  { cat: 'short', to: 'kayla', say: 'yes', intent: 'agree', re: ACKISH },
  { cat: 'short', to: 'kayla', say: 'no', intent: 'disagree' },
  { cat: 'short', to: 'crew_dev', say: 'okay', intent: 'agree', not: R('low poly|breakfast') },
  { cat: 'short', to: 'crew_rocco', say: 'nice', intent: 'agree/tell_good/compliment/*' },
  { cat: 'short', to: 'stickman', say: 'dice', intent: 'where/how_play/lets_play/*', re: R(CRAPS) },
  { cat: 'short', to: 'bartender', say: 'menu', intent: 'menu', re: R('spritz|negroni|cocktails') },
  { cat: 'short', to: 'nixie', say: 'wow', intent: 'surprise/compliment/love_nixie/*' },
  { cat: 'short', to: 'marcus', say: 'bro', intent: null, not: R('simulation|joystick') },
  { cat: 'short', to: 'desk_elena', say: 'key card', intent: 'check_in/ask_keycard/where', re: R('key card|desk|lift') },
  { cat: 'short', to: 'crew_mikey', say: 'bowling', intent: 'where/lets_play/*', re: R('bowling|lanes|strike|elevator|floor|let\'s go|wait for me') },
  // --- Misheard, mumbled, not for anyone -------------------------------------------------------------
  { cat: 'unclear', to: 'vinnie', say: '[unk] [unk] the', intent: null, re: R(`${CLAR}|right|said it|nod|agree`), not: R('chip in the middle|drink is ten percent') },
  { cat: 'unclear', to: 'bartender', say: 'uh the um thing with the', intent: null, re: R(`${CLAR}|right|same|sure|what can i get|something`), not: R('percent|drink') },
  { cat: 'unclear', to: 'dealer', say: 'blah fish taco elephant purple', intent: null, re: R(`${CLAR}|mm|sorry|glad|right`) },
  { cat: 'unclear', to: 'crew_rocco', say: 'so then we went to the uh', intent: null, not: R('simulation|exist') },
  { cat: 'unclear', to: 'kayla', say: 'the thing about the [unk] is that my [unk]', intent: null, re: R(`${CLAR}|ya|sure|hon`), not: R('circle') },
  { cat: 'unclear', to: 'stickman', say: 'can you', intent: null },
  { cat: 'unclear', to: 'priya', say: 'what was the thing you know the', intent: null, not: R('npc|claw') },
  { cat: 'unclear', to: 'desk_marco', say: 'i was wondering if maybe the uh', intent: null, re: R(`${CLAR}|help|need|sure|got it|totally`) },
  { cat: 'unclear', to: 'eleanor', say: 'mm hmm the lights are', intent: null, not: R('knock') },
  { cat: 'unclear', to: 'crew_mikey', say: 'did you see that [unk] over there', intent: '*', not: R('low poly') },
  // --- Off-topic and the simulation ------------------------------------------------------------------
  { cat: 'offtopic', to: 'crew_dev', say: 'are we in a simulation', intent: 'ask_sim', egg: true, re: R('simulation|real|exist|breakfast|vr|dream|rendered|npc|joystick|headset|player|low poly|looking at me|before') },
  { cat: 'offtopic', to: 'vinnie', say: 'is any of this real', intent: 'ask_sim', egg: true, re: R('headset|real|simulation|credits|probably not|nah|odds') },
  { cat: 'offtopic', to: 'marcus', say: 'are you an npc', intent: 'ask_sim', egg: true, re: R('steering|joystick|real|npc|simulation') },
  { cat: 'offtopic', to: 'reggie', say: 'do you think this is a video game', intent: 'ask_sim', egg: true, re: R('rendered|simulation|game|real') },
  { cat: 'offtopic', to: 'priya', say: 'are you real', intent: 'ask_sim', egg: true, re: R('npc|player|real|simulation|odds') },
  { cat: 'offtopic', to: 'crew_mikey', say: 'do you ever feel like someone is controlling you', intent: 'ask_sim', egg: true, re: R('poly|real|simulation|hands|vr|steering') },
  { cat: 'offtopic', to: 'bartender', say: 'whats the weather like', intent: 'ask_unknown', re: R(`${DUNNO}|outside|clock`), not: R('luck') },
  { cat: 'offtopic', to: 'dealer', say: 'who won the super bowl', intent: 'ask_unknown', re: R(DUNNO), not: R('cards deal themselves') },
  { cat: 'offtopic', to: 'priya', say: 'whats the meaning of life', intent: 'ask_unknown/ask_opinion/*', egg: true, not: R('claw') },
  { cat: 'offtopic', to: 'crew_rocco', say: 'what did you have for breakfast', intent: 'ask_unknown/*', egg: true },
  { cat: 'offtopic', to: 'desk_marco', say: 'can you call me a taxi', intent: 'where/ask_unknown/ask_help/*', re: R(`exit|door|revolving|${DUNNO}|help|sure|got it`) },
  { cat: 'offtopic', to: 'tommy', say: 'do you like sports', intent: 'ask_opinion/ask_unknown/*', not: R('craps|blackjack') },
  { cat: 'offtopic', to: 'security', say: 'whats your favorite movie', intent: 'ask_unknown/ask_opinion/*', re: R(`${DUNNO}|move along|mm|keep|quiet`) },
];

/**
 * Held out: written after the engine was tuned on CASES, scored as it came
 * (never tuned on), so the numbers aren't only the ones it was fitted to.
 */
export const BLIND_CASES: Case[] = [
  { cat: 'games', to: 'dealer', say: 'whats the goal of this game', intent: 'how_play/*', re: R(BJ) },
  { cat: 'games', to: 'dealer', say: 'can you explain blackjack', intent: 'how_play', re: R(BJ) },
  { cat: 'games', to: 'stickman', say: 'teach me how to roll', intent: 'how_play/*', re: R(CRAPS) },
  { cat: 'games', to: 'croupier', say: 'explain roulette to me', intent: 'how_play', re: R(ROUL) },
  { cat: 'games', to: 'croupier', say: 'how do i play poker', intent: 'how_play', re: R(`${POKER}|${DUNNO}`), not: R('number|colou?r|wheel') },
  { cat: 'games', to: 'crew_dev', say: 'how does roulette work', intent: 'how_play', re: R(`${ROUL}|${DUNNO}|dealer`), not: R('craps|blackjack') },
  { cat: 'games', to: 'margo', say: 'got any tips for the slots', intent: 'tips_advice', re: R(`slot|pig|${DUNNO}|luck|drink`), not: R('craps|blackjack|poker') },
  { cat: 'games', to: 'kayla', say: 'how do i win at craps', intent: 'tips_advice/how_play', re: R(`${CRAPS}|${DUNNO}|luck|drink`), not: R('poker|blackjack') },
  { cat: 'games', to: 'eleanor', say: 'any advice for poker', intent: 'tips_advice', re: R(`${POKER}|${DUNNO}`), not: R('craps') },
  { cat: 'games', to: 'tommy', say: 'whats the trick to blackjack', intent: 'tips_advice', re: R(`${BJ}|${DUNNO}|luck|drink`), not: R('craps|poker') },
  { cat: 'drinks', to: 'bartender', say: 'does the alcohol make you luckier', intent: 'ask_luck_drinks', re: R('luck') },
  { cat: 'drinks', to: 'bartender', say: 'whats the strongest thing you have', intent: 'make_strong/menu/ask_good_here', re: R('strong|heavy|spritz|negroni|cocktails|water') },
  { cat: 'drinks', to: 'crew_mikey', say: 'how many drinks have you had', intent: '*', not: R('low poly|simulation') },
  { cat: 'drinks', to: 'waiter', say: 'what drinks do you have', intent: 'menu', re: R('bar|tray|take one|course') },
  { cat: 'drinks', to: 'dale', say: 'does booze really help you win', intent: 'ask_luck_drinks', re: R(`luck|drink|${DUNNO}`) },
  { cat: 'drinks', to: 'crew_rocco', say: 'how much is too much to drink', intent: 'ask_luck_drinks', re: R('six|five|drink|luck|water') },
  { cat: 'where', to: 'waitress', say: 'which way to the restrooms', intent: 'where', re: R('restroom|slots|left') },
  { cat: 'where', to: 'security', say: 'where is the front desk', intent: 'where/check_in/ask_keycard', re: R('desk|lobby|key') },
  { cat: 'where', to: 'croupier', say: 'where can i find the poker room', intent: 'where', re: R('poker|west wall') },
  { cat: 'where', to: 'crew_rocco', say: 'wheres the food court', intent: 'where/hungry', re: R('promenade|pizza|food|kitchen|where to') },
  { cat: 'where', to: 'dealer', say: 'how do i get to the pool', intent: 'where', re: R('pool|lobby') },
  { cat: 'where', to: 'marcus', say: 'wheres the pool party at', intent: 'where', re: R(`pool|nixie|staff|${DUNNO}|groom`) },
  { cat: 'where', to: 'bartender', say: 'where do i cash out my chips', intent: 'cash_chips/where', re: R('cashier|entrance') },
  { cat: 'night', to: 'crew_mikey', say: 'what do we have left', intent: 'crew_plan', world: { left: ['arcade', 'bowling'] }, re: R('arcade|initials|board|bowl|lanes') },
  { cat: 'night', to: 'crew_rocco', say: 'what should i do now', intent: 'crew_plan/ask_good_here', world: { left: ['winnings', 'bar'] }, re: R('three hundred|table|slot|bar|drink|last call|plan|tables') },
  { cat: 'night', to: 'crew_dev', say: 'whats left on the list', intent: 'crew_plan', world: { left: ['pool'] }, re: R('nixie|pool|front row|set') },
  { cat: 'night', to: 'desk_marco', say: 'is this hotel closing down', intent: 'ask_implosion', re: R(`first light|down|last|closing|${DUNNO}`) },
  { cat: 'night', to: 'crew_mikey', say: 'they are demolishing the building right', intent: 'ask_implosion/*', re: R(`first light|down|last|blow|palazzo|${DUNNO}|yeah`) },
  { cat: 'night', to: 'bartender', say: 'is it true this is the last night', intent: 'ask_implosion', re: R(`last|down|first light|closing|${DUNNO}|palazzo`) },
  { cat: 'night', to: 'crew_rocco', say: 'where do i take this suitcase', intent: 'ask_bag', re: R('suite|bag') },
  { cat: 'night', to: 'desk_elena', say: 'how do i get to suite 3201', intent: 'where/ask_keycard', re: R('lift|elevator|floor|thirty-two|key') },
  { cat: 'night', to: 'security', say: 'the elevator wont take me up', intent: 'ask_keycard', re: R('key card|front desk|desk') },
  { cat: 'night', to: 'waitress', say: 'when does nixie go on', intent: 'when_nixie', re: R('nixie|tonight|pool|later') },
  { cat: 'night', to: 'nixie', say: 'whats your next song', intent: 'what_song/request_song/when_nixie', not: R('craps|luck') },
  { cat: 'social', to: 'sal', say: 'how long have you been coming here', intent: 'ask_first_time/*', not: R('craps|blackjack|percent') },
  { cat: 'social', to: 'rosa', say: 'what brings you to vegas', intent: 'ask_from', not: R('percent|key card') },
  { cat: 'social', to: 'waiter', say: 'hows your evening', intent: 'how_are_you', re: R('well|lively|night|evening|thank') },
  { cat: 'social', to: 'stickman', say: 'whats your name buddy', intent: 'ask_name', re: R('benny') },
  { cat: 'social', to: 'crew_dev', say: 'tell me something funny', intent: 'joke_req/ask_story', not: R('simulation|breakfast') },
  { cat: 'social', to: 'eleanor', say: 'are you having a nice evening', intent: 'ask_fun/how_are_you', not: R('knock|poker') },
  { cat: 'banter', to: 'vinnie', say: 'nice jacket man', intent: 'compliment_person/compliment', not: R('chip in the middle|percent') },
  { cat: 'banter', to: 'crew_mikey', say: 'youre the best', intent: 'compliment_person/compliment', not: R('low poly') },
  { cat: 'banter', to: 'bartender', say: 'youre a terrible bartender', intent: 'insult', not: R('luck|percent') },
  { cat: 'banter', to: 'kayla', say: 'thanks for the help', intent: 'thanks' },
  { cat: 'banter', to: 'priya', say: 'catch you later', intent: 'bye' },
  { cat: 'answer', to: 'bartender', npc: 'Back again? What are we having?', say: 'the usual', intent: 'another/order_generic/*', re: R("another what|what you're drinking|menu|spritz|negroni|cocktails|coming|what are we having") },
  { cat: 'answer', to: 'bartender', npc: 'Good to see you again, my friend. The usual, or something new?', say: 'something new', intent: 'order_generic/menu/*', re: R('spritz|negroni|cocktails|beer|shots|trust me') },
  { cat: 'answer', to: 'crew_rocco', npc: "It's me, Rocco! How many drinks have you had?", say: 'only two', intent: 'tell_drinks/tell_number/*', re: R('luck|drink|water|six|five|keep|feeling|round|cheers|salute') },
  { cat: 'answer', to: 'crew_rocco', npc: "It's me, Rocco! How many drinks have you had?", say: 'way too many', intent: '*', re: R('water|easy|whoa|sick|sit|six|feeling|slow') },
  { cat: 'answer', to: 'crew_rocco', npc: 'Did you get the key card yet? Front desk, in the Lobby. Wait in line.', say: 'not yet', intent: '*', re: R('front desk|key|lobby|check') },
  { cat: 'follow', to: 'croupier', prev: 'how do i play roulette', say: 'and how much does red pay', intent: '*', re: R('even|money|thirty-five|pays|red|number|romance') },
  { cat: 'follow', to: 'bartender', prev: 'where is the bowling alley', say: 'where is that', intent: 'follow_where/where', re: R('bowling|lanes|floor|elevator') },
  { cat: 'follow', to: 'stickman', prev: 'any tips for craps', say: 'why is that', intent: 'why/explain/*', re: R(CRAPS), not: R(DUNNO) },
  { cat: 'follow', to: 'crew_mikey', prev: 'when is nixie on', say: 'where', intent: '*', re: R('pool|stage|front|downstairs|lobby|where to') },
  { cat: 'follow', to: 'dealer', prev: 'how do i play blackjack', say: 'how about poker', intent: 'what_about/how_play', re: R(`${POKER}|${DUNNO}`), not: R('twenty-one|seventeen') },
  { cat: 'follow', to: 'bartender', prev: 'where is the craps table', say: 'and roulette', intent: 'what_about/where', re: R('roulette|pit|wheel') },
  { cat: 'follow', to: 'desk_elena', prev: 'id like to check in', say: 'what floor', intent: '*', re: R('floor|thirty-two|top|lift|elevator') },
  { cat: 'short', to: 'bartender', say: 'beer', intent: 'order_drink', act: 'order' },
  { cat: 'short', to: 'security', say: 'exit', intent: 'where', re: R('lobby|exit|entrance') },
  { cat: 'short', to: 'crew_dev', say: 'pool', intent: 'where/lets_swim/*', not: R('simulation|breakfast') },
  { cat: 'short', to: 'dealer', say: 'rules', intent: 'how_play', re: R(BJ) },
  { cat: 'unclear', to: 'dale', say: 'so i was gonna say that the', intent: null, not: R('poker|percent') },
  { cat: 'unclear', to: 'waitress', say: '[unk] the [unk] for my', intent: null, re: R(`${CLAR}|totally|sure|got it`) },
  { cat: 'offtopic', to: 'tommy', say: 'are you a real person', intent: 'ask_sim/ask_unknown', egg: true },
  { cat: 'offtopic', to: 'bartender', say: 'who is the president', intent: 'ask_unknown', re: R(DUNNO) },
  { cat: 'offtopic', to: 'kayla', say: 'whats your favorite color', intent: 'ask_unknown/ask_opinion', not: R('key card|percent') },
];

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

const index = JSON.parse(readFileSync(new URL('../public/voices/index.json', import.meta.url), 'utf8')).voices as Record<string, Record<string, number>>;
/** Recorded in their own voice. */
export const recorded = (id: string) => (l: string) => index['el_' + id]?.[lineId(('el_' + id) as VoiceId, l)] !== undefined;

/** A seeded 0..1 (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Turn {
  intent: string | null;
  line: string | null;
  act?: string;
}

/** One turn: what was heard, said to `id`, with their memory. */
export function turn(id: string, say: string, mem: TalkMem, now: number, rand: () => number, world?: World): Turn {
  const has = recorded(id);
  const hit = classify(say);
  const out = respond({ id, heard: say, hit, addressed: true, mem, now, has, usable: (l) => has(bareLine(l)), rand, ...(world ? { world } : {}) } as Parameters<typeof respond>[0]);
  return { intent: out?.intent ?? null, line: out?.line ?? null, ...(out?.act ? { act: out.act } : {}) };
}

/** Did this answer pass? */
export function judge(c: Case, t: Turn): { intentOk: boolean; replyOk: boolean } {
  const wants = c.intent === null ? ['null'] : c.intent.split('/');
  const intentOk = wants.includes('*') || wants.includes(t.intent ?? 'null');
  let replyOk: boolean;
  if (c.act && t.act === c.act) replyOk = true;
  else if (!t.line) replyOk = c.re === undefined && !c.act && c.intent === null;
  else replyOk = (!c.re || c.re.test(t.line) || (c.intent === 'ask_sim' && EGGS.has(t.line))) && (!c.not || !c.not.test(t.line)) && (c.egg === true || !EGGS.has(t.line)) && !c.act;
  return { intentOk, replyOk };
}

export interface Report {
  n: number;
  intent: number;
  reply: number;
  follow: number;
  answer: number;
  byCat: Record<string, { n: number; intent: number; reply: number }>;
  repetition: number;
  msPerTurn: number;
  misses: string[];
}

/** A few conversations with the same person (same memory), for repetition: lines said again that weren't asked for again. */
export const SESSIONS: [string, string[]][] = [
  ['bartender', ['hi', 'whats good here', 'how are you', 'whats good here', 'do drinks make me lucky', 'cool', 'tell me a joke', 'okay', 'what time is it', 'whats good here', 'thanks', 'nice', 'uh the thing', 'yeah', 'cool']],
  ['crew_rocco', ['yo', 'whats the plan', 'cool', 'how are you', 'whats the plan', 'okay', 'nice', 'tell me a joke', 'yeah', 'whats the plan', 'so then we', 'cool', 'tell me a joke', 'okay', 'nice']],
  ['vinnie', ['hey', 'how are you', 'cool', 'any tips', 'nice', 'okay', 'whats good here', 'yeah', 'any tips', 'ha', 'cool', 'so the thing is', 'nice', 'okay', 'yeah']],
  ['dealer', ['hello', 'how do i play', 'okay', 'any tips', 'cool', 'is it rigged', 'nice', 'any tips', 'okay', 'thanks', 'cool', 'yeah', 'blah blah', 'okay', 'nice']],
  ['kayla', ['hi', 'how are you', 'where are you from', 'cool', 'nice', 'okay', 'yeah', 'im bored', 'cool', 'whats fun here', 'okay', 'nice', 'the thing about', 'yeah', 'cool']],
];

export function runEval(seeds = 5, cases: Case[] = CASES, sessions = true): Report {
  const byCat: Report['byCat'] = {};
  const misses: string[] = [];
  let intentN = 0;
  let replySum = 0;
  let followSum = 0;
  let followN = 0;
  let answerSum = 0;
  let answerN = 0;
  let turns = 0;
  const t0 = performance.now();
  for (const c of cases) {
    let ok = 0;
    let iok = false;
    let last: Turn | null = null;
    for (let s = 0; s < seeds; s++) {
      const rand = seeded(1000 + s * 7919 + c.say.length);
      const mem = newMem();
      let now = 100;
      if (c.prev) {
        turn(c.to, c.prev, mem, now, rand, c.world);
        turns++;
        now += 4;
      }
      if (c.npc) {
        mem.lastLine = c.npc;
        mem.lastAt = now - 2;
        mem.recent = [c.npc];
        mem.talks++;
      }
      const t = turn(c.to, c.say, mem, now, rand, c.world);
      turns++;
      const j = judge(c, t);
      if (j.replyOk) ok++;
      if (s === 0) iok = j.intentOk;
      if (!j.replyOk) last = t;
    }
    const rel = ok / seeds;
    if (iok) intentN++;
    replySum += rel;
    if (c.cat === 'follow') (followSum += rel), followN++;
    if (c.cat === 'answer') (answerSum += rel), answerN++;
    const b = (byCat[c.cat] ??= { n: 0, intent: 0, reply: 0 });
    b.n++;
    b.intent += iok ? 1 : 0;
    b.reply += rel;
    if (!iok || rel < 1) misses.push(`[${c.cat}] ${c.to}: "${c.say}"${c.prev ? ` (after "${c.prev}")` : ''}${c.npc ? ` (to "${c.npc}")` : ''} want ${c.intent} -> ${iok ? 'ok' : 'WRONG'} intent; reply ${(rel * 100).toFixed(0)}%${last ? `: [${last.intent}] ${last.line ?? '(' + (last.act ?? 'nothing') + ')'}` : ''}`);
  }
  // Repetition.
  let reps = 0;
  let said = 0;
  for (const [id, script] of sessions ? SESSIONS : []) {
    for (let s = 0; s < seeds; s++) {
      const rand = seeded(77 + s);
      const mem = newMem();
      const seen = new Set<string>();
      script.forEach((say, i) => {
        const t = turn(id, say, mem, 100 + i * 12, rand);
        turns++;
        if (!t.line || t.intent === 'repeat') return;
        said++;
        if (seen.has(t.line)) reps++;
        seen.add(t.line);
      });
    }
  }
  const ms = performance.now() - t0;
  for (const b of Object.values(byCat)) {
    b.intent /= b.n;
    b.reply /= b.n;
  }
  return { n: cases.length, intent: intentN / cases.length, reply: replySum / cases.length, follow: followSum / Math.max(1, followN), answer: answerSum / Math.max(1, answerN), byCat, repetition: said ? reps / said : 0, msPerTurn: ms / turns, misses };
}
