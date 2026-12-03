import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { PresenceBook, staffGreeter, tableVenue } from '../src/client/presence';
import { lagoCounter } from '../src/client/barcounter';
import { VisitLatch } from '../src/client/station';
import type { Person as PersonT } from '../src/client/people';

/**
 * Walking up to the bartender and the craps crew, and away (presence.ts), end to end: the real
 * conversation scan (dialogue.ts: who you're looking at, its reach and cooldowns, mayGreet /
 * welcomeBack wired as main.ts wires them), the real VR bar menu (lounge.ts updateVrMenu: her
 * hello as the menu comes up), the real counter and table geometry. You stand there with small
 * shuffles and VR head leans (your head, not your body, is what dialogue.ts and the VR menu see),
 * step away and back, go off for a minute and come back.
 */
const DT = 1 / 20;

beforeAll(() => installFakeDom());

interface Rig {
  /** Greetings given, with the time and how (`menu`: lounge's hello; `talk`: a conversation; `nod`). */
  log: { t: number; how: 'menu' | 'talk' | 'nod' }[];
  step(secs: number, body: (t: number) => { x: number; z: number }, lean?: (t: number) => { x: number; z: number }): void;
  t: () => number;
  visit: VisitLatch;
  diceOffers: () => number;
  npc: PersonT;
}

/** Builds the game around one member of staff (`npc`) at a place (`venue`), looked at from where you stand. */
async function rig(opts: { role: 'bartender' | 'croupier'; npc: THREE.Vector3; venue: Parameters<PresenceBook['add']>[0]; look: (body: { x: number; z: number }) => number; vrBar?: boolean }): Promise<Rig> {
  const { Dialogue } = await import('../src/client/dialogue');
  const { Person } = await import('../src/client/people');
  const { Lounge, barVenue } = await import('../src/client/lounge');
  const p: PersonT = new Person(opts.role, { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'female' } as never);
  p.pos.copy(opts.npc);
  p.uid = 7;
  const crowd = { people: [p], conversations: [], now: 0, speak() {} };
  const camera = new THREE.PerspectiveCamera();
  const head = new THREE.Vector3();
  const book = new PresenceBook();
  const log: Rig['log'] = [];
  let t = 0;
  // The bar: the lounge's own presence for it, fed from the same book (as main.ts gives it one).
  const counter = lagoCounter();
  const barPres = opts.vrBar ? book.add(barVenue(counter)) : null;
  if (!opts.vrBar) book.add(opts.venue);
  const greeter = staffGreeter<PersonT>(
    (who) => (who.role === 'croupier' || who.role === 'bartender' ? (opts.vrBar && who === p ? barPres : book.staffVenue(who.pos.x, who.pos.z)) : null),
    () => log.push({ t, how: 'nod' }),
  );
  const dlg = new Dialogue({
    scene: new THREE.Scene(),
    camera,
    crowd: crowd as never,
    sound: { play() {}, say() {} } as never,
    hud: { say() {}, presenting: false } as never,
    interaction: anything(),
    // main.ts: player.feet(), which in VR is under your head.
    feet: () => head.clone(),
    inXR: () => true,
    ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
    ...greeter,
  });
  // A conversation, as far as greeting goes: it starts (and runs its course, its cooldowns set as endConvo would).
  const d = dlg as unknown as { startConvo(p: PersonT): void; talkedTo: Map<PersonT, number>; time: number; globalCd: number };
  d.startConvo = (who) => {
    d.talkedTo.set(who, d.time);
    d.globalCd = 20;
    log.push({ t, how: 'talk' });
  };
  // The real VR bar menu (lounge.ts updateVrMenu) on a lounge with just Bar Lago: her hello is counted.
  let lounge: InstanceType<typeof Lounge> | null = null;
  if (opts.vrBar) {
    lounge = Object.create(Lounge.prototype) as InstanceType<typeof Lounge>;
    // (The board over her head and the pad on the counter: just their planes, the size bar.ts builds them.)
    const panel = (pxW: number, pxH: number) => ({ mesh: new THREE.Mesh(new THREE.PlaneGeometry(pxW / 1000, pxH / 1000)), pxW, pxH, redraw() {} });
    const st = { c: counter, bartender: p, pres: barPres, work: 9, vrMenu: panel(940, 636), vrPad: panel(600, 300), sel: 0, padS: null, pour: null, slide: null, yours: null };
    st.vrMenu.mesh.visible = false;
    Object.assign(lounge, {
      d: { player: { inXR: true, feet: () => head.clone(), camera }, crowd },
      stations: new Map([['lago', st]]),
      menuAt: null,
      menuZ: 9,
      tipped: 0,
      waiting: null,
      greet: () => (log.push({ t, how: 'menu' }), true),
      listenForOrder() {},
    });
  }
  // The craps crew's dice offer, once per visit (main.ts: the visit follows the station, or your presence there).
  const visit = new VisitLatch();
  let dice = 0;
  return {
    log,
    npc: p,
    visit,
    diceOffers: () => dice,
    t: () => t,
    step(secs, body, lean = () => ({ x: 0, z: 0 })) {
      for (const end = t + secs; t < end - 1e-9; t += DT) {
        const b = body(t);
        const l = lean(t);
        head.set(b.x + l.x, 0, b.z + l.z);
        camera.position.set(head.x, 1.6, head.z);
        camera.rotation.set(0, opts.look(b), 0);
        camera.updateMatrixWorld(true);
        crowd.now = t;
        book.update(DT, b.x, b.z, 'casino');
        // The old station test (main.ts): within reach of the table's centre, flickering with your lean.
        const station = !opts.vrBar && opts.venue.dist(head.x, head.z) < 0.6 ? opts.venue.key : null;
        visit.update(DT, station ?? book.hereKey(b.x, b.z));
        if (station && visit.may('dice')) {
          visit.did('dice');
          dice++;
        }
        if (lounge) (lounge as unknown as { updateVrMenu(): void }).updateVrMenu();
        dlg.update(DT);
      }
    },
  };
}

