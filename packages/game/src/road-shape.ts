// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road as the original's cars touch it (`SRTrackSplineGeom`, docs/executable/road-contact.md):
 * not the drawn road mesh but the road's cross-section at the car, the two profile keys' outlines
 * blended at the car's place, swept along the track. The wheel rays and the capsules are tested
 * against that outline in the track frame (`0x004725b0`, `0x00472950`), and each contact's
 * normal is then turned to follow the track's direction where it lies (`0x00472470`), so the
 * road is smooth along the track: there are no triangle seams to hit.
 */

import type { Vec2 } from "@speed-r/formats";
import * as THREE from "three";
import { blendedOutline, profilePair } from "./profile-section.ts";
import type { GuideFrame, TrackGuide } from "./track-guide.ts";

/** A vertex of the outline, in profile space (x along the spline's row 0, y up). */
interface OutlineVertex {
  p: Vec2;
  u: number;
}

/** A frame: origin and the profile's axes in the world (x may be mirrored: see `roadShapeAt`). */
interface Axes {
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  z: THREE.Vector3;
}

/** The road's shape at one place of the track, for one car and one tick. */
export interface RoadShape extends Axes {
  /** The road's outline (the keys' main profiles). */
  outline: readonly OutlineVertex[];
  /** A tube's roof (the keys' second profiles, when both have one), else null. */
  roof: readonly OutlineVertex[] | null;
  /** The frame `AHEAD_DISTANCE` further along the track, for the normals' turn. */
  ahead: Axes;
}

/** A capsule's contact with the road. */
export interface ShapeContact {
  /** World point on the road's surface. */
  point: THREE.Vector3;
  /** Unit normal out of the road (the way the car is pushed). */
  normal: THREE.Vector3;
  /** How far the capsule is in the road. */
  depth: number;
  /** The profile's `u` there. */
  u: number;
}

/** A wheel ray's hit on the road. */
export interface ShapeRayHit {
  distance: number;
  normal: THREE.Vector3;
  u: number;
}

/**
 * How far ahead the second frame is taken (`0x004731a0`, the float at gp − 0x74cc = 1.0; read as
 * a distance along the track, as `0x00464bb0` moves a place).
 */
export const AHEAD_DISTANCE = 1;
/**
 * The tests skip this many outline vertices at each end (`0x00471820`, `0x004708d0`): the
 * underside and the outer walls, so only the top (kerbs and driving surface) and a tube's inside
 * are solid.
 */
const SKIP = 3;
/** Nudge that keeps the 2D line tests away from vertical slopes (gp − 0x7f7c = 1e-6). */
const EPSILON = 1e-6;

const axesFrom = (frame: GuideFrame, mirrored: boolean): Axes => ({
  origin: new THREE.Vector3(...frame.position),
  x: new THREE.Vector3(...frame.left).multiplyScalar(mirrored ? -1 : 1),
  y: new THREE.Vector3(...frame.up),
  z: new THREE.Vector3(...frame.forward),
});

/**
 * The road's shape at lap distance `distance` (`0x004731a0`), or null where the guide has no
 * profiles or the place is on a jump piece (`0x004730b0` skips those). The frame is the track
 * frame there; its x is the profile's x, the spline's row 0, so on a piece driven backwards it
 * is the driving frame's left mirrored, as the original multiplies the frame by a mirror. Between
 * two keys with different profiles the outline is `blendedOutline` (ours; the original merges
 * the vertex lists by `u`, `0x00447f50`, and lerps them by the key fraction, `0x004488b0`).
 * `frame`: the guide's frame at `distance`, if already worked out.
 */
export function roadShapeAt(
  guide: TrackGuide,
  distance: number,
  frame?: GuideFrame,
): RoadShape | null {
  const { piece } = guide.place(distance);
  if (guide.pieces[piece]?.jump) return null;
  const pair = profilePair(guide, distance, frame);
  if (!pair) return null;
  const aheadDistance = distance + AHEAD_DISTANCE;
  const aheadPiece = guide.pieces[guide.place(aheadDistance).piece];
  return {
    ...axesFrom(pair.frame, pair.reversed),
    outline: blendedOutline(pair.a, pair.b, pair.f),
    roof: pair.roof && blendedOutline(pair.roof.a, pair.roof.b, pair.f),
    ahead: axesFrom(guide.frameAt(aheadDistance), !(aheadPiece?.forward ?? true)),
  };
}

