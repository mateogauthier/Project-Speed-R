// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road's edges along the driving line, measured on the baked road mesh. The original's edge
 * code (handling/edge.ts) reads two vertices of the road's cross-section profile as the edges
 * (`0x004dac50`); the profiles (`profile_dictionary.xds`) aren't decoded yet, so we find the edges
 * by walking across the road surface with ray casts, and stand them in for those vertices
 * (`crossSection`).
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { CrossSection } from "./handling/state.ts";
import { GROUP_ROAD, groups, type Rapier } from "./physics-world.ts";
import type { GuideQuery, TrackGuide } from "./track-guide.ts";

/** Step (m) of the walk across the road; the edge is then refined by bisection. */
const EDGE_STEP = 0.5;
const EDGE_REFINE = 4;
/** Furthest an edge is looked for from the driving line (m). The widest road is about 30 m. */
const EDGE_MAX_DISTANCE = 40;
/** Rays start this far above the road surface and reach as far below it (m). */
const PROBE_HEIGHT = 1.5;
/** Rays from the driving line itself start higher, since the spline may sit off the surface. */
const CENTRE_PROBE_HEIGHT = 4;
/**
 * Hit normals turning more than this (cos of the angle) from the last one are ignored: rays that
 * land exactly on a seam between road segments return the seam's edge normal.
 */
const MAX_NORMAL_TURN = Math.cos(0.5);
/** Distance (m) from the centre hit to the hits that give the road's normal there. */
const NORMAL_SPAN = 0.5;
/**
 * Roads measured narrower than this (m) are taken as failed measurements and get no edges: where
 * the road twists far from the spline's up vector (corkscrews), the walk can stop at once. The
 * narrowest road profile is 10 units wide (see docs/formats/track-layout.md).
 */
const MIN_ROAD_WIDTH = 8;
/** Gaps narrower than this (m) between road segments don't count as an edge. */
const MAX_GAP = 1;

/** One side's edge at one guide sample. */
export interface RoadEdge {
  /** Point on the road surface at the edge. */
  point: THREE.Vector3;
  /** Unit direction out of the road, in the road surface, across the driving direction. */
  outward: THREE.Vector3;
  /** Road surface normal at the edge. */
  normal: THREE.Vector3;
}

/**
 * Left and right road edges for each guide sample, or `null` where there is no edge within reach
 * (no road under the driving line, as over a jump, or road all the way out, as at a fork).
 */
export interface RoadEdges {
  left: (RoadEdge | null)[];
  right: (RoadEdge | null)[];
  /**
   * The road surface's normal under the driving line, or `null` where there is no road under it.
   * It can be far from the spline's up: 50–70° in Onuris's corkscrew (t02 medium, piece 56).
   */
  up: (THREE.Vector3 | null)[];
}

