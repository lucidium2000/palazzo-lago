import * as THREE from 'three';
import type { Crowd, Look, Person } from '../people';
import { SURF } from '../peopleshade';
import type { Session } from './session';

/** Most buddies a crew has (crew.ts has three). */
const MAX_BUDDIES = 4;
/** A jump this far (an elevator ride, a jump to a friend): they're just there, no walking across. */
const SNAP_M = 4;

/** The part of your crew this shares (crew.ts). */
export interface SharedCrew {
  readonly buddies: readonly { person: Person }[];
  readonly looks: readonly Look[];
}

interface Shown {
  looks: Look[] | null;
  people: Person[];
}

/**
 * Everyone's crew, on everyone's machine: each player's three buddies stand
 * where they hang out on that player's machine (`cw` in their state, a few
 * numbers), drawn here with the same looks (`crewl`, sent to each friend once
 * they can hear you), walking over when they move and simply there after an
 * elevator ride. Friends' crews are driven (no AI here: nobody shoves them,
 * they don't ride lifts on their own, guests don't pick fights with them).
 * Buddies of a friend who left are parked out of sight and reused.
 */
export class CrewSync {
  private shown = new Map<string, Shown>();
  private sentTo = new Set<string>();
  private parked: Person[] = [];
  private prevExtra: Session['extraState'];

  constructor(
    private session: Session,
    private crew: SharedCrew,
    private crowd: Pick<Crowd, 'add' | 'setLook'>,
  ) {
    this.prevExtra = session.extraState;
    session.extraState = () => ({ ...(this.prevExtra?.() ?? {}), cw: this.mine() });
    session.on('crewl', (f, d) => {
      if (Array.isArray(d.to) && !d.to.includes(session.selfId)) return;
      const looks = readLooks(d.l);
      if (!looks) return;
      const s = this.shown.get(f.id) ?? { looks: null, people: [] };
      s.looks = looks;
      // New looks for buddies already shown (they changed character? a rejoin).
      s.people.forEach((p, i) => looks[i] && this.crowd.setLook(p, looks[i]));
      this.shown.set(f.id, s);
    });
  }

  /** Where your crew stands, for your state. */
  private mine(): number[] | null {
    const b = this.crew.buddies;
    if (!b.length) return null;
    const out: number[] = [];
    for (const x of b.slice(0, MAX_BUDDIES)) out.push(Math.round(x.person.pos.x * 100), Math.round(x.person.pos.z * 100), Math.round(x.person.yaw * 100));
    return out;
  }

  update(dt: number) {
    const s = this.session;
    const friends = s.friendList();
    const ids = new Set(friends.map((f) => f.id));
    // Your crew's looks, to each friend once they can hear you.
    const fresh = friends.filter((f) => !this.sentTo.has(f.id) && s.hears(f.id)).map((f) => f.id);
    if (fresh.length && this.crew.looks.length) {
      for (const id of fresh) this.sentTo.add(id);
      s.emit('crewl', { to: fresh, l: this.crew.looks.slice(0, MAX_BUDDIES) });
    }
    for (const id of this.sentTo) if (!ids.has(id)) this.sentTo.delete(id);
    for (const f of friends) {
      const sh = this.shown.get(f.id);
      const cw = f.state.cw;
      if (!sh?.looks || !Array.isArray(cw) || cw.length % 3 !== 0 || !cw.every(Number.isFinite)) continue;
      const n = Math.min(cw.length / 3, sh.looks.length, MAX_BUDDIES);
      for (let i = 0; i < n; i++) {
        const at = new THREE.Vector3(cw[i * 3] / 100, 0, cw[i * 3 + 1] / 100);
        const yaw = cw[i * 3 + 2] / 100;
        let p = sh.people[i];
        if (!p) {
          p = this.take(sh.looks[i], at, yaw)!;
          if (!p) break;
          sh.people[i] = p;
        }
        this.move(p, at, yaw, dt);
      }
    }
    // Whoever left: their boys go too.
    for (const [id, sh] of this.shown)
      if (!ids.has(id)) {
        for (const p of sh.people) this.park(p);
        this.shown.delete(id);
      }
  }

  /** A friend's buddy as shown here (tests and debugging). */
  buddiesOf(id: string): readonly Person[] {
    return this.shown.get(id)?.people ?? [];
  }

  private take(look: Look, at: THREE.Vector3, yaw: number): Person | null {
    const p = this.parked.pop();
    if (p) {
      this.crowd.setLook(p, look);
      p.pos.copy(at);
      p.yaw = yaw;
      return p;
    }
    const q = this.crowd.add('buddy', look, at, yaw);
    if (q) {
      q.driven = true;
      q.speed = 1;
    }
    return q;
  }

  /** Walks them to where they are on their player's machine (or puts them there after a ride). */
  private move(p: Person, at: THREE.Vector3, yaw: number, dt: number) {
    const dx = at.x - p.pos.x,
      dz = at.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > SNAP_M) {
      p.pos.set(at.x, p.pos.y, at.z);
      p.moving = 0;
    } else if (d > 0.02) {
      const step = Math.min(d, 1.3 * dt);
      p.pos.x += (dx / d) * step;
      p.pos.z += (dz / d) * step;
      p.moving = Math.min(1, d * 2);
      p.walkPhase += p.moving * dt * 5;
      p.yaw = Math.atan2(dx, dz);
      return;
    } else p.moving += (0 - p.moving) * Math.min(1, dt * 5);
    let dy = yaw - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * 3);
  }

  private park(p: Person) {
    p.pos.set(0, -50, 0);
    p.moving = 0;
    this.parked.push(p);
  }

  dispose() {
    for (const sh of this.shown.values()) for (const p of sh.people) this.park(p);
    this.shown.clear();
    this.session.extraState = this.prevExtra;
  }
}

/** Looks from the wire (only the fields a look has, sane values), or null. */
export function readLooks(d: unknown): Look[] | null {
  if (!Array.isArray(d) || !d.length || d.length > MAX_BUDDIES) return null;
  const out: Look[] = [];
  const hex = (v: unknown, dflt: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffff ? (v as number) : dflt);
  for (const x of d) {
    if (!x || typeof x !== 'object') return null;
    const o = x as Record<string, unknown>;
    const style = ['short', 'long', 'bald', 'bun'].includes(o.hairStyle as string) ? (o.hairStyle as Look['hairStyle']) : 'short';
    const look: Look = {
      dress: !!o.dress,
      main: hex(o.main, 0x222222),
      second: hex(o.second, 0xeeeeee),
      skin: hex(o.skin, 0xc08860),
      hair: hex(o.hair, 0x201810),
      hairStyle: style,
      height: Number.isFinite(o.height) ? Math.max(1.4, Math.min(2.1, o.height as number)) : 1.78,
    };
    if (typeof o.kind === 'string' && /^[a-z_0-9]{1,32}$/.test(o.kind)) look.kind = o.kind;
    for (const k of ['bottom', 'shoes', 'accent', 'jewel', 'lipstick'] as const) if (o[k] !== undefined) look[k] = hex(o[k], 0x222222);
    if (typeof o.glint === 'boolean') look.glint = o.glint;
    for (const k of ['topSurf', 'bottomSurf', 'shirtSurf', 'shoeSurf', 'accentSurf'] as const) if (typeof o[k] === 'string' && Object.hasOwn(SURF, o[k] as string)) look[k] = o[k] as keyof typeof SURF;
    out.push(look);
  }
  return out;
}
