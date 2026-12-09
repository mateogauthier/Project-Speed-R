// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { modelAssetPath, parseModelResources } from "../src/index.ts";

describe("parseModelResources", () => {
  it("reads the model entries by name and skips textures and commented-out entries", () => {
    const xml = `<resources>
      <MabTextureResourceFile><name>colour</name><path>a\\b.nif</path></MabTextureResourceFile>
      <SRGbClumpFileResource><name>cap</name><path>tracks\\T09\\models\\Cap.nif</path></SRGbClumpFileResource>
      <!-- <SRGbClumpFileResource><name>old</name><path>x.nif</path></SRGbClumpFileResource> -->
      <SRGbObstacleClumpFileResource><name> block </name><path>b.nif</path></SRGbObstacleClumpFileResource>
    </resources>`;
    expect([...parseModelResources(xml)]).toEqual([
      ["cap", "tracks/T09/models/Cap.nif"],
      ["block", "b.nif"],
    ]);
  });

  it("maps a listed NIF to its extracted model", () => {
    expect(modelAssetPath("tracks/T09/models/Cap.nif")).toBe("tracks/t09/models/cap.glb");
  });
});
