// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's AI (src/ai/, docs/executable/ai.md) on fake contexts, with invented settings:
 * the arbitrator's sums and locks, the throttle's scale, the follow-spline scan, corner shift,
 * slides and grind strip, the stuck recovery and fish-tail damping, and the avoidance of cars.
 */

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  AiDriver,
  arbitrate,
  Avoidance,
  Channel,
  DriveForwards,
  driverInputs,
  FollowSpline,
  formAfterRace,
  parseAiSettings,
  SCAN_SAMPLES,
  SCAN_START,
  seasonForms,
  seededRandom,
  STUCK_SPEED,
  throttleScale,
  TRACK_LENGTH_MIN,
  TRACK_LENGTH_RANGE,
  type AiContext,
  type AiRecord,
  type AiSettings,
} from "../src/index.ts";

/** Every value invented (round numbers of a plausible size), not taken from the game. */
const INVENTED: Record<string, number> = {
  race_start_control_timer: 4,
  slide_exit_time: 0.4,
  slide_exit_cone: 10,
  out_of_control_spin_speed: 3,
  reverse_angle: -10,
  max_speed_percent: 0.8,
  form_per_race_win: 0.1,
  form_per_race_win_decrement: 0.02,
  form_per_race_lose: 0,
  form_per_race_gain: 0.01,
  speed_scale: 1.1,
  race_distance_speed_scale: 2,
  laps_speed_scale: 0.1,
  spread: 1.2,
  min_throttle_speed: 100,
  min_throttle_percent: 0.5,
  stuck_time: 2,
  stuck_speed: 10,
  stuck_cone: 40,
  boost_when_slow_speed: 50,
  full_throttle_cone: 20,
  half_throttle_cone: 45,
  zero_throttle_cone: 60,
  race_start_boost_by_placing: 0.5,
  fish_tail_dampen: 0.2,
  boost_start_probability: 0.5,
  min_turning_angle: 20,
  max_turning_angle: 60,
  sliding_distance: 50,
  sliding_angle_initiate: 70,
  corner_deviation_dampen: 0.5,
  max_slide_steer: 0.3,
  max_boosts: 2,
  boost_wait_min: 5,
  boost_wait_max: 10,
  boost_probability: 1,
  tunnel_roll_chance: 0,
  exit_slide_steer_exclusive: 0,
  max_seek_distance: 100,
  obstacle_avoid_cone: 40,
  collision_distance: 20,
  min_obstacle_steer: 0.2,
  track_side_avoidance_dampen: 1,
  speedup_attraction: 0,
  post_race_braking: 0.5,
  carfu_mercy_time: 5,
  form_range_low: 0.8,
  form_range_high: 1.2,
};

const settings = (): AiSettings => parseAiSettings(INVENTED).settings;

const record = (channel: Channel, weight: number, value: number, lock = false): AiRecord => ({
  channel,
  weight,
  value,
  lock,
});

/** A car on a straight road along −Z, `offset` to the left of the centre line, facing `yaw` left. */
function straightContext(
  options: { speed?: number; offset?: number; yaw?: number; clock?: number } = {},
): AiContext {
  const { speed = 40, offset = 0, yaw = 0, clock = 100 } = options;
  const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const left = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
  const direction = new THREE.Vector3(0, 0, -1);
  const side = new THREE.Vector3(-1, 0, 0);
  const half = 10;
  return {
    car: {
      position: new THREE.Vector3(-offset, 0, 0),
      forward,
      left,
      velocity: forward.clone().multiplyScalar(speed),
      speed,
      maxSpeed: 60,
      sliding: false,
      boostLevel: 0,
      boosts: 0,
      inStrip: false,
      spinClass: 0,
    },
    track: {
      onTrack: true,
      direction,
      side,
      offset,
      targetOffset: offset,
      width: [half, half],
      room: [half - offset, half + offset],
      spin: 0,
      slow: Infinity,
      place: 1,
      enclosed: false,
      ahead: (d) => ({ position: new THREE.Vector3(0, 0, -d), direction: direction.clone() }),
    },
    race: { racing: true, clock, racers: 2, laps: 1, lapLength: 5000 },
    others: [],
    timers: { slideExit: 0, fishTail: 0 },
    random: seededRandom(7),
  };
}

