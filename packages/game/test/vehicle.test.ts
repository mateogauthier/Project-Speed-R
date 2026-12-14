// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  createTrackWorld,
  type DriverControls,
  HIT,
  loadRapier,
  MODEL_DROP,
  RESPAWN_HEIGHT,
  setHealth,
  Simulation,
  startBoostRpm,
  TrackGuide,
  Vehicle,
  WRECK_SECONDS,
  type Rapier,
  type VehicleControls,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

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
  const car = new Vehicle(rapier, world, settings, straightGuide(), {
    startIndex: 10,
  });
  return { car, sim: new Simulation(world, [car]) };
}

const idle: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

describe("Vehicle", () => {
  it("starts on a piece's frame facing along the track, a lateral offset to its right", () => {
    const world = createTrackWorld(rapier, [plate()]);
    const guide = straightGuide();
    // The origin (sample 10, 100 m along), 6 m to the left: the original's grid slot 1.
    const car = new Vehicle(rapier, world, settings, guide, {
      startPiece: { piece: 0, t: 100 / guide.length },
      startLateral: -6,
    });
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(car.state.quaternion);
    expect(forward.z).toBeCloseTo(-1, 6);
    expect(car.state.position.x).toBeCloseTo(-6, 3);
    expect(car.state.position.z).toBeCloseTo(0, 3);
    world.free();
  });

  it("settles on its suspension, with the model and its wheels where the original puts them", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 180; i++) sim.step(() => idle);
    expect(car.state.wheelsOnGround).toBe(4);
    expect(car.state.velocity.length()).toBeLessThan(0.05);
    // The body rests at its computed height; the model's origin is MODEL_DROP · scale below it.
    expect(car.body.translation().y).toBeCloseTo(car.bodyHeight, 1);
    expect(car.state.position.y).toBeCloseTo(car.rideHeight, 1);
    expect(car.rideHeight).toBeCloseTo(car.bodyHeight - MODEL_DROP * car.modelScale, 6);
    // Each visible wheel drops by the suspension's travel below the model's origin: its ray's
    // contact point, in the model's units, measured from the model's origin.
    const s = car.settings;
    const anchor = -s.wheelOffsetHeight - s.suspensionOffset;
    for (const drop of car.state.wheelDrop) {
      expect(drop).toBeCloseTo((anchor - car.bodyHeight) / s.scale + MODEL_DROP, 1);
      expect(drop).toBeGreaterThanOrEqual((anchor - s.suspensionLength) / s.scale + MODEL_DROP);
      expect(drop).toBeLessThanOrEqual((anchor - s.wheelRadius) / s.scale + MODEL_DROP);
    }
    expect(car.state.wheelYaw.every((yaw) => Math.abs(yaw) < 1e-3)).toBe(true);
  });

  it("turns the visible front wheels with the steering only at low speed, and rolls them", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 60; i++) sim.step(() => idle);
    for (let i = 0; i < 30; i++) sim.step(() => ({ ...idle, steer: 1 }));
    // Standing still, full steering to the right turns the front wheels right, the back ones not.
    expect(car.state.wheelYaw[0]).toBeLessThan(-0.6);
    expect(car.state.wheelYaw[1]).toBeLessThan(-0.6);
    expect(Math.abs(car.state.wheelYaw[2])).toBeLessThan(1e-3);
    for (let i = 0; i < 60 * 3; i++) sim.step(() => ({ ...idle, throttle: 1 }));
    const rolled = car.state.wheelRoll;
    expect(rolled).toBeGreaterThan(5);
    // At speed the steering's own turn is gone: the wheels point where they go, nearly straight.
    for (let i = 0; i < 20; i++) sim.step(() => ({ ...idle, throttle: 1, steer: 0.2 }));
    for (const yaw of car.state.wheelYaw) expect(Math.abs(yaw)).toBeLessThan(0.1);
    expect(car.state.wheelRoll).toBeGreaterThan(rolled);
  });

  it("accelerates through the gears to a steady top speed, brakes and reverses", () => {
    const { car, sim } = setup();
    // The top speed is where the engine stops pulling in the last gear, not a setting.
    let top = 0;
    for (let second = 0; second < 120; second++) {
      for (let i = 0; i < 60; i++) sim.step(() => ({ ...idle, throttle: 1 }));
      if (Math.abs(car.state.speed - top) < 0.02) break;
      top = car.state.speed;
    }
    expect(car.state.gear).toBe(3);
    expect(top).toBeGreaterThan(25);
    expect(car.state.position.z).toBeLessThan(-100); // drove forwards (−Z)
    let frames = 0;
    while (car.state.speed > 0.5 && frames < 600) {
      sim.step(() => ({ ...idle, brake: 1 }));
      frames++;
    }
    expect(frames / 60).toBeLessThan(top / 10); // brakes at more than 10 m/s²
    for (let i = 0; i < 60 * 5; i++) sim.step(() => ({ ...idle, brake: 1 }));
    // Then it reverses; the engine only pushes backwards below a speed of 20.
    expect(car.state.speed).toBeLessThan(-5);
    expect(car.state.speed).toBeGreaterThan(-22);
  });

  it("steers right with positive steer", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 60 * 2; i++) sim.step(() => ({ ...idle, throttle: 1 }));
    const x0 = car.state.position.x;
    for (let i = 0; i < 60; i++) sim.step(() => ({ ...idle, throttle: 1, steer: 1 }));
    expect(car.state.position.x).toBeGreaterThan(x0 + 1);
    expect(car.state.wheelsOnGround).toBe(4);
  });

  it("passes a driver's strafe to the handling, clamped, and 0 for pedal controls", () => {
    const { car, sim } = setup();
    const driver = { driver: true, throttle: 0, steering: 0, boost: false, slide: false } as const;
    sim.step(() => ({ ...driver, strafe: 2 }));
    expect(car.handling.input.strafe).toBe(1);
    sim.step(() => ({ ...driver, strafe: -0.5 }));
    expect(car.handling.input.strafe).toBe(-0.5);
    sim.step(() => driver);
    expect(car.handling.input.strafe).toBe(0);
    sim.step(() => idle);
    expect(car.handling.input.strafe).toBe(0);
  });

  it("is wrecked after falling off the track, and put back on the driving line 1.8 s later", () => {
    const world = createTrackWorld(rapier, [plate(20)]);
    const car = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
    const sim = new Simulation(world, [car]);
    car.body.setTranslation({ x: 0, y: 5, z: -10 }, true);
    car.body.setLinvel({ x: 80, y: 0, z: 0 }, true);
    let wreckedAt = -1;
    let i = 0;
    for (; i < 60 * 10 && car.state.respawns === 0; i++) {
      sim.step(() => idle);
      if (car.state.wrecked && wreckedAt < 0) wreckedAt = i;
    }
    // The fallout test runs every 4th tick and adds one tick's time: about 4 × fallout_duration.
    expect(wreckedAt / 60).toBeGreaterThan(3.5);
    expect(car.state.respawns).toBe(1);
    expect((i - 1 - wreckedAt) / 60).toBeCloseTo(WRECK_SECONDS, 1);
    expect(car.state.wrecked).toBe(false);
    expect(Math.abs(car.state.position.x)).toBeLessThan(1);
    expect(car.body.translation().y).toBeCloseTo(RESPAWN_HEIGHT, 1);
    expect(car.state.velocity.length()).toBeLessThan(1);
  });
});

