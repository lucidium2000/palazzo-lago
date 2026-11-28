import { describe, expect, it } from 'vitest';
import { pickTier, xrScaleFor, STANDALONE_XR_PIXELS, type DeviceSignals } from '../src/client/quality';
import { FrameGovernor, GOV_STEPS } from '../src/client/governor';
import { PadLocomotion, type PadSource } from '../src/client/padmove';

// --- Quality tier ------------------------------------------------------------

const UA = {
  quest3: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/37.0.0.4.71 SamsungBrowser/4.0 Chrome/132.0.6834.163 VR Safari/537.36',
  quest2: 'Mozilla/5.0 (X11; Linux x86_64; Quest 2) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/37.0.0.4.71 SamsungBrowser/4.0 Chrome/132.0.6834.163 VR Safari/537.36',
  // Chrome on Android XR, mobile-site UA (no "Mobile") and desktop-site UA (reads as Linux).
  androidXR: 'Mozilla/5.0 (Linux; Android 14; XREAL Aura) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  androidXRDesktop: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  phone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
};

const pick = (s: Partial<DeviceSignals> & { ua: string }) => pickTier(s);

describe('quality tier', () => {
  it('Quest 3 and Quest 2 by their browser, unchanged', () => {
    const q3 = pick({ ua: UA.quest3, xrVR: true, gpu: 'Adreno (TM) 740' });
    expect(q3.quality.name).toBe('quest3');
    expect(q3.quality.xrFramebufferScale).toBe(1.2);
    expect(q3.quality.xrPixelBudget).toBeUndefined();
    expect(q3.standalone).toBe(false);
    expect(pick({ ua: UA.quest2, xrVR: true }).quality.name).toBe('quest2');
  });

  it('Android XR glasses (XREAL Aura) get the Quest 3 preset with a held framebuffer, not desktop', () => {
    for (const s of [
      { ua: UA.androidXR, xrVR: true },
      { ua: UA.androidXR, xrAR: true },
      { ua: UA.androidXR }, // named as a headset even before WebXR answers
      { ua: UA.androidXRDesktop, xrVR: true, gpu: 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)' },
      { ua: UA.androidXRDesktop, xrAR: true, uaPlatform: 'Android' },
      { ua: UA.androidXRDesktop, xrVR: true, maxTouchPoints: 5 },
    ]) {
      const c = pick(s);
      expect(c.quality.name, JSON.stringify(s)).toBe('quest3');
      expect(c.standalone).toBe(true);
      expect(c.quality.label).toBe('Standalone XR');
      expect(c.quality.xrFramebufferScale).toBeLessThanOrEqual(1);
      expect(c.quality.xrPixelBudget).toBe(STANDALONE_XR_PIXELS);
      expect(c.quality.xrFoveation).toBe(1);
      expect(c.quality.shadows).toBe(false);
    }
  });

  it('never desktop on Android', () => {
    expect(pick({ ua: UA.phone }).quality.name).toBe('mobile');
    expect(pick({ ua: UA.phone, xrAR: true }).quality.name).toBe('mobile'); // handheld AR (ARCore) doesn't make a phone a headset
    expect(pick({ ua: UA.phone, xrVR: true }).quality.name).toBe('quest3'); // a phone that runs immersive VR is worn
    expect(pick({ ua: UA.androidXRDesktop, gpu: 'Mali-G715' }).quality.name).toBe('mobile');
  });

  it('desktop browsers and phones', () => {
    expect(pick({ ua: UA.chrome }).quality.name).toBe('desktop');
    // PC VR on Windows stays desktop.
    expect(pick({ ua: UA.chrome, xrVR: true, gpu: 'ANGLE (NVIDIA GeForce RTX 4070)' }).quality.name).toBe('desktop');
    expect(pick({ ua: UA.mac, gpu: 'Apple M2' }).quality.name).toBe('desktop');
    expect(pick({ ua: UA.mac, maxTouchPoints: 5 }).quality.name).toBe('mobile'); // iPad asking for the desktop site
    expect(pick({ ua: UA.iphone }).quality.name).toBe('mobile');
    expect(pick({ ua: UA.androidXRDesktop }).quality.name).toBe('desktop'); // a Linux PC
  });

  it('the address beats the picker, the picker beats detection', () => {
    expect(pick({ ua: UA.chrome, urlOverride: 'quest2', saved: 'mobile' })).toMatchObject({ source: 'url', quality: { name: 'quest2' } });
    expect(pick({ ua: UA.chrome, saved: 'mobile' })).toMatchObject({ source: 'saved', quality: { name: 'mobile' } });
    expect(pick({ ua: UA.chrome, urlOverride: 'bogus', saved: 'nope' })).toMatchObject({ source: 'auto', quality: { name: 'desktop' } });
    // Picking desktop on the glasses still holds the VR framebuffer to the budget.
    const d = pick({ ua: UA.androidXR, xrVR: true, saved: 'desktop' });
    expect(d.quality.name).toBe('desktop');
    expect(d.quality.xrPixelBudget).toBe(STANDALONE_XR_PIXELS);
  });

  it('framebuffer scale fits the pixel budget', () => {
    const q = { xrFramebufferScale: 1, xrPixelBudget: 4.8e6 };
    // A runtime recommending 2× 2400×2400 (11.5 MP) gets scaled down to fit.
    const s = xrScaleFor(q, 4800, 2400);
    expect(s).toBeLessThan(1);
    expect(4800 * 2400 * s * s).toBeLessThanOrEqual(4.8e6 * 1.02);
    // Already small: the tier's scale, never above it.
    expect(xrScaleFor(q, 2000, 1000)).toBe(1);
    // Never below half.
    expect(xrScaleFor(q, 20000, 10000)).toBe(0.5);
    // No budget or no measurement: the tier's scale.
    expect(xrScaleFor({ xrFramebufferScale: 1.2 }, 4800, 2400)).toBe(1.2);
    expect(xrScaleFor(q)).toBe(1);
  });
});

