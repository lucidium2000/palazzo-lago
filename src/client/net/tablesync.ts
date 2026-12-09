import * as THREE from 'three';
import { BED } from '../craps/felt';
import type { CrapsTable } from '../craps/table';
import type { RouletteSpin, RouletteTable } from '../roulette/table';
import { losingPockets, type Pocket } from '../../rules/roulette';
import { badRolls } from '../../rules/craps';
import { luckFromWire, luckToWire } from '../../rules/luck';
import { luckOf } from '../luckhub';
import type { RollResult } from '../../rules/craps';
import type { TableAuthority } from './authority';
import { CallNet } from '../craps/calldesk';
import type { CallBet, CrapsCall } from '../../rules/crapscalls';
import type { Friend, Session } from './session';

/**
 * The roulette wheel and the craps dice, shared by the room. The machine
 * running the games (net/authority.ts: the host, or whoever took over when
 * they left) decides every spin and roll; everyone else's table plays the very
 * same one: the same rotor angle, ball path and pocket; the same dice from the
 * same hand along the same path (the thrower's release and a seed run the
 * same physics on every machine), the same point and puck. Everyone bets their
 * own chips on their own layout (and sees each other's: net/mirror.ts).
 *
 * Craps has a shooter: the dice go round the table, players and the regulars
 * at the rail alike, passing on at each seven-out (or when the shooter walks
 * off). Only the shooter can pick the dice up; a regular throws on their own.
 *
 * Wire:
 *  - events `rspin?` (I'm ready), `rcall` {n} (no more bets), `rspin` {n, pocket, seed, rotor, a0};
 *  - events `croll?` {from, v} (my throw), `croll` {n, dice, seed, from, v, point, sh};
 *  - in the runner's state, `rsp` (the spin in progress) and `crl` / `csh` / `cpt`
 *    (the roll in progress, the shooter, the point): late joiners pick up a
 *    spin or roll mid-flight, and a missed event is made good;
 *  - in every player's state, `cdh`: holding the dice (VR), shown in their hand.
 */

declare module './transport' {
  interface PlayerState {
    /** Roulette: the spin in progress [n, pocket, seed, rotor speed, rotor angle, age s]. */
    rsp?: number[];
    /** Craps: the roll in progress. */
    crl?: CrapsRollWire & { t: number };
    /** Craps: who's shooting (a player id, `npc:k` for a regular, '' for nobody). */
    csh?: string;
    /** Craps: [rolls so far, the point (0 = coming out)]. */
    cpt?: number[];
    /** Holding the craps dice (VR). */
    cdh?: number;
  }
}

export interface CrapsRollWire {
  n: number;
  dice: [number, number];
  seed: number;
  from: number[];
  v: number[] | null;
  /** The point before the roll (null: coming out). */
  point: number | null;
  /** Who threw (player id or `npc:k`). */
  sh: string;
}

/** A list of whole numbers 0..n−1 off the wire (anything else dropped). */
function intList(a: unknown, n: number): Set<number> {
  const out = new Set<number>();
  if (Array.isArray(a)) for (const x of a.slice(0, n)) if (Number.isInteger(x) && x >= 0 && x < n) out.add(x);
  return out;
}
const pocketList = (a: unknown) => intList(a, 38);

const finite = (a: unknown, n: number): a is number[] => Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(x));

// ---------------------------------------------------------------------------
// Roulette
// ---------------------------------------------------------------------------

interface QueuedSpin extends RouletteSpin {
  n: number;
  /** Already this far in when it reached us (s): a late joiner jumps ahead. */
  late: number;
}

export interface RouletteSyncDeps {
  session: Session;
  auth: TableAuthority;
  table: RouletteTable;
  toast?(text: string): void;
}

export class RouletteSync {
  /** The last spin played (or started) here. */
  private n = 0;
  private time = 0;
  private want: { name: string; t: number } | null = null;
  private queue: QueuedSpin[] = [];
  /** The spin being played: [pocket, seed, rotor, a0] (for the runner's state). */
  private lastSpin: number[] = [];
  private auth: TableAuthority;
  private table: RouletteTable;
  /** Host: the friend who last asked for a spin: their luck and losing pockets (rules/luck.ts). */
  private spinner: { luck: number; losing: Set<Pocket> } | null = null;

