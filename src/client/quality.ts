/**
 * Quality tiers. Quest 3/3S is the reference VR device; Quest 2 runs the same
 * content with smaller textures and fewer lights. Desktop adds shadows and
 * extra lights; phones get the lightest settings.
 */
export type TierName = 'quest3' | 'quest2' | 'desktop' | 'mobile';

export interface Quality {
  name: TierName;
  label: string;
  /** Base size for large procedural textures (floor, carpet, felt). */
  texSize: number;
  pixelRatio: number;
  shadows: boolean;
  /** Extra point lights over the tables (beyond hemisphere + key light). */
  pointLights: number;
  /** Crystals per chandelier. */
  crystals: number;
  /** Glass flowers in the lobby ceiling. */
  flowers: number;
  /** Guests and staff on the floor. */
  people: number;
  /** Extra slot machines in the rows along the east side. */
  rowMachines: number;
  /** Lowest render scale the adaptive resolution may drop to. */
  minPixelRatio: number;
  xrFramebufferScale: number;
  antialias: boolean;
  anisotropy: number;
  /** Flat-screen post-processing: none, bloom only, or AO + bloom. */
  post: 'none' | 'bloom' | 'full';
  /**
   * Fixed foveation in VR (0 none … 1 most). Lowers the resolution at the edges of
   * each lens, where you can't see it; ignored where the runtime doesn't support it.
   */
  xrFoveation: number;
  /**
   * Upper bound on the VR framebuffer (both eyes, in pixels). The framebuffer
   * scale is relative to the headset's own recommended size, which on some
   * glasses (Android XR) is far above the display; with a budget the scale is
   * lowered so the framebuffer never exceeds this. Unset: just the scale.
   */
  xrPixelBudget?: number;
}

const TIERS: Record<TierName, Quality> = {
  quest3: {
    name: 'quest3',
    label: 'Quest 3',
    texSize: 2048,
    pixelRatio: 1,
    shadows: false,
    pointLights: 2,
    crystals: 48,
    flowers: 900,
    people: 58,
    rowMachines: 40,
    minPixelRatio: 1,
    xrFramebufferScale: 1.2,
    antialias: true,
    anisotropy: 4,
    post: 'none',
    xrFoveation: 1,
  },
  quest2: {
    name: 'quest2',
    label: 'Quest 2',
    texSize: 1024,
    pixelRatio: 1,
    shadows: false,
    pointLights: 0,
    crystals: 24,
    flowers: 450,
    people: 46,
    rowMachines: 32,
    minPixelRatio: 1,
    xrFramebufferScale: 1.0,
    antialias: true,
    anisotropy: 2,
    post: 'none',
    xrFoveation: 1,
  },
  desktop: {
    name: 'desktop',
    label: 'Desktop',
    texSize: 2048,
    pixelRatio: Math.min(globalThis.devicePixelRatio ?? 1, 2),
    shadows: true,
    pointLights: 6,
    crystals: 72,
    flowers: 1400,
    people: 66,
    rowMachines: 40,
    minPixelRatio: 0.6,
    xrFramebufferScale: 1.0,
    antialias: true,
    anisotropy: 8,
    post: 'full',
    xrFoveation: 1,
  },
  mobile: {
    name: 'mobile',
    label: 'Mobile',
    texSize: 1024,
    pixelRatio: Math.min(globalThis.devicePixelRatio ?? 1, 1.25),
    shadows: false,
    pointLights: 0,
    crystals: 16,
    flowers: 320,
    people: 34,
    rowMachines: 10,
    minPixelRatio: 0.55,
    xrFramebufferScale: 1.0,
    antialias: false,
    anisotropy: 2,
    post: 'none',
    xrFoveation: 1,
  },
};


export const TIER_NAMES: TierName[] = ['quest3', 'quest2', 'desktop', 'mobile'];
/** Where the quality picker's choice is kept ('auto' or a tier name). */
export const QUALITY_KEY = 'palazzo-lago.quality';
/**
 * Non-Meta standalone headsets and Android XR glasses (XREAL Aura, Galaxy XR…):
 * the VR framebuffer is held to about this many pixels (both eyes): roughly a
 * 1920×1080 panel per eye with a little headroom for the lens warp. Their
 * runtimes can recommend far more than that, and the default scale (1.0) means
 * "whatever the runtime recommends".
 */
export const STANDALONE_XR_PIXELS = 4.8e6;

