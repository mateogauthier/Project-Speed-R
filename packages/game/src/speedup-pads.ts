// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The track's speed-up pads: the layout's SPEEDUP items (`SRTrackAttachedObjectPhysicsSpeedup`).
 * Each item's 25 points are the pad's 5 × 5 grid already placed on the road (5 rows of 5, the
 * rows along the track; about 10 × 5 m), the grid the original builds its pad from
 * (`0x0045e1f0`, N = 5). A car over one gets the pad's push (handling `speedupTime`,
 * docs/executable/vehicle-handling.md#boost). How the original detects the touch isn't confirmed
 * (`0x0045ce30`, `0x0045d1d0`, `0x004d8710`); ours: the car's point over one of the grid's
 * triangles, within PAD_HEIGHT of its plane (each triangle's own normal, so it works on banks,
 * walls and loops). An item that isn't a 5 × 5 grid counts as a line with PAD_RADIUS around it.
 */

import type { TrackLayout, Vec3 } from "@speed-r/formats";

/** The pad grid's size (`0x0045e1f0`: N = 5). */
const GRID = 5;
/** Ours: how far above (or below) a pad's surface (metres) a car's point still counts as on it. */
export const PAD_HEIGHT = 2;
/** Ours: for an item that isn't a grid, how far from its line (metres) still counts as on it. */
export const PAD_RADIUS = 2;
/** Size of the grid cells that index the pads' pieces. */
const CELL = 8;

type Piece =
  { kind: "triangle"; a: Vec3; b: Vec3; c: Vec3 } | { kind: "segment"; a: Vec3; b: Vec3 };

const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p: Vec3, q: Vec3): Vec3 => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
];

/** Whether `p` lies over triangle a-b-c, within PAD_HEIGHT of its plane. */
function overTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): boolean {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  if (n2 === 0) return false;
  const ap = sub(p, a);
  if (Math.abs(dot(ap, n)) / Math.sqrt(n2) > PAD_HEIGHT) return false;
  // Barycentric coordinates of p's projection on the plane.
  const v = dot(cross(ap, ac), n) / n2;
  const w = dot(cross(ab, ap), n) / n2;
  return v >= 0 && w >= 0 && v + w <= 1;
}

/** Whether `p` lies within PAD_RADIUS of segment a-b. */
function nearSegment(p: Vec3, a: Vec3, b: Vec3): boolean {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2)) : 0;
  const q: Vec3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return Math.hypot(...sub(p, q)) <= PAD_RADIUS;
}

export class SpeedupPads {
  private readonly cells = new Map<string, Piece[]>();
  readonly count: number;

  constructor(pads: readonly (readonly Vec3[])[]) {
    this.count = pads.length;
    for (const points of pads) {
      if (points.length === GRID * GRID) {
        for (let r = 0; r < GRID - 1; r++) {
          for (let c = 0; c < GRID - 1; c++) {
            const k = r * GRID + c;
            const [p00, p01, p10, p11] = [k, k + 1, k + GRID, k + GRID + 1].map((i) => points[i]!);
            this.add({ kind: "triangle", a: p00!, b: p10!, c: p01! });
            this.add({ kind: "triangle", a: p01!, b: p10!, c: p11! });
          }
        }
      } else {
        for (let i = 1; i < points.length; i++) {
          this.add({ kind: "segment", a: points[i - 1]!, b: points[i]! });
        }
      }
    }
  }

  private add(piece: Piece): void {
    const pts = piece.kind === "triangle" ? [piece.a, piece.b, piece.c] : [piece.a, piece.b];
    const x0 = Math.floor(Math.min(...pts.map((p) => p[0])) / CELL) - 1;
    const x1 = Math.floor(Math.max(...pts.map((p) => p[0])) / CELL) + 1;
    const z0 = Math.floor(Math.min(...pts.map((p) => p[2])) / CELL) - 1;
    const z1 = Math.floor(Math.max(...pts.map((p) => p[2])) / CELL) + 1;
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const key = `${x},${z}`;
        const list = this.cells.get(key);
        if (list) list.push(piece);
        else this.cells.set(key, [piece]);
      }
    }
  }

  /** The layout's speed-up pads. */
  static fromLayout(layout: TrackLayout): SpeedupPads {
    return new SpeedupPads(
      layout.scenery.filter((s) => s.type === "SPEEDUP" && s.path.length > 1).map((s) => s.path),
    );
  }

  /** Whether a world point lies on a pad. */
  touches(p: Vec3): boolean {
    const list = this.cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[2] / CELL)}`);
    if (!list) return false;
    for (const piece of list) {
      if (
        piece.kind === "triangle"
          ? overTriangle(p, piece.a, piece.b, piece.c)
          : nearSegment(p, piece.a, piece.b)
      ) {
        return true;
      }
    }
    return false;
  }
}
