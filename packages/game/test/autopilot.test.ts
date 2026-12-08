// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Autopilot, type Vehicle } from "../src/index.ts";

/** Invented stuck settings (the game's come from `ai_settings_*.xml`). */
const STUCK = { speed: 5, time: 1, cone: 30 };
const DT = 1 / 60;

/** A stand-in car on a straight line along −Z, its nose `yaw` radians left of the track. */
function fakeCar(yaw: number, speed: number) {
  const samples = Array.from({ length: 50 }, (_, i) => ({
    position: [0, 0, -i * 10] as [number, number, number],
    forward: [0, 0, -1] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    distance: i * 10,
  }));
  const state = {
    position: new THREE.Vector3(0, 0, -100),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    speed,
    wrecked: false,
    guide: { index: 10, distance: 100 },
  };
  const car = { state, guide: { samples, length: 500 } } as unknown as Vehicle;
  return { car, state };
}

/** Runs the autopilot for `seconds`, returning the last controls. */
function run(autopilot: Autopilot, seconds: number) {
  let c = autopilot.controls(DT);
  for (let t = DT; t < seconds; t += DT) c = autopilot.controls(DT);
  return c;
}

describe("autopilot stuck recovery", () => {
  it("reverses with full steering when slow and facing away, and stops once back in the cone", () => {
    const { car, state } = fakeCar(Math.PI * 0.9, 0);
    const autopilot = new Autopilot(car, STUCK);
    const before = run(autopilot, STUCK.time * 0.9);
    expect(before.throttle).toBe(1); // not yet: the timer runs first
    const recovering = run(autopilot, STUCK.time * 0.2);
    expect(recovering.brake).toBe(1);
    expect(Math.abs(recovering.steer)).toBe(1);
    const held = run(autopilot, STUCK.time * 0.5);
    expect(held).toEqual(recovering);
    state.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.1); // nose back along the track
    expect(autopilot.controls(DT).throttle).toBe(1);
  });

  it("drives forward with full steering when slow and pointing sideways", () => {
    const { car } = fakeCar(Math.PI * 0.4, 0);
    const c = run(new Autopilot(car, STUCK), STUCK.time * 1.1);
    expect(c.throttle).toBe(1);
    expect(c.brake).toBe(0);
    expect(Math.abs(c.steer)).toBe(1);
  });

  it("leaves a fast car, a car pointing along the track, and a car without settings alone", () => {
    for (const [yaw, speed, stuck] of [
      [Math.PI, 30, STUCK],
      [0.2, 0, STUCK],
      [Math.PI, 0, undefined],
    ] as const) {
      const c = run(new Autopilot(fakeCar(yaw, speed).car, stuck), STUCK.time * 3);
      expect(c.throttle, `${yaw} ${speed}`).toBe(1);
      expect(c.brake).toBe(0);
    }
  });
});
