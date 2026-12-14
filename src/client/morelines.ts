import type { NearKind } from './keywords';
import type { TalkLines } from './talklines';
import type { CrewMoment } from './speech';

/**
 * More to say: a second helping of everyone's lines, merged into their pools
 * where those live (cast.ts GUESTS, talklines.ts TALK_LINES, nearlines.ts
 * NEAR_LINES, speech.ts CREW_LINES). Each line is written for one speaker, in
 * their own voice and personality (so the voice that says it is theirs:
 * voiceprofile.ts, tests/voicefit.test.ts), and most are about the night
 * itself: real tips about how the games and the resort work (checked against
 * the code: rules/luck.ts, lastnight/story.ts, keycard.ts, craps/calldesk.ts, palm.ts,
 * tablepointer.ts, fight/final.ts, headwalk.ts, lastnight/), and in-character
 * chatter about wins, losses and Vegas. About one in ten is an Easter egg
 * (`egg`): simulation talk, fourth-wall winks, the odd and the uncanny.
 *
 * Pure data (type imports only), so it can be imported from anywhere. Every
 * line is recorded through scripts/voice-lines.ts (tools/voices/eleven-lines.json)
 * like the rest; until its take is in, it's never heard (no mouth, a caption at most).
 */

/** The Easter-egg lines (for the audit: about a tenth of what's here). */
export const EGGS = new Set<string>();
const egg = (t: string) => (EGGS.add(t), t);

export interface MoreGuest {
  quips: string[];
  win: string[];
  cheers: string[];
  huh: string[];
}

