import * as THREE from 'three';
import { BAND } from '../areas/pool';
import type { Hands } from '../hands';
import type { Hud, Control } from '../hud';
import type { Interaction } from '../interaction';
import type { Person } from '../people';
import type { Player, Viewpoint } from '../player';
import { newFinger, stepFinger, typingNote, TYPING, type Finger, type FingerEvent } from '../pianokeys';
import { replyPrompt } from '../replyhud';
import type { Grabbable } from '../hands';
import { STICK_GRIP } from './bandpose';
import { newHeldStick, placeHeld, stickFromGrip, stickFromWrist, stickStates, tipOf, type HeldStick, type StickState } from './drumsticks';
import { STAGE_KEYS, STAGE_KEYS_X, guitarFrame, type Band } from './band';
import { chordFromId, chordId, chordName, chordOn, NUT_MUTE, neckChord, newFret, songKey, voicing, type Chord, type Fret, type Key } from './bandchords';
import { followYaw, guitarHold } from './guitarhold';
import { GUITAR, KIT, PAD, PADS, heightOver, newHit, newPick, newStriker, newStrum, neckPlace, radialOver, rebound, strike, strumStep, type Hit, type Strum } from './bandhit';
import { spotOpen, atSpot } from './bandspot';
import { BandSynth } from './bandsynth';
import { INST, drumCode, guitarCode, guitarForm, readDrum, readGuitar, readString, stringCode, type InstId } from '../net/bandwire';
import { barre, barreRoot, diatonic, fingerQuality, fretUnder, newPicked, newPicker, palmMuted, pickStep, qualityName, toDamp, type Quality } from './guitarplay';
import type { FingerPose } from '../fingers';
import type { SongMaps } from './songmaps';
import { keyAt } from '../pianokeys';

/**
 * Playing her band's instruments (party/band.ts draws them and the band;
 * bandhit.ts, bandchords.ts and bandspot.ts are the rules; bandsynth.ts the
 * sound). Walk up, push the player aside (a shove; on a screen a click) and
 * take their spot, and it's yours:
 *
 *  - Keys (like the grand piano: pianokeys.ts finds the key under each
 *    fingertip, as hard as it came down). VR: every fingertip with hand
 *    tracking, the index and thumb on controllers. Screen: A S D F… white,
 *    W E T Y U… black, Z / X octave, or click and tap the keys.
 *  - Drums. VR controllers: a stick in each hand (along the controller, the
 *    way you'd hold one), the trigger is the kick pedal, B / Y held opens the
 *    hi-hat (letting go closes it with the pedal's chick), a buzz in the hand
 *    on each hit; hand tracking: your hands hit the drums (index finger and
 *    palm), a pinch of the left hand kicks. A right-handed kit (bandhit.ts):
 *    the hi-hat and snare on your left, toms over the kick, floor tom and
 *    ride on your right. Hits are swept (a fast stick can't pass through a
 *    drum between frames), as loud and bright as the tip was fast into the
 *    head, a rimshot at the edge of a drum (a soft one a cross-stick click),
 *    the bell in the middle of the ride; the stick bounces off the head, the
 *    cymbals swing, the heads shiver; a hand on a cymbal chokes it. Screen,
 *    laid out as the kit is from the throne: Space kick, A hi-hat pedal, S
 *    hi-hat (Shift open), D snare (Shift rimshot), C sidestick, J K toms, L
 *    floor tom, E crash, O ride (Shift bell), or tap the drums.
 *  - Guitar. Push her aside and her guitar goes straight onto you, on its
 *    strap, as you take her spot, its back against your belly
 *    (guitarhold.ts): strum with your right hand across the strings over its
 *    body, your left hand on the neck decides what they play (bandchords.ts
 *    `fretting`): its place picks the chord (six in the song's key, nut to
 *    body) and how far up the neck it's voiced, a pinch (or the left
 *    trigger) adds the seventh, a hand resting at the nut mutes the strum;
 *    the chord shows by the headstock. No hand on the neck, the chord the
 *    band's playing. Step away and it goes
 *    back on its stand; she picks it up when she's back. Screen: 1-6 pick a
 *    chord (0 follows the band), Space or J strums down, K up.
 *
 * Touching any of them is played too, spot or not: a tap on a cymbal, a hand
 * on the keys, brushing her guitar's strings (the band's chord) while she plays.
 *
 * For the room (net/bandsync.ts): what you play goes out as small batched
 * events (`onEvent`), what friends play comes in (`remote`); who's at each
 * instrument rides in everyone's state (`seat`, claimed like net/claim.ts).
 */

export interface BandPlayDeps {
  band: Band;
  /** The band members (keys, drums, guitar), as BAND orders them. */
  people: (Person | null)[];
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  player: Player;
  hands: Hands;
  interaction: Interaction;
  listener: THREE.AudioListener;
  muted(): boolean;
  hud: Hud;
  /** Lighter on a headset: fewer voices. */
  light: boolean;
  haptic(side: 'left' | 'right', strength: number, ms: number): void;
  fingerPoses(): { l: FingerPose; r: FingerPose };
  gamepads(): { handedness: string; gamepad: Gamepad }[];
  /** Her song now: seconds into it (-1 between songs) and its maps. */
  song(): { t: number; maps: SongMaps | null };
}

const NAMES = ['keys', 'drums', 'guitar'] as const;

/**
 * The drums on a keyboard, laid out as the kit is from the throne: the
 * hi-hat (A its pedal, S the cymbals) and snare (D; C a sidestick) under the
 * left hand, the toms (J, K) and floor tom (L) under the right, the crash
 * (E) above the hat and the ride (O) above the floor tom, Space the kick.
 */
export const DRUM_KEYMAP: Record<string, { pad: number; alt?: boolean }> = {
  Space: { pad: PAD.kick },
  KeyA: { pad: PAD.hat, alt: true },
  KeyS: { pad: PAD.hat },
  KeyD: { pad: PAD.snare },
  KeyC: { pad: PAD.snare, alt: true },
  KeyJ: { pad: PAD.tom1 },
  KeyK: { pad: PAD.tom2 },
  KeyL: { pad: PAD.floor },
  KeyE: { pad: PAD.crash },
  KeyO: { pad: PAD.ride },
};
/** The on-screen drum buttons, left to right as the kit is from the throne. */
export const DRUM_BUTTONS = [
  { id: 'bdcrash', label: 'Crash', pad: PAD.crash, vel: 0.85 },
  { id: 'bdhat', label: 'Hi-hat', pad: PAD.hat, vel: 0.7 },
  { id: 'bdsnare', label: 'Snare', pad: PAD.snare, vel: 0.8 },
  { id: 'bdtom', label: 'Tom', pad: PAD.tom1, vel: 0.8 },
  { id: 'bdkick', label: 'Kick', pad: PAD.kick, vel: 0.85 },
  { id: 'bdfloor', label: 'Floor', pad: PAD.floor, vel: 0.8 },
  { id: 'bdride', label: 'Ride', pad: PAD.ride, vel: 0.75 },
] as const;
const WHO = ['the keys player', 'the drummer', 'the guitarist'];
const SIDES = ['left', 'right'] as const;
/** A controller hand round the guitar's neck (thumb, index, middle, ring, little: a barre's curl), laid flat on the strings, holding a pick. */
const CHORD_HAND: FingerPose = [0.45, 0.55, 0.72, 0.75, 0.68];
const FLAT_HAND: FingerPose = [0.3, 0.12, 0.12, 0.12, 0.12];
const PICK_HAND: FingerPose = [0.62, 0.55, 0.82, 0.86, 0.88];
/** Sat at the drums, the snare is this far under your eyes (m: a drummer's, on a throne). */
const SNARE_BELOW_EYES = 0.55;
/** Picked-up sticks go back on the snare when you're this far from the kit (m, your head). */
const STICK_FAR = 2.5;
/** Swept tests and fingertips only this close to an instrument (m, from your head). */
const NEAR = { keys: 1.5, drums: 2.2, guitar: 1.8 };

interface FriendSeat {
  person: Person | null;
  inst: number;
  g: number;
  seen: boolean;
}

