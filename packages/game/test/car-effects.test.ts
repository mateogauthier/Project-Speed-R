// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { EXPLOSION_INTERVAL, ExplosionSlot, tyreTrail, TrailRow } from "../src/index.ts";

describe("the world's one explosion", () => {
  it("goes off for the first wreck and is held until that car's respawn", () => {
    const slot = new ExplosionSlot<string>();
    expect(slot.wreck("a", 10)).toBe(true);
    expect(slot.car).toBe("a");
    // Another car wrecked meanwhile gets none.
    expect(slot.wreck("b", 20)).toBe(false);
    slot.respawn("a");
    expect(slot.car).toBeNull();
    expect(slot.wreck("b", 20)).toBe(true);
  });

  it("waits 1.5 s and for the last one's particles", () => {
    const slot = new ExplosionSlot<string>();
    expect(slot.wreck("a", 10)).toBe(true);
    slot.respawn("a");
    expect(slot.wreck("b", 10 + EXPLOSION_INTERVAL / 2)).toBe(false);
    // b holds it now, without an explosion.
    expect(slot.car).toBe("b");
    slot.respawn("b");
    expect(slot.wreck("c", 10 + EXPLOSION_INTERVAL, false)).toBe(false);
    slot.respawn("c");
    expect(slot.wreck("c", 10 + EXPLOSION_INTERVAL)).toBe(true);
  });
});

describe("tyre trails", () => {
  const car = (over: Partial<Parameters<typeof tyreTrail>[0]> = {}) => ({
    sliding: false,
    boostLevel: 0,
    speedupTime: 0,
    carfu: { hyperspin: false },
    ...over,
  });

  it("shows none while driving straight", () => {
    expect(tyreTrail(car()).show).toBe(false);
  });

  it("shows dust while sliding", () => {
    expect(tyreTrail(car({ sliding: true }))).toEqual({ show: true, row: TrailRow.DUST });
  });

  it("shows flames while boosting, in the zone and with a speed-up", () => {
    for (const s of [car({ boostLevel: 2 }), car({ boostLevel: 4 }), car({ speedupTime: 1 })])
      expect(tyreTrail(s)).toEqual({ show: true, row: TrailRow.FLAMES });
  });

  it("picks flames for a hyperspin slide", () => {
    expect(tyreTrail(car({ sliding: true, carfu: { hyperspin: true } }))).toEqual({
      show: true,
      row: TrailRow.FLAMES,
    });
  });
});
