import * as THREE from 'three';
import type { Hand, Hands } from './hands';
import type { Crowd, Person } from './people';
import type { Dialogue } from './dialogue';
import type { Faces } from './faces';
import type { Item, LooseObjects } from './loose';
import { isBottle } from './loose';
import { Drink } from './lounge';
import type { MoodEvent } from './mood';
import { bystanders } from './mood';
import { makeContact, makeZone, NEAR, handTouch, depthIn, inFront, rearm, stepContact, zoneAt, zoneFromHead, type ContactState, type MouthZone } from './mouthzone';
import { decideMouth, floodStep, makeMemory, npcSipRate, outcome, tipsyAfter, TIPSY_FADE, SIP_MAX_S, type MouthMemory, type MouthObj, type MouthOutcome, type MouthWho, type SipRun } from './mouthreact';
import { mouthOwn, MOUTH_STAND_IN, type MouthKey } from './mouthlines';
import { startAct, ACT_DUR, CHEW_S, WET_S } from './mouthanim';
import { MouthSync, type MouthAsk, type MouthResult, type MouthSession } from './net/mouthsync';
import { tiltToDrink, swallow } from './sipping';
import { REACTIONS } from './reactlines';
import { thanksFor } from './givelines';
import { bodySex } from './voiceprofile';
import { mouthOf, voices } from './voices';
import { BOTTLE_STRENGTH } from './buzz';
import type { MouthSfx } from './mouthsfx';

type SoundName = Parameters<import('./audio').Sound['play']>[0];

export interface MouthPlayDeps {
  hands: Hands;
  crowd: Crowd;
  faces: Faces;
  loose: LooseObjects;
  dialogue: Dialogue;
  sound: { play(name: SoundName, at?: THREE.Vector3, opts?: { volume?: number; rate?: number; female?: boolean }): unknown; playLocal(name: SoundName, volume?: number, rate?: number): void };
  hud: { toast(text: string, kind?: 'info' | 'win' | 'warn'): void };
  inXR(): boolean;
  /** Where you are (feet): who's close enough to hear. */
  feet(): THREE.Vector3;
  /** Their mood with you (null: they keep none) and something happened to it (your doing: reported). */
  moodOf(p: Person): number | null;
  moodEvent(p: Person, ev: MoodEvent): void;
  /** One of your crew (Rocco, Dev, Mikey)? Their name. */
  crewName(p: Person): string | null;
  /** Your friends in the room (their avatars). */
  friends(): readonly { id: string; name: string; person: Person | null }[];
  /** A drip at someone's feet (a drink down their front). */
  spill?(at: THREE.Vector3, color: number): void;
}

/** What one hand has at someone's mouth this frame. */
interface Source {
  obj: MouthObj;
  /** Which of your hands. */
  hand: Hand;
  /** The food, bottle or thing in it (a loose one), or the glass. */
  item: Item | null;
  drink: Drink | null;
}

interface Sipping {
  p: Person;
  hand: Hand;
  item: Item | null;
  drink: Drink | null;
  run: SipRun;
  /** Time since the glass was last at their lips. */
  away: number;
  glug: number;
  alcohol: boolean;
}

const MAX_SPEAK_R = 22;
/** Someone just reacted: a new touch doesn't count for this long (s), unless they're still eating. */
const BUSY_S = 1.3;

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Putting things in people's mouths (VR): your fingertip, your hand clamped
 * over their mouth, or what you're holding (food, a drink, anything else),
 * and how they take it (mouthreact.ts decides; mouthanim.ts, mouthsfx.ts and
 * mouthlines.ts show it). Guests and staff (their reaction is the room's:
 * net/mouthsync.ts), your crew (your own), and your friends' avatars (they
 * feel it). Your own mouth eats and drinks already (loose.ts bite, lounge.ts
 * drinkHeld).
 *
 * Each frame: for each of your hands, only the people within NEAR of it are
 * tested (their lips' zone from their head bone), and a touch counts when
 * it's meant (mouthzone.ts stepContact: held there, or pushed in; never a
 * hand sweeping past).
 */
