import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BAND, STAGE } from '../areas/pool';
import type { Person } from '../people';
import { BLACK_H, BLACK_L, BLACK_W, DIP, KEY_LAYOUT, LOW, WHITE_L, WHITE_W, isBlack } from '../pianokeys';
import type { Beat } from './beat';
import { GUITAR, KIT as KITN, PAD, PADS, PEDALS, RADIUS, flutter, wobble } from './bandhit';
import { guitarAt, newSpot, pushSpot, stepSpot, SPOT, type Spot } from './bandspot';
import { armTo, nudge } from './decks';
import { gripFingers, palmFrame, type PalmFrame } from './micgrip';
import { turnWorld } from './showanim';
import { DRUM, lastAt, strikeLift, type SongMaps } from './songmaps';

/**
 * Her band on the pool stage (all original characters): a keyboard player at
 * a two-tier synth rig stage left, a drummer at a kit on a riser at the back,
 * a guitarist stage right. While she's on they play the song as it sounds:
 * what they hit is read from the recording itself (songmaps.ts, worked out
 * when her set loads), so each stick comes down on its drum on the hit you hear:
 *
 * - the drummer, at a right-handed kit (bandhit.ts KIT): the sticks in his
 *   fists (fingers closed round them), arms crossed the way it's played: the
 *   right reaching over to the hi-hat on his left (the crash above it on the
 *   big drops), the left under it on the snare, both round the toms where
 *   the snare hits bunch up into a fill, the right foot on the kick pedal on
 *   each kick, the left keeping time on the hi-hat pedal; the cymbals he
 *   hits swing and the heads shiver;
 * - the keys player: the left hand pressing a new chord where the harmony
 *   changes (moving along the keys with it), the right playing the synths'
 *   own hits, each finger going down on its own and the keys under them with
 *   it, a sway with the phrase;
 * - the guitarist: her guitar on its strap over her left shoulder, the
 *   fretting hand round the neck sliding to each new note, the picking hand
 *   strumming at the strings, down and up, on the bass's notes, bobbing with
 *   the beat.
 *
 * Push any of them (bodies.ts says so: `shoved`) and they're off their spot
 * (bandspot.ts): a stumble aside, then they stand by; take the spot and the
 * instrument is yours (bandplay.ts plays it); leave, and a few seconds later
 * they walk back and play on. The guitar stays at the spot: on whoever has
 * it, else on its stand, where she picks it up again.
 *
 * Until the maps are in (a second or two), they play to the beat clock
 * instead. All of them breathe and nod between hits, and between her sets
 * they're on the stage, standing easy.
 *
 * Draws: the drum kit and keyboard rig and the guitar stand (one merged mesh,
 * vertex colours), the drum heads and cymbals (two instanced meshes: they
 * move when hit), the stage keyboard's 61 keys (two instanced meshes: they go
 * down), the guitar and its strap, the two sticks.
 */

type Part = { g: THREE.BufferGeometry; c: number };

function colored(parts: Part[]): THREE.BufferGeometry {
  const out = parts.map(({ g, c }) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
    const col = new THREE.Color(c);
    const a = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) a.set([col.r, col.g, col.b], i);
    n.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return n;
  });
  const g = mergeGeometries(out)!;
  out.forEach((p) => p.dispose());
  return g;
}

const cyl = (r: number, h: number, seg = 18) => new THREE.CylinderGeometry(r, r, h, seg);
const v3 = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);

/** Where the drummer's sticks land, in the kit's frame (drummer at the origin, facing +z, y up from the riser). */
const KIT = {
  snare: v3(KITN.snare),
  hat: v3(KITN.hat),
  tom1: v3(KITN.tom1),
  tom2: v3(KITN.tom2),
  floor: v3(KITN.floor),
  crash: v3(KITN.crash),
  ride: v3(KITN.ride),
};
/** The throne's height: a touch high (the kit is set up for standing players too). */
export const SEAT_Y = 0.56;
const UP = new THREE.Vector3(0, 1, 0);
/** Turns geometry built upright (its axis along y) to face along pad `pad`'s normal. */
const faceOf = (pad: number) => new THREE.Quaternion().setFromUnitVectors(UP, v3(PADS[pad].n));

/** The kit's heads (instanced, in this order) and cymbals (the hi-hat's top, the crash, the ride). */
const HEADS = [PAD.snare, PAD.tom1, PAD.tom2, PAD.floor] as const;
const CYMBALS = [PAD.hat, PAD.crash, PAD.ride] as const;
const HEAD_H = 0.006;

function drumKit(): THREE.BufferGeometry {
  const P: Part[] = [];
  const shell = 0x8a1c2c,
    chrome = 0xc8c8d0,
    head = 0xe8e4da,
    brass = 0xc9a24a,
    black = 0x121214;
  // Kick drum lying on its side, front head facing the crowd, and the pedals (kick: right foot; hi-hat: left).
  P.push({ g: cyl(0.27, 0.42, 24).rotateX(Math.PI / 2).translate(0, 0.27, 0.62), c: shell });
  P.push({ g: new THREE.CircleGeometry(0.255, 24).translate(0, 0.27, 0.835), c: head });
  P.push({ g: new THREE.CircleGeometry(0.1, 16).translate(0, 0.27, 0.837), c: 0xff3a6a });
  P.push({ g: new THREE.BoxGeometry(0.08, 0.02, 0.22).rotateX(-0.25).translate(PEDALS.kick.x, 0.05, PEDALS.kick.z - 0.06), c: chrome });
  P.push({ g: new THREE.BoxGeometry(0.08, 0.02, 0.22).rotateX(-0.25).translate(PEDALS.hat.x, 0.05, PEDALS.hat.z - 0.04), c: chrome });
  // The kick's spurs, and the tom mount on top of it.
  for (const sx of [-1, 1]) P.push({ g: cyl(0.008, 0.3, 6).rotateZ(sx * 0.6).translate(sx * 0.3, 0.1, 0.74), c: chrome });
  P.push({ g: cyl(0.014, 0.3, 8).translate(0, 0.66, 0.62), c: chrome });
  // A drum: its shell hanging below the head along the head's normal, a hoop, and a stand to the floor.
  const drum = (pad: number, r: number, h: number, stand = true) => {
    const at = v3(PADS[pad].c),
      q = faceOf(pad),
      n = v3(PADS[pad].n);
    const mid = at.clone().addScaledVector(n, -h / 2 - HEAD_H);
    P.push({ g: cyl(r, h).applyQuaternion(q).translate(mid.x, mid.y, mid.z), c: shell });
    const hoop = at.clone().addScaledVector(n, -0.008);
    P.push({ g: cyl(r * 1.02, 0.012).applyQuaternion(q).translate(hoop.x, hoop.y, hoop.z), c: chrome });
    const bottom = at.clone().addScaledVector(n, -h);
    if (stand) P.push({ g: cyl(0.012, bottom.y, 8).translate(bottom.x, bottom.y / 2, bottom.z), c: chrome });
    return bottom;
  };
  drum(PAD.snare, RADIUS.snare, 0.13);
  // The rack toms hang off the kick's mount: arms from the post to each.
  for (const pad of [PAD.tom1, PAD.tom2]) {
    const b = drum(pad, pad === PAD.tom1 ? RADIUS.tom1 : RADIUS.tom2, pad === PAD.tom1 ? 0.15 : 0.17, false);
    const from = new THREE.Vector3(0, 0.8, 0.62);
    const d = b.clone().sub(from);
    P.push({ g: cyl(0.01, d.length(), 6).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize())).translate((from.x + b.x) / 2, (from.y + b.y) / 2, (from.z + b.z) / 2), c: chrome });
  }
  // The floor tom on three legs.
  const fb = drum(PAD.floor, RADIUS.floor, 0.4, false);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.4;
    const lx = KIT.floor.x + Math.cos(a) * (RADIUS.floor + 0.02),
      lz = KIT.floor.z + Math.sin(a) * (RADIUS.floor + 0.02);
    P.push({ g: cyl(0.009, fb.y + 0.12, 6).translate(lx, (fb.y + 0.12) / 2, lz), c: chrome });
  }
  // Cymbal stands (the cymbals themselves are instanced: they swing), the hi-hat's bottom cymbal and rod.
  for (const at of [KIT.hat, KIT.crash, KIT.ride]) P.push({ g: cyl(0.01, at.y - 0.02, 8).translate(at.x, (at.y - 0.02) / 2, at.z), c: chrome });
  for (const at of [KIT.hat, KIT.crash, KIT.ride]) P.push({ g: new THREE.ConeGeometry(0.2, 0.12, 3, 1, true).translate(at.x, 0.06, at.z), c: chrome });
  P.push({ g: new THREE.CylinderGeometry(0.17, 0.026, 0.02, 24).applyQuaternion(faceOf(PAD.hat)).translate(KIT.hat.x, KIT.hat.y - 0.03, KIT.hat.z), c: brass });
  void head;
  // The throne.
  P.push({ g: cyl(0.17, 0.07).translate(0, SEAT_Y - 0.035, 0), c: black });
  P.push({ g: cyl(0.025, SEAT_Y - 0.07, 8).translate(0, (SEAT_Y - 0.07) / 2, 0), c: chrome });
  return colored(P);
}

