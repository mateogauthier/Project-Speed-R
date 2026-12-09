// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { GameSettings } from "@speed-r/formats";
import {
  carContact,
  changeHealth,
  fillBoostBar,
  HIT,
  lifeSupport,
  tailToss,
  type HitCar,
} from "../src/index.ts";
import { FlatRoadCar } from "./flat-road-car.ts";

/** Invented car-fu and bar values (round numbers of a plausible size, not the game's). */
const CARFU: GameSettings = {
  carfu_strafe_force: 500,
  carfu_shunt_duration: 0.2,
  carfu_jumpjack_acc: 10,
  carfu_jackjump_backslide_roll: 20,
  hyperspin_acceleration: 80,
  hyperspin_max_speed: 15,
  hyperspin_slow_down_time: 0.4,
  hyperspin_damping: -3,
  torpedo_spin_acc: 80,
  torpedo_spin_max_speed: 15,
  quickspin_acc: 120,
  quickspin_max_speed: 14,
  quickspin_damping: 0.9,
  healthbar_boost_to_health: 0.4,
  strength_damage_multiply: 0.8,
  boostbar_max_boosts: 3,
};

const settled = () => {
  const car = new FlatRoadCar(CARFU);
  car.run(1);
  return car;
};

describe("bars (0x004e4a50)", () => {
  it("turns a full bar into a boost and life support into health", () => {
    const { handling: h } = new FlatRoadCar(CARFU);
    h.state.boostFill = 0.95;
    fillBoostBar(h, 0.1);
    expect(h.state.boosts).toBe(1);
    expect(h.state.boostFill).toBe(0);
    changeHealth(h, -0.5);
    expect(h.state.health).toBeCloseTo(1 - 0.5 * 0.8); // the car's strength scales losses
    h.state.boostFill = 0.5;
    lifeSupport(h);
    expect(h.state.health).toBeCloseTo(0.6 + 0.4 * 0.5);
    expect(h.state.boostFill).toBe(0);
    lifeSupport(h); // the bar is empty: a boost is spent instead
    expect(h.state.health).toBe(1);
    expect(h.state.boosts).toBe(0);
  });

  it("marks the sounds of a full bar and of a life-support press with something to spend", () => {
    const { handling: h } = new FlatRoadCar(CARFU);
    h.state.boostFill = 0.95;
    fillBoostBar(h, 0.1);
    expect(h.state.sounds.boostFull).toBe(true);
    lifeSupport(h); // full health: no refill sound
    expect(h.state.sounds.healthRefill).toBe(false);
    changeHealth(h, -0.5);
    lifeSupport(h);
    expect(h.state.sounds.healthRefill).toBe(true);
    h.state.boosts = 0;
    h.state.boostFill = 0.005;
    changeHealth(h, -0.5);
    lifeSupport(h); // nothing to spend
    expect(h.state.sounds.healthRefill).toBe(false);
  });

  it("wrecks the driver when the health runs out, sooner when crushed", () => {
    const empty = new FlatRoadCar(CARFU).handling;
    changeHealth(empty, -1 / 0.8);
    expect(empty.state.healthWreck).toBe("empty");
    const crushed = new FlatRoadCar(CARFU).handling;
    changeHealth(crushed, -2);
    expect(crushed.state.health).toBe(0);
    expect(crushed.state.healthWreck).toBe("crushed");
  });

  it("regains health slowly while racing", () => {
    const car = settled();
    car.state.health = 0.5;
    car.run(2);
    expect(car.state.health).toBeCloseTo(0.51, 3);
  });
});