/** The regulars (cast.ts GUESTS): said as you pass, someone near them winning, a toast, "didn't catch that". */
export const MORE_GUEST: Record<string, MoreGuest> = {
  vinnie: {
    quips: [
      "Every drink in ya, ten percent luckier. Up to five. Science, my friend.",
      "You toss a chip in the middle of the craps table, you call it out loud. That's how the pros do it.",
      "Slots are for tourists. Except the pig one. The pig one's got heart.",
      egg("You ever get the feeling somebody's watchin' us through a headset? [laughs] Nah. Nah. Probably not."),
    ],
    win: ["That's what I'm talkin' about! Somebody buy this guy a steak!", "Ha! Ring the bell, we got a live one!"],
    cheers: ['To the Palazzo, God rest her!', "Salute! To winners and the people who stand near 'em!"],
    huh: ["Eh, the music's loud, my friend. I'm gonna nod.", "Ha! Whatever it was, you're right. Vinnie agrees."],
  },
  dale: {
    quips: [
      "Water's free at the bar, son. Pace yourself.",
      "Five drinks is as lucky as a man gets. Sixth one just makes you sick.",
      "Fountains on the lake are worth the walk out to the terrace.",
      egg("Strange thing. I been standin' in this spot all night and my boots never get tired."),
    ],
    win: ["Well, butter my biscuit.", "Now that's a fine piece of luck."],
    cheers: ['To slow nights and full glasses.', "Here's to the old girl. She had a good run."],
    huh: ["Pardon? Ears ain't what they were, partner.", "[chuckles] I'll just say yep. Yep."],
  },
  marcus: {
    quips: [
      "Pool party's lit. Nixie Vale comes on a minute or two after you get out there.",
      "If you see a groom, he's mine. Return him to the bar.",
      "Bro, the uppercut knockout. Slow motion. Chef's kiss.",
      egg("Yo, real talk, you ever feel like somebody else is steering you? Like, with a joystick?"),
    ],
    win: ["Yooo! That's a W! Let's go!", "Okay, okay, the house is shaking!"],
    cheers: ['To the groom! Wherever he is! Again!', "Cheers, my guy! Tonight's legendary!"],
    huh: ["My guy, it's so loud. But I feel you.", "[laughs] Say less. I didn't hear it, but say less."],
  },
  reggie: {
    quips: [
      "The roulette here is double zero. I've made my peace with it. Barely.",
      "One gathers there's a key card at the front desk. One queues for it, like a civilised person.",
      "Water at the bar costs nothing. Rather un-American, really.",
      egg("Do you ever suspect, old sport, that this entire evening is being rendered? No? Just me, then."),
    ],
    win: ["Oh, I say! Well done, that man.", "Splendid. Do try to keep it."],
    cheers: ['To the demolition crew. Gentle with the chandeliers.', 'Your health, and the health of your chips.'],
    huh: ["Forgive me, I caught none of that. Do carry on.", "Hm? Yes. Quite. I expect so."],
  },
  tommy: {
    quips: [
      "Fun fact! Every drink gives you a second chance on a losing spin. I checked. I think. I'm tipsy.",
      "Five drinks is plus fifty percent. Six and you get sick. Six is bad. Don't do six.",
      "The Porkbelly pigs fatten up and then free spins! I love the pigs. I love them so much.",
      egg("If this is a simulation, I'd like to speak to whoever set the odds. Respectfully."),
    ],
    win: ["Oh my gosh! That was like a one in, okay, I don't know, but wow!", "Statistically amazing! Wow!"],
    cheers: ['To math! And to you!', 'Cheers! Oh, careful, careful, okay, cheers!'],
    huh: ["Sorry! Sorry, it's so loud. Yes? Yes.", "I didn't catch that, but I'm sure it was smart!"],
  },
  sal: {
    quips: [
      "Go tip the piano man, kid. That's how this town used to say thank you.",
      "They're bringing her down at first light. I sang in this room, kid.",
      "Out on the terrace, the fountains still dance. Some things don't get old. Like me.",
      egg("Funny thing, kid. I've been seventy-four for as long as I can remember."),
    ],
    win: ["Ring-a-ding! That's a winner, baby!", "Now that's a song I know!"],
    cheers: ['To the old room, kid. She was a beauty.', 'Salud. To the ones who came before us.'],
    huh: ["Eh? Say again, kid. The band's in my good ear.", "[chuckles] Sure, kid. Sure."],
  },
  margo: {
    quips: [
      "Darling, the boutique upstairs has fedoras. Put one on. Trust me.",
      "Five drinks, fifty percent luckier, honey. Six, and you're on your knees in the ladies'.",
      "Down at the pool, Nixie Vale. That girl has legs and lungs.",
      egg("Sugar, I have a theory. None of us are real except you. [laughs] Kidding. Mostly."),
    ],
    win: ["Now THAT is how you take a bow!", "Look at you, sugar! Encore!"],
    cheers: ['To good legs and bad decisions, darling.', 'Cheers, sugar. To the last dance.'],
    huh: ["Honey, I didn't hear a word. Say it prettier.", "[laughs] Whatever it was, darling, yes."],
  },
  priya: {
    quips: [
      "Luck here is literally a re-roll on a loss. Ten percent a drink. I read the fine print.",
      "Blackjack tip: dealer stands on all seventeens. Plan accordingly.",
      "The claw machine is rigged in your favor if you're tipsy. Allegedly. Okay, actually.",
      egg("Okay, weird thought. What if we're NPCs and the player is just... standing there?"),
    ],
    win: ["Yes! Expected value, baby!", "Okay, that's a statistically significant win!"],
    cheers: ["To variance! May it love us tonight.", "Cheers! To girls' trips and good odds!"],
    huh: ["Sorry, what? I was doing math.", "[laughs] I'll assume that was a compliment."],
  },
  destiny: {
    quips: [
      "Oh my gosh, the pool party! Nixie Vale! I'm going to cry! I'm crying!",
      "Did you know if you drink more you get luckier? That's literally my whole plan!",
      "I bought sunglasses at the boutique! Simone said they were very me!",
      egg("Wait, what if this is all a dream and I wake up and I'm not married? [gasps] No!"),
    ],
    win: ["Oh my gosh, YES! Woo!", "Ahh! You're so lucky! Marry me! Kidding! I'm taken!"],
    cheers: ['To my wedding! You have to come!', 'Cheers to us! Woo!'],
    huh: ["[giggles] I have no idea! But yes!", "What? Sorry! I love this song!"],
  },
  eleanor: {
    quips: [
      "At the poker table, dear, knock twice to check. The dealer understands.",
      "They bring the building down at first light. I intend to watch it with a gin.",
      "There's always a seat at poker, dear. The regulars simply make room.",
      egg("Do you know, dear, I've never once seen anyone in this casino sleep. Curious, isn't it?"),
    ],
    win: ["Oh, nicely done, dear.", "How very satisfying. Well played."],
    cheers: ['To the Palazzo. May she fall gracefully.', 'Your health, dear. And your nerve.'],
    huh: ["I'm afraid I didn't catch that, dear.", "Hm. I'll pretend I heard. It's easier."],
  },
  kayla: {
    quips: [
      "Oh, ya, if you get sick from drinking, sit down and grab a water. Nurse's orders!",
      "I checked in at the front desk and they gave me a key card. You need it for the elevators, hon!",
      "The bowling alley's down on B! I got a spare! Well, almost.",
      egg("Okay, is it just me or does that guy over there walk in the exact same circle every time?"),
    ],
    win: ["Oh, holy cow! Good for you!", "Oh my goodness, look at that! Yay!"],
    cheers: ['Cheers, hon! To vacations!', "Oh, cheers! To no night shifts!"],
    huh: ["Oh, sorry, hon, it's so loud! You betcha!", "[laughs] Ya, sure, I think so!"],
  },
  rosa: {
    quips: [
      "Drinks make you lucky here. They also make you slow. Choose.",
      "At craps, toss your chip to the middle and say what you want. Loud.",
      "At poker, cup your cards when you peek. Never let them see.",
      egg("I've counted. The same six people walk past that slot every eleven minutes."),
    ],
    win: ["Mm. Nice.", "Lucky. Don't spend it all."],
    cheers: ['Salud. To leaving while ahead.', 'To quiet money.'],
    huh: ["Say it again. Slower.", "Mm. I'll let that one go."],
  },
};

