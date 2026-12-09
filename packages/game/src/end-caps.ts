// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The caps the original puts on open road ends when it sets up a layout (`0x004f8b20`, called by
 * the layout setup `0x004f95a0`), and where it places them (the placed-object transform
 * `0x0045bb40`). See docs/executable/track-loading.md.
 *
 * The baked road of a layout already leaves out the split and join pieces it doesn't drive and
 * the jump pieces (the gaps), so the road around them ends in mid-air; the caps close those ends,
 * and the tunnel caps close the mouths of the tunnels inside a piece.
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

/** One cap: the model (`track_endcap` or `track_tunnelcap`) at a point of a piece. */
export interface EndCap {
  kind: "end" | "tunnel";
  piece: string;
  branch: number;
  /** The piece's own parameter (0..1 along its spline, not the driving direction). */
  t: number;
  /** Turned half a turn about its up, to face back along the piece. */
  turned: boolean;
}

/**
 * The caps for layout `variant`, in the original's order (`0x004f8b20`), over every piece of the
 * network:
 *
 * - a jump piece gets an end cap at the start of branch 0 and a turned one at its end;
 * - a split or join that the layout uses on neither branch gets end caps on all three ends: branch
 *   0's end (turned) and start, and branch 1's free end (turned on a split);
 * - a split or join used on one branch gets one on the other branch's free end (t = 1 on a split,
 *   turned; t = 0 on a join); used on both, none;
 * - a plain piece whose keys have a roof (a tunnel) gets a turned tunnel cap at the first roofed
 *   key if it isn't the piece's start, and one at the last roofed key if it isn't the piece's end.
 *
 * The used branches are the splines `layoutPath` drives (the original reads them from the
 * layout's joins, `0x00462920`).
 */
export function endCaps(track: TrackLayout, variant: string): EndCap[] {
  const used = new Map<string, Set<number>>();
  for (const step of layoutPath(track, variant).steps) {
    if (!used.has(step.piece)) used.set(step.piece, new Set());
    used.get(step.piece)!.add(step.spline);
  }
  return endCapsFor(track.pieces, used);
}

/** `endCaps` for pieces whose used branches are given (piece name → branches the layout drives). */
export function endCapsFor(
  pieces: readonly Pick<TrackPiece, "name" | "type" | "jump" | "profiles">[],
  used: ReadonlyMap<string, ReadonlySet<number>>,
): EndCap[] {
  const caps: EndCap[] = [];
  const end = (piece: string, branch: number, t: number, turned: boolean) =>
    caps.push({ kind: "end", piece, branch, t, turned });
  for (const piece of pieces) {
    const kind = pieceKind(piece);
    if (piece.jump) {
      end(piece.name, 0, 0, false);
      end(piece.name, 0, 1, true);
    } else if (kind !== 0) {
      const branches = used.get(piece.name) ?? new Set<number>();
      const split = kind === 1;
      const free = split ? 1 : 0;
      if (!branches.has(0) && !branches.has(1)) {
        end(piece.name, 0, 1, true);
        end(piece.name, 0, 0, false);
        end(piece.name, 1, free, split);
      } else if (!branches.has(0)) {
        end(piece.name, 0, free, split);
      } else if (!branches.has(1)) {
        end(piece.name, 1, free, split);
      }
    }
    // Tunnels (`0x00464ce0`): the roofed keys' extent, on plain pieces only.
    if (kind !== 0) continue;
    const roofed = piece.profiles.filter((k) => k.roof).map((k) => k.t);
    if (!roofed.length) continue;
    const first = Math.min(...roofed);
    const last = Math.max(...roofed);
    if (first > 0)
      caps.push({ kind: "tunnel", piece: piece.name, branch: 0, t: first, turned: true });
    if (last >= 0 && last < 1)
      caps.push({ kind: "tunnel", piece: piece.name, branch: 0, t: last, turned: false });
  }
  return caps;
}

/** The profile point a cap stands on: point 4, the middle of the road. */
const CAP_POINT = 4;

/**
 * The cap's transform as a column-major 4×4 matrix (`0x0045bb40`): the track frame at the cap's
 * point of the piece, in the piece's own direction; on it the profile's point 4 and its normal,
 * lerped between the two keys around the point; a frame with that normal as up and the track's
 * direction as forward; and the half turn about up first, when the cap is turned. Null when the
 * piece or a key's profile is missing.
 */
export function capMatrix(
  piece: TrackPiece,
  cap: EndCap,
  profiles: ReadonlyMap<string, TrackProfile> | Record<string, TrackProfile>,
): number[] | null {
  const spline = piece.splines[cap.branch];
  if (!spline || spline.length < 2) return null;
  const keys = sortedKeys(piece);
  const frame = pieceFrame(piece, keys, splineCursor(spline), cap.branch, cap.t, false);
  const pair = keyPair(piece, keys, cap.branch, cap.t);
  if (!pair) return null;
  const get = (name: string) =>
    profiles instanceof Map ? profiles.get(name) : (profiles as Record<string, TrackProfile>)[name];
  const a = get(pair.a.profile);
  const b = get(pair.b.profile);
  const pa = a?.points[CAP_POINT];
  const pb = b?.points[CAP_POINT];
  if (!a || !b || !pa || !pb) return null;
  const f = pair.f;
  const q = [pa[0] + (pb[0] - pa[0]) * f, pa[1] + (pb[1] - pa[1]) * f];
  const na = a.normals[CAP_POINT]!;
  const nb = b.normals[CAP_POINT]!;
  let n = [na[0] + (nb[0] - na[0]) * f, na[1] + (nb[1] - na[1]) * f];
  const length = Math.hypot(n[0]!, n[1]!);
  n = length > 1e-6 ? [n[0]! / length, n[1]! / length] : [0, 1];
  // In the profile's plane (x along the frame's left, y up, z forward): up = the normal, the side
  // axis = normal × forward = (ny, −nx).
  const combine = (x: number, y: number, z: number): Vec3 =>
    [0, 1, 2].map((i) => x * frame.left[i]! + y * frame.up[i]! + z * frame.forward[i]!) as Vec3;
  const sign = cap.turned ? -1 : 1;
  const xAxis = combine(sign * n[1]!, sign * -n[0]!, 0);
  const yAxis = combine(n[0]!, n[1]!, 0);
  const zAxis = combine(0, 0, sign);
  const origin = combine(q[0]!, q[1]!, 0).map((v, i) => v + frame.position[i]!);
  return [...xAxis, 0, ...yAxis, 0, ...zAxis, 0, ...origin, 1];
}
