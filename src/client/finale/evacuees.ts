import * as THREE from 'three';
import type { Crowd, Person } from '../people';
import { clearLine, pathTo, type RouteWorld } from '../routes';
import { nextStep, outFront, type Bank, type XZ } from './route';
import type { Gather } from './plan';

/**
 * Everyone else getting out: the guests and the staff stop what they're
 * doing (a beat to look round), stand up and head for the lifts on their
 * floor, briskly, some running, along the walking routes (never through a
 * wall or a table). At the lifts a few at a time ride down like anyone does
 * (npclifts.ts), the rest crowd round the doors and are gone once nobody's
 * looking; whoever can't get anywhere (behind a bar, boxed in) just slips
 * away out of sight. In the Lobby they walk out of the front doors.
 *
 * Gone isn't lost: out front they turn up again behind the police line
 * (`takeGone`), the crowd that watches it come down.
 */

/** Only guests this close to you walk it (the rest just go, out of sight: nobody sees them anyway). */
const ACTIVE_R = 46;
/** Riders at a time per car on the way down. */
const PER_CAR = 2;

type Mode = 'look' | 'walk' | 'wait' | 'ride' | 'stay' | 'gone' | 'taken';

interface Run {
  p: Person;
  mode: Mode;
  path: XZ[];
  i: number;
  speed: number;
  delay: number;
  bank: Bank | null;
  prevUpdate: Person['onUpdate'];
  wait: XZ | null;
  /** Already away when it started, or someone else's to place (a concert-goer, a rider): never brought out front. */
  theirs: boolean;
}

/** The walking routes as a graph to find a way along (people.ts setGraph). */
export class Nav {
  constructor(
    private crowd: { graph: { nodes: readonly THREE.Vector2[]; edges: readonly (readonly number[])[] } },
    private world: RouteWorld,
  ) {}

  /** The nearest waypoint you can walk straight to from (x, z), or -1. */
  node(x: number, z: number, k = 8): number {
    const { nodes } = this.crowd.graph;
    const best: [number, number][] = [];
    for (let i = 0; i < nodes.length; i++) {
      const d = (nodes[i].x - x) ** 2 + (nodes[i].y - z) ** 2;
      if (best.length < k) {
        best.push([d, i]);
        best.sort((a, b) => a[0] - b[0]);
      } else if (d < best[k - 1][0]) {
        best[k - 1] = [d, i];
        best.sort((a, b) => a[0] - b[0]);
      }
    }
    for (const [d, i] of best) if (d < 30 * 30 && clearLine(this.world, x, z, nodes[i].x, nodes[i].y, 0.2)) return i;
    return -1;
  }

  /** A way from `a` to `b` along the routes (straight when the line's clear), or null. */
  path(a: XZ, b: XZ): XZ[] | null {
    if (clearLine(this.world, a.x, a.z, b.x, b.z, 0.22)) return [{ x: a.x, z: a.z }, { x: b.x, z: b.z }];
    const i = this.node(a.x, a.z),
      j = this.node(b.x, b.z);
    if (i < 0 || j < 0) return null;
    const via = pathTo(this.crowd.graph.edges, i, j);
    if (!via) return null;
    const { nodes } = this.crowd.graph;
    const out: XZ[] = [{ x: a.x, z: a.z }, { x: nodes[i].x, z: nodes[i].y }, ...via.map((n) => ({ x: nodes[n].x, z: nodes[n].y }))];
    out.push({ x: b.x, z: b.z });
    return smooth(this.world, out);
  }
}

/** Drops waypoints you can see past (shorter, less zig-zag). */
function smooth(world: RouteWorld, p: XZ[]): XZ[] {
  if (p.length < 3) return p;
  const out = [p[0]];
  let i = 0;
  while (i < p.length - 1) {
    let j = p.length - 1;
    while (j > i + 1 && !clearLine(world, p[i].x, p[i].z, p[j].x, p[j].z, 0.25)) j--;
    out.push(p[j]);
    i = j;
  }
  return out;
}

export interface EvacueeDeps {
  crowd: Crowd;
  nav: Nav;
  where(p: XZ): string;
  banks(): Bank[];
  gather(): Gather;
  /** Not to be sent anywhere (your crew, friends, the performers mid-show). */
  keep(p: Person): boolean;
  /** Out of your sight right now. */
  unseen(p: Person): boolean;
  you(): XZ;
  /** Ride a car (its slot) down to the Lobby (npclifts.ts ride); `done` once they're gone. */
  ride?(p: Person, slot: number, done: () => void): boolean;
  /** The car slots at a bank. */
  slots?(b: Bank): number[];
}

export class Evacuees {
  private runs = new Map<Person, Run>();
  private riding = new Map<number, number>();
  started = false;

  constructor(private d: EvacueeDeps) {}

