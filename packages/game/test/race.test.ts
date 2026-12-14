// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { Vec3 } from "@speed-r/formats";
import {
  AMBER_AT,
  formatRaceTime,
  gridSlot,
  LapCounter,
  lapDistance,
  lapFraction,
  LIGHTS_SECONDS,
  LINE_T,
  OVER_SECONDS,
  PROJECTION_CAP,
  Race,
  RaceStats,
  READY_SECONDS,
  RED_AT,
  startPiece,
  TIME_LIMIT_SECONDS,
  TrackGuide,
  type Vehicle,
} from "../src/index.ts";

const DT = 1 / 60;
/** A circle of 1000 points about 1 m apart, cut into 5 pieces of unequal length. */
const RADIUS = 1000 / (2 * Math.PI);
const BOUNDS = [0, 150, 400, 600, 850];
const N = BOUNDS.length;
const guide = TrackGuide.fromPoints(
  Array.from({ length: 1000 }, (_, i) => {
    const a = (i / 1000) * 2 * Math.PI;
    return {
      position: [RADIUS * Math.cos(a), 0, RADIUS * Math.sin(a)] as Vec3,
      up: [0, 1, 0] as Vec3,
      piece: BOUNDS.filter((b) => b <= i).length - 1,
    };
  }),
  BOUNDS.map((first, k) => ({ name: `p${k}`, jump: false, spline: [], forward: true, first })),
);
const L = guide.length;
const LAST = guide.pieces[N - 1]!;
/** The guide distance of the line: t = 0.9 of the last piece. */
const LINE = LAST.start + LINE_T * LAST.length;

/** A stand-in car whose guide distance and motion the test sets directly. */
function car(distance: number) {
  const state = {
    guide: { distance, forward: guide.at(distance).forward },
    velocity: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    speed: 0,
    wrecked: false,
  };
  const face = (dir: Vec3) =>
    state.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(...dir));
  face(state.guide.forward);
  const vehicle = { state } as unknown as Vehicle;
  const at = (d: number) => {
    state.guide.distance = ((d % L) + L) % L;
    state.guide.forward = guide.at(state.guide.distance).forward;
  };
  return {
    vehicle,
    state,
    /** Moves the car by `metres` along the track over one step, facing the way it moves. */
    drive(metres: number, facing = Math.sign(metres) || 1) {
      at(state.guide.distance + metres);
      const f = new THREE.Vector3(...state.guide.forward);
      state.velocity.copy(f).multiplyScalar(metres / DT);
      state.speed = Math.abs(metres / DT);
      face(f.multiplyScalar(facing).toArray() as Vec3);
    },
    /** Puts the car at guide distance `d` at rest. */
    teleport(d: number) {
      at(d);
      state.velocity.set(0, 0, 0);
      state.speed = 0;
    },
  };
}

/** Steps `race` until `until` holds (or `max` steps), driving each car by its `speed` (m/step). */
function run(
  race: Race,
  cars: { drive(m: number): void }[],
  speed: number[],
  until: () => boolean,
  max = 60 * 600,
): number {
  let i = 0;
  for (; i < max && !until(); i++) {
    cars.forEach((c, k) => {
      if (race.canDrive(race.racers[k]!.vehicle)) c.drive(speed[k]!);
    });
    race.step(DT);
  }
  return i;
}

describe("the circuit", () => {
  it("puts the line at t = 0.9 of the last piece, with 1/n of the lap per piece", () => {
    expect(startPiece(guide)).toBe(N - 1);
    expect(lapFraction(guide, N - 1, LINE_T)).toBeCloseTo(0, 9);
    const behind = lapFraction(guide, N - 1, 0.85);
    expect(behind).toBeGreaterThan(0.98);
    expect(behind).toBeLessThan(1);
    for (let p = 0; p < N - 1; p++) {
      expect(lapFraction(guide, p, LINE_T) - lapFraction(guide, p, LINE_T - 1 / 2)).toBeCloseTo(
        0.5 / N,
        9,
      );
      expect(lapFraction(guide, p + 1, 0.3) - lapFraction(guide, p, 0.3)).toBeCloseTo(1 / N, 9);
    }
  });

  it("measures the lap distance from the line", () => {
    expect(lapDistance(guide, LINE)).toBeCloseTo(0, 6);
    expect(lapDistance(guide, 0)).toBeCloseTo((1 - LINE_T) * LAST.length, 6);
    expect(lapDistance(guide, 300)).toBeCloseTo(300 + 0.1 * LAST.length, 6);
    expect(lapDistance(guide, LINE - 1)).toBeCloseTo(L - 1, 6);
  });
});