/** The keyboard rig, its player at the origin facing +z: an X-stand, a weighted keyboard (its keys apart: they go down), a synth above it. */
export const KEYS_TOP = 0.98;
/** The stage keyboard's keys: C2 to C7 (61), its front edge this far in front of the player (m). */
export const STAGE_KEYS = { low: 36, high: 96, front: 0.29 };
/** Their centre in the grand's keyboard frame (pianokeys.ts), so its key finding works on these. */
export const STAGE_KEYS_X = (KEY_LAYOUT[STAGE_KEYS.low - LOW].x - WHITE_W / 2 + KEY_LAYOUT[STAGE_KEYS.high - LOW].x + WHITE_W / 2) / 2;
/** The key tops' height over the rig's floor. */
export const STAGE_KEYS_Y = KEYS_TOP + 0.024;

function keyboardRig(): THREE.BufferGeometry {
  const P: Part[] = [];
  const steel = 0x2a2a31,
    body = 0x18181d,
    white = 0xf0eee8,
    accent = 0xff4fa0;
  for (const s of [-1, 1]) {
    P.push({ g: new THREE.BoxGeometry(0.04, 1.2, 0.04).rotateZ(s * 0.62).translate(0, 0.46, 0.42), c: steel });
    P.push({ g: new THREE.BoxGeometry(0.04, 0.04, 0.4).translate(s * 0.34, 0.92, 0.42), c: steel });
  }
  P.push({ g: new THREE.BoxGeometry(1.04, 0.07, 0.32).translate(0, KEYS_TOP - 0.035, 0.44), c: body });
  // Cheeks either side of the keys, and the panel behind them.
  for (const s of [-1, 1]) P.push({ g: new THREE.BoxGeometry(0.08, 0.03, 0.17).translate(s * 0.475, KEYS_TOP + 0.015, 0.37), c: body });
  P.push({ g: new THREE.BoxGeometry(1.04, 0.03, 0.15).translate(0, KEYS_TOP + 0.015, 0.53), c: body });
  P.push({ g: new THREE.BoxGeometry(0.9, 0.012, 0.03).translate(0, KEYS_TOP + 0.032, 0.53), c: accent });
  // The synth on the upper tier.
  P.push({ g: new THREE.BoxGeometry(0.04, 0.32, 0.04).translate(-0.3, KEYS_TOP + 0.14, 0.56), c: steel });
  P.push({ g: new THREE.BoxGeometry(0.04, 0.32, 0.04).translate(0.3, KEYS_TOP + 0.14, 0.56), c: steel });
  P.push({ g: new THREE.BoxGeometry(0.8, 0.05, 0.22).rotateX(-0.35).translate(0, KEYS_TOP + 0.3, 0.58), c: body });
  P.push({ g: new THREE.BoxGeometry(0.66, 0.008, 0.08).rotateX(-0.35).translate(0, KEYS_TOP + 0.33, 0.55), c: white });
  return colored(P);
}

/** The electric guitar in bandhit.ts GUITAR's frame: the body's centre at the origin, the neck along +x, the strings' face toward +z. */
function guitar(): THREE.BufferGeometry {
  const P: Part[] = [];
  const shape = new THREE.Shape();
  // A double-cutaway body: two lobes, the upper horns reaching toward the neck.
  shape.moveTo(-0.24, 0);
  shape.bezierCurveTo(-0.24, 0.16, -0.08, 0.17, 0.0, 0.11);
  shape.bezierCurveTo(0.06, 0.08, 0.1, 0.13, 0.16, 0.09);
  shape.bezierCurveTo(0.12, 0.05, 0.11, 0.03, 0.13, 0.025);
  shape.lineTo(0.13, -0.025);
  shape.bezierCurveTo(0.1, -0.03, 0.12, -0.06, 0.14, -0.1);
  shape.bezierCurveTo(0.08, -0.14, 0.04, -0.09, 0.0, -0.12);
  shape.bezierCurveTo(-0.08, -0.17, -0.24, -0.16, -0.24, 0);
  P.push({ g: new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 10 }).translate(0, 0, -0.02), c: 0xb0182e });
  P.push({ g: new THREE.BoxGeometry(0.16, 0.1, 0.004).translate(-0.02, -0.035, 0.0245), c: 0xf0eee8 });
  // Pickups, the bridge, knobs.
  for (const x of [-0.13, 0.0]) P.push({ g: new THREE.BoxGeometry(0.02, 0.07, 0.008).translate(x, 0, 0.027), c: 0x101012 });
  P.push({ g: new THREE.BoxGeometry(0.025, 0.07, 0.01).translate(-0.17, 0, 0.026), c: 0xc8c8d0 });
  for (const [x, y] of [[-0.12, -0.09], [-0.06, -0.1], [-0.18, -0.07]]) P.push({ g: cyl(0.009, 0.012, 10).rotateX(Math.PI / 2).translate(x, y, 0.028), c: 0x202024 });
  // The neck, its fretboard (and frets), the headstock and its tuners.
  P.push({ g: new THREE.BoxGeometry(0.64, 0.048, 0.022).translate(0.47, 0, 0.012), c: 0xc8a070 });
  P.push({ g: new THREE.BoxGeometry(0.62, 0.05, 0.006).translate(0.48, 0, 0.025), c: 0x2a1a10 });
  for (let k = 1; k < 20; k++) {
    const x = GUITAR.neck.x1 - 0.62 * (1 - 2 ** (-k / 12)) * 1.3;
    if (x > 0.16) P.push({ g: new THREE.BoxGeometry(0.0015, 0.05, 0.002).translate(x, 0, 0.0285), c: 0xd8d8de });
  }
  P.push({ g: new THREE.BoxGeometry(0.17, 0.075, 0.016).translate(0.865, 0.008, 0.008), c: 0x101012 });
  for (let k = 0; k < 6; k++) P.push({ g: cyl(0.004, 0.02, 6).rotateX(Math.PI / 2).translate(0.81 + k * 0.022, 0.034, 0.016), c: 0xc8c8d0 });
  // Six strings, bridge to nut, where bandhit.ts's strumming has them.
  for (let k = 0; k < 6; k++) P.push({ g: new THREE.BoxGeometry(GUITAR.neck.x1 + 0.17, 0.0012 + (5 - k) * 0.0002, 0.0012).translate((GUITAR.neck.x1 - 0.17) / 2, GUITAR.string(k), 0.031), c: 0xd8d8de });
  // Strap buttons.
  P.push({ g: cyl(0.006, 0.01, 8).rotateZ(Math.PI / 2).translate(-0.245, 0, 0), c: 0xc8c8d0 });
  return colored(P);
}