  /** Everyone sets off (once). */
  start() {
    if (this.started) return;
    this.started = true;
    const you = this.d.you();
    const youWhere = this.d.where(you);
    for (const p of this.d.crowd.people) {
      if (this.d.keep(p) || p.driven || p.uid < 0) continue;
      if (p.away || p.placed || p.steered) {
        // Somewhere else already (a concert-goer not yet arrived, a guest riding a lift): they never come now.
        const r = this.run(p, 'gone');
        r.theirs = true;
        this.runs.set(p, r);
        continue;
      }
      // Already outside (the valets, the taxi line): they stay where they are.
      if (outFront(p.pos)) continue;
      const w = this.d.where(p.pos);
      const close = w === youWhere && Math.hypot(p.pos.x - you.x, p.pos.z - you.z) < ACTIVE_R;
      const r = this.run(p, close ? 'look' : 'stay');
      this.runs.set(p, r);
      if (!close) continue;
      const step = nextStep(w, p.pos, this.d.banks(), this.d.gather());
      const path = this.d.nav.path(p.pos, jitter(step.at, p.seed));
      if (!path) {
        r.mode = 'stay';
        continue;
      }
      r.path = path;
      r.bank = step.kind === 'lift' ? (this.d.banks().find((b) => b.call === step.at) ?? null) : null;
      p.seated = false;
      p.lie = 0;
      p.talk = null;
      p.follow = null;
      p.chatWith = null;
      p.pause = 0;
      p.route = [];
      p.gaspT = 0.8;
      r.delay = 0.4 + (p.seed % 1) * 2.6;
      r.speed = (p.seed * 7.31) % 1 < 0.28 ? 3.1 : 1.45 + ((p.seed * 3.7) % 1) * 0.45;
    }
  }

  private run(p: Person, mode: Mode): Run {
    const r: Run = { p, mode, path: [], i: 1, speed: 1.6, delay: 0, bank: null, prevUpdate: p.onUpdate, wait: null, theirs: false };
    p.steered = true;
    p.onUpdate = (q, dt) => this.step(r, q, dt);
    if (mode === 'gone') this.hide(r);
    return r;
  }

  private hide(r: Run) {
    r.mode = 'gone';
    r.p.away = true;
    r.p.moving = 0;
    r.p.photo = false;
  }

  /** How many are still on their way (not gone). */
  get left(): number {
    let n = 0;
    for (const r of this.runs.values()) if (r.mode !== 'gone' && r.mode !== 'taken') n++;
    return n;
  }

  /** Walking right now (tests and the curious). */
  get walking(): number {
    let n = 0;
    for (const r of this.runs.values()) if (r.mode === 'walk') n++;
    return n;
  }

  /**
   * Up to `n` of those who've gone, for the crowd outside: theirs to place
   * now (their onUpdate back to what it was; still steered, not away).
   */
  takeGone(n: number): Person[] {
    const out: Person[] = [];
    for (const r of this.runs.values()) {
      if (out.length >= n) break;
      if (r.mode !== 'gone' || r.theirs || r.p.performer || r.p.fight || r.p.tray) continue;
      r.mode = 'taken';
      // (Whatever they were sat at, they're on their feet out here.)
      r.p.seated = false;
      r.p.lie = 0;
      r.p.swimHead = null;
      r.p.onUpdate = r.prevUpdate;
      out.push(r.p);
    }
    return out;
  }

  private step(r: Run, p: Person, dt: number) {
    switch (r.mode) {
      case 'gone':
        // (Whatever else wants them back, the night's over for them: still gone.)
        p.away = true;
        return;
      case 'taken':
      case 'ride':
        return;
      case 'stay':
        p.moving += (0 - p.moving) * Math.min(1, dt * 5);
        if (this.d.unseen(p)) this.hide(r);
        return;
      case 'wait':
        p.moving += (0 - p.moving) * Math.min(1, dt * 5);
        if (this.d.unseen(p)) this.hide(r);
        return;
      case 'look':
        r.delay -= dt;
        p.moving = 0;
        if (r.delay <= 0) r.mode = 'walk';
        return;
      case 'walk':
        this.walk(r, p, dt);
    }
  }

  private walk(r: Run, p: Person, dt: number) {
    const to = r.path[r.i];
    if (!to) return this.arrive(r, p);
    const dx = to.x - p.pos.x,
      dz = to.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.3) {
      r.i++;
      return;
    }
    p.moving += (r.speed - p.moving) * Math.min(1, dt * 4);
    const s = Math.min(d, p.moving * dt);
    p.pos.x += (dx / d) * s;
    p.pos.z += (dz / d) * s;
    let dy = Math.atan2(dx, dz) - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * 8);
    p.walkPhase += p.moving * dt * 5;
    // Far behind you now and out of sight: no need to walk the rest.
    if (this.d.unseen(p) && Math.hypot(p.pos.x - this.d.you().x, p.pos.z - this.d.you().z) > 14) this.hide(r);
  }

  private arrive(r: Run, p: Person) {
    p.moving = 0;
    const b = r.bank;
    if (b && this.d.ride && this.d.slots) {
      for (const slot of this.d.slots(b)) {
        if ((this.riding.get(slot) ?? 0) >= PER_CAR) continue;
        if (this.d.ride(p, slot, () => {
          this.riding.set(slot, Math.max(0, (this.riding.get(slot) ?? 1) - 1));
          this.hide(r);
        })) {
          this.riding.set(slot, (this.riding.get(slot) ?? 0) + 1);
          r.mode = 'ride';
          // (npclifts drives them now: put our own update back off.)
          return;
        }
      }
    }
    // In the Lobby: they went out of the doors (they'll be outside, behind the line).
    r.mode = 'wait';
  }

  /** Each frame: those gone are gone (anything that would bring them back, doesn't). */
  update() {
    // (Nothing per frame beyond each person's own onUpdate.)
  }
}

/** A guest's own spot round a target (not all on one point). */
function jitter(at: XZ, seed: number): XZ {
  const a = seed * 2.39;
  const r = 0.5 + (seed % 1) * 1.1;
  return { x: at.x + Math.cos(a) * r * 0.6, z: at.z + Math.sin(a) * r };
}
