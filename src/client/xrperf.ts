import type * as THREE from 'three';
import { xrScaleFor, type Quality } from './quality';

/**
 * VR resolution plumbing for the quality tier and the frame-time governor
 * (governor.ts):
 *  - `fitFramebufferScale`: before a session's layer is made, measure what the
 *    runtime would give at its recommended size and pick a scale that keeps
 *    the framebuffer inside the tier's pixel budget (Android XR glasses can
 *    recommend far more pixels than their panels show);
 *  - `ViewportScaler`: dynamic resolution mid-session. The framebuffer's size
 *    is fixed for the session (changing it means a new session), but WebXR
 *    lets each frame draw into a smaller part of it (XRView.requestViewportScale),
 *    which the compositor stretches back. Three.js doesn't ask for it, so the
 *    layer's viewport lookup is wrapped to ask first. Where the browser lacks
 *    it, nothing changes.
 */

type Gl = WebGL2RenderingContext & { makeXRCompatible?: () => Promise<void> };

/** The framebuffer scale for this session (call before renderer.xr.setSession). */
export async function fitFramebufferScale(renderer: THREE.WebGLRenderer, session: XRSession, q: Quality): Promise<{ scale: number; w1?: number; h1?: number }> {
  if (!q.xrPixelBudget || typeof XRWebGLLayer === 'undefined') return { scale: q.xrFramebufferScale };
  try {
    const gl = renderer.getContext() as Gl;
    await gl.makeXRCompatible?.();
    // A small probe layer (half scale: a quarter of the memory), scaled back up.
    const probe = 0.5;
    const layer = new XRWebGLLayer(session, gl, { framebufferScaleFactor: probe, antialias: false, depth: false, alpha: false });
    const w1 = layer.framebufferWidth / probe,
      h1 = layer.framebufferHeight / probe;
    return { scale: xrScaleFor(q, w1, h1), w1: Math.round(w1), h1: Math.round(h1) };
  } catch (e) {
    console.warn('[quality] could not measure the VR framebuffer; using the tier scale', e);
    return { scale: q.xrFramebufferScale };
  }
}

type ViewportFn = (view: XRView) => XRViewport | null | undefined;
type SubImageFn = (layer: unknown, view: XRView) => { viewport: XRViewport };

export class ViewportScaler {
  /** The scale asked for (1 = full); applied from the next frame. */
  scale = 1;
  /** Whether the browser supports viewport scaling (known once a frame has run). */
  supported: boolean | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    renderer.xr.addEventListener('sessionstart', () => this.install());
  }

  private ask(view: XRView) {
    const v = view as XRView & { requestViewportScale?: (s: number | null) => void };
    if (this.supported === null) this.supported = typeof v.requestViewportScale === 'function';
    v.requestViewportScale?.(this.scale);
  }

  private install() {
    const xr = this.renderer.xr;
    const layer = xr.getBaseLayer() as (XRWebGLLayer & { getViewport?: ViewportFn }) | null;
    if (!layer) return;
    if (typeof (layer as XRWebGLLayer).getViewport === 'function' && !('textureWidth' in layer)) {
      const orig = layer.getViewport.bind(layer) as ViewportFn;
      (layer as unknown as { getViewport: ViewportFn }).getViewport = (view) => {
        this.ask(view);
        return orig(view);
      };
      return;
    }
    // A projection layer (WebXR Layers): the viewport comes from the binding's sub-image.
    const binding = xr.getBinding() as unknown as { getViewSubImage?: SubImageFn } | null;
    if (binding?.getViewSubImage) {
      const orig = binding.getViewSubImage.bind(binding) as SubImageFn;
      binding.getViewSubImage = (l, view) => {
        this.ask(view);
        return orig(l, view);
      };
    }
  }
}
