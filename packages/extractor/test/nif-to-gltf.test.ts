// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";
import { nif } from "@speed-r/formats";
import { nifToGltf, stripsToTriangles } from "../src/index.ts";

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
    // Textures need UVs, which PS2 files keep in NiPS2GeometryStreamer (not decoded yet).
    const report = await validateBytes(result.glb);
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
  });
});
