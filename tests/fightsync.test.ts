import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MATCH_RULES, MAX_ROUNDS, TO_WIN } from '../src/client/fight/rounds';
import * as THREE from 'three';

/**
 * Two machines in one room, wired back to back with a fake session: one
 * player starts a fight with a guest, the other sees the same guest (same
 * character), follows the fight, lands a punch that the first applies, sees
 * the knockout; and a player's own knockout shows on the friend's avatar.
 * (No browser: a minimal stand-in for the DOM.)
 */

function fakeEl(): Record<string, unknown> {
  const el: Record<string, unknown> = {
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    textContent: '',
    innerHTML: '',
    width: 0,
    height: 0,
    appendChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => fakeEl(),
    getContext: () => new Proxy({}, { get: (_t, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}) }),
  };
  return el;
}

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { createElement: () => fakeEl(), getElementById: () => null, body: fakeEl() };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
});

type Handler = (f: unknown, d: Record<string, unknown>) => void;

async function machine(id: string, seedBase: number, opts: { move?: (x: number, z: number, dx: number, dz: number) => [number, number] } = {}) {
  const { Person, Crowd } = await import('../src/client/people');
  void Crowd;
  const { Fights } = await import('../src/client/fight/fights');
  const look = { dress: false, main: 0, second: 0, skin: 0, hair: 0, hairStyle: 'short' as const, height: 1.8, kind: 'male_suit' };
  const people = ['watch', 'watch', 'wander', 'bartender'].map((r, i) => {
    const p = new Person(r as 'watch', { ...look, main: i });
    p.seed = seedBase + i;
    p.pos.set(i * 3, 0, -2);
    return p;
  });
  // The friend's avatar on this machine.
  const avatar = new Person('buddy', { ...look });
  avatar.driven = true;
  const crowd = {
    people,
    now: 0,
    add: () => null,
    react() {},
    speak() {},
    setLook(p: InstanceType<typeof Person>, l: typeof look) {
      (p as { look: typeof look }).look = l;
    },
    randomNode: () => new THREE.Vector3(5, 0, 5),
  };
  const feet = new THREE.Vector3(0, 0, 0);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.65, 0);
  camera.updateMatrixWorld(true);
  const toasts: string[] = [];
  const sounds: string[] = [];
  const haptics: number[] = [];
  const handlers = new Map<string, Handler>();
  const session = {
    selfId: id,
    extraState: null as null | (() => Record<string, unknown>),
    peer: null as null | { id: string; handlers: Map<string, Handler>; avatar: InstanceType<typeof Person>; session: { extraState: null | (() => Record<string, unknown>) } },
    on: (k: string, fn: Handler) => handlers.set(k, fn),
    emit(k: string, d: unknown) {
      const peer = this.peer!;
      // Delivered to the other machine, from us (their avatar of us).
      peer.handlers.get(k)?.(friendOf(id, peer.avatar, () => session.extraState?.() ?? {}), JSON.parse(JSON.stringify(d ?? {})));
    },
    friendList() {
      const peer = this.peer!;
      return [friendOf(peer.id, avatar, () => peer.session.extraState?.() ?? {})];
    },
  };
  const friendOf = (fid: string, person: InstanceType<typeof Person>, state: () => Record<string, unknown>) => ({ id: fid, name: fid, person, get state() { return state(); }, color: 0, hand: () => null, wrist: () => null });
  const dialogue = {
    character: (p: InstanceType<typeof Person>) => ({ id: ['sal', 'vinnie', 'marcus', 'dale'][Math.floor(p.seed) % 4], name: ['Sal', 'Vinnie', 'Marcus', 'Dale'][Math.floor(p.seed) % 4], gender: 'male' }),
    voiceOf: () => 'el_bartender',
    voicesOf: () => ['el_x', 'am_x'],
    angryLines: () => ({ lines: [], voice: 'el_x', alt: 'am_x' }),
  };
  const fights = new Fights({
    crowd: crowd as never,
    world: { move: opts.move ?? ((x: number, z: number, dx: number, dz: number) => [x + dx, z + dz]), settle: (x: number, z: number) => [x, z], groundAt: () => 0 } as never,
    player: { feet: () => feet, inXR: false, stunned: false } as never,
    hands: { wrist: () => null } as never,
    camera,
    scene: new THREE.Scene(),
    sound: { listener: null, play: (n: string) => void sounds.push(n), playLocal: (n: string) => void sounds.push('local:' + n) } as never,
    hud: { toast: (t: string) => toasts.push(t) } as never,
    dialogue: dialogue as never,
    crew: { buddies: [], react() {} },
    react: () => 0,
    haptic: (_s: string, k: number) => void haptics.push(k),
    handsBusy: () => false,
    canvas: fakeEl() as never,
  });
  fights.connect(session as never);
  return { id, fights, people, avatar, handlers, session, toasts, feet, sounds, haptics, camera };
}