describe("car-fu moves", () => {
  it("shunts across the track, fills the bar, and waits before the next shunt", () => {
    const car = settled();
    car.velocity.set(0, 0, -30);
    car.step({ throttle: 1, carfu: { shunt: 1 } });
    expect(car.state.boostFill).toBeCloseTo(0.1);
    expect(car.state.sounds.shunt).toBe(true);
    car.state.sounds.shunt = false;
    car.run(0.1, { throttle: 1, carfu: { shunt: 1 } });
    expect(car.state.boostFill).toBeCloseTo(0.1); // still cooling down
    expect(car.state.sounds.shunt).toBe(false);
    car.run(0.2, { throttle: 1 });
    expect(car.position.x).toBeLessThan(-1); // left is −x
  });

  it("jack jumps on all four wheels at half strength, with no reward on landing", () => {
    const car = settled();
    car.step({ carfu: { jack: 5 } });
    expect(car.state.carfu.active).toBe(true);
    expect(car.state.sounds.jackJump).toBe(true);
    expect(car.velocity.y).toBeGreaterThan(15); // four wheels × half of 10
    for (let i = 0; i < 600 && !(car.state.grounded && !car.state.carfu.airborne); i++) car.step();
    expect(car.state.carfu.airborne).toBe(false);
    expect(car.state.boostFill).toBe(0);
  });

  it("kicks the car sideways from a side jack jump and rewards the landing", () => {
    const car = settled();
    car.step({ carfu: { jack: 3 } });
    expect(car.velocity.x).toBeGreaterThan(1); // pushed to the right
    expect(car.velocity.y).toBeGreaterThan(5);
    car.run(1);
    for (let i = 0; i < 600 && car.state.carfu.airborne; i++) car.step();
    expect(car.state.boostFill).toBeCloseTo(0.1);
  });

  it("allows one jack jump a second", () => {
    const car = settled();
    car.step({ carfu: { jack: 1 } });
    expect(car.state.carfu.jack).toBe(1);
    car.state.carfu.active = false;
    car.step({ carfu: { jack: 1 } });
    expect(car.state.carfu.jack).toBe(0);
  });

  it("starts a tail toss when the front jack jump has a car at the near sensor", () => {
    const car = settled();
    const near = { id: 7, position: new THREE.Vector3(0, 0, 3), velocity: new THREE.Vector3() };
    car.handling.targets = { ahead: null, right: null, left: null, near, all: [near] };
    car.step({ carfu: { jack: 1 } });
    expect(car.state.carfu.tailToss).toBe(near);
  });

  it("spins through half a turn and stops the spin", () => {
    const car = settled();
    car.velocity.set(0, 0, -40);
    car.step({ throttle: 1, carfu: { spin: 1 } });
    expect(car.state.carfu.spinning).toBe(true);
    expect(car.state.sliding).toBe(true);
    for (let i = 0; i < 90 && car.state.carfu.spinning; i++) car.step({ throttle: 1 });
    expect(car.state.carfu.spinning).toBe(false);
    expect(Math.abs(car.heading)).toBeGreaterThan(2.5); // about π, to the left first
  });

  it("turns a spin into a hyperspin with a boost press and a boost in hand", () => {
    const car = settled();
    car.velocity.set(0, 0, -40);
    car.step({ throttle: 1, carfu: { spin: 1 } });
    car.step({ throttle: 1, boost: true });
    expect(car.state.carfu.hyperspin).toBe(false); // no boost in hand
    car.state.carfu.spinning = true;
    car.state.boosts = 1;
    car.step({ throttle: 1, boost: true });
    expect(car.state.carfu.hyperspin).toBe(true);
    expect(car.state.boosts).toBe(0);
    expect(car.state.boostLevel).toBe(0); // a boost spent, but not a boost started
    car.run(3.1, { throttle: 1 });
    expect(car.state.carfu.hyperspin).toBe(false);
  });

  it("launches a torpedo from an airborne roll, which holds above the track and ends", () => {
    const car = settled();
    car.position.y += 8;
    car.velocity.set(0, 5, -30);
    car.angularVelocity.set(0, 0, -8); // rolling about the nose (−z) faster than 6
    car.state.carfu.airborne = true;
    car.state.boosts = 1;
    car.step({ carfu: { torpedo: true } });
    expect(car.state.carfu.torpedo).toBe(true);
    expect(car.state.boosts).toBe(0);
    car.run(1);
    expect(car.position.y).toBeGreaterThan(2);
    expect(car.position.y).toBeLessThan(7);
    expect(car.velocity.z).toBeLessThan(-30);
    car.run(1.2);
    expect(car.state.carfu.torpedo).toBe(false);
  });
});

/** A car for the hit logic, recording the pushes it is given. */
function hitCar(car: FlatRoadCar, player = false) {
  const pushes: string[] = [];
  const hc: HitCar = {
    handling: car.handling,
    racing: true,
    player,
    addForceAt: () => pushes.push("force"),
    addLocalTorque: () => pushes.push("torque"),
  };
  return { hc, pushes };
}

describe("car-fu hits (0x00439d80)", () => {
  const pair = () => {
    const a = new FlatRoadCar(CARFU);
    const b = new FlatRoadCar(CARFU);
    // A drives into B along −x; the normal points from A to B.
    a.handling.body.velocity.set(-5, 0, 0);
    a.handling.body.speed = 5;
    return { a, b, normal: new THREE.Vector3(-1, 0, 0) };
  };

  it("scores a shunt: the victim is stunned and hurt, the attacker's bar fills", () => {
    const { a, b, normal } = pair();
    a.state.carfu.shuntCooldown = 0.5;
    const A = hitCar(a);
    const B = hitCar(b);
    const hit = carContact(A.hc, B.hc, normal);
    expect(hit?.kind).toBe(HIT.shunt);
    expect(b.state.hitState).toBe(true);
    expect(b.state.health).toBeCloseTo(1 - 0.002 * 150 * 0.8);
    expect(a.state.boostFill).toBeCloseTo(0.15);
    expect(B.pushes).toEqual([]); // a shunt doesn't spin its victim
    // Both cars wait half a second before the next hit.
    expect(carContact(A.hc, B.hc, normal)).toBeNull();
  });

  it("prefers the strongest move, and a torpedo ends on its hit", () => {
    const { a, b, normal } = pair();
    a.state.carfu.shuntCooldown = 0.5;
    a.state.carfu.torpedo = true;
    const B = hitCar(b);
    const hit = carContact(hitCar(a).hc, B.hc, normal);
    expect(hit?.kind).toBe(HIT.torpedo);
    expect(a.state.carfu.torpedo).toBe(false);
    expect(a.state.carfu.righting).toBe(true);
    expect(b.state.sliding).toBe(true);
  });

  it("leaves a car in the zone alone, and knocks the car that closed less", () => {
    const { a, b, normal } = pair();
    a.state.carfu.shuntCooldown = 0.5;
    b.state.boostLevel = 4;
    expect(carContact(hitCar(a).hc, hitCar(b).hc, normal)).toBeNull();
    expect(b.state.health).toBeCloseTo(1 - 0.0005 * 5 * 0.8);
    expect(a.state.health).toBe(1);
  });

  it("scores a hard hit by the closing speed", () => {
    const { a, b, normal } = pair();
    a.handling.body.velocity.set(-60, 0, 0);
    a.handling.body.speed = 60;
    const hit = carContact(hitCar(a).hc, hitCar(b).hc, normal);
    expect(hit?.kind).toBe(HIT.hardHit);
    expect(hit?.score).toBe(2 * 60 + 50);
  });

  it("throws the victim of a tail toss", () => {
    const { a, b } = pair();
    const B = hitCar(b);
    const hit = tailToss(hitCar(a).hc, B.hc);
    expect(hit?.kind).toBe(HIT.tailToss);
    expect(B.pushes).toEqual(["force"]);
    expect(b.state.hitState).toBe(false);
  });
});
