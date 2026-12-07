// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import {
  layoutPath,
  pieceFrame,
  sortedKeys,
  splineCursor,
  type SplineCursor,
  type SplinePoint,
  type TrackLayout,
  type TrackProfile,
  type TrackProfileKey,
  type Vec3,
} from "@speed-r/formats";

export interface GuideSample {
  position: Vec3;
  /** Unit driving direction. */
  forward: Vec3;
  /** Unit up of the track frame: the spline's up turned by the profile keys' roll. */
  up: Vec3;
  /** Distance from the start of the lap. */
  distance: number;
  /** Index of the layout piece this sample is on, in `TrackGuide.pieces`. */
  piece: number;
}

/** What the original's track frame needs of a piece (docs/executable/track-frame.md). */
export interface PieceFrameData {
  /** The piece's type: split and join pieces share keys between branches. */
  type: string;
  /** The spline (branch) the layout drives. */
  branch: number;
  /** The piece's profile keys in t order. */
  keys: readonly TrackProfileKey[];
  /** The branch's spline prepared for arc-length evaluation. */
  cursor: SplineCursor;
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
  /** The piece's track-frame data; absent on a guide built from points. */
  frame?: PieceFrameData;
}

/**
 * A piece as given to the guide: optionally with the sample indices of its t = 0 and t = 1 points
 * (`last` may be the sample count: the lap's end). By default a piece runs from its first sample
 * to the next piece's first sample.
 */
export type GuidePieceInput = Omit<GuidePiece, "start" | "length"> & {
  first?: number;
  last?: number;
};

/** A point of the track with the original's full frame. */
export interface GuideFrame {
  position: Vec3;
  /** Unit driving direction. */
  forward: Vec3;
  /** Unit rolled up. */
  up: Vec3;
  /** Unit up × forward: the track's left (the original frame's row 0). */
  left: Vec3;
}

/** Where a lap distance falls: the layout piece and the driving fraction along it (0..1). */
export interface GuidePlace {
  piece: number;
  t: number;
}

/** A point of a piece's path with its frame. */
export interface PathPoint {
  position: Vec3;
  /** Unit tangent in the driving direction. */
  forward: Vec3;
  /** Unit up of the track frame. */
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

/** Guide samples per control interval of a piece's spline (ours), spaced by arc length. */
const SEGMENTS = 12;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const lerp = (a: Vec3, b: Vec3, f: number): Vec3 => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** The original's frame of a piece at driving fraction `t` (`0x004693d0`). */
function frameOf(frame: PieceFrameData, t: number, reversed: boolean): GuideFrame {
  const rows = pieceFrame(frame, frame.keys, frame.cursor, frame.branch, t, reversed);
  return { position: rows.position, forward: rows.forward, up: rows.up, left: rows.left };
}

/**
 * The driving line of one layout variant as a closed polyline with up vectors: used to spawn and
 * respawn cars, to pull airborne cars back towards the road and to measure lap progress. Built
 * from a layout, it also gives the original's track frame at any distance (`frameAt`).
 */
export class TrackGuide {
  readonly samples: GuideSample[];
  readonly length: number;
  /** The layout's pieces in driving order (a single unnamed piece for a guide built from points). */
  readonly pieces: GuidePiece[];
  /** The road profiles by name (`game/profiles.json`), when the guide was given them. */
  readonly profiles?: ReadonlyMap<string, TrackProfile>;

  constructor(
    samples: GuideSample[],
    pieces?: GuidePieceInput[],
    profiles?: ReadonlyMap<string, TrackProfile>,
  ) {
    if (samples.length < 3) throw new Error("track guide needs at least 3 samples");
    this.samples = samples;
    const last = samples[samples.length - 1]!;
    this.length = last.distance + Math.hypot(...sub(samples[0]!.position, last.position));
    const parts: GuidePieceInput[] = pieces ?? [
      { name: "", jump: false, spline: [], forward: true },
    ];
    const distanceOf = (i: number) => (i < samples.length ? samples[i]!.distance : this.length);
    const firsts = parts.map((p, k) => {
      const i = p.first ?? samples.findIndex((s) => s.piece === k);
      return i < 0 ? 0 : distanceOf(i);
    });
    this.pieces = parts.map(({ first: _first, last, ...p }, k) => {
      const end =
        last !== undefined ? distanceOf(last) : k + 1 < parts.length ? firsts[k + 1]! : this.length;
      const start = firsts[k]!;
      // A piece given with its spline but no keys still has the spline's frame, without roll.
      const frame =
        p.frame ??
        (p.spline.length >= 2
          ? { type: "none", branch: 0, keys: [], cursor: splineCursor(p.spline) }
          : undefined);
      return { ...p, start, length: end - start, ...(frame && { frame }) };
    });
    if (profiles) this.profiles = profiles;
  }

