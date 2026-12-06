// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { nif, openZip, type RgbaImage } from "@speed-r/formats";
import { fileSource } from "../src/node-source.ts";
import { nifToGltf } from "../src/nif-to-gltf.ts";
import {
  compareLayouts,
  downscale,
  visibleGeometryDecodes,
  WII_MODEL_PATTERN,
  wiiUpgradeLayer,
} from "../src/wii-upgrade.ts";

/** A w×h image whose pixels come from `f(x, y)` (RGBA). */
function image(w: number, h: number, f: (x: number, y: number) => number[]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}

/** A pattern with structure at every scale, sampled in 0..1 coordinates. */
const pattern = (u: number, v: number) => {
  const l = Math.round(127 + 60 * Math.sin(u * 9) + 60 * Math.cos(v * 13 + u * 4));
  return [l, l, l, 255];
};

describe("compareLayouts", () => {
  const ps2 = image(16, 16, (x, y) => pattern(x / 16, y / 16));

  it("accepts a larger image of the same layout, even with different contrast", () => {
    const wii = image(64, 64, (x, y) =>
      pattern(x / 64, y / 64).map((c, i) => (i < 3 ? c / 2 + 40 : c)),
    );
    expect(compareLayouts(ps2, wii)).toBe("upgraded");
  });

  it("rejects a different layout", () => {
    const wii = image(64, 64, (x, y) => pattern(y / 64, 1 - x / 64));
    expect(compareLayouts(ps2, wii)).toBe("layout");
  });

  it("rejects a different aspect ratio or a texture that isn't larger", () => {
    expect(
      compareLayouts(
        ps2,
        image(64, 32, (x, y) => pattern(x / 64, y / 32)),
      ),
    ).toBe("aspect");
    expect(
      compareLayouts(
        ps2,
        image(16, 16, (x, y) => pattern(x / 16, y / 16)),
      ),
    ).toBe("not-larger");
  });

  it("ignores colours under the PS2 texture's transparent pixels, but checks alpha", () => {
    const decal = image(16, 16, (x, y) => (x < 8 ? pattern(x / 16, y / 16) : [0, 0, 0, 0]));
    const sameAlpha = image(64, 64, (x, y) =>
      x < 32 ? pattern(x / 64, y / 64) : [255, 255, 255, 0],
    );
    expect(compareLayouts(decal, sameAlpha)).toBe("upgraded");
    const opaque = image(64, 64, (x, y) => pattern(x / 64, y / 64));
    expect(compareLayouts(decal, opaque)).toBe("alpha");
  });
});

describe("downscale", () => {
  it("averages each block", () => {
    const img = image(2, 2, (x, y) => [x * 100, y * 100, 0, 255]);
    expect([...downscale(img, 1, 1).data]).toEqual([50, 50, 0, 255]);
  });
});

const ROOT = resolve(import.meta.dirname, "../../..");
const WII_ZIP = resolve(ROOT, "extracted/wii-raw/DATA/files/wii_wiics.zip");
const PS2 = resolve(ROOT, "extracted/ps2-raw/zip/ps2_ps2");

describe.skipIf(!existsSync(WII_ZIP) || !existsSync(PS2))("wiiUpgradeLayer (game data)", () => {
  /** The first texture of a PS2 NIF with the given file name, decoded. */
  function ps2Texture(path: string, name: string): RgbaImage {
    const file = nif.parseNif(readFileSync(resolve(PS2, path)), { platform: "ps2" });
    const src = file.blocks.find(
      (b) => b.type === "NiSourceTexture" && (b as nif.NiSourceTexture).fileName === name,
    ) as nif.NiSourceTexture;
    const pixels = file.blocks[src.pixelData] as nif.NiPixelData;
    return nif.decodePixelData(pixels, file.blocks[pixels.palette] as nif.NiPalette, {
      alphaRange: "ps2",
    });
  }

  it("upgrades a car body with the same layout and keeps one that was redrawn", async () => {
    const source = await fileSource(WII_ZIP);
    try {
      const layer = wiiUpgradeLayer(await openZip(source));
      const rx = "game/models/v02_racerx/v02grxp.nif";
      const body = await layer.replace(rx, "V02Tbs1.png", ps2Texture(rx, "V02Tbs1.png"));
      expect(body?.width).toBe(512);
      expect(body!.data.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true); // opaque kept

      // Delilah's low-detail ("a") model texture is a different atlas on the Wii.
      const delilah = "game/models/v19_delilah/v19gdha.nif";
      const tex = ps2Texture(delilah, "V19Tbs1.png");
      expect(await layer.replace(delilah, "V19Tbs1.png", tex)).toBeUndefined();

      // The Wii road textures are smaller than the PS2's.
      const road = "tracks/t01/t01ttrk1_colr.nif";
      expect(
        await layer.replace(road, "T01TTRK1_colr.png", ps2Texture(road, "T01TTRK1_colr.png")),
      ).toBeUndefined();
      expect(layer.outcomes).toMatchObject({ upgraded: 1, layout: 1, "not-larger": 1 });
    } finally {
      await source.close();
    }
  });
  it("swaps in the Wii player car models, with gloss and glow maps", async () => {
    const source = await fileSource(WII_ZIP);
    try {
      const layer = wiiUpgradeLayer(await openZip(source));
      const rx = await layer.model("game/models/v02_racerx/v02grxp.nif");
      expect(rx).toBeDefined();
      expect(visibleGeometryDecodes(rx!)).toBe(true);
      // Only player models are swapped, and Sweet Tooth has no Wii model at all.
      expect(await layer.model("game/models/v02_racerx/v02grxa.nif")).toBeUndefined();
      expect(await layer.model("game/models/v24_sweettooth/v24gstp.nif")).toBeUndefined();
      // The Wii build names Iodyne's files v22gio*.nif, inside v21_iodyne.
      expect(await layer.model("game/models/v21_iodyne/v21giop.nif")).toBeDefined();
      expect(layer.modelOutcomes).toMatchObject({ upgraded: 2, missing: 1 });

      const result = await nifToGltf(rx!);
      const json = JSON.parse(
        new TextDecoder().decode(
          result.glb.subarray(
            20,
            20 + new DataView(result.glb.buffer, result.glb.byteOffset).getUint32(12, true),
          ),
        ),
      ) as { materials: { emissiveTexture?: unknown; extras?: { envMap?: { mask?: unknown } } }[] };
      expect(json.materials.some((m) => m.extras?.envMap?.mask)).toBe(true);
      expect(json.materials.some((m) => m.emissiveTexture)).toBe(true);
      expect(result.warnings).toEqual([]);
    } finally {
      await source.close();
    }
  });

  it("parses every Wii player car model without warnings", async () => {
    const source = await fileSource(WII_ZIP);
    try {
      const zip = await openZip(source);
      const models = zip.entries.filter((e) =>
        WII_MODEL_PATTERN.test(e.path.slice("wii_wiics/".length)),
      );
      expect(models.length).toBe(24); // 23 cars plus v99_driverball
      for (const entry of models) {
        const file = nif.parseNif(await zip.read(entry));
        expect(file.warnings, entry.path).toEqual([]);
      }
    } finally {
      await source.close();
    }
  });
});