export class MouthPlay {
  readonly sync: MouthSync;
  private time = 0;
  private zone = makeZone();
  private contacts = new Map<Person, { s: ContactState[]; seen: number }>();
  private frame = 0;
  private memory = new WeakMap<Person, MouthMemory>();
  private tipsy = new Map<Person, number>();
  private busyUntil = new WeakMap<Person, number>();
  /** The hand and thing of the touch waiting on a decision (the host's), by person. */
  private waiting = new Map<Person, Source>();
  private sips = new Map<Person, Sipping>();
  /** Lines to say a moment after the sound (the spit, the "mmph"). */
  private later: { at: number; p: Person; text: string }[] = [];
  private tips = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
  private has = [false, false, false, false, false];
  private palm = new THREE.Vector3();
  private src = new THREE.Vector3();
  private prev = [new THREE.Vector3(), new THREE.Vector3()];
  private prevOk = [false, false];
  /** What happened (tests, debugging, the headless check; newest last). */
  readonly log: { t: number; who: string; obj: MouthObj; react: string; line: string; mine: boolean }[] = [];
  readonly stats = { contacts: 0, bites: 0, sips: 0, splutters: 0, friends: 0 };
  /** The deciding dice (0..1): a stand-in for tests and the headless check. */
  dice: () => number = Math.random;

  constructor(private d: MouthPlayDeps) {
    this.sync = new MouthSync({
      decide: (a, by) => this.decide(a, by),
      play: (r, mine) => {
        const p = this.resolve(r);
        if (p) this.play(p, r, mine);
      },
      friend: (to, obj, from, me) => this.friendTouched(to, obj, from, me),
    });
  }

  connect(s: MouthSession) {
    this.sync.connect(s);
  }

  disconnect() {
    this.sync.disconnect();
  }

  // ---------------------------------------------------------------------------
  // Who they are
  // ---------------------------------------------------------------------------

  whoOf(p: Person): MouthWho {
    if (p.performer) return 'performer';
    if (p.role === 'buddy') return 'crew';
    if (p.role === 'guard') return 'security';
    if (p.speaker || p.role === 'bartender' || p.role === 'waiter' || p.role === 'croupier' || p.role === 'pianist') return 'staff';
    return 'guest';
  }

  memOf(p: Person): MouthMemory {
    let m = this.memory.get(p);
    if (!m) this.memory.set(p, (m = makeMemory()));
    return m;
  }

  tipsyOf(p: Person): number {
    return this.tipsy.get(p) ?? 0;
  }

  /** The guest a message is about (by uid, else the nearest of that role there). */
  private resolve(a: { uid: number; role: string; pos: [number, number, number] }): Person | null {
    const ps = this.d.crowd.people;
    const byUid = ps.find((p) => p.uid === a.uid && !p.driven);
    if (byUid && Math.hypot(byUid.pos.x - a.pos[0], byUid.pos.z - a.pos[2]) < 3) return byUid;
    let best: Person | null = null,
      bd = 1.6;
    for (const p of ps) {
      if (p.driven || p.role === 'buddy' || p.role !== a.role) continue;
      const dd = Math.hypot(p.pos.x - a.pos[0], p.pos.z - a.pos[2]);
      if (dd < bd) (bd = dd), (best = p);
    }
    return best;
  }

  // ---------------------------------------------------------------------------
  // Deciding (alone or the host) and playing it (everywhere)
  // ---------------------------------------------------------------------------

  private decide(a: MouthAsk, by: string): MouthResult | null {
    const p = this.resolve(a);
    if (!p) return null;
    const o = this.outcomeFor(p, a.obj, { alcohol: a.alcohol, flood: a.flood });
    return { uid: a.uid, role: a.role, pos: a.pos, obj: a.obj, alcohol: a.alcohol, react: o.react, line: o.line ? this.pickLine(p, o.line) : '', mood: o.mood, by };
  }

  /** How this person takes it (the dice here). */
  outcomeFor(p: Person, obj: MouthObj, o: { alcohol?: boolean; flood?: boolean } = {}, rnd: () => number = this.dice): MouthOutcome {
    const who = this.whoOf(p);
    const sp = this.d.dialogue.speakerOf(p);
    const id = who === 'guest' ? this.d.dialogue.character(p).id : (sp?.id ?? '');
    return decideMouth({ obj, who, id, mood: this.d.moodOf(p), tipsy: this.tipsyOf(p), alcohol: o.alcohol, flood: o.flood, mem: this.memOf(p), now: this.time }, rnd);
  }

