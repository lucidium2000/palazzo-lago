import { along, pathLength, type XZ } from './route';

/**
 * Your crew leading you out (pure; tests/finale.test.ts): each of the boys
 * heads for a point a few metres ahead of you along the way out (Rocco in
 * front, Dev and Mikey a step behind him), running while there's ground to
 * make up. Fall behind and they stop and wait, turned to you, and shout for
 * you to come on; catch up and they're off again. Overtake them and they run
 * to keep up. At the end of the way (the lifts, the line) they gather round it.
 */

/** How far ahead of you each of them aims to be (m), and to the side. */
export const LEAD = { ahead: [3.2, 2.2, 1.6], side: [0, 0.9, -0.9] } as const;
/** Further than this from you, ahead: he stops and waits. Closer again than RESUME: he goes on. */
export const WAIT_GAP = 7.5;
export const RESUME_GAP = 4.5;
/** Further than this from his goal: he runs (else a brisk walk). */
export const RUN_FROM = 2.2;
export const SPEED = { walk: 1.6, run: 3.4 } as const;

export interface LeadState {
  waiting: boolean;
}

export interface LeadOut {
  goal: XZ;
  waiting: boolean;
  /** Metres per second to go there (0: standing). */
  speed: number;
  /** Just started waiting (shout for you). */
  startedWaiting: boolean;
}

/**
 * Each buddy's goal this frame. `path`: from you along the way out (you
 * first); `buddies`: where each stands; `state`: kept per buddy between frames.
 */
export function leadGoals(you: XZ, path: readonly XZ[], buddies: readonly XZ[], state: LeadState[]): LeadOut[] {
  const L = pathLength(path);
  // How far along the way you are, and each of them (their nearest point on it, roughly: distance to the end).
  const end = path[path.length - 1] ?? you;
  const toEnd = (p: XZ) => Math.hypot(p.x - end.x, p.z - end.z);
  const youLeft = Math.min(L, toEnd(you) + 0.01);
  return buddies.map((b, i) => {
    const st = (state[i] ??= { waiting: false });
    const ahead = LEAD.ahead[i % 3];
    const side = LEAD.side[i % 3];
    let g = along(path, Math.min(L, ahead));
    // Side by side across the way (perpendicular to it, where it's heading).
    const nxt = along(path, Math.min(L, ahead + 0.5));
    const dx = nxt.x - g.x,
      dz = nxt.z - g.z;
    const dl = Math.hypot(dx, dz);
    if (dl > 1e-3) g = { x: g.x + (-dz / dl) * side, z: g.z + (dx / dl) * side };
    const dYou = Math.hypot(b.x - you.x, b.z - you.z);
    const isAhead = toEnd(b) < youLeft;
    const was = st.waiting;
    if (st.waiting) st.waiting = isAhead && dYou > RESUME_GAP;
    else st.waiting = isAhead && dYou > WAIT_GAP;
    if (st.waiting) return { goal: { x: b.x, z: b.z }, waiting: true, speed: 0, startedWaiting: !was };
    const dGoal = Math.hypot(g.x - b.x, g.z - b.z);
    return { goal: g, waiting: false, speed: dGoal < 0.15 ? 0 : dGoal > RUN_FROM ? SPEED.run : SPEED.walk, startedWaiting: false };
  });
}
