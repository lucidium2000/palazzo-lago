/**
 * How drunk you are: a BAC-like level in standard drinks that rises with what
 * you drink and wears off slowly (about one drink every nine minutes of play),
 * the stages it brings, and what drink does to your luck, your legs, your fists
 * and your view. Pure: no scene, no DOM (drunk.ts puts it on screen).
 *
 * The trade: every drink in you is +10% luck at every game (rules/luck.ts, up
 * to +50% at five), but slower legs and weaker punches. Sober you walk and run
 * just as ever, with no limit on running.
 *
 * The level counts what's soaked in less what's worn off, so the stages sit a
 * little under the round numbers: drinks had at a party pace land in them.
 *
 *   level   stage            luck    legs (walk / run, sober = 1.45 / 3.0 m/s)     fists (damage)   what you notice                       (drinks, party pace)
 *   < 0.4   0  sober         +0-4%   as ever                                        as ever          nothing
 *   0.4     1  a slight haze +4%     about the same                                 ~0.96            soft glow on the lights, soft edges     1
 *   1.4     2  a good buzz   +14%    a little slower (run ~2.7)                     ~0.85            more haze                               2-3
 *   3.2     3  drunk         +32%    noticeably slower (walk ~1.1, run ~1.9)        ~0.65, fewer     really hazy (screens: blur, double     4-5
 *                                                                                   crits/uppercuts  vision, smeared colour, lazy turning),
 *                                                                                                    held things wobble
 *   4.5+       fully drunk   +45%    run 0.85 × a sober walk (~1.23), walk 0.6 ×    0.5, and you
 *                                    (~0.87): even running is slower than walking   take 15% more
 *   > 4.9   sick             (+36%)  you hunch over and are sick (a tasteful           6th
 *                                    moment), then a breather: ~40 s at the fully
 *                                    drunk pace, the view clearing; the level drops to ~3.6
 *
 * Drinks go to your stomach first and soak in over a minute or two (half of it
 * in ~45 s), so a drink is felt a little after it's down. Water clears it a bit
 * faster (and shortens a breather), and so does food.
 */

/** Level (standard drinks in you) where each stage starts. */
export const STAGE_AT = { haze: 0.4, buzz: 1.4, drunk: 3.2, sick: 4.9 } as const;
/** 0 sober, 1 a slight haze, 2 a good buzz, 3 drunk. */
export type BuzzStage = 0 | 1 | 2 | 3;
/** `ok`: normal; `sick`: being sick right now; `breather`: taking a breather after. */
export type BuzzPhase = 'ok' | 'sick' | 'breather';

/** Drinks worn off per second: one every nine minutes. */
export const ELIMINATE_PER_S = 1 / 540;
/** Half of what's in your stomach is in your blood after this long (s). */
export const ABSORB_HALF_S = 45;
/** Being sick takes this long (s), then the breather. */
export const SICK_S = 6.5;
export const BREATHER_S = 40;
/** Where the level is after being sick. */
export const AFTER_SICK = 3.6;
/** Not sick again this soon after (s). */
const SICK_COOLDOWN_S = 75;
/** A glass of water: this long (s) of sobering up faster, and this much off a breather. */
const WATER_BOOST_S = 150;
const WATER_BREATHER_S = 12;
/** A bite of food: this long (s) of sobering up a little faster. */
const FOOD_BOOST_S = 45;
/** After this long away (real time), a saved buzz is a new night: forgotten. */
export const STALE_MS = 3 * 3600_000;

/** A sip or a swallow's alcohol: standard drinks per glass-full of a drink (its kind's `alcohol`), or a bottle's. */
export const BOTTLE_STRENGTH = 1.25;

export type BuzzEvent =
  | { k: 'stage'; stage: BuzzStage; was: BuzzStage }
  | { k: 'sick' }
  | { k: 'breather' }
  | { k: 'recovered' };

export interface BuzzSave {
  /** Level and stomach (standard drinks), the phase and its time left, when saved (ms since 1970). */
  l: number;
  s: number;
  p: BuzzPhase;
  t: number;
  at: number;
  /** Drinks tonight (standard drinks, all told). */
  n?: number;
}

