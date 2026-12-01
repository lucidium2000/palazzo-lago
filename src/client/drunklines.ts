/**
 * What people say about you as the drinks add up (drunk.ts): your crew, the
 * regulars nearby, and the bartender cutting you off. Each is said in its
 * speaker's ElevenLabs voice once recorded (scripts/voice-lines.ts lists them
 * in tools/voices/eleven-lines.json); until then it shows as a caption only
 * (never the browser's robot voice).
 *
 * Your crew also has the older TIPSY_LINES (speech.ts), already recorded:
 * "Somebody's feeling good tonight!" (a buzz), "Easy there, champ!" (drunk),
 * "Okay, water next. I mean it." (the breather).
 */

/** The moments: a good buzz, really drunk, being sick, the breather after. */
export type DrunkMoment = 'buzz' | 'drunk' | 'sick' | 'breather';

/** Your crew, one set per buddy (crew_rocco, crew_dev, crew_mikey). */
export const CREW_DRUNK: Record<string, Record<DrunkMoment, string[]>> = {
  crew_rocco: {
    buzz: ["[laughing] There it is! Now the night's started!"],
    drunk: ["[laughing] Whoa, whoa! Easy there, champ!"],
    sick: ["[wincing] Oh no. Oh, buddy. Let it out, let it out."],
    breather: ["Alright, let's get you some water. Sit down a minute."],
  },
  crew_dev: {
    buzz: ["[dry] Someone's having fun."],
    drunk: ["[deadpan] You're swaying. Like, visibly swaying."],
    sick: ["[groans] Called it. I literally called it."],
    breather: ["Water. Now. I'm not carrying you to the elevator."],
  },
  crew_mikey: {
    buzz: ["[giggling] Yesss! We're feeling it now!"],
    drunk: ["[nervous laugh] Okay, maybe slow down? Just a little?"],
    sick: ["[squeamish] Ew, ew, ew! You okay?"],
    breather: ["I'll get you a water! Hold on, I'll get you a water!"],
  },
};

/** The regulars, when you stumble past them: `buzz` (a good time) and `drunk` (whoa, easy). */
export const GUEST_DRUNK: Record<string, { buzz: string[]; drunk: string[] }> = {
  vinnie: { buzz: ["[laughing] Somebody's having fun tonight!"], drunk: ['Whoa, easy there, my friend.'] },
  dale: { buzz: ['Ha! Look at you, livin\' it up.'], drunk: ['Whoa there, partner. Easy does it.'] },
  marcus: { buzz: ["Someone's having a good night."], drunk: ['[stepping back] Whoa. Easy, man.'] },
  reggie: { buzz: ['[amused] Ah, someone enjoying their evening.'], drunk: ['[alarmed] I say, steady on there!'] },
  tommy: { buzz: ["[excited] Dude, you're having fun! I love that!"], drunk: ['[nervous] Whoa, whoa. You good, man?'] },
  sal: { buzz: ["[chuckles] Kid's havin' a night."], drunk: ['[flat] Easy, kid. Easy.'] },
  margo: { buzz: ["[laughing] Oh, somebody's feeling fabulous!"], drunk: ['Whoa, honey! Easy there!'] },
  priya: { buzz: ["[laughing] Someone's having fun!"], drunk: ['[concerned] Whoa. Maybe some water?'] },
  destiny: { buzz: ['[squeals] Yes! Party! Woo!'], drunk: ['[giggling] Whoa! Easy, easy!'] },
  eleanor: { buzz: ['[amused] My, someone is enjoying themselves.'], drunk: ['[tutting] Goodness. Easy there, dear.'] },
  kayla: { buzz: ["[laughing] Someone's having fun!"], drunk: ['[nurse voice] Okay, water. Right now. Trust me.'] },
  rosa: { buzz: ['[laughing] Ay, somebody is happy tonight!'], drunk: ['Whoa, whoa, cariño. Easy.'] },
};

/** The bartender (Gia) won't pour you another: she pours you a water instead. */
export const BARTENDER_CUTOFF = [
  "I think you've had enough for now, hon. Here, have a water. On the house.",
  "Let's slow it down, okay? Water first. It's on me.",
];
