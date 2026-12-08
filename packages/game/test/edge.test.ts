// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's road edge (handling/edge.ts, docs/executable/road-edges.md) on its own: no
 * physics engine, the wheel hits, road contacts and the road's cross-section made by hand on a
 * straight road along −Z whose edges are 10 m either side of the line, in the original's track
 * frame: x = up × direction (the left), so edge 1 lies at x = −10, on the right (world +X).
 * The car isn't integrated: each test sets its pose and velocity and looks at the state and the
 * forces of one tick, or of one edge function called on its own.
 */

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  curvatureFollowing,
  edgeBlock,
  edgeCatch,
  edgeImpact,
  exitPush,
  grindingBoostCost,
  Handling,
  handlingSettings,
  lockSpring,
  NO_HIT,
  sideKick,
  speedBleed,
  startHitState,
  type CrossSection,
  type HandlingInput,
  type RoadContact,
  type TrackFrame,
  type WheelHit,
} from "../src/index.ts";
import { inventedSettings } from "./invented-settings.ts";

const DT = 1 / 60;
const HALF_WIDTH = 10;
/** Invented edge settings (round numbers, not the game's). */
const settings = handlingSettings({
  ...inventedSettings,
  grind_u_min: 0.1,
  grind_u_max: 0.35,
  grind_min_speed: 8,
  grind_edgecatch_wall_strength: 1000,
  grind_edgecatch_damping: 1,
  grindlock_exit_grind_acc: 10,
  edge_impact_min_impact_vel: 8,
  edge_impact_decceleration: -0.1,
  boostbar_max_grinding_damage: 0.5,
});
const m = settings.mass;
const idle: HandlingInput = { throttle: 0, steering: 0, strafe: 0, boost: false, slide: false };

function section(up = new THREE.Vector3(0, 1, 0)): CrossSection {
  const forward = new THREE.Vector3(0, 0, -1);
  const x = new THREE.Vector3().crossVectors(up, forward).normalize();
  return {
    origin: new THREE.Vector3(),
    x,
    y: up.clone(),
    z: forward,
    edge1: new THREE.Vector3(-HALF_WIDTH, 0, 0),
    edge7: new THREE.Vector3(HALF_WIDTH, 0, 0),
  };
}

/** The catch's margin (`0x005ebf34`): each limit lies twice this inside its edge point. */
const CATCH_INSET = 2 * 0.35;

function track(up = new THREE.Vector3(0, 1, 0)): TrackFrame {
  const at = (z: number) => ({
    position: new THREE.Vector3(0, 0, z),
    forward: new THREE.Vector3(0, 0, -1),
    up: up.clone(),
  });
  return { here: at(0), ahead: (d) => at(-d), section: section(up) };
}

/** Four wheels on the road, each at its `u` (one value for all, or one each). */
const onRoad = (u: number | number[]): WheelHit[] =>
  [0, 1, 2, 3].map((i) => ({
    distance: 0.5,
    normal: new THREE.Vector3(0, 1, 0),
    u: typeof u === "number" ? u : u[i]!,
  }));
const inAir = (): WheelHit[] =>
  [0, 1, 2, 3].map(() => ({ distance: NO_HIT, normal: new THREE.Vector3(0, 1, 0), u: 1 }));
/** u in the strip on the right side (folded 0.2) for the right wheels, the road's middle for the left. */
const rightWheelsInStrip = () => onRoad([1, 0.2, 1, 0.2]);

/** A car whose pose and velocity the test sets; `tick` runs one handling update. */
class Car {
  readonly h = new Handling(settings);
  readonly position = new THREE.Vector3(0, 0.5, 0);
  readonly rotation = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3(0, 0, -40);
  readonly angularVelocity = new THREE.Vector3();

  constructor(x = 0) {
    this.position.x = x;
    this.h.reset(track());
    this.h.player = false;
    // On its wheels, in the road's middle: a car just reset counts as having been in the air.
    this.tick(onRoad(1));
  }

  get st() {
    return this.h.state;
  }

  read(): void {
    this.h.body.read(this.position, this.rotation, this.velocity, this.angularVelocity);
  }

  tick(
    wheels: WheelHit[],
    options: { contacts?: RoadContact[]; input?: Partial<HandlingInput>; track?: TrackFrame } = {},
  ): void {
    this.read();
    this.h.update(
      DT,
      { ...idle, ...options.input },
      wheels,
      options.contacts ?? [],
      options.track ?? track(),
    );
  }