/**
 * `straightContext`, but the follower's spline turns: sample k of the scan (at `SCAN_START` +
 * k · speed / 4) has the track direction turned by the code's own bend measure `bends[k]`
 * (degrees, + to the left), while its point stays on the straight line ahead (so the aim is
 * within the 6° dead zone and adds nothing).
 */
function curvedContext(
  bends: readonly number[],
  options: { speed?: number; offset?: number; yaw?: number; clock?: number } = {},
): AiContext {
  const ctx = straightContext(options);
  const step = Math.min(Math.max(ctx.car.speed / 4, 1), 30);
  const { direction, side } = ctx.track;
  ctx.track.ahead = (d) => {
    const k = Math.round((d - SCAN_START) / step);
    const a = ((bends[k] ?? 0) * Math.PI) / 180;
    // The bend measure is acos(1 − |side · tangent|), signed by the side.
    const across = Math.sign(a) * (1 - Math.cos(Math.abs(a)));
    const tangent = direction
      .clone()
      .multiplyScalar(Math.sqrt(1 - across * across))
      .addScaledVector(side, across);
    return { position: new THREE.Vector3(0, 0, -d), direction: tangent };
  };
  return ctx;
}

/** The summed steering of a behaviour's records. */
const steeringOf = (records: readonly AiRecord[]) =>
  records.filter((r) => r.channel === Channel.Steering).reduce((a, r) => a + r.weight * r.value, 0);

/**
 * A gentle left curve, then a sharp left one at sample 3 (the corner is sample 2, in the near
 * half), then a long right one: the running average is positive at sample 3 and negative from
 * sample 4 on.
 */
const LEFT_THEN_RIGHT = [2, 2, 2, 60, -60, -60, -60, -60, -60, -60];

describe("the weighted-average arbitrator (0x004f1f20)", () => {
  it("adds weight · value per channel, without dividing by the weights", () => {
    const slots = arbitrate([
      [record(Channel.Throttle, 0.5, 1), record(Channel.Steering, 1, 0.25)],
      [record(Channel.Throttle, 2, 0.5)],
    ]);
    expect(slots[Channel.Throttle]!.result).toBeCloseTo(1.5);
    expect(slots[Channel.Steering]!.result).toBeCloseTo(0.25);
  });

  it("lets a locking record replace the sum and ignores the channel's later records", () => {
    const slots = arbitrate([
      [record(Channel.Steering, 1, 0.5)],
      [record(Channel.Steering, 2, 0.1, true), record(Channel.Steering, 1, 1)],
      [record(Channel.Steering, 1, -1, true)],
    ]);
    expect(slots[Channel.Steering]!.result).toBeCloseTo(0.2);
    expect(slots[Channel.Steering]!.lock).toBe(true);
  });

  it("picks channel 9 by priority, ties to the later record", () => {
    const slots = arbitrate([
      [record(Channel.JackJump, 2, 3), record(Channel.JackJump, 1, 4)],
      [record(Channel.JackJump, 2, 1)],
    ]);
    expect(slots[Channel.JackJump]!.result).toBe(1);
    expect(slots[Channel.JackJump]!.priority).toBe(2);
  });
});

