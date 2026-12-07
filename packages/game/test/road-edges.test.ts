// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  crossSection,
  enclosedAt,
  loadRapier,
  MEASURED_EDGE_U,
  measureRoadEdges,
  profileU,
  roadSurface,
  sectionU,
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

describe("the cross-section and u", () => {
  it("puts the measured edges in the section's axes, edge 1 on the right", () => {
    const guide = straightGuide();
    const edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH)], guide);
    const at = guide.nearest([2, 0, -3], 10);
    const section = crossSection(edges, at);
    expect(section.x.x).toBeCloseTo(1);
    expect(section.y.y).toBeCloseTo(1);
    expect(section.z.z).toBeCloseTo(1);
    expect(section.edge1!.x).toBeCloseTo(HALF_WIDTH, 1);
    expect(section.edge7!.x).toBeCloseTo(-HALF_WIDTH, 1);
    expect(section.edge1!.z).toBe(0);
    // u from the edges: MEASURED_EDGE_U at each, 1 in the middle, and on past the edge.
    const u = (x: number) => sectionU(section, new THREE.Vector3(x, 0, -3))!;
    expect(u(HALF_WIDTH)).toBeCloseTo(MEASURED_EDGE_U, 2);
    expect(u(-HALF_WIDTH)).toBeCloseTo(2 - MEASURED_EDGE_U, 2);
    expect(u(0)).toBeCloseTo(1, 2);
    expect(u(HALF_WIDTH + 2)).toBeLessThan(MEASURED_EDGE_U);
  });

  it("reads u from the road's texture U, mirrored, with the export's scale undone", () => {
    // Texture U as exported: 0.095 at the left edge, 0.905 at the right (profile u 1.81, 0.19).
    const road: CollisionMesh = {
      ...strip(-HALF_WIDTH, HALF_WIDTH),
      textureU: Float32Array.from([0.095, 0.905, 0.905, 0.095]),
    };
    expect(profileU(0.5)).toBe(1);
    const world = createTrackWorld(rapier, [road]);
    const surface = roadSurface(world)!;
    expect(surface.at(new THREE.Vector3(HALF_WIDTH - 1e-3, 0, -50))).toBeCloseTo(0.19, 3);
    expect(surface.at(new THREE.Vector3(0, 0, -50))).toBeCloseTo(1, 3);
    expect(surface.at(new THREE.Vector3(5, 0, -50))).toBeCloseTo(1 - 0.81 / 2, 3);
    // Off the road surface: none.
    expect(surface.at(new THREE.Vector3(5, 1, -50))).toBeNull();
    expect(roadSurface(createTrackWorld(rapier, [strip(-1, 1)]))).toBeUndefined();
    world.free();
  });

  it("marks road with no edges on either side as enclosed, and gaps as not", () => {
    const edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH, 200, -500), strip(-2, 2, -500, -2000)]);
    expect(enclosedAt(edges, 10)).toBe(false);
    expect(enclosedAt(edges, 100)).toBe(true);
    expect(enclosedAt(edges, 205)).toBe(false);
  });
});

