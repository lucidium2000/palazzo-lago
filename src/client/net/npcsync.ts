import * as THREE from 'three';
import type { Bodies } from '../bodies';
import type { Dialogue, SpokenLine } from '../dialogue';
import { attend } from '../gaze';
import type { Crowd, Person } from '../people';
import type { Sound } from '../audio';
import type { Session } from './session';
import { decodeNpcLine, encodeNpcLine, NPC_ROLES, resolveNpc, type NpcLine } from './npcCodec';
import type { Provocation } from '../fight/anger';

/** Provocations that go out as `npr` (what a friend did to a guest), and how far away they still show. */
const PROVOKED: readonly Provocation[] = ['pushed', 'slapped', 'punched', 'doused', 'hit', 'seat', 'stolen'];
/** One stumble per guest per this long (a push's line and the push itself arrive separately). */
const FLINCH_GAP = 0.6;

/** How far away a friend's moment still reaches you (m): reactions carry, conversation is quieter. */
const HEAR_REACT = 22;
const HEAR_TALK = 12;
/** Close enough to see someone stumble. */
const SEE = 40;

export interface NpcSyncDeps {
  session: Session;
  dialogue: Dialogue;
  crowd: Crowd;
  bodies: Bodies;
  sound: Sound;
  /** Where you are (feet). */
  feet(): THREE.Vector3;
  /** Fights (fight/fights.ts): a friend's provocation winds the guest up here too. */
  fights?: { provokedByFriend(p: Person, kind: Provocation, power: number): void };
  /** A splash at their feet (a friend soaked them). */
  splash?(p: Person): void;
}

/**
 * The people in the casino react the same for everyone in the room: when a
 * friend pushes, punches, douses or hits a guest, you hear that guest's same
 * recorded line from that guest (and see them stumble or flinch); the lines a
 * guest says to your friend in a conversation, and your friend's replies, are
 * heard by anyone standing nearby. One small reliable event per line (`npc`).
 *
 * What a friend does to a guest (a shove, a soaking, a thrown thing, a slap)
 * goes out too, from the machine where it happened (`npr`, whether or not the
 * guest said anything): the guest stumbles or flinches here, and gets as
 * wound up as on your friend's side, so their temper adds up whoever pushes
 * them (the machine that tips them over starts the fight, which fights.ts
 * shares).
 */
export class NpcSync {
  /** Lines played here for tests and debugging (newest last). */
  readonly heard: { kind: string; text: string; who: string; matched: boolean; at: number[] }[] = [];
  /** Friends' provocations applied here (tests and debugging; newest last). */
  readonly provokedLog: { kind: Provocation; uid: number; from: string }[] = [];
  private flinchAt = new WeakMap<Person, number>();

  constructor(private d: NpcSyncDeps) {
    d.dialogue.onSpeak = (l) => this.send(l);
    d.session.on('npc', (f, data) => {
      const l = decodeNpcLine(data);
      if (l) this.receive(l, f.person, f.name);
    });
    d.session.on('npr', (f, data) => this.receiveProvoked(f.id, f.person, data));
  }

  /** You got physical with a guest (fights.provoke): the room sees them take it. */
  provoked(p: Person, kind: Provocation, power: number) {
    if (p.driven || p.uid < 0 || !this.d.session.friendList().length) return;
    const from = this.d.feet();
    this.d.session.emit('npr', {
      u: p.uid,
      r: NPC_ROLES.indexOf(p.role as (typeof NPC_ROLES)[number]),
      p: [p.pos.x, p.pos.y, p.pos.z].map((v) => Math.round(v * 100) / 100),
      k: PROVOKED.indexOf(kind),
      w: Math.round(Math.min(1, Math.max(0, power)) * 100) / 100,
      f: [Math.round(from.x * 100) / 100, Math.round(from.z * 100) / 100],
    });
  }