  /** Locks the car to the right edge: airborne, then landing with its right wheels in the strip. */
  lock(): void {
    this.tick(inAir());
    this.tick(rightWheelsInStrip());
    expect(this.st.edgeLock).toBe(true);
  }
}

describe("where the car is across the road (0x004db7e0, 0x004db200)", () => {
  it("folds u and finds the grind strip, with strict bounds", () => {
    const car = new Car();
    car.tick(onRoad([0.2, 1.8, 0.1, 0.35]));
    const w = car.st.wheels;
    expect(w.map((x) => x.u)).toEqual([0.2, expect.closeTo(0.2), 0.1, 0.35]);
    expect(w.map((x) => x.inStrip)).toEqual([true, true, false, false]);
    expect(car.st.inStrip).toBe(true);
    expect(car.st.offRoad).toBe(true); // 0.1 < 0.15
  });

  it("drops a wheel past grind_u_min from the ground but keeps it in the average", () => {
    const car = new Car();
    car.tick(onRoad([0.05, 1, 1, 1]));
    expect(car.st.wheels[0].grounded).toBe(false);
    expect(car.st.wheels[1].grounded).toBe(true);
    expect(car.st.offRoad).toBe(true);
    // Four wheels' u divided by the three still on the ground, as read.
    expect(car.st.averageU).toBeCloseTo(3.05 / 3);
  });

  it("takes the strip, the ground and u from body contacts", () => {
    const car = new Car();
    const contact = (u: number): RoadContact => ({
      point: new THREE.Vector3(0, 0, 0),
      normal: new THREE.Vector3(0, 1, 0),
      u,
    });
    car.tick(inAir(), { contacts: [contact(0.2), contact(0.4)] });
    expect(car.st.bodyContact).toBe(true);
    expect(car.st.grounded).toBe(true);
    expect(car.st.inStrip).toBe(true);
    expect(car.st.stripByBody).toBe(true);
    expect(car.st.averageU).toBeCloseTo(0.3);
    // With the wheels down, the wheels' and contacts' u are averaged together.
    car.tick(onRoad(1), { contacts: [contact(0.5)] });
    expect(car.st.averageU).toBeCloseTo(4.5 / 5);
    expect(car.st.stripByBody).toBe(false);
  });

  it("puts the car on edge 1's side when u is below 1, and the other way on a backwards piece", () => {
    const car = new Car();
    car.tick(rightWheelsInStrip());
    expect(car.st.edgeSide).toBe(false);
    car.tick(rightWheelsInStrip(), { track: { ...track(), backwards: true } });
    expect(car.st.edgeSide).toBe(true);
  });
});

