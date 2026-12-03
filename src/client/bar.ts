import * as THREE from 'three';
import { CanvasPanel, GOLD, GOLD_LIGHT, INK, roundRect, SERIF, type PanelButton } from './panel';

/**
 * Bar Lago's menu, the menus you order from (an on-screen card at the side of
 * the screen; in VR a board over the bartender's head and an order pad on the
 * counter: barboard.ts), and the sportsbook TV above the bar.
 */

/** `cup`: a food court soda cup (opaque paper, `cup` is its colour). */
export type GlassShape = 'coupe' | 'flute' | 'rocks' | 'martini' | 'pint' | 'shot' | 'cup' | 'hurricane';

/** The bars you can order at: Bar Lago in the casino, and the round bar out by the pool. */
export type BarId = 'lago' | 'pool';

export interface DrinkKind {
  name: string;
  /** What you pay at the bar (a $2 tip is added at the register). */
  price: number;
  section: 'Cocktails' | 'Beer' | 'Frozen' | 'Whiskey' | 'Shots' | 'Champagne' | 'Mocktails' | 'Food court';
  liquid: number;
  glass: GlassShape;
  garnish?: number;
  ice?: boolean;
  foam?: boolean;
  /** Standard drinks of alcohol (0 for mocktails). */
  alcohol: number;
  /** How the bartender makes it. */
  prep: 'shake' | 'stir' | 'pour' | 'tap';
  /** A paper cup's colour (the food court's sodas). */
  cup?: number;
  /** Not on Bar Lago's menu (the food court's sodas, on the Promenade's tables). */
  offMenu?: boolean;
  /** On the pool bar's menu, not Bar Lago's (the frozen drinks; ask for one by name and either bartender makes it). */
  poolOnly?: boolean;
  /** Blended with ice: a thick, opaque slush in the glass. */
  frozen?: boolean;
  /** Plain water: free, and it sobers you up a little faster (buzz.ts). */
  water?: boolean;
  /**
   * What the bartender says when you order it, if not the usual "<name>, coming
   * right up" (those are recorded per drink: a drink without its own recording
   * gets one of her general lines).
   */
  line?: string;
}

export const TIP = 2;

export const DRINKS: DrinkKind[] = [
  { name: 'Lago Spritz', price: 18, section: 'Cocktails', liquid: 0xff6a1a, glass: 'rocks', garnish: 0xffa040, ice: true, alcohol: 1, prep: 'stir' },
  { name: 'Negroni', price: 18, section: 'Cocktails', liquid: 0xb0101a, glass: 'rocks', garnish: 0xff8a30, ice: true, alcohol: 1.5, prep: 'stir' },
  { name: 'Dry Martini', price: 18, section: 'Cocktails', liquid: 0xe8ecd8, glass: 'martini', garnish: 0x5a8a2a, alcohol: 1.5, prep: 'shake' },
  { name: 'Espresso Martini', price: 18, section: 'Cocktails', liquid: 0x2a140a, glass: 'coupe', garnish: 0x3a2010, foam: true, alcohol: 1, prep: 'shake' },
  { name: 'Lager on tap', price: 12, section: 'Beer', liquid: 0xe8b040, glass: 'pint', foam: true, alcohol: 1, prep: 'tap' },
  { name: 'Hazy IPA', price: 12, section: 'Beer', liquid: 0xd8902a, glass: 'pint', foam: true, alcohol: 1.3, prep: 'tap' },
  { name: 'Bourbon, neat', price: 22, section: 'Whiskey', liquid: 0x9a4a10, glass: 'rocks', alcohol: 1.5, prep: 'pour' },
  { name: 'Scotch on the rocks', price: 22, section: 'Whiskey', liquid: 0xb8661a, glass: 'rocks', ice: true, alcohol: 1.5, prep: 'pour' },
  { name: 'Tequila shot', price: 15, section: 'Shots', liquid: 0xf2e6b0, glass: 'shot', garnish: 0x7ac043, alcohol: 1, prep: 'pour' },
  { name: 'Lemon Drop shot', price: 15, section: 'Shots', liquid: 0xf6e870, glass: 'shot', alcohol: 1, prep: 'shake' },
  { name: 'Champagne', price: 24, section: 'Champagne', liquid: 0xf2d88a, glass: 'flute', alcohol: 1, prep: 'pour' },
  { name: 'Virgin Mojito', price: 10, section: 'Mocktails', liquid: 0xb8e090, glass: 'rocks', garnish: 0x3a8a2a, ice: true, alcohol: 0, prep: 'stir' },
  { name: 'Shirley Temple', price: 10, section: 'Mocktails', liquid: 0xe8404a, glass: 'flute', garnish: 0xb0101a, alcohol: 0, prep: 'pour' },
  // The pool bar's frozen drinks (after Bar Lago's menu: it lists the drinks before them).
  { name: 'Frozen Margarita', price: 16, section: 'Frozen', liquid: 0xcde87a, glass: 'coupe', garnish: 0x7ac043, frozen: true, alcohol: 1.2, prep: 'shake', poolOnly: true, line: "Coming right up. You'll like this one." },
  { name: 'Piña Colada', price: 16, section: 'Frozen', liquid: 0xf4ecd2, glass: 'hurricane', garnish: 0xf2c030, frozen: true, alcohol: 1.2, prep: 'shake', poolOnly: true, line: 'Good choice. One sec.' },
  { name: 'Strawberry Daiquiri', price: 16, section: 'Frozen', liquid: 0xe8344a, glass: 'hurricane', garnish: 0xd01a2a, frozen: true, alcohol: 1, prep: 'shake', poolOnly: true, line: "Coming right up. You'll like this one." },
  // The food court's fountain drinks (on the Promenade's tables, by the diners' plates). Always last: indices are sent to friends.
  { name: 'Cola', price: 4, section: 'Food court', liquid: 0x3a1a0a, glass: 'cup', cup: 0xb8101a, ice: true, alcohol: 0, prep: 'pour', offMenu: true },
  { name: 'Lemonade', price: 4, section: 'Food court', liquid: 0xf6e890, glass: 'cup', cup: 0xe8b040, ice: true, alcohol: 0, prep: 'pour', offMenu: true },
  { name: 'Iced tea', price: 4, section: 'Food court', liquid: 0x8a4a14, glass: 'cup', cup: 0x3a1a0a, ice: true, alcohol: 0, prep: 'pour', offMenu: true },
  { name: 'Vanilla shake', price: 6, section: 'Food court', liquid: 0xf2e8d0, glass: 'cup', cup: 0xf2f2f2, foam: true, alcohol: 0, prep: 'pour', offMenu: true },
  // Water, on the house at both bars (after everything else: indices are sent to friends). It helps you sober up.
  { name: 'Water', price: 0, section: 'Mocktails', liquid: 0xd8ecf4, glass: 'rocks', ice: true, alcohol: 0, prep: 'pour', water: true },
];