describe("Vehicle on the grid", () => {
  const throttle = (t: number): DriverControls => ({
    driver: true,
    throttle: t,
    steering: 0.5,
    strafe: 0,
    boost: true,
    slide: false,
  });

  /** Lets the car settle, holds it for 4 s with the throttle `rev`, then starts the race. */
  function start(rev: number, rpm?: number) {
    const { car, sim } = setup();
    for (let i = 0; i < 60; i++) sim.step(() => idle);
    const before = car.body.translation();
    car.held = true;
    for (let i = 0; i < 240; i++) sim.step(() => throttle(rev));
    const held = { rpm: car.handling.engine.rpm, moved: before.z - car.body.translation().z };
    if (rpm !== undefined) car.handling.engine.rpm = rpm;
    car.held = false;
    sim.step(() => throttle(1));
    return { car, held };
  }

  it("revs the engine with the clutch out, and the car stays put without boosting", () => {
    const { held } = start(1);
    expect(held.rpm).toBe(settings.engine_max_rpm);
    expect(Math.abs(held.moved)).toBeLessThan(0.01);
  });

  it("gives the start boost to an engine within 1000 of 6000 rpm at the start (0x004d84f0)", () => {
    expect([5000, 5001, 6999, 7000].map(startBoostRpm)).toEqual([false, true, true, false]);
    const revved = start(0, 6500).car.handling.state;
    expect(revved.speedupTime).toBeGreaterThan(0);
    expect(revved.boostKick).toBeGreaterThan(0);
    // Held at the limiter, or not revved at all: no boost.
    expect(start(1).car.handling.state.speedupTime).toBe(0);
    expect(start(0).car.handling.state.speedupTime).toBe(0);
  });
});

