import * as THREE from 'three';
import { chipValue, type Item } from './loose';
import type { Drink } from './lounge';
import type { Person } from './people';
import type { MoodEvent } from './mood';
import { bystanders, speakers } from './mood';
import type { Provocation } from './fight/anger';
import { STAFF_ROLES, THEFT, TheftWatch, ownerOf, theftPower, type Loot, type P3, type Probe, type TheftEvent } from './theft';

/**
 * Theft, wired (theft.ts is the logic): every drink and every chip you pick
 * up is checked for whose it is by where it was (lounge.ts / loose.ts onTake);
 * carried off, drunk or pocketed, and noticed, it's stolen, and they react the
 * way they do when you snatch a drink out of their hand (stock.ts onSnatch,
 * which comes here too): they turn on you ("Hey! That's mine!", their
 * recorded line, never a synthesized one), mood -4, anyone beside them -2 (one
 * or two say so), and anger toward a fight (fight/anger.ts 'stolen': a
 * hot-head, or someone already annoyed or fed up, comes at you); chips taken
 * from staff (or from a guest with staff watching) and security's called.
 * Given back in time (put back where it was, or handed to them: stock.ts
 * give), they calm down (+3, their temper vented).
 *
 * Multiplayer: like a snatch, it's decided on the machine of whoever took it;
 * the mood changes go through the host's book (net/moodsync.ts) and the
 * provocation to the room (net/npcsync.ts 'npr'), so everyone sees the same.
 */
export interface TheftDeps {
  people(): readonly Person[];
  /** Your chips from your wallet (loose.ts isMine): never anyone else's. */
  isMine(id: string): boolean;
  /** Taken off a display (stock.ts promoted): free to take. */
  free?(o: object): boolean;
  moodEvent(p: Person, ev: MoodEvent): void;
  provoke(p: Person, kind: Provocation, power: number): void;
  calm(p: Person): void;
  summonSecurity(p: Person): void;
  /** One of your crew: they react their own way (returns true if it was handled). */
  crew(p: Person): boolean;
  /** They turn on you and say so (dialogue.stolenFrom). */
  stolenFrom(p: Person, loot: Loot): number;
  /** Beside it: a startled look, and (speak) a word (dialogue.witnessed). */
  witnessed(p: Person, victim: { x: number; z: number }, speak: boolean): number;
  /** Lines and toasts for the debug view / tests. */
  log?(text: string): void;
}

/** Loose things that are drinks (bottles, decanters, cups: anything with something in it). */
export function looseLoot(it: Pick<Item, 'liquid' | 'kind'>): Loot | null {
  if (chipValue(it) > 0) return 'money';
  return it.liquid !== null ? 'drink' : null;
}

export class Thefts {
  readonly watch = new TheftWatch<Person>();
  private time = 0;
  private witnessLineAt = -99;
  private probes = new Map<object, () => Probe | null>();
  private v = new THREE.Vector3();
  /** Things you've had in your hand (and not given back): set down anywhere after, they're still yours. */
  private handled = new WeakSet<object>();
  /** What happened (tests, debugging). */
  readonly log: string[] = [];

  constructor(private d: TheftDeps) {}

  /** A glass picked up (lounge.ts onTake), from where it stood. */
  tookDrink(drink: Drink, yours = false) {
    if (drink.remote || this.mine(drink)) return;
    const at = drink.group.getWorldPosition(new THREE.Vector3());
    const owner = yours ? null : ownerOf(this.d.people(), at, 'drink');
    // Nobody's (or served to you): yours from now on, wherever you set it down.
    if (!owner) return void this.handled.add(drink);
    const level = drink.level;
    this.probes.set(drink, () => {
      if (!drink.group.parent) return { at, held: false, used: false, gone: true };
      const p = drink.group.getWorldPosition(this.v);
      return { at: { x: p.x, y: p.y, z: p.z }, held: drink.group.parent.type !== 'Scene', used: drink.level < level - 0.02, gone: false };
    });
    this.watch.took(drink, 'drink', owner, at);
  }

  /** A loose thing picked up (loose.ts onTake): a drink (a bottle, a cup) or chips. */
  tookItem(it: Item) {
    const loot = looseLoot(it);
    if (!loot || (loot === 'money' && this.d.isMine(it.id)) || this.mine(it)) return;
    const b = it.body.pos;
    const at = { x: b.x, y: b.y, z: b.z };
    const owner = ownerOf(this.d.people(), at, loot);
    if (!owner) return void this.handled.add(it);
    const level = it.level,
      bites = it.bites;
    this.probes.set(it, () => {
      // Gone while it was in your hand (a chip into your wallet, eaten, drunk up): used.
      if (it.gone) return { at, held: false, used: true, gone: true };
      const p = it.holder && it.proxy ? it.proxy.getWorldPosition(this.v) : it.body.pos;
      return { at: { x: p.x, y: p.y, z: p.z }, held: !!it.holder, used: it.level < level - 0.02 || it.bites < bites, gone: false };
    });
    this.watch.took(it, loot, owner, at);
  }

