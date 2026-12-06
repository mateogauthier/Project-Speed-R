// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import type { RgbaImage } from "../png.ts";
import type { NiPalette, NiPixelData } from "./blocks.ts";
import { decodeCmpr, decodeRgba8, untileC8 } from "./gx-texture.ts";

/** Base pixel formats (low 16 bits of `pixelFormat`). */
export const PixelFormat = {
  RGB: 0,
  RGBA: 1,
  PAL: 2,
  PALA: 3,
  DXT1: 4,
} as const;

/** `NiPersistentSrcTextureRendererData.platform` of Wii textures (Gamebryo `PlatformID`). */
export const PLATFORM_WII = 4;

/** `tiling` value of textures stored in the Wii GPU's tiled layouts (see gx-texture.ts). */
export const TILING_GX = 2;

/**
 * Bit set in `pixelFormat` on PS2-native textures: GS-swizzled pixels and, for 256 colours, the
 * GS "CSM1" palette ordering. (The PS2 alpha range applies to every PS2 texture, flagged or not;
 * see `DecodeOptions.alphaRange`.)
 */
export const PS2_NATIVE_FLAG = 0x10000;

export interface DecodeOptions {
  /** Mip level to decode (0 = full size). */
  level?: number;
  /**
   * How alpha is stored: `"ps2"` (0..0x80 = transparent..opaque) or `"full"` (0..255). All
   * textures in PS2 files use the PS2 range, including those without `PS2_NATIVE_FLAG`, so pass
   * `"ps2"` for them. Defaults to `"ps2"` for flagged textures and `"full"` otherwise.
   */
  alphaRange?: "ps2" | "full";
}

/** Decodes one mip level of an NiPixelData block to RGBA. */
export function decodePixelData(
  pixels: NiPixelData,
  palette: NiPalette | undefined,
  options: DecodeOptions = {},
): RgbaImage {
  const level = options.level ?? 0;
  const mip = pixels.mipmaps[level];
  if (!mip) throw new Error(`mip level ${level} not present`);
  const { width, height } = mip;
  const out = new Uint8Array(width * height * 4);
  const src = pixels.pixels.subarray(mip.offset);
  const base = pixels.pixelFormat & 0xffff;
  const ps2 = (pixels.pixelFormat & PS2_NATIVE_FLAG) !== 0;
  const ps2Alphas = (options.alphaRange ?? (ps2 ? "ps2" : "full")) === "ps2";
  const gx = pixels.platform === PLATFORM_WII && pixels.tiling === TILING_GX;

  switch (base) {
    case PixelFormat.PAL:
    case PixelFormat.PALA: {
      if (!palette) throw new Error("paletted texture without a palette");
      const colors = paletteToRgba(palette, ps2, base === PixelFormat.PALA, ps2Alphas);
      const bits = pixels.bitsPerPixel;
      let indices: Uint8Array; // one index per byte
      if (bits === 8)
        indices = ps2 ? unswizzle8(src, width, height) : gx ? untileC8(src, width, height) : src;
      else if (bits === 4)
        indices = ps2 ? unswizzle4(src, width, height) : unpack4(src, width * height);
      else throw new Error(`unsupported palette depth ${bits}`);
      for (let i = 0; i < width * height; i++) {
        const index = indices[i]!;
        out.set(colors.subarray(index * 4, index * 4 + 4), i * 4);
      }
      break;
    }
    case PixelFormat.RGB:
      for (let i = 0; i < width * height; i++) {
        out[i * 4] = src[i * 3]!;
        out[i * 4 + 1] = src[i * 3 + 1]!;
        out[i * 4 + 2] = src[i * 3 + 2]!;
        out[i * 4 + 3] = 255;
      }
      break;
    case PixelFormat.RGBA:
      if (gx) {
        out.set(decodeRgba8(src, width, height));
        break;
      }
      out.set(src.subarray(0, width * height * 4));
      if (ps2Alphas) for (let i = 3; i < out.length; i += 4) out[i] = ps2Alpha(out[i]!);
      break;
    case PixelFormat.DXT1:
      if (!gx) throw new Error("DXT1 is only supported in the Wii (GX) layout");
      out.set(decodeCmpr(src, width, height));
      break;
    default:
      throw new Error(`unsupported pixel format ${pixels.pixelFormat.toString(16)}`);
  }
  return { width, height, data: out };
}

/**
 * Expands a palette to RGBA entries, undoing the CSM1 ordering (`ps2`) and the PS2 alpha range
 * (`ps2Alphas`, which defaults to `ps2`).
 */
export function paletteToRgba(
  palette: NiPalette,
  ps2: boolean,
  useAlpha: boolean,
  ps2Alphas = ps2,
): Uint8Array {
  const count = palette.entries.length / 4;
  const out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const src = ps2 && count === 256 ? csm1(i) : i;
    const s = src * 4;
    out[i * 4] = palette.entries[s]!;
    out[i * 4 + 1] = palette.entries[s + 1]!;
    out[i * 4 + 2] = palette.entries[s + 2]!;
    const a = palette.entries[s + 3]!;
    out[i * 4 + 3] = !useAlpha ? 255 : ps2Alphas ? ps2Alpha(a) : a;
  }
  return out;
}

/**
 * Reorders 8-bit indices from the PS2 GS PSMT8 memory layout to linear rows. The GS stores 8-bit
 * textures in 16×16 blocks whose columns interleave pairs of rows.
 */
export function unswizzle8(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const blockLocation = (y & ~0xf) * width + (x & ~0xf) * 2;
      const swapSelector = (((y + 2) >> 2) & 1) * 4;
      const posY = (((y & ~3) >> 1) + (y & 1)) & 7;
      const columnLocation = posY * width * 2 + ((x + swapSelector) & 7) * 4;
      const byteNum = ((y >> 1) & 1) + ((x >> 2) & 2);
      out[y * width + x] = src[blockLocation + columnLocation + byteNum]!;
    }
  }
  return out;
}

/**
 * Reorders PS2-native 4-bit textures. In these files the nibbles are already in 8-bit GS order:
 * unpacking them linearly and applying the PSMT8 unswizzle gives linear rows (verified visually).
 */
export function unswizzle4(src: Uint8Array, width: number, height: number): Uint8Array {
  return unswizzle8(unpack4(src, width * height), width, height);
}

/** Expands packed 4-bit indices (low nibble first) to one index per byte. */
function unpack4(src: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = (src[i >> 1]! >> ((i & 1) * 4)) & 0xf;
  return out;
}

/** PS2 GS CSM1 CLUT layout: within each block of 32 entries, entries 8-15 and 16-23 swap. */
function csm1(i: number): number {
  const block = i & 0x18;
  if (block === 0x08) return i + 8;
  if (block === 0x10) return i - 8;
  return i;
}

/** Maps PS2 alpha (0..0x80 = transparent..opaque) to 0..255. */
function ps2Alpha(a: number): number {
  return Math.min(255, a * 2);
}
