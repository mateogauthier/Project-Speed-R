// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/** `manifest.json` at the root of an extracted asset folder, written by the extractor. */
export interface AssetManifest {
  generator: string;
  formatVersion: 1;
  source: { platform: "ps2"; serial: string };
  /** Optional upgrade layers applied on top of the PS2 data. */
  upgrades?: {
    /**
     * Wii layer: how many PS2 car models and textures were replaced by Wii ones, and why the
     * others weren't.
     */
    wii?: { models: Record<string, number>; textures: Record<string, number> };
  };
  entries: AssetManifestEntry[];
}

export interface AssetManifestEntry {
  /** Path relative to the asset root. */
  path: string;
  /** Path inside the source data archive. */
  source: string;
  /** Set when the file comes from the Wii data archive instead of the PS2's. */
  sourcePlatform?: "wii";
  /**
   * "image": a texture-only NIF (the front end's images) written as PNG. "audio": a sound bank's
   * index (`sounds/<bank>.json`); `bytes` counts it and its WAVs.
   */
  kind: "model" | "image" | "data" | "script" | "audio" | "other";
  bytes: number;
  /** Audio: samples decoded from the bank. */
  samples?: number;
  stats?: {
    meshes: number;
    triangles: number;
    textures: number;
    /** Textures replaced by their Wii versions (Wii upgrade layer). */
    wiiTextures?: number;
  };
  warnings?: string[];
}
