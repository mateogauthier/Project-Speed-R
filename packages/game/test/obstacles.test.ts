// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  layoutPath,
  sampleSpline,
  type TrackLayout,
  type TrackProfile,
  type Vec3,
} from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  obstacleDamage,
  obstacleItems,
  placementIndex,
  Simulation,
  TrackGuide,
  TrackObstacles,
  Vehicle,
  type ObstacleBreak,
  type Rapier,
} from "../src/index.ts";
import { inventedSettings } from "./invented-settings.ts";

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

/** An upright obstacle on the road at z. */
const obstacleAt = (z: number) => ({
  name: "obstacle",
  matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1],
});

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/**
 * Drives a car from the origin at an obstacle at z for `seconds`, with full throttle up to
 * `topSpeed` (m/s) and none above it.
 */
function driveAtObstacle(z: number, topSpeed: number, seconds: number) {
  const world = createTrackWorld(rapier, [plate]);
  const settings = { ...inventedSettings, healthbar_max_obstacle_damage: 0.5 };
  const car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
  const obstacles = new TrackObstacles(rapier, world, [obstacleAt(z)]);
  const sim = new Simulation(world, [car], obstacles);
  let healthLost = 0;
  let minZ = Infinity;
  const breaks: ObstacleBreak[] = [];
  let sound = false;
  for (let i = 0; i < 60 * seconds; i++) {
    const fast = Math.abs(car.state.speed) < topSpeed;
    const health = car.state.health;
    sim.step(() => ({ throttle: fast ? 1 : 0, brake: 0, steer: 0, boost: false }));
    const broke = sim.takeBreaks();
    if (broke.length) healthLost += health - car.state.health;
    breaks.push(...broke);
    sound ||= car.state.sounds.obstacle;
    minZ = Math.min(minZ, car.state.position.z);
  }
  const result = {
    minZ,
    breaks,
    sound,
    intact: obstacles.obstacles[0]!.intact,
    healthLost,
  };
  world.free();
  return result;
}

describe("track obstacles (docs/executable/track-loading.md#obstacles)", () => {
  it("names the nine placements as the original's table", () => {
    expect(placementIndex("lowerleft")).toBe(0);
    expect(placementIndex("centre")).toBe(4);
    expect(placementIndex("midouterright")).toBe(6);
    expect(placementIndex("lowerright")).toBe(8);
    expect(placementIndex("nowhere")).toBe(-1);
  });

  it("deals (speed − 20) / 80 of the full damage, clamped", () => {
    expect(obstacleDamage(10)).toBe(0);
    expect(obstacleDamage(20)).toBe(0);
    expect(obstacleDamage(60)).toBe(0.5);
    expect(obstacleDamage(100)).toBe(1);
    expect(obstacleDamage(300)).toBe(1);
  });

  it("stops a car slower than 20, and stays", () => {
    const run = driveAtObstacle(-40, 10, 8);
    expect(run.intact).toBe(true);
    expect(run.breaks).toHaveLength(0);
    // The car's nose stops at the capsule (radius 2, so its face is at z = −38).
    expect(run.minZ).toBeGreaterThan(-38);
    expect(run.healthLost).toBe(0);
  });

  it("breaks under a car at 20 or more, which drives on and loses health", () => {
    const run = driveAtObstacle(-300, 100, 12);
    expect(run.intact).toBe(false);
    expect(run.breaks).toHaveLength(1);
    const hit = run.breaks[0]!;
    expect(hit.speed).toBeGreaterThanOrEqual(20);
    expect(hit.damage).toBeCloseTo(obstacleDamage(hit.speed), 9);
    expect(hit.direction.z).toBeLessThan(-0.9);
    expect(run.minZ).toBeLessThan(-320);
    expect(run.healthLost).toBeCloseTo(0.5 * hit.damage, 6);
    expect(run.sound).toBe(true);
  });
});

const ASSETS = resolve(import.meta.dirname, "../../../extracted/assets");

describe.skipIf(!existsSync(resolve(ASSETS, "game/profiles.json")))(
  "obstacles on the PS2 data",
  () => {
    it("stand on the road of the layout they belong to, upright with it", () => {
      const profiles: Record<string, TrackProfile> = JSON.parse(
        readFileSync(resolve(ASSETS, "game/profiles.json"), "utf8"),
      );
      let placed = 0;
      for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
        const track: TrackLayout = JSON.parse(
          readFileSync(resolve(ASSETS, `tracks/${t}/layout.json`), "utf8"),
        );
        for (const variant of ["short", "medium", "long"]) {
          const line = layoutPath(track, variant).steps.flatMap((s) =>
            sampleSpline(track.pieces.find((p) => p.name === s.piece)!.splines[s.spline]!, 200),
          );
          for (const item of obstacleItems(track, variant, profiles)) {
            const m = item.matrix;
            // Within the road's width of the driving line (the special points 2 to 6 are on the
            // top surface within 0.7 of its half-width).
            const nearest = Math.min(
              ...line.map((q) => Math.hypot(q[0] - m[12]!, q[1] - m[13]!, q[2] - m[14]!)),
            );
            expect(nearest, `${t} ${variant} ${item.name}`).toBeLessThan(15);
            // Its up is a unit vector.
            expect(Math.hypot(m[4]!, m[5]!, m[6]!)).toBeCloseTo(1, 6);
            placed++;
          }
        }
      }
      expect(placed).toBeGreaterThan(100);
    });
  },
);