export class Buzz {
  /** In your blood (standard drinks): what you feel. */
  level = 0;
  /** Drunk but not soaked in yet. */
  stomach = 0;
  /** Standard drinks drunk tonight, all told. */
  tonight = 0;
  phase: BuzzPhase = 'ok';
  /** Seconds left in the current phase (sick, breather). */
  phaseLeft = 0;
  /** How long the breather was when it started (for the clearing view). */
  breatherLen = BREATHER_S;
  private water = 0;
  private food = 0;
  private sickCool = 0;
  private stageNow: BuzzStage = 0;

  /** The stage you're at (by your level). */
  get stage(): BuzzStage {
    return this.stageNow;
  }

  /** Alcohol in (standard drinks) and anything non-alcoholic with it (glass-fulls: water hydrates, a soda half as well). */
  drink(units: number, water = 0) {
    if (units > 0) {
      this.stomach += units;
      this.tonight += units;
    }
    if (water > 0) {
      this.water = Math.min(WATER_BOOST_S * 3, this.water + WATER_BOOST_S * water);
      if (this.phase === 'breather') this.phaseLeft = Math.max(0, this.phaseLeft - WATER_BREATHER_S * water);
    }
  }

  /** A bite of food: it soaks a little up. */
  ate() {
    this.food = Math.min(FOOD_BOOST_S * 4, this.food + FOOD_BOOST_S);
  }

  /** How fast it wears off right now (1: normal; water and food help a little). */
  get clearRate(): number {
    return 1 + (this.water > 0 ? 0.5 : 0) + (this.food > 0 ? 0.25 : 0);
  }

  /** A clock tick: soak in, wear off, stages, being sick. `sitting` shortens a breather. */
  update(dt: number, o: { sitting?: boolean } = {}): BuzzEvent[] {
    const out: BuzzEvent[] = [];
    if (dt <= 0) return out;
    // Soak in (slower on a full stomach).
    const half = ABSORB_HALF_S * (this.food > 0 ? 1.5 : 1);
    const soak = this.stomach * (1 - Math.pow(0.5, dt / half));
    this.stomach -= soak;
    if (this.stomach < 1e-4) this.stomach = 0;
    this.level += soak;
    this.level = Math.max(0, this.level - ELIMINATE_PER_S * this.clearRate * dt);
    this.water = Math.max(0, this.water - dt);
    this.food = Math.max(0, this.food - dt);
    this.sickCool = Math.max(0, this.sickCool - dt);
    if (this.phase === 'sick') {
      this.phaseLeft -= dt;
      if (this.phaseLeft <= 0) {
        this.phase = 'breather';
        this.phaseLeft = this.breatherLen = BREATHER_S;
        out.push({ k: 'breather' });
      }
    } else if (this.phase === 'breather') {
      this.phaseLeft -= dt * (o.sitting ? 2.5 : 1);
      if (this.phaseLeft <= 0) {
        this.phase = 'ok';
        this.phaseLeft = 0;
        this.sickCool = SICK_COOLDOWN_S;
        out.push({ k: 'recovered' });
      }
    } else if (this.level > STAGE_AT.sick && this.sickCool <= 0) {
      // Past five: you're going to be sick. You throw up what hasn't soaked in, and the worst of it.
      this.phase = 'sick';
      this.phaseLeft = SICK_S;
      this.stomach = 0;
      this.level = Math.min(this.level, AFTER_SICK);
      out.push({ k: 'sick' });
    }
    const st = stageOf(this.level);
    if (st !== this.stageNow) {
      out.push({ k: 'stage', stage: st, was: this.stageNow });
      this.stageNow = st;
    }
    return out;
  }

  /** Sobered up for a new night. */
  reset() {
    this.level = this.stomach = this.tonight = this.water = this.food = this.sickCool = this.phaseLeft = 0;
    this.phase = 'ok';
    this.stageNow = 0;
  }

  /** For the save (main.ts keeps it beside the bankroll). */
  save(now = Date.now()): BuzzSave {
    const r = (x: number) => Math.round(x * 1000) / 1000;
    return { l: r(this.level), s: r(this.stomach), p: this.phase, t: r(this.phaseLeft), at: now, n: r(this.tonight) };
  }

