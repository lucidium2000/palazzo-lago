import { goalsView, newlyChecked, Nudger, type GoalItem, type GoalsInput, type GoalsView } from './goals';

/**
 * Your goals checklist (goals.ts) on show, and what pushes you along it:
 *
 *  - VR: a card beside your watch while you look at it (watch.ts draws it with
 *    drawGoalsCard), on your body, never in your view.
 *  - A screen: the Goals panel, opened with N or by clicking the objective line
 *    (top left); the objective line itself follows the list's current item.
 *  - Ticking one off: a check sound (unless the mission's own celebration plays,
 *    missionfx.ts; a keepsake has its own moment, lastnight/index.ts).
 *  - Skipping: an optional mission (or one that relaxed after you were stuck)
 *    has a Skip button in the panel (VR: the wrist menu).
 *  - Stuck a while (goals.ts Nudger): your watch buzzes and glows, and in VR
 *    the info strip says what's next, once per goal; on a screen the
 *    objective line pulses.
 *
 * Personal: nothing here goes over the network, nothing is saved.
 */

export interface GoalsBoardDeps {
  input(): GoalsInput;
  /** The objective line (top left) and the watch's quiet line (hud.setObjective). */
  setObjective(label: string | null, watch: string | null): void;
  /** A check sound (an existing sample: never speech). */
  checkSound(): void;
  /** VR: one line in the info strip. */
  vrInfo(text: string): void;
  /** The watch: a gentle buzz and glow. */
  pulseWatch(): void;
  /** The game's started (the start screen's gone). */
  started(): boolean;
  presenting(): boolean;
  /** Nothing else is being said (no first-time hint showing or waiting, not mid-fight). */
  quiet(): boolean;
  /** Missions celebrate themselves (missionfx.ts): no check sound of our own. */
  celebrates?: boolean;
  /** Skip a mission ('a-room' → 'room'), from the panel's Skip button. */
  skip?(id: string): void;
}

export class GoalsBoard {
  private view: GoalsView | null = null;
  private nudger = new Nudger();
  private objSig = '';
  private panel: GoalsPanel | null = typeof document !== 'undefined' && typeof document.createElement === 'function' && !!document.body?.appendChild ? new GoalsPanel((id) => this.skip(id)) : null;
  /** The last nudge (tests). */
  lastNudge: string | null = null;

  constructor(private d: GoalsBoardDeps) {
    this.refresh();
  }

  /** The list now. */
  get current(): GoalsView {
    return this.view ?? goalsView(this.d.input());
  }

  /** Open or close the panel (a screen). */
  toggle(open?: boolean) {
    this.panel?.toggle(open);
    if (this.panel?.open) this.panel.render(this.current);
  }

  get open() {
    return !!this.panel?.open;
  }

  /** Recompute now (something changed). */
  refresh() {
    const v = goalsView(this.d.input());
    const fresh = newlyChecked(this.view, v);
    this.view = v;
    if (this.d.started() && !this.d.celebrates && fresh.some((x) => x.id.startsWith('a-'))) this.d.checkSound();
    const cur = v.current;
    const label = cur ? cur.line : null;
    const watch = cur ? `→ ${cur.label.replace(/ \(optional\)$/, '')}` : null;
    const sig = `${label}|${watch}`;
    if (sig !== this.objSig) {
      this.objSig = sig;
      this.d.setObjective(label, watch);
    }
    if (this.panel?.open) this.panel.render(v);
  }

  /** Skip a mission from the card (an item id: 'a-poker'). */
  skip(id: string) {
    const it = this.current.items.find((x) => x.id === id);
    if (!it?.skippable) return;
    this.d.skip?.(id.replace(/^a-/, ''));
    this.refresh();
  }

  update(dt: number) {
    this.refresh();
    if (!this.d.started() || !this.view) return;
    const n = this.nudger.update(dt, this.view, this.d.quiet());
    if (n) this.nudge(n);
  }

  private nudge(g: GoalItem) {
    this.lastNudge = g.id;
    this.d.pulseWatch();
    if (this.d.presenting()) this.d.vrInfo(`Next: ${g.detail ?? g.label} · ${g.where}`);
    else this.panel?.pulse();
  }
}

// ---- the watch's card (VR) -----------------------------------------------------------------------

const GOLD = '#d4a94e';
const INK = '#f6ecd2';
const DIM = '#9c8c6c';
const FONT = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

