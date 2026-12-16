/**
 * NEW lines for the mood system (mood.ts, talk.ts): what people say when
 * they're fed up with you, when you ask them something they don't know, when
 * they're glad to see you, when you take their drink (or their money:
 * `steal_money`, theftwatch.ts), and when you hurt
 * someone right next to them. Pure data, tone-tagged by key (tones.ts
 * MOOD_KEY_TONE). Each is recorded in its speaker's own ElevenLabs voice
 * (scripts/voice-lines.ts lists them in tools/voices/eleven-lines.json); until
 * then the nearest recorded line of the same tone answers instead, or (none)
 * body language alone. Never the browser's voice.
 *
 * Unhappy lines are curt, sad or hostile ("Get away from me."); staff stay
 * professional but cold. Your crew (different people on every machine) and
 * the performers on stage don't keep a mood.
 */

export type MoodKey = 'unhappy' | 'dunno' | 'dunno_cold' | 'happy' | 'steal' | 'steal_money' | 'witness' | 'offer' | 'offer_ok';
export const MOOD_KEYS: readonly MoodKey[] = ['unhappy', 'dunno', 'dunno_cold', 'happy', 'steal', 'steal_money', 'witness', 'offer', 'offer_ok'];

export type MoodLines = Record<MoodKey, string[]>;