/** Measures the road edges for every sample of `guide` in `world`'s road colliders. */
export function measureRoadEdges(
  rapier: Rapier,
  world: RAPIER.World,
  guide: TrackGuide,
): RoadEdges {
  const filter = groups(0xffff, GROUP_ROAD);
  const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  /**
   * Road surface below `origin` along `-normal` within `reach`, or null. The hit keeps `normal`
   * if the surface's own normal turns too far from it.
   */
  const probe = (origin: THREE.Vector3, normal: THREE.Vector3, reach: number) => {
    ray.origin = { x: origin.x, y: origin.y, z: origin.z };
    ray.dir = { x: -normal.x, y: -normal.y, z: -normal.z };
    const hit = world.castRayAndGetNormal(ray, reach, true, undefined, filter);
    if (!hit) return null;
    const n = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
    n.normalize();
    if (n.dot(normal) < 0) n.negate();
    return {
      point: origin.clone().addScaledVector(normal, -hit.timeOfImpact),
      normal: n.dot(normal) >= MAX_NORMAL_TURN ? n : normal.clone(),
    };
  };

  const left: (RoadEdge | null)[] = [];
  const right: (RoadEdge | null)[] = [];
  const roadUp: (THREE.Vector3 | null)[] = [];
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  const origin = new THREE.Vector3();
  for (const s of guide.samples) {
    forward.set(...s.forward);
    up.set(...s.up);
    origin.set(...s.position).addScaledVector(up, CENTRE_PROBE_HEIGHT);
    const centre = probe(origin, up, 2 * CENTRE_PROBE_HEIGHT);
    if (centre) {
      // The road may be banked far from the spline's up vector, and a ray landing on a seam
      // returns the seam's normal, so take the normal from the surface around the hit instead.
      const surface = surfaceNormal(centre.point, up, forward);
      if (surface) centre.normal.copy(surface);
    }
    roadUp.push(centre ? centre.normal.clone() : null);
    if (!centre) {
      left.push(null);
      right.push(null);
      continue;
    }
    const l = walk(centre, -1);
    const r = walk(centre, 1);
    // Each edge must lie on its own side of the line, and together they must span a road.
    const side = new THREE.Vector3().crossVectors(forward, centre.normal);
    const lOk = l !== null && l.point.clone().sub(centre.point).dot(side) < 0;
    const rOk = r !== null && r.point.clone().sub(centre.point).dot(side) > 0;
    const narrow = lOk && rOk && l.point.distanceTo(r.point) < MIN_ROAD_WIDTH;
    left.push(lOk && !narrow ? l : null);
    right.push(rOk && !narrow ? r : null);
  }
  return { left, right, up: roadUp };

  /**
   * Normal of the road surface around `point` (on it), from four nearby hits ±`NORMAL_SPAN`
   * along and across the driving direction, or null if any misses.
   */
  function surfaceNormal(point: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3) {
    const side = new THREE.Vector3().crossVectors(forward, up).normalize();
    const at = (dir: THREE.Vector3, sign: number) =>
      probe(
        origin
          .copy(point)
          .addScaledVector(dir, sign * NORMAL_SPAN)
          .addScaledVector(up, CENTRE_PROBE_HEIGHT),
        up,
        2 * CENTRE_PROBE_HEIGHT,
      )?.point;
    const l = at(side, -1);
    const r = at(side, 1);
    const b = at(forward, -1);
    const f = at(forward, 1);
    if (!l || !r || !b || !f) return null;
    const n = new THREE.Vector3().crossVectors(r.sub(l), b.sub(f)).normalize();
    if (n.dot(up) < 0) n.negate();
    return n;
  }

  /** Walks across the road from `start` to the `side` (−1 left, +1 right) until it ends. */
  function walk(start: { point: THREE.Vector3; normal: THREE.Vector3 }, side: number) {
    let last = start;
    let travelled = 0;
    const across = new THREE.Vector3();
    /** Direction across the road on the surface at `at`. */
    const direction = (at: { normal: THREE.Vector3 }) =>
      across.crossVectors(forward, at.normal).multiplyScalar(side).normalize();
    const probeAt = (from: typeof start, distance: number) =>
      probe(
        origin
          .copy(from.point)
          .addScaledVector(direction(from), distance)
          .addScaledVector(from.normal, PROBE_HEIGHT),
        from.normal,
        2 * PROBE_HEIGHT,
      );
    while (travelled < EDGE_MAX_DISTANCE) {
      // Step across; on a miss, look a little further for the road continuing past a gap.
      let next = null;
      let step = EDGE_STEP;
      for (; step <= MAX_GAP + EDGE_STEP && !next; step += EDGE_STEP) next = probeAt(last, step);
      if (!next) break;
      last = next;
      travelled += step - EDGE_STEP;
    }
    if (travelled >= EDGE_MAX_DISTANCE) return null;
    // Bisect the last step for the edge.
    let lo = 0;
    let hi = EDGE_STEP;
    let edge = last;
    for (let i = 0; i < EDGE_REFINE; i++) {
      const mid = (lo + hi) / 2;
      const hit = probeAt(last, mid);
      if (hit) {
        lo = mid;
        edge = hit;
      } else hi = mid;
    }
    return {
      point: edge.point,
      outward: direction(edge).clone(),
      normal: edge.normal,
    };
  }
}