describe('fights over the network', () => {
  // These drive the longer format (best of three) the round machinery still supports; play is one round.
  beforeEach(() => Object.assign(MATCH_RULES, { toWin: 2, maxRounds: 5 }));
  afterEach(() => Object.assign(MATCH_RULES, { toWin: TO_WIN, maxRounds: MAX_ROUNDS }));

  it('a friend sees the same guest fight you, punches land on both sides, knockouts show', async () => {
    const A = await machine('A', 0);
    const B = await machine('B', 1); // B's crowd plays different characters by default
    A.session.peer = { id: 'B', handlers: B.handlers, avatar: B.avatar, session: B.session };
    B.session.peer = { id: 'A', handlers: A.handlers, avatar: A.avatar, session: A.session };
    // B's avatar of A stands where A is.
    B.avatar.pos.copy(A.feet);
    const pa = A.people[1];
    pa.pos.set(0, 0, -1);
    const f = A.fights.forceFight(pa);
    expect(f).not.toBeNull();
    // B: the same guest (index 1), the same character (seed), in a fight.
    const pb = B.people[1];
    expect(B.fights.debug().remote.length).toBe(1);
    expect(pb.seed).toBe(pa.seed);
    expect(pb.fight).not.toBeNull();
    // A's guest moves in and swings; B follows the phase and position.
    const step = (secs: number) => {
      for (let t = 0; t < secs; t += 0.05) {
        A.fights.update(0.05);
        B.fights.update(0.05);
      }
    };
    // (Fight mode: a versus intro, ROUND 1, FIGHT!, then they swing.)
    step(3.4);
    expect(A.fights.mode.hostedMatch?.live).toBe(true);
    // B sees the same match on its power bars (watching: A's name on the left).
    expect(B.fights.mode.show).toMatchObject({ fighter: false });
    step(3);
    expect(A.fights.debug().you).toBeLessThan(100);
    expect(Math.hypot(pb.pos.x - pa.pos.x, pb.pos.z - pa.pos.z)).toBeLessThan(0.2);
    expect(B.fights.debug().remote[0].phase).not.toBe('square');
    // B punches the guest: A applies the damage.
    const hp0 = A.fights.debug().fights[0].hp;
    B.fights.hitPerson(pb, 1, 'body', new THREE.Vector3(0, 0, -3));
    expect(A.fights.debug().fights[0].hp).toBeLessThan(hp0);
    // A knocks them out: B sees them go down.
    for (let i = 0; i < 40 && A.fights.debug().fights[0]?.phase !== 'ko'; i++) A.fights.hitPerson(pa, 1, 'head', new THREE.Vector3(0, 0, -3));
    expect(A.fights.debug().fights[0].phase).toBe('ko');
    step(1);
    expect(B.fights.debug().remote[0].phase).toBe('ko');
    // The same knockdown (clip and clock) on both machines.
    expect(pb.fight!.act).toBe('ko');
    expect(Math.abs(pb.fight!.actT - pa.fight!.actT)).toBeLessThan(0.3);
    // (The K.O.'s slow-motion beat slows the fall on both.)
    step(2.4);
    expect(pb.fight!.down).toBeGreaterThan(0.8);
    // In a match, they get up for ROUND 2 (not walk off).
    step(14);
    expect(A.fights.mode.hostedMatch?.round).toBe(2);
    expect(A.fights.debug().fights[0].phase).not.toBe('leave');
    expect(B.fights.mode.show?.round).toBe(2);
    // A walks away: FIGHT OVER, they let it go, and the fight ends on both machines.
    A.feet.set(0, 0, 12);
    step(4);
    expect(A.fights.mode.hostedMatch?.aborted ?? true).toBe(true);
    A.feet.set(0, 0, 0);
    step(20);
    expect(A.fights.debug().fights.length).toBe(0);
    step(0.2);
    expect(B.fights.debug().remote.length).toBe(0);
    expect(pb.fight).toBeNull();
    // A gets knocked out (another guest): B sees A's avatar go down, then get up.
    for (let i = 0; i < 30 && !A.fights.you.out; i++) A.fights.you.hurt({ zone: 'head', power: 1 });
    expect(A.fights.you.out).toBe(true);
    step(2.2);
    expect(B.avatar.fight?.act).toBe('ko');
    expect(B.avatar.fight?.down ?? 0).toBeGreaterThan(0.8);
    step(6);
    expect(A.fights.you.out).toBe(false);
    step(2);
    expect(B.avatar.fight).toBeNull();
  });

  it('slaps on a guest nobody is fighting show on the friend’s side too', async () => {
    const A = await machine('A', 0);
    const B = await machine('B', 0);
    A.session.peer = { id: 'B', handlers: B.handlers, avatar: B.avatar, session: B.session };
    B.session.peer = { id: 'A', handlers: A.handlers, avatar: A.avatar, session: A.session };
    A.fights.hitPerson(A.people[0], 0.6, 'head', new THREE.Vector3(2, 0, 0), true);
    expect(A.people[0].blush).toBeGreaterThan(0);
    expect(B.people[0].blush).toBeGreaterThan(0);
    expect(Math.abs(B.people[0].snapY)).toBeGreaterThan(0.3);
  });
});