describe("the driver's inputs (0x004f1c10)", () => {
  const s = settings();
  const ctx = { laps: 3, lapLength: 10000, racing: true, clock: 100, form: 1, multiplier: 1 };

  it("scales a positive throttle by laps, track length, form and speed_scale", () => {
    const p = (10000 - TRACK_LENGTH_MIN) / TRACK_LENGTH_RANGE;
    const expected = (1 + 0.1 * 2 + p * (2 - 1)) * 1.1 * 1.2;
    expect(throttleScale(s.arbitrator, s.globals, ctx)).toBeCloseTo(expected);
    // Below form 1 the spread divides it.
    expect(throttleScale(s.arbitrator, s.globals, { ...ctx, form: 0.9 })).toBeCloseTo(
      ((1 + 0.1 * 2 + p) * 1.1 * 0.9) / 1.2,
    );
  });

  it("holds the scale at 1 for the race start, then blends it in over as long again", () => {
    const full = throttleScale(s.arbitrator, s.globals, ctx) / (1.1 * 1.2);
    const at = (clock: number) =>
      throttleScale(s.arbitrator, s.globals, { ...ctx, clock }) / (1.1 * 1.2);
    expect(at(2)).toBeCloseTo(1);
    expect(at(6)).toBeCloseTo(1 + 0.5 * (full - 1));
    expect(at(8)).toBeCloseTo(full);
  });

  it("clamps the throttle below at −1 only, and reads the flags", () => {
    const slots = arbitrate([
      [
        record(Channel.Throttle, 1, -3),
        record(Channel.Steering, 1, 2),
        record(Channel.Boost, 1, 1),
        record(Channel.Slide, 1, 0.4),
        record(Channel.Shunt, 1, -0.3),
      ],
    ]);
    const out = driverInputs(slots, s.arbitrator, s.globals, ctx);
    expect(out.throttle).toBe(-1);
    expect(out.steering).toBe(1);
    expect(out.boost).toBe(true);
    expect(out.slide).toBe(false);
    expect(out.shunt).toBe(-1);
    const up = driverInputs(
      arbitrate([[record(Channel.Throttle, 2, 1)]]),
      s.arbitrator,
      s.globals,
      ctx,
    );
    expect(up.throttle).toBeGreaterThan(2);
  });
});

describe("drive forwards (0x003f80a0)", () => {
  it("gives the 0.75-weighted throttle by the cones", () => {
    const s = settings();
    const df = new DriveForwards(s.driveForwards, s.globals, seededRandom(1));
    df.update(1 / 60, straightContext({ speed: 50 }));
    expect(df.list.records).toEqual([record(Channel.Throttle, 0.75, 1)]);
    df.update(1 / 60, straightContext({ speed: 50, yaw: (30 * Math.PI) / 180 }));
    expect(df.list.records).toEqual([record(Channel.Throttle, 0.75, 0.5)]);
    df.update(1 / 60, straightContext({ speed: 50, yaw: (60 * Math.PI) / 180 }));
    expect(df.list.records).toEqual([]);
  });

  it("starts a recovery after stuck_time below the hard-coded 40, facing away", () => {
    const s = settings();
    const df = new DriveForwards(s.driveForwards, s.globals, seededRandom(1));
    // On the left of the road, nose turned 90° to the left (towards the left side): reverse.
    const ctx = straightContext({ speed: STUCK_SPEED - 1, offset: 5, yaw: Math.PI / 2 });
    const dt = 0.1;
    let t = 0;
    while (t <= s.driveForwards.stuckTime + dt) {
      df.update(dt, ctx);
      t += dt;
    }
    expect(df.recoveryTime).toBeGreaterThan(0);
    df.update(dt, ctx);
    const steering = df.list.records.find((r) => r.channel === Channel.Steering)!;
    const throttle = df.list.records.find((r) => r.channel === Channel.Throttle)!;
    expect(steering).toMatchObject({ value: 1, lock: true });
    expect(throttle).toMatchObject({ value: -1, lock: true });
    // Held for at most stuck_time.
    for (let k = 0; k < 30; k++) df.update(dt, ctx);
    expect(df.recoveryTime).toBe(0);
  });

  it("adds the race-start throttle by place in the first race_start_control_timer seconds", () => {
    const s = settings();
    const df = new DriveForwards(s.driveForwards, s.globals, seededRandom(1));
    const ctx = straightContext({ speed: 50, clock: 1 });
    ctx.track.place = 2;
    df.update(1 / 60, ctx);
    expect(df.list.records[0]).toEqual(record(Channel.Throttle, 1, 0.25));
  });

  it("damps a fish-tail against the spin, weighted by the timer, while it runs", () => {
    const s = settings();
    const df = new DriveForwards(s.driveForwards, s.globals, seededRandom(1));
    const ctx = straightContext({ speed: 50 });
    ctx.track.spin = 2;
    ctx.timers.fishTail = 0.5;
    df.update(0.1, ctx);
    const steer = df.list.records.find((r) => r.channel === Channel.Steering)!;
    expect(steer.weight).toBeCloseTo(0.5);
    expect(steer.value).toBeCloseTo(-2 * s.driveForwards.fishTailDampen);
    expect(ctx.timers.fishTail).toBeCloseTo(0.4);
    for (let k = 0; k < 6; k++) df.update(0.1, ctx);
    expect(ctx.timers.fishTail).toBe(0);
    expect(df.list.records.some((r) => r.channel === Channel.Steering)).toBe(false);
  });
});