  /**
   * Back from a save: what's worn off since by the clock (real time away counts,
   * a reload doesn't sober you up); hours later it's a new night, forgotten.
   */
  restore(s: Partial<BuzzSave> | null | undefined, now = Date.now()) {
    this.reset();
    if (!s || typeof s !== 'object') return;
    const away = (now - (Number(s.at) || 0)) / 1000;
    if (!(away >= 0) || away * 1000 > STALE_MS) return;
    this.level = clampNum(s.l, 0, 12);
    this.stomach = clampNum(s.s, 0, 12);
    this.tonight = clampNum(s.n, 0, 99);
    if ((s.p === 'sick' || s.p === 'breather') && away < BREATHER_S + SICK_S) {
      // Mid-breather: the rest of it (being sick picks up as the breather).
      this.phase = 'breather';
      this.phaseLeft = Math.max(1, clampNum(s.t, 0, BREATHER_S) + (s.p === 'sick' ? BREATHER_S : 0) - away);
      this.breatherLen = BREATHER_S;
    }
    // The time away, in big steps (no sickness while you weren't here: just what soaked in and wore off).
    let left = away;
    while (left > 0) {
      const step = Math.min(30, left);
      left -= step;
      const half = ABSORB_HALF_S;
      const soak = this.stomach * (1 - Math.pow(0.5, step / half));
      this.stomach -= soak;
      this.level = Math.max(0, this.level + soak - ELIMINATE_PER_S * step);
      if (this.phase === 'breather') {
        this.phaseLeft -= step;
        if (this.phaseLeft <= 0) {
          this.phase = 'ok';
          this.phaseLeft = 0;
        }
      }
    }
    if (this.level > STAGE_AT.sick && this.phase === 'ok') {
      // Came back over the edge (it soaked in while away): just under it, not sick on arrival.
      this.level = STAGE_AT.sick - 0.1;
    }
    this.stageNow = stageOf(this.level);
  }
}

