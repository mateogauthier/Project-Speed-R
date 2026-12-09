// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  Simulation,
  STEP,
  TRACE_SNAPSHOT_TICKS,
  TraceRecorder,
  TrackGuide,
  Vehicle,
  type Rapier,
  type VehicleControls,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

/** A flat square plate as a two-triangle mesh. */
function plate(size = 1000) {
  return {
    positions: Float32Array.from([-size, 0, -size, size, 0, -size, size, 0, size, -size, 0, size]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2]),
  };
}

/** A straight driving line along −Z through the origin (sample 10), closed by a far return leg. */
function straightGuide(): TrackGuide {
  const points: { position: Vec3; up: Vec3 }[] = [];
  for (let z = 100; z >= -900; z -= 10) points.push({ position: [0, 0, z], up: [0, 1, 0] });
  for (let z = -900; z <= 0; z += 100) points.push({ position: [-500, 0, z], up: [0, 1, 0] });
  for (let z = 100; z > 0; z -= 100) points.push({ position: [-250, 0, z + 50], up: [0, 1, 0] });
  return TrackGuide.fromPoints(points);
}

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

describe("TraceRecorder", () => {
  it("keeps the last ticks with the controls, and splits the step's velocity change by stage", () => {
    const world = createTrackWorld(rapier, [plate()]);
    const car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
    const sim = new Simulation(world, [car]);
    const recorder = new TraceRecorder(car, 100, STEP);
    const go: VehicleControls = { throttle: 1, brake: 0, steer: 0.5, boost: false };
    for (let i = 0; i < 250; i++) {
      sim.step(() => go);
      recorder.record(go);
    }
    const trace = recorder.trace({ track: "test" });
    expect(trace.meta.track).toBe("test");
    expect(trace.samples).toHaveLength(100);
    expect(trace.samples[0]!.tick).toBe(150);
    expect(trace.samples.at(-1)!.tick).toBe(249);
    // The vehicle controls, in the handling's terms: steering is positive to the left.
    expect(trace.samples[0]!.controls).toMatchObject({ throttle: 1, steering: -0.5, boost: false });

    // The stages add up to the change over the tick.
    for (let i = 1; i < trace.samples.length; i++) {
      const s = trace.samples[i]!;
      const before = trace.samples[i - 1]!.velocity;
      const dir = before.map((x) => x / Math.hypot(...before));
      const along = s.velocity.reduce((sum, x, k) => sum + (x - before[k]!) * dir[k]!, 0);
      expect(s.handling.along + s.push.along + s.step.along).toBeCloseTo(along, 2);
    }
    // Driving off from rest on the flat, the handling's push forward is what speeds the car up.
    const accelerating = trace.samples.filter((s) => s.handling.along > 0).length;
    expect(accelerating).toBeGreaterThan(50);

    // Snapshots start at or after the first sample, one every TRACE_SNAPSHOT_TICKS ticks.
    expect(trace.snapshots.map((s) => s.tick)).toEqual([180, 240]);
    expect(trace.snapshots[0]!.tick % TRACE_SNAPSHOT_TICKS).toBe(0);
    // A snapshot is plain data (it survives JSON) and holds the handling's state.
    const copy = JSON.parse(JSON.stringify(trace));
    expect(copy.snapshots[0].handling).toHaveProperty("gravityBlend");
    expect(copy.samples).toHaveLength(100);
  });
});
