# Vehicle handling

How the original game drives the cars, read from `SLUS_218.12`. Settings: `vehicle_settings_<car>.xml` and `world_settings.xml` (keys in [../formats/settings-xml.md](../formats/settings-xml.md)). The prototype's guesses are in [../gameplay/vehicle-physics.md](../gameplay/vehicle-physics.md).

## Status

Started on 2026-12-06. Only the **map** is done: where each setting is stored in the car object, and which functions use it. The behaviour isn't described yet; the local-model loop is annotating these functions. Nothing is confirmed in PCSX2.

## How the code was found

The settings are read once, by the loader `0x004d4a10`, into fields of the car object. The code that applies them then uses only the fields, never the key strings, so searching by string finds only the loader. The loop's `fieldEntries` option (`tools/re/index.ts`, `fieldReaders`) does this mapping:

1. It pairs each key the loader reads with the field it stores next.
2. It takes as entry points the functions near the loader (within 0x20000) that read two or more of those fields.

The 32 readers it finds all lie between `0x004d3fa0` and `0x004e23f0`, which is presumably the car class.

## Settings in the car object

Read from `0x004d4a10`. "Scaled" values are multiplied, when loaded, by the car's `magical_scale`, which the loader `0x004ba1d0` reads from the same file into `+0x48` of the object at `car+0x750`. The `cheat_tiny_player` cheat overrides it. When a car has no settings file, `vehicle_settings_mach_6` is used.

`fake_gravity` and `standard_gravity` are multiplied by a constant (`0x005ec1fc`) when the `cheat_moon_gravity` cheat is on.