/** A checkbox: an outline; checked, filled gold with a dark tick; skipped, a dash. */
function box(g: CanvasRenderingContext2D, x: number, y: number, s: number, it: GoalItem) {
  g.lineWidth = it.current ? 3.5 : 2.5;
  g.strokeStyle = it.done ? GOLD : it.current ? '#ffd77a' : '#b9a57a';
  g.fillStyle = it.secret ? '#e9a8c4' : GOLD;
  g.beginPath();
  g.roundRect(x, y, s, s, 4);
  if (it.done) g.fill();
  g.stroke();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (it.done) {
    g.strokeStyle = '#1a120a';
    g.lineWidth = s * 0.16;
    g.beginPath();
    g.moveTo(x + s * 0.22, y + s * 0.52);
    g.lineTo(x + s * 0.43, y + s * 0.74);
    g.lineTo(x + s * 0.8, y + s * 0.28);
    g.stroke();
  } else if (it.skipped) {
    g.strokeStyle = DIM;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x + s * 0.25, y + s / 2);
    g.lineTo(x + s * 0.75, y + s / 2);
    g.stroke();
  }
}

function fit(g: CanvasRenderingContext2D, t: string, w: number) {
  while (t.length > 3 && g.measureText(t).width > w) t = t.slice(0, -2).trimEnd() + '…';
  return t;
}

/**
 * The goals on the watch's card (W×H canvas, about 4:3): the title and count,
 * the sky, the list with checkboxes (two columns for the Last Night's twelve
 * rooms), the current one highlighted, and where it is along the bottom.
 */
export function drawGoalsCard(g: CanvasRenderingContext2D, v: GoalsView, W: number, H: number, glow = 0, stamp = 0) {
  if (v.kind === 'arrival') {
    drawMissionCard(g, v, W, H, glow);
    drawStamp(g, W, stamp);
    return;
  }
  drawFrame(g, W, H, glow);
  listCard(g, v, W, H);
  drawStamp(g, W, stamp);
}

/** The card's dark rounded ground and gold edge (glowing on a nudge). */
function drawFrame(g: CanvasRenderingContext2D, W: number, H: number, glow: number) {
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(10, 8, 14, 0.94)';
  g.beginPath();
  g.roundRect(3, 3, W - 6, H - 6, 22);
  g.fill();
  g.lineWidth = 3 + glow * 4;
  g.strokeStyle = glow > 0 ? `rgba(255, 215, 122, ${0.6 + 0.4 * glow})` : 'rgba(212, 169, 78, 0.85)';
  g.stroke();
}

/** A mission just done: a gold check stamp pops in the top-right corner (k: 1 → 0 as it fades). */
function drawStamp(g: CanvasRenderingContext2D, W: number, k: number) {
  if (k <= 0) return;
  const t = 1 - k;
  const s = t < 0.2 ? 0.4 + (t / 0.2) * 0.8 : 1.2 - Math.min(0.2, (t - 0.2) * 0.5);
  const a = Math.min(1, k * 2.5);
  const cx = W - 70,
    cy = 70,
    r = 34 * s;
  g.save();
  g.globalAlpha = a;
  g.fillStyle = '#ffd76a';
  g.shadowColor = 'rgba(255, 200, 90, 0.9)';
  g.shadowBlur = 20;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = '#1a120a';
  g.lineWidth = r * 0.22;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(cx - r * 0.45, cy + r * 0.02);
  g.lineTo(cx - r * 0.1, cy + r * 0.38);
  g.lineTo(cx + r * 0.5, cy - r * 0.35);
  g.stroke();
  g.restore();
}

/** Word-wrap into at most `max` lines (the last one ellipsed); returns the lines. */
function lines(g: CanvasRenderingContext2D, t: string, w: number, max: number): string[] {
  const out: string[] = [];
  let line = '';
  const words = t.split(' ');
  for (let i = 0; i < words.length; i++) {
    const tryL = line ? `${line} ${words[i]}` : words[i];
    if (g.measureText(tryL).width > w && line) {
      out.push(line);
      line = words[i];
      if (out.length === max - 1) {
        line = words.slice(i).join(' ');
        break;
      }
    } else line = tryL;
  }
  if (line) out.push(fit(g, line, w));
  return out.slice(0, max);
}

/**
 * The missions on the watch: the count, the current mission large (its title,
 * its line of why, a progress bar when it counts, its reward and where), and
 * a row of pips for the whole chain.
 */
