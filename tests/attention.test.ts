import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ATTEND, Attention, conversational, micLevel, VoiceOnset } from '../src/client/attention';
import { attend, eyeY, GAZE, gazeAngles, gazeTarget, turnBone, type Attender } from '../src/client/gaze';
import { NEAR, NearListen, type ListenerLike, type NearHit } from '../src/client/nearlisten';

const FRAME = 1 / 72;

/** `seconds` of frames at `level`. */
function run(o: VoiceOnset, seconds: number, level: number, echo = false): boolean {
  let on = false;
  for (let t = 0; t < seconds; t += FRAME) on = o.step(FRAME, level, echo);
  return on;
}

describe('your voice, held (attention.ts VoiceOnset)', () => {
  it('a short sound (a cough, a clap, a word shouted across the room) is not you talking', () => {
    const o = new VoiceOnset();
    expect(run(o, 0.15, 0.8)).toBe(false);
    expect(run(o, 0.5, 0)).toBe(false);
    expect(run(o, 0.2, 0.8)).toBe(false);
  });

  it('about a third of a second of voice is', () => {
    const o = new VoiceOnset();
    expect(run(o, 0.2, 0.5)).toBe(false);
    expect(run(o, 0.15, 0.5)).toBe(true);
    expect(ATTEND.onset).toBeGreaterThanOrEqual(0.25);
    expect(ATTEND.onset).toBeLessThanOrEqual(0.4);
  });

  it('the dips between words keep it going; a pause ends it', () => {
    const o = new VoiceOnset();
    let on = false;
    // Syllables: 120 ms of voice, 60 ms between.
    for (let i = 0; i < 4; i++) {
      run(o, 0.12, 0.5);
      on = run(o, 0.06, 0.02);
    }
    expect(on).toBe(true);
    expect(run(o, 0.4, 0)).toBe(false);
  });

  it('background noise below the voice level never counts', () => {
    const o = new VoiceOnset();
    expect(run(o, 3, ATTEND.level * 0.8)).toBe(false);
  });

  it('while the person you face is talking, it takes a clearly louder voice (theirs may come back through the mic)', () => {
    const o = new VoiceOnset();
    expect(run(o, 1, (ATTEND.level + ATTEND.echoLevel) / 2, true)).toBe(false);
    expect(run(o, 1, ATTEND.echoLevel + 0.1, true)).toBe(true);
  });

  it('the meter: silence is 0, a speaking level is above the threshold', () => {
    expect(micLevel(new Float32Array(512))).toBe(0);
    const loud = Float32Array.from({ length: 512 }, (_, i) => 0.1 * Math.sin(i / 3));
    expect(micLevel(loud)).toBeGreaterThan(ATTEND.level);
  });
});

interface P {
  name: string;
  performer: string | null;
  group: string | null;
  speaking: boolean;
}

function rig(addressed: () => P | null) {
  let t = 10;
  const cut: string[] = [];
  const attended: string[] = [];
  const a = new Attention<P>({
    addressee: addressed,
    speaking: (p) => p.speaking,
    interruptible: (p) => conversational(p, p.group),
    interrupt: (p) => {
      cut.push(p.name);
      p.speaking = false;
    },
    attend: (p) => attended.push(p.name),
    now: () => t,
  });
  const talk = (seconds: number, level: number) => {
    for (let s = 0; s < seconds; s += FRAME) {
      t += FRAME;
      a.update(FRAME, level);
    }
  };
  return { a, cut, attended, talk, tick: (s: number) => (t += s) };
}