describe("follow spline (0x00400720)", () => {
  it("scans 10 samples from 10 ahead, spaced by speed / 4 within 1..30", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    fs.update(1 / 60, straightContext({ speed: 40 }));
    expect(fs.samples.map((x) => x.distance)).toEqual(
      Array.from({ length: SCAN_SAMPLES }, (_, k) => SCAN_START + 10 * k),
    );
    fs.update(1 / 60, straightContext({ speed: 400 }));
    expect(fs.samples[1]!.distance - fs.samples[0]!.distance).toBe(30);
  });

  it("steers towards the line ahead and stays quiet on it", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    const steer = (ctx: AiContext) => {
      fs.update(1 / 60, ctx);
      const r = fs.list.records.find((x) => x.channel === Channel.Steering)!;
      return r.weight * r.value;
    };
    // Right of the line: steer left (positive).
    expect(steer(straightContext({ speed: 20, offset: -4 }))).toBeGreaterThan(0);
    expect(steer(straightContext({ speed: 20, offset: 4 }))).toBeLessThan(0);
    expect(steer(straightContext({ speed: 20 }))).toBe(0);
  });

  it("asks for boosts in a burst of max_boosts consecutive ticks", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(3));
    const ctx = straightContext({ speed: 50 });
    ctx.car.boosts = 5;
    const ticks: number[] = [];
    for (let i = 0; i < 60 * 10; i++) {
      fs.update(1 / 60, ctx);
      if (fs.list.records.some((r) => r.channel === Channel.Boost)) ticks.push(i);
    }
    expect(ticks.length).toBe(s.followSpline.maxBoosts);
    expect(ticks[1]! - ticks[0]!).toBe(1);
    // The wait was between boost_wait_min and boost_wait_max.
    expect(ticks[0]! / 60).toBeGreaterThan(s.followSpline.boostWaitMin);
    expect(ticks[0]! / 60).toBeLessThan(s.followSpline.boostWaitMax + 0.1);
  });

  it("finds the corner at the sample before the bend passes the turning limit", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    fs.update(1 / 60, curvedContext(LEFT_THEN_RIGHT, { speed: 40 }));
    expect(fs.corner).toBe(2);
    expect(fs.samples[3]!.bend).toBeGreaterThan(0);
    expect(fs.samples[8]!.bend).toBeLessThan(0);
  });

  it("shifts across before a corner by the bend after the aim's target, not the corner's", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    // speedFrac = 40 / (0.8 · 60): the target is sample 7, so the sign comes from sample 8
    // (right); a near corner flips it, so the car moves by the right side's room (offset 4 to
    // the left: 14 of 10), weighted by corner / N · corner_deviation_dampen, faded below 150.
    const speed = 40;
    fs.update(1 / 60, curvedContext(LEFT_THEN_RIGHT, { speed, offset: 4 }));
    const shift = (14 / 10) * (2 / SCAN_SAMPLES) * s.followSpline.cornerDeviationDampen;
    expect(steeringOf(fs.list.records)).toBeCloseTo(-shift * (speed / 150));
  });

  it("starts a slide when fast before a sharp near corner", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    const sharp = [2, 2, 2, 90, 90, 90, 90, 90, 90, 90];
    const slide = (ctx: AiContext) => {
      fs.update(1 / 60, ctx);
      return fs.list.records.find((r) => r.channel === Channel.Slide);
    };
    // speedFrac 47 / 48 is past 0.75 + 0.2, and the bend reaches sliding_angle_initiate.
    expect(slide(curvedContext(sharp, { speed: 47 }))).toEqual(record(Channel.Slide, 1, 1));
    // Too slow, or a bend too gentle: no slide.
    expect(slide(curvedContext(sharp, { speed: 40 }))).toBeUndefined();
    expect(slide(curvedContext(LEFT_THEN_RIGHT, { speed: 47 }))).toBeUndefined();
  });

  it("counter-steers a slide by the bend after the corner", () => {
    const s = settings();
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    const ctx = curvedContext(LEFT_THEN_RIGHT, { speed: 47 });
    ctx.car.sliding = true;
    fs.update(1 / 60, ctx);
    // Sample 3 (corner + 1) bends left: + max_slide_steer; no corner shift while sliding.
    expect(steeringOf(fs.list.records)).toBeCloseTo(s.followSpline.maxSlideSteer * (47 / 150));
    expect(ctx.timers.slideExit).toBe(0);
  });

  it("ends a slide once the corner is far, fading the steering with the exit timer", () => {
    const s = settings();
    const exitTime = s.globals.slideExitTime;
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    const ctx = straightContext({ speed: 47 });
    ctx.car.sliding = true;
    fs.update(0.1, ctx);
    expect(ctx.timers.slideExit).toBe(exitTime);
    expect(fs.list.records).toContainEqual(record(Channel.Slide, 1, -1));
    fs.update(0.1, ctx);
    // The exit's locked full throttle (the nose is within slide_exit_cone), and the steering's
    // weight is the timer's share.
    expect(fs.list.records[0]).toEqual(record(Channel.Throttle, 1, 1, true));
    const free = fs.list.records.filter((r) => r.channel === Channel.Steering && !r.lock);
    expect(free.at(-1)!.weight).toBeCloseTo((exitTime - 0.1) / exitTime);
    // The slide has ended (channel 3 asked for it); when the timer runs out the fish-tail
    // timer starts.
    ctx.car.sliding = false;
    for (let k = 0; k < 10 && ctx.timers.slideExit !== 0; k++) fs.update(0.1, ctx);
    expect(ctx.timers.slideExit).toBe(0);
    expect(ctx.timers.fishTail).toBe(1);
  });

  it("pulses the throttle in the grind strip and steers to the track, away from the edge", () => {
    const s = settings();
    const exitTime = s.globals.slideExitTime;
    const fs = new FollowSpline(s.followSpline, s.globals, seededRandom(1));
    // On the left, nose turned right so that the steering (lateral − 0.2) is about 0.
    const ctx = straightContext({ speed: 20, offset: 4, yaw: -Math.asin(0.2) });
    ctx.car.inStrip = true;
    const dt = exitTime / 8;
    const throttles: number[] = [];
    for (let k = 0; k < 16; k++) {
      fs.update(dt, ctx);
      // Only the strip's two locked records: the update stops there.
      expect(fs.list.records.map((r) => [r.channel, r.lock])).toEqual([
        [Channel.Throttle, true],
        [Channel.Steering, true],
      ]);
      expect(fs.list.records[1]!.value).toBeCloseTo(0);
      throttles.push(fs.list.records[0]!.value);
    }
    // Off for the first half of each period, on for the second.
    expect(throttles.slice(0, 3)).toEqual([0, 0, 0]);
    expect(throttles.slice(4, 7)).toEqual([1, 1, 1]);
    expect(throttles.slice(8, 11)).toEqual([0, 0, 0]);
    // Turned away by more than slide_exit_cone: full throttle.
    const away = straightContext({ speed: 20, offset: 4 });
    away.car.inStrip = true;
    fs.update(dt, away);
    expect(fs.list.records[0]!.value).toBe(1);
    expect(fs.list.records[1]!.value).toBeCloseTo(-0.2);
  });
});

