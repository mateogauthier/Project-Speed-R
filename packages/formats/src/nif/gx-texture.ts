// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Decoders for the Wii GPU's ("GX") tiled texture layouts, as stored in the Wii NIFs'
 * NiPersistentSrcTextureRendererData blocks (platform 4, tiling 2). See docs/formats/nif.md.
 *
 * GX textures are stored in fixed-size tiles, left to right and top to bottom, with the image
 * padded to whole tiles:
 *   - CMPR (DXT1): 8×8 tiles of four 4×4 DXT1 blocks, big-endian colours, 2-bit indices MSB first.
 *   - C8 (8-bit indices): 8×4 tiles.
 *   - RGBA8: 4×4 tiles of 64 bytes, the 16 AR pairs then the 16 GB pairs.
 */

/** Bytes a GX texture of the given size and format occupies (padded to whole tiles). */
export function gxTextureSize(
  format: "CMPR" | "C8" | "RGBA8",
  width: number,
  height: number,
): number {
  const [tw, th, bytes] =
    format === "CMPR" ? [8, 8, 32] : format === "C8" ? [8, 4, 32] : [4, 4, 64];
  return Math.ceil(width / tw) * Math.ceil(height / th) * bytes;
}

/** Decodes a GX CMPR (DXT1) texture to RGBA. */
export function decodeCmpr(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const colors = new Uint8Array(16);
  let o = 0;
  for (let ty = 0; ty < height; ty += 8) {
    for (let tx = 0; tx < width; tx += 8) {
      for (let sub = 0; sub < 4; sub++, o += 8) {
        const bx = tx + (sub & 1) * 4;
        const by = ty + (sub >> 1) * 4;
        const c0 = (src[o]! << 8) | src[o + 1]!;
        const c1 = (src[o + 2]! << 8) | src[o + 3]!;
        dxt1Palette(c0, c1, colors);
        for (let y = 0; y < 4; y++) {
          const row = src[o + 4 + y]!;
          const py = by + y;
          if (py >= height) continue;
          for (let x = 0; x < 4; x++) {
            const px = bx + x;
            if (px >= width) continue;
            const index = (row >> (6 - x * 2)) & 3;
            out.set(colors.subarray(index * 4, index * 4 + 4), (py * width + px) * 4);
          }
        }
      }
    }
  }
  return out;
}

/** The four DXT1 colours (RGBA) for a block's two RGB565 endpoints. */
export function dxt1Palette(c0: number, c1: number, out: Uint8Array): void {
  const r0 = expand5(c0 >> 11);
  const g0 = expand6((c0 >> 5) & 0x3f);
  const b0 = expand5(c0 & 0x1f);
  const r1 = expand5(c1 >> 11);
  const g1 = expand6((c1 >> 5) & 0x3f);
  const b1 = expand5(c1 & 0x1f);
  out.set([r0, g0, b0, 255, r1, g1, b1, 255]);
  if (c0 > c1) {
    out.set(
      [
        (2 * r0 + r1) / 3,
        (2 * g0 + g1) / 3,
        (2 * b0 + b1) / 3,
        255,
        (r0 + 2 * r1) / 3,
        (g0 + 2 * g1) / 3,
        (b0 + 2 * b1) / 3,
        255,
      ],
      8,
    );
  } else {
    // Three-colour mode: the fourth entry is transparent black.
    out.set([(r0 + r1) / 2, (g0 + g1) / 2, (b0 + b1) / 2, 255, 0, 0, 0, 0], 8);
  }
}

const expand5 = (v: number) => (v << 3) | (v >> 2);
const expand6 = (v: number) => (v << 2) | (v >> 4);

/** Reorders GX C8 (8×4 tiled) indices to linear rows, one index per byte. */
export function untileC8(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  let o = 0;
  for (let ty = 0; ty < height; ty += 4) {
    for (let tx = 0; tx < width; tx += 8) {
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 8; x++, o++) {
          const px = tx + x;
          const py = ty + y;
          if (px < width && py < height) out[py * width + px] = src[o]!;
        }
      }
    }
  }
  return out;
}

/** Decodes a GX RGBA8 (4×4 tiles, AR then GB) texture to RGBA. */
export function decodeRgba8(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  let o = 0;
  for (let ty = 0; ty < height; ty += 4) {
    for (let tx = 0; tx < width; tx += 4, o += 64) {
      for (let i = 0; i < 16; i++) {
        const px = tx + (i & 3);
        const py = ty + (i >> 2);
        if (px >= width || py >= height) continue;
        const d = (py * width + px) * 4;
        out[d + 3] = src[o + i * 2]!;
        out[d] = src[o + i * 2 + 1]!;
        out[d + 1] = src[o + 32 + i * 2]!;
        out[d + 2] = src[o + 32 + i * 2 + 1]!;
      }
    }
  }
  return out;
}