  private receiveProvoked(fromId: string, friend: Person | null, d: Record<string, unknown>) {
    const kind = PROVOKED[Math.floor(Number(d.k))];
    const ri = Number(d.r);
    const pos = d.p as number[];
    const uid = Number(d.u);
    const power = Number(d.w);
    if (!kind || !Number.isInteger(uid) || !Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite) || !Number.isFinite(power)) return;
    const role = Number.isInteger(ri) && ri >= 0 && ri < NPC_ROLES.length ? NPC_ROLES[ri] : 'wander';
    const p = resolveNpc(this.d.crowd.people, { uid, role, pos: [pos[0], pos[1], pos[2]] });
    if (!p) return;
    const at = new THREE.Vector3(pos[0], pos[1], pos[2]);
    if (at.distanceTo(this.d.feet()) > SEE) return;
    this.d.fights?.provokedByFriend(p, kind, power);
    this.provokedLog.push({ kind, uid: p.uid, from: fromId });
    if (this.provokedLog.length > 30) this.provokedLog.shift();
    // Punches and slaps show through the fight's own events (fights.ts); the rest here.
    if (kind === 'punched' || kind === 'slapped') return;
    const f = d.f as number[];
    const from = Array.isArray(f) && f.length === 2 && f.every(Number.isFinite) ? new THREE.Vector3(f[0], p.pos.y, f[1]) : (friend?.pos ?? p.pos.clone().add(new THREE.Vector3(0, 0, 1)));
    if (kind === 'pushed' || kind === 'seat') {
      if (this.recentlyFlinched(p)) return;
      let ux = p.pos.x - from.x,
        uz = p.pos.z - from.z;
      const n = Math.hypot(ux, uz) || 1;
      ux /= n;
      uz /= n;
      this.d.bodies.shove(p, ux, uz, 0.2 + 0.25 * power, 0.3 + 0.3 * power, from, true);
    } else {
      p.gaspT = Math.max(p.gaspT, 0.9);
      p.attendUntil = Math.max(p.attendUntil, this.d.crowd.now + 3);
      if (kind === 'doused') this.d.splash?.(p);
    }
  }

  /** A stumble already shown for this guest just now (the push's line or the push itself). */
  private recentlyFlinched(p: Person): boolean {
    const now = this.d.crowd.now;
    const was = this.flinchAt.get(p);
    if (was !== undefined && now - was < FLINCH_GAP && now >= was) return true;
    this.flinchAt.set(p, now);
    return false;
  }

  /** A line someone said to you elsewhere in the game (the bartender, a guest you clinked with). */
  share(p: Person, l: { text: string; voice: string; alt?: string; who: string }) {
    this.send({ p, kind: 'line', text: l.text, voice: l.voice as SpokenLine['voice'], alt: l.alt as SpokenLine['alt'], who: l.who, volume: 1 });
  }

  private send(l: SpokenLine) {
    if (!this.d.session.friendList().length) return;
    const at = l.p ? l.p.pos : this.d.feet();
    this.d.session.emit(
      'npc',
      encodeNpcLine({ kind: l.kind, uid: l.p?.uid ?? -1, role: l.p?.role ?? 'buddy', pos: [at.x, at.y, at.z], text: l.text, voice: l.voice, alt: l.alt, who: l.who, volume: l.volume, gesture: l.gesture }),
    );
  }

  private receive(l: NpcLine, friend: Person | null, friendName: string) {
    const at = new THREE.Vector3(...l.pos);
    const far = at.distanceTo(this.d.feet());
    if (l.kind === 'reply') {
      // Your friend's own answer, from their avatar.
      if (far > HEAR_TALK) return;
      this.d.dialogue.hear({ ...l, who: friendName }, null, friend?.pos ?? at, friend);
      this.log(l, !!friend);
      return;
    }
    const p = resolveNpc(this.d.crowd.people, l);
    // Body language alone (a guest waving back, laughing, frowning at your friend): seen from as far as a stumble.
    if (l.kind === 'cue') {
      if (far > SEE) return;
      this.d.dialogue.hear(l, p, at);
      this.log(l, !!p);
      return;
    }
    const react = l.kind !== 'line';
    if (far > SEE) return;
    if (p && react) this.flinch(p, l, friend);
    if (far > (react ? HEAR_REACT : HEAR_TALK)) return;
    if (l.kind === 'punched') this.d.sound.play('punch', (p?.pos ?? at).clone().setY((p?.pos.y ?? at.y) + 1.3), { volume: 0.9, rate: 0.85 + Math.random() * 0.15 });
    const dur = this.d.dialogue.hear(l, p, at);
    // Talking with your friend: here too they look at your friend (not you) while they talk, and a moment after (gaze.ts).
    if (p && friend && l.kind === 'line') attend(p, this.d.crowd.now, dur + 3, friend);
    this.log(l, !!p);
  }

  /** They stumble back from your friend (push, punch) or flinch (soaked, hit), and look at them. */
  private flinch(p: Person, l: NpcLine, friend: Person | null) {
    const from = friend?.pos ?? p.pos.clone().add(new THREE.Vector3(0, 0, 1));
    let ux = p.pos.x - from.x,
      uz = p.pos.z - from.z;
    const n = Math.hypot(ux, uz) || 1;
    ux /= n;
    uz /= n;
    if (l.kind === 'punched' || l.kind === 'pushed' || (l.kind === 'gasp' && l.volume >= 1)) {
      const hard = l.kind !== 'pushed';
      if (!hard && this.recentlyFlinched(p)) return;
      this.d.bodies.shove(p, ux, uz, hard ? 0.55 : 0.28, hard ? 0.7 : 0.4, from, true);
      if (hard) p.gaspT = Math.max(p.gaspT, 1);
    } else {
      p.gaspT = Math.max(p.gaspT, 0.9);
    }
  }

  private log(l: NpcLine, matched: boolean) {
    this.heard.push({ kind: l.kind, text: l.text, who: l.who, matched, at: l.pos });
    if (this.heard.length > 30) this.heard.shift();
  }

  dispose() {
    this.d.dialogue.onSpeak = null;
  }
}
