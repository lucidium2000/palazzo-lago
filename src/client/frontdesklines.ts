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
  /** You come back to the desk already checked in. */
  again: string[];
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
    again: ['Everything all right with the suite? Just let us know.', 'Thirty-two oh-one, top floor. The elevators are to your right.'],
  },
  // Marco: bright, quick, friendly; a hotel-school smile.
  desk_marco: {
    greet: ['Good evening! Welcome to Palazzo Lago.', "Hi! I'll be right with you, one moment.", 'Evening! Checking in?'],
    diamond: ['Diamond members, the desk on the end. Elena will take care of you.'],
    checkin: [
      "You're all set! Thirty-two oh-one, top floor. Welcome to Palazzo Lago.",
      'Here you go, your key card. Suite thirty-two oh-one. Have a wonderful stay!',
    ],
    again: ["Need anything else? We're here all night.", 'Elevators are right over there. Top floor, thirty-two oh-one.'],
  },
};

/** Every line each clerk can say (for recording, and for tests). */
export function deskLines(): Record<DeskSpeaker, string[]> {
  const out = {} as Record<DeskSpeaker, string[]>;
  for (const id of DESK_SPEAKERS) out[id] = [...new Set(Object.values(DESK_LINES[id]).flat())];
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
