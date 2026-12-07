// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's track frame (docs/executable/track-frame.md): the point, direction and rolled
 * up of a track piece at a fraction of its arc length. The spline is evaluated by arc length as
 * the original does (`0x00115200`, `0x00114d70`, `0x00116080`), and its up is turned about the
 * direction by the roll of the piece's profile keys, blended with a cosine ease (`0x004693d0`,
 * `0x004476d0`). Pure math, no engine types.
 */

import type { SplinePoint, TrackPiece, TrackProfileKey, Vec3 } from "./xds-track.ts";

/** One control point of a spline cursor: knot p (the file's t) and arc fraction d. */
interface CursorKey {
  p: number;
  d: number;
  position: Vec3;
  tangent: Vec3;
  up: Vec3;
}

/** A spline prepared for evaluation by arc length. */
export interface SplineCursor {
  keys: CursorKey[];
  /** Total length, as the original measures it. */
  length: number;
}

/** Chords per Hermite segment for the arc length (`0x00114d70`). */
const CHORDS = 8;
/** Directions shorter than this are taken as missing (`0x005ebdf4`). */
const TINY = 1e-6;
/** Vectors shorter than this normalise to zero (`0x005ebe8c`). */
const NORMALISE_CUTOFF = 3e-38;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length3 = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
function normalise(a: Vec3): Vec3 {
  const l = length3(a);
  return l > NORMALISE_CUTOFF ? scale(a, 1 / l) : [0, 0, 0];
}

/** The cubic of the segment from a to b, at s (0..1), with tangents scaled by Δp. */
function hermite(a: CursorKey, b: CursorKey, s: number): Vec3 {
  const dp = b.p - a.p;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return [0, 1, 2].map(
    (k) =>
      h00 * a.position[k]! +
      h10 * dp * a.tangent[k]! +
      h01 * b.position[k]! +
      h11 * dp * b.tangent[k]!,
  ) as Vec3;
}

/** The cubic's derivative (unnormalised direction) at s. */
function hermiteDirection(a: CursorKey, b: CursorKey, s: number): Vec3 {
  const dp = b.p - a.p;
  const s2 = s * s;
  const d00 = 6 * s2 - 6 * s;
  const d10 = 3 * s2 - 4 * s + 1;
  const d01 = -6 * s2 + 6 * s;
  const d11 = 3 * s2 - 2 * s;
  return [0, 1, 2].map(
    (k) =>
      d00 * a.position[k]! +
      d10 * dp * a.tangent[k]! +
      d01 * b.position[k]! +
      d11 * dp * b.tangent[k]!,
  ) as Vec3;
}

export interface SplineCursorOptions {
  /**
   * Measure each segment's first chord as the original does: to A plus an eighth of A's scaled
   * tangent, the cubic's linear term only (`0x00114d70`). On by default.
   */
  firstChordQuirk?: boolean;
}

/** Prepares a piece's spline for evaluation by arc fraction. */
export function splineCursor(
  points: readonly SplinePoint[],
  options: SplineCursorOptions = {},
): SplineCursor {
  const quirk = options.firstChordQuirk ?? true;
  const keys: CursorKey[] = [...points]
    .sort((a, b) => a.t - b.t)
    .map((q) => ({ p: q.t, d: 0, position: q.position, tangent: q.tangent, up: q.up }));
  let total = 0;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    a.d = total;
    let prev = a.position;
    for (let k = 1; k <= CHORDS; k++) {
      const q =
        k === 1 && quirk
          ? ([0, 1, 2].map(
              (c) => a.position[c]! + (b.p - a.p) * a.tangent[c]! * (1 / CHORDS),
            ) as Vec3)
          : hermite(a, b, k / CHORDS);
      total += length3(sub(q, prev));
      prev = q;
    }
  }
  for (const k of keys) k.d = total > 0 ? k.d / total : 0;
  if (keys.length) keys[keys.length - 1]!.d = 1;
  return { keys, length: total };
}

export interface SplineFrame {
  position: Vec3;
  /** Unit tangent. */
  tangent: Vec3;
  /** The spline's up, interpolated between its points and made square to the tangent. */
  up: Vec3;
}

