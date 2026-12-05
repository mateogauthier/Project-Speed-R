// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import {
  layoutPath,
  polylineLength,
  sampleSpline,
  type SplinePoint,
  type TrackLayout,
  type Vec3,
} from "@speed-r/formats";
import { GltfBuilder } from "./gltf.ts";

/** Sampling density for spline polylines (segments per control-point interval). */
const SEGMENTS = 16;

export interface TrackLayoutJson extends TrackLayout {
  /** Driving order and lap length for each layout variant. */
  paths: Record<string, { steps: ReturnType<typeof layoutPath>["steps"]; length: number }>;
}

/** The decoded layout plus each variant's resolved path and lap length. */
export function trackLayoutJson(track: TrackLayout): TrackLayoutJson {
  const paths: TrackLayoutJson["paths"] = {};
  for (const variant of track.layouts) {
    const { steps } = layoutPath(track, variant.name);
    const length = steps.reduce((sum, step) => {
      const piece = track.pieces.find((p) => p.name === step.piece)!;
      return sum + polylineLength(sampleSpline(piece.splines[step.spline]!, SEGMENTS));
    }, 0);
    paths[variant.name] = { steps, length };
  }
  return { ...track, paths };
}

const COLORS: Record<string, [number, number, number]> = {
  spline: [1, 0.85, 0.1],
  SPEEDUP: [0.1, 1, 0.3],
  OBSTACLE: [1, 0.15, 0.1],
  ADVERTISING: [0.2, 0.5, 1],
  STREETLIGHT: [1, 1, 1],
};

/**
 * Debug geometry for checking the layout against the road: every spline as a yellow line
 * (lifted 1 unit along the road's up vector so it shows above the surface) and every scenery
 * path coloured by type. Open it in the viewer together with the track's geo model.
 */
export function trackLayoutDebugGlb(track: TrackLayout): Uint8Array {
  const positions: number[] = [];
  const colors: number[] = [];
  const line = (points: Vec3[], color: [number, number, number]) => {
    for (let i = 1; i < points.length; i++) {
      for (const p of [points[i - 1]!, points[i]!]) {
        positions.push(...p);
        colors.push(...color, 1);
      }
    }
  };
  for (const piece of track.pieces) {
    for (const spline of piece.splines) line(lifted(spline), COLORS.spline!);
  }
  for (const item of track.scenery) line(item.path, COLORS[item.type] ?? [1, 0, 1]);

  const gltf = new GltfBuilder();
  gltf.useExtension("KHR_materials_unlit");
  gltf.materials.push({
    name: "layout_lines",
    pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 },
    extensions: { KHR_materials_unlit: {} },
  });
  gltf.meshes.push({
    name: "layout",
    primitives: [
      {
        attributes: {
          POSITION: gltf.addFloatAccessor(Float32Array.from(positions), 3, true),
          COLOR_0: gltf.addFloatAccessor(Float32Array.from(colors), 4),
        },
        material: 0,
        mode: 1, // LINES
      },
    ],
  });
  return gltf.toGlb([gltf.addNode({ name: track.source, mesh: 0 })]);
}

/** Samples a spline and lifts each point 1 unit along the interpolated up vector. */
function lifted(points: readonly SplinePoint[]): Vec3[] {
  const samples = sampleSpline(points, SEGMENTS);
  return samples.map((p, i) => {
    const k = Math.min(Math.floor(i / SEGMENTS), points.length - 1);
    const a = points[k]!.up;
    const b = points[Math.min(k + 1, points.length - 1)]!.up;
    const f = (i % SEGMENTS) / SEGMENTS;
    const up = [0, 1, 2].map((j) => a[j]! + (b[j]! - a[j]!) * f);
    const len = Math.hypot(up[0]!, up[1]!, up[2]!) || 1;
    return [p[0] + up[0]! / len, p[1] + up[1]! / len, p[2] + up[2]! / len];
  });
}