/** The new answers in conversation (talklines.ts keys), by speaker. */
export const MORE_TALK: Record<string, TalkLines> = {
  // --- The regulars ------------------------------------------------------------------------------
  vinnie: {
    ack: ["Ha! You said it, my friend."],
    joke: ["I told my wife I'd be home by midnight. I didn't say which one! [laughs]"],
    glad: ["Beautiful! That's the spirit, my friend!"],
    sympathy: ["Hey, hey. Have a drink. Luck's a lady, she comes back."],
    dunno: ["Couldn't tell ya, my friend. Ask the bartender. Gia knows everything."],
    tips: ["Drink up. Every drink is ten percent more luck, up to five. Past five, you're just sick.", "Craps, my friend. Toss a chip in the middle and shout what you want. Hard eight! Like that."],
    good_here: ["The craps table. Best show in the house, and the stickman's a riot."],
    first_time: ["First time? Get a drink, get to craps, and don't go past five drinks. Trust Vinnie."],
    whats_hot: ["Craps is cookin' tonight, my friend. I can smell it."],
    won: ["Now that's what I'm talkin' about! Drinks on you!"],
    plan: [egg("Plan? I got no plan. I'm just here until the credits roll. [laughs] Whatever that means.")],
  },
  dale: {
    ack: ["That's right, partner."],
    joke: ["Fella asked me how I made a small fortune in Vegas. I told him, start with a big one."],
    glad: ["Well, good. That's real good."],
    sympathy: ["Happens, son. Have a water and sit a spell. Come back fresh."],
    dunno: ["Shoot, I don't rightly know. Front desk might."],
    tips: ["Drinks make ya luckier here, son. But they slow your legs and soften your punches.", "Poker room's off the west wall. Five and ten blinds. Fold more than you think."],
    good_here: ["Poker room. Quiet, honest, and the cards don't lie. Much."],
    first_time: ["First time? Check in at the front desk first. Can't get up the elevators without a key."],
    whats_hot: ["Poker's always hot if you're patient, partner."],
    won: ["Well, I'll be. Good for you, son."],
    plan: [egg("Reckon I'll stand right here. Feels like somebody put me here on purpose.")],
  },
  marcus: {
    ack: ["Real talk. Real talk."],
    joke: ["I told the groom what happens in Vegas stays in Vegas. He said, then why am I leaving with a tattoo?"],
    glad: ["Ayyy! Love to hear it, my guy!"],
    sympathy: ["Nah, it's cool, it's cool. Drink some water, come back strong."],
    dunno: ["My guy, I don't even know where my groom is."],
    tips: ["Grab some drinks, you get luckier. For real. But don't go past five, you'll be throwing up.", "Pool deck, my guy. Nixie Vale. A minute or two after you get there, she's on."],
    good_here: ["The pool party, hands down. DJ, lights, Nixie Vale. It's a whole thing."],
    first_time: ["First time? Welcome to the party! Pool, then the tables, then the pool again."],
    whats_hot: ["Pool's hot. Like, literally, and also Nixie."],
    won: ["Let's goooo! That's a W, my guy!"],
    plan: [egg("Plan is: find the groom. Unless the groom was never real. [laughs] Nah, he's real. Probably.")],
  },
  reggie: {
    ack: ["Indeed. Well put."],
    joke: ["I asked the bartender for something to make me lucky. She poured me a gin and pointed at the roulette."],
    glad: ["Marvellous. Simply marvellous."],
    sympathy: ["Oh, bad luck. Have something fizzy. It does help, apparently. Statistically."],
    dunno: ["I'm afraid I'm as lost as you are."],
    tips: ["A drink, I'm told, gives a losing spin a second chance. I'm conducting a thorough study.", "Roulette here has a double zero. Straight-up numbers pay thirty-five to one. One lives in hope."],
    good_here: ["The roulette. Laurent is the only man here with any sense of occasion."],
    first_time: ["Ah, a novice. Fetch your key card from the front desk. They're rather particular about lifts."],
    whats_hot: ["Roulette, I should think. Though I'm biased. I've lost there all night."],
    won: ["Oh, bravo. Do buy something tasteful."],
    plan: [egg("Plan? I've a dreadful feeling I'm a supporting character in someone else's evening.")],
  },
  tommy: {
    ack: ["Yeah! Yes. Totally."],
    joke: ["Why don't accountants come to Vegas? We already know how it ends. [nervous laugh] I'm here though."],
    glad: ["Oh, yay! That's so great!"],
    sympathy: ["Oh no. Do you want a pretzel? And water. Water helps. I read it."],
    dunno: ["I don't know! I'm sorry! I've only been here like an hour!"],
    tips: ["Luck goes up ten percent a drink, max fifty at five drinks. It rerolls a loss. That's actually really fair!", "Blackjack pays three to two here! That's the good kind! Six to five is the bad kind!"],
    good_here: ["The Porkbelly slot! The pigs get fat and then you get free spins! It's so cute!"],
    first_time: ["Me too! Okay, tip: check in first. The front desk gives you a key card for the elevators."],
    whats_hot: ["Statistically nothing is hot. But emotionally? The pig slot."],
    won: ["Oh my gosh! Congratulations! What were the odds?!"],
    plan: [egg("My plan is to stay in this exact spot. I feel like if I move, I'll reset.")],
  },
  sal: {
    ack: ["You got it, kid."],
    joke: ["Kid, I've been in this town so long, I remember when Elvis was the opening act."],
    glad: ["That's my kid. Keep it up."],
    sympathy: ["Ah, kid. Lady Luck's moody. Buy her a drink. Literally. It helps here."],
    dunno: ["Beats me, kid. Ask the front desk. Nice people."],
    tips: ["Drinks make you lucky in this joint, kid. Five's the limit. Six, you're hugging the porcelain.", "Tip the piano man, kid. It's good for the soul."],
    good_here: ["The piano, kid. And the terrace. Watch the fountains with a drink in your hand."],
    first_time: ["First time? Kid, enjoy her. They're blowing this place up at first light."],
    whats_hot: ["The piano bar, kid. Always."],
    won: ["Atta kid! Ring-a-ding-ding!"],
    plan: [egg("Plan? Kid, I've done the same night a thousand times. Every time it feels like the first.")],
  },
  margo: {
    ack: ["Mm-hm. Exactly, darling."],
    joke: ["I asked for a drink that makes me look younger. The bartender turned down the lights."],
    glad: ["That's my sugar. Shine on."],
    sympathy: ["Oh, honey. Have a water, fix your lipstick, go again."],
    dunno: ["Haven't a clue, sugar. I just look fabulous."],
    tips: ["Five drinks makes you fifty percent luckier, honey. A sixth and you'll be sick on your shoes.", "Get up to the boutique on the Promenade. Shades and a fedora. Instant mystery."],
    good_here: ["The pool party, darling. And the boutique. In that order."],
    first_time: ["Oh, a fresh one! Get your key card at the front desk, sugar, then go up and see the suite."],
    whats_hot: ["Me, darling. And the pool."],
    won: ["Look at you, sugar! Take a bow!"],
    plan: [egg("Darling, I have a feeling we all start over when you leave. So don't leave.")],
  },
  priya: {
    ack: ["Totally. Agreed."],
    joke: ["I made a spreadsheet of my losses. It's my most successful spreadsheet."],
    glad: ["Love that! Data says you're thriving."],
    sympathy: ["Variance. It's variance. It's not personal. Drink some water."],
    dunno: ["No idea. And I usually know everything."],
    tips: ["Your luck is just a reroll on a loss. Ten percent per drink, capped at fifty. That's real math.", "Hold'em here is five-ten blinds, no limit. Regulars have styles. One of them bluffs constantly."],
    good_here: ["The blackjack tables. Dealer stands on soft seventeen. That's the good rule."],
    first_time: ["Okay, onboarding: key card from the front desk, then your bag up to the suite. Then fun."],
    whats_hot: ["Blackjack. It's the only one I can model properly."],
    won: ["Yes! Expected value, achieved!"],
    plan: [egg("Plan is to optimize. Also to find out who wrote the odds for this place. I have notes.")],
  },
  destiny: {
    ack: ["Yes! Totally! Yes!"],
    joke: ["My fiancé said no strippers. So we got a magician! He made my drink disappear! [giggles]"],
    glad: ["Yay! I love that for you!"],
    sympathy: ["Oh no! Come here! Hug! And water! Hug and water!"],
    dunno: ["I don't know anything! I'm getting married!"],
    tips: ["Drinks make you lucky! Like, actually! But six makes you sick, so like, five. Five is the vibe.", "Go to the pool! Nixie Vale comes on like a minute after you get there!"],
    good_here: ["Nixie Vale at the pool! She's literally my favorite person ever!"],
    first_time: ["Oh my gosh, welcome! Get a drink, go to the pool, and dance! That's it! That's the night!"],
    whats_hot: ["The pool party! Duh! Woo!"],
    won: ["Ahh! You won! I'm so happy for you!"],
    plan: [egg("Plan? Get married! Wait, is this the wedding? Is this all the wedding? [gasps]")],
  },
  eleanor: {
    ack: ["Quite so, dear."],
    joke: ["My husband once said he'd quit while ahead. He was never ahead, so he never quit."],
    glad: ["How lovely, dear."],
    sympathy: ["Never mind, dear. Something with ice and a little patience."],
    dunno: ["I couldn't say, dear. Ask the young man at the desk."],
    tips: ["At poker, dear, cup your cards to peek and sweep them to the dealer to fold. Never show your face.", "Drink, and you'll find the cards a touch kinder. But you'll stumble, dear. Everything costs."],
    good_here: ["The poker room, dear. Civilised. And the decanter on the side table is very good."],
    first_time: ["Welcome, dear. Do check in first, and take your bag up to your room. It's simply done."],
    whats_hot: ["Poker, dear. It always is for those who wait."],
    won: ["Well done, dear. Now leave the table. Nobody ever does."],
    plan: [egg("I've stood at this table, dear, for what feels like an eternity. Perhaps it has been.")],
  },
  kayla: {
    ack: ["Oh, ya, for sure!"],
    joke: ["I'm a nurse. People ask what the worst part is. Honestly? This hotel's carpet. [laughs]"],
    glad: ["Oh, that's so good to hear, hon!"],
    sympathy: ["Aw, hon. Sit down, drink some water. That's my professional advice."],
    dunno: ["Oh, gosh, I don't know, hon. Maybe ask the front desk?"],
    tips: ["Drinking makes you luckier here, ya, but too much and you get sick. Water fixes it faster, hon.", "Down on B there's bowling! You swing your arm and let go, and twist your wrist for a hook!"],
    good_here: ["The bowling lanes! And the food court! The gelato lady is so sweet!"],
    first_time: ["Me too, sorta! Get a key card at the front desk, hon. Elevators won't go anywhere fun without it."],
    whats_hot: ["Oh, the gelato. Not the games. The gelato."],
    won: ["Oh, holy cow! Good for you, hon!"],
    plan: [egg("My plan? Not to wake up in the break room and find out this was all a dream. [laughs]")],
  },
  rosa: {
    ack: ["Mm. Yes."],
    joke: ["A man asked me how to win at roulette. I told him, own the wheel."],
    glad: ["Good. Stay that way."],
    sympathy: ["It happens. Stand up, drink water, try another table."],
    dunno: ["I don't know. And I know most things."],
    tips: ["Craps. Toss a chip to the middle and call it out. The chip says how much. The dealers do the rest.", "Luck comes with the drinks. So does a weak punch. Remember that before you start trouble."],
    good_here: ["Craps. Loud people, honest dice."],
    first_time: ["First time. Then watch first. Then play small."],
    whats_hot: ["The table you're not at. Always."],
    won: ["Good. Now walk away. Nobody does."],
    plan: [egg("I have a plan. I won't tell you. You might be one of them.")],
  },
  // --- Staff (they can talk about their own games) -----------------------------------------------
  bartender: {
    ack: ["Mm-hm, I hear you, hon."],
    joke: ["A guy asked for something strong. I poured him a water and told him it's the strongest thing I've got. [laughs]"],
    glad: ["Love to hear it. Cheers to that."],
    sympathy: ["Aw. Let me get you a water. On the house. It always is."],
    good_here: ["Everything's good. But every drink's ten percent more luck out there, up to five. Then I cut you off."],
    menu: ["Cocktails, beer, champagne, shots. Water's free. Each real drink's a little more luck, hon."],
    strong: ["Strong, sure. Just know a sixth drink and you're sick. I'll be pouring you water."],
    tips: ["Tip from the bar: luck wears off about a drink every nine minutes. Pace it, hon."],
    dunno: ["Couldn't tell you, hon. Front desk's in the Lobby."],
    smoke: [egg("Smoke? Hon, I don't even think this building has an outside. Kidding. Mostly.")],
  },
  waiter: {
    ack: ["Very good."],
    glad: ["Splendid. Enjoy the evening."],
    sympathy: ["Sorry to hear it. May I suggest a water? It clears the head."],
    tips: ["Just take one off the tray. A drink in hand and you're feeling luckier, I'm told."],
    dunno: ["I'm afraid I couldn't say. The front desk might."],
    good_here: ["The terrace, for the fountains. Bring a glass."],
  },
  waitress: {
    ack: ["You got it!"],
    glad: ["Aw, yay! Have fun!"],
    sympathy: ["Oh no! Here, take a drink. Or a water! Water's good too!"],
    tips: ["Grab one off my tray! Every drink's a little more luck. Just not too many, okay?"],
    dunno: ["Oh, I don't know! Maybe ask at the front desk?"],
    good_here: ["The pool party! When Nixie's on, it's crazy!"],
  },
  dealer: {
    how_play: ["Get closer to twenty-one than me without going over. I stand on all seventeens. Blackjack pays three to two."],
    tips: ["Basic strategy: stand on hard seventeen, always split aces and eights. And a drink or two never hurts your luck."],
    whats_hot: ["Blackjack's paying three to two tonight, like always. That's as hot as it gets."],
    rigged: ["Not rigged. Six decks, shuffled. Though I hear the drinks give you a second card when the first one's bad."],
    won: ["Nice hand! Congratulations!"],
    glad: ["Love that. Good luck out there."],
    dunno: ["Not sure, sorry. Security might know."],
    all_good: [egg("No worries. Between you and me, sometimes I think the cards deal themselves.")],
  },
  croupier: {
    how_play: ["Place your chips on a number or a colour. A single number pays thirty-five to one. Then the ball decides."],
    tips: ["Double zero wheel, monsieur. Red or black is nearly even money. A number, a little romance."],
    whats_hot: ["The wheel has no memory. But you may have a feeling. Follow it."],
    rigged: ["Never. The wheel is honest. Though a lucky player gets a second look at a losing spin, they say."],
    won: ["Félicitations. Beautifully played."],
    glad: ["Very good. Enjoy your evening."],
    dunno: ["I couldn't say. The front desk, perhaps."],
    all_good: [egg("Of course. You know, I have spun this wheel exactly the same way for a very, very long time.")],
  },
  stickman: {
    how_play: ["Pass line, baby! Seven or eleven wins on the come out. Then hit your point before a seven!"],
    tips: ["Toss a chip in the middle and call it! Hard eight! Yo eleven! The chip's the bet, we do the rest!"],
    whats_hot: ["This table! Field pays double on two, triple on twelve! Ten dollar minimum! Step up!"],
    rigged: ["Rigged?! These dice bounce off the back wall, baby! Real physics! Pure luck!"],
    won: ["Winner winner! Pay the line!"],
    glad: ["That's what I like to hear! Let's roll!"],
    dunno: ["No clue, champ! But the dice are hot!"],
    all_good: [egg("All good, champ! Fun fact, I've never seen these dice land the same way twice. Spooky, right?")],
  },
  security: {
    ack: ["Understood."],
    fight: ["You start something, finish it clean. And no, an uppercut while they're going down doesn't make it fair."],
    drunk: ["You've had a few. Water at the bar, sit down a minute. You'll be fine."],
    help_offer: ["Need something? Key cards at the front desk. Lifts by the Lobby. Exit's out front."],
    all_good: [egg("We're good. Between us, I've never once seen the end of this hallway.")],
  },
  desk_elena: {
    check_in: ["Here's your key card. It opens your suite and the lift's floors. One card in the car takes your whole group."],
    help_offer: ["The lifts are just past the desk. Your bag can come up with you to the suite."],
    glad: ["Wonderful. Enjoy your evening."],
    sympathy: ["I'm so sorry. Perhaps a drink at Bar Lago? Water's always free there."],
    dunno: [egg("I'm afraid I don't know. Funny, nobody's ever asked me that before. Nobody's ever asked me anything else, either.")],
  },
  desk_marco: {
    check_in: ["You're all set! Key card's for the lifts. Without it they only do the Lobby and the casino."],
    help_offer: ["Lifts are right there! M for the Promenade, B for bowling. Have fun!"],
    glad: ["Awesome! Have a great night!"],
    sympathy: ["Oh, man, sorry. The pool party might cheer you up! It's on the pool deck."],
    dunno: ["Not sure! But I can check. Actually, I can't. But good luck!"],
  },
  // --- Your crew ---------------------------------------------------------------------------------
  crew_rocco: {
    joke: ["How do you leave Vegas with a small fortune? Bring Dev's! [big laugh]"],
    plan: ["Here's the plan: check in, get a key, then we tear up the tables and see Nixie at the pool!", "Plan's simple. Drinks for luck, but not six. Nobody's carrying you."],
    lets_go: ["Let's go! Casino floor, then the pool! Move it!"],
    tired: ["Tired?! It's the last night of the Palazzo! Sleep on the plane!"],
    ask_person: ["Dunno, man. Ask the front desk, they know everybody."],
    dunno: [egg("No idea. Honestly, sometimes I feel like I only exist when you're looking at me.")],
  },
  crew_dev: {
    joke: ["Rocco said he'd only have one drink. He meant one at a time."],
    plan: ["Plan: you win, we drink, Rocco gets sick on drink six. Like always.", "If you're in VR, point at the felt and pinch at the tables. Way easier than juggling chips."],
    lets_go: ["Fine. Let's go. Somebody grab Mikey."],
    tired: ["Tired? Sit down, have a water. Then we keep going. That's the deal."],
    ask_person: ["No clue. Ask security. They love questions. They don't."],
    dunno: [egg("Dude, I don't know. I don't even know what I had for breakfast. Did we have breakfast? Did breakfast exist?")],
  },
  crew_mikey: {
    joke: ["Knock knock. Who's there? Vegas. Vegas who? Vegas the best night ever! [laughs] I'm so sorry."],
    plan: ["We should totally see the fountains from the terrace! And Nixie! And bowling! Everything!", "Bring your bag up to the suite! It's got windows like, the whole wall!"],
    lets_go: ["Yes! Let's go! Wait for me!"],
    tired: ["Me too. Can we sit? Sitting makes the room stop spinning faster."],
    ask_person: ["Oh! I don't know! But I'll ask! Actually, you ask. I'm shy."],
    dunno: [egg("I don't know, man. Do you ever look at your hands and they look kinda... low poly?")],
  },
  nixie: {
    when_show: ["Soon! A minute or two after you get out to the pool, we're on. Grab a spot up front!"],
    love_nixie: ["Aww! You're the best! Stay for the whole set, okay?"],
    dunno: [egg("No idea! Sometimes I think the song just plays me. [laughs] Is that weird?")],
  },
};

