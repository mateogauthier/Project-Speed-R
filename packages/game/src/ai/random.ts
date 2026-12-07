// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/** A source of uniform numbers in [0, 1): the original's `rand() / 2³¹` (`0x003b8d50`). */
export type Random = () => number;

/**
 * A seeded generator (ours: mulberry32), standing in for the original's `rand()`, so that races
 * are reproducible.
 */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
