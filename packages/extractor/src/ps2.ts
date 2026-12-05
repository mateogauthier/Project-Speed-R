// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { nif, openIso9660, openZip, type ByteSource } from "@speed-r/formats";
import { nifToGltf } from "./nif-to-gltf.ts";

/** Serial number of the supported PS2 disc (NTSC-U, v1.02). */
export const PS2_SERIAL = "SLUS_218.12";

export interface ManifestEntry {
  /** Output path relative to the asset root. */
  path: string;
  /** Path inside the source data zip. */
  source: string;
  kind: "model" | "data" | "script" | "other";
  bytes: number;
  stats?: { meshes: number; triangles: number; textures: number };
  warnings?: string[];
}

export interface Manifest {
  generator: string;
  formatVersion: 1;
  source: { platform: "ps2"; serial: string };
  entries: ManifestEntry[];
}

export interface ExtractPs2Options {
  /** Writes one output file (path relative to the asset root). */
  write(path: string, data: Uint8Array): Promise<void>;
  /** Only process zip entries whose path matches. */
  filter?: (zipPath: string) => boolean;
  onProgress?: (done: number, total: number, path: string) => void;
}

const DATA_ZIP = "DATA/PS2.ZIP";
const ZIP_PREFIX = "ps2_ps2/";

/**
 * Extracts the game data from a PS2 disc image: models are converted to glTF, data and script
 * files are copied unchanged. Streamed audio and video are not handled yet.
 */
export async function extractPs2(iso: ByteSource, options: ExtractPs2Options): Promise<Manifest> {
  const disc = await openIso9660(iso);
  if (!disc.find(PS2_SERIAL)) {
    throw new Error(`not the supported PS2 disc: ${PS2_SERIAL} not found on the image`);
  }
  const zipEntry = disc.find(DATA_ZIP);
  if (!zipEntry) throw new Error(`${DATA_ZIP} not found on the disc`);
  const zip = await openZip(disc.open(zipEntry));

  const entries = zip.entries.filter((e) => !options.filter || options.filter(e.path));
  const manifest: Manifest = {
    generator: "Project Speed-R extractor",
    formatVersion: 1,
    source: { platform: "ps2", serial: PS2_SERIAL },
    entries: [],
  };

  for (const [i, entry] of entries.entries()) {
    options.onProgress?.(i, entries.length, entry.path);
    const relative = entry.path.toLowerCase().startsWith(ZIP_PREFIX)
      ? entry.path.slice(ZIP_PREFIX.length)
      : entry.path;
    const data = await zip.read(entry);
    const ext = relative.slice(relative.lastIndexOf(".") + 1).toLowerCase();

    if (ext === "nif") {
      const parsed = nif.parseNif(data, { platform: "ps2" });
      const result = await nifToGltf(parsed);
      const path = relative.replace(/\.nif$/i, ".glb");
      await options.write(path, result.glb);
      const item: ManifestEntry = {
        path,
        source: entry.path,
        kind: "model",
        bytes: result.glb.byteLength,
        stats: {
          meshes: result.stats.meshes,
          triangles: result.stats.triangles,
          textures: result.stats.textures,
        },
      };
      if (result.warnings.length) item.warnings = result.warnings;
      manifest.entries.push(item);
    } else {
      // .trk track pieces are also NIF containers, but need the SR* blocks decoded first;
      // they are copied raw until then.
      const kind =
        ext === "xml" || ext === "xds" || ext === "trk" || ext === "rpl"
          ? "data"
          : ext === "lua" || ext === "luc"
            ? "script"
            : "other";
      await options.write(relative, data);
      manifest.entries.push({ path: relative, source: entry.path, kind, bytes: data.byteLength });
    }
  }
  options.onProgress?.(entries.length, entries.length, "");
  return manifest;
}