type M = Awaited<ReturnType<typeof machine>>;
const UP = () => new THREE.Vector3(0, 3, -1.2);
/** Two machines, A fighting guest 1 (in front of A, 1 m down -z), the match live. */
async function live(opts: Parameters<typeof machine>[2] = {}) {
  const A = await machine('A', 0, opts);
  const B = await machine('B', 1, opts);
  A.session.peer = { id: 'B', handlers: B.handlers, avatar: B.avatar, session: B.session };
  B.session.peer = { id: 'A', handlers: A.handlers, avatar: A.avatar, session: A.session };
  B.avatar.pos.copy(A.feet);
  const pa = A.people[1];
  pa.pos.set(0, 0, -1);
  const f = A.fights.forceFight(pa)!;
  const pb = B.people[1];
  const step = (secs: number) => {
    for (let t = 0; t < secs; t += 0.05) {
      A.fights.update(0.05);
      B.fights.update(0.05);
    }
  };
  step(3.4);
  expect(A.fights.mode.hostedMatch?.live).toBe(true);
  // Hold still (the guest stands 1 m off, guard not already up for this one), then the next punch is on its last legs.
  const ready = (hp: number) => {
    pa.pos.set(0, 0, -1);
    pb.pos.set(0, 0, -1);
    Object.assign(f.brawl, { sawT: 0, saw: false });
    f.brawl.health.hp = hp;
    A.sounds.length = B.sounds.length = 0;
    A.toasts.length = B.toasts.length = 0;
  };
  return { A, B, pa, pb, f, step, ready };
}
const still = (m: M) => ({ p: m.camera.position.clone(), q: m.camera.quaternion.clone(), feet: m.feet.clone() });
const same = (m: M, s: ReturnType<typeof still>) => {
  expect(m.camera.position.equals(s.p)).toBe(true);
  expect(m.camera.quaternion.equals(s.q)).toBe(true);
  expect(m.feet.equals(s.feet)).toBe(true);
};

