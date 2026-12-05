// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  Simulation,
  TrackGuide,
  Vehicle,
  vehicleTuning,
  type Rapier,
  type VehicleControls,
} from "../src/index.ts";

/** Invented test values; not taken from the game. */
const tuning = vehicleTuning({
  vehicle_mass: 100,
  max_speed_1: 60,
  wheel_radius: 0.6,
  suspension_length: 1,
  suspension_spring_stiffness: 100,
  fake_gravity: 30,
  standard_gravity: 10,
});

/** A flat square plate, 2 km wide, as a two-triangle mesh. */
function plate(size = 1000, y = 0) {
  return {
    positions: Float32Array.from([-size, y, -size, size, y, -size, size, y, size, -size, y, size]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2]),
  };
}

/**
 * A straight driving line along −Z through the origin (sample 10), closed by a far return leg.
 */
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

function setup() {
  const world = createTrackWorld(rapier, [plate()]);
  const car = new Vehicle(rapier, world, tuning, straightGuide(), {
    rideHeight: 0.4,
    startIndex: 10,
  });
  return { car, sim: new Simulation(world, [car]) };
}

const idle: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

describe("Vehicle", () => {
  it("settles on its suspension with the model's bottom on the road", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 180; i++) sim.step(() => idle);
    expect(car.state.wheelsOnGround).toBe(4);
    expect(car.state.position.y - 0.4).toBeCloseTo(0, 1);
    expect(car.state.velocity.length()).toBeLessThan(0.05);
  });

  it("accelerates towards its class top speed and brakes", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 60 * 12; i++) sim.step(() => ({ ...idle, throttle: 1 }));
    expect(car.state.speed).toBeGreaterThan(55);
    expect(car.state.speed).toBeLessThanOrEqual(60.5);
    expect(car.state.position.z).toBeLessThan(-300); // drove forwards (−Z)
    let frames = 0;
    while (car.state.speed > 0.5 && frames < 600) {
      sim.step(() => ({ ...idle, brake: 1 }));
      frames++;
    }
    expect(frames / 60).toBeLessThan(2); // 40 m/s² braking
    for (let i = 0; i < 60 * 3; i++) sim.step(() => ({ ...idle, brake: 1 }));
    expect(car.state.speed).toBeCloseTo(-15, 0); // then reverses, up to 15 m/s
  });

  it("steers right with positive steer", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 60 * 2; i++) sim.step(() => ({ ...idle, throttle: 1 }));
    const x0 = car.state.position.x;
    for (let i = 0; i < 60; i++) sim.step(() => ({ ...idle, throttle: 1, steer: 1 }));
    expect(car.state.position.x).toBeGreaterThan(x0 + 1);
    expect(car.state.wheelsOnGround).toBe(4);
  });

  it("respawns on the driving line after leaving the track", () => {
    const world = createTrackWorld(rapier, [plate(20)]);
    const car = new Vehicle(rapier, world, tuning, straightGuide(), { startIndex: 10 });
    const sim = new Simulation(world, [car]);
    car.body.setTranslation({ x: 0, y: 5, z: -10 }, true);
    car.body.setLinvel({ x: 80, y: 0, z: 0 }, true);
    for (let i = 0; i < 60 * 4 && car.state.respawns === 0; i++) sim.step(() => idle);
    expect(car.state.respawns).toBe(1);
    expect(Math.abs(car.state.position.x)).toBeLessThan(1);
    expect(car.state.velocity.length()).toBeLessThan(1);
  });
});

describe("TrackGuide", () => {
  it("measures lap distance and finds the nearest point", () => {
    const guide = straightGuide();
    const q = guide.nearest([3, 2, -455]);
    expect(q.distance).toBeCloseTo(555, 0);
    expect(q.offset).toBeCloseTo(Math.hypot(3, 2), 1);
    expect(q.forward[2]).toBeCloseTo(-1);
  });
});