describe("avoidance (0x003db890)", () => {
  it("brakes for a slower car close ahead and steers round it", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    const ctx = straightContext({ speed: 40, offset: 1 });
    ctx.others = [{ ahead: 10, offset: 0, speed: 20 }];
    av.update(1 / 60, ctx);
    const brake = av.list.records.find((r) => r.channel === Channel.Throttle)!;
    const steer = av.list.records.find((r) => r.channel === Channel.Steering)!;
    expect(brake.weight * brake.value).toBeLessThan(0);
    // This car is left of the other: steer further left.
    expect(steer.weight * steer.value).toBeGreaterThan(0);
  });

  it("in the cone, brakes without steering for a car not closing, ignores one pulling away", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    const ctx = straightContext({ speed: 40 });
    ctx.others = [{ ahead: 10, offset: 0.5, speed: 40 }];
    av.update(1 / 60, ctx);
    expect(av.list.records.map((r) => r.channel)).toEqual([Channel.Throttle]);
    ctx.others = [{ ahead: 10, offset: 0.5, speed: 50 }];
    av.update(1 / 60, ctx);
    expect(av.list.records).toEqual([]);
  });

  it("in the cone, steers harder the faster it closes, up to 10", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    const steer = (otherSpeed: number) => {
      const ctx = straightContext({ speed: 40, offset: 1 });
      ctx.others = [{ ahead: 10, offset: 0, speed: otherSpeed }];
      av.update(1 / 60, ctx);
      return steeringOf(av.list.records);
    };
    expect(steer(35) / steer(30)).toBeCloseTo(0.5);
    expect(steer(20)).toBeCloseTo(steer(30));
  });

  it("outside the cone, steers round a car beside it even if it is faster", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    const ctx = straightContext({ speed: 40 });
    // 5 ahead and 6 to the right: about 50° off the track direction, outside the 40° cone.
    ctx.others = [{ ahead: 5, offset: -6, speed: 50 }];
    av.update(1 / 60, ctx);
    expect(av.list.records.some((r) => r.channel === Channel.Throttle)).toBe(false);
    // It is on the right: steer left.
    expect(steeringOf(av.list.records)).toBeGreaterThan(0);
  });

  it("ignores cars behind and beyond max_seek_distance", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    const ctx = straightContext({ speed: 40 });
    ctx.others = [
      { ahead: -5, offset: 0, speed: 0 },
      { ahead: 150, offset: 0, speed: 0 },
    ];
    av.update(1 / 60, ctx);
    expect(av.list.records).toEqual([]);
  });

  it("pushes away from a side only while moving towards it", () => {
    const s = settings();
    const av = new Avoidance(s.avoidance, s.globals);
    // Near the left side, drifting left.
    const ctx = straightContext({ speed: 40, offset: 9 });
    ctx.car.velocity.set(-5, 0, -40);
    av.update(1 / 60, ctx);
    const push = av.list.records.find((r) => r.channel === Channel.Steering)!;
    expect(push.value).toBeLessThan(0);
    ctx.car.velocity.set(5, 0, -40);
    av.update(1 / 60, ctx);
    expect(av.list.records).toEqual([]);
  });
});

