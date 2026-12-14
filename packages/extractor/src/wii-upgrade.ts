// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The Wii upgrade layer: replaces PS2 car models with their Wii versions (which bring their own
 * UVs and textures), and other PS2 textures with the Wii version of the same texture when the Wii
 * one is larger and has the same layout. See docs/formats/wii-textures.md.
 *
 * The input is the Wii game's data archive (`files/wii_wiics.zip`), which the server operator
 * extracts from their own disc with Dolphin; the Wii disc itself is encrypted, and this project
 * never embeds the key.
 */

import { decodeImageFile, nif, type RgbaImage, type ZipArchive } from "@speed-r/formats";

/** Prefix of the game files inside the Wii data archive. */
export const WII_ZIP_PREFIX = "wii_wiics/";

/**
 * Minimum correlation between the PS2 texture and the downscaled Wii texture for the Wii one to be
 * used. Same-named textures are sometimes a different atlas on the Wii (some cars' bodies, track
 * billboards); those score near 0, matching ones above 0.9. Not a game value.
 */
export const LAYOUT_MATCH_THRESHOLD = 0.9;

/** Maximum mean alpha difference (0..255) when the PS2 texture uses transparency. */
export const ALPHA_MATCH_THRESHOLD = 24;

/**
 * PS2 models the layer may replace whole: the player car models (`vNNg<code>p.nif`). Other models
 * keep their PS2 geometry; Wii scenery is built differently (and partly in undecoded
 * `SRWiiDisplayList` blocks).
 */
export const WII_MODEL_PATTERN = /^game\/models\/v\d+_[a-z0-9]+\/v\d+g[a-z0-9]+p\.nif$/i;

/** Why a model kept its PS2 version (or `"upgraded"`). */
export type WiiModelOutcome = "upgraded" | "missing" | "undecodable";

/** Why a PS2 texture kept its PS2 version (or `"upgraded"`). */
export type WiiTextureOutcome =
  "upgraded" | "missing" | "not-larger" | "aspect" | "layout" | "alpha" | "error";

export interface WiiUpgradeLayer {
  /**
   * The Wii replacement for a texture of a PS2 file: embedded in the Wii NIF at the same path, or
   * a loose Wii image file next to it. `nifPath` is relative to the game root (`tracks/t01/x.nif`),
   * `textureName` is the NiSourceTexture file name.
   */
  replace(nifPath: string, textureName: string, ps2: RgbaImage): Promise<RgbaImage | undefined>;
  /**
   * The Wii version of a model, parsed, when it may replace the PS2 one: the path matches
   * {@link WII_MODEL_PATTERN}, the Wii archive has it, and every visible mesh decodes.
   */
  model(nifPath: string): Promise<nif.NifFile | undefined>;
  /** A Wii file's bytes (`path` relative to the game root), if the archive has it. */
  read(path: string): Promise<Uint8Array | undefined>;
  /** Count of texture outcomes so far, for the extraction report. */
  readonly outcomes: Readonly<Record<WiiTextureOutcome, number>>;
  /** Count of model outcomes so far (only for paths matching {@link WII_MODEL_PATTERN}). */
  readonly modelOutcomes: Readonly<Record<WiiModelOutcome, number>>;
}

const LOOSE_EXTENSIONS = ["dds", "tga", "bmp"];

const baseName = (name: string) =>
  name
    .replace(/^.*[\\/]/, "")
    .replace(/\.\w+$/, "")
    .toLowerCase();
