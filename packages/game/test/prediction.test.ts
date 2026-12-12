// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { OwnCarPrediction, type CarSnapshot, type Vehicle } from "../src/index.ts";

/** A stand-in car: a body the prediction reads, and `correct` writing it as `Vehicle`'s does. */
function fakeCar(x: number) {
  const body = {
    p: { x, y: 0, z: 0 },
    q: { x: 0, y: 0, z: 0, w: 1 },
    l: { x: 0, y: 0, z: -10 },
    a: { x: 0, y: 0, z: 0 },
    translation: () => ({ ...body.p }),
    rotation: () => ({ ...body.q }),
    linvel: () => ({ ...body.l }),
    angvel: () => ({ ...body.a }),
  };
  const car = {
    body,
    correct(s: CarSnapshot, ahead = 0) {
      const [px, py, pz] = s.position;
      const [vx, vy, vz] = s.linvel;
      body.p = { x: px + vx * ahead, y: py + vy * ahead, z: pz + vz * ahead };
      body.q = { x: s.rotation[0], y: s.rotation[1], z: s.rotation[2], w: s.rotation[3] };
      body.l = { x: vx, y: vy, z: vz };
      body.a = { x: s.angvel[0], y: s.angvel[1], z: s.angvel[2] };
    },
  };
  return { car: car as unknown as Vehicle, body };
}

const at = (x: number): CarSnapshot => ({
  position: [x, 0, 0],
  rotation: [0, 0, 0, 1],
  linvel: [0, 0, -10],
  angvel: [0, 0, 0],
});

describe("an online player's own car", () => {
  it("closes a small difference a part at a time, and moves the later records with it", () => {
    const { car, body } = fakeCar(0);
    const prediction = new OwnCarPrediction();
    prediction.record(10, car);
    body.p.x = 0.5; // two steps on, our car has moved
    prediction.record(11, car);
    // The server had the car 1 m further right after our step 10.
    expect(prediction.reconcile(car, at(1), 10, 11, 0)).toBe("blend");
    expect(prediction.lastError).toBeCloseTo(1);
    expect(body.p.x).toBeCloseTo(0.75);
    // The same difference seen again after step 11 is only what's left of it.
    expect(prediction.reconcile(car, at(1.5), 11, 11, 0)).toBe("blend");
    expect(prediction.lastError).toBeCloseTo(0.75);
  });

  it("puts a large difference right at once", () => {
    const { car, body } = fakeCar(0);
    const prediction = new OwnCarPrediction();
    prediction.record(10, car);
    expect(prediction.reconcile(car, at(10), 10, 10, 0)).toBe("snap");
    expect(body.p.x).toBeCloseTo(10);
  });

  it("leaves an agreeing car alone, and measures the round trip", () => {
    const { car, body } = fakeCar(0);
    const prediction = new OwnCarPrediction();
    prediction.sent(10, 1000);
    prediction.record(10, car);
    const before = prediction.rtt;
    expect(prediction.reconcile(car, at(0), 10, 10, 1300)).toBe("none");
    expect(body.p.x).toBe(0);
    // Smoothed towards the 0.3 s sample.
    expect(prediction.rtt).toBeGreaterThan(before);
    expect(prediction.rtt).toBeLessThan(0.3);
  });
});
