import { elVoice } from './cast';
import type { Dialogue } from './dialogue';
import type { Crowd, Person } from './people';
import { mouthOf, voices } from './voices';

/**
 * Thank-you lines for a drink you hand someone (stock.ts give: you bought it,
 * held it out and let go, or pressed Q facing them). Each is recorded in its
 * speaker's own ElevenLabs voice (scripts/voice-lines.ts), keyed by speaker id
 * (the regulars, the staff, Nixie: the same ids as moodlines.ts). Someone with
 * no line of their own laughs instead (their recorded laugh), never a silent
 * mouth.
 */
export const GIVE_THANKS: Record<string, string[]> = {
  vinnie: ["For me? Now that's class. Salute, my friend!", "You're buyin'? I like you more already."],
  dale: ["Well, ain't that kind of you! Thank ya kindly.", "For me? Much obliged, partner."],
  marcus: ["Ayy, for me? Respect, my guy!", "Yo, good lookin' out! Appreciate you."],
  reggie: ["How very generous of you. Cheers!", "For me? Splendid. Thank you, truly."],
  tommy: ["Oh, for me? Thank you so much!", "No way, really? You're the best!"],
  sal: ["For me? Thanks, kid. You're all right.", "Now that's how you treat an old man. Salute."],
  margo: ["For me, darling? Aren't you sweet!", "Oh, thank you, sweetie. You shouldn't have."],
  priya: ["Oh, for me? Thanks, that's really nice!", "Okay, you're my lucky charm. Thank you!"],
  destiny: ["Oh my god, for me? Thank you!", "Yay! Thank you! You're the best!"],
  eleanor: ["For me? How thoughtful of you, dear.", "Oh, thank you, dear. How kind."],
  kayla: ["Aw, for me? Thank you!", "Okay, you're officially my favorite. Thanks!"],
  rosa: ["Ay, for me? Gracias, cariño!", "Qué lindo! Thank you!"],
  bartender: ["Ha, a drink for the bartender? Thanks, hon.", "You're buying me one? Sweet. Thank you!"],
  waiter: ["Most kind of you. Thank you.", "How generous. I'll save it for my break. Thank you."],
  waitress: ["Aw, for me? Thanks, sweetie!", "You're buying me a drink? You're a doll!"],
  dealer: ["That's kind of you. Thank you.", "For me? Thanks. I'll have it after my shift."],
  croupier: ["Ah, merci! Very kind of you.", "For me? Merci, mon ami."],
  stickman: ["For me? Thanks, baby! You're a class act!", "Hey, thanks, pal! Hot hands and good manners!"],
  security: ["Not on duty, but... thanks. Appreciate it.", "Thanks. That's decent of you."],
  desk_elena: ["Oh, how kind. Thank you so much.", "For me? That's very sweet. Thank you."],
  desk_marco: ["Oh, nice! Thanks, I appreciate it.", "For me? Thanks, that's really kind."],
  nixie: ["Aw, for me? Thank you! Cheers!", "You're the best! Thank you!"],
};

/** Every thank-you line, by speaker id (for recording). */
export function giveLines(): Record<string, string[]> {
  return GIVE_THANKS;
}

/** The thank-you lines a voice can say (its speaker id is the voice without "el_"). */
export const thanksFor = (voice: string): string[] => GIVE_THANKS[voice.replace(/^el_/, '')] ?? [];

/**
 * They take the drink and thank you: turn to you, a recorded "For me? Thank you!" in their own voice, or
 * (none recorded for them) their laugh. Returns how long they talk (0: just the laugh, or nothing).
 */
export function thankForDrink(p: Person, dialogue: Dialogue, crowd: Crowd): number {
  const now = crowd.now;
  if (!p.seated && !p.driven && !p.fight) p.faceYou = { yaw: p.yaw, until: now + 3 };
  p.angry = 0;
  // Security speak as security (dialogue.ts gives the guards a guest's voice for small talk).
  const [voice, alt] = p.role === 'guard' ? [elVoice('security'), dialogue.voicesOf(p)[1]] : dialogue.voicesOf(p);
  const lines = thanksFor(voice).filter((t) => voices.has(voice, t));
  if (!lines.length || voices.speaking(p)) {
    dialogue.laugh(p);
    return 0;
  }
  const text = lines[Math.floor(Math.random() * lines.length)];
  const who = dialogue.title(p);
  const dur = voices.talk({ who, text, voice, alt, at: mouthOf(p), priority: true, group: 'react', recordedOnly: true });
  crowd.speak(p, dur);
  p.attendUntil = Math.max(p.attendUntil, now + dur + 2);
  return dur;
}