/** The guitar's strap buttons (guitar frame): the tail, and the upper horn. */
const STRAP_TAIL = new THREE.Vector3(-0.245, 0, 0);
const STRAP_HORN = new THREE.Vector3(0.15, 0.1, 0);

/** A guitar stand: a tripod, a cradle for the body and a yoke for the neck. Its base at the origin, facing +z. */
function guitarStand(): THREE.BufferGeometry {
  const P: Part[] = [];
  const steel = 0x1c1c20,
    foam = 0x2a2a2e;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    P.push({ g: new THREE.BoxGeometry(0.018, 0.018, 0.3).translate(0, 0.01, 0.15).rotateY(a), c: steel });
  }
  P.push({ g: cyl(0.01, 0.95, 8).rotateX(-0.22).translate(0, 0.47, -0.1), c: steel });
  P.push({ g: new THREE.BoxGeometry(0.26, 0.02, 0.06).translate(0, 0.2, 0.06), c: foam });
  for (const s of [-1, 1]) P.push({ g: new THREE.BoxGeometry(0.02, 0.06, 0.06).translate(s * 0.12, 0.23, 0.06), c: foam });
  P.push({ g: new THREE.BoxGeometry(0.07, 0.03, 0.03).translate(0, 0.9, -0.2), c: foam });
  return colored(P);
}

/** The neck's angle up from level as it's played (radians). */
export const NECK_UP = 0.42;

/** The kit's pieces by DRUM id (songmaps.ts). */
const DRUMS = [KIT.snare, KIT.hat, KIT.tom1, KIT.tom2, KIT.floor, KIT.crash, KIT.ride];
export const STICK = 0.4;

/** The keys player's chord hand: thumb, middle and pinky down (index, middle, ring, pinky, thumb). */
const CHORD_HAND = Float32Array.from([0.35, 0.9, 0.35, 0.9, 0.8]);

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** The keys player's left-hand chords for a song: where the harmony changes, and each bar's downbeat. */
const chordHits = new WeakMap<SongMaps, Float32Array>();
function chordsOf(m: SongMaps): Float32Array {
  let c = chordHits.get(m);
  if (!c) {
    const t: number[] = [];
    for (let b = 0; b < m.chordChange.length; b++) if (m.chordChange[b] || b % 4 === 0) t.push(b * m.beat);
    chordHits.set(m, (c = Float32Array.from(t)));
  }
  return c;
}

/** Where each of them goes when they're off their spot (stage floor), and the way there (a step back off the kit first). */
const ASIDE: { x: number; z: number; via: { x: number; z: number } | null }[] = [
  { x: 40.28, z: -32.72, via: null },
  // (The drummer: back off the throne, round behind the ride, to his right: his left is the hi-hat's side.)
  { x: 42.15, z: -32.9, via: { x: 42.35, z: -34.0 } },
  { x: 46.3, z: -32.5, via: null },
];

export interface BandSpotInfo {
  /** Where the member stands (or sits) to play, and faces. */
  home: THREE.Vector3;
  yaw: number;
  role: 'keys' | 'drums' | 'bass';
}

export class Band {
  readonly root = new THREE.Group();
  /** The guitar (on her, on whoever has her spot, or on its stand). */
  readonly guitar: THREE.Mesh;
  private strap: THREE.InstancedMesh;
  private sticks: THREE.Mesh[] = [];
  private beat: Beat | null = null;
  /** 0..1: playing (eased: they start and stop on the beat, not with a jolt). */
  private play = 0;
  private live = false;
  /** Seconds into her song (-1: not in one), and its maps (null: not worked out yet). */
  private songT = -1;
  private maps: SongMaps | null = null;
  private time = 0;
  private fret = 0.42;
  private t = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private rh = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private left = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private pf: PalmFrame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
  /** The drummer's stick tips this frame: height over the drum they're on (m), and the song time (for the curious and the tests). */
  readonly strike = { t: -1, r: 0, l: 0, kick: 0 };
  /** Each member's spot (keys, drums, guitar: BAND's order), and who has it (bandplay.ts sets it each frame). */
  readonly spots: Spot[] = BAND.map(() => newSpot());
  readonly owners: string[] = BAND.map(() => '');
  readonly info: BandSpotInfo[];
  /** The guitar's place when a player has it (bandplay.ts sets it each frame), and its stand's. */
  readonly guitarOnPlayer = new THREE.Matrix4();
  guitarPlayer: Person | null = null;
  readonly standGuitar = new THREE.Matrix4();
  readonly standAt = new THREE.Vector3();
  /** The drum heads and cymbals: when each was last hit (s, band time) and how hard. */
  private padT = new Float32Array(8).fill(-9);
  private padV = new Float32Array(8);
  private padsMoving = true;
  private heads: THREE.InstancedMesh;
  private cymbals: THREE.InstancedMesh;
  private headBase: THREE.Matrix4[] = [];
  private cymBase: THREE.Matrix4[] = [];
  /** The kit's frame (world): drummer's home, facing +z. */
  readonly kitFrame = new THREE.Matrix4();
  /** The stage keyboard: its frame (world; pianokeys' keyboard frame), keys held down (counts per key), how far down. */
  readonly keyFrame = new THREE.Object3D();
  private keysW: THREE.InstancedMesh;
  private keysB: THREE.InstancedMesh;
  readonly keyHold = new Int16Array(STAGE_KEYS.high - STAGE_KEYS.low + 1);
  private keyDip = new Float32Array(STAGE_KEYS.high - STAGE_KEYS.low + 1);
  /** The keys under the keys player's hands (her own presses: the keys go down with her). */
  private npcKeys = new Int16Array(10).fill(-1);
  private lastR = -1;
  private lastL = -1;
  /** A cymbal or drum hit by the band's drummer (bandplay.ts hears about it for nothing but the curious). */
  onDrummerHit: ((pad: number) => void) | null = null;
  /** Hand-off of the hands' frames for the sticks: hidden when a player has the drums and their own sticks. */
  hideNpcSticks = false;