/** The trade-off, in a line (the menus say it; rules/luck.ts, buzz.ts). */
export const LUCK_LINE = 'Every drink: +10% luck at every game, but slower legs and weaker punches.';

/** The price on a menu ("free" for water). */
export const priceTag = (d: DrinkKind) => (d.price > 0 ? `$${d.price}` : 'free');

/** What Bar Lago serves (its menus list these). */
export const BAR_MENU = DRINKS.filter((d) => !d.offMenu && !d.poolOnly && !d.water);
/** Water, on the house (both bars list it last). */
export const WATER = DRINKS.find((d) => d.water)!;

/** What the pool bar serves: frozen drinks, beer, a few cocktails, a shot, bubbly and the mocktails. */
export const POOL_MENU = ['Frozen Margarita', 'Piña Colada', 'Strawberry Daiquiri', 'Lager on tap', 'Hazy IPA', 'Lago Spritz', 'Tequila shot', 'Champagne', 'Virgin Mojito', 'Shirley Temple', 'Water'].map(
  (n) => DRINKS.find((d) => d.name === n)!,
);

/** Each bar's name and menu. */
export const BARS: Record<BarId, { title: string; menu: DrinkKind[] }> = {
  lago: { title: 'Bar Lago', menu: [...BAR_MENU, WATER] },
  pool: { title: 'Pool Bar', menu: POOL_MENU },
};

/** Seconds the bartender takes, by method. */
export const PREP_TIME: Record<DrinkKind['prep'], number> = { shake: 4.2, stir: 3.4, pour: 2.4, tap: 3.0 };

// ---------------------------------------------------------------------------
// On-screen menu card (desktop and phones): at the side, so you see her face
// ---------------------------------------------------------------------------

