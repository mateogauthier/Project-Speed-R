// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodePhysics,
  heightfieldPoint,
  parseXds,
  rotationMatrix,
  type HeightfieldShape,
} from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

describe("rotationMatrix", () => {
  it("is orthonormal and applies X, then Y, then Z", () => {
    const m = rotationMatrix([0.3, -0.7, 1.1]);
    const col = (j: number) => [m[j]!, m[3 + j]!, m[6 + j]!];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const dot = col(i).reduce((s, v, k) => s + v * col(j)[k]!, 0);
        expect(dot).toBeCloseTo(i === j ? 1 : 0);
      }
    }
    // A pure Y rotation of 90° turns +X into −Z.
    const y = rotationMatrix([0, Math.PI / 2, 0]);
    expect([y[0], y[3], y[6]].map((v) => Math.round(v!))).toEqual([0, 0, -1]);
  });
});

describe("heightfieldPoint", () => {
  it("places signed samples on a grid from the corner position", () => {
    const hf: HeightfieldShape = {
      type: "HEIGHTFIELD",
      material: "",
      columns: 2,
      rows: 2,
      samples: Int16Array.from([0, 100, -100, 50]),
      sizeX: 10,
      sizeZ: 20,
      heightScale: 0.5,
      rotation: [0, 0, 0],
      position: [1, 2, 3],
    };
    expect(heightfieldPoint(hf, 1, 0)).toEqual([11, 52, 3]);
    expect(heightfieldPoint(hf, 0, 1)).toEqual([1, -48, 23]);
  });

  it("rotates the whole field, position included, about the world origin", () => {
    const hf: HeightfieldShape = {
      type: "HEIGHTFIELD",
      material: "",
      columns: 2,
      rows: 2,
      samples: Int16Array.from([0, 0, 0, 0]),
      sizeX: 10,
      sizeZ: 10,
      heightScale: 1,
      rotation: [0, Math.PI / 2, 0],
      position: [5, 0, 0],
    };
    // Unrotated, the corner sample is at (5, 0, 0); a quarter turn about Y takes +X to −Z.
    expect(heightfieldPoint(hf, 0, 0).map((v) => Math.round(v))).toEqual([0, 0, -5]);
    expect(heightfieldPoint(hf, 1, 0).map((v) => Math.round(v))).toEqual([0, 0, -15]);
  });
});

describe.skipIf(!hasPs2Data)("physics files (PS2 game data)", () => {
  it("decodes every environment physics file with only known shape types", () => {
    const counts = new Map<string, number>();
    for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const dir = join(PS2_DATA, "tracks", t, "physics");
      for (const name of readdirSync(dir)) {
        const physics = decodePhysics(parseXds(readFileSync(join(dir, name))));
        expect(physics.unknownShapes, name).toEqual([]);
        for (const s of physics.shapes) {
          counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
          if (s.type === "HEIGHTFIELD") expect(s.samples.length).toBe(s.rows * s.columns);
          if (s.type === "CONVEX") {
            for (const tri of s.triangles)
              for (const i of tri) expect(i).toBeLessThan(s.vertices.length);
          }
        }
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      BOX: 406,
      CAPSULE: 52,
      SPHERE: 17,
      CONVEX: 15,
      HEIGHTFIELD: 14,
    });
  });
});