describe('talking to someone cuts them off (attention.ts)', () => {
  const guest = (o: Partial<P> = {}): P => ({ name: 'guest', performer: null, group: 'near', speaking: true, ...o });

  it('your voice, held, at the person you face: they stop mid-line and look at you', () => {
    const g = guest();
    const r = rig(() => g);
    r.talk(0.2, 0.6);
    expect(r.cut).toEqual([]);
    r.talk(0.2, 0.6);
    expect(r.cut).toEqual(['guest']);
    expect(r.attended).toContain('guest');
    expect(r.a.talkingTo).toBe(g);
  });

  it('background noise or a blip: nobody is cut off', () => {
    const g = guest();
    const r = rig(() => g);
    r.talk(2, ATTEND.level * 0.7);
    r.talk(0.1, 0.9);
    r.talk(0.5, 0);
    expect(r.cut).toEqual([]);
    expect(g.speaking).toBe(true);
  });

  it('only the person you address: someone talking nearby that you are not facing keeps talking', () => {
    const g = guest();
    const r = rig(() => null);
    r.talk(1, 0.6);
    expect(r.cut).toEqual([]);
    expect(r.attended).toEqual([]);
    expect(g.speaking).toBe(true);
  });

  it('performers, the announcer, the MC, a dealer calling the game: never cut off', () => {
    expect(conversational({ performer: 'singer' }, null)).toBe(false);
    expect(conversational({ performer: 'dj' }, 'near')).toBe(false);
    expect(conversational({ performer: null, driven: true }, 'convo')).toBe(false);
    for (const g of ['announcer', 'mc', 'croupier', 'stickman', 'fight', 'me']) expect(conversational({ performer: null }, g)).toBe(false);
    for (const g of [null, '', 'convo', 'near', 'react', 'bartender', 'crew', 'valet']) expect(conversational({ performer: null }, g)).toBe(true);
    const nixie = guest({ name: 'nixie', performer: 'singer', group: null });
    const r = rig(() => nixie);
    r.talk(1, 0.7);
    expect(r.cut).toEqual([]);
    expect(nixie.speaking).toBe(true);
    // (She still looks at you.)
    expect(r.attended).toContain('nixie');
  });

  it('not again straight away: their answer to you isn\'t cut off by the end of your sentence', () => {
    const g = guest();
    const r = rig(() => g);
    r.talk(0.5, 0.7);
    expect(r.cut.length).toBe(1);
    g.speaking = true;
    r.talk(0.5, 0.7);
    expect(r.cut.length).toBe(1);
    r.talk(ATTEND.cool, 0);
    r.talk(0.6, 0.7);
    expect(r.cut.length).toBe(2);
  });

  it('a poke stops them at once (no voice needed); not when they are quiet', () => {
    const g = guest();
    const r = rig(() => null);
    expect(r.a.poke(g)).toBe(true);
    expect(r.cut).toEqual(['guest']);
    expect(r.a.poke(g)).toBe(false);
  });
});

describe('who they look at, and how (gaze.ts)', () => {
  const person = (o: Partial<Attender> = {}): Attender => ({ pos: { x: 0, y: 0, z: 0 }, seated: false, look: { height: 1.8 }, yaw: 0, attendUntil: 0, attendTo: null, ...o });
  const you = new THREE.Vector3(0, 1.7, 1.5);

  it('nobody while not attending; you when attending; a friend talking to them instead of you', () => {
    const p = person();
    const out = new THREE.Vector3();
    expect(gazeTarget(p, you, 5, out)).toBeNull();
    attend(p, 5, 3);
    expect(gazeTarget(p, you, 6, out)?.toArray()).toEqual(you.toArray());
    const friend = { pos: { x: 2, y: 0, z: 0 }, seated: false, look: { height: 1.6 } };
    attend(p, 6, 3, friend);
    const t = gazeTarget(p, you, 6.5, out)!;
    expect([t.x, t.z]).toEqual([2, 0]);
    expect(t.y).toBeCloseTo(eyeY(friend));
    // You talk to them again: back to you, at once.
    attend(p, 7, 3);
    expect(gazeTarget(p, you, 7.1, out)?.toArray()).toEqual(you.toArray());
    // ...and a few seconds later they ease back to what they were doing.
    expect(gazeTarget(p, you, 10.5, out)).toBeNull();
  });

  it('in front: the head alone; more than ~60° off: the upper body turns too', () => {
    const eye = { x: 0, y: 1.6, z: 0 };
    const ahead = gazeAngles(eye, { x: 0.5, y: 1.6, z: 1.5 }, 0);
    expect(ahead.torso).toBe(0);
    expect(ahead.head).toBeCloseTo(Math.atan2(0.5, 1.5));
    const side = gazeAngles(eye, { x: 1.5, y: 1.6, z: 0.2 }, 0);
    expect(side.torso).toBeGreaterThan(0.2);
    expect(side.torso).toBeLessThanOrEqual(GAZE.torsoMax);
    expect(side.head + side.torso).toBeCloseTo(Math.atan2(1.5, 0.2));
    const left = gazeAngles(eye, { x: -1.5, y: 1.6, z: 0.2 }, 0);
    expect(left.torso).toBeLessThan(-0.2);
  });

  it('eye height aware: a seated dealer looks up at you, a tall guest down at a short friend', () => {
    const seated = person({ seated: true });
    const tall = person({ look: { height: 1.95 } });
    const up = gazeAngles({ x: 0, y: eyeY(seated), z: 0 }, { x: 0, y: 1.7, z: 1 }, 0);
    expect(up.pitch).toBeGreaterThan(0.2);
    const down = gazeAngles({ x: 0, y: eyeY(tall), z: 0 }, { x: 0, y: 1.3, z: 0.8 }, 0);
    expect(down.pitch).toBeLessThan(-0.2);
  });

  it('the turn is quick (~0.3 s) and the ease back slower', () => {
    const settle = (rate: number) => 1 - Math.exp(-rate * 0.3);
    expect(settle(GAZE.turnRate)).toBeGreaterThan(0.9);
    expect(settle(GAZE.backRate)).toBeLessThan(0.7);
  });

  it('turns a bone in the world frame whatever its own axes are (the models differ)', () => {
    // A head bone under a parent tipped every which way (a model whose local axes aren't the world's).
    const body = new THREE.Object3D();
    body.rotation.y = 0.7;
    const neck = new THREE.Object3D();
    neck.rotation.set(1.1, -0.4, 2.3);
    const head = new THREE.Object3D();
    head.rotation.set(-0.9, 0.3, -2.0);
    body.add(neck);
    neck.add(head);
    body.updateMatrixWorld(true);
    const q0inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
    const fwdWorld = () => {
      body.updateMatrixWorld(true);
      // The direction that was the body's forward when we started, carried by the head's rotation.
      return new THREE.Vector3(Math.sin(0.7), 0, Math.cos(0.7)).applyQuaternion(q0inv).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
    };
    turnBone(head, 0.5, 0, 0.7);
    const f = fwdWorld();
    // Turned 0.5 rad about the world's up: still level, heading 0.7 + 0.5.
    expect(f.y).toBeCloseTo(0, 5);
    expect(Math.atan2(f.x, f.z)).toBeCloseTo(1.2, 5);
    // Looking up: the face tips up (not sideways), toward the same heading.
    head.rotation.set(-0.9, 0.3, -2.0);
    head.quaternion.setFromEuler(head.rotation);
    turnBone(head, 0, 0.3, 0.7);
    const u = fwdWorld();
    expect(u.y).toBeCloseTo(Math.sin(0.3), 5);
    expect(Math.atan2(u.x, u.z)).toBeCloseTo(0.7, 5);
  });
});