| Offset   | Setting                            | Scaled |
| -------- | ---------------------------------- | ------ |
| `+0x570` | `vehicle_mass`                     | yes    |
| `+0x574` | `wheel_radius`                     | yes    |
| `+0x578` | `wheel_offset_l`                   | yes    |
| `+0x57c` | `wheel_offset_h`                   | yes    |
| `+0x580` | `wheel_offset_w`                   | yes    |
| `+0x584` | `suspension_offset`                | yes    |
| `+0x588` | `suspension_length`                | yes    |
| `+0x58c` | `wheel_rays_extra_length`          |        |
| `+0x594` | `fake_gravity`                     |        |
| `+0x598` | `standard_gravity`                 |        |
| `+0x5a0` | `physics_shape_sphere_radius`      | yes    |
| `+0x5a4` | `physics_shape_box_width`          | yes    |
| `+0x5a8` | `physics_shape_box_length`         | yes    |
| `+0x5ac` | `physics_shape_box_height`         | yes    |
| `+0x5b0` | `physics_shape_sphere_y_offset`    | yes    |
| `+0x5b4` | `downforce_rate`                   | yes    |
| `+0x5b8` | `downforce_max`                    |        |
| `+0x5bc` | `downforce_gravity_max_speed`      |        |
| `+0x5c0` | `downforce_gravity_min_speed`      |        |
| `+0x5c4` | `downforce_gravity_max_distance`   |        |
| `+0x5c8` | `downforce_wheel_off_ground`       |        |
| `+0x5cc` | `cushion_rate`                     |        |
| `+0x5d0` | `cushion_check_length`             |        |
| `+0x5d4` | `steering_rotation_acceleration`   |        |
| `+0x5d8` | `steering_turning_circle`          |        |
| `+0x5dc` | `steering_slowdown_factor`         |        |
| `+0x5e0` | `steering_min_speed`               | yes    |
| `+0x5e4` | `steering_roll_amount`             |        |
| `+0x5e8` | `steering_strafe_amount`           |        |
| `+0x5ec` | `steering_min_tween_down_speed`    |        |
| `+0x5f0` | `steering_max_tween_down_speed`    |        |
| `+0x5f4` | `steering_min_proportion`          |        |
| `+0x5f8` | `steering_rotation_damping`        |        |
| `+0x5fc` | `strafe_max_speed`                 |        |
| `+0x600` | `strafe_acceleration`              |        |
| `+0x604` | `slide_steering_acceleration`      |        |
| `+0x608` | `sliding_align_force`              |        |
| `+0x60c` | `sliding_no_fricton_period`        |        |
| `+0x610` | `sliding_slowdown_factor`          |        |
| `+0x614` | `slide_min_speed`                  | yes    |
| `+0x618` | `slide_realignment_acc`            |        |
| `+0x61c` | `slide_realignment_damping`        |        |
| `+0x620` | `jumps_time_pad`                   |        |
| `+0x624` | `friction_side`                    | yes    |
| `+0x628` | `friction_angular_dampening`       |        |
| `+0x62c` | `friction_lowspeed_resistance`     |        |
| `+0x630` | `friction_linear_friction_factor`  | yes    |
| `+0x634` | `trackalign_alignment_force`       |        |
| `+0x638` | `trackalign_dampening_factor`      |        |
| `+0x63c` | `trackalign_seconds_ahead_to_look` |        |
| `+0x640` | `trackalign_max_distance`          |        |
| `+0x644` | `autodrive_trackalign_force`       |        |
| `+0x648` | `autodrive_trackalign_dampening`   |        |
| `+0x64c` | `fix_my_steering_on_time`          |        |
| `+0x650` | `fix_my_steering_tween_time`       |        |
| `+0x654` | `fix_my_steering_align_force`      |        |
| `+0x658` | `fix_my_steering_dampening`        |        |
| `+0x65c` | `carfu_strafe_force`               | yes    |
| `+0x660` | `carfu_shunt_duration`             |        |
| `+0x664` | `carfu_jumpjack_acc`               |        |
| `+0x668` | `carfu_jackjump_backslide_roll`    |        |
| `+0x66c` | `hyperspin_acceleration`           |        |
| `+0x670` | `hyperspin_max_speed`              |        |
| `+0x674` | `hyperspin_slow_down_time`         |        |
| `+0x678` | `hyperspin_damping`                |        |
| `+0x67c` | `torpedo_spin_acc`                 |        |
| `+0x680` | `torpedo_spin_max_speed`           |        |
| `+0x68c` | `quickspin_damping`                |        |
| `+0x690` | `quickspin_acc`                    |        |
| `+0x694` | `quickspin_max_speed`              |        |
| `+0x698` | `boost_acceleration_force`         | yes    |
| `+0x6bc` | `zone_trackalign_align_force`      |        |
| `+0x6c0` | `zone_trackalign_damping_factor`   |        |
| `+0x6c8` | `speedup_square_duration`          |        |
| `+0x6cc` | `speedup_square_acceleration`      | yes    |
| `+0x6d0` | `speedup_extra_max_speed`          |        |
| `+0x6d8` | `suspension_damping_compression`   |        |
| `+0x6dc` | `suspension_damping_relaxation`    |        |
| `+0x6e0` | `suspension_normal_clip_angle`     |        |
| `+0x6e4` | `grind_u_min`                      |        |
| `+0x6e8` | `grind_u_max`                      |        |
| `+0x6ec` | `grind_powerbar_modifier`          |        |
| `+0x6f0` | `grind_critical_angle`             |        |
| `+0x6f4` | `grinding_rotation_acceleration`   |        |
| `+0x6f8` | `grind_friction_amount`            |        |
| `+0x6fc` | `grind_min_speed`                  | yes    |
| `+0x700` | `grind_slowdown_factor`            |        |
| `+0x704` | `grind_edgecatch_wall_strength`    |        |
| `+0x708` | `grind_edgecatch_damping`          |        |
| `+0x70c` | `grindlock_exit_grind_acc`         |        |
| `+0x710` | `edge_impact_min_impact_vel`       |        |
| `+0x714` | `edge_impact_decceleration`        |        |
| `+0x718` | `airguidance_max_distance`         |        |
| `+0x71c` | `airguidance_softening`            |        |
| `+0x720` | `cushioning_max_dist`              |        |
| `+0x724` | `slowmo_duration`                  |        |
| `+0x728` | `drift_to_slide_rate`              |        |
| `+0x72c` | `drift_into_slide_angle`           |        |
| `+0x730` | `drift_into_slide_time`            |        |
| `+0x734` | `drift_min_angle`                  |        |
| `+0x738` | `drift_amount_angle_limit`         |        |
| `+0x73c` | `drift_max_angle`                  |        |
| `+0x740` | `drift_roll_amount`                |        |
| `+0x744` | `boostbar_speed_increase_effect`   |        |

## Functions that use them

Each of these functions reads two or more of the fields above. The groups suggest the subsystems: suspension and wheel rays, steering and strafe, sliding and drift, downforce and gravity, track alignment, grinding and edge impacts, car-fu (shunt, jump-jack, spins) and boost. Each one gets described in the sections to come.

