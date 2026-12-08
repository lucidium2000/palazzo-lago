import { FACADE_Z, onEntrance, REVOLVING, SLIDE_DOORS } from '../areas/entranceplan';
import type { Gather } from './plan';

/**
 * The way out, from wherever you are (pure; tests/finale.test.ts): the floors
 * are joined only by the lifts (the casino floor and the pool deck, the
 * Promenade, the lanes, your room up on 32), all running express to the
 * Lobby during the evacuation; from the Lobby out through the front doors,
 * round the east end of the hedge and the barricades, to your place on the
 * police line across the closed boulevard.
 */

export interface XZ {
  x: number;
  z: number;
}

/** A lift bank's landing: where to stand to call it, and the car's door line. */
export interface Bank {
  landing: string;
  x: number;
  z: number;
  /** Where to stand to call it (liftdispatch.ts callSpot). */
  call: XZ;
}

/** Which banks serve an area of the resort (areas.where). */
const BANKS_OF: Record<string, string[]> = {
  casino: ['casino', 'pool'],
  hotel: ['casino', 'pool'],
  pool: ['pool', 'casino'],
  promenade: ['promenade'],
  bowling: ['bowling'],
  suite: ['suite'],
};

export type StepKind = 'lift' | 'door' | 'gap' | 'spot';

export interface Step {
  kind: StepKind;
  at: XZ;
  /** For the guide and the watch: "Lifts to the Lobby", "Front doors", … */
  label: string;
}

/** Outside the glass, on the entrance's side of the world. */
export const outFront = (f: XZ) => onEntrance(f.x) && f.z > FACADE_Z + 0.6;
/** In the Lobby (inside the glass). */
export const inLobby = (f: XZ) => onEntrance(f.x) && f.z <= FACADE_Z + 0.6;

/** The exits in the facade (the sliding doors and the revolving door), a step outside each. */
export const DOORS: XZ[] = [...SLIDE_DOORS.map((d) => ({ x: d.x, z: FACADE_Z })), { x: REVOLVING.x, z: FACADE_Z }];

const near = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z);

/** The hedge along the boulevard (entrance.ts): you walk round its east end. */
const HEDGE_Z = 20.1;

/** Where to head next. `where`: areas.where(feet). */
export function nextStep(where: string, f: XZ, banks: readonly Bank[], g: Gather): Step {
  if (outFront(f) || where === 'entrance') {
    if (inLobby(f)) {
      // The nearest door, then just outside it.
      const d = DOORS.reduce((a, b) => (near(f, b) < near(f, a) ? b : a));
      return { kind: 'door', at: { x: d.x, z: d.z + 1.6 }, label: 'Out the front doors' };
    }
    // On the drive's side of the hedge: round its east end first.
    if (f.z < HEDGE_Z + 1.4 && f.x < g.gapX - 1.2) return { kind: 'gap', at: { x: g.gapX, z: HEDGE_Z + 1.9 }, label: 'Across to the police line' };
    // On the street's side, short of the line: up the boulevard past the barricades' east end, then back along
    // behind them (never straight across the line to your place).
    if (f.z < g.lineZ + 0.3) return { kind: 'gap', at: { x: g.gapX, z: g.lineZ + 1.2 }, label: 'Behind the police line' };
    return { kind: 'spot', at: g.spot, label: 'Your place on the line' };
  }
  const ids = BANKS_OF[where] ?? [];
  const list = banks.filter((b) => ids.includes(b.landing));
  const pool = list.length ? list : banks;
  const b = pool.reduce((a, c) => (near(f, c.call) < near(f, a.call) ? c : a), pool[0]);
  return { kind: 'lift', at: b ? b.call : f, label: 'Lifts to the Lobby' };
}

/** A point `d` metres along a polyline (clamped to its ends). */
export function along(path: readonly XZ[], d: number): XZ {
  if (path.length === 0) return { x: 0, z: 0 };
  let left = Math.max(0, d);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const L = near(a, b);
    if (left <= L && L > 0) return { x: a.x + ((b.x - a.x) * left) / L, z: a.z + ((b.z - a.z) * left) / L };
    left -= L;
  }
  return { ...path[path.length - 1] };
}

export function pathLength(path: readonly XZ[]): number {
  let n = 0;
  for (let i = 1; i < path.length; i++) n += near(path[i - 1], path[i]);
  return n;
}