export class BandPlay {
  readonly synth: BandSynth;
  /** Which instrument you're at (0 keys, 1 drums, 2 guitar; -1 none) and your claim's generation. */
  inst = -1;
  private gen = 0;
  selfId = 'me';
  private friends = new Map<string, FriendSeat>();
  /** Who has each instrument this frame ('' nobody). */
  readonly owner = ['', '', ''];
  private time = 0;
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private head = new THREE.Vector3();
  private feet = new THREE.Vector3();
  private inv = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private kitInv = new THREE.Matrix4();
  private kitAt = new THREE.Vector3();
  private keysInv = new THREE.Matrix4();
  private keysAt = new THREE.Vector3();
  // Drums.
  private sticks: THREE.Mesh[] = [];
  private stickStrikers = [newStriker(false), newStriker(false)];
  private handStrikers = [newStriker(true), newStriker(true), newStriker(true), newStriker(true)];
  private hit: Hit = newHit();
  private lastHit = [{ t: -9, pad: -1, vel: 0 }, { t: -9, pad: -1, vel: 0 }];
  private trig = [0, 0];
  private pinched = false;
  private choked = [false, false];
  private gripPos = [new THREE.Vector3(), new THREE.Vector3()];
  private tipPos = [new THREE.Vector3(), new THREE.Vector3()];
  // Fingertips.
  private tips = [Array.from({ length: 5 }, () => new THREE.Vector3()), Array.from({ length: 5 }, () => new THREE.Vector3())];
  private has = [[false, false, false, false, false], [false, false, false, false, false]];
  private fingers: Finger[] = Array.from({ length: 10 }, () => newFinger());
  private fev: FingerEvent = { on: -1, vel: 0, off: -1 };
  private keysHeld = new Map<number, number>();
  private octave = 4;
  private typed = new Map<string, number>();
  private pointers = new Map<number, number>();
  // Guitar.
  private picks = [newPick(), newPick()];
  private strum: Strum = newStrum();
  private bodyYaw = 0;
  private bodyYawSet = false;
  private chordPick = -1;
  private voices = new Int16Array(6);
  private keyCache = new WeakMap<SongMaps, Key>();
  private noMapKey: Key = { tonic: 9, minor: true };
  /** The chord your strums play now (for the hud and the tests), and how it's fretted. */
  chord: Chord = { root: 9, minor: true };
  readonly fret: Fret = newFret();
  private label: { sprite: THREE.Sprite; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; text: string } | null = null;
  private hold = guitarHold({ x: 0, y: 0, z: 0 }, 0);
  private hinted = -1;
  private proxies: THREE.Mesh[] = [];
  private zones: THREE.Mesh[] = [];
  readonly viewpoints: Viewpoint[];
  private friendSticks: THREE.Mesh[] = [];
  private ray = new THREE.Raycaster();
  /** What you play, for your friends (instrument, code, velocity 0..127). */
  onEvent: ((inst: InstId, a: number, v: number) => void) | null = null;
  /** Counters for the tests and the curious. */
  readonly stats = { hits: 0, keys: 0, strums: 0, kicks: 0, remote: 0, chokes: 0, lastVel: 0, lastPad: -1 };

