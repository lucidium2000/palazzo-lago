import type { CrapsCall } from '../../rules/crapscalls';

/**
 * What the dealers say when you call a bet into the middle (craps/calldesk.ts).
 * Spoken by the stickman (el_stickman) once recorded: scripts/voice-lines.ts
 * lists every one for recording (tools/voices/eleven-lines.json); until then
 * each is a caption only (no mouth, never the browser's voice).
 */

/** "Place the six, you got it!": one per call. */
export function callAck(c: CrapsCall): string {
  switch (c.kind) {
    case 'place':
      return `Place the ${NUM_WORD[c.n!]}, you got it!`;
    case 'hard':
      return `Hard ${NUM_WORD[c.n!]}, you're on!`;
    case 'big':
      return `Big ${NUM_WORD[c.n!]}, you got it.`;
    case 'hardways':
      return 'All the hardways, you got it!';
    case 'yo':
      return "Yo eleven! You're on, baby!";
    case 'any7':
      return 'Any seven, you got it.';
    case 'anyCraps':
      return "Any craps, you're on!";
    case 'horn':
      return 'Horn bet, you got it!';
    case 'ce':
      return "C and E, you're on!";
    case 'two':
      return "Aces, you're on!";
    case 'three':
      return "Ace-deuce, you're on!";
    case 'twelve':
      return "Boxcars, you're on!";
    case 'field':
      return 'In the field, you got it.';
    case 'come':
      return 'Come bet, you got it.';
    case 'dontCome':
      return "Don't come, you got it.";
  }
}

const NUM_WORD: Record<number, string> = { 4: 'four', 5: 'five', 6: 'six', 8: 'eight', 9: 'nine', 10: 'ten' };

export const CALL_LINES = {
  /** Nothing called for a chip in the middle (you're the shooter / you're not). */
  prompt: 'What do you want, shooter?',
  promptPlayer: 'What do you want, champ?',
  /** Still nothing: the chip goes back to your rail. */
  giveBack: "Nothing called, champ. Here's your chip back.",
  /** The call can't go up right now (come on the come-out, a horn on a $1 chip...). */
  refused: "Can't do that one right now, champ. Call something else.",
  /** A Come call on the come-out roll. */
  comeOut: 'No come bets on the come-out, champ. Pass line or call something else.',
};

/** Every line here (for recording). */
export function callLines(): string[] {
  const calls: CrapsCall[] = [
    ...[4, 5, 6, 8, 9, 10].map((n) => ({ kind: 'place' as const, n })),
    ...[4, 6, 8, 10].map((n) => ({ kind: 'hard' as const, n })),
    { kind: 'big', n: 6 },
    { kind: 'big', n: 8 },
    ...(['hardways', 'yo', 'any7', 'anyCraps', 'horn', 'ce', 'two', 'three', 'twelve', 'field', 'come', 'dontCome'] as const).map((kind) => ({ kind })),
  ];
  return [...calls.map(callAck), ...Object.values(CALL_LINES)];
}
