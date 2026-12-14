// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The track's screen filter, as the original draws it after each view (docs/executable/
 * post-effects.md; `0x004fffd0`, `0x0050a020`). The view is shrunk to 128 × 128 and then 64 × 64;
 * the small copy is tinted through a palette made from a row of the track's grading texture,
 * "burnt in" (each channel multiplied by itself), darkened by the black point, and added back over
 * the view as a glow. A second 64 × 64 buffer fades towards black and gathers each frame's glow,
 * so bright things leave trails. All of it works on the screen's 8-bit colour values, as the PS2
 * did, not on linear light.
 *
 * The player car's effects (game `CarScreenEffect`) change the settings and the palette's rows
 * each frame (`setCarEffects`); the filter lowers the glow's share by the boost effect and mixes
 * the zone's emblem into it.
 *
 * Not done: the pre-capture (a copy taken at an earlier render layer, `0x0050b660`), the car's
 * extra warm tint (`0x004f84d0`) and the light-ray overlay (`0x0050aed0`).
 */

import * as THREE from "three";
import type { PostColour, PostSettings } from "@speed-r/formats";

/** The buffers' sizes (`0x0050bc30`): the shrunk view, the glow, and the trails. */
const VIEW_SIZE = 128;
const GLOW_SIZE = 64;

/** Ours: the PS2 screen's height the blur's offset (in pixels) is measured against. */
const PS2_SCREEN_HEIGHT = 448;

/** Ours: the PS2 view's shape (640 × 448), which the square buffers were cut for. */
const PS2_ASPECT = 640 / 448;

/**
 * Ours: the spread (standard deviation) of a filtered 2× enlargement, and of the smooth (B-spline)
 * enlargement the sharp sizes use, in source texels.
 */
const BILINEAR_SPREAD = 0.41;
const BSPLINE_SPREAD = 0.577;

/** The glow's share of the view drops by this much of the boost effect (`0x005ec024`). */
const SUM_PER_BOOST = 0.3;

/** Ours: the widest glow blur, in texels each side. */
const MAX_BLUR_RADIUS = 16;

/** The filter's buffer sizes (width × height). */
export interface PostSizes {
  view: { width: number; height: number };
  glow: { width: number; height: number };
  /** The extra blur on the glow, in glow texels (0: none). */
  glowBlur: number;
  /** Lay the sum over the view with the smooth enlargement. */
  smooth: boolean;
}

/**
 * The buffers for a `width` × `height` view. `exact`: the original's 128 × 128 and 64 × 64.
 * Otherwise (ours) they keep the share of the view they have on the PS2's 640 × 448 screen: as
 * many times bigger as the view is taller than 448 lines (never smaller), and as wide as the
 * view's shape asks. The glow then gets a blur so its halo spreads as far across the view as the
 * original's: the original's spread comes from enlarging 64 → 128 → screen; ours adds what the
 * bigger buffers lose, after their own enlargements (`glowBlurSigma`).
 */
export function postSizes(width: number, height: number, exact: boolean): PostSizes {
  if (exact) {
    return {
      view: { width: VIEW_SIZE, height: VIEW_SIZE },
      glow: { width: GLOW_SIZE, height: GLOW_SIZE },
      glowBlur: 0,
      smooth: false,
    };
  }
  const scale = Math.max(1, height / PS2_SCREEN_HEIGHT);
  const shape = width / Math.max(height, 1) / PS2_ASPECT;
  // Even sizes, so the glow is exactly half the view.
  const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));
  const view = { width: even(VIEW_SIZE * scale * shape), height: even(VIEW_SIZE * scale) };
  return {
    view,
    glow: { width: view.width / 2, height: view.height / 2 },
    glowBlur: glowBlurSigma(scale),
    smooth: true,
  };
}

/**
 * Ours: the glow blur (in glow texels) that gives buffers `scale` times bigger the original's
 * spread across the view. The original's: a 64 → 128 and a 128 → screen filtered enlargement,
 * about 0.46 glow texels, or 1/140 of the view's height. Ours already spreads by a filtered
 * 2× enlargement and a smooth one from the sum; the blur adds the rest.
 */
export function glowBlurSigma(scale: number): number {
  const target = Math.hypot(BILINEAR_SPREAD, BILINEAR_SPREAD / 2) * scale;
  const rest = target ** 2 - BILINEAR_SPREAD ** 2 - (BSPLINE_SPREAD / 2) ** 2;
  return rest > 0 ? Math.sqrt(rest) : 0;
}

