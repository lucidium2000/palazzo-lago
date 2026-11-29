import * as THREE from 'three';
import type { Viewpoint } from '../player';
import { REGION, swatch, swatchUV, tileOrigin, uvRect } from './art';
import { box } from './cabinet';
import { PushButton } from './controls';
import type { DeskStation } from './desk';
import { floorEmit, type FloorEnv, type FloorFrame, type FloorGame } from './floor';
import { num, text } from './font';
import { RINK } from './hockeyphys';
import { HockeyMatch, type MatchEvent, type Side } from './hockeynet';
import { friendNear, type ArcadeFriend, type ArcadeSession } from './net';
import { CabinetSound } from './synth';
import type { ArcadeSlot } from './index';

/**
 * PUCK PALAZZO: an air-hockey table. Press START at your end ($1) and play
 * the house to seven; a friend walking up to the house's end (START there,
 * or just grabbing its mallet) takes the house's mallet mid-game, as it
 * stands. In VR you grab your mallet and slide it on the table; on a screen
 * the stick drives it.
 *
 * Between headsets it's one match everyone runs (hockeynet.ts): each
 * player's mallet goes out 30 times a second, the puck belongs to whoever's
 * half it is in (or who just hit it), goals are called by the defender's
 * machine, and spectators see the same game. Walk away and your side goes to
 * a friend standing at your end, else back to the house (or the game ends if
 * nobody else is playing).
 */

const H = 0.8;
export { HOCKEY_TO } from './hockeynet';

function rinkCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, '#cfe9ff');
  gr.addColorStop(0.5, '#f4fbff');
  gr.addColorStop(1, '#cfe9ff');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 512);
  // Air holes.
  g.fillStyle = '#9db8d0';
  for (let y = 8; y < 512; y += 12) for (let x = 8 + ((y / 12) % 2) * 6; x < 256; x += 12) g.fillRect(x, y, 1, 1);
  g.strokeStyle = '#ff3b6b';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(0, 256);
  g.lineTo(256, 256);
  g.stroke();
  g.beginPath();
  g.arc(128, 256, 46, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#2a7bff';
  for (const y of [0, 512]) {
    g.beginPath();
    g.arc(128, y, 60, 0, Math.PI * 2);
    g.stroke();
  }
  g.strokeStyle = '#2a7bff';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 128);
  g.lineTo(256, 128);
  g.moveTo(0, 384);
  g.lineTo(256, 384);
  g.stroke();
  g.save();
  g.translate(128, 256);
  g.rotate(-Math.PI / 2);
  g.globalAlpha = 0.25;
  text(g, 'PUCK PALAZZO', 0, -10, '#0b1a40', 3, 'center');
  g.restore();
  return c;
}

function paintHockey(g: CanvasRenderingContext2D, tile: number) {
  // The table's apron (tile 7's side region, drawn wide) and its sign (marquee).
  const [ox, oy] = tileOrigin(tile);
  g.save();
  g.translate(ox, oy);
  const r = REGION.side;
  const gr = g.createLinearGradient(0, 0, 0, r.h);
  gr.addColorStop(0, '#0a1a3a');
  gr.addColorStop(1, '#2a0a3a');
  g.fillStyle = gr;
  g.fillRect(r.x, r.y, r.w, r.h);
  g.strokeStyle = '#3ad8ff';
  g.lineWidth = 6;
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.moveTo(0, 60 + k * 80);
    g.lineTo(r.w, 20 + k * 80);
    g.stroke();
  }
  g.save();
  g.translate(r.w / 2, 256);
  g.rotate(-Math.PI / 2);
  g.shadowColor = '#3ad8ff';
  g.shadowBlur = 10;
  text(g, 'PUCK PALAZZO', 0, -14, '#ffffff', 3, 'center');
  g.restore();
  const m = REGION.marquee;
  g.fillStyle = '#0a1a3a';
  g.fillRect(m.x, m.y, m.w, m.h);
  g.strokeStyle = '#ff3b6b';
  g.lineWidth = 3;
  g.strokeRect(m.x + 3, m.y + 3, m.w - 6, m.h - 6);
  g.save();
  g.shadowColor = '#3ad8ff';
  g.shadowBlur = 12;
  text(g, 'PUCK', m.x + m.w / 2, m.y + 12, '#ffffff', 5, 'center');
  text(g, 'PALAZZO', m.x + m.w / 2, m.y + 56, '#3ad8ff', 5, 'center');
  g.restore();
  g.restore();
}

