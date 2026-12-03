import * as THREE from 'three';
import { BAG_R, deskHand, packBag, pullBag, standBag, unpackBag, type BagState, type BagWorld, type P3 } from '../bagsim';
import { makeBagMesh, placeBagMesh } from '../luggage';
import type { Person } from '../people';
import type { Session } from './session';

/** A jump this far (a lift ride, a jump somewhere): it's just there. */
const SNAP_M = 3;
/** Standing somewhere: how fast it settles where they say it is (1/s). */
const SETTLE = 10;

/** The part of the session this needs (net/session.ts). */
export type BagSession = Pick<Session, 'extraState' | 'friendList'>;

interface Shown {
  mesh: THREE.Group;
  bag: BagState;
  color: number;
  /** Their avatar (its hand on the grip while they pull it). */
  person: Person | null;
  /** The hand on its handle last frame (pulled along). */
  hand: P3 | null;
}

/**
 * Everyone's roller bag, on everyone's machine (luggage.ts is yours): yours
 * goes in your state as `bg` (a few numbers: where it is, how it's tipped,
 * pulled or standing), so friends, late joiners included, see it where it
 * is. A friend pulling theirs: it rolls along behind their avatar here, from
 * their avatar's own hand (their real one in VR), with the same trailing as
 * yours (bagsim.ts), so it never lags their body by a network beat; their
 * avatar's right hand takes its grip (people.ts bagNet). Standing, it's
 * where they left it. A friend who leaves takes theirs with them.
 */
export class BagSync {
  private shown = new Map<string, Shown>();
  private prevExtra: BagSession['extraState'];

  constructor(
    private session: BagSession,
    private scene: THREE.Scene,
    private mine: () => BagState | null,
    private world: BagWorld,
  ) {
    this.prevExtra = session.extraState;
    session.extraState = () => {
      const b = this.mine();
      return { ...(this.prevExtra?.() ?? {}), bg: b ? packBag(b) : null };
    };
  }

  update(dt: number) {
    const friends = this.session.friendList();
    const ids = new Set<string>();
    for (const f of friends) {
      const said = unpackBag(f.state.bg);
      if (!said) continue;
      ids.add(f.id);
      let s = this.shown.get(f.id);
      if (!s || s.color !== f.color) {
        if (s) this.scene.remove(s.mesh);
        const mesh = makeBagMesh(0x1e3a34, f.color);
        mesh.traverse((o) => (o.raycast = () => {}));
        this.scene.add(mesh);
        s = { mesh, bag: { ...said }, color: f.color, person: null, hand: null };
        this.shown.set(f.id, s);
      }
      const p = f.person;
      if (s.person && s.person !== p) s.person.bagNet = null;
      s.person = p;
      const far = Math.hypot(s.bag.x - said.x, s.bag.z - said.z) > SNAP_M;
      if (far) s.bag = { ...said };
      if (said.mode === 'held' && p) {
        // Pulled along behind their avatar, from its hand.
        const w = f.wrist('r');
        const hand: P3 = w && f.state.rh ? { x: w.p.x, y: w.p.y - (f.state.y ?? 0) + this.world.floor(w.p.x, w.p.z), z: w.p.z } : deskHand(p.pos.x, p.pos.z, p.yaw, this.world.floor(p.pos.x, p.pos.z), p.look.height);
        const moved = s.hand ? Math.hypot(hand.x - s.hand.x, hand.z - s.hand.z) : 0;
        s.bag = pullBag(s.bag, hand, this.world, { yaw: p.yaw, moved: moved < 0.5 ? moved : 0 });
        s.hand = hand;
        p.bagNet = s.bag;
      } else {
        if (p) p.bagNet = null;
        const k = 1 - Math.exp(-SETTLE * dt);
        const b = standBag(s.bag, this.world, dt, said.mode);
        const dy = Math.atan2(Math.sin(said.yaw - b.yaw), Math.cos(said.yaw - b.yaw));
        s.bag = { ...b, x: b.x + (said.x - b.x) * k, z: b.z + (said.z - b.z) * k, yaw: b.yaw + dy * k, tilt: b.tilt + (said.tilt - b.tilt) * k };
      }
      placeBagMesh(s.mesh, s.bag);
    }
    for (const [id, s] of this.shown)
      if (!ids.has(id)) {
        this.scene.remove(s.mesh);
        this.shown.delete(id);
        if (s.person) s.person.bagNet = null;
      }
  }

  /** Where friends' bags stand (the crowd and the lobby's guests keep clear of them). */
  spots(): { x: number; z: number; r: number }[] {
    return [...this.shown.values()].map((s) => ({ x: s.bag.x, z: s.bag.z, r: BAG_R }));
  }

  dispose() {
    for (const s of this.shown.values()) {
      this.scene.remove(s.mesh);
      if (s.person) s.person.bagNet = null;
    }
    this.shown.clear();
    this.session.extraState = this.prevExtra;
  }

  /** A friend's bag as shown here (tests, debugging). */
  bagOf(id: string): BagState | null {
    return this.shown.get(id)?.bag ?? null;
  }
}
