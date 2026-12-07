// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road's cross-section profiles (`game/profile_dictionary.xds`, with the hand-made lower
 * levels of detail in `game/handmade_profile_splines.xds` and `game/handmade_profile_lods.xds`):
 * 2D outlines the game sweeps along each track piece, and from which the driving code takes the
 * road edges and the respawn slots. See docs/formats/track-profiles.md.
 */

import type { XdsFile, XdsMember, XdsObject } from "./xds.ts";

/** A 2D point of a profile (x across the road, y up; z is always 0 in the files). */
export type Vec2 = [number, number];

/** A degree-1 NURBS spline (class 17, 104 bytes): a profile outline. */
export interface NurbsSpline {
  name: string;
  degree: number;
  /** Length of the outline as stored (matches its polyline). */
  length: number;
  /** Control points, x and y (the z the files store is always 0). */
  points: Vec2[];
  weights: number[];
  /** Clamped knot vector, points + degree + 1 values. */
  knots: number[];
  /** Parameter at the end (the last knot). */
  end: number;
}

/** A hand-made lower level of detail for a profile (class 7, 76 bytes). */
export interface HandmadeLod {
  /** Profile it replaces a level of detail of. */
  profile: string;
  /** Level of detail it replaces (1 on the PS2). */
  lod: number;
  /** Spline in `handmade_profile_splines.xds`. */
  spline: string;
  /** `u` of each of the spline's points, 0 to 2 around the outline. */
  u: number[];
}

const latin1 = new TextDecoder("latin1");

function text(raw: Uint8Array, offset: number, length: number): string {
  const b = raw.subarray(offset, offset + length);
  const end = b.indexOf(0);
  return latin1.decode(end < 0 ? b : b.subarray(0, end));
}

function arrays(o: XdsObject): Extract<XdsMember, { kind: "array" }>[] {
  return o.members.filter((m): m is Extract<XdsMember, { kind: "array" }> => m.kind === "array");
}

function view(o: XdsObject): DataView {
  return new DataView(o.raw.buffer, o.raw.byteOffset, o.raw.byteLength);
}

/**
 * Decodes one class-17 NURBS spline. Strict, like the NIF parsers: a wrong struct size, a degree
 * other than 1 or a knot count other than points + degree + 1 means a misread layout.
 */
export function decodeNurbsSpline(o: XdsObject, littleEndian: boolean): NurbsSpline {
  if (o.raw.length !== 104)
    throw new Error(`nurbs spline: expected 104 bytes, got ${o.raw.length}`);
  const v = view(o);
  const name = text(o.raw, 0, 32);
  const degree = v.getUint32(32, littleEndian);
  if (degree !== 1) throw new Error(`nurbs spline ${name}: degree ${degree}, expected 1`);
  const [pointList, weightList, knotList] = arrays(o);
  if (!pointList || !weightList || !knotList) throw new Error(`nurbs spline ${name}: no arrays`);
  const f32 = (e: XdsObject, at = 0) => view(e).getFloat32(at, littleEndian);
  const points = pointList.elements.map((e): Vec2 => {
    if (e.raw.length !== 12)
      throw new Error(`nurbs spline ${name}: point of ${e.raw.length} bytes`);
    return [f32(e, 0), f32(e, 4)];
  });
  const weights = weightList.elements.map((e) => f32(e));
  const knots = knotList.elements.map((e) => f32(e));
  if (knots.length !== points.length + degree + 1) {
    throw new Error(`nurbs spline ${name}: ${knots.length} knots for ${points.length} points`);
  }
  if (weights.length !== points.length) {
    throw new Error(`nurbs spline ${name}: ${weights.length} weights for ${points.length} points`);
  }
  return {
    name,
    degree,
    length: v.getFloat32(40, littleEndian),
    points,
    weights,
    knots,
    end: v.getFloat32(84, littleEndian),
  };
}

/** Every class-17 spline of a file, by name (`profile_dictionary.xds`, `handmade_profile_splines.xds`). */
export function decodeProfileSplines(file: XdsFile): Map<string, NurbsSpline> {
  const le = file.header.littleEndian;
  const out = new Map<string, NurbsSpline>();
  for (const section of file.sections) {
    for (const o of section.objects) {
      const spline = decodeNurbsSpline(o, le);
      out.set(spline.name, spline);
    }
  }
  return out;
}

/** The hand-made LOD records (`handmade_profile_lods.xds`). */
export function decodeHandmadeLods(file: XdsFile): HandmadeLod[] {
  const le = file.header.littleEndian;
  return file.sections.flatMap((section) =>
    section.objects.map((o): HandmadeLod => {
      if (o.raw.length !== 76)
        throw new Error(`handmade lod: expected 76 bytes, got ${o.raw.length}`);
      return {
        profile: text(o.raw, 0, 32),
        lod: view(o).getUint32(32, le),
        spline: text(o.raw, 36, 32),
        u: (arrays(o)[0]?.elements ?? []).map((e) => view(e).getFloat32(0, le)),
      };
    }),
  );
}
