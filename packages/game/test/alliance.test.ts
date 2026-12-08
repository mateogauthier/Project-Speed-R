// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's alliance behaviour (src/ai/alliance.ts, docs/executable/ai.md#alliance-allies-rivals-car-fu-player-attraction)
 * on fake contexts with invented settings: the player attraction, the gate and the car-fu moves
 * by where the target is, the brake after a 180 spin, the side jack jump that sets up a torpedo,
 * the spin-out wait, the mercy timer, the pacing when car-fu is off, and the championship
 * relations; plus the jump distance of the track sense.
 */

import * as THREE from "three";
import type { Vec3 } from "@speed-r/formats";
import { describe, expect, it } from "vitest";
import {
  Alliance,
  AllianceState,
  AllianceTable,
  ATTRACTION_MIN_SPEED,
  Channel,
  JACK_BACK,
  JACK_FRONT,
  JACK_LEFT,
  JACK_RIGHT,
  jumpDistance,
  parseAiSettings,
  TrackGuide,
  type AiContext,
  type AiRecord,
  type AllianceRacer,
  type AllianceSettings,
  type AiGlobals,
  type Random,
} from "../src/index.ts";

/** Every value invented (round numbers of a plausible size), not taken from the game. */
const INVENTED: Record<string, number> = {
  race_start_control_timer: 4,
  car_fu_effect_range: 10,
  car_fu_jump_disable_range: 40,
  rival_range: 100,
  rival_speedup: 0.25,
  rival_slowdown: 0.25,
  ally_range: 100,
  ally_speedup: 0,
  ally_slowdown: 0,
  jack_jump_corner_distance: 40,
  min_car_fu_speed: 200,
  player_attraction_zone_outer: 400,
  player_attraction_weight_outer_fwd: -0.4,
  player_attraction_weight_outer_beh: 2,
  player_attraction_zone_inner: 40,
  player_attraction_weight_inner_fwd: -0.2,
  player_attraction_weight_inner_beh: 0.5,
  carfu_wait_min_time: 1,
  carfu_wait_length: 2,
  carfu_reset_wait: 1,
  neutral_carfu_probability: 1,
  neutral_wait_time_multiplier: 0.5,
  ai_vs_player_probability: 1,
  ai_vs_ai_probability: 1,
  rival_catch_up_weight: 2,
  end_of_race_disable_catchup_zone: 1000,
  min_throttle_speed: 150,
  carfu_mercy_time: 5,
};

const parsed = () => parseAiSettings(INVENTED).settings;
const settings = (): AllianceSettings => parsed().alliance;
const globals = (): AiGlobals => parsed().globals;

/** `rand()` values in order (integers below 2³¹), then 0s: what the code's tests on them see. */
function scripted(...ints: number[]): Random & { left: () => number } {
  const queue = [...ints];
  return Object.assign(() => (queue.shift() ?? 0) / 2147483648, { left: () => queue.length });
}

/** A racer `ahead` along the track (−Z) and `across` to the left (−X), human by default. */
function racer(ahead: number, across = 0, options: Partial<AllianceRacer> = {}): AllianceRacer {
  return {
    id: options.id ?? "other",
    racing: true,
    human: true,
    position: new THREE.Vector3(-across, 0, -ahead),
    raceAhead: ahead,
    lapAhead: ahead,
    offsetAhead: across,
    targetOffsetAhead: across,
    mercy: false,
    ally: false,
    rival: false,
    ...options,
  };
}

/** A car at the origin facing −Z at speed reading `reading`, with `racers` around it. */
function context(racers: AllianceRacer[], options: { reading?: number; clock?: number } = {}) {
  const { reading = 300, clock = 100 } = options;
  const forward = new THREE.Vector3(0, 0, -1);
  const ctx: AiContext = {
    car: {
      position: new THREE.Vector3(),
      forward,
      left: new THREE.Vector3(-1, 0, 0),
      velocity: forward.clone().multiplyScalar(60),
      speed: 60,
      maxSpeed: 80,
      sliding: false,
      boostLevel: 0,
      boosts: 0,
      inStrip: false,
      spinClass: 0,
    },
    track: {
      onTrack: true,
      direction: forward.clone(),
      side: new THREE.Vector3(-1, 0, 0),
      offset: 0,
      targetOffset: 0,
      width: [10, 10],
      room: [10, 10],
      spin: 0,
      slow: reading,
      place: 1,
      enclosed: false,
      ahead: (d) => ({ position: new THREE.Vector3(0, 0, -d), direction: forward.clone() }),
    },
    race: { racing: true, clock, racers: 2, laps: 1, lapLength: 5000 },
    others: [],
    timers: { slideExit: 0, fishTail: 0 },
    random: () => 0,
    alliance: {
      width: 2,
      length: 5,
      roll: 0,
      airborne: false,
      hyperspin: false,
      spinning: false,
      spinAngle: 0,
      boostsForHyperSpin: 1,
      boostsForTorpedo: 1,
      raceDistance: 1000,
      jumpDistance: Infinity,
      cornerDistance: Infinity,
      racers,
    },
  };
  return ctx;
}