function drawMissionCard(g: CanvasRenderingContext2D, v: GoalsView, W: number, H: number, glow: number) {
  drawFrame(g, W, H, glow);
  const pad = 22;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = GOLD;
  g.font = `700 24px ${FONT}`;
  g.fillText(v.title.toUpperCase(), pad, 40);
  g.textAlign = 'right';
  g.fillStyle = INK;
  g.font = `700 28px ${FONT}`;
  g.fillText(`${v.done}/${v.total}`, W - pad, 41);
  // The chain: a pip each (gold: done; ring: now; dash: passed by).
  const pips = v.items;
  const gap = Math.min(34, (W - pad * 2) / pips.length);
  pips.forEach((it, i) => {
    const x = pad + 10 + i * gap,
      y = 64,
      r = it.current ? 9 : 7;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    if (it.done) {
      g.fillStyle = GOLD;
      g.fill();
    } else if (it.skipped) {
      g.strokeStyle = DIM;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x - 6, y);
      g.lineTo(x + 6, y);
      g.stroke();
    } else {
      g.lineWidth = it.current ? 3.5 : 2;
      g.strokeStyle = it.current ? '#ffd77a' : '#7d6c4e';
      g.stroke();
    }
  });
  const c = v.current;
  if (!c) return;
  let y = 112;
  g.textAlign = 'left';
  g.fillStyle = '#ffd77a';
  g.font = `700 18px ${FONT}`;
  g.fillText(c.id === 'ln-start' ? 'FINALLY' : 'NOW', pad, y - 18);
  if (c.reward) {
    g.textAlign = 'right';
    g.fillText(`+$${c.reward}`, W - pad, y - 18);
    g.textAlign = 'left';
  }
  g.fillStyle = '#ffffff';
  g.font = `700 31px ${FONT}`;
  for (const l of lines(g, c.detail ?? c.label, W - pad * 2, 2)) {
    g.fillText(l, pad, y + 12);
    y += 36;
  }
  if (c.frac !== undefined) {
    const bw = W - pad * 2 - 110;
    g.fillStyle = 'rgba(255, 255, 255, 0.12)';
    g.beginPath();
    g.roundRect(pad, y, bw, 14, 7);
    g.fill();
    g.fillStyle = GOLD;
    g.beginPath();
    g.roundRect(pad, y, Math.max(14, bw * c.frac), 14, 7);
    g.fill();
    g.fillStyle = INK;
    g.font = `700 22px ${FONT}`;
    g.fillText(c.progress ?? '', pad + bw + 12, y + 14);
    y += 30;
  }
  if (c.why) {
    g.fillStyle = '#c9b78e';
    g.font = `italic 500 21px ${FONT}`;
    for (const l of lines(g, c.why, W - pad * 2, 3)) {
      g.fillText(l, pad, y + 14);
      y += 26;
    }
  }
  const fy = H - 16;
  g.fillStyle = '#ffd77a';
  g.font = `700 21px ${FONT}`;
  const lead = 'Where ▸ ';
  g.fillText(lead, pad, fy);
  const lw = g.measureText(lead).width;
  g.fillStyle = INK;
  g.font = `600 21px ${FONT}`;
  g.fillText(fit(g, c.where + (c.skippable ? ' · skip: menu' : ''), W - pad * 2 - lw), pad + lw, fy);
}

