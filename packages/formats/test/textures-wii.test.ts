// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { decodeBmp, decodeDds, decodeImageFile, decodeTga, nif } from "../src/index.ts";
import { Bytes, hasWiiData, WII_DATA } from "./helpers.ts";

const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [
  ...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4),
];

describe("GX tiled textures", () => {
  it("decodes CMPR tiles: four DXT1 blocks per 8×8 tile, big-endian colours", () => {
    // One 8×8 tile. Block order: top-left, top-right, bottom-left, bottom-right. Each block is
    // solid: c0 is the colour, c1 = 0 (so c0 > c1, four-colour mode) and every index is 0.
    const red = 0xf800;
    const green = 0x07e0;
    const blue = 0x001f;
    const white = 0xffff;
    const block = (c: number) => new Bytes().u8(c >> 8, c, 0, 0, 0, 0, 0, 0).build();
    const src = new Bytes()
      .bytes(block(red))
      .bytes(block(green))
      .bytes(block(blue))
      .bytes(block(white))
      .build();
    const out = nif.decodeCmpr(src, 8, 8);
    const img = { width: 8, data: out };
    expect(px(img, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(img, 7, 0)).toEqual([0, 255, 0, 255]);
    expect(px(img, 0, 7)).toEqual([0, 0, 255, 255]);
    expect(px(img, 7, 7)).toEqual([255, 255, 255, 255]);
  });

  it("reads CMPR indices MSB first", () => {
    // c0 = white, c1 = black, first row indices 0,1,2,3 -> 0b00_01_10_11.
    const src = new Bytes().u8(0xff, 0xff, 0, 0, 0b00011011, 0, 0, 0).build();
    const full = new Uint8Array(32);
    full.set(src);
    const img = { width: 8, data: nif.decodeCmpr(full, 8, 8) };
    expect(px(img, 0, 0)[0]).toBe(255);
    expect(px(img, 1, 0)[0]).toBe(0);
    expect(px(img, 2, 0)[0]).toBe(170);
    expect(px(img, 3, 0)[0]).toBe(85);
  });

  it("untiles C8 in 8×4 tiles", () => {
    // 16×4: two tiles side by side; tile 0 holds 0..31, tile 1 holds 32..63.
    const src = Uint8Array.from({ length: 64 }, (_, i) => i);
    const out = nif.untileC8(src, 16, 4);
    expect(out[0]).toBe(0);
    expect(out[8]).toBe(32); // first pixel of the second tile
    expect(out[16]).toBe(8); // second row of the first tile
  });

  it("decodes RGBA8 tiles: AR pairs then GB pairs", () => {
    const src = new Uint8Array(64);
    src.set([0x80, 0x11], 0); // pixel 0: A, R
    src.set([0x22, 0x33], 32); // pixel 0: G, B
    expect([...nif.decodeRgba8(src, 4, 4).subarray(0, 4)]).toEqual([0x11, 0x22, 0x33, 0x80]);
  });

  it("sizes padded GX textures", () => {
    expect(nif.gxTextureSize("CMPR", 256, 256)).toBe(32768);
    expect(nif.gxTextureSize("CMPR", 1, 1)).toBe(32);
    expect(nif.gxTextureSize("C8", 8, 4)).toBe(32);
  });
});

describe("loose image files", () => {
  it("decodes a bottom-up colour-mapped TGA", () => {
    const tga = new Bytes()
      .u8(0, 1, 1) // no id, colour map, type 1
      .u16(0)
      .u16(2)
      .u8(24) // 2 palette entries, 24-bit
      .u16(0)
      .u16(0)
      .u16(1)
      .u16(2) // 1×2
      .u8(8, 0) // 8-bit, bottom-up
      .u8(0, 0, 255) // entry 0: red (BGR)
      .u8(255, 0, 0) // entry 1: blue
      .u8(0, 1) // bottom row = entry 0, top row = entry 1
      .build();
    const img = decodeTga(tga);
    expect(px(img, 0, 0)).toEqual([0, 0, 255, 255]); // top row: blue
    expect(px(img, 0, 1)).toEqual([255, 0, 0, 255]);
  });

  it("treats a 32-bit TGA whose alpha is all zero as opaque", () => {
    const tga = new Bytes()
      .u8(0, 0, 2)
      .u8(0, 0, 0, 0, 0)
      .u16(0)
      .u16(0)
      .u16(1)
      .u16(1)
      .u8(32, 0x20)
      .u8(10, 20, 30, 0)
      .build();
    expect(px(decodeTga(tga), 0, 0)).toEqual([30, 20, 10, 255]);
  });

  it("decodes DXT1 and masked RGB DDS files", () => {
    const header = (flags: number, fourCc: string, bits: number, masks: number[]) => {
      const b = new Bytes().str("DDS ").u32(124).u32(0).u32(4).u32(4);
      while (b.length < 80) b.u8(0);
      b.u32(flags).str(fourCc.padEnd(4, "\0")).u32(bits);
      for (const m of masks) b.u32(m);
      while (b.length < 128) b.u8(0);
      return b;
    };
    const dxt1 = header(0x4, "DXT1", 0, [0, 0, 0, 0]);
    dxt1.u16(0xf800).u16(0).u32(0); // one solid red block
    expect(px(decodeDds(dxt1.build()), 3, 3)).toEqual([255, 0, 0, 255]);

    const rgba = header(0x41, "", 32, [0xff0000, 0xff00, 0xff, 0xff000000]);
    for (let i = 0; i < 16; i++) rgba.u32(0x80112233);
    expect(px(decodeDds(rgba.build()), 0, 0)).toEqual([0x11, 0x22, 0x33, 0x80]);
  });

  it("decodes an 8-bit BMP", () => {
    const bmp = new Bytes()
      .str("BM")
      .u32(0)
      .u32(0)
      .u32(14 + 40 + 8);
    bmp.u32(40).i32(2).i32(1).u16(1).u16(8).u32(0).u32(0).u32(0).u32(0).u32(2).u32(0);
    bmp.u8(255, 0, 0, 0).u8(0, 255, 0, 0); // palette: blue, green (BGRx)
    bmp.u8(1, 0, 0, 0); // row padded to 4 bytes
    const img = decodeBmp(bmp.build());
    expect(px(img, 0, 0)).toEqual([0, 255, 0, 255]);
    expect(px(img, 1, 0)).toEqual([0, 0, 255, 255]);
  });
});

describe.skipIf(!hasWiiData)("Wii textures (game data)", () => {
  const find = (pattern: string) =>
    execFileSync("find", [WII_DATA, "-iname", pattern], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean);

  it("parses and decodes every embedded texture", () => {
    let decoded = 0;
    for (const path of find("*.nif")) {
      const file = nif.parseNif(readFileSync(path));
      for (const b of file.blocks) {
        if (b.type !== "NiPersistentSrcTextureRendererData") continue;
        expect(nif.isUnknown(b), path).toBe(false);
        const pixels = b as nif.NiPixelData;
        expect(pixels.platform).toBe(nif.PLATFORM_WII);
        // Format 17 is unsupported for now (three bump maps).
        if ((pixels.pixelFormat & 0xffff) > nif.PixelFormat.DXT1) continue;
        const image = nif.decodePixelData(pixels, file.blocks[pixels.palette] as nif.NiPalette);
        expect(image.data.length).toBe(image.width * image.height * 4);
        decoded++;
      }
    }
    expect(decoded).toBeGreaterThan(700);
  });

  it("decodes every loose TGA, DDS and BMP file", () => {
    const files = [...find("*.tga"), ...find("*.dds"), ...find("*.bmp")];
    expect(files.length).toBeGreaterThan(700);
    for (const path of files) {
      const image = decodeImageFile(path, readFileSync(path));
      expect(image.width * image.height, path).toBeGreaterThan(0);
    }
  });
});
