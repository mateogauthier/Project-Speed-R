// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/** `manifest.json` at the root of an extracted asset folder, written by the extractor. */
export interface AssetManifest {
  generator: string;
  formatVersion: 1;
  source: { platform: "ps2"; serial: string };
  /** Optional upgrade layers applied on top of the PS2 data. */
  upgrades?: {
    /** Wii textures: how many PS2 textures were replaced, and why the others weren't. */
    wii?: { textures: Record<string, number> };
  };
  entries: AssetManifestEntry[];
}

export interface AssetManifestEntry {
  /** Path relative to the asset root. */
  path: string;
  /** Path inside the source data archive. */
  source: string;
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
