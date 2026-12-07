// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { evaluateSpline, layoutPath, type TrackLayout, type Vec3 } from "@speed-r/formats";

export interface GuideSample {
  position: Vec3;
  /** Unit driving direction. */
  forward: Vec3;
  /** Unit road up vector (banking, loops). */
  up: Vec3;
  /** Distance from the start of the lap. */
  distance: number;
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

  constructor(samples: GuideSample[]) {
    if (samples.length < 3) throw new Error("track guide needs at least 3 samples");
    this.samples = samples;
    const last = samples[samples.length - 1]!;
    this.length = last.distance + Math.hypot(...sub(samples[0]!.position, last.position));
  }

  /** Builds the guide for a layout variant (`short`, `medium`, `long`). */
  static fromLayout(track: TrackLayout, variant: string): TrackGuide {
    const points: { position: Vec3; up: Vec3 }[] = [];
    for (const step of layoutPath(track, variant).steps) {
      const piece = track.pieces.find((p) => p.name === step.piece);
      const spline = piece?.splines[step.spline];
      if (!spline || spline.length < 2) throw new Error(`guide: missing spline for ${step.piece}`);
      const part: { position: Vec3; up: Vec3 }[] = [];
      for (let i = 0; i < spline.length - 1; i++) {
        const a = spline[i]!;
        const b = spline[i + 1]!;
        for (let s = 0; s < SEGMENTS; s++) {
          const f = s / SEGMENTS;
          part.push({
            position: evaluateSpline(spline, a.t + (b.t - a.t) * f),
            up: normalize(lerp(a.up, b.up, f)),
          });
        }
      }
      const end = spline[spline.length - 1]!;
      part.push({ position: [...end.position], up: normalize(end.up) });
      if (!step.forward) part.reverse();
      // Consecutive pieces share their end points; drop the duplicate.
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
    return TrackGuide.fromPoints(points);
  }

  /** Builds a guide from a closed loop of points (the last point connects back to the first). */
  static fromPoints(points: readonly { position: Vec3; up: Vec3 }[]): TrackGuide {
    let distance = 0;
    return new TrackGuide(
      points.map((p, i) => {
        const next = points[(i + 1) % points.length]!;
        const prev = points[(i - 1 + points.length) % points.length]!;
        if (i > 0) distance += Math.hypot(...sub(p.position, prev.position));
        const forward = normalize(sub(next.position, prev.position));
        // Make up orthogonal to forward.
        const up = normalize(sub(p.up, forward.map((c) => c * dot(p.up, forward)) as Vec3));
        return { position: [...p.position], forward, up, distance };
      }),
    );
  }

  /** The driving line at `distance` from the start of the lap (wrapped to the lap's length). */
  at(distance: number): { position: Vec3; forward: Vec3; up: Vec3 } {
    const n = this.samples.length;
    const d = ((distance % this.length) + this.length) % this.length;
    // Last sample at or before `d`.
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.samples[mid]!.distance <= d) lo = mid;
      else hi = mid - 1;
    }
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
