// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nif } from "../src/index.ts";
import { Bytes, hasPs2Data, PS2_DATA } from "./helpers.ts";

/** A minimal 20.3.0.9 NIF: one NiNode named "Root" with no children. */
function buildNif(): Uint8Array {
  const node = new Bytes()
    .i32(0) // name -> string 0
    .u32(0) // extra data
    .i32(-1) // controller
    .u16(0x0e) // flags
    .f32(1)
    .f32(2)
    .f32(3) // translation
    .f32(1)
    .f32(0)
    .f32(0)
    .f32(0)
    .f32(1)
    .f32(0)
    .f32(0)
    .f32(0)
    .f32(1) // rotation
    .f32(1) // scale
    .u32(0) // properties
    .i32(-1) // collision
    .u32(0) // children
    .u32(0) // effects
    .build();
  return new Bytes()
    .str("Gamebryo File Format, Version 20.3.0.9\n")
    .u32(0x14030009)
    .u8(1)
    .u32(0)
    .u32(1)
    .u16(1)
    .u32(6)
    .str("NiNode")
    .u16(0)
    .u32(node.length)
    .u32(1)
    .u32(4)
    .u32(4)
    .str("Root")
    .u32(0)
    .bytes(node)
    .u32(1)
    .i32(0)
    .build();
}

describe("nif", () => {
  it("parses a synthetic file and validates block sizes", () => {
    const file = nif.parseNif(buildNif(), { strict: true });
    expect(file.warnings).toEqual([]);
    expect(file.roots).toEqual([0]);
    const node = file.blocks[0] as nif.NiNode;
    expect(node.type).toBe("NiNode");
    expect(node.name).toBe("Root");
    expect(node.translation).toEqual([1, 2, 3]);
  });

  it("reports a block whose size does not match its parser", () => {
    const bytes = buildNif();
    const view = new DataView(bytes.buffer);
    const sizeOffset = bytes.indexOf(0x4e, 50) + 6 + 2; // after "NiNode" and the type index
    view.setUint32(sizeOffset, view.getUint32(sizeOffset, true) + 4, true);
    expect(() => nif.parseNif(bytes, { strict: true })).toThrow(/NiNode/);
  });
});

describe("nif textures", () => {
  it("reorders 256-colour PS2 palettes (CSM1) and rescales alpha", () => {
    const entries = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) entries.set([i, 0, 0, 0x80], i * 4);
    const rgba = nif.paletteToRgba({ type: "NiPalette", hasAlpha: true, entries }, true, true);
    expect([rgba[8 * 4], rgba[16 * 4], rgba[24 * 4], rgba[40 * 4]]).toEqual([16, 8, 24, 48]);
    expect(rgba[3]).toBe(255);
  });

  it("rescales PS2 alpha on palettes without the PS2-native flag when asked", () => {
    const entries = Uint8Array.from([10, 20, 30, 0x80, 1, 2, 3, 0x40, 4, 5, 6, 0]);
    const rgba = nif.paletteToRgba(
      { type: "NiPalette", hasAlpha: true, entries },
      false,
      true,
      true,
    );
    expect([rgba[3], rgba[7], rgba[11]]).toEqual([255, 128, 0]);
    expect([...rgba.subarray(0, 3)]).toEqual([10, 20, 30]); // no CSM1 reordering, colours kept
  });

  it("leaves generic palettes untouched", () => {
    const entries = Uint8Array.from({ length: 16 * 4 }, (_, i) => i);
    expect(nif.paletteToRgba({ type: "NiPalette", hasAlpha: true, entries }, false, true)).toEqual(
      entries,
    );
  });
});

function* nifFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* nifFiles(path);
    else if (/\.(nif|trk)$/i.test(name)) yield path;
  }
}

describe.skipIf(!hasPs2Data)("nif (PS2 game data)", () => {
  it("parses every known block in every PS2 NIF exactly", () => {
    let files = 0;
    const problems: string[] = [];
    for (const path of nifFiles(PS2_DATA)) {
      files++;
      const file = nif.parseNif(readFileSync(path));
      problems.push(...file.warnings.map((w) => `${path}: ${w}`));
    }
    expect(files).toBeGreaterThan(800);
    expect(problems).toEqual([]);
  });

  it("decodes every PS2 texture", () => {
    let textures = 0;
    let maxUnflaggedAlpha = 0;
    for (const path of nifFiles(PS2_DATA)) {
      const file = nif.parseNif(readFileSync(path), { platform: "ps2" });
      for (const block of file.blocks) {
        if (block.type !== "NiPixelData" || nif.isUnknown(block)) continue;
        const pixels = block as nif.NiPixelData;
        const palette = file.blocks[pixels.palette] as nif.NiPalette | undefined;
        const image = nif.decodePixelData(pixels, palette, { alphaRange: "ps2" });
        expect(image.data.length).toBe(image.width * image.height * 4);
        textures++;
        // Textures without the PS2-native flag still store alpha as 0..0x80.
        if ((pixels.pixelFormat & nif.PS2_NATIVE_FLAG) === 0) {
          const raw =
            (pixels.pixelFormat & 0xffff) === nif.PixelFormat.RGBA
              ? pixels.pixels
              : palette?.entries;
          for (let i = 3; raw && i < raw.length; i += 4)
            maxUnflaggedAlpha = Math.max(maxUnflaggedAlpha, raw[i]!);
        }
      }
    }
    expect(textures).toBe(1202);
    expect(maxUnflaggedAlpha).toBe(0x80);
  });
});
