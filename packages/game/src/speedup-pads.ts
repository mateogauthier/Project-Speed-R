// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The track's speed-up pads: the layout's SPEEDUP items (`SRTrackAttachedObjectPhysicsSpeedup`),
 * each a strip along the track given by its world points. A car over one gets the pad's push
 * (handling `speedupTime`, docs/executable/vehicle-handling.md#boost). How the original detects
 * the touch isn't read; ours: the car's point within PAD_RADIUS of the strip's line (a cylinder,
 * so it works on banks, walls and loops).
 */

import type { TrackLayout, Vec3 } from "@speed-r/formats";

/**
 * Ours: how far from a strip's line (metres) a car's point still counts as on the pad: the car's
 * height above the road plus half a lane (the pads sit in five lanes across the road).
 */
export const PAD_RADIUS = 2;
/** Size of the grid cells that index the strips' segments. */
const CELL = 8;

interface Segment {
  a: Vec3;
  b: Vec3;
}

export class SpeedupPads {
  private readonly cells = new Map<string, Segment[]>();
  readonly count: number;

  constructor(strips: readonly (readonly Vec3[])[]) {
    this.count = strips.length;
    for (const path of strips) {
      for (let i = 1; i < path.length; i++) {
        const seg = { a: path[i - 1]!, b: path[i]! };
        const x0 = Math.floor(Math.min(seg.a[0], seg.b[0]) / CELL) - 1;
        const x1 = Math.floor(Math.max(seg.a[0], seg.b[0]) / CELL) + 1;
        const z0 = Math.floor(Math.min(seg.a[2], seg.b[2]) / CELL) - 1;
        const z1 = Math.floor(Math.max(seg.a[2], seg.b[2]) / CELL) + 1;
        for (let x = x0; x <= x1; x++) {
          for (let z = z0; z <= z1; z++) {
            const key = `${x},${z}`;
            const list = this.cells.get(key);
            if (list) list.push(seg);
            else this.cells.set(key, [seg]);
          }
        }
      }
    }
  }

  /** The layout's speed-up pads. */
  static fromLayout(layout: TrackLayout): SpeedupPads {
    return new SpeedupPads(
      layout.scenery.filter((s) => s.type === "SPEEDUP" && s.path.length > 1).map((s) => s.path),
    );
  }

  /** Whether a world point lies on a pad: within PAD_RADIUS of a strip's line. */
  touches(p: Vec3): boolean {
    const list = this.cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[2] / CELL)}`);
    if (!list) return false;
    for (const { a, b } of list) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const dz = b[2] - a[2];
      const len2 = dx * dx + dy * dy + dz * dz;
      const t =
        len2 > 0
          ? Math.max(
              0,
              Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / len2),
            )
          : 0;
      const cx = p[0] - (a[0] + dx * t);
      const cy = p[1] - (a[1] + dy * t);
      const cz = p[2] - (a[2] + dz * t);
      if (Math.hypot(cx, cy, cz) <= PAD_RADIUS) return true;
    }
    return false;
  }
}