const toLocal = (shape: Axes, p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
  const dx = p.x - shape.origin.x;
  const dy = p.y - shape.origin.y;
  const dz = p.z - shape.origin.z;
  return out.set(
    dx * shape.x.x + dy * shape.x.y + dz * shape.x.z,
    dx * shape.y.x + dy * shape.y.y + dz * shape.y.z,
    dx * shape.z.x + dy * shape.z.y + dz * shape.z.z,
  );
};

const directionToWorld = (shape: Axes, d: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
  const { x, y, z } = d;
  return out
    .copy(shape.x)
    .multiplyScalar(x)
    .addScaledVector(shape.y, y)
    .addScaledVector(shape.z, z);
};

const pointToWorld = (shape: Axes, p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 =>
  directionToWorld(shape, p, out).add(shape.origin);

const along = new THREE.Vector3();
const across = new THREE.Vector3();
const moved = new THREE.Vector3();

/**
 * Turns a local normal `n` at local point `p` to lie across the track's direction there
 * (`0x00472470`): that direction is how `p` moves from this frame to the frame ahead, and the
 * normal keeps only its part across it. Returns the depth less `p.z` times the turned normal's z
 * (the outline lies in the frame's plane, the point may be ahead of or behind it).
 */
function followTrack(shape: RoadShape, p: THREE.Vector3, n: THREE.Vector3, depth: number): number {
  // Where p lies in the frame ahead, seen from this frame, less p.
  pointToWorld(shape.ahead, p, moved);
  toLocal(shape, moved, along).sub(p);
  across.crossVectors(n, along);
  n.crossVectors(along, across);
  const length = n.length();
  if (length > 0) n.divideScalar(length);
  return depth - p.z * n.z;
}

const rayStart = new THREE.Vector3();
const rayEnd = new THREE.Vector3();
const rayDir = new THREE.Vector3();

/** A 2D line test's hit on an outline (`0x00471820`). */
interface LineHit {
  x: number;
  y: number;
  nx: number;
  ny: number;
  u: number;
  /** Squared 2D distance from the ray's start. */
  d2: number;
}

/**
 * The nearest crossing of the 2D segment from (ox, oy) to (ex, ey) with the outline's segments
 * between vertices `SKIP` and n − 1 − `SKIP` (`0x00471820`): the normal is the segment's,
 * turned to face the start, and `u` is lerped along the segment.
 */
function lineHit(
  outline: readonly OutlineVertex[],
  ox: number,
  oy: number,
  ex: number,
  ey: number,
): LineHit | null {
  const rx = ex - ox;
  const ry = ey - oy;
  let best: LineHit | null = null;
  for (let i = SKIP + 1; i < outline.length - SKIP; i++) {
    const a = outline[i - 1]!;
    const b = outline[i]!;
    const sx = b.p[0] - a.p[0];
    const sy = b.p[1] - a.p[1];
    const denom = rx * sy - ry * sx;
    if (Math.abs(denom) < EPSILON * EPSILON) continue;
    const qx = a.p[0] - ox;
    const qy = a.p[1] - oy;
    // Along the ray (0..1) and along the segment (0..1), with the original's slack.
    const r = (qx * sy - qy * sx) / denom;
    const s = (qx * ry - qy * rx) / denom;
    if (r < -EPSILON || r > 1 + EPSILON || s < -EPSILON || s > 1 + EPSILON) continue;
    const x = ox + rx * r;
    const y = oy + ry * r;
    const d2 = (x - ox) ** 2 + (y - oy) ** 2;
    if (best && d2 >= best.d2) continue;
    let nx = -sy;
    let ny = sx;
    if (nx * -rx + ny * -ry < 0) {
      nx = -nx;
      ny = -ny;
    }
    const f = Math.max(0, Math.min(1, s));
    best = { x, y, nx, ny, u: a.u + (b.u - a.u) * f, d2 };
  }
  return best;
}

/**
 * A wheel ray against the road's shape (`0x004725b0`): from `origin` along the unit `direction`
 * for `length`, tested in the track frame's plane against the outline and the roof; the nearer
 * hit counts. The distance is the original's: the 2D distance with the depth along the track
 * grown as the ray's slope along the track. The normal is the outline segment's, turned to follow
 * the track at the ray's start (`followTrack`).
 */
export function castShapeRay(
  shape: RoadShape,
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  length: number,
): ShapeRayHit | null {
  toLocal(shape, origin, rayStart);
  toLocal(shape, rayEnd.copy(origin).addScaledVector(direction, length), rayEnd);
  rayDir.subVectors(rayEnd, rayStart);
  let hit = lineHit(shape.outline, rayStart.x, rayStart.y, rayEnd.x, rayEnd.y);
  if (shape.roof) {
    const roof = lineHit(shape.roof, rayStart.x, rayStart.y, rayEnd.x, rayEnd.y);
    if (roof && (!hit || roof.d2 < hit.d2)) hit = roof;
  }
  if (!hit) return null;
  const dy = hit.y - rayStart.y;
  const dz = Math.abs(rayDir.y) > EPSILON ? dy * (rayDir.z / rayDir.y) : 0;
  const normal = new THREE.Vector3(hit.nx, hit.ny, 0).normalize();
  followTrack(shape, rayStart, normal, 0);
  return {
    distance: Math.sqrt(hit.d2 + dz * dz),
    normal: directionToWorld(shape, normal, normal).normalize(),
    u: hit.u,
  };
}

/** A capsule end's best contact with one outline so far (`0x004708d0`). */
interface EndContact {
  /** Squared distance of the pair; FLT_MAX while none. */
  d2: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  depth: number;
  u: number;
}

const FLT_MAX = 3.4028234663852886e38;
const ends: [EndContact, EndContact] = [
  { d2: FLT_MAX, x: 0, y: 0, z: 0, nx: 0, ny: 0, depth: 0, u: 0 },
  { d2: FLT_MAX, x: 0, y: 0, z: 0, nx: 0, ny: 0, depth: 0, u: 0 },
];

/**
 * The capsule's axis from local `a` to `b`, radius `radius`, against the outline's segments
 * between vertices `SKIP` and n − 1 − `SKIP`, in the frame's plane (`0x004708d0`). Each end of
 * the capsule keeps its nearest contact over all segments, so there are at most two:
 *
 * - Where the axis's 2D shadow crosses a segment, the crossing is a contact as deep as the
 *   radius, with the segment's normal, for the nearer end; nothing beats it.
 * - Otherwise each pair of a segment end and its foot on the other segment, among those whose
 *   foot lands inside (for the capsule's ends) or the nearest pair of ends when none does (ours:
 *   the original picks that pair by a different measure), is a contact when nearer than the
 *   radius. Its normal is the pair's direction, turned to the segment's outer side (the left of
 *   the outline's direction), and its depth |distance along that normal − radius|: radius less
 *   the distance above the surface, or more for an axis below it.
 *
 * The contact's point is on the outline; its z is lerped along the capsule; its `u` along the
 * segment (squared, as the original does for a crossing).
 */
function capsuleOutline(
  outline: readonly OutlineVertex[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
): void {
  for (const e of ends) e.d2 = FLT_MAX;
  const cx = b.x - a.x;
  const cy = b.y - a.y;
  const cLength = Math.hypot(cx, cy);
  const r2 = radius * radius;
  // z along the capsule for a point at distance `t` from a's shadow.
  const zAt = (t: number) => (cLength > EPSILON ? a.z + (t / cLength) * (b.z - a.z) : a.z);
  const consider = (
    end: 0 | 1,
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    mx: number,
    my: number,
    u: number,
  ) => {
    // p on the capsule (z: pz), q on the outline, m the segment's outer normal.
    const dx = px - qx;
    const dy = py - qy;
    const d2 = dx * dx + dy * dy;
    const best = ends[end];
    if (d2 >= r2 || d2 > best.d2) return;
    const side = Math.sign(dx * mx + dy * my);
    if (d2 === best.d2 && side < 0) return;
    const d = Math.sqrt(d2);
    const nx = d > 0 ? (side * dx) / d : 0;
    const ny = d > 0 ? (side * dy) / d : 0;
    best.d2 = d2;
    best.x = qx;
    best.y = qy;
    best.z = pz;
    best.nx = nx;
    best.ny = ny;
    best.depth = Math.abs(dx * nx + dy * ny - radius);
    best.u = u;
  };
  for (let i = SKIP + 1; i < outline.length - SKIP; i++) {
    const q0 = outline[i - 1]!;
    const q1 = outline[i]!;
    const sx = q1.p[0] - q0.p[0];
    const sy = q1.p[1] - q0.p[1];
    const sLength = Math.hypot(sx, sy);
    if (sLength < EPSILON) continue;
    const mx = -sy / sLength;
    const my = sx / sLength;
    const uAt = (f: number) => q0.u + (q1.u - q0.u) * f;
    // A crossing.
    const denom = cx * sy - cy * sx;
    if (cLength > EPSILON && Math.abs(denom) > EPSILON * EPSILON) {
      const qx = q0.p[0] - a.x;
      const qy = q0.p[1] - a.y;
      const r = (qx * sy - qy * sx) / denom;
      const s = (qx * cy - qy * cx) / denom;
      if (r >= 0 && r <= 1 && s >= 0 && s <= 1) {
        const end = r < 0.5 ? 0 : 1;
        const e = ends[end];
        e.d2 = 0;
        e.x = q0.p[0] + sx * s;
        e.y = q0.p[1] + sy * s;
        e.z = zAt(r * cLength);
        e.nx = mx;
        e.ny = my;
        e.depth = radius;
        e.u = uAt(s * s);
        continue;
      }
    }
    // The capsule's ends' feet on the segment, and the segment's ends' feet on the capsule.
    let inside = false;
    for (const end of [0, 1] as const) {
      const p = end === 0 ? a : b;
      const f = ((p.x - q0.p[0]) * sx + (p.y - q0.p[1]) * sy) / (sLength * sLength);
      if (f < 0 || f > 1) continue;
      inside = true;
      consider(end, p.x, p.y, p.z, q0.p[0] + sx * f, q0.p[1] + sy * f, mx, my, uAt(f));
    }
    if (cLength > EPSILON) {
      for (const [q, f] of [
        [q0, 0],
        [q1, 1],
      ] as const) {
        const t = ((q.p[0] - a.x) * cx + (q.p[1] - a.y) * cy) / cLength;
        if (t < 0 || t > cLength) continue;
        inside = true;
        const end = t < cLength / 2 ? 0 : 1;
        consider(
          end,
          a.x + (cx * t) / cLength,
          a.y + (cy * t) / cLength,
          zAt(t),
          q.p[0],
          q.p[1],
          mx,
          my,
          uAt(f),
        );
      }
    }
    if (inside) continue;
    // No foot lands inside: the nearest pair of ends.
    let bestPair: [0 | 1, 0 | 1] = [0, 0];
    let bestD2 = Infinity;
    for (const end of [0, 1] as const) {
      const p = end === 0 ? a : b;
      for (const k of [0, 1] as const) {
        const q = k === 0 ? q0 : q1;
        const d2 = (p.x - q.p[0]) ** 2 + (p.y - q.p[1]) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestPair = [end, k];
        }
      }
    }
    const [end, k] = bestPair;
    const p = end === 0 ? a : b;
    const q = k === 0 ? q0 : q1;
    consider(end, p.x, p.y, p.z, q.p[0], q.p[1], mx, my, uAt(k));
  }
}

const capA = new THREE.Vector3();
const capB = new THREE.Vector3();
const local = new THREE.Vector3();
const localNormal = new THREE.Vector3();

/**
 * The contacts of a capsule (axis from world `a` to `b`, radius `radius`) with the road's shape
 * (`0x00472950`, `0x00472240`): up to two with the outline and two with the roof. Each is put in
 * the world with its normal turned to follow the track (`followTrack`); one whose depth then
 * falls below 0 is dropped. Appends to `out`.
 */
export function capsuleShapeContacts(
  shape: RoadShape,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  out: ShapeContact[],
): void {
  toLocal(shape, a, capA);
  toLocal(shape, b, capB);
  for (const outline of [shape.outline, shape.roof]) {
    if (!outline) continue;
    capsuleOutline(outline, capA, capB, radius);
    for (const e of ends) {
      if (e.d2 === FLT_MAX) continue;
      local.set(e.x, e.y, e.z);
      localNormal.set(e.nx, e.ny, 0);
      if (localNormal.lengthSq() === 0) continue;
      const depth = followTrack(shape, local, localNormal, e.depth);
      if (depth < 0) continue;
      out.push({
        point: pointToWorld(shape, local, new THREE.Vector3()),
        normal: directionToWorld(shape, localNormal, new THREE.Vector3()).normalize(),
        depth,
        u: e.u,
      });
    }
  }
}

/**
 * The road contacts' surface (`0x00439a80`): soft (ODE's soft ERP and CFM flags), with no
 * friction, against the static world. ERP is gp − 0x7f10 (0.3), CFM gp − 0x7f7c (1e-6).
 */
export const ROAD_CONTACT_ERP = 0.3;
export const ROAD_CONTACT_CFM = 1e-6;
/** ODE's contact surface layer, set by the original at start-up (`0x005ebf64`). */
export const CONTACT_SURFACE_LAYER = 0.0001;
/**
 * The fastest the road pushes a car back out (m/s, ODE's contact maximum correcting velocity;
 * ours). The original leaves it unlimited (`0x0043ab00` doesn't set it), so a capsule that lands
 * 0.4 m deep is thrown out at 7 m/s; capped, it comes out over a few ticks, while the contact
 * still stops the car going further in. Our shape and the drawn road also differ by centimetres
 * in places, which the cap keeps from turning into kicks.
 */
export const MAX_CORRECTING_SPEED = 1;
/** The original's QuickStep iterations and over-relaxation (docs/executable/vehicle-handling.md). */
export const QUICKSTEP_ITERATIONS = 10;
export const QUICKSTEP_OVER_RELAXATION = 1.3;

/** A rigid body as the contact solve sees it. */
export interface ContactBody {
  mass: number;
  /** Centre of mass (world). */
  centre: THREE.Vector3;
  /** World inverse inertia tensor. */
  inverseInertia: THREE.Matrix3;
  /** Velocities the step would end with without the contacts (forces included). */
  linear: THREE.Vector3;
  angular: THREE.Vector3;
}

const arm = new THREE.Vector3();

/**
 * The road contacts as ODE's QuickStep solves soft, frictionless contact joints against the
 * static world: per contact, an impulse λ ≥ 0 along the normal, with
 * (J M⁻¹ Jᵀ + CFM / h) λ = min(ERP · max(depth − surface layer, 0) / h, `MAX_CORRECTING_SPEED`)
 * − J v, found by projected
 * Gauss–Seidel with over-relaxation. Returns the summed linear and angular impulses (added to
 * `linear` and `angular`), and leaves `body.linear`/`body.angular` as they end. Ours: Rapier
 * can't take custom contacts, so the impulse goes on the body before its step.
 */
export function solveRoadContacts(
  contacts: readonly ShapeContact[],
  body: ContactBody,
  h: number,
  linear: THREE.Vector3,
  angular: THREE.Vector3,
): void {
  linear.set(0, 0, 0);
  angular.set(0, 0, 0);
  const n = contacts.length;
  if (n === 0 || h <= 0) return;
  const rows = contacts.map((c) => {
    arm.subVectors(c.point, body.centre);
    const rn = new THREE.Vector3().crossVectors(arm, c.normal);
    // M⁻¹ Jᵀ, angular part.
    const iRn = rn.clone().applyMatrix3(body.inverseInertia);
    const k = 1 / body.mass + rn.dot(iRn) + ROAD_CONTACT_CFM / h;
    const depth = Math.max(c.depth - CONTACT_SURFACE_LAYER, 0);
    return {
      normal: c.normal,
      rn,
      iRn,
      k,
      rhs: Math.min((ROAD_CONTACT_ERP * depth) / h, MAX_CORRECTING_SPEED),
      lambda: 0,
    };
  });
  for (let it = 0; it < QUICKSTEP_ITERATIONS; it++) {
    for (const row of rows) {
      const jv = row.normal.dot(body.linear) + row.rn.dot(body.angular);
      const step =
        (QUICKSTEP_OVER_RELAXATION * (row.rhs - jv - (ROAD_CONTACT_CFM / h) * row.lambda)) / row.k;
      const lambda = Math.max(0, row.lambda + step);
      const delta = lambda - row.lambda;
      if (delta === 0) continue;
      row.lambda = lambda;
      body.linear.addScaledVector(row.normal, delta / body.mass);
      body.angular.addScaledVector(row.iRn, delta);
    }
  }
  for (const row of rows) {
    linear.addScaledVector(row.normal, row.lambda);
    angular.addScaledVector(row.rn, row.lambda);
  }
}