describe('cut off to listen: the proximity listener is ready for you (nearlisten.ts engage)', () => {
  it('their answer to what you say next is not held back by the line they were saying, and it counts as said to them', () => {
    let t = 100;
    const hits: NearHit[] = [];
    const person = { pos: { x: 0, z: -1.2 } };
    const idle: ListenerLike = { enabled: true, state: 'idle', listen: () => new Promise(() => {}), stop() {} };
    const n = new NearListen<{ pos: { x: number; z: number } }>({
      listener: idle,
      people: () => [person],
      eligible: () => true,
      feet: () => ({ x: 0, z: 0 }),
      forward: () => ({ x: 0, z: -1 }),
      voiceOn: () => true,
      micOk: () => true,
      busy: () => false,
      react: (_p, hit) => (hits.push(hit), true),
      now: () => t,
    });
    expect(n.addressee()).toBe(person);
    expect(n.heard('hey').did).toBe('react');
    t += 1;
    // Rate-limited normally...
    expect(n.heard('where is the bar').did).toBe('ignored');
    // ...but they stopped mid-line to listen to you.
    n.engage(person);
    expect(n.heard('the paint was dry already')).toEqual({ did: 'react', kind: 'ack' });
    expect(NEAR.addressRange).toBeLessThan(2);
  });

  it('nobody close and square on: no addressee', () => {
    const person = { pos: { x: 1.8, z: -0.5 } };
    const n = new NearListen<{ pos: { x: number; z: number } }>({
      listener: null,
      people: () => [person],
      eligible: () => true,
      feet: () => ({ x: 0, z: 0 }),
      forward: () => ({ x: 0, z: -1 }),
      voiceOn: () => true,
      micOk: () => true,
      busy: () => false,
      react: () => true,
      now: () => 0,
    });
    expect(n.addressee()).toBeNull();
  });
});

describe('gaze never spins (a bone nothing re-poses each frame)', () => {
  it('turning the same amount every frame holds still instead of adding up', async () => {
    const THREE = await import('three');
    const { turnBone } = await import('../src/client/gaze');
    const root = new THREE.Object3D();
    const spine = new THREE.Object3D();
    const head = new THREE.Object3D();
    root.add(spine);
    spine.add(head);
    root.updateMatrixWorld(true);
    for (let i = 0; i < 120; i++) {
      turnBone(spine, 0.4, 0, 0);
      turnBone(head, 0.5, 0.1, 0.4);
      root.updateMatrixWorld(true);
    }
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
    expect(Math.atan2(fwd.x, fwd.z)).toBeCloseTo(0.9, 2);
    // A re-posed bone (an animation wrote it) becomes the new base.
    spine.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.2);
    turnBone(spine, 0.4, 0, 0);
    const f2 = new THREE.Vector3(0, 0, 1).applyQuaternion(spine.quaternion);
    expect(Math.atan2(f2.x, f2.z)).toBeCloseTo(0.2, 2);
    // Back to no turn: the base pose again.
    for (let i = 0; i < 5; i++) turnBone(spine, 0, 0, 0);
    const f3 = new THREE.Vector3(0, 0, 1).applyQuaternion(spine.quaternion);
    expect(Math.atan2(f3.x, f3.z)).toBeCloseTo(-0.2, 2);
  });
});
