import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { Quality } from './quality';

/**
 * Screen-space finishing for flat screens (WebXR renders directly):
 *  - ambient occlusion (desktop) so furniture sits in the room,
 *  - bloom so chandeliers, sconces, slot screens and the glass ceiling glow,
 *  - a warm grade and soft vignette.
 */
/**
 * Bloom: only what's brighter than `threshold` (linear luminance, before
 * exposure) glows: lamps, chandeliers, screens. Lit surfaces stay under it
 * (the playing cards are capped below it: blackjackplay.ts CARD_LOOK).
 */
export const BLOOM = { strength: 0.3, lightStrength: 0.22, radius: 0.34, threshold: 1.2 } as const;

export class PostFX {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private ao: GTAOPass | null = null;
  private drunk: ShaderPass | null = null;
  private bloomBase = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    q: Quality,
  ) {
    if (q.post === 'none') return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q.antialias ? 4 : 0 });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    if (q.post === 'full') {
      const ao = new GTAOPass(scene, camera, size.x, size.y);
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      // Glows, sprites and other see-through things must not occlude in the AO depth/normal pass.
      const vis = ao as unknown as { scene: THREE.Scene; _visibilityCache: THREE.Object3D[]; _overrideVisibility: () => void };
      vis._overrideVisibility = function () {
        const cache = this._visibilityCache;
        this.scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | undefined;
          const see = (o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (m && !Array.isArray(m) && (m.transparent || m.blending === THREE.AdditiveBlending));
          if (see && o.visible) {
            o.visible = false;
            cache.push(o);
          }
        });
      };
      composer.addPass(ao);
      this.ao = ao;
    }
    const bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), q.post === 'full' ? BLOOM.strength : BLOOM.lightStrength, BLOOM.radius, BLOOM.threshold);
    composer.addPass(bloom);
    this.bloom = bloom;
    this.bloomBase = bloom.strength;
    composer.addPass(new OutputPass());
    composer.addPass(new ShaderPass(GRADE));
    // A few drinks in (drunk.ts): blur toward the edges, double vision, smeared colour. Off when sober.
    const drunk = new ShaderPass(DRUNK);
    drunk.enabled = false;
    composer.addPass(drunk);
    this.drunk = drunk;
    this.composer = composer;
  }

  get active() {
    return !!this.composer && !this.renderer.xr.isPresenting;
  }

  setSize(w: number, h: number) {
    if (!this.composer) return;
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.bloom?.setSize((w * pr) / 2, (h * pr) / 2);
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    if (this.active) this.composer!.render();
    else this.renderer.render(scene, camera);
  }

  /** Whether the drunk pass can run here (a flat screen with post-processing). */
  get canDrunk() {
    return !!this.drunk;
  }

  /**
   * The drunk look (buzz.ts viewFx; screens only, never in VR): blur (px at
   * 1080p), ghost and smear (0..1), glow on the lights (0..1), dim (0..1), the clock.
   */
  setDrunk(o: { blur: number; ghost: number; smear: number; glow: number; dim: number; haze: number; edge: number; t: number }) {
    if (!this.drunk) return;
    const on = o.blur > 0.05 || o.ghost > 0.01 || o.smear > 0.01 || o.dim > 0.01 || o.haze > 0.01 || o.edge > 0.01;
    this.drunk.enabled = on;
    if (this.bloom) this.bloom.strength = this.bloomBase * (1 + 1.6 * o.glow);
    if (!on) return;
    const u = this.drunk.uniforms;
    const h = this.renderer.getDrawingBufferSize(tmpSize).y || 1080;
    const px = (v: number) => (v * h) / 1080;
    u.blur.value = px(o.blur) / h;
    // Double vision: the ghost drifts slowly round (a couple of % of the screen at most).
    u.ghost.value.set(Math.sin(o.t * 0.5) * 0.012 + 0.006, Math.cos(o.t * 0.37) * 0.006).multiplyScalar(o.ghost);
    u.ghostMix.value = Math.min(0.45, o.ghost * 0.45);
    u.smear.value = (o.smear * 3.5) / Math.max(1, this.renderer.getDrawingBufferSize(tmpSize).x);
    u.dim.value = o.dim;
    u.haze.value = o.haze;
    u.edge.value = o.edge;
  }

  /** Lower cost when the frame rate drops (adaptive quality). */
  setLight(light: boolean) {
    if (this.ao) this.ao.enabled = !light;
  }
}

const tmpSize = new THREE.Vector2();

/**
 * Drunk (screens only): the view blurs more toward its edges (8 taps round a
 * ring), a faint double image drifts beside it, the colour channels smear a
 * little apart, a warm haze lifts the shadows, and being sick dims it all.
 */
const DRUNK = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    blur: { value: 0 },
    ghost: { value: new THREE.Vector2() },
    ghostMix: { value: 0 },
    smear: { value: 0 },
    dim: { value: 0 },
    haze: { value: 0 },
    edge: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float blur;
    uniform vec2 ghost;
    uniform float ghostMix;
    uniform float smear;
    uniform float dim;
    uniform float haze;
    uniform float edge;
    varying vec2 vUv;
    vec3 tap(vec2 uv) {
      vec3 c;
      c.r = texture2D(tDiffuse, uv + vec2(smear, 0.0)).r;
      c.g = texture2D(tDiffuse, uv).g;
      c.b = texture2D(tDiffuse, uv - vec2(smear, 0.0)).b;
      return c;
    }
    vec3 soft(vec2 uv, float r) {
      vec3 c = tap(uv) * 0.2;
      for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.785398;
        c += tap(uv + vec2(cos(a), sin(a)) * r) * 0.1;
      }
      return c;
    }
    void main() {
      vec2 d = vUv - 0.5;
      float e = smoothstep(0.1, 0.75, length(d * vec2(1.25, 1.0)));
      float r = blur * (0.35 + 0.65 * e);
      vec3 col = soft(vUv, r);
      if (ghostMix > 0.001) col = mix(col, soft(vUv + ghost, r), ghostMix);
      // A warm haze: shadows lifted toward amber, a touch less contrast and colour.
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(l), 0.25 * haze);
      col = mix(col, col * 0.85 + vec3(0.16, 0.11, 0.06), haze);
      // Softer, warmer, a little darker toward the edges of the view.
      col = mix(col, col * vec3(0.78, 0.66, 0.55), edge * e * e);
      col *= 1.0 - dim * (0.55 + 0.45 * e);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

/** Warm grade, gentle contrast and a soft vignette (applied after tone mapping, in sRGB). */
const GRADE = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      // Gentle S-curve and warmth.
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
      col *= vec3(1.03, 1.0, 0.94);
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, 1.08);
      vec2 d = vUv - 0.5;
      col *= 1.0 - smoothstep(0.35, 0.85, length(d * vec2(1.25, 1.0))) * 0.35;
      gl_FragColor = vec4(col, c.a);
    }`,
};