const DT = 1 / 60;
const of = (records: readonly AiRecord[], channel: Channel) =>
  records.filter((r) => r.channel === channel);
const throttleOf = (records: readonly AiRecord[]) =>
  of(records, Channel.Throttle).reduce((a, r) => a + r.weight * r.value, 0);

/** An alliance whose wait has run out, with `rolls` as the next `rand()` values. */
function ready(...rolls: number[]) {
  const random = scripted(0, 0, ...rolls);
  const a = new Alliance(settings(), globals(), random);
  a.wait = 0;
  return { a, random };
}

describe("the alliance behaviour's player attraction (0x003c9d30)", () => {
  it("does nothing before race_start_control_timer or without its view", () => {
    const { a } = ready();
    a.update(DT, context([racer(300)], { clock: 3 }));
    expect(a.list.records).toEqual([]);
    const ctx = context([racer(300)]);
    delete ctx.alliance;
    a.update(DT, ctx);
    expect(a.list.records).toEqual([]);
  });

  it("pushes towards a human ahead, blending from the inner to the outer weight", () => {
    const { a } = ready();
    a.update(DT, context([racer(30)]));
    expect(throttleOf(a.list.records)).toBeCloseTo(0.5);
    a.update(DT, context([racer(220)]));
    // Half way from 40 to 400: 0.5 + 0.5 · (2 − 0.5).
    expect(throttleOf(a.list.records)).toBeCloseTo(1.25);
    a.update(DT, context([racer(4000)]));
    expect(throttleOf(a.list.records)).toBeCloseTo(2);
  });

  it("holds back for a human behind, scaled by the speed reading", () => {
    const { a } = ready();
    a.update(DT, context([racer(-30)], { reading: 300 }));
    expect(throttleOf(a.list.records)).toBeCloseTo(-0.2);
    a.update(DT, context([racer(-30)], { reading: 100 }));
    expect(throttleOf(a.list.records)).toBeCloseTo(-0.1);
    a.update(DT, context([racer(-30)], { reading: ATTRACTION_MIN_SPEED - 1 }));
    expect(throttleOf(a.list.records)).toBeCloseTo(0);
  });

  it("stops in the race's last end_of_race_disable_catchup_zone and ignores computer cars", () => {
    const { a } = ready();
    const ctx = context([racer(300)]);
    ctx.alliance!.raceDistance = 4500;
    a.update(DT, ctx);
    expect(of(a.list.records, Channel.Throttle)).toEqual([]);
    a.update(DT, context([racer(300, 0, { human: false })]));
    expect(of(a.list.records, Channel.Throttle)).toEqual([]);
  });
});

