import * as THREE from 'three';
import { FpHands } from './fphands';
import { GyroLook } from './gyrolook';
import { PhonePad, phoneButtons, type PadBtn, type PhoneCtx } from './phonepad';
import { dispatchKey } from './gamepad';
import type { Player } from './player';
import type { Interaction } from './interaction';
import type { Fights } from './fight/fights';
import type { Lounge } from './lounge';
import type { LooseObjects as Loose } from './loose';
import type { Person } from './people';
import type { HandAct } from './fpactions';
import type { FingerPose } from './fingers';

/**
 * Screens, a phone above all: looking round by moving the phone (gyrolook.ts),
 * your hands in view acting out what you do (fphands.ts), and the action
 * buttons under your thumb (phonepad.ts), wired to the game. Never in VR.
 */

type Gesture = 'highfive' | 'fistbump' | 'handshake' | 'wave';

export interface FirstPersonDeps {
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  player: Player;
  interaction: Interaction;
  fights: Fights;
  lounge: Lounge;
  loose: Loose;
  /** A touch screen (the phone controls are up). */
  touch: boolean;
  /** Where the phone's buttons go. */
  touchRoot: HTMLElement;
  /** Playing, nothing over the view (no menu, chat, opening). */
  live: () => boolean;
  /** The hands may show (on foot or at a table; not in a cutscene, lying down, at the piano, at a cabinet). */
  handsAllowed: () => boolean;
  /** On your feet, free to jump. */
  canJump: () => boolean;
  /** A friend in front of you to slap or jab (boxing.ts), and their face. */
  friendFace: () => THREE.Vector3 | null;
  /** Jab the friend in front of you (boxing.ts). */
  friendJab: () => void;
  /** A friend close by (in a room); the nearest one's hands are where a high five goes. */
  friendNear: (range: number) => Person | null;
  /** Offer a gesture to friends (session.offer). */
  offer: ((k: Gesture) => void) | null;
  /** Someone waves back (dialogue.gesture). */
  waveBack: (p: Person) => void;
  toast: (text: string) => void;
}

const HANDS_KEY = 'nt.fphands';