export class Hockey implements FloorGame {
  readonly id = 'hockey';
  readonly title = 'PUCK PALAZZO';
  readonly center: THREE.Vector3;
  readonly viewpoints: Viewpoint[] = [];
  readonly desk: DeskStation = {
    id: 'hockey',
    buttons: ['START', '', ''],
    help: 'PUCK PALAZZO · Arrows/WASD move your mallet · Space start ($1) · Esc leave',
  };
  readonly group = new THREE.Group();
  /** The match (shared with the room when there is one). */
  readonly match = new HockeyMatch(null);
  private malletMesh: THREE.Mesh[] = [];
  private puckMesh: THREE.Mesh;
  private sound: CabinetSound;
  private starts: PushButton[] = [];
  private session: ArcadeSession | null = null;
  private time = 0;
  private board: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture };
  private boardT = 0;
  private inv = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();
  /** Seconds I've been away from my side of a running game (to hand it on). */
  private awayT = 0;
  /** Grabbing a mallet I don't hold yet asks for that side (once per grab). */
  private grabAsked = [false, false];

  get puck() {
    return this.match.puck;
  }
  get mallets() {
    return this.match.mallets;
  }
  get score() {
    return this.match.score;
  }
  get phase() {
    return this.match.phase;
  }
  private get target() {
    return this.match.target;
  }

  constructor(
    private env: FloorEnv,
    slot: ArcadeSlot,
    atlas: CanvasRenderingContext2D,
  ) {
    const tile = 7;
    paintHockey(atlas, tile);
    this.group.position.copy(slot.pos);
    this.group.rotation.y = slot.yaw;
    this.group.name = 'hockey';
    env.bakeRoot.add(this.group);
    this.group.updateMatrixWorld(true);
    this.inv.copy(this.group.matrixWorld).invert();
    this.center = slot.pos.clone();
    const m = env.mats;
    const sw = (c: string) => swatchUV(swatch(c));
    const W = RINK.halfW * 2,
      L = RINK.halfL * 2;
    // Body with the art on its long sides, legs, rails.
    const body = new THREE.Mesh(
      box(W + 0.16, 0.28, L + 0.16, (f) => (f === 0 || f === 1 ? uvRect(tile, REGION.side) : sw('#0a1a3a'))),
      m.art,
    );
    body.position.set(0, H - 0.14, 0);
    this.group.add(body);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(
          box(0.08, H - 0.28, 0.08, () => sw('#1a1a22')),
          m.body,
        );
        leg.position.set(sx * (W / 2 - 0.02), (H - 0.28) / 2, sz * (L / 2 - 0.05));
        this.group.add(leg);
      }
    for (const sx of [-1, 1]) {
      const rail = new THREE.Mesh(
        box(0.08, 0.05, L + 0.16, () => sw('#3ad8ff')),
        m.lit,
      );
      rail.position.set(sx * (W / 2 + 0.04), H + 0.025, 0);
      this.group.add(rail);
    }
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const seg = (W - RINK.goalHalf * 2) / 2 + 0.08;
        const end = new THREE.Mesh(
          box(seg, 0.05, 0.08, () => sw('#ff3b6b')),
          m.lit,
        );
        end.position.set(sx * (RINK.goalHalf + seg / 2), H + 0.025, sz * (L / 2 + 0.04));
        this.group.add(end);
      }
      const slotBox = new THREE.Mesh(
        box(RINK.goalHalf * 2, 0.02, 0.08, () => sw('#050507')),
        m.body,
      );
      slotBox.position.set(0, H - 0.01, sz * (L / 2 + 0.04));
      this.group.add(slotBox);
    }
    // The rink surface (its own small texture).
    const rt = new THREE.CanvasTexture(rinkCanvas());
    rt.colorSpace = THREE.SRGBColorSpace;
    const rink = new THREE.Mesh(
      new THREE.PlaneGeometry(W, L),
      new THREE.MeshStandardMaterial({
        map: rt,
        roughness: 0.25,
        metalness: 0,
      }),
    );
    rink.rotation.x = -Math.PI / 2;
    rink.position.y = H + 0.001;
    this.group.add(rink);
    // Overhead sign with the score, both ways (live canvas), on a post.
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    this.board = { g: c.getContext('2d')!, tex };
    const signMat = new THREE.MeshBasicMaterial({
      map: tex,
      toneMapped: false,
    });
    for (const k of [0, 1]) {
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.3), signMat);
      // Back to back: one faces each end of the table.
      sign.position.set(W / 2 + 0.2, 1.95, k ? -0.012 : 0.012);
      sign.rotation.y = k ? Math.PI : 0;
      sign.userData.dynamic = true;
      this.group.add(sign);
    }
    const post = new THREE.Mesh(
      box(0.05, 1.8, 0.05, () => sw('#2a2a36')),
      m.body,
    );
    post.position.set(W / 2 + 0.2, 0.9, 0);
    this.group.add(post);
    const head = new THREE.Mesh(
      box(0.84, 0.34, 0.02, (f) => (f === 4 || f === 5 ? uvRect(tile, REGION.marquee) : sw('#0a1a3a'))),
      m.lit,
    );
    head.position.set(W / 2 + 0.2, 2.3, 0);
    this.group.add(head);
    // Puck and mallets (live).
    this.puckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(RINK.puckR, RINK.puckR, 0.012, 20),
      new THREE.MeshStandardMaterial({
        color: 0xff2a4a,
        roughness: 0.4,
        emissive: 0x400010,
      }),
    );
    this.puckMesh.userData.dynamic = true;
    this.group.add(this.puckMesh);
    const mg = new THREE.LatheGeometry(
      [
        [0, 0],
        [RINK.malletR, 0],
        [RINK.malletR, 0.018],
        [0.022, 0.03],
        [0.018, 0.06],
        [0.026, 0.075],
        [0.022, 0.09],
        [0, 0.092],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      20,
    );
    [0xff5ab4, 0x3ad8ff].forEach((col) => {
      const mm = new THREE.Mesh(mg, new THREE.MeshStandardMaterial({ color: col, roughness: 0.35 }));
      mm.userData.dynamic = true;
      this.group.add(mm);
      this.malletMesh.push(mm);
    });
    // START at each end, and the play spots.
    for (const side of [0, 1] as const) {
      const dir = side === 0 ? 1 : -1;
      const frame = new THREE.Matrix4().makeTranslation(dir * (W / 2 + 0.04), H + 0.05, dir * (L / 2 - 0.12)).premultiply(this.group.matrixWorld);
      this.starts.push(new PushButton(env.inst, frame, new THREE.Color(side ? 0x3ad8ff : 0xff5ab4)));
      const stand = new THREE.Vector3(0, 0, dir * (L / 2 + 0.45)).applyMatrix4(this.group.matrixWorld).setY(0);
      this.viewpoints.push({
        id: `hockey${side}`,
        label: 'Puck Palazzo',
        position: stand,
        yaw: slot.yaw + (side === 0 ? 0 : Math.PI),
        pitch: -0.62,
        eye: 1.5,
        back: 0.25,
        portrait: { back: 0.7, eye: 1.9, pitch: -0.8 },
      });
      // Grab your mallet (VR).
      env.hands.register({
        radius: 0.1,
        at: () => this.tmpV.set(this.mallets[side].x, H + 0.07, this.mallets[side].z).applyMatrix4(this.group.matrixWorld),
        enabled: () => this.canGrab(side),
        grab: () => 'drag',
        drag: (_h, pos) => {
          if (!this.match.canDrive(side)) {
            // The house's mallet (or nobody's) in a running game: grabbing it is asking to play that side.
            if (!this.grabAsked[side]) {
              this.grabAsked[side] = true;
              this.start(side);
            }
            return;
          }
          const l = this.tmpV.copy(pos).applyMatrix4(this.inv);
          this.target[side] = { x: l.x, z: l.z };
        },
        release: () => {
          this.grabAsked[side] = false;
          this.target[side] = null;
        },
      });
    }
    this.sound = new CabinetSound(env.audio, this.puckMesh, {
      ref: 1.6,
      volume: 0.4,
    });
    if (env.colliders) env.world.addLocalBox(this.group, 0, 0, W + 0.16, L + 0.16, 'arcade hockey');
    this.match.onEvent = (e) => this.onMatch(e);
  }

  /** Can my hand take this mallet? (Mine, nobody's game, or the house's / an empty side to ask for.) */
  private canGrab(side: Side) {
    const m = this.match;
    if (m.canDrive(side)) return true;
    if (m.phase !== 'play' || m.mySide !== null) return false;
    const h = m.sides[side];
    return h === 'ai' || h === '';
  }

  private friendName(id: string) {
    if (id === 'ai') return 'HOUSE';
    if (id === this.match.self) return this.env.name();
    return this.session?.friendList().find((f) => f.id === id)?.name ?? 'FRIEND';
  }

  private start(side: Side) {
    const m = this.match;
    if (m.phase === 'idle') {
      if (!this.env.pay('Puck Palazzo')) return;
    }
    const r = m.start(side);
    if (r === 'taken') this.env.toast(m.mySide !== null ? 'You already have a mallet' : 'Both mallets are taken: watch, or wait for a side to come free', 'info');
    else if (r === 'asked') this.env.toast("Taking the house's mallet…", 'info');
  }

  connect(s: ArcadeSession | null) {
    this.session = s;
    const m = this.match;
    if (!s) {
      m.link = null;
      return;
    }
    // My own game carries into the room under my room id; anyone else's is gone.
    const old = m.self;
    m.link = {
      self: s.selfId,
      send: (d) => floorEmit(s, this.id, d),
      here: (id) => s.friendList().some((f) => f.id === id),
      watched: () => s.friendList().some((f) => friendNear(f, this.center.x, this.center.z, 16)),
    };
    m.sides = m.sides.map((h) => (h === old ? s.selfId : h === 'ai' || h === '' ? h : '')) as [string, string];
    if (m.auth === old) m.auth = s.selfId;
    if (m.by === old) m.by = s.selfId;
    if (m.gby === old) m.gby = s.selfId;
  }

  receive(f: ArcadeFriend, d: Record<string, unknown>) {
    this.match.receive(f.id, d);
  }

  private onMatch(e: MatchEvent) {
    const m = this.match;
    switch (e.k) {
      case 'rail':
        this.sound.sfx('clunk', Math.min(1, e.speed / 3), 2.2);
        break;
      case 'hit':
        this.sound.sfx('bounce', Math.min(1, e.speed / 2), 1.6);
        if (e.side === m.mySide) this.env.haptic('right', Math.min(1, 0.3 + e.speed / 4), 25);
        break;
      case 'goal':
        this.sound.sfx('buzzer', 0.4);
        break;
      case 'start':
        this.sound.sfx('start', 1);
        break;
      case 'scored':
        this.sound.sfx(m.mySide === null || e.scorer === m.mySide ? 'fanfare' : 'hurt', 0.8);
        break;
      case 'over': {
        const mine = m.mySide;
        if (mine === null) break;
        const won = e.winner === mine;
        const opp = m.sides[1 - mine];
        this.env.toast(won ? `You win at Puck Palazzo, ${m.score[mine]}-${m.score[1 - mine]}!` : `${opp === 'ai' ? 'The house' : this.friendName(opp)} wins at Puck Palazzo`, won ? 'win' : 'info');
        if (won && opp === 'ai') {
          const n =
            this.env
              .name()
              .replace(/[^A-Za-z0-9]/g, '')
              .toUpperCase()
              .slice(0, 3) || 'YOU';
          this.env.submit?.(this.id, n, (m.score[mine] - m.score[1 - mine]) * 3 + 10);
        }
        break;
      }
      case 'roster': {
        const self = m.self;
        for (const s of [0, 1] as const) {
          const was = e.was[s],
            now = e.now[s];
          if (was === now || m.phase === 'idle') continue;
          if (now === self) {
            this.env.toast(
              was === 'ai' ? "You have the house's mallet: first to 7!" : was && was !== '' ? `${this.friendName(was)} stepped away: the table is yours` : 'Your mallet: first to 7!',
              'win',
            );
            // Your mallet starts where it is (the house's or your friend's, now yours): no jump.
            this.target[s] = null;
          } else if (human(now) && was === 'ai' && m.mySide !== null) {
            this.env.toast(`${this.friendName(now)} takes on you at Puck Palazzo!`, 'win');
            this.sound.sfx('fanfare', 0.8);
          } else if (now === 'ai' && human(was) && m.mySide !== null && was !== self) this.env.toast(`${this.friendName(was)} left the table: the house takes over`, 'info');
        }
        break;
      }
      case 'taken':
        this.env.toast('Someone else has that mallet', 'info');
        break;
    }
  }

  update(f: FloorFrame) {
    const dt = f.dt;
    this.time += dt;
    const m = this.match;
    // My side of a running game, and I've walked off: hand it on (to a friend at my end, else back to the house).
    const mine = m.mySide;
    if (mine !== null && m.phase === 'play' && !f.desk && (!f.inXR || f.dist > 2.5)) {
      this.awayT += dt;
      if (this.awayT > 1.2) {
        this.awayT = 0;
        this.target[mine] = null;
        m.leave(this.friendAtEnd(mine));
      }
    } else this.awayT = 0;
    const near = f.dist < 14;
    // START buttons (hands, or A on the desk pad at that end).
    const touch = f.inXR && f.dist < 3.5 ? this.env.touch : null;
    if (touch) touch.gather(this.env.hands);
    for (const side of [0, 1] as const) if (this.starts[side].update(touch, !!f.desk && f.desk.spot === side && f.desk.pad.a)) this.start(side);
    // Desk driving: the stick moves your mallet (forward = toward the far end).
    if (f.desk) {
      const side = f.desk.spot as Side;
      if (m.canDrive(side)) {
        const s = side === 0 ? 1 : -1;
        const ml = m.mallets[side];
        const tgt = (this.target[side] ??= { x: ml.x, z: ml.z });
        tgt.x += f.desk.pad.x * s * 1.9 * dt;
        tgt.z += -f.desk.pad.y * s * 1.9 * dt;
        const r = RINK.malletR;
        tgt.x = Math.max(-RINK.halfW + r, Math.min(RINK.halfW - r, tgt.x));
        tgt.z = side === 0 ? Math.max(r, Math.min(RINK.halfL - r, tgt.z)) : Math.min(-r, Math.max(-RINK.halfL + r, tgt.z));
      }
    }
    // Run the match while anyone could see it, or while it's mine (it ticks on for the room).
    if (near || mine !== null || m.iAmMaster) m.step(dt);
    if (near) this.place();
    this.boardT -= dt;
    if (near && this.boardT <= 0) {
      this.boardT = m.phase === 'play' ? 0.15 : 1;
      this.drawBoard();
    }
  }

  /** A friend standing at my end of the table (to hand my mallet to), or null. */
  private friendAtEnd(side: Side): string | null {
    const s = this.session;
    if (!s) return null;
    const v = this.viewpoints[side].position;
    const other = this.match.sides[1 - side];
    let best: string | null = null;
    for (const f of s.friendList()) if (f.id !== other && friendNear(f, v.x, v.z, 0.9) && (!best || f.id < best)) best = f.id;
    return best;
  }

  leaveDesk() {
    this.target[0] = this.target[1] = null;
  }

  sleep() {
    const m = this.match;
    if (m.mySide !== null && m.phase === 'play') m.leave(null);
    this.target[0] = this.target[1] = null;
  }

  private place() {
    const m = this.match;
    this.puckMesh.position.set(m.view.x, H + 0.006, m.view.z);
    for (let s = 0; s < 2; s++) this.malletMesh[s].position.set(m.mallets[s].x, H, m.mallets[s].z);
  }

  private drawBoard() {
    const { g, tex } = this.board;
    const m = this.match;
    g.fillStyle = '#05040c';
    g.fillRect(0, 0, 256, 96);
    g.imageSmoothingEnabled = false;
    if (m.phase === 'idle') {
      text(g, 'PUCK PALAZZO', 128, 10, '#3ad8ff', 2, 'center');
      text(g, Math.floor(this.time) % 2 ? 'PRESS START  $1' : 'FIRST TO 7', 128, 48, '#ffffff', 2, 'center');
      text(g, 'PLAY THE HOUSE OR A FRIEND', 128, 76, '#ff5ab4', 1, 'center');
    } else {
      // Pink end (side 0) on the left, blue on the right.
      num(g, m.score[0], 64, 20, '#ff5ab4', 6, 'center');
      num(g, m.score[1], 192, 20, '#3ad8ff', 6, 'center');
      text(g, '-', 128, 34, '#ffffff', 3, 'center');
      text(
        g,
        this.friendName(m.sides[0] || 'ai')
          .toUpperCase()
          .slice(0, 10),
        64,
        78,
        '#ffffff',
        1,
        'center',
      );
      text(
        g,
        this.friendName(m.sides[1] || 'ai')
          .toUpperCase()
          .slice(0, 10),
        192,
        78,
        '#ffffff',
        1,
        'center',
      );
      if (m.phase === 'over') text(g, 'GAME', 128, 64, '#ffd34d', 2, 'center');
    }
    tex.needsUpdate = true;
  }
}

const human = (h: string) => h !== '' && h !== 'ai';
