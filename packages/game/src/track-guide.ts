// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import {
  evaluateSpline,
  layoutPath,
  type SplinePoint,
  type TrackLayout,
  type Vec3,
} from "@speed-r/formats";

export interface GuideSample {
  position: Vec3;
  /** Unit driving direction. */
  forward: Vec3;
  /** Unit road up vector (banking, loops). */
  up: Vec3;
  /** Distance from the start of the lap. */
  distance: number;
  /** Index of the layout piece this sample is on, in `TrackGuide.pieces`. */
  piece: number;
}

/** One layout piece of the guide, in driving order. */
export interface GuidePiece {
  name: string;
  /** A jump: the piece spans a gap, and its spline is the guided jump's path. */
  jump: boolean;
  /** Lap distance at which the piece starts, and its length along the guide. */
  start: number;
  length: number;
  /** The piece's spline (the branch the layout uses), and whether it's driven from t = 0 to 1. */
  spline: readonly SplinePoint[];
  forward: boolean;
}

/** A point of a piece's path with its frame. */
export interface PathPoint {
  position: Vec3;
  /** Unit tangent in the driving direction. */
  forward: Vec3;
  /** Unit up, interpolated between the spline's points. */
  up: Vec3;
}

export interface GuideQuery {
  index: number;
  /** Closest point on the driving line. */
  position: Vec3;
  forward: Vec3;
  up: Vec3;
  /** Distance from the queried point to the driving line. */
  offset: number;
  /** Lap distance at the closest point. */
  distance: number;
  /** Position of the closest point between sample `index` (0) and the next one (1). */
  fraction: number;
}

const SEGMENTS = 12;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: Vec3, b: Vec3, f: number): Vec3 => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * The driving line of one layout variant as a closed polyline with up vectors: used to spawn and
 * respawn cars, to pull airborne cars back towards the road and to measure lap progress.
 */
export class TrackGuide {
  readonly samples: GuideSample[];
  readonly length: number;
  /** The layout's pieces in driving order (a single unnamed piece for a guide built from points). */
  readonly pieces: GuidePiece[];

  constructor(samples: GuideSample[], pieces?: Omit<GuidePiece, "start" | "length">[]) {
    if (samples.length < 3) throw new Error("track guide needs at least 3 samples");
    this.samples = samples;
    const last = samples[samples.length - 1]!;
    this.length = last.distance + Math.hypot(...sub(samples[0]!.position, last.position));
    const parts = pieces ?? [{ name: "", jump: false, spline: [], forward: true }];
    const starts = parts.map((_, k) => samples.find((s) => s.piece === k)?.distance ?? 0);
    this.pieces = parts.map((p, k) => {
      const end = k + 1 < parts.length ? starts[k + 1]! : this.length;
      return { ...p, start: starts[k]!, length: end - starts[k]! };
    });
  }

  /** Builds the guide for a layout variant (`short`, `medium`, `long`). */
  static fromLayout(track: TrackLayout, variant: string): TrackGuide {
    const points: { position: Vec3; up: Vec3; piece: number }[] = [];
    const pieces: Omit<GuidePiece, "start" | "length">[] = [];
    for (const step of layoutPath(track, variant).steps) {
      const piece = track.pieces.find((p) => p.name === step.piece);
      const spline = piece?.splines[step.spline];
      if (!spline || spline.length < 2) throw new Error(`guide: missing spline for ${step.piece}`);
      const index = pieces.length;
      pieces.push({ name: step.piece, jump: piece!.jump, spline, forward: step.forward });
      const part: { position: Vec3; up: Vec3; piece: number }[] = [];
      for (let i = 0; i < spline.length - 1; i++) {
        const a = spline[i]!;
        const b = spline[i + 1]!;
        for (let s = 0; s < SEGMENTS; s++) {
          const f = s / SEGMENTS;
          part.push({
            position: evaluateSpline(spline, a.t + (b.t - a.t) * f),
            up: normalize(lerp(a.up, b.up, f)),
            piece: index,
          });
        }
      }
      const end = spline[spline.length - 1]!;
      part.push({ position: [...end.position], up: normalize(end.up), piece: index });
      if (!step.forward) part.reverse();
      // Consecutive pieces share their end points; drop the duplicate (it stays with the
      // previous piece).
      if (
        points.length &&
        Math.hypot(...sub(points[points.length - 1]!.position, part[0]!.position)) < 0.5
      ) {
        part.shift();
      }
      points.push(...part);
    }
    const first = points[0]!;
    const lastPoint = points[points.length - 1]!;
    if (Math.hypot(...sub(first.position, lastPoint.position)) < 0.5) points.pop();
    return TrackGuide.fromPoints(points, pieces);
  }