  /**
   * Builds the guide for a layout variant (`short`, `medium`, `long`), sampled from the original's
   * track frame (docs/executable/track-frame.md): points along each spline by arc length, with the
   * spline's up turned by the roll of the piece's profile keys. `profiles` (by name, from
   * `game/profiles.json`) gives the road's cross-sections to the edge code and the respawn.
   */
  static fromLayout(
    track: TrackLayout,
    variant: string,
    profiles?: ReadonlyMap<string, TrackProfile> | Record<string, TrackProfile>,
  ): TrackGuide {
    const points: { position: Vec3; up: Vec3; forward: Vec3; piece: number }[] = [];
    const pieces: GuidePieceInput[] = [];
    for (const step of layoutPath(track, variant).steps) {
      const piece = track.pieces.find((p) => p.name === step.piece);
      const spline = piece?.splines[step.spline];
      if (!spline || spline.length < 2) throw new Error(`guide: missing spline for ${step.piece}`);
      const index = pieces.length;
      const frame: PieceFrameData = {
        type: piece!.type,
        branch: step.spline,
        keys: sortedKeys(piece!),
        cursor: splineCursor(spline),
      };
      const input: GuidePieceInput = {
        name: step.piece,
        jump: piece!.jump,
        spline,
        forward: step.forward,
        frame,
      };
      pieces.push(input);
      const n = SEGMENTS * (spline.length - 1);
      const part: { position: Vec3; up: Vec3; forward: Vec3; piece: number }[] = [];
      for (let i = 0; i <= n; i++) {
        const f = frameOf(frame, i / n, !step.forward);
        part.push({ position: f.position, up: f.up, forward: f.forward, piece: index });
      }
      // Consecutive pieces share their end points; drop the duplicate (it stays with the
      // previous piece, and this piece's t = 0 is that sample).
      input.first = points.length;
      if (
        points.length &&
        Math.hypot(...sub(points[points.length - 1]!.position, part[0]!.position)) < 0.5
      ) {
        part.shift();
        input.first--;
      }
      points.push(...part);
      input.last = points.length - 1;
    }
    const first = points[0]!;
    const lastPoint = points[points.length - 1]!;
    if (Math.hypot(...sub(first.position, lastPoint.position)) < 0.5) {
      // The lap closes on the first piece's t = 0: the last piece ends at the lap's end.
      points.pop();
      pieces[pieces.length - 1]!.last = points.length;
    }
    const byName =
      profiles instanceof Map
        ? profiles
        : profiles
          ? new Map(Object.entries(profiles as Record<string, TrackProfile>))
          : undefined;
    return TrackGuide.fromPoints(points, pieces, byName);
  }

  /**
   * Builds a guide from a closed loop of points (the last point connects back to the first),
   * optionally split into `pieces` by each point's `piece` index. Points without a `forward` take
   * it from their neighbours, with the up made square to it.
   */
  static fromPoints(
    points: readonly { position: Vec3; up: Vec3; forward?: Vec3; piece?: number }[],
    pieces?: GuidePieceInput[],
    profiles?: ReadonlyMap<string, TrackProfile>,
  ): TrackGuide {
    let distance = 0;
    return new TrackGuide(
      points.map((p, i) => {
        const next = points[(i + 1) % points.length]!;
        const prev = points[(i - 1 + points.length) % points.length]!;
        if (i > 0) distance += Math.hypot(...sub(p.position, prev.position));
        const forward = p.forward
          ? normalize(p.forward)
          : normalize(sub(next.position, prev.position));
        const up = normalize(sub(p.up, forward.map((c) => c * dot(p.up, forward)) as Vec3));
        return { position: [...p.position], forward, up, distance, piece: p.piece ?? 0 };
      }),
      pieces,
      profiles,
    );
  }

  /** The piece at lap distance `distance` (wrapped to the lap's length). */
  pieceAt(distance: number): number {
    return this.samples[this.indexAt(distance)]!.piece;
  }

  /** The layout piece and driving fraction at lap distance `distance` (wrapped). */
  place(distance: number): GuidePlace {
    const d = ((distance % this.length) + this.length) % this.length;
    let piece = this.pieceAt(d);
    // A piece's t = 0 can be the previous piece's last sample (shared end points): past it, the
    // distance is on the next piece.
    const next = this.pieces[piece + 1];
    if (next && d >= next.start) piece++;
    const { start, length } = this.pieces[piece]!;
    // Ours: the guide's distance along a piece stands in for the original's track follower
    // (`0x003ec9c0`, `0x003ecc90`, docs/executable/race-rules.md), which projects the car onto
    // each enabled lane of its piece; the share of the piece's length along the guide stands in
    // for that lane's fraction.
    const t = length > 0 ? Math.max(0, Math.min(1, (d - start) / length)) : 0;
    return { piece, t };
  }

  /**
   * The original's track frame at lap distance `distance` (`0x004693d0`), through the piece and
   * its fraction, not the polyline. A guide built from points has no frames: its polyline stands
   * in.
   */
  frameAt(distance: number): GuideFrame {
    const { piece, t } = this.place(distance);
    return this.pieceFrameAt(piece, t);
  }

  /** The track frame of layout piece `piece` at driving fraction `t`. */
  pieceFrameAt(piece: number, t: number): GuideFrame {
    const p = this.pieces[piece]!;
    if (!p.frame) {
      const at = this.at(p.start + t * p.length);
      return { ...at, left: normalize(cross(at.up, at.forward)) };
    }
    return frameOf(p.frame, t, !p.forward);
  }

  /**
   * A point of piece `piece`'s own spline at progress `p` (0 at the piece's start in the driving
   * direction, 1 at its end), as the original samples a jump's path (`0x0046a520`, `0x0046a640`),
   * with the track frame there.
   */
  pathAt(piece: number, p: number): PathPoint {
    const { position, forward, up } = this.pieceFrameAt(piece, Math.max(0, Math.min(1, p)));
    return { position, forward, up };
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
