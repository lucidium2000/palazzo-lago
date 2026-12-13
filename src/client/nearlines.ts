/**
 * What people say back when you say something near them (proximity
 * listening: nearlisten.ts, keywords.ts), and what their body does. Pure data
 * and lookups, like smalltalk.ts.
 *
 * Every response is a recorded take in the person's own voice, or nothing but
 * body language: never the browser's robot voice. `nearChoices` lists the
 * lines that fit, the new ones written for this first (`NEAR_LINES`, listed
 * by scripts/voice-lines.ts for recording, scripts/near-lines.json briefs them)
 * and then lines they already have recorded that also fit (a regular's
 * "My friend! Good to see ya." for a hello, their cheers for a toast, their
 * name and directions from smalltalk.ts, their comeback to an insult). The
 * caller plays the first one that is recorded; if none is, the gesture alone.
 */

import { GUESTS } from './cast';
import type { NearKind } from './keywords';
import { CREW_DAP_LINES, CREW_LINES, CONVO_BYE, CHEERS_LINES, BARTENDER_LINES, CROUPIER_LINES } from './speech';
import { GUEST_TALK, HOW_RECORDED, RUDE_COMEBACKS, STAFF_TALK, STAFF_WHERE, WHERE_RECORDED, type StaffId } from './smalltalk';
import { REACTIONS } from './reactlines';
import type { Place } from './understand';
import { MORE_NEAR } from './morelines';

/** Body language that goes with a response (people.ts: wave clip, laugh, cheer arms, a frown, a nod...). */
export type NearGesture = 'wave' | 'nod' | 'laugh' | 'frown' | 'toast' | 'cheer' | 'point' | 'gasp' | 'step';
export const NEAR_GESTURES: readonly NearGesture[] = ['wave', 'nod', 'laugh', 'frown', 'toast', 'cheer', 'point', 'gasp', 'step'];

/** How each kind of thing you said is taken, with no words at all. */
export const NEAR_GESTURE: Record<NearKind, NearGesture> = {
  greet: 'wave',
  compliment: 'nod',
  insult: 'frown',
  laugh: 'laugh',
  cheers: 'toast',
  gamble: 'cheer',
  party: 'cheer',
  where: 'point',
  name: 'nod',
  how: 'nod',
  flirt: 'laugh',
  bye: 'wave',
  thanks: 'nod',
  conference: 'laugh',
  security: 'gasp',
  help: 'gasp',
  excuse: 'step',
};

/** Who speaks: a regular (cast.ts id), staff (smalltalk.ts StaffId), security, or one of your crew. */
export type NearSpeaker = string;

type Lines = Partial<Record<NearKind, string[]>>;

/**
 * NEW lines, by speaker. Guests already have a recorded hello (their quips), a
 * toast, their name, how they're doing, directions and a goodbye; staff have
 * names, directions and goodbyes; the crew have greetings (the dap) and toasts.
 * What's here fills the rest.
 */
