// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import {
  decodeControls,
  decodeSnapshot,
  encodeControls,
  encodeSnapshot,
  heldControls,
  type DriverControls,
  type Vehicle,
} from "../src/index.ts";

/** A stand-in for a vehicle: only its body's pose and velocities are read. */
const car = (k: number) =>
  ({
    body: {
      translation: () => ({ x: k, y: k + 0.5, z: -k }),
      rotation: () => ({ x: 0, y: 0.6, z: 0, w: 0.8 }),
      linvel: () => ({ x: 10 * k, y: 0, z: -1 }),
      angvel: () => ({ x: 0, y: k / 4, z: 0 }),
    },
  }) as unknown as Vehicle;

describe("snapshots", () => {
  it("carry every car's body through the binary message", () => {
    const idle: DriverControls = {
      driver: true,
      throttle: 0,
      steering: 0,
      strafe: 0,
      boost: false,
      slide: false,
    };
    const driving = { ...idle, throttle: 1, steering: -0.25 };
    const seats = [
      { ack: 1200, controls: driving },
      { ack: 7, controls: idle, taken: true },
    ];
    const snapshot = decodeSnapshot(encodeSnapshot(1234, [car(1), car(2), car(3)], seats));
    expect(snapshot?.tick).toBe(1234);
    expect(snapshot?.acks).toEqual([1200, 7]);
    expect(snapshot?.taken).toEqual([false, true]);
    expect(snapshot?.controls[0]).toMatchObject({ throttle: 1, steering: -0.25, boost: false });
    expect(snapshot?.controls[1]).toMatchObject({ throttle: 0, steering: 0 });
    expect(snapshot?.cars).toHaveLength(3);
    expect(snapshot?.cars[1]).toEqual({
      position: [2, 2.5, -2],
      rotation: [0, expect.closeTo(0.6, 6), 0, expect.closeTo(0.8, 6)],
      linvel: [20, 0, -1],
      angvel: [0, 0.5, 0],
    });
  });

  it("ignores other and malformed messages", () => {
    const buffer = encodeSnapshot(1, [car(1)]);
    expect(decodeSnapshot(buffer.slice(0, buffer.byteLength - 4))).toBeNull();
    const other = buffer.slice(0);
    new DataView(other).setUint8(0, 2);
    expect(decodeSnapshot(other)).toBeNull();
  });
});

describe("controls", () => {
  const controls: DriverControls = {
    driver: true,
    throttle: 0.75,
    steering: -0.5,
    strafe: 1,
    boost: true,
    slide: false,
    carfu: {
      jack: 3,
      shunt: -1,
      spin: 1,
      spinHeld: 1,
      torpedo: true,
      lifeSupport: false,
      roll: true,
    },
  };

  it("carry a driver's controls and their step", () => {
    const decoded = decodeControls(encodeControls(77, controls));
    expect(decoded?.tick).toBe(77);
    expect(decoded?.controls).toEqual(controls);
  });

  it("keep the controls in the human driver's ranges", () => {
    const wild = { ...controls, throttle: 50, steering: Number.NaN };
    const decoded = decodeControls(encodeControls(1, wild))!.controls;
    expect(decoded.throttle).toBe(1);
    expect(decoded.steering).toBe(0);
  });

  it("hold the stick and held buttons, not the presses, when the next ones are late", () => {
    const held = heldControls(controls);
    expect(held).toMatchObject({ throttle: 0.75, steering: -0.5, strafe: 1, boost: false });
    expect(held.carfu).toEqual({ jack: 3, spinHeld: 1, roll: true });
  });
});
