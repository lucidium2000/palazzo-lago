import { clampLuck, luckFor } from '../rules/luck';
import { fistsFor, type DrunkFists } from './buzz';

/**
 * Who's had what, for the games and the fights: the drinks in you (drunk.ts
 * sets `level` to your buzz level), and a friend's luck from their player
 * state `lk` (main.ts sets `friend`; never past the cap). The games ask here
 * for luck (rules/luck.ts), the fights for your fists (buzz.ts fistsFor),
 * rather than each being handed them.
 */
export const luckHub: { level(): number; friend(id: string): number } = {
  level: () => 0,
  friend: () => 1,
};

/** The luck of a player: a friend by id, or you (null / undefined). */
export function luckOf(friendId?: string | null): number {
  return clampLuck(friendId ? luckHub.friend(friendId) : luckFor(luckHub.level()));
}

/** Your fists right now: weaker and wilder the drunker you are (sober: as ever). */
export function myFists(): DrunkFists {
  return fistsFor(luckHub.level());
}
