/**
 * What the Lobby's front desk clerks say (pure: no DOM, no three). Two
 * voices: Elena (the Diamond desk and check-in 2) and Marco (check-in 1 and
 * 3), ids `desk_elena` / `desk_marco` (SPEAKERS in cast.ts; ElevenLabs takes
 * el_desk_elena / el_desk_marco, listed for recording by
 * scripts/voice-lines.ts in tools/voices/eleven-lines.json).
 *
 * Every line is a fixed string, so each can be recorded ahead of time. A
 * line that isn't recorded yet is never spoken (no browser voice, no
 * stand-in): the clerk greets you with a nod and a wave instead
 * (`pickRecorded`). Square-bracket tags are ElevenLabs v3 directions.
 */

export type DeskSpeaker = 'desk_elena' | 'desk_marco';
export const DESK_SPEAKERS: readonly DeskSpeaker[] = ['desk_elena', 'desk_marco'];

/** Who stands at each station (lobbyplan.ts STATIONS: Diamond, check-in 1, 2, 3). */
export const STATION_SPEAKER: readonly DeskSpeaker[] = ['desk_elena', 'desk_marco', 'desk_elena', 'desk_marco'];

export interface DeskLines {
  /** You walk up to the desk. */
  greet: string[];
  /** You walk up to the Diamond desk. */
  diamond: string[];
  /** You check in (the desk's "Check in"): your room's 3201, the suite at the top. */
  checkin: string[];
  /**
   * You walk up to the desk on your turn: the clerk greets you and hands over your key card in one breath (no
   * asking). In order of preference (the first recorded one is said): the line written for it, then the
   * recorded check-in lines that say the same (a welcome and your key), so it's never silent while it's new.
   */
  handover: string[];
  /** You're next in line: the clerk calls you up (in order of preference, like `handover`). */
  callup: string[];
  /** You come back to the desk already checked in. */
  again: string[];
  /** You ask to check in from across the lobby (it's your turn, or nobody's waiting): come on up. */
  come: string[];
  /** You ask to check in while others are still waiting: the line, please (they'll call you up). */
  queue: string[];
}

export const DESK_LINES: Record<DeskSpeaker, DeskLines> = {
  // Elena: warm, polished, unhurried; the Diamond desk's host.
  desk_elena: {
    greet: ['Good evening, and welcome to Palazzo Lago.', "Welcome! I'll be right with you.", 'Hi there. Checking in tonight?'],
    diamond: ['Welcome back. Diamond members, right this way.', 'Good evening. So nice to have you with us again.'],
    checkin: [
      "Welcome to Palazzo Lago. You're all set in thirty-two oh-one, the suite at the very top. Enjoy your stay.",
      "Here's your key. Thirty-two oh-one, top floor. The elevators are just behind you.",
    ],
    handover: [
      "Welcome to Palazzo Lago. Here's your key card, you're all set. Thirty-two oh-one, the suite at the very top.",
      "Welcome to Palazzo Lago. You're all set in thirty-two oh-one, the suite at the very top. Enjoy your stay.",
      "Here's your key. Thirty-two oh-one, top floor. The elevators are just behind you.",
    ],
    callup: ["Next guest, please. Come on up, I can take you right here.", "Of course. Step up to the desk and I'll take care of you."],
    again: ['Everything all right with the suite? Just let us know.', 'Thirty-two oh-one, top floor. The elevators are to your right.'],
    come: ["Of course. Step up to the desk and I'll take care of you."],
    queue: ["Of course. If you'd join the line just there, we'll call you right up.", 'Just a moment, please. Join the line and I will be right with you.'],
  },
  // Marco: bright, quick, friendly; a hotel-school smile.
  desk_marco: {
    greet: ['Good evening! Welcome to Palazzo Lago.', "Hi! I'll be right with you, one moment.", 'Evening! Checking in?'],
    diamond: ['Diamond members, the desk on the end. Elena will take care of you.'],
    checkin: [
      "You're all set! Thirty-two oh-one, top floor. Welcome to Palazzo Lago.",
      'Here you go, your key card. Suite thirty-two oh-one. Have a wonderful stay!',
    ],
    handover: [
      "Welcome to Palazzo Lago! Here's your key card, you're all set. Thirty-two oh-one, top floor.",
      'Here you go, your key card. Suite thirty-two oh-one. Have a wonderful stay!',
      "You're all set! Thirty-two oh-one, top floor. Welcome to Palazzo Lago.",
    ],
    callup: ['Next guest! Come on up, right here.', 'Sure thing! Come on up to the desk.'],
    again: ["Need anything else? We're here all night.", 'Elevators are right over there. Top floor, thirty-two oh-one.'],
    come: ['Sure thing! Come on up to the desk.'],
    queue: ["Sure! Hop in the line right there, we'll call you up in a sec.", 'One sec! Grab a spot in the line and we will call you up.'],
  },
};