  constructor(
    scene: THREE.Scene,
    private people: (Person | null)[],
  ) {
    this.root.name = 'stage-band';
    scene.add(this.root);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35 });
    const geos: THREE.BufferGeometry[] = [];
    this.info = BAND.map((b) => ({ home: new THREE.Vector3(b.x, STAGE.y + b.riser, b.z), yaw: b.yaw, role: b.role }));
    for (const b of BAND) {
      const y = STAGE.y + b.riser;
      if (b.role === 'drums') {
        geos.push(drumKit().rotateY(b.yaw).translate(b.x, y, b.z));
        this.kitFrame.makeRotationY(b.yaw).setPosition(b.x, y, b.z);
      }
      if (b.role === 'keys') geos.push(keyboardRig().rotateY(b.yaw).translate(b.x, y, b.z));
      if (b.role === 'bass') {
        // Her guitar's stand: beside her and a step back, facing the crowd.
        const fx = Math.sin(b.yaw),
          fz = Math.cos(b.yaw);
        this.standAt.set(b.x - fz * 0.62 - fx * 0.12, STAGE.y, b.z + fx * 0.62 - fz * 0.12);
        geos.push(guitarStand().rotateY(b.yaw).translate(this.standAt.x, this.standAt.y, this.standAt.z));
        // The guitar on it: upright, leaning back into the yoke, its top to the crowd.
        const ax = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(fz, 0, -fx), -0.2);
        const az = new THREE.Vector3(fx, 0, fz).applyAxisAngle(new THREE.Vector3(fz, 0, -fx), -0.2);
        const ay = new THREE.Vector3().crossVectors(az, ax).normalize();
        const at = this.standAt.clone().addScaledVector(ax, 0.42).addScaledVector(az, 0.03);
        at.y = STAGE.y + 0.42;
        this.standGuitar.makeBasis(ax, ay, az).setPosition(at);
      }
    }
    const rigs = new THREE.Mesh(mergeGeometries(geos)!, mat);
    rigs.name = 'band-rigs';
    rigs.raycast = () => {};
    this.root.add(rigs);
    // The heads and the cymbals: each its own instance (they move when hit).
    const headMat = new THREE.MeshStandardMaterial({ color: 0xece8de, roughness: 0.7, metalness: 0 });
    const headGeo = new THREE.CylinderGeometry(1, 1, HEAD_H, 24).translate(0, -HEAD_H / 2, 0);
    this.heads = new THREE.InstancedMesh(headGeo, headMat, HEADS.length);
    this.heads.name = 'band-heads';
    const cymMat = new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.32, metalness: 0.85 });
    const cymGeo = new THREE.CylinderGeometry(0.15, 1, 0.02, 28).translate(0, -0.01, 0);
    this.cymbals = new THREE.InstancedMesh(cymGeo, cymMat, CYMBALS.length);
    this.cymbals.name = 'band-cymbals';
    for (const pad of HEADS) this.headBase.push(this.padBase(pad, PADS[pad].r * 0.98));
    for (const pad of CYMBALS) this.cymBase.push(this.padBase(pad, PADS[pad].r));
    for (const im of [this.heads, this.cymbals]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.raycast = () => {};
      im.frustumCulled = false;
      this.root.add(im);
    }
    this.animatePads(true);
    // The stage keyboard's keys (the grand's shapes, 61 of them).
    const kb = BAND.find((b) => b.role === 'keys')!;
    const kfx = Math.sin(kb.yaw),
      kfz = Math.cos(kb.yaw);
    this.keyFrame.position.set(kb.x + kfx * STAGE_KEYS.front, STAGE.y + kb.riser + STAGE_KEYS_Y, kb.z + kfz * STAGE_KEYS.front);
    this.keyFrame.rotation.y = kb.yaw + Math.PI;
    this.keyFrame.name = 'band-keyframe';
    this.root.add(this.keyFrame);
    const wg = new THREE.BoxGeometry(WHITE_W - 0.0011, 0.022, WHITE_L - 0.001).translate(0, -0.011, -WHITE_L / 2);
    const bg = new THREE.BoxGeometry(BLACK_W, 0.022, BLACK_L).translate(0, BLACK_H - 0.011, -WHITE_L + BLACK_L / 2);
    let nW = 0,
      nB = 0;
    for (let m = STAGE_KEYS.low; m <= STAGE_KEYS.high; m++) if (isBlack(m)) nB++;
    else nW++;
    this.keysW = new THREE.InstancedMesh(wg, new THREE.MeshStandardMaterial({ color: 0xf0eee8, roughness: 0.4 }), nW);
    this.keysB = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.25 }), nB);
    for (const im of [this.keysW, this.keysB]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.raycast = () => {};
      im.name = 'band-keys';
      this.keyFrame.add(im);
    }
    for (let m = STAGE_KEYS.low; m <= STAGE_KEYS.high; m++) this.placeKey(m);
    this.keysW.computeBoundingSphere();
    this.keysB.computeBoundingSphere();
    this.root.updateMatrixWorld(true);
    // The guitar, its strap (two straight runs: over the shoulder in front, round the back).
    this.guitar = new THREE.Mesh(guitar(), mat);
    this.guitar.name = 'band-guitar';
    this.guitar.matrixAutoUpdate = false;
    this.guitar.raycast = () => {};
    this.root.add(this.guitar);
    this.strap = new THREE.InstancedMesh(new THREE.BoxGeometry(0.045, 1, 0.006).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 0.8 }), 2);
    this.strap.name = 'band-strap';
    this.strap.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.strap.frustumCulled = false;
    this.strap.raycast = () => {};
    this.root.add(this.strap);
    // The drumsticks (hickory, a pale tip), placed each frame from the drummer's hands to where they strike.
    const stickGeo = colored([
      { g: new THREE.CylinderGeometry(0.0065, 0.0075, STICK, 6).translate(0, STICK / 2, 0), c: 0xc8a878 },
      { g: new THREE.SphereGeometry(0.009, 6, 4).translate(0, STICK, 0), c: 0xe8dcc0 },
    ]);
    for (let k = 0; k < 2; k++) {
      const st = new THREE.Mesh(stickGeo, mat);
      st.name = `band-stick-${k}`;
      st.matrixAutoUpdate = false;
      st.raycast = () => {};
      st.visible = false;
      this.root.add(st);
      this.sticks.push(st);
    }
    BAND.forEach((b, k) => {
      const p = people[k];
      if (!p) return;
      const home = this.info[k].home;
      if (b.role === 'drums') {
        p.seated = true;
        p.seatY = home.y + SEAT_Y;
      }
      p.onUpdate = (q, dt) => this.place(k, q, dt);
      p.onPose = (q) => this.pose(k, q);
    });
  }

  /** The stick geometry (bandplay.ts gives you a pair just like his). */
  get stickGeometry(): THREE.BufferGeometry {
    return this.sticks[0].geometry;
  }
  get material(): THREE.Material {
    return this.sticks[0].material as THREE.Material;
  }

  /** A head's or cymbal's matrix at rest: at its centre, facing along its normal, its radius `r`. */
  private padBase(pad: number, r: number): THREE.Matrix4 {
    const at = DRUMS[pad];
    return new THREE.Matrix4()
      .copy(this.kitFrame)
      .multiply(new THREE.Matrix4().makeTranslation(at.x, at.y, at.z))
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(faceOf(pad)))
      .multiply(new THREE.Matrix4().makeScale(r, 1, r));
  }

  /** A drum or cymbal was hit (by anyone): it swings / shivers. */
  hitPad(pad: number, vel: number) {
    if (pad < 0 || pad >= 7) return;
    this.padT[pad] = this.time;
    this.padV[pad] = Math.max(0.15, Math.min(1, vel));
    this.padsMoving = true;
  }

  /** How far a cymbal is swinging now (radians), for the tests and the curious. */
  swing(pad: number): number {
    return wobble(this.time - this.padT[pad], this.padV[pad]);
  }

  private animatePads(force = false) {
    if (!this.padsMoving && !force) return;
    let moving = false;
    for (let i = 0; i < HEADS.length; i++) {
      const pad = HEADS[i];
      const dt = this.time - this.padT[pad];
      const f = flutter(dt, this.padV[pad]);
      if (dt < 0.5) moving = true;
      this.m.copy(this.headBase[i]);
      // (Along the head's normal: its local y, scaled by 1.)
      if (f) this.m.multiply(this.m2.makeTranslation(0, f, 0));
      this.heads.setMatrixAt(i, this.m);
    }
    for (let i = 0; i < CYMBALS.length; i++) {
      const pad = CYMBALS[i];
      const dt = this.time - this.padT[pad];
      const a = wobble(dt, this.padV[pad]);
      if (dt < 4) moving = true;
      this.m.copy(this.cymBase[i]);
      if (a) this.m.multiply(this.m2.makeRotationX(a)).multiply(this.m2.makeRotationZ(a * 0.4 * Math.sin(dt * 5.1 + i)));
      this.cymbals.setMatrixAt(i, this.m);
    }
    this.heads.instanceMatrix.needsUpdate = true;
    this.cymbals.instanceMatrix.needsUpdate = true;
    this.padsMoving = moving;
  }

  /** Writes a stage key's instance matrix for its dip. */
  private placeKey(midi: number) {
    const key = KEY_LAYOUT[midi - LOW];
    const k = midi - STAGE_KEYS.low;
    const pivot = -0.42;
    const a = (this.keyDip[k] * DIP) / -pivot;
    this.m.makeTranslation(key.x - STAGE_KEYS_X, 0, pivot).multiply(this.m2.makeRotationX(a)).multiply(this.m2.makeTranslation(0, 0, -pivot));
    // Slots among this keyboard's own whites / blacks.
    let slot = 0;
    for (let m = STAGE_KEYS.low; m < midi; m++) if (isBlack(m) === key.black) slot++;
    (key.black ? this.keysB : this.keysW).setMatrixAt(slot, this.m);
  }

  /** A stage key held down (+1) or let go (-1) by anyone. */
  holdKey(midi: number, n: number): number {
    if (midi < STAGE_KEYS.low || midi > STAGE_KEYS.high) return 0;
    const k = midi - STAGE_KEYS.low;
    this.keyHold[k] = Math.max(0, this.keyHold[k] + n);
    return this.keyHold[k];
  }

  /** Bodies.ts: someone shoved one of them. True if it was a band member (they're off their spot). */
  shoved(p: Person, ux: number, uz: number): boolean {
    const k = this.people.indexOf(p);
    if (k < 0) return false;
    if (pushSpot(this.spots[k])) {
      this.pushDir[k * 2] = ux;
      this.pushDir[k * 2 + 1] = uz;
      this.from[k].copy(p.pos);
      p.seated = false;
      return true;
    }
    return false;
  }
  private pushDir = new Float32Array(6);
  private from = BAND.map(() => new THREE.Vector3());
  private walkTo = BAND.map(() => new THREE.Vector3());

  /** Their place this frame: at their instrument, stumbling or walking off it, standing by, walking back. */
  private place(k: number, q: Person, dt: number) {
    const s = this.spots[k];
    const info = this.info[k];
    const home = info.home;
    const wasPlaying = s.phase === 'playing';
    const atHome = Math.hypot(q.pos.x - home.x, q.pos.z - home.z) < 0.04;
    stepSpot(s, dt, this.owners[k], s.phase === 'return' && atHome);
    if (s.phase === 'playing') {
      // Shoved about while playing (or back home): at their instruments.
      q.pos.copy(home);
      q.yaw = q.homeYaw = info.yaw;
      q.moving = 0;
      if (info.role === 'drums') {
        q.seated = true;
        q.seatY = home.y + SEAT_Y;
      }
      if (!wasPlaying) q.gaspT = 0;
      return;
    }
    q.seated = false;
    const A = ASIDE[k];
    const target = this.walkTo[k];
    if (s.phase === 'leave' && s.shoved && s.t < 0.45 && info.role !== 'drums') {
      // The stumble: carried along the push, quickly at first.
      const u = smooth(s.t / 0.45);
      q.pos.set(this.from[k].x + this.pushDir[k * 2] * 0.35 * u, q.pos.y, this.from[k].z + this.pushDir[k * 2 + 1] * 0.35 * u);
      q.moving = 0;
      return;
    }
    if (s.phase === 'leave' || s.phase === 'aside') {
      // Out of the way: by the waypoint (a step back off the kit), then aside.
      const nearHome = Math.hypot(q.pos.x - home.x, q.pos.z - home.z) < 0.7;
      if (A.via && nearHome && Math.hypot(q.pos.x - A.x, q.pos.z - A.z) > 0.5) target.set(A.via.x, 0, A.via.z);
      else target.set(A.x, 0, A.z);
    } else {
      // Coming back: by the waypoint, then home.
      const farHome = Math.hypot(q.pos.x - home.x, q.pos.z - home.z) > 0.3;
      if (A.via && farHome && Math.hypot(q.pos.x - A.via.x, q.pos.z - A.via.z) > 0.08 && Math.hypot(q.pos.x - A.x, q.pos.z - A.z) < 0.6) target.set(A.via.x, 0, A.via.z);
      else target.set(home.x, 0, home.z);
    }
    const dx = target.x - q.pos.x,
      dz = target.z - q.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.02) {
      const step = Math.min(d, SPOT.walk * dt);
      q.pos.x += (dx / d) * step;
      q.pos.z += (dz / d) * step;
      q.yaw = Math.atan2(dx, dz);
      q.moving = 0.8;
    } else {
      q.pos.x = target.x;
      q.pos.z = target.z;
      q.moving = 0;
      // Standing by: watching whoever's at their instrument.
      if (s.phase === 'aside') q.yaw = Math.atan2(home.x - q.pos.x, home.z - q.pos.z);
      else if (target.x === home.x && target.z === home.z) q.yaw = info.yaw;
    }
    q.homeYaw = q.yaw;
    // On the riser near their spot, the stage floor away from it.
    const onRiser = Math.hypot(q.pos.x - home.x, q.pos.z - home.z) < 0.45;
    const gy = onRiser ? home.y : STAGE.y;
    q.pos.y += (gy - q.pos.y) * Math.min(1, dt * 8);
  }

  /**
   * One frame: the beat, whether she's on (they play) or not (they stand
   * easy), and where her song is (`songT` s in, -1 between songs) and its maps.
   */
  update(dt: number, b: Beat, live: boolean, songT = -1, maps: SongMaps | null = null) {
    this.beat = b;
    this.live = live;
    this.time += dt;
    this.dtGuess = Math.max(1e-3, dt);
    this.songT = songT;
    this.maps = songT >= 0 ? maps : null;
    if (maps) this.beatLen = maps.beat;
    this.play += ((live ? 1 : 0) - this.play) * Math.min(1, dt * 3);
    this.animatePads();
    // The keys go down fast and come up a little slower (hers and anyone's).
    let w = false,
      bl = false;
    for (let k = 0; k < this.keyHold.length; k++) {
      let held = this.keyHold[k] > 0;
      for (let j = 0; j < 10 && !held; j++) if (this.npcKeys[j] === k + STAGE_KEYS.low) held = true;
      const want = held ? 1 : 0;
      const cur = this.keyDip[k];
      if (cur === want) continue;
      const step = dt * (want > cur ? 40 : 22);
      this.keyDip[k] = want > cur ? Math.min(want, cur + step) : Math.max(want, cur - step);
      this.placeKey(k + STAGE_KEYS.low);
      if (isBlack(k + STAGE_KEYS.low)) bl = true;
      else w = true;
    }
    if (w) this.keysW.instanceMatrix.needsUpdate = true;
    if (bl) this.keysB.instanceMatrix.needsUpdate = true;
    // The guitar: on her (posed with her), on a player, or on its stand.
    const g = this.guitarWhere;
    if (g === 'stand') this.setGuitar(this.standGuitar, null);
    else if (g === 'player') this.setGuitar(this.guitarOnPlayer, this.guitarPlayer);
    // Nobody's drumming: the sticks lie across the snare.
    if (this.people[1] && this.spots[1].phase !== 'playing') this.sticksDown();
  }

  private setGuitar(m: THREE.Matrix4, wearer: Person | null) {
    this.guitar.matrix.copy(m);
    this.guitar.matrixWorldNeedsUpdate = true;
    this.guitar.visible = true;
    this.strapOn(wearer);
  }

  /** The strap: from the tail button up over the wearer's left shoulder, and down their back to the horn (hidden with nobody wearing it). */
  private strapOn(p: Person | null) {
    const sh = p?.rig?.bones.UpperArmL ?? p?.rig?.bones.ShoulderL;
    if (!p || !sh || p.culled) {
      this.strap.count = 0;
      return;
    }
    this.strap.count = 2;
    const shoulder = sh.getWorldPosition(this.t[0]);
    const fx = Math.sin(p.yaw),
      fz = Math.cos(p.yaw);
    // Toward the neck from the shoulder joint: where a strap sits.
    shoulder.y += 0.04;
    const tail = this.t[1].copy(STRAP_TAIL).applyMatrix4(this.guitar.matrix);
    const horn = this.t[2].copy(STRAP_HORN).applyMatrix4(this.guitar.matrix);
    const back = this.t[3].copy(shoulder).addScaledVector(this.fwd.set(fx, 0, fz), -0.13);
    back.y -= 0.05;
    this.strapRun(0, tail, shoulder);
    this.strapRun(1, back, horn);
    // (Round the back: from behind the shoulder down to the horn's button.)
    this.strap.instanceMatrix.needsUpdate = true;
  }

  private strapRun(i: number, a: THREE.Vector3, b: THREE.Vector3) {
    const dir = this.t[4].copy(b).sub(a);
    const len = dir.length();
    if (len < 1e-3) return;
    dir.divideScalar(len);
    this.q.setFromUnitVectors(this.up, dir);
    this.m.compose(a, this.q, this.t[5].set(1, len, 1));
    this.strap.setMatrixAt(i, this.m);
  }

  private pose(k: number, p: Person) {
    const rig = p.rig,
      b = this.beat;
    if (!rig || !b) return;
    const bones = rig.bones;
    const role = BAND[k].role;
    const playing = this.spots[k].phase === 'playing';
    const w = playing ? this.play : 0;
    const yaw = p.yaw;
    const fx = Math.sin(yaw),
      fz = Math.cos(yaw);
    // Their left (facing the crowd).
    const lx = fz,
      lz = -fx;
    const fwd = this.fwd.set(fx, 0, fz),
      left = this.left.set(lx, 0, lz);
    rig.root.updateMatrixWorld(true);
    // Breathing, always (a slow rise and fall of the chest), and a little sway of the head.
    turnWorld(bones.Chest, left, -0.025 * Math.sin(this.time * 1.8 + k * 2.1));
    turnWorld(bones.Neck, fwd, 0.03 * Math.sin(this.time * 0.7 + k));
    if (!playing) {
      // Off their spot: no instrument in their hands (the drummer keeps nothing; she's put the guitar down).
      if (role === 'keys') this.npcKeys.fill(-1);
      return;
    }
    const m = this.maps;
    const T = this.songT;
    if (role === 'drums') {
      if (w < 0.02) {
        this.restSticks(bones, fwd);
        return;
      }
      this.drums(k, p, b, m, T, w, fwd, left);
    } else if (role === 'keys') this.keys(p, b, m, T, w, fwd, left);
    else this.guitarist(p, b, m, T, w, fwd, left);
  }

  /** A point on the drum kit (its frame: KIT) for drummer `p`. */
  private kit(k: number, p: Person, v: THREE.Vector3, out: THREE.Vector3) {
    const lx = this.left.x,
      lz = this.left.z,
      fx = this.fwd.x,
      fz = this.fwd.z;
    return out.set(p.pos.x + v.x * lx + v.z * fx, BAND[k].riser + STAGE.y + v.y, p.pos.z + v.x * lz + v.z * fz);
  }

  private drums(k: number, p: Person, b: Beat, m: SongMaps | null, T: number, w: number, fwd: THREE.Vector3, left: THREE.Vector3) {
    const rig = p.rig!,
      bones = rig.bones,
      yaw = p.yaw,
      Tv = this.t;
    nudge(bones.Chest, 0.12 * w);
    if (m) {
      // The kick pedal: the right foot's toes come up between kicks and stamp down on each one;
      // the thigh lifts a touch with it (heel up), and the head nods on the kick.
      const kick = strikeLift(m.kick, T, 1, 0.35);
      this.strike.kick = kick;
      turnWorld(bones.UpperLegR, left, -0.07 * kick * w);
      turnWorld(bones.FootR, left, -0.32 * kick * w);
      // The hi-hat pedal: the left foot keeps time, heel rocking on each beat.
      const ph = ((T / m.beat) % 1 + 1) % 1;
      const hatFoot = Math.min(1, ph * 4) * (1 - ph);
      turnWorld(bones.UpperLegL, left, -0.03 * hatFoot * w);
      turnWorld(bones.FootL, left, -0.22 * hatFoot * w);
      const ki = lastAt(m.kick, T);
      const since = ki >= 0 ? T - m.kick[ki] : 9;
      turnWorld(bones.Head, left, 0.1 * Math.exp(-since * 7) * w);
    } else {
      bones.Head?.rotateX((0.06 + 0.1 * b.intensity * w) * Math.exp(-b.phase * 5));
      const pump = Math.exp(-b.phase * 6);
      turnWorld(bones.FootR, left, -0.3 * (1 - pump) * w);
      turnWorld(bones.FootL, left, -0.2 * Math.min(1, b.phase * 3) * (1 - b.phase) * w);
    }
    rig.root.updateMatrixWorld(true);
    const tipR = Tv[5],
      tipL = Tv[6];
    let R: THREE.Vector3, L: THREE.Vector3;
    if (m) {
      R = this.stickTo(k, p, m.rHits, m.rDrum, T, DRUM.hat, tipR, Tv[0]);
      this.strike.r = tipR.y - this.surface;
      L = this.stickTo(k, p, m.lHits, m.lDrum, T, DRUM.snare, tipL, Tv[1]);
      this.strike.l = tipL.y - this.surface;
      this.strike.t = T;
      // Each strike as it lands: the cymbal swings, the head shivers.
      const ri = lastAt(m.rHits, T),
        li = lastAt(m.lHits, T);
      if (ri !== this.lastR && ri >= 0 && T - m.rHits[ri] < 0.1) {
        this.hitPad(m.rDrum[ri], 0.75);
        this.onDrummerHit?.(m.rDrum[ri]);
      }
      if (li !== this.lastL && li >= 0 && T - m.lHits[li] < 0.1) {
        this.hitPad(m.lDrum[li], 0.7);
        this.onDrummerHit?.(m.lDrum[li]);
      }
      this.lastR = ri;
      this.lastL = li;
    } else {
      // No map yet: to the beat clock (the right on the hats' eighths, the left on the backbeat).
      const lift = (ph: number) => 0.13 * Math.min(1, ph * 3) * (1 - 0.35 * ph);
      const ph8 = (b.phase * 2) % 1;
      const crash = b.secBar === 0 && b.beatInBar === 0 && (b.section === 'drop' || b.part === 'chorus');
      this.kit(k, p, crash ? KIT.crash : KIT.hat, tipR).y += lift(ph8);
      this.kit(k, p, KIT.snare, tipL).y += b.beatInBar % 2 === 1 ? lift(b.phase) : 0.14;
      R = this.handFor(p, tipR, 0.4, Tv[0]);
      L = this.handFor(p, tipL, 0.4, Tv[1]);
      this.strike.t = -1;
    }
    // Coming in / stopping: hands over the snare.
    const rest = this.kit(k, p, KIT.snare, Tv[2]).setY(Tv[2].y + 0.25);
    R.lerp(rest, 1 - w);
    L.lerp(rest, 1 - w);
    armTo(bones, 'R', R, yaw, Tv[4], w);
    armTo(bones, 'L', L, yaw, Tv[4], w);
    // The sticks in his fists, from each grip to its tip (the tip on the drum at the hit).
    gripFingers(bones, 'R', 0.85);
    gripFingers(bones, 'L', 0.85);
    this.placeStick(0, bones, 'R', tipR);
    this.placeStick(1, bones, 'L', tipL);
  }
  private surface = 0;
  private beatLen = 0.5;

  /**
   * One stick's tip over a list of strikes (`hits`, on `drums`) at song time
   * `T`: on the drum at each strike, lifting off after it and coming down on
   * the next (moving over to the next drum while it's up). Returns where the
   * hand goes; the tip in `tip`.
   */
  private stickTo(k: number, p: Person, hits: Float32Array, drums: Uint8Array, T: number, idleDrum: number, tip: THREE.Vector3, hand: THREE.Vector3): THREE.Vector3 {
    const i = lastAt(hits, T);
    const d0 = i >= 0 ? drums[i] : idleDrum,
      d1 = i + 1 < hits.length ? drums[i + 1] : d0;
    const t0 = i >= 0 ? hits[i] : -Infinity,
      t1 = i + 1 < hits.length ? hits[i + 1] : Infinity;
    const u = Number.isFinite(t0) && Number.isFinite(t1) ? (T - t0) / Math.max(1e-3, t1 - t0) : 0;
    const a = this.kit(k, p, DRUMS[d0], this.t[3]);
    const bpos = this.kit(k, p, DRUMS[d1], this.t[4]);
    tip.copy(a).lerp(bpos, smooth((u - 0.1) / 0.55));
    this.surface = tip.y;
    const h = strikeLift(hits, T, 0.17, 0.1);
    // Up between hits it isn't still: the stick bobs with the beat (zero on the hits themselves).
    tip.y += h * (1 + 0.18 * Math.sin((T / this.beatLen) * Math.PI * 2 + k));

    return this.handFor(p, tip, h, hand);
  }

  /** Where a hand holds a stick to put its tip at `tip`, the stick `lift` up (the wrist snaps: the hand rises less). */
  private handFor(p: Person, tip: THREE.Vector3, lift: number, out: THREE.Vector3): THREE.Vector3 {
    const dx = tip.x - p.pos.x,
      dz = tip.z - p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // The stick runs back toward the body from its tip, sloping up to the hand.
    return out.set(tip.x - (dx / d) * 0.3, tip.y + 0.09 - lift * 0.55, tip.z - (dz / d) * 0.3);
  }

  /** A stick from the fist (its grip at the palm, where the fingers close) to its tip. */
  private placeStick(i: number, bones: Record<string, THREE.Object3D | undefined>, S: 'L' | 'R', tip: THREE.Vector3) {
    const st = this.sticks[i];
    if (this.hideNpcSticks) return void (st.visible = false);
    const f = palmFrame(bones, S, this.pf);
    const wrist = bones[`Wrist${S}`] ?? bones[`Hand${S}`];
    if (!f && !wrist) return void (st.visible = false);
    const grip = f ? this.rh.copy(f.pos) : wrist!.getWorldPosition(this.rh);
    this.stickBetween(st, grip, tip);
  }

  /** Places stick mesh `st` from a little behind `grip`, through it, to `tip`. */
  stickBetween(st: THREE.Object3D, grip: THREE.Vector3, tip: THREE.Vector3) {
    const dir = this.t[2].copy(tip).sub(grip);
    const len = dir.length();
    if (len < 1e-3) return void (st.visible = false);
    dir.divideScalar(len);
    const butt = this.t[3].copy(grip).addScaledVector(dir, -0.06);
    this.q.setFromUnitVectors(this.up, dir);
    this.m.compose(butt, this.q, this.t[4].set(1, (len + 0.06) / STICK, 1));
    st.matrix.copy(this.m);
    st.matrixWorldNeedsUpdate = true;
    st.visible = true;
  }

  /** Not playing: the sticks in his hands, tips down to the snare's rim. */
  private restSticks(bones: Record<string, THREE.Object3D | undefined>, fwd: THREE.Vector3) {
    for (let i = 0; i < 2; i++) {
      const S = i === 0 ? 'R' : 'L';
      const wr = bones[`Wrist${S}`] ?? bones[`Hand${S}`];
      if (!wr) continue;
      gripFingers(bones, S, 0.85);
      const tip = wr.getWorldPosition(this.t[5]).addScaledVector(fwd, 0.3);
      tip.y -= 0.2;
      this.placeStick(i, bones, S, tip);
    }
    this.strike.t = -1;
  }

  /** He's off his stool: the sticks lie crossed on the snare (or a player has them). */
  private sticksDown() {
    if (this.hideNpcSticks) {
      this.sticks[0].visible = this.sticks[1].visible = false;
      return;
    }
    const c = this.t[0].copy(KIT.snare).applyMatrix4(this.kitFrame);
    for (let i = 0; i < 2; i++) {
      const a = (i ? -1 : 1) * 0.35;
      const dx = Math.sin(a) * STICK * 0.5,
        dz = Math.cos(a) * STICK * 0.5;
      this.t[1].set(c.x - dx, c.y + 0.01, c.z - dz);
      this.t[6].set(c.x + dx, c.y + 0.01 + (i ? 0.012 : 0), c.z + dz);
      this.stickBetween(this.sticks[i], this.t[1], this.t[6]);
    }
  }

  private keys(p: Person, b: Beat, m: SongMaps | null, T: number, w: number, fwd: THREE.Vector3, left: THREE.Vector3) {
    const rig = p.rig!,
      bones = rig.bones,
      yaw = p.yaw,
      Tv = this.t;
    // A sway with the phrase (two bars side to side), a dip into each bar, a nod on the beat.
    const phrase = m ? T / (8 * m.beat) : b.beats / 8;
    turnWorld(bones.Torso ?? bones.Abdomen, fwd, 0.05 * Math.sin(phrase * Math.PI * 2) * (0.4 + 0.6 * w));
    bones.Head?.rotateX((0.05 + 0.08 * b.intensity * w) * Math.exp(-b.phase * 5));
    this.npcKeys.fill(-1);
    if (w < 0.02) return;
    nudge(bones.Chest, (0.16 + 0.04 * Math.exp(-((b.beats % 4) / 4) * 6)) * w);
    rig.root.updateMatrixWorld(true);
    const top = p.pos.y + STAGE_KEYS_Y;
    const keyAt = (across: number, depth: number, out: THREE.Vector3) => out.set(p.pos.x + across * left.x + depth * fwd.x, top + 0.012, p.pos.z + across * left.z + depth * fwd.z);
    let L: THREE.Vector3, R: THREE.Vector3;
    let pressL = 0,
      pressR = 0,
      acrossLv = 0.2,
      acrossRv = -0.14,
      seed = 0;
    if (m) {
      // Left hand: a chord where the harmony changes (and each bar), along the keys with its root.
      const ch = chordsOf(m);
      const li = lastAt(ch, T);
      const beatOf = (t: number) => Math.max(0, Math.min(m.chord.length - 1, Math.round(t / m.beat)));
      const acrossL = (j: number) => 0.08 + 0.22 * (m.chord[beatOf(j >= 0 && j < ch.length ? ch[j] : T)] / 11);
      const lu = li >= 0 && li + 1 < ch.length ? (T - ch[li]) / Math.max(1e-3, ch[li + 1] - ch[li]) : 0;
      acrossLv = acrossL(li) + (acrossL(li + 1) - acrossL(li)) * smooth((lu - 0.5) / 0.4);
      const liftL = strikeLift(ch, T, 0.04, 0.03);
      pressL = liftL < 0.012 ? 1 - liftL / 0.012 : 0;
      L = keyAt(acrossLv, 0.37, Tv[0]);
      L.y += 0.03 + liftL;
      // Right hand: the synths' own hits, wandering up and down the upper keys.
      const ri = lastAt(m.keys, T);
      seed = ri;
      const acrossR = (j: number) => -0.04 - 0.24 * ((((j * 5) % 7) + 7) % 7) / 6;
      const ru = ri >= 0 && ri + 1 < m.keys.length ? (T - m.keys[ri]) / Math.max(1e-3, m.keys[ri + 1] - m.keys[ri]) : 0;
      acrossRv = acrossR(ri) + (acrossR(ri + 1) - acrossR(ri)) * smooth((ru - 0.3) / 0.5);
      const liftR = strikeLift(m.keys, T, 0.035, 0.025);
      pressR = liftR < 0.01 ? 1 - liftR / 0.01 : 0;
      R = keyAt(acrossRv, 0.37, Tv[1]);
      R.y += 0.03 + liftR;
    } else {
      const press = Math.exp(-b.phase * 6);
      const run = 0.12 * Math.sin(b.beats * Math.PI * 0.5);
      acrossRv = -0.14 + run;
      pressL = press;
      pressR = Math.exp(-((b.phase * 2) % 1) * 6);
      seed = Math.floor(b.beats * 2);
      L = keyAt(acrossLv, 0.37, Tv[0]);
      L.y += 0.03 + 0.025 * (1 - pressL);
      R = keyAt(acrossRv, 0.37, Tv[1]);
      R.y += 0.03 + 0.02 * (1 - pressR);
    }
    armTo(bones, 'L', L, yaw, Tv[4], w);
    armTo(bones, 'R', R, yaw, Tv[4], w);
    // Her fingers: a chord's three (thumb, middle, pinky) on the left; the right's fingers in turn.
    const curlL = 0.25 + 0.35 * pressL;
    const step = ((seed % 4) + 4) % 4;
    gripFingers(bones, 'L', curlL, CHORD_HAND);
    this.per.fill(0.3);
    this.per[step === 3 ? 0 : step + 1] = 0.3 + 0.8 * pressR;
    this.per[4] = 0.4;
    gripFingers(bones, 'R', 0.6, this.per);
    // The keys under them go down: three for the chord, one under the right hand's finger.
    if (pressL > 0.4) {
      const root = this.keyUnder(acrossLv, left);
      this.npcKeys[0] = root;
      this.npcKeys[1] = root + 4;
      this.npcKeys[2] = root + 7;
    }
    if (pressR > 0.4) this.npcKeys[5] = this.keyUnder(acrossRv - 0.02 * step, left);
  }
  private per = new Float32Array(5);

  /** The stage key (MIDI) a hand `across` m to the player's left of the keyboard's middle is over. */
  private keyUnder(across: number, left: THREE.Vector3): number {
    void left;
    // Across to her left is down the keyboard (toward the low keys).
    const x = -across + STAGE_KEYS_X;
    let best = STAGE_KEYS.low,
      bd = Infinity;
    for (let m = STAGE_KEYS.low; m <= STAGE_KEYS.high; m++) {
      if (isBlack(m)) continue;
      const d = Math.abs(KEY_LAYOUT[m - LOW].x - x);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  private guitarist(p: Person, b: Beat, m: SongMaps | null, T: number, w: number, fwd: THREE.Vector3, left: THREE.Vector3) {
    const rig = p.rig!,
      bones = rig.bones,
      yaw = p.yaw,
      Tv = this.t;
    // A bob on the beat (knees), leaning into it with the song.
    rig.root.position.y -= Math.exp(-b.phase * 4) * 0.022 * w;
    turnWorld(bones.Abdomen ?? bones.Torso, left, (0.04 + 0.04 * b.intensity) * w * (0.6 + 0.4 * Math.exp(-b.phase * 4)));
    bones.Head?.rotateX((0.05 + 0.1 * b.intensity * w) * Math.exp(-b.phase * 5));
    rig.root.updateMatrixWorld(true);
    guitarFrame(p, rig.root.position.y, rig.root.scale.x, this.m, Tv);
    this.guitar.matrix.copy(this.m);
    this.guitar.matrixWorldNeedsUpdate = true;
    this.guitar.visible = true;
    const body = Tv[0],
      ax = Tv[1],
      ay = Tv[3],
      az = Tv[2];
    let fret: number, pl: number, dir: number;
    if (m) {
      // Fretting hand: to each new note's place on the neck (sliding there just before it's played).
      const i = lastAt(m.bass, T + 0.06);
      const note = i >= 0 ? m.bassNote[i] : 40;
      fret = 0.28 + 0.34 * ((((note - 28) % 12) + 12) % 12) / 11;
      // Picking hand: through the strings on each note, alternating down and up.
      pl = strikeLift(m.bass, T, 0.05, 0.025) * w;
      const j = lastAt(m.bass, T);
      dir = j % 2 === 0 ? 1 : -1;
    } else {
      fret = 0.36 + 0.12 * ((Math.floor(b.beats / 4) * 7) % 3) / 2;
      pl = (0.045 - Math.exp(-((b.phase * 2) % 1) * 7) * 0.045) * w;
      dir = Math.floor(b.beats * 2) % 2 === 0 ? 1 : -1;
    }
    this.fret += (fret - this.fret) * Math.min(1, this.dtGuess * 25);
    // The fretting hand round the neck (behind it, the thumb over the top), the picking hand at the strings.
    const Lh = Tv[4].copy(body).addScaledVector(ax, GUITAR.neck.x1 - this.fret * (GUITAR.neck.x1 - GUITAR.neck.x0) + 0.02).addScaledVector(az, -0.035).addScaledVector(ay, -0.03);
    const Rh = this.rh
      .copy(body)
      .addScaledVector(ax, -0.06)
      .addScaledVector(ay, 0.02 + dir * (0.04 - pl * 0.8))
      .addScaledVector(az, 0.07);
    armTo(bones, 'L', Lh, yaw, Tv[5], 1);
    armTo(bones, 'R', Rh, yaw, Tv[6], 1);
    gripFingers(bones, 'L', 0.55);
    gripFingers(bones, 'R', 0.7);
    this.strapOn(p);
    void fwd;
  }
  private dtGuess = 1 / 60;

  /** Where the guitar is now. */
  get guitarWhere(): 'member' | 'player' | 'stand' {
    return this.people[2] ? guitarAt(this.spots[2]) : this.owners[2] ? 'player' : 'stand';
  }

  /** For the curious (window.casino.party.band). */
  get now() {
    return {
      live: this.live,
      play: +this.play.toFixed(2),
      members: this.people.filter(Boolean).length,
      mapped: !!this.maps,
      strike: this.strike,
      spots: this.spots.map((s) => s.phase),
      owners: this.owners.slice(),
      guitar: this.guitarWhere,
    };
  }
}

/**
 * Where a guitar hangs on someone standing at `p` (its frame into `out`): the
 * body at their belly a little to their right, the neck up to their left, the
 * top facing the way they face. `tmp`[0..3] get the body's centre and the
 * frame's axes (x along the neck, z out of the top, y across the strings).
 */
export function guitarFrame(p: { pos: THREE.Vector3; yaw: number }, rootY: number, scale: number, out: THREE.Matrix4, tmp: THREE.Vector3[]) {
  const fx = Math.sin(p.yaw),
    fz = Math.cos(p.yaw);
  const lx = fz,
    lz = -fx;
  // Its back against their belly (about 0.13 m in front of the spine), a touch to their right.
  const body = tmp[0].set(p.pos.x + fx * 0.15 - lx * 0.07, rootY + 0.98 * scale, p.pos.z + fz * 0.15 - lz * 0.07);
  const ax = tmp[1].set(lx * Math.cos(NECK_UP), Math.sin(NECK_UP), lz * Math.cos(NECK_UP));
  const az = tmp[2].set(fx, 0, fz);
  const ay = tmp[3].crossVectors(az, ax).normalize();
  out.makeBasis(ax, ay, az).setPosition(body);
  return out;
}
