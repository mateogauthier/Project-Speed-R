# Vehicle handling

How the original game drives the cars, read from `SLUS_218.12`. Settings: `vehicle_settings_<car>.xml` and `world_settings.xml` (keys in [../formats/settings-xml.md](../formats/settings-xml.md)). The prototype's guesses are in [../gameplay/vehicle-physics.md](../gameplay/vehicle-physics.md).

## Status

Read statically on 2026-12-06: the functions listed below were read against the code. The normal driving path is covered: gravity, suspension, downforce, steering, engine, friction, drift and slide, track following and boost. The road edge, the jumps and car-fu have their own pages ([road-edges.md](road-edges.md), [jumps-and-respawn.md](jumps-and-respawn.md), [boost-and-car-fu.md](boost-and-car-fu.md)). The normal driving path is implemented from this page in `packages/game/src/handling/`; writing it meant reading the code again, which corrected five statements ([Corrections](#corrections)). **Nothing here is confirmed in PCSX2 yet.** Statements are marked **read** (seen in the function cited) or **deduced**.

## How the code was found

The settings are read once, by the loader `0x004d4a10`, into fields of the car object. The code that applies them then uses only the fields, never the key strings, so searching by string finds only the loader. So the way in is to map fields back to keys:

1. It pairs each key the loader reads with the field it stores next.
2. It takes as entry points the functions near the loader (within 0x20000) that read two or more of those fields.

The 32 readers it finds all lie between `0x004d3fa0` and `0x004e23f0`, which is presumably the car class.

## Settings in the car object

Read from `0x004d4a10`. "Scaled" values are multiplied, when loaded, by the car's `magical_scale`, which the loader `0x004ba1d0` reads from the same file into `+0x48` of the object at `car+0x750`. The `cheat_tiny_player` cheat overrides it. When a car has no settings file, `vehicle_settings_mach_6` is used.

`fake_gravity` and `standard_gravity` are multiplied by a constant (`0x005ec1fc`) when the `cheat_moon_gravity` cheat is on.

| Offset   | Setting                                      | Scaled |
| -------- | -------------------------------------------- | ------ |
| `+0x570` | `vehicle_mass`                               | yes    |
| `+0x574` | `wheel_radius`                               | yes    |
| `+0x578` | `wheel_offset_l`                             | yes    |
| `+0x57c` | `wheel_offset_h`                             | yes    |
| `+0x580` | `wheel_offset_w`                             | yes    |
| `+0x584` | `suspension_offset`                          | yes    |
| `+0x588` | `suspension_length`                          | yes    |
| `+0x58c` | `wheel_rays_extra_length`                    |        |
| `+0x590` | `max_speed_<class>`                          | yes    |
| `+0x594` | `fake_gravity`                               |        |
| `+0x598` | `standard_gravity`                           |        |
| `+0x5a0` | `physics_shape_sphere_radius`                | yes    |
| `+0x5a4` | `physics_shape_box_width`                    | yes    |
| `+0x5a8` | `physics_shape_box_length`                   | yes    |
| `+0x5ac` | `physics_shape_box_height`                   | yes    |
| `+0x5b0` | `physics_shape_sphere_y_offset`              | yes    |
| `+0x5b4` | `downforce_rate`                             | yes    |
| `+0x5b8` | `downforce_max`                              |        |
| `+0x5bc` | `downforce_gravity_max_speed`                |        |
| `+0x5c0` | `downforce_gravity_min_speed`                |        |
| `+0x5c4` | `downforce_gravity_max_distance`             |        |
| `+0x5c8` | `downforce_wheel_off_ground`                 |        |
| `+0x5cc` | `cushion_rate`                               |        |
| `+0x5d0` | `cushion_check_length`                       |        |
| `+0x5d4` | `steering_rotation_acceleration`             |        |
| `+0x5d8` | `steering_turning_circle`                    |        |
| `+0x5dc` | `steering_slowdown_factor`                   |        |
| `+0x5e0` | `steering_min_speed`                         | yes    |
| `+0x5e4` | `steering_roll_amount`                       |        |
| `+0x5e8` | `steering_strafe_amount`                     |        |
| `+0x5ec` | `steering_min_tween_down_speed`              |        |
| `+0x5f0` | `steering_max_tween_down_speed`              |        |
| `+0x5f4` | `steering_min_proportion`                    |        |
| `+0x5f8` | `steering_rotation_damping`                  |        |
| `+0x5fc` | `strafe_max_speed`                           |        |
| `+0x600` | `strafe_acceleration`                        |        |
| `+0x604` | `slide_steering_acceleration`                |        |
| `+0x608` | `sliding_align_force`                        |        |
| `+0x60c` | `sliding_no_fricton_period`                  |        |
| `+0x610` | `sliding_slowdown_factor`                    |        |
| `+0x614` | `slide_min_speed`                            | yes    |
| `+0x618` | `slide_realignment_acc`                      |        |
| `+0x61c` | `slide_realignment_damping`                  |        |
| `+0x620` | `jumps_time_pad`                             |        |
| `+0x624` | `friction_side`                              | yes    |
| `+0x628` | `friction_angular_dampening`                 |        |
| `+0x62c` | `friction_lowspeed_resistance`               |        |
| `+0x630` | `friction_linear_friction_factor`            | yes    |
| `+0x634` | `trackalign_alignment_force`                 |        |
| `+0x638` | `trackalign_dampening_factor`                |        |
| `+0x63c` | `trackalign_seconds_ahead_to_look`           |        |
| `+0x640` | `trackalign_max_distance` (stored squared)   |        |
| `+0x644` | `autodrive_trackalign_force`                 |        |
| `+0x648` | `autodrive_trackalign_dampening`             |        |
| `+0x64c` | `fix_my_steering_on_time`                    |        |
| `+0x650` | `fix_my_steering_tween_time`                 |        |
| `+0x654` | `fix_my_steering_align_force`                |        |
| `+0x658` | `fix_my_steering_dampening`                  |        |
| `+0x65c` | `carfu_strafe_force`                         | yes    |
| `+0x660` | `carfu_shunt_duration`                       |        |
| `+0x664` | `carfu_jumpjack_acc`                         |        |
| `+0x668` | `carfu_jackjump_backslide_roll`              |        |
| `+0x66c` | `hyperspin_acceleration`                     |        |
| `+0x670` | `hyperspin_max_speed`                        |        |
| `+0x674` | `hyperspin_slow_down_time`                   |        |
| `+0x678` | `hyperspin_damping`                          |        |
| `+0x67c` | `torpedo_spin_acc`                           |        |
| `+0x680` | `torpedo_spin_max_speed`                     |        |
| `+0x68c` | `quickspin_damping`                          |        |
| `+0x690` | `quickspin_acc`                              |        |
| `+0x694` | `quickspin_max_speed`                        |        |
| `+0x698` | `boost_acceleration_force`                   | yes    |
| `+0x69c` | `boost_duration_1` … `_4`                    |        |
| `+0x6ac` | `boost_max_speed_<class>_1` … `_4` (× 0.75)` |        |
| `+0x6bc` | `zone_trackalign_align_force`                |        |
| `+0x6c0` | `zone_trackalign_damping_factor`             |        |
| `+0x6c8` | `speedup_square_duration`                    |        |
| `+0x6cc` | `speedup_square_acceleration`                | yes    |
| `+0x6d0` | `speedup_extra_max_speed`                    |        |
| `+0x6d4` | `suspension_spring_stiffness`                | yes    |
| `+0x6d8` | `suspension_damping_compression`             |        |
| `+0x6dc` | `suspension_damping_relaxation`              |        |
| `+0x6e0` | `suspension_normal_clip_angle`               |        |
| `+0x6e4` | `grind_u_min`                                |        |
| `+0x6e8` | `grind_u_max`                                |        |
| `+0x6ec` | `grind_powerbar_modifier`                    |        |
| `+0x6f0` | `grind_critical_angle`                       |        |
| `+0x6f4` | `grinding_rotation_acceleration`             |        |
| `+0x6f8` | `grind_friction_amount`                      |        |
| `+0x6fc` | `grind_min_speed`                            | yes    |
| `+0x700` | `grind_slowdown_factor`                      |        |
| `+0x704` | `grind_edgecatch_wall_strength`              |        |
| `+0x708` | `grind_edgecatch_damping`                    |        |
| `+0x70c` | `grindlock_exit_grind_acc`                   |        |
| `+0x710` | `edge_impact_min_impact_vel`                 |        |
| `+0x714` | `edge_impact_decceleration`                  |        |
| `+0x718` | `airguidance_max_distance`                   |        |
| `+0x71c` | `airguidance_softening`                      |        |
| `+0x720` | `cushioning_max_dist`                        |        |
| `+0x724` | `slowmo_duration`                            |        |
| `+0x728` | `drift_to_slide_rate`                        |        |
| `+0x72c` | `drift_into_slide_angle`                     |        |
| `+0x730` | `drift_into_slide_time`                      |        |
| `+0x734` | `drift_min_angle`                            |        |
| `+0x738` | `drift_amount_angle_limit`                   |        |
| `+0x73c` | `drift_max_angle`                            |        |
| `+0x740` | `drift_roll_amount`                          |        |
| `+0x744` | `boostbar_speed_increase_effect`             |        |

## Functions that use them

Each of these functions reads two or more of the fields above. The groups suggest the subsystems: suspension and wheel rays, steering and strafe, sliding and drift, downforce and gravity, track alignment, grinding and edge impacts, car-fu (shunt, jump-jack, spins) and boost. The sections after the table describe the ones on the normal driving path.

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

## The car is an ODE body

Read. The functions at `0x0033aaf0`–`0x0033b350` are ODE's rigid-body API, compiled in: the object they work on has ODE's body layout (flags `+0x18`, mass `+0x20`, inertia `+0x34`, position `+0x98`, rotation `+0xa8`, linear and angular velocity `+0xe8` and `+0xf8`, force and torque accumulators `+0x108` and `+0x118`).

| Address                      | ODE call                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `0x0033ab20`, `ab40`, `ab50` | `dBodyIsEnabled`, `dBodyDisable`, `dBodyEnable`                                                   |
| `0x0033aaf0`                 | `dBodySetGravityMode`                                                                             |
| `0x0033ab80`                 | `dBodyVectorToWorld`                                                                              |
| `0x0033abe0`, `ad10`         | `dBodyGetPosRelPoint`, `dBodyGetRelPointPos`                                                      |
| `0x0033ac50`                 | `dBodyGetRelPointVel`                                                                             |
| `0x0033ad80`, `ad90`         | `dBodySetTorque`, `dBodySetForce`                                                                 |
| `0x0033ada0`, `adb0`         | `dBodyGetTorque`, `dBodyGetForce`                                                                 |
| `0x0033adc0`, `ae90`         | `dBodyAddRelForceAtRelPos`, `dBodyAddForceAtRelPos`                                               |
| `0x0033af40`, `afb0`, `afe0` | `dBodyAddRelTorque`, `dBodyAddTorque`, `dBodyAddForce`                                            |
| `0x0033b010`                 | `dBodySetMass`                                                                                    |
| `0x0033b080`, `b090`         | `dBodyGetAngularVel`, `dBodyGetLinearVel`                                                         |
| `0x0033b0a0`, `b0b0`, `b0c0` | `dBodyGetQuaternion`, `dBodyGetRotation`, `dBodyGetPosition`                                      |
| `0x0033b0d0`, `b0e0`         | `dBodySetAngularVel`, `dBodySetLinearVel`                                                         |
| `0x0033b0f0`, `b170`, `b1f0` | `dBodySetQuaternion`, `dBodySetRotation`, `dBodySetPosition` (deduced from the fields they write) |
| `0x0033b350`                 | `dBodyCreate` (deduced)                                                                           |
| `0x00339360`                 | `dMassSetBoxTotal`                                                                                |

So the handling code never moves the car itself. Each tick it adds forces and torques to the body (and, for steering, overwrites part of its angular velocity), and ODE integrates. Forces are written as an acceleration times the mass, and torques as an angular acceleration times the moment of inertia about that axis, so most settings are accelerations and barely depend on the car's mass.

Set-up (`0x004d44e0`, `0x004d4280`, and the end of the loader `0x004d4a10`), read:

- The car has **two bodies**. The main one (`car+0x754`) gets a box inertia from `vehicle_mass` and `physics_shape_box_width`/`height`/`length`. A second one (`car+0x758`) has a fixed mass of 1000 (×1.5 while boosting, ×2 in the zone) and is given the main body's pose and velocities every tick; see [Contacts](#contacts-0x0043ae70) for the one use of it that is read.
- **World gravity is switched off for both bodies** (`dBodySetGravityMode(…, 0)`). The only gravity a car feels is the one the handling code applies ([Gravity](#gravity-0x004e0a70)).
- The handling code keeps its own copy of the principal moments: roll (about the car's Z) `+0x8e8` = m·(width² + height²)/12, yaw (Y) `+0x8ec` = m·(width² + length²)/12, pitch (X) `+0x8f0` = m·(height² + length²)/12.
- Collision shapes: two capsules along the car, of radius `physics_shape_sphere_radius` and length `box_length` − 2·radius, at x = ∓(`box_width`/2 − radius), y = `physics_shape_sphere_y_offset`. The human player's car adds two capsules across (turned a quarter turn, constant `0x005ec054`), at z = ∓(`box_length`/2 − radius) and the same height; their length isn't read. One more shape (index `+0x900`) sits ahead of the nose, at z = −(`box_length`/2 + radius). There are also two sensor spheres, the four wheel rays, and **two scenery spheres** (`car+0x774`, `+0x778`; set up in `0x004d44e0`): radius `physics_shape_sphere_radius`, on the car's centre line at the body's origin height, (`box_length` − `box_width`)/4 ahead of and behind the origin.
- What touches what (`0x004d44e0`, `0x0043a3d0`, read): the capsules (category `0x20`) sit in the car's own space, in the world's car space, and are tested each tick against the road shape of the follower's piece (and the next or previous piece near its ends) and, through the car space, against other cars. The scenery spheres (category 2, collide bits `0xf0000000`) sit in the world's scenery space with the scenery's shapes (collide bits 2). So **a car touches the scenery only with its two scenery spheres**, and the road and other cars only with its capsules. The wheel rays are tested against the road pieces only.

## Contacts (`0x0043ae70`)

Read in part. This is the collision callback: it makes up to 3 contact joints for each pair of shapes that touch. The contact's surface starts all zero, which in ODE means **no friction** and a hard contact, and it is then changed only by the category bits of the shapes:

| Category bit             | Effect on the contact                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x80000000`             | soft contact: CFM 1e-8 (`0x005ebf80`), ERP 0.6 or 0.8 depending on which shape of the pair carries the bit (`0x005ebe04`, `0x005ebf60`); no friction |
| `0x40000000`             | bounce 0.5, no friction, ODE's friction-approximation flag; the car's driver goes to state 0 unless it is in state 10 or 11                          |
| `0x20000000`             | the same surface; `0x00439c10` is called (not read)                                                                                                  |
| `0x10000` (either shape) | friction coefficient 1.0 and bounce 0.5                                                                                                              |
| `0x10000000`             | sets the car's flags `+0x7ac`…`+0x7af` (deduced: splashes), and the contact is attached to no body: it has no effect                                 |
| `0x20000`                | the owner's virtual method `+0x28` decides: no contact, or a contact against the static world                                                        |

- Each piece's shape is created with category `0x20000` (`0x0045cc10`), and its callback (`0x0045cc00`) sets the car's body-contact flag `+0x4aa`. The road itself is touched through the car's spline geom, whose contacts are soft and have no friction ([road-contact.md](road-contact.md)): **a car's shapes slide on the road without friction**, and everything that grips or slows the car is a force from the handling code.
- The scenery's shapes get their category from their resource name in the track's `physics_resources.xml` (`0x003fb6c0`, which loads every shape of an environment physics file, heightfields included): a name that starts with `WATER` → `0x10000000`, else with `CONCRETE` → `0x20000000`, else with `NOHURT` → `0x80000000`, any other → `0x40000000` (the test is a case-sensitive substring search, `0x003baab0`, that must find the word at the name's start). Their collide bits are 2: the cars' scenery spheres. So the water of Fuji (`t03_phx_splash.xds`) isn't solid, `props_nokill` (`CONCRETE`) and `props_nodmg` (`NOHURT`) are solid without wrecking the car, and **a scenery sphere touching any other scenery, plain props or the terrain heightfields, wrecks the car** (see [docs/formats/physics.md](../formats/physics.md#how-the-original-uses-them)).
- Car against car: the two contact normals are averaged and `0x00439d80` is called: the car-fu hits and knocks ([boost-and-car-fu.md](boost-and-car-fu.md#hits)). In the zone (boost level 4), or with `cheat_granite_car`, the contact uses the car's second body (`car+0x758`) with a soft ERP of 1.0. Deduced: this is what the heavy second body is for, a car in the zone pushes the others aside.
- The two sensor spheres have the categories `0x40` (it stores a nearby car in `+0x908`) and `0x80` (the slipstream, `0x004d7cd0`).

## The physics tick

Read (`0x004fe6d0`, a method of the world object, vtable `0x005ea650`). For a tick of length `dt`:

1. For every car, `0x004bda60` → `0x004e1a70`: place the four wheel rays and clear the per-tick flags.
2. `0x0043a3d0`: collision. The capsules and the rays are tested against the road, which is a custom geom (`SRTrackSplineGeom`: the road's cross-section at the car, swept along the track; [road-contact.md](road-contact.md)), and the rays fill each wheel's hit distance, ground normal and position across the road.
3. For every car, `0x004bd190` → `0x004e23f0`: the handling update described below. It also receives a tick counter.
4. `0x0043a390` → `0x0033a510`: the ODE world step. Deduced to be QuickStep, from its shape and from the QuickStep parameters set at start-up.
5. For every car, `0x004bac80` and `0x004bce70` → `0x004e1350`: after the step ([After the step](#after-the-step-0x004e1350)).

### The tick length

Read, except the link marked deduced. **There is no fixed physics step: the tick is the frame.**

- The frame function `0x003d30a0` updates the global clock (`0x00142aa0`). `dt` is the real time since the last frame, times the time scale, limited to 0.05 s. The limit is set once at start-up (`0x003d81d0`, constant `0x005ec240`).
- The time scale is normally 1 and moves towards a target. The handling code changes the target for slow motion (`0x004d89c0`).
- The game's state machine (`0x003be6e0`) gives `dt` to the current state. `0x003e4fd0` receives it and passes it, unchanged, to the camera updaters and to the world's tick, which gives it to every car and to the ODE step (the decompiler drops the step's argument, so that last part is deduced). Also deduced: the calls between the state and `0x003e4fd0` weren't all followed, but the ones read pass `dt` through, and none accumulates time or sub-steps.

So the physics runs once per frame: `dt` is 1/60 s at 60 frames per second, and never more than 0.05 s. Two rules below are written per tick, not per second (the [drift](#drift-0x004e0e90) amount and the [slide drag](#slide-drag-0x004e05b0)), so they depend on the original's frame rate. That has to be measured in PCSX2.

### World set-up (`0x0043ab00`)

Read. `gravity`, `global_cfm` and `global_erp` come from `game/world_settings`. Three more values are constants in the code: 10 QuickStep iterations, an over-relaxation of 1.3 (`0x005ebec0`) and a contact surface layer of 0.0001 (`0x005ebf64`); deduced from the offsets they are stored at in ODE's world object. The executable has no `quickstep_*` string, so the file's `quickstep_iterations` and `quickstep_over_relaxation` aren't read.

## Conventions

Read from `0x004dc500`, which refreshes these from the body at the start of each tick.

- Car axes in the world: **up** `+0x170` (local +Y), **left** `+0x180` (local −X), **forward** `+0x190` (local −Z).
- Linear velocity `+0x1a0`, its direction `+0x1c0`, speed `+0x15c`; angular velocity `+0x1b0`; position `+0x164`.
- Wheels are numbered 0 front-left, 1 front-right, 2 rear-left, 3 rear-right. Wheel `i` sits at local (±w, −`wheel_offset_h`, ±l), with w = `wheel_offset_w` and l = `wheel_offset_l`.
- Per wheel: hit distance `+0x4 + 4i`, position across the road `+0x14 + 4i`, ground normal `+0x34 + 16i`, on-the-ground flag `+0x7a4 + i` (previous tick: `+0x7a8 + i`), in-the-grind-strip flag `+0x7a0 + i`.
- **Grounded**, tested by almost every function: the body touches the road (`+0x4aa`, set in the collision callback `0x0045cc00`), or the car is locked to an edge (`+0x48b`), or any wheel is on the ground.
- The driver object is at `car+0x750`. It holds the inputs: throttle `+0x440` (−1 to 1), steering `+0x444` (−1 to 1, positive turns left), strafe `+0x448`, a car-fu jack-jump command `+0x450`, button flags in `+0x4b1` (bit `0x08` asks for boost, bit `0x80` forces a slide) and a state `+0x1a8`. The human player's inputs are written by `0x0042cf40` ([player-input.md](player-input.md) lists every field it writes).
- Other state flags: sliding `+0x48e`, drifting `+0x48f`, reversing `+0x493`, guided jump `+0x494`, hyperspin `+0x4a1`, torpedo `+0x4a3`.

### The player's inputs (`0x0042cf40`)

Read; the whole mapping, the pad layer and the action map are in [player-input.md](player-input.md). The steering is the left stick's value (actions `SR_STEER_ANALOG`/`_ALT`, scaled to −1…1 by `0x00430690`), negated and clamped. **Nothing filters or ramps it**, and the pad layer's dead zone (a quarter of the travel) isn't rescaled. The throttle is all or nothing: +1 while accelerate is held, otherwise −1 while brake is. The strafe comes from the d-pad (the actions named digital steering). While the right stick selects a car-fu jack jump, the throttle, steering and strafe are 0. The mirror flag negates the steering and the strafe.

## Wheel rays (`0x004e1a70`, `0x004db7e0`)

Read.

- Each ray starts at the wheel's anchor, local (±w, −`wheel_offset_h` − `suspension_offset`, ±l), points along the car's down axis and is `suspension_length` + `wheel_rays_extra_length` long. Without a hit the distance stays at the ray's default, 1,000,000, and the normal at (0, 1, 0).
- A wheel is **on the ground** when 0 < distance < `suspension_length`.
- The position across the road, `u`, runs from 0 at one edge to 2 at the other; the code folds it to the distance from the nearer edge (`u` > 1 becomes 2 − `u`). A wheel with `grind_u_min` < `u` < `grind_u_max` is in the grind strip. A wheel with `u` < `grind_u_min` doesn't count as on the ground. `u` < 0.15 raises an off-road flag (`+0x4ab`); 0.4 s of it changes the driver's state.
- The **ground normal** `+0x280` is never reset: each tick the normals of the wheels on the ground are added to the previous value and the sum is normalised. So it is a smoothed average, and in the air it keeps its last value.
- From the wheels on the ground the function also keeps the average contact point (`+0x28c`) and the average unfolded `u` (`+0x2bc`; above 1 means the far half of the road).
- "Grounded on the previous tick", used by the side friction and the slide state, is the grounded test with the wheels' flags of the tick before.
- `0x004e1a70` starts by clearing the tick's flags: the body contact `+0x4aa`, the off-road flag `+0x4ab`, `+0x4ac`, the boost-started flag `+0x4a5` and the slipstream factor `+0x42c`.

## Track frame (`0x004dc220`, `0x004dac50`, `0x004dbbf0`)

Read in outline. The driver has a track follower (`driver+0x19c`) that knows the piece of track the car is on, the position along it and the car's distance from the track. From it the car samples, every tick:

- the **track point** under the car `+0x1e8`, the **track direction** `+0x1dc` and the **track up** `+0x1f4` (row 1 of the track frame `+0x200`: the spline's up turned by the profile keys' roll, [track-frame.md](track-frame.md));
- the **track side** `+0x2a4` = up × direction (it points left);
- the track direction **at the car's position across the road** `+0x2b0`, which follows the road's cross-section between two key frames, and from it the side vector used by the slide forces, `+0x298` = normalise(`+0x2b0` × average ground normal). Deduced from the order of the products: `+0x2a4` points left and `+0x298` points right;
- a **target** further along the track, by the distance covered in `trackalign_seconds_ahead_to_look` at the current speed along the track: point `+0x3dc`, direction `+0x3d0`. It is refreshed only while the car moves forward along the track;
- the track frame **one tick ahead**: its up `+0x3f8` and its forward `+0x3ec`. From them, the track's pitch over one tick, `+0x2dc` = asin(track up now · track forward next).

The target and the frame one tick ahead come from `0x004dbbf0`, which does nothing while the car is further from the track point than `trackalign_max_distance` (the loader `0x004d4a10` squares the setting, and `0x004dbbf0` compares it with the squared distance): the values then stay as they were.

The road surface itself is a set of cross-section profiles swept along the spline; see [../formats/track-profiles.md](../formats/track-profiles.md) and [track-frame.md](track-frame.md).

## The handling update (`0x004e23f0`)

Read. In order:

1. Refresh the axes and the track frame, process the wheel rays, update the grind contact (`0x004dc7d0`).
2. Update the state machine: timers, slide state, engine and gears, boost (`0x004da120`).
3. A car above 5000 or below −500 in height has its body disabled; a disabled body gets its force and torque cleared, and the update ends.
4. With the flag `+0x498` (set when the car is wrecked, [jumps-and-respawn.md](jumps-and-respawn.md#wrecks)) and the car grounded: a force of −m · velocity.
5. In a guided jump (`+0x494`): `0x004e0450`, `0x004e0230` and `0x004dfa80` drive the car along the jump's path and nothing below runs; see [jumps-and-respawn.md](jumps-and-respawn.md#guided-jumps). While a jump is refused or aborted (`+0x49d`), curvature following (step 6) is skipped.
6. `0x004e1270` (not read: it adds a force when the car moves at more than 30 towards a stored point), then [curvature following](#curvature-following-0x004e0ff0).
7. In a torpedo (`+0x4a3`): `0x004dcd20` and `0x004e0860`, and nothing below ([boost-and-car-fu.md](boost-and-car-fu.md#torpedo-0x004d8000-0x004dcd20-0x004e0860)).
8. The spin's turn (`0x004df140`), [gravity](#gravity-0x004e0a70), the jack jump (`0x004de370`) and its backslide roll ([boost-and-car-fu.md](boost-and-car-fu.md#jack-jump-0x004de370)).
9. Unless the car-fu state (`+0x490`, the 0.1 s after a jack jump) is on:
   1. the boost's opening kick, the [suspension](#suspension-0x004debc0), the [downforce](#downforce-0x004df890), the [boost and speed-up thrust](#boost);
   2. in the hit state `+0x486` (a car-fu victim's stun, [boost-and-car-fu.md](boost-and-car-fu.md#the-hit-0x003e6e70-and-the-moves-method)): a force of −m·min(speed, 20) against the motion, and nothing else of this step;
   3. otherwise the [brake](#brake-0x004def70), the grind-lock exit (`0x004df0b0`), then either the **grip branch** or the **slide branch**, then the [strafe](#strafe-0x004e0cf0) and the shunt (`0x004ddab0`, whose tail is the road edge's [side kick](road-edges.md#side-kick-0x004ddab0));
   4. the road edge: catching (`0x004df420`), impact (`0x004dd830`) and the grind-lock spring; see [road-edges.md](road-edges.md).
10. If the accumulated force or torque isn't a finite number, both are cleared.

**Grip branch** (not sliding): [linear friction](#linear-friction-0x004de030), [steering](#steering-0x004dff60), [traction](#traction-0x004dee40), [nose alignment](#nose-alignment), [angular damping](#angular-damping-0x004ddee0), [side friction](#side-friction-0x004de120). If the side friction saturated, the car becomes a drifting car when it was grounded on the previous tick (and `0x004e0e90` runs), or a sliding car otherwise.

**Slide branch**: the [align force](#align-force-0x004e0660) at full weight, the [slide drag](#slide-drag-0x004e05b0) and, in a hyperspin, its own yaw torque; otherwise, unless a spin is running, three yaw torques (each times the yaw inertia):

- `slide_steering_acceleration` · steering, doubled while a wheel is in the grind strip;
- `slide_realignment_damping` · (angular velocity · up);
- when the car isn't lined up with the track (`+0x544` is 0): `slide_realignment_acc` · sign(left · track direction at the car).

### Gravity (`0x004e0a70`)

Read. Gravity points along a blend of the world's down and the track's down, by a factor `a` (`+0x478`) from 0 to 1:

- `a` is first set to 0 when the car is further from the track than `downforce_gravity_max_distance`, or in the air after a jump. The grounded rule below still runs after it.
- Grounded: `a` = 1 in driver state 6; `a` = 0 when the car is more than 2 below the track surface; otherwise `a` = clamp((speed − max) / (max − min), 0, 1), with `downforce_gravity_max_speed` and `_min_speed`. Note the form: it is 0 up to `max` and reaches 1 at 2·`max` − `min`.
- In the air `a` keeps its last value.

The gravity "up" is (0, 1, 0) + `a`·(track up − (0, 1, 0)), not normalised. Except in a torpedo, the force is −`standard_gravity`·m along it. With fewer than two wheels on the ground, no body contact and no edge lock, a second force of −`fake_gravity`·m is added: a car in the air falls much faster than one on the road is pressed down.

### Suspension (`0x004debc0`)

Read. Skipped in the state `+0x4a6`. For each wheel whose hit distance `d` is below L = `suspension_length`:

- compression c = (L − d) / L;
- n = the wheel's ground normal; cosn = n · (car down). No force unless cosn ≤ −0.5; inv = −1 / cosn;
- vn = (n · velocity of the wheel point) · inv. The wheel point is the anchor moved down by c. (The code adds the world-space down vector to the local anchor, which is exact only for an upright car.)
- damping = `suspension_damping_compression` when vn < 0, else `suspension_damping_relaxation`;
- force = (inv · `suspension_spring_stiffness` · c² − damping · vn) · m, along the car's up, applied at the anchor.

The spring is quadratic in the compression. A second way of computing `inv`, from `suspension_normal_clip_angle`, can't be reached with the shipped value (it needs the setting to be ≤ −0.5). `suspension_spring_stiffness` is written in the files with a space inside the tag name.

### Downforce (`0x004df890`)

Read. Applied when grounded (or in the state `+0x48d` without `+0x4a7`), not locked to an edge, and faster than 0.1. F = min(`downforce_rate` · speed, `downforce_max`) · m. Going through the wheels 0 to 3: if the wheel is off the ground, F is multiplied by `downforce_wheel_off_ground`, and stays multiplied for the wheels after it; then −F along the car's up is applied at the wheel's position. So four grounded wheels give four times F.

### Brake (`0x004def70`)

Read. Grounded, and the throttle opposes the motion: below −0.5 going forward, or above 0.5 while reversing. The force is −20 · m · min(0.05 · speed, 1) along the motion. Braking above a speed of 150 starts a slide.

### Linear friction (`0x004de030`)

Read. Below a speed of 0.2 with the throttle at 0 or below, the linear velocity is set to zero. (So a standing car only starts to reverse when one tick of the engine's push takes it past 0.2.) Otherwise the force is −a · (1 − 2·s) · m along the motion, with a = min(m · speed / dt, max(`friction_linear_friction_factor`, 0)) and s the slipstream factor (`+0x42c`, 0 to 1). The factor comes from `0x004d7cd0`: behind another car that moves at 25 or more, by how well the car is lined up behind it and how close it is (full within 20, none beyond 40). At s = 1 the friction becomes a push of the same size.

### Steering (`0x004dff60`)

Read. **Steering sets the yaw rate; it isn't a torque.**

- f = clamp(speed / 5, 0, 1). (The code overwrites `steering_min_speed` with 0 first. While a wheel is in the grind strip, 0.25 is added before the clamp.)
- s = authority · f · steering, negated when reversing. The authority (`+0x320`) rises to 1 at 1/3 per second (`0x004da120`); `0x004dca00` sets it to 0.
- yaw rate = s · `steering_turning_circle`, a quarter of that when not grounded. The body's angular velocity is replaced by the one copied at the start of the tick, minus its component about the car's up, plus yaw rate · up.
- Below a speed of 5 with the throttle at 0, the driver's throttle value itself is overwritten with half the steering's size, so a standing car can turn: the traction, which runs next, uses it.
- When grounded: a force of m · `steering_slowdown_factor` · |s| along the motion (the factor is negative: turning slows the car); a roll torque of −`steering_roll_amount` · s · roll inertia about the car's Z; a side force of −m · `steering_strafe_amount` · s along the track side `+0x298`.

### Traction (`0x004dee40`)

Read. When grounded: force = T · scale / (unscaled wheel radius) along the car's forward, where T is the [engine](#engine-and-gears)'s output for the throttle and scale is `magical_scale`. It isn't multiplied by the mass. With the throttle below 0 it is applied only if T < 0 and the car is reversing or slower than 20; otherwise only if T > 0.

### Nose alignment

Read (inside `0x004e23f0`). With both front wheels on the ground, a speed above twice `slide_min_speed` and |steering| ≤ 0.95: a yaw torque of (e · force − damping · (angular velocity · up)) · yaw inertia, where e = (left · target direction) · speed. `force` and `damping` are `trackalign_alignment_force` and `trackalign_dampening_factor` (the `autodrive_*` pair for cars flagged `+0x499`, the `zone_*` pair in the zone). Because the steering resets the yaw rate every tick, this torque only ever adds one tick of its acceleration.

### Angular damping (`0x004ddee0`)

Read. For each car axis whose angular rate (as copied at the start of the tick) is above 0.2: a torque of −inertia · rate · `friction_angular_dampening` / C, with C = 318.75 for pitch, 340.33 for yaw and 59.08 for roll. Deduced: on the yaw axis it acts on top of the rate the steering has just set, so the car turns slower than the steering asks by the share `friction_angular_dampening` · dt / 340.33 of the rate at the start of the tick.

### Side friction (`0x004de120`)

Read. Only when grounded on this tick and the previous one.

- e = normalise(average ground normal × forward): the sideways direction on the ground.
- F = e · (the force accumulated so far + m · velocity / dt): the force that would cancel the sideways velocity in one tick.
- If |F| ≥ `friction_side`, F is cut to that size and the function reports that the tyres **saturated**.
- −F is applied along the car's left axis.

So a gripping car goes where it points, up to a sideways acceleration of `friction_side` / m.

### Drift (`0x004e0e90`)

Read. Runs on the ticks where the side friction saturated.

- lat = velocity · left; r = |lat| / speed (the sine of the slip angle).
- The drift amount (`+0x31c`) grows by |lat · r| / `drift_to_slide_rate` **per tick** (no `dt`). It returns to 0 when r < `drift_min_angle`, and is capped at r · `drift_amount_angle_limit`. `0x004da120` clears it whenever the car isn't drifting.
- The drift becomes a slide when r > `drift_max_angle`, or when r > `drift_into_slide_angle` and the amount exceeds `drift_into_slide_time`.
- The [align force](#align-force-0x004e0660) is applied with weight clamp(amount, 0, 1), and a roll torque of `drift_roll_amount` · lat · roll inertia.

### Align force (`0x004e0660`)

Read. When grounded (and outside two car-fu states): u = (velocity + dt · accumulated force / m) · track side `+0x298`, the car's speed across the track after this tick. F = m · u / dt, cut to ±`sliding_align_force` (unlimited at boost level 4), and −F · weight is applied along the track side. While drifting it only acts when u points away from the side the track turns to (`+0x2d8`); while sliding it always acts.

With the shipped `sliding_align_force` the cut never applies: **a sliding car loses all its speed across the track every tick**, so it follows the road however it is turned.

### Slide drag (`0x004e05b0`)

Read. Above a speed of 38: a force of (m · speed / dt) · `sliding_slowdown_factor` along the motion, which multiplies the speed by (1 + factor) **per tick**. After 6 s of sliding the factor is five times larger and the threshold drops to 28.5.

### Strafe (`0x004e0cf0`)

Read. Only while sliding, with a strafe input, no edge lock, and a speed across the track of at most `strafe_max_speed`: a force of −m · `strafe_acceleration` · input along the track side, and when grounded m · `steering_slowdown_factor` · |input| along the motion.

### Curvature following (`0x004e0ff0`)

Read. Skipped in the air after a jump, while the edge catch holds the car (`+0x4a9`, see [road-edges.md](road-edges.md#edge-catch-0x004df420)), further than 30 above or 1 below the track, or with no speed along the track. vd = velocity · track direction.

- **Vertical**: R = vd · dt / (track pitch over one tick). If −50 < R < 0, R is multiplied by 1.5. Force = m · vd² / R along the next tick's track up. This is the whole centripetal force of the road's vertical curve: it holds the car on crests and through loops.
- **Sideways**: angle = asin(track side · next tick's track forward); R = vd · dt / angle; force = 0.25 · m · vd² / R along the track side. A quarter of the force needed to follow a bend is given for free.

## Engine and gears

Read (`0x004c4fa0`, `0x004c4fc0`, `0x004c4ff0`, `0x004c50f0`, `0x004c51d0`; settings loaded by `0x004c5330`). The engine is a separate object at `car+0x8b4`:

| Offset                    | Content                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| `+0x04`                   | running                                                                                   |
| `+0x08`                   | gear, from 0                                                                              |
| `+0x0c`                   | rpm                                                                                       |
| `+0x10`, `+0x14`          | gear-change timer, and "changing gear"                                                    |
| `+0x18`                   | clutch: 1 engaged, 0 neutral                                                              |
| `+0x1c`…                  | `engine_gear_ratio_1`…`6`                                                                 |
| `+0x34`                   | rpm factor (below)                                                                        |
| `+0x38`, `+0x3c`, `+0x40` | `engine_max_rpm`, `engine_min_rpm`, `engine_optimal_rpm`                                  |
| `+0x44`…, `+0x5c`…        | `engine_downshift_rpm_1`…`6`, `engine_upshift_rpm_1`…`6`                                  |
| `+0x74`                   | `engine_max_torque_<class>`                                                               |
| `+0x78`, `+0x7c`          | `engine_min_rpm_torque_factor`, `engine_max_rpm_torque_factor`                            |
| `+0x80`, `+0x84`          | `engine_gear_change_time`, `engine_num_gears`                                             |
| `+0x88`, `+0x8c`, `+0x90` | `engine_engine_friction_rate`, `engine_dead_engine_resistance`, `engine_rev_loss_per_sec` |

`<class>` is a number read from a global (`0x005ed7a4`, field `+0x70`): 1 to 4 by the key names, and deduced to be the event's speed class. It also picks `max_speed_<class>` and `boost_max_speed_<class>_<n>`.

- **Rpm** (each tick, from `0x004da120`). In gear: rpm = `engine_optimal_rpm` · ratio[gear] · speed / `max_speed_<class>` (the rpm factor is the optimal rpm over the wheel's rpm at that speed; `max_speed_<class>` is used unscaled). In neutral or during a gear change the rpm falls by `engine_rev_loss_per_sec`, and in neutral the throttle raises it at twice that rate, up to the maximum. It never drops below the minimum while the engine runs.
- **Gears**. Not while a change is in progress: reversing selects first; below the gear's downshift rpm it shifts down, above its upshift rpm it shifts up. A change takes `engine_gear_change_time`, during which the engine gives no force.
- **Torque**. Below 2500 rpm: 0.8 · maximum. Up to the optimal rpm: maximum · (1 − x²·(1 − min factor)), x = (rpm − optimal) / (optimal − minimum). Up to the maximum rpm: maximum · (1 − x²·(1 − max factor)), x = (rpm − optimal) / (maximum − optimal). Beyond: 1000. Engine friction = `engine_engine_friction_rate` · (rpm − minimum). A dead engine gives no torque and a friction of `engine_dead_engine_resistance` · rpm.
- **Output** = clutch · (torque · throttle − friction · sign(throttle)).

The gear ratio **doesn't multiply the force**. It only moves the rpm, and so the point on the torque curve (and the engine sound). No top speed is enforced here either: deduced, the car stops accelerating where the engine's output falls to the linear friction, a little above `max_speed_<class>`.

The driver's state sets the clutch and the engine (`0x004b9630`): state 0 stops the engine; 1 and 5 are neutral with the engine running; 2, 6 and 7 are in gear.

## State update (`0x004da120`)

Read. In order:

1. Not grounded: no drift and no slide. Grounded at boost level 4: sliding, with the slide timer held at 0. A sliding car isn't drifting.
2. The boost bar's fill from speed ([Boost](#boost)).
3. The guided-jump start and end ([`0x004d98f0`](jumps-and-respawn.md#guided-jumps)), timers and some car-fu flags (not read).
4. The road-edge state (`0x004d9cd0`, not read) and the [slide state](#slide-state-0x004d9130).
5. The boost's thrust direction `+0x410`: not sliding, the car's forward (nothing when forward · track direction < 0); sliding, the direction of motion (nothing at rest).
6. Reversing = grounded, velocity · forward < −0.01, and not sliding.
7. The [engine](#engine-and-gears)'s rpm and gear changes.
8. The drift amount is cleared unless the car is drifting.
9. The thrust's speed limit ([Boost](#boost)).
10. The slide timer `+0x550` (seconds sliding).
11. The car-fu starts (hyperspin `0x004d7f20`, torpedo `0x004d8000`, spins `0x004d8390`; [boost-and-car-fu.md](boost-and-car-fu.md#where-they-run)), then the [boost](#boost) requests and timer (`0x004d9ed0`), skipped during a torpedo, a spin or a hyperspin.
12. 0.4 s with a wheel off the road's edge puts the driver in state 0.
13. The steering authority `+0x320` rises by dt / 3, up to 1.

## Slide state (`0x004d9130`)

Read. It runs every tick from `0x004da120`, in this order:

1. The driver's forced-slide flag starts a slide.
2. **Landing**: grounded on this tick but not on the previous one, with forward · track direction < 0.7, starts a slide.
3. Two cones around the track direction, turned about the car's up: a narrow one of ±0.30 rad and a wide one of ±0.75 rad. The wide one only is opened further on the side of the look-ahead target, up to the direction of that target (projected onto the car's plane).
4. **Steering memory**: change = |steering − previous steering| (the previous value, `+0x558`, is stored after the physics step). When it exceeds the stored maximum, it becomes the maximum and a timer is set to 0.5 s. The timer runs down, and below 0 the maximum is cleared.
5. Not sliding: the lined-up timer is cleared. If the driver had released the throttle and it is now above 0, the "released" flag is cleared and a slide starts if the stored steering change is above 0.1.
6. Sliding, with forward · track direction > 0:
   - forward inside the wide cone: the car is **lined up** (`+0x49e`, which also allows a boost). If the driver had released the throttle and it is now above 0, the slide ends and the engine drops one gear at once, without the gear-change time;
   - forward inside the narrow cone: a timer (`+0x544`) runs, and after 0.3 s the slide ends. Outside the narrow cone the timer is cleared.
7. The "released" flag (`+0x496`) is set when |throttle| < 1e-6.
8. Below `slide_min_speed` the slide always ends.

A slide also starts when the side friction saturates on a car that wasn't grounded on the previous tick, when a drift grows into one ([Drift](#drift-0x004e0e90)), on braking above 150, at boost level 4 while grounded (`0x004da120`) and during an edge lock.

**Ours: a way out for a car stuck sliding against the road's edge.** When a sliding car's body has touched the road near its edge (a contact `u` within 0.05 above the grind strip's) for 0.5 s (the time adds up while touching and runs down while not), outside an edge lock, its slide is held off every tick until its body has been away from the edge for 0.3 s (`handling.ts`, `edgeEscape`). Without it, such a car kept sliding along the edge: pressed against it at an angle, the drift rule restarts the slide every tick, its thrust follows its motion and its tyres don't grip, so it couldn't turn away (measured on t01: over 8 s against the edge at full lock; out about 2 s after steering away with it). Ending the slide at every touch freed it too but cut normal slides near the edge and worsened the AI's races; this version leaves the AI's two-car races unchanged (t01, t03, t05 short). The original's edge catch keeps a car 0.7 inside the edge point, but the road shape (road-shape.ts) lets the body reach the edge's rising part first, where no edge rule runs.

**A boost doesn't end a slide.** `0x004d85a0` sets a flag (`+0x4a5`) that this function tests to end one, but the flag is set after this function has run and `0x004e1a70` clears it at the start of the next tick, so the test never sees it.

## Boost

Read (`0x004d9ed0`, `0x004d85a0`, `0x004df2f0`, and the speed-up block of `0x004e23f0`).

- The boost level (`+0x41c`) goes from 0 to 4. A boost request raises it by one when a charge is available and the car moves along the track at more than 10 (or is slower than 10 and faces along it); not during a slide unless the car is lined up, and not at level 4.
- Each level lasts `boost_duration_<level>`; at the end the level returns to 0. Level 4 is the zone: it uses the `zone_trackalign_*` pair, keeps the car in the slide state while grounded, and ends early if the speed along the track falls below 20.
- Raising the level gives, below level 4, a 0.2 s kick of 20 · m along the thrust direction, and multiplies the second body's mass. It doesn't end a slide ([Slide state](#slide-state-0x004d9130)).
- **The bar** (`0x004e4e50`): an amount is added to the bar's fill, kept between 0 and `boostbar_max_level`; a fill of 1 becomes one more boost and empties, while there are fewer than `boostbar_max_boosts`. A boost request spends one. Grounded, not locked to an edge and faster than 55, `0x004da120` adds `boostbar_speed_increase_effect` · dt · min(speed − 55, 10) every tick. The bar's loader, its other sources and the health are in [boost-and-car-fu.md](boost-and-car-fu.md#the-bars).
- The **thrust direction** (`+0x410`, set in `0x004da120`): the car's forward while gripping, or nothing when it faces against the track; the direction of motion while sliding.
- The speed limit of the thrust (`+0x424`) is `boost_max_speed_<class>_<level>` · 0.75 (level 1's at level 0), plus `speedup_extra_max_speed` while a speed-up pad is active. While sliding, below level 4, the limit is level 1's plus a tenth of the difference.
- Thrust, while slower than the limit: level · m · `boost_acceleration_force` · f along the thrust direction, with f = clamp(1 − (speed − v0) / (limit − v0), 0, 1) and v0 = level 1's limit − 10. A speed-up pad adds m · `speedup_square_acceleration` · f in the same way.

- **Speed-ups** (`0x004d8710`, read in part): a source (the start boost, a speed-up pad's callback `0x0045d190`, a whole turn in a jump, the AI's start boost) is looked up in the car's list of sources (`+0x508`); one already there gives nothing. Otherwise, with a thrust direction whose squared length is at least 0.1 (`0x005ebe3c`; nothing when the car faces against the track), the source and a timer of `speedup_square_duration` join the lists (`+0x508`, `+0x4e8`), the count of speed-ups running (`+0x4e4`) goes up, and the boost's 0.2 s opening kick (`+0x428`) restarts, as does a second 0.2 s timer (`+0x528`, counted down every tick by `0x004d8fe0` and zeroed by the reset `0x004d8930`; the screen effect reads it as boost level 1, [post-effects.md](post-effects.md#the-cars-effects)). The sound `Game/Speedup_Square` plays for a car with the driver flag `+0x4b2` bit 1 ([audio.md](audio.md)). How the respawn (`0x004bdd00`) uses it isn't read. Ours (`Handling.speedup`): one push at a time, without the list; a pad's touch doesn't start `+0x528` ([post-effects.md](post-effects.md#ours)).
- **The zone's start** (`0x004d85a0`, level 3 to 4 outside a hyperspin): the car's zone count (`+0x420`) goes up, and the `zone_trackalign_*` pair is taken. For a human driver the view's camera switches to the `ZoneMode` config of `cameras.xml` (`0x004c3760`, camera state `0x103`), the second body's mass is doubled and the music asks for the zone song (`0x00438070`, [audio.md](audio.md#music)). The zone's particles are in [car-effects.md](car-effects.md#the-zone). Ours: `HandlingState.zones` counts the zones.

## After the step (`0x004e1350`)

Read, except where marked. The driver's after-step function (`0x004bce70`) calls it right after the ODE step, then places the model (below).

1. If a component of the body's position fails one of two checks (`0x003af3d0`, `0x003af2a0`, not read; deduced: a check for a valid number), the body is put at the origin.
2. The body's position is copied to `+0x164`, and the car's scene node (`+0x77c`) is moved there.
3. A callback list runs with `0x004e1a30` (not read).
4. The steering is stored as the previous steering (`+0x558`, used by the [state update](#state-update-0x004da120)).
5. f = clamp(speed / `max_speed_<class>`, 0, 1).
6. For each contact the body had in the step (count `+0x158`, points `+0x98 + 12i`, normals `+0xf8 + 12i`), with vn = velocity · normal: when fewer than two wheels are on the ground, or |vn| > 5, a spark effect starts at the contact point (`0x004f7a40`, strength 1), moved by dt times the velocity along the surface. For the player's car (bit 6 of the driver's `+0x4b0`) with |vn| > 6.5, an event is also sent (`0x0044a8b0`, strength 0.5; deduced: rumble or a sound).
7. The visible wheels' heights (below). A wheel on the ground inside the grind strip also starts sparks at its contact point (strength f) and passes dt · f to operation 4 of the object at the driver's `+0x1a4` (`0x004e4a50`): in driver state 2 it takes dt · f · `boostbar_max_grinding_damage` from the bar ([boost-and-car-fu.md](boost-and-car-fu.md#the-operations-0x004e4a50)).

### The visible wheels' height (`0x004db7e0`, `0x004e1350`)

For wheel i, with a = −`wheel_offset_h` − `suspension_offset` (the ray's start in the car's axes) and s the car's `magical_scale`, the height `+0x780 + 4i` is in the model's units:

1. Before the step, the ray sets it to (a − hit distance) / s for a wheel on the ground, or (a − `suspension_length`) / s for one that isn't: where the ray met the road.
2. After the step it moves by −(up · w) · dt / s, with w the velocity of the wheel's mount point (−`wheel_offset_h` high, at the wheel's length and width; linear plus angular velocity). The wheel stays on the road while the body moves.
3. It's then kept between (a − `suspension_length`) / s, the suspension fully out, and (a − `wheel_radius`) / s, the wheel's top at its anchor. With `cheat_monsta_trucks` (player only) the upper limit is −2.

### The model (`0x004bb850`)

- The model's root has the body's rotation, sits at the body's position plus (0, −0.6 · s, 0) in the body's axes, and is scaled by s (the driver's `+0x48`, the car's `magical_scale`). The offset is a global vector (`0x005ffab8`…`0x005ffac0`) that `0x005d7590` sets at start-up to (0, −0.6, 0) from `0x005ebe08`.
- When the body touches the road or a wheel is on the ground, the function also stores a ground plane: the ground normal and the mean of the wheels' contact points (driver `+0xf4`…`+0x118`; deduced: for the shadow).

### The visible wheels (`0x004bacd0`)

- It runs every frame for the player's car (bit 6 of the driver's `+0x4b0`); for the others, every frame for the first 30 frames and then every third frame.
- Each wheel has two nodes. Both move to their modelled position plus the wheel's height plus 0.6 (that is, 0.6 · 2.5 with `cheat_monsta_trucks`). Both turn to the wheel's heading. Only the first also turns on its axle.
- **Heading.** A wheel on the ground points the way its node moved since the last update (projected on a plane, and only if it moved at least 0.001 and the car is faster than 0.5); otherwise, and in the air, the car's straight ahead. When the car goes backwards (not sliding, velocity · forward < −0.01 and speed > 1) the direction is reversed.
- **Steering.** The front wheels (all four when both front wheels are in the air) are also turned by π/4 · (1 − min(speed, 5) / 5) · steering, with the speed taken as 0 when both front wheels are in the air. So the steering turns the wheels only below 5; at speed they point where they go.
- The node turns from its last orientation towards the new one by min(10 · dt, 1) of the way; a wheel in the air by a fifth of that (except the front ones when both are in the air).
- **Rolling.** Each wheel keeps a sum (`+0xb4 + 4i`) of dt · speed, negative when going backwards, used as the angle of the first node's turn (`0x0027dad0`, not read; deduced: about the axle).

## Settings that are loaded but never used

Read: only the loader touches these fields.

`cushion_rate`, `cushion_check_length`, `cushioning_max_dist`, `airguidance_max_distance`, `airguidance_softening`, `friction_lowspeed_resistance`, `sliding_no_fricton_period`, `fix_my_steering_on_time`, `fix_my_steering_tween_time`, `fix_my_steering_align_force` (the flag that would select them, `+0x487`, is never set, which also leaves the one use of `fix_my_steering_dampening` unreachable), `steering_rotation_acceleration`, `steering_rotation_damping`, `steering_min_tween_down_speed`, `steering_max_tween_down_speed`, `steering_min_proportion`. `steering_min_speed` is overwritten with 0. The road edge's `grind_powerbar_modifier`, `grind_critical_angle`, `grinding_rotation_acceleration`, `grind_friction_amount` and `grind_slowdown_factor` aren't used either ([road-edges.md](road-edges.md#settings)).

## Corrections

Corrected on 2026-12-06, when the code was read again to implement it: a wheel ray without a hit keeps a distance of 1,000,000, not the largest float; the ground normal is a smoothed average, not the tick's average; only the wide cone of the slide state opens towards the target; a boost doesn't end a slide; ending a slide with the throttle drops a gear without the gear-change time.

## Open questions

- **The original's frame rate**, which sets the tick length (see [The tick length](#the-tick-length)).
- The road edge: see the open questions of [road-edges.md](road-edges.md#open-questions).
- How the track follower picks its piece (`0x003ec9c0`, `0x003ecc90`). (Where the track up comes from is answered in [track-frame.md](track-frame.md).)
- In the contact callback (`0x0043ae70`): `0x00439c10` (concrete scenery's damage) and `0x00439d80` (car against car) are read in [boost-and-car-fu.md](boost-and-car-fu.md).
- The player's input mapping is answered in [player-input.md](player-input.md); its own open questions are listed there.
- `0x004e1270`. (`0x004dd3e0`, the roll spring, and the hit state `+0x486` are in [boost-and-car-fu.md](boost-and-car-fu.md).)
- After the step: the callback list run with `0x004e1a30`, the driver's other after-step calls in `0x004bce70` (`0x004bd420`, `0x004bbf90`, `0x004e5c20`, `0x004d03b0`, `0x004e8110`). (The operation table `0x004e4a50` is the bars', [boost-and-car-fu.md](boost-and-car-fu.md#the-operations-0x004e4a50).)
- Nothing is confirmed in PCSX2.
