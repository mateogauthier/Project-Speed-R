// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type { Vec3 } from "@speed-r/formats";
import { describe, expect, it } from "vitest";
import { PAD_RADIUS, SpeedupPads } from "../src/index.ts";

describe("speed-up pads", () => {
  // A 90 m strip along −Z at x = 4, and one climbing a wall (the strip vertical).
  const flat: Vec3[] = Array.from({ length: 25 }, (_, i) => [4, 0, -i * 3.75] as Vec3);
  const wall: Vec3[] = Array.from({ length: 25 }, (_, i) => [200, i * 3.75, 0] as Vec3);
  const pads = new SpeedupPads([flat, wall]);

  it("finds a car over a strip, also on a wall, within PAD_RADIUS", () => {
    expect(pads.count).toBe(2);
    expect(pads.touches([4, 0.8, -40])).toBe(true);
    expect(pads.touches([4 + PAD_RADIUS - 0.1, 0, -40])).toBe(true);
    expect(pads.touches([200.8, 50, 0])).toBe(true);
  });

  it("misses a car a lane over, past the strip's end, or high above it", () => {
    expect(pads.touches([4 + PAD_RADIUS + 0.1, 0, -40])).toBe(false);
    expect(pads.touches([4, 0, -95])).toBe(false);
    expect(pads.touches([4, 5, -40])).toBe(false);
    expect(pads.touches([-40, 0, -40])).toBe(false);
  });
});