/** What the tier choice is based on (gathered in the browser by `gatherSignals`). */
export interface DeviceSignals {
  ua: string;
  /** navigator.userAgentData.platform / .mobile, where the browser has them. */
  uaPlatform?: string;
  uaMobile?: boolean;
  maxTouchPoints?: number;
  /** The unmasked WebGL renderer string (e.g. "Adreno (TM) 740"), if readable. */
  gpu?: string;
  /** navigator.xr.isSessionSupported for each mode. */
  xrVR?: boolean;
  xrAR?: boolean;
  /** ?quality= in the address. */
  urlOverride?: string | null;
  /** The quality picker's saved choice. */
  saved?: string | null;
}

export interface TierChoice {
  quality: Quality;
  /** Why this tier, in a few words (logged, and shown in the menus). */
  reason: string;
  /** How it was chosen: the address (?quality=), the picker, or detected. */
  source: 'url' | 'saved' | 'auto';
  /** A non-Meta standalone headset / Android XR glasses (framebuffer budget applies). */
  standalone: boolean;
}

const MOBILE_GPU = /Adreno|Mali|PowerVR|Xclipse|Immortalis|Maleoon|Tegra/i;

const isTier = (v: string | null | undefined): v is TierName => !!v && (TIER_NAMES as string[]).includes(v);

/**
 * Picks the quality tier. In order: ?quality= in the address, the picker's saved
 * choice, then detection:
 *  - Meta Quest by its browser (Quest 2 the lighter tier, Quest 3/3S and newer the higher);
 *  - any other Android device that can run immersive VR, or AR without being a phone (Android XR glasses
 *    such as the XREAL Aura, Galaxy XR, Pico, Vive Focus…) gets the Quest 3 preset
 *    with its VR framebuffer held to a pixel budget;
 *  - other Android devices and phones the mobile tier; never desktop on Android.
 * "Android" is recognised from the user agent, the client hints, or a mobile GPU
 * (Chrome on Android XR asks for desktop sites, so its user agent can read as Linux).
 */
export function pickTier(s: DeviceSignals): TierChoice {
  const ua = s.ua || '';
  const quest = /OculusBrowser|Quest/i.test(ua);
  const gpuMobile = !!s.gpu && MOBILE_GPU.test(s.gpu);
  const linuxTouch = /Linux|X11/i.test(ua) && !/Windows|Mac OS X|CrOS/i.test(ua) && (s.maxTouchPoints ?? 0) > 0;
  const android = /Android/i.test(ua) || /Android/i.test(s.uaPlatform ?? '') || gpuMobile;
  const xrName = /Android XR|XREAL|Nreal|Aura|Pico|VIVE|Focus 3|Galaxy XR|Lynx|Magic Leap|Spatial/i.test(ua);
  const xrCapable = !!(s.xrVR || s.xrAR);
  // Safari on Apple Vision Pro says "Macintosh" (desktop Safari on a Mac has no WebXR).
  const visionOS = /Macintosh/i.test(ua) && !!s.xrVR;
  // A non-Meta standalone: an Android device that can run immersive sessions, or one that says it's a headset.
  // (Phones run handheld AR, so AR alone on a phone, "Mobile" in its user agent, doesn't make it a headset.)
  const phone = /Mobile/i.test(ua) || !!s.uaMobile;
  const xrHeadset = !!s.xrVR || (!!s.xrAR && !phone);
  const standalone = !quest && ((android && (xrHeadset || xrName)) || (linuxTouch && xrHeadset) || (xrName && xrCapable) || visionOS);
  const finish = (name: TierName, reason: string, source: TierChoice['source'], label?: string): TierChoice => {
    const base = TIERS[name];
    const quality: Quality = standalone
      ? { ...base, label: label ?? base.label, xrFramebufferScale: Math.min(base.xrFramebufferScale, 1), xrFoveation: 1, xrPixelBudget: STANDALONE_XR_PIXELS }
      : base;
    return { quality, reason, source, standalone };
  };
  if (isTier(s.urlOverride)) return finish(s.urlOverride, `?quality=${s.urlOverride} in the address`, 'url');
  if (isTier(s.saved)) return finish(s.saved, 'chosen in the quality picker', 'saved');
  if (quest) {
    // Quest 2 reports "Quest 2"; Quest 3/3S and newer get the higher tier.
    return /Quest 2/i.test(ua) ? finish('quest2', 'Meta Quest 2 browser', 'auto') : finish('quest3', 'Meta Quest browser', 'auto');
  }
  if (standalone) {
    const why = visionOS ? ['Apple Vision Pro', 'immersive VR'] : [android ? (/Android/i.test(ua) ? 'Android' : gpuMobile ? `mobile GPU (${s.gpu})` : 'Android client hints') : 'Linux touch device', xrCapable ? (s.xrVR ? 'immersive VR' : 'immersive AR') : 'headset browser'];
    return finish('quest3', `standalone XR: ${why.join(' + ')}`, 'auto', 'Standalone XR');
  }
  if (android) return finish('mobile', gpuMobile && !/Android/i.test(ua) ? `mobile GPU (${s.gpu})` : 'Android', 'auto');
  if (/iPhone|iPad|Mobile/i.test(ua) || s.uaMobile) return finish('mobile', 'phone or tablet', 'auto');
  // iPads ask for desktop sites too ("Macintosh" with a touch screen).
  if (/Macintosh/i.test(ua) && (s.maxTouchPoints ?? 0) > 1) return finish('mobile', 'iPad', 'auto');
  return finish('desktop', 'desktop browser', 'auto');
}

