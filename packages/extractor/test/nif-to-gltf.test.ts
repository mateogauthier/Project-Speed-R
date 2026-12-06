// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";
import { nif } from "@speed-r/formats";
import {
  blendFactors,
  BlendFactor,
  nifToGltf,
  srgbToLinear,
  stripsToTriangles,
  vertexLighting,
} from "../src/index.ts";

const TRACK_PIECE = resolve(
  import.meta.dirname,
  "../../../extracted/ps2-raw/zip/ps2_ps2/tracks/t01/geo/fwd_short.nif",
);
const MACH6 = resolve(
  import.meta.dirname,
  "../../../extracted/ps2-raw/zip/ps2_ps2/game/models/v01_mach6/v01gsrp.nif",
);

const PS2_MODEL = (path: string) =>
  resolve(import.meta.dirname, "../../../extracted/ps2-raw/zip/ps2_ps2", path);
const GRAND_PRIX = PS2_MODEL("tracks/t05/models/t05ggp.nif");

/** The JSON chunk of a GLB. */
function glbJson(glb: Uint8Array): {
  materials: {
    alphaMode?: string;
    pbrMetallicRoughness: { baseColorTexture?: { index: number; texCoord?: number } };
    extras?: { blend?: string; layer?: string; envMap?: { index: number; mapping: string } };
  }[];
  meshes: {
    name?: string;
    primitives: { attributes: Record<string, number>; material: number }[];
  }[];
  nodes: { name?: string; mesh?: number; children?: number[] }[];
  images: { name?: string }[];
  textures: { source: number }[];
} {
  const length = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
}

describe("blendFactors", () => {
  it("reads source and destination factors from NiAlphaProperty flags", () => {
    // blend on, src = SRC_ALPHA (6), dst = ONE (0)
    expect(blendFactors(1 | (6 << 1) | (0 << 5))).toEqual({ src: BlendFactor.SRC_ALPHA, dst: 0 });
    expect(blendFactors(1 | (6 << 1) | (7 << 5)).dst).toBe(BlendFactor.INV_SRC_ALPHA);
  });
});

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

  it("layers the decal and the environment map on the car body", async () => {
    const result = await nifToGltf(nif.parseNif(readFileSync(MACH6), { platform: "ps2" }));
    const json = glbJson(result.glb);
    const meshOf = (name: string) => {
      const node = json.nodes.find((n) => n.name === name)!;
      return json.meshes[json.nodes[node.children![0]!]!.mesh!]!;
    };
    const imageOf = (texture: number) => json.images[json.textures[texture]!.source]!.name;

    // carBody_ref: base pass plus the decal pass, both reflecting the environment map.
    const body = meshOf("carBody_ref");
    expect(body.primitives).toHaveLength(2);
    const [base, decal] = body.primitives.map((p) => json.materials[p.material]!);
    expect(base!.alphaMode).not.toBe("BLEND");
    expect(decal!.alphaMode).toBe("BLEND");
    expect(decal!.extras?.layer).toBe("decal");
    expect(decal!.pbrMetallicRoughness.baseColorTexture?.texCoord).toBe(1);
    expect(imageOf(decal!.pbrMetallicRoughness.baseColorTexture!.index)).toMatch(/Tbdc/);
    expect(body.primitives[0]!.attributes.TEXCOORD_1).toBeDefined();
    for (const m of [base!, decal!]) {
      expect(m.extras?.envMap?.mapping).toBe("sphere");
      expect(imageOf(m.extras!.envMap!.index)).toMatch(/Trf/);
    }

    // carBody isn't in the effect's scope, so it gets no reflection.
    const plain = meshOf("carBody").primitives.map((p) => json.materials[p.material]!);
    expect(plain.every((m) => m.extras?.envMap === undefined)).toBe(true);
  });

  it.skipIf(!existsSync(GRAND_PRIX))("marks additive materials (glows, screens)", async () => {
    const result = await nifToGltf(nif.parseNif(readFileSync(GRAND_PRIX), { platform: "ps2" }));
    const additive = glbJson(result.glb).materials.filter((m) => m.extras?.blend === "additive");
    expect(additive.length).toBeGreaterThan(5);
    expect(additive.every((m) => m.alphaMode === "BLEND")).toBe(true);
    const report = await validateBytes(result.glb);
    expect(report.issues.numErrors).toBe(0);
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