/** The spline at arc fraction t (0..1) (`0x00116080`, `0x001169c0`). */
export function evaluateAtFraction(cursor: SplineCursor, t: number): SplineFrame {
  const k = cursor.keys;
  if (k.length === 0) throw new Error("empty spline");
  if (k.length === 1) return { position: [...k[0]!.position], tangent: [0, 0, 1], up: [0, 1, 0] };
  let i = 0;
  while (i < k.length - 2 && k[i + 1]!.d < t) i++;
  const a = k[i]!;
  const b = k[i + 1]!;
  let p: number;
  if (t <= a.d) p = a.p;
  else if (t >= b.d) p = b.p;
  else {
    // March along the segment by chords until the arc length passes the target.
    const target = (t - a.d) * cursor.length;
    let s = 0;
    let run = 0;
    let before = 0;
    let prev = a.position;
    while (s < 1 && run <= target) {
      before = run;
      s += 1 / CHORDS;
      const q = hermite(a, b, s);
      run += length3(sub(q, prev));
      prev = q;
    }
    const end = Math.max(run, target);
    const within = end > before ? (target - before) / (end - before) : 0;
    p = a.p + (b.p - a.p) * (s - 1 / CHORDS + within / CHORDS);
  }
  const u = b.p > a.p ? (p - a.p) / (b.p - a.p) : 0;
  const tangent = normalise(hermiteDirection(a, b, u));
  const lerped: Vec3 = [0, 1, 2].map((c) => a.up[c]! + (b.up[c]! - a.up[c]!) * u) as Vec3;
  return {
    position: hermite(a, b, u),
    tangent,
    up: normalise(cross(cross(tangent, lerped), tangent)),
  };
}

/** A track frame: the original's matrix rows. */
export interface TrackFrameRows {
  /** Row 0, up × forward: the track's left (Y up, right-handed). */
  left: Vec3;
  /** Row 1: the rolled up. */
  up: Vec3;
  /** Row 2: the direction. */
  forward: Vec3;
  /** Row 3: the point on the spline. */
  position: Vec3;
}

/**
 * The frame from a direction, an up and a roll in half-turns (`0x004476d0`): the up is turned
 * about the direction by π · roll, towards the left for a positive roll.
 */
export function rolledFrame(tangent: Vec3, up: Vec3, roll: number, position: Vec3): TrackFrameRows {
  const forward = length3(tangent) < TINY ? ([0, 0, 1] as Vec3) : normalise(tangent);
  const x = normalise(cross(up, forward));
  const y = normalise(cross(forward, x));
  const a = Math.PI * roll;
  const turned: Vec3 = [0, 1, 2].map((c) => Math.sin(a) * x[c]! + Math.cos(a) * y[c]!) as Vec3;
  const left = normalise(cross(turned, forward));
  return { left, up: normalise(cross(forward, left)), forward, position: [...position] };
}

/** The rotation of a stored key frame: Euler angles, matrix Rx · Ry · Rz in row vectors. */
export function eulerRows(rotation: Vec3): { left: Vec3; up: Vec3; forward: Vec3 } {
  const [cx, sx, cy, sy, cz, sz] = [
    Math.cos(rotation[0]),
    Math.sin(rotation[0]),
    Math.cos(rotation[1]),
    Math.sin(rotation[1]),
    Math.cos(rotation[2]),
    Math.sin(rotation[2]),
  ];
  const rx = [
    [1, 0, 0],
    [0, cx, sx],
    [0, -sx, cx],
  ];
  const ry = [
    [cy, 0, -sy],
    [0, 1, 0],
    [sy, 0, cy],
  ];
  const rz = [
    [cz, sz, 0],
    [-sz, cz, 0],
    [0, 0, 1],
  ];
  const mul = (m: number[][], n: number[][]) =>
    m.map((r) => [0, 1, 2].map((j) => r[0]! * n[0]![j]! + r[1]! * n[1]![j]! + r[2]! * n[2]![j]!));
  const m = mul(mul(rx, ry), rz);
  return { left: m[0] as Vec3, up: m[1] as Vec3, forward: m[2] as Vec3 };
}

