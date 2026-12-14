import { MORE_TALK } from './morelines';
import { REASON_LINES } from './reasonlines';
/**
 * NEW lines for talking with people (talk.ts picks them; intents.ts reads what
 * you said). Pure data. Each is said in its speaker's own ElevenLabs voice once
 * recorded (scripts/voice-lines.ts lists them in tools/voices/eleven-lines.json);
 * until then a line shows as a caption only, never the browser's voice.
 *
 * Most answers come from lines that are already recorded (talk.ts `reused`:
 * their names, how they're doing, directions, toasts, the crew's lines, the
 * drinking lines, "didn't catch that"); what's here fills the gaps: an easy
 * "right?" when they didn't follow, remembering you, jokes, happy birthday,
 * high fives and photos, the dealers' how-to, the bartender's menu, the front
 * desk's check-in, the crew's plans.
 *
 * `{name}` is your name when they know it ("I'm Chris"). Its take is recorded
 * without it (`bareLine`: "Back again, {name}?" is recorded as "Back again?"),
 * and the caption shows the name until then.
 *
 * Short, natural, in character; nothing at the party or in the crowd pushes
 * you to gamble (the dealers talk about their own game when you ask).
 */

export type LineKey =
  | 'ack'
  | 'ack_loud'
  | 'steer'
  | 'greet_again'
  | 'met'
  | 'recall'
  | 'forgot'
  | 'joke'
  | 'glad'
  | 'sympathy'
  | 'dunno'
  | 'time'
  | 'birthday'
  | 'first_time'
  | 'highfive'
  | 'selfie'
  | 'hug'
  | 'bye'
  | 'all_good'
  | 'curse'
  | 'tired'
  | 'when_show'
  | 'good_here'
  | 'how_play'
  | 'whats_hot'
  | 'tips'
  | 'rigged'
  | 'won'
  | 'lend'
  | 'menu'
  | 'strong'
  | 'tab'
  | 'another_what'
  | 'order_elsewhere'
  | 'drunk'
  | 'fight'
  | 'smoke'
  | 'check_in'
  | 'where_bowling'
  | 'where_exit'
  | 'where_casino'
  | 'plan'
  | 'lets_go'
  | 'ask_person'
  | 'request_song'
  | 'love_nixie'
  | 'help_offer'
  | 'from'
  | 'name'
  | 'how'
  | 'implosion'
  | 'keycard'
  | 'bag'
  | 'redirect';

export type TalkLines = Partial<Record<LineKey, string[]>>;

