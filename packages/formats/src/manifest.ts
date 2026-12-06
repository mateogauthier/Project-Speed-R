// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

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
  kind: "model" | "data" | "script" | "other";
  bytes: number;
  stats?: {
    meshes: number;
    triangles: number;
    textures: number;
    /** Textures replaced by their Wii versions (Wii upgrade layer). */
    wiiTextures?: number;
  };
  warnings?: string[];
}
