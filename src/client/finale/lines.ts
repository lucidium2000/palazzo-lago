import type { Ending } from '../lastnight/story';
import { COUNTDOWN } from '../party/concertlines';

/**
 * Everything said in the ending (recorded: scripts/voice-lines.ts lists these
 * for tools/voices; until a take is in, a line is a caption only and nobody's
 * mouth moves). [tags] are performance notes for the recording, never shown.
 *
 *  - the building's PA (el_pa: a calm public-address voice, new to the cast);
 *  - the demolition foreman on the bullhorn out front (el_foreman: new);
 *  - security (el_security), walking stragglers out;
 *  - your crew (crew_rocco, crew_dev, crew_mikey) all the way out and after;
 *  - the regulars in the crowd (party/concertlines.ts COUNTDOWN's voices):
 *    counting along (the pool party's own count, already in their voices),
 *    gasping, cheering, coughing in the dust.
 */

/** Who says it on the PA, and its caption name. */
export const PA = { id: 'pa', name: 'PA', voiceHint: 'woman, calm, clear, measured public-address voice of a big hotel, neutral American, unhurried even in an emergency' };
export const FOREMAN = { id: 'foreman', name: 'Foreman', voiceHint: 'man in his fifties, gravelly, weathered construction foreman on a bullhorn, Midwestern American, plain-spoken, proud' };

/** The PA through the building, in order (cycling from the second once they've all been heard). */
export const PA_LINES = [
  'Attention all guests. The demolition has been moved up. Please evacuate the building immediately.',
  'Please make your way to the Lobby and leave by the front doors. The elevators are running express to the Lobby.',
  'This is not a drill. All guests and staff, please evacuate the building immediately.',
  'Attention all guests. Please proceed to the front entrance and cross to the boulevard. Do not return for your belongings.',
  'Staff, please check your areas and escort any remaining guests to the Lobby.',
  'Final call. All guests must leave the building now.',
];

export const paLine = (i: number) => PA_LINES[i < PA_LINES.length ? i : 1 + ((i - 1) % (PA_LINES.length - 1))];

/** The foreman, out front: his word to the crowd, "on my count", the count (10 … 1), and the fire. */
export const FOREMAN_LINES = {
  intro: '[on a bullhorn] Alright, folks, this is your demolition foreman. Everybody stay behind the barricades. We are clear, and we are armed.',
  ready: '[on a bullhorn] Thirty-one years, Palazzo Lago. Here we go. On my count.',
  count: ['[on a bullhorn] Ten!', 'Nine!', 'Eight!', 'Seven!', 'Six!', 'Five!', 'Four!', 'Three!', 'Two!', 'One!'],
  fire: '[on a bullhorn, shouting] Fire in the hole!',
  after: "[on a bullhorn] That's it, folks. Stay behind the line until the dust settles. Thank you for coming out.",
};

export const foremanCount = (n: number) => FOREMAN_LINES.count[10 - n] ?? '';

/** Security, walking a straggler out (sir, ma'am, or neither, by your voice), then firmer; then out the door. */
export const SECURITY_LINES = {
  warn: { m: "Sir, you need to leave now. The building's coming down.", f: "Ma'am, you need to leave now. The building's coming down.", x: "You need to leave now. The building's coming down." },
  warn2: "This isn't a request. Come with me, right now.",
  escort: "Okay. Out you go. This way, watch your step.",
  line: 'Everybody back behind the line, please.',
};

export type CrewId = 'crew_rocco' | 'crew_dev' | 'crew_mikey';
export const CREW_IDS: CrewId[] = ['crew_rocco', 'crew_dev', 'crew_mikey'];

/** Your crew's moments, each in his own voice. */
export const CREW_EVAC: Record<'find' | 'call' | 'wait' | 'lift' | 'outside' | 'line' | 'awe' | 'group', Partial<Record<CrewId, string>>> = {
  find: { crew_rocco: '[shouting] There you are!', crew_dev: '[out of breath] They moved it up. It is coming down now.', crew_mikey: '[panicking] Guys! Wait for me!' },
  call: { crew_rocco: '[shouting] Come on, we gotta go!' },
  wait: { crew_rocco: '[shouting] Keep up! Come on!', crew_dev: 'This way! Come on!', crew_mikey: '[urgent] Hurry, hurry, hurry!' },
  lift: { crew_dev: 'Lobby! Hit the Lobby!', crew_mikey: "[nervous] Elevators in a fire alarm. Love that for us." },
  outside: { crew_mikey: '[relieved, laughing] We made it! We actually made it!', crew_rocco: '[shouting] Across the street, behind the line. Go!' },
  line: { crew_dev: 'Front row. Of course.', crew_rocco: '[quietly] Here we go.' },
  awe: { crew_dev: '[stunned, quiet] Thirty-one years. Gone in ten seconds.', crew_rocco: '[stunned] Holy... It is just gone.', crew_mikey: '[coughing] Guys, I cannot see anything!' },
  group: { crew_rocco: '[warm] Bring it in, boys.', crew_mikey: '[excited] Up top!', crew_dev: '[reluctant, smiling] ...Fine. Up top.' },
};

