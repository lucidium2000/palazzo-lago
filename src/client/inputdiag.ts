/**
 * The controls test's bookkeeping (pure: controlstest.ts feeds it and draws
 * it). What the browser hands us in VR: every XR input source (its target-ray
 * mode, handedness, profiles, hand, gamepad mapping, live axes and buttons,
 * and which axes / buttons have ever moved, been touched or pressed), the XR
 * select / squeeze events, how far a pointer's ray moved during a select, and
 * the DOM pointer / mouse / wheel / touch / key events that arrive while in VR.
 *
 * `summary()` is a short code to read out or screenshot, one line per source:
 *   src0 tracked-pointer none [generic-trigger-touchpad] axes4 btn3 mv01 t2 p0
 * (mvNN: axes that have moved, tN / pN: buttons ever touched / pressed; "hand"
 * when it's a tracked hand, "nogp" when it has no gamepad), then one line of
 * event counts:
 *   sel3 sq0 drag12d4cm ptr0 mm0 wh5 tch0 key0 vr
 */

export interface DiagButton {
  pressed: boolean;
  touched?: boolean;
  value?: number;
}

export interface DiagSource {
  targetRayMode: string;
  handedness: string;
  profiles: readonly string[];
  hand: boolean;
  gamepad: { mapping: string; axes: readonly number[]; buttons: readonly (DiagButton | null | undefined)[] } | null;
}

interface Seen {
  moved: Set<number>;
  touched: Set<number>;
  pressed: Set<number>;
}

export type DomKind = 'ptr' | 'mouse' | 'wheel' | 'touch' | 'key';
const DOM_KINDS: DomKind[] = ['ptr', 'mouse', 'wheel', 'touch', 'key'];
const SHORT: Record<DomKind, string> = { ptr: 'ptr', mouse: 'mm', wheel: 'wh', touch: 'tch', key: 'key' };

const MODE_SHORT: Record<string, string> = { 'immersive-vr': 'vr', 'immersive-ar': 'ar', inline: 'inline' };

const f2 = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);

export class InputDiag {
  private seen = new WeakMap<object, Seen>();
  private list: DiagSource[] = [];
  readonly xr = { select: 0, selectstart: 0, selectend: 0, squeeze: 0, squeezestart: 0, squeezeend: 0 };
  /** Largest ray movement during a select (degrees, cm), and the current select's. */
  drag = { deg: 0, cm: 0, nowDeg: 0, nowCm: 0 };
  readonly dom: Record<DomKind, { n: number; last: string; where: Set<string> }> = {
    ptr: { n: 0, last: '', where: new Set() },
    mouse: { n: 0, last: '', where: new Set() },
    wheel: { n: 0, last: '', where: new Set() },
    touch: { n: 0, last: '', where: new Set() },
    key: { n: 0, last: '', where: new Set() },
  };
  session = { mode: '', features: '', blend: '' };
  /** What's moving you right now (xrlocoinput.ts's status line). */
  loco = '';

  /** This frame's input sources. */
  sources(list: readonly DiagSource[]) {
    this.list = [...list];
    for (const s of list) {
      let z = this.seen.get(s);
      if (!z) this.seen.set(s, (z = { moved: new Set(), touched: new Set(), pressed: new Set() }));
      const gp = s.gamepad;
      if (!gp) continue;
      gp.axes.forEach((v, i) => Math.abs(v) > 0.05 && z!.moved.add(i));
      gp.buttons.forEach((b, i) => {
        if (b?.touched) z!.touched.add(i);
        if (b?.pressed) z!.pressed.add(i);
      });
    }
  }

  xrEvent(type: keyof InputDiag['xr']) {
    this.xr[type]++;
    if (type === 'selectstart') this.drag.nowDeg = this.drag.nowCm = 0;
  }

  /** The ray's movement since the select started (degrees, cm). */
  selectMove(deg: number, cm: number) {
    this.drag.nowDeg = deg;
    this.drag.nowCm = cm;
    this.drag.deg = Math.max(this.drag.deg, deg);
    this.drag.cm = Math.max(this.drag.cm, cm);
  }