/** The list layout (the Last Night's rooms). */
function listCard(g: CanvasRenderingContext2D, v: GoalsView, W: number, H: number) {
  const pad = 22;
  // Title, count.
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = GOLD;
  g.font = `700 26px ${FONT}`;
  g.fillText(v.title.toUpperCase(), pad, 42);
  g.textAlign = 'right';
  g.fillStyle = INK;
  g.font = `700 30px ${FONT}`;
  g.fillText(`${v.done}/${v.total}`, W - pad, 43);
  let y = 54;
  if (v.sub) {
    g.textAlign = 'left';
    g.fillStyle = '#c9b78e';
    g.font = `italic 500 21px ${FONT}`;
    const secrets = v.kind === 'lastnight' ? secretLine(v) : '';
    g.fillText(fit(g, v.sub + secrets, W - pad * 2), pad, 76);
    y = 84;
  }
  const two = v.items.length > 6;
  const foot = v.current ? 48 : 0;
  const list = v.items.filter((x) => !x.secret);
  const rows = two ? Math.ceil(list.length / 2) : list.length;
  const rh = Math.min(two ? 42 : 52, (H - y - foot - 10) / Math.max(1, rows));
  const cw = two ? (W - pad * 2) / 2 : W - pad * 2;
  list.forEach((it, i) => {
    const col = two ? Math.floor(i / rows) : 0;
    const row = two ? i % rows : i;
    const x = pad + col * cw;
    const ry = y + row * rh;
    if (it.current) {
      g.fillStyle = 'rgba(212, 169, 78, 0.26)';
      g.beginPath();
      g.roundRect(x - 8, ry + 2, cw - (two ? 6 : -4), rh - 4, 8);
      g.fill();
    }
    const s = Math.min(26, rh - 12);
    box(g, x, ry + (rh - s) / 2, s, it);
    g.textAlign = 'left';
    g.fillStyle = it.done || it.skipped ? DIM : it.current ? '#ffffff' : INK;
    g.font = `${it.current ? 700 : 600} ${two ? 25 : 28}px ${FONT}`;
    g.fillText(fit(g, it.label, cw - s - 22), x + s + 12, ry + rh / 2 + 8);
  });
  // What the current one wants (where is its label).
  if (v.current) {
    const fy = H - 16;
    g.textAlign = 'left';
    g.fillStyle = '#ffd77a';
    g.font = `700 22px ${FONT}`;
    const lead = 'Next ▸ ';
    g.fillText(lead, pad, fy);
    const lw = g.measureText(lead).width;
    g.fillStyle = INK;
    g.font = `600 22px ${FONT}`;
    g.fillText(fit(g, v.current.detail ?? v.current.where, W - pad * 2 - lw), pad + lw, fy);
  }
}

function secretLine(v: GoalsView) {
  const found = v.items.filter((x) => x.secret).length;
  if (!found && !v.hiddenSecrets) return '';
  return ` · secrets ${found}/${found + v.hiddenSecrets}`;
}

// ---- the Goals panel (a screen) ---------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

class GoalsPanel {
  private el: HTMLDivElement;
  open = false;
  private sig = '';

  constructor(private onSkip: (id: string) => void) {
    injectStyle();
    this.el = document.createElement('div');
    this.el.id = 'goals-card';
    this.el.setAttribute('aria-live', 'polite');
    (document.getElementById('hud') ?? document.body).appendChild(this.el);
    this.el.addEventListener?.('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest?.('button[data-skip]') as HTMLButtonElement | null;
      if (b) {
        e.stopPropagation();
        this.onSkip(b.dataset.skip!);
        return;
      }
      this.toggle(false);
    });
    // The objective line (top left, hud.ts) opens it.
    document.addEventListener?.('click', (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('#objective')) this.toggle();
    });
  }

  toggle(open = !this.open) {
    this.open = open;
    this.el.classList.toggle('open', open);
    if (!open) this.sig = '';
  }

  /** The objective line pulses (a nudge on a screen). */
  pulse() {
    const o = document.getElementById('objective');
    if (!o) return;
    o.classList.remove('nudge');
    void o.offsetWidth;
    o.classList.add('nudge');
  }

  render(v: GoalsView) {
    const sig = JSON.stringify(v);
    if (sig === this.sig) return;
    this.sig = sig;
    const arrival = v.kind === 'arrival';
    const extra = (it: GoalItem) => {
      if (!it.current) return !it.done && !it.skipped ? `<small>${esc(arrival ? it.where : (it.detail ?? it.where))}</small>` : '';
      const bar = it.frac !== undefined ? `<span class="bar"><span style="width:${Math.round(it.frac * 100)}%"></span></span>` : '';
      const why = it.why ? `<q>${esc(it.why)}</q>` : '';
      const skip = it.skippable ? `<button data-skip="${esc(it.id)}">Skip</button>` : '';
      return `${!arrival && it.detail ? `<small class="goal">${esc(it.detail)}</small>` : ''}${bar}${why}<small>${esc(it.where)}${it.reward ? ` · +$${it.reward}` : ''}</small>${skip}`;
    };
    const name = (it: GoalItem) => (arrival && it.current ? (it.detail ?? it.label) : it.label);
    const li = (it: GoalItem) =>
      `<li class="${it.done ? 'done' : ''}${it.current ? ' cur' : ''}${it.skipped ? ' skip' : ''}${it.secret ? ' secret' : ''}"><i>${it.done ? '☑' : it.skipped ? '–' : '☐'}</i><span><b>${esc(name(it))}</b>${extra(it)}</span></li>`;
    const hidden = v.hiddenSecrets ? `<p class="secrets">??? ${v.hiddenSecrets} secret${v.hiddenSecrets > 1 ? 's' : ''} hidden</p>` : '';
    this.el.innerHTML =
      `<div class="head"><b>${esc(v.title)}</b><em>${v.done}/${v.total}</em></div>` +
      (v.sub ? `<p class="sub">${esc(v.sub)}</p>` : '') +
      `<ul class="${!arrival && v.items.length > 6 ? 'two' : ''}">${v.items.map(li).join('')}</ul>` +
      hidden +
      `<p class="foot">N or click to close</p>`;
  }
}

