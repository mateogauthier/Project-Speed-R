// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DT, FlatRoadCar, UP } from "./flat-road-car.ts";

describe("Handling", () => {
  it("rests where the four springs carry the standard gravity", () => {
    const car = new FlatRoadCar();
    car.run(3);
    const s = car.settings;
    expect(car.velocity.length()).toBeLessThan(0.01);
    for (const wheel of car.state.wheels) {
      expect(wheel.grounded).toBe(true);
      expect(wheel.distance).toBeCloseTo(s.suspensionLength * (1 - car.restCompression), 2);
    }
  });

  it("drives through the gears to a steady top speed", () => {
    const car = new FlatRoadCar();
    const top = car.runToTopSpeed();
    expect(car.handling.engine.gear).toBe(2); // the last of three
    expect(top).toBeGreaterThan(25);
    expect(top).toBeLessThan(car.settings.boostMaxSpeed[0]);
    expect(Math.abs(car.position.x)).toBeLessThan(0.01);
  });

  it("turns at the yaw rate the steering sets, and grips while the tyres can", () => {
    const car = new FlatRoadCar();
    const s = car.settings;
    const speed = 30;
    car.velocity.set(0, 0, -speed);
    car.run(0.5, { throttle: 1 });
    // Well inside the tyres' limit: sideways acceleration = speed · yaw rate.
    const steering =
      (0.25 * s.frictionSide) / s.mass / (car.forwardSpeed * s.steeringTurningCircle);
    expect(steering).toBeLessThan(1);
    car.run(1, { throttle: 1, steering });
    // The steering sets the yaw rate each tick; the angular damping then takes a few percent.
    const set = steering * s.steeringTurningCircle;
    expect(car.angularVelocity.y).toBeLessThanOrEqual(set);
    expect(car.angularVelocity.y).toBeGreaterThan(0.97 * set);
    expect(car.heading).toBeGreaterThan(0); // positive steering turns left
    expect(car.state.drifting).toBe(false);
    expect(car.state.sliding).toBe(false);
    // The car goes where it points: its sideways speed is no more than one tick's turn leaves.
    const left = new THREE.Vector3(-1, 0, 0).applyQuaternion(car.rotation);
    expect(Math.abs(car.velocity.dot(left))).toBeLessThan(1.5 * car.forwardSpeed * set * DT);
  });

  it("slides when it lands sideways, follows the track, and recovers when it slows", () => {
    const car = new FlatRoadCar();
    const s = car.settings;
    const speed = s.slideMinSpeed + 20;
    // Dropped onto the road moving along the track with the nose 60° off it.
    car.position.y += 0.5 + s.suspensionLength;
    car.rotation.setFromAxisAngle(UP, Math.PI / 3);
    car.velocity.set(0, 0, -speed);
    car.step();
    expect(car.state.grounded).toBe(false);
    for (let i = 0; i < 120 && !car.state.sliding; i++) car.step();
    expect(car.state.sliding).toBe(true);
    car.run(0.5);
    // The align force removes the speed across the track every tick.
    expect(Math.abs(car.velocity.x)).toBeLessThan(0.01);
    expect(car.velocity.z).toBeLessThan(0);
    // Braking takes it below `slide_min_speed`, which ends the slide.
    for (let i = 0; i < 600 && car.state.sliding; i++) car.step({ throttle: -1 });
    expect(car.state.sliding).toBe(false);
    expect(car.velocity.length()).toBeLessThan(s.slideMinSpeed);
  });

  it("spends a boost for a while of extra speed", () => {
    const car = new FlatRoadCar();
    const top = car.runToTopSpeed();
    expect(car.state.boostLevel).toBe(0);
    car.step({ throttle: 1, boost: true });
    expect(car.state.boostLevel).toBe(0); // none in hand
    car.state.boosts = 1;
    car.step({ throttle: 1, boost: true });
    expect(car.state.boostLevel).toBe(1);
    expect(car.state.boosts).toBe(0);
    car.run(1, { throttle: 1 });
    expect(car.forwardSpeed).toBeGreaterThan(top + 1);
    car.run(car.settings.boostDuration[0] + 0.5, { throttle: 1 });
    expect(car.state.boostLevel).toBe(0);
  });
});

describe("the look-ahead (0x004dbbf0)", () => {
  // The loader squares `trackalign_max_distance` (`0x004d4a10`), so the look-ahead runs within
  // that distance of the track point. Compared unsquared, a car 10 m off the line (high on a
  // tube's wall) kept a stale "next tick" frame, and curvature following pushed it with that.
  const offLine = (metres: number) => {
    const car = new FlatRoadCar({ trackalign_max_distance: 100 });
    car.position.x = metres;
    car.velocity.set(0, 0, -50);
    car.state.nextForward.set(1, 0, 0); // stale
    car.step({ throttle: 1 });
    return car.state.nextForward;
  };

  it("refreshes the next tick's frame within trackalign_max_distance of the track", () => {
    expect(offLine(15).z).toBeCloseTo(-1, 6);
    expect(offLine(99).z).toBeCloseTo(-1, 6);
  });

  it("keeps the last frame beyond it", () => {
    expect(offLine(101).x).toBe(1);
  });
});
