// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type { Vec3 } from "@speed-r/formats";
import { describe, expect, it } from "vitest";
import { PAD_HEIGHT, PAD_RADIUS, SpeedupPads } from "../src/index.ts";

/** A 5 × 5 pad grid as the layouts hold it: 5 rows of 5 points 2.5 m apart, rows 1.2 m apart. */
function grid(point: (row: number, column: number) => Vec3): Vec3[] {
  return Array.from({ length: 25 }, (_, i) => point(Math.floor(i / 5), i % 5));
}

describe("speed-up pads", () => {
  // A flat pad (rows along −Z from x = 4 to 8.8, 10 m long) and one on a wall (vertical).
  const flat = grid((r, c) => [4 + r * 1.2, 0, -c * 2.5]);
  const wall = grid((r, c) => [200, c * 2.5, r * 1.2]);
  // An item that isn't a grid: a line.
  const line: Vec3[] = [
    [-100, 0, 0],
    [-100, 0, -20],
  ];
  const pads = new SpeedupPads([flat, wall, line]);

  it("finds a car over a pad's grid, also on a wall", () => {
    expect(pads.count).toBe(3);
    expect(pads.touches([6.4, 0.8, -5])).toBe(true);
    expect(pads.touches([4.1, 0.5, -0.1])).toBe(true);
    expect(pads.touches([8.7, 0.5, -9.9])).toBe(true);
    expect(pads.touches([200.8, 5, 2.4])).toBe(true);
  });

  it("misses a car beside a pad, past its end, or high above it", () => {
    expect(pads.touches([9.2, 0.5, -5])).toBe(false);
    expect(pads.touches([3.6, 0.5, -5])).toBe(false);
    expect(pads.touches([6, 0.5, -10.5])).toBe(false);
    expect(pads.touches([6, PAD_HEIGHT + 0.1, -5])).toBe(false);
    expect(pads.touches([-40, 0, -40])).toBe(false);
  });

  it("treats an item that isn't a grid as a line with PAD_RADIUS", () => {
    expect(pads.touches([-100 + PAD_RADIUS - 0.1, 0, -10])).toBe(true);
    expect(pads.touches([-100 + PAD_RADIUS + 0.1, 0, -10])).toBe(false);
  });
});