  /** Their line for the moment: their own recorded take, an older recorded line of the same tone, or (unrecorded) their own as a caption. */
  pickLine(p: Person, key: MouthKey): string {
    const sp = this.d.dialogue.speakerOf(p);
    if (!sp) return '';
    const has = (t: string) => voices.has(sp.voice, t) || voices.has(sp.alt, t);
    const own = mouthOwn(sp.id, key);
    const any = (l: readonly string[]) => (l.length ? l[Math.floor(Math.random() * l.length)] : '');
    const rec = own.filter(has);
    if (rec.length) return any(rec);
    const st = MOUTH_STAND_IN[key];
    if (st) {
      const old = st === 'thanks' ? thanksFor(sp.voice) : (REACTIONS[sp.id]?.[st] ?? []);
      const ok = old.filter(has);
      if (ok.length) return any(ok);
    }
    return any(own);
  }

  /** How they take it, on every machine; `mine`: you did it (the bite, the sip, the mood are yours to apply). */
  play(p: Person, r: Pick<MouthResult, 'react' | 'line' | 'mood' | 'obj' | 'alcohol'>, mine: boolean) {
    const o = outcome(r.react, null, r.mood);
    const now = this.d.crowd.now;
    this.busyUntil.set(p, this.time + BUSY_S);
    const z = this.zoneOf(p, this.zone);
    const at = z.c.clone();
    const female = bodySex(p.look) === 'female';
    const pitch = (female ? 1.18 : 0.95) * (0.95 + Math.random() * 0.1);
    const near = p.pos.distanceTo(this.d.feet()) < MAX_SPEAK_R;
    startAct(p, o.anim, r.react === 'sip' ? ACT_DUR.sip + 1.2 : undefined);
    if (!p.seated && !p.driven && !p.fight && !p.steered) p.faceYou = { yaw: p.yaw, until: now + 2.5, away: r.react === 'recoil' || r.react === 'muffledAngry' };
    p.attendUntil = Math.max(p.attendUntil, now + 3);
    let delay = 0.1;
    switch (r.react) {
      case 'recoil':
      case 'offended':
      case 'warn':
        p.snapX = Math.max(p.snapX, 0.25);
        p.gaspT = Math.max(p.gaspT, 0.6);
        p.angry = Math.max(p.angry, r.react === 'warn' ? 0.9 : 0.75);
        delay = 0.4;
        break;
      case 'muffled':
      case 'muffledAngry':
        p.gaspT = Math.max(p.gaspT, 0.5);
        if (r.react === 'muffledAngry') p.angry = Math.max(p.angry, 0.8);
        delay = 0.65;
        break;
      case 'laughOff':
        p.beamT = Math.max(p.beamT, 1.5);
        break;
      case 'eat':
        p.chewT = CHEW_S;
        delay = CHEW_S * 0.75;
        break;
      case 'sip':
        delay = 1.7;
        break;
      case 'splutter':
        p.wetT = WET_S;
        p.gaspT = Math.max(p.gaspT, 0.4);
        p.angry = Math.max(p.angry, 0.5);
        delay = 0.9;
        if (mine) this.d.spill?.(new THREE.Vector3(p.pos.x + (Math.random() - 0.5) * 0.2, p.pos.y, p.pos.z + (Math.random() - 0.5) * 0.2), 0xd8a040);
        break;
      case 'spit':
        p.angry = Math.max(p.angry, 0.5);
        delay = 0.45;
        break;
      case 'refuse':
      case 'stuffed':
        p.shakeT = Math.max(p.shakeT, 0.8);
        break;
    }
    if (r.react === 'sip' && r.alcohol) this.tipsy.set(p, tipsyAfter(this.tipsyOf(p), 0.4));
    if (near && o.sfx) this.d.sound.play(o.sfx as SoundName, at, { volume: o.sfx === 'chew' ? 0.45 : o.sfx === 'swallow' ? 0.55 : 0.8, rate: o.sfx === 'chew' || o.sfx === 'swallow' ? 1 : pitch, female });
    // Their line (after the sound), or their laugh.
    if (near) {
      if (r.line) this.later.push({ at: this.time + delay, p, text: r.line });
      else if (r.react === 'laughOff') this.d.dialogue.laugh(p);
    }
    this.log.push({ t: this.time, who: this.d.dialogue.title(p), obj: r.obj, react: r.react, line: r.line, mine });
    if (this.log.length > 40) this.log.shift();
    if (!mine) return;
    // Yours: the mood, the people beside them, the bite out of your food, the sip out of your glass.
    if (r.mood) this.d.moodEvent(p, r.mood);
    if (o.witness) this.witnesses(p);
    const src = this.waiting.get(p);
    this.waiting.delete(p);
    if (r.react === 'eat' && src?.item) {
      if (this.d.loose.feed(src.item, at, this.d.dialogue.title(p))) this.stats.bites++;
      this.d.hands.onHaptic?.(src.hand, 0.25, 40);
      // Still holding it there after they've chewed: another bite (if they want one).
      this.busyUntil.set(p, this.time + CHEW_S);
      const c = this.contacts.get(p);
      if (c) for (const s of c.s) rearm(s);
    } else if (r.react === 'sip' && src && (src.drink || src.item)) {
      this.sips.set(p, { p, hand: src.hand, item: src.item, drink: src.drink, run: { t: 0, gulp: 0, amount: 0 }, away: 0, glug: 0.15, alcohol: !!r.alcohol });
      this.busyUntil.set(p, this.time + SIP_MAX_S + 1);
      this.stats.sips++;
    } else if (src) this.d.hands.onHaptic?.(src.hand, r.react === 'recoil' || r.react === 'muffled' || r.react === 'muffledAngry' ? 0.45 : 0.2, 60);
    if (r.react === 'splutter') this.stats.splutters++;
  }

