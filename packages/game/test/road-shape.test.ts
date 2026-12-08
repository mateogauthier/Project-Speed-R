// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road's shape as the cars touch it (road-shape.ts), on a made-up shape: a flat road 10 m
 * wide with kerbs, in a frame at the origin with x along world x, y up and the track along −Z.
 */

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  capsuleShapeContacts,
  castShapeRay,
  CONTACT_SURFACE_LAYER,
  MAX_CORRECTING_SPEED,
  ROAD_CONTACT_CFM,
  ROAD_CONTACT_ERP,
  solveRoadContacts,
  type RoadShape,
  type ShapeContact,
} from "../src/index.ts";

/**
 * The outline: underside centre, round the −x side up to a kerb, across the top to +x and back
 * down, with `u` 0 to 2 around it. The tests skip three vertices at each end.
 */
const OUTLINE: [number, number][] = [
  [0, -3],
  [-6, -3],
  [-6, 0.2],
  [-5.5, 0.2],
  [-5, 0],
  [0, 0],
  [5, 0],
  [5.5, 0.2],
  [6, 0.2],
  [6, -3],
  [0, -3],
];

function shape(options: { pitch?: number; roof?: boolean } = {}): RoadShape {
  const outline = OUTLINE.map((p, i) => ({ p, u: (2 * i) / (OUTLINE.length - 1) }));
  // A tube's roof 4 m up, facing down: the outline runs the other way across its top.
  const roof = [
    [0, 8],
    [6, 8],
    [6, 4],
    [5, 4],
    [0, 4],
    [-5, 4],
    [-6, 4],
    [-6, 8],
    [0, 8],
  ].map((p, i) => ({ p: p as [number, number], u: i / 4 }));
  // The frame ahead, turned up by `pitch` (a crest's or a dip's curve).
  const pitch = options.pitch ?? 0;
  const aheadZ = new THREE.Vector3(0, Math.sin(pitch), -Math.cos(pitch));
  const aheadY = new THREE.Vector3(0, Math.cos(pitch), Math.sin(pitch));
  // On a curve of radius 1 / pitch, 1 m on the road rises by about pitch / 2.
  const ahead = new THREE.Vector3(0, pitch / 2, -1);
  return {
    origin: new THREE.Vector3(),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 1, 0),
    z: new THREE.Vector3(0, 0, -1),
    outline,
    roof: options.roof ? roof : null,
    ahead: { origin: ahead, x: new THREE.Vector3(1, 0, 0), y: aheadY, z: aheadZ },
  };
}

const down = new THREE.Vector3(0, -1, 0);

describe("a wheel ray against the road's shape", () => {
  it("meets the driving surface with its normal and u", () => {
    const hit = castShapeRay(shape(), new THREE.Vector3(2.5, 1, 0), down, 2)!;
    expect(hit.distance).toBeCloseTo(1);
    expect(hit.normal.y).toBeCloseTo(1);
    // Halfway between vertex 5 (u 1) and vertex 6 (u 1.2).
    expect(hit.u).toBeCloseTo(1.1);
  });

  it("is the same anywhere along the track: the cross-section is swept", () => {
    const hit = castShapeRay(shape(), new THREE.Vector3(2.5, 1, -0.7), down, 2)!;
    expect(hit.distance).toBeCloseTo(1);
  });

  it("meets the kerb's slope, and misses past the ray's end and off the top", () => {
    expect(castShapeRay(shape(), new THREE.Vector3(5.25, 1, 0), down, 2)!.distance).toBeCloseTo(
      0.9,
    );
    expect(castShapeRay(shape(), new THREE.Vector3(2.5, 3, 0), down, 2)).toBeNull();
    expect(castShapeRay(shape(), new THREE.Vector3(8, 1, 0), down, 5)).toBeNull();
  });

  it("takes the nearer of the road and a tube's roof", () => {
    const up = new THREE.Vector3(0, 1, 0);
    const hit = castShapeRay(shape({ roof: true }), new THREE.Vector3(1, 3, 0), up, 2)!;
    expect(hit.distance).toBeCloseTo(1);
    expect(hit.normal.y).toBeCloseTo(-1);
  });

  it("turns its normal with the track's curve along it", () => {
    const hit = castShapeRay(shape({ pitch: 0.1 }), new THREE.Vector3(0, 1, 0), down, 2)!;
    // The track rises ahead (−Z): the surface's normal leans back (+Z), across the direction.
    expect(hit.normal.z).toBeGreaterThan(0.01);
    expect(hit.normal.length()).toBeCloseTo(1);
  });
});