  constructor(private d: RouletteSyncDeps) {
    const { session, auth, table } = d;
    this.auth = auth;
    this.table = table;
    const self = this;
    table.net = {
      get role() {
        return auth.mine ? 'host' : 'guest';
      },
      // With my luck and the pockets my bets lose on: the spin I asked for is spun with my luck.
      request: () => session.emit('rspin?', { lk: luckToWire(luckOf()), lp: [...losingPockets(table.game.bets)] }),
      spinner: () => {
        const s = self.spinner;
        self.spinner = null;
        return s;
      },
      announce: (s) => {
        self.n++;
        self.lastSpin = [s.pocket, s.seed, s.rotor, s.a0];
        session.emit('rspin', { n: self.n, ...s });
      },
      call: () => session.emit('rcall', { n: self.n + 1 }),
    };
    session.on('rspin?', (f, d) => {
      if (!auth.mine) return;
      this.want = { name: f.name, t: this.time };
      this.spinner = { luck: luckFromWire(d?.lk), losing: pocketList(d?.lp) };
    });
    session.on('rcall', (f) => {
      if (auth.is(f.id) && !this.queue.length) table.remoteCall();
    });
    session.on('rspin', (f, d) => {
      if (auth.is(f.id)) this.arrive(d.n, d.pocket, d.seed, d.rotor, d.a0, 0);
    });
    auth.share(() => {
      const age = table.spinAge;
      return age === null ? {} : { rsp: [this.n, ...this.lastSpin, Math.round(age * 10) / 10] };
    });
    auth.onChange((mine) => {
      this.want = null;
      this.spinner = null;
      if (mine) table.takeover();
    });
  }

  private arrive(n: unknown, pocket: unknown, seed: unknown, rotor: unknown, a0: unknown, late: number) {
    const k = Number(n);
    const p = Number(pocket);
    if (!Number.isInteger(k) || !Number.isInteger(p) || p < 0 || p > 37) return;
    const last = this.queue.length ? this.queue[this.queue.length - 1].n : this.n;
    if (k <= last) return;
    this.queue.push({ n: k, pocket: p as Pocket, seed: Number(seed) || 0, rotor: Number(rotor) || 2, a0: Number(a0) || 0, late });
    // Never more than a few behind: the oldest go.
    while (this.queue.length > 3) this.queue.shift();
  }

  update(dt: number) {
    this.time += dt;
    const { table, auth } = this;
    if (auth.mine) {
      this.queue = [];
      if (this.want && this.time - this.want.t > 12) this.want = null;
      if (this.want && table.game.phase === 'betting') {
        this.d.toast?.(`${this.want.name} is ready`);
        this.want = null;
        table.hurry();
      }
      return;
    }
    // The runner's state: a spin we never heard about (joined mid-spin, or the event went missing).
    const rr = auth.runnerState()?.rsp;
    if (Array.isArray(rr) && rr.length === 6 && rr.every(Number.isFinite)) this.arrive(rr[0], rr[1], rr[2], rr[3], rr[4], rr[5]);
    if (!this.queue.length) return;
    // Catching up: our wheel runs double time while the runner is a spin ahead.
    if (table.game.phase !== 'betting') {
      table.update(dt);
      return;
    }
    const s = this.queue[0];
    if (!table.applyRemoteSpin(s.pocket, s.seed, s.rotor, s.a0)) return;
    this.queue.shift();
    this.n = s.n;
    this.lastSpin = [s.pocket, s.seed, s.rotor, s.a0];
    if (s.late > 1) table.catchUp(s.late);
  }

  /** Spins played here (tests). */
  get spins() {
    return this.n;
  }

  dispose() {
    this.table.net = null;
  }
}

// ---------------------------------------------------------------------------
// Craps
// ---------------------------------------------------------------------------

export interface CrapsSyncDeps {
  session: Session;
  auth: TableAuthority;
  table: CrapsTable;
  /** Where you stand (world feet). */
  feet(): THREE.Vector3;
  /** Is anyone holding chips over the layout (still betting)? */
  placing?(): boolean;
  /** A regular at the rail throws (all machines): animate them. `k` indexes craps.spots().players. */
  npcThrow?(k: number): void;
  /** The dice passed to a new shooter (all machines). `mine`: it's you. */
  onShooter?(name: string, mine: boolean): void;
  toast?(text: string): void;
  /** Someone else in the room called a bet into the middle (their name, the call, the bets or why not). */
  onRoomCall?(name: string, call: CrapsCall, r: CallBet[] | string): void;
}