/**
 * The VR framebuffer scale to ask for: the tier's scale, lowered so the
 * framebuffer stays within the tier's pixel budget. `w1`×`h1` is the
 * framebuffer the runtime gives at scale 1 (both eyes); unknown: the tier's scale.
 */
export function xrScaleFor(q: Pick<Quality, 'xrFramebufferScale' | 'xrPixelBudget'>, w1?: number, h1?: number): number {
  const want = q.xrFramebufferScale;
  if (!q.xrPixelBudget || !w1 || !h1) return want;
  const fit = Math.sqrt(q.xrPixelBudget / (w1 * h1));
  return Math.round(Math.max(0.5, Math.min(want, fit)) * 100) / 100;
}

/** The picker's saved choice ('auto' when none). */
export function savedQuality(): TierName | 'auto' {
  try {
    const v = localStorage.getItem(QUALITY_KEY);
    return isTier(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveQuality(v: TierName | 'auto') {
  try {
    if (v === 'auto') localStorage.removeItem(QUALITY_KEY);
    else localStorage.setItem(QUALITY_KEY, v);
  } catch {
    /* private mode */
  }
}

function webglRenderer(): string | undefined {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl');
    if (!gl) return undefined;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return r;
  } catch {
    return undefined;
  }
}

/** Reads the device signals (asks WebXR which modes it supports, waiting at most ~1.5 s). */
export async function gatherSignals(): Promise<DeviceSignals> {
  const nav = navigator as Navigator & { xr?: XRSystem; userAgentData?: { platform?: string; mobile?: boolean } };
  const supported = (mode: XRSessionMode) =>
    nav.xr
      ? Promise.race([nav.xr.isSessionSupported(mode).catch(() => false), new Promise<boolean>((r) => setTimeout(() => r(false), 1500))])
      : Promise.resolve(false);
  const [xrVR, xrAR] = await Promise.all([supported('immersive-vr'), supported('immersive-ar')]);
  return {
    ua: nav.userAgent,
    uaPlatform: nav.userAgentData?.platform,
    uaMobile: nav.userAgentData?.mobile,
    maxTouchPoints: nav.maxTouchPoints,
    gpu: webglRenderer(),
    xrVR,
    xrAR,
    urlOverride: new URLSearchParams(location.search).get('quality'),
    saved: savedQuality(),
  };
}

/** Picks the tier for this device and logs what and why. */
export async function chooseTier(): Promise<TierChoice & { signals: DeviceSignals }> {
  const signals = await gatherSignals();
  const c = pickTier(signals);
  console.info(
    `[quality] ${c.quality.label} (${c.quality.name}) — ${c.reason}; VR framebuffer scale ${c.quality.xrFramebufferScale}` +
      (c.quality.xrPixelBudget ? ` capped at ${(c.quality.xrPixelBudget / 1e6).toFixed(1)} MP` : '') +
      `, foveation ${c.quality.xrFoveation}`,
    { ua: signals.ua, gpu: signals.gpu, xrVR: signals.xrVR, xrAR: signals.xrAR, platform: signals.uaPlatform },
  );
  return { ...c, signals };
}

/** The tier from the user agent alone (synchronous; the game uses `chooseTier`). */
export function detectTier(): Quality {
  return pickTier({ ua: navigator.userAgent, urlOverride: new URLSearchParams(location.search).get('quality'), saved: savedQuality() }).quality;
}

export const isQuest = (q: Quality) => q.name === 'quest2' || q.name === 'quest3';
