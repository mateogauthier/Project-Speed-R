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
 * Not done: the pre-capture (a copy taken at an earlier render layer, `0x0050b660`), the car's
 * effects that change the settings each frame (`0x004e3560`, `0x004f84d0`) and the extra palette
 * rows they bring in (`0x004e38f0`), and the light-ray overlay (`0x0050aed0`).
 */

import * as THREE from "three";
import type { PostColour, PostSettings } from "@speed-r/formats";

/** The buffers' sizes (`0x0050bc30`): the shrunk view, the glow, and the trails. */
const VIEW_SIZE = 128;
const GLOW_SIZE = 64;

/** Ours: the PS2 screen's height the blur's offset (in pixels) is measured against. */
const PS2_SCREEN_HEIGHT = 448;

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

/** The 128 × 128 sum laid over the view: the glow and the trails, each with its alpha. */
const SUM_FRAGMENT = /* glsl */ `
  uniform sampler2D glow;
  uniform sampler2D trails;
  uniform float glowAlpha;
  uniform float trailsAlpha;
  varying vec2 vUv;
  void main() {
    vec3 c = min(vec3(1.0), texture2D(glow, vUv).rgb * glowAlpha);
    c = min(vec3(1.0), c + texture2D(trails, vUv).rgb * trailsAlpha);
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
  varying vec2 vUv;
  ${ENCODE}
  vec3 view(vec2 uv) {
    return min(vec3(1.0), encodeSrgb(texture2D(scene, uv).rgb) + texture2D(sum, uv).rgb * sumAlpha);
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
 * the scene as it is.
 */
export class PostEffects {
  private plan: PostPlan | null = null;
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly view = target(VIEW_SIZE);
  private readonly glow = target(GLOW_SIZE);
  private trails = [target(GLOW_SIZE), target(GLOW_SIZE)];
  private readonly sum = target(VIEW_SIZE);
  private readonly palette: THREE.DataTexture;
  /** The trails were off last frame, so they start from black (`0x0050a020`). */
  private trailsReset = true;
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly materials: Record<
    "view" | "glow" | "trails" | "sum" | "final",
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
      }),
      final: material(FINAL_FRAGMENT, {
        scene: { value: this.scene.texture },
        sum: { value: this.sum.texture },
        sumAlpha: { value: 0 },
        blurAlpha: { value: 0 },
        blurOffset: { value: new THREE.Vector2() },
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
   * Sets the track's settings and grading texture (the palette is made once: without the car's
   * effects the only row is the setting's, with weight 1). `null` turns the filter off.
   */
  configure(settings: PostSettings | null, grading: GradingImage | null = null): void {
    if (!settings) {
      this.plan = null;
      return;
    }
    const plan = postPlan(settings);
    if (plan.grading && grading) {
      const rows = [{ row: settings.gradientRow, weight: 1 }];
      this.palette.image.data!.set(
        gradingPalette(grading, rows, settings.brightness, settings.contrast, settings.midpoint),
      );
      this.palette.needsUpdate = true;
    } else {
      // Ours: no texture, no tint (the original would tint towards black).
      plan.grading = false;
    }
    this.plan = plan;
    this.trailsReset = true;
  }

  get enabled(): boolean {
    return this.plan !== null;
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
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);

    if (plan.glow) {
      materials.view.uniforms.footprint!.value.set(1 / VIEW_SIZE, 1 / VIEW_SIZE);
      this.pass(materials.view, this.view);
      materials.glow.uniforms.gradientAlpha!.value = plan.grading ? plan.gradientAlpha : 0;
      materials.glow.uniforms.burnIn!.value = plan.burnIn;
      materials.glow.uniforms.keep!.value = 1 - plan.blackPoint;
      this.pass(materials.glow, this.glow);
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
      this.pass(materials.sum, this.sum);
    }
    const final = materials.final.uniforms;
    final.sumAlpha!.value = lit ? 1 : 0;
    final.blurAlpha!.value = plan.blurAlpha;
    // PS2 pixels, from the top left; our UVs run from the bottom.
    const pixels = (plan.blurSize * this.size.y) / PS2_SCREEN_HEIGHT;
    final.blurOffset!.value.set(pixels / this.size.x, -pixels / this.size.y);
    this.pass(materials.final, previous);
  }

  private pass(material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    for (const t of [this.scene, this.view, this.glow, this.sum, ...this.trails]) t.dispose();
    this.palette.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.quad.geometry.dispose();
  }
}
