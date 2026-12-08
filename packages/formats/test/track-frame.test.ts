// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildTrackProfile,
  decodeHandmadeLods,
  decodeProfileSplines,
  decodeTrackLayout,
  eulerRows,
  evaluateAtFraction,
  keyPair,
  parseGameSettings,
  parseXds,
  pieceFrame,
  profileAt,
  rolledFrame,
  sortedKeys,
  splineCursor,
  tableU,
  type NurbsSpline,
  type SplinePoint,
  type TrackProfileKey,
  type Vec2,
  type Vec3,
} from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

const angle = (a: Vec3, b: Vec3) =>
  (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
const close = (a: Vec3, b: Vec3, digits = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

/** A straight spline along −Z from the origin, `length` long, up +Y. */
function straight(length = 100): SplinePoint[] {
  const tangent: Vec3 = [0, 0, -length];
  return [
    { t: 0, position: [0, 0, 0], tangent, up: [0, 1, 0] },
    { t: 1, position: [0, 0, -length], tangent, up: [0, 1, 0] },
  ];
}

const key = (t: number, roll: number, branch = 0, frame: TrackProfileKey["frame"] = null) => ({
  branch,
  t,
  profile: "P",
  roof: null,
  roll,
  frame,
});

describe("the track frame (0x004693d0, 0x004476d0)", () => {
  it("turns the up about the direction by π · roll, towards row 0 (the left)", () => {
    const at = (roll: number) => rolledFrame([0, 0, -1], [0, 1, 0], roll, [0, 0, 0]);
    close(at(0).up, [0, 1, 0]);
    close(at(0).left, [-1, 0, 0]);
    close(at(0).forward, [0, 0, -1]);
    close(at(0.5).up, [-1, 0, 0]);
    close(at(1).up, [0, -1, 0]);
    close(at(1).left, [1, 0, 0]);
  });

  it("blends the roll with a cosine ease between keys, and never wraps it", () => {
    const spline = straight();
    const cursor = splineCursor(spline);
    const piece = { type: "none" };
    const keys = [key(0, 0), key(1, 1)];
    const up = (t: number) => pieceFrame(piece, keys, cursor, 0, t, false).up;
    for (const [t, w] of [
      [0, 0],
      [0.25, (1 - Math.cos(Math.PI / 4)) / 2],
      [0.5, 0.5],
      [1, 1],
    ] as const) {
      const a = Math.PI * w;
      close(up(t), [-Math.sin(a), Math.cos(a), 0]);
    }
    // 0 to 2.2 half-turns: halfway is 1.1, not 0.1.
    const wide = pieceFrame(piece, [key(0, 0), key(1, 2.2)], cursor, 0, 0.5, false).up;
    close(wide, [-Math.sin(1.1 * Math.PI), Math.cos(1.1 * Math.PI), 0]);
  });

  it("returns a key's stored frame at its exact t, and turns it round on a reversed piece", () => {
    const cursor = splineCursor(straight());
    const stored = key(0, 0, 0, { rotation: [0, 0, 0.3], position: [1, 2, 3] });
    const keys = [stored, key(1, 0)];
    const f = pieceFrame({ type: "none" }, keys, cursor, 0, 0, false);
    const rows = eulerRows([0, 0, 0.3]);
    close(f.position, [1, 2, 3]);
    close(f.up, rows.up);
    close(f.left, rows.left);
    // Reversed: the piece's own t is 1 − t; rows 0 and 2 negated, the up kept.
    const r = pieceFrame({ type: "none" }, keys, cursor, 0, 1, true);
    close(r.up, rows.up);
    close(r.left, rows.left.map((v) => -v) as Vec3);
    close(r.forward, rows.forward.map((v) => -v) as Vec3);
    // Between keys, a reversed piece has the same up and the other direction.
    const a = pieceFrame({ type: "none" }, [key(0, 0), key(1, 0.5)], cursor, 0, 0.3, false);
    const b = pieceFrame({ type: "none" }, [key(0, 0), key(1, 0.5)], cursor, 0, 0.7, true);
    close(a.up, b.up);
    close(a.position, b.position);
    close(a.forward, b.forward.map((v) => -v) as Vec3);
  });

  it("shares branch 0's key at t = 0 on a split and at t = 1 on a join", () => {
    const split = sortedKeys({ profiles: [key(0, 0), key(1, 0.2, 0), key(1, 0.4, 1)] });
    expect(keyPair({ type: "split" }, split, 1, 0.5)).toMatchObject({ f: 0.5 });
    expect(keyPair({ type: "split" }, split, 1, 0.5)!.b.roll).toBe(0.4);
    expect(keyPair({ type: "none" }, split, 1, 0.5)).toBeNull();
    const join = sortedKeys({ profiles: [key(0, 0.1, 0), key(0, 0.3, 1), key(1, 0)] });
    expect(keyPair({ type: "join" }, join, 1, 0.5)!.a.roll).toBe(0.3);
    expect(keyPair({ type: "join" }, join, 1, 0.5)!.b.t).toBe(1);
  });

  it("evaluates the spline by its arc length", () => {
    // Uneven tangents: the knot parameter runs faster at the start than the arc length.
    const spline: SplinePoint[] = [
      { t: 0, position: [0, 0, 0], tangent: [0, 0, -180], up: [0, 1, 0] },
      { t: 1, position: [0, 0, -100], tangent: [0, 0, -20], up: [0, 1, 0] },
    ];
    const cursor = splineCursor(spline, { firstChordQuirk: false });
    expect(cursor.length).toBeCloseTo(100, 6);
    // Within a chord the knot parameter is interpolated linearly: close, not exact.
    expect(evaluateAtFraction(cursor, 0.5).position[2]).toBeCloseTo(-50, 0);
    expect(evaluateAtFraction(cursor, 0.25).position[2]).toBeCloseTo(-25, 0);
    // The knot parameter would put the midpoint much further on.
    expect(evaluateAtFraction(cursor, 0.5).position[2]).toBeGreaterThan(-60);
    // The original measures each segment's first chord to A plus an eighth of its scaled
    // tangent, the cubic's linear term alone: on a bend that changes the length.
    const bend: SplinePoint[] = [
      { t: 0, position: [0, 0, 0], tangent: [100, 0, 0], up: [0, 1, 0] },
      { t: 1, position: [0, 0, -100], tangent: [0, 0, -100], up: [0, 1, 0] },
    ];
    const plain = splineCursor(bend, { firstChordQuirk: false }).length;
    expect(Math.abs(splineCursor(bend).length - plain)).toBeGreaterThan(0.01);
  });
});

describe("road profiles (0x0046eca0, 0x0046e2a0)", () => {
  /** A closed 35-point profile: underside centre, round −x to a flat top at y = 0, and back. */
  function closedProfile(halfWidth = 10): NurbsSpline {
    const half: Vec2[] = [
      [0, -2],
      [-6, -2],
      [-halfWidth - 1, -1],
    ];
    for (let i = 3; i <= 17; i++) half.push([-halfWidth + ((i - 3) * halfWidth) / 14, 0]);
    const points = [...half];
    for (let i = 16; i >= 0; i--) points.push([-half[i]![0], half[i]![1]]);
    return { name: "T", degree: 1, length: 0, points, weights: [], knots: [], end: 1 };
  }

  it("keeps the corners and the top centre, with u from the table", () => {
    const p = buildTrackProfile(closedProfile(), 1);
    expect(p.closed).toBe(true);
    // The flat top's inner points are dropped, except its centre (point 17).
    expect(p.vertices.map((v) => v.u)).toEqual([
      0,
      tableU(1),
      tableU(2),
      tableU(3),
      1,
      2 - tableU(3),
      2 - tableU(2),
      2 - tableU(1),
      2,
    ]);
    expect(p.vertices[4]!.position).toEqual([0, 0]);
    close([...p.vertices[4]!.normal, 0], [0, 1, 0]);
    expect(profileAt(p, 0.5 + tableU(3) / 2)[0]).toBeCloseTo(-5, 6);
    expect(tableU(4)).toBeLessThan(tableU(5));
    expect(tableU(17)).toBe(1);
  });

  it("finds the nine special points", () => {
    const p = buildTrackProfile(closedProfile(), 1);
    expect(p.points[1]).toEqual([-10, 0]);
    expect(p.points[7]).toEqual([10, 0]);
    expect(p.points[4]).toEqual([0, 0]);
    expect(p.points[0]![0]).toBe(-11);
    expect(p.points[8]![0]).toBe(11);
    for (const [k, x] of [
      [2, -7],
      [3, -3.5],
      [5, 3.5],
      [6, 7],
    ] as const) {
      expect(p.points[k]![0]).toBeCloseTo(x, 6);
      expect(p.points[k]![1]).toBeCloseTo(0, 6);
      close([...p.normals[k]!, 0], [0, 1, 0]);
    }
  });

  it("leaves a slot point that no segment spans empty", () => {
    const open: NurbsSpline = {
      name: "O",
      degree: 1,
      length: 0,
      points: [
        [11, 0.15],
        [11, 6],
        [10, 7],
      ],
      weights: [],
      knots: [],
      end: 1,
    };
    const p = buildTrackProfile(open, 1);
    expect(p.closed).toBe(false);
    expect(p.points[2]).toBeNull();
  });
});

describe.skipIf(!hasPs2Data)("profiles and the track frame (PS2 game data)", () => {
  const profileFile = (name: string) => parseXds(readFileSync(`${PS2_DATA}/game/${name}`));

  it("decodes every profile spline and hand-made LOD", () => {
    const dictionary = decodeProfileSplines(profileFile("profile_dictionary.xds"));
    const handmade = decodeProfileSplines(profileFile("handmade_profile_splines.xds"));
    expect(dictionary.size).toBeGreaterThan(0);
    expect(handmade.size).toBeGreaterThan(0);
    for (const lod of decodeHandmadeLods(profileFile("handmade_profile_lods.xds"))) {
      expect(dictionary.has(lod.profile), lod.profile).toBe(true);
      expect(handmade.get(lod.spline)?.points.length, lod.spline).toBe(lod.u.length);
    }
    const tolerance = Number(
      parseGameSettings(readFileSync(`${PS2_DATA}/game/roadbuilder_settings.xml`, "latin1"))[
        "profile_tangent_variance_deg_lod0"
      ],
    );
    for (const spline of dictionary.values()) {
      const p = buildTrackProfile(spline, tolerance);
      // Profiles that start at the underside's centre have their top centre at u = 1.
      if (spline.points.length === 35 && spline.points[0]![0] === 0) {
        const top = p.vertices.find((v) => v.u === 1);
        expect(top?.position[0], spline.name).toBe(0);
      }
    }
  });

  it("names a known profile in every key, and rebuilds the stored end frames", () => {
    const dictionary = decodeProfileSplines(profileFile("profile_dictionary.xds"));
    for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const track = decodeTrackLayout(parseXds(readFileSync(`${PS2_DATA}/tracks/${t}/${t}.xds`)));
      for (const piece of track.pieces) {
        for (const k of piece.profiles) {
          expect(dictionary.has(k.profile), `${t} ${piece.name} ${k.profile}`).toBe(true);
          if (k.roof) expect(dictionary.has(k.roof), k.roof).toBe(true);
          // Stored frames only at the piece's ends.
          expect(k.frame !== null, `${t} ${piece.name}`).toBe(k.t === 0 || k.t === 1);
          if (!k.frame) continue;
          const spline = piece.splines[k.branch]!;
          const s = evaluateAtFraction(splineCursor(spline), k.t);
          const rebuilt = rolledFrame(s.tangent, s.up, k.roll, s.position);
          const stored = eulerRows(k.frame.rotation);
          const label = `${t} ${piece.name} t=${k.t}`;
          expect(angle(rebuilt.up, stored.up), label).toBeLessThan(5);
          expect(angle(rebuilt.forward, stored.forward), label).toBeLessThan(5);
          const gap = rebuilt.position.map((v, i) => v - k.frame!.position[i]!);
          expect(Math.hypot(...gap), label).toBeLessThan(0.02);
        }
      }
    }
  });
});
