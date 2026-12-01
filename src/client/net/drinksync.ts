import * as THREE from 'three';
import type { Session, Friend } from './session';
import { DRINKS } from '../bar';
import { Drink, type DrinkEvent, type DrinkRow, type Lounge } from '../lounge';

/** How often a shared glass's new level goes out (s), and snapshot rows per event. */
const LEVEL_EVERY = 0.2;
const SNAP_ROWS = 15;

/**
 * Two-player drinks: you see your friend order at the bar (the bartender
 * pours it), carry it in their hand, sip it, and throw it; drinks they pick up
 * from the lounge tables leave the table on your side too, and come back
 * where they set them down.
 *
 * Shared glasses (the lounge tables', the minibar's, ones taken off displays)
 * have an owner (net/claim.ts): two hands closing on one at once go the same
 * way on every machine; where it's set down carries its level and mix, and a
 * glass someone pours into (standing about) sends its new level (`lvl`). A
 * friend who walks in late gets the host's snapshot of them (`drsnap`).
 */
export class DrinkSync {
  private shown = new Map<string, { drink: Drink; kind: number }>();
  private prevExtra: Session['extraState'];
  private levelT = 0;
  private last = performance.now();
  private welcomed = new Set<string>();
  private snapOut: { to: string[]; rows: DrinkRow[] } | null = null;
  /** Where each friend's glass was last shown (a glass they held when they left drops there). */
  private lastAt = new Map<string, THREE.Vector3>();
  /** Each friend's last "being sick" state (to hear it start). */
  private sickWas = new Map<string, number>();
  /**
   * How drunk you are, for your friends (drunk.ts wire): `bz` sway 0-9, `sk`
   * 0 fine / 1 being sick / 2 on a breather, `lk` luck +0-50% (rules/luck.ts:
   * whoever runs the tables deals your cards with it). Null: not sent.
   */
  drunk: (() => { bz: number; sk: number; lk?: number }) | null = null;
  /** A friend started being sick (their position): the sound (main.ts plays it there). */
  onFriendSick: ((at: THREE.Vector3) => void) | null = null;

  constructor(
    private session: Session,
    private lounge: Lounge,
    private scene: THREE.Scene,
    /** You got soaked by your friend (their pour or a thrown drink). */
    private onSoaked: (color: number) => void = () => {},
  ) {
    session.on('doused', (_f, d) => this.onSoaked(Math.floor(Number(d.c)) || 0xffaa44));
    lounge.onDrinkEvent = (e) => session.emit('drink', e);
    lounge.setMe(session.selfId);
    lounge.nameOf = (id) => session.friendList().find((f) => f.id === id)?.name ?? 'Your friend';
    session.on('drink', (f, d) => this.receive(f, d as unknown as DrinkEvent));
    session.on('drsnap', (_f, d) => {
      if (Array.isArray(d.to) && d.to.includes(session.selfId)) lounge.applyDrinkSnapshot(d.r);
    });
    this.prevExtra = session.extraState;
    session.extraState = () => {
      const h = lounge.heldDrink();
      // The 4th number: 1 pouring, 2 drinking from it (at your lips); the 5th: the mix after pouring something else in (-1: as served).
      const dz = this.drunk?.();
      return {
        ...(this.prevExtra?.() ?? {}),
        dh: h ? [h.kind, Math.round(h.level * 10), h.side === 'l' ? 0 : 1, h.pouring ? 1 : h.drinking ? 2 : 0, h.mixed ?? -1] : null,
        ...(dz && (dz.bz > 0 || dz.sk > 0) ? { bz: dz.bz, sk: dz.sk } : {}),
        ...(dz?.lk ? { lk: dz.lk } : {}),
      };
    };
  }

  private receive(f: Friend, e: DrinkEvent) {
    if (!e || typeof e !== 'object') return;
    if (e.k === 'sip') {
      // Desktop players' avatars lift the glass; VR players' real hands already do.
      if (f.person && !f.wrist('r')) {
        f.person.sipT = 1.6;
      }
      return;
    }
    if (e.k === 'throw') {
      // The glass leaves their hand (state catches up a moment later).
      const s = this.shown.get(f.id);
      if (s) s.drink.group.visible = false;
    }
    this.lounge.friendDrink(e, f.id);
  }

  /** Host: the shared glasses for whoever just arrived (once they can hear us). */
  private welcome() {
    const s = this.session;
    if (!s.host) return;
    const fresh = s.friendList().filter((f) => !this.welcomed.has(f.id) && s.hears(f.id));
    if (fresh.length) {
      for (const f of fresh) this.welcomed.add(f.id);
      const rows = this.lounge.drinkSnapshot();
      if (rows.length) this.snapOut = { to: [...new Set([...(this.snapOut?.to ?? []), ...fresh.map((f) => f.id)])], rows };
    }
    while (this.snapOut && s.unconfirmed('drsnap') < 3) {
      s.emit('drsnap', { to: this.snapOut.to, r: this.snapOut.rows.splice(0, SNAP_ROWS) });
      if (!this.snapOut.rows.length) this.snapOut = null;
    }
  }