export function setupFirstPerson(d: FirstPersonDeps) {
  const { player, fights, lounge, loose, interaction } = d;
  const held = () => lounge.deskHeld ?? loose.deskHeld;
  const hands = new FpHands({
    camera: d.camera,
    scene: d.scene,
    held,
    speed: () => player.speed,
    guard: () => fights.active && fights.blocking,
  });
  // On by default on a phone; on a desktop when you turn it on (the Hands button, saved).
  let deskWant = false;
  try {
    deskWant = localStorage.getItem(HANDS_KEY) === 'on' || new URLSearchParams(location.search).get('hands') === '1';
  } catch {
    /* not saved */
  }
  hands.enabled = d.touch || deskWant;

  // The phone's sensor (screens with touch only; asked for from a tap on iOS).
  const gyro = new GyroLook(d.touch && typeof (globalThis as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent !== 'undefined');
  player.tilt = gyro;

  // Blows land when the hand gets there; grabs, throws and hand-overs too.
  fights.swing = (kind, at, land, side) => hands.play(kind, { target: at, side, onContact: land });
  const deskHand = (kind: 'grab' | 'throw' | 'give', at: THREE.Vector3 | null, go: () => void) => {
    if (!hands.visible) return false;
    // Handing it over: to the person in front of you, if there is one.
    let target = at;
    if (kind === 'give') {
      const p = fights.inFront(1.4);
      if (p) target = new THREE.Vector3(p.pos.x, p.pos.y + 1.05 * (p.look.height / 1.75), p.pos.z);
    }
    return hands.play(kind, { target, onContact: go });
  };
  lounge.deskHand = deskHand;
  loose.deskHand = deskHand;
  // Tapping things: the hand reaches out and presses (a betting spot: puts a chip down).
  interaction.onFire = (item, hit) => {
    if (!hands.visible || item.kind === 'floor' || hit.distance > 3) return;
    const a = hands.act;
    if (a && (a.kind === 'grab' || a.kind === 'throw' || a.kind === 'give')) return;
    hands.play(item.kind === 'surface' ? 'place' : 'press', { target: hit.point });
  };

  const offerGesture = (k: Gesture) => {
    const f = d.friendNear(k === 'wave' ? 12 : 2.8);
    let target: THREE.Vector3 | null = null;
    if (f && k !== 'wave') {
      const h = k === 'highfive' ? 1.62 : k === 'fistbump' ? 1.25 : 1.02;
      // Between you: where your hands meet theirs.
      const me = player.feet();
      target = new THREE.Vector3((f.pos.x + me.x) / 2, f.pos.y + h * (f.look.height / 1.75), (f.pos.z + me.z) / 2);
    }
    hands.play(k, { target });
    if (f && d.offer) d.offer(k);
    else if (k === 'wave') {
      const p = fights.inFront(8);
      if (p) setTimeout(() => d.waveBack(p), 700);
    } else d.toast('Get close to a friend');
  };

  const press = (id: PadBtn, how?: 'jab' | 'uppercut' | 'hook') => {
    switch (id) {
      case 'jump':
        player.jump();
        break;
      case 'punch': {
        // A friend in front of you, not a guest: a jab their way (boxing.ts); else the fight's punch.
        if (!fights.inFront(1.25) && d.friendFace()) {
          const at = d.friendFace();
          if (!hands.play('jab', { target: at, onContact: () => d.friendJab() })) d.friendJab();
        } else fights.deskPunch(how !== undefined && how !== 'jab', how === 'uppercut' ? 'uppercut' : 'hook');
        break;
      }
      case 'slap':
        fights.deskSlap();
        break;
      case 'grab':
        interaction.useAim();
        break;
      case 'use':
        if (lounge.holdingDrink) lounge.sipHeld();
        else loose.useDesk();
        break;
      case 'throw':
        if (lounge.holdingDrink) lounge.throwHeld();
        else loose.throwDesk();
        break;
      case 'drop':
        dispatchKey('KeyQ', true, window);
        dispatchKey('KeyQ', false, window);
        break;
      case 'cheers': {
        const ok = lounge.clinkable();
        if (ok) hands.play('cheers');
        dispatchKey('KeyG', true, window);
        dispatchKey('KeyG', false, window);
        break;
      }
      case 'highfive':
      case 'fistbump':
      case 'wave':
        offerGesture(id);
        break;
      case 'block':
        break;
    }
  };

  const pad = d.touch
    ? new PhonePad(d.touchRoot, {
        press,
        hold: (_id, down) => dispatchKey('KeyH', down, window),
        recenter: () => {
          gyro.recenter();
          d.toast('Level set: hold the phone however is comfortable');
        },
      })
    : null;

  // The on / off buttons in the top bar: tilt-look on a phone, hands on a desktop.
  const bar = document.querySelector('#hud .actions');
  let tiltBtn: HTMLButtonElement | null = null;
  if (bar && gyro.supported) {
    tiltBtn = document.createElement('button');
    tiltBtn.id = 'tilt-btn';
    tiltBtn.title = 'Look around by moving your phone';
    tiltBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      gyro.setWanted(!gyro.wanted);
      d.toast(gyro.wanted ? 'Move your phone to look around · drag to turn' : 'Drag to look around');
    });
    bar.insertBefore(tiltBtn, document.getElementById('help-btn'));
  }
  const tiltLabel = () => {
    if (!tiltBtn) return;
    // (No sensor reading yet: maybe no gyro, or iOS waiting for its OK.)
    const t = gyro.wanted ? (gyro.available ? 'Tilt on' : 'Tilt …') : 'Tilt off';
    if (tiltBtn.textContent !== t) tiltBtn.textContent = t;
    tiltBtn.classList.toggle('active', gyro.wanted && gyro.available);
  };
  gyro.onChange = tiltLabel;
  tiltLabel();
  if (bar && !d.touch) {
    const b = document.createElement('button');
    b.id = 'hands-btn';
    b.title = 'Show your hands (they act out slaps, punches, grabbing and drinking)';
    const label = () => (b.textContent = hands.enabled ? 'Hands on' : 'Hands off');
    label();
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      hands.enabled = !hands.enabled;
      try {
        localStorage.setItem(HANDS_KEY, hands.enabled ? 'on' : 'off');
      } catch {
        /* not saved */
      }
      label();
    });
    bar.insertBefore(b, document.getElementById('help-btn'));
  }

  const ctx: PhoneCtx = { live: false, canJump: false, seated: false, fight: false, facing: false, near: false, see: false, holding: false, use: null, give: false, clinkable: false, grab: false, friend: false };
  let ctxT = 0;
  let sawTilt = false;

  return {
    hands,
    gyro,
    pad,
    /** From a tap (the entry screen's buttons, the toggle): iOS asks for the motion sensor. */
    requestTilt: () => void gyro.request(),
    /** A gesture offered from the chat's quick buttons: the hand acts it out too. */
    gesture: (k: Gesture) => hands.play(k, { target: null }),
    update(dt: number) {
      const inXR = player.inXR;
      hands.update(dt, !inXR && d.handsAllowed());
      if (!pad) return;
      // The center of the view is what Grab takes (as a controller's crosshair).
      interaction.aimCenter = !inXR && d.live();
      pad.setRecenter(player.tilting && d.live());
      if (player.tilting && !sawTilt) {
        sawTilt = true;
        d.toast('Move your phone to look around · drag to turn · ◎ levels the view');
      }
      // The context, a few times a second (the people in front of you don't change every frame).
      ctxT -= dt;
      if (ctxT > 0) return;
      ctxT = 0.12;
      const live = !inXR && d.live();
      const holding = lounge.holdingDrink || loose.holding;
      const front = live ? fights.inFront(6) : null;
      const close = front && Math.hypot(front.pos.x - player.feet().x, front.pos.z - player.feet().z);
      ctx.live = live;
      ctx.canJump = d.canJump();
      ctx.seated = !!player.seated;
      ctx.fight = fights.active;
      ctx.facing = live && (!!fights.slapTarget() || !!d.friendFace());
      ctx.near = !!front && close! < 1.6;
      ctx.see = !!front || (live && !!d.friendNear(8));
      ctx.holding = holding;
      ctx.use = lounge.holdingDrink ? 'Sip' : loose.deskUse();
      ctx.give = holding && !!front && close! < 1.4;
      ctx.clinkable = lounge.holdingDrink && lounge.clinkable();
      const label = live && !holding ? interaction.hoverLabel() : null;
      ctx.grab = !!label && /^(pick up|take)\b/i.test(label);
      ctx.friend = live && !!d.friendNear(2.8);
      pad.show(phoneButtons(ctx));
    },
    /** Friends see your hand while it acts (the hand and its wrist, world), else null. */
    syncHands: () => hands.syncHands(),
    syncWrists: () => hands.syncWrists(),
    syncFingers(): { l: FingerPose; r: FingerPose } | null {
      return hands.syncSide() ? { l: hands.fingers('l'), r: hands.fingers('r') } : null;
    },
  };
}

export type FirstPerson = ReturnType<typeof setupFirstPerson>;
export type { HandAct };
