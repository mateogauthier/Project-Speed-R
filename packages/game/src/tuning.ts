// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import type { GameSettings } from "@speed-r/formats";

/**
 * The subset of `vehicle_settings_*.xml` the prototype handling model uses. Values come from the
 * operator's extracted data; the defaults only cover missing keys and are not game values.
 */
export interface VehicleTuning {
  mass: number;
  /** Top speed per car class (`max_speed_1`..`_4`), world units (≈ m) per second. */
  maxSpeed: [number, number, number, number];
  /** Top speed while boosting, per class (`boost_max_speed_N_1`). */
  boostMaxSpeed: [number, number, number, number];
  boostAcceleration: number;
  wheelRadius: number;
  /** Half wheelbase (`wheel_offset_l`) and half track (`wheel_offset_w`). */
  wheelOffsetLength: number;
  wheelOffsetWidth: number;
  suspensionLength: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  /** Gravity while airborne (`standard_gravity`) and pulling the car onto the road (`fake_gravity`). */
  standardGravity: number;
  fakeGravity: number;
  /** Distance within which an airborne car is pulled towards the track (`downforce_gravity_max_distance`). */
  gravityTrackDistance: number;
  box: { width: number; length: number; height: number };
  steeringAcceleration: number;
  steeringTurningCircle: number;
  steeringMinProportion: number;
  steeringTweenSpeeds: [number, number];
  lowSpeedResistance: number;
  /** Height above the road within which an airborne car still feels the road's gravity (`cushioning_max_dist`). */
  cushionDistance: number;
  /** Distance from the driving line within which airborne cars are steered back to it (`airguidance_max_distance`). */
  airGuidanceDistance: number;
  /** 0..1, how much the air guidance is softened (`airguidance_softening`). */
  airGuidanceSoftening: number;
  /** Distance from the driving line beyond which the car respawns (`trackpiece_reset_distance`). */
  resetDistance: number;
  /** Road-edge catch and grinding (`grind_*`, `edge_impact_*`); see edge-grind.ts. */
  grind: GrindTuning;
}

/**
 * The `grind_*` and `edge_impact_*` vehicle settings. The names are the game's; how each value
 * is used is our reading of the name (docs/vehicle-physics.md, "Road edges").
 */
export interface GrindTuning {
  /** Below this speed the car is held at the edge but doesn't grind (`grind_min_speed`). */
  minSpeed: number;
  /** Approach angle (rad) above which hitting the edge is an impact, not a grind (`grind_critical_angle`). */
  criticalAngle: number;
  /** Friction coefficient against the edge, at a glancing and at the critical angle (`grind_u_min`, `grind_u_max`). */
  friction: [number, number];
  /** Spring (force per metre) holding the car inside the edge (`grind_edgecatch_wall_strength`). */
  wallStrength: number;
  /** Fraction of the car's outward speed the edge removes each step (`grind_edgecatch_damping`). */
  wallDamping: number;
  /** Largest change of yaw rate (rad/s²) turning the car parallel to the edge while grinding (`grinding_rotation_acceleration`). */
  rotationAcceleration: number;
  /** Rate (1/s) at which the heading closes on the edge's direction while grinding (`grind_friction_amount`). */
  rotationDamping: number;
  /** Fraction of speed lost per second while grinding (`grind_slowdown_factor`). */
  slowdown: number;
  /** Slowest outward speed that counts as an impact (`edge_impact_min_impact_vel`). */
  impactMinSpeed: number;
  /** Speed lost along the edge in an impact (`edge_impact_decceleration`). */
  impactDeceleration: number;
}

/** Picks the handling values out of a parsed `vehicle_settings_*.xml`. */
export function vehicleTuning(s: GameSettings): VehicleTuning {
  const n = (key: string, fallback: number) => {
    const v = s[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  const perClass = (prefix: string, fallback: number) =>
    [1, 2, 3, 4].map((c) => n(`${prefix}${c}`, fallback)) as [number, number, number, number];
  const maxSpeed = perClass("max_speed_", 80);
  return {
    mass: n("vehicle_mass", 100),
    maxSpeed,
    boostMaxSpeed: [1, 2, 3, 4].map((c, i) =>
      n(`boost_max_speed_${c}_1`, maxSpeed[i]! * 1.2),
    ) as VehicleTuning["boostMaxSpeed"],
    boostAcceleration: n("boost_acceleration_force", 30),
    wheelRadius: n("wheel_radius", 0.6),
    wheelOffsetLength: n("wheel_offset_l", 1.8),
    wheelOffsetWidth: n("wheel_offset_w", 1),
    suspensionLength: n("suspension_length", 1),
    suspensionStiffness: n("suspension_spring_stiffness", 100),
    suspensionDamping: n("suspension_damping_compression", 0.5),
    standardGravity: n("standard_gravity", 10),
    fakeGravity: n("fake_gravity", 30),
    gravityTrackDistance: n("downforce_gravity_max_distance", 80),
    box: {
      width: n("physics_shape_box_width", 2.2),
      length: n("physics_shape_box_length", 5.5),
      height: n("physics_shape_box_height", 1.4),
    },
    steeringAcceleration: n("steering_rotation_acceleration", 5),
    steeringTurningCircle: n("steering_turning_circle", 1),
    steeringMinProportion: n("steering_min_proportion", 0.25),
    steeringTweenSpeeds: [
      n("steering_min_tween_down_speed", 50),
      n("steering_max_tween_down_speed", 150),
    ],
    lowSpeedResistance: n("friction_lowspeed_resistance", 1.5),
    cushionDistance: n("cushioning_max_dist", 10),
    airGuidanceDistance: n("airguidance_max_distance", 50),
    airGuidanceSoftening: n("airguidance_softening", 0.5),
    resetDistance: n("trackpiece_reset_distance", 100),
    grind: {
      minSpeed: n("grind_min_speed", 8),
      criticalAngle: n("grind_critical_angle", 1),
      friction: [n("grind_u_min", 0.2), n("grind_u_max", 0.2)],
      wallStrength: n("grind_edgecatch_wall_strength", 8000),
      wallDamping: n("grind_edgecatch_damping", 0.9),
      rotationAcceleration: n("grinding_rotation_acceleration", 400),
      rotationDamping: n("grind_friction_amount", 12),
      slowdown: n("grind_slowdown_factor", 0.04),
      impactMinSpeed: n("edge_impact_min_impact_vel", 8),
      impactDeceleration: n("edge_impact_decceleration", 0),
    },
  };
}