/**
 * The check-in, beat by beat (lobbydesk.ts handOver), and the clerk answering you asking for your key:
 *  - `checking`: you're up at the counter on your turn: a hello and "let me check on your room" (then they type);
 *  - `ackDesk`: you asked for it at the counter ("can I get my key?"): instead of the hello;
 *  - `ready`: after a moment at the terminal: "it's ready, here's your key card" (then the card comes across);
 *  - `ackLine`: you asked from the line, before it's your turn: "I'll be right with you";
 *  - `ackHave`: you asked, but you've got your key already.
 */
export type DeskBeat = 'checking' | 'ackDesk' | 'ready' | 'ackLine' | 'ackHave';
export const DESK_BEATS_ORDER: readonly DeskBeat[] = ['checking', 'ackDesk', 'ready', 'ackLine', 'ackHave'];

export interface BeatLines {
  /** Written for it (to record): a clerk in a good or neutral mood. */
  neutral: string[];
  /** Written for it: an unhappy clerk (mood.ts), cold but professional. */
  cold: string[];
  /** Recorded lines that say near enough the same: said until the ones written for it are recorded. */
  standin: string[];
}

/** The tone of each (tones.ts replyPools): what an unhappy clerk may say is the cold one. */
export const BEAT_TONE = { neutral: 'neutral', cold: 'unhappy' } as const;

export const DESK_BEATS: Record<DeskSpeaker, Record<DeskBeat, BeatLines>> = {
  desk_elena: {
    checking: {
      neutral: ['Good evening! Let me just check on your room.'],
      cold: ["One moment. I'll check your room."],
      standin: ["Welcome! I'll be right with you."],
    },
    ackDesk: {
      neutral: ['Absolutely, let me pull up your reservation.'],
      cold: ['Fine. Let me pull up your reservation.'],
      standin: ["Welcome! I'll be right with you."],
    },
    ready: {
      neutral: ["All right, it's ready. Here's your key card, suite thirty-two oh-one. Enjoy your stay!"],
      cold: ["It's ready. Your key card. Thirty-two oh-one."],
      standin: ["Here's your key. Thirty-two oh-one, top floor. The elevators are just behind you.", "Welcome to Palazzo Lago. Here's your key card, you're all set. Thirty-two oh-one, the suite at the very top."],
    },
    ackLine: {
      neutral: ["Of course, I'll be right with you.", "Just one moment, I'll have your key ready."],
      cold: ["You'll have to wait your turn."],
      standin: ["Welcome! I'll be right with you."],
    },
    ackHave: {
      neutral: ["You're all set already. That's your key card, thirty-two oh-one."],
      cold: ['You already have your key.'],
      standin: ['Thirty-two oh-one, top floor. The elevators are to your right.'],
    },
  },
  desk_marco: {
    checking: {
      neutral: ['Evening! Let me check on your room real quick.'],
      cold: ['Hold on. Checking your room.'],
      standin: ["Hi! I'll be right with you, one moment."],
    },
    ackDesk: {
      neutral: ['Absolutely! Let me pull up your reservation.'],
      cold: ['Fine. Pulling up your reservation.'],
      standin: ["Hi! I'll be right with you, one moment."],
    },
    ready: {
      neutral: ["All right, it's ready! Here's your key card, suite thirty-two oh-one. Enjoy your stay!"],
      cold: ["It's ready. Here's your key. Thirty-two oh-one."],
      standin: ['Here you go, your key card. Suite thirty-two oh-one. Have a wonderful stay!', "Welcome to Palazzo Lago! Here's your key card, you're all set. Thirty-two oh-one, top floor."],
    },
    ackLine: {
      neutral: ["Of course! I'll be right with you.", "Just one moment, I'll have your key ready."],
      cold: ['Wait your turn, please.'],
      standin: ["Hi! I'll be right with you, one moment."],
    },
    ackHave: {
      neutral: ["You're all set already! That's your key card. Top floor, thirty-two oh-one."],
      cold: ["You've already got your key."],
      standin: ['Elevators are right over there. Top floor, thirty-two oh-one.'],
    },
  },
};

/**
 * What a clerk says for a beat, in order of preference (the first recorded one is said: lobbydesk.ts say):
 * an unhappy clerk's cold line, then the line written for it, then the recorded stand-ins (never silent while
 * the new ones aren't recorded, never the browser's voice).
 */
export function beatLines(id: DeskSpeaker, beat: DeskBeat, cold: boolean): string[] {
  const b = DESK_BEATS[id][beat];
  return cold ? [...b.cold, ...b.neutral, ...b.standin] : [...b.neutral, ...b.standin];
}

/** Every line each clerk can say (for recording, and for tests). */
export function deskLines(): Record<DeskSpeaker, string[]> {
  const out = {} as Record<DeskSpeaker, string[]>;
  for (const id of DESK_SPEAKERS) out[id] = [...new Set([...Object.values(DESK_LINES[id]).flat(), ...Object.values(DESK_BEATS[id]).flatMap((b) => [...b.neutral, ...b.cold])])];
  return out;
}

/**
 * The line to say from `lines`: the first recorded one (in their voice) from
 * a start that turns with `n` (so it isn't always the same), or null when
 * none is recorded yet: then it's gestures only.
 */
export function pickRecorded(lines: readonly string[], has: (text: string) => boolean, n = 0): string | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[(i + n) % lines.length];
    if (has(l)) return l;
  }
  return null;
}
