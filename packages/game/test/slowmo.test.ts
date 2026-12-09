// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { SLOWMO_SCALE, slowmoScale } from "../src/index.ts";

describe("car-fu slow motion (0x004d89c0)", () => {
  const duration = 2.5;

  it("is normal speed outside a slow motion", () => {
    expect(slowmoScale(0, duration)).toBe(1);
    expect(slowmoScale(-0.1, duration)).toBe(1);
  });

  it("ramps from 1 at the start, holds a quarter speed, ramps back in the last second", () => {
    expect(slowmoScale(2.5, duration)).toBeCloseTo(1);
    // The ramp-in lasts 0.15 s: halfway through it, 0.875; past it, a quarter speed.
    expect(slowmoScale(2.425, duration)).toBeCloseTo(0.875);
    expect(slowmoScale(2.3, duration)).toBe(SLOWMO_SCALE);
    expect(slowmoScale(1.4, duration)).toBe(SLOWMO_SCALE);
    expect(slowmoScale(0.5, duration)).toBeCloseTo(0.875);
    expect(slowmoScale(0.01, duration)).toBeCloseTo(0.9975);
  });
});