function injectStyle() {
  if (document.getElementById('goals-card-style')) return;
  const st = document.createElement('style');
  st.id = 'goals-card-style';
  st.textContent = `
#goals-card { position: absolute; left: max(16px, env(safe-area-inset-left, 0px)); top: 150px; display: none; width: min(380px, calc(100vw - 32px)); max-height: calc(100vh - 220px); overflow: auto; padding: 12px 14px 10px; border-radius: 14px; background: rgba(12, 9, 7, 0.92); border: 1.5px solid #d4a94e; color: #f3e6c4; font-size: 14px; pointer-events: auto; cursor: pointer; z-index: 5; }
#goals-card.open { display: block; animation: objective-in 0.25s ease-out; }
#goals-card .head { display: flex; justify-content: space-between; align-items: baseline; }
#goals-card .head b { font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #d4a94e; }
#goals-card .head em { font-style: normal; font-weight: 700; font-size: 18px; }
#goals-card .sub { margin: 2px 0 6px; font-style: italic; opacity: 0.8; font-size: 13px; }
#goals-card ul { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 2px; }
#goals-card ul.two { grid-template-columns: 1fr 1fr; column-gap: 8px; }
#goals-card li { display: flex; gap: 8px; align-items: flex-start; padding: 4px 6px; border-radius: 8px; }
#goals-card li i { font-style: normal; font-size: 18px; line-height: 1; color: #d4a94e; width: 18px; flex: none; }
#goals-card li span { display: grid; }
#goals-card li small { font-size: 11.5px; opacity: 0.75; }
#goals-card li.done b, #goals-card li.skip b { color: #a99670; font-weight: 500; }
#goals-card li.cur { background: rgba(212, 169, 78, 0.24); }
#goals-card li.cur b { color: #fff; }
#goals-card li.cur small { opacity: 1; color: #ffd77a; }
#goals-card li.secret i { color: #e9a8c4; }
#goals-card .secrets { margin: 6px 0 0; font-size: 12px; opacity: 0.7; }
#goals-card li q { font-size: 12.5px; font-style: italic; opacity: 0.85; quotes: none; margin: 2px 0; }
#goals-card li .bar { display: block; height: 6px; border-radius: 3px; background: rgba(255, 255, 255, 0.14); margin: 4px 0 2px; overflow: hidden; }
#goals-card li .bar span { display: block; height: 100%; background: #d4a94e; }
#goals-card li small.goal { color: #fff; opacity: 0.9; }
#goals-card li button { justify-self: start; margin-top: 4px; font: inherit; font-size: 11.5px; padding: 2px 10px; border-radius: 999px; border: 1px solid #d4a94e; background: transparent; color: #f3e6c4; cursor: pointer; }
#goals-card .foot { margin: 8px 0 0; font-size: 11px; opacity: 0.55; text-align: right; }
#objective { pointer-events: auto !important; cursor: pointer; }
#objective::after { content: 'N ▸'; flex: none; white-space: nowrap; font-size: 10px; color: #d4a94e; opacity: 0.8; margin-left: 4px; }
#objective.nudge { animation: goals-nudge 1.2s ease-in-out 3; }
@keyframes goals-nudge { 0%, 100% { box-shadow: 0 0 0 0 rgba(255, 215, 122, 0); } 50% { box-shadow: 0 0 0 6px rgba(255, 215, 122, 0.55); border-color: #ffd77a; } }
@media (max-width: 640px) { #goals-card { top: 130px; font-size: 13px; } }
`;
  document.head.appendChild(st);
}