function clampNum(v: unknown, lo: number, hi: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

/** The stage for a level. */
export function stageOf(level: number): BuzzStage {
  return level >= STAGE_AT.drunk ? 3 : level >= STAGE_AT.buzz ? 2 : level >= STAGE_AT.haze ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Your legs: slower the drunker you are (never faster; sober is untouched)
// ---------------------------------------------------------------------------

/** A walking pace and a run (m/s): player.ts WALK and RUN. */
export const WALK_SPEED = 1.45;
export const RUN_SPEED = 3.0;
/** Fully drunk at this level (drinks) and over: as slow (and as weak) as it gets. */
export const FULL_DRUNK = 4.5;
/** Fully drunk: your walk and your run, each as a fraction of the sober one (only 10% slower: the drink shows as stumbling instead). */
export const DRUNK_WALK = 0.9;
export const DRUNK_RUN = 0.9;

/** How drunk you are, 0 (sober) .. 1 (fully drunk: FULL_DRUNK drinks and over). */
export function drunkness(level: number): number {
  return Number.isFinite(level) ? Math.min(1, Math.max(0, level / FULL_DRUNK)) : 0;
}

/** How you move: your walk's and your run's speed × (1: sober, as ever). */
export interface Pace {
  walk: number;
  run: number;
  /** How much you stumble as you go, 0 (sober: a straight line) .. 1 (fully drunk). */
  stumble?: number;
}

/**
 * A stumbling step at time `t` (s), for `s` (Pace.stumble): `turn`, radians to
 * veer your step off the way you're going (a slow weave, and a sideways lurch
 * every few seconds), and `surge`, your speed × (lurching ahead, catching
 * yourself: about 1 on average). Sober: { turn: 0, surge: 1 }.
 */
export function stumbleStep(s: number, t: number): { turn: number; surge: number } {
  if (!(s > 0)) return { turn: 0, surge: 1 };
  const weave = 0.17 * Math.sin(t * 1.3) + 0.08 * Math.sin(t * 2.9 + 1.3);
  // A lurch: one in every ~3.4 s, to a side that changes, lasting ~0.45 s.
  const beat = t / 3.4;
  const ph = beat - Math.floor(beat);
  const side = Math.sin(Math.floor(beat) * 12.9898) > 0 ? 1 : -1;
  const lurch = ph < 0.13 ? Math.sin((ph / 0.13) * Math.PI) * 0.38 * side : 0;
  return { turn: s * (weave + lurch), surge: 1 + s * (0.14 * Math.sin(t * 2.3) + Math.abs(lurch) * 0.35) - s * 0.05 };
}

export const SOBER_PACE: Pace = { walk: 1, run: 1 };

/**
 * Your pace for a level and phase. It eases in (a drink or two: barely; drunk:
 * noticeably slower) down to fully drunk, where your run (0.85 of a sober walk)
 * is slower than a sober walk and your walk (0.6) slower still. Being sick and
 * the breather after: the fully drunk pace. Only ever slower: no boost.
 */
export function paceFor(level: number, phase: BuzzPhase = 'ok'): Pace {
  const d = phase === 'ok' ? drunkness(level) : 1;
  if (d <= 0) return SOBER_PACE;
  const e = Math.pow(d, 1.5);
  return { walk: 1 - (1 - DRUNK_WALK) * e, run: 1 - (1 - DRUNK_RUN) * e, stumble: Math.pow(d, 1.2) };
}

/**
 * A sober speed (m/s) at a pace: walking speeds scale by `walk`, and on from a
 * walk to a run (and a sprint past it) by a straight line up to the run's: so a
 * half-pushed stick never outruns a full one. Sober: exactly `speed`.
 */
export function pacedSpeed(speed: number, pace: Pace): number {
  if (pace.walk === 1 && pace.run === 1) return speed;
  if (pace.walk === pace.run) return speed * pace.walk;
  if (speed <= WALK_SPEED) return speed * pace.walk;
  const w = WALK_SPEED * pace.walk,
    r = RUN_SPEED * pace.run;
  return w + ((speed - WALK_SPEED) * (r - w)) / (RUN_SPEED - WALK_SPEED);
}

// ---------------------------------------------------------------------------
// Your fists: weaker and wilder the drunker you are (fight/impact.ts)
// ---------------------------------------------------------------------------

/** What drink does to a punch you throw (and to the ones you take). */
export interface DrunkFists {
  /** Your punches' damage × (1 sober .. 0.5 fully drunk). */
  damage: number;
  /** The fist speed a punch needs to count, to crit, to be an uppercut: × (1 sober .. higher). */
  minSpeed: number;
  critSpeed: number;
  uppercutSpeed: number;
  /** Punches you take: damage × (1 sober .. 1.15 fully drunk). */
  taken: number;
}

export const SOBER_FISTS: DrunkFists = { damage: 1, minSpeed: 1, critSpeed: 1, uppercutSpeed: 1, taken: 1 };

/** Your fists at a level (drinks): sober, no change; fully drunk, half the damage and harder to land a big one. */
export function fistsFor(level: number): DrunkFists {
  const d = drunkness(level);
  if (d <= 0) return SOBER_FISTS;
  return { damage: 1 - 0.5 * d, minSpeed: 1 + 0.25 * d, critSpeed: 1 + 0.3 * d, uppercutSpeed: 1 + 0.5 * d, taken: 1 + 0.15 * d };
}

// ---------------------------------------------------------------------------
// What it does to your view (and your hands)
// ---------------------------------------------------------------------------

/** The comfort setting: drunk visual effects full, mild or off (gameplay effects stay). */
export type DrunkFxMode = 'full' | 'mild' | 'off';
export const DRUNK_FX_MODES: DrunkFxMode[] = ['full', 'mild', 'off'];
/** The next setting round (full → mild → off → full). */
export const nextDrunkFx = (m: DrunkFxMode): DrunkFxMode => DRUNK_FX_MODES[(DRUNK_FX_MODES.indexOf(m) + 1) % DRUNK_FX_MODES.length];

export interface ViewFx {
  /** A warm haze over the view (0..1): the overlay's middle, and a soft glow. */
  haze: number;
  /** Soft darkening and softness at the edges of the view (0..1). */
  edge: number;
  /** Screens only: blur (px at 1080p), double-vision ghost (0..1), colour smear (0..1). */
  blur: number;
  ghost: number;
  smear: number;
  /** Bloom boost on lights (screens; 0..1). */
  glow: number;
  /** Dim the view (0..1): being sick. */
  dim: number;
  /** Screens only: the view sways (radians of roll and pitch) and turning lags (s). Always 0 in VR. */
  swayRoll: number;
  swayPitch: number;
  lookLag: number;
  /** How far held things wobble (m): a gameplay effect, kept with the visuals off. */
  wobble: number;
}

export const NO_FX: ViewFx = { haze: 0, edge: 0, blur: 0, ghost: 0, smear: 0, glow: 0, dim: 0, swayRoll: 0, swayPitch: 0, lookLag: 0, wobble: 0 };

const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));

