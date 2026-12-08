// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import { Recovery, roadSlope, TrackGuide, type RecoveryInput } from "../src/index.ts";

const RAD = Math.PI / 180;

/** A frame driving along −Z, banked `bank` degrees to the right and climbing `slope` degrees. */
function frame(bank: number, slope = 0): { forward: Vec3; up: Vec3 } {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(slope * RAD, 0, -bank * RAD, "YXZ"),
  );
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  return { forward: forward.toArray(), up: up.toArray() };
}

/** A straight 2 km loop along −Z (and back far to the side). */
function straightGuide(): TrackGuide {
  const points: { position: Vec3; up: Vec3 }[] = [];
  for (let z = 0; z > -1000; z -= 10) points.push({ position: [0, 0, z], up: [0, 1, 0] });
  for (let z = -1000; z < 0; z += 10) points.push({ position: [-300, 0, z], up: [0, 1, 0] });
  return TrackGuide.fromPoints(points);
}

/** A car on its wheels at lap distance `distance`: the fallout test never fires. */
function onRoad(distance: number): RecoveryInput {
  return {
    dt: 1 / 60,
    distance,
    trackPoint: [0, 0, -distance],
    trackUp: [0, 1, 0],
    offset: 0,
    position: new THREE.Vector3(0, 0.6, -distance),
    velocity: new THREE.Vector3(0, 0, -30),
    wheelsOnGround: 4,
    inJump: false,
    offEdgeTime: 0,
    roofContact: () => false,
  };
}

describe("roadSlope (the original's respawn road rule)", () => {
  it("allows banks up to 40°, climbs under 20° and descents under 60°", () => {
    expect(roadSlope(frame(39)).valid).toBe(true);
    expect(roadSlope(frame(-39)).valid).toBe(true);
    expect(roadSlope(frame(41)).valid).toBe(false);
    expect(roadSlope(frame(0, 19)).valid).toBe(true);
    expect(roadSlope(frame(0, 21)).valid).toBe(false);
    expect(roadSlope(frame(0, -59)).valid).toBe(true);
    expect(roadSlope(frame(0, -61)).valid).toBe(false);
    expect(roadSlope(frame(0, 15)).slope).toBeCloseTo(15, 5);
  });

  it("counts an upside-down road's tilt from the vertical into its bank", () => {
    expect(roadSlope(frame(150)).valid).toBe(false);
  });
});

describe("Recovery", () => {
  it("keeps the last point with passable road, judged in the frame it's given", () => {
    const guide = straightGuide();
    // The spline says level road everywhere; the measured road is banked 60° from 400 to 600 m.
    const recovery = new Recovery(
      guide,
      { falloutDuration: 1, resetDistance: 100, carLength: 5 },
      (d) => (d >= 400 && d <= 600 ? frame(60) : frame(0)),
    );
    for (let d = 0; d <= 550; d += 1) recovery.update(onRoad(d));
    const back = recovery.respawnDistance(550);
    expect(back).toBeLessThan(400);
    expect(back).toBeGreaterThan(390);
  });

  it("is wrecked by a fall, counted every 4th tick, and asks for the respawn after 1.8 s", () => {
    const recovery = new Recovery(straightGuide(), {
      falloutDuration: 1,
      resetDistance: 100,
      carLength: 5,
    });
    const falling: RecoveryInput = {
      ...onRoad(100),
      position: new THREE.Vector3(0, -5, -100),
      velocity: new THREE.Vector3(0, -10, 0),
      wheelsOnGround: 0,
    };
    let ticks = 0;
    while (!recovery.wrecked && ticks < 1000) {
      recovery.update(falling);
      ticks++;
    }
    // One tick's time per test, one test per 4 ticks: 4 × 60 ticks for a duration of 1 s.
    expect(ticks).toBe(240);
    let wait = 0;
    while (!recovery.update(falling)) wait++;
    expect((wait + 1) / 60).toBeCloseTo(1.8, 1);
  });

  /** Ticks on the road until `done` (at most 10 s); returns the seconds taken. */
  function until(recovery: Recovery, done: () => boolean): number {
    let ticks = 0;
    while (!done() && ticks < 600) {
      recovery.update(onRoad(100));
      ticks++;
    }
    return ticks / 60;
  }

  it("is destroyed when the health runs out: half a countdown in state 4, then the wreck", () => {
    const recovery = new Recovery(straightGuide(), {
      falloutDuration: 1,
      resetDistance: 100,
      carLength: 5,
    });
    recovery.destroy();
    expect(recovery.destroyed).toBe(true);
    expect(recovery.wrecked).toBe(false);
    expect(until(recovery, () => recovery.wrecked)).toBeCloseTo(0.9, 1);
    expect(recovery.destroyed).toBe(false);
    expect(recovery.cause).toBe("health");
    expect(recovery.wreckTime).toBeCloseTo(1.8, 5);
  });

  it("shortens this driver's wrecks after a crushing hit until the grid reset", () => {
    const recovery = new Recovery(straightGuide(), {
      falloutDuration: 1,
      resetDistance: 100,
      carLength: 5,
    });
    recovery.destroy(0.5);
    expect(until(recovery, () => recovery.wrecked)).toBeCloseTo(0.25, 1);
    expect(recovery.wreckTime).toBeCloseTo(0.5, 5);
    // A respawn keeps the short countdown, for any cause.
    recovery.reset(false);
    recovery.wreck("scenery");
    expect(recovery.wreckTime).toBeCloseTo(0.5, 5);
    // The grid placement restores it.
    recovery.reset();
    recovery.wreck("scenery");
    expect(recovery.wreckTime).toBeCloseTo(1.8, 5);
  });

  it("goes back to racing when revived in state 4", () => {
    const recovery = new Recovery(straightGuide(), {
      falloutDuration: 1,
      resetDistance: 100,
      carLength: 5,
    });
    recovery.destroy();
    until(recovery, () => recovery.destroyTime < 0.5);
    recovery.revive();
    expect(recovery.destroyed).toBe(false);
    expect(until(recovery, () => recovery.wrecked)).toBe(10);
  });

  it("wrecks a slow car tilted away from the track's up for over 3 s (ours: stuck on an edge)", () => {
    const settings = { falloutDuration: 1, resetDistance: 100, carLength: 5 };
    // Nose up a road edge's wall: up 70° from the track's, nearly still.
    const climbing: RecoveryInput = {
      ...onRoad(100),
      velocity: new THREE.Vector3(0, 0, -1),
      carUp: new THREE.Vector3(Math.sin(70 * RAD), Math.cos(70 * RAD), 0),
    };
    const stuck = new Recovery(straightGuide(), settings);
    let ticks = 0;
    while (!stuck.wrecked && ticks < 600) {
      stuck.update(climbing);
      ticks++;
    }
    expect(stuck.cause).toBe("stuck");
    expect(ticks / 60).toBeGreaterThan(3);
    expect(ticks / 60).toBeLessThan(3.1);
    // Not when it is moving, nor when it is level, nor without the car's up.
    for (const input of [
      { ...climbing, velocity: new THREE.Vector3(0, 0, -20) },
      { ...climbing, carUp: new THREE.Vector3(0, 1, 0) },
      { ...climbing, carUp: undefined },
    ]) {
      const r = new Recovery(straightGuide(), settings);
      for (let k = 0; k < 600; k++) r.update(input);
      expect(r.wrecked).toBe(false);
    }
  });
});
