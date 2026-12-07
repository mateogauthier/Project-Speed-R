// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The runtime form of a road profile (the original's SRTrackProfile, built by `0x0046eca0` and
 * `0x0046e2a0`): the outline's vertices at the finest level of detail with their normals and `u`,
 * and the nine special points the driving code uses (the road edges at 1 and 7, the respawn
 * slots at 2–6). Written from docs/formats/track-profiles.md.
 */

import type { NurbsSpline, Vec2 } from "./xds-profiles.ts";

export interface ProfileVertex {
  /** In profile space: x across the road (along the track frame's row 0), y up. */
  position: Vec2;
  /** Unit outward normal in profile space. */
  normal: Vec2;
  /** Position around the outline: 0 at the start, 1 at the top centre, 2 at the end. */
  u: number;
}

export interface TrackProfile {
  name: string;
  /** The outline closes on itself (first point = last point). */
  closed: boolean;
  /** The finest level of detail (LOD 0). */
  vertices: ProfileVertex[];
  /**
   * The nine special points (`+0x24`): 0 and 8 the lowest-side extremes, 1 and 7 the road's edges
   * (smallest and largest x at the top), 4 the origin (top centre), 2, 3, 5 and 6 on the top
   * surface at −0.7, −0.35, +0.35 and +0.7 of the half-width on their side. Null for a slot point
   * no outline segment spans (the original leaves it at y = −FLT_MAX).
   */
  points: (Vec2 | null)[];
  /** Their unit normals (`+0x28`); up for points 0, 1, 4, 7 and 8 (deduced). */
  normals: Vec2[];
}

/** Profiles with exactly this many points take their `u` from a table (`0x005b84c0`). */
const TABLE_POINTS = 35;
/** Index of the table's last entry (u = 1, the top centre). */
const TABLE_TOP = 17;

/**
 * `u` of control point `i` (0 to 17) of a 35-point profile. The original's 18-entry table
 * (`0x005b84c0`) is i / 16 rounded to three decimals (within 0.002), except that points 4 and 5
 * share a quarter: 4 sits just below it (0.239) and 5 on it.
 */
export function tableU(i: number): number {
  if (i < 4) return i / 16;
  if (i === 4) return 0.239;
  return (i - 1) / 16;
}

/** Other point counts step `u` by 1/17 per control point (`0x005ebf3c`). */
const U_STEP = 1 / 17;
/** Offsets of the slot points across the top, as shares of their side's edge x (`0x00577ca0`). */
const SLOT_SHARES: [index: number, share: number][] = [
  [2, -0.7],
  [3, -0.35],
  [5, 0.35],
  [6, 0.7],
];
const UP: Vec2 = [0, 1];

function normalize(v: Vec2): Vec2 {
  const l = Math.hypot(v[0], v[1]);
  return l > 3e-38 ? [v[0] / l, v[1] / l] : [0, 0];
}

/**
 * Builds a profile's finest level of detail and its special points from its spline.
 * `toleranceDeg` is the LOD's `profile_tangent_variance_deg_lod0` (`roadbuilder_settings.xml`): a
 * control point is dropped when the outline turns less than this there.
 */
