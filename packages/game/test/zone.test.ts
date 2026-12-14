// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import {
  type GuideFrame,
  MUSIC_FADE_IN,
  ZONE_RATE,
  ZONE_SONG_LIMIT,
  zoneCount,
  ZoneMusic,
  zoneSongName,
  zoneTick,
} from "../src/index.ts";
import { FlatRoadCar } from "./flat-road-car.ts";

/** A frame at (0, 0, −95): left −X, up +Y, forward −Z. */
const frame: GuideFrame = {
  position: [0, 0, -95],
  forward: [0, 0, -1],
  up: [0, 1, 0],
  left: [-1, 0, 0],
};

describe("the zone's tunnel (0x004ed420)", () => {
  it("throws 120 particles a second from each emitter, twice that from the last", () => {
    expect(zoneCount(1 / 60, () => 0.99)).toBe(2);
    // With none due on a tick, one 3 times in 10.
    expect(zoneCount(1 / 240, () => 0.29)).toBe(1);
    expect(zoneCount(1 / 240, () => 0.3)).toBe(0);
    const tick = zoneTick(0, 1 / 60, frame, 10, () => 0.5);
    expect(tick.emitters).toHaveLength(8);
    expect(tick.flashes).toHaveLength(7);
    expect(tick.emitters.slice(0, 7).every((e) => e.count === Math.trunc(ZONE_RATE / 60))).toBe(
      true,
    );
    expect(tick.emitters[7]!.count).toBe(2 * 2);
  });

  it("places seven emitters on turning ellipses round the road ahead, the flashes unmoved", () => {
    // At time 0 emitter 0's angle is 0: across by 3 · half width · 1.0, on the road's level.
    const still = zoneTick(0, 1 / 60, frame, 10, () => 0);
    expect(still.flashes[0]!.position).toEqual([-30, 0, -95]);
    expect(still.flashes[0]!.scale).toBe(0);
    // Emitter 1 turns the other way: (−sin, −cos) of 15, so below or above by the ellipse's up.
    const p1 = still.flashes[1]!.position;
    expect(p1[0]).toBeCloseTo(-(-Math.sin(15) * 30 * 1.0), 9);
    expect(p1[1]).toBeCloseTo(-Math.cos(15) * 30 * 0.85, 9);
    // The emitter is moved by the jitter along all three axes; its flash scales by half of it.
    const jittered = zoneTick(0, 1 / 60, frame, 10, () => 0.5);
    expect(jittered.emitters[0]!.position).toEqual([-31.5, 1.5, -96.5]);
    expect(jittered.flashes[0]!.scale).toBeCloseTo(0.75, 9);
    // A second later emitter 0 has turned by 3 radians.
    const later = zoneTick(1, 1 / 60, frame, 10, () => 0);
    expect(later.flashes[0]!.position[0]).toBeCloseTo(-30 * Math.cos(3), 9);
    expect(later.flashes[0]!.position[1]).toBeCloseTo(30 * 0.7 * Math.sin(3), 9);
  });

  it("puts the last emitter on a wider ring, up to 50 m along, from one draw", () => {
    // A draw of 1 is r = 1: angle π, 50 along.
    const tick = zoneTick(0, 1 / 60, frame, 10, () => 1);
    const p = tick.emitters[7]!.position;
    expect(p[0]).toBeCloseTo(45, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[2]).toBeCloseTo(-145, 9);
  });
});

describe("the zone's song (0x00438320)", () => {
  it("is the Zone group's version of the track playing", () => {
    expect(zoneSongName({ name: "Thunderhead", theme: true })).toBe("Zone/Thunderhead");
  });

  it("holds the race track until the song ends or 15 s pass, then fades it back in", () => {
    const m = new ZoneMusic();
    expect(m.raceTrackFade).toBeUndefined();
    m.request();
    expect(m.update(5, false)).toBe(false);
    expect(m.raceTrackFade).toBe(0);
    expect(m.update(1, true)).toBe(true);
    expect(m.raceTrackFade).toBe(0);
    m.update(MUSIC_FADE_IN / 2, false);
    expect(m.raceTrackFade).toBeCloseTo(0.5, 9);
    m.update(MUSIC_FADE_IN, false);
    expect(m.phase).toBe("off");
    // Never ending by itself: stopped past the limit.
    m.request();
    expect(m.update(ZONE_SONG_LIMIT, false)).toBe(false);
    expect(m.update(0.01, false)).toBe(true);
  });
});

describe("the zone count (+0x420)", () => {
  it("rises when a boost starts the zone", () => {
    const car = new FlatRoadCar();
    car.runToTopSpeed();
    car.state.boosts = 4;
    for (let level = 1; level <= 4; level++) {
      car.step({ throttle: 1, boost: true });
      expect(car.state.boostLevel).toBe(level);
      expect(car.state.zones).toBe(level === 4 ? 1 : 0);
      car.step({ throttle: 1 });
    }
  });
});