describe("a capsule against the road's shape", () => {
  const contacts = (a: THREE.Vector3, b: THREE.Vector3, s = shape()) => {
    const out: ShapeContact[] = [];
    capsuleShapeContacts(s, a, b, 0.5, out);
    return out;
  };

  it("touches at both ends when it lies along the track, as deep as it sinks", () => {
    const out = contacts(new THREE.Vector3(1, 0.3, 1.5), new THREE.Vector3(1, 0.3, -1.5));
    expect(out).toHaveLength(2);
    for (const c of out) {
      expect(c.depth).toBeCloseTo(0.2);
      expect(c.normal.y).toBeCloseTo(1);
      expect(c.point.y).toBeCloseTo(0);
    }
    expect(out.map((c) => c.point.z).sort()).toEqual([-1.5, 1.5]);
  });

  it("has no contact above the radius", () => {
    expect(contacts(new THREE.Vector3(1, 0.6, 1), new THREE.Vector3(1, 0.6, -1))).toHaveLength(0);
  });

  it("is pushed up, deeper, when its axis is below the surface", () => {
    const out = contacts(new THREE.Vector3(1, -0.1, 1), new THREE.Vector3(1, -0.1, -1));
    expect(out.length).toBeGreaterThan(0);
    for (const c of out) {
      expect(c.normal.y).toBeCloseTo(1);
      expect(c.depth).toBeCloseTo(0.6);
    }
  });

  it("touches across the track with the end nearer the surface", () => {
    const out = contacts(new THREE.Vector3(-1, 0.3, 0), new THREE.Vector3(1, 0.4, 0));
    expect(out.length).toBeGreaterThan(0);
    const deepest = Math.max(...out.map((c) => c.depth));
    expect(deepest).toBeCloseTo(0.2);
  });

  it("leaves out the underside and the outer walls", () => {
    // Beside the road's outer wall (x = −6), below the kerb: not a solid part.
    expect(contacts(new THREE.Vector3(-6.3, -1, 1), new THREE.Vector3(-6.3, -1, -1))).toHaveLength(
      0,
    );
  });
});

describe("the road contacts' soft, frictionless push", () => {
  const body = (vy: number) => ({
    mass: 1000,
    centre: new THREE.Vector3(0, 0.5, 0),
    inverseInertia: new THREE.Matrix3().multiplyScalar(1 / 1000),
    linear: new THREE.Vector3(0, vy, 0),
    angular: new THREE.Vector3(),
  });
  const contact = (x: number, depth: number): ShapeContact => ({
    point: new THREE.Vector3(x, 0, 0),
    normal: new THREE.Vector3(0, 1, 0),
    depth,
    u: 1,
  });
  const h = 1 / 60;

  it("stops a falling body and lifts it by a share (ERP) of the depth per step, up to a cap", () => {
    const b = body(-2);
    const linear = new THREE.Vector3();
    const angular = new THREE.Vector3();
    solveRoadContacts([contact(-1, 0.04), contact(1, 0.04)], b, h, linear, angular);
    // ERP · (depth − surface layer) / h upwards, softened by the CFM: two rows that share the
    // body converge to v = target − (target − v0) · (CFM / h) / (2 / m + CFM / h).
    const target = (ROAD_CONTACT_ERP * (0.04 - CONTACT_SURFACE_LAYER)) / h;
    const soft = ROAD_CONTACT_CFM / h;
    expect(b.linear.y).toBeCloseTo(target - ((target + 2) * soft) / (2 / 1000 + soft), 3);
    expect(linear.y).toBeCloseTo(1000 * (b.linear.y + 2), 6);
    // Symmetric contacts: no turn.
    expect(angular.length()).toBeCloseTo(0);
    expect(b.angular.length()).toBeCloseTo(0);
  });

  it("pushes a deep body out no faster than the cap", () => {
    const b = body(-2);
    solveRoadContacts([contact(0, 0.4)], b, h, new THREE.Vector3(), new THREE.Vector3());
    const soft = ROAD_CONTACT_CFM / h;
    expect(b.linear.y).toBeCloseTo(
      MAX_CORRECTING_SPEED - ((MAX_CORRECTING_SPEED + 2) * soft) / (1 / 1000 + soft),
      3,
    );
  });

  it("never pulls a body that moves away", () => {
    const b = body(5);
    const linear = new THREE.Vector3();
    solveRoadContacts([contact(0, 0.01)], b, h, linear, new THREE.Vector3());
    expect(linear.length()).toBe(0);
    expect(b.linear.y).toBe(5);
  });
});