  constructor(private d: BandPlayDeps) {
    const band = d.band;
    this.synth = new BandSynth(d.listener, { keys: band.keyFrame, drums: this.anchor(band.info[1].home, 0.7), guitar: band.guitar }, d.light);
    this.synth.muted = d.muted;
    band.kitFrame.decompose(this.kitAt, this.q, this.v);
    this.kitInv.copy(band.kitFrame).invert();
    band.keyFrame.updateMatrixWorld(true);
    this.keysInv.copy(band.keyFrame.matrixWorld).invert();
    band.keyFrame.getWorldPosition(this.keysAt);
    // Your sticks (and a friend's): the band's own stick.
    for (let k = 0; k < 4; k++) {
      const st = new THREE.Mesh(band.stickGeometry, band.material);
      st.name = k < 2 ? `my-stick-${k}` : `friend-stick-${k - 2}`;
      st.matrixAutoUpdate = false;
      st.visible = false;
      st.raycast = () => {};
      st.frustumCulled = false;
      band.root.add(st);
      (k < 2 ? this.sticks : this.friendSticks).push(st);
    }
    // Screens: taking a spot is a framed view of the instrument, the way you'd play it.
    this.viewpoints = band.info.map((info, k) => {
      const drums = k === 1;
      return {
        id: `band-${NAMES[k]}`,
        label: `Play the ${NAMES[k]}`,
        position: info.home.clone(),
        yaw: info.yaw + Math.PI,
        pitch: drums ? -0.5 : k === 0 ? -0.7 : -0.62,
        eye: drums ? 1.3 : 1.58,
        back: drums ? 0.35 : 0.3,
        portrait: { back: drums ? 1.0 : 0.85, eye: drums ? 1.6 : 1.78, pitch: -0.75 },
      } satisfies Viewpoint;
    });
    // Screens: push the player aside (and step into their place), or take a free spot.
    BAND.forEach((_b, k) => {
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 0.5), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.name = `band-push-${k}`;
      d.scene.add(proxy);
      this.proxies.push(proxy);
      d.interaction.register({
        object: proxy,
        label: `Push ${WHO[k]} aside and play`,
        enabled: () => !d.player.inXR && !!d.people[k] && d.band.spots[k].phase === 'playing' && !this.owner[k],
        onSelect: () => this.pushAndTake(k),
      });
      const zone = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
      zone.name = `band-spot-${k}`;
      zone.position.copy(band.info[k].home).setY(band.info[k].home.y + 0.6);
      d.scene.add(zone);
      this.zones.push(zone);
      d.interaction.register({
        object: zone,
        label: `Play the ${NAMES[k]}`,
        enabled: () => !d.player.inXR && spotOpen(d.band.spots[k]) && !this.owner[k] && this.inst !== k,
        onSelect: () => this.sit(k),
      });
    });
    this.registerSticks();
    this.listen();
  }

  private anchor(at: THREE.Vector3, up: number): THREE.Object3D {
    const o = new THREE.Object3D();
    o.position.copy(at).setY(at.y + up);
    this.d.band.root.add(o);
    return o;
  }

  // ---------------------------------------------------------------------------
  // Spots: taking one, leaving it, who has which.
  // ---------------------------------------------------------------------------

  /** Screens: push the member aside (away from you) and take their place. */
  pushAndTake(k: number) {
    const p = this.d.people[k];
    if (!p) return;
    const f = this.d.player.feet();
    let ux = p.pos.x - f.x,
      uz = p.pos.z - f.z;
    const l = Math.hypot(ux, uz) || 1;
    ux /= l;
    uz /= l;
    p.gaspT = Math.max(p.gaspT, 0.8);
    this.d.band.shoved(p, ux, uz);
    this.sit(k);
  }

  /** Take spot k: a framed view of it on a screen (in VR you walk into it). */
  sit(k: number) {
    const p = this.d.player;
    if (p.inXR) return;
    p.sit(this.viewpoints[k]);
  }

  /** Bodies.ts: someone was shoved; if it's a band member they're off their spot. */
  shoved(p: Person, ux: number, uz: number): boolean {
    return this.d.band.shoved(p, ux, uz);
  }

  /** A friend's seat at the band (from their state), each frame (net/bandsync.ts); `endFriends` drops those not seen. */
  friendSeat(id: string, person: Person | null, inst: number, g: number) {
    let f = this.friends.get(id);
    if (!f) this.friends.set(id, (f = { person, inst, g, seen: true }));
    f.person = person;
    f.inst = inst;
    f.g = g;
    f.seen = true;
  }

  endFriends() {
    for (const [id, f] of this.friends) {
      if (!f.seen) {
        this.friends.delete(id);
        this.dropFriend(id);
      } else f.seen = false;
    }
  }

  /** Your seat for your state: [instrument 1..3, generation], or undefined. */
  get seat(): number[] | undefined {
    return this.inst >= 0 ? [this.inst + 1, this.gen] : undefined;
  }

  private resolveOwners() {
    for (let k = 0; k < 3; k++) {
      // (bandspot.ts ownerOf, without the list: the highest generation, then the lowest id.)
      let id = this.inst === k ? this.selfId : '',
        g = this.inst === k ? this.gen : -1;
      for (const [fid, f] of this.friends) if (f.inst === k + 1 && (f.g > g || (f.g === g && fid < id))) (id = fid), (g = f.g);
      this.owner[k] = id;
      // Ours, to the band: '' nobody, the id of whoever has it.
      this.d.band.owners[k] = this.owner[k];
    }
  }

  private maxGen(k: number) {
    let g = 0;
    for (const f of this.friends.values()) if (f.inst === k + 1) g = Math.max(g, f.g);
    return g;
  }

  private take(k: number) {
    if (this.inst === k) return;
    this.leave();
    this.inst = k;
    this.gen = this.maxGen(k) + 1;
    this.d.hud.toast(k === 2 ? 'The guitar’s yours: strum over its body; your left hand on the neck picks the chord (further up, higher; at the nut, muted; pinch or trigger for a 7th)' : `You took over the ${NAMES[k]}`, 'info');
  }

  private leave() {
    if (this.inst < 0) return;
    this.allOff();
    this.inst = -1;
  }

  /** Are you at instrument k right now? */
  mine(k: number) {
    return this.inst === k && this.owner[k] === this.selfId;
  }

  /** On a screen, sat at one of the band's spots (its controls show): which, or -1. */
  get screenSpot(): number {
    const id = this.d.player.seated?.id;
    return id === 'band-keys' ? 0 : id === 'band-drums' ? 1 : id === 'band-guitar' ? 2 : -1;
  }

  private spots(dt: number) {
    const { player, band } = this.d;
    const f = this.feet.copy(player.feet());
    // Taking a spot: in VR stand in it once they're off it; on a screen, sit at it.
    let want = -1;
    if (player.inXR) {
      for (let k = 0; k < 3; k++) {
        const h = band.info[k].home;
        const open = spotOpen(band.spots[k]) || !this.d.people[k];
        if (atSpot(f.x, f.z, h.x, h.z, this.inst === k) && (open || this.inst === k) && (!this.owner[k] || this.owner[k] === this.selfId)) want = k;
      }
    } else want = this.screenSpot;
    if (want >= 0 && !spotOpen(band.spots[want]) && this.d.people[want] && this.inst !== want) want = -1;
    if (want !== this.inst) {
      if (want >= 0) this.take(want);
      else this.leave();
    }
    this.resolveOwners();
    // A friend won it (they took it first, or at the same time with the lower id): it's theirs.
    if (this.inst >= 0 && this.owner[this.inst] !== this.selfId) {
      const k = this.inst;
      this.leave();
      this.d.hud.toast(`Someone's already on the ${NAMES[k]}`, 'info');
      if (player.seated?.id === `band-${NAMES[k]}`) player.stand();
      this.resolveOwners();
    }
    // The hint, once per spot taken (screens).
    if (this.inst >= 0 && this.hinted !== this.inst && !player.inXR) {
      this.hinted = this.inst;
      this.d.hud.toast(
        [
          'Keys: A S D F G H J K L white · W E T Y U O P black · Z / X octave · or click the keys · Esc to step away',
          'Drums: Space kick · A hat pedal · S hi-hat (Shift open) · D snare (Shift rimshot) · C sidestick · J K toms · L floor · E crash · O ride (Shift bell) · or tap the drums · Esc to step away',
          'Guitar: 1-6 pick a chord (0 follows the band) · Space or J strums down, K up · or click across the strings · Esc to step away',
        ][this.inst],
        'info',
      );
    }
    if (this.inst < 0) this.hinted = -1;
    void dt;
  }

  // ---------------------------------------------------------------------------
  // Every frame.
  // ---------------------------------------------------------------------------

  update(dt: number) {
    this.time += dt;
    const { player, band, camera } = this.d;
    camera.getWorldPosition(this.head);
    band.viewer.copy(this.head);
    const near = this.head.distanceTo(this.kitAt) < 14;
    if (near) {
      this.synth.prepare();
      this.synth.step();
    }
    this.spots(dt);
    // Proxies follow the members (screens: click to push).
    for (let k = 0; k < 3; k++) {
      const p = this.d.people[k];
      if (p) this.proxies[k].position.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
    }
    const song = this.d.song();
    const key = this.keyOf(song.maps);
    // The guitar notes of this key's chords, made ahead of the first strum.
    if (near && this.time % 1 < dt) for (let i = 0; i < 6; i++) this.synth.wantNotes(voicing(neckChord(i / 6 + 0.01, key, this.aheadChord), this.voices) as Int16Array);
    // Drums.
    const xr = player.inXR;
    const nearKit = this.head.distanceTo(this.kitAt) < NEAR.drums;
    const myDrums = this.mine(1);
    if (xr && nearKit) this.drumsVR(dt, myDrums);
    else this.liftDrums();
    this.seatHeight(dt, xr && myDrums);
    // (A friend at the drums has the band's sticks in their hands; yours are drawn here, and the snare keeps what's left.)
    band.hideNpcSticks = !!this.owner[1] && this.owner[1] !== this.selfId;
    void myDrums;
    // Keys: fingertips (anyone's touch plays; the keys are the band's).
    if (xr && this.head.distanceTo(this.keysAt) < NEAR.keys) this.keysVR(dt);
    else this.liftKeys();
    // Guitar.
    this.guitarUpdate(dt, song, key);
    // Friends at the drums: sticks in their hands.
    this.friendDrums();
  }

  /**
   * VR at the drums: you're sat at the kit (on its throne), the kit at a
   * drummer's height for you whether you're standing or sitting for real: the
   * world comes up (or you come down) so the snare is `SNARE_BELOW_EYES` under
   * your eyes. Measured when you sit, and again if you change posture (stand
   * up or sit down for real) for more than a moment (as at the piano).
   */
  private seatHeight(dt: number, on: boolean) {
    const p = this.d.player;
    if (!on) {
      if (!this.dropping) return;
      this.headRef = -1;
      this.dropWant = 0;
    } else {
      this.dropping = true;
      const eyes = p.headUp;
      if (this.headRef < 0 || Math.abs(eyes - this.headRef) < 0.2) {
        if (this.headRef < 0) this.headRef = eyes;
        this.headOff = 0;
      } else if ((this.headOff += dt) > 1.5) this.headRef = eyes;
      this.dropWant = THREE.MathUtils.clamp(this.headRef - (KIT.snare.y + SNARE_BELOW_EYES), 0, 0.7);
    }
    p.seatDrop += (this.dropWant - p.seatDrop) * Math.min(1, dt * 3);
    if (Math.abs(p.seatDrop) < 1e-4) {
      p.seatDrop = 0;
      if (!on) this.dropping = false;
    }
  }
  private dropping = false;
  private dropWant = 0;
  private headRef = -1;
  private headOff = 0;

  private keyOf(m: SongMaps | null): Key {
    if (!m) return this.noMapKey;
    let k = this.keyCache.get(m);
    if (!k) {
      k = songKey(m);
      this.keyCache.set(m, k);
      this.noMapKey = k;
    }
    return k;
  }

  /** The chord the band's playing now (its strongest note's chord in the key). */
  private bandChord(song: { t: number; maps: SongMaps | null }, key: Key, out: Chord): Chord {
    const m = song.maps;
    if (!m || song.t < 0) {
      out.root = key.tonic;
      out.minor = key.minor;
      return out;
    }
    const b = Math.max(0, Math.min(m.chord.length - 1, Math.floor(song.t / m.beat)));
    return chordOn(m.chord[b], key, out);
  }
  private brushChord: Chord = { root: 0, minor: false };
  private aheadChord: Chord = { root: 0, minor: false };

  // ---------------------------------------------------------------------------
  // Drums.
  // ---------------------------------------------------------------------------

  /**
   * The sticks: who holds them (drumsticks.ts stickStates) and where they are in
   * your hands this frame (`held`, false where there's none). Sitting at the
   * drums puts one in each hand; walking off puts them back on the snare; off
   * the throne you can pick them up off the snare (a grab) and play with them.
   */
  private sticksVR(mine: boolean): void {
    const { hands } = this.d;
    for (let s = 0; s < 2; s++) {
      const side = SIDES[s];
      const h = hands.handFor(side);
      const live = !!h && h.ctrl.userData.connected !== false && (hands.tracked(side) || (!h.ctrl.userData.isHand && h.grip.visible));
      this.handLive[s] = live;
      this.handBusy[s] = !!h && !!h.held && h.held !== this.stickGrab;
    }
    const far = this.head.distanceTo(this.kitAt) > STICK_FAR;
    const was0 = this.stickState[0],
      was1 = this.stickState[1];
    stickStates(this.stickState, { atDrums: mine, hand: this.handLive, busy: this.handBusy, far }, this.stickState);
    // A picked-up stick put down (walked off with, the hand lost): out of the hand too.
    for (let s = 0; s < 2; s++) {
      const was = s ? was1 : was0;
      if (was === 'picked' && this.stickState[s] === 'down') {
        const h = this.grabbedBy[s];
        if (h && h.held === this.stickGrab) hands.empty(h);
        this.grabbedBy[s] = null;
      }
    }
    for (let s = 0; s < 2; s++) {
      this.holding[s] = false;
      if (this.stickState[s] === 'down') continue;
      const side = SIDES[s];
      const hs = this.heldStick[s];
      if (hands.trackedWrist(side, this.wp, this.wq)) stickFromWrist(this.wp, this.wq, side, hs);
      else {
        const h = hands.handFor(side);
        if (!h || !h.grip.visible) continue;
        h.grip.updateMatrixWorld(true);
        h.grip.matrixWorld.decompose(this.wp, this.wq, this.v2);
        stickFromGrip(this.wp, this.wq, hs);
      }
      this.holding[s] = true;
    }
    this.d.band.sticksTaken = (this.stickState[0] !== 'down' ? 1 : 0) + (this.stickState[1] !== 'down' ? 1 : 0);
    hands.gripping.left = this.holding[0];
    hands.gripping.right = this.holding[1];
  }
  private stickState: StickState[] = ['down', 'down'];
  private heldStick: HeldStick[] = [newHeldStick(), newHeldStick()];
  private holding = [false, false];
  private handLive = [false, false];
  private handBusy = [false, false];
  private grabbedBy: (import('../hands').Hand | null)[] = [null, null];
  private wp = new THREE.Vector3();
  private wq = new THREE.Quaternion();
  private stickGrab!: Grabbable;

  /** How many sticks lie on the snare for you to pick up (none while someone's drumming with them). */
  private sticksFree(): number {
    const band = this.d.band;
    if (this.d.people[1] && band.spots[1].phase === 'playing') return 0;
    if (this.owner[1] && this.owner[1] !== this.selfId) return 0;
    return 2 - band.sticksTaken;
  }

  /** The drumsticks lying on the snare, to pick up. */
  private registerSticks() {
    const at = new THREE.Vector3();
    this.stickGrab = this.d.hands.register({
      at: () => at.set(0.17, 0.72, 0.45).applyMatrix4(this.d.band.kitFrame),
      radius: 0.2,
      enabled: () => this.d.player.inXR && this.sticksFree() > 0,
      grab: (hand) => {
        const s = hand.ctrl.userData.handedness === 'left' ? 0 : 1;
        if (this.stickState[s] !== 'down' || this.sticksFree() <= 0) return null;
        this.stickState[s] = 'picked';
        this.grabbedBy[s] = hand;
        this.d.hud.toast('A drumstick: play the drums with it (or sit on the throne and they’re in both hands)', 'info');
        return 'drag';
      },
      release: (hand) => {
        const s = hand.ctrl.userData.handedness === 'left' ? 0 : 1;
        // (At the drums it stays in your hand: you're playing.)
        if (this.stickState[s] === 'picked') this.stickState[s] = this.mine(1) ? 'auto' : 'down';
        this.grabbedBy[s] = null;
      },
    });
  }

  private drumsVR(dt: number, mine: boolean) {
    const pads = this.gamepads();
    this.sticksVR(mine);
    for (let s = 0; s < 2; s++) {
      const side = SIDES[s];
      const st = this.sticks[s];
      const present = this.holding[s];
      if (present) {
        // The stick's tip, swept through the kit since last frame.
        const tip = tipOf(this.heldStick[s], this.tipPos[s]);
        this.gripPos[s].copy(this.heldStick[s].fulcrum);
        const k = this.v.copy(tip).applyMatrix4(this.kitInv);
        const h = strike(this.stickStrikers[s], true, k.x, k.y, k.z, dt, this.time, this.hit);
        if (h.pad >= 0) this.onHit(h, side, true);
        // Shown: held on the head it's pushed into, and a little bounce after each hit.
        this.showStick(s, st, k);
      } else {
        strike(this.stickStrikers[s], false, 0, 0, 0, dt, this.time, this.hit);
        st.visible = false;
      }
      // Hands (no stick in them): the index fingertip and the palm.
      const hand = this.d.hands.handFor(side);
      const tips = this.tips[s],
        has = this.has[s];
      const src = present ? null : this.d.hands.fingertips(side, tips, has);
      const tip = this.handStrikers[s * 2],
        palm = this.handStrikers[s * 2 + 1];
      if (src && has[1]) {
        const k = this.v.copy(tips[1]).applyMatrix4(this.kitInv);
        const h = strike(tip, true, k.x, k.y, k.z, dt, this.time, this.hit);
        if (h.pad >= 0) this.onHit(h, side, src === 'ctrl');
      } else strike(tip, false, 0, 0, 0, dt, this.time, this.hit);
      if (!present && hand && this.d.hands.palmPos(hand, this.v2)) {
        const k = this.v.copy(this.v2).applyMatrix4(this.kitInv);
        const h = strike(palm, true, k.x, k.y, k.z, dt, this.time, this.hit);
        if (h.pad >= 0) this.onHit(h, side, src === 'ctrl');
        this.chokeCheck(s, k);
      } else {
        strike(palm, false, 0, 0, 0, dt, this.time, this.hit);
        this.choked[s] = false;
      }
    }
    if (!mine) return;
    // The kick pedal: either trigger (as hard as it's squeezed in); hand tracking: a pinch of the left hand.
    let open = false;
    for (const g of pads) {
      const s = g.handedness === 'left' ? 0 : 1;
      const v = g.gamepad.buttons[0]?.value ?? 0;
      if (v > 0.55 && this.trig[s] <= 0.55) this.kick(Math.min(1, 0.35 + (v - this.trig[s]) * 1.6), g.handedness as 'left' | 'right');
      this.trig[s] = v;
      if (!replyPrompt.busy() && g.gamepad.buttons[5]?.pressed) open = true;
    }
    // Letting the hi-hat close (it was open): the pedal's chick, and the open hat stops.
    if (this.hatOpen && !open) this.hatPedal(0.5);
    this.hatOpen = open;
    if (this.d.hands.tracked('left') && this.d.hands.fingertips('left', this.tips[0], this.has[0]) && this.has[0][0] && this.has[0][1]) {
      const pinch = this.tips[0][0].distanceTo(this.tips[0][1]) < 0.025;
      if (pinch && !this.pinched) this.kick(0.8, null);
      this.pinched = pinch;
    }
  }
  private hatOpen = false;

  private gamepads() {
    return this.d.gamepads();
  }

  private showStick(s: number, st: THREE.Mesh, k: THREE.Vector3) {
    const last = this.lastHit[s];
    // Under a head it's over (pushed through it): the tip stays on the surface.
    for (const p of PADS) {
      if (p.id === PAD.kick) continue;
      const h = heightOver(p, k.x, k.y, k.z);
      if (h < 0 && h > -0.08 && radialOver(p, k.x, k.y, k.z) < p.r) {
        k.x -= p.n.x * h;
        k.y -= p.n.y * h;
        k.z -= p.n.z * h;
        break;
      }
    }
    const b = rebound(this.time - last.t, last.vel);
    if (b > 0 && last.pad >= 0) {
      const p = PADS[last.pad];
      k.x += p.n.x * b;
      k.y += p.n.y * b;
      k.z += p.n.z * b;
    }
    const tip = k.applyMatrix4(this.d.band.kitFrame);
    // (Its full length from the hand, turned to the tip: never stretched.)
    const hs = this.shown;
    hs.fulcrum.copy(this.gripPos[s]);
    hs.dir.copy(tip).sub(hs.fulcrum).normalize();
    placeHeld(st, hs);
  }
  private shown = newHeldStick();

  private chokeCheck(s: number, k: THREE.Vector3) {
    let on = false;
    for (const p of PADS) {
      if (p.kind === 'drum') continue;
      const h = heightOver(p, k.x, k.y, k.z);
      if (Math.abs(h) < 0.05 && radialOver(p, k.x, k.y, k.z) < p.r + 0.02 && radialOver(p, k.x, k.y, k.z) > p.r * 0.45) {
        on = true;
        if (!this.choked[s]) this.choke(p.id, true);
      }
    }
    this.choked[s] = on;
  }

  private onHit(h: Hit, side: 'left' | 'right' | null, buzz: boolean) {
    const rim = h.pad === PAD.hat ? this.hatOpen : h.rim;
    this.synth.drum(h.pad, h.vel, rim);
    this.d.band.hitPad(h.pad, h.vel);
    if (side && buzz) this.d.haptic(side, 0.15 + 0.75 * h.vel, 18 + Math.round(30 * h.vel));
    if (side) {
      const s = side === 'left' ? 0 : 1;
      this.lastHit[s].t = this.time;
      this.lastHit[s].pad = h.pad;
      this.lastHit[s].vel = h.vel;
    }
    this.stats.hits++;
    this.stats.lastVel = h.vel;
    this.stats.lastPad = h.pad;
    this.onEvent?.(INST.drums, drumCode(h.pad, rim, false), Math.max(1, Math.round(h.vel * 127)));
  }

  /** The hi-hat pedal pressed down: the cymbals close with a chick (an open hat stops ringing). */
  hatPedal(vel: number) {
    this.synth.drum(PAD.hat, vel, false, 0, true);
    this.d.band.hitPad(PAD.hat, vel * 0.4);
    this.stats.hits++;
    this.onEvent?.(INST.drums, drumCode(PAD.hat, false, false, true), Math.max(1, Math.round(vel * 127)));
  }

  /** A sidestick: the stick laid across the snare, its butt clicking on the rim. */
  sidestick(vel: number) {
    this.synth.drum(PAD.snare, vel, false, 0, true);
    this.d.band.hitPad(PAD.snare, vel * 0.3);
    this.stats.hits++;
    this.onEvent?.(INST.drums, drumCode(PAD.snare, false, false, true), Math.max(1, Math.round(vel * 127)));
  }

  private kick(vel: number, side: 'left' | 'right' | null) {
    this.synth.drum(PAD.kick, vel);
    if (side) this.d.haptic(side, 0.3 + 0.5 * vel, 30);
    this.stats.kicks++;
    this.onEvent?.(INST.drums, drumCode(PAD.kick, false, false), Math.max(1, Math.round(vel * 127)));
  }

  private choke(pad: number, send: boolean) {
    this.synth.choke(pad);
    this.stats.chokes++;
    if (send) this.onEvent?.(INST.drums, drumCode(pad, false, true), 0);
  }

  private liftDrums() {
    for (const s of this.stickStrikers) s.has = false;
    for (const s of this.handStrikers) s.has = false;
    if (this.sticks[0].visible || this.sticks[1].visible) this.sticks[0].visible = this.sticks[1].visible = false;
    // Out of reach of the kit (or out of VR): any stick in your hand goes back on the snare.
    if (this.stickState[0] !== 'down' || this.stickState[1] !== 'down') {
      for (let s = 0; s < 2; s++) {
        const h = this.grabbedBy[s];
        if (h && h.held === this.stickGrab) this.d.hands.empty(h);
        this.grabbedBy[s] = null;
        this.stickState[s] = 'down';
      }
      this.d.band.sticksTaken = 0;
      this.d.hands.gripping.left = this.d.hands.gripping.right = false;
    }
  }

  /** A screen's drum hit: by key or tap. */
  playDrum(pad: number, vel = 0.8, rim = false) {
    if (pad === PAD.kick) return this.kick(vel, null);
    this.hit.pad = pad;
    this.hit.vel = vel;
    this.hit.rim = rim;
    this.hatOpen = pad === PAD.hat && rim;
    this.onHit(this.hit, null, false);
  }

  /** Friends at the drums: a stick in each of their avatar's fists. */
  private friendDrums() {
    const o = this.owner[1];
    const f = o && o !== this.selfId ? this.friends.get(o) : undefined;
    const rig = f?.person?.rig;
    if (!rig || f?.person?.culled) {
      if (this.friendSticks[0].visible || this.friendSticks[1].visible) this.friendSticks[0].visible = this.friendSticks[1].visible = false;
      return;
    }
    for (let i = 0; i < 2; i++) {
      const S = i ? 'L' : 'R';
      const frame = this.palm(rig.bones, S);
      if (!frame) {
        this.friendSticks[i].visible = false;
        continue;
      }
      // In the fist as a drummer holds one (as the band's drummer does: bandpose.ts STICK_GRIP): across the
      // palm from its heel, out between thumb and index, ahead of the knuckles.
      const hs = this.shown;
      hs.fulcrum.copy(frame.pos);
      hs.dir.copy(frame.across).multiplyScalar(Math.cos(STICK_GRIP.across)).addScaledVector(frame.fwd, Math.sin(STICK_GRIP.across)).normalize();
      placeHeld(this.friendSticks[i], hs);
    }
  }

  private pf = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), across: new THREE.Vector3(), palm: new THREE.Vector3() };
  private palm(b: Record<string, THREE.Object3D | undefined>, S: 'L' | 'R') {
    const wrist = b[`Wrist${S}`],
      mid = b[`Middle2${S}`],
      idx = b[`Index2${S}`],
      pinky = b[`Pinky2${S}`];
    if (!wrist || !mid || !idx || !pinky) return null;
    const o = this.pf;
    const w = o.pos.setFromMatrixPosition(wrist.matrixWorld);
    o.fwd.setFromMatrixPosition(mid.matrixWorld).sub(w);
    const len = o.fwd.length();
    if (len < 1e-5) return null;
    o.fwd.divideScalar(len);
    o.across.setFromMatrixPosition(idx.matrixWorld).sub(this.v.setFromMatrixPosition(pinky.matrixWorld));
    o.across.addScaledVector(o.fwd, -o.across.dot(o.fwd)).normalize();
    o.pos.addScaledVector(o.fwd, len * 0.86);
    return o;
  }

  // ---------------------------------------------------------------------------
  // Keys.
  // ---------------------------------------------------------------------------

  private keysVR(dt: number) {
    const { hands } = this.d;
    const poses = this.d.fingerPoses();
    for (let s = 0; s < 2; s++) {
      const side = SIDES[s];
      let busy = false;
      for (const h of hands.hands) if (h.ctrl.userData.handedness === side && (h.held || h.carried)) busy = true;
      // (A stick in the hand plays the drums, not the keys.)
      if (this.mine(1) && this.sticks[s].visible) busy = true;
      const tips = this.tips[s],
        has = this.has[s];
      const src = busy ? null : hands.fingertips(side, tips, has);
      const pose = side === 'left' ? poses.l : poses.r;
      for (let i = 0; i < 5; i++) {
        const f = s * 5 + i;
        let present = !!src && has[i];
        if (present && src === 'ctrl' && i >= 2 && pose[i] > 0.3) present = false;
        if (present && src === 'ctrl' && i === 0 && pose[0] > 0.5) present = false;
        let x = 0,
          y = 0,
          dd = 0;
        if (present) {
          const t = this.v.copy(tips[i]).applyMatrix4(this.keysInv);
          // (Into the grand's keyboard frame: its key finding works on these 61.)
          x = t.x + STAGE_KEYS_X;
          y = t.y;
          dd = -t.z;
        }
        const ev = stepFinger(this.fingers[f], present, x, y, dd, dt, this.fev);
        if (ev.off >= 0) this.keyUp(ev.off);
        if (ev.on >= 0) {
          if (this.keyDown(ev.on, ev.vel) && src === 'ctrl') this.d.haptic(side, 0.1 + 0.45 * ev.vel, 20);
        }
      }
    }
  }

  private liftKeys() {
    for (const f of this.fingers) {
      if (f.key < 0 && !f.has) continue;
      const ev = stepFinger(f, false, 0, 0, 0, 0, this.fev);
      if (ev.off >= 0) this.keyUp(ev.off);
    }
  }

  /** A stage key played here (any fingertip, typing, a tap). False if it's off this keyboard. */
  keyDown(midi: number, vel: number): boolean {
    if (midi < STAGE_KEYS.low || midi > STAGE_KEYS.high) return false;
    this.keysHeld.set(midi, (this.keysHeld.get(midi) ?? 0) + 1);
    this.d.band.holdKey(midi, 1);
    this.synth.keyOn(midi, vel);
    this.stats.keys++;
    this.onEvent?.(INST.keys, midi, Math.max(1, Math.round(vel * 127)));
    return true;
  }

  keyUp(midi: number) {
    const n = this.keysHeld.get(midi) ?? 0;
    if (n <= 0) return;
    if (n === 1) this.keysHeld.delete(midi);
    else this.keysHeld.set(midi, n - 1);
    if (this.d.band.holdKey(midi, -1) === 0) this.synth.keyOff(midi);
    this.onEvent?.(INST.keys, midi, 0);
  }

  // ---------------------------------------------------------------------------
  // Guitar.
  // ---------------------------------------------------------------------------

  private guitarUpdate(dt: number, song: { t: number; maps: SongMaps | null }, key: Key) {
    const { band, player } = this.d;
    const o = this.owner[2];
    band.guitarPlayer = null;
    if (this.label && o !== this.selfId) this.label.sprite.visible = false;
    if (o) {
      if (o === this.selfId) this.myGuitar(dt, song, key);
      else {
        const f = this.friends.get(o);
        const p = f?.person;
        if (p) {
          const rig = p.rig;
          guitarFrame(p, rig ? rig.root.position.y : p.pos.y, rig ? rig.root.scale.x : 1, band.guitarOnPlayer, this.gt);
          band.guitarPlayer = p;
        }
      }
      if (o !== this.selfId) {
        this.letGoGuitar();
        this.brush(dt, song, key);
      }
      return;
    }
    this.bodyYawSet = false;
    this.letGoGuitar();
    // On her or on its stand: brushing its strings plays them.
    if (player.inXR) this.brush(dt, song, key);
  }
  private gt = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  /** The guitar on you: hung against your body (under your head, facing your way: guitarhold.ts), played with your hands. */
  private myGuitar(dt: number, song: { t: number; maps: SongMaps | null }, key: Key) {
    const { band, player, camera } = this.d;
    camera.getWorldDirection(this.v);
    const yawNow = Math.atan2(this.v.x, this.v.z);
    const xr = player.inXR;
    // The body turns slowly after the head, toward where the hands are (a glance at the neck doesn't swing the guitar).
    if (!this.bodyYawSet) {
      this.bodyYaw = yawNow;
      this.bodyYawSet = true;
    } else this.bodyYaw = followYaw(this.bodyYaw, yawNow, xr ? this.handsYaw() : null, dt);
    if (xr) {
      const h = guitarHold(this.head, this.bodyYaw, this.hold);
      this.gt[1].set(h.ax.x, h.ax.y, h.ax.z);
      this.gt[3].set(h.ay.x, h.ay.y, h.ay.z);
      this.gt[2].set(h.az.x, h.az.y, h.az.z);
      band.guitarOnPlayer.makeBasis(this.gt[1], this.gt[3], this.gt[2]).setPosition(h.pos.x, h.pos.y, h.pos.z);
    } else {
      // On a screen: in front of you, below the view (you're looking down at it).
      const fx = Math.sin(this.bodyYaw),
        fz = Math.cos(this.bodyYaw);
      const at = this.v2.set(this.head.x + fx * 0.34 + fz * 0.06, this.head.y - 0.5, this.head.z + fz * 0.34 - fx * 0.06);
      const lx = fz,
        lz = -fx;
      const ax = this.gt[1].set(lx * Math.cos(0.3), Math.sin(0.3), lz * Math.cos(0.3));
      const az = this.gt[2].set(fx * 0.55, 0.83, fz * 0.55).normalize();
      const ay = this.gt[3].crossVectors(az, ax).normalize();
      az.crossVectors(ax, ay).normalize();
      band.guitarOnPlayer.makeBasis(ax, ay, az).setPosition(at);
      this.showLabel();
      return;
    }
    this.inv.copy(band.guitarOnPlayer).invert();
    // The fretting hand: the fret under the index finger, the chord the fingers (or the key) make there.
    this.fretHand(key);
    this.showLabel();
    // The picking hand: the pick (between thumb and index) through the strings; a palm by the bridge mutes.
    this.pickMine(dt);
  }

  /**
   * The fretting hand on the neck (guitarplay.ts): where the index finger is
   * along it is the fret (a barre chord there, its root on the low E); the
   * kind from the fingers pressed (hand tracking) or the song's key, the
   * trigger adding the seventh; a flat hand on the strings mutes them; no
   * hand on the neck and the open strings ring. Strings whose fretting
   * changes stop ringing. Sets `notes` (MIDI per string, -1 unplayed) and
   * the label's chord.
   */
  private fretHand(key: Key) {
    const hands = this.d.hands;
    const left = hands.handFor('left');
    const tracked = hands.tracked('left');
    let on = false,
      x = 0,
      py = 0,
      pz = 0;
    // The palm and the index fingertip, in the guitar's frame: on the neck if either is.
    if (left && hands.palmPos(left, this.v)) {
      this.v.applyMatrix4(this.inv);
      if (neckPlace(this.v.x, this.v.y, this.v.z) >= 0) {
        on = true;
        x = this.v.x + 0.03;
        py = this.v.y;
        pz = this.v.z;
      }
    }
    if (hands.fingertips('left', this.tips[0], this.has[0]) && this.has[0][1]) {
      this.v2.copy(this.tips[0][1]).applyMatrix4(this.inv);
      if (neckPlace(this.v2.x, this.v2.y, this.v2.z) >= 0) {
        if (!on) {
          py = this.v2.y;
          pz = this.v2.z;
        }
        on = true;
        x = this.v2.x;
      }
    }
    const f = this.fret;
    const notes = this.notes;
    let label = 'open';
    if (!on) {
      for (let k = 0; k < 6; k++) notes[k] = GUITAR.open[k];
      f.muted = false;
      f.position = 0;
      f.seventh = false;
    } else {
      const fret = fretUnder(x);
      const root = barreRoot(fret);
      const fq = tracked ? fingerQuality(this.d.fingerPoses().l) : null;
      const seventh = this.squeezing();
      let q: Quality = fq && fq !== 'flat' ? fq : diatonic(root, key);
      if (seventh && q === 'maj') q = '7';
      else if (seventh && q === 'min') q = 'm7';
      barre(fret, q, notes);
      f.muted = fq === 'flat' || (!tracked && fret === 0 && GUITAR.neck.x1 - x < 0.03 && neckPlace(x, py, pz) < NUT_MUTE);
      f.position = fret;
      f.seventh = q === '7' || q === 'm7';
      f.chord.root = root;
      f.chord.minor = q === 'min' || q === 'm7';
      this.chord.root = root;
      this.chord.minor = f.chord.minor;
      label = f.muted ? 'muted' : `${qualityName(root, q)}${fret > 0 ? ` · ${fret}fr` : ''}`;
    }
    this.labelText = label;
    // Strings whose fretting changed (moved, lifted) stop ringing.
    const stop = toDamp(this.prevNotes, notes, this.ringing);
    if (stop) for (let k = 0; k < 6; k++) if (stop & (1 << k)) this.stopString(k, true);
    // A flat hand laid on the strings stops them all.
    if (f.muted) for (let k = 0; k < 6; k++) if (this.ringing[k] >= 0) this.stopString(k, true);
    for (let k = 0; k < 6; k++) this.prevNotes[k] = notes[k];
    // A controller's hand: drawn round the neck (near your real hand), in the chord's shape.
    if (!tracked && left) {
      hands.poseOver.left = on ? (f.muted ? FLAT_HAND : CHORD_HAND) : null;
      if (on) {
        // Toward the neck's middle under the strings, at most a few centimetres.
        this.snapL.set(0, -0.045 - py, 0.005 - pz).clampLength(0, 0.035);
        this.snapL.transformDirection(this.d.band.guitarOnPlayer).multiplyScalar(Math.min(0.035, Math.hypot(0.045 + py, pz - 0.005)));
        hands.snap.left = this.snapL;
      } else hands.snap.left = null;
    }
  }
  private notes = Int16Array.from(GUITAR.open);
  private prevNotes = Int16Array.from(GUITAR.open);
  /** What each string is ringing (MIDI, -1 nothing). */
  private ringing = new Int16Array(6).fill(-1);
  private labelText = '';
  private snapL = new THREE.Vector3();

  /** Stops string `k` ringing (and tells your friends). */
  private stopString(k: number, send: boolean) {
    this.synth.damp(k);
    this.ringing[k] = -1;
    if (send) this.onEvent?.(INST.strings, stringCode(k, -1), 0);
  }

  /**
   * The picking hand (right): the pick is between your thumb and index
   * finger (hand tracking, or the hand posed on the controller holding one);
   * each string it crosses through is plucked (guitarplay.ts pickStep), as
   * hard as it was moving, muted if the heel of your hand rests by the bridge.
   */
  private pickMine(dt: number) {
    const hands = this.d.hands;
    const right = hands.handFor('right');
    let present = false;
    if (hands.fingertips('right', this.tips[1], this.has[1]) && this.has[1][1]) {
      const p = this.v.copy(this.tips[1][1]);
      if (this.has[1][0]) p.lerp(this.tips[1][0], 0.5);
      p.applyMatrix4(this.inv);
      present = true;
      pickStep(this.picker, true, p.x, p.y, p.z, dt, this.time, this.picked);
      this.pickAt.copy(this.tips[1][1]);
      if (this.has[1][0]) this.pickAt.lerp(this.tips[1][0], 0.5);
    } else pickStep(this.picker, false, 0, 0, 0, dt, this.time, this.picked);
    let muted = false;
    if (right && hands.palmPos(right, this.v2)) {
      this.v2.applyMatrix4(this.inv);
      muted = palmMuted(this.v2.x, this.v2.y, this.v2.z);
    }
    const tracked = hands.tracked('right');
    if (!tracked && right) hands.poseOver.right = PICK_HAND;
    this.showPick(present);
    const pk = this.picked;
    if (!pk.n) return;
    const fm = this.fret.muted;
    let vmax = 0;
    for (let i = 0; i < pk.n; i++) {
      const k = pk.order[i];
      const midi = this.notes[k];
      if (midi < 0) continue;
      const vel = pk.vel[i];
      vmax = Math.max(vmax, vel);
      this.pluckString(k, midi, vel, muted || fm, true);
    }
    this.stats.strums++;
    this.stats.lastVel = vmax;
    if (!tracked && right) this.d.haptic('right', 0.06 + 0.3 * vmax, 10 + 3 * pk.n);
  }
  private picker = newPicker();
  private picked = newPicked();
  private pickAt = new THREE.Vector3();

  /** One string sounding (you or a friend): its note, as hard, muted short (a palm mute or a hand on the strings). */
  private pluckString(k: number, midi: number, vel: number, muted: boolean, send: boolean, delay = 0) {
    this.synth.pluck(k, midi, vel * (muted ? 0.7 : 1), delay, muted);
    this.ringing[k] = muted ? -1 : midi;
    this.d.band.pluckString(k, muted ? vel * 0.3 : vel);
    if (send) this.onEvent?.(INST.strings, stringCode(k, midi, muted), Math.max(1, Math.round(vel * 127)));
  }

  /** The pick between your fingers (a small dark triangle), on whoever's playing the guitar: you. */
  private showPick(on: boolean) {
    let m = this.pickMesh;
    if (!m) {
      if (!on) return;
      const g = new THREE.ConeGeometry(0.012, 0.003, 3).rotateX(Math.PI / 2);
      m = this.pickMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.4 }));
      m.name = 'my-pick';
      m.raycast = () => {};
      this.d.scene.add(m);
    }
    m.visible = on;
    if (!on) return;
    m.position.copy(this.pickAt);
    // Flat between the thumb and index, its point toward the strings.
    m.quaternion.setFromRotationMatrix(this.m4.extractRotation(this.d.band.guitarOnPlayer));
  }
  private pickMesh: THREE.Mesh | null = null;
  private m4 = new THREE.Matrix4();

  /** Not playing the guitar: your controller hands back to their own poses, the pick put away. */
  private letGoGuitar() {
    const h = this.d.hands;
    if (h.poseOver.left || h.poseOver.right || h.snap.left) {
      h.poseOver.left = h.poseOver.right = null;
      h.snap.left = null;
    }
    if (this.pickMesh?.visible) this.pickMesh.visible = false;
  }

  /** The fretting hand squeezing: a pinch (hand tracking) or the left trigger. */
  private squeezing(): boolean {
    for (const g of this.gamepads()) if (g.handedness === 'left' && (g.gamepad.buttons[0]?.value ?? 0) > 0.5) return true;
    if (this.d.hands.tracked('left') && this.d.hands.fingertips('left', this.tips[0], this.has[0]) && this.has[0][0] && this.has[0][1]) return this.tips[0][0].distanceTo(this.tips[0][1]) < 0.03;
    return false;
  }

  /** Where both hands are, out in front of you: the way your chest faces (or null). */
  private handsYaw(): number | null {
    const l = this.d.hands.handFor('left'),
      r = this.d.hands.handFor('right');
    if (!l || !r || !this.d.hands.palmPos(l, this.v) || !this.d.hands.palmPos(r, this.v2)) return null;
    const x = (this.v.x + this.v2.x) / 2 - this.head.x,
      z = (this.v.z + this.v2.z) / 2 - this.head.z;
    return Math.hypot(x, z) > 0.12 ? Math.atan2(x, z) : null;
  }

  /** The chord you're fretting, by the headstock (made the first time; hidden when the guitar isn't yours). */
  private showLabel() {
    const mine = this.owner[2] === this.selfId && this.owner[2] !== '';
    if (!this.label) {
      if (!mine || typeof document === 'undefined') return;
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 72;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
      sprite.name = 'guitar-chord-label';
      sprite.renderOrder = 10;
      // By the headstock, just above the strings (guitar frame).
      sprite.position.set(0.86, 0.1, 0.04);
      sprite.scale.set(0.15, 0.042, 1);
      this.d.band.guitar.add(sprite);
      this.label = { sprite, ctx, tex, text: '' };
    }
    const L = this.label;
    L.sprite.visible = mine;
    if (!mine) return;
    const f = this.fret;
    const text = this.labelText || (f.muted ? 'muted' : `${chordName(f.chord)}${f.seventh ? '7' : ''}${f.position > 0 ? ` · ${f.position}fr` : ''}`);
    if (text === L.text) return;
    L.text = text;
    const g = L.ctx;
    g.clearRect(0, 0, 256, 72);
    g.fillStyle = 'rgba(10,10,14,0.72)';
    g.beginPath();
    g.roundRect(4, 4, 248, 64, 14);
    g.fill();
    g.fillStyle = f.muted ? '#9aa0aa' : '#ffd36e';
    g.font = 'bold 40px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 38);
    L.tex.needsUpdate = true;
  }

  /** Brushing the guitar where it is (on her, on a friend, on its stand): any fingertip across its strings. */
  private brush(dt: number, song: { t: number; maps: SongMaps | null }, key: Key) {
    const g = this.d.band.guitar;
    if (!g.visible || this.head.distanceTo(this.v.setFromMatrixPosition(g.matrix)) > NEAR.guitar) {
      this.picks[0].has = this.picks[1].has = false;
      return;
    }
    this.inv.copy(g.matrix).invert();
    const onStand = this.d.band.guitarWhere === 'stand';
    const chord = onStand ? null : this.bandChord(song, key, this.brushChord);
    for (let s = 0; s < 2; s++) this.pickWith(s, dt, this.inv, chord, false);
  }

  private pickWith(s: number, dt: number, inv: THREE.Matrix4, chord: Chord | null, mine: boolean) {
    const side = SIDES[s];
    const tips = this.tips[s],
      has = this.has[s];
    const src = this.d.hands.fingertips(side, tips, has);
    const present = !!src && has[1];
    if (present) this.v.copy(tips[1]).applyMatrix4(inv);
    const st = strumStep(this.picks[s], present, this.v.x, this.v.y, this.v.z, dt, this.time, this.strum);
    if (st.n > 0) {
      this.playStrum(st.order, st.n, chord, st.vel * (mine ? 1 : 0.8), st.down, st.speed, true);
      if (src === 'ctrl') this.d.haptic(side, 0.08 + 0.3 * st.vel, 12 + 3 * st.n);
    }
  }

  /** Sounds strings `order[0..n)` of `chord` (null: open strings), each a moment after the last as the pick crosses them. */
  playStrum(order: ArrayLike<number>, n: number, chord: Chord | null, vel: number, down: boolean, speed: number, send: boolean, fret: Fret | null = chord === this.chord ? this.fret : null) {
    const position = fret?.position ?? 0,
      seventh = fret?.seventh ?? false,
      muted = fret?.muted ?? false;
    const notes = chord ? voicing(chord, this.voices, GUITAR.open, position, seventh) : (GUITAR.open as unknown as Int16Array);
    let mask = 0;
    const gap = Math.max(0.002, Math.min(0.03, 0.0105 / Math.max(0.2, speed)));
    let delay = 0;
    for (let i = 0; i < n; i++) {
      const k = order[i];
      const midi = notes[k];
      mask |= 1 << k;
      if (midi < 0) {
        this.synth.damp(k, delay);
        continue;
      }
      // Each string a touch softer or harder: the pick never meets them all the same.
      this.synth.pluck(k, midi, vel * (muted ? 0.45 : 1) * (0.88 + 0.12 * ((k * 7 + this.stats.strums) % 3) / 2), delay);
      // Muted (the hand resting on the strings): a percussive chk, each string stopped at once.
      if (muted) this.synth.damp(k, delay + 0.025);
      delay += gap;
    }
    this.stats.strums++;
    if (send && mask) this.onEvent?.(INST.guitar, guitarCode(chord ? chordId(chord) : 0, mask, down, guitarForm(position, seventh, muted)), Math.max(1, Math.round(vel * 127)));
  }

  /** Screens: strum all six strings (down or up) of the chord picked (or the band's). */
  strumAll(down: boolean, vel = 0.75) {
    const song = this.d.song();
    const key = this.keyOf(song.maps);
    this.chord = this.chordPick >= 0 ? neckChord(this.chordPick / 6 + 0.01, key, this.chord) : this.bandChord(song, key, this.chord);
    this.fret.chord.root = this.chord.root;
    this.fret.chord.minor = this.chord.minor;
    this.fret.position = 0;
    this.fret.seventh = this.fret.muted = false;
    const order = down ? DOWN : UP;
    this.playStrum(order, 6, this.chord, vel, down, down ? 1.2 : 0.9, true);
  }

  pickChord(i: number) {
    this.chordPick = i;
    const key = this.keyOf(this.d.song().maps);
    this.chord = i >= 0 ? neckChord(i / 6 + 0.01, key, this.chord) : this.bandChord(this.d.song(), key, this.chord);
  }

  // ---------------------------------------------------------------------------
  // Friends.
  // ---------------------------------------------------------------------------

  private friendKeys = new Map<string, Set<number>>();

  /** Something a friend played (`delay` s from now). */
  remote(id: string, inst: InstId, a: number, v: number, delay: number) {
    this.stats.remote++;
    if (inst === INST.keys) {
      let held = this.friendKeys.get(id);
      if (!held) this.friendKeys.set(id, (held = new Set()));
      if (v > 0) {
        if (held.has(a)) return;
        held.add(a);
        this.d.band.holdKey(a, 1);
        this.synth.keyOn(a, v / 127, delay);
      } else if (held.delete(a)) {
        if (this.d.band.holdKey(a, -1) === 0) this.synth.keyOff(a, delay);
      }
    } else if (inst === INST.drums) {
      const d = readDrum(a);
      if (d.choke) return this.synth.choke(d.pad, delay);
      this.synth.drum(d.pad, v / 127, d.rim, delay, d.alt);
      this.d.band.hitPad(d.pad, (v / 127) * (d.alt ? 0.4 : 1));
    } else if (inst === INST.strings) {
      const n = readString(a);
      if (v === 0) return this.synth.damp(n.string, delay);
      this.synth.pluck(n.string, n.midi, v / 127, delay, n.muted);
      this.d.band.pluckString(n.string, (v / 127) * (n.muted ? 0.3 : 1));
    } else if (inst === INST.guitar) {
      const g = readGuitar(a);
      let n = 0;
      const order = g.down ? DOWN : UP;
      for (let i = 0; i < 6; i++) if (g.mask & (1 << order[i])) this.remoteOrder[n++] = order[i];
      // (Chord 0 with nothing fretted: the open strings of a guitar on its stand.)
      const chord = this.d.band.guitarWhere === 'stand' ? null : chordFromId(g.chord);
      this.synthDelay = delay;
      this.playRemoteStrum(this.remoteOrder, n, chord, v / 127, g);
    }
  }
  private remoteOrder = new Int8Array(6);
  private synthDelay = 0;

  private playRemoteStrum(order: Int8Array, n: number, chord: Chord | null, vel: number, f: { position: number; seventh: boolean; muted: boolean }) {
    const notes = chord ? voicing(chord, this.voices, GUITAR.open, f.position, f.seventh) : (GUITAR.open as unknown as Int16Array);
    let delay = this.synthDelay;
    for (let i = 0; i < n; i++) {
      const k = order[i];
      if (notes[k] < 0) continue;
      this.synth.pluck(k, notes[k], vel * (f.muted ? 0.45 : 1), delay);
      if (f.muted) this.synth.damp(k, delay + 0.025);
      delay += 0.008;
    }
  }

  /** A friend left: their keys let go. */
  dropFriend(id: string) {
    const held = this.friendKeys.get(id);
    if (held) for (const a of held) if (this.d.band.holdKey(a, -1) === 0) this.synth.keyOff(a);
    this.friendKeys.delete(id);
    this.friends.delete(id);
  }

  // ---------------------------------------------------------------------------
  // Screens: keys and taps.
  // ---------------------------------------------------------------------------

  private listen() {
    const ok = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !(t instanceof HTMLInputElement) && !(t instanceof HTMLTextAreaElement) && !this.d.player.inXR && this.screenSpot >= 0 && this.inst === this.screenSpot;
    };
    const DRUM_KEYS = DRUM_KEYMAP;
    addEventListener(
      'keydown',
      (e) => {
        if (!ok(e)) return;
        const code = e.code;
        let used = true;
        if (code === 'Escape' || code === 'Backspace') this.d.player.stand();
        else if (this.inst === 0) {
          if (code === 'KeyZ' || code === 'KeyX') {
            if (!e.repeat) this.octave = Math.max(2, Math.min(6, this.octave + (code === 'KeyZ' ? -1 : 1)));
          } else {
            const midi = typingNote(code, this.octave);
            if (midi === null) used = code in TYPING;
            else if (!e.repeat && !this.typed.has(code) && this.keyDown(midi, e.shiftKey ? 0.95 : 0.7)) this.typed.set(code, midi);
          }
        } else if (this.inst === 1) {
          const k = DRUM_KEYS[code];
          if (k === undefined) used = false;
          else if (!e.repeat) {
            const vel = e.shiftKey ? 0.95 : 0.78;
            if (k.alt && k.pad === PAD.hat) this.hatPedal(e.shiftKey ? 0.8 : 0.55);
            else if (k.alt) this.sidestick(e.shiftKey ? 0.85 : 0.65);
            else this.playDrum(k.pad, vel, e.shiftKey && (k.pad === PAD.snare || k.pad === PAD.hat || k.pad === PAD.ride));
          }
        } else if (this.inst === 2) {
          if (/^Digit[0-6]$/.test(code)) this.pickChord(code === 'Digit0' ? -1 : Number(code.slice(5)) - 1);
          else if (code === 'Space' || code === 'KeyJ') {
            if (!e.repeat) this.strumAll(true, e.shiftKey ? 0.95 : 0.72);
          } else if (code === 'KeyK') {
            if (!e.repeat) this.strumAll(false, e.shiftKey ? 0.9 : 0.6);
          } else used = false;
        }
        if (used) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    addEventListener(
      'keyup',
      (e) => {
        const midi = this.typed.get(e.code);
        if (midi !== undefined) {
          this.typed.delete(e.code);
          this.keyUp(midi);
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    addEventListener('blur', () => this.letGoTyped());
    const dom = this.d.dom;
    const down = (e: PointerEvent) => {
      if (e.target !== dom || this.d.player.inXR || e.button > 0 || this.screenSpot < 0 || this.inst !== this.screenSpot) return;
      this.rayFrom(e);
      if (this.inst === 0) {
        const midi = this.rayKey();
        if (midi < 0) return;
        e.stopImmediatePropagation();
        this.pointers.set(e.pointerId, midi);
        this.keyDown(midi, 0.72);
      } else if (this.inst === 1) {
        const pad = this.rayPad();
        if (pad < 0) return;
        e.stopImmediatePropagation();
        this.playDrum(pad, 0.8);
      } else if (this.inst === 2) {
        e.stopImmediatePropagation();
        this.pointers.set(e.pointerId, -1);
        this.dragY = e.clientY;
        this.strumAll(true, 0.7);
      }
    };
    const move = (e: PointerEvent) => {
      const held = this.pointers.get(e.pointerId);
      if (held === undefined) return;
      e.stopImmediatePropagation();
      if (this.inst === 0) {
        this.rayFrom(e);
        const midi = this.rayKey();
        if (midi >= 0 && midi !== held) {
          this.keyUp(held);
          this.pointers.set(e.pointerId, midi);
          this.keyDown(midi, 0.6);
        }
      } else if (this.inst === 2 && Math.abs(e.clientY - this.dragY) > 60) {
        // Dragging up and down across the strings strums them, each way.
        this.strumAll(e.clientY > this.dragY, 0.6);
        this.dragY = e.clientY;
      }
    };
    const up = (e: PointerEvent) => {
      const held = this.pointers.get(e.pointerId);
      if (held === undefined) return;
      e.stopImmediatePropagation();
      this.pointers.delete(e.pointerId);
      if (held >= 0) this.keyUp(held);
    };
    addEventListener('pointerdown', down, true);
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
  }
  private dragY = 0;

  private rayFrom(e: PointerEvent) {
    const cam = this.d.camera;
    const r = this.d.dom.getBoundingClientRect();
    const locked = document.pointerLockElement === this.d.dom;
    const x = locked ? 0 : ((e.clientX - r.left) / r.width) * 2 - 1,
      y = locked ? 0 : -((e.clientY - r.top) / r.height) * 2 + 1;
    cam.updateMatrixWorld();
    this.ndc.set(x, y);
    this.ray.setFromCamera(this.ndc, cam);
  }
  private ndc = new THREE.Vector2();
  private lray = new THREE.Ray();

  /** The stage key under the pointer's ray, or -1. */
  private rayKey(): number {
    const local = this.lray.copy(this.ray.ray).applyMatrix4(this.keysInv);
    for (const which of ['black', 'white'] as const) {
      const y = which === 'black' ? 0.012 : 0;
      if (Math.abs(local.direction.y) < 1e-4) continue;
      const t = (y - local.origin.y) / local.direction.y;
      if (t <= 0) continue;
      const x = local.origin.x + local.direction.x * t + STAGE_KEYS_X,
        z = local.origin.z + local.direction.z * t;
      const k = keyAtStage(x, -z, which);
      if (k >= 0) return k;
    }
    return -1;
  }

  /** The drum or cymbal under the pointer's ray (the nearest), or -1. */
  private rayPad(): number {
    const r = this.lray.copy(this.ray.ray).applyMatrix4(this.kitInv);
    let best = -1,
      bt = Infinity;
    for (const p of PADS) {
      const dn = r.direction.x * p.n.x + r.direction.y * p.n.y + r.direction.z * p.n.z;
      if (Math.abs(dn) < 1e-4) continue;
      const t = -heightOver(p, r.origin.x, r.origin.y, r.origin.z) / dn;
      if (t <= 0 || t >= bt) continue;
      const x = r.origin.x + r.direction.x * t,
        y = r.origin.y + r.direction.y * t,
        z = r.origin.z + r.direction.z * t;
      if (radialOver(p, x, y, z) <= p.r * 1.1) {
        bt = t;
        best = p.id;
      }
    }
    return best;
  }

  private letGoTyped() {
    for (const midi of this.typed.values()) this.keyUp(midi);
    this.typed.clear();
  }

  /** Everything you hold, let go (leaving the spot, losing the hands). */
  allOff() {
    this.liftKeys();
    this.letGoTyped();
    for (const [, midi] of this.pointers) if (midi >= 0) this.keyUp(midi);
    this.pointers.clear();
    for (const s of this.sticks) s.visible = false;
  }

  private ctrls: Control[][] = [[], [], []];
  /** On-screen buttons while you're at one of the band's instruments. */
  controls(): Control[] | null {
    const k = this.inst;
    if (k < 0 || this.screenSpot !== k) return null;
    const stand: Control = { id: 'bstand', label: 'Step away', kind: 'primary', onPress: () => this.d.player.stand() };
    if (!this.ctrls[k].length) {
      if (k === 0)
        this.ctrls[0] = [
          { id: 'bkdown', label: '◀ Octave', kind: 'plain', onPress: () => (this.octave = Math.max(2, this.octave - 1)) },
          { id: 'bkup', label: 'Octave ▶', kind: 'plain', onPress: () => (this.octave = Math.min(6, this.octave + 1)) },
          stand,
        ];
      else if (k === 1)
        this.ctrls[1] = [
          // As the kit is from the throne, left to right.
          ...DRUM_BUTTONS.map((b): Control => ({ id: b.id, label: b.label, kind: 'plain', onPress: () => this.playDrum(b.pad, b.vel) })),
          stand,
        ];
      else {
        this.ctrls[2] = [{ id: 'bgband', label: 'Band', sub: 'follow', kind: 'plain', onPress: () => this.pickChord(-1) }];
        for (let i = 0; i < 6; i++) this.ctrls[2].push({ id: `bg${i}`, label: '', kind: 'plain', onPress: () => this.pickChord(i) });
        this.ctrls[2].push({ id: 'bgdown', label: 'Strum ↓', kind: 'primary', onPress: () => this.strumAll(true) });
        this.ctrls[2].push({ id: 'bgup', label: 'Strum ↑', kind: 'plain', onPress: () => this.strumAll(false) });
        this.ctrls[2].push(stand);
      }
    }
    if (k === 2) {
      const key = this.keyOf(this.d.song().maps);
      for (let i = 0; i < 6; i++) {
        const c = this.ctrls[2][i + 1];
        c.label = chordName(neckChord(i / 6 + 0.01, key));
        c.active = this.chordPick === i;
      }
      this.ctrls[2][0].active = this.chordPick < 0;
    }
    return this.ctrls[k];
  }

  /** For the curious (window.casino.bandPlay.now) and the headless checks. */
  get now() {
    return { inst: this.inst, owner: this.owner.slice(), chord: chordName(this.chord), stats: this.stats, voices: this.synth.voices, ready: this.synth.ready };
  }
}

const DOWN = Int8Array.from([0, 1, 2, 3, 4, 5]);
const UP = Int8Array.from([5, 4, 3, 2, 1, 0]);

/** keyAt, limited to the stage keyboard's 61 keys. */
function keyAtStage(x: number, d: number, which: 'black' | 'white'): number {
  const k = keyAt(x, d, which);
  return k >= STAGE_KEYS.low && k <= STAGE_KEYS.high ? k : -1;
}

/** (For the tests: the stage keys' playable range.) */
export const STAGE_RANGE = [STAGE_KEYS.low, STAGE_KEYS.high] as const;
