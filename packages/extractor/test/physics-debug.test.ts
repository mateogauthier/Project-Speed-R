// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";
import type { PhysicsObject } from "@speed-r/formats";
import { physicsDebugGlb } from "../src/index.ts";

describe("physicsDebugGlb", () => {
  it("writes valid glTF lines for every shape type", async () => {
    const physics: PhysicsObject = {
      name: "test",
      unknownShapes: [],
      shapes: [
        {
          type: "BOX",
          material: "",
          halfExtents: [1, 2, 3],
          rotation: [0.1, 0.2, 0.3],
          position: [0, 0, 0],
        },
        {
          type: "CAPSULE",
          material: "",
          radius: 1,
          height: 4,
          rotation: [0, 0, 0],
          position: [5, 0, 0],
        },
        { type: "SPHERE", material: "", radius: 2, position: [0, 5, 0] },
        {
          type: "CONVEX",
          material: "",
          vertices: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
          ],
          triangles: [[0, 1, 2]],
        },
        {
          type: "HEIGHTFIELD",
          material: "",
          columns: 2,
          rows: 2,
          samples: Int16Array.from([0, 1, 2, 3]),
          sizeX: 10,
          sizeZ: 10,
          heightScale: 1,
          rotation: [0, 0, 0],
          position: [0, 0, 0],
        },
      ],
    };
    const report = await validateBytes(physicsDebugGlb(physics, [1, 0, 0]));
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
  });
});