describe("the edge lock (0x004d9cd0, 0x004da120)", () => {
  it("locks a car that lands in the strip, not one that drives into it", () => {
    const landing = new Car(9);
    landing.lock();
    expect(landing.st.sliding).toBe(true);
    expect(landing.st.grounded).toBe(true);

    const driving = new Car(9);
    driving.tick(onRoad(1));
    driving.tick(rightWheelsInStrip());
    expect(driving.st.inStrip).toBe(true);
    expect(driving.st.edgeLock).toBe(false);
  });

  it("doesn't lock during the cooldown", () => {
    const car = new Car(9);
    car.st.lockCooldown = true;
    car.tick(inAir());
    car.tick(rightWheelsInStrip());
    expect(car.st.edgeLock).toBe(false);
  });

  it("forces the lock in the hit state, unarmed, ignoring the cooldown", () => {
    const car = new Car(9);
    car.tick(onRoad(1));
    car.tick(rightWheelsInStrip());
    startHitState(car.h, false);
    expect(car.st.edgesArmed).toBe(false);
    car.st.lockCooldown = true;
    car.tick(rightWheelsInStrip());
    expect(car.st.edgeLock).toBe(true);
    expect(car.st.hitState).toBe(true);
    expect(car.st.edgesArmed).toBe(false);
  });

  it("pulls the car to a line 0.7 inside edge 1 at the capsules' height, and levels it", () => {
    const car = new Car(9);
    car.lock();
    car.position.set(5, 0.5, 0);
    car.read();
    lockSpring(car.h);
    const target = HALF_WIDTH - 0.7;
    expect(car.h.body.force.x).toBeCloseTo(20000 * (target - 5));
    expect(car.st.health).toBeLessThan(1);

    // Rolled with its left side up: the torque turns it back (about +Z, the car's back).
    car.position.set(9, 0.5, 0);
    car.rotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.3);
    car.read();
    lockSpring(car.h);
    expect(car.h.body.torque.z).toBeGreaterThan(0);
  });

  it("ends the lock without a cooldown when the car is far from the line or slow", () => {
    const far = new Car(9);
    far.lock();
    far.position.x = -1.5;
    far.read();
    lockSpring(far.h);
    expect(far.st.edgeLock).toBe(false);
    expect(far.st.lockCooldown).toBe(false);

    const slow = new Car(9);
    slow.lock();
    slow.velocity.set(0, 0, -15); // below twice grind_min_speed
    slow.read();
    lockSpring(slow.h);
    expect(slow.st.edgeLock).toBe(false);
    expect(slow.st.lockCooldown).toBe(false);
  });

  it("ends after 0.3 s out of the strip, or with the car tipped over", () => {
    const car = new Car(9);
    car.lock();
    for (let i = 0; i < 10; i++) car.tick(onRoad(1));
    expect(car.st.edgeLock).toBe(true);
    for (let i = 0; i < 10; i++) car.tick(onRoad(1));
    expect(car.st.edgeLock).toBe(false);
    expect(car.st.lockCooldown).toBe(false);

    const tipped = new Car(9);
    tipped.lock();
    tipped.rotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1); // 57°
    tipped.tick(rightWheelsInStrip());
    expect(tipped.st.edgeLock).toBe(false);
  });

  it("ends with the throttle and the nose turned back to the road, then pushes away from the edge", () => {
    const car = new Car(9);
    car.lock();
    // The nose along the track isn't enough: the window opens towards the look-ahead target.
    car.tick(rightWheelsInStrip(), { input: { throttle: 1 } });
    expect(car.st.edgeLock).toBe(true);
    car.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2); // nose to the left
    car.tick(rightWheelsInStrip(), { input: { throttle: 1 } });
    expect(car.st.edgeLock).toBe(false);
    expect(car.st.lockCooldown).toBe(true);
    expect(car.st.sliding).toBe(false);

    car.read();
    exitPush(car.h);
    expect(car.h.body.force.x).toBeCloseTo(-10 * m); // away from edge 1, towards the road

    // No new lock while it lasts, and it ends after 1 s in the strip.
    car.tick(inAir());
    car.tick(rightWheelsInStrip());
    expect(car.st.edgeLock).toBe(false);
    for (let i = 0; i < 61; i++) car.tick(rightWheelsInStrip());
    expect(car.st.lockCooldown).toBe(false);
  });

  it("ends the cooldown at once with three wheels down out of the strip", () => {
    const car = new Car(9);
    car.st.lockCooldown = true;
    car.tick(onRoad([1, 1, 1, 0.05]));
    expect(car.st.lockCooldown).toBe(false);
  });
});

describe("the edge catch (0x004df420)", () => {
  it("puts a centre past the edge back on it and cancels the outward motion", () => {
    const car = new Car(12);
    car.velocity.set(5, 0, -40);
    car.tick(onRoad(1));
    expect(car.st.edgeCaught).toBe(true);
    expect(car.h.body.newPosition!.x).toBeCloseTo(HALF_WIDTH - CATCH_INSET);
    car.read();
    edgeCatch(car.h);
    expect(car.h.body.force.x).toBeCloseTo((-m * 5) / DT);
    expect(car.st.edgeWreck).toBe(false);
  });

  it("keeps a slow inward motion, and cancels a fast one", () => {
    const car = new Car(12);
    car.tick(onRoad(1));
    car.velocity.set(-1, 0, -40);
    car.read();
    edgeCatch(car.h);
    expect(car.h.body.force.x).toBeCloseTo(0);
    car.velocity.set(-1000, 0, -40);
    car.read();
    edgeCatch(car.h);
    expect(car.h.body.force.x).toBeCloseTo((m * 1000) / DT);
  });

  it("wrecks a car moved further than 10", () => {
    const car = new Car(25);
    car.tick(onRoad(1));
    expect(car.st.edgeWreck).toBe(true);
  });

  it("does nothing until gravity has turned towards the track's down", () => {
    const up = new THREE.Vector3(-Math.sin(1), Math.cos(1), 0); // banked 57°
    const car = new Car(12);
    car.velocity.set(0, 0, -5); // slow: gravity stays the world's
    car.tick(onRoad(1), { track: track(up) });
    expect(car.h.body.newPosition).toBeNull();
    // The flag isn't touched below the gate: it keeps the constructor's tick (caught, flat road).
    expect(car.st.edgeCaught).toBe(true);
  });

  it("keeps the caught flag between its runs, and switches curvature following off", () => {
    const car = new Car(12);
    car.tick(onRoad(1));
    expect(car.st.edgeCaught).toBe(true);
    // A tick on which the catch doesn't run (no section) leaves the flag as it was.
    const { here, ahead } = track();
    const noSection: TrackFrame = { here, ahead };
    car.tick(onRoad(1), { track: noSection });
    expect(car.st.edgeCaught).toBe(true);
    // On a crest, curvature following adds nothing while the flag is set.
    car.position.x = 0;
    car.read();
    car.st.trackPitch = -0.01;
    curvatureFollowing(car.h);
    expect(car.h.body.force.length()).toBe(0);
    car.st.edgeCaught = false;
    curvatureFollowing(car.h);
    expect(car.h.body.force.length()).toBeGreaterThan(0);
  });
});

