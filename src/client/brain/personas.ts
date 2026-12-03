/**
 * Persona cards for the AI reply brain (brain/): who someone is, in a line or
 * two, from the game's own data (cast.ts: the regulars' bios and a sample of
 * how they talk; the staff's, the crew's and Nixie's bios). Pure data.
 */

import { GUESTS, SPEAKERS, spoken } from '../cast';
import { roleOf } from '../talk';
import { LIMITS } from './wire';

export interface Persona {
  id: string;
  name: string;
  /** talk.ts TalkRole: regular, bartender, dealer, server, security, crew, nixie, desk, staff. */
  role: string;
  persona: string;
}

const ROLE_NOTE: Record<string, string> = {
  regular: 'A regular guest at the casino.',
  bartender: 'Works the bar.',
  server: 'Serves drinks on the floor.',
  dealer: 'Runs a table game.',
  security: 'Casino security.',
  crew: "One of the player's own friends (their crew) on this trip.",
  nixie: 'The headline singer at the pool party.',
  desk: 'Works the hotel front desk.',
  staff: 'Works at the resort.',
};

const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…');

/** Their card (unknown ids: a generic one for their role). */
export function personaOf(id: string): Persona {
  const role = roleOf(id);
  const g = GUESTS.find((x) => x.id === id);
  if (g) {
    const sample = g.quips.find((q) => spoken(q).length > 12);
    const text = `${g.bio}${sample ? ` Talks like: "${spoken(sample)}"` : ''}`;
    return { id, name: g.name, role, persona: cut(`${ROLE_NOTE.regular} ${text}`, LIMITS.persona) };
  }
  const s = SPEAKERS.find((x) => x.id === id);
  if (s) return { id, name: s.name, role, persona: cut(`${ROLE_NOTE[role] ?? ''} ${s.bio}`.trim(), LIMITS.persona) };
  return { id, name: id.replace(/^(crew_|desk_)/, '').replace(/^./, (c) => c.toUpperCase()), role, persona: ROLE_NOTE[role] ?? ROLE_NOTE.staff };
}