describe("the alliance behaviour's car-fu (0x003c9d30, gate 0x003cb390)", () => {
  it("shunts towards a target beside it, once the wait has run out", () => {
    // Gate: a new wait (0) and the chance (0 ≤ 1); then rand % 3 = 2 with the target beside.
    const { a } = ready(0, 0, 2);
    a.update(DT, context([racer(0, 4)]));
    const shunt = of(a.list.records, Channel.Shunt);
    expect(shunt).toHaveLength(1);
    expect(shunt[0]!.value).toBeCloseTo(1);
    // The wait drawn (1 + 2 · 0) holds the next attack.
    expect(a.wait).toBeCloseTo(1);
    a.update(DT, context([racer(0, 4)]));
    expect(of(a.list.records, Channel.Shunt)).toEqual([]);
  });

  it("jack-jumps a target close ahead from the front, or spins", () => {
    // rand % 3 (any), then rand & 1 = 1: a front jack jump.
    let { a } = ready(0, 0, 0, 1);
    a.update(DT, context([racer(5)]));
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_FRONT);
    // rand & 1 = 0, rand & 3 = 1: a 360 spin, its side from rand & 1 (1: +1).
    ({ a } = ready(0, 0, 0, 0, 1, 1));
    a.update(DT, context([racer(5)]));
    expect(of(a.list.records, Channel.Spin360)[0]?.value).toBe(1);
    expect(a.state).toBe(AllianceState.Normal);
  });

  it("jack-jumps a target farther ahead from the back or the front, and one beside sideways", () => {
    let { a } = ready(0, 0, 1, 0);
    a.update(DT, context([racer(9)]));
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_BACK);
    // Beside on the left: the right-hand jack jump.
    ({ a } = ready(0, 0, 1));
    a.update(DT, context([racer(0, 4)]));
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_RIGHT);
    ({ a } = ready(0, 0, 1));
    a.update(DT, context([racer(0, -4)]));
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_LEFT);
  });

  it("hyperspins with boosts for it, and spins without", () => {
    let { a } = ready(0, 0, 0, 1);
    const ctx = context([racer(0, 4)]);
    ctx.car.boosts = 1;
    a.update(DT, ctx);
    expect(of(a.list.records, Channel.HyperSpin)[0]?.value).toBe(1);
    ({ a } = ready(0, 0, 0, 1, 0));
    a.update(DT, context([racer(0, 4)]));
    expect(of(a.list.records, Channel.Spin360)[0]?.value).toBe(-1);
  });

  it("brakes after a 180 spin until facing the target, then jack-jumps it", () => {
    // Close ahead: rand & 1 = 0, rand & 3 = 0: a 180 spin (side −1), and the brake state.
    const { a, random } = ready(0, 0, 0, 0, 0, 0);
    const target = racer(5);
    a.update(DT, context([target]));
    expect(of(a.list.records, Channel.Spin180)[0]?.value).toBe(-1);
    expect(a.state).toBe(AllianceState.Brake);
    expect(random.left()).toBe(0);
    // Turned round, the target farther behind along the track: brake, locked, for up to a second.
    const turned = context([racer(-20)]);
    turned.car.forward.set(0, 0, 1);
    turned.car.left.set(1, 0, 0);
    a.update(DT, turned);
    const brake = of(a.list.records, Channel.Throttle)[0]!;
    expect(brake).toMatchObject({ value: -1, lock: true });
    expect(of(a.list.records, Channel.Steering)[0]).toMatchObject({ value: 0, lock: true });
    expect(a.state).toBe(AllianceState.Brake);
    // Facing it within 1.4 car lengths: a front jack jump, and back to normal.
    a.update(DT, context([racer(4)]));
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_FRONT);
    expect(a.state).toBe(AllianceState.Normal);
  });

  it("ends the brake once the target is ahead along the track", () => {
    const { a } = ready(0, 0, 0, 0, 0, 0);
    a.update(DT, context([racer(5)]));
    const ctx = context([racer(20)]);
    ctx.car.forward.set(0, 0, 1);
    a.update(DT, ctx);
    expect(a.state).toBe(AllianceState.Spin);
    a.update(DT, context([racer(20)]));
    expect(a.state).toBe(AllianceState.Normal);
  });

  it("side-jack-jumps towards a target a little ahead, then asks for a torpedo when rolling", () => {
    const { a } = ready(0, 0);
    const ctx = context([racer(30, 3)]);
    ctx.car.boosts = 1;
    a.update(DT, ctx);
    expect(of(a.list.records, Channel.JackJump)[0]?.value).toBe(JACK_RIGHT);
    expect(a.state).toBe(AllianceState.Torpedo);
    a.update(DT, ctx);
    expect(of(a.list.records, Channel.Torpedo)).toEqual([]);
    ctx.alliance!.roll = 7;
    a.update(DT, ctx);
    expect(of(a.list.records, Channel.Torpedo)[0]?.value).toBe(1);
    expect(a.state).toBe(AllianceState.Normal);
  });

  it("leaves car-fu off when slow, in the air, before a jump, or with no human near", () => {
    for (const change of [
      (c: AiContext) => (c.track.slow = 150),
      (c: AiContext) => (c.alliance!.airborne = true),
      (c: AiContext) => (c.alliance!.jumpDistance = 20),
      (c: AiContext) => (c.alliance!.racers = [racer(0, 4, { human: false }), racer(80)]),
    ]) {
      const { a } = ready(0, 0, 2);
      const ctx = context([racer(0, 4)]);
      change(ctx);
      a.update(DT, ctx);
      expect(of(a.list.records, Channel.Shunt)).toEqual([]);
    }
  });

  it("paces with rival_speedup or rival_slowdown while car-fu is off", () => {
    const { a } = ready();
    // A slow car with a human beside it: no rival, so the full pacing, by the nearest car's side.
    a.update(DT, context([racer(2, 4)], { reading: 100 }));
    expect(of(a.list.records, Channel.Throttle).map((r) => r.value)).toEqual([0.5, 0.25]);
    a.update(DT, context([racer(-2, 4)], { reading: 100 }));
    expect(of(a.list.records, Channel.Throttle)[1]!.value).toBeCloseTo(-0.25);
  });

  it("paces two computer cars only within car_fu_effect_range of lap distance", () => {
    const thr = (r: AllianceRacer) => {
      const { a } = ready();
      a.update(DT, context([r]));
      return of(a.list.records, Channel.Throttle).map((x) => x.value);
    };
    // No human: no attraction, car-fu off, the other car a neutral target while it is within
    // range by lap distance, whatever the distance between the cars.
    expect(thr(racer(5, 0, { human: false }))).toEqual([0.25]);
    expect(thr(racer(-5, 0, { human: false }))).toEqual([-0.25]);
    expect(thr(racer(50, 0, { human: false, lapAhead: 5 }))).toEqual([0.25]);
    expect(thr(racer(5, 0, { human: false, lapAhead: 15 }))).toEqual([]);
    expect(thr(racer(15, 0, { human: false }))).toEqual([]);
  });

  it("skips a target whose mercy timer runs", () => {
    const { a } = ready(0, 0, 2);
    a.update(DT, context([racer(0, 4, { mercy: true })]));
    expect(of(a.list.records, Channel.Shunt)).toEqual([]);
  });

  it("stays quiet through a spin-out, and waits out a running 180 spin", () => {
    const { a } = ready();
    const ctx = context([racer(300)]);
    ctx.car.sliding = true;
    ctx.car.forward.set(0, 0, 1);
    for (let t = 0; t < 1.1; t += DT) {
      a.update(DT, ctx);
      expect(a.list.records).toEqual([]);
    }
    // With no car-fu spin running, the spin state ends on the tick it starts.
    expect(a.state).toBe(AllianceState.Normal);
    ctx.alliance!.spinning = true;
    ctx.alliance!.spinAngle = Math.PI;
    for (let t = 0; t < 1.1; t += DT) a.update(DT, ctx);
    expect(a.state).toBe(AllianceState.Spin);
    a.update(DT, context([racer(300)]));
    expect(a.list.records).toEqual([]);
    expect(a.state).toBe(AllianceState.Normal);
  });
});