describe("the AI driver", () => {
  it("steers back to the line and keeps its scaled throttle", () => {
    const driver = new AiDriver(settings(), { seed: 1 });
    const at = (offset: number) => {
      const ctx = straightContext({ speed: 20, offset });
      ctx.timers = driver.timers;
      return driver.update(1 / 60, ctx);
    };
    // 8 right of the line (the target, 25 ahead, is 18° off the nose): the follow spline's aim,
    // faded below 150, through the arbitrator.
    const right = at(-8);
    expect(right.throttle).toBeGreaterThan(0);
    expect(right.steering).toBeGreaterThan(0);
    expect(right.steering).toBeCloseTo(steeringOf(driver.followSpline.list.records));
    expect(at(8).steering).toBeCloseTo(-right.steering);
  });

  it("lifts the throttle for a slower car close ahead", () => {
    const driver = new AiDriver(settings(), { seed: 1 });
    const ctx = straightContext({ speed: 50 });
    ctx.timers = driver.timers;
    const free = driver.update(1 / 60, ctx).throttle;
    ctx.others = [{ ahead: 8, offset: 0.5, speed: 20 }];
    expect(driver.update(1 / 60, ctx).throttle).toBeLessThan(free);
  });
});

describe("the season's form (0x0040acc0, 0x0040ed70)", () => {
  it("spreads the forms evenly in (low, high] and shuffles them", () => {
    const s = settings();
    const forms = seasonForms(4, s, seededRandom(5));
    expect([...forms].sort()).toEqual([0.9, 1, 1.1, 1.2].map((x) => expect.closeTo(x, 9)));
  });

  it("adds the win bonus by place and keeps the form within 0..2", () => {
    const g = settings().globals;
    expect(formAfterRace(1, 1, 6, g)).toBeCloseTo(1 + 0.1 + 0.01);
    expect(formAfterRace(1, 3, 6, g)).toBeCloseTo(1 + 0.1 - 0.04 + 0.01);
    // Fifth of 6 is also second-to-last: the bonus for fifth, less the decrement.
    expect(formAfterRace(1, 5, 6, g)).toBeCloseTo(1 + 0.1 - 0.08 - 0.02 + 0.01);
    expect(formAfterRace(1.99, 1, 6, g)).toBe(2);
  });
});