/** A third helping for the regulars: when you say you're drunk, or tired (talk.ts drunk, tell_tired). */
const MORE_TALK_2: Record<string, TalkLines> = {
  vinnie: { drunk: ["Ha! You're feelin' it! Lucky as a saint, slow as a turtle. Grab a water, my friend."], tired: ["Tired? It's the last night of the Palazzo! Sleep on the plane, my friend!"] },
  dale: { drunk: ["Easy there, son. Five's plenty. Sit down a spell and drink a water."], tired: ["Then sit a spell. Chair's free. Night ain't goin' anywhere."] },
  marcus: { drunk: ["Bro, you're wobbly! Lucky, but wobbly. Water, then the pool!"], tired: ["Nah, nah, no sleeping! Nixie hasn't even gone on yet!"] },
  reggie: { drunk: ["You're rather tight, old sport. Luckier, yes, but do have a water before you fall over."], tired: ["Then sit. One is allowed to sit in Vegas. I checked."] },
  tommy: { drunk: ["Okay, that's like four or five drinks? That's max luck! Don't do six! Six makes you sick!"], tired: ["Me too! It's like two in the morning in Ohio! Wait, it's later. Earlier? I don't know!"] },
  sal: { drunk: ["Easy, kid. You're lucky now. One more and you're sick. Water, kid."], tired: ["Sit with me a minute, kid. The piano's better sitting down."] },
  margo: { drunk: ["Sugar, you're swaying. Lucky, sure, but sway into a water."], tired: ["Darling, tired is for tomorrow. And tomorrow's cancelled."] },
  priya: { drunk: ["You're at like plus forty percent luck and minus forty percent balance. Water. Now."], tired: ["Tired? Sit down at blackjack. It counts as resting."] },
  destiny: { drunk: ["Ooh, you're tipsy! Same! We're so lucky right now! [giggles]"], tired: ["No! No sleeping! It's my bachelorette!"] },
  eleanor: { drunk: ["You're unsteady, dear. Sit down, and ask the bartender for a water. It's free, and it works."], tired: ["Then sit, dear. There's a chair by the poker table with my name on it. Take it."] },
  kayla: { drunk: ["Oh, hon, you're tipsy! Sit down and get some water, you'll feel better faster."], tired: ["Oh, I hear ya. Twelve-hour shifts, hon. Sit down a bit, ya?"] },
  rosa: { drunk: ["You're drunk. Lucky, but slow. Don't start a fight tonight."], tired: ["Then sit. Watch. You learn more watching."] },
  // The Promenade's cooks and the boutique's clerk: what's good, by their counter.
  cook_pizza: { good_here: ["Pal, the pepperoni. Take a slice right off the pass. It's real, it's hot, it's yours."], dunno: ["Beats me, pal. I just make the pies."] },
  cook_burger: { good_here: ["The double, partner! Order at the counter, pick it up hot, eat it bite by bite!"], dunno: ["Couldn't tell ya, partner! Ask the front desk!"] },
  cook_noodles: { good_here: ["The noodles. Obviously. Order here, pick them up, eat slowly."], dunno: ["No idea. I know noodles."] },
  cook_gelato: { good_here: ["Pistachio! Or take a cone right out of the case, eh? Bellissimo!"], dunno: ["Ah, I don't know! Sorry, cara!"] },
  clerk: { good_here: ["Shades and a fedora. Your friends see whatever you wear. That's the point, isn't it?"], dunno: [egg("I couldn't say. Honestly, I'm not sure this boutique has a back room. Or a back.")] },
};
for (const [id, set] of Object.entries(MORE_TALK_2)) {
  const own = (MORE_TALK[id] ??= {});
  for (const [k, list] of Object.entries(set) as [keyof TalkLines, string[]][]) (own[k] ??= []).push(...list);
}