export const NEAR_LINES: Record<NearSpeaker, Lines> = {
  vinnie: {
    compliment: ["[laughs] You noticed! Italian silk, my friend. Italian silk."],
    laugh: ["[big laugh] Ha! You're killin' me, my friend!"],
    gamble: ["Now you're talkin'! Let it ride, baby!"],
    party: ["[laughs] Vinnie's got moves, trust me. Let's go!"],
    flirt: ["[laughs] Easy, easy! I'm spoken for. Mostly."],
    thanks: ["Anytime, my friend. That's what we do."],
    conference: ["Conference? Ha! The conference is at the craps table, my friend."],
    excuse: ["Sure, sure, go ahead, my friend."],
  },
  dale: {
    compliment: ["[chuckles] Well, thank you kindly. Wife picked the hat."],
    laugh: ["[slow chuckle] Now that's a good one, partner."],
    gamble: ["Easy now. Patience wins more hands than luck, son."],
    party: ["[chuckles] I'll two-step if the band plays slow enough."],
    flirt: ["[chuckles] Son, you're barkin' up the wrong cactus."],
    thanks: ["Don't mention it, partner."],
    conference: ["I skipped the keynote. Some things matter more. Like whiskey."],
    excuse: ["Pardon me, partner. Go on through."],
  },
  marcus: {
    compliment: ["[laughs] Appreciate you! I had to look good for the groom."],
    laugh: ["[laughs] Yo, that's hilarious! Okay, okay!"],
    gamble: ["Let's go! Everybody's a winner tonight, I'm calling it!"],
    party: ["Ayyy! Now we're talking! Let's get it!"],
    flirt: ["[laughs] Smooth! Real smooth. I respect it."],
    thanks: ["You got it, my guy."],
    conference: ["Bro, this is a bachelor party. No conferences. No PowerPoints."],
    excuse: ["My bad, my bad. Go ahead."],
  },
  reggie: {
    compliment: ["Oh, how kind. Savile Row, naturally."],
    laugh: ["[dry chuckle] Very droll. I shall steal that."],
    gamble: ["Splendid. Do try not to lose the house."],
    party: ["I don't dance. Well. Perhaps after one more drink."],
    flirt: ["[flustered] Good heavens. How forward. I'm rather flattered."],
    thanks: ["Not at all. My pleasure."],
    conference: ["Don't remind me. I'm meant to be at a breakout session. Somewhere."],
    excuse: ["Oh, terribly sorry. After you."],
  },
  tommy: {
    compliment: ["Oh! Really? Thanks! It's, uh, it's new. For the trip."],
    laugh: ["[nervous laugh] Ha! Oh, that's good. That's really good."],
    gamble: ["Oh gosh, okay. The odds are bad, but... okay! Let's do it!"],
    party: ["Oh, I can't dance. Okay, maybe a little. Don't look."],
    flirt: ["[flustered] Oh! Oh, wow. Um. I don't... thank you?"],
    thanks: ["Oh! No problem! Anytime!"],
    conference: ["I'm here for the accounting conference! The keynote was on depreciation. It was amazing."],
    excuse: ["Oh! Sorry! Sorry. Go ahead."],
  },
  sal: {
    compliment: ["[chuckles] Thanks, kid. Sinatra gave me this tie. True story."],
    laugh: ["[warm laugh] That's a good one, kid. I'm stealing that for my act."],
    gamble: ["Luck be a lady tonight, kid. Go get 'em."],
    party: ["[hums] I could still cut a rug, kid. Back in my day..."],
    flirt: ["[laughs] Kid, I've been married three times. I'm retired."],
    thanks: ["Don't mention it, kid."],
    conference: ["Conferences. In my day, this town had class. Now it has lanyards."],
    excuse: ["Go ahead, kid. Go ahead."],
  },
  margo: {
    compliment: ["[laughs] Oh, darling, I know. But tell me again."],
    laugh: ["[throaty laugh] Oh, honey, you're a riot."],
    gamble: ["That's the spirit, sugar. Bet like nobody's watching."],
    party: ["Honey, I danced on this Strip for thirty years. Try and keep up."],
    flirt: ["[laughs] Oh, sweetheart. You couldn't handle me."],
    thanks: ["Anytime, darling."],
    conference: ["A conference? In Vegas? [laughs] Sure, honey. That's what they all say."],
    excuse: ["Go on, sugar. Squeeze by."],
  },
  priya: {
    compliment: ["Oh, thanks! Finally, someone with taste."],
    laugh: ["[laughs] Okay, that was actually funny."],
    gamble: ["Let's go! I've done the math. We're due."],
    party: ["Okay, one song. Then back to the tables."],
    flirt: ["[laughs] Nice try. I'm on a girls' trip."],
    thanks: ["Of course! No problem."],
    conference: ["Ugh, the keynote ran long. I'm expensing every drink tonight."],
    excuse: ["Oh, sorry! Go ahead."],
  },
  destiny: {
    compliment: ["[squeals] Oh my gosh, thank you! It's my bachelorette!"],
    laugh: ["[giggles] Oh my gosh, stop! You're so funny!"],
    gamble: ["Woo! Let's go! I'm feeling so lucky tonight!"],
    party: ["[squeals] Yes! Let's dance! Bachelorette!"],
    flirt: ["[giggles] Oh my gosh! I'm getting married! But thank you!"],
    thanks: ["Aww, you're welcome!"],
    conference: ["A conference? Boring! It's my bachelorette!"],
    excuse: ["Oops! Sorry! Go ahead!"],
  },
  eleanor: {
    compliment: ["How very kind. The pearls were my mother's."],
    laugh: ["[dry chuckle] Oh, you are wicked. I like that."],
    gamble: ["Mm. Bet with your head, dear, not your heart."],
    party: ["I shall watch, dear. Someone must."],
    flirt: ["[amused] Oh, darling. I've buried two husbands. Mind yourself."],
    thanks: ["You're very welcome, dear."],
    conference: ["A conference? How dreary. Do sit with me instead."],
    excuse: ["Of course, dear. Do go by."],
  },
  kayla: {
    compliment: ["Oh, you're sweet! I never get to dress up back home, ya know?"],
    laugh: ["[laughs] Oh my gosh, you're a hoot!"],
    gamble: ["Oh, why not, hon! You only live once!"],
    party: ["Oh, I love this! Let's dance, hon!"],
    flirt: ["[laughs] Oh, stop it! You're making me blush!"],
    thanks: ["Oh, you betcha! Anytime, hon."],
    conference: ["A conference? Oh, I'm on vacation, hon. No work talk!"],
    excuse: ["Oh, sorry, hon! Go on ahead."],
  },
  rosa: {
    compliment: ["Mm. I know. Gracias."],
    laugh: ["[soft laugh] Funny. A little."],
    gamble: ["Careful. The house is listening."],
    party: ["I don't dance. I watch."],
    flirt: ["[amused] Mm. Cute. No."],
    thanks: ["De nada."],
    conference: ["Conference people. They tip well. And they play badly."],
    excuse: ["Go."],
  },
  // Staff.
  bartender: {
    greet: ["Hey there! What can I get you?"],
    compliment: ["Aw, thank you! Flattery gets you a bigger pour."],
    laugh: ["[laughs] Good one! I'll tell the regulars."],
    gamble: ["Good luck out there! Come celebrate when you win."],
    party: ["The pool party's tonight! Grab a drink first."],
    flirt: ["[laughs] Smooth. Tips are still appreciated, though."],
    thanks: ["You're welcome, hon. Enjoy!"],
    conference: ["Conference crowd? First round's on your expense report, right?"],
    excuse: ["Sure thing, slide on by."],
    cheers: ["Cheers! Salute!"],
  },
  waiter: {
    greet: ["Good evening. Can I bring you anything?"],
    compliment: ["Very kind of you. Thank you."],
    laugh: ["[polite laugh] Very good. Very good indeed."],
    gamble: ["Best of luck at the tables."],
    party: ["The pool party's tonight, out past the lobby. Highly recommended."],
    flirt: ["[polite laugh] I'm flattered. And on duty, I'm afraid."],
    thanks: ["You're most welcome."],
    conference: ["The conference guests are in the ballroom upstairs, I believe."],
    excuse: ["Pardon me. After you."],
    cheers: ["Cheers. Enjoy your evening."],
  },
  waitress: {
    greet: ["Hi there! Can I get you a drink?"],
    compliment: ["Aw, thanks, sweetie! You just made my night."],
    laugh: ["[laughs] Oh, you're funny! I like you."],
    gamble: ["Good luck, sweetie! I'll bring you a lucky drink."],
    party: ["Ooh, the pool party! Save me a dance!"],
    flirt: ["[laughs] Oh, you! I'll be back with your drink, flirt."],
    thanks: ["You're welcome, sweetie!"],
    conference: ["Oh, the conference people! You guys are so much fun."],
    excuse: ["Oops! Coming through. Sorry, sweetie!"],
    cheers: ["Cheers, sweetie!"],
  },
  croupier: {
    greet: ["Bonsoir. Welcome to the wheel."],
    compliment: ["Merci. You are too kind."],
    laugh: ["[light laugh] Très drôle."],
    gamble: ["Then place your bets, s'il vous plaît."],
    party: ["The party is outside, monsieur. Here, we spin."],
    flirt: ["[amused] Ah, the wheel is my only love, I'm afraid."],
    thanks: ["De rien. My pleasure."],
    conference: ["Ah, a conference. The wheel does not care for expense reports."],
    excuse: ["Pardon. Please, go ahead."],
    cheers: ["Santé."],
  },
  stickman: {
    greet: ["Hey hey! Step right up, baby!"],
    compliment: ["Ha! Lookin' sharp yourself, champ!"],
    laugh: ["[laughs] Ha! That's a good one! Hot dice, hot jokes!"],
    gamble: ["That's what I like to hear! Get your bets down, baby!"],
    party: ["The party's right here, baby! Craps table! Hot dice!"],
    flirt: ["Ha! Sorry, champ, I'm married to the stick!"],
    thanks: ["You got it, champ!"],
    conference: ["Conference crowd! Put it on the company card, baby!"],
    excuse: ["Comin' through, comin' through! Go ahead, champ!"],
    cheers: ["Cheers, champ! Now roll 'em!"],
  },
  dealer: {
    greet: ["Hi there! Welcome. Have a seat anytime."],
    compliment: ["Oh, thank you! That's sweet."],
    laugh: ["[laughs] That's a good one."],
    gamble: ["Good luck! The cards are ready when you are."],
    party: ["I'll be here dealing, but have fun out there!"],
    flirt: ["[laughs] Sorry, I'm all business at the table."],
    thanks: ["You're welcome! Good luck."],
    conference: ["Here for the conference? Blackjack's the best networking in town."],
    excuse: ["Of course, go ahead."],
    cheers: ["Cheers! Good luck tonight."],
  },
  security: {
    greet: ["Evening. Behave yourself."],
    laugh: ["[deadpan] Funny. Keep moving."],
    flirt: ["[deadpan] I'm working. Move along."],
    thanks: ["Mm-hm. Have a good night."],
    excuse: ["Go ahead. Watch your step."],
  },
  // Your crew.
  crew_rocco: {
    compliment: ["[laughs] I know, right? Lookin' like a million bucks!"],
    laugh: ["[big laugh] HA! You're killin' me!"],
    gamble: ["Let's goooo! Big money tonight, baby!"],
    party: ["Let's party! Turn it up!"],
    flirt: ["[laughs] Whoa, buddy! Save it for the ladies at the bar!"],
    thanks: ["Anytime, brother."],
    conference: ["Forget the conference! We're in Vegas, baby!"],
    excuse: ["Yeah, yeah, go ahead, I'm movin'."],
  },
  crew_dev: {
    compliment: ["[dry] I know. Somebody had to dress well."],
    laugh: ["[dry laugh] Okay, that one was actually good."],
    gamble: ["Sure. What could possibly go wrong?"],
    party: ["Fine. One dance. Ironically."],
    flirt: ["[dry] I'm flattered. And deeply concerned."],
    thanks: ["Yeah, yeah. You owe me."],
    conference: ["Please. Don't say keynote. I'm on vacation."],
    excuse: ["[sighs] Fine. Go ahead, your majesty."],
  },
  crew_mikey: {
    compliment: ["Aww, really? You guys are the best! I love you guys!"],
    laugh: ["[giggling] Hahaha! Stop! I can't breathe!"],
    gamble: ["Yes! Yes! I'm feeling it! Let's play!"],
    party: ["Woooo! Dance party! Let's go!"],
    flirt: ["[giggles] Dude! Stop! You're making me blush!"],
    thanks: ["Aww, anytime, man!"],
    conference: ["Wait, are we supposed to be at a conference? Nobody told me!"],
    excuse: ["Oh! Sorry, sorry! My bad!"],
  },
  // The Lobby's front desk clerks (frontdesklines.ts): hello back, you're welcome, good night.
  desk_elena: {
    greet: ['Good evening! Welcome to Palazzo Lago.'],
    compliment: ['[laughs softly] Thank you, that\'s very kind.'],
    thanks: ['My pleasure. Enjoy your stay.'],
    bye: ['Good night. Enjoy the evening.'],
    excuse: ['Of course, go right ahead.'],
  },
  desk_marco: {
    greet: ['Hey, good evening! Welcome in.'],
    compliment: ['[laughs] Thanks! The vest does a lot of the work.'],
    thanks: ['You got it! Anytime.'],
    bye: ['Have a great night!'],
    excuse: ['Sure thing, go ahead.'],
  },
};

