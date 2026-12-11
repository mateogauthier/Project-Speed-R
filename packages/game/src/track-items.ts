// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Where the original puts the objects it places on the road: the layout file's scenery items
 * (obstacles, speed-up pads, adverts, streetlights) and the caps. The transform is the placed
 * object's (`0x0045bb40`), and an item is kept only on a branch the layout uses (`0x004f95a0`).
 * See docs/executable/track-loading.md.
 */

import {
  keyPair,
  layoutPath,
  pieceFrame,
  pieceKind,
  sortedKeys,
  splineCursor,
  type TrackLayout,
  type TrackPiece,
  type TrackProfile,
  type Vec3,
} from "@speed-r/formats";

/**
 * The item placements by index (`0x00577c70`): the profile's nine special points, which an item's
 * placement name chooses.
 */
export const PLACEMENTS = [
  "lowerleft",
  "left",
  "midouterleft",
  "midinnerleft",
  "centre",
  "midinnerright",
  "midouterright",
  "right",
  "lowerright",
] as const;

/** The special point a placement name stands for, or -1 for an unknown name. */
export function placementIndex(name: string): number {
  return (PLACEMENTS as readonly string[]).indexOf(name);
}

type Profiles = ReadonlyMap<string, TrackProfile> | Record<string, TrackProfile>;

const profileOf = (profiles: Profiles, name: string): TrackProfile | undefined =>
  profiles instanceof Map ? profiles.get(name) : (profiles as Record<string, TrackProfile>)[name];

/**
 * The branches layout `variant` drives on each piece (the splines `layoutPath` chooses; the
 * original reads them from the layout's joins, `0x00462920`).
 */
export function usedBranches(track: TrackLayout, variant: string): Map<string, Set<number>> {
  const used = new Map<string, Set<number>>();
  for (const step of layoutPath(track, variant).steps) {
    if (!used.has(step.piece)) used.set(step.piece, new Set());
    used.get(step.piece)!.add(step.spline);
  }
  return used;
}

/**
 * Whether the layout keeps an item on `branch` of `piece` (`0x004f95a0`): on a plain piece, when
 * the layout touches the piece at all; on a split or join, when it drives that branch.
 */
export function branchUsed(
  piece: Pick<TrackPiece, "name" | "type">,
  branch: number,
  used: ReadonlyMap<string, ReadonlySet<number>>,
): boolean {
  const branches = used.get(piece.name);
  if (!branches) return false;
  return pieceKind(piece) === 0 || branches.has(branch);
}

/**
 * A placed object's transform as a column-major 4×4 matrix (`0x0045bb40`): the track frame at
 * `t` of the piece's `branch` (its own parameter, in the piece's own direction); on it the
 * profile's special point `point` and its normal, lerped between the two keys around `t`; a frame
 * with that normal as up and the track's direction as forward; and a half turn about up first
 * when `turned`. Null when the piece's spline, its keys or a key's profile (or its point) is
 * missing.
 */
export function placedMatrix(
  piece: TrackPiece,
  branch: number,
  t: number,
  point: number,
  turned: boolean,
  profiles: Profiles,
): number[] | null {
  const spline = piece.splines[branch];
  if (!spline || spline.length < 2) return null;
  const keys = sortedKeys(piece);
  const frame = pieceFrame(piece, keys, splineCursor(spline), branch, t, false);
  const pair = keyPair(piece, keys, branch, t);
  if (!pair) return null;
  const a = profileOf(profiles, pair.a.profile);
  const b = profileOf(profiles, pair.b.profile);
  const pa = a?.points[point];
  const pb = b?.points[point];
  if (!a || !b || !pa || !pb) return null;
  const f = pair.f;
  const q = [pa[0] + (pb[0] - pa[0]) * f, pa[1] + (pb[1] - pa[1]) * f];
  const na = a.normals[point]!;
  const nb = b.normals[point]!;
  let n = [na[0] + (nb[0] - na[0]) * f, na[1] + (nb[1] - na[1]) * f];
  const length = Math.hypot(n[0]!, n[1]!);
  n = length > 1e-6 ? [n[0]! / length, n[1]! / length] : [0, 1];
  // In the profile's plane (x along the frame's left, y up, z forward): up = the normal, the side
  // axis = normal × forward = (ny, −nx).
  const combine = (x: number, y: number, z: number): Vec3 =>
    [0, 1, 2].map((i) => x * frame.left[i]! + y * frame.up[i]! + z * frame.forward[i]!) as Vec3;
  const sign = turned ? -1 : 1;
  const xAxis = combine(sign * n[1]!, sign * -n[0]!, 0);
  const yAxis = combine(n[0]!, n[1]!, 0);
  const zAxis = combine(0, 0, sign);
  const origin = combine(q[0]!, q[1]!, 0).map((v, i) => v + frame.position[i]!);
  return [...xAxis, 0, ...yAxis, 0, ...zAxis, 0, ...origin, 1];
}

/** A scenery item placed on the road. */
export interface PlacedItem {
  name: string;
  /** Column-major 4×4 world transform. */
  matrix: number[];
}

/**
 * The layout's obstacles (scenery items of type `OBSTACLE`) on the branches it uses, placed on
 * their profile point. The item's own rotation, offset and scale (the transform at `+0x44`) are
 * left out: no obstacle on the disc has any.
 */
export function obstacleItems(
  track: TrackLayout,
  variant: string,
  profiles: Profiles,
): PlacedItem[] {
  const used = usedBranches(track, variant);
  const pieces = new Map(track.pieces.map((p) => [p.name, p]));
  const out: PlacedItem[] = [];
  for (const item of track.scenery) {
    if (item.type !== "OBSTACLE") continue;
    const piece = pieces.get(item.piece);
    const point = placementIndex(item.placement);
    if (!piece || point < 0 || !branchUsed(piece, item.branch, used)) continue;
    const matrix = placedMatrix(piece, item.branch, item.t, point, false, profiles);
    if (matrix) out.push({ name: item.name, matrix });
  }
  return out;
}