export const MOOD_LINES: Record<string, MoodLines> = {
  // --- The regulars --------------------------------------------------------------------------
  vinnie: {
    unhappy: ['Get away from me, pal.', "Not now. I'm not in the mood.", 'Beat it. Go on.', "You and me? We're not friends."],
    dunno: ["I don't know, my friend. Maybe ask somebody else.", 'Beats me. Ask one of the staff, they know.'],
    dunno_cold: ['Ask somebody else.', 'Do I look like the information desk?'],
    happy: ['Hey! There he is! My favorite person in this whole place!'],
    steal: ['Hey! What do you think you\'re doin\'?', "That's mine, pal! Put it back!"],
    steal_money: ["Hey! That's my money, pal! Put it back!"],
    witness: ['Whoa, whoa! Take it easy!', 'Hey! What is wrong with you?'],
    offer: ['Hey, let me buy you a drink, my friend!', "Next round's on Vinnie! What're you havin'?"],
    offer_ok: ["Atta boy! Here, this one's on me."],
  },
  dale: {
    unhappy: ['Get away from me, son.', "I'd rather be alone right now.", 'Go on. Git.', "Not interested, partner."],
    dunno: ["I don't rightly know, partner. Maybe ask someone else.", 'No idea. Try the front desk.'],
    dunno_cold: ['Ask somebody else.', "Don't know. Don't care."],
    happy: ["Well, if it isn't my favorite person in Vegas. Good to see ya."],
    steal: ['Hey now! What do you think you\'re doin\'?', "That's my drink, son."],
    steal_money: ["Those are my chips, son. Put 'em back."],
    witness: ['Whoa there! Easy!', 'Now that ain\'t right.'],
    offer: ['Let me buy you a drink, partner.', "Next round's on me, son."],
    offer_ok: ['Good man. Here ya go.'],
  },
  marcus: {
    unhappy: ['Bro, get away from me.', 'Nah. Not you. Not now.', "I'm good, man. Leave me alone.", 'Vibe killer. Seriously.'],
    dunno: ["I don't know, man. Maybe ask somebody else.", 'No clue, bro. Ask the staff.'],
    dunno_cold: ['Ask someone else.', "Why are you asking me? Go away."],
    happy: ['Ayy, my guy! You make this party better, for real!'],
    steal: ['Yo! What do you think you\'re doing?', "Bro, that's mine!"],
    steal_money: ['Yo! Those are my chips, bro!'],
    witness: ['Whoa! Yo, chill!', 'Bro! Take it easy!'],
    offer: ['Yo, let me buy you a drink!', "Next round's on me, my guy!"],
    offer_ok: ["Let's go! Here, that's yours."],
  },
  reggie: {
    unhappy: ['Kindly get away from me.', 'Leave me be, would you?', 'I have nothing further to say to you.', 'Not now. Not ever, frankly.'],
    dunno: ["I'm afraid I don't know. Perhaps ask someone else.", "No idea, old chap. Do try the front desk."],
    dunno_cold: ['Ask someone else.', 'Do I look like a tourist information booth?'],
    happy: ['Ah, splendid! Delighted to see you again, truly.'],
    steal: ['I say! What do you think you\'re doing?', 'Excuse me, that is my drink.'],
    steal_money: ['I say! Those chips are mine!'],
    witness: ['Good heavens! Steady on!', 'I say! That is quite enough!'],
    offer: ['Do let me buy you a drink.', 'The next round is on me, I insist.'],
    offer_ok: ['Splendid. Here you are. Cheers.'],
  },
  tommy: {
    unhappy: ['Um, can you just leave me alone?', "I don't really want to talk right now.", 'Please go away.', "You're kind of ruining my trip."],
    dunno: ["Oh, gosh, I don't know. Maybe ask someone else?", "No idea, sorry! Maybe the front desk?"],
    dunno_cold: ['Ask someone else.', "I don't know. Please go away."],
    happy: ["Oh hey! You're, like, my favorite person I've met here!"],
    steal: ['Hey! What are you doing? That\'s mine!', 'Um, excuse me, that\'s my drink!'],
    steal_money: ["Hey! That's my money! I need that!"],
    witness: ['Whoa! Hey, take it easy!', 'Oh my gosh! Stop!'],
    offer: ["Can I buy you a drink? I mean, I'd like to!", "Next round's on me! Is that how you say it?"],
    offer_ok: ["Awesome! Here, this one's yours!"],
  },
  sal: {
    unhappy: ['Scram, kid.', 'Get away from me.', "I've had enough of you tonight.", 'Not now. Leave an old man alone.'],
    dunno: ["I don't know, kid. Maybe ask somebody else.", 'Beats me. Ask the young lady at the desk.'],
    dunno_cold: ['Ask somebody else.', "What am I, a tour guide? Scram."],
    happy: ["Kid! You're all right, you know that? You're all right."],
    steal: ['Hey! What do you think you\'re doin\'?', "That's my drink, kid. Hands off."],
    steal_money: ["Hey! That's my money, kid. Put it back."],
    witness: ['Whoa! Easy, easy!', 'Hey! Knock it off!'],
    offer: ['Let me buy you a drink, kid.', "Next round's on me. Don't argue."],
    offer_ok: ['Atta kid. Here. Salute.'],
  },
  margo: {
    unhappy: ['Get away from me, sweetie.', 'Not now, honey. Not ever.', 'Shoo. Go on.', "I'm not speaking to you."],
    dunno: ["I don't know, honey. Maybe ask someone else.", 'No idea, sweetie. Try the front desk.'],
    dunno_cold: ['Ask someone else, honey.', 'Do I look like I work here? Shoo.'],
    happy: ['Oh, darling! You always brighten my night!'],
    steal: ['Excuse me! What do you think you\'re doing?', "Honey, that's my drink!"],
    steal_money: ['Honey, those are my chips!'],
    witness: ['Oh my! Take it easy!', 'Sweetie, stop that right now!'],
    offer: ['Honey, let me buy you a drink.', "Next round's on me, darling."],
    offer_ok: ['Wonderful. Here you go, sweetie.'],
  },
  priya: {
    unhappy: ['Can you not? Get away from me.', "I'm busy. Go away.", 'Leave me alone, please.', "Honestly? Not in the mood."],
    dunno: ["I don't know. Maybe ask someone else.", 'No idea. Try the front desk.'],
    dunno_cold: ['Ask someone else.', "Not my problem. Go away."],
    happy: ["Oh, it's you! Okay, you're my lucky charm tonight."],
    steal: ['Hey! What do you think you\'re doing?', "Um, that's mine."],
    steal_money: ['Um, those are my chips. Put them back.'],
    witness: ['Whoa! Hey! Take it easy!', 'What is wrong with you?'],
    offer: ["Let me buy you a drink. I'm up, it's fine.", "Next round's on me!"],
    offer_ok: ["Nice. Here, that one's yours."],
  },
  destiny: {
    unhappy: ['Get away from me. Seriously.', "You're ruining my night.", 'Leave me alone, okay?', "I don't want to talk to you."],
    dunno: ["I don't know! Maybe ask someone else?", "No idea. Maybe the front desk?"],
    dunno_cold: ['Ask someone else.', "Ugh. I don't know. Go away."],
    happy: ["Oh my god, hi! You're officially invited to my wedding!"],
    steal: ['Hey! What do you think you\'re doing?', "That's my drink! Excuse you!"],
    steal_money: ["Excuse you! That's my money!"],
    witness: ['Whoa! Stop it!', 'Oh my god! Take it easy!'],
    offer: ["Let me buy you a drink! It's my party!", "Next round's on me! Wedding money!"],
    offer_ok: ['Yay! Here, cheers!'],
  },
  eleanor: {
    unhappy: ['Please, go away.', 'I would like to be left alone.', 'I have nothing to say to you.', 'Not now, young man.'],
    dunno: ["I really don't know, dear. Perhaps ask someone else.", 'No idea, dear. Try the front desk.'],
    dunno_cold: ['Ask someone else.', 'I couldn\'t say. Please, go away.'],
    happy: ['Oh, how lovely to see you again, dear.'],
    steal: ['I beg your pardon! What do you think you\'re doing?', 'That is my glass, young man.'],
    steal_money: ['I beg your pardon! Those are my chips, young man.'],
    witness: ['Oh, goodness! Stop that!', 'Gracious! Take it easy!'],
    offer: ['May I buy you a drink, dear?', 'The next round is on me, dear.'],
    offer_ok: ['Lovely. Here you are, dear.'],
  },
  kayla: {
    unhappy: ['Get away from me.', "I'm off duty. From you especially.", 'Leave me alone, okay?', "Seriously, I'm done with you."],
    dunno: ["I don't know. Maybe ask someone else.", 'No idea. Try the front desk.'],
    dunno_cold: ['Ask someone else.', 'Not my job tonight. Go away.'],
    happy: ["Hey, you! You're honestly the best part of my night."],
    steal: ['Hey! What do you think you\'re doing?', "That's mine! Give it back!"],
    steal_money: ["Hey! That's my money! Give it back!"],
    witness: ['Whoa! Hey, take it easy!', "Stop! You'll hurt someone!"],
    offer: ['Let me buy you a drink!', "Next round's on me, okay?"],
    offer_ok: ["Yay! Here, this one's yours."],
  },
  rosa: {
    unhappy: ['Get away from me.', 'Déjame en paz. Leave me alone.', 'Not now.', "I don't want to talk to you."],
    dunno: ["I don't know, mijo. Maybe ask someone else.", 'No sé. Try the front desk.'],
    dunno_cold: ['Ask someone else.', 'No sé. Go away.'],
    happy: ['Ay, look who it is! Come here, you!'],
    steal: ['Oye! What do you think you\'re doing?', "That's my drink!"],
    steal_money: ["Oye! That's my money!"],
    witness: ['Ay! Take it easy!', 'Oye! Stop that!'],
    offer: ['Let me buy you a drink, mijo!', "Next round's on me!"],
    offer_ok: ['Bueno! Here, salud!'],
  },
  // --- Staff: professional, and cold when they're unhappy -------------------------------------
  bartender: {
    unhappy: ["I'm busy. Step back from the bar, please.", "Not now. I've got customers.", "You're done here for a while.", "I'd rather you drank somewhere else."],
    dunno: ["I don't know, sorry. Maybe ask someone else.", 'No idea, hon. Try the front desk.'],
    dunno_cold: ['Ask someone else.', "Not my department."],
    happy: ['Hey, my favorite customer! Good to see you!'],
    steal: ['Hey! What do you think you\'re doing?', "That's not yours."],
    steal_money: ["Hey! That's the tip jar. Put it back."],
    witness: ['Whoa! Take it easy!', 'Hey! Not in my bar!'],
    offer: ["This one's on the house. Want it?", 'How about a drink, on me?'],
    offer_ok: ['Here you go. On the house.'],
  },
  waiter: {
    unhappy: ['Excuse me. I have other guests.', "I'd prefer you kept your distance.", 'Not now, please.', "I'm afraid I'm busy."],
    dunno: ["I'm afraid I don't know. Perhaps ask someone else.", 'No idea, sorry. The front desk would know.'],
    dunno_cold: ['Ask someone else.', 'I couldn\'t say.'],
    happy: ['Ah, a pleasure to see you again. Truly.'],
    steal: ['Excuse me! What do you think you\'re doing?', 'That belongs to a guest.'],
    steal_money: ['Excuse me! That money belongs to a guest.'],
    witness: ['Goodness! Take it easy!', 'Please! Stop that!'],
    offer: ['May I bring you a drink, compliments of the house?', 'A drink on the house, perhaps?'],
    offer_ok: ['Very good. Here you are.'],
  },
  waitress: {
    unhappy: ['Please, just leave me alone.', "I'm working. Back off.", 'Not now.', "I'm not your waitress tonight."],
    dunno: ["I don't know, sorry! Maybe ask someone else.", 'No idea! Try the front desk.'],
    dunno_cold: ['Ask someone else.', "Don't know."],
    happy: ['Hey, you! You just made my shift better!'],
    steal: ['Hey! What do you think you\'re doing?', "That's not yours, mister!"],
    steal_money: ["Hey! That's somebody's money, mister!"],
    witness: ['Whoa! Take it easy!', 'Hey! Stop!'],
    offer: ["Want a drink? This one's on me!", 'Can I get you a drink, on the house?'],
    offer_ok: ['Here you go, sweetie! Enjoy!'],
  },
  dealer: {
    unhappy: ['Please step away from my table.', "I'm working. Not now.", "I'd appreciate some space.", 'Play or move along.'],
    dunno: ["I don't know, sorry. Maybe ask someone else.", 'No idea. The front desk can help.'],
    dunno_cold: ['Ask someone else.', 'Not my department.'],
    happy: ['Welcome back! Always nice to see you at my table.'],
    steal: ['Hey! What do you think you\'re doing?', 'That belongs to a player.'],
    steal_money: ['Hey! Those chips belong to a player. Put them back.'],
    witness: ['Whoa! Easy!', 'Hey! Take it easy!'],
    offer: ['Let me get you a drink, on the house.', "How about a drink? It's on me."],
    offer_ok: ['Here you go. Enjoy.'],
  },
  croupier: {
    unhappy: ['Step away from the wheel, monsieur.', 'Not now, please.', 'I have nothing more to say to you.', 'Kindly leave my table.'],
    dunno: ["I do not know, monsieur. Perhaps ask someone else.", 'No idea, pardon. The front desk will know.'],
    dunno_cold: ['Ask someone else.', 'Not my concern.'],
    happy: ['Ah, mon ami! A pleasure, as always.'],
    steal: ['Monsieur! What do you think you are doing?', 'That is not yours.'],
    steal_money: ['Monsieur! Those chips are not yours.'],
    witness: ['Mon dieu! Take it easy!', 'Monsieur! Stop!'],
    offer: ['A drink for you, monsieur? On the house.', 'Allow me to offer you a drink.'],
    offer_ok: ['Voilà. Santé.'],
  },
  stickman: {
    unhappy: ['Beat it, pal.', "Not now. You're bad luck.", 'Get away from my table.', "You're cold, buddy. Ice cold."],
    dunno: ["I don't know, champ. Maybe ask somebody else.", 'No idea. Try the front desk.'],
    dunno_cold: ['Ask somebody else.', "What am I, a map?"],
    happy: ["Hey hey! Hot hands are back! Love you, baby!"],
    steal: ['Hey! What do you think you\'re doin\'?', "That ain't yours, pal!"],
    steal_money: ["Hey! Those chips ain't yours, pal!"],
    witness: ['Whoa whoa! Easy!', 'Hey! Knock it off!'],
    offer: ['Let me get you a drink, champ!', "Next round's on Benny!"],
    offer_ok: ['There ya go, baby! Drink up!'],
  },
  security: {
    unhappy: ['Keep walking.', 'Step back. Now.', "I've got my eye on you.", "Don't make me ask twice."],
    dunno: ["I don't know. Ask someone else.", 'Not sure. Try the front desk.'],
    dunno_cold: ['Ask someone else.', 'Move along.'],
    happy: ["You're alright. Enjoy your night."],
    steal: ['Hey. What do you think you\'re doing?', "That's not yours. Put it back."],
    steal_money: ["Those chips aren't yours. Put them back. Now."],
    witness: ['Hey! Break it up!', 'Easy! Hands down!'],
    offer: ["You've been alright. Want a drink? On me.", 'Grab a drink, on me.'],
    offer_ok: ['Here. Enjoy your night.'],
  },
  desk_elena: {
    unhappy: ["I'm with another guest.", 'Please step back from the desk.', 'Is there anything else? No? Then excuse me.', 'Not now, please.'],
    dunno: ["I'm sorry, I don't know. Maybe ask someone else.", "I'm not sure. Security might know."],
    dunno_cold: ['Ask someone else.', "I couldn't say."],
    happy: ["Welcome back! It's always a pleasure to see you."],
    steal: ['Excuse me! What do you think you\'re doing?', "That's not yours."],
    steal_money: ["Excuse me! That money isn't yours."],
    witness: ['Oh! Please, take it easy!', 'Sir! Stop that!'],
    offer: ['May I offer you a drink, on the house?', 'A welcome drink, on us?'],
    offer_ok: ['Here you are. Enjoy your stay.'],
  },
  desk_marco: {
    unhappy: ["I'm busy right now.", 'Please step aside.', "I think we're done here.", 'Not now, please.'],
    dunno: ["Sorry, I don't know. Maybe ask someone else.", "No idea. Security might know."],
    dunno_cold: ['Ask someone else.', 'Not my department.'],
    happy: ['Hey, welcome back! Great to see you.'],
    steal: ['Hey! What do you think you\'re doing?', "That's not yours."],
    steal_money: ["Hey! That money isn't yours."],
    witness: ['Whoa! Easy!', 'Hey! Take it easy!'],
    offer: ['Can I get you a drink, on the house?', 'How about a welcome drink?'],
    offer_ok: ['Here you go. Enjoy!'],
  },
  nixie: {
    unhappy: ["Please, give me some space.", "Not now. I need a minute.", "I'm going back to the band.", 'Can you not?'],
    dunno: ["I don't know! Maybe ask someone else?", 'No idea, sorry! Ask the staff.'],
    dunno_cold: ['Ask someone else.', "I don't know. Sorry."],
    happy: ["You again! You're my favorite fan, I swear!"],
    steal: ['Hey! What are you doing? That\'s mine!', "That's my water! I need that!"],
    steal_money: ["Hey! That's my money! Give it back!"],
    witness: ['Whoa! Hey! Stop!', 'Take it easy!'],
    offer: ['Let me buy you a drink after the set!', "Next round's on me!"],
    offer_ok: ['Yay! Here, cheers!'],
  },
};

/** Every new line, by speaker id (for recording: scripts/voice-lines.ts). */
export function moodLines(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, set] of Object.entries(MOOD_LINES)) out[id] = MOOD_KEYS.flatMap((k) => set[k]);
  return out;
}

export const moodOwn = (id: string, k: MoodKey): string[] => MOOD_LINES[id]?.[k] ?? [];
