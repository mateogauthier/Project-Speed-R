// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Decoders for the loose image files on the Wii disc: TGA (paletted or true colour, uncompressed),
 * DDS (DXT1 or uncompressed 24/32-bit) and BMP (8-bit paletted). Only the variants the game uses
 * are supported; see docs/formats/wii-textures.md.
 */

import { dxt1Palette } from "./nif/gx-texture.ts";
import type { RgbaImage } from "./png.ts";

/** Decodes a TGA, DDS or BMP file, chosen by the file name's extension. */
export function decodeImageFile(name: string, data: Uint8Array): RgbaImage {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "tga") return decodeTga(data);
  if (ext === "dds") return decodeDds(data);
  if (ext === "bmp") return decodeBmp(data);
  throw new Error(`unsupported image type: ${name}`);
}

const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/**
 * Decodes an uncompressed TGA: colour-mapped (type 1, 8-bit indices) or true colour (type 2,
 * 24/32-bit), BGR(A) order, bottom-up unless the descriptor says top-down. Many of the game's
 * 32-bit files declare zero alpha bits but still carry alpha; it's used unless every alpha byte is
 * zero, in which case the image is opaque.
 */
export function decodeTga(data: Uint8Array): RgbaImage {
  const v = view(data);
  const idLength = data[0]!;
  const colorMapType = data[1]!;
  const imageType = data[2]!;
  const mapFirst = v.getUint16(3, true);
  const mapLength = v.getUint16(5, true);
  const mapBits = data[7]!;
  const width = v.getUint16(12, true);
  const height = v.getUint16(14, true);
  const bits = data[16]!;
  const topDown = (data[17]! & 0x20) !== 0;
  let o = 18 + idLength;

  // Source pixels as BGRA, in file row order.
  const bgra = new Uint8Array(width * height * 4);
  if (imageType === 1 && colorMapType === 1 && bits === 8) {
    const entry = mapBits / 8;
    if (entry !== 3 && entry !== 4) throw new Error(`tga: unsupported palette depth ${mapBits}`);
    const palette = new Uint8Array(256 * 4);
    for (let i = 0; i < mapLength; i++, o += entry) {
      const d = (mapFirst + i) * 4;
      palette[d] = data[o]!;
      palette[d + 1] = data[o + 1]!;
      palette[d + 2] = data[o + 2]!;
      palette[d + 3] = entry === 4 ? data[o + 3]! : 255;
    }
    for (let i = 0; i < width * height; i++) {
      const index = data[o + i]!;
      bgra.set(palette.subarray(index * 4, index * 4 + 4), i * 4);
    }
  } else if (imageType === 2 && (bits === 24 || bits === 32)) {
    const size = bits / 8;
    for (let i = 0; i < width * height; i++, o += size) {
      bgra[i * 4] = data[o]!;
      bgra[i * 4 + 1] = data[o + 1]!;
      bgra[i * 4 + 2] = data[o + 2]!;
      bgra[i * 4 + 3] = size === 4 ? data[o + 3]! : 255;
    }
  } else {
    throw new Error(`tga: unsupported image type ${imageType} (${bits}-bit)`);
  }

  let anyAlpha = false;
  for (let i = 3; i < bgra.length; i += 4) if (bgra[i]) anyAlpha = true;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const s = (srcRow * width + x) * 4;
      const d = (y * width + x) * 4;
      out[d] = bgra[s + 2]!;
      out[d + 1] = bgra[s + 1]!;
      out[d + 2] = bgra[s]!;
      out[d + 3] = anyAlpha ? bgra[s + 3]! : 255;
    }
  }
  return { width, height, data: out };
}

const DDPF_ALPHAPIXELS = 0x1;
const DDPF_FOURCC = 0x4;
const DDPF_RGB = 0x40;

