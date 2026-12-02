/**
 * The title screen while the casino loads: the NO TOMORROW neon sign (all
 * CSS, style.css), a wireframe of the resort drawing itself in on a 2D canvas
 * as loading goes (the skyline, the hotel tower, the casino hall under its
 * glass flower ceiling, the pool stage and its truss, palms, the lake and its
 * fountains), the neon progress bar, party captions, and the title song on a
 * tap.
 *
 * It costs the game's loading next to nothing: no three.js, no assets, no
 * requests (the song streams only once you ask for sound), at most 30 frames
 * a second at a device pixel ratio of 1.5 at most, paused while the tab is
 * hidden, fewer lines if a frame ever takes more than a couple of
 * milliseconds, and gone (canvas freed) once the loading screen is done.
 * `window.__introStats` has what the frames cost.
 *
 * Loaded as its own tiny entry before main.ts (index.html), so it's up while
 * the game's code is still on its way; main.ts feeds it `introProgress`.
 */

type Stroke = { xy: Float32Array; cum: Float32Array; t0: number; t1: number; col: number; detail: boolean };

const COLS = ['#4f7dff', '#5fe1ff', '#ff4fb4', '#ffc95e', '#45ffc7'];
/**
 * The trip, as the game loads: four stages of getting here, each with a line
 * on what the night holds, moving on with the real loading progress (the bar's
 * own number), then what to do first once you're in.
 */
export interface TripStage {
  /** "Stage 1 · Flying to Vegas ✈" */
  title: string;
  /** What the night holds (one line). */
  sub: string;
  /** The stage's pip under the bar (short). */
  pip: string;
}
export const TRIP: readonly TripStage[] = [
  { title: 'Stage 1 · Flying to Vegas ✈', sub: 'Tonight: check in at the Palazzo Lago and get your key card.', pip: 'Flight' },
  { title: 'Stage 2 · Landing at the airport', sub: 'Then drop your bags up in your room.', pip: 'Landing' },
  { title: 'Stage 3 · Getting a ride to the Strip', sub: 'Then hit the casino floor and the pool party.', pip: 'Ride' },
  { title: 'Stage 4 · Pulling up to the Palazzo Lago', sub: "And don't miss Nixie's show at the pool.", pip: 'Arrive' },
];
/** Once it's loaded: what to do first. */
export const TRIP_NEXT: TripStage = { title: 'Next: check in at the front desk', sub: "You've made it. Check in at the front desk to start the night.", pip: '' };

/** The trip's stage at loading progress p (0..1): an index into TRIP, TRIP.length once it's all loaded. */
export function tripStage(p: number): number {
  if (p >= 0.999) return TRIP.length;
  return Math.max(0, Math.min(TRIP.length - 1, Math.floor(p * TRIP.length)));
}

// "No Tomorrow" (deck_a.mp3, public/audio/index.json): 132.823 bpm, first downbeat at 0.292 s.
// The title loop: the build (bar 24) into the drop (bar 32), round again after bar 40.
const BPM = 132.823;
const BEAT = 60 / BPM;
const BAR = 4 * BEAT;
const FIRST = 0.292;
const SONG_START = FIRST + 24 * BAR;
const SONG_DROP = FIRST + 32 * BAR;
const SONG_END = FIRST + 40 * BAR;
const SOUND_KEY = 'palazzo-lago.introSound';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = (k: string, v?: string) => {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
  return null;
};

