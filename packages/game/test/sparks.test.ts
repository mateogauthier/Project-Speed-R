// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Where the handling records sparks (handling/sparks.ts, docs/executable/car-effects.md#sparks),
 * on a straight road along −Z 10 m either side of the line, with invented settings. Each tick
 * reads the wheel flags and contacts the last one left, as the original's does.
 */

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  Handling,
  handlingSettings,
  NO_HIT,
  type HandlingInput,
  type RoadContact,
  type TrackFrame,
  type WheelHit,
} from "../src/index.ts";
import { inventedSettings } from "./invented-settings.ts";

const DT = 1 / 60;
const settings = handlingSettings({ ...inventedSettings, grind_u_min: 0.1, grind_u_max: 0.35 });
const idle: HandlingInput = { throttle: 0, steering: 0, strafe: 0, boost: false, slide: false };

function track(): TrackFrame {
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3(0, 0, -1);
  const at = (z: number) => ({ position: new THREE.Vector3(0, 0, z), forward, up });
  return {
    here: at(0),
    ahead: (d) => at(-d),
    section: {
      origin: new THREE.Vector3(),
      x: new THREE.Vector3().crossVectors(up, forward),
      y: up,
      z: forward,
      edge1: new THREE.Vector3(-10, 0, 0),
      edge7: new THREE.Vector3(10, 0, 0),
    },
  };
}

const hits = (u: number[], distance = 0.5): WheelHit[] =>
  u.map((ui) => ({ distance, normal: new THREE.Vector3(0, 1, 0), u: ui }));
const onRoad = () => hits([1, 1, 1, 1]);
const inAir = () => hits([1, 1, 1, 1], NO_HIT);

function car(velocity = new THREE.Vector3(0, 0, -40)) {
  const h = new Handling(settings);
  h.reset(track());
  h.player = false;
  const tick = (wheels: WheelHit[], contacts: RoadContact[] = []) => {
    h.body.read(
      new THREE.Vector3(0, 0.5, 0),
      new THREE.Quaternion(),
      velocity,
      new THREE.Vector3(),
    );
    h.update(DT, idle, wheels, contacts, track());
  };
  tick(onRoad());
  tick(onRoad());
  return { h, tick };
}

const wall = (): RoadContact => ({
  point: new THREE.Vector3(10, 0.5, 0),
  normal: new THREE.Vector3(-1, 0, 0),
  u: 0,
});

describe("sparks", () => {
  it("throws none from a car on its wheels in the road's middle", () => {
    const { h, tick } = car();
    tick(onRoad());
    expect(h.state.sparks).toEqual([]);
  });

  it("throws from a contact the car moves into faster than 5", () => {
    const slow = car(new THREE.Vector3(4, 0, -40));
    slow.tick(onRoad(), [wall()]);
    expect(slow.h.state.sparks).toEqual([]);

    const fast = car(new THREE.Vector3(6, 0, -40));
    fast.tick(onRoad(), [wall()]);
    const [spark] = fast.h.state.sparks;
    expect(fast.h.state.sparks).toHaveLength(1);
    // Along the wall only, and moved on by one tick of that.
    expect(spark!.velocity.toArray()).toEqual([0, 0, -40]);
    expect(spark!.point.z).toBeCloseTo(-40 * DT, 6);
    expect(spark!.intensity).toBe(1);
  });

  it("throws from every contact while fewer than two wheels are down", () => {
    const { h, tick } = car();
    tick(inAir());
    tick(inAir(), [wall()]);
    expect(h.state.sparks).toHaveLength(1);
  });

  it("throws under the wheels in the grind strip, as strong as speed over max speed", () => {
    const { h, tick } = car();
    // Right wheels in the strip (u folded 0.2); the next tick reads the flags.
    tick(hits([1, 0.2, 1, 0.2]));
    tick(hits([1, 0.2, 1, 0.2]));
    const wheels = h.state.sparks;
    expect(wheels).toHaveLength(2);
    for (const s of wheels) {
      expect(s.point.x).toBeGreaterThan(0);
      expect(s.intensity).toBeCloseTo(Math.min(40 / settings.maxSpeed, 1), 6);
      expect(s.velocity.toArray()).toEqual([0, 0, -40]);
    }
  });
});