// --- Frame-time governor -----------------------------------------------------

/** Feeds `secs` of frames at `ms` each; returns the levels it changed to. */
function feed(g: FrameGovernor, ms: number, secs: number) {
  const out: number[] = [];
  for (let t = 0; t < secs * 1000; t += ms) {
    const lv = g.sample(ms);
    if (lv !== null) out.push(lv);
  }
  return out;
}

describe('frame-time governor', () => {
  const HZ90 = 1000 / 90;

  it('every step costs no more than the one before', () => {
    for (let i = 1; i < GOV_STEPS.length; i++) {
      expect(GOV_STEPS[i].viewport).toBeLessThanOrEqual(GOV_STEPS[i - 1].viewport);
      expect(GOV_STEPS[i].detail).toBeGreaterThanOrEqual(GOV_STEPS[i - 1].detail);
      expect(GOV_STEPS[i].shadows && !GOV_STEPS[i - 1].shadows).toBe(false);
    }
    expect(GOV_STEPS[0]).toEqual({ viewport: 1, shadows: true, detail: 1 });
  });

  it('stays put while frames are on time', () => {
    const g = new FrameGovernor({ periodMs: HZ90 });
    expect(feed(g, HZ90, 60)).toEqual([]);
    expect(g.level).toBe(0);
  });

  it('steps down one notch at a time under sustained misses, not on a hitch', () => {
    const g = new FrameGovernor({ periodMs: HZ90 });
    // A single bad half-second (a hitch) changes nothing.
    feed(g, HZ90 * 2, 0.5);
    feed(g, HZ90, 2);
    expect(g.level).toBe(0);
    // Sustained 45 fps on a 90 Hz display: down, with a settle between steps.
    const lv = feed(g, HZ90 * 2, 3);
    expect(lv[0]).toBe(1);
    expect(lv.every((v, i) => i === 0 || v === lv[i - 1] + 1)).toBe(true);
    expect(lv.length).toBeLessThanOrEqual(2);
    // Frames over a quarter second (loading) are ignored.
    const before = g.level;
    feed(g, 400, 5);
    expect(g.level).toBe(before);
  });

  it('bottoms out at the last step', () => {
    const g = new FrameGovernor({ periodMs: HZ90 });
    feed(g, 40, 120);
    expect(g.level).toBe(GOV_STEPS.length - 1);
  });

  it('comes back up slowly, and backs off when a step up fails', () => {
    const g = new FrameGovernor({ periodMs: HZ90, upAfter: 15 });
    feed(g, HZ90 * 2, 2.5);
    expect(g.level).toBe(1);
    // 10 s smooth: not yet.
    expect(feed(g, HZ90, 10)).toEqual([]);
    // By 20 s: back to full.
    expect(feed(g, HZ90, 10)).toEqual([0]);
    // That step up brought the misses straight back: down again, and the next try waits twice as long.
    feed(g, HZ90 * 2, 2.5);
    expect(g.level).toBe(1);
    expect(g.upWaitS).toBe(30);
    expect(feed(g, HZ90, 25)).toEqual([]);
    expect(feed(g, HZ90, 10)).toEqual([0]);
  });

  it('without a known frame rate: judges against 60 Hz, then the fastest the display has shown', () => {
    // A 60 Hz display running smoothly is fine.
    const g60 = new FrameGovernor();
    expect(feed(g60, 1000 / 60, 30)).toEqual([]);
    // A 90 Hz display: learns the period, then catches a drop to 60.
    const g = new FrameGovernor();
    feed(g, HZ90, 2);
    expect(g.periodMs).toBeCloseTo(HZ90, 1);
    expect(feed(g, 1000 / 60, 2.5)[0]).toBe(1);
    // Struggling from the start at 30 fps is caught too.
    const g30 = new FrameGovernor();
    expect(feed(g30, 1000 / 30, 2)[0]).toBe(1);
  });

  it('reset starts a new session at full quality', () => {
    const g = new FrameGovernor({ periodMs: HZ90 });
    feed(g, 40, 10);
    g.reset();
    expect(g.level).toBe(0);
    expect(g.step.viewport).toBe(1);
  });
});