/** The new comebacks when you say something near them (nearlines.ts kinds), by speaker. */
export const MORE_NEAR: Record<string, Partial<Record<NearKind, string[]>>> = {
  vinnie: {
    compliment: ["Ha! You got taste, my friend. Real taste."],
    laugh: ["[laughs] Okay, okay, you're funny. I'll allow it."],
    gamble: ["Now you're talkin'! Get a drink first. Luck likes a drink."],
    party: ["[laughs] Pool party, my friend! Vinnie dances like a tornado!"],
    flirt: ["[laughs] Flattery! It'll get you everywhere. Almost."],
    thanks: ["For you? Anything, my friend."],
    conference: ["The keynote? Fell asleep. Woke up at craps. Best keynote ever."],
    excuse: ["Pardon me, pardon me! Go ahead."],
  },
  dale: {
    compliment: ["Well, shucks. Thank ya."],
    laugh: ["[chuckles] You're a funny one, partner."],
    gamble: ["Easy, son. A drink's ten percent luck. Patience is the rest."],
    party: ["Pool party? I'll hold the drinks."],
    flirt: ["[chuckles] Son, I'm older than this carpet."],
    thanks: ["Sure thing, partner."],
    conference: ["Conference. Folks in lanyards learnin' about synergy. I'll take the poker room."],
    excuse: ["Comin' through? Go on, partner."],
  },
  marcus: {
    compliment: ["Ayy, thanks! You look good too, my guy!"],
    laugh: ["[laughs] Yo, I'm crying! That's so good!"],
    gamble: ["Let's get it! Drinks first though, for the luck!"],
    party: ["Pool party! Nixie Vale! Let's gooo!"],
    flirt: ["[laughs] I'm flattered, but I'm on groom duty!"],
    thanks: ["Always, my guy."],
    conference: [egg("Bro, conference? What conference? I don't remember a before. Did we have a before?")],
    excuse: ["Oh, my bad! Go ahead, go ahead."],
  },
  reggie: {
    compliment: ["How very kind. One does try."],
    laugh: ["[chuckles] Oh, very good. Very good indeed."],
    gamble: ["Splendid. Have a drink first. Apparently it's practically scientific."],
    party: ["I shall attend the pool party. Under protest."],
    flirt: ["Oh, my. I shall need a moment. And a gin."],
    thanks: ["Don't mention it."],
    conference: ["I'm told there was a conference. I'm told I attended."],
    excuse: ["Do pass, by all means."],
  },
  tommy: {
    compliment: ["Oh! Thanks! Nobody's ever said that! Ever!"],
    laugh: ["[laughs] Oh, that's funny! I'm writing that down!"],
    gamble: ["Okay! But drink first! Plus ten percent per drink! I checked!"],
    party: ["The pool party? Okay! I'll dance! Badly!"],
    flirt: ["Oh! Oh, gosh. I'm going to go stand by the slots now."],
    thanks: ["Oh! You're welcome! Anytime!"],
    conference: ["The conference! There was a whole panel on spreadsheets! It was beautiful!"],
    excuse: ["Sorry! Sorry. Yes. Go."],
  },
  sal: {
    compliment: ["Thanks, kid. The suit's older than you."],
    laugh: ["[laughs] Kid, that's a good one. That's a keeper."],
    gamble: ["Go on, kid. Have one drink for luck. Not six."],
    party: ["Pool party? Kid, I'll be the one by the bar, humming."],
    flirt: ["[laughs] Kid, my dancing days are behind me. Mostly."],
    thanks: ["Anytime, kid."],
    conference: [egg("Conference? Kid, I've been in this lobby since nineteen seventy-six. I think. Time's funny here.")],
    excuse: ["Go on through, kid."],
  },
  margo: {
    compliment: ["Darling, I know. But keep going."],
    laugh: ["[laughs] Oh, you're wicked. I like you."],
    gamble: ["Have a drink first, sugar. Luck loves a little gin."],
    party: ["Pool party? Honey, I'll show those kids how it's done."],
    flirt: ["[laughs] Easy, sugar. I eat sweet talkers for breakfast."],
    thanks: ["You're welcome, darling."],
    conference: ["Conferences. Darling, the only keynote I attend is the band."],
    excuse: ["Squeeze by, sugar. Mind the sequins."],
  },
  priya: {
    compliment: ["Thank you! I'll add it to the dataset."],
    laugh: ["[laughs] Okay, that was actually funny."],
    gamble: ["Smart. Drink first though. Each one's a reroll on a loss. That's the edge."],
    party: ["Pool party? Yes! My friends are definitely there. Somewhere."],
    flirt: ["[laughs] Cute! But I'm on a girls' trip."],
    thanks: ["You got it!"],
    conference: ["Ugh, the conference. My calendar says I'm in a breakout room. My calendar is wrong."],
    excuse: ["Oh! Sorry! Go!"],
  },
  destiny: {
    compliment: ["Oh my gosh, thank you! You're so sweet!"],
    laugh: ["[giggles] Stop! You're so funny!"],
    gamble: ["Yes! Drinks make you lucky! Let's get drinks!"],
    party: ["Woo! Pool party! Nixie! Let's go, let's go!"],
    flirt: ["[giggles] Oh my gosh! I'm getting married! But thank you!"],
    thanks: ["Aww, of course!"],
    conference: ["What conference? I'm on my bachelorette! Woo!"],
    excuse: ["Oh! Sorry! Go, go!"],
  },
  eleanor: {
    compliment: ["Thank you, dear. Pearls are forgiving."],
    laugh: ["[soft laugh] How amusing, dear."],
    gamble: ["Patience first, dear. And perhaps one drink. It does seem to help."],
    party: ["The pool, dear? I'll watch from a chair."],
    flirt: ["[laughs softly] Oh, dear. How sweet. How hopeless."],
    thanks: ["You're most welcome, dear."],
    conference: ["My husband attended conferences. He called them business. I called them Vegas."],
    excuse: ["Of course, dear. After you."],
  },
  kayla: {
    compliment: ["Oh, thanks, hon! You're so nice!"],
    laugh: ["[laughs] Oh, you're a hoot!"],
    gamble: ["Oh, have a drink first, they say it makes you lucky! Just one or two!"],
    party: ["The pool party? Oh, ya, I'm in!"],
    flirt: ["[laughs] Oh, stop it! You're making me blush!"],
    thanks: ["Oh, you're welcome, hon!"],
    conference: ["Oh, I'm not with the conference! I'm just on vacation! My first in forever!"],
    excuse: ["Oh, sorry, hon! Go right ahead!"],
  },
  rosa: {
    compliment: ["Mm. I know."],
    laugh: ["[laughs softly] Okay. That was funny."],
    gamble: ["Drink first. It helps the cards. It doesn't help your feet."],
    party: ["The pool. Maybe. If it's dark enough."],
    flirt: ["[laughs softly] Careful, cariño."],
    thanks: ["De nada."],
    conference: ["I don't do conferences. I do tables."],
    excuse: ["Go."],
  },
  bartender: {
    gamble: ["Every drink I pour is ten percent more luck, hon. Up to five. Then you get a water."],
    thanks: ["Anytime, hon. Come back soon."],
    laugh: ["[laughs] You're trouble. I like trouble."],
  },
  waiter: {
    thanks: ["My pleasure entirely."],
    compliment: ["Very kind of you. Thank you."],
  },
  waitress: {
    thanks: ["Aw, you're welcome!"],
    compliment: ["Aw, thanks! It's the dress!"],
  },
  croupier: {
    thanks: ["Avec plaisir."],
    gamble: ["Place your chips, please. The wheel is waiting."],
  },
  stickman: {
    thanks: ["You got it, champ!"],
    gamble: ["That's the spirit! Toss a chip in, call it out!"],
  },
  dealer: {
    thanks: ["You're welcome! Good luck."],
    gamble: ["Have a seat! First card's coming."],
  },
  crew_rocco: {
    laugh: ["[big laugh] That's what I'm talkin' about!"],
    party: ["Pool party! Let's go, boys!"],
  },
  crew_dev: {
    laugh: ["[dry laugh] Okay. That was good. Don't let it go to your head."],
    party: ["Pool party. Fine. I'll pretend to dance."],
  },
  crew_mikey: {
    laugh: ["[giggles] Dude! That's so funny!"],
    party: ["Pool party! I'm gonna dance so hard!"],
  },
};

