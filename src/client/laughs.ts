/**
 * Laughing out loud. A laugh is a sound first: the laugh's body language (the
 * bounce, the "ha ha" mouth: people.ts, faces.ts) only ever comes with a
 * recorded laugh in that person's own voice, never on its own (a mouth going
 * "ha ha" with no sound looks like the audio broke).
 *
 * The takes are short, wordless laughs, one set per ElevenLabs voice
 * (scripts/voice-lines.ts records them: LAUGH_LINES). Until a voice's laugh is
 * recorded, that person doesn't do the laugh at all (a smile and a nod still
 * work: they're silent body language anyway). Pure data and logic: no DOM,
 * no audio (tests/laughs.test.ts).
 */

import { GUESTS, SPEAKERS, elVoice } from './cast';

/** The laugh takes' words (ElevenLabs reads the [tag] as how to say it). Short: they go under someone else's line. */
export const LAUGH_TEXTS = ['[laughs] Ha ha!', '[chuckles] Heh heh.'] as const;

/** Who laughs (everyone with a voice of their own but the announcer and the DJ on the mic). */
const LAUGHERS = [...new Set([...GUESTS.map((g) => g.id), ...SPEAKERS.map((s) => s.id)])].filter((id) => id !== 'announcer' && id !== 'dj' && !id.startsWith('you_'));

/** Laugh takes to record, by voice (scripts/voice-lines.ts adds them to tools/voices/eleven-lines.json). */
export const LAUGH_LINES: Record<string, string[]> = Object.fromEntries(LAUGHERS.map((id) => [elVoice(id), [...LAUGH_TEXTS]]));

/**
 * A recorded laugh for someone (`has`: is this text recorded in their voice),
 * or null: none recorded yet, so no laugh. `r` picks between the takes.
 */
export function laughLine(has: (text: string) => boolean, r: () => number = Math.random): string | null {
  const rec = LAUGH_TEXTS.filter((t) => has(t));
  if (!rec.length) return null;
  return rec[Math.min(rec.length - 1, Math.floor(r() * rec.length))];
}

/** A laugh's length when the take hasn't said (s): how long the laugh's body language lasts. */
export const LAUGH_T = 1.3;
