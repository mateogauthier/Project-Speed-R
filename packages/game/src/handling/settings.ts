// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type { GameSettings } from "@speed-r/formats";

/** The event's speed class, which selects `max_speed_N`, `engine_max_torque_N` and the boost speeds. */
export type SpeedClass = 1 | 2 | 3 | 4;

/**
 * The values of `vehicle_settings_*.xml` that the original's handling code uses, as its loader
 * stores them (docs/executable/vehicle-handling.md, "Settings in the car object"): lengths,
 * the mass and a few rates are multiplied by the car's `magical_scale` when loaded. Field names
 * follow the game's keys.
 */
export interface HandlingSettings {
  /** `magical_scale`: shrinks the physical car (lengths, mass) relative to the settings. */
  scale: number;
  /** `vehicle_mass` × scale. */
  mass: number;
  /** `max_speed_<class>` × scale (`+0x590`), for the speed's share (the grinding cost). */
  maxSpeed: number;
  /** `physics_shape_box_*` × scale: the box that gives the moments of inertia. */
  box: { width: number; height: number; length: number };
  /** `physics_shape_sphere_radius` and `_y_offset`, × scale: the collision capsules. */
  capsuleRadius: number;
  capsuleY: number;

  /** `wheel_radius` × scale. */
  wheelRadius: number;
  /** `wheel_offset_l`, `_w`, `_h`, × scale: half wheelbase, half track, and height of the wheel. */
  wheelOffsetLength: number;
  wheelOffsetWidth: number;
  wheelOffsetHeight: number;
  /** `suspension_length` and `suspension_offset`, × scale. */
  suspensionLength: number;
  suspensionOffset: number;
  /** `wheel_rays_extra_length`: how far past the suspension the wheel rays reach. */
  wheelRaysExtraLength: number;
  /** `suspension_spring_stiffness` × scale. */
  suspensionStiffness: number;
  suspensionDampingCompression: number;
  suspensionDampingRelaxation: number;

  standardGravity: number;
  fakeGravity: number;
  /** `downforce_rate` × scale. */
  downforceRate: number;
  downforceMax: number;
  downforceWheelOffGround: number;
  downforceGravityMaxSpeed: number;
  downforceGravityMinSpeed: number;
  downforceGravityMaxDistance: number;

  steeringTurningCircle: number;
  steeringSlowdownFactor: number;
  steeringRollAmount: number;
  steeringStrafeAmount: number;
  strafeMaxSpeed: number;
  strafeAcceleration: number;

  /** `friction_side` × scale: the largest sideways force the tyres give. */
  frictionSide: number;
  /** `friction_linear_friction_factor` × scale. */
  frictionLinear: number;
  frictionAngularDampening: number;

  slideSteeringAcceleration: number;
  slidingAlignForce: number;
  slidingSlowdownFactor: number;
  /** `slide_min_speed` × scale. */
  slideMinSpeed: number;
  slideRealignmentAcc: number;
  slideRealignmentDamping: number;

  driftToSlideRate: number;
  driftIntoSlideAngle: number;
  driftIntoSlideTime: number;
  driftMinAngle: number;
  driftAmountAngleLimit: number;
  driftMaxAngle: number;
  driftRollAmount: number;

  trackalignAlignmentForce: number;
  trackalignDampeningFactor: number;
  trackalignSecondsAheadToLook: number;
  /**
   * `trackalign_max_distance`: the look-ahead runs within this distance of the track (the loader,
   * `0x004d4a10`, squares it for the squared distance `0x004dbbf0` compares).
   */
  trackalignMaxDistance: number;
  zoneTrackalignAlignForce: number;
  zoneTrackalignDampingFactor: number;

  /** `grind_u_min`, `grind_u_max`: the strip across the road where a wheel is on the edge. */
  grindUMin: number;
  grindUMax: number;
  /** `grind_min_speed` × scale: an edge lock ends below twice this speed. */
  grindMinSpeed: number;
  /** `grind_edgecatch_wall_strength`, `grind_edgecatch_damping`: the edge catch's sign test. */
  grindEdgecatchWallStrength: number;
  grindEdgecatchDamping: number;
  /** `grindlock_exit_grind_acc`: the push away from the edge after a lock ends. */
  grindlockExitGrindAcc: number;
  /** `edge_impact_min_impact_vel`, `edge_impact_decceleration`: an edge impact's speed change. */
  edgeImpactMinImpactVel: number;
  edgeImpactDecceleration: number;
  /** `boostbar_max_grinding_damage`: boost fill lost per second per wheel in the grind strip. */
  boostbarMaxGrindingDamage: number;
  /** `strength_damage_multiply`: scales every loss of health (the car's toughness). */
  strengthDamageMultiply: number;

