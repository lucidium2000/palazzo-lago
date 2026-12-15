/**
 * NEW lines for things put in people's mouths (mouthplay.ts, mouthreact.ts):
 * a finger, a hand clamped over the mouth, a bite of food they wanted (or
 * didn't), too much food, a sip of a drink, a drink poured down them too
 * fast, and something that isn't food at all. Keyed by speaker id (the same
 * ids as moodlines.ts / givelines.ts: the regulars, the staff, your crew),
 * each recorded in that speaker's own ElevenLabs voice (scripts/voice-lines.ts
 * lists them in tools/voices/eleven-lines.json).
 *
 * Until a line is recorded it never plays: it's a caption (no moving mouth),
 * and the body language and the sound effect (the spit, the "mmph", the
 * munching, the cough) carry the moment. Where an older recorded line fits
 * the tone (a "watch it" for a finger, a thank-you for a bite) that plays
 * instead (mouthReplacement).
 *
 * The wordless parts (spitting, a muffled "mmph", chewing, a swallow, a
 * cough) are sound effects (mouthsfx.ts), never in these lines.
 */

export type MouthKey = 'finger' | 'fingerLaugh' | 'muffled' | 'accept' | 'refuse' | 'stuffed' | 'sip' | 'splutter' | 'what';
export const MOUTH_KEYS: readonly MouthKey[] = ['finger', 'fingerLaugh', 'muffled', 'accept', 'refuse', 'stuffed', 'sip', 'splutter', 'what'];

export type MouthLines = Partial<Record<MouthKey, string[]>>;