describe('the uppercut finisher', () => {
  it('an uppercut that knocks a guest out throws them back ~1.5 m in slow motion, on both machines, to the recorded hit', async () => {
    const { A, B, pa, pb, step, ready } = await live();
    ready(1);
    const camA = still(A),
      camB = still(B);
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(A.fights.debug().fights[0].phase).toBe('ko');
    expect(A.fights.flying(pa)).not.toBeNull();
    expect(B.fights.flying(pb)).not.toBeNull();
    // The recorded hit, loud at them and in your own ears; not the crack or the K.O. thud.
    expect(A.sounds).toContain('uppercutKO');
    expect(A.sounds).toContain('local:uppercutKO');
    expect(A.sounds).not.toContain('crack');
    expect(A.sounds).not.toContain('thunk');
    expect(A.haptics.at(-1)).toBe(1);
    expect(A.toasts.some((t) => t.startsWith('UPPERCUT K.O.'))).toBe(true);
    // B, watching: the same hit at the guest (not in B's own ears).
    expect(B.sounds).toContain('uppercutKO');
    expect(B.sounds).not.toContain('local:uppercutKO');
    expect(B.sounds).not.toContain('thunk');
    // The people's clock slows (slow motion), never anyone's view.
    expect(A.fights.timeScale).toBeLessThan(0.5);
    step(0.5);
    // Up off their feet mid-flight, going straight away from A (down -z).
    expect(pa.pos.y).toBeGreaterThan(0.05);
    expect(pb.pos.y).toBeGreaterThan(0.05);
    step(1.2);
    expect(A.fights.flying(pa)).toBeNull();
    expect(B.fights.flying(pb)).toBeNull();
    expect(pa.pos.z).toBeCloseTo(-2.5, 1);
    expect(Math.abs(pa.pos.x)).toBeLessThan(0.02);
    expect(pa.pos.y).toBe(0);
    expect(Math.hypot(pb.pos.x - pa.pos.x, pb.pos.z - pa.pos.z)).toBeLessThan(0.1);
    // Landed in the knockout: down on their back.
    expect(pa.fight!.act).toBe('ko');
    expect(pa.fight!.down).toBeGreaterThan(0.8);
    expect(pb.fight!.down).toBeGreaterThan(0.8);
    same(A, camA);
    same(B, camB);
  });

  it('a wall stops the flight', async () => {
    // A wall at z = -1.6: nothing gets further.
    const { A, pa, pb, step, ready } = await live({ move: (x, z, dx, dz) => [x + dx, Math.max(-1.6, z + dz)] });
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    step(0.7);
    expect(A.fights.flying(pa)!.went).toBeLessThanOrEqual(0.6 + 1e-6);
    step(1);
    expect(pa.pos.z).toBeGreaterThanOrEqual(-1.6);
    expect(pb.pos.z).toBeGreaterThanOrEqual(-1.6);
    expect(pa.pos.z).toBeCloseTo(-1.6, 3);
  });

  it('a knockout that is not an uppercut, and an uppercut that is not a knockout, are as before', async () => {
    const { A, B, pa, pb, f, step, ready } = await live();
    // An uppercut that leaves them standing: the crack, no flight.
    ready(100);
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(f.brawl.phase).not.toBe('ko');
    expect(A.sounds).toContain('crack');
    expect(A.sounds).not.toContain('uppercutKO');
    expect(A.fights.flying(pa)).toBeNull();
    step(1.5);
    // A straight right that knocks them out: the thud, no flight.
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', new THREE.Vector3(0, 0, -3), false, undefined, { speed: 6 });
    expect(f.brawl.phase).toBe('ko');
    expect(A.sounds).toContain('thunk');
    expect(A.sounds).not.toContain('uppercutKO');
    expect(B.sounds).toContain('thunk');
    expect(A.fights.flying(pa)).toBeNull();
    expect(B.fights.flying(pb)).toBeNull();
  });

  it('a friend’s uppercut finishes the guest you’re fighting: it flies away from them, and they hear and feel it', async () => {
    const { A, B, pa, pb, step, ready } = await live();
    ready(1);
    // B's avatar on A stands where B is: off to the side of the guest (+x).
    A.avatar.pos.set(1, 0, -1);
    const pz = (B.fights as unknown as { remoteBy: Map<unknown, { puppet: object }> }).remoteBy.get(pb)!.puppet;
    Object.assign(pz, { sawT: 0, saw: false });
    B.haptics.length = 0;
    B.fights.hitPerson(pb, 1, 'head', new THREE.Vector3(-1.2, 3, 0), false, undefined, { speed: 6 });
    expect(A.fights.debug().fights[0].phase).toBe('ko');
    expect(A.fights.flying(pa)).not.toBeNull();
    expect(B.fights.flying(pb)).not.toBeNull();
    expect(B.sounds).toContain('local:uppercutKO');
    expect(A.sounds).not.toContain('local:uppercutKO');
    expect(B.haptics).toContain(1);
    expect(B.toasts.some((t) => t.startsWith('UPPERCUT K.O.'))).toBe(true);
    step(2);
    // Away from B: toward -x.
    expect(pa.pos.x).toBeCloseTo(-1.5, 1);
    expect(pb.pos.x).toBeCloseTo(-1.5, 1);
  });

  it('uppercut-KO’d by a friend: your avatar flies back on their screen, your own view never moves', async () => {
    const { A, B, step } = await live();
    const camA = still(A);
    A.fights.armFinisher({ by: 'B', x: 0, z: 1 });
    for (let i = 0; i < 30 && !A.fights.you.out; i++) A.fights.you.hurt({ zone: 'head', power: 1, uppercut: true });
    A.fights.armFinisher(null);
    expect(A.fights.you.out).toBe(true);
    // B threw it: B hears it in their own ears too.
    expect(B.sounds).toContain('local:uppercutKO');
    expect(B.toasts.some((t) => t.startsWith('UPPERCUT K.O.'))).toBe(true);
    step(0.5);
    expect(B.avatar.flyOff!.y).toBeGreaterThan(0.05);
    step(1.5);
    expect(B.avatar.flyOff!.z).toBeCloseTo(1.5, 1);
    expect(B.avatar.flyOff!.y).toBe(0);
    expect(B.avatar.fight?.act).toBe('ko');
    // Your real self (and so your camera) stays where it was.
    expect(B.avatar.pos.z).toBe(0);
    same(A, camA);
    // Coming round: the avatar gets up back where you really are.
    step(10);
    expect(B.avatar.flyOff).toBeNull();
  });
});