// --- The resort, in design units: x 0..1000 across, y up from the horizon -------------------
/** Small seeded random, so the skyline is the same every time. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

interface Group {
  a: number;
  b: number;
  col: number;
  lines: { p: number[]; detail?: boolean }[];
}

function buildResort(): { groups: Group[]; windows: number[] } {
  const R = rng(7);
  const groups: Group[] = [];
  const g = (a: number, b: number, col: number) => {
    const G: Group = { a, b, col, lines: [] };
    groups.push(G);
    return G;
  };
  const quad = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, n = 10) => {
    const p: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n,
        u = 1 - t;
      p.push(u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1);
    }
    return p;
  };
  const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 18) => {
    const p: number[] = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      p.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
    }
    return p;
  };

  // The skyline behind: blocks and spires, wide enough for any screen.
  const sky = g(0.01, 0.3, 0);
  for (let x = -700; x < 1700; ) {
    const w = 26 + R() * 46,
      h = 50 + R() * R() * 190;
    const step = R() < 0.35 ? h * (0.75 + R() * 0.15) : h;
    const p = [x, 0, x, step, x + w * 0.25, step, x + w * 0.25, h, x + w * 0.75, h, x + w * 0.75, step, x + w, step, x + w, 0];
    sky.lines.push({ p });
    if (R() < 0.3) sky.lines.push({ p: [x + w * 0.5, h, x + w * 0.5, h + 20 + R() * 40], detail: true });
    x += w + R() * 14;
  }

  // The hotel tower: a slab with stepped wings and an arched crown.
  const tw = g(0.12, 0.5, 3);
  const L = 600,
    Rt = 700,
    H = 400;
  tw.lines.push({ p: [L, 0, L, H, Rt, H, Rt, 0] });
  tw.lines.push({ p: arc(650, H, 50, 34, Math.PI, 0, 16) });
  tw.lines.push({ p: [650, H + 34, 650, H + 70] });
  tw.lines.push({ p: [L - 44, 0, L - 44, 320, L, 320] });
  tw.lines.push({ p: [Rt + 44, 0, Rt + 44, 320, Rt, 320] });
  tw.lines.push({ p: arc(L - 22, 320, 22, 14, Math.PI, 0, 8), detail: true });
  tw.lines.push({ p: arc(Rt + 22, 320, 22, 14, Math.PI, 0, 8), detail: true });
  for (let y = 24; y < H; y += 21) tw.lines.push({ p: [L, y, Rt, y], detail: true });
  for (const x of [625, 650, 675]) tw.lines.push({ p: [x, 0, x, H], detail: true });
  const windows: number[] = [];
  for (let y = 30; y < H - 8; y += 21) for (let x = L + 6; x < Rt - 4; x += 12.5) windows.push(x, y);
  for (let y = 30; y < 310; y += 21) for (const x of [L - 36, L - 22, Rt + 16, Rt + 30]) windows.push(x, y);

  // The casino hall and its arched glass flower ceiling.
  const hall = g(0.36, 0.7, 2);
  hall.lines.push({ p: [250, 0, 250, 92, 560, 92, 560, 0] });
  hall.lines.push({ p: arc(405, 92, 128, 92, Math.PI, 0, 28) });
  hall.lines.push({ p: arc(405, 92, 78, 56, Math.PI, 0, 18), detail: true });
  const petals = 9;
  for (let i = 0; i < petals; i++) {
    const a = Math.PI - (Math.PI * (i + 0.5)) / petals,
      tx = 405 + 128 * Math.cos(a),
      ty = 92 + 92 * Math.sin(a);
    const nx = -Math.sin(a) * 18,
      ny = Math.cos(a) * 18;
    const mx = 405 + 64 * Math.cos(a),
      my = 92 + 46 * Math.sin(a);
    hall.lines.push({ p: quad(405, 96, mx + nx, my + ny, tx, ty, 8).concat(quad(tx, ty, mx - nx, my - ny, 405, 96, 8).slice(2)) });
  }
  for (let x = 270; x < 545; x += 34) hall.lines.push({ p: [x, 0, x, 40].concat(arc(x + 12, 40, 12, 10, Math.PI, 0, 6).slice(2), [x + 24, 0]), detail: true });

  // The pool, the stage and its truss.
  const pool = g(0.56, 0.82, 1);
  pool.lines.push({ p: [740, -18, 950, -18, 990, -72, 705, -72, 740, -18] });
  for (let i = 1; i < 5; i++) pool.lines.push({ p: [740 + i * 42, -18, 705 + i * 57, -72], detail: true });
  pool.lines.push({ p: [800, 0, 800, 20, 960, 20, 960, 0] });
  pool.lines.push({ p: [808, 20, 808, 118, 952, 118, 952, 20] });
  pool.lines.push({ p: [808, 106, 952, 106] });
  const zig: number[] = [];
  for (let x = 808, up = 0; x <= 952; x += 12, up ^= 1) zig.push(x, up ? 118 : 106);
  pool.lines.push({ p: zig, detail: true });
  for (const x of [808, 952]) {
    const z: number[] = [];
    for (let y = 20, s = 0; y <= 106; y += 12, s ^= 1) z.push(x + (s ? 8 : -8), y);
    pool.lines.push({ p: z, detail: true });
  }
  pool.lines.push({ p: [828, 106, 828, 80, 846, 80, 846, 106] });
  pool.lines.push({ p: [914, 106, 914, 80, 932, 80, 932, 106] });

  // Palms.
  const palms = g(0.68, 0.9, 4);
  for (const [x, h, lean] of [
    [205, 150, 14],
    [232, 118, -12],
    [128, 104, 10],
    [752, 128, -10],
    [985, 160, -16],
    [560, 112, 12],
  ]) {
    const tx = x + lean * 1.4,
      ty = h;
    palms.lines.push({ p: quad(x, 0, x + lean, h * 0.5, tx, ty, 8) });
    for (let i = 0; i < 6; i++) {
      const a = -0.35 + (Math.PI + 0.7) * (i / 5);
      const len = 30 + (i % 2) * 8;
      const ex = tx + Math.cos(a) * len,
        ey = ty - 10 - Math.abs(Math.sin(a)) * 6 - (i === 0 || i === 5 ? 14 : 0);
      palms.lines.push({ p: quad(tx, ty, tx + Math.cos(a) * len * 0.5, ty + 14, ex, ey, 6) });
    }
  }

  // The lake in front, its fountain line (the jets play once it's drawn).
  const lake = g(0.82, 1, 1);
  lake.lines.push({ p: arc(330, -58, 270, 34, 0, Math.PI * 2, 40) });
  lake.lines.push({ p: [40, -100, 620, -100] });
  for (let i = 0; i < 14; i++) lake.lines.push({ p: [70 + i * 40, -104, 70 + i * 40, -96], detail: true });
  for (let i = 0; i < 6; i++) lake.lines.push({ p: [170 + i * 60, -66 - (i % 2) * 6, 200 + i * 60, -66 - (i % 2) * 6], detail: true });
  return { groups, windows };
}

// --- The loading screen ----------------------------------------------------------------
const state = { target: 0, shown: 0, label: '', done: false };
let started = false;

/** Overall loading progress 0..1 (main.ts's loadProgress). */
export function introProgress(k: number, label: string) {
  state.target = Math.max(state.target, Math.min(1, k));
  state.label = label;
  if (!started) start();
}