/** An RGBA image, rows from the top (as decoded from PNG). */
export interface GradingImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** One row of the grading texture and its weight in the palette. */
export interface GradingRow {
  row: number;
  weight: number;
}

/**
 * The 256-colour palette the glow is tinted through, as `0x0050b2e0` builds it each frame: for
 * each entry, every row's colour `p` (0–255) is adjusted per channel by the brightness `b`, the
 * contrast `c` and the midpoint `m` as `c · (min(b, 1) · p + max(b − 1, 0) − m) + m`, weighted,
 * summed and clamped to 0–255 (whole numbers, cut down). The brightness above 1 and the midpoint
 * are added on the 0–255 scale as they are (0–1), so they barely move the result; that's the
 * original's arithmetic. RGB only; the blend's strength is the gradient alpha.
 */
export function gradingPalette(
  image: GradingImage,
  rows: readonly GradingRow[],
  brightness: PostColour,
  contrast: PostColour,
  midpoint: PostColour,
): Uint8Array {
  const out = new Uint8Array(256 * 4);
  const scale = [0, 1, 2].map((k) => Math.min(brightness[k]!, 1));
  const lift = [0, 1, 2].map((k) => Math.max(brightness[k]! - 1, 0));
  for (let i = 0; i < 256; i++) {
    const sum = [0, 0, 0];
    for (const { row, weight } of rows) {
      if (row < 0 || row >= image.height || i >= image.width) continue;
      const at = (row * image.width + i) * 4;
      for (let k = 0; k < 3; k++) {
        const p = image.data[at + k]!;
        sum[k]! +=
          weight * (contrast[k]! * (scale[k]! * p + lift[k]! - midpoint[k]!) + midpoint[k]!);
      }
    }
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.trunc(Math.min(Math.max(sum[k]!, 0), 255));
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * One frame's car effects (`0x004e3560`, `0x004e38f0`, `0x0050a020`): the track's settings with
 * the effects added, the palette's rows, the boost effect (0 to 1) and the emblem's strength.
 */
export interface CarPostEffects {
  settings: PostSettings;
  rows: readonly GradingRow[];
  boost: number;
  emblem: number;
}

/** What one frame draws, from the settings (`0x0043cb70` clamps them, `0x0050a020` uses them). */
export interface PostPlan {
  /** Tint the glow through the palette, with this strength. */
  grading: boolean;
  gradientAlpha: number;
  /** Shrink the view into the glow buffer (grading or bloom on). */
  glow: boolean;
  burnIn: number;
  /** The glow's darkening (0 when off). */
  blackPoint: number;
  bloomAlpha: number;
  persistence: boolean;
  persistenceBlackPoint: number;
  persistenceAccumulate: number;
  persistenceAlpha: number;
  /** Blend the view with itself moved by `blurSize` PS2 pixels, with this strength (0 when off). */
  blurAlpha: number;
  blurSize: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);

/**
 * The frame's plan. Each effect's numbers are clamped as `0x0043cb70` does; bloom, persistence and
 * blur count as off when their alpha is under 1/255 (blur: 0.01), as `0x0050a020` checks; the
 * black point is kept under 0.95 and ignored under 0.001.
 */
export function postPlan(s: PostSettings): PostPlan {
  const bloom = s.bloom && clamp(s.bloomAlpha, 0, 1) >= 1 / 255;
  const persistence = s.persistence && clamp(s.persistenceAlpha, 0, 1) >= 1 / 255;
  const blackPoint = clamp(s.bloomBlackPoint, 0, 0.95);
  const blurAlpha = s.blur ? clamp(s.blurAlpha, 0, 1) : 0;
  return {
    grading: s.grading,
    gradientAlpha: clamp(s.gradientAlpha, 0, 1),
    glow: s.grading || bloom,
    burnIn: clamp(Math.trunc(s.bloomBurnIn), 0, 5),
    blackPoint: blackPoint > 0.001 ? blackPoint : 0,
    bloomAlpha: clamp(s.bloomAlpha, 0, 1),
    persistence,
    persistenceBlackPoint: clamp(s.persistenceBlackPoint, 0, 1),
    persistenceAccumulate: clamp(s.persistenceAccumulate, 0, 1),
    persistenceAlpha: clamp(s.persistenceAlpha, 0, 1),
    blurAlpha: blurAlpha > 0.01 ? blurAlpha : 0,
    blurSize: clamp(s.blurSize, -16, 16),
  };
}

/**
 * The burn-in on one channel value `x` (0–1), as the shader does it: the GS multiplies the
 * channel by its own starting value read as an alpha (128 meaning 1) `n` times, clamping at 1
 * each time (`0x0050bc30` builds the passes, `0x0050a020` repeats the last one).
 */
export function burnIn(x: number, n: number): number {
  const v = Math.round(clamp(x, 0, 1) * 255);
  let c = v / 255;
  for (let i = 0; i < n; i++) c = Math.min(1, (c * v) / 128);
  return c;
}

const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Linear light to the screen's 8-bit values (sRGB), which the PS2's arithmetic works on. */
const ENCODE = /* glsl */ `
  vec3 encodeSrgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }
`;

/** Shrinks the view to 128 × 128. Ours: four taps over each texel's footprint, not one. */
const VIEW_FRAGMENT = /* glsl */ `
  uniform sampler2D scene;
  uniform vec2 footprint;
  varying vec2 vUv;
  ${ENCODE}
  void main() {
    vec2 q = footprint * 0.25;
    vec3 c = texture2D(scene, vUv + vec2(-q.x, -q.y)).rgb + texture2D(scene, vUv + vec2(q.x, -q.y)).rgb
           + texture2D(scene, vUv + vec2(-q.x, q.y)).rgb + texture2D(scene, vUv + vec2(q.x, q.y)).rgb;
    gl_FragColor = vec4(encodeSrgb(c * 0.25), 1.0);
  }
`;

/**
 * The glow: 128 → 64 (one filtered tap in the middle of each 2 × 2, as the original), the
 * palette, the burn-in and the black point.
 */
const GLOW_FRAGMENT = /* glsl */ `
  uniform sampler2D view;
  uniform sampler2D palette;
  uniform float gradientAlpha;
  uniform int burnIn;
  uniform float keep;
  varying vec2 vUv;
  vec3 bytes(vec3 c) { return floor(c * 255.0 + 0.5); }
  void main() {
    vec3 c = texture2D(view, vUv).rgb;
    if (gradientAlpha > 0.0) {
      // Ours: the palette's index is the green channel (docs/executable/post-effects.md).
      float index = bytes(c).g;
      vec3 tint = texture2D(palette, vec2((index + 0.5) / 256.0, 0.5)).rgb;
      c = mix(c, tint, gradientAlpha);
    }
    vec3 v = bytes(c);
    c = v / 255.0;
    for (int i = 0; i < 5; i++) {
      if (i >= burnIn) break;
      c = min(vec3(1.0), c * v / 128.0);
    }
    gl_FragColor = vec4(c * keep, 1.0);
  }
`;

/** The trails: fade the old buffer towards black, then add the glow. */
const TRAILS_FRAGMENT = /* glsl */ `
  uniform sampler2D previous;
  uniform sampler2D glow;
  uniform float keep;
  uniform float accumulate;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(previous, vUv).rgb * keep + texture2D(glow, vUv).rgb * accumulate;
    gl_FragColor = vec4(min(c, vec3(1.0)), 1.0);
  }
`;

/** Ours: one direction of a Gaussian blur on the glow (sharp sizes only). */
const BLUR_FRAGMENT = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 texelStep;
  uniform float sigma;
  uniform int radius;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(source, vUv).rgb;
    float total = 1.0;
    for (int i = 1; i <= ${MAX_BLUR_RADIUS}; i++) {
      if (i > radius) break;
      float w = exp(-float(i * i) / (2.0 * sigma * sigma));
      sum += (texture2D(source, vUv + texelStep * float(i)).rgb + texture2D(source, vUv - texelStep * float(i)).rgb) * w;
      total += 2.0 * w;
    }
    gl_FragColor = vec4(sum / total, 1.0);
  }
`;

/**
 * The 128 × 128 sum laid over the view: the glow and the trails, each with its alpha, then the
 * zone's emblem blended over them (`0x0050a020`: the `pyros` texture, as tall as the view and
 * square on the screen, centred, its alpha times the strength).
 */
const SUM_FRAGMENT = /* glsl */ `
  uniform sampler2D glow;
  uniform sampler2D trails;
  uniform float glowAlpha;
  uniform float trailsAlpha;
  uniform sampler2D emblem;
  uniform float emblemAlpha;
  uniform float emblemWidth;
  uniform bool emblemSrgb;
  varying vec2 vUv;
  ${ENCODE}
  void main() {
    vec3 c = min(vec3(1.0), texture2D(glow, vUv).rgb * glowAlpha);
    c = min(vec3(1.0), c + texture2D(trails, vUv).rgb * trailsAlpha);
    if (emblemAlpha > 0.0) {
      float x = (vUv.x - 0.5) / emblemWidth + 0.5;
      if (x >= 0.0 && x <= 1.0) {
        vec4 e = texture2D(emblem, vec2(x, vUv.y));
        // The sum holds screen values; a texture read as sRGB comes back linear.
        vec3 ec = emblemSrgb ? encodeSrgb(e.rgb) : e.rgb;
        c = mix(c, ec, e.a * emblemAlpha);
      }
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

/** The view with the sum added, then the blur, written to the canvas as screen values. */
const FINAL_FRAGMENT = /* glsl */ `
  uniform sampler2D scene;
  uniform sampler2D sum;
  uniform float sumAlpha;
  uniform float blurAlpha;
  uniform vec2 blurOffset;
  uniform bool useSmooth;
  uniform vec2 sumSize;
  varying vec2 vUv;
  ${ENCODE}
  // Ours: a cubic B-spline enlargement in four filtered taps, for the sharp sizes.
  vec3 smoothSum(vec2 uv) {
    vec2 p = uv * sumSize - 0.5;
    vec2 i = floor(p);
    vec2 f = p - i;
    vec2 f2 = f * f;
    vec2 f3 = f2 * f;
    vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
    vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
    vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
    vec2 w3 = f3 / 6.0;
    vec2 g0 = w0 + w1;
    vec2 g1 = w2 + w3;
    vec2 a = (i + 0.5 - 1.0 + w1 / g0) / sumSize;
    vec2 b = (i + 0.5 + 1.0 + w3 / g1) / sumSize;
    return g0.y * (g0.x * texture2D(sum, vec2(a.x, a.y)).rgb + g1.x * texture2D(sum, vec2(b.x, a.y)).rgb)
         + g1.y * (g0.x * texture2D(sum, vec2(a.x, b.y)).rgb + g1.x * texture2D(sum, vec2(b.x, b.y)).rgb);
  }
  vec3 view(vec2 uv) {
    vec3 glow = useSmooth ? smoothSum(uv) : texture2D(sum, uv).rgb;
    return min(vec3(1.0), encodeSrgb(texture2D(scene, uv).rgb) + glow * sumAlpha);
  }
  void main() {
    vec3 c = view(vUv);
    if (blurAlpha > 0.0) c = mix(c, view(vUv + blurOffset), blurAlpha);
    gl_FragColor = vec4(c, 1.0);
  }
`;

function target(size: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
}

/**
 * Draws the scene through a track's screen filter. Without settings (`configure(null)`) it draws
 * the scene as it is. `exact` keeps the original's buffer sizes; otherwise they grow with the
 * view (`postSizes`).
 */
export class PostEffects {
  exact = false;
  /** The zone's emblem (`pyros`); without it the emblem isn't drawn. */
  emblem: THREE.Texture | null = null;
  private plan: PostPlan | null = null;
  /** The track's settings and grading texture (`configure`). */
  private base: PostSettings | null = null;
  private grading: GradingImage | null = null;
  /** What the palette was last made from. */
  private paletteKey = "";
  /** This frame's boost effect and emblem strength (`setCarEffects`). */
  private boost = 0;
  private emblemStrength = 0;
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly view = target(VIEW_SIZE);
  private readonly glow = target(GLOW_SIZE);
  private readonly glowBlur = target(GLOW_SIZE);
  private trails = [target(GLOW_SIZE), target(GLOW_SIZE)];
  private readonly sum = target(VIEW_SIZE);
  private readonly palette: THREE.DataTexture;
  /** The trails were off last frame, so they start from black (`0x0050a020`). */
  private trailsReset = true;
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly materials: Record<
    "view" | "glow" | "blur" | "trails" | "sum" | "final",
    THREE.ShaderMaterial
  >;
  private readonly size = new THREE.Vector2();

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.scene = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples: 4,
    });
    this.palette = new THREE.DataTexture(new Uint8Array(256 * 4), 256, 1);
    this.palette.minFilter = THREE.NearestFilter;
    this.palette.magFilter = THREE.NearestFilter;
    const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERTEX,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });
    this.materials = {
      view: material(VIEW_FRAGMENT, {
        scene: { value: this.scene.texture },
        footprint: { value: new THREE.Vector2() },
      }),
      glow: material(GLOW_FRAGMENT, {
        view: { value: this.view.texture },
        palette: { value: this.palette },
        gradientAlpha: { value: 0 },
        burnIn: { value: 0 },
        keep: { value: 1 },
      }),
      blur: material(BLUR_FRAGMENT, {
        source: { value: null },
        texelStep: { value: new THREE.Vector2() },
        sigma: { value: 1 },
        radius: { value: 0 },
      }),
      trails: material(TRAILS_FRAGMENT, {
        previous: { value: null },
        glow: { value: this.glow.texture },
        keep: { value: 1 },
        accumulate: { value: 0 },
      }),
      sum: material(SUM_FRAGMENT, {
        glow: { value: this.glow.texture },
        trails: { value: null },
        glowAlpha: { value: 0 },
        trailsAlpha: { value: 0 },
        emblem: { value: null },
        emblemAlpha: { value: 0 },
        emblemWidth: { value: 1 },
        emblemSrgb: { value: false },
      }),
      final: material(FINAL_FRAGMENT, {
        scene: { value: this.scene.texture },
        sum: { value: this.sum.texture },
        sumAlpha: { value: 0 },
        blurAlpha: { value: 0 },
        blurOffset: { value: new THREE.Vector2() },
        useSmooth: { value: false },
        sumSize: { value: new THREE.Vector2(VIEW_SIZE, VIEW_SIZE) },
      }),
    };
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    triangle.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(triangle, this.materials.final);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /**
   * Sets the track's settings and grading texture (without the car's effects the only row is the
   * setting's, with weight 1). `null` turns the filter off.
   */
  configure(settings: PostSettings | null, grading: GradingImage | null = null): void {
    this.base = settings;
    this.grading = grading;
    this.boost = 0;
    this.emblemStrength = 0;
    this.paletteKey = "";
    if (!settings) {
      this.plan = null;
      return;
    }
    this.use(settings, [{ row: settings.gradientRow, weight: 1 }]);
    this.trailsReset = true;
  }

  /**
   * The player car's effects for the next frames (game `CarScreenEffect`); `null` goes back to the
   * track's own settings. Ignored while the filter is off.
   */
  setCarEffects(effects: CarPostEffects | null): void {
    const base = this.base;
    if (!base) return;
    this.boost = effects ? Math.min(Math.max(effects.boost, 0), 1) : 0;
    this.emblemStrength = effects?.emblem ?? 0;
    if (effects) this.use(effects.settings, effects.rows);
    else this.use(base, [{ row: base.gradientRow, weight: 1 }]);
  }

  /** Plans the frames from `settings`, and makes the palette from `rows` when they changed. */
  private use(settings: PostSettings, rows: readonly GradingRow[]): void {
    const plan = postPlan(settings);
    const grading = this.grading;
    if (plan.grading && grading) {
      const { brightness, contrast, midpoint } = settings;
      const key = JSON.stringify([rows, brightness, contrast, midpoint]);
      if (key !== this.paletteKey) {
        this.paletteKey = key;
        this.palette.image.data!.set(gradingPalette(grading, rows, brightness, contrast, midpoint));
        this.palette.needsUpdate = true;
      }
    } else {
      // Ours: no texture, no tint (the original would tint towards black).
      plan.grading = false;
    }
    this.plan = plan;
  }

  get enabled(): boolean {
    return this.plan !== null;
  }

  /** The scene buffer's multisampling (ours: 4 by default; 0 turns it off). */
  get samples(): number {
    return this.scene.samples;
  }

  set samples(count: number) {
    if (count === this.scene.samples) return;
    this.scene.samples = count;
    // Made again with the new count on its next use.
    this.scene.dispose();
  }

  /** Draws `scene` from `camera` to the canvas, through the filter when one is configured. */
  render(scene: THREE.Scene, camera: THREE.Camera): void {
    const plan = this.plan;
    if (!plan) {
      this.renderer.render(scene, camera);
      return;
    }
    const { renderer, materials } = this;
    renderer.getDrawingBufferSize(this.size);
    if (this.scene.width !== this.size.x || this.scene.height !== this.size.y) {
      this.scene.setSize(this.size.x, this.size.y);
    }
    const sizes = postSizes(this.size.x, this.size.y, this.exact);
    this.resize(sizes);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);

    if (plan.glow) {
      materials.view.uniforms.footprint!.value.set(1 / sizes.view.width, 1 / sizes.view.height);
      this.pass(materials.view, this.view);
      materials.glow.uniforms.gradientAlpha!.value = plan.grading ? plan.gradientAlpha : 0;
      materials.glow.uniforms.burnIn!.value = plan.burnIn;
      materials.glow.uniforms.keep!.value = 1 - plan.blackPoint;
      this.pass(materials.glow, this.glow);
      if (sizes.glowBlur > 0) {
        const blur = materials.blur.uniforms;
        blur.sigma!.value = sizes.glowBlur;
        blur.radius!.value = Math.min(MAX_BLUR_RADIUS, Math.ceil(3 * sizes.glowBlur));
        blur.source!.value = this.glow.texture;
        blur.texelStep!.value.set(1 / sizes.glow.width, 0);
        this.pass(materials.blur, this.glowBlur);
        blur.source!.value = this.glowBlur.texture;
        blur.texelStep!.value.set(0, 1 / sizes.glow.height);
        this.pass(materials.blur, this.glow);
      }
    }
    if (plan.persistence) {
      const [old, next] = this.trails as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
      materials.trails.uniforms.previous!.value = old.texture;
      materials.trails.uniforms.keep!.value = this.trailsReset ? 0 : 1 - plan.persistenceBlackPoint;
      materials.trails.uniforms.accumulate!.value = plan.glow ? plan.persistenceAccumulate : 0;
      this.pass(materials.trails, next);
      this.trails = [next, old];
    }
    this.trailsReset = !plan.persistence;
    const lit = plan.glow || plan.persistence;
    if (lit) {
      materials.sum.uniforms.glowAlpha!.value = plan.glow ? plan.bloomAlpha : 0;
      materials.sum.uniforms.trails!.value = this.trails[0]!.texture;
      materials.sum.uniforms.trailsAlpha!.value = plan.persistence ? plan.persistenceAlpha : 0;
      const emblem = this.emblem;
      const sum = materials.sum.uniforms;
      sum.emblem!.value = emblem;
      sum.emblemAlpha!.value = emblem ? this.emblemStrength : 0;
      // Square on the screen: as tall as the view, so this share of its width.
      sum.emblemWidth!.value = this.size.y / Math.max(this.size.x, 1);
      sum.emblemSrgb!.value = emblem?.colorSpace === THREE.SRGBColorSpace;
      this.pass(materials.sum, this.sum);
    }
    const final = materials.final.uniforms;
    final.sumAlpha!.value = lit ? 1 - SUM_PER_BOOST * this.boost : 0;
    final.blurAlpha!.value = plan.blurAlpha;
    final.useSmooth!.value = sizes.smooth;
    final.sumSize!.value.set(sizes.view.width, sizes.view.height);
    // PS2 pixels, from the top left; our UVs run from the bottom.
    const pixels = (plan.blurSize * this.size.y) / PS2_SCREEN_HEIGHT;
    final.blurOffset!.value.set(pixels / this.size.x, -pixels / this.size.y);
    this.pass(materials.final, previous);
  }

  /** Gives the buffers their sizes; the trails start again from black when theirs change. */
  private resize(sizes: PostSizes): void {
    const fit = (t: THREE.WebGLRenderTarget, size: { width: number; height: number }) => {
      if (t.width === size.width && t.height === size.height) return false;
      t.setSize(size.width, size.height);
      return true;
    };
    fit(this.view, sizes.view);
    fit(this.sum, sizes.view);
    fit(this.glow, sizes.glow);
    fit(this.glowBlur, sizes.glow);
    let changed = false;
    for (const t of this.trails) changed = fit(t, sizes.glow) || changed;
    if (changed) this.trailsReset = true;
  }

  private pass(material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    for (const t of [this.scene, this.view, this.glow, this.glowBlur, this.sum, ...this.trails]) {
      t.dispose();
    }
    this.palette.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.quad.geometry.dispose();
  }
}