  /** The people right beside them saw that: a flinch, a look, a word from one of them (and they think less of you). */
  private witnesses(p: Person) {
    const near = bystanders(this.d.crowd.people, p);
    let spoke = false;
    for (const q of near) {
      if (this.whoOf(q) === 'performer') continue;
      this.d.moodEvent(q, 'witness');
      if (this.d.dialogue.witnessed(q, p.pos, !spoke) > 0) spoke = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Friends' avatars
  // ---------------------------------------------------------------------------

  private friendTouched(to: string, obj: MouthObj, from: { id: string; name: string } | null, me: boolean) {
    this.stats.friends++;
    const sfx: SoundName = obj === 'hand' ? 'mmph' : obj === 'food' ? 'chew' : obj === 'drink' ? 'swallow' : 'spit';
    if (me) {
      // It was you: you feel it, hear it, and are told who.
      for (const h of this.d.hands.hands) this.d.hands.onHaptic?.(h, obj === 'finger' || obj === 'hand' ? 0.5 : 0.3, 120);
      this.d.sound.playLocal(sfx, 0.6, 1);
      const what = obj === 'finger' ? 'put a finger in your mouth' : obj === 'hand' ? 'clamped a hand over your mouth' : obj === 'food' ? 'fed you a bite' : obj === 'drink' ? 'gave you a sip' : 'put something in your mouth';
      this.d.hud.toast(`${from?.name ?? 'Your friend'} ${what}`, 'info');
      return;
    }
    const f = this.d.friends().find((x) => x.id === to);
    const p = f?.person;
    if (!p) return;
    // Their avatar's head jolts back a little (their real head is theirs: just a nudge), and you hear it.
    p.snapX = Math.max(p.snapX, obj === 'finger' || obj === 'hand' ? 0.22 : 0.1);
    p.gaspT = Math.max(p.gaspT, 0.4);
    const z = this.zoneOf(p, this.zone);
    if (p.pos.distanceTo(this.d.feet()) < MAX_SPEAK_R) this.d.sound.play(sfx, z.c.clone(), { volume: 0.6, female: bodySex(p.look) === 'female' });
  }

  // ---------------------------------------------------------------------------
  // Each frame
  // ---------------------------------------------------------------------------

  /** Their lips' zone (head bone and measured face, or a stand-in from where they stand). */
  zoneOf(p: Person, out: MouthZone): MouthZone {
    const head = p.rig?.bones.Head;
    const lay = head && p.rig?.mesh ? this.d.faces.layoutOf(p) : null;
    const open = this.d.faces.openOf.get(p) ?? 0;
    if (head && lay) return zoneFromHead(head.matrixWorld, lay.mouth, open, out);
    const m = mouthOf(p)();
    return zoneAt(m ?? tmpV.copy(p.pos).setY(p.pos.y + 1.6), p.yaw, open, out);
  }

  update(dt: number) {
    this.time += dt;
    this.frame++;
    // Lines waiting on their sound.
    for (let i = this.later.length - 1; i >= 0; i--) {
      const l = this.later[i];
      if (this.time < l.at) continue;
      this.later.splice(i, 1);
      this.say(l.p, l.text);
    }
    // What a drink or two does to a guest: a little sway, wearing off.
    for (const [p, v] of this.tipsy) {
      const nv = Math.max(0, v - dt * TIPSY_FADE);
      if (nv <= 0) {
        this.tipsy.delete(p);
        if (!p.driven) p.sway = 0;
      } else {
        this.tipsy.set(p, nv);
        if (!p.driven) p.sway = Math.min(0.6, nv * 0.8);
      }
    }
    const xr = this.d.inXR();
    this.updateSips(dt, xr);
    if (!xr) return;
    const hands = this.d.hands.hands;
    for (let i = 0; i < hands.length && i < 2; i++) this.updateHand(hands[i], i, dt);
    // Forget people no hand is near any more.
    for (const [p, c] of this.contacts) if (c.seen !== this.frame) this.contacts.delete(p);
  }

  /** What's in this hand (a source), with where it is into this.src and its reach (radius). */
  private sourceOf(hand: Hand): { s: Source; r: number } | null {
    const carried = hand.carried;
    if (!carried) return null;
    let drink: Drink | null = null;
    for (const dr of Drink.all) if (dr.group === carried && !dr.remote) drink = dr;
    if (drink) {
      drink.group.localToWorld(this.src.set(0, drink.rimHeight, 0));
      return { s: { obj: 'drink', hand, item: null, drink }, r: Math.min(0.03, drink.rimRadius) };
    }
    const it = this.d.loose.itemOf(carried);
    if (it && isBottle(it) && it.liquid !== null) {
      carried.localToWorld(this.src.set(0, (it.kind.rim?.[0] ?? 0.32) * this.d.loose.scaleOf(it), 0));
      return { s: { obj: 'drink', hand, item: it, drink: null }, r: 0.015 };
    }
    const geo = it?.kind.geo;
    if (geo && !geo.boundingSphere) geo.computeBoundingSphere();
    const bs = geo?.boundingSphere;
    if (bs) carried.localToWorld(this.src.copy(bs.center));
    else carried.getWorldPosition(this.src);
    const r = Math.min(0.06, (bs?.radius ?? 0.05) * (it ? this.d.loose.scaleOf(it) : 1) * 0.65);
    return { s: { obj: it?.kind.food ? 'food' : 'thing', hand, item: it, drink: null }, r };
  }

  private updateHand(hand: Hand, i: number, dt: number) {
    const side = hand.ctrl.userData.handedness === 'left' ? 'left' : 'right';
    const held = this.sourceOf(hand);
    let fingers: 'hand' | 'ctrl' | null = null;
    let palmOk = false;
    if (!held) {
      fingers = this.d.hands.fingertips(side, this.tips, this.has);
      palmOk = this.d.hands.palmPos(hand, this.palm);
      if (!fingers && !palmOk) {
        this.prevOk[i] = false;
        return;
      }
      this.src.copy(fingers && this.has[1] ? this.tips[1] : this.palm);
    }
    // How fast it's moving (m/s): a sweep past never counts.
    const speed = this.prevOk[i] && dt > 0 ? this.prev[i].distanceTo(this.src) / dt : 0;
    this.prev[i].copy(this.src);
    this.prevOk[i] = true;
    const near2 = NEAR * NEAR;
    for (const p of this.d.crowd.people) {
      if (p.away || p.culled || p.swimHead !== null) continue;
      const dx = p.pos.x - this.src.x,
        dz = p.pos.z - this.src.z;
      if (dx * dx + dz * dz > near2) continue;
      if ((this.busyUntil.get(p) ?? -9) > this.time || this.sips.has(p)) continue;
      const z = this.zoneOf(p, this.zone);
      // Quick reject: nowhere near their face.
      if (z.c.distanceToSquared(this.src) > 0.3 * 0.3) continue;
      let depth: number;
      let obj: MouthObj;
      if (held) {
        depth = inFront(z, this.src) ? depthIn(z, this.src, held.r) : -1;
        obj = held.s.obj;
      } else {
        const t = handTouch(z, palmOk ? this.palm : null, this.tips, this.has);
        depth = t ? t.depth : -1;
        obj = t?.src === 'hand' ? 'hand' : 'finger';
      }
      let c = this.contacts.get(p);
      if (!c) this.contacts.set(p, (c = { s: [makeContact(), makeContact()], seen: this.frame }));
      c.seen = this.frame;
      if (stepContact(c.s[i], depth, speed, dt)) this.touched(p, held?.s ?? { obj, hand, item: null, drink: null });
    }
  }

  /** A deliberate touch: whoever decides is asked (or it's played here: your crew, a friend's avatar). */
  touched(p: Person, s: Source) {
    this.stats.contacts++;
    this.busyUntil.set(p, this.time + BUSY_S);
    // A friend's avatar: they feel it.
    if (p.driven) {
      const f = this.d.friends().find((x) => x.person === p);
      if (!f) return;
      this.sync.touchFriend(f.id, s.obj);
      if (s.obj === 'food' && s.item) this.d.loose.feed(s.item, this.zoneOf(p, this.zone).c.clone(), f.name);
      else if (s.obj === 'drink' && s.drink) s.drink.setLevel(Math.max(0, s.drink.level - 0.08));
      return;
    }
    const alcohol = s.drink ? s.drink.strength > 0 : s.item ? isBottle(s.item) && BOTTLE_STRENGTH > 0 : false;
    // Your crew are your own: decided and played here.
    if (p.role === 'buddy') {
      if (!this.d.crewName(p)) return;
      this.waiting.set(p, s);
      const o = this.outcomeFor(p, s.obj, { alcohol });
      this.play(p, { react: o.react, line: o.line ? this.pickLine(p, o.line) : '', mood: null, obj: s.obj, alcohol }, true);
      return;
    }
    if (p.uid < 0) return;
    this.waiting.set(p, s);
    this.sync.ask({ uid: p.uid, role: p.role, pos: [p.pos.x, p.pos.y, p.pos.z], obj: s.obj, alcohol });
  }

  /** A glass you're holding to their lips while they drink: the level goes down, and too much too fast they splutter. */
  private updateSips(dt: number, xr: boolean) {
    for (const [p, s] of this.sips) {
      const end = () => {
        if (s.drink) s.drink.feeding = false;
        if (s.item) s.item.feeding = false;
        this.sips.delete(p);
        if (p.mouthAct?.kind === 'sip') p.mouthAct.t = Math.max(p.mouthAct.t, p.mouthAct.dur - 0.4);
        this.busyUntil.set(p, this.time + 1.5);
      };
      const obj = s.drink?.group ?? s.item?.proxy ?? null;
      if (!xr || !obj || s.hand.carried !== obj) {
        end();
        continue;
      }
      // The rim, the glass's axis, how full.
      const rimH = s.drink ? s.drink.rimHeight : (s.item!.kind.rim?.[0] ?? 0.32) * this.d.loose.scaleOf(s.item!);
      obj.localToWorld(this.src.set(0, rimH, 0));
      const up = tmpV.copy(UP).applyQuaternion(obj.getWorldQuaternion(tmpQ));
      const level = s.drink ? s.drink.level : Math.min(0.3, s.item!.level);
      const z = this.zoneOf(p, this.zone);
      const at = depthIn(z, this.src, 0.02) > -1.2;
      if (!at) {
        s.away += dt;
        if (s.drink) s.drink.feeding = false;
        if (s.item) s.item.feeding = false;
        if (s.away > 0.6) end();
        continue;
      }
      s.away = 0;
      const tilt = Math.acos(Math.min(1, Math.max(-1, up.y)));
      const need = tiltToDrink(level);
      const rate = npcSipRate(tilt, need) * (s.item ? 0.6 : 1);
      if (s.drink) s.drink.feeding = true;
      if (s.item) s.item.feeding = true;
      if (rate > 0 && level > 0.005) {
        const cap = s.item?.kind.capacity ?? 1;
        const lv = s.drink ? s.drink.level : s.item!.level;
        const amt = swallow(lv * cap, rate, dt) / cap;
        if (s.drink) s.drink.setLevel(s.drink.level - amt);
        else s.item!.level = Math.max(0, s.item!.level - amt);
        const strength = s.drink ? s.drink.strength : BOTTLE_STRENGTH;
        if (strength > 0) this.tipsy.set(p, tipsyAfter(this.tipsyOf(p), amt * strength));
        // Keep the head tipped back while they drink.
        if (p.mouthAct?.kind === 'sip') p.mouthAct.t = Math.min(p.mouthAct.t, p.mouthAct.dur * 0.5);
        else startAct(p, 'sip', ACT_DUR.sip + 1);
        s.glug -= dt;
        if (s.glug <= 0) {
          s.glug = 0.5 + Math.random() * 0.2;
          this.d.sound.play('swallow', z.c.clone(), { volume: 0.5, rate: 0.95 + Math.random() * 0.1 });
          this.d.hands.onHaptic?.(s.hand, 0.12, 20);
        }
        if (floodStep(s.run, tilt, need, amt * cap, dt)) {
          // Too much, too fast: they splutter (decided like the rest: the room hears the cough).
          end();
          this.busyUntil.set(p, this.time + 2);
          if (s.drink) s.drink.setLevel(Math.max(0, s.drink.level - 0.12));
          else if (s.item) s.item.level = Math.max(0, s.item.level - 0.05);
          this.waiting.set(p, { obj: 'drink', hand: s.hand, item: s.item, drink: s.drink });
          if (p.role === 'buddy') {
            const o = this.outcomeFor(p, 'drink', { flood: true });
            this.play(p, { react: o.react, line: o.line ? this.pickLine(p, o.line) : '', mood: null, obj: 'drink' }, true);
          } else if (p.uid >= 0) this.sync.ask({ uid: p.uid, role: p.role, pos: [p.pos.x, p.pos.y, p.pos.z], obj: 'drink', flood: true, alcohol: s.alcohol });
          continue;
        }
      } else s.run.t += dt;
      // They've had their go: they pull back.
      if (s.run.t > SIP_MAX_S || level <= 0.005) end();
    }
  }

  /** Say a line in their voice (recorded: heard; not yet: a caption only, mouth still). */
  private say(p: Person, text: string) {
    if (p.away) return;
    const sp = this.d.dialogue.speakerOf(p);
    if (!sp) return;
    const close = p.pos.distanceTo(this.d.feet()) < 7;
    const voice = voices.has(sp.voice, text) ? sp.voice : sp.alt;
    const dur = voices.talk({ who: this.d.dialogue.title(p), text, voice, alt: sp.alt, at: mouthOf(p), priority: close, group: 'react', volume: 1.1, captionFallback: close, recordedOnly: true });
    const rec = voices.has(sp.voice, text) || voices.has(sp.alt, text);
    this.d.crowd.speak(p, rec ? dur : 0);
  }

  // ---------------------------------------------------------------------------
  // Debugging and the headless check
  // ---------------------------------------------------------------------------

  /** As if `obj` were put in their mouth by you (no hands needed). */
  poke(p: Person, obj: MouthObj, o: { item?: Item | null; drink?: Drink | null; hand?: Hand } = {}) {
    const hand = o.hand ?? this.d.hands.hands[1] ?? this.d.hands.hands[0];
    this.busyUntil.delete(p);
    this.touched(p, { obj, hand, item: o.item ?? null, drink: o.drink ?? null });
  }

  /** Who's being given a drink right now (tests). */
  sipping(p: Person): boolean {
    return this.sips.has(p);
  }
}

/** (Re-exported for tests: the sound names this module plays.) */
export type { MouthSfx };
