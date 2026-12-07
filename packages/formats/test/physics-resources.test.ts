// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePhysicsResources, physicsFileKey } from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

describe("parsePhysicsResources", () => {
  it("reads each entry's name and path, skipping commented-out entries", () => {
    // A made-up list with the file's structure.
    const xml = [
      "<data><resources>",
      "  <SREnvPhysicsObjectResource>",
      "    <name>WATER</name>",
      "    <path>tracks/T09/physics/t09_phx_pond.xds</path>",
      "  </SREnvPhysicsObjectResource>",
      "  <!-- <SREnvPhysicsObjectResource><name>OLD</name><path>x.xds</path></SREnvPhysicsObjectResource> -->",
      "  <SREnvPhysicsObjectResource>",
      "    <name> environment_physics1 </name>",
      "    <path>tracks/T09/physics/t09_phx_ground_hf.xds</path>",
      "  </SREnvPhysicsObjectResource>",
      "</resources></data>",
    ].join("\n");
    expect(parsePhysicsResources(xml)).toEqual([
      { name: "WATER", path: "tracks/T09/physics/t09_phx_pond.xds" },
      { name: "environment_physics1", path: "tracks/T09/physics/t09_phx_ground_hf.xds" },
    ]);
  });

  it("keys physics files by their lower-case name without folders or extensions", () => {
    expect(physicsFileKey("tracks/T03/physics/t03_phx_splash.xds")).toBe("t03_phx_splash");
    expect(physicsFileKey("tracks/t03/physics/T03_phx_Splash.physics.json")).toBe("t03_phx_splash");
  });
});

describe.skipIf(!hasPs2Data)("physics resource lists (PS2 game data)", () => {
  it("lists every physics file of every track exactly once", () => {
    for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const list = parsePhysicsResources(
        readFileSync(join(PS2_DATA, "tracks", t, "physics_resources.xml"), "latin1"),
      );
      const listed = list.map((r) => physicsFileKey(r.path)).sort();
      const files = readdirSync(join(PS2_DATA, "tracks", t, "physics"))
        .map(physicsFileKey)
        .sort();
      expect(listed, t).toEqual(files);
    }
  });
});
