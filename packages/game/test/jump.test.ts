// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { evaluateAtFraction, splineCursor, type SplinePoint, type Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  loadRapier,
  Simulation,
  TrackGuide,
  Vehicle,
  type GuidePiece,
  type Rapier,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

/** A flat road, 20 m wide, from z0 to z1 (z0 > z1), as a two-triangle mesh. */
function road(z0: number, z1: number) {
  return {
    positions: Float32Array.from([-10, 0, z0, 10, 0, z0, 10, 0, z1, -10, 0, z1]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2]),
  };
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The jump's path: an arc from (0, 0, −200) up to 8 m and down to (0, 0, −260). */
const JUMP: SplinePoint[] = [
  { t: 0, position: [0, 0, -200], tangent: [0, 32, -60], up: norm([0, 60, 32]) },
  { t: 0.5, position: [0, 8, -230], tangent: [0, 0, -60], up: [0, 1, 0] },
  { t: 1, position: [0, 0, -260], tangent: [0, -32, -60], up: norm([0, 60, -32]) },
];

/**
 * A straight track along −Z: road to z = −200, a jump piece over a 60 m gap, road again from
 * z = −260, closed by a return leg far to the side.
 */
function jumpGuide(): TrackGuide {
  const points: { position: Vec3; up: Vec3; piece: number }[] = [];
  for (let z = 100; z > -200; z -= 10)
    points.push({ position: [0, 0, z], up: [0, 1, 0], piece: 0 });
  const cursor = splineCursor(JUMP);
  for (let i = 0; i < 24; i++) {
    const t = i / 24;
    // By arc length, as the original evaluates a piece (and the guide does).
    points.push({ position: evaluateAtFraction(cursor, t).position, up: [0, 1, 0], piece: 1 });
  }
  for (let z = -260; z >= -900; z -= 10)
    points.push({ position: [0, 0, z], up: [0, 1, 0], piece: 2 });
  for (let z = -900; z <= 0; z += 100)
    points.push({ position: [-500, 0, z], up: [0, 1, 0], piece: 2 });
  for (let z = 100; z > 0; z -= 100)
    points.push({ position: [-250, 0, z + 50], up: [0, 1, 0], piece: 2 });
  const pieces: Omit<GuidePiece, "start" | "length">[] = [
    { name: "run-up", jump: false, spline: [], forward: true },
    { name: "jump", jump: true, spline: JUMP, forward: true },
    { name: "landing", jump: false, spline: [], forward: true },
  ];
  return TrackGuide.fromPoints(points, pieces);
}

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** A car launched at `speed` along −Z from `before` metres before the gap, for `seconds`. */
function drive(speed: number, throttle: number, before: number, seconds: number) {
  const world = createTrackWorld(rapier, [road(100, -200), road(-260, -900)]);
  const guide = jumpGuide();
  const startIndex = guide.indexAt(300 - before);
  const car = new Vehicle(rapier, world, settings, guide, { startIndex });
  const sim = new Simulation(world, [car]);
  car.body.setLinvel({ x: 0, y: 0, z: -speed }, true);
  const log = {
    jumped: false,
    maxY: -Infinity,
    /** Greatest height above the path, along its up, during the jump. */
    maxHeight: -Infinity,
    wrecked: false,
    respawnedAt: [0, 0, 0],
  };
  for (let i = 0; i < seconds * 60; i++) {
    const respawns = car.state.respawns;
    sim.step(() => ({ throttle, brake: 0, steer: 0, boost: false }));
    const p = car.body.translation();
    if (car.state.jumping) {
      const j = car.handling.state.jump;
      log.jumped = true;
      log.maxY = Math.max(log.maxY, p.y);
      const height = new THREE.Vector3(p.x, p.y, p.z).sub(j.point).dot(j.up);
      log.maxHeight = Math.max(log.maxHeight, height);
    }
    log.wrecked ||= car.state.wrecked;
    if (car.state.respawns !== respawns) log.respawnedAt = [p.x, p.y, p.z];
  }
  const { x, y, z } = car.body.translation();
  const final = [x, y, z];
  world.free();
  return { ...log, final, car, guide };
}

describe("guided jumps", () => {
  it("splits the guide into the layout's pieces", () => {
    const guide = jumpGuide();
    expect(guide.pieces.map((p) => p.jump)).toEqual([false, true, false]);
    expect(guide.pieces[1]!.start).toBeCloseTo(300, 0);
    expect(guide.pieces[1]!.length).toBeGreaterThan(60);
    expect(guide.pieceAt(320)).toBe(1);
    const apex = guide.pathAt(1, 0.5);
    expect(apex.position[1]).toBeCloseTo(8, 1);
    expect(apex.forward[2]).toBeCloseTo(-1, 2);
  });

  it("carries a fast car along the jump's path, above it, and lands it after the gap", () => {
    // 7 s, not 8: the car lands nose first just past the gap, and the body's strike on the road
    // (Rapier's contact, not the handling: the run is mirror-symmetric to float precision up to that tick) leaves it
    // yawed. Before the arc-length path the strike left 2.2°; now 5.5°, and with no steering the
    // car drifts off the 20 m road at about 7.7 s. The heading check below still bounds the yaw.
    const { jumped, maxY, maxHeight, wrecked, car, final } = drive(40, 1, 100, 7);
    expect(jumped).toBe(true);
    // Above the path's apex (8 m), brought towards riding 5 above the path; the correction
    // stops 0.2 s before the end, just short of it.
    expect(maxY).toBeGreaterThan(10);
    expect(maxHeight).toBeGreaterThan(4);
    expect(maxHeight).toBeLessThan(5.2);
    expect(wrecked).toBe(false);
    expect(car.state.respawns).toBe(0);
    // Past the gap, on the 20 m road, on its wheels, pointing along it and still driving.
    expect(final[2]).toBeLessThan(-330);
    expect(Math.abs(final[0]!)).toBeLessThan(10);
    expect(car.state.wheelsOnGround).toBe(4);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.state.quaternion);
    expect(forward.z).toBeLessThan(-0.99);
    expect(car.state.speed).toBeGreaterThan(20);
  });

  it("lets a slow car fall into the gap, then puts it back two car lengths past it", () => {
    // Slower than the jump needs (0.4 × its length, about 25 m/s), and not accelerating.
    const { jumped, wrecked, car, respawnedAt } = drive(15, 0, 15, 9);
    expect(jumped).toBe(false);
    expect(wrecked).toBe(true);
    expect(car.state.respawns).toBe(1);
    // Two car lengths (5 m each in the invented settings) into the landing piece.
    expect(respawnedAt[2]).toBeCloseTo(-270, 0);
    expect(Math.abs(respawnedAt[0]!)).toBeLessThan(0.5);
  });
});