/** Decodes the top mip level of a DDS: DXT1, or uncompressed RGB/RGBA via the channel masks. */
export function decodeDds(data: Uint8Array): RgbaImage {
  const v = view(data);
  if (v.getUint32(0, true) !== 0x20534444) throw new Error("dds: bad magic");
  const height = v.getUint32(12, true);
  const width = v.getUint32(16, true);
  const pfFlags = v.getUint32(80, true);
  const fourCc = String.fromCharCode(...data.subarray(84, 88));
  const src = data.subarray(128);
  if (pfFlags & DDPF_FOURCC) {
    if (fourCc !== "DXT1") throw new Error(`dds: unsupported compression ${fourCc}`);
    return { width, height, data: decodeDxt1(src, width, height) };
  }
  if (!(pfFlags & DDPF_RGB)) throw new Error(`dds: unsupported pixel format flags ${pfFlags}`);
  const bits = v.getUint32(88, true);
  const masks = [92, 96, 100, 104].map((at) => v.getUint32(at, true));
  if (!(pfFlags & DDPF_ALPHAPIXELS)) masks[3] = 0;
  const size = bits / 8;
  if (size !== 3 && size !== 4) throw new Error(`dds: unsupported depth ${bits}`);
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    let px = 0;
    for (let b = 0; b < size; b++) px |= src[i * size + b]! << (8 * b);
    px >>>= 0;
    for (let c = 0; c < 4; c++) {
      const mask = masks[c]!;
      out[i * 4 + c] = mask ? channel(px, mask) : 255;
    }
  }
  return { width, height, data: out };
}

/** Extracts a masked channel and scales it to 0..255. */
function channel(px: number, mask: number): number {
  const shift = Math.clz32(0) - Math.clz32(mask & -mask) - 1;
  const max = mask >>> shift;
  return Math.round((((px & mask) >>> shift) * 255) / max);
}

/** Decodes standard (linear, little-endian) DXT1 blocks to RGBA. */
export function decodeDxt1(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const colors = new Uint8Array(16);
  let o = 0;
  for (let by = 0; by < height; by += 4) {
    for (let bx = 0; bx < width; bx += 4, o += 8) {
      const c0 = src[o]! | (src[o + 1]! << 8);
      const c1 = src[o + 2]! | (src[o + 3]! << 8);
      dxt1Palette(c0, c1, colors);
      for (let y = 0; y < 4; y++) {
        const row = src[o + 4 + y]!;
        for (let x = 0; x < 4; x++) {
          const px = bx + x;
          const py = by + y;
          if (px >= width || py >= height) continue;
          const index = (row >> (x * 2)) & 3;
          out.set(colors.subarray(index * 4, index * 4 + 4), (py * width + px) * 4);
        }
      }
    }
  }
  return out;
}

/** Decodes an uncompressed 8-bit paletted BMP (bottom-up or top-down). */
export function decodeBmp(data: Uint8Array): RgbaImage {
  const v = view(data);
  if (data[0] !== 0x42 || data[1] !== 0x4d) throw new Error("bmp: bad magic");
  const pixelOffset = v.getUint32(10, true);
  const headerSize = v.getUint32(14, true);
  const width = v.getInt32(18, true);
  const rawHeight = v.getInt32(22, true);
  const bits = v.getUint16(28, true);
  const compression = v.getUint32(30, true);
  if (bits !== 8 || compression !== 0) {
    throw new Error(`bmp: unsupported ${bits}-bit image (compression ${compression})`);
  }
  const colors = v.getUint32(46, true) || 256;
  const height = Math.abs(rawHeight);
  const paletteAt = 14 + headerSize;
  const stride = Math.ceil(width / 4) * 4;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = rawHeight < 0 ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const index = Math.min(data[pixelOffset + srcRow * stride + x]!, colors - 1);
      const p = paletteAt + index * 4; // B, G, R, reserved
      const d = (y * width + x) * 4;
      out[d] = data[p + 2]!;
      out[d + 1] = data[p + 1]!;
      out[d + 2] = data[p]!;
      out[d + 3] = 255;
    }
  }
  return { width, height, data: out };
}