const dirName = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** Opens the Wii upgrade layer over the Wii data archive. */
export function wiiUpgradeLayer(zip: ZipArchive): WiiUpgradeLayer {
  const outcomes: Record<WiiTextureOutcome, number> = {
    upgraded: 0,
    missing: 0,
    "not-larger": 0,
    aspect: 0,
    layout: 0,
    alpha: 0,
    error: 0,
  };
  const modelOutcomes: Record<WiiModelOutcome, number> = {
    upgraded: 0,
    missing: 0,
    undecodable: 0,
  };
  // Textures embedded in each Wii NIF, by lower-case base name; parsed on first use.
  const nifTextures = new Map<string, Promise<Map<string, RgbaImage>>>();

  function embedded(nifPath: string): Promise<Map<string, RgbaImage>> {
    const key = nifPath.toLowerCase();
    let found = nifTextures.get(key);
    if (!found) {
      found = (async () => {
        const out = new Map<string, RgbaImage>();
        const entry = zip.find(WII_ZIP_PREFIX + nifPath);
        if (!entry) return out;
        const file = nif.parseNif(await zip.read(entry));
        for (const b of file.blocks) {
          if (b.type !== "NiSourceTexture" || nif.isUnknown(b)) continue;
          const src = b as nif.NiSourceTexture;
          const pixels = file.blocks[src.pixelData];
          if (!src.fileName || !pixels || nif.isUnknown(pixels)) continue;
          const pd = pixels as nif.NiPixelData;
          try {
            const image = nif.decodePixelData(pd, file.blocks[pd.palette] as nif.NiPalette, {
              alphaRange: "full",
            });
            const name = baseName(src.fileName);
            const prev = out.get(name);
            if (!prev || image.width > prev.width) out.set(name, image);
          } catch {
            // Formats without a decoder (bump maps) simply aren't candidates.
          }
        }
        return out;
      })();
      nifTextures.set(key, found);
    }
    return found;
  }

  async function loose(nifPath: string, textureName: string): Promise<RgbaImage | undefined> {
    const dir = dirName(nifPath);
    // A loose file named like the texture, or (for PS2 single-texture NIFs) like the NIF itself.
    for (const name of new Set([baseName(textureName), baseName(nifPath)])) {
      for (const ext of LOOSE_EXTENSIONS) {
        const entry = zip.find(`${WII_ZIP_PREFIX}${dir}${name}.${ext}`);
        if (entry) return decodeImageFile(entry.path, await zip.read(entry));
      }
    }
    return undefined;
  }

  return {
    outcomes,
    modelOutcomes,
    async read(path) {
      const entry = zip.find(WII_ZIP_PREFIX + path);
      return entry ? zip.read(entry) : undefined;
    },
    async model(nifPath) {
      if (!WII_MODEL_PATTERN.test(nifPath)) return undefined;
      // The same path, or else the folder's only player model: the Wii build names Iodyne's
      // models v22gio* inside v21_iodyne (they're the Iodyne: root V21_II, V21 textures).
      const folder = (WII_ZIP_PREFIX + dirName(nifPath)).toLowerCase();
      const siblings = zip.entries.filter((e) => {
        const p = e.path.toLowerCase();
        return dirName(p) === folder && WII_MODEL_PATTERN.test(p.slice(WII_ZIP_PREFIX.length));
      });
      const entry =
        zip.find(WII_ZIP_PREFIX + nifPath) ?? (siblings.length === 1 ? siblings[0] : undefined);
      if (!entry) {
        modelOutcomes.missing++;
        return undefined;
      }
      const file = nif.parseNif(await zip.read(entry));
      if (!visibleGeometryDecodes(file)) {
        modelOutcomes.undecodable++;
        return undefined;
      }
      modelOutcomes.upgraded++;
      return file;
    },
    async replace(nifPath, textureName, ps2) {
      let wii: RgbaImage | undefined;
      try {
        wii = (await embedded(nifPath)).get(baseName(textureName));
        wii ??= await loose(nifPath, textureName);
      } catch {
        outcomes.error++;
        return undefined;
      }
      if (!wii) {
        outcomes.missing++;
        return undefined;
      }
      const verdict = compareLayouts(ps2, wii);
      outcomes[verdict]++;
      if (verdict !== "upgraded") return undefined;
      return opaqueLike(ps2) ? withOpaqueAlpha(wii) : wii;
    },
  };
}

/**
 * True when every mesh that isn't hidden has decodable geometry data. Hidden subtrees (wreck
 * debris on the Wii cars, whose geometry is in `SRWiiDisplayList`) aren't exported anyway.
 */