/**
 * What the view does for a level and phase. `xr`: in a headset nothing ever
 * moves or turns your view and there is no full-screen blur (only a head-locked
 * haze and soft edges); `mode`: the comfort setting; `t`: the clock (sway);
 * `breather`: 1 just after being sick, 0 when the breather's over (the view clears).
 */
export function viewFx(level: number, phase: BuzzPhase, o: { xr: boolean; mode: DrunkFxMode; t: number; breather?: number }): ViewFx {
  // How drunk it looks: a slight haze at one drink, really hazy by four or five.
  const a = ramp(level, 0.25, 1.1) * 0.3 + ramp(level, 1.1, 3.2) * 0.3 + ramp(level, 3.2, 4.8) * 0.4;
  const hard = ramp(level, 3.0, 4.8);
  const sick = phase === 'sick' ? 1 : phase === 'breather' ? Math.max(0, Math.min(1, o.breather ?? 0)) : 0;
  // The wobble in your hands is gameplay: it stays whatever the visuals are set to.
  const wobble = 0.012 * hard + 0.008 * sick;
  if (o.mode === 'off') return { ...NO_FX, wobble };
  const k = o.mode === 'mild' ? 0.45 : 1;
  const fx: ViewFx = {
    haze: (0.2 * a + 0.12 * hard + 0.1 * sick) * k,
    edge: (0.4 * a + 0.3 * hard + 0.3 * sick) * k,
    blur: 0,
    ghost: 0,
    smear: 0,
    glow: a * k,
    dim: 0.45 * sick * k,
    swayRoll: 0,
    swayPitch: 0,
    lookLag: 0,
    wobble,
  };
  if (o.xr) {
    // Comfort: a headset never gets camera motion, lag or a full-screen blur; a gentler haze.
    fx.haze *= 0.8;
    fx.glow = 0;
    return fx;
  }
  fx.blur = (1.4 * a + 2.2 * hard + 1.5 * sick) * k;
  fx.ghost = (0.85 * hard + 0.3 * sick) * (o.mode === 'mild' ? 0.3 : 1);
  fx.smear = (0.8 * hard + 0.3 * sick) * k;
  // The room sways a little a few drinks in, more while you're sick (screens only).
  const sway = (0.25 * ramp(level, 1.8, 3.2) + 0.75 * hard + 1.2 * sick) * k;
  fx.swayRoll = Math.sin(o.t * 0.7) * 0.025 * sway;
  fx.swayPitch = Math.sin(o.t * 0.43 + 1) * 0.012 * sway;
  fx.lookLag = 0.12 * hard * (o.mode === 'mild' ? 0.5 : 1);
  return fx;
}

// ---------------------------------------------------------------------------
// The meter: glasses filling in (the HUD corner on screens, the watch in VR)
// ---------------------------------------------------------------------------

/** Five glasses: how full each is for a level (one drink per glass). */
export function meterGlasses(level: number, n = 5): number[] {
  return Array.from({ length: n }, (_, i) => Math.min(1, Math.max(0, level - i)));
}

/** A word for the stage (the meter's label). */
export function stageLabel(stage: BuzzStage, phase: BuzzPhase): string {
  if (phase === 'sick') return 'Being sick';
  if (phase === 'breather') return 'Taking a breather';
  return ['Sober', 'A little hazy', 'Good buzz', 'Drunk'][stage];
}