/** The regulars at the rail who take their turn with the dice (the first few spots: every quality tier has them). */
export const CRAPS_REGULARS = 3;
/** A regular waits this long after the table opens before throwing (bets go down first). */
const NPC_WAIT = 8;
/** A shooter who walks off keeps the dice this long before they pass on. */
const WALK_OFF = 4;

export class CrapsSync {
  private n = 0;
  private time = 0;
  private want: { id: string; name: string; t: number; from: THREE.Vector3 | null; v: THREE.Vector3 | null; luck: number; bad: Set<number> } | null = null;
  private queue: (CrapsRollWire & { late: number })[] = [];
  /** Runner: who has the dice; everyone: as last heard. */
  shooter = '';
  private shooterAway = 0;
  private openedAt = 0;
  private rotT = 0;
  private lastRoll: CrapsRollWire | null = null;
  private prevExtra: Session['extraState'];
  private announcedShooter = '';
  /** Calls tossed into the middle: the runner books them (craps/calldesk.ts CallNet). */
  readonly calls: CallNet;

  constructor(private d: CrapsSyncDeps) {
    const { session, auth, table } = d;
    const self = this;
    this.calls = new CallNet(
      {
        get selfId() {
          return session.selfId;
        },
        host: () => auth.mine,
        emit: (k, data) => session.emit(k, data),
        on: (k, fn) => session.on(k, (f, data) => fn({ id: f.id, name: f.name }, data)),
      },
      () => ({ point: table.game.point, open: table.phase === 'betting', limits: table.game.limits }),
    );
    this.calls.onRoomCall = (who, call, r) => {
      if (who.id !== session.selfId) d.onRoomCall?.(who.name, call, r);
    };
    table.callNet = this.calls;
    table.net = {
      get role() {
        return auth.mine ? 'host' : 'guest';
      },
      // With my luck and the rolls that lose my bets: the dice I throw roll with my luck.
      request: (t) => session.emit('croll?', { ...t, lk: luckToWire(luckOf()), br: [...badRolls(table.game.bets, table.game.point)] }),
      announce: (r) => {
        self.n++;
        const w: CrapsRollWire = { n: self.n, dice: r.dice, seed: r.seed, from: r.from.map((x) => Math.round(x * 1000) / 1000), v: r.v ? r.v.map((x) => Math.round(x * 1000) / 1000) : null, point: r.point, sh: self.shooter };
        if (!self.shooter) self.setShooter(session.selfId);
        w.sh = self.shooter;
        self.lastRoll = w;
        session.emit('croll', { ...w });
        self.thrown(w.sh);
      },
    };
    table.shooterGate = () => {
      const s = this.shooter;
      if (!s || s === session.selfId) return null;
      return `${this.nameOf(s)} has the dice`;
    };
    session.on('croll?', (f, data) => {
      if (!auth.mine) return;
      const from = finite(data.from, 3) ? new THREE.Vector3().fromArray(data.from) : null;
      const v = finite(data.v, 3) ? new THREE.Vector3().fromArray(data.v) : null;
      // Only the shooter throws (a friend who just walked up and nobody has the dice: it's theirs).
      if (this.shooter && this.shooter !== f.id && !this.shooter.startsWith('npc:')) return;
      if (this.shooter !== f.id) this.setShooter(f.id);
      this.want = { id: f.id, name: f.name, t: this.time, from, v, luck: luckFromWire(data.lk), bad: intList(data.br, 36) };
    });
    session.on('croll', (f, data) => {
      if (auth.is(f.id)) this.arrive(data, 0);
    });
    auth.share(() => {
      const age = table.rollAge;
      return {
        csh: this.shooter,
        cpt: [this.n, table.game.point ?? 0],
        ...(age !== null && this.lastRoll ? { crl: { ...this.lastRoll, t: Math.round(age * 10) / 10 } } : {}),
      };
    });
    // Holding the dice (VR): my friends see them in my hand.
    this.prevExtra = session.extraState;
    session.extraState = () => ({ ...(this.prevExtra?.() ?? {}), cdh: table.diceHeld ? 1 : undefined });
    auth.onChange((mine) => {
      this.want = null;
      if (mine) {
        // Carry on where the old runner was: the same shooter, if they're still here.
        this.shooterAway = 0;
        this.openedAt = this.time;
      }
    });
    const prevResult = table.onResult;
    table.onResult = (r) => {
      prevResult?.(r);
      this.result(r);
    };
  }

