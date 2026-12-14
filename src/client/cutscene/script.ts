/**
 * THE OPENING: "One Last Ride" (about 80 s; skippable any time).
 *
 * Dusk on the Strip. A black stretch limo crawls west in the hotel's lane,
 * neon on both sides, "No Tomorrow" low on the stereo. You're in the back
 * (rear bench, curb side) with your crew: Dev beside you, Rocco and Mikey on
 * the facing bench. The driver hasn't said a word all ride.
 *
 *   ROCCO   Alright boys. Vegas, baby!                                      (recorded)  [cheers]
 *   DEV     Last time we stayed here, somebody woke up in the lobby fountain. In my tux.
 *   MIKEY   It was a really nice tux.                                                    [beams; the boys nod]
 *   ROCCO   Somebody said they're blowing this place up at first light. Last night, boys. (recorded)
 *           (Out of the right-hand windows, a roadside marquee slides up: PALAZZO LAGO ·
 *            THANK YOU FOR 31 YEARS · CHECKOUT AT DAWN (MANDATORY), and a red LED
 *            countdown ticking under it: IMPLOSION IN 07:59:58, 57, 56...)
 *   MIKEY   Guys. Guys! The sign has a countdown on it.                                  [all look out]
 *   DEV     Thirty-one years. One big button. Sunrise, she folds like a beach chair.
 *   MIKEY   Every room in this place gets a proper goodbye. I made a list.  (recorded)
 *   ROCCO   So we do it all again. The craps table. The piano bar. Bowling. The suite on thirty-two!
 *   DEV     And Nixie Vale's farewell set at the pool. Front row. I'm not negotiating.  [Mikey cheers]
 *   ROCCO   Then nobody sleeps. Not one minute wasted!
 *           (The limo swings off the Strip; two banners on the canopy: IMPLOSION AT FIRST LIGHT.)
 *   MIKEY   The whole list's on your watch. Left wrist. Go on, look. It's beautiful.     [your watch glows]
 *   ROCCO   And your money's in your left hand. Palm up, that's your bank. At a table, palm up to bet.
 *   DEV     Sure. What could possibly go wrong?                              (recorded)
 *   ROCCO   Our driver hasn't said a single word the whole ride.
 *           (The driver raises a hand. Still nothing.)
 *   MIKEY   I love him.
 *           (Under the porte-cochère. The limo stops by the valet stand.)
 *   ROCCO   Palazzo Lago, one last time. Let's go say goodbye!                           [all cheer]
 *           (Your door swings open. The valet waves.)
 *   VALET   Welcome to the Palazzo Lago!                                     (recorded)
 *   MIKEY   Best last night ever. Only last night ever, but still.           (recorded)
 *           FADE OUT. Title: NO TOMORROW · The Last Night at the Palazzo Lago.
 *           FADE IN at the curb, your bag at your side, the boys round you.
 *   DEV     Checking boxes tonight!                                          (recorded)
 *
 * The premise in a minute: the hotel of your wildest nights is imploded at
 * first light; tonight you do all the old things one more time (the list's
 * on your watch, your money's on your left palm), Hangover-style energy
 * without any film's lines or characters. Names never appear in the spoken
 * words (you can rename the boys: dialogue.ts), only in the captions.
 *
 * Timing is data: each line starts when the one before has finished (its
 * recorded length once there's a take, an estimate from its length until
 * then) plus its pause; the limo's speed is chosen so it comes to rest on
 * the 'stop' line (route.ts planRide). New lines are listed for ElevenLabs by
 * scripts/voice-lines.ts (in the crew's and the valet's voices); until
 * they're recorded each one is a caption, its mouth still (voices.ts).
 */

export type Who = 'Rocco' | 'Dev' | 'Mikey' | 'Valet';
export type CrewWho = Exclude<Who, 'Valet'>;
/** Where everyone not talking looks: the speaker, you, out of the window at the sign, the driver. */
export type LookAt = 'speaker' | 'you' | 'sign' | 'driver';
/** A gesture (people.ts: cheer is both hands up, beam a big smile, nod two dips, wave the Wave clip). */
export type Act = 'cheer' | 'beam' | 'nod' | 'wave' | 'gasp';
/** What else happens on a line: the watch glows, the limo has stopped, the door opens. */
export type Cue = 'watch' | 'palm' | 'sign' | 'stop' | 'door';
/** The desktop camera (shots.ts); VR never cuts: you're in the back seat throughout. */
export type ShotId = 'street' | 'pov' | 'side' | 'window' | 'hotel' | 'arrive';