  /** Yours already (you've had it, or it's off a display); from now on it's been in your hand. */
  private mine(o: object): boolean {
    return this.watch.has(o) || this.handled.has(o) || !!this.d.free?.(o);
  }

  /**
   * Snatched (stock.ts onSnatch: out of their hand, off their plate): stolen there and then, the same
   * reaction; watched for a quick return. `obj`: the glass or thing now in your hand.
   */
  snatched(p: Person, obj?: Drink | Item | null) {
    this.react(p, 'drink', 'self');
    if (!obj) return;
    this.handled.add(obj);
    if ('group' in obj) {
      const drink = obj;
      this.probes.set(drink, () => {
        if (!drink.group.parent) return null;
        const q = drink.group.getWorldPosition(this.v);
        return { at: { x: q.x, y: q.y, z: q.z }, held: drink.group.parent.type !== 'Scene', used: false, gone: false };
      });
      // (Where it was is their hand: handing it back is the way.)
      this.watch.stole(drink, 'drink', p, null, this.time);
    } else {
      const it = obj;
      this.probes.set(it, () => (it.gone ? null : { at: { x: it.body.pos.x, y: it.body.pos.y, z: it.body.pos.z }, held: !!it.holder, used: false, gone: false }));
      this.watch.stole(it, 'drink', p, null, this.time);
    }
  }

  /** You handed someone something (stock.ts give): theirs, back in time? Then they calm down (true). */
  gave(p: Person): boolean {
    const e = this.watch.gave(p, this.time);
    if (!e) return false;
    this.returned(e);
    return true;
  }

  update(dt: number) {
    this.time += dt;
    if (!this.watch.size) {
      this.probes.clear();
      return;
    }
    const events = this.watch.update(this.time, (k) => this.probes.get(k)?.() ?? null, this.d.people());
    for (const e of events) {
      if (e.k === 'theft') {
        // Stolen: yours now (unless you give it back).
        this.handled.add(e.key);
        this.react(e.owner, e.loot, e.how);
      }
      else this.returned(e);
    }
    if (this.probes.size > this.watch.size + 8) for (const k of [...this.probes.keys()]) if (!this.watch.has(k)) this.probes.delete(k);
  }

  /** They found out: the same as a drink snatched out of their hand, and more likely to come to blows. */
  react(p: Person, loot: Loot, how: 'self' | 'told') {
    const d = this.d;
    this.log.push(`theft:${loot}:${p.uid}:${how}`);
    d.log?.(`${loot} stolen from ${p.uid} (${how})`);
    d.moodEvent(p, 'steal');
    d.provoke(p, 'stolen', theftPower(loot, p.mood));
    if (!d.crew(p)) d.stolenFrom(p, loot);
    const near = bystanders(d.people(), p);
    const now = this.time;
    const say = now - this.witnessLineAt > 4 ? speakers(near, p, 1) : [];
    let staffSaw = !!p.role && STAFF_ROLES.includes(p.role) && p.role !== 'pianist';
    for (const q of near) {
      d.moodEvent(q, 'witness');
      if (d.witnessed(q, p.pos, say.includes(q)) > 0) this.witnessLineAt = now;
      if (q.role && STAFF_ROLES.includes(q.role) && q.role !== 'pianist') staffSaw = true;
    }
    // Chips: the house (or a guest with staff right there) calls security.
    if (loot === 'money' && staffSaw) {
      const caller = p.role && STAFF_ROLES.includes(p.role) ? p : near.find((q) => q.role && STAFF_ROLES.includes(q.role)) ?? p;
      d.summonSecurity(caller);
    }
  }

  private returned(e: Extract<TheftEvent<Person>, { k: 'returned' }>) {
    // Theirs again.
    this.handled.delete(e.key);
    this.log.push(`returned:${e.loot}:${e.owner.uid}`);
    this.d.log?.(`${e.loot} given back to ${e.owner.uid}`);
    this.d.moodEvent(e.owner, 'returned');
    this.d.calm(e.owner);
  }
}

export { THEFT, type P3 };