export const MOUTH_LINES: Record<string, MouthLines> = {
  // --- The regulars -----------------------------------------------------------------------------
  vinnie: {
    finger: ['[spits] Hey! Get your finger outta my mouth!'],
    muffled: ['Hey! Hands off the face, pal!'],
    accept: ["Mm! Oh, that's good! Gimme another!"],
    refuse: ["Nah, I'm good, my friend. Thanks."],
    stuffed: ["Oof. Enough, enough! I'm stuffed!"],
    sip: ["Ahh! Salute! You're all right."],
    splutter: ["[coughing] Easy! You're drownin' me!"],
    what: ["[spits] What is that?! That ain't food!"],
  },
  dale: {
    finger: ['[spits] Son, where has that finger been?'],
    muffled: ['Get your hand off my face, son!'],
    accept: ['Mm-mm! Now that hits the spot.'],
    refuse: ["Thank ya, but I'll pass."],
    stuffed: ["Whoa there. I'm full as a tick."],
    sip: ['Ahh. Well, thank ya kindly.'],
    splutter: ['[coughing] Lord! Slow down, son!'],
    what: ['[spits] What in tarnation was that?'],
  },
  marcus: {
    finger: ['Yo! Ew! Finger out of my mouth, man!'],
    muffled: ['Bro! Hands off!'],
    accept: ["Mm! Okay, okay. That's actually fire."],
    refuse: ['Nah, I\'m good. Did you just try to feed me?'],
    stuffed: ["Bro, I'm stuffed. I'm done."],
    sip: ["Ayy! Okay, good lookin' out!"],
    splutter: ['[coughing] Bro! Too much! Too much!'],
    what: ['[spits] What was that?! No!'],
  },
  reggie: {
    finger: ['[sputters] I say! Remove your finger at once!'],
    muffled: ['Unhand my face this instant!'],
    accept: ['Mm! Oh. Rather good, actually.'],
    refuse: ['No, thank you. I can feed myself.'],
    stuffed: ["No more, I beg you. I'm quite full."],
    sip: ['Ahh. How very kind. Cheers.'],
    splutter: ["[spluttering] Good heavens! I'm soaked!"],
    what: ['[spits] What on earth was that?'],
  },
  tommy: {
    finger: ['Dude! Ew! Was that your finger?!'],
    muffled: ["Dude! I can't breathe!"],
    accept: ["Mm! Oh my gosh, that's so good!"],
    refuse: ["Oh, um, I'm good, thanks!"],
    stuffed: ["Dude, I'm so full. I can't."],
    sip: ['Whoa! Okay! Thanks, dude!'],
    splutter: ["[coughing] Dude! It's up my nose!"],
    what: ['[spits] Ugh! What was that?!'],
  },
  sal: {
    finger: ['[spits] A finger in my mouth? Bad idea, kid.'],
    muffled: ['Take your hand off my face. Now.'],
    accept: ['Mm. Not bad. Not bad at all.'],
    refuse: ["I don't eat off strangers, kid."],
    stuffed: ["Enough, kid. I'm stuffed."],
    sip: ['Ahh. Thanks, kid.'],
    splutter: ["[coughing] You tryin' to drown me, kid?"],
    what: ['[spits] You trying to poison me?'],
  },
  margo: {
    finger: ["Ew! Honey, I don't know where that's been!"],
    fingerLaugh: ['[laughs] Oh, honey. Buy me dinner first.'],
    muffled: ['Watch the lipstick, honey!'],
    accept: ['Mm! Oh, you spoil me, darling.'],
    refuse: ["Not tonight, honey. I'm watching my figure."],
    stuffed: ["Honey, no more! The dress won't zip!"],
    sip: ['Mm! A girl could get used to this.'],
    splutter: ['[coughing] My makeup! Honey, really?!'],
    what: ['[spits] Honey, that is not edible!'],
  },
  priya: {
    finger: ['Ew! Did you just put your finger in my mouth?!'],
    muffled: ['What are you doing?! Hands off!'],
    accept: ["Mm! Okay, that's really good."],
    refuse: ['Um, no thanks. Did you just try to feed me?'],
    stuffed: ["Okay, no more. I'm so full."],
    sip: ['Oh! Okay, thank you! Ha!'],
    splutter: ["[coughing] Stop! It's all over me!"],
    what: ['[spits] What?! No! Why?!'],
  },
  destiny: {
    finger: ['Ew, ew, ew! Your finger was in my mouth!'],
    fingerLaugh: ["[giggling] Oh my god, you're so weird! I love it!"],
    muffled: ['Hey! Not the makeup!'],
    accept: ['Mm! Oh my god, carbs! Thank you!'],
    refuse: ["No thanks! I'm saving room for tequila!"],
    stuffed: ["Stop! I'm so full!"],
    sip: ['Woo! Thank you! Another one!'],
    splutter: ["[coughing] Oh my god, it's in my hair!"],
    what: ["[spits] Ew! That's not a snack!"],
  },
  eleanor: {
    finger: ['[appalled] Young man! Fingers out of my mouth!'],
    muffled: ['Goodness! Let go of me!'],
    accept: ['Mm! Oh, how lovely. Thank you, dear.'],
    refuse: ["No, thank you, dear. I'm quite all right."],
    stuffed: ["Oh, no more, dear. I'm stuffed."],
    sip: ['Oh! Well, thank you, dear.'],
    splutter: ['[coughing] Oh! Oh my! Stop, dear!'],
    what: ['[spits] Good gracious, what was that?'],
  },
  kayla: {
    finger: ['Ew! Do you know how many germs are on that?!'],
    muffled: ['Hand off my face! Seriously!'],
    accept: ['Mm! Okay, I needed that. Thanks!'],
    refuse: ["No thanks. I don't take food from strangers."],
    stuffed: ["Okay, I'm full. Seriously, I'm full."],
    sip: ['Ha! Okay! Thank you!'],
    splutter: ['[coughing] Ugh! Wrong pipe!'],
    what: ['[spits] Do you know how dirty that is?!'],
  },
  rosa: {
    finger: ['[spits] Ay, qué asco! Get that finger away!'],
    muffled: ['Ay! Let go, mijo!'],
    accept: ['Mm! Ay, qué rico! Thank you!'],
    refuse: ["No, gracias, mijo. I'm okay."],
    stuffed: ["Ay, no más! I'm full!"],
    sip: ['Ay! Gracias, cariño!'],
    splutter: ['[coughing] Ay! Despacio! Slow down!'],
    what: ['[spits] Ay! What is that?!'],
  },
  // --- Your crew (they don't keep a mood: they make a joke of it) ---------------------------------
  crew_rocco: {
    finger: ["[laughing] Ugh! Bro! You're washing that!"],
    muffled: ['Ha! Get off me, you animal!'],
    accept: ["Mm! Ha! Thanks, buddy! Keep 'em comin'!"],
    refuse: ["Nah, I'm good, man. Maybe later."],
    stuffed: ["Whoa, I'm stuffed, buddy! I'm done!"],
    sip: ['Ha! Thanks, buddy!'],
    splutter: ['[coughing] Ha! Chug! No, wait, stop!'],
    what: ["[spits] Ha! That ain't a snack, buddy!"],
  },
  crew_dev: {
    finger: ["[deadpan] That's the weirdest thing you've done tonight."],
    muffled: ['Cool. Very normal. Hands off.'],
    accept: ['Mm. Hand-fed. This is my life now.'],
    refuse: ["Pass. I've seen where your hands have been."],
    stuffed: ["I'm full. This is a hostage situation."],
    sip: ['Mm. Service with no smile. Thanks.'],
    splutter: ["[coughing] Great. Now I'm wearing it."],
    what: ['[spits] Ah yes. My favourite flavour. Regret.'],
  },
  crew_mikey: {
    finger: ['Ack! Gross! Is that a thing we do now?!'],
    muffled: ["Okay! Okay! I'll be quiet!"],
    accept: ["Mm! Oh, that's so good! You're the best!"],
    refuse: ["I can't, man. I'm too nervous to eat."],
    stuffed: ["No more! I'm gonna pop!"],
    sip: ['Whoa! Okay! Thanks, man! Woo!'],
    splutter: ["[coughing] Too fast! It's coming out my nose!"],
    what: ['[spits] Bleh! I almost swallowed it!'],
  },
  // --- Staff (on duty: no food, no drinks; professionally offended) -----------------------------
  bartender: {
    finger: ['Ew! Hon, hands stay on your side of the bar.'],
    muffled: ['Hey! Hands off the bartender!'],
    refuse: ["Not while I'm working, hon. But thanks."],
    splutter: ['[coughing] Hey! I pour the drinks, hon!'],
    what: ["[spits] Hon, that's not on the menu."],
  },
  waitress: {
    finger: ['Ew! Hey! Keep your fingers to yourself!'],
    muffled: ['Hey! Not cool!'],
    refuse: ["Aw, thanks, but I'm on shift!"],
    splutter: ['[coughing] Hey! My uniform!'],
    what: ['[spits] Ew! What was that?!'],
  },
  waiter: {
    finger: ['[recoiling] I beg your pardon. Fingers, please.'],
    muffled: ['I must ask you to stop that.'],
    refuse: ['Most kind, but not while on duty.'],
    splutter: ['[coughing] Really, now. My jacket.'],
    what: ["[spits] I'll pretend that didn't happen."],
  },
  dealer: {
    finger: ['Please keep your hands to yourself.'],
    muffled: ['Hands off, please.'],
    refuse: ['Thank you, but not at the table.'],
    splutter: ['[coughing] Please. Stop that.'],
    what: ["[spits] Please don't do that."],
  },
  croupier: {
    finger: ['Non! Not in the mouth, mon ami!'],
    muffled: ['Arrête! Please!'],
    refuse: ['Merci, but not while I work.'],
    splutter: ['[coughing] Mon Dieu! Enough!'],
    what: ["[spits] Qu'est-ce que c'est?! Non!"],
  },
  stickman: {
    finger: ['Whoa! Fingers on the felt, not in my face!'],
    muffled: ['Hey! I gotta call the dice here!'],
    refuse: ['Can\'t, pal! Gotta keep the game movin\'!'],
    splutter: ['[coughing] Whoa! Easy on the pour, pal!'],
    what: ["[spits] Hey! I don't eat the merchandise!"],
  },
  security: {
    finger: ["Do that again and you're leaving. Understood?"],
    muffled: ['Hands down. Last warning.'],
    refuse: ['No. Step back, please.'],
    splutter: ["[coughing] That's enough. Put it down."],
    what: ['[spits] Put it down. Now.'],
  },
};

/** Every new line, by speaker id (for recording). */
export function mouthLines(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, set] of Object.entries(MOUTH_LINES)) out[id] = MOUTH_KEYS.flatMap((k) => set[k] ?? []);
  return out;
}

/** A speaker's own lines for a moment (none: []). */
export function mouthOwn(id: string, key: MouthKey): string[] {
  return MOUTH_LINES[id]?.[key] ?? [];
}

/** All new lines' total length (characters, tags included: what ElevenLabs bills). */
export function mouthChars(): number {
  let n = 0;
  for (const list of Object.values(mouthLines())) for (const t of list) n += t.length;
  return n;
}

/**
 * Older recorded lines that fit a moment's tone, where to look for them
 * (until the new one is recorded): a finger is answered like a shove, a hand
 * over the mouth the same, a bite or a sip with a thank-you for a drink, a
 * thing in the mouth like being hit with something.
 */
export const MOUTH_STAND_IN: Partial<Record<MouthKey, 'pushed' | 'hit' | 'thanks'>> = {
  finger: 'pushed',
  muffled: 'pushed',
  accept: 'thanks',
  sip: 'thanks',
  what: 'hit',
};