describe("championship relations (SRAllianceState, 0x003cb550)", () => {
  it("makes the rivals of my allies my rivals, but never an ally", () => {
    const t = new AllianceTable<string>();
    t.set("me", "friend", "ally");
    t.set("friend", "foe", "rival");
    expect(t.ally("me", "friend")).toBe(true);
    expect(t.rival("me", "foe")).toBe(true);
    expect(t.rival("foe", "me")).toBe(false);
    t.set("me", "foe", "ally");
    expect(t.rival("me", "foe")).toBe(false);
  });
});

describe("the track sense's jump distance (+0xcc, 0x004e8110)", () => {
  it("is 0 on a jump piece, the gap to a jump piece next, else none", () => {
    const points: { position: Vec3; up: Vec3; piece: number }[] = [];
    for (let i = 0; i < 30; i++) {
      points.push({ position: [0, 0, -10 * i], up: [0, 1, 0], piece: Math.floor(i / 10) });
    }
    const piece = (name: string, jump: boolean) => ({ name, jump, spline: [], forward: true });
    const guide = TrackGuide.fromPoints(points, [
      piece("a", false),
      piece("b", true),
      piece("c", false),
    ]);
    expect(jumpDistance(guide, 30)).toBeCloseTo(70);
    expect(jumpDistance(guide, 150)).toBe(0);
    expect(jumpDistance(guide, 250)).toBe(Infinity);
  });
});