const CSS = `
/* Off to the side (never over the bartender's face, in the middle of your view); a sheet along the bottom on tall screens. */
.bar-menu{position:fixed;right:16px;bottom:16px;width:min(40vw,400px);max-height:calc(100vh - 84px);overflow-y:auto;box-sizing:border-box;
 background:rgba(18,12,8,.96);border:1.5px solid #d8b25a;border-radius:18px;padding:16px 18px;color:#ecdfc2;z-index:30;font-family:Georgia,serif;display:none}
@media (max-aspect-ratio:1/1){.bar-menu{left:8px;right:8px;bottom:8px;width:auto;max-height:40vh;padding:12px 14px}}
.bar-menu.on{display:block}
.bar-menu h3{margin:0 0 2px;text-align:center;font-style:italic;font-size:30px;color:#f6d98a}
.bar-menu .sub{text-align:center;font-size:13px;color:#b9a77e;margin-bottom:10px}
.bar-menu h4{margin:12px 0 4px;font-size:14px;letter-spacing:.12em;color:#d8b25a;text-transform:uppercase}
.bar-menu button.item{display:flex;width:100%;justify-content:space-between;align-items:center;margin:4px 0;padding:9px 14px;border-radius:12px;font-size:16px;text-align:left}
.bar-menu button.item .sw{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:10px;vertical-align:-1px;border:1px solid rgba(255,255,255,.4)}
.bar-menu .row{display:flex;gap:8px;justify-content:center;margin-top:12px}
`;

export class BarMenuCard {
  private el: HTMLDivElement;
  onPick: ((k: DrinkKind) => void) | null = null;
  onTip: (() => void) | null = null;
  onClose: (() => void) | null = null;

  private static styled = false;
  /** The order the card lists its drinks in (keys 1–9 pick from these). */
  private listed: DrinkKind[] = [];

  constructor(title = 'Bar Lago', menu: DrinkKind[] = BAR_MENU, id = 'bar-menu') {
    if (!BarMenuCard.styled) {
      BarMenuCard.styled = true;
      const style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.el = document.createElement('div');
    this.el.id = id;
    this.el.className = 'bar-menu';
    document.body.appendChild(this.el);
    const sections = [...new Set(menu.map((d) => d.section))];
    let html = `<h3>${title}</h3><div class="sub">Prices plus a $${TIP} tip · keys 1–9 to order fast · Esc to close</div><div class="sub">${LUCK_LINE}</div>`;
    let n = 0;
    for (const s of sections) {
      html += `<h4>${s}</h4>`;
      for (const d of menu.filter((x) => x.section === s)) {
        this.listed.push(d);
        const hex = '#' + new THREE.Color(d.liquid).getHexString();
        html += `<button class="item" data-i="${DRINKS.indexOf(d)}"><span><span class="sw" style="background:${hex}"></span>${++n <= 9 ? `<b>${n}</b> · ` : ''}${d.name}</span><span>${priceTag(d)}</span></button>`;
      }
    }
    html += `<div class="row"><button class="tip">Tip the bartender $5</button><button class="close">Close</button></div>`;
    this.el.innerHTML = html;
    this.el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      if (b.classList.contains('close')) return this.close();
      if (b.classList.contains('tip')) return this.onTip?.();
      const i = Number(b.dataset.i);
      if (DRINKS[i]) {
        this.close();
        this.onPick?.(DRINKS[i]);
      }
    });
    addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.key === 'Escape') this.close();
      const k = Number(e.key);
      const d = k >= 1 && k <= 9 ? this.listed[k - 1] : undefined;
      if (d) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
        this.onPick?.(d);
      }
    }, true);
  }

  get open() {
    return this.el.classList.contains('on');
  }

  show() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.el.classList.add('on');
  }

  close() {
    if (!this.open) return;
    this.el.classList.remove('on');
    this.onClose?.();
  }
}

// ---------------------------------------------------------------------------
// VR menu: a board over the bartender's head, and an order pad on the counter
// ---------------------------------------------------------------------------

/** The VR menu board's canvas (px): drink names in 34px type (BOARD.capPx tall caps: barboard.ts sizes it). */
export const VR_BOARD = { pxW: 940, top: 122, row: 62, rowH: 54, cols: 2, margin: 24, gap: 12 };

/** How tall the board is for a menu (px). */
export function vrBoardHeight(n: number): number {
  const rows = Math.ceil(n / VR_BOARD.cols);
  return VR_BOARD.top + rows * VR_BOARD.row + 8 + VR_BOARD.rowH + 18;
}

