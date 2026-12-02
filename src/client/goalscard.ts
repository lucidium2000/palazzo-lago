import { goalsView, newlyChecked, Nudger, type GoalItem, type GoalsInput, type GoalsView } from './goals';

/**
 * Your goals checklist (goals.ts) on show, and what pushes you along it:
 *
 *  - VR: a card beside your watch while you look at it (watch.ts draws it with
 *    drawGoalsCard), on your body, never in your view.
 *  - A screen: the Goals panel, opened with N or by clicking the objective line
 *    (top left); the objective line itself follows the list's current item.
 *  - Ticking one off: a check sound (the arrival ones; a keepsake has its own
 *    fanfare and toast, lastnight/index.ts).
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
}

export class GoalsBoard {
  private view: GoalsView | null = null;
  private nudger = new Nudger();
  private objSig = '';
  private panel: GoalsPanel | null = typeof document !== 'undefined' && typeof document.createElement === 'function' && !!document.body?.appendChild ? new GoalsPanel() : null;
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
    if (this.d.started() && fresh.some((x) => x.id.startsWith('a-'))) this.d.checkSound();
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

  update(dt: number) {
    this.refresh();
    if (!this.d.started() || !this.view) return;
    const n = this.nudger.update(dt, this.view, this.d.quiet());
    if (n) this.nudge(n);
  }

  private nudge(g: GoalItem) {
    this.lastNudge = g.id;
    this.d.pulseWatch();
    if (this.d.presenting()) this.d.vrInfo(`Next: ${g.label} · ${g.where}`);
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
export function drawGoalsCard(g: CanvasRenderingContext2D, v: GoalsView, W: number, H: number, glow = 0) {
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(10, 8, 14, 0.94)';
  g.beginPath();
  g.roundRect(3, 3, W - 6, H - 6, 22);
  g.fill();
  g.lineWidth = 3 + glow * 4;
  g.strokeStyle = glow > 0 ? `rgba(255, 215, 122, ${0.6 + 0.4 * glow})` : 'rgba(212, 169, 78, 0.85)';
  g.stroke();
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
  // Where the current one is.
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
    g.fillText(fit(g, v.current.where, W - pad * 2 - lw), pad + lw, fy);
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

  constructor() {
    injectStyle();
    this.el = document.createElement('div');
    this.el.id = 'goals-card';
    this.el.setAttribute('aria-live', 'polite');
    (document.getElementById('hud') ?? document.body).appendChild(this.el);
    this.el.addEventListener?.('click', () => this.toggle(false));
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
    const li = (it: GoalItem) =>
      `<li class="${it.done ? 'done' : ''}${it.current ? ' cur' : ''}${it.skipped ? ' skip' : ''}${it.secret ? ' secret' : ''}"><i>${it.done ? '☑' : it.skipped ? '–' : '☐'}</i><span><b>${esc(it.label)}</b>${it.current || (!it.done && v.kind === 'arrival') ? `<small>${esc(it.where)}</small>` : ''}</span></li>`;
    const hidden = v.hiddenSecrets ? `<p class="secrets">??? ${v.hiddenSecrets} secret${v.hiddenSecrets > 1 ? 's' : ''} hidden</p>` : '';
    this.el.innerHTML =
      `<div class="head"><b>${esc(v.title)}</b><em>${v.done}/${v.total}</em></div>` +
      (v.sub ? `<p class="sub">${esc(v.sub)}</p>` : '') +
      `<ul class="${v.items.length > 6 ? 'two' : ''}">${v.items.map(li).join('')}</ul>` +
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
#goals-card .foot { margin: 8px 0 0; font-size: 11px; opacity: 0.55; text-align: right; }
#objective { pointer-events: auto !important; cursor: pointer; }
#objective::after { content: 'N ▸'; flex: none; white-space: nowrap; font-size: 10px; color: #d4a94e; opacity: 0.8; margin-left: 4px; }
#objective.nudge { animation: goals-nudge 1.2s ease-in-out 3; }
@keyframes goals-nudge { 0%, 100% { box-shadow: 0 0 0 0 rgba(255, 215, 122, 0); } 50% { box-shadow: 0 0 0 6px rgba(255, 215, 122, 0.55); border-color: #ffd77a; } }
@media (max-width: 640px) { #goals-card { top: 130px; font-size: 13px; } }
`;
  document.head.appendChild(st);
}