/** A hello and a toast of their own when you say one near them (before their quip or toast). */
const MORE_NEAR_2: Record<string, Partial<Record<NearKind, string[]>>> = {
  vinnie: { greet: ["Hey hey! My friend! Look who's here!"], cheers: ["Salute! To luck, my friend!"] },
  dale: { greet: ["Evenin', partner."], cheers: ["Here's to ya, partner."] },
  marcus: { greet: ["Ayyy! What's good!"], cheers: ["Cheers, my guy!"] },
  reggie: { greet: ["Ah. Good evening."], cheers: ["Cheers. Do pace yourself."] },
  tommy: { greet: ["Oh! Hi! Hello! Hi!"], cheers: ["Cheers! Ten percent luckier! Woo!"] },
  sal: { greet: ["Hey, kid. Good to see ya."], cheers: ["Salud, kid."] },
  margo: { greet: ["Well, hello, gorgeous."], cheers: ["Cheers, darling. Bottoms up."] },
  priya: { greet: ["Hey! Hi!"], cheers: ["Cheers! To the second chance on every loss!"] },
  destiny: { greet: ["Hiii! Oh my gosh, hi!"], cheers: ["Woo! Cheers! [giggles]"] },
  eleanor: { greet: ["Good evening, dear."], cheers: ["Chin chin, dear."] },
  kayla: { greet: ["Oh, hi there, hon!"], cheers: ["Cheers, hon! Oh, this is fun!"] },
  rosa: { greet: ["Mm. Hello."], cheers: ["Salud."] },
};
for (const [id, set] of Object.entries(MORE_NEAR_2)) {
  const own = (MORE_NEAR[id] ??= {});
  for (const [k, list] of Object.entries(set) as [NearKind, string[]][]) (own[k] ??= []).push(...list);
}

