// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  formatRaceTime,
  GRID_COLUMN_OFFSET,
  GRID_FIRST_SLOT,
  GRID_SLOT_SPACING,
  gridSlot,
  Race,
  type TrackGuide,
  type Vehicle,
} from "../src/index.ts";

const LENGTH = 1000;
const DT = 1 / 60;

/** A straight 1 km loop sampled every metre (only what `Race` and `gridSlot` read). */
const guide = {
  length: LENGTH,
  samples: Array.from({ length: LENGTH }, (_, i) => ({ distance: i })),
} as unknown as TrackGuide;

/** A stand-in car whose lap distance and speed along the track the test sets directly. */
function car(distance: number) {
  const state = {
    guide: { distance, forward: [0, 0, -1] as [number, number, number] },
    velocity: new THREE.Vector3(),
    respawns: 0,
  };
  const vehicle = { state } as unknown as Vehicle;
  return {
    vehicle,
    /** Moves the car by `metres` along the track over one step. */
    drive(metres: number) {
      state.guide.distance = (((state.guide.distance + metres) % LENGTH) + LENGTH) % LENGTH;
      state.velocity.set(0, 0, -metres / DT);
    },
    /** Puts the car back on the track at lap distance `at`, as a respawn does. */
    respawn(at: number) {
      state.guide.distance = at;
      state.velocity.set(0, 0, 0);
      state.respawns++;
    },
  };
}

describe("gridSlot", () => {
  it("staggers two columns behind the start line, pole on the left", () => {
    const pole = gridSlot(guide, 0);
    const second = gridSlot(guide, 1);
    expect(pole.index).toBe(LENGTH - GRID_FIRST_SLOT);
    expect(pole.lateral).toBe(-GRID_COLUMN_OFFSET);
    // The first sample at or past the slot.
    expect(second.index).toBe(Math.ceil(LENGTH - GRID_FIRST_SLOT - GRID_SLOT_SPACING));
    expect(second.lateral).toBe(GRID_COLUMN_OFFSET);
  });
});

describe("Race", () => {
  it("holds cars during the countdown, then starts the clock", () => {
    const a = car(994);
    const race = new Race(guide, [a.vehicle], { countdown: 1 });
    expect(race.canDrive(a.vehicle)).toBe(false);
    for (let i = 0; i < 60; i++) race.step(DT);
    expect(race.phase).toBe("racing");
    expect(race.canDrive(a.vehicle)).toBe(true);
    expect(race.racers[0]!.distance).toBe(-6);
  });

  it("counts laps at the start line, times them and finishes", () => {
    const a = car(994);
    const race = new Race(guide, [a.vehicle], { laps: 2, countdown: 0 });
    // 20 m per step: 1 km takes 50 steps.
    for (let i = 0; i < 200 && race.phase !== "finished"; i++) {
      a.drive(20);
      race.step(DT);
    }
    const r = race.racers[0]!;
    expect(race.phase).toBe("finished");
    expect(r.laps).toBe(2);
    expect(r.lapTimes).toHaveLength(2);
    expect(r.lapTimes[1]).toBeCloseTo(50 * DT);
    expect(r.place).toBe(1);
    expect(race.canDrive(a.vehicle)).toBe(false);
  });

  it("doesn't count backing over the line, or teleports", () => {
    const a = car(990);
    const race = new Race(guide, [a.vehicle], { countdown: 0 });
    for (let i = 0; i < 3; i++) {
      a.drive(10); // over the line…
      race.step(DT);
    }
    for (let i = 0; i < 5; i++) {
      a.drive(-10); // …back again…
      race.step(DT);
    }
    for (let i = 0; i < 5; i++) {
      a.drive(10); // …and over it again
      race.step(DT);
    }
    const r = race.racers[0]!;
    expect(r.laps).toBe(0);
    a.drive(400); // a teleport, not driving
    race.step(DT);
    expect(r.distance).toBeLessThan(100);
  });

  it("follows a respawn back down the track, or past a jump's gap, without counting it twice", () => {
    const a = car(900);
    const race = new Race(guide, [a.vehicle], { countdown: 0 });
    for (let i = 0; i < 15; i++) {
      a.drive(10); // over the line to 50
      race.step(DT);
    }
    const r = race.racers[0]!;
    a.respawn(960); // back over the line, for a run-up
    race.step(DT);
    expect(r.distance).toBeCloseTo(-40);
    expect(r.best).toBeCloseTo(50);
    for (let i = 0; i < 9; i++) {
      a.drive(10); // to 50 again: nothing new
      race.step(DT);
    }
    expect(r.distance).toBeCloseTo(50);
    expect(r.laps).toBe(0);
    a.respawn(170); // past a gap
    race.step(DT);
    expect(r.distance).toBeCloseTo(170);
    expect(r.best).toBeCloseTo(170);
  });

  it("flags driving the wrong way after a moment", () => {
    const a = car(500);
    const race = new Race(guide, [a.vehicle], { countdown: 0 });
    for (let i = 0; i < 30; i++) {
      a.drive(-0.5);
      race.step(DT);
    }
    expect(race.racers[0]!.wrongWay).toBe(false);
    for (let i = 0; i < 40; i++) {
      a.drive(-0.5);
      race.step(DT);
    }
    expect(race.racers[0]!.wrongWay).toBe(true);
  });

  it("orders standings by place, then by distance", () => {
    const a = car(994);
    const b = car(986);
    const race = new Race(guide, [a.vehicle, b.vehicle], { laps: 1, countdown: 0 });
    for (let i = 0; i < 60 && race.phase !== "finished"; i++) {
      a.drive(15);
      b.drive(20);
      race.step(DT);
    }
    expect(race.standings().map((r) => r.vehicle)).toEqual([b.vehicle, a.vehicle]);
  });
});

describe("formatRaceTime", () => {
  it("formats minutes, seconds and hundredths", () => {
    expect(formatRaceTime(0)).toBe("0:00.00");
    expect(formatRaceTime(83.456)).toBe("1:23.46");
  });
});
