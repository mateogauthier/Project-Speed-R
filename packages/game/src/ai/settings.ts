// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The AI's settings (`game/ai_settings_*.xml`), grouped by the object whose loader reads them
 * (docs/executable/ai.md#settings). Field names follow the keys; angles stay in degrees as written,
 * and each behaviour turns them into the cosines or sines its loader stores.
 */

import type { GameSettings } from "@speed-r/formats";

/** Read by `0x0042de00` into globals shared by every AI. */
export interface AiGlobals {
  /** `race_start_control_timer` (s): the race-start window of every behaviour. */
  raceStartControlTimer: number;
  slideExitTime: number;
  /** Degrees (stored as its sine). */
  slideExitCone: number;
  outOfControlSpinSpeed: number;
  /** Degrees (stored as its sine): facing further from the track than this is "backwards". */
  reverseAngle: number;
  /** Share of the car's `max_speed_<class>` that counts as full speed. */
  maxSpeedPercent: number;
  formPerRaceWin: number;
  formPerRaceWinDecrement: number;
  formPerRaceLose: number;
  formPerRaceGain: number;
}

/** Read by the weighted-average arbitrator (`0x004f19d0`). */
export interface ArbitratorSettings {
  speedScale: number;
  raceDistanceSpeedScale: number;
  lapsSpeedScale: number;
  spread: number;
  /** Loaded, not read by the arbitration. */
  minThrottleSpeed: number;
  minThrottlePercent: number;
}

/** Read by the drive-forwards behaviour (`0x003f7c80`). Cones in degrees. */
export interface DriveForwardsSettings {
  stuckTime: number;
  /** Loaded, then overwritten with 40 by the loader: not used. */
  stuckSpeed: number;
  stuckCone: number;
  boostWhenSlowSpeed: number;
  fullThrottleCone: number;
  halfThrottleCone: number;
  /** Loaded, not used by this behaviour. */
  zeroThrottleCone: number;
  raceStartBoostByPlacing: number;
  fishTailDampen: number;
  boostStartProbability: number;
}

/** Read by the follow-spline behaviour (`0x004002d0`). Angles in degrees. */
export interface FollowSplineSettings {
  minTurningAngle: number;
  maxTurningAngle: number;
  /** Loaded, not used by this behaviour. */
  slidingDistance: number;
  slidingAngleInitiate: number;
  cornerDeviationDampen: number;
  maxSlideSteer: number;
  maxBoosts: number;
  boostWaitMin: number;
  boostWaitMax: number;
  boostProbability: number;
  /** Loaded, not used by this behaviour. */
  tunnelRollChance: number;
  exitSlideSteerExclusive: boolean;
}

/** Read by the avoidance behaviour (`0x003db640`). The cone in degrees. */
export interface AvoidanceSettings {
  maxSeekDistance: number;
  obstacleAvoidCone: number;
  collisionDistance: number;
  minObstacleSteer: number;
  trackSideAvoidanceDampen: number;
  speedupAttraction: number;
}

/**
 * Read by the alliance behaviour (`0x003c8c40`): car-fu, rivals and the player attraction.
 * Ranges and speeds as written (the speeds are compared with the speed reading, `+0xd8`). The
 * `ally_*` keys are loaded and never read.
 */
export interface AllianceSettings {
  carFuEffectRange: number;
  carFuJumpDisableRange: number;
  rivalRange: number;
  rivalSpeedup: number;
  rivalSlowdown: number;
  /** Loaded, not read by the update. */
  allyRange: number;
  allySpeedup: number;
  allySlowdown: number;
  jackJumpCornerDistance: number;
  minCarFuSpeed: number;
  playerAttractionZoneOuter: number;
  playerAttractionWeightOuterFwd: number;
  playerAttractionWeightOuterBeh: number;
  playerAttractionZoneInner: number;
  playerAttractionWeightInnerFwd: number;
  playerAttractionWeightInnerBeh: number;
  carfuWaitMinTime: number;
  carfuWaitLength: number;
  carfuResetWait: number;
  neutralCarfuProbability: number;
  neutralWaitTimeMultiplier: number;
  aiVsPlayerProbability: number;
  aiVsAiProbability: number;
  rivalCatchUpWeight: number;
  endOfRaceDisableCatchupZone: number;
  /** The behaviour's own copy (`+0xd8`) of the arbitrator's key. */
  minThrottleSpeed: number;
}

export interface AiSettings {
  globals: AiGlobals;
  arbitrator: ArbitratorSettings;
  driveForwards: DriveForwardsSettings;
  followSpline: FollowSplineSettings;
  avoidance: AvoidanceSettings;
  alliance: AllianceSettings;
  /** Read by the AI object (`0x003c79a0`, `0x0042e4c0`). */
  postRaceBraking: number;
  carfuMercyTime: number;
  /** Read at the season start (`0x0040acc0`). */
  formRangeLow: number;
  formRangeHigh: number;
}

/**
 * The code's own starting values, where it has one (the globals' initialised data and the AI's
 * constructor `0x003c8820`). A key missing from a file leaves the original with whatever the
 * stack held; ours falls back to these, else 0, and reports the key.
 */
export const AI_CODE_DEFAULTS: Readonly<Record<string, number>> = {
  race_start_control_timer: 10, // 0x005ec7a8
  slide_exit_time: 0.5, // 0x005ec7ac
  out_of_control_spin_speed: 5, // 0x005ec7b0
  max_speed_percent: 0.75, // 0x005ec7b4
  post_race_braking: 0.5, // AI +0x50
  // The alliance behaviour's constructor (`0x003cb9f0`); 0.3 and 0.2 are `gp-0x7d4c`, `gp-0x7d14`.
  car_fu_effect_range: 2,
  rival_range: 100,
  rival_speedup: 0.3,
  rival_slowdown: 0.3,
  ally_range: 100,
  ally_speedup: 0.3,
  ally_slowdown: 0.3,
  jack_jump_corner_distance: 50,
  min_car_fu_speed: 250,
  player_attraction_zone_outer: 1000,
  player_attraction_weight_outer_fwd: 1,
  player_attraction_weight_outer_beh: 1,
  player_attraction_zone_inner: 20,
  player_attraction_weight_inner_fwd: 0.2,
  player_attraction_weight_inner_beh: 0.2,
  carfu_wait_min_time: 3,
  carfu_wait_length: 3,
  carfu_reset_wait: 2,
  neutral_carfu_probability: 0.5,
  neutral_wait_time_multiplier: 0.5,
  ai_vs_player_probability: 1,
  ai_vs_ai_probability: 1,
  rival_catch_up_weight: 2,
  end_of_race_disable_catchup_zone: 1000,
};

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** The settings, and the keys that were missing (filled from `AI_CODE_DEFAULTS` or 0). */
export function parseAiSettings(s: GameSettings): { settings: AiSettings; missing: string[] } {
  const missing: string[] = [];
  const n = (key: string): number => {
    const v = s[key];
    if (typeof v === "number") return v;
    missing.push(key);
    return AI_CODE_DEFAULTS[key] ?? 0;
  };
  const settings: AiSettings = {
    globals: {
      raceStartControlTimer: n("race_start_control_timer"),
      slideExitTime: n("slide_exit_time"),
      slideExitCone: n("slide_exit_cone"),
      outOfControlSpinSpeed: n("out_of_control_spin_speed"),
      reverseAngle: n("reverse_angle"),
      maxSpeedPercent: n("max_speed_percent"),
      formPerRaceWin: n("form_per_race_win"),
      formPerRaceWinDecrement: n("form_per_race_win_decrement"),
      formPerRaceLose: n("form_per_race_lose"),
      formPerRaceGain: n("form_per_race_gain"),
    },
    arbitrator: {
      speedScale: n("speed_scale"),
      raceDistanceSpeedScale: n("race_distance_speed_scale"),
      lapsSpeedScale: n("laps_speed_scale"),
      spread: n("spread"),
      minThrottleSpeed: n("min_throttle_speed"),
      minThrottlePercent: n("min_throttle_percent"),
    },
    driveForwards: {
      stuckTime: n("stuck_time"),
      stuckSpeed: n("stuck_speed"),
      stuckCone: n("stuck_cone"),
      boostWhenSlowSpeed: n("boost_when_slow_speed"),
      fullThrottleCone: n("full_throttle_cone"),
      halfThrottleCone: n("half_throttle_cone"),
      zeroThrottleCone: n("zero_throttle_cone"),
      raceStartBoostByPlacing: n("race_start_boost_by_placing"),
      fishTailDampen: n("fish_tail_dampen"),
      boostStartProbability: n("boost_start_probability"),
    },
    followSpline: {
      minTurningAngle: n("min_turning_angle"),
      maxTurningAngle: n("max_turning_angle"),
      slidingDistance: n("sliding_distance"),
      slidingAngleInitiate: n("sliding_angle_initiate"),
      cornerDeviationDampen: n("corner_deviation_dampen"),
      maxSlideSteer: n("max_slide_steer"),
      maxBoosts: n("max_boosts"),
      boostWaitMin: n("boost_wait_min"),
      boostWaitMax: n("boost_wait_max"),
      boostProbability: n("boost_probability"),
      tunnelRollChance: n("tunnel_roll_chance"),
      // Stored as a byte (`+0x84`).
      exitSlideSteerExclusive: n("exit_slide_steer_exclusive") !== 0,
    },
    avoidance: {
      maxSeekDistance: n("max_seek_distance"),
      obstacleAvoidCone: n("obstacle_avoid_cone"),
      collisionDistance: n("collision_distance"),
      minObstacleSteer: n("min_obstacle_steer"),
      trackSideAvoidanceDampen: n("track_side_avoidance_dampen"),
      speedupAttraction: n("speedup_attraction"),
    },
    alliance: {
      carFuEffectRange: n("car_fu_effect_range"),
      carFuJumpDisableRange: n("car_fu_jump_disable_range"),
      rivalRange: n("rival_range"),
      rivalSpeedup: n("rival_speedup"),
      rivalSlowdown: n("rival_slowdown"),
      allyRange: n("ally_range"),
      allySpeedup: n("ally_speedup"),
      allySlowdown: n("ally_slowdown"),
      jackJumpCornerDistance: n("jack_jump_corner_distance"),
      minCarFuSpeed: n("min_car_fu_speed"),
      playerAttractionZoneOuter: n("player_attraction_zone_outer"),
      playerAttractionWeightOuterFwd: n("player_attraction_weight_outer_fwd"),
      playerAttractionWeightOuterBeh: n("player_attraction_weight_outer_beh"),
      playerAttractionZoneInner: n("player_attraction_zone_inner"),
      playerAttractionWeightInnerFwd: n("player_attraction_weight_inner_fwd"),
      playerAttractionWeightInnerBeh: n("player_attraction_weight_inner_beh"),
      carfuWaitMinTime: n("carfu_wait_min_time"),
      carfuWaitLength: n("carfu_wait_length"),
      carfuResetWait: n("carfu_reset_wait"),
      neutralCarfuProbability: n("neutral_carfu_probability"),
      neutralWaitTimeMultiplier: n("neutral_wait_time_multiplier"),
      aiVsPlayerProbability: n("ai_vs_player_probability"),
      aiVsAiProbability: n("ai_vs_ai_probability"),
      rivalCatchUpWeight: n("rival_catch_up_weight"),
      endOfRaceDisableCatchupZone: n("end_of_race_disable_catchup_zone"),
      // Read twice in the original (arbitrator and alliance); reported missing once, above. The
      // alliance's constructor starts it at 200.
      minThrottleSpeed: num(s["min_throttle_speed"]) ?? 200,
    },
    postRaceBraking: n("post_race_braking"),
    carfuMercyTime: n("carfu_mercy_time"),
    formRangeLow: n("form_range_low"),
    formRangeHigh: n("form_range_high"),
  };
  return { settings, missing };
}

/**
 * The settings file for an event (`0x0040bdc0`): `game/ai_settings_class<c>_c<cup>r<race>.xml`
 * when the series has one for this cup and race, else `game/ai_settings_class<c>_class<c>.xml`.
 * `exists` tells whether a path is available.
 */
export function aiSettingsPath(
  speedClass: number,
  exists: (path: string) => boolean,
  event?: { cup: number; race: number },
): string {
  if (event) {
    const path = `game/ai_settings_class${speedClass}_c${event.cup}r${event.race}.xml`;
    if (exists(path)) return path;
  }
  return `game/ai_settings_class${speedClass}_class${speedClass}.xml`;
}