  domEvent(kind: DomKind, last: string, where: string) {
    const d = this.dom[kind];
    d.n++;
    d.last = last;
    d.where.add(where);
  }

  private code(s: DiagSource, i: number): string {
    const z = this.seen.get(s);
    const gp = s.gamepad;
    const bits = [`src${i}`, s.targetRayMode, s.handedness, `[${s.profiles.join(',')}]`];
    if (gp) bits.push(`axes${gp.axes.length}`, `btn${gp.buttons.length}`);
    else bits.push('nogp');
    if (s.hand) bits.push('hand');
    if (z?.moved.size) bits.push('mv' + [...z.moved].sort().join(''));
    if (z?.touched.size) bits.push('t' + [...z.touched].sort().join(''));
    if (z?.pressed.size) bits.push('p' + [...z.pressed].sort().join(''));
    return bits.join(' ');
  }

  /** The short code: a line per source, then the event counts. */
  summary(): string[] {
    const out = this.list.length ? this.list.map((s, i) => this.code(s, i)) : ['no input sources'];
    const sel = this.xr.select || this.xr.selectstart;
    const sq = this.xr.squeeze || this.xr.squeezestart;
    const drag = this.drag.deg || this.drag.cm ? ` drag${Math.round(this.drag.deg)}d${Math.round(this.drag.cm)}cm` : '';
    const dom = DOM_KINDS.map((k) => `${SHORT[k]}${this.dom[k].n}`).join(' ');
    out.push(`sel${sel} sq${sq}${drag} ${dom} ${MODE_SHORT[this.session.mode] ?? (this.session.mode || '?')}`);
    return out;
  }

  /** Everything, live, for the panel. */
  lines(): string[] {
    const out: string[] = [];
    this.list.forEach((s, i) => {
      out.push(`src${i} ${s.targetRayMode} · ${s.handedness} · ${s.hand ? 'hand' : 'no hand'} · ${s.gamepad ? `gamepad ${s.gamepad.mapping || '(no mapping)'}` : 'no gamepad'}`);
      out.push(`  profiles: ${s.profiles.join(', ') || '(none)'}`);
      if (s.gamepad) {
        out.push(`  axes: ${s.gamepad.axes.map(f2).join(' ') || '(none)'}`);
        const b = s.gamepad.buttons.map((x, j) => `${j}[${x?.pressed ? 'P' : '·'}${x?.touched ? 'T' : '·'}${(x?.value ?? 0).toFixed(1)}]`);
        for (let k = 0; k < b.length; k += 5) out.push(`  ${k ? '     ' : 'btn: '}${b.slice(k, k + 5).join(' ')}`);
      }
    });
    if (!this.list.length) out.push('No XR input sources at all');
    const x = this.xr;
    out.push(`select ${x.select} (start ${x.selectstart}, end ${x.selectend}) · squeeze ${x.squeeze} (start ${x.squeezestart})`);
    out.push(`ray moved in select: now ${Math.round(this.drag.nowDeg)}° ${Math.round(this.drag.nowCm)} cm · max ${Math.round(this.drag.deg)}° ${Math.round(this.drag.cm)} cm`);
    out.push(`DOM in VR: ${DOM_KINDS.map((k) => `${k} ${this.dom[k].n}`).join(' · ')}`);
    for (const k of DOM_KINDS) if (this.dom[k].n) out.push(`  ${k}: ${this.dom[k].last} (on ${[...this.dom[k].where].join('/')})`);
    out.push(`session: ${this.session.mode || '?'} · ${this.session.features || 'no features listed'} · blend ${this.session.blend || '?'}`);
    if (this.loco) out.push(`walking: ${this.loco}`);
    return out;
  }

  /** The copyable report: the code, then everything. */
  report(): string {
    return ['Palazzo Lago controls test', `code: ${this.summary().join(' | ')}`, ...this.lines()].join('\n');
  }

  /** Changes when something worth logging changes (not every axis wiggle: sources, what's been seen, event counts). */
  signature(): string {
    return this.summary().join('|');
  }
}