export function buildTrackProfile(spline: NurbsSpline, toleranceDeg: number): TrackProfile {
  const p = spline.points;
  const n = p.length;
  const table = n === TABLE_POINTS;
  const cosTolerance = Math.cos((toleranceDeg * Math.PI) / 180);
  const vertices: ProfileVertex[] = [];
  let lastDir: Vec2 = [0, 0];
  let lastNormal: Vec2 = [0, -1];
  let index = 0;
  let rising = true;
  let u = 0;
  for (let i = 0; i < n - 1; i++) {
    const d = normalize([p[i + 1]![0] - p[i]![0], p[i + 1]![1] - p[i]![1]]);
    if (table) u = rising ? tableU(index) : 2 - tableU(index);
    const keep =
      vertices.length === 0 || i === n >> 1 || d[0] * lastDir[0] + d[1] * lastDir[1] < cosTolerance;
    if (keep) {
      // The normal is the average of the two segments' normals at the point; the first point's
      // "previous" normal is straight down.
      const normal: Vec2 = [-d[1], d[0]];
      vertices.push({
        position: [p[i]![0], p[i]![1]],
        normal: normalize([lastNormal[0] + normal[0], lastNormal[1] + normal[1]]),
        u,
      });
      lastNormal = normal;
      lastDir = d;
    }
    if (table) {
      if (rising) {
        index++;
        if (index > TABLE_TOP) {
          index = TABLE_TOP - 1;
          rising = false;
        }
      } else index--;
    } else u += U_STEP;
  }
  const end = p[n - 1]!;
  vertices.push({ position: [end[0], end[1]], normal: lastNormal, u: table ? 2 : u });
  const first = p[0]!;
  return {
    name: spline.name,
    closed: Math.hypot(first[0] - end[0], first[1] - end[1]) < 1e-5,
    vertices,
    ...specialPoints(vertices),
  };
}

/** The nine special points and their normals, from the finest level of detail (`0x0046e2a0`). */
function specialPoints(
  vertices: readonly ProfileVertex[],
): Pick<TrackProfile, "points" | "normals"> {
  const v = vertices.map((x) => x.position);
  const points: (Vec2 | null)[] = new Array<Vec2 | null>(9).fill(null);
  const normals: Vec2[] = Array.from({ length: 9 }, () => [...UP] as Vec2);
  // The highest y on each side, starting from the first vertex's.
  let topLeft = v[0]![1];
  let topRight = v[0]![1];
  for (const [x, y] of v) {
    if (x < 0 && y > topLeft) topLeft = y;
    if (x > 0 && y > topRight) topRight = y;
  }
  // The extremes, each starting from the first vertex.
  let p0 = v[0]!;
  let p1 = v[0]!;
  let p7 = v[0]!;
  let p8 = v[0]!;
  for (const q of v) {
    const [x, y] = q;
    if (x < p1[0] && y >= topLeft) p1 = q;
    if (x > p7[0] && y >= topRight) p7 = q;
    if (x < p0[0] && y < 0) p0 = q;
    if (x > p8[0] && y < 0) p8 = q;
  }
  points[0] = [...p0];
  points[1] = [...p1];
  points[4] = [0, 0];
  points[7] = [...p7];
  points[8] = [...p8];
  // The slot points: the highest crossing of the outline at their x.
  for (const [k, share] of SLOT_SHARES) {
    const x = share * Math.abs((share < 0 ? p1 : p7)[0]);
    let best = -Infinity;
    for (let i = 1; i < v.length; i++) {
      const prev = v[i - 1]!;
      const cur = v[i]!;
      const [lo, hi] = prev[0] < cur[0] ? [prev, cur] : [cur, prev];
      if (!(lo[0] <= x && x <= hi[0])) continue;
      const f = hi[0] - lo[0] > 0 ? (x - lo[0]) / (hi[0] - lo[0]) : 0;
      const y = lo[1] + (hi[1] - lo[1]) * f;
      if (!(y > best)) continue;
      best = y;
      points[k] = [lo[0] + (hi[0] - lo[0]) * f, y];
      normals[k] = normalize([prev[1] - cur[1], cur[0] - prev[0]]);
    }
  }
  return { points, normals };
}

/** The finest level of detail's point at `u` (`0x0046e140`): linear between vertices, the last past the end. */
export function profileAt(profile: TrackProfile, u: number): Vec2 {
  const v = profile.vertices;
  for (let i = 1; i < v.length; i++) {
    const b = v[i]!;
    if (u < b.u) {
      const a = v[i - 1]!;
      const f = (u - a.u) / (b.u - a.u);
      return [
        a.position[0] + (b.position[0] - a.position[0]) * f,
        a.position[1] + (b.position[1] - a.position[1]) * f,
      ];
    }
  }
  const last = v[v.length - 1]!.position;
  return [last[0], last[1]];
}
