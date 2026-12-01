import * as THREE from 'three';
import {
  BetRejected,
  losingPockets,
  pocketColor,
  pocketLabel,
  RouletteGame,
  SPOTS_BY_ID,
  WHEEL_ORDER,
  type Pocket,
} from '../../rules/roulette';
import { makeChip, makeChipStack, CHIP_HEIGHT } from '../chips';
import { ChipRail } from '../chiprail';
import { bakeStatic, dynamic } from '../merge';
import { assets } from '../assets';
import { easeInOut, money, Tweens, type GameContext } from '../game';
import { CanvasPanel, GOLD, GOLD_LIGHT, roundRect, SERIF } from '../panel';
import type { Viewpoint } from '../player';
import { CHIP_DENOMS, radial, toTexture, wood, type ChipDenom } from '../textures';
import { DealerClock } from '../../rules/dealerclock';
import { luckOf } from '../luckhub';
import { aimFor, sampleAt, simulateSpin, type SpinPlan } from './ballsim';
import { describeSpot, FELT, FELT_SIZE, feltTexture, spotAnchor, spotAt, WHEEL_CENTER } from './layout';

export const TOP = 0.8; // felt height
const POCKETS = WHEEL_ORDER.length;
const SECTOR = (Math.PI * 2) / POCKETS;
const R = { bowl: 0.43, track: 0.372, pocket: 0.218, numbersIn: 0.248, numbersOut: 0.288 };

/** One spin as the table running it announces it (net/tablesync.ts). */
export interface RouletteSpin {
  pocket: Pocket;
  seed: number;
  rotor: number;
  /** The rotor's angle as the ball went in. */
  a0: number;
}

export class RouletteTable {
  readonly group = new THREE.Group();
  readonly game: RouletteGame;
  readonly viewpoint: Viewpoint;
  private rotor = new THREE.Group();
  private ball: THREE.Mesh;
  private rotorAngle = 0;
  private rotorSpeed = 0.35;
  private spin: { t: number; target: Pocket; plan: SpinPlan; aim: number; rotor0: number; hit: number } | null = null;
  private ballRest: Pocket | null = null;
  private stacks = new Map<string, THREE.Group>();
  private ghost: THREE.Group;
  private dolly: THREE.Mesh;
  chip: ChipDenom = 5;
  private panel: CanvasPanel;
  /** Your chips on the rail (VR: pick them up and set them on the layout). */
  rail!: ChipRail;
  /** Winnings already credited but still being pushed across to you. */
  private away = 0;

  /** The floating 3D control panel is for VR; screens use the on-screen controls. */
  /** What the table says now: no more bets, the hovered bet, the last result, or place your bets. */
  statusLine(): string {
    const hover = this.hoverSpot ? SPOTS_BY_ID.get(this.hoverSpot) : null;
    return this.game.phase === 'spinning' || this.closed
      ? 'No more bets'
      : hover
        ? `${describeSpot(hover)}  ·  pays ${hover.payout} to 1`
        : this.lastResult && !this.game.totalBet
          ? `Last: ${pocketLabel(this.lastResult.pocket)} ${pocketColor(this.lastResult.pocket)}  ·  ${this.lastResult.net >= 0 ? 'won' : 'lost'} ${money(Math.abs(this.lastResult.net))}`
          : `Place your bets${this.game.totalBet ? ' · ' + money(this.game.totalBet) + ' down' : ''}${this.untilCall !== null ? ` · the croupier spins in ${Math.ceil(this.untilCall)}s` : ''}`;
  }

  setPanelVisible(v: boolean) {
    this.panel.mesh.visible = v;
  }

  get canUndo() {
    return this.bettingOpen && this.undoStack.length > 0;
  }

  /** Taking bets (betting phase, and "No more bets" not yet called). */
  get bettingOpen(): boolean {
    return this.game.phase === 'betting' && !this.closed;
  }

  /** Seconds until the croupier calls "No more bets" (null: not counting). */
  get untilCall(): number | null {
    return this.net?.role === 'guest' ? null : this.dealer.untilCall(this.time);
  }

  selectChip(d: ChipDenom) {
    this.chip = d;
    this.ctx.sound.play('click', this.panel.mesh, { volume: 0.5 });
    this.panel.redraw();
  }
  private board: CanvasPanel;
  private tweens = new Tweens();
  private hoverSpot: string | null = null;
  private ballLoop: ReturnType<GameContext['sound']['loop']>;
  private undoStack: { spotId: string; amount: number }[] = [];
  private lastResult: { pocket: Pocket; net: number } | null = null;
  /** Hooks for the croupier and onlookers. */
  onSpin: (() => void) | null = null;
  /** The croupier calls "No more bets" (the spin follows a moment later). */
  onCall: (() => void) | null = null;
  /**
   * The croupier spins when he sees you're ready (rules/dealerclock.ts): bets
   * down and nobody touching the layout for a few seconds, or the betting
   * window run out. No SPIN button needed (READY tells him you're done).
   * In a shared room the host's croupier decides for everyone.
   */
  readonly dealer = new DealerClock();
  /** Your friends' layouts (shared room, host side): anyone betting, and a signature that changes as they place chips. */
  others: (() => { bets: boolean; layout: string } | null) | null = null;
  /** Someone at this table is holding chips (on their way to the layout). */
  placing: (() => boolean) | null = null;
  /** "No more bets" has been called: the layout is closed until the spin. */
  private closed = false;
  private closedAt = 0;
  private time = 0;
  /** After a result: the payout and the sweep before the croupier looks for the next round. */
  private payUntil = 0;
  private minWarned = '';
  onResult: ((pocket: Pocket, staked: number, returned: number) => void) | null = null;