  private nameOf(id: string): string {
    if (id === this.d.session.selfId) return 'You';
    if (id.startsWith('npc:')) return 'A regular';
    return this.d.session.friendList().find((f) => f.id === id)?.name ?? 'Another player';
  }

  private arrive(data: Record<string, unknown> | CrapsRollWire, late: number) {
    const n = Number(data.n);
    const dice = data.dice as number[];
    if (!Number.isInteger(n) || !Array.isArray(dice) || dice.length !== 2 || dice.some((x) => !(Number.isInteger(x) && x >= 1 && x <= 6))) return;
    if (!finite(data.from, 3)) return;
    const last = this.queue.length ? this.queue[this.queue.length - 1].n : this.n;
    if (n <= last) return;
    const point = Number(data.point);
    this.queue.push({
      n,
      dice: [dice[0], dice[1]],
      seed: Number(data.seed) || 0,
      from: data.from as number[],
      v: finite(data.v, 3) ? (data.v as number[]) : null,
      point: Number.isInteger(point) && point > 0 ? point : null,
      sh: String(data.sh ?? ''),
      late,
    });
    while (this.queue.length > 3) this.queue.shift();
  }

  /** A roll goes (every machine): a regular's throw shows on them. */
  private thrown(sh: string) {
    if (sh.startsWith('npc:')) this.d.npcThrow?.(Number(sh.slice(4)));
  }

  /** Runner: the roll settled; a seven-out passes the dice. */
  private result(r: RollResult) {
    this.openedAt = this.time + 3;
    if (this.d.auth.mine && r.sevenOut) this.passDice();
  }

  private setShooter(id: string) {
    this.shooter = id;
    this.shooterAway = 0;
    this.openedAt = this.time;
  }

  /** Who's at the table, in order round it (players and the regulars). */
  private ring(): { id: string; human: boolean }[] {
    const { table, session } = this.d;
    const out: { id: string; human: boolean; a: number }[] = [];
    const ang = (p: THREE.Vector3) => {
      const l = table.group.worldToLocal(p.clone());
      return Math.atan2(l.x, l.z);
    };
    const me = this.d.feet();
    if (table.atRail(me)) out.push({ id: session.selfId, human: true, a: ang(me) });
    for (const f of session.friendList()) {
      const p = friendFeet(f);
      if (table.atRail(p)) out.push({ id: f.id, human: true, a: ang(p) });
    }
    const spots = table.spots().players.slice(0, CRAPS_REGULARS);
    spots.forEach((s, k) => out.push({ id: `npc:${k}`, human: false, a: ang(s.pos) }));
    out.sort((a, b) => a.a - b.a || (a.id < b.id ? -1 : 1));
    return out;
  }

  /** Runner: the dice go to the next one round the table (a player, or a regular if players are here). */
  private passDice() {
    const ring = this.ring();
    if (!ring.some((r) => r.human)) return this.setShooter('');
    const i = ring.findIndex((r) => r.id === this.shooter);
    const next = ring[(i + 1) % ring.length] ?? ring[0];
    this.setShooter(next.id);
  }

  /** Runner, a few times a second: keep the dice with someone who's here. */
  private rotate(dt: number) {
    const ring = this.ring();
    const humans = ring.filter((r) => r.human);
    if (!humans.length) {
      // Nobody playing: the regulars don't throw to an empty table.
      if (this.shooter) this.setShooter('');
      return;
    }
    if (!this.shooter) return this.setShooter(humans[0].id);
    if (ring.some((r) => r.id === this.shooter)) {
      this.shooterAway = 0;
      return;
    }
    this.shooterAway += dt;
    const gone = this.shooter !== this.d.session.selfId && !this.d.session.friendList().some((f) => f.id === this.shooter);
    if (this.shooterAway > WALK_OFF || gone) this.passDice();
  }