/** A row on the board: a drink's name left, its price right, on one line (or one centred label); lit gold when it's the one the pad is on. */
function paintRow(left: string, right: string | null) {
  return (ctx: CanvasRenderingContext2D, b: PanelButton, s: { hover: boolean; enabled: boolean; active: boolean }) => {
    roundRect(ctx, b.x, b.y, b.w, b.h, 14);
    ctx.fillStyle = s.active ? 'rgba(216,178,90,0.92)' : s.hover ? '#3a2d22' : '#221a14';
    ctx.fill();
    ctx.lineWidth = s.hover || s.active ? 4 : 2;
    ctx.strokeStyle = s.hover ? GOLD_LIGHT : GOLD;
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.font = `600 34px ${SERIF}`;
    ctx.fillStyle = s.active ? INK : GOLD_LIGHT;
    if (right === null) {
      ctx.textAlign = 'center';
      ctx.fillText(left, b.x + b.w / 2, b.y + b.h * 0.54);
      return;
    }
    ctx.textAlign = 'left';
    ctx.fillText(left, b.x + 18, b.y + b.h * 0.54);
    ctx.textAlign = 'right';
    ctx.fillStyle = s.active ? INK : '#e9d9b2';
    ctx.fillText(right, b.x + b.w - 18, b.y + b.h * 0.54);
  };
}

/**
 * The VR menu board (barboard.ts hangs it over the bartender's head): the
 * bar's name, a status line, every drink (name and price, two columns) and a
 * tip. Point at a drink to order it; `selected` is the drink the order pad is
 * on (lit). The mesh is 1 mm a pixel: barboard.ts scales it for its distance.
 */
export function buildVrMenu(
  onPick: (k: DrinkKind) => void,
  onTip: () => void,
  status: () => string,
  menu: DrinkKind[] = BAR_MENU,
  title = 'Bar Lago',
  selected: () => number = () => -1,
): CanvasPanel {
  const { pxW, top, row, rowH, cols, margin, gap } = VR_BOARD;
  const pxH = vrBoardHeight(menu.length);
  const p = new CanvasPanel(pxW / 1000, pxW, pxH, { transparent: true, doubleSided: false });
  p.background = (ctx) => {
    roundRect(ctx, 4, 4, p.pxW - 8, p.pxH - 8, 28);
    ctx.fillStyle = 'rgba(18,12,8,0.94)';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = GOLD_LIGHT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `italic 600 48px ${SERIF}`;
    ctx.fillText(title, p.pxW / 2, 60);
    ctx.font = `italic 30px ${SERIF}`;
    ctx.fillStyle = '#d8c79f';
    ctx.fillText(status(), p.pxW / 2, 102);
  };
  const bw = (pxW - 2 * margin - (cols - 1) * gap) / cols;
  menu.forEach((d, i) =>
    p.add({
      id: `d${i}`,
      x: margin + (i % cols) * (bw + gap),
      y: top + Math.floor(i / cols) * row,
      w: bw,
      h: rowH,
      label: d.name,
      active: () => selected() === i,
      paint: paintRow(d.name, priceTag(d)),
      onPress: () => onPick(d),
    }),
  );
  // (In the drinks' type size: the default button's would be too small to read up there.)
  p.add({
    id: 'tip',
    x: margin,
    y: pxH - 18 - rowH,
    w: pxW - 2 * margin,
    h: rowH,
    label: 'Tip the bartender $5',
    paint: paintRow('Tip the bartender $5', null),
    onPress: () => onTip(),
  });
  p.redraw();
  return p;
}

/** The order pad's canvas (px). */
export const VR_PAD = { pxW: 600, pxH: 300 };

/**
 * The order pad: a small strip on the counter top beside you, in a
 * fingertip's reach (the board over her head isn't): ‹ › step through the
 * menu (the board lights the one you're on), Order, and a tip.
 */
export function buildVrOrderPad(menu: DrinkKind[], at: { get: () => number; set: (i: number) => void }, onOrder: (k: DrinkKind) => void, onTip: () => void): CanvasPanel {
  const { pxW, pxH } = VR_PAD;
  const p = new CanvasPanel(pxW / 1000, pxW, pxH, { transparent: true, doubleSided: false });
  const cur = () => menu[((at.get() % menu.length) + menu.length) % menu.length];
  p.background = (ctx) => {
    roundRect(ctx, 4, 4, pxW - 8, pxH - 8, 24);
    ctx.fillStyle = 'rgba(18,12,8,0.94)';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#d8c79f';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `italic 34px ${SERIF}`;
    ctx.fillText("Menu's over her head · or say it", pxW / 2, 44);
    // The drink you're on.
    roundRect(ctx, 122, 58, 356, 118, 16);
    ctx.fillStyle = '#2a201a';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 2;
    ctx.stroke();
    const d = cur();
    ctx.fillStyle = GOLD_LIGHT;
    let size = 40;
    ctx.font = `600 ${size}px ${SERIF}`;
    while (ctx.measureText(d.name).width > 336 && size > 34) ctx.font = `600 ${--size}px ${SERIF}`;
    ctx.fillText(d.name, pxW / 2, 110);
    ctx.font = `34px ${SERIF}`;
    ctx.fillStyle = '#e9d9b2';
    ctx.fillText(d.water ? 'free · sobers you up' : priceTag(d), pxW / 2, 154);
  };
  const step = (k: number) => () => {
    at.set((((at.get() + k) % menu.length) + menu.length) % menu.length);
    p.redraw();
  };
  p.add({ id: 'prev', x: 16, y: 58, w: 96, h: 118, label: '‹', onPress: step(-1) });
  p.add({ id: 'next', x: pxW - 112, y: 58, w: 96, h: 118, label: '›', onPress: step(1) });
  p.add({ id: 'order', x: 16, y: 188, w: 360, h: 96, label: 'Order', onPress: () => onOrder(cur()) });
  p.add({ id: 'tip', x: 388, y: 188, w: pxW - 404, h: 96, label: 'Tip $5', onPress: () => onTip() });
  p.redraw();
  return p;
}