| Function     | Lines | Settings it reads                                                                                                                                                                                                                                                                                      |
| ------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0x004d3fa0` | 34    | `physics_shape_box_length`, `physics_shape_sphere_radius`, `physics_shape_sphere_y_offset`                                                                                                                                                                                                             |
| `0x004d4280` | 89    | `physics_shape_box_height`, `physics_shape_box_length`, `physics_shape_box_width`, `physics_shape_sphere_radius`, `physics_shape_sphere_y_offset`, `vehicle_mass`                                                                                                                                      |
| `0x004d7eb0` | 21    | `physics_shape_box_length`, `vehicle_mass`                                                                                                                                                                                                                                                             |
| `0x004d85a0` | 57    | `boost_acceleration_force`, `zone_trackalign_align_force`, `zone_trackalign_damping_factor`                                                                                                                                                                                                            |
| `0x004d9ed0` | 94    | `trackalign_alignment_force`, `trackalign_dampening_factor`                                                                                                                                                                                                                                            |
| `0x004db200` | 124   | `grind_u_max`, `grind_u_min`, `physics_shape_box_length`, `physics_shape_sphere_radius`, `physics_shape_sphere_y_offset`                                                                                                                                                                               |
| `0x004db7e0` | 173   | `grind_u_max`, `grind_u_min`, `suspension_length`, `suspension_offset`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`                                                                                                                                                                           |
| `0x004dbbf0` | 129   | `trackalign_max_distance`, `trackalign_seconds_ahead_to_look`                                                                                                                                                                                                                                          |
| `0x004dd830` | 61    | `edge_impact_decceleration`, `edge_impact_min_impact_vel`, `vehicle_mass`                                                                                                                                                                                                                              |
| `0x004ddab0` | 152   | `carfu_shunt_duration`, `carfu_strafe_force`, `vehicle_mass`                                                                                                                                                                                                                                           |
| `0x004de030` | 38    | `friction_linear_friction_factor`, `vehicle_mass`                                                                                                                                                                                                                                                      |
| `0x004de120` | 84    | `friction_side`, `vehicle_mass`                                                                                                                                                                                                                                                                        |
| `0x004de370` | 304   | `carfu_jumpjack_acc`, `vehicle_mass`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`                                                                                                                                                                                                             |
| `0x004debc0` | 99    | `suspension_damping_compression`, `suspension_damping_relaxation`, `suspension_length`, `suspension_normal_clip_angle`, `suspension_offset`, `vehicle_mass`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`                                                                                      |
| `0x004df0b0` | 28    | `grindlock_exit_grind_acc`, `vehicle_mass`                                                                                                                                                                                                                                                             |
| `0x004df140` | 44    | `quickspin_acc`, `quickspin_damping`, `quickspin_max_speed`                                                                                                                                                                                                                                            |
| `0x004df2f0` | 39    | `boost_acceleration_force`, `vehicle_mass`                                                                                                                                                                                                                                                             |
| `0x004df420` | 104   | `grind_edgecatch_damping`, `grind_edgecatch_wall_strength`, `vehicle_mass`                                                                                                                                                                                                                             |
| `0x004df890` | 90    | `downforce_max`, `downforce_rate`, `downforce_wheel_off_ground`, `vehicle_mass`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`                                                                                                                                                                  |
| `0x004dff60` | 98    | `steering_min_speed`, `steering_roll_amount`, `steering_slowdown_factor`, `steering_strafe_amount`, `steering_turning_circle`, `vehicle_mass`                                                                                                                                                          |
| `0x004e0450` | 59    | `friction_linear_friction_factor`, `jumps_time_pad`                                                                                                                                                                                                                                                    |
| `0x004e05b0` | 30    | `sliding_slowdown_factor`, `vehicle_mass`                                                                                                                                                                                                                                                              |
| `0x004e0660` | 60    | `sliding_align_force`, `vehicle_mass`                                                                                                                                                                                                                                                                  |
| `0x004e0860` | 20    | `torpedo_spin_acc`, `torpedo_spin_max_speed`                                                                                                                                                                                                                                                           |
| `0x004e0910` | 50    | `hyperspin_acceleration`, `hyperspin_damping`, `hyperspin_max_speed`, `hyperspin_slow_down_time`                                                                                                                                                                                                       |
| `0x004e0a70` | 82    | `downforce_gravity_max_distance`, `downforce_gravity_max_speed`, `downforce_gravity_min_speed`, `fake_gravity`, `standard_gravity`, `vehicle_mass`                                                                                                                                                     |
| `0x004e0cf0` | 45    | `steering_min_speed`, `steering_slowdown_factor`, `strafe_acceleration`, `strafe_max_speed`, `vehicle_mass`                                                                                                                                                                                            |
| `0x004e0e90` | 61    | `drift_amount_angle_limit`, `drift_into_slide_angle`, `drift_into_slide_time`, `drift_max_angle`, `drift_min_angle`, `drift_roll_amount`, `drift_to_slide_rate`                                                                                                                                        |
| `0x004e1350` | 259   | `suspension_length`, `suspension_offset`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`, `wheel_radius`                                                                                                                                                                                         |
| `0x004e1a70` | 322   | `suspension_length`, `suspension_offset`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`, `wheel_rays_extra_length`                                                                                                                                                                              |
| `0x004e2320` | 38    | `suspension_length`, `suspension_offset`, `wheel_offset_h`, `wheel_offset_l`, `wheel_offset_w`                                                                                                                                                                                                         |
| `0x004e23f0` | 433   | `carfu_jackjump_backslide_roll`, `fix_my_steering_dampening`, `grind_min_speed`, `physics_shape_sphere_radius`, `physics_shape_sphere_y_offset`, `slide_min_speed`, `slide_realignment_acc`, `slide_realignment_damping`, `slide_steering_acceleration`, `speedup_square_acceleration`, `vehicle_mass` |

## Open questions

- Everything about the behaviour: next comes the loop's notes for these functions, then a review against the code, as for the [camera](camera.md).
- The engine and gear keys (`engine_*`) are read by another loader, `0x004c5330`, into a separate object. That one isn't mapped yet.
- The physics world (ODE) settings are read by `0x0043ab00`.