  /** `boost_acceleration_force` × scale. */
  boostAccelerationForce: number;
  /** `slowmo_duration` (`+0x724`): seconds of a car-fu hit's slow motion (slowmo.ts). */
  slowmoDuration: number;
  /** `speedup_square_duration` (`+0x6c8`): seconds a speed-up pad's push lasts. */
  speedupSquareDuration: number;
  /** `speedup_square_acceleration` × scale (`+0x6cc`): a speed-up pad's acceleration. */
  speedupSquareAcceleration: number;
  /** `speedup_extra_max_speed` (`+0x6d0`): added to the push's speed limit while a pad acts. */
  speedupExtraMaxSpeed: number;
  /** `boost_duration_1` … `_4`, seconds per boost level. */
  boostDuration: [number, number, number, number];
  /** `boost_max_speed_<class>_1` … `_4`, × 0.75 as the loader does (a constant, not the scale). */
  boostMaxSpeed: [number, number, number, number];
  /** `boostbar_speed_increase_effect`: how fast driving quickly fills the boost bar. */
  boostbarSpeedIncreaseEffect: number;
  /** `boostbar_max_boosts` and `boostbar_starting_num_boosts` (`0x004e5210`). */
  boostbarMaxBoosts: number;
  boostbarStartingBoosts: number;
  /** The bars (`0x004e5210`, bars.ts): `boostbar_start_level`, `_max_level`, `_new_lap_level`. */
  boostbarStartLevel: number;
  boostbarMaxLevel: number;
  boostbarNewLapLevel: number;
  /** `boosts_required_for_hyper_spin`, `boosts_required_for_torpedo`: boosts a move needs in hand. */
  boostsRequiredForHyperSpin: number;
  boostsRequiredForTorpedo: number;
  /** `healthbar_start_level`, `_max_level`, `_new_lap_level`. */
  healthbarStartLevel: number;
  healthbarMaxLevel: number;
  healthbarNewLapLevel: number;
  /** `healthbar_respawn_damage`, `healthbar_max_obstacle_damage`: health lost to a respawn or an obstacle. */
  healthbarRespawnDamage: number;
  healthbarMaxObstacleDamage: number;
  /** `healthbar_boost_to_health`: health one full bar buys with life support. */
  healthbarBoostToHealth: number;

  /** Car-fu (docs/executable/boost-and-car-fu.md): `carfu_strafe_force` × scale, the shunt's push. */
  carfuStrafeForce: number;
  /** `carfu_shunt_duration`: seconds the shunt pushes. */
  carfuShuntDuration: number;
  /** `carfu_jumpjack_acc`: speed a jack jump gives each wheel it kicks. */
  carfuJumpjackAcc: number;
  /** `carfu_jackjump_backslide_roll`: roll acceleration after a jack jump while sliding backwards. */
  carfuJackjumpBackslideRoll: number;
  /** `hyperspin_acceleration`, `_max_speed`, `_slow_down_time`, `_damping`. */
  hyperspinAcceleration: number;
  hyperspinMaxSpeed: number;
  hyperspinSlowDownTime: number;
  hyperspinDamping: number;
  /** `torpedo_spin_acc`, `torpedo_spin_max_speed`: the torpedo's roll. */
  torpedoSpinAcc: number;
  torpedoSpinMaxSpeed: number;
  /** `quickspin_acc`, `_max_speed`, `_damping`: the 180 and 360 spins. */
  quickspinAcc: number;
  quickspinMaxSpeed: number;
  quickspinDamping: number;

  /**
   * `jumps_time_pad` (not scaled, `+0x620`): a guided jump stops correcting the car's height this
   * many seconds before its end.
   */
  jumpsTimePad: number;

  engine: EngineSettings;
}

/** The `engine_*` keys, for the event's speed class. */
export interface EngineSettings {
  /** `max_speed_<class>`, as written in the file (not scaled): the speed at the optimal rpm in a gear of ratio 1. */
  maxSpeed: number;
  /** `engine_max_torque_<class>`. */
  maxTorque: number;
  maxRpm: number;
  minRpm: number;
  optimalRpm: number;
  minRpmTorqueFactor: number;
  maxRpmTorqueFactor: number;
  gearChangeTime: number;
  /** `engine_gear_ratio_N`, `engine_upshift_rpm_N`, `engine_downshift_rpm_N` for the first `engine_num_gears` gears. */
  gearRatios: number[];
  upshiftRpm: number[];
  downshiftRpm: number[];
  /** `engine_engine_friction_rate`. */
  frictionRate: number;
  deadEngineResistance: number;
  revLossPerSec: number;
}

/** The loader multiplies the boost speed limits by this constant (`0x004d4a10`). */
const BOOST_SPEED_FACTOR = 0.75;