// A second helping (morelines.ts): more comebacks per speaker.
for (const [id, set] of Object.entries(MORE_NEAR)) {
  const own = (NEAR_LINES[id] ??= {});
  for (const [k, list] of Object.entries(set) as [NearKind, string[]][]) (own[k] ??= []).push(...list);
}

/** Staff ids with conversations (they answer names, directions). */
const STAFF_IDS = new Set<string>(['bartender', 'waiter', 'waitress', 'croupier', 'stickman', 'dealer']);

/**
 * Lines that already exist (and are recorded) that also fit a response,
 * after the new ones. Security and help shouts go through the reaction
 * system (dialogue.ts react 'security'), insults through the comebacks.
 */
function existing(id: NearSpeaker, kind: NearKind, place?: Place): string[] {
  const g = GUESTS.find((c) => c.id === id);
  const staff = STAFF_IDS.has(id) ? (id as StaffId) : null;
  const crew = id.startsWith('crew_');
  switch (kind) {
    case 'greet':
      if (g) return g.quips.slice(0, 1).concat(id === 'sal' ? [g.quips[1]] : id === 'destiny' ? [g.quips[1]] : []);
      if (crew) return [...CREW_DAP_LINES];
      if (id === 'bartender') return [BARTENDER_LINES.hello];
      return [];
    case 'cheers':
      if (g) return [...g.cheers, ...CHEERS_LINES];
      if (crew) return [...CREW_LINES.round];
      return [];
    case 'insult':
      // Their comeback to rude words; anyone without one (the crew, security, the Promenade's staff): their "watch it".
      return RUDE_COMEBACKS[id] ? RUDE_COMEBACKS[id].map((l) => l.text) : [...(REACTIONS[id]?.pushed ?? [])];
    case 'name':
      if (g) return GUEST_TALK[id] ? [GUEST_TALK[id].name] : [];
      if (staff) return [STAFF_TALK[staff].name];
      return [];
    case 'how':
      if (g) return [...(GUEST_TALK[id] ? [GUEST_TALK[id].how] : []), ...(HOW_RECORDED[id] ?? [])];
      if (staff) return [STAFF_TALK[staff].how];
      return [];
    case 'where': {
      if (staff || id === 'security') return [STAFF_WHERE[place ?? 'unknown']];
      if (g) return [...(place && WHERE_RECORDED[place] ? [WHERE_RECORDED[place]!] : []), ...(GUEST_TALK[id] ? [GUEST_TALK[id].where] : [])];
      return [];
    }
    case 'bye':
      if (g) return [g.bye.timedOut, g.bye.walkedOff];
      if (staff) return [CONVO_BYE.timedOut, CONVO_BYE.walkedOff];
      return [];
    case 'gamble':
      if (crew) return [...CREW_LINES.spin];
      if (id === 'croupier') return [CROUPIER_LINES.place];
      if (g) return [...g.win];
      return [];
    case 'compliment':
    case 'party':
    case 'laugh':
    case 'flirt':
    case 'thanks':
    case 'conference':
    case 'excuse':
    case 'security':
    case 'help':
      return [];
  }
}

/**
 * Everything they might say back to `kind`, best first: their new line(s) for
 * it, then lines they already have that fit. The caller plays the first one
 * recorded in their voice (else just the gesture).
 */
export function nearChoices(id: NearSpeaker, kind: NearKind, place?: Place): { lines: string[]; gesture: NearGesture } {
  const fresh = kind === 'where' || kind === 'name' || kind === 'how' ? [] : (NEAR_LINES[id]?.[kind] ?? []);
  // Asked the way, their name or how they are: their real answer first (it's already recorded).
  const lines = [...fresh, ...existing(id, kind, place)];
  return { lines: [...new Set(lines.filter(Boolean))], gesture: NEAR_GESTURE[kind] };
}

/** Every new line, by speaker id (for recording: scripts/voice-lines.ts, scripts/near-lines.ts). */
export function nearLines(): Record<NearSpeaker, string[]> {
  const out: Record<NearSpeaker, string[]> = {};
  for (const [id, set] of Object.entries(NEAR_LINES)) out[id] = Object.values(set).flat();
  return out;
}
