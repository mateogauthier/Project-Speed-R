// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  measureRoadEdges,
  Simulation,
  TrackGuide,
  Vehicle,
  type CollisionMesh,
  type Rapier,
  type RoadEdges,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

const HALF_WIDTH = 10;

/** Flat road strips (x from `x0` to `x1`) along −Z from z = 200 to −2000, as triangle meshes. */
function strip(x0: number, x1: number, z0 = 200, z1 = -2000): CollisionMesh {
  return {
    positions: Float32Array.from([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1]),
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
  };
}

/** A straight driving line along −Z through the origin (sample 10), closed by a far loop. */
function straightGuide(): TrackGuide {
  const points: { position: Vec3; up: Vec3 }[] = [];
  for (let z = 100; z >= -1900; z -= 10) points.push({ position: [0, 0, z], up: [0, 1, 0] });
  for (let z = -1900; z <= 0; z += 100) points.push({ position: [-500, 0, z], up: [0, 1, 0] });
  for (let z = 100; z > 0; z -= 100) points.push({ position: [-250, 0, z + 50], up: [0, 1, 0] });
  return TrackGuide.fromPoints(points);
}

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

function edgesOf(road: CollisionMesh[], guide = straightGuide()) {
  const world = createTrackWorld(rapier, road);
  world.step(); // builds the query structures
  const edges = measureRoadEdges(rapier, world, guide);
  world.free();
  return edges;
}

describe("measureRoadEdges", () => {
  it("finds both edges of a straight road", () => {
    const edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH)]);
    for (const i of [1, 10, 100]) {
      expect(edges.left[i]!.point.x).toBeCloseTo(-HALF_WIDTH, 1);
      expect(edges.right[i]!.point.x).toBeCloseTo(HALF_WIDTH, 1);
      expect(edges.right[i]!.outward.x).toBeCloseTo(1);
      expect(edges.left[i]!.outward.x).toBeCloseTo(-1);
      expect(edges.right[i]!.normal.y).toBeCloseTo(1);
    }
  });

  it("steps over narrow gaps between road segments", () => {
    const edges = edgesOf([strip(-HALF_WIDTH, 1), strip(1.4, 4), strip(4.6, HALF_WIDTH)]);
    expect(edges.right[10]!.point.x).toBeCloseTo(HALF_WIDTH, 1);
    expect(edges.left[10]!.point.x).toBeCloseTo(-HALF_WIDTH, 1);
  });

  it("measures the road's normal under the line, even far from the spline's up", () => {
    // The road banked 50° about the line, while the guide's up stays vertical.
    const a = 50 * (Math.PI / 180);
    const [c, s] = [Math.cos(a) * HALF_WIDTH, Math.sin(a) * HALF_WIDTH];
    const banked: CollisionMesh = {
      positions: Float32Array.from([-c, -s, 200, c, s, 200, c, s, -2000, -c, -s, -2000]),
      indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
    };
    const edges = edgesOf([banked]);
    const up = edges.up[10]!;
    expect(up.x).toBeCloseTo(-Math.sin(a), 3);
    expect(up.y).toBeCloseTo(Math.cos(a), 3);
    expect(edges.up[205]).toBeNull(); // the return leg has no road
  });

  it("has no edges without road under the line, or on implausibly narrow road", () => {
    const edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH, 200, -500), strip(-2, 2, -500, -2000)]);
    expect(edges.left[10]).not.toBeNull();
    // Samples beyond z = −500 run along a 4 m strip; the return leg has no road at all.
    expect(edges.left[100]).toBeNull();
    expect(edges.right[100]).toBeNull();
    expect(edges.left[205]).toBeNull();
  });
});

describe("road edges", () => {
  let edges: RoadEdges;
  beforeAll(() => {
    edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH)]);
  });

  /**
   * Launches a car from the line at `speed`, `degrees` to the right of straight ahead, `height`
   * metres up, and drives on with no steering for `seconds`.
   */
  function launch(speed: number, degrees: number, options: { edges?: boolean; height?: number }) {
    const world = createTrackWorld(rapier, [strip(-HALF_WIDTH, HALF_WIDTH)]);
    const car = new Vehicle(rapier, world, settings, straightGuide(), {
      startIndex: 10,
      edges: options.edges === false ? undefined : edges,
    });
    const sim = new Simulation(world, [car]);
    const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
    for (let i = 0; i < 30; i++) sim.step(() => idle); // settle on the springs
    const a = (degrees * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
    car.body.setRotation(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir),
      true,
    );
    car.body.setLinvel(dir.clone().multiplyScalar(speed), true);
    if (options.height) {
      const p = car.body.translation();
      car.body.setTranslation({ x: p.x, y: p.y + options.height, z: p.z }, true);
    }
    const log = { maxX: -Infinity, grinding: 0, impacts: 0 };
    for (let i = 0; i < 120; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: 0, boost: false }));
      log.maxX = Math.max(log.maxX, car.state.position.x);
      if (car.state.grinding) log.grinding++;
      if (car.state.edgeImpact > 0) log.impacts++;
    }
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.state.quaternion);
    world.free();
    return { ...log, car, forward };
  }

  it("lets the car run off the road without them", () => {
    expect(launch(40, 20, { edges: false }).maxX).toBeGreaterThan(HALF_WIDTH + 5);
  });

  it("catches a glancing hit: the car grinds along the edge, parallel to it, and keeps going", () => {
    const { maxX, grinding, impacts, car, forward } = launch(40, 20, {});
    expect(maxX).toBeLessThan(HALF_WIDTH);
    expect(grinding).toBeGreaterThan(10);
    expect(impacts).toBe(0);
    expect(Math.abs(forward.x)).toBeLessThan(0.1);
    expect(car.state.wrecked).toBe(false);
    expect(car.state.speed).toBeGreaterThan(30);
  });

  it("turns a steep, fast hit into an impact, and still holds the car", () => {
    const { maxX, impacts } = launch(40, 70, {});
    expect(impacts).toBe(1);
    expect(maxX).toBeLessThan(HALF_WIDTH);
  });

  it("doesn't catch a car flying over the edge", () => {
    expect(launch(60, 45, { height: 6 }).maxX).toBeGreaterThan(HALF_WIDTH + 5);
  });
});
