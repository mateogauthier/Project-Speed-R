// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road's cross-section at a point of the track, from the pieces' profile keys and the road
 * profiles (`game/profiles.json`), as the original's driving code reads it: the edge points
 * (`0x004dac50`), the road's `u` at a point, the enclosed (roofed) sections ahead (`0x004dbbf0`)
 * and the respawn slots (`0x00461900`). See docs/formats/track-profiles.md and
 * docs/executable/track-frame.md.
 */

import { keyPair, profileAt, type TrackProfile, type Vec2, type Vec3 } from "@speed-r/formats";
import * as THREE from "three";
import type { CrossSection } from "./handling/state.ts";
import type { GuideFrame, TrackGuide } from "./track-guide.ts";

/** The two keys' profiles around a place of the guide, in the driving direction. */
export interface ProfilePair {
  a: TrackProfile;
  b: TrackProfile;
  /** Place between the two keys, unclamped. */
  f: number;
  /** The piece is driven against its spline: profile x runs along the frame's right. */
  reversed: boolean;
  frame: GuideFrame;
  /** The two keys' second profiles (a tube's roof), when both have one. */
  roof: { a: TrackProfile; b: TrackProfile } | null;
}

/**
 * The keys around lap distance `distance` and their profiles, or null without profiles. `frame`,
 * when given, is the guide's frame at `distance` (`guide.frameAt(distance)`), to save working it
 * out again.
 */
export function profilePair(
  guide: TrackGuide,
  distance: number,
  frame?: GuideFrame,
): ProfilePair | null {
  const profiles = guide.profiles;
  if (!profiles) return null;
  const { piece, t } = guide.place(distance);
  const p = guide.pieces[piece]!;
  if (!p.frame) return null;
  const reversed = !p.forward;
  const pair = keyPair(p.frame, p.frame.keys, p.frame.branch, reversed ? 1 - t : t);
  if (!pair) return null;
  const a = profiles.get(pair.a.profile);
  const b = profiles.get(pair.b.profile);
  if (!a || !b) return null;
  const roofA = pair.a.roof && profiles.get(pair.a.roof);
  const roofB = pair.b.roof && profiles.get(pair.b.roof);
  const roof = roofA && roofB ? { a: roofA, b: roofB } : null;
  return { a, b, f: pair.f, reversed, frame: frame ?? guide.pieceFrameAt(piece, t), roof };
}

const lerp2 = (a: Vec2, b: Vec2, f: number): Vec2 => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
];

/** Every vertex `u` of either of two profiles, sorted, per pair (they never change). */
const mergedUs = new WeakMap<TrackProfile, Map<TrackProfile, number[]>>();
function mergedU(a: TrackProfile, b: TrackProfile): number[] {
  let byB = mergedUs.get(a);
  if (!byB) mergedUs.set(a, (byB = new Map()));
  let us = byB.get(b);
  if (!us) {
    us = [...new Set([...a.vertices, ...b.vertices].map((v) => v.u))].sort((x, y) => x - y);
    byB.set(b, us);
  }
  return us;
}

/**
 * The outline between the two keys' profiles, for `u` (ours: the original's road mesh merges two
 * different profiles by `u`, `0x00447f50`; here both are sampled at every vertex `u` of either and
 * lerped by the key fraction).
 */
export function blendedOutline(
  a: TrackProfile,
  b: TrackProfile,
  f: number,
): { p: Vec2; u: number }[] {
  if (a === b) return a.vertices.map((v) => ({ p: v.position, u: v.u }));
  return mergedU(a, b).map((u) => ({ p: lerp2(profileAt(a, u), profileAt(b, u), f), u }));
}

/** `u` of the outline segment nearest to (x, y) in profile space. */
function nearestU(outline: readonly { p: Vec2; u: number }[], x: number, y: number): number {
  let best = Infinity;
  let u = 1;
  for (let i = 1; i < outline.length; i++) {
    const a = outline[i - 1]!;
    const b = outline[i]!;
    const dx = b.p[0] - a.p[0];
    const dy = b.p[1] - a.p[1];
    const len2 = dx * dx + dy * dy;
    const s =
      len2 > 0 ? Math.max(0, Math.min(1, ((x - a.p[0]) * dx + (y - a.p[1]) * dy) / len2)) : 0;
    const d = Math.hypot(a.p[0] + dx * s - x, a.p[1] + dy * s - y);
    if (d < best) {
      best = d;
      u = a.u + (b.u - a.u) * s;
    }
  }
  return u;
}