// ---------------------------------------------------------------------------
// Sportsbook TV over the bar
// ---------------------------------------------------------------------------

const GAMES = [
  ['Las Vegas', 'Denver', '-3.5', 'O/U 47.5'],
  ['Phoenix', 'Dallas', '+2', 'O/U 221'],
  ['Seattle', 'San Diego', '-1.5', 'O/U 8.5'],
  ['Chicago', 'Boston', '+6', 'O/U 44'],
  ['Miami', 'New York', '-4', 'O/U 216.5'],
  ['Utah', 'Portland', 'PK', 'O/U 6'],
];

export class SportsTicker {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  private c: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private t = 0;
  private last = -1;
  private scores = GAMES.map(() => [Math.floor(Math.random() * 30), Math.floor(Math.random() * 30)]);

  constructor() {
    this.c = document.createElement('canvas');
    this.c.width = 768;
    this.c.height = 432;
    this.g = this.c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.675), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false }));
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.73, 0.05), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.3 }));
    bezel.position.z = -0.03;
    this.group.add(bezel, screen);
    screen.raycast = () => {};
    bezel.raycast = () => {};
    this.mesh = screen;
    this.draw();
  }

  update(dt: number) {
    this.t += dt;
    if (this.t - this.last < 0.16) return;
    this.last = this.t;
    if (Math.random() < 0.01) {
      const i = Math.floor(Math.random() * this.scores.length);
      this.scores[i][Math.random() < 0.5 ? 0 : 1] += Math.random() < 0.5 ? 3 : 7;
    }
    this.draw();
  }

  private draw() {
    const g = this.g;
    const W = this.c.width,
      H = this.c.height;
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0a1a3a');
    bg.addColorStop(1, '#040812');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#d4a94e';
    g.fillRect(0, 0, W, 56);
    g.fillStyle = '#140c06';
    g.font = 'bold 32px Georgia, serif';
    g.textAlign = 'left';
    g.fillText('LAGO SPORTSBOOK', 22, 40);
    g.textAlign = 'right';
    g.font = 'bold 24px Georgia, serif';
    g.fillText('LIVE', W - 22, 38);
    g.textAlign = 'left';
    GAMES.slice(0, 4).forEach((row, i) => {
      const y = 100 + i * 70;
      const page = Math.floor(this.t / 6) % 2;
      const r = GAMES[(i + page * 2) % GAMES.length];
      const s = this.scores[(i + page * 2) % GAMES.length];
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.08)';
      g.fillRect(14, y - 40, W - 28, 62);
      g.fillStyle = '#ffffff';
      g.font = '26px Georgia, serif';
      g.fillText(`${r[0]}  ${s[0]}`, 30, y - 2);
      g.fillText(`${r[1]}  ${s[1]}`, 300, y - 2);
      g.fillStyle = '#ffd98a';
      g.fillText(r[2], 560, y - 2);
      g.fillStyle = '#9ad0ff';
      g.font = '20px Georgia, serif';
      g.fillText(r[3], 640, y - 2);
      void row;
    });
    // Scrolling crawl along the bottom.
    const crawl = 'Fight night Saturday · Lines move fast, bet responsibly · Parlay of the night pays 12 to 1 · Ask your bartender about the game-day special · ';
    g.fillStyle = '#b8101a';
    g.fillRect(0, H - 50, W, 50);
    g.fillStyle = '#ffffff';
    g.font = 'bold 24px Georgia, serif';
    const w = g.measureText(crawl).width;
    const off = (this.t * 90) % w;
    g.fillText(crawl + crawl, -off, H - 17);
    this.tex.needsUpdate = true;
  }
}