// --- Touchpad locomotion -----------------------------------------------------

interface FakePad {
  axes: number[];
  buttons: { pressed: boolean; touched: boolean; value: number }[];
}

const btn = (touched = false, pressed = false) => ({ pressed, touched, value: pressed ? 1 : 0 });

/** An XREAL-like touchpad: xr-standard, touchpad on axes 0/1 (button 2), no thumbstick. */
function touchpad(): FakePad {
  return { axes: [0, 0, 0, 0], buttons: [btn(), btn(), btn(), btn()] };
}
function touch(p: FakePad, x: number, y: number, on = true) {
  p.axes[0] = x;
  p.axes[1] = y;
  p.buttons[2] = btn(on);
}
/** A Quest Touch controller: thumbstick on axes 2/3, nothing on 0/1. */
function quest(): FakePad {
  return { axes: [0, 0, 0, 0], buttons: [btn(), btn(), btn(), btn(), btn(), btn(), btn()] };
}
const src = (gamepad: FakePad, handedness = 'none', extra: Partial<PadSource> = {}): PadSource => ({ handedness, gamepad, ...extra });

describe('touchpad as a left stick', () => {
  it('single pad: up walks, the edge runs, down walks back, lifting stops', () => {
    const loco = new PadLocomotion();
    const p = touchpad();
    const s = [src(p)];
    touch(p, 0, -0.5);
    let r = loco.read(s);
    expect(r).toMatchObject({ moveX: 0, moveY: -1, turnX: 0, gait: 'walk', padOnly: true });
    expect(r.walkK).toBeGreaterThan(0.3);
    touch(p, 0.05, -0.95);
    r = loco.read(s);
    expect(r.gait).toBe('run');
    expect(r.turnX).toBe(0); // straight up, a little off centre: no drift-turn
    // Hysteresis: easing back to 0.8 keeps running; 0.7 walks.
    touch(p, 0, -0.8);
    expect(loco.read(s).gait).toBe('run');
    touch(p, 0, -0.7);
    expect(loco.read(s).gait).toBe('walk');
    touch(p, 0, 0.9);
    r = loco.read(s);
    expect(r.moveY).toBe(1);
    expect(r.gait).toBe('walk'); // no running backwards
    // Lifted: the pad still reports the last position, but not touched.
    touch(p, 0, -0.9, false);
    expect(loco.read(s)).toMatchObject({ moveY: 0, turnX: 0, gait: null });
  });

  it('dead zone at the centre', () => {
    const loco = new PadLocomotion();
    const p = touchpad();
    touch(p, 0.08, -0.1);
    expect(loco.read([src(p)])).toMatchObject({ moveX: 0, moveY: 0, turnX: 0, gait: null });
  });

  it('single pad: sideways turns (snap-sized at the edge), diagonals walk and turn', () => {
    const loco = new PadLocomotion();
    const p = touchpad();
    touch(p, 0.9, 0.05);
    let r = loco.read([src(p)]);
    expect(r.gait).toBeNull();
    expect(r.moveY).toBe(0);
    expect(r.turnX).toBeGreaterThan(0.7); // past the snap threshold
    touch(p, -0.5, 0);
    r = loco.read([src(p)]);
    expect(r.turnX).toBeLessThan(-0.15); // past the smooth-turn dead zone
    expect(r.turnX).toBeGreaterThan(-0.7);
    touch(p, 0.6, -0.6);
    r = loco.read([src(p)]);
    expect(r.gait).toBe('walk');
    expect(r.moveY).toBe(-1);
    expect(r.turnX).toBeGreaterThan(0.15);
  });

  it('gates on touched only once the pad has reported it; otherwise any off-centre value counts', () => {
    const loco = new PadLocomotion();
    const p: FakePad = { axes: [0, -0.6], buttons: [btn()] }; // two axes, no touchpad button
    expect(loco.read([src(p, 'right')]).gait).toBe('walk');
    p.axes[1] = 0;
    expect(loco.read([src(p, 'right')]).gait).toBeNull();
  });

  it('two pads: the left walks (and strafes), the right turns', () => {
    const loco = new PadLocomotion();
    const l = touchpad(),
      r = touchpad();
    touch(l, 0.5, -0.5);
    touch(r, -0.9, 0);
    const out = loco.read([src(l, 'left'), src(r, 'right')]);
    expect(out.moveX).toBe(0.5);
    expect(out.moveY).toBe(-0.5);
    expect(out.gait).toBe('walk');
    expect(out.turnX).toBeLessThan(-0.7);
    expect(out.padOnly).toBe(true);
  });

  it('known from its input profile before it is touched (for the hint)', () => {
    const loco = new PadLocomotion();
    expect(loco.read([src(touchpad(), 'none', { profiles: ['xreal-aura', 'generic-trigger-touchpad'] })]).padOnly).toBe(true);
    expect(loco.read([src(quest(), 'left', { profiles: ['meta-quest-touch-plus', 'generic-trigger-squeeze-thumbstick'] })]).padOnly).toBe(false);
  });

  it('Quest thumbsticks read exactly as before', () => {
    const loco = new PadLocomotion();
    const l = quest(),
      r = quest();
    l.axes[2] = 0.3;
    l.axes[3] = -0.7;
    r.axes[2] = 0.8;
    const out = loco.read([src(l, 'left'), src(r, 'right')]);
    expect(out).toEqual({ moveX: 0.3, moveY: -0.7, turnX: 0.8, gait: null, walkK: 0, padOnly: false });
    // A thumb resting on the stick (touched) with the stick centred: nothing, and still a stick controller.
    l.axes[2] = l.axes[3] = 0;
    r.axes[2] = 0;
    l.buttons[3] = btn(true);
    expect(loco.read([src(l, 'left'), src(r, 'right')])).toEqual({ moveX: 0, moveY: 0, turnX: 0, gait: null, walkK: 0, padOnly: false });
    // Only the right controller: it turns, it never walks.
    r.axes[2] = 0;
    r.axes[3] = -1;
    expect(loco.read([src(r, 'right')])).toMatchObject({ moveY: 0, gait: null });
  });

  it('hands are never read as pads', () => {
    const loco = new PadLocomotion();
    const h: FakePad = { axes: [0.2, -0.9], buttons: [btn(true, true)] };
    expect(loco.read([src(h, 'left', { isHand: true })])).toMatchObject({ gait: null, padOnly: false });
  });
});