  constructor(
    private ctx: GameContext,
    position: THREE.Vector3,
  ) {
    this.game = new RouletteGame(ctx.bankroll);
    this.group.position.copy(position);
    ctx.scene.add(this.group);

    this.buildTable();
    this.buildWheel();
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.0105, 20, 14),
      new THREE.MeshStandardMaterial({ color: 0xfbfbf6, roughness: 0.12, envMapIntensity: 1.2 }),
    );
    this.ball.castShadow = ctx.quality.shadows;
    this.ball.raycast = () => {};
    this.wheelGroup.add(this.ball);
    this.placeBallOnTrack(0);

    this.ghost = new THREE.Group();
    const ghostChip = makeChip(5);
    ghostChip.material = (ghostChip.material as THREE.Material[]).map((m) => {
      const c = m.clone();
      c.transparent = true;
      c.opacity = 0.55;
      return c;
    });
    this.ghost.add(ghostChip);
    this.ghost.visible = false;
    this.group.add(this.ghost);

    this.dolly = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.024, 0.07, 20),
      new THREE.MeshStandardMaterial({ color: 0xf3dc9a, metalness: 0.9, roughness: 0.25 }),
    );
    this.dolly.visible = false;
    this.dolly.raycast = () => {};
    this.group.add(this.dolly);

    this.panel = this.buildPanel();
    this.board = this.buildBoard();
    this.ballLoop = ctx.sound.loop('ballRoll', this.ball);

    // Player stands on the +Z side of the table, centred on the layout.
    const seat = new THREE.Vector3(0.0, 0, 0.95).add(position);
    this.viewpoint = { id: 'roulette', label: 'Roulette', position: seat, yaw: 0, pitch: -0.74, eye: 1.72, back: 0.32 };
    // On a tall phone screen: a bird's-eye view down the table, wheel at the top.
    this.group.updateMatrixWorld(true);
    this.viewpoint.portrait = { at: new THREE.Vector3(-0.2, 0, 0).applyMatrix4(this.group.matrixWorld), yaw: this.group.rotation.y + Math.PI / 2, back: 0.42, eye: 2.75, pitch: -1.33 };

    ctx.bankroll.onChange(() => this.panel.redraw());
    addEventListener('keydown', (e) => this.onKey(e));

    // Merge static parts per material to keep draw calls low.
    bakeStatic(this.rotor);
    dynamic(this.rotor);
    dynamic(this.ball);
    dynamic(this.ghost);
    dynamic(this.dolly);
    this.buildRack();
    bakeStatic(this.group, { shadows: ctx.quality.shadows });
  }

  private wheelGroup = new THREE.Group();

  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------

  private buildTable() {
    const q = this.ctx.quality;
    const woodTex = toTexture(wood(512));
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(3, 3);
    const woodMat = assets.material('walnut', { repeat: [3, 1], rough: 0.55, fallback: () => new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.35, envMapIntensity: 1 }) });
    // Padded rail: real leather grain (Poly Haven), deepened to a burgundy.
    const leather = assets.material('leather', { repeat: 3, rough: 0.85, tint: 0x8a3a3a, envIntensity: 0.6, fallback: () => new THREE.MeshStandardMaterial({ color: 0x4a1418, roughness: 0.55, envMapIntensity: 0.6 }) });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.3 });

    const cx = (FELT.x0 + FELT.x1) / 2,
      cz = (FELT.z0 + FELT.z1) / 2;
    const fw = FELT_SIZE.w,
      fd = FELT_SIZE.d;

    // Felt.
    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fd),
      new THREE.MeshStandardMaterial({
        map: feltTexture(q.texSize),
        // Fine cloth weave from the velvet scan, very subtle.
        normalMap: assets.pbr('velvet', [14, 5])?.normalMap ?? null,
        normalScale: new THREE.Vector2(0.25, 0.25),
        roughness: 0.92,
        envMapIntensity: 0.25,
      }),
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.set(cx, TOP, cz);
    felt.receiveShadow = q.shadows;
    felt.name = 'felt';
    this.group.add(felt);
    this.ctx.interaction.register({
      object: felt,
      kind: 'surface',
      // VR: point and press a spot with your index finger to put the chosen chip there (once per press).
      pokeable: true,
      felt: true,
      enabled: () => this.bettingOpen,
      label: (e) => {
        const p = this.group.worldToLocal(e.hit.point.clone());
        const spot = spotAt(p.x, p.z);
        return spot ? `${describeSpot(spot)} · ${money(this.chip)}` : null;
      },
      onSelect: (e) => {
        const p = this.group.worldToLocal(e.hit.point.clone());
        const spot = spotAt(p.x, p.z);
        if (spot) this.bet(spot.id);
      },
      onHover: (e) => {
        if (!e) return this.setHover(null);
        const p = this.group.worldToLocal(e.hit.point.clone());
        this.setHover(spotAt(p.x, p.z)?.id ?? null);
      },
    });

    // Padded rail: an extruded rounded-rectangle ring.
    const pad = 0.1;
    const outer = roundedRectShape(cx, cz, fw + pad * 2, fd + pad * 2, 0.16);
    const hole = roundedRectShape(cx, cz, fw, fd, 0.08);
    outer.holes.push(new THREE.Path(hole.getPoints(48)));
    const railGeo = new THREE.ExtrudeGeometry(outer, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.03, bevelSegments: 4, curveSegments: 16 });
    railGeo.rotateX(Math.PI / 2);
    const rail = new THREE.Mesh(railGeo, leather);
    rail.position.y = TOP + 0.06;
    rail.castShadow = q.shadows;
    this.group.add(rail);

    // Wooden apron and cabinet under the felt.
    const apronShape = roundedRectShape(cx, cz, fw + pad * 2 + 0.04, fd + pad * 2 + 0.04, 0.18);
    const apronGeo = new THREE.ExtrudeGeometry(apronShape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 16 });
    apronGeo.rotateX(Math.PI / 2);
    const apron = new THREE.Mesh(apronGeo, woodMat);
    apron.position.y = TOP - 0.012;
    this.group.add(apron);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.26, 0.012, fd + 0.26), gold);
    trim.position.set(cx, TOP - 0.12, cz);
    this.group.add(trim);
    const body = new THREE.Mesh(new THREE.BoxGeometry(fw - 0.2, TOP - 0.2, fd - 0.2), woodMat);
    body.position.set(cx, (TOP - 0.2) / 2 + 0.06, cz);
    body.castShadow = q.shadows;
    this.group.add(body);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(fw - 0.1, 0.06, fd - 0.1), new THREE.MeshStandardMaterial({ color: 0x1a0f0a, roughness: 0.4 }));
    plinth.position.set(cx, 0.03, cz);
    this.group.add(plinth);

    // Contact shadow.
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(fw + 0.8, fd + 0.9),
      new THREE.MeshBasicMaterial({ map: toTexture(radial(128, 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0)')), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(cx, 0.012, cz);
    this.group.add(shadow);

    // Stools for the player and three neighbours.
    const stoolSeat = new THREE.CylinderGeometry(0.2, 0.18, 0.08, 24);
    const stoolPole = new THREE.CylinderGeometry(0.03, 0.03, 0.62, 10);
    const stoolBase = new THREE.CylinderGeometry(0.2, 0.22, 0.03, 24);
    for (const x of [-0.75, 0.95]) {
      const s = new THREE.Group();
      const seat = new THREE.Mesh(stoolSeat, leather);
      seat.position.y = 0.68;
      const pole = new THREE.Mesh(stoolPole, gold);
      pole.position.y = 0.33;
      const base = new THREE.Mesh(stoolBase, gold);
      base.position.y = 0.015;
      s.add(seat, pole, base);
      s.position.set(x, 0, 0.98);
      this.group.add(s);
    }
  }

  private buildWheel() {
    const w = this.wheelGroup;
    w.position.set(WHEEL_CENTER.x, TOP, WHEEL_CENTER.z);
    this.group.add(w);

    const woodTex = toTexture(wood(512));
    const bowlWood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.25, envMapIntensity: 1.2, side: THREE.DoubleSide });
    const trackMat = new THREE.MeshStandardMaterial({ color: 0x3b1d10, roughness: 0.18, envMapIntensity: 1.3, side: THREE.DoubleSide });
    const gold = new THREE.MeshStandardMaterial({ color: 0xe0b45a, metalness: 1, roughness: 0.18, envMapIntensity: 1.5 });

    // Bowl exterior and rim.
    const bowl = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          [0.36, 0.0],
          [0.43, 0.01],
          [0.445, 0.07],
          [0.44, 0.115],
          [0.425, 0.125],
          [0.405, 0.118],
        ].map(([r, y]) => new THREE.Vector2(r, y)),
        64,
      ),
      bowlWood,
    );
    w.add(bowl);
    // Ball track sloping in toward the rotor.
    const track = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          [0.405, 0.118],
          [0.385, 0.098],
          [0.36, 0.09],
          [0.33, 0.078],
          [0.3, 0.062],
          [0.292, 0.058],
        ].map(([r, y]) => new THREE.Vector2(r, y)),
        64,
      ),
      trackMat,
    );
    w.add(track);
    // Diamond deflectors on the lower track.
    const defl = new THREE.OctahedronGeometry(0.011, 0);
    defl.scale(1, 0.5, 2);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.2;
      const d = new THREE.Mesh(defl, gold);
      d.position.set(Math.cos(a) * 0.318, 0.074, -Math.sin(a) * 0.318);
      d.rotation.y = a;
      w.add(d);
    }

    // Rotor: numbers ring, pockets, frets, cone, turret.
    this.rotor.position.y = 0.0;
    w.add(this.rotor);
    const ringTex = rotorTexture(1024);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(R.pocket - 0.03, R.numbersOut, 76, 1),
      new THREE.MeshStandardMaterial({ map: ringTex, roughness: 0.3, envMapIntensity: 0.9 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.048;
    this.rotor.add(ring);
    const fretGeo = new THREE.BoxGeometry(0.06, 0.016, 0.0025);
    const fretMat = gold;
    const frets = new THREE.InstancedMesh(fretGeo, fretMat, POCKETS);
    const tmp = new THREE.Object3D();
    for (let i = 0; i < POCKETS; i++) {
      const a = (i + 0.5) * SECTOR;
      tmp.position.set(Math.cos(a) * 0.218, 0.056, -Math.sin(a) * 0.218);
      tmp.rotation.set(0, a, 0);
      tmp.updateMatrix();
      frets.setMatrixAt(i, tmp.matrix);
    }
    this.rotor.add(frets);
    const pocketWall = new THREE.Mesh(new THREE.CylinderGeometry(R.numbersIn, R.numbersIn, 0.014, 76, 1, true), gold);
    pocketWall.position.y = 0.055;
    this.rotor.add(pocketWall);
    const cone = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          [0.19, 0.05],
          [0.15, 0.062],
          [0.09, 0.078],
          [0.05, 0.085],
          [0.0, 0.088],
        ].map(([r, y]) => new THREE.Vector2(r, y)),
        64,
      ),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.2, envMapIntensity: 1.3, side: THREE.DoubleSide }),
    );
    this.rotor.add(cone);
    const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.016, 0.09, 16), gold);
    spindle.position.y = 0.13;
    this.rotor.add(spindle);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.014, 16, 12), gold);
    knob.position.y = 0.18;
    this.rotor.add(knob);
    for (let k = 0; k < 4; k++) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.11, 8), gold);
      arm.rotation.z = Math.PI / 2;
      arm.rotation.y = (k * Math.PI) / 2;
      arm.position.y = 0.115;
      const end = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), gold);
      end.position.set(Math.cos((k * Math.PI) / 2) * 0.055, 0.115, -Math.sin((k * Math.PI) / 2) * 0.055);
      this.rotor.add(arm, end);
    }
  }

  private buildPanel(): CanvasPanel {
    const p = new CanvasPanel(0.74, 1560, 420);
    // Sits just past the front rail, tilted up toward the player.
    p.mesh.position.set(0.12, TOP + 0.12, 0.6);
    p.mesh.rotation.x = -1.0;
    this.group.add(p.mesh);

    p.background = (ctx) => {
      roundRect(ctx, 4, 4, p.pxW - 8, p.pxH - 8, 28);
      ctx.fillStyle = 'rgba(16,11,8,0.86)';
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = GOLD_LIGHT;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `600 46px ${SERIF}`;
      ctx.fillText(`Chips ${money(this.ctx.bankroll.balance)}`, 40, 60);
      ctx.textAlign = 'right';
      ctx.fillText(`Bet ${money(this.game.totalBet)}`, p.pxW - 40, 60);
      ctx.textAlign = 'center';
      ctx.font = `italic 34px ${SERIF}`;
      ctx.fillStyle = '#cbb991';
      ctx.fillText(this.statusLine(), p.pxW / 2, 60);
      ctx.textAlign = 'left';
      ctx.font = `italic 30px ${SERIF}`;
      ctx.fillStyle = '#a99670';
      ctx.fillText('Your chips are on the rail to your left: pick', 40, 150);
      ctx.fillText('some up and set them on the layout. Pick a bet', 40, 192);
      ctx.fillText('back up to take it down.', 40, 234);
    };

    const btn = (id: string, x: number, label: string, onPress: () => void, enabled: () => boolean, w = 180) =>
      p.add({ id, x, y: 270, w, h: 110, label, onPress, enabled });
    const betting = () => this.game.phase === 'betting';
    btn('undo', 40, 'Undo', () => this.undo(), () => betting() && this.undoStack.length > 0);
    btn('clear', 240, 'Clear', () => this.clear(), () => betting() && this.game.bets.size > 0);
    btn('rebet', 440, 'Rebet', () => this.rebet(), () => this.game.canRebet);
    btn('double', 640, 'Double', () => this.double(), () => betting() && this.game.bets.size > 0);
    p.add({
      id: 'spin',
      x: 940,
      y: 130,
      w: 580,
      h: 250,
      label: () => (this.game.phase === 'spinning' ? 'Spinning…' : this.closed ? 'No more bets' : 'READY'),
      sub: () => (this.game.phase === 'spinning' ? 'good luck' : this.closed ? 'here we go' : 'the croupier spins when you are'),
      enabled: () => this.bettingOpen && this.game.bets.size > 0,
      active: () => this.bettingOpen && this.game.bets.size > 0,
      onPress: () => this.ready(),
    });
    p.register(this.ctx.interaction);
    p.redraw();
    return p;
  }

  /** The tall results display beside the wheel, like a real reader board. */
  private buildBoard(): CanvasPanel {
    const b = new CanvasPanel(0.36, 360, 1000, { transparent: false });
    b.mesh.position.set(WHEEL_CENTER.x - 0.62, 1.45, WHEEL_CENTER.z - 0.25);
    b.mesh.rotation.y = 0.5;
    this.group.add(b.mesh);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.025, 1.0, 12),
      new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.3 }),
    );
    pole.position.set(b.mesh.position.x, 0.5, b.mesh.position.z);
    this.group.add(pole);
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.39, 1.03, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xd4a94e, metalness: 1, roughness: 0.3 }),
    );
    frame.position.copy(b.mesh.position);
    frame.rotation.copy(b.mesh.rotation);
    frame.translateZ(-0.017);
    this.group.add(frame);
    b.background = (ctx) => {
      ctx.fillStyle = '#08060a';
      ctx.fillRect(0, 0, b.pxW, b.pxH);
      ctx.fillStyle = GOLD_LIGHT;
      ctx.textAlign = 'center';
      ctx.font = `italic 600 40px ${SERIF}`;
      ctx.fillText('Roulette', b.pxW / 2, 60);
      ctx.font = `22px ${SERIF}`;
      ctx.fillStyle = '#a99670';
      ctx.fillText('MIN $10  ·  MAX $500 STRAIGHT UP', b.pxW / 2, 96);
      const hist = this.game.history.slice(0, 14);
      hist.forEach((p, i) => {
        const y = 150 + i * 60;
        const col = pocketColor(p);
        const x = col === 'red' ? b.pxW * 0.3 : col === 'black' ? b.pxW * 0.7 : b.pxW * 0.5;
        ctx.fillStyle = col === 'red' ? '#ff4a4a' : col === 'black' ? '#f2f2f2' : '#3ddc84';
        ctx.font = `bold ${i === 0 ? 54 : 42}px ${SERIF}`;
        ctx.fillText(pocketLabel(p), x, y + (i === 0 ? 4 : 0));
      });
      if (hist.length === 0) {
        ctx.fillStyle = '#7d6d50';
        ctx.font = `italic 28px ${SERIF}`;
        ctx.fillText('Place your bets', b.pxW / 2, 300);
      }
    };
    b.redraw();
    return b;
  }

  // ---------------------------------------------------------------------------
  // Betting
  // ---------------------------------------------------------------------------

  /** Places a bet through the game's rules (click, button or chips set down by hand). True if it took. */
  /**
   * A loose chip (picked up anywhere, even off the floor) set down on a betting
   * spot: it plays, like cash on a real table. Its value joins your money and
   * goes straight on the spot. False (and nothing changes) if it isn't a spot or bets are closed.
   */
  betFound(world: THREE.Vector3, amount: number): boolean {
    if (!this.spotAt(world)) return false;
    this.ctx.bankroll.credit(amount, 'refund', 'roulette');
    if (this.betAt(world, amount)) return true;
    this.ctx.bankroll.debit(amount, 'refund', 'roulette');
    return false;
  }

  /** The spot a chip set down here would bet (null: not a spot, or bets are closed). */
  spotAt(world: THREE.Vector3): string | null {
    if (!this.bettingOpen) return null;
    const l = this.group.worldToLocal(world.clone());
    return l.y > TOP - 0.05 && l.y < TOP + 0.35 ? (spotAt(l.x, l.z)?.id ?? null) : null;
  }

  /** Chips set down at a point (paid from your balance): a bet if it's a spot. True if it took. */
  betAt(world: THREE.Vector3, amount: number): boolean {
    const id = this.spotAt(world);
    return !!id && this.bet(id, amount);
  }

  /** Your chips on the layout right now. */
  get myStaked(): number {
    return this.game.totalBet;
  }

  private bet(spotId: string, amount: number = this.chip, silent = false): boolean {
    let ok = false;
    if (this.closed) {
      this.ctx.hud.toast('No more bets', 'info');
      return false;
    }
    try {
      this.game.placeBet(spotId, amount);
      this.undoStack.push({ spotId, amount });
      this.dolly.visible = false;
      this.refreshStack(spotId, true);
      if (!silent) this.ctx.sound.play('chip', this.stacks.get(spotId), { volume: 0.9, rate: 0.95 + Math.random() * 0.1 });
      ok = true;
    } catch (e) {
      if (e instanceof BetRejected) {
        this.ctx.hud.toast(e.message, 'warn');
        this.ctx.sound.play('denied', this.panel.mesh, { volume: 0.6 });
      } else throw e;
    }
    this.panel.redraw();
    return ok;
  }

  /** Picks one of your bets back up off the layout (before the spin). Returns what came back. */
  private takeDown(spotId: string): number {
    if (!this.bettingOpen) return 0;
    this.undoStack = this.undoStack.filter((u) => u.spotId !== spotId);
    const back = this.game.removeBet(spotId);
    this.refreshStack(spotId);
    this.panel.redraw();
    return back;
  }

  undo() {
    if (!this.bettingOpen) return;
    const last = this.undoStack.pop();
    if (!last) return;
    // Refund just the last chip: remove the spot and re-place what was there before.
    const total = this.game.bets.get(last.spotId) ?? 0;
    this.game.removeBet(last.spotId);
    if (total - last.amount > 0) this.game.placeBet(last.spotId, total - last.amount);
    this.refreshStack(last.spotId);
    this.ctx.sound.play('chip', this.panel.mesh, { volume: 0.6 });
    this.panel.redraw();
  }

  clear() {
    if (!this.bettingOpen) return;
    this.game.clearBets();
    for (const id of [...this.stacks.keys()]) this.refreshStack(id);
    this.undoStack = [];
    this.ctx.sound.play('chips', this.panel.mesh);
    this.panel.redraw();
  }

  rebet() {
    if (this.closed) return;
    if (!this.game.rebet()) {
      this.ctx.hud.toast('Not enough chips to rebet', 'warn');
      return;
    }
    this.undoStack = [];
    for (const id of this.game.bets.keys()) this.refreshStack(id, true);
    this.dolly.visible = false;
    this.ctx.sound.play('chips', this.panel.mesh);
    this.panel.redraw();
  }

  double() {
    if (!this.bettingOpen) return;
    const bets = [...this.game.bets];
    for (const [id, v] of bets) this.bet(id, v, true);
    this.ctx.sound.play('chips', this.panel.mesh);
  }

  private refreshStack(spotId: string, drop = false) {
    const old = this.stacks.get(spotId);
    if (old) {
      this.group.remove(old);
      this.stacks.delete(spotId);
    }
    const amount = this.game.bets.get(spotId) ?? 0;
    if (amount <= 0) return;
    const spot = SPOTS_BY_ID.get(spotId)!;
    const [x, z] = spotAnchor(spot);
    const stack = makeChipStack(amount);
    stack.position.set(x, TOP + 0.001, z);
    stack.traverse((o) => (o.castShadow = this.ctx.quality.shadows));
    this.group.add(stack);
    this.stacks.set(spotId, stack);
    if (drop) {
      const top = stack.children.at(-1)!;
      const y = top.position.y;
      this.tweens.add(0.18, (k) => (top.position.y = y + (1 - k) ** 2 * 0.06));
    }
  }

  private setHover(spotId: string | null, chip: ChipDenom = this.chip) {
    if (spotId === this.hoverSpot && chip === this.chip) return;
    if (chip !== this.chip) this.chip = chip;
    this.hoverSpot = spotId;
    if (spotId && this.game.phase === 'betting') {
      const [x, z] = spotAnchor(SPOTS_BY_ID.get(spotId)!);
      const h = (this.game.bets.get(spotId) ? this.stacks.get(spotId)!.children.length : 0) * CHIP_HEIGHT;
      this.ghost.position.set(x, TOP + h + 0.002 + CHIP_HEIGHT / 2, z);
      this.ghost.visible = true;
      const chip = this.ghost.children[0] as THREE.Mesh;
      const fresh = makeChip(this.chip);
      chip.material = (fresh.material as THREE.Material[]).map((m) => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = 0.55;
        return c;
      });
    } else {
      this.ghost.visible = false;
    }
    this.panel.redraw();
  }

  private onKey(e: KeyboardEvent) {
    if (this.ctx.hud.station !== 'roulette') return;
    if (e.code === 'Space') {
      e.preventDefault();
      this.ready();
    } else if (e.code === 'KeyC') this.clear();
    else if (e.code === 'KeyR') this.rebet();
    else if (e.code === 'KeyZ' || e.code === 'Backspace') this.undo();
    else if (/^Digit[1-7]$/.test(e.code)) {
      this.chip = CHIP_DENOMS[Number(e.code.slice(5)) - 1];
      this.panel.redraw();
    }
  }

  // ---------------------------------------------------------------------------
  // Spin
  // ---------------------------------------------------------------------------

  /** World spots for the croupier and for guests standing around the table. */
  spots() {
    const w = (x: number, z: number) => this.group.localToWorld(new THREE.Vector3(x, 0, z));
    const yaw = this.group.rotation.y;
    return {
      croupier: { pos: w(WHEEL_CENTER.x + 0.42, -0.86), yaw },
      watchers: [
        { pos: w(0.35, -0.9), yaw },
        { pos: w(0.95, -0.85), yaw: yaw - 0.3 },
        { pos: w(1.55, -0.1), yaw: yaw - Math.PI / 2 },
        { pos: w(-0.25, -0.92), yaw, seated: false },
      ],
    };
  }

  // ---------------------------------------------------------------------------
  // Chip rack on the rail: pick chips up with your hand in VR.
  // ---------------------------------------------------------------------------

  /** Grabbables for the VR hands system (set up by main once hands exist). */
  readonly grabbables: import('../hands').Grabbable[] = [];

  private buildRack() {
    const atLayout = (world: THREE.Vector3) => {
      const l = this.group.worldToLocal(world.clone());
      return l.y > TOP - 0.05 && l.y < TOP + 0.35 ? spotAt(l.x, l.z) : null;
    };
    this.rail = new ChipRail({
      parent: this.group,
      denoms: CHIP_DENOMS,
      sound: this.ctx.sound,
      spacing: 0.055,
      tray: true,
      balance: () => this.ctx.bankroll.balance,
      away: () => this.away,
      visible: () => this.ctx.hud.station === 'roulette',
      canGrab: () => this.bettingOpen,
      place: (world, amount) => {
        const spot = atLayout(world);
        return !!spot && this.bet(spot.id, amount);
      },
      hover: (world, d) => this.setHover(world ? atLayout(world)?.id ?? null : null, d),
      spots: () => {
        const out = [];
        for (const id of this.game.bets.keys()) {
          const st = this.stacks.get(id);
          if (!st) continue;
          const at = this.group.localToWorld(st.position.clone().setY(st.position.y + st.children.length * CHIP_HEIGHT + 0.01));
          out.push({ at, take: () => this.takeDown(id) });
        }
        return out;
      },
      interaction: this.ctx.interaction,
      onPick: (d) => this.selectChip(d),
      selected: () => this.chip,
    });
    this.rail.group.position.set(-0.66, TOP + 0.09, 0.47);
    for (const g of this.rail.grabbables) this.grabbables.push(g);
  }

  /**
   * Shared-table hooks (two-player games). The host's machine decides every
   * spin; a guest's SPIN asks the host to spin.
   */
  net: {
    readonly role: 'host' | 'guest';
    request(): void;
    announce(s: RouletteSpin): void;
    call?(): void;
    /** Host: the friend who asked for this spin (their luck and the pockets they lose on), taken once; null: it's yours. */
    spinner?(): { luck: number; losing: ReadonlySet<Pocket> } | null;
  } | null = null;

  /** You're done betting (READY, Space): the croupier calls and spins now. A guest tells the host's croupier. */
  ready() {
    if (!this.bettingOpen) return;
    if (this.game.bets.size === 0) {
      this.ctx.hud.toast('Place a bet first', 'warn');
      return;
    }
    const problem = this.game.minimumProblem();
    if (problem) {
      this.ctx.hud.toast(problem, 'warn');
      this.ctx.sound.play('denied', this.panel.mesh, { volume: 0.6 });
      return;
    }
    if (this.net?.role === 'guest') {
      this.net.request();
      this.ctx.hud.toast('“Thank you, sir.”', 'info');
      return;
    }
    this.dealer.hurry();
  }

  /** A friend is ready (shared room, host side): the croupier calls now if anyone has bets. */
  hurry() {
    this.dealer.hurry();
  }

  /** "No more bets": the layout closes and the spin follows (host / solo: the dealer clock; guest: the host said so). */
  private call() {
    this.closed = true;
    this.closedAt = this.time;
    this.ghost.visible = false;
    this.onCall?.();
    this.panel.redraw();
  }

  /** The host's croupier called "No more bets" (guest side). */
  remoteCall() {
    if (this.game.phase !== 'betting' || this.closed) return;
    this.call();
  }

  /**
   * The croupier watches the layout (host / solo; a guest's table follows the
   * host's call and spin). Bets down and quiet, or the window gone: he calls
   * "No more bets", then spins.
   */
  private runDealer() {
    if (this.net?.role === 'guest') {
      // The host's spin should follow its call; if it never comes, open up again.
      if (this.closed && this.game.phase === 'betting' && this.time - this.closedAt > 10) this.closed = false;
      return;
    }
    const mine = this.game.bets.size > 0;
    const o = this.others?.() ?? { bets: false, layout: '' };
    let layout = o.layout + '|';
    for (const [id, v] of this.game.bets) layout += `${id}:${v},`;
    const ev = this.dealer.update({
      now: this.time,
      bets: mine || o.bets,
      layout,
      placing: this.placing?.() ?? false,
      busy: this.game.phase !== 'betting' || this.time < this.payUntil,
    });
    if (ev === 'call') {
      // The table minimums first: he won't call over bets he can't take.
      const problem = mine ? this.game.minimumProblem() : null;
      if (problem && !o.bets) {
        if (this.minWarned !== problem) this.ctx.hud.toast(`Croupier: ${problem}`, 'warn');
        this.minWarned = problem;
        this.dealer.reopen(this.time);
        return;
      }
      this.minWarned = '';
      this.net?.call?.();
      this.call();
    } else if (ev === 'go') {
      this.closed = false;
      if (this.game.bets.size > 0 && this.game.minimumProblem()) {
        // Friends are waiting on the wheel: bets under the minimum come back, and it spins.
        this.clear();
        this.ctx.hud.toast('Your bets were under the table minimum and came back to you', 'warn');
      }
      this.startSpin();
      if (this.game.phase === 'betting') this.dealer.reopen(this.time);
    }
  }

  /** Spin now (the croupier's call; tests). Players don't press this: see ready(). */
  startSpin() {
    if (this.game.phase !== 'betting') return;
    const shared = !!this.net;
    if (this.game.bets.size === 0 && !shared) {
      this.ctx.hud.toast('Place a bet first', 'warn');
      return;
    }
    const problem = this.game.minimumProblem();
    if (problem) {
      this.ctx.hud.toast(problem, 'warn');
      this.ctx.sound.play('denied', this.panel.mesh, { volume: 0.6 });
      return;
    }
    if (this.net?.role === 'guest') {
      this.net.request();
      this.ctx.hud.toast('“Spinning for you, sir.”', 'info');
      return;
    }
    let target: Pocket;
    try {
      // The spinner's luck (drinks: rules/luck.ts): a friend who asked for the spin, else yours.
      const who = this.net?.spinner?.() ?? null;
      target = this.game.spin(this.ctx.rng, { allowEmpty: shared, luck: who ? who.luck : luckOf(), losing: who ? who.losing : losingPockets(this.game.bets) });
    } catch (e) {
      if (!(e instanceof BetRejected)) throw e;
      this.ctx.hud.toast(e.message, 'warn');
      this.ctx.sound.play('denied', this.panel.mesh, { volume: 0.6 });
      return;
    }
    const seed = (Math.random() * 2 ** 31) | 0;
    const rotor = 2.0 + Math.random() * 0.8;
    this.net?.announce({ pocket: target, seed, rotor, a0: Math.round(this.rotorAngle * 1000) / 1000 });
    this.beginSpin(target, seed, rotor);
  }

  /**
   * A spin decided by the machine running the table arrives (guest side). `a0`:
   * where its rotor stood as the ball went in, so the wheel turns the same
   * way on every machine (not just the same number).
   */
  applyRemoteSpin(pocket: Pocket, seed: number, rotor: number, a0?: number): boolean {
    // Still finishing the last spin here: the caller holds this one until the wheel is free.
    if (this.game.phase !== 'betting') return false;
    try {
      this.game.spinTo(pocket, { allowEmpty: true });
    } catch {
      // Our own bets are below the table minimum: they come back and we watch.
      this.game.clearBets();
      for (const id of [...this.stacks.keys()]) this.refreshStack(id);
      this.ctx.hud.toast('Your bets were under the minimum and came back to you', 'warn');
      this.game.spinTo(pocket, { allowEmpty: true });
    }
    if (Number.isFinite(a0)) this.rotorAngle = a0!;
    this.beginSpin(pocket, seed, rotor);
    return true;
  }

  /** How far into the current spin the wheel is (s), or null between spins. */
  get spinAge(): number | null {
    return this.spin ? this.spin.t : null;
  }

  /**
   * Jump the spin ahead to `t` seconds in (you walked up, or joined the room,
   * while the ball was already rolling): the clicks it already made stay unsaid.
   */
  catchUp(t: number) {
    const sp = this.spin;
    if (!sp || t <= sp.t) return;
    sp.t = Math.min(t, sp.plan.duration - 0.05);
    while (sp.hit < sp.plan.hits.length && sp.plan.hits[sp.hit].t <= sp.t) sp.hit++;
  }

  /**
   * This machine now runs the table (the one that did left the room). If the
   * croupier there had already called "No more bets", the spin follows here.
   */
  takeover() {
    if (this.closed && this.game.phase === 'betting') this.dealer.called(this.time);
  }

  private beginSpin(target: Pocket, seed: number, rotorSpeed: number) {
    this.closed = false;
    this.onSpin?.();
    this.away = 0;
    // The dealer spins the rotor up and launches the ball against it; the
    // motion is simulated in advance and turned so it ends in the chosen pocket.
    const plan = simulateSpin({ rotorSpeed, seed });
    const aim = aimFor(plan, WHEEL_ORDER.indexOf(target));
    this.spin = { t: 0, target, plan, aim, rotor0: this.rotorAngle, hit: 0 };
    this.rotorSpeed = rotorSpeed;
    this.ballRest = null;
    this.ghost.visible = false;
    this.dolly.visible = false;
    this.ctx.hud.toast('No more bets', 'info');
    this.panel.redraw();
  }

  private placeBallOnTrack(phi: number) {
    this.ball.position.set(Math.cos(phi) * R.track, 0.104, -Math.sin(phi) * R.track);
  }

  private finishSpin() {
    const result = this.game.settle();
    this.spin = null;
    this.payUntil = this.time + 4;
    // Credited now; it reaches your rail when it's pushed across to you.
    this.away = result.totalReturned;
    this.ballLoop.stop();
    const net = result.totalReturned - result.totalStaked;
    this.onResult?.(result.pocket, result.totalStaked, result.totalReturned);
    this.lastResult = { pocket: result.pocket, net };
    const label = `${pocketLabel(result.pocket)} ${result.color}`;
    if (result.totalReturned > 0) {
      this.ctx.hud.toast(`${label} · You win ${money(result.totalReturned)}`, 'win');
      this.ctx.sound.play(result.totalReturned >= result.totalStaked * 10 ? 'winBig' : 'winSmall', this.wheelGroup);
    } else {
      this.ctx.hud.toast(result.totalStaked > 0 ? `${label} · Better luck next spin` : label, 'info');
    }

    // Dolly on the winning number.
    const winSpot = SPOTS_BY_ID.get(`straight:${pocketLabel(result.pocket)}`)!;
    const [dx, dz] = spotAnchor(winSpot);
    const hasStack = this.stacks.get(winSpot.id);
    this.dolly.position.set(dx, TOP + 0.035 + (hasStack ? hasStack.children.length * CHIP_HEIGHT : 0), dz);
    this.dolly.visible = true;

    // Losing chips slide to the dealer; winners get paid and pushed to the player.
    for (const r of result.results) {
      const stack = this.stacks.get(r.spotId);
      if (!stack) continue;
      this.stacks.delete(r.spotId);
      const from = stack.position.clone();
      if (!r.won) {
        const to = new THREE.Vector3(WHEEL_CENTER.x + 0.3, TOP, -0.4);
        this.tweens.add(0.9, (k) => {
          const e = easeInOut(k);
          stack.position.lerpVectors(from, to, e);
          stack.scale.setScalar(1 - e * 0.6);
        }, () => this.group.remove(stack));
      } else {
        const pay = makeChipStack(r.returned - r.stake);
        pay.position.copy(from).add(new THREE.Vector3(0.045, 0, 0));
        this.group.add(pay);
        const to = new THREE.Vector3(0.15, TOP + 0.002, 0.5);
        setTimeout(() => {
          this.tweens.add(1.0, (k) => {
            const e = easeInOut(k);
            stack.position.lerpVectors(from, to, e);
            pay.position.lerpVectors(from.clone().add(new THREE.Vector3(0.045, 0, 0)), to.clone().add(new THREE.Vector3(0.045, 0, 0)), e);
          }, () => {
            this.away = Math.max(0, this.away - r.returned);
            this.group.remove(stack, pay);
            this.ctx.sound.play('chips', this.panel.mesh, { volume: 0.8 });
          });
        }, 1400);
      }
    }
    this.undoStack = [];
    this.panel.redraw();
    this.board.redraw();
  }

  update(dt: number) {
    this.time += dt;
    this.tweens.update(dt);
    this.rail.update(dt);
    this.runDealer();

    const sp = this.spin;
    if (sp) {
      sp.t += dt;
      const p = sampleAt(sp.plan, sp.t);
      this.rotorAngle = sp.rotor0 + p.rotor;
      this.rotor.rotation.y = this.rotorAngle;
      const phi = sp.rotor0 + p.ball + sp.aim;
      this.ball.position.set(Math.cos(phi) * p.r, p.y, -Math.sin(phi) * p.r);
      // Rolling on the track hums; hops on the frets and deflectors click.
      if (p.phase === 'track' || p.phase === 'spiral') this.ballLoop.set(Math.min(1, p.speed / 4.5) * 0.7, 0.55 + p.speed / 6);
      else this.ballLoop.set(0);
      const hits = sp.plan.hits;
      while (sp.hit < hits.length && hits[sp.hit].t <= sp.t) {
        this.ctx.sound.play('ballDrop', this.ball, { volume: 0.08 + 0.4 * hits[sp.hit].strength, rate: 0.9 + Math.random() * 0.25 });
        sp.hit++;
      }
      if (sp.t >= sp.plan.duration) {
        this.rotorSpeed = sp.plan.rotorSpeedEnd;
        this.ballRest = sp.target;
        this.finishSpin();
      }
    } else {
      // Between spins the rotor coasts down toward its idle speed.
      this.rotorSpeed = Math.max(0.35, this.rotorSpeed * Math.exp(-0.12 * dt));
      this.rotorAngle += this.rotorSpeed * dt;
      this.rotor.rotation.y = this.rotorAngle;
    }
    if (!this.spin && this.ballRest !== null) {
      const phi = this.rotorAngle + WHEEL_ORDER.indexOf(this.ballRest) * SECTOR;
      this.ball.position.set(Math.cos(phi) * R.pocket, 0.058, -Math.sin(phi) * R.pocket);
    }
  }
}