/** The original's ray test leaves out the outline's first and last three vertices (`0x004725b0`). */
const RAY_SKIPPED_VERTICES = 3;

/**
 * The first hit of a 2D segment (s → e, parameter 0..1) with the outline, skipping its first and
 * last `RAY_SKIPPED_VERTICES` vertices of profile `a` (by `u`): the parameter, the hit segment's
 * unit normal (on the side the ray comes from) and the `u` there; null when it misses.
 */
function outlineHit(
  outline: readonly { p: Vec2; u: number }[],
  a: TrackProfile,
  s: Vec2,
  e: Vec2,
): { t: number; n: Vec2; u: number } | null {
  const vs = a.vertices;
  const uMin = vs[RAY_SKIPPED_VERTICES]?.u ?? -Infinity;
  const uMax = vs[vs.length - 1 - RAY_SKIPPED_VERTICES]?.u ?? Infinity;
  const rx = e[0] - s[0];
  const ry = e[1] - s[1];
  let best: { t: number; n: Vec2; u: number } | null = null;
  for (let i = 1; i < outline.length; i++) {
    const p = outline[i - 1]!;
    const q = outline[i]!;
    if (p.u < uMin || q.u > uMax) continue;
    const qx = q.p[0] - p.p[0];
    const qy = q.p[1] - p.p[1];
    const den = rx * qy - ry * qx;
    if (Math.abs(den) < 1e-12) continue;
    const wx = p.p[0] - s[0];
    const wy = p.p[1] - s[1];
    const t = (wx * qy - wy * qx) / den;
    const k = (wx * ry - wy * rx) / den;
    if (t < 0 || t > 1 || k < 0 || k > 1 || (best && t >= best.t)) continue;
    const len = Math.hypot(qx, qy);
    let n: Vec2 = [-qy / len, qx / len];
    if (n[0] * rx + n[1] * ry > 0) n = [-n[0], -n[1]];
    best = { t, n, u: p.u + (q.u - p.u) * k };
  }
  return best;
}

/**
 * The road's cross-section at lap distance `distance` (`0x004dac50`), or null where the guide has
 * no profiles. The frame is the original's track frame (x = row 0, the track's left; y the rolled
 * up; z the direction). The edges are profile points 1 and 7 of the two keys around the place,
 * lerped by the key fraction clamped to 0..1; on a piece driven backwards they are swapped and
 * their x negated, so edge 1 is always on the frame's −x side (the right). `u` gives the
 * profile's `u` of a world point (ours, see `blendedOutline`): 0 to 2 around the outline, below 1
 * towards profile point 1 of the piece (as the original's `SRTrackSplineGeom` gives it, not
 * turned for the driving direction). `frame`: the guide's frame at `distance`, if already worked
 * out.
 */