describe("the side kick (0x004ddab0)", () => {
  /** On the ground with the average u at `u` (0.2: near edge 1), moving sideways at `vx`. */
  function kick(u: number, vx: number, hitState = false) {
    const car = new Car();
    car.velocity.set(vx, 0, -40);
    car.tick(onRoad(u));
    car.read();
    car.st.hitState = hitState;
    sideKick(car.h);
    return car.h.body.force.x;
  }

  it("takes a quarter off a fast sideways motion towards the car's edge, near either edge", () => {
    expect(kick(0.3, 40)).toBeCloseTo((-0.25 * m * 40) / DT);
    expect(kick(1.7, -40)).toBeCloseTo((0.25 * m * 40) / DT);
  });

  it("leaves the middle of the road, slow or outward-from-the-edge motion and the hit state", () => {
    expect(kick(1, 40)).toBe(0);
    expect(kick(0.3, 20)).toBe(0);
    expect(kick(0.3, -40)).toBe(0);
    expect(kick(0.3, 40, true)).toBe(0);
  });
});

describe("the edge impact (0x004dd830)", () => {
  function inStrip(x: number, velocity: THREE.Vector3) {
    const car = new Car(x);
    car.velocity.copy(velocity);
    car.tick(rightWheelsInStrip());
    car.read();
    return car;
  }

  it("turns the sideways speed towards the car's edge into a bounce of half the size", () => {
    const car = inStrip(9, new THREE.Vector3(3, 0, -30));
    expect(edgeImpact(car.h)).toBe(true);
    const after = 3 + (car.h.body.force.x * DT) / m;
    expect(after).toBeCloseTo(-1.5);
    expect(car.st.impactSpeed).toBeCloseTo(3);
    // Below edge_impact_min_impact_vel, no deceleration.
    expect(car.h.body.force.z).toBeCloseTo(0);
  });

  it("slows a hard impact by edge_impact_decceleration", () => {
    const car = inStrip(9, new THREE.Vector3(15, 0, -30));
    expect(edgeImpact(car.h)).toBe(true);
    expect(car.h.body.force.z).toBeCloseTo((m / DT) * -0.1 * -30);
  });

  it("ignores motion away from the edge, slow cars and the hit state", () => {
    expect(edgeImpact(inStrip(9, new THREE.Vector3(-3, 0, -30)).h)).toBe(false);
    expect(edgeImpact(inStrip(9, new THREE.Vector3(1, 0, -1)).h)).toBe(false);
    const hit = inStrip(9, new THREE.Vector3(3, 0, -30));
    hit.st.hitState = true;
    expect(edgeImpact(hit.h)).toBe(false);
  });

  it("is skipped during the cooldown", () => {
    const car = inStrip(9, new THREE.Vector3(3, 0, -30));
    car.st.lockCooldown = true;
    car.st.impact = false;
    edgeBlock(car.h);
    expect(car.st.impact).toBe(false);
  });

  it("bleeds 2.5 % of the speed above 60 every tick, in the strip", () => {
    const car = inStrip(0, new THREE.Vector3(0, 0, -70));
    speedBleed(car.h);
    expect(car.h.body.force.z).toBeCloseTo((m * 0.025 * 10) / DT);
  });
});

describe("grinding and the boost bar (0x004e1350)", () => {
  it("drains the fill per wheel in the strip, only while racing", () => {
    const fill = (wheels: WheelHit[], racing: boolean) => {
      const car = new Car();
      car.velocity.set(0, 0, -settings.maxSpeed);
      car.tick(wheels);
      car.st.boostFill = 0.5;
      grindingBoostCost(car.h, racing);
      return 0.5 - car.st.boostFill;
    };
    const one = fill(onRoad([0.2, 1, 1, 1]), true);
    expect(one).toBeCloseTo(DT * 0.5);
    expect(fill(onRoad(0.2), true)).toBeCloseTo(4 * one);
    expect(fill(onRoad(0.2), false)).toBe(0);
  });
});
