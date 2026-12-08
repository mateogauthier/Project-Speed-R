// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeTrackLayout,
  evaluateSpline,
  layoutPath,
  parseXds,
  type SplinePoint,
  type TrackLayout,
  type TrackPiece,
  type Vec3,
} from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

/** A straight spline from a to b with consistent Hermite tangents. */
function straight(a: Vec3, b: Vec3): SplinePoint[] {
  const tangent = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Vec3;
  const up: Vec3 = [0, 1, 0];
  return [
    { t: 0, position: a, tangent, up },
    { t: 1, position: b, tangent, up },
  ];
}

const piece = (name: string, type: string, ...splines: SplinePoint[][]): TrackPiece => ({
  name,
  type,
  splines,
  profiles: [],
  samples: [],
  jump: false,
});

describe("evaluateSpline", () => {
  it("passes through the control points and interpolates a straight segment", () => {
    const pts = straight([0, 0, 0], [10, 0, 0]);
    expect(evaluateSpline(pts, 0)).toEqual([0, 0, 0]);
    expect(evaluateSpline(pts, 1)).toEqual([10, 0, 0]);
    expect(evaluateSpline(pts, 0.5)[0]).toBeCloseTo(5);
  });
});

describe("layoutPath", () => {
  // A square loop A→B→C→D. C is stored the other way round (its spline runs from the D corner
  // to the B corner) and the join into it is listed reversed. B is a split whose branch 1 leads on.
  const corners: Vec3[] = [
    [0, 0, 0],
    [10, 0, 0],
    [10, 0, 10],
    [0, 0, 10],
  ];
  const track: TrackLayout = {
    source: "test.xml",
    pieces: [
      piece("A", "none", straight(corners[0]!, corners[1]!)),
      piece("B", "split", straight(corners[1]!, [20, 0, 0]), straight(corners[1]!, corners[2]!)),
      piece("C", "none", straight(corners[3]!, corners[2]!)),
      piece("D", "none", straight(corners[3]!, corners[0]!)),
    ],
    joins: [
      { name: "j1", from: { piece: "A", connector: 0 }, to: { piece: "B", connector: 0 } },
      { name: "j2", from: { piece: "C", connector: 0 }, to: { piece: "B", connector: 1 } },
      { name: "j3", from: { piece: "C", connector: 0 }, to: { piece: "D", connector: 0 } },
      { name: "j4", from: { piece: "D", connector: 0 }, to: { piece: "A", connector: 0 } },
    ],
    layouts: [
      {
        name: "short",
        joins: [
          { join: "j1", forward: true },
          { join: "j3", forward: true },
          { join: "j2", forward: false },
          { join: "j4", forward: true },
        ],
      },
    ],
    scenery: [],
  };

  it("orders pieces by the joins and picks splines and directions from the geometry", () => {
    const { steps, maxGap } = layoutPath(track, "short");
    expect(steps).toEqual([
      { piece: "B", spline: 1, forward: true },
      { piece: "C", spline: 0, forward: false },
      { piece: "D", spline: 0, forward: true },
      { piece: "A", spline: 0, forward: true },
    ]);
    expect(maxGap).toBeCloseTo(0);
  });

  it("rejects joins that don't form a single loop", () => {
    const broken = { ...track, layouts: [{ name: "x", joins: [{ join: "j1", forward: true }] }] };
    expect(() => layoutPath(broken, "x")).toThrow(/loop/);
  });
});

describe.skipIf(!hasPs2Data)("track layouts (PS2 game data)", () => {
  it("decodes every track and closes every layout loop", () => {
    for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const track = decodeTrackLayout(parseXds(readFileSync(`${PS2_DATA}/tracks/${t}/${t}.xds`)));
      expect(track.source).toBe(`${t}.xml`);
      expect(track.layouts.map((l) => l.name).sort()).toEqual(["long", "medium", "short"]);
      for (const layout of track.layouts) {
        const { steps, maxGap } = layoutPath(track, layout.name);
        expect(steps.length, `${t} ${layout.name}`).toBe(layout.joins.length);
        expect(maxGap, `${t} ${layout.name}`).toBeLessThan(0.05);
      }
      for (const item of track.scenery) {
        expect(["SPEEDUP", "OBSTACLE", "ADVERTISING", "STREETLIGHT"]).toContain(item.type);
      }
    }
  });

  it("marks the jump pieces, each a single spline across a gap", () => {
    const jumps = ["t01", "t02", "t03", "t04", "t05", "t06"].map((t) => {
      const track = decodeTrackLayout(parseXds(readFileSync(`${PS2_DATA}/tracks/${t}/${t}.xds`)));
      const pieces = track.pieces.filter((p) => p.jump);
      for (const p of pieces) {
        expect(p.type, `${t} ${p.name}`).toBe("none");
        expect(p.splines.length, `${t} ${p.name}`).toBe(1);
      }
      return pieces.length;
    });
    expect(jumps).toEqual([1, 6, 10, 9, 9, 10]);
  });
});
