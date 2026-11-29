import * as THREE from 'three';
import type { Machine } from './sessionnet';
import { anything } from './fakedom';
import type { Grabbable, Hand } from '../../src/client/hands';
import type { LooseObjects, Item } from '../../src/client/loose';
import type { Lounge, Drink } from '../../src/client/lounge';
import type { LooseSync } from '../../src/client/net/loosesync';
import type { DrinkSync } from '../../src/client/net/drinksync';
import type { Wardrobe, WearView } from '../../src/client/promenadelife';

/**
 * A player's machine with the shared world on it (tests/helpers/sessionnet.ts
 * gives the Session): the real loose objects (loose.ts), the real bars and
 * lounge glasses (lounge.ts), what you wear (Wardrobe) and friends' accessories
 * (WearView), wired to the room by the real LooseSync and DrinkSync. Hands are
 * stand-ins: a test closes one on a grabbable directly (a VR grab or a catch).
 * Call `installFakeDom()` in a beforeAll first.
 */
export interface WorldMachine {
  m: Machine;
  scene: THREE.Scene;
  loose: LooseObjects;
  lounge: Lounge;
  looseSync: LooseSync;
  drinkSync: DrinkSync;
  wardrobe: Wardrobe;
  wearView: WearView;
  /** What the lounge registered to be clicked (by object): a desktop click is its onSelect. */
  clicks: { object: THREE.Object3D; onSelect?: (e: unknown) => void }[];
  hands: { hands: Hand[] };
  toasts: string[];
  /** Close a stand-in VR hand on something (a catch, a grab off a friend's hand). False if it can't be taken. */
  grab(g: Grabbable | null, side?: 'left' | 'right'): Hand | null;
  /** A lounge glass by its shared id. */
  drink(id: string): Drink | undefined;
  item(id: string): Item;
  /** Desktop click on a lounge glass. */
  clickDrink(id: string): void;
}

export async function worldMachine(m: Machine): Promise<WorldMachine> {
  const { World } = await import('../../src/client/world');
  const { Throwables } = await import('../../src/client/throwables');
  const { Lounge } = await import('../../src/client/lounge');
  const { LooseObjects } = await import('../../src/client/loose');
  const { LooseSync } = await import('../../src/client/net/loosesync');
  const { DrinkSync } = await import('../../src/client/net/drinksync');
  const { Wardrobe, WearView } = await import('../../src/client/promenadelife');
  const scene = new THREE.Scene();
  const world = new World();
  world.addWalkable(-200, 800, -200, 200);
  const player = m.player as unknown as { camera: THREE.PerspectiveCamera; inXR: boolean; feet(): THREE.Vector3 };
  const camera = player.camera;
  const toasts: string[] = [];
  const hud = { toast: (t: string) => toasts.push(t), say() {} };
  const grabs: Grabbable[] = [];
  const hands = {
    hands: [] as Hand[],
    head: new THREE.Vector3(),
    register: (g: Grabbable) => (grabs.push(g), g),
    unregister: (g: Grabbable) => {
      const i = grabs.indexOf(g);
      if (i >= 0) grabs.splice(i, 1);
    },
    velocity: () => new THREE.Vector3(),
    grabWith: () => false,
    give: () => false,
    empty(h: Hand) {
      h.carried?.removeFromParent();
      h.held = null;
      h.carried = null;
    },
    onHaptic: null,
    tracked: () => false,
  };
  const clicks: WorldMachine['clicks'] = [];
  const interaction = { register: (x: { object: THREE.Object3D; onSelect?: (e: unknown) => void }) => (clicks.push(x), x) };
  const sound = anything();
  const throwables = new Throwables({ scene, world, sound, camera });
  const lounge = new Lounge({
    scene,
    interaction,
    sound,
    bankroll: { balance: 1000, canAfford: () => true, debit() {}, credit() {}, onChange() {} },
    hud,
    rng: Math.random,
    quality: { name: 'mobile', shadows: false },
    crowd: { add: () => null, people: [], now: 0, react() {}, speak() {} },
    hands,
    player,
    world,
    throwables,
  } as never);
  const loose = new LooseObjects({
    scene,
    camera,
    world,
    sound,
    hands: hands as never,
    interaction: interaction as never,
    hud: hud as never,
    player: player as never,
    lounge,
    throwables,
    drinkPhysics: {} as never,
  });
  const wardrobe = new Wardrobe({ scene, camera, loose, hands: hands as never, hud: hud as never, player: player as never, sound });
  const wearView = new WearView(scene, loose);
  // As main.ts wires them: drinks first, then loose things, then what you wear.
  const drinkSync = new DrinkSync(m.session, lounge, scene);
  const looseSync = new LooseSync(m.session, loose, scene);
  {
    const prev = m.session.extraState;
    m.session.extraState = () => ({ ...(prev?.() ?? {}), wa: wardrobe.state() });
  }
  const grab = (g: Grabbable | null, side: 'left' | 'right' = 'right'): Hand | null => {
    if (!g || (g.enabled && !g.enabled())) return null;
    const hand = { ctrl: { userData: { handedness: side, connected: true } }, grip: new THREE.Group(), pos: new THREE.Vector3(), held: null, carried: null } as unknown as Hand;
    scene.add(hand.grip);
    const r = g.grab(hand);
    if (!r) return null;
    hand.held = g;
    if (r !== 'drag') {
      hand.carried = r;
      hand.grip.attach(r);
    }
    hands.hands.push(hand);
    return hand;
  };
  const drinks = () => (lounge as unknown as { drinks: Map<string, Drink> }).drinks;
  return {
    m,
    scene,
    loose,
    lounge,
    looseSync,
    drinkSync,
    wardrobe,
    wearView,
    clicks,
    hands,
    toasts,
    grab,
    drink: (id) => drinks().get(id),
    item: (id) => {
      const it = loose.items.get(id);
      if (!it) throw new Error(`no loose ${id} on ${m.id}`);
      return it;
    },
    clickDrink(id) {
      const d = drinks().get(id);
      const c = clicks.find((x) => x.object === d?.group);
      c?.onSelect?.({ source: 'mouse' });
    },
  };
}

/**
 * Friends' avatars here get a stand-in skeleton (a right wrist and a head
 * that follow them), so what they hold and wear is drawn on them.
 */
export function rigFriends(w: WorldMachine) {
  for (const f of w.m.session.friendList()) {
    const p = f.person as unknown as { pos: THREE.Vector3; yaw: number; headYaw: number; headPitch: number; rig: unknown; culled?: boolean };
    if (!p) continue;
    let rig = p.rig as { bones: Record<string, THREE.Object3D>; root: THREE.Object3D } | null;
    if (!rig) p.rig = rig = { bones: { WristR: new THREE.Object3D(), Head: new THREE.Object3D() }, root: new THREE.Object3D() };
    rig.bones.WristR.position.set(p.pos.x + 0.3, 1.05, p.pos.z);
    rig.bones.Head.position.set(p.pos.x, 1.7, p.pos.z);
    rig.bones.WristR.updateMatrixWorld(true);
    rig.bones.Head.updateMatrixWorld(true);
  }
}

/** One frame of the shared world on every machine (after the network's step). */
export function tickWorld(ws: WorldMachine[], dt = 1 / 60) {
  for (const w of ws) {
    rigFriends(w);
    w.loose.update(dt);
    w.lounge.update(dt);
    w.drinkSync.update(dt);
    w.looseSync.update();
    w.wearView.update(w.m.session.friendList());
  }
}