describe('the final uppercut (fight/final.ts)', () => {
  const STRAIGHT = () => new THREE.Vector3(0, 0, -3);
  const count = (a: string[], n: string) => a.filter((x) => x === n).length;

  it('the window opens on a knockout only, on every machine, and closes ~1.6 s later', async () => {
    const { A, B, pa, pb, f, step, ready } = await live();
    // A punch that leaves them standing: no window.
    ready(100);
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    expect(f.brawl.phase).not.toBe('ko');
    expect(A.fights.finalOpen(pa)).toBe(false);
    step(1.5);
    // A straight right that knocks them out: open, here and on the friend's machine.
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    expect(f.brawl.phase).toBe('ko');
    expect(A.fights.finalOpen(pa)).toBe(true);
    expect(B.fights.finalOpen(pb)).toBe(true);
    // The cue (the first couple of times): beside them, and a line saying what to do.
    expect(A.fights.finalCue).toBe(true);
    expect(A.toasts.some((t) => t.startsWith('Finish them'))).toBe(true);
    step(1.0);
    expect(A.fights.finalOpen(pa)).toBe(true);
    step(0.7);
    expect(A.fights.finalOpen(pa)).toBe(false);
    expect(B.fights.finalOpen(pb)).toBe(false);
    expect(A.fights.finalCue).toBe(false);
    // Too late: an uppercut now does nothing special.
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(A.sounds).not.toContain('uppercutFinal');
    expect(A.fights.flying(pa)).toBeNull();
  });

  it('an uppercut in the window launches them ~2 m in slow motion (theirs only), to the announcer, once', async () => {
    const { A, B, pa, pb, step, ready } = await live();
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    // (After the K.O. call's own slow-motion beat: what's slow from here on is only the final uppercut's.)
    step(1.3);
    const z0 = pa.pos.z;
    const other = A.people[2];
    const otherAt = other.pos.clone();
    const camA = still(A),
      camB = still(B);
    A.haptics.length = 0;
    A.sounds.length = B.sounds.length = 0;
    // Not an uppercut (a straight shot): nothing.
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    expect(A.sounds).not.toContain('uppercutFinal');
    expect(A.fights.finalOpen(pa)).toBe(true);
    // The uppercut.
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(A.sounds).toContain('uppercutFinal');
    expect(A.sounds).toContain('local:uppercutFinal');
    expect(A.sounds).toContain('punch');
    expect(A.haptics).toContain(1);
    expect(A.toasts.some((t) => t.startsWith('FINAL UPPERCUT'))).toBe(true);
    expect(A.fights.flying(pa)?.final).toBe(true);
    expect(A.fights.flying(pa)?.dist).toBeCloseTo(2, 3);
    // The friend sees and hears it at the guest (not in their own ears).
    expect(B.sounds).toContain('uppercutFinal');
    expect(B.sounds).not.toContain('local:uppercutFinal');
    expect(B.fights.flying(pb)?.final).toBe(true);
    // Once: another one does nothing.
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(count(A.sounds, 'uppercutFinal')).toBe(1);
    expect(A.fights.finalOpen(pa)).toBe(false);
    // Slow motion is theirs: the people's clock runs at full speed (after the hit's two-frame freeze).
    step(0.1);
    expect(A.fights.timeScale).toBe(1);
    expect(B.fights.timeScale).toBe(1);
    step(0.9);
    // Up in the air, arched back, limbs flung out.
    expect(pa.pos.y).toBeGreaterThan(0.25);
    expect(pa.fight!.launch).toBeGreaterThan(0.5);
    expect(pb.pos.y).toBeGreaterThan(0.25);
    // Still going a second and a half in (it's slow), done by ~2.6 s.
    step(0.6);
    expect(A.fights.flying(pa)).not.toBeNull();
    step(1.0);
    expect(A.fights.flying(pa)).toBeNull();
    expect(B.fights.flying(pb)).toBeNull();
    // Down on the floor ~2 m further back, straight away from A (-z), on both machines.
    expect(pa.pos.z - z0).toBeCloseTo(-2, 1);
    expect(pa.pos.y).toBe(0);
    expect(pa.fight!.launch).toBe(0);
    expect(pa.fight!.act).toBe('ko');
    expect(pa.fight!.down).toBeGreaterThan(0.8);
    expect(Math.hypot(pb.pos.x - pa.pos.x, pb.pos.z - pa.pos.z)).toBeLessThan(0.1);
    // Nobody else moved; your view never did.
    expect(other.pos.equals(otherAt)).toBe(true);
    same(A, camA);
    same(B, camB);
  });

  it('on a screen: F at someone going down throws the uppercut', async () => {
    const { A, pa, step, ready } = await live();
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    step(0.5);
    A.fights.deskPunch();
    expect(A.sounds).toContain('uppercutFinal');
    expect(A.fights.flying(pa)?.final).toBe(true);
  });

  it('chains onto the uppercut finisher: a second, bigger launch from mid-air', async () => {
    const { A, B, pa, pb, step, ready } = await live();
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', UP(), false, undefined, { speed: 6 });
    expect(A.sounds).toContain('uppercutKO');
    expect(A.fights.flying(pa)?.final).toBe(false);
    expect(A.fights.finalOpen(pa)).toBe(true);
    step(0.4);
    const at = pa.pos.clone();
    expect(at.y).toBeGreaterThan(0.05);
    A.fights.deskPunch();
    expect(A.sounds).toContain('uppercutFinal');
    const fl = A.fights.flying(pa)!;
    expect(fl.final).toBe(true);
    expect(fl.dist).toBeCloseTo(2.5, 3);
    expect(B.fights.flying(pb)?.final).toBe(true);
    // It carries on from where they were (no jump), higher.
    step(0.05);
    expect(Math.abs(pa.pos.y - at.y)).toBeLessThan(0.1);
    step(1);
    expect(pa.pos.y).toBeGreaterThan(at.y);
    step(2.5);
    expect(A.fights.flying(pa)).toBeNull();
    // Further than either alone would have taken them.
    expect(pa.pos.z).toBeLessThan(at.z - 2.4);
    expect(pa.pos.y).toBe(0);
    expect(Math.hypot(pb.pos.x - pa.pos.x, pb.pos.z - pa.pos.z)).toBeLessThan(0.1);
  });

  it('a friend’s final uppercut on the guest you run: you decide, it flies away from them, they hear it in their ears', async () => {
    const { A, B, pa, pb, step, ready } = await live();
    ready(1);
    A.fights.hitPerson(pa, 1, 'head', STRAIGHT(), false, undefined, { speed: 6 });
    step(0.4);
    A.avatar.pos.set(1, 0, -1);
    B.haptics.length = 0;
    A.sounds.length = B.sounds.length = 0;
    const x0 = pa.pos.x;
    B.fights.hitPerson(pb, 1, 'head', new THREE.Vector3(-1.2, 3, 0), false, undefined, { speed: 6 });
    expect(A.fights.flying(pa)?.final).toBe(true);
    expect(B.fights.flying(pb)?.final).toBe(true);
    expect(B.sounds).toContain('local:uppercutFinal');
    expect(A.sounds).not.toContain('local:uppercutFinal');
    expect(A.sounds).toContain('uppercutFinal');
    expect(B.haptics).toContain(1);
    // Once.
    B.fights.hitPerson(pb, 1, 'head', new THREE.Vector3(-1.2, 3, 0), false, undefined, { speed: 6 });
    expect(count(A.sounds, 'uppercutFinal')).toBe(1);
    step(3);
    // (Away from B, who's off to the side: mostly -x.)
    expect(pa.pos.x - x0).toBeLessThan(-1.8);
    expect(pa.pos.x - x0).toBeGreaterThan(-2.05);
    expect(Math.abs(pb.pos.x - pa.pos.x)).toBeLessThan(0.1);
  });

  it('boxing: knocked out and caught going down: your avatar is launched on their screen, you hear it, your view never moves', async () => {
    const { A, B, step } = await live();
    const camA = still(A);
    for (let i = 0; i < 30 && !A.fights.you.out; i++) A.fights.you.hurt({ zone: 'head', power: 1 });
    expect(A.fights.you.out).toBe(true);
    // On B, A's avatar is going down: the window's open (a punch counts whatever the match says).
    expect(B.fights.finalOpenFor('A')).toBe(true);
    step(0.3);
    A.haptics.length = 0;
    // B's uppercut arrives (boxing.ts takeHit): A decides.
    expect(A.fights.finalOnMe({ id: 'B', name: 'B', person: A.avatar }, { x: 0, y: 3, z: 1 })).toBe(true);
    expect(A.fights.finalOnMe({ id: 'B', name: 'B', person: A.avatar }, { x: 0, y: 3, z: 1 })).toBe(false);
    expect(A.sounds).toContain('local:uppercutFinal');
    expect(A.haptics).toContain(1);
    // B threw it: in their ears, and the avatar flies back (away from B, +z).
    expect(B.sounds).toContain('uppercutFinal');
    expect(B.sounds).toContain('local:uppercutFinal');
    expect(B.fights.flying(B.avatar)?.final).toBe(true);
    expect(B.fights.finalOpenFor('A')).toBe(false);
    step(1);
    expect(B.avatar.flyOff!.y).toBeGreaterThan(0.2);
    step(2);
    expect(B.avatar.flyOff!.z).toBeCloseTo(2, 1);
    expect(B.avatar.flyOff!.y).toBe(0);
    expect(B.avatar.pos.z).toBe(0);
    same(A, camA);
  });

  it('boxing: too late (they’ve hit the floor), nothing', async () => {
    const { A, step } = await live();
    for (let i = 0; i < 30 && !A.fights.you.out; i++) A.fights.you.hurt({ zone: 'head', power: 1 });
    step(1.8);
    expect(A.fights.finalOnMe({ id: 'B', name: 'B', person: A.avatar }, { x: 0, y: 3, z: 1 })).toBe(false);
  });
});
