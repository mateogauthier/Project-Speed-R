// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The graphics settings (ours; the original's options have none): the render resolution, the
 * textures' anisotropic filtering, antialiasing and the track's screen filter. Saved in
 * localStorage and applied as they change.
 */

import * as THREE from "three";

export type ScreenFilter = "full" | "ps2" | "wii" | "off";

export interface Graphics {
  /** The render resolution, as a fraction of the screen's own (its device pixel ratio). */
  scale: number;
  /** Anisotropic filtering's level (1 is off). */
  anisotropy: number;
  /** Multisampling's samples (0 is off). */
  samples: number;
  /**
   * The track's screen filter: at today's resolutions, at the original's buffer sizes, the Wii's
   * (its own settings, grade over the whole picture through a road and car mask; needs the Wii
   * data), or off.
   */
  filter: ScreenFilter;
}

export const GRAPHICS_DEFAULTS: Graphics = { scale: 1, anisotropy: 8, samples: 4, filter: "full" };

/** The choices offered (anisotropy and samples are cut to what the GPU supports). */
export const SCALES = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const ANISOTROPY_LEVELS = [1, 2, 4, 8, 16];
export const SAMPLE_COUNTS = [0, 2, 4, 8];
export const FILTERS: ScreenFilter[] = ["full", "ps2", "wii", "off"];

const KEY = "speed-r.graphics";

export function loadGraphics(): Graphics {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Graphics>;
    const pick = <T>(value: T | undefined, allowed: readonly T[], fallback: T) =>
      value !== undefined && allowed.includes(value) ? value : fallback;
    const d = GRAPHICS_DEFAULTS;
    return {
      scale: pick(saved.scale, SCALES, d.scale),
      anisotropy: pick(saved.anisotropy, ANISOTROPY_LEVELS, d.anisotropy),
      samples: pick(saved.samples, SAMPLE_COUNTS, d.samples),
      filter: pick(saved.filter, FILTERS, d.filter),
    };
  } catch {
    return { ...GRAPHICS_DEFAULTS };
  }
}

export function saveGraphics(g: Graphics): void {
  localStorage.setItem(KEY, JSON.stringify(g));
}

/** A material's texture slots (map, emissiveMap, the env maps, …). */
function textures(material: THREE.Material): THREE.Texture[] {
  return Object.values(material).filter((v): v is THREE.Texture => v instanceof THREE.Texture);
}

/**
 * Sets the anisotropic filtering of every texture under `root` (re-uploaded when it changes).
 * Only mipmapped textures gain from it; three.js skips it on the rest.
 */
export function applyAnisotropy(root: THREE.Object3D, level: number): void {
  root.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const t of textures(m)) {
        // Render targets' textures (the stadium screens) have no image to upload again.
        if (t.anisotropy === level || !t.image || t.isRenderTargetTexture) continue;
        t.anisotropy = level;
        t.needsUpdate = true;
      }
    }
  });
}