/** Facing a point from where you stand (the camera's yaw: it looks down its -z). */
const facing = (to: THREE.Vector3) => (b: { x: number; z: number }) => Math.atan2(-(to.x - b.x), -(to.z - b.z));
/** A small shuffle on the spot and a VR head lean in over the counter/table and back, every few seconds. */
const shuffle = (base: { x: number; z: number }, along: 'x' | 'z', amp = 0.12) => (t: number) => ({
  x: base.x + (along === 'x' ? amp * Math.sin(t * 0.9) + 0.4 * Math.sin(t * 0.05) : 0.05 * Math.sin(t * 1.3)),
  z: base.z + (along === 'z' ? amp * Math.sin(t * 0.9) + 0.4 * Math.sin(t * 0.05) : 0.05 * Math.sin(t * 1.3)),
});
const leanToward = (nx: number, nz: number) => (t: number) => {
  const k = Math.max(0, Math.sin(t * 1.3)) * 0.55 - Math.max(0, -Math.sin(t * 0.7)) * 0.5;
  return { x: nx * k, z: nz * k };
};

describe('the bartender greets you once when you walk up, not every time you lean or step back (lounge.ts, dialogue.ts)', () => {
  // Bar Lago: counter along x = -15, guests on +x; she works at x = -16.
  const her = new THREE.Vector3(-16, 0, 9);
  const spot = { x: -14.35, z: 9.2 };
  const setup = () => rig({ role: 'bartender', npc: her, venue: { key: 'unused', dist: () => 99, enter: 0 }, look: facing(her), vrBar: true });

  it('3 minutes at the bar with small movements and head leans: exactly one greeting', async () => {
    const r = await setup();
    r.step(4, () => ({ x: -10, z: 9 }));
    r.step(180, shuffle(spot, 'z'), leanToward(-1, 0));
    expect(r.log.filter((g) => g.how !== 'nod')).toHaveLength(1);
    expect(r.log).toHaveLength(1);
  });

  it('a step 3 m back for 5 s and back to the bar: no greeting again', async () => {
    const r = await setup();
    r.step(30, shuffle(spot, 'z'), leanToward(-1, 0));
    expect(r.log).toHaveLength(1);
    r.step(5, () => ({ x: spot.x + 3, z: spot.z }));
    r.step(120, shuffle(spot, 'z'), leanToward(-1, 0));
    expect(r.log).toHaveLength(1);
  });

  it('gone a minute and back: greeted again (once)', async () => {
    const r = await setup();
    r.step(30, shuffle(spot, 'z'), leanToward(-1, 0));
    r.step(60, () => ({ x: spot.x + 10, z: spot.z + 4 }));
    r.step(90, shuffle(spot, 'z'), leanToward(-1, 0));
    expect(r.log.map((g) => g.how)).toEqual(['menu', 'menu']);
  });

  it('back from a short walk (20 s): a nod, no hello', async () => {
    const r = await setup();
    r.step(30, shuffle(spot, 'z'), leanToward(-1, 0));
    r.step(20, () => ({ x: spot.x + 8, z: spot.z }));
    expect(r.npc.nodT).toBe(0);
    r.step(60, shuffle(spot, 'z'), leanToward(-1, 0));
    // (The VR menu nods her head itself: lounge.ts welcome.)
    expect(r.log.map((g) => g.how)).toEqual(['menu']);
    expect(r.npc.nodT).toBeGreaterThan(0);
  });

  it('desktop (no VR menu): her conversation is the greeting, once, though her 60 s cooldown runs out twice', async () => {
    const r = await rig({ role: 'bartender', npc: her, venue: { key: 'bar:lago', dist: (x, z) => lagoCounter().edge(x, z), enter: lagoCounter().reach }, look: facing(her) });
    r.step(180, shuffle({ x: -13.6, z: 9.2 }, 'z'));
    expect(r.log.map((g) => g.how)).toEqual(['talk']);
  });
});