export interface Line {
  /** Stable id (tests, logs). */
  id: string;
  who: Who;
  text: string;
  /** Where the others look while it's said (default: at the speaker). */
  look?: LookAt;
  /** Where the speaker looks (default: at you). */
  speakerLook?: LookAt;
  /** Gestures as it starts. 'all': the whole crew; 'driver': the driver. */
  acts?: Partial<Record<CrewWho | 'all' | 'driver' | 'valet', Act>>;
  /** A beat after it (s): a laugh, a look, the car rolling (default GAP). */
  pause?: number;
  cue?: Cue;
  /** The desktop shot from this line on. */
  shot?: ShotId;
  /** Already recorded (documentation: what the take index says is what counts). */
  recorded?: boolean;
}

/** The speaker id each voice belongs to (cast.ts elVoice: el_crew_rocco …, el_waiter for the valet: arrival.ts VALET_SPEAKER). */
export const SPEAKER: Record<Who, string> = { Rocco: 'crew_rocco', Dev: 'crew_dev', Mikey: 'crew_mikey', Valet: 'waiter' };

/** The gap between one line and the next (s): quick, the way friends talk over the end of each other. */
export const GAP = 0.3;

export const SCRIPT: readonly Line[] = [
  { id: 'vegas', who: 'Rocco', text: 'Alright boys. Vegas, baby!', acts: { Rocco: 'cheer', Mikey: 'beam' }, pause: 0.5, shot: 'street', recorded: true },
  { id: 'fountain', who: 'Dev', text: 'Last time we stayed here, somebody woke up in the lobby fountain. In my tux.', shot: 'pov' },
  { id: 'tux', who: 'Mikey', text: 'It was a really nice tux.', acts: { Mikey: 'beam', Rocco: 'nod', Dev: 'nod' }, pause: 0.7 },
  { id: 'premise', who: 'Rocco', text: "Somebody said they're blowing this place up at first light. Last night, boys.", shot: 'side', recorded: true },
  { id: 'countdown', who: 'Mikey', text: 'Guys. Guys! The sign has a countdown on it.', look: 'sign', speakerLook: 'sign', cue: 'sign', acts: { Mikey: 'gasp' }, pause: 0.8, shot: 'window' },
  { id: 'button', who: 'Dev', text: 'Thirty-one years. One big button. Sunrise, she folds like a beach chair.', acts: { Mikey: 'gasp' }, shot: 'pov' },
  { id: 'list', who: 'Mikey', text: 'Every room in this place gets a proper goodbye. I made a list.', recorded: true },
  { id: 'oldthings', who: 'Rocco', text: 'So we do it all again. The craps table. The piano bar. Bowling. The suite on thirty-two!', acts: { Dev: 'nod' }, shot: 'side' },
  { id: 'nixie', who: 'Dev', text: "And Nixie Vale's farewell set at the pool. Front row. I'm not negotiating.", acts: { Mikey: 'cheer' } },
  { id: 'nosleep', who: 'Rocco', text: 'Then nobody sleeps. Not one minute wasted!', acts: { Dev: 'nod', Mikey: 'cheer' }, pause: 0.6, shot: 'hotel' },
  { id: 'watch', who: 'Mikey', text: "The whole list's on your watch. Left wrist. Go on, look. It's beautiful.", look: 'you', cue: 'watch', pause: 0.6, shot: 'pov' },
  { id: 'palm', who: 'Rocco', text: "And your money's in your left hand. Palm up, that's your bank. At a table, palm up to bet.", look: 'you', cue: 'palm', pause: 0.5 },
  { id: 'wrong', who: 'Dev', text: 'Sure. What could possibly go wrong?', pause: 1.0, recorded: true },
  { id: 'driver', who: 'Rocco', text: "Our driver hasn't said a single word the whole ride.", look: 'driver', speakerLook: 'driver', acts: { driver: 'wave' }, pause: 1.0 },
  { id: 'lovehim', who: 'Mikey', text: 'I love him.', acts: { Mikey: 'beam' }, pause: 0.8 },
  { id: 'goodbye', who: 'Rocco', text: "Palazzo Lago, one last time. Let's go say goodbye!", acts: { all: 'cheer' }, cue: 'stop', pause: 0.4, shot: 'arrive' },
  { id: 'welcome', who: 'Valet', text: 'Welcome to the Palazzo Lago!', look: 'you', acts: { valet: 'wave' }, cue: 'door', pause: 0.4, recorded: true },
  { id: 'bestnight', who: 'Mikey', text: 'Best last night ever. Only last night ever, but still.', acts: { Mikey: 'beam', Rocco: 'nod' }, pause: 0.8, recorded: true },
];

