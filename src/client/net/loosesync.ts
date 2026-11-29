import * as THREE from 'three';
import type { Session } from './session';
import type { LooseNet, LooseObjects, LooseRow } from '../loose';

/** Rows of the late joiner's snapshot per event, and how many such events may be unconfirmed at once. */
const SNAP_ROWS = 12;
const SNAP_INFLIGHT = 3;

/**
 * Two-player loose objects: every chip, bottle, napkin and bucket placed at
 * build time has the same id on both machines, so when your friend picks one
 * up it leaves the table on your side, you see it in their hand, and when
 * they throw it, it flies (and lands, and breaks) here too. Knocks they cause
 * arrive as throws; where things finally come to rest arrives as a put.
 *
 * Ownership (net/claim.ts): whoever holds a thing owns it; their throw is
 * theirs until it lands; two hands closing on it at once are settled the
 * same way on every machine (the loser's hand comes away empty). A VR hand
 * can take a thing out of a friend's hand. A friend who walks in late gets
 * the host's snapshot of every loose object that isn't as the venue set it
 * out (`losnap`, a few rows at a time).
 */
export class LooseSync {
  /** Host: friends already given the snapshot, and rows still to send (with whom they're for). */
  private welcomed = new Set<string>();
  private snapOut: { to: string[]; rows: LooseRow[] } | null = null;
  private friendsBefore = new Set<string>();
  private shown = new Map<string, { mesh: THREE.InstancedMesh; key: string; last: THREE.Vector3 | null }>();
  private prevExtra: Session['extraState'];

  constructor(
    private session: Session,
    private loose: LooseObjects,
    private scene: THREE.Scene,
    /** A friend rubbing a napkin over a spill here: wipe it up the same (point, radius, how much). */
    private wipe: ((at: THREE.Vector3, r: number, k: number) => void) | null = null,
  ) {
    loose.onNet = (e) => session.emit('loose', e);
    loose.setMe(session.selfId);
    loose.nameOf = (id) => session.friendList().find((f) => f.id === id)?.name ?? 'Your friend';
    session.on('loose', (f, d) => loose.remote(d as unknown as LooseNet, f.id));
    session.on('losnap', (_f, d) => {
      if (Array.isArray(d.to) && d.to.includes(session.selfId)) loose.applySnapshot(d.r);
    });
    // Ride along with whatever else goes in the state (the drink in your hand).
    this.prevExtra = session.extraState;
    session.extraState = () => ({ ...(this.prevExtra?.() ?? {}), lo: loose.heldState() });
  }

  /** Host: the snapshot for whoever just arrived (once they can hear us), a few rows at a time. */
  private welcome() {
    const s = this.session;
    if (!s.host) return;
    const fresh = s.friendList().filter((f) => !this.welcomed.has(f.id) && s.hears(f.id));
    if (fresh.length) {
      for (const f of fresh) this.welcomed.add(f.id);
      const rows = this.loose.snapshot();
      const to = fresh.map((f) => f.id);
      // (Anyone still waiting for the last one gets this fresher one instead.)
      this.snapOut = rows.length ? { to: [...new Set([...(this.snapOut?.to ?? []), ...to])], rows } : this.snapOut;
    }
    while (this.snapOut && s.unconfirmed('losnap') < SNAP_INFLIGHT) {
      const r = this.snapOut.rows.splice(0, SNAP_ROWS);
      s.emit('losnap', { to: this.snapOut.to, r });
      if (!this.snapOut.rows.length) this.snapOut = null;
    }
  }

  /** Puts what each friend is holding in their hand. */
  update() {
    this.welcome();
    const seen = new Set<string>();
    for (const f of this.session.friendList()) {
      seen.add(f.id);
      const lh = f.state.lo;
      let s = this.shown.get(f.id);
      // [kind, colour, hand] and (newer) the size it's drawn at in % (food shrinks as it's eaten).
      const ok = Array.isArray(lh) && (lh.length === 3 || lh.length === 4) && lh.every((x) => Number.isFinite(x)) && f.person && !f.person.culled;
      if (!ok) {
        if (s) {
          s.mesh.visible = false;
          s.last = null;
        }
        continue;
      }
      const [kind, color, side, size] = lh as number[];
      const scale = size === undefined ? 1 : Math.max(0.2, Math.min(1, size / 100));
      const key = `${kind}:${color}:${scale}`;
      if (!s || s.key !== key) {
        s?.mesh.removeFromParent();
        const mesh = this.loose.makeProxy(kind, color, scale);
        if (!mesh) continue;
        this.scene.add(mesh);
        s = { mesh, key, last: null };
        this.shown.set(f.id, s);
      }
      const m = s.mesh;
      m.visible = true;
      const w = f.wrist(side === 0 ? 'l' : 'r');
      if (w && f.state.lw !== undefined) {
        // VR friend: just off their palm.
        m.position.copy(new THREE.Vector3(0, -0.05, -0.065).applyQuaternion(w.q).add(w.p)).add(new THREE.Vector3(0, -0.05, 0));
        m.rotation.set(0, f.person!.yaw, 0, 'YXZ');
      } else {
        const wr = f.person!.rig?.bones['WristR'];
        if (!wr) {
          m.visible = false;
          continue;
        }
        wr.getWorldPosition(m.position);
        m.position.y -= 0.05;
        m.rotation.set(0, f.person!.yaw, 0, 'YXZ');
      }
      // The real thing is right there in their hand (a VR hand can take it off them).
      for (const it of this.loose.heldByFriend(f.id)) if (it.kind.index === kind) this.loose.inFriendHand(it, m.position);
      // Their napkin wipes up spills here as it does for them (no messages: it follows their hand).
      if (this.wipe && this.loose.kinds[kind]?.key === 'napkin') {
        const moved = s.last ? s.last.distanceTo(m.position) : 0;
        if (moved > 0.002) this.wipe(m.position.clone().setY(m.position.y - 0.02), 0.06, Math.min(0.5, moved * 6));
        (s.last ??= new THREE.Vector3()).copy(m.position);
      } else s.last = null;
    }
    for (const [id, s] of this.shown)
      if (!seen.has(id)) {
        s.mesh.removeFromParent();
        this.shown.delete(id);
      }
    // Whoever left: what they held drops where it was, and they'd need the snapshot again.
    for (const id of this.friendsBefore)
      if (!seen.has(id)) {
        this.loose.friendLeft(id);
        this.welcomed.delete(id);
      }
    this.friendsBefore = seen;
  }

  dispose() {
    for (const s of this.shown.values()) s.mesh.removeFromParent();
    this.shown.clear();
    this.loose.onNet = null;
    this.loose.setMe('me');
    this.session.extraState = this.prevExtra;
  }
}