/** Every line in this file (tests: the new lines wait for their takes; the older ones are all recorded). */
export function moreLines(): Set<string> {
  const all = new Set<string>();
  for (const g of Object.values(MORE_GUEST)) for (const l of Object.values(g)) for (const t of l) all.add(t);
  for (const set of [...Object.values(MORE_TALK), ...Object.values(MORE_NEAR)]) for (const l of Object.values(set)) for (const t of l ?? []) all.add(t);
  for (const l of Object.values(MORE_CREW)) for (const t of l ?? []) all.add(t);
  return all;
}

/** The crew's chatter (speech.ts CREW_LINES), said by any of the three. */
export const MORE_CREW: Partial<Record<CrewMoment, string[]>> = {
  idle: [
    "Every drink's ten percent more luck, up to five. Don't do six. Trust me.",
    "Did you get the key card yet? Front desk, in the Lobby. Wait in line.",
    "We should get your bag up to the suite. Then we're free.",
    "Pool party's downstairs. Nixie Vale comes on a minute or two after you get there.",
    "Craps trick: toss a chip in the middle and just yell the bet. The stickman handles it.",
    "Somebody said they're blowing this place up at first light. Last night, boys.",
    "Grab a water at the bar if you're wobbly. It's free.",
    "Promenade's on M in the elevator. Pizza, burgers, noodles, gelato.",
    "Poker room's through the west wall. There's always a seat.",
    egg("You ever notice nobody in here ever goes to sleep? Like, ever?"),
    egg("Dude. What if we're in a simulation and somebody's playing us in VR right now?"),
  ],
  loss: ["Have a drink, it's literally luck. Run it back.", "Variance, man. Water, then again."],
  win: ["The luck is working! Keep 'em coming!"],
};