/**
 * Reads the handling values from a parsed `vehicle_settings_*.xml`. The fallbacks only cover
 * missing keys (as in tests that set a few values); they're ours, not the game's.
 */
export function handlingSettings(s: GameSettings, speedClass: SpeedClass = 1): HandlingSettings {
  const n = (key: string, fallback: number) => {
    const v = s[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  const scale = n("magical_scale", 1);
  const scaled = (key: string, fallback: number) => n(key, fallback) * scale;
  const maxSpeed = n(`max_speed_${speedClass}`, 80);
  const gears = Math.max(1, Math.min(6, Math.round(n("engine_num_gears", 6))));
  const perGear = (prefix: string, fallback: (gear: number) => number) =>
    Array.from({ length: gears }, (_, i) => n(`${prefix}${i + 1}`, fallback(i)));
  const four = (key: (level: number) => string, fallback: (level: number) => number) =>
    [1, 2, 3, 4].map((level) => n(key(level), fallback(level))) as [number, number, number, number];
  return {
    scale,
    mass: scaled("vehicle_mass", 150),
    maxSpeed: maxSpeed * scale,
    box: {
      width: scaled("physics_shape_box_width", 2),
      height: scaled("physics_shape_box_height", 1.4),
      length: scaled("physics_shape_box_length", 5),
    },
    capsuleRadius: scaled("physics_shape_sphere_radius", 0.7),
    capsuleY: scaled("physics_shape_sphere_y_offset", 0.1),
    wheelRadius: scaled("wheel_radius", 0.6),
    wheelOffsetLength: scaled("wheel_offset_l", 1.6),
    wheelOffsetWidth: scaled("wheel_offset_w", 0.9),
    wheelOffsetHeight: scaled("wheel_offset_h", -0.4),
    suspensionLength: scaled("suspension_length", 1),
    suspensionOffset: scaled("suspension_offset", 0.4),
    wheelRaysExtraLength: n("wheel_rays_extra_length", 20),
    suspensionStiffness: scaled("suspension_spring_stiffness", 120),
    suspensionDampingCompression: n("suspension_damping_compression", 1),
    suspensionDampingRelaxation: n("suspension_damping_relaxation", 1),
    standardGravity: n("standard_gravity", 10),
    fakeGravity: n("fake_gravity", 30),
    downforceRate: scaled("downforce_rate", 0.1),
    downforceMax: n("downforce_max", 4),
    downforceWheelOffGround: n("downforce_wheel_off_ground", 1),
    downforceGravityMaxSpeed: n("downforce_gravity_max_speed", 40),
    downforceGravityMinSpeed: n("downforce_gravity_min_speed", 20),
    downforceGravityMaxDistance: n("downforce_gravity_max_distance", 60),
    steeringTurningCircle: n("steering_turning_circle", 1),
    steeringSlowdownFactor: n("steering_slowdown_factor", 0),
    steeringRollAmount: n("steering_roll_amount", 0),
    steeringStrafeAmount: n("steering_strafe_amount", 0),
    strafeMaxSpeed: n("strafe_max_speed", 10),
    strafeAcceleration: n("strafe_acceleration", 100),
    frictionSide: scaled("friction_side", 6000),
    frictionLinear: scaled("friction_linear_friction_factor", 4),
    frictionAngularDampening: n("friction_angular_dampening", 300),
    slideSteeringAcceleration: n("slide_steering_acceleration", 3),
    slidingAlignForce: n("sliding_align_force", 1e6),
    slidingSlowdownFactor: n("sliding_slowdown_factor", 0),
    slideMinSpeed: scaled("slide_min_speed", 30),
    slideRealignmentAcc: n("slide_realignment_acc", 0),
    slideRealignmentDamping: n("slide_realignment_damping", 0),
    driftToSlideRate: n("drift_to_slide_rate", 2000),
    driftIntoSlideAngle: n("drift_into_slide_angle", 0.7),
    driftIntoSlideTime: n("drift_into_slide_time", 2),
    driftMinAngle: n("drift_min_angle", 0.1),
    driftAmountAngleLimit: n("drift_amount_angle_limit", 2),
    driftMaxAngle: n("drift_max_angle", 0.9),
    driftRollAmount: n("drift_roll_amount", 0),
    trackalignAlignmentForce: n("trackalign_alignment_force", 0),
    trackalignDampeningFactor: n("trackalign_dampening_factor", 0),
    trackalignSecondsAheadToLook: n("trackalign_seconds_ahead_to_look", 0.1),
    trackalignMaxDistance: n("trackalign_max_distance", 100),
    zoneTrackalignAlignForce: n("zone_trackalign_align_force", 0),
    zoneTrackalignDampingFactor: n("zone_trackalign_damping_factor", 0),
    grindUMin: n("grind_u_min", 0.1),
    grindUMax: n("grind_u_max", 0.2),
    grindMinSpeed: scaled("grind_min_speed", 8),
    grindEdgecatchWallStrength: n("grind_edgecatch_wall_strength", 1000),
    grindEdgecatchDamping: n("grind_edgecatch_damping", 1),
    grindlockExitGrindAcc: n("grindlock_exit_grind_acc", 10),
    edgeImpactMinImpactVel: n("edge_impact_min_impact_vel", 8),
    edgeImpactDecceleration: n("edge_impact_decceleration", 0),
    boostbarMaxGrindingDamage: n("boostbar_max_grinding_damage", 0),
    strengthDamageMultiply: n("strength_damage_multiply", 1),
    boostAccelerationForce: scaled("boost_acceleration_force", 20),
    slowmoDuration: n("slowmo_duration", 2.5),
    speedupSquareDuration: n("speedup_square_duration", 3),
    speedupSquareAcceleration: scaled("speedup_square_acceleration", 35),
    speedupExtraMaxSpeed: n("speedup_extra_max_speed", 6),
    boostDuration: four(
      (level) => `boost_duration_${level}`,
      () => 4,
    ),
    boostMaxSpeed: four(
      (level) => `boost_max_speed_${speedClass}_${level}`,
      (level) => maxSpeed * (1.4 + 0.1 * level),
    ).map((v) => v * BOOST_SPEED_FACTOR) as HandlingSettings["boostMaxSpeed"],
    boostbarSpeedIncreaseEffect: n("boostbar_speed_increase_effect", 0.001),
    boostbarMaxBoosts: n("boostbar_max_boosts", 4),
    boostbarStartingBoosts: n("boostbar_starting_num_boosts", 0),
    boostbarStartLevel: n("boostbar_start_level", 0),
    boostbarMaxLevel: n("boostbar_max_level", 1),
    boostbarNewLapLevel: n("boostbar_new_lap_level", 0),
    boostsRequiredForHyperSpin: n("boosts_required_for_hyper_spin", 1),
    boostsRequiredForTorpedo: n("boosts_required_for_torpedo", 1),
    healthbarStartLevel: n("healthbar_start_level", 1),
    healthbarMaxLevel: n("healthbar_max_level", 1),
    healthbarNewLapLevel: n("healthbar_new_lap_level", 0),
    healthbarRespawnDamage: n("healthbar_respawn_damage", 0),
    healthbarMaxObstacleDamage: n("healthbar_max_obstacle_damage", 0),
    healthbarBoostToHealth: n("healthbar_boost_to_health", 0),
    carfuStrafeForce: scaled("carfu_strafe_force", 0),
    carfuShuntDuration: n("carfu_shunt_duration", 0),
    carfuJumpjackAcc: n("carfu_jumpjack_acc", 0),
    carfuJackjumpBackslideRoll: n("carfu_jackjump_backslide_roll", 0),
    hyperspinAcceleration: n("hyperspin_acceleration", 0),
    hyperspinMaxSpeed: n("hyperspin_max_speed", 0),
    hyperspinSlowDownTime: n("hyperspin_slow_down_time", 0),
    hyperspinDamping: n("hyperspin_damping", 0),
    torpedoSpinAcc: n("torpedo_spin_acc", 0),
    torpedoSpinMaxSpeed: n("torpedo_spin_max_speed", 0),
    quickspinAcc: n("quickspin_acc", 0),
    quickspinMaxSpeed: n("quickspin_max_speed", 0),
    quickspinDamping: n("quickspin_damping", 0),
    jumpsTimePad: n("jumps_time_pad", 0),
    engine: {
      maxSpeed,
      maxTorque: n(`engine_max_torque_${speedClass}`, 3000),
      maxRpm: n("engine_max_rpm", 8000),
      minRpm: n("engine_min_rpm", 500),
      optimalRpm: n("engine_optimal_rpm", 6000),
      minRpmTorqueFactor: n("engine_min_rpm_torque_factor", 0.5),
      maxRpmTorqueFactor: n("engine_max_rpm_torque_factor", 0.5),
      gearChangeTime: n("engine_gear_change_time", 0.2),
      gearRatios: perGear("engine_gear_ratio_", (i) => 4 / (i + 1)),
      upshiftRpm: perGear("engine_upshift_rpm_", () => 7000),
      downshiftRpm: perGear("engine_downshift_rpm_", () => 3000),
      frictionRate: n("engine_engine_friction_rate", 0.2),
      deadEngineResistance: n("engine_dead_engine_resistance", 1),
      revLossPerSec: n("engine_rev_loss_per_sec", 3000),
    },
  };
}
