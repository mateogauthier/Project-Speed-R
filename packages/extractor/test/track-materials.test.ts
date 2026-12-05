// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";
import { nif } from "@speed-r/formats";
import {
  nifTextureToPng,
  nifToGltf,
  parseTextureResources,
  ROAD_TEXTURE_ROLES,
  trackMaterials,
  type RoadTextureRole,
} from "../src/index.ts";

const PS2 = resolve(import.meta.dirname, "../../../extracted/ps2-raw/zip/ps2_ps2");
const T01 = `${PS2}/tracks/t01`;

describe("parseTextureResources", () => {
  it("lists active texture resources and skips commented-out ones", () => {
    const xml = `<MabResourceSet><resources>
      <MabTextureResourceFile><name>track_colourmap</name><path>tracks/T01/A.nif</path></MabTextureResourceFile>
      <!--MabTextureResourceFile><name>disabled</name><path>tracks/T01/B.nif</path></MabTextureResourceFile-->
      <SRGbClumpFileResource><name>not_a_texture</name><path>x.nif</path></SRGbClumpFileResource>
      <MabTextureResourceFile>
        <name> tunnel_colourmap </name>
        <path>tracks\\T01\\C.nif</path>
        <mipmap>1</mipmap>
      </MabTextureResourceFile>
    </resources></MabResourceSet>`;
    expect([...parseTextureResources(xml)]).toEqual([
      ["track_colourmap", "tracks/T01/A.nif"],
      ["tunnel_colourmap", "tracks/T01/C.nif"],
    ]);
  });
});

describe.skipIf(!existsSync(T01))("trackMaterials (PS2 game data)", () => {
  it("textures every mesh of a track layout and exports valid glTF", async () => {
    const geo = nif.parseNif(readFileSync(`${T01}/geo/fwd_short.nif`), { platform: "ps2" });
    const trk = nif.parseNif(readFileSync(`${T01}/geo/fwd_short.trk`), { platform: "ps2" });
    const resources = parseTextureResources(readFileSync(`${T01}/resources.xml`, "utf8"));
    const textures: Partial<Record<RoadTextureRole, Uint8Array>> = {};
    for (const [role, name] of Object.entries(ROAD_TEXTURE_ROLES) as [RoadTextureRole, string][]) {
      const path = resources.get(name)!.replace(/^tracks\/T01\//i, "");
      const file = nif.parseNif(readFileSync(`${T01}/${path.toLowerCase()}`), { platform: "ps2" });
      textures[role] = (await nifTextureToPng(file))!;
    }

    const materials = trackMaterials(geo, trk, textures, "t01");
    expect(materials.warnings).toEqual([]);
    const result = await nifToGltf(geo, { materialOverride: materials.override });
    expect(result.stats.textures).toBe(3);

    const report = await validateBytes(result.glb);
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
  });
});
