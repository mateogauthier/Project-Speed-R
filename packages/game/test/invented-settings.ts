// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type { GameSettings } from "@speed-r/formats";

/**
 * Vehicle settings for the tests that don't use game data. Every value is invented (round numbers
 * of a plausible size), not taken from the game.
 */
export const inventedSettings: GameSettings = {
  magical_scale: 1,
  vehicle_mass: 100,
  max_speed_1: 60,
  wheel_radius: 0.5,
  wheel_offset_l: 1.5,
  wheel_offset_w: 0.9,
  wheel_offset_h: -0.3,
  suspension_length: 1,
  suspension_offset: 0.3,
  suspension_spring_stiffness: 100,
  suspension_damping_compression: 3,
  suspension_damping_relaxation: 3,
  standard_gravity: 10,
  fake_gravity: 30,
  physics_shape_box_width: 2,
  physics_shape_box_length: 5,
  physics_shape_box_height: 1.4,
  physics_shape_sphere_radius: 0.6,
  physics_shape_sphere_y_offset: 0.1,
  steering_turning_circle: 1,
  friction_side: 5000,
  friction_linear_friction_factor: 4,
  friction_angular_dampening: 400,
  slide_min_speed: 30,
  engine_num_gears: 3,
  engine_max_torque_1: 1200,
  engine_max_rpm: 8000,
  engine_min_rpm: 1000,
  engine_optimal_rpm: 6000,
  engine_min_rpm_torque_factor: 0.6,
  engine_max_rpm_torque_factor: 0.2,
  engine_gear_change_time: 0.1,
  engine_gear_ratio_1: 6,
  engine_gear_ratio_2: 3.2,
  engine_gear_ratio_3: 2,
  engine_upshift_rpm_1: 7000,
  engine_upshift_rpm_2: 7000,
  engine_upshift_rpm_3: 9000,
  engine_downshift_rpm_1: 0,
  engine_downshift_rpm_2: 3000,
  engine_downshift_rpm_3: 3500,
  engine_engine_friction_rate: 0.01,
};