export function profileSection(
  guide: TrackGuide,
  distance: number,
  frame?: GuideFrame,
): CrossSection | null {
  const pair = profilePair(guide, distance, frame);
  if (!pair) return null;
  const { a, b, reversed } = pair;
  const f = Math.max(0, Math.min(1, pair.f));
  const point = (k: number): Vec2 | null => {
    const pa = a.points[k];
    const pb = b.points[k];
    return pa && pb ? lerp2(pa, pb, f) : null;
  };
  let e1 = point(1);
  let e7 = point(7);
  if (reversed) [e1, e7] = [e7 && [-e7[0], e7[1]], e1 && [-e1[0], e1[1]]];
  const origin = new THREE.Vector3(...pair.frame.position);
  const x = new THREE.Vector3(...pair.frame.left);
  const y = new THREE.Vector3(...pair.frame.up);
  const z = new THREE.Vector3(...pair.frame.forward);
  let outline: { p: Vec2; u: number }[] | null = null;
  const local = new THREE.Vector3();
  return {
    origin,
    x,
    y,
    z,
    edge1: e1 && new THREE.Vector3(e1[0], e1[1], 0),
    edge7: e7 && new THREE.Vector3(e7[0], e7[1], 0),
    u: (p: THREE.Vector3) => {
      local.copy(p).sub(origin);
      const across = local.dot(x);
      outline ??= blendedOutline(a, b, f);
      return nearestU(outline, reversed ? -across : across, local.dot(y));
    },
    // The original's test (`0x004725b0`): the ray's ends in the section's plane, a 2D hit with
    // the outline, the distance from the 2D hit parameter (the projection is linear, so it is the
    // same along the 3D ray), the segment's normal back in 3D. Its second outline (a tube's
    // roof) isn't tested here: a miss falls back to the road mesh.
    ray: (from: THREE.Vector3, direction: THREE.Vector3, length: number) => {
      outline ??= blendedOutline(a, b, f);
      const sign = reversed ? -1 : 1;
      local.copy(from).sub(origin);
      const s: Vec2 = [sign * local.dot(x), local.dot(y)];
      const e: Vec2 = [s[0] + sign * direction.dot(x) * length, s[1] + direction.dot(y) * length];
      const hit = outlineHit(outline, a, s, e);
      if (!hit) return null;
      const normal = x
        .clone()
        .multiplyScalar(sign * hit.n[0])
        .addScaledVector(y, hit.n[1])
        .normalize();
      return { distance: hit.t * length, normal, u: hit.u };
    },
  };
}

/**
 * The look-ahead's enclosed test (`0x004dbbf0`): both keys around the place have a second
 * profile (the runtime key's `+0xc`, a tube's roof), as the original asks for at the look-ahead
 * target to end an edge lock before a tube. The original passes the follower's t without turning
 * it for a piece driven backwards (last argument 1 of `0x00465120`); so does this.
 */
export function enclosedAt(guide: TrackGuide, distance: number): boolean {
  const { piece, t } = guide.place(distance);
  const p = guide.pieces[piece]!;
  if (!p.frame) return false;
  const pair = keyPair(p.frame, p.frame.keys, p.frame.branch, t);
  return !!(pair && pair.a.roof && pair.b.roof);
}

/** A respawn slot: point and frame on the road. */
export interface SlotFrame {
  position: Vec3;
  forward: Vec3;
  up: Vec3;
}

/**
 * The frame at profile point `index` (2 to 6: the respawn slots) at lap distance `distance`
 * (`0x00461900`): the point and its normal lerped between the two keys (unclamped), a local frame
 * from the normal and the track direction, put in the world with the track frame. Null where the
 * guide has no profiles or a key's profile has no such point (it lies off its outline).
 */
export function slotFrame(guide: TrackGuide, distance: number, index: number): SlotFrame | null {
  const pair = profilePair(guide, distance);
  if (!pair) return null;
  const { a, b, f, frame } = pair;
  const pa = a.points[index];
  const pb = b.points[index];
  if (!pa || !pb) return null;
  const q = lerp2(pa, pb, f);
  const n = lerp2(a.normals[index]!, b.normals[index]!, f);
  // Straight into the driving frame, as the original composes it: on a piece driven backwards
  // that frame's row 0 is already turned round and the point's x isn't negated, so a slot keeps
  // its side of the driving direction (unlike the edges, which `profileSection` swaps).
  const left = new THREE.Vector3(...frame.left);
  const up = new THREE.Vector3(...frame.up);
  const forward = new THREE.Vector3(...frame.forward);
  const position = new THREE.Vector3(...frame.position)
    .addScaledVector(left, q[0])
    .addScaledVector(up, q[1]);
  // Local frame (as `0x004476d0` with no roll): up = the normal, forward = the track's.
  const normal = left.clone().multiplyScalar(n[0]).addScaledVector(up, n[1]);
  if (normal.lengthSq() < 1e-12) normal.copy(up);
  normal.normalize();
  const side = new THREE.Vector3().crossVectors(normal, forward).normalize();
  const slotForward = new THREE.Vector3().crossVectors(side, normal).normalize();
  return {
    position: position.toArray() as Vec3,
    forward: slotForward.toArray() as Vec3,
    up: normal.toArray() as Vec3,
  };
}