/**
 * The piece's kind for the shared keys (the original's piece `+0x1c`, whose setter isn't read):
 * 1 for a split, 2 for a join, from the piece's type, as the keys in the data agree.
 */
export function pieceKind(piece: Pick<TrackPiece, "type">): 0 | 1 | 2 {
  return piece.type === "split" ? 1 : piece.type === "join" ? 2 : 0;
}

/** The two profile keys around a point of a piece, and the point's place between them. */
export interface KeyPair {
  a: TrackProfileKey;
  b: TrackProfileKey;
  /** (t − a.t) / (b.t − a.t), 0 when the keys are less than 1e-6 apart. */
  f: number;
}

/** The piece's keys in the original's order: by t, keys with equal t in file order. */
export function sortedKeys(piece: Pick<TrackPiece, "profiles">): TrackProfileKey[] {
  return piece.profiles
    .map((key, i) => ({ key, i }))
    .sort((x, y) => x.key.t - y.key.t || x.i - y.i)
    .map((x) => x.key);
}

/**
 * The keys of `branch` around the piece's own parameter `t` (0..1 along the spline, not the
 * driving direction) (`0x004693d0`, `0x00465120`): B is the first key at or after t that isn't
 * the branch's first key, A the one before it. On a split, branch 0's key at t = 0 also counts
 * for branch 1; on a join, its key at t = 1. Null when the branch has fewer than two keys.
 */
export function keyPair(
  piece: Pick<TrackPiece, "type">,
  keys: readonly TrackProfileKey[],
  branch: number,
  t: number,
): KeyPair | null {
  const kind = pieceKind(piece);
  let a: TrackProfileKey | null = null;
  let last: TrackProfileKey | null = null;
  for (const key of keys) {
    let own = key.branch;
    if (branch !== 0 && own === 0) {
      if ((kind === 1 && key.t === 0) || (kind === 2 && key.t === 1)) own = branch;
    }
    if (own !== branch) continue;
    if (last && t <= key.t) {
      a = last;
      const gap = key.t - a.t;
      return { a, b: key, f: Math.abs(gap) >= TINY ? (t - a.t) / gap : 0 };
    }
    last = key;
  }
  return null;
}

/**
 * The track frame of a piece at driving fraction `t` (0 at the piece's start in the driving
 * direction) on spline `branch` (`0x004693d0`). On a piece driven backwards (`reversed`) the
 * piece's own parameter is 1 − t, and the frame's direction and left are turned around, so the
 * up is the same either way. At a key with a stored frame, that frame is returned.
 */
export function pieceFrame(
  piece: Pick<TrackPiece, "type">,
  keys: readonly TrackProfileKey[],
  cursor: SplineCursor,
  branch: number,
  t: number,
  reversed: boolean,
): TrackFrameRows {
  const own = Math.max(0, Math.min(1, reversed ? 1 - t : t));
  const pair = keyPair(piece, keys, branch, own);
  const flip = (f: TrackFrameRows): TrackFrameRows =>
    reversed ? { ...f, left: scale(f.left, -1), forward: scale(f.forward, -1) } : f;
  if (pair) {
    for (const key of [pair.a, pair.b]) {
      if (own === key.t && key.frame) {
        const rows = eulerRows(key.frame.rotation);
        return flip({ ...rows, position: [...key.frame.position] });
      }
    }
  }
  // Ours: a piece with fewer than two keys for the branch (none on the PS2) gets no roll; the
  // original returns the identity matrix there.
  const w = pair ? (1 - Math.cos(Math.PI * pair.f)) / 2 : 0;
  const roll = pair ? pair.a.roll + w * (pair.b.roll - pair.a.roll) : 0;
  const s = evaluateAtFraction(cursor, own);
  const tangent = reversed ? scale(s.tangent, -1) : s.tangent;
  return rolledFrame(tangent, s.up, reversed ? -roll : roll, s.position);
}