/** A line's recorded words: `{name}` (and the comma or space around it) left out. */
export function bareLine(t: string): string {
  return t
    .replace(/,\s*\{[a-z]+\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** By speaker id (cast.ts ids, staff ids, crew_rocco...). */
export const TALK_LINES: Record<string, TalkLines> = {
  // --- The regulars --------------------------------------------------------------------------
  vinnie: {
    ack: ['Ha! Right? Right.'],
    greet_again: ['Hey, {name}! My friend! Back again!'],
    met: ['Nice to meet ya, {name}! Vinnie. Pleasure.'],
    joke: ["Guy walks into a casino with a hundred bucks. Leaves with a thousand. Came in with ten grand. [laughs]"],
    glad: ["That's what I like to hear, my friend!"],
    sympathy: ["Ah, it happens to the best of us. Even me. Once."],
    dunno: ['Ehh, beats me, my friend.'],
    birthday: ['Happy birthday! Somebody get this one a drink!'],
    highfive: ['Up top, my friend!'],
    selfie: ['Get in here! Make sure you get the suit.'],
  },
  dale: {
    ack: ['Mm-hm. I hear ya.'],
    greet_again: ['Well, look who it is. Evenin\', {name}.'],
    met: ['Good to know ya, {name}. Dale.'],
    joke: ["Texas joke? I'd tell ya, but it'd take all night to get to the end of it."],
    glad: ['Glad to hear it, partner.'],
    sympathy: ["Shoot. Well, there's always tomorrow, partner."],
    dunno: ["Couldn't tell ya, partner."],
    birthday: ['Well, happy birthday, partner. Many more.'],
    highfive: ['[chuckles] Alright. Up high.'],
    selfie: ['Make it quick. Hat goes in the picture.'],
  },
  marcus: {
    ack: ['Facts! Facts.'],
    greet_again: ['Ayy, {name}! You came back!'],
    met: ['Good to meet you, {name}! Marcus. Welcome to the party.'],
    joke: ["My groom said he'd be back in five minutes. That was two hours ago. That's the joke."],
    glad: ["Let's go! Love that energy!"],
    sympathy: ["Nah, nah, shake it off. Tonight's still young."],
    dunno: ['No clue, my guy. Honestly.'],
    birthday: ['Birthday?! Okay, now it\'s a party!'],
    highfive: ['Up top! Let\'s go!'],
    selfie: ['Selfie! Wait, get my good side. Both sides.'],
  },
  reggie: {
    ack: ['Quite. Quite right.'],
    greet_again: ['Ah, {name}. Back for more, I see.'],
    met: ['Charmed, {name}. Reginald.'],
    joke: ['I asked the waiter for a dry martini. He brought me a towel.'],
    glad: ['Splendid. Jolly good.'],
    sympathy: ['Oh dear. Chin up. These things pass.'],
    dunno: ["I haven't the faintest, I'm afraid."],
    birthday: ['Many happy returns! Do let me buy you something fizzy.'],
    highfive: ['Oh. Right. A high five. [awkward] There we are.'],
    selfie: ['A photograph? Very well. Do mind the lighting.'],
  },
  tommy: {
    ack: ['Oh, totally! Yeah!'],
    greet_again: ['Oh hey, {name}! Hi again!'],
    met: ['Hi, {name}! I\'m Tommy! From Ohio!'],
    joke: ['Why did the accountant cross the road? To file a report on the other side. [nervous laugh] Sorry.'],
    glad: ["Oh, that's great! That's so great!"],
    sympathy: ["Oh no. I'm sorry. Do you want a pretzel? I have pretzels."],
    dunno: ['Oh gosh, I have no idea. Sorry!'],
    birthday: ['Oh! Happy birthday! Wow!'],
    highfive: ['Oh! Yes! High five! [laughs]'],
    selfie: ['A picture? With me? Okay! Wait, my hair.'],
  },
  sal: {
    ack: ["Mm. That's right, kid."],
    greet_again: ['There\'s the kid. Good to see you, {name}.'],
    met: ['Good to meet you, {name}. Sal.'],
    joke: ['This town changed, kid. In my day the slot machines took nickels. Now they take your soul.'],
    glad: ["Atta kid. That's how you do this town."],
    sympathy: ["Happens to everybody, kid. Even Frank."],
    dunno: ['Beats me, kid.'],
    birthday: ['Happy birthday, kid. I\'d sing, but you can\'t afford me.'],
    highfive: ['[chuckles] Alright, kid. Up there.'],
    selfie: ['A picture? Sure, kid. Old Sal still photographs good.'],
  },
  margo: {
    ack: ['Oh, honey. Exactly.'],
    greet_again: ['Well, hello again, {name}, darling.'],
    met: ['Lovely to meet you, {name}, darling. Margo.'],
    joke: ["I've been married three times, sugar. I keep the rings and the jokes."],
    glad: ['Good for you, sugar!'],
    sympathy: ['Oh, honey. Have a drink and forget it.'],
    dunno: ["Darling, I couldn't tell you."],
    birthday: ['Happy birthday, darling! Never tell them your age.'],
    highfive: ['[laughs] Oh, alright, sugar. Up top.'],
    selfie: ['Darling, I was born for the camera. Get my left side.'],
  },
  priya: {
    ack: ['Right? Exactly.'],
    greet_again: ['Hey, {name}! Back already?'],
    met: ['Nice to meet you, {name}! I\'m Priya.'],
    joke: ['Statistically, this joke is funny. Trust the math.'],
    glad: ['Love that for you!'],
    sympathy: ['Ugh, sorry. Variance is brutal.'],
    dunno: ['No idea, honestly.'],
    birthday: ['Happy birthday! Okay, this calls for a toast.'],
    highfive: ['Yes! Up top!'],
    selfie: ['Yes! Okay, one, two... got it.'],
  },
  destiny: {
    ack: ['Oh my gosh, totally!'],
    greet_again: ['Hi again, {name}! [giggles]'],
    met: ['Hi, {name}! I\'m Destiny! I\'m getting married!'],
    joke: ["Okay, okay, why did the bride cross the road? Because there was an open bar! [giggles]"],
    glad: ['Yay! Love that!'],
    sympathy: ['Aww, no! Come here, sad face.'],
    dunno: ['Oh gosh, no idea!'],
    birthday: ['[squeals] Happy birthday! Woo!'],
    highfive: ['[squeals] Up top!'],
    selfie: ['Selfie! Wait, get the sash in!'],
  },
  eleanor: {
    ack: ['Mm. Quite so, dear.'],
    greet_again: ['Ah, {name}. How nice to see you again.'],
    met: ['A pleasure, {name}, dear. Eleanor.'],
    joke: ["My first husband swore he'd never lose the house. He didn't. He lost mine."],
    glad: ['How lovely, dear.'],
    sympathy: ['Oh, dear. It\'s only money. Mostly.'],
    dunno: ["I couldn't say, dear."],
    birthday: ['Happy birthday, dear. You don\'t look a day over anything.'],
    highfive: ['Oh. Very well. [polite] Up high, I suppose.'],
    selfie: ['A photograph? Do make it a flattering one, dear.'],
  },
  kayla: {
    ack: ['Oh, you betcha.'],
    greet_again: ['Oh hey, {name}! Hi again, hon!'],
    met: ['Aw, nice to meet ya, {name}. I\'m Kayla.'],
    joke: ["Back home, Vegas is a lake. A frozen one. With ice fishing. That's the whole joke, hon."],
    glad: ['Oh, good for you, hon!'],
    sympathy: ['Aw, hon. Come here. It\'s okay.'],
    dunno: ["Oh, I don't know, hon."],
    birthday: ['Oh, happy birthday, hon! Aw!'],
    highfive: ['Oh! Up top, hon!'],
    selfie: ['Oh, fun! Wait, let me fix my hair, hon.'],
  },
  rosa: {
    ack: ['Mm. Sí.'],
    greet_again: ['Again, {name}.'],
    met: ['Rosa. Mucho gusto, {name}.'],
    joke: ['A joke? The house edge. [dry] That is the joke.'],
    glad: ['Good.'],
    sympathy: ['It happens. Breathe.'],
    dunno: ['No sé.'],
    birthday: ['Feliz cumpleaños.'],
    highfive: ['[sighs] Fine. Up.'],
    selfie: ['No photos. [pause] Okay. One.'],
  },

  // --- Staff ---------------------------------------------------------------------------------
  bartender: {
    ack: ['Ha! Right?'],
    ack_loud: ["Sorry, hon, it's loud in here. Say again?"],
    steer: ['Can I get you something while you\'re here?'],
    greet_again: ['Back again, {name}? What are we having?'],
    met: ['Got it, {name}. I never forget a name.'],
    recall: ['Of course I remember you, {name}.'],
    forgot: ['Remind me, hon? I see a lot of faces.'],
    joke: ['A guy orders a whiskey with no ice. I said, "What do you want instead?" He said, "More whiskey."'],
    glad: ['Love to hear it.'],
    sympathy: ['Aw. This one should help.'],
    time: ['No clocks in Vegas, hon. That\'s the trick.'],
    birthday: ['Happy birthday! The first one\'s on me.'],
    highfive: ['Up top! Then let me get back to it.'],
    selfie: ['Quick one! Get the bottles in.'],
    menu: ['Spritz, Negroni, martinis, beer, bourbon, shots. Or water. What sounds good?'],
    strong: ["Heavy hand it is. Don't tell my manager."],
    tab: ["It's all on your tab, hon. Don't worry about it."],
    another_what: ['Another what, hon? Tell me what you\'re drinking.'],
    good_here: ['The Lago Spritz. Trust me.'],
    when_show: ["Nixie's on later out by the pool. You'll hear it."],
    all_good: ['All good, hon.'],
    smoke: ["Not in here, hon. There's a patio out by the pool."],
    dunno: ['No idea, hon. I just pour.'],
    where_bowling: ['Palazzo Lanes, two floors up. Take the elevators.'],
    where_exit: ["The main entrance is down in the hotel lobby."],
    where_casino: ["You're in it, hon! Tables are right behind you."],
  },
  waiter: {
    sympathy: ["I'm sorry to hear that."],
    glad: ['Splendid.'],
    ack: ['Indeed.'],
    greet_again: ['Welcome back, {name}.'],
    met: ['A pleasure, {name}.'],
    order_elsewhere: ['Of course. The bar will have it right up.'],
    when_show: ['Miss Vale performs at the pool tonight. Quite the event.'],
    all_good: ['Not at all.'],
    dunno: ["I'm afraid I couldn't say."],
    where_bowling: ['Palazzo Lanes is two floors up, by the elevators.'],
    where_exit: ['The main entrance is in the hotel lobby, downstairs.'],
    where_casino: ["You're standing in it. Do enjoy."],
  },
  waitress: {
    sympathy: ["Aw, sweetie. I'm sorry."],
    glad: ['Yay! Love that!'],
    ack: ['Totally!'],
    greet_again: ['Hey, {name}! Back again?'],
    met: ["Nice to meet you, {name}! I'm Mia."],
    order_elsewhere: ['You got it! I\'ll grab that from the bar.'],
    when_show: ["Nixie's on tonight at the pool! I'm so jealous."],
    all_good: ['No worries, sweetie!'],
    dunno: ['No idea, sweetie!'],
    where_bowling: ['Bowling\'s up on three! Take the elevators.'],
    where_exit: ['Main entrance is down in the lobby, sweetie.'],
    where_casino: ["You're in it, sweetie!"],
  },
  dealer: {
    glad: ['Glad to hear it.'],
    ack: ['Mm-hm.'],
    greet_again: ['Welcome back, {name}.'],
    met: ['Nice to meet you, {name}.'],
    how_play: ['Get closer to twenty-one than me without going over. Face cards are ten, aces one or eleven.'],
    whats_hot: ["Couldn't tell you. Cards don't remember."],
    tips: ['Stand on seventeen. Never take insurance.'],
    rigged: ['Every deck is shuffled fair. The math just favors the house a little.'],
    won: ['Congratulations! Nicely done.'],
    sympathy: ['Sorry. The cards were cold tonight.'],
    all_good: ['No problem at all.'],
    dunno: ['Sorry, no idea.'],
    where_bowling: ['Bowling is two floors up. Take the elevators.'],
    where_exit: ['The exit is down in the hotel lobby.'],
    where_casino: ["You're right in the middle of it."],
  },
  croupier: {
    glad: ['Très bien.'],
    ack: ['Bien sûr.'],
    greet_again: ['Bonsoir again, {name}.'],
    met: ['Enchanté, {name}.'],
    how_play: ['Bet on a number, a color, or a column. The ball decides. Simple.'],
    whats_hot: ['The wheel has no memory, monsieur.'],
    tips: ['Outside bets last longer. Red, black, odd, even.'],
    rigged: ['Never. The wheel is perfectly fair. Merely patient.'],
    won: ['Félicitations.'],
    sympathy: ['Ah, the wheel giveth. Tonight, it took.'],
    all_good: ['De rien.'],
    dunno: ['Je ne sais pas, désolé.'],
    where_bowling: ['The bowling lanes are two floors up.'],
    where_exit: ['The exit is downstairs, in the lobby.'],
    where_casino: ['Monsieur, you are standing in it.'],
  },
  stickman: {
    glad: ["That's what I like to hear, champ!"],
    ack: ['You know it, baby!'],
    greet_again: ['My shooter\'s back, {name}!'],
    met: ['Nice to meet ya, {name}! Benny!'],
    how_play: ['Bet the pass line, roll a seven or eleven, you win. Easy, baby!'],
    whats_hot: ["This table, baby! Always this table!"],
    tips: ['Pass line, take the odds. Keep it simple, champ.'],
    rigged: ['Rigged? Baby, the dice don\'t lie!'],
    won: ['Winner, winner! Look at you!'],
    sympathy: ['Dice go cold, dice come back, champ.'],
    all_good: ['All good, champ!'],
    dunno: ['No idea, champ!'],
    where_bowling: ['Bowling\'s two floors up, champ!'],
    where_exit: ['Exit\'s down in the lobby, champ!'],
    where_casino: ['You\'re in it, baby! Welcome!'],
  },
  security: {
    how: ["Quiet. Let's keep it that way."],
    when_show: ["The show's out at the pool. Later tonight."],
    sympathy: ['Rough. Take a breather.'],
    glad: ['Good for you.'],
    name: ["Security. That's all you need to know."],
    ack: ['Mm-hm.', 'Uh-huh. Keep it moving.'],
    fight: ['Not in here, pal. Walk it off.', "Keep it friendly, or you're leaving."],
    drunk: ['Take it easy. Get some water.'],
    lend: ['Nice try.'],
    help_offer: ['What do you need?'],
    all_good: ['Alright. Keep it that way.'],
    dunno: ["Couldn't tell you."],
    selfie: ['No photos of security. Move along.'],
    where_bowling: ['Bowling is two floors up. Elevators are in the lobby.'],
    where_exit: ['Exit is through the hotel lobby.'],
    where_casino: ["You're in it."],
  },
  desk_elena: {
    how: ['Very well, thank you. A lovely evening.'],
    sympathy: ["I'm so sorry to hear that."],
    dunno: ["I'm not sure, I'm afraid."],
    glad: ['Wonderful.'],
    name: ["I'm Elena. Welcome to Palazzo Lago."],
    ack: ['Of course.', 'Mm, I understand.'],
    greet_again: ['Welcome back, {name}.'],
    met: ['Lovely to meet you, {name}.'],
    check_in: ['Of course. Step up to the desk and I\'ll take care of you.'],
    help_offer: ['Of course. How can I help?'],
    where_bowling: ['Palazzo Lanes is on the third floor. The elevators are just there.'],
    where_exit: ['The main entrance is right through the revolving door.'],
  },
  desk_marco: {
    how: ['Great, thanks! Busy night!'],
    sympathy: ['Oh no, sorry to hear that!'],
    dunno: ['Hmm, not sure, sorry!'],
    glad: ['Awesome!'],
    name: ["I'm Marco! Welcome in."],
    ack: ['You got it.', 'Totally, totally.'],
    greet_again: ['Hey, welcome back, {name}!'],
    met: ['Great to meet you, {name}!'],
    check_in: ['Sure thing! Come on up to the desk.'],
    help_offer: ['Happy to help! What do you need?'],
    where_bowling: ['Bowling is up on three! Elevators are right there.'],
    where_exit: ['Exit is right through the revolving door!'],
  },

  // --- The Promenade's cooks and clerk (their hellos are recorded already: promenadelines.ts) ---
  cook_pizza: { ack: ["Ha! You got it, pal."] },
  cook_burger: { ack: ['Ha! Sure thing, friend.'] },
  cook_noodles: { ack: ['Mm. Fair enough.'] },
  cook_gelato: { ack: ['Ha! Sì, sì.'] },
  clerk: { ack: ['Of course. Take your time.'] },

  // --- Your crew ------------------------------------------------------------------------------
  crew_rocco: {
    how: ['Never better, brother! Vegas!'],
    name: ["It's me, Rocco! How many drinks have you had?"],
    ack: ['[laughs] Ha! Exactly!', "That's what I'm sayin'!"],
    joke: ["What happens in Vegas stays in Vegas. Except your credit card bill. [big laugh]"],
    lend: ['Again? [laughs] Fine. You owe me a steak.'],
    selfie: ['Get in here, boys! Crew photo!'],
    hug: ['[laughs] Bring it in, brother!'],
    bye: ["Don't go far! Night's just starting!"],
    lets_go: ['Lead the way, brother!'],
    when_show: ["Nixie's on later at the pool. We're going front row."],
    ask_person: ["No clue. Probably at the bar. Where else?"],
    tired: ["Tired? It's Vegas! Sleep on the plane!"],
    plan: ['Bar, tables, pool party. In that order.'],
    dunno: ["No idea, brother. Ask Dev, he knows stuff."],
    birthday: ['Birthday boy! Drinks on everybody!'],
  },
  crew_dev: {
    how: ['[dry] Living the dream.'],
    name: ['[dry] Dev. Your best friend. Allegedly.'],
    ack: ['[dry] Sure. Absolutely.', '[dry] Fascinating.'],
    joke: ['The house always wins. So I am staying in the house. Forever.'],
    lend: ["Absolutely not. [pause] How much?"],
    selfie: ['Fine. One photo. Then I delete it.'],
    hug: ['[sighs] Okay. Quick one.'],
    bye: ["Don't get lost. I'm not coming to find you."],
    lets_go: ["Fine. I'm right behind you. Reluctantly."],
    when_show: ["Pool stage, later. Rocco's been counting down all day."],
    ask_person: ['Last I saw, Mikey was making friends with a slot machine.'],
    tired: ['Same. Let\'s get coffee and pretend we\'re fine.'],
    plan: ["Honestly? Food. Then we'll see."],
    dunno: ['[dry] I have no idea. Shocking, I know.'],
    birthday: ['Happy birthday. I got you nothing. You\'re welcome.'],
  },
  crew_mikey: {
    how: ['So good! Best trip ever!'],
    name: ["It's Mikey! Your buddy Mikey!"],
    ack: ['Yeah! Yeah, totally!', 'Wait, what? Ha! Yeah!'],
    joke: ["Knock knock! Who's there? Vegas! Vegas who? Vegas the best! [giggles] I'm sorry."],
    lend: ["I already spent mine! Sorry, man!"],
    selfie: ['Selfie! Wait, wait, let me do the peace sign!'],
    hug: ['Aww! I love you guys!'],
    bye: ['Wait, where are you going? Come back soon!'],
    lets_go: ['Okay! Wait for me!'],
    when_show: ["Nixie! Tonight! At the pool! I can't wait!"],
    ask_person: ["I don't know! I lost everybody like an hour ago!"],
    tired: ['Me too. Can we sit down for, like, one minute?'],
    plan: ['Pool party! Please? Pool party!'],
    dunno: ['Uh, I have no idea, man!'],
    birthday: ['Happy birthday! Wooo! Cake! Is there cake?'],
  },

  // --- Nixie, between her sets ---------------------------------------------------------------
  nixie: {
    sympathy: ['Aw, no! Stay for the show. It helps.'],
    dunno: ['Ha, no idea! I just sing.'],
    glad: ['Yay! Love that!'],
    ack: ['[laughs] Totally!', "Ha! I love that."],
    greet_again: ['Hey, {name}! You came back!'],
    met: ['Hi, {name}! I\'m Nixie. Thanks for coming!'],
    love_nixie: ['Aw, stop! That means so much. Thank you!'],
    when_show: ["I'm back on soon! Stay close to the stage!"],
    selfie: ['Yes! Quick, before they pull me back on!'],
    request_song: ["[laughs] I'll see what I can do. No promises!"],
    highfive: ['Up top! Thanks for coming!'],
    bye: ['See you out front!'],
  },
};

/** Every new line, by speaker id (for recording: scripts/voice-lines.ts), as recorded (`bareLine`). */
// A second helping (morelines.ts): more answers per speaker, many of them about how the night works.
// What reasoning found missing (reasonlines.ts): "say again?", the implosion, the key card, the bag, "not my game".
for (const [id, set] of [...Object.entries(MORE_TALK), ...Object.entries(REASON_LINES)]) {
  const own = (TALK_LINES[id] ??= {});
  for (const [k, list] of Object.entries(set) as [LineKey, string[]][]) (own[k] ??= []).push(...list);
}

export function talkLines(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, set] of Object.entries(TALK_LINES)) out[id] = [...new Set(Object.values(set).flat().map(bareLine))];
  return out;
}

let allLines: Set<string> | null = null;
/** Is this one of the new talk lines (as said: your name filled in, or as recorded)? A caption until it's recorded. */
export function isTalkLine(text: string, name?: string): boolean {
  allLines ??= new Set(Object.values(TALK_LINES).flatMap((set) => Object.values(set).flat().flatMap((l) => [l, bareLine(l)])));
  if (allLines.has(text)) return true;
  if (name) for (const l of allLines) if (l.includes('{name}') && l.replace(/\{name\}/g, name) === text) return true;
  return false;
}