/**
 * The road's cross-section at a point of the driving line, as the original's edge code sees it
 * (the track frame `+0x200` and the edge points `+0x2c0`, `+0x2cc` of `0x004dac50`). Ours: the
 * frame's first axis is `forward × up` (the track's right; the reading under which the
 * original's edge functions agree, docs/executable/road-edges.md), its up the measured road
 * normal where there is one, and the two profile vertices are the measured edges, interpolated
 * between guide samples: vertex 1 the right edge, vertex 7 the left. A side whose edge isn't
 * measured at both samples has none, and so does one that looks like a failed measurement (ours):
 * closer than half the narrowest road (`MIN_ROAD_WIDTH`) to the line (so two edges are always at
 * least that far apart), or jumping across the road between the samples (`MAX_EDGE_STEP`). The
 * edges are put in the section's own axes, with z = 0.
 */
export function crossSection(edges: RoadEdges, guide: GuideQuery): CrossSection {
  const n = edges.up.length;
  const i = guide.index;
  const j = (i + 1) % n;
  const f = guide.fraction;
  const origin = new THREE.Vector3(...guide.position);
  const forward = new THREE.Vector3(...guide.forward);
  const y = new THREE.Vector3(...guide.up);
  const a = edges.up[i];
  const b = edges.up[j];
  if (a && b) y.lerpVectors(a, b, f);
  else if (a || b) y.copy((a ?? b)!);
  y.normalize();
  const x = new THREE.Vector3().crossVectors(forward, y);
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
  x.normalize();
  y.crossVectors(x, forward).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  const across = (p: THREE.Vector3) => x.dot(p.clone().sub(origin));
  const edge = (side: (RoadEdge | null)[], sign: number) => {
    const p = side[i];
    const q = side[j];
    if (!p || !q) return null;
    // A jump between the samples is a failed measurement, not the road (ours).
    if (Math.abs(across(p.point) - across(q.point)) > MAX_EDGE_STEP) return null;
    const point = new THREE.Vector3().lerpVectors(p.point, q.point, f).sub(origin);
    const local = new THREE.Vector3(point.dot(x), point.dot(y), 0);
    return local.x * sign > MIN_ROAD_WIDTH / 2 ? local : null;
  };
  const edge1 = edge(edges.right, 1);
  const edge7 = edge(edges.left, -1);
  return { origin, x, y, z, edge1, edge7 };
}

/**
 * Ours: an edge that moves across the road by more than this (m) from one guide sample to the
 * next is taken as a failed measurement there (the edge code would otherwise throw a car across
 * the road, and the catch wrecks it past 10 m). Road flares are much gentler.
 */
const MAX_EDGE_STEP = 2;

/**
 * Where no road texture U is known (roads without texture coordinates, as in tests), `u` comes
 * from the measured edges instead: linear across the road, 1 halfway between the edges, and this
 * value at each edge (ours: the texture U found 0.1 m inside the measured edges, folded, on every
 * layout). Past an edge it keeps going, so a wheel there falls below `grind_u_min`.
 */
export const MEASURED_EDGE_U = 0.19;

/**
 * The profile's `u` of a world point from the cross-section's edges (`MEASURED_EDGE_U`), in the
 * driving direction: below 1 towards edge 1 (the right). Null where an edge is missing.
 */
export function sectionU(section: CrossSection, point: THREE.Vector3): number | null {
  const { edge1, edge7 } = section;
  if (!edge1 || !edge7) return null;
  const half = (edge1.x - edge7.x) / 2;
  if (!(half > 0)) return null;
  const across = section.x.dot(point.clone().sub(section.origin));
  return 1 - ((1 - MEASURED_EDGE_U) * (across - (edge1.x + edge7.x) / 2)) / half;
}

/**
 * Stands in for the key-frame flag `+0xc` the original reads ahead of the car (`0x004dbbf0`), which
 * looks like it marks an enclosed section (ours, docs/executable/road-edges.md): road under the
 * driving line but no edge measured on either side, as in tubes and corkscrews.
 */
export const enclosedAt = (edges: RoadEdges, index: number): boolean =>
  edges.up[index] != null && !edges.left[index] && !edges.right[index];