describe('the craps crew greets you once at the table (dialogue.ts, presence.ts)', () => {
  // The table at (-7.5, -7), 3.75 × 1.7; the stickman across it; you at the near rail.
  const table = tableVenue('craps', -7.5, -7, 3.75, 1.7);
  const stick = new THREE.Vector3(-7.5, 0, -7 - 0.85 - 0.3);
  const rail = { x: -7.5, z: -7 + 0.85 + 0.3 };
  const setup = () => rig({ role: 'croupier', npc: stick, venue: table, look: facing(stick) });

  it('3 minutes at the rail, shuffling along it and leaning in over the felt: exactly one greeting, the dice offered once', async () => {
    const r = await setup();
    r.step(3, () => ({ x: -7.5, z: -1 }));
    r.step(180, shuffle(rail, 'x', 0.6), leanToward(0, -1));
    expect(r.log.map((g) => g.how)).toEqual(['talk']);
    expect(r.diceOffers()).toBe(1);
  });

  it('a step 3 m back for 5 s and back to the rail: no greeting again', async () => {
    const r = await setup();
    r.step(30, shuffle(rail, 'x', 0.6), leanToward(0, -1));
    r.step(5, () => ({ x: rail.x, z: rail.z + 3 }));
    r.step(120, shuffle(rail, 'x', 0.6), leanToward(0, -1));
    expect(r.log.map((g) => g.how)).toEqual(['talk']);
    expect(r.diceOffers()).toBe(1);
  });

  it('gone a minute and back: greeted again', async () => {
    const r = await setup();
    r.step(30, shuffle(rail, 'x', 0.6), leanToward(0, -1));
    r.step(60, () => ({ x: rail.x + 12, z: rail.z + 6 }));
    r.step(90, shuffle(rail, 'x', 0.6), leanToward(0, -1));
    expect(r.log.map((g) => g.how)).toEqual(['talk', 'talk']);
  });
});