describe("Vehicle out of health", () => {
  const still: DriverControls = {
    driver: true,
    throttle: 1,
    steering: 0,
    strafe: 0,
    boost: false,
    slide: false,
  };

  it("is destroyed with no controls for 0.9 s, then wrecked, then put back", () => {
    const { car, sim } = setup();
    for (let i = 0; i < 30; i++) sim.step(() => idle);
    setHealth(car.handling, 0);
    sim.step(() => still);
    expect(car.state.destroyed).toBe(true);
    expect(car.state.wrecked).toBe(false);
    // From the next tick the driver has no controls.
    sim.step(() => still);
    expect(car.handling.input.throttle).toBe(0);
    let ticks = 2;
    for (; ticks < 600 && !car.state.wrecked; ticks++) sim.step(() => still);
    expect(ticks / 60).toBeCloseTo(0.9, 1);
    expect(car.state.wreckCause).toBe("health");
    for (; ticks < 600 && car.state.respawns === 0; ticks++) sim.step(() => still);
    expect(car.state.respawns).toBe(1);
    expect(car.state.destroyed).toBe(false);
    expect(car.state.health).toBe(car.settings.healthbarStartLevel);
  });

  it("is saved by life support while destroyed", () => {
    const world = createTrackWorld(rapier, [plate()]);
    // An invented rate: a full bar buys 0.4 of health.
    const tuned = { ...settings, healthbar_boost_to_health: 0.4 };
    const car = new Vehicle(rapier, world, tuned, straightGuide(), { startIndex: 10 });
    const sim = new Simulation(world, [car]);
    for (let i = 0; i < 30; i++) sim.step(() => idle);
    setHealth(car.handling, 0);
    sim.step(() => still);
    expect(car.state.destroyed).toBe(true);
    car.handling.state.boostFill = 0.5;
    sim.step(() => ({ ...still, carfu: { lifeSupport: true } }));
    expect(car.state.health).toBeGreaterThan(0);
    expect(car.state.destroyed).toBe(false);
    expect(car.state.wrecked).toBe(false);
    sim.step(() => still);
    expect(car.handling.input.throttle).toBe(1);
    world.free();
  });
});

describe("Vehicle car-to-car contacts", () => {
  /** Car A at the origin, car B 10 m ahead of it at rest; A is sent into B at `speed`. */
  function crash(speed: number) {
    const world = createTrackWorld(rapier, [plate()]);
    const a = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 10 });
    const b = new Vehicle(rapier, world, settings, straightGuide(), { startIndex: 11 });
    const sim = new Simulation(world, [a, b]);
    for (let i = 0; i < 30; i++) sim.step(() => idle);
    a.body.setLinvel({ x: 0, y: 0, z: -speed }, true);
    for (let i = 0; i < 60 && !a.state.lastHit && b.state.health === a.state.health; i++) {
      sim.step(() => idle);
    }
    return { a, b, world };
  }

  it("knocks the car that closed less when no move scores (0x004d8410)", () => {
    const { a, b, world } = crash(20);
    expect(a.state.lastHit).toBeNull();
    expect(a.state.health).toBe(a.settings.healthbarMaxLevel);
    expect(b.state.health).toBeLessThan(b.settings.healthbarMaxLevel);
    world.free();
  });

  it("scores a hard hit above a closing speed of 50: the victim is stunned and hurt", () => {
    const { a, b, world } = crash(70);
    expect(a.state.lastHit).toMatchObject({ kind: HIT.hardHit, attacker: true });
    expect(b.state.lastHit).toMatchObject({ kind: HIT.hardHit, attacker: false });
    expect(a.state.lastHit!.score).toBeGreaterThan(0);
    expect(b.handling.state.hitState).toBe(true);
    expect(b.state.health).toBeLessThan(b.settings.healthbarMaxLevel - 0.2);
    world.free();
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