describe("gridSlot", () => {
  it("fills rows of three and two from the back, the first driver last", () => {
    const table = (count: number) =>
      Array.from({ length: count }, (_, i) => gridSlot(guide, i, count)).map(
        (s) => `${s.slot}:${s.row}:${s.lateral}`,
      );
    expect(table(1)).toEqual(["1:0:-6"]);
    expect(table(5)).toEqual(["5:2:0", "4:1:3", "3:1:-3", "2:0:6", "1:0:-6"]);
    expect(table(6)).toEqual(["6:2:-6", "5:2:0", "4:1:3", "3:1:-3", "2:0:6", "1:0:-6"]);
    const twelve = Array.from({ length: 12 }, (_, i) => gridSlot(guide, i, 12));
    expect(twelve.map((s) => s.slot)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(twelve.map((s) => s.row)).toEqual([4, 4, 4, 3, 3, 2, 2, 2, 1, 1, 0, 0]);
    // The player (pool index 0) is in the back row; every row is on the start piece.
    expect(twelve[0]!.row).toBe(Math.max(...twelve.map((s) => s.row)));
    for (const s of twelve) {
      expect(s.piece).toBe(N - 1);
      expect(s.t).toBeCloseTo(0.85 - 0.1 * s.row, 9);
    }
  });

  it("clamps t to the start piece", () => {
    expect(gridSlot(guide, 0, 50).t).toBe(0);
  });
});

describe("LapCounter", () => {
  const input = (share: number, lap = 1, extra = {}) => ({
    share,
    fraction: share,
    onStartPiece: false,
    t: 0,
    lap,
    ...extra,
  });

  it("counts a wrap for a drop of more than 0.8 and takes one back for a jump", () => {
    const c = new LapCounter();
    c.update(input(0.99));
    c.update(input(0.01));
    expect(c.wraps).toBe(1);
    c.update(input(0.5));
    c.update(input(0.99)); // +0.49: driving, not a wrap
    expect(c.wraps).toBe(1);
    c.update(input(0.01));
    expect(c.wraps).toBe(2);
    c.update(input(0.95)); // back over the line
    expect(c.wraps).toBe(1);
    for (const share of [0.5, 0.05, 0.95]) c.update(input(share));
    expect(c.wraps).toBe(0);
    for (const share of [0.5, 0.05, 0.95]) c.update(input(share));
    expect(c.wraps).toBe(0); // never below 0
  });

  it("passes the eighths in order, one per tick, only once the lap number is 1", () => {
    const c = new LapCounter();
    c.update(input(0.3, 0));
    expect(c.sectors).toBe(0);
    c.update(input(0.13)); // eighth 1
    c.update(input(0.3)); // eighth 2
    expect(c.sectors).toBe(2);
    c.update(input(0.6)); // skipping eighths 3 and 4: nothing
    expect(c.sectors).toBe(2);
  });
});

describe("RaceStats", () => {
  it("finishes N laps on crossing N + 1, with the final-lap pulse on crossing N", () => {
    const s = new RaceStats();
    expect(s.completeLap(2, null)).toBe(false); // from the grid
    expect(s.lap).toBe(1);
    s.tick(DT, true, 0);
    expect(s.finalLap).toBe(false);
    s.current = 40;
    expect(s.completeLap(2, null)).toBe(false);
    s.tick(DT, true, 0);
    expect(s.finalLap).toBe(true); // a one-tick pulse
    s.tick(DT, true, 0);
    expect(s.finalLap).toBe(false);
    s.current = 38;
    expect(s.completeLap(2, null)).toBe(true);
    expect(s.best).toBe(38);
    expect(s.bestLap).toBe(2);
  });

  it("never finishes without a lap count", () => {
    const s = new RaceStats();
    for (let i = 0; i < 10; i++) expect(s.completeLap(0, null)).toBe(false);
  });

  it("raises the new-best pulse from the record check, for humans only", () => {
    const s = new RaceStats();
    s.completeLap(3, () => true);
    s.current = 50;
    s.completeLap(3, () => true);
    s.tick(DT, true, 0);
    expect(s.newBest).toBe(true);
    s.current = 55; // slower: no check
    let checked = false;
    s.completeLap(3, () => (checked = true));
    expect(checked).toBe(false);
    const ai = new RaceStats();
    ai.completeLap(3, null);
    ai.current = 50;
    ai.completeLap(3, null);
    ai.tick(DT, true, 0);
    expect(ai.newBest).toBe(false);
    expect(ai.best).toBe(50);
  });

  it("pulses a personal best on the first lap and each faster one", () => {
    const s = new RaceStats();
    s.completeLap(3, null); // from the grid: no lap yet
    s.tick(DT, true, 0);
    expect(s.personalBest).toBe(false);
    const lap = (time: number) => {
      s.current = time;
      s.completeLap(3, null);
      s.tick(DT, true, 0);
      return s.personalBest;
    };
    expect(lap(50)).toBe(true);
    expect(lap(52)).toBe(false);
    expect(lap(49)).toBe(true);
  });

  it("runs the timers only once green is given, the lap time only after the first crossing", () => {
    const s = new RaceStats();
    s.tick(1, false, 0);
    expect(s.total).toBe(0);
    s.tick(1, true, 0);
    expect(s.total).toBe(1);
    expect(s.current).toBe(0);
    s.completeLap(2, null);
    s.tick(1, true, 0);
    expect(s.current).toBe(1);
    expect(s.total).toBe(2);
  });
});

describe("Race", () => {
  /** A car on grid slot `index` of `count`. */
  const onGrid = (index: number, count: number) => {
    const s = gridSlot(guide, index, count);
    const p = guide.pieces[s.piece]!;
    return car(p.start + s.t * p.length);
  };

  it("holds the cars for 0.5 s, then shows red at 1 s, amber at 2 s and green at 3 s", () => {
    const a = onGrid(0, 1);
    const race = new Race(guide, [a.vehicle]);
    expect(race.phase).toBe("ready");
    expect(race.canDrive(a.vehicle)).toBe(false);
    // Held: the clutch is out and the throttle revs the engine for the start boost.
    expect(race.held(a.vehicle)).toBe(true);
    expect(a.vehicle.held).toBe(true);
    const lights: string[] = [];
    let green = -1;
    for (let i = 0; i < 60 * 5; i++) {
      race.step(DT);
      const light = race.light;
      if (lights[lights.length - 1] !== light) lights.push(light);
      if (green < 0 && race.phase === "racing") green = (i + 1) * DT;
    }
    expect(lights).toEqual(["off", "red", "amber", "green"]);
    expect(green).toBeCloseTo(READY_SECONDS + LIGHTS_SECONDS, 1);
    expect(race.canDrive(a.vehicle)).toBe(true);
    expect(race.held(a.vehicle)).toBe(false);
    expect(a.vehicle.held).toBe(false);
    expect(RED_AT).toBe(1);
    expect(AMBER_AT).toBe(2);
  });

  it("counts the first crossing from the grid untimed, then laps through all eighths", () => {
    const a = onGrid(0, 1);
    const race = new Race(guide, [a.vehicle], { laps: 2 });
    const r = race.racers[0]!;
    expect(r.state).toBe("held");
    run(race, [a], [1], () => r.stats.lap === 1);
    expect(r.lapTimes).toEqual([]);
    expect(r.progress).toBeGreaterThanOrEqual(1);
    expect(r.progress).toBeLessThan(1.01);
    // Total time includes the run from the grid to the line.
    expect(r.stats.total).toBeGreaterThan(0);
    run(race, [a], [1], () => r.finished);
    expect(r.lapTimes).toHaveLength(2);
    for (const t of r.lapTimes) expect(t).toBeCloseTo(L / 60, 0);
    expect(r.stats.lap).toBe(2);
    expect(r.state).toBe("finished");
    // The only human finished first: the race is over at once, then the results after 5 s.
    expect(race.phase).toBe("over");
    const steps = run(race, [], [], () => race.phase === "results");
    expect(steps * DT).toBeCloseTo(OVER_SECONDS, 1);
    expect(race.fastestLap()!.racer).toBe(r);
  });

  it("counts nothing for backing over the line or driving to and fro", () => {
    const a = onGrid(0, 1);
    const race = new Race(guide, [a.vehicle], { laps: 3 });
    const r = race.racers[0]!;
    run(race, [a], [1], () => r.stats.lap === 1);
    // Back over the line and forwards again, five times.
    for (let k = 0; k < 5; k++) {
      for (let i = 0; i < 30; i++) {
        a.drive(-1);
        race.step(DT);
      }
      for (let i = 0; i < 30; i++) {
        a.drive(1);
        race.step(DT);
      }
    }
    expect(r.stats.lap).toBe(1);
    expect(r.counter.wraps).toBe(1);
    // A cut across the lap (half a lap ahead and straight back to the line) misses eighths.
    a.teleport(LINE - 2);
    for (let i = 0; i < 10; i++) {
      a.drive(1);
      race.step(DT);
    }
    expect(r.stats.lap).toBe(1);
  });

  it("gives the humans still racing 30 s after the winner, then the race is over", () => {
    const human = onGrid(0, 2);
    const ai = onGrid(1, 2);
    const race = new Race(guide, [human.vehicle, ai.vehicle], { laps: 1 });
    const [h, c] = race.racers as [(typeof race.racers)[0], (typeof race.racers)[0]];
    run(race, [human, ai], [0.5, 1.5], () => c.finished);
    expect(c.place).toBe(1);
    expect(race.phase).toBe("racing");
    expect(race.timeLimit).toBeCloseTo(TIME_LIMIT_SECONDS, 1);
    run(race, [human, ai], [0, 0], () => race.phase !== "racing");
    expect(race.phase).toBe("over");
    // The human hadn't finished: no projection, the AI's total stands and the human is placed
    // behind it.
    expect(h.finished).toBe(true);
    expect(h.stats.project).toBe(false);
    expect(race.standings().map((r) => r.vehicle)).toEqual([ai.vehicle, human.vehicle]);
  });

  it("ends at once when no human is racing, projecting the others' times", () => {
    const human = onGrid(0, 2);
    const ai = onGrid(1, 2);
    const race = new Race(guide, [human.vehicle, ai.vehicle], { laps: 1 });
    const [h, c] = race.racers as [(typeof race.racers)[0], (typeof race.racers)[0]];
    run(race, [human, ai], [1.5, 0.75], () => h.finished);
    expect(race.phase).toBe("over");
    expect(c.finished).toBe(true);
    expect(c.stats.project).toBe(true);
    // The rest of the current lap at its average speed.
    expect(c.stats.total).toBeGreaterThan(h.stats.total);
    expect(c.stats.total).toBeLessThan(PROJECTION_CAP);
    expect(race.standings()[0]).toBe(h);
  });

  it("ranks unfinished drivers by progress", () => {
    const a = onGrid(0, 3);
    const b = onGrid(1, 3);
    const d = onGrid(2, 3);
    const race = new Race(guide, [a.vehicle, b.vehicle, d.vehicle], { laps: 3 });
    run(race, [a, b, d], [1, 1.2, 0.8], () => race.clock > 10);
    expect(race.standings().map((r) => r.vehicle)).toEqual([b.vehicle, a.vehicle, d.vehicle]);
    expect(race.racers.map((r) => r.place)).toEqual([2, 1, 3]);
  });

  it("shows wrong way at once when moving back faster than 5 m/s facing back, only racing", () => {
    const a = onGrid(0, 1);
    const race = new Race(guide, [a.vehicle], { startRacing: true });
    const r = race.racers[0]!;
    a.drive(-6 * DT, 1); // backwards, still facing forwards (reversing)
    race.step(DT);
    expect(r.wrongWay).toBe(false);
    a.drive(-4 * DT, -1); // facing back but slower than 5 m/s
    race.step(DT);
    expect(r.wrongWay).toBe(false);
    a.drive(-6 * DT, -1);
    race.step(DT);
    expect(r.wrongWay).toBe(true);
    const held = new Race(guide, [a.vehicle]);
    held.step(DT);
    expect(held.racers[0]!.wrongWay).toBe(false);
  });

  it("starts racing mid-lap with the counters seeded, the first lap untimed (ours, for debugging)", () => {
    const a = car(300);
    const records: number[] = [];
    const race = new Race(guide, [a.vehicle], {
      laps: 2,
      startRacing: true,
      record: (_r, time) => (records.push(time), true),
    });
    const r = race.racers[0]!;
    expect(race.canDrive(a.vehicle)).toBe(true);
    // The partial lap to the line counts as lap 1 but sets no lap time, best lap or record.
    run(race, [a], [1], () => r.stats.lap === 2);
    expect(r.lapTimes).toEqual([]);
    expect(r.stats.best).toBe(-1);
    expect(records).toEqual([]);
    // The next lap, from the line, is timed.
    run(race, [a], [1], () => r.finished);
    expect(r.lapTimes).toHaveLength(1);
    expect(r.lapTimes[0]).toBeCloseTo(L / 60, 0);
    expect(r.stats.best).toBe(r.lapTimes[0]);
    expect(records).toEqual(r.lapTimes);
  });

  it("records split times for every driver, less the overshoot only when moving forwards", () => {
    const a = car(LINE + 5);
    const race = new Race(guide, [a.vehicle], { startRacing: true });
    const r = race.racers[0]!;
    for (let i = 0; i < 120; i++) race.step(DT); // 2 s at rest before the 30 m mark
    const total = () => r.stats.total;
    // Forwards at 60 m/s, 6 m past the 30 m mark: 0.1 s taken off.
    a.teleport(LINE + 36);
    a.state.speed = 60;
    race.step(DT);
    expect(r.splits[1]).toBeCloseTo(total() - 0.1, 9);
    // Past the 90 m mark while reversing (signed speed < 0): no correction.
    a.teleport(LINE + 95);
    a.state.speed = -60;
    race.step(DT);
    expect(r.splits[3]).toBeCloseTo(total(), 9);
    // A finished driver still records.
    r.finished = true;
    a.teleport(LINE + 126);
    a.state.speed = 60;
    race.step(DT);
    expect(r.splits[4]).toBeCloseTo(total() - 0.1, 9);
  });
});

describe("formatRaceTime", () => {
  it("formats minutes, seconds and hundredths", () => {
    expect(formatRaceTime(0)).toBe("0:00.00");
    expect(formatRaceTime(83.456)).toBe("1:23.46");
  });
});
