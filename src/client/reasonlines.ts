import type { TalkLines } from './talklines';

/**
 * Lines the reasoning (reason.ts, talk.ts) found missing: questions players
 * really ask that common roles had no recorded answer for. Merged into
 * talklines.ts TALK_LINES, so scripts/voice-lines.ts lists them for recording
 * in each speaker's own voice (tools/voices/eleven-lines.json); until a take
 * is in, a line is never heard (talk.ts only picks recorded lines, and the
 * voice gate keeps the mouth shut), and the next recorded answer stands in.
 *
 *  - `ack_loud`: asking you to say it again, for the staff and crew who had
 *    only a confident "right?" to something they didn't catch;
 *  - `implosion`: what the staff know of the building coming down at first light;
 *  - `keycard`, `bag`: the key card for the lifts, your bag up to Suite 3201;
 *  - `redirect`: "not my game" from a dealer, or anyone, asked about another
 *    game (with the way to it, where they know it);
 *  - `where_bowling` for your crew ("where is it?" after "let's go bowling").
 *
 * Pure data (a type import only). About 2,500 characters to record.
 */
export const REASON_LINES: Record<string, TalkLines> = {
  bartender: {
    implosion: ["They bring her down at first light, hon. Last call's really last call tonight."],
    keycard: ["Key card's at the front desk, hon. No card, no lifts."],
    bag: ["Bag goes up to your suite, hon. Front desk, key card, then the lifts."],
    redirect: ["Not my game, hon. Ask the dealer at that table. They love explaining."],
  },
  waiter: {
    ack_loud: ["I beg your pardon? It's rather loud in here."],
    implosion: ["At first light, I'm told. A shame. It was a beautiful room."],
    keycard: ["The front desk issues key cards. The lifts won't move without one."],
    bag: ["Your luggage belongs in your suite. The front desk will give you a key card."],
  },
  waitress: {
    ack_loud: ["Sorry, sweetie, what was that? It's so loud!"],
    implosion: ["They're bringing it down at sunrise. I'm gonna cry. Not on the tray."],
    keycard: ["Front desk, sweetie! They'll give you a key card for the elevators."],
  },
  dealer: {
    ack_loud: ["Sorry, I didn't catch that. Say again?"],
    implosion: ["They implode the building at first light. Last shoe I'll ever deal in here."],
    keycard: ["Key cards are at the front desk, in the Lobby."],
    redirect: ["That's not my table, but the dealer there will walk you through it."],
  },
  croupier: {
    ack_loud: ["Pardon, monsieur? Once more, please."],
    implosion: ["At first light, they bring her down. Tonight, the wheel spins for the last time."],
    keycard: ["The front desk, monsieur, in the Lobby. They give the key cards."],
    redirect: ["Not my game, monsieur. Ask at that table. Here, only the wheel."],
  },
  stickman: {
    ack_loud: ["Say again, champ? The dice are loud!"],
    implosion: ["First light, baby! Boom! So roll 'em while you can!"],
    keycard: ["Key card? Front desk, champ! In the Lobby!"],
    redirect: ["Not my game, champ! Ask that dealer. Here, we roll dice!"],
  },
  security: {
    ack_loud: ["Say again?", "What was that? Speak up."],
    implosion: ["Building comes down at first light. Everybody's out before then."],
    bag: ["Bags go up to the rooms. You need a key card for the lifts."],
  },
  desk_elena: {
    ack_loud: ["I'm sorry, I didn't quite catch that. Could you say it again?"],
    implosion: ["Tonight is our last night, I'm afraid. The building comes down at first light."],
    bag: ["Your bag can go right up with you. Thirty-two oh-one, top floor."],
  },
  desk_marco: {
    ack_loud: ["Sorry, say that again? It's a little loud in here."],
    implosion: ["Last night ever! They implode the whole place at first light. Wild, right?"],
    bag: ["Take your bag up yourself! Key card in the lift, thirty-two, top floor."],
  },
  crew_rocco: {
    ack_loud: ["What? Say it again, brother, I can't hear a thing!"],
    where_bowling: ["Palazzo Lanes, up on three. Take the lifts, brother."],
    redirect: ["No clue, brother. Ask the dealer, that's what they're there for."],
  },
  crew_dev: {
    ack_loud: ["[dry] I didn't catch a word of that. Again?"],
    where_bowling: ["Bowling's on three. Lifts are in the Lobby. Try to keep up."],
    redirect: ["[dry] I don't play that one. Ask the dealer. It's literally their job."],
  },
  crew_mikey: {
    ack_loud: ["Wait, what? Say that again, it's so loud!"],
    where_bowling: ["Bowling's up on three! Take the elevator! Race you!"],
    redirect: ["I don't know that one! Ask the dealer, they're super nice!"],
  },
  nixie: {
    ack_loud: ["Sorry, what? My ears are still ringing!"],
    implosion: ["They bring it down at sunrise. So this set's the last one. Make it count!"],
  },
};