  update(dt: number) {
    this.time += dt;
    const { table, auth, session } = this.d;
    this.calls.update(dt);
    if (auth.mine) {
      this.queue = [];
      this.rotT -= dt;
      if (this.rotT <= 0 && table.phase === 'betting') {
        this.rotT = 0.25;
        this.rotate(0.25);
      }
      if (this.want && this.time - this.want.t > 12) this.want = null;
      if (this.want && table.phase === 'betting') {
        const w = this.want;
        this.want = null;
        this.d.toast?.(`${w.name} is shooting`);
        table.hostRoll(w.from, w.v, { luck: w.luck, bad: w.bad });
      }
      // A regular with the dice throws once the bets are down.
      const sh = this.shooter;
      if (sh.startsWith('npc:') && table.phase === 'betting' && this.time - this.openedAt > NPC_WAIT && !this.d.placing?.()) {
        const k = Number(sh.slice(4));
        const spot = table.spots().players[k];
        if (spot) table.hostRoll(npcThrowFrom(table, spot.pos), null, { luck: 1, bad: new Set() });
        this.openedAt = this.time;
      }
    } else {
      const st = auth.runnerState();
      if (st) {
        if (typeof st.csh === 'string') this.shooter = st.csh;
        const cr = st.crl;
        if (cr && typeof cr === 'object') this.arrive(cr, Number(cr.t) || 0);
        // The puck as the runner has it, once we've played the same rolls.
        const cp = st.cpt;
        if (finite(cp, 2) && cp[0] === this.n && !this.queue.length && table.phase === 'betting') table.syncPoint(cp[1] > 0 ? cp[1] : null);
      }
      if (this.queue.length) {
        if (table.phase !== 'betting') table.update(dt);
        else {
          const r = this.queue[0];
          if (table.applyRemoteRoll(r.dice, r.seed, r.from, r.v, r.point)) {
            this.queue.shift();
            this.n = r.n;
            this.lastRoll = r;
            this.thrown(r.sh);
            if (r.late > 0.5) table.catchUp(r.late);
          }
        }
      }
    }
    // A friend shooting holds the dice in their hand (VR).
    const holder = this.shooter && this.shooter !== session.selfId ? session.friendList().find((f) => f.id === this.shooter) : null;
    const hand = holder && holder.state.cdh ? (holder.wrist('r') ?? holder.wrist('l')) : null;
    table.showDiceHeld(hand ? hand.p : null);
    // Whose dice: the panel says so, and the stickman announces a new shooter.
    table.setShooterLabel(this.shooter && this.shooter !== session.selfId ? `${this.nameOf(this.shooter)} ${this.shooter.startsWith('npc:') ? 'at the rail is' : 'is'} shooting` : null);
    if (this.shooter !== this.announcedShooter) {
      this.announcedShooter = this.shooter;
      if (this.shooter) this.d.onShooter?.(this.nameOf(this.shooter), this.shooter === session.selfId);
    }
  }

  /** Rolls played here (tests). */
  get rolls() {
    return this.n;
  }

  dispose() {
    const { table, session } = this.d;
    table.net = null;
    table.callNet = null;
    table.shooterGate = null;
    table.setShooterLabel(null);
    session.extraState = this.prevExtra;
  }
}

/** Where a friend stands (world feet): their avatar if shown, else their last state. */
export function friendFeet(f: Friend): THREE.Vector3 {
  return f.person ? f.person.pos.clone().setY(0) : new THREE.Vector3(Number(f.state.x) || 0, 0, Number(f.state.z) || 0);
}

/** A regular's throw: from their spot at the rail, over the felt (table-local, felt height 0). */
export function npcThrowFrom(table: CrapsTable, at: THREE.Vector3): THREE.Vector3 {
  const hx = BED.w / 2,
    hz = BED.d / 2;
  const l = table.group.worldToLocal(at.clone());
  if (Math.abs(l.x) > hx) return new THREE.Vector3(Math.sign(l.x) * (hx - 0.1), 0.28, THREE.MathUtils.clamp(l.z, -hz + 0.15, hz - 0.15));
  return new THREE.Vector3(THREE.MathUtils.clamp(l.x, -hx + 0.25, hx - 0.25), 0.28, Math.sign(l.z || 1) * (hz - 0.12));
}

