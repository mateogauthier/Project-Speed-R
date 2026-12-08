// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  sceneryFromResources,
  sceneryKind,
  Simulation,
  TrackGuide,
  Vehicle,
  type Rapier,
  type SceneryKind,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

/** A flat road plate, 2 km wide. */
const plate = {
  positions: Float32Array.from([-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000]),
  indices: Uint32Array.from([0, 2, 1, 0, 3, 2]),
};

/** A straight driving line along −Z through the origin (sample 10), closed by a far return leg. */
function straightGuide(): TrackGuide {
  const points: { position: Vec3; up: Vec3 }[] = [];
  for (let z = 100; z >= -900; z -= 10) points.push({ position: [0, 0, z], up: [0, 1, 0] });
  for (let z = -900; z <= 0; z += 100) points.push({ position: [-500, 0, z], up: [0, 1, 0] });
  for (let z = 100; z > 0; z -= 100) points.push({ position: [-250, 0, z + 50], up: [0, 1, 0] });
  return TrackGuide.fromPoints(points);
}

/** A wall 3 m high, 40 m wide and 2 m thick across the road, its near face at z = −49. */
const WALL = {
  name: "wall",
  unknownShapes: [],
  shapes: [
    {
      type: "BOX" as const,
      material: "",
      size: [40, 3, 2] as Vec3,
      rotation: [0, 0, 0] as Vec3,
      position: [0, 1.5, -50] as Vec3,
    },
  ],
};

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** Drives a car at full throttle from the origin towards a wall of `kind` for 6 s. */
function driveAtWall(kind: SceneryKind) {
  const world = createTrackWorld(rapier, [plate], [{ physics: WALL, kind }]);
  const car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
  const sim = new Simulation(world, [car]);
  let minZ = Infinity;
  let cause = null;
  for (let i = 0; i < 60 * 6; i++) {
    sim.step(() => ({ throttle: 1, brake: 0, steer: 0, boost: false }));
    minZ = Math.min(minZ, car.state.position.z);
    cause ??= car.state.wreckCause;
  }
  world.free();
  return { minZ, cause };
}

describe("scenery", () => {
  it("takes its kind from the resource name, as the original's loader", () => {
    expect(sceneryKind("WATER")).toBe("water");
    expect(sceneryKind("CONCRETE")).toBe("concrete");
    expect(sceneryKind("NOHURT")).toBe("nohurt");
    expect(sceneryKind("NOHURT_rocks")).toBe("nohurt"); // the start of the name counts
    expect(sceneryKind("environment_physics2")).toBe("wreck");
    expect(sceneryKind("water")).toBe("wreck"); // case and all
    expect(sceneryKind("big_WATER")).toBe("wreck");
  });

  it("loads only the files the resource list names, matched by file name", () => {
    const files = new Map([
      ["t09_phx_pond", WALL],
      ["t09_phx_unlisted", WALL],
    ]);
    const scenery = sceneryFromResources(
      [
        { name: "WATER", path: "tracks/T09/physics/T09_phx_pond.xds" },
        { name: "NOHURT", path: "tracks/T09/physics/t09_phx_missing.xds" },
      ],
      files,
    );
    expect(scenery).toEqual([{ physics: WALL, kind: "water" }]);
  });

  it("lets a car through water, and stops it at other scenery", () => {
    const water = driveAtWall("water");
    expect(water.minZ).toBeLessThan(-80);
    expect(water.cause).toBeNull();
    for (const kind of ["concrete", "nohurt"] as const) {
      const { minZ, cause } = driveAtWall(kind);
      expect(minZ, kind).toBeGreaterThan(-49);
      expect(cause, kind).toBeNull();
    }
  });

  it("wrecks a car that touches scenery of any other name", () => {
    const { minZ, cause } = driveAtWall("wreck");
    expect(minZ).toBeGreaterThan(-49);
    expect(cause).toBe("scenery");
  });

  it("leaves a car on the road clear of the terrain, and wrecks one that falls onto it", () => {
    // Terrain 40 × 20 m: a ridge 1 m high across the road at z = −50, 1 m deep either side.
    const ridge = terrain(
      [-20, 0, -60],
      40,
      20,
      [-100, -100, -100, 100, 100, 100, -100, -100, -100],
    );
    let world = createTrackWorld(rapier, [plate], [{ physics: ridge, kind: "wreck" }]);
    let car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
    let sim = new Simulation(world, [car]);
    let minZ = Infinity;
    for (let i = 0; i < 60 * 6; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: 0, boost: false }));
      minZ = Math.min(minZ, car.state.position.z);
      expect(car.state.wreckCause).toBeNull();
    }
    expect(minZ).toBeLessThan(-80);
    world.free();

    // No road at all: the car drops 2 m onto flat terrain.
    const ground = terrain([-50, -2, -50], 100, 100, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    world = createTrackWorld(rapier, [], [{ physics: ground, kind: "wreck" }]);
    car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
    sim = new Simulation(world, [car]);
    let cause = null;
    for (let i = 0; i < 60 * 2 && !cause; i++) {
      sim.step(() => ({ throttle: 0, brake: 0, steer: 0, boost: false }));
      cause = car.state.wreckCause;
    }
    expect(cause).toBe("scenery");
    world.free();
  });
});

/** A 3 × 3 terrain heightfield with its corner at `corner`, samples in centimetres. */
function terrain(corner: Vec3, sizeX: number, sizeZ: number, samples: number[]) {
  return {
    name: "terrain",
    unknownShapes: [],
    shapes: [
      {
        type: "HEIGHTFIELD" as const,
        material: "",
        columns: 3,
        rows: 3,
        samples: Int16Array.from(samples),
        sizeX,
        sizeZ,
        heightScale: 0.01,
        rotation: [0, 0, 0] as Vec3,
        position: corner,
      },
    ],
  };
}