export function visibleGeometryDecodes(file: nif.NifFile): boolean {
  let ok = true;
  const visit = (ref: nif.Ref) => {
    const b = file.blocks[ref];
    if (!b || nif.isUnknown(b) || !("flags" in b) || (b.flags as number) & nif.AV_FLAG_HIDDEN) {
      return;
    }
    if (b.type === "NiTriStrips" || b.type === "NiTriShape") {
      const data = file.blocks[(b as nif.NiGeometry).data];
      if (!data || nif.isUnknown(data)) ok = false;
    }
    for (const c of (b as Partial<nif.NiNode>).children ?? []) visit(c);
  };
  file.roots.forEach(visit);
  return ok;
}

/**
 * Decides whether `wii` can replace `ps2` on the PS2 geometry: it must be larger, have the same
 * aspect ratio, and, downscaled to the PS2 size, correlate with it (luminance, ignoring pixels the
 * PS2 texture leaves transparent). Brightness and contrast differences don't matter; the Wii art
 * is often punchier. Where the PS2 texture uses transparency, alpha must agree too.
 */
export function compareLayouts(ps2: RgbaImage, wii: RgbaImage): WiiTextureOutcome {
  if (wii.width * wii.height <= ps2.width * ps2.height) return "not-larger";
  if (ps2.width * wii.height !== ps2.height * wii.width) return "aspect";
  const small = downscale(wii, ps2.width, ps2.height);
  const n = ps2.width * ps2.height;
  const a = new Float64Array(n);
  const b = new Float64Array(n);
  const mask = new Uint8Array(n);
  let alphaDiff = 0;
  for (let i = 0; i < n; i++) {
    a[i] = luminance(ps2.data, i);
    b[i] = luminance(small.data, i);
    mask[i] = ps2.data[i * 4 + 3]! >= 128 ? 1 : 0;
    alphaDiff += Math.abs(ps2.data[i * 4 + 3]! - small.data[i * 4 + 3]!);
  }
  if (correlation(a, b, mask) < LAYOUT_MATCH_THRESHOLD) return "layout";
  if (!opaqueLike(ps2) && alphaDiff / n > ALPHA_MATCH_THRESHOLD) return "alpha";
  return "upgraded";
}

const luminance = (d: Uint8Array, i: number) =>
  0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!;

/**
 * Pearson correlation of `a` and `b` over the masked pixels. Two flat images count as matching
 * when their levels are close, since correlation is undefined without variation.
 */
export function correlation(a: Float64Array, b: Float64Array, mask: Uint8Array): number {
  let n = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!mask[i]) continue;
    ma += a[i]!;
    mb += b[i]!;
    n++;
  }
  if (n === 0) return 1; // fully transparent: nothing to compare (alpha is checked separately)
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!mask[i]) continue;
    const da = a[i]! - ma;
    const db = b[i]! - mb;
    ab += da * db;
    aa += da * da;
    bb += db * db;
  }
  const FLAT = n; // variance below 1 level per pixel
  if (aa < FLAT || bb < FLAT) return aa < FLAT && bb < FLAT && Math.abs(ma - mb) < 16 ? 1 : 0;
  return ab / Math.sqrt(aa * bb);
}

/** Box-filters an image down to `width`×`height` (each a divisor-friendly smaller size). */
export function downscale(image: RgbaImage, width: number, height: number): RgbaImage {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * image.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      const sum = [0, 0, 0, 0];
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const s = (yy * image.width + xx) * 4;
          for (let c = 0; c < 4; c++) sum[c]! += image.data[s + c]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) out[(y * width + x) * 4 + c] = Math.round(sum[c]! / count);
    }
  }
  return { width, height, data: out };
}

/** True when the texture has no meaningful transparency. */
function opaqueLike(image: RgbaImage): boolean {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i]! < 250) return false;
  return true;
}

/**
 * The Wii image with alpha forced opaque. Opaque PS2 textures sometimes have Wii versions whose
 * alpha channel holds something else (masks for the Wii's extra material passes), which would
 * otherwise make the surface transparent.
 */
function withOpaqueAlpha(image: RgbaImage): RgbaImage {
  const data = image.data.slice();
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { ...image, data };
}