describe("the original's road edge in the Rapier world", () => {
  /** Invented edge settings (not the game's): a strip 2.2 m wide inside each edge. */
  const edgeSettings = {
    ...settings,
    grind_u_min: 0.1,
    grind_u_max: 0.35,
    grind_min_speed: 8,
    grind_edgecatch_wall_strength: 1000,
    grind_edgecatch_damping: 1,
    grindlock_exit_grind_acc: 10,
    edge_impact_min_impact_vel: 8,
  };
  let edges: RoadEdges;
  beforeAll(() => {
    edges = edgesOf([strip(-HALF_WIDTH, HALF_WIDTH)]);
  });

  /**
   * A car on the line at `speed`, `degrees` to the right of straight ahead, `height` metres up
   * and `x` metres to the right, then `steps` ticks of `controls` (full throttle by default).
   */
  function launch(
    speed: number,
    degrees: number,
    options: {
      edges?: boolean;
      height?: number;
      x?: number;
      steps?: number;
      controls?: (step: number) => { throttle: number; steer: number };
    },
  ) {
    const world = createTrackWorld(rapier, [strip(-HALF_WIDTH, HALF_WIDTH)]);
    const car = new Vehicle(rapier, world, edgeSettings, straightGuide(), {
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
    const p = car.body.translation();
    car.body.setTranslation(
      { x: p.x + (options.x ?? 0), y: p.y + (options.height ?? 0), z: p.z },
      true,
    );
    const log = {
      maxX: -Infinity,
      x: [] as number[],
      impacts: 0,
      locked: [] as boolean[],
      cooldown: [] as boolean[],
      grinding: 0,
      wrecked: false,
      finite: true,
    };
    for (let i = 0; i < (options.steps ?? 120); i++) {
      const c = options.controls?.(i) ?? { throttle: 1, steer: 0 };
      sim.step(() => ({ ...c, brake: 0, boost: false }));
      const x = car.body.translation().x;
      log.x.push(x);
      log.maxX = Math.max(log.maxX, x);
      log.locked.push(car.state.edgeLocked);
      log.cooldown.push(car.handling.state.lockCooldown);
      if (car.state.edgeImpact > 0) log.impacts++;
      if (car.state.grinding) log.grinding++;
      log.wrecked ||= car.state.wrecked;
      log.finite &&= [car.body.translation(), car.body.linvel(), car.body.angvel()].every((v) =>
        [v.x, v.y, v.z].every(Number.isFinite),
      );
    }
    world.free();
    return { ...log, car };
  }

  it("lets the car run off the road without the edges", () => {
    expect(launch(40, 20, { edges: false }).maxX).toBeGreaterThan(HALF_WIDTH + 5);
  });

  it("bounces a car heading for the edge back onto the road (edge impact), without a lock", () => {
    const run = launch(40, 20, {});
    expect(run.impacts).toBeGreaterThan(0);
    expect(run.grinding).toBeGreaterThan(0);
    expect(run.maxX).toBeLessThan(HALF_WIDTH);
    expect(run.locked.some(Boolean)).toBe(false);
    expect(run.wrecked).toBe(false);
  });

  it("puts a centre past the edge back on the edge line (edge catch)", () => {
    // Past the strip, on the road: no impact, the catch holds the centre at the edge.
    const run = launch(40, 0, { x: HALF_WIDTH + 0.5, steps: 10 });
    expect(run.x[0]).toBeCloseTo(HALF_WIDTH, 1);
    expect(run.maxX).toBeLessThan(HALF_WIDTH + 0.1);
  });

  it("locks a car that lands in the strip, holds it past the edge, and lets the throttle free it", () => {
    // Dropped next to the right edge, coasting, then throttle with the nose turned left.
    const run = launch(45, 0, {
      x: 8.5,
      height: 1.5,
      steps: 240,
      controls: (i) => (i < 90 ? { throttle: 0, steer: 0 } : { throttle: 1, steer: -1 }),
    });
    const first = run.locked.indexOf(true);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(60);
    // Held on the line 0.7 beyond the edge while coasting, steady (ours: the spring is stable in Rapier at 60 Hz).
    const held = run.x.slice(first + 30, 90);
    expect(held.length).toBeGreaterThan(10);
    for (const x of held) expect(Math.abs(x - (HALF_WIDTH + 0.7))).toBeLessThan(0.5);
    expect(run.locked.slice(first, 90).every(Boolean)).toBe(true);
    // Freed by the throttle: only its release (and the one ahead, absent here) starts the
    // cooldown, so the tick the lock ends must start it. Then back on the road.
    const released = run.locked.indexOf(false, 90);
    expect(released).toBeGreaterThanOrEqual(90);
    expect(run.cooldown[released - 1]).toBe(false);
    expect(run.cooldown[released]).toBe(true);
    expect(run.locked.slice(150).some(Boolean)).toBe(false);
    expect(run.x[run.x.length - 1]).toBeLessThan(HALF_WIDTH);
    expect(run.wrecked).toBe(false);
    expect(run.finite).toBe(true);
  });
});