/** Said at the curb once you're standing there (the real Dev, in front of you). */
export const CURB_LINE: Line = { id: 'boxes', who: 'Dev', text: 'Checking boxes tonight!', recorded: true };

/** The title card. */
export const TITLE = { name: 'NO TOMORROW', sub: 'The Last Night at the Palazzo Lago', tag: 'Implosion at first light' } as const;

/** The signs out front: the marquee's lines and the canopy's banners (signs.ts). */
export const SIGNS = {
  marquee: ['THANK YOU FOR 31 YEARS', 'CHECKOUT AT DAWN (MANDATORY)'],
  countdown: 'IMPLOSION IN',
  banner: ['IMPLOSION', 'AT FIRST LIGHT'],
} as const;

/** Lines with no take yet: about how long they take to say (s), from their length (the takes run about 16 characters a second). */
export function estimate(text: string): number {
  const words = text.replace(/\s*\[[^\]]+\]\s*/g, ' ').trim();
  return 0.35 + words.length * 0.062;
}

/** How the opening runs, start to end (s from the start). */
export const PHASES = {
  /** From black into the limo. */
  fadeIn: 1.8,
  /** The first line comes in as the fade ends. */
  lead: 1.4,
  /** After the last line: to black ... */
  fadeOut: 1.0,
  /** ... the title in the dark ... */
  title: 3.4,
  /** ... and in, standing at the curb. */
  curbIn: 1.0,
  /** A skip: to black this fast, then straight to the curb. */
  skipOut: 0.35,
  /** The door opens this long before its line. */
  doorLead: 0.5,
} as const;

/** A line placed in time. */
export interface Beat {
  line: Line;
  at: number;
  dur: number;
  /** Its length is the take's (else an estimate). */
  timed: boolean;
}

export interface Timeline {
  beats: Beat[];
  /** The limo comes to rest (the 'stop' line starts). */
  stop: number;
  /** The rear door swings open. */
  door: number;
  /** Fading to black after the last line. */
  out: number;
  /** The title (in the dark). */
  title: number;
  /** At the curb (the handover: gameplay begins as it fades in). */
  curb: number;
  /** Faded in at the curb: done. */
  end: number;
}

/**
 * Places the lines in time. `take(line)` is the recorded length of a line
 * (s) or null when it has no take yet (then `estimate`). Pure: tests feed it
 * fakes; the game, voices.duration.
 */
export function buildTimeline(take: (l: Line) => number | null, script: readonly Line[] = SCRIPT): Timeline {
  const beats: Beat[] = [];
  let t = PHASES.lead;
  for (const line of script) {
    const rec = take(line);
    const dur = rec ?? estimate(line.text);
    beats.push({ line, at: t, dur, timed: rec !== null });
    t += dur + (line.pause ?? GAP);
  }
  const stopBeat = beats.find((b) => b.line.cue === 'stop');
  const doorBeat = beats.find((b) => b.line.cue === 'door');
  const stop = stopBeat ? stopBeat.at : t;
  const door = doorBeat ? Math.max(stop, doorBeat.at - PHASES.doorLead) : t;
  const out = t;
  const title = out + PHASES.fadeOut;
  const curb = title + PHASES.title;
  return { beats, stop, door, out, title, curb, end: curb + PHASES.curbIn };
}

/** The new lines (no take yet) and their characters: what's left to record (scripts/voice-lines.ts lists them all). */
export function toRecord(has: (l: Line) => boolean, script: readonly Line[] = [...SCRIPT, CURB_LINE]): { lines: Line[]; chars: number } {
  const lines = script.filter((l) => !has(l));
  return { lines, chars: lines.reduce((n, l) => n + l.text.length, 0) };
}