/** The crew's reflection once the dust settles, by how your night went (Rocco, Dev, Mikey). */
export const CREW_REFLECT: Record<Ending, [CrewId, string][]> = {
  closed: [
    ['crew_rocco', '[quiet, proud] We closed the place down. Every room. Every last one.'],
    ['crew_dev', "[sniffing] I'm not crying. It's the dust."],
    ['crew_mikey', 'Same time next year? ...Oh. Right.'],
  ],
  lastcall: [
    ['crew_rocco', '[warm] Good night. Good goodbye.'],
    ['crew_dev', "We missed a few rooms. We'll tell it like we didn't."],
    ['crew_mikey', 'Best last night ever. Only last night ever, but still.'],
  ],
  passing: [
    ['crew_rocco', "[sighs] We should've stayed for the piano guy."],
    ['crew_dev', 'We barely said goodbye to the place, man.'],
    ['crew_mikey', '[quiet] At least we saw it come down.'],
  ],
};

/** The regulars in the crowd (the pool party's counting voices): they count along with the foreman (that count's own takes). */
export const CROWD_VOICES = COUNTDOWN.voices;

/** The crowd's reactions, each regular's own: the gasp as it drops, the hush after, coughing in the dust. */
export const CROWD_REACT: Record<'gasp' | 'awe' | 'cough', Record<string, string>> = {
  gasp: {
    vinnie: '[gasps] Madonna mia, look at it go!',
    marcus: '[shouting] OH! There it goes!',
    sal: '[gasps] Oh my God.',
    tommy: '[shrieks] Whoa whoa whoa!',
    priya: '[gasps] Oh my God, oh my God!',
    kayla: '[gasps] Oh my gosh!',
    destiny: '[screaming] No way! NO WAY!',
    rosa: '[gasps] Dios mio.',
  },
  awe: {
    vinnie: '[quiet] Thirty years I came here.',
    marcus: '[quiet, stunned] Man. That was something.',
    sal: '[softly] I sang in that lounge.',
    tommy: '[whispering] That was so loud.',
    priya: "[quiet] I can't believe it's gone.",
    kayla: '[quiet] Well. That was beautiful, actually.',
    destiny: '[sniffling] Bye, Palazzo.',
    rosa: '[quiet] Adios, viejo.',
  },
  cough: {
    vinnie: '[coughing] Ugh, the dust!',
    marcus: '[coughing] Cover your face, cover your face!',
    sal: '[coughing heavily] Oh, my lungs...',
    tommy: '[coughing] I can taste it!',
    priya: '[coughing] Oh, gross.',
    kayla: '[coughing] Oh, geez.',
    destiny: '[coughing] My hair!',
    rosa: '[coughing] Ay, the dust!',
  },
};

/** Every ending line, as [voice id (cast.ts elVoice), text] (scripts/voice-lines.ts). */
export function finaleLines(): [string, string][] {
  const out: [string, string][] = [];
  for (const t of PA_LINES) out.push([PA.id, t]);
  for (const t of [FOREMAN_LINES.intro, FOREMAN_LINES.ready, ...FOREMAN_LINES.count, FOREMAN_LINES.fire, FOREMAN_LINES.after]) out.push([FOREMAN.id, t]);
  for (const t of [...Object.values(SECURITY_LINES.warn), SECURITY_LINES.warn2, SECURITY_LINES.escort, SECURITY_LINES.line]) out.push(['security', t]);
  for (const set of Object.values(CREW_EVAC)) for (const [id, t] of Object.entries(set)) out.push([id, t!]);
  for (const list of Object.values(CREW_REFLECT)) for (const [id, t] of list) out.push([id, t]);
  for (const set of Object.values(CROWD_REACT)) for (const [id, t] of Object.entries(set)) out.push([id, t]);
  return out;
}