function roundedRectShape(cx: number, cz: number, w: number, d: number, r: number): THREE.Shape {
  // Shape is drawn in X/Y; after rotateX(+90deg) Y maps to +Z.
  const s = new THREE.Shape();
  const x0 = cx - w / 2,
    y0 = cz - d / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x0 + w - r, y0);
  s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  s.lineTo(x0 + w, y0 + d - r);
  s.quadraticCurveTo(x0 + w, y0 + d, x0 + w - r, y0 + d);
  s.lineTo(x0 + r, y0 + d);
  s.quadraticCurveTo(x0, y0 + d, x0, y0 + d - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

/** Pocket colours and numbers for the rotor, laid out to match RingGeometry UVs. */
function rotorTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2,
    scale = size / 2 / R.numbersOut;
  ctx.fillStyle = '#2a1a0e';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < POCKETS; i++) {
    const p = WHEEL_ORDER[i];
    const a0 = -(i + 0.5) * SECTOR,
      a1 = -(i - 0.5) * SECTOR;
    const col = pocketColor(p);
    ctx.beginPath();
    ctx.arc(cx, cx, R.numbersOut * scale, a0, a1);
    ctx.arc(cx, cx, (R.pocket - 0.03) * scale, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = col === 'red' ? '#a3121c' : col === 'black' ? '#141012' : '#0f7a3c';
    ctx.fill();
    // Number in the outer band, reading outward.
    const mid = -i * SECTOR;
    ctx.save();
    ctx.translate(cx + Math.cos(mid) * ((R.numbersIn + R.numbersOut) / 2) * scale, cx + Math.sin(mid) * ((R.numbersIn + R.numbersOut) / 2) * scale);
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillStyle = '#f6efd8';
    ctx.font = `bold ${Math.round(size * 0.04)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pocketLabel(p), 0, 0);
    ctx.restore();
  }
  // Gold separator rings.
  ctx.strokeStyle = '#d8b25a';
  ctx.lineWidth = size * 0.004;
  for (const r of [R.numbersIn, R.numbersOut - 0.002]) {
    ctx.beginPath();
    ctx.arc(cx, cx, r * scale, 0, Math.PI * 2);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