  /**
   * Builds a guide from a closed loop of points (the last point connects back to the first),
   * optionally split into `pieces` by each point's `piece` index.
   */
  static fromPoints(
    points: readonly { position: Vec3; up: Vec3; piece?: number }[],
    pieces?: Omit<GuidePiece, "start" | "length">[],
  ): TrackGuide {
    let distance = 0;
    return new TrackGuide(
      points.map((p, i) => {
        const next = points[(i + 1) % points.length]!;
        const prev = points[(i - 1 + points.length) % points.length]!;
        if (i > 0) distance += Math.hypot(...sub(p.position, prev.position));
        const forward = normalize(sub(next.position, prev.position));
        // Make up orthogonal to forward.
        const up = normalize(sub(p.up, forward.map((c) => c * dot(p.up, forward)) as Vec3));
        return { position: [...p.position], forward, up, distance, piece: p.piece ?? 0 };
      }),
      pieces,
    );
  }

  /** The piece at lap distance `distance` (wrapped to the lap's length). */
  pieceAt(distance: number): number {
    return this.samples[this.indexAt(distance)]!.piece;
  }

  /**
   * A point of piece `piece`'s own spline at progress `p` (0 at the piece's start in the driving
   * direction, 1 at its end), as the original samples a jump's path (`0x0046a520`, `0x0046a640`):
   * the spline's parameter, reversed with its tangent for a piece driven backwards.
   */
  pathAt(piece: number, p: number): PathPoint {
    const { spline, forward, start, length } = this.pieces[piece]!;
    // A guide built from points has no splines: its own polyline stands in.
    if (spline.length < 2) return this.at(start + p * length);
    const t = Math.max(0, Math.min(1, forward ? p : 1 - p));
    const h = 1e-3;
    const a = evaluateSpline(spline, Math.max(0, t - h));
    const b = evaluateSpline(spline, Math.min(1, t + h));
    const tangent = normalize(forward ? sub(b, a) : sub(a, b));
    // The up of the spline's points, interpolated by the parameter.
    let i = 0;
    while (i < spline.length - 2 && spline[i + 1]!.t < t) i++;
    const s0 = spline[i]!;
    const s1 = spline[i + 1]!;
    const f = s1.t > s0.t ? Math.max(0, Math.min(1, (t - s0.t) / (s1.t - s0.t))) : 0;
    return {
      position: evaluateSpline(spline, t),
      forward: tangent,
      up: normalize(lerp(s0.up, s1.up, f)),
    };
  }

  /** Index of the last sample at or before lap distance `distance` (wrapped). */
  indexAt(distance: number): number {
    const d = ((distance % this.length) + this.length) % this.length;
    let lo = 0;
    let hi = this.samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.samples[mid]!.distance <= d) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The driving line at `distance` from the start of the lap (wrapped to the lap's length). */
  at(distance: number): { position: Vec3; forward: Vec3; up: Vec3 } {
    const n = this.samples.length;
    const d = ((distance % this.length) + this.length) % this.length;
    const lo = this.indexAt(d);
    const a = this.samples[lo]!;
    const b = this.samples[(lo + 1) % n]!;
    const segment = (lo + 1 < n ? b.distance : this.length) - a.distance;
    const f = segment > 0 ? Math.min(1, (d - a.distance) / segment) : 0;
    return {
      position: lerp(a.position, b.position, f),
      forward: normalize(lerp(a.forward, b.forward, f)),
      up: normalize(lerp(a.up, b.up, f)),
    };
  }

  /**
   * Closest point on the driving line. With a `hint` (the previous result's index) only a window
   * around it is searched, which keeps per-frame queries cheap and stable where the track
   * crosses itself.
   */
  nearest(p: Vec3, hint?: number, window = 60): GuideQuery {
    const n = this.samples.length;
    let best = { index: 0, f: 0, d2: Infinity };
    const visit = (i: number) => {
      const a = this.samples[i]!.position;
      const b = this.samples[(i + 1) % n]!.position;
      const ab = sub(b, a);
      const len2 = dot(ab, ab) || 1;
      const f = Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
      const q = lerp(a, b, f);
      const d = sub(p, q);
      const d2 = dot(d, d);
      if (d2 < best.d2) best = { index: i, f, d2 };
    };
    if (hint === undefined) for (let i = 0; i < n; i++) visit(i);
    else for (let k = -window; k <= window; k++) visit((((hint + k) % n) + n) % n);

    const a = this.samples[best.index]!;
    const b = this.samples[(best.index + 1) % n]!;
    const segment = b.distance > a.distance ? b.distance - a.distance : this.length - a.distance;
    return {
      index: best.index,
      position: lerp(a.position, b.position, best.f),
      forward: normalize(lerp(a.forward, b.forward, best.f)),
      up: normalize(lerp(a.up, b.up, best.f)),
      offset: Math.sqrt(best.d2),
      distance: a.distance + segment * best.f,
      fraction: best.f,
    };
  }
}
