// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";
import { nif } from "@speed-r/formats";
import { nifToGltf, srgbToLinear, stripsToTriangles, vertexLighting } from "../src/index.ts";

const TRACK_PIECE = resolve(
  import.meta.dirname,
  "../../../extracted/ps2-raw/zip/ps2_ps2/tracks/t01/geo/fwd_short.nif",
);
const MACH6 = resolve(
  import.meta.dirname,
  "../../../extracted/ps2-raw/zip/ps2_ps2/game/models/v01_mach6/v01gsrp.nif",
);

describe("stripsToTriangles", () => {
  it("alternates winding and drops degenerate triangles", () => {
    const tris = stripsToTriangles([Uint16Array.from([0, 1, 2, 3, 3, 4])]);
    expect([...tris]).toEqual([0, 1, 2, 1, 3, 2]);
  });
});

describe.skipIf(!existsSync(MACH6))("nifToGltf (PS2 game data)", () => {
  it("converts the Mach 6 into a valid glTF file", async () => {
    const result = await nifToGltf(nif.parseNif(readFileSync(MACH6), { platform: "ps2" }));
    expect(result.warnings).toEqual([]);
    expect(result.stats.meshes).toBeGreaterThan(5);
    expect(result.stats.textures).toBeGreaterThan(0); // UVs come from NiPS2GeometryStreamer
    const report = await validateBytes(result.glb);
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
  });

  it.skipIf(!existsSync(TRACK_PIECE))(
    "converts streamed track geometry into a valid glTF file",
    async () => {
      const result = await nifToGltf(nif.parseNif(readFileSync(TRACK_PIECE), { platform: "ps2" }));
      expect(result.stats.triangles).toBeGreaterThan(10_000);
      const report = await validateBytes(result.glb);
      expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
    },
  );
});

describe("vertexLighting", () => {
  const props = (flags?: number) =>
    new Map(
      flags === undefined
        ? []
        : [["NiVertexColorProperty", { type: "NiVertexColorProperty", flags }]],
    );

  it("treats emissive-only lighting with emissive vertex colours as pre-lit", () => {
    expect(vertexLighting(props(1 << 4))).toEqual({ emissiveOnly: true, source: "emissive" });
  });

  it("defaults to lit, with vertex colours as ambient/diffuse", () => {
    expect(vertexLighting(props())).toEqual({ emissiveOnly: false, source: "ambientDiffuse" });
    expect(vertexLighting(props(1 << 3))).toEqual({ emissiveOnly: false, source: "ignore" });
  });

  it("converts sRGB to linear", () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });
});
