// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  Handling,
  handlingSettings,
  NO_HIT,
  wheelAnchor,
  type HandlingInput,
  type TrackFrame,
  type WheelHit,
} from "../src/index.ts";
import { inventedSettings } from "./invented-settings.ts";

const DT = 1 / 60;
const UP = new THREE.Vector3(0, 1, 0);
const idle: HandlingInput = { throttle: 0, steering: 0, strafe: 0, boost: false, slide: false };

/**
 * The handling on its own, without a physics engine: a flat road at y = 0 with its driving line
 * along −Z, and the car's body integrated the simple way (velocities first, then the pose).
 */
class FlatRoadCar {
  readonly settings = handlingSettings(inventedSettings);
  readonly handling = new Handling(this.settings);
  readonly position = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angularVelocity = new THREE.Vector3();

  constructor() {
    const s = this.settings;
    // Start at the height where the springs carry the car (see the first test).
    this.position.y =
      s.wheelOffsetHeight + s.suspensionOffset + s.suspensionLength * (1 - this.restCompression);
    this.handling.reset(this.track());
    this.handling.state.steeringAuthority = 1;
  }

  /** Spring compression (0..1) at which four wheels carry the car against the standard gravity. */
  get restCompression(): number {
    const s = this.settings;
    return Math.sqrt(s.standardGravity / (4 * s.suspensionStiffness));
  }

  get state() {
    return this.handling.state;
  }

  /** Speed along the car's nose. */
  get forwardSpeed(): number {
    return this.velocity.dot(new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation));
  }

  /** Heading in radians: 0 along the track, positive to the left. */
  get heading(): number {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    return Math.atan2(-f.x, -f.z);
  }

  private track(): TrackFrame {
    const at = (z: number) => ({
      position: new THREE.Vector3(0, 0, z),
      forward: new THREE.Vector3(0, 0, -1),
      up: UP.clone(),
    });
    return { here: at(this.position.z), ahead: (distance) => at(this.position.z - distance) };
  }

  private wheels(): WheelHit[] {
    const s = this.settings;
    const b = this.handling.body;
    const down = b.up.clone().negate();
    const reach = s.suspensionLength + s.wheelRaysExtraLength;
    return [0, 1, 2, 3].map((i) => {
      const origin = b.toWorld(...wheelAnchor(s, i)).add(b.position);
      const distance = down.y < 0 ? origin.y / -down.y : Infinity;
      return distance >= 0 && distance <= reach
        ? { distance, normal: UP.clone(), u: 1 }
        : { distance: NO_HIT, normal: UP.clone(), u: 1 };
    });
  }

  step(input: Partial<HandlingInput> = {}): void {
    const { handling } = this;
    const b = handling.body;
    b.read(this.position, this.rotation, this.velocity, this.angularVelocity);
    handling.update(DT, { ...idle, ...input }, this.wheels(), false, this.track());
    if (b.newVelocity) this.velocity.copy(b.newVelocity);
    if (b.newAngularVelocity) this.angularVelocity.copy(b.newAngularVelocity);
    this.velocity.addScaledVector(b.force, DT / this.settings.mass);
    // Torque to the car's axes, where the inertia is diagonal, and back.
    const inverse = this.rotation.clone().invert();
    const { roll, yaw, pitch } = handling.inertia;
    const spin = b.torque.clone().applyQuaternion(inverse);
    spin.set((spin.x / pitch) * DT, (spin.y / yaw) * DT, (spin.z / roll) * DT);
    this.angularVelocity.add(spin.applyQuaternion(this.rotation));
    this.position.addScaledVector(this.velocity, DT);
    const turn = this.angularVelocity.length() * DT;
    if (turn > 0) {
      const q = new THREE.Quaternion().setFromAxisAngle(
        this.angularVelocity.clone().normalize(),
        turn,
      );
      this.rotation.premultiply(q).normalize();
    }
  }

  run(seconds: number, input: Partial<HandlingInput> = {}): void {
    for (let i = 0; i < Math.round(seconds / DT); i++) this.step(input);
  }

  /** Full throttle until the speed stops changing; returns that speed. */
  runToTopSpeed(): number {
    let top = 0;
    for (let second = 0; second < 120; second++) {
      this.run(1, { throttle: 1 });
      if (Math.abs(this.forwardSpeed - top) < 0.02) break;
      top = this.forwardSpeed;
    }
    return top;
  }
}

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