  /** Puts each friend's drink in their hand (`dt`: the frame, else the clock's). */
  update(dt?: number) {
    const now = performance.now();
    this.levelT -= Math.min(0.25, dt ?? (now - this.last) / 1000);
    this.last = now;
    if (this.levelT <= 0) {
      this.levelT = LEVEL_EVERY;
      // Glasses you poured into: their new level and colour.
      for (const e of this.lounge.levelChanges()) if (this.session.friendList().length) this.session.emit('drink', e);
    }
    this.welcome();
    const seen = new Set<string>();
    for (const f of this.session.friendList()) {
      seen.add(f.id);
      const dh = f.state.dh;
      let s = this.shown.get(f.id);
      const kind = Array.isArray(dh) ? Math.floor(dh[0]) : -1;
      if (!DRINKS[kind] || !f.person || f.person.culled) {
        if (s) s.drink.group.visible = false;
        if (f.person && f.person.prop === 'glass' && !DRINKS[kind]) f.person.prop = 'none';
        continue;
      }
      if (!s || s.kind !== kind) {
        if (s) s.drink.group.removeFromParent();
        // They just picked up the drink they ordered: it leaves the counter.
        this.lounge.friendPickedUp(kind);
        s = { drink: new Drink(DRINKS[kind]), kind };
        s.drink.remote = true;
        s.drink.group.traverse((o) => (o.raycast = () => {}));
        this.scene.add(s.drink.group);
        this.shown.set(f.id, s);
      }
      const g = s.drink.group;
      g.visible = true;
      s.drink.setLevel((Number(dh![1]) || 0) / 10);
      const mix = Number(dh![4]);
      s.drink.tint(Number.isInteger(mix) && mix >= 0 && mix <= 0xffffff ? mix : null);
      const side = dh![2] === 0 ? 'l' : 'r';
      const w = f.wrist(side);
      if (w && f.state.lw !== undefined) {
        // VR friend: in their real hand (just off the palm, toward the fingers), upright; tipped to their lips while they drink.
        const at = new THREE.Vector3(0, -0.05, -0.065).applyQuaternion(w.q).add(w.p);
        g.position.copy(at).add(new THREE.Vector3(0, -0.06, 0));
        g.rotation.set(dh![3] === 2 ? -1.15 : 0, f.person.yaw, 0, 'YXZ');
      } else {
        // Desktop/phone friend: the avatar holds it (glass pose), at their right wrist, tipped as they sip.
        f.person.prop = 'glass';
        if (dh![3] === 2) f.person.sipT = Math.max(f.person.sipT, 0.8);
        const wr = f.person.rig?.bones['WristR'];
        if (wr) {
          wr.getWorldPosition(g.position);
          g.position.y -= 0.05;
          const sip = f.person.sipT > 0 ? Math.sin(Math.min(1, (1.6 - f.person.sipT) / 1.6) * Math.PI) * 0.9 : 0;
          g.rotation.set(-sip, f.person.yaw, 0, 'YXZ');
        } else g.visible = false;
      }
      if (g.visible) (this.lastAt.get(f.id) ?? this.lastAt.set(f.id, new THREE.Vector3()).get(f.id)!).copy(g.position);
    }
    // How drunk they are: a sway; being sick: hunched over, and you hear it.
    for (const f of this.session.friendList()) {
      const p = f.person;
      if (!p) continue;
      const bz = Math.min(9, Math.max(0, Number(f.state.bz) || 0)) / 9;
      const sk = Math.floor(Number(f.state.sk) || 0);
      const k = Math.min(1, (dt ?? 1 / 60) * 3);
      const sw = p.sway || 0,
        hu = p.hunch || 0;
      if (bz > 0 || sw > 0.001) p.sway = sw + (bz - sw) * k;
      if (sk === 1 || hu > 0.001) p.hunch = hu + ((sk === 1 ? 1 : 0) - hu) * k;
      if (sk === 1 && (this.sickWas.get(f.id) ?? 0) !== 1) this.onFriendSick?.(p.pos.clone().setY(p.pos.y + 1.4));
      this.sickWas.set(f.id, sk);
    }
    for (const id of [...this.sickWas.keys()]) if (!seen.has(id)) this.sickWas.delete(id);
    // Pouring: their glass tips forward (the drink physics pours it).
    for (const f of this.session.friendList()) {
      const s = this.shown.get(f.id);
      const dh = f.state.dh;
      if (s && Array.isArray(dh) && dh[3] === 1) s.drink.group.rotation.x = 2.0;
    }
    for (const [id, s] of this.shown) {
      if (!seen.has(id)) {
        s.drink.group.removeFromParent();
        this.shown.delete(id);
      }
    }
    for (const [id, at] of this.lastAt)
      if (!seen.has(id)) {
        this.lounge.friendLeft(id, at);
        this.lastAt.delete(id);
        this.welcomed.delete(id);
      }
  }

  /** You poured on (or threw a drink at) your friend's avatar: they get soaked on their side. */
  douse(person: import('../people').Person, color: number): boolean {
    const f = this.session.friendList().find((x) => x.person === person);
    if (!f) return false;
    this.session.emit('doused', { c: color });
    return true;
  }

  dispose() {
    for (const s of this.shown.values()) s.drink.group.removeFromParent();
    this.shown.clear();
    this.lounge.onDrinkEvent = null;
    this.lounge.setMe('me');
    this.session.extraState = this.prevExtra;
  }
}