function start() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const loading = document.getElementById('loading');
  const canvas = document.getElementById('intro-canvas') as HTMLCanvasElement | null;
  const bar = loading?.querySelector('.bar') as HTMLElement | null;
  const fill = bar?.querySelector('i') as HTMLElement | null;
  const pct = loading?.querySelector('.pct') as HTMLElement | null;
  const quip = loading?.querySelector('.quip') as HTMLElement | null;
  setupSound();
  if (!loading || !canvas || loading.classList.contains('done')) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { groups, windows } = buildResort();
  const calm = reduced();
  const stats = { frames: 0, avgMs: 0, maxMs: 0, over1ms: 0, level: 0, dpr: 1 };
  // What the frames cost (and a handle for tests and screenshots).
  Object.assign(window, { __introStats: stats, __intro: { progress: introProgress } });

  // Screen-space strokes (rebuilt on resize), per colour sorted by when they finish.
  let strokes: Stroke[][] = [];
  let full: (Path2D | null)[] = [];
  let fullN: number[] = [];
  let win = new Float32Array(0);
  const winAt = new Float32Array(windows.length / 2).fill(-1);
  const winTh = new Float32Array(windows.length / 2);
  {
    const R = rng(11);
    const order = [...winTh.keys()].sort(() => R() - 0.5);
    const n = order.length;
    // A few as the doors open (step 1), more once the resort's built (step 2), the rest as each area is lit.
    order.forEach((ix, j) => (winTh[ix] = j < n * 0.12 ? 0.35 : j < n * 0.22 ? 0.55 : 0.56 + (0.44 * (j - n * 0.22)) / (n * 0.78)));
  }
  let W = 0,
    Hh = 0,
    s = 1,
    ox = 0,
    oy = 0,
    dpr = 1;
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 48;
  {
    const c = sprite.getContext('2d')!;
    const gr = c.createRadialGradient(24, 24, 0, 24, 24, 24);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.18, 'rgba(255,220,240,0.9)');
    gr.addColorStop(0.45, 'rgba(255,90,180,0.35)');
    gr.addColorStop(1, 'rgba(255,90,180,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 48, 48);
  }

  const NARROW = 700;
  const layout = () => {
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const r = loading.getBoundingClientRect();
    W = Math.max(1, r.width);
    Hh = Math.max(1, r.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(Hh * dpr);
    stats.dpr = dpr;
    // The scene fills the space between the title and the loading panel, as big as it fits
    // (narrow screens crop the outer skyline, keeping the lake, the hall, the tower and the stage).
    const panel = (loading.querySelector('.intro-load') as HTMLElement | null)?.getBoundingClientRect();
    const title = (loading.querySelector('.intro-title') as HTMLElement | null)?.getBoundingClientRect();
    const floor = (panel ? panel.top : Hh * 0.75) - 6;
    const top = (title ? title.bottom : Hh * 0.3) + 14;
    const narrow = W < NARROW;
    s = Math.max(0.15, Math.min(W / (narrow ? 860 : 1000), (floor - top) / 575)) * dpr;
    ox = (W * dpr) / 2 - (narrow ? 535 : 560) * s;
    oy = Math.min(floor * dpr - 102 * s, ((top + floor) / 2) * dpr + 186 * s);
    strokes = COLS.map(() => []);
    for (const G of groups) {
      let total = 0;
      const lens = G.lines.map((l) => {
        let d = 0;
        for (let i = 2; i < l.p.length; i += 2) d += Math.hypot(l.p[i] - l.p[i - 2], l.p[i + 1] - l.p[i - 1]);
        total += d;
        return d;
      });
      let acc = 0;
      G.lines.forEach((l, j) => {
        const xy = new Float32Array(l.p.length);
        const cum = new Float32Array(l.p.length / 2);
        for (let i = 0; i < l.p.length; i += 2) {
          xy[i] = ox + l.p[i] * s;
          xy[i + 1] = oy - l.p[i + 1] * s;
          if (i) cum[i / 2] = cum[i / 2 - 1] + Math.hypot(xy[i] - xy[i - 2], xy[i + 1] - xy[i - 1]);
        }
        const t0 = G.a + ((G.b - G.a) * acc) / total;
        acc += lens[j];
        strokes[G.col].push({ xy, cum, t0, t1: G.a + ((G.b - G.a) * acc) / total, col: G.col, detail: !!l.detail });
      });
    }
    for (const list of strokes) list.sort((a, b) => a.t1 - b.t1);
    full = COLS.map(() => null);
    fullN = COLS.map(() => -1);
    win = new Float32Array(windows.length);
    for (let i = 0; i < windows.length; i += 2) {
      win[i] = ox + windows[i] * s;
      win[i + 1] = oy - windows[i + 1] * s;
    }
  };
  /** The part of a stroke drawn by progress p: adds it to `path`, returns its pen tip (or null when complete). */
  const partial = (st: Stroke, p: number, path: Path2D): [number, number] | null => {
    const k = (p - st.t0) / (st.t1 - st.t0);
    const xy = st.xy,
      cum = st.cum,
      n = cum.length;
    const want = k * cum[n - 1];
    path.moveTo(xy[0], xy[1]);
    for (let i = 1; i < n; i++) {
      if (cum[i] >= want) {
        const f = (want - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
        const x = xy[i * 2 - 2] + (xy[i * 2] - xy[i * 2 - 2]) * f,
          y = xy[i * 2 - 1] + (xy[i * 2 + 1] - xy[i * 2 - 1]) * f;
        path.lineTo(x, y);
        return [x, y];
      }
      path.lineTo(xy[i * 2], xy[i * 2 + 1]);
    }
    return null;
  };

  let raf = 0,
    last = 0,
    lastT = 0,
    lastTgt = -1,
    stage = -1,
    slow = 0;
  const sub = loading.querySelector('.sub') as HTMLElement | null;
  const pips = [...loading.querySelectorAll('.trip li')] as HTMLElement[];
  const tips: number[] = [];
  const frame = (now: number) => {
    raf = 0;
    if (state.done || !canvas.isConnected) return stop();
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return; // 30 fps at most
    const dt = Math.min(0.25, (now - (last || now)) / 1000);
    last = now;
    const t0 = performance.now();
    const t = now / 1000;

    // The bar and the drawing ease towards the real progress (never back), creeping a little while it stalls.
    const tgt = state.target;
    if (tgt !== lastTgt) {
      lastTgt = tgt;
      lastT = t;
    }
    const creep = tgt < 1 ? Math.min(0.025, (t - lastT) * 0.002) : 0;
    const goal = Math.min(1, tgt + creep);
    state.shown = Math.max(state.shown, state.shown + (goal - state.shown) * (1 - Math.exp(-dt * 3.2)));
    const p = state.shown;
    if (fill) fill.style.width = `${(p * 100).toFixed(2)}%`;
    const pc = Math.floor(p * 100);
    if (pct && pct.textContent !== `${pc}%`) {
      pct.textContent = `${pc}%`;
      bar?.setAttribute('aria-valuenow', String(pc));
    }
    // The trip's stage (and its line about the night), moving on with the bar.
    const st = tripStage(state.target >= 1 ? 1 : p);
    if (st !== stage) {
      stage = st;
      const T = st < TRIP.length ? TRIP[st] : TRIP_NEXT;
      if (sub) sub.textContent = T.title;
      if (quip) {
        quip.classList.remove('in');
        void quip.offsetWidth;
        quip.textContent = T.sub;
        quip.classList.add('in');
      }
      pips.forEach((el, i) => {
        el.classList.toggle('done', i < st);
        el.classList.toggle('on', i === st);
      });
      loading.classList.toggle('arrived', st >= TRIP.length);
    }

    const level = stats.level;
    const c = ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.globalCompositeOperation = 'lighter';
    const slam = Math.max(0, 1 - (t - slamAt) / 1.2);

    // Searchlights sweeping the sky.
    if (level < 2) {
      for (let i = 0; i < 2; i++) {
        const bx = ox + (i ? 880 : 470) * s,
          by = oy;
        const a = -Math.PI / 2 + (i ? -0.5 : 0.5) * Math.sin(t * (calm ? 0.08 : 0.23) + i * 2.1) + (i ? 0.25 : -0.25);
        const len = Math.max(canvas.width, canvas.height) * 1.1,
          spread = 0.05;
        const gr = c.createLinearGradient(bx, by, bx + Math.cos(a) * len, by + Math.sin(a) * len);
        gr.addColorStop(0, `rgba(170,200,255,${0.1 + 0.06 * p})`);
        gr.addColorStop(1, 'rgba(170,200,255,0)');
        c.fillStyle = gr;
        c.beginPath();
        c.moveTo(bx, by);
        c.lineTo(bx + Math.cos(a - spread) * len, by + Math.sin(a - spread) * len);
        c.lineTo(bx + Math.cos(a + spread) * len, by + Math.sin(a + spread) * len);
        c.fill();
      }
    }

    // The perspective floor, rolling slowly towards you.
    {
      const vx = ox + 560 * s,
        hy = oy,
        bot = canvas.height;
      const grid = new Path2D();
      const n = level ? 10 : 18;
      for (let i = -n; i <= n; i++) {
        grid.moveTo(vx + i * 30 * s, hy);
        grid.lineTo(vx + i * canvas.width * 0.16, bot);
      }
      const roll = calm ? 0 : (t * 0.25) % 1;
      for (let j = 0; j < 9; j++) {
        const z = (j + roll) / 9,
          y = hy + (bot - hy) * z * z;
        grid.moveTo(0, y);
        grid.lineTo(canvas.width, y);
      }
      c.strokeStyle = `rgba(95,160,255,${0.07 + 0.1 * Math.min(1, p / 0.06)})`;
      c.lineWidth = dpr;
      c.stroke(grid);
    }

    // The resort: finished lines (cached), lines drawing in with a glowing pen.
    tips.length = 0;
    for (let ci = 0; ci < COLS.length; ci++) {
      const list = strokes[ci];
      let n = 0;
      while (n < list.length && list[n].t1 <= p) n++;
      if (n !== fullN[ci]) {
        fullN[ci] = n;
        const path = new Path2D();
        for (let k = 0; k < n; k++) {
          const st = list[k];
          if (level && st.detail) continue;
          path.moveTo(st.xy[0], st.xy[1]);
          for (let i = 2; i < st.xy.length; i += 2) path.lineTo(st.xy[i], st.xy[i + 1]);
        }
        full[ci] = path;
      }
      const live = new Path2D();
      for (let k = n; k < list.length; k++) {
        const st = list[k];
        if (st.t0 >= p || (level && st.detail)) continue;
        const tip = partial(st, p, live);
        if (tip) tips.push(tip[0], tip[1]);
      }
      const glow = 0.85 + 0.15 * Math.sin(t * 2.6 + ci) + slam;
      c.strokeStyle = COLS[ci];
      if (!level) {
        c.globalAlpha = 0.2 * glow;
        c.lineWidth = 4 * dpr;
        c.stroke(full[ci]!);
        c.stroke(live);
      }
      c.globalAlpha = Math.min(1, (ci === 0 ? 0.55 : 0.9) * glow);
      c.lineWidth = 1.1 * dpr;
      c.stroke(full[ci]!);
      c.stroke(live);
    }
    c.globalAlpha = 1;

    // Windows popping on in the tower as the steps complete.
    {
      const lit = new Path2D(),
        pop = new Path2D();
      const ww = 5 * s,
        wh = 3.4 * s;
      let pops = false;
      for (let i = 0; i < winTh.length; i++) {
        if (p < winTh[i]) continue;
        if (winAt[i] < 0) winAt[i] = t;
        const x = win[i * 2] - ww / 2,
          y = win[i * 2 + 1] - wh / 2;
        if (t - winAt[i] < 0.5) {
          pop.rect(x - ww * 0.4, y - wh * 0.4, ww * 1.8, wh * 1.8);
          pops = true;
        } else lit.rect(x, y, ww, wh);
      }
      c.fillStyle = 'rgba(255,205,110,0.85)';
      c.fill(lit);
      if (pops) {
        c.fillStyle = 'rgba(255,245,215,1)';
        c.fill(pop);
      }
    }

    // The fountains, once the lake's in: arcs pulsing (to the beat when the song's on).
    const fk = Math.min(1, Math.max(0, (p - 0.9) / 0.08));
    if (fk > 0 && level < 2) {
      const jets = new Path2D();
      const beat = songBeat();
      const n = level ? 7 : 13;
      for (let i = 0; i < n; i++) {
        const x = 330 + (i - (n - 1) / 2) * (420 / (n - 1));
        const ph = beat >= 0 ? Math.exp(-((beat + i * 0.07) % 1) * 3) : 0.5 + 0.5 * Math.sin(t * (calm ? 0.8 : 2.2) + i * 0.8);
        const h = (40 + 55 * ph * (i % 3 === 1 ? 1.3 : 1)) * fk;
        const x0 = ox + x * s,
          y0 = oy + 58 * s,
          lean = (i - (n - 1) / 2) * 3 * s;
        jets.moveTo(x0, y0);
        jets.quadraticCurveTo(x0 + lean, y0 - h * 2 * s, x0 + lean * 2, y0);
      }
      c.strokeStyle = '#9ff0ff';
      c.globalAlpha = 0.75;
      c.lineWidth = 1.2 * dpr;
      c.stroke(jets);
      c.globalAlpha = 1;
    }

    // The pens.
    const r = (calm ? 12 : 10 + 3 * Math.sin(t * 9)) * dpr;
    for (let i = 0; i < tips.length; i += 2) c.drawImage(sprite, tips[i] - r, tips[i + 1] - r, r * 2, r * 2);
    c.globalCompositeOperation = 'source-over';

    // What it cost, and fewer lines if that's too much (loading keeps phones and headsets busy).
    const ms = performance.now() - t0;
    stats.frames++;
    stats.avgMs += (ms - stats.avgMs) / Math.min(stats.frames, 30);
    stats.maxMs = Math.max(stats.maxMs, ms);
    if (ms > 1) stats.over1ms++;
    slow = stats.avgMs > 2 ? slow + 1 : 0;
    if (slow > 15 && stats.level < 2) {
      stats.level++;
      slow = 0;
      fullN.fill(-1);
    }
  };
  const go = () => {
    if (!raf && !state.done && !document.hidden) raf = requestAnimationFrame(frame);
  };
  const onVis = () => {
    if (document.hidden && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else go();
  };
  let resizeT = 0;
  const onResize = () => {
    clearTimeout(resizeT);
    resizeT = window.setTimeout(layout, 120);
  };
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    state.done = true;
    removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVis);
    observer.disconnect();
    ro?.disconnect();
    if (fill) fill.style.width = '100%';
    // Let the loading screen fade on the last frame, then free the canvas.
    setTimeout(() => {
      canvas.width = canvas.height = 0;
      canvas.remove();
      strokes = [];
      full = [];
    }, 900);
  };
  const observer = new MutationObserver(() => {
    if (loading.classList.contains('done')) stop();
  });
  observer.observe(loading, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', onResize);
  // The panel grows as its text comes in (and the title once fonts are in): keep the scene clear of both.
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
  for (const sel of ['.intro-load', '.intro-title']) {
    const e = loading.querySelector(sel);
    if (e) ro?.observe(e);
  }
  document.addEventListener('visibilitychange', onVis);
  layout();
  go();
}

// --- The title song ----------------------------------------------------------------------
let slamAt = -10;
let songBeat: () => number = () => -1;

/**
 * "♪ Sound on": the first tap anywhere (or the button) streams the song's
 * build into its drop, quietly, round and round, with a sub-bass hit and the
 * sign slamming on at the drop. Nothing is fetched until then (the <audio>
 * element is made on the tap). It fades out as you go in.
 */
function setupSound() {
  const btn = document.getElementById('intro-sound') as HTMLButtonElement | null;
  const enter = document.getElementById('enter');
  if (!btn) return;
  let el: HTMLAudioElement | null = null;
  let ac: AudioContext | null = null;
  let gain: GainNode | null = null;
  let tick = 0;
  let on = false;
  let gone = false;
  const LEVEL = 0.32;
  const label = () => {
    btn.innerHTML = on ? '&#9834; Sound off' : '&#9834; Sound on';
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('on', on);
  };
  const slam = () => {
    slamAt = performance.now() / 1000;
    document.body.classList.remove('neon-slam');
    void document.body.offsetWidth;
    document.body.classList.add('neon-slam');
    setTimeout(() => document.body.classList.remove('neon-slam'), 2600);
  };
  const boom = (when: number) => {
    if (!ac) return;
    const o = ac.createOscillator(),
      v = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(92, when);
    o.frequency.exponentialRampToValueAtTime(36, when + 0.45);
    v.gain.setValueAtTime(0.0001, when);
    v.gain.exponentialRampToValueAtTime(0.9 * LEVEL * 2, when + 0.012);
    v.gain.exponentialRampToValueAtTime(0.0001, when + 1.1);
    o.connect(v).connect(ac.destination);
    o.start(when);
    o.stop(when + 1.2);
  };
  const play = () => {
    if (gone) return;
    on = true;
    label();
    store(SOUND_KEY, 'on');
    try {
      if (!ac) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ac = new AC();
        gain = ac.createGain();
        gain.gain.value = 0;
        gain.connect(ac.destination);
      }
      void ac.resume();
      if (!el) {
        el = new Audio();
        el.preload = 'auto';
        el.crossOrigin = 'anonymous';
        el.src = `${new URL('audio/deck_a.mp3', document.baseURI).href}#t=${SONG_START.toFixed(3)}`;
        ac.createMediaElementSource(el).connect(gain!);
      }
      const g = gain!.gain,
        now = ac.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(LEVEL, now + 1.5);
      void el.play().catch(() => {
        on = false;
        label();
      });
    } catch {
      on = false;
      label();
      return;
    }
    let prev = el.currentTime,
      booked = false;
    clearInterval(tick);
    tick = window.setInterval(() => {
      if (!el || !ac || el.paused) return;
      const tt = el.currentTime;
      if (!booked && tt < SONG_DROP && SONG_DROP - tt < 0.35) {
        booked = true;
        boom(ac.currentTime + (SONG_DROP - tt));
        setTimeout(slam, (SONG_DROP - tt) * 1000);
      }
      if (tt >= SONG_END || tt < prev - 1) {
        if (tt >= SONG_END) el.currentTime = SONG_START;
        booked = false;
      }
      prev = tt;
    }, 40);
    songBeat = () => (el && !el.paused && el.currentTime > FIRST ? ((el.currentTime - FIRST) / BEAT) % 1 : -1);
  };
  const pause = (forget = false) => {
    on = false;
    label();
    if (!forget) store(SOUND_KEY, 'off');
    clearInterval(tick);
    songBeat = () => -1;
    if (!el || !ac || !gain) return;
    const g = gain.gain,
      now = ac.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + (forget ? 1.6 : 0.4));
    const a = el;
    setTimeout(() => {
      if (!on) a.pause();
    }, forget ? 1700 : 450);
  };
  btn.addEventListener('click', () => (on ? pause() : play()));
  // Any first tap or key on the title or start screen (not the buttons that take you straight in).
  const skip = '#intro-sound, #enter-btn, #vr-start, #join-go, #vr';
  const first = (e: Event) => {
    if ((e.target as Element | null)?.closest?.(skip)) return;
    off();
    if (store(SOUND_KEY) !== 'off' && !on && !gone) play();
  };
  const evs = ['pointerup', 'keydown', 'touchend'];
  const off = () => evs.forEach((ev) => removeEventListener(ev, first, true));
  evs.forEach((ev) => addEventListener(ev, first, true));
  // Going in: fade the song out, let the game's own sound take over.
  const leave = () => {
    if (gone || !enter?.classList.contains('done')) return;
    gone = true;
    off();
    btn.classList.add('gone');
    if (on) pause(true);
    setTimeout(() => {
      btn.remove();
      if (el) {
        el.removeAttribute('src');
        el.load();
      }
      void ac?.close().catch(() => {});
      el = null;
      ac = null;
    }, 1900);
  };
  if (enter) new MutationObserver(leave).observe(enter, { attributes: true, attributeFilter: ['class'] });
  // Once the loading screen goes, the button moves onto the start screen's card (clear of the game's top bar).
  const loading = document.getElementById('loading');
  const card = enter?.querySelector('.card');
  const dock = () => {
    if (!loading?.classList.contains('done') || !card || gone) return false;
    btn.classList.add('docked');
    card.prepend(btn);
    return true;
  };
  if (loading && !dock()) {
    const mo = new MutationObserver(() => dock() && mo.disconnect());
    mo.observe(loading, { attributes: true, attributeFilter: ['class'] });
  }
}

if (typeof document !== 'undefined' && document.getElementById('loading')) start();
