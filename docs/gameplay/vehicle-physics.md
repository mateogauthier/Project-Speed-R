# Vehicle physics (prototype)

How the drivable prototype moves a car, which values come from the game data, and which parts are our own approximation. The original handling code is in the game executable and hasn't been reverse engineered yet (Phase 2 in [PLAN.md](../PLAN.md)). Until it is, this model aims to be playable and structurally similar, not faithful.

Code: [`packages/game/src/vehicle.ts`](../../packages/game/src/vehicle.ts) (handling), [`edge-grind.ts`](../../packages/game/src/edge-grind.ts) and [`road-edges.ts`](../../packages/game/src/road-edges.ts) (road edges), [`tuning.ts`](../../packages/game/src/tuning.ts) (which XML keys are read), [`track-guide.ts`](../../packages/game/src/track-guide.ts) (driving line) and [`physics-world.ts`](../../packages/game/src/physics-world.ts) (colliders). The physics engine is Rapier (`@dimforge/rapier3d-compat`, Apache-2.0).

## World

- **No global gravity.** Each car applies its own, so it can follow banking, loops and corkscrews.
- **Road:** the baked road mesh (`tracks/tNN/geo/fwd_<layout>.glb`) as one static trimesh, with Rapier's internal-edge fix. Without the fix, a car scraping the road snags on triangle seams between segments.
- **Environment:** every shape from `physics/*.physics.json` (boxes, capsules, spheres, convex hulls, and heightfields built as trimeshes). See [formats/physics.md](../formats/physics.md).
- Fixed 60 Hz steps (`Simulation`), up to 5 per frame. The car is drawn between its last two physics poses (`Vehicle.interpolatedPose`, with the step fraction `Simulation.advance` returns), so it moves smoothly at any display rate.

## Car

A dynamic rigid body with a box collider (`physics_shape_box_*`, mass `vehicle_mass`). The car faces −Z, as the camera offsets in `cameras.xml` imply.

| Part       | Model                                                                                                                                                                                                                                                                                                                   | Game values used                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Suspension | 4 rays along the car's down axis from the wheel mounts. Spring plus damper, applied as impulses at the mounts. A bump stop stiffens the spring past 2.5× static sag. The mount height is chosen so the model's lowest point (its wheels) rests on the road under static load.                                           | `wheel_offset_l/w`, `wheel_radius`, `suspension_length`, `suspension_spring_stiffness`, `suspension_damping_compression` |
| Gravity    | Grounded: along the average ray normal, at `fake_gravity`. Airborne: towards the driving line's up vector at `fake_gravity` while within `cushioning_max_dist` of the road, `standard_gravity` higher up, and world-down when further than `downforce_gravity_max_distance` from the line.                              | `fake_gravity`, `standard_gravity`, `cushioning_max_dist`, `downforce_gravity_max_distance`                              |
| Drive      | Acceleration fades linearly to zero at the class's top speed. Braking, then reverse, then rolling resistance when coasting. Boost raises the top speed and adds acceleration (unlimited for now; the boost meter comes with the game rules).                                                                            | `max_speed_N`, `boost_max_speed_N_1`, `boost_acceleration_force`, `friction_lowspeed_resistance`                         |
| Grip       | Removes a fixed fraction of sideways velocity per second while grounded. No sliding or drifting yet.                                                                                                                                                                                                                    | (constant)                                                                                                               |
| Steering   | Sets the yaw rate around the ground normal towards a target that fades from full at `steering_min_tween_down_speed` to `steering_min_proportion` at `steering_max_tween_down_speed`, approached at `steering_rotation_acceleration`. No turning while stopped.                                                          | `steering_*`                                                                                                             |
| Road edges | Caught at the road's edge and grinding along it, instead of falling off; see [Road edges](#road-edges).                                                                                                                                                                                                                 | `grind_*`, `edge_impact_*`                                                                                               |
| In the air | Turns the car's up towards the track's up. Air guidance pulls it sideways back towards the driving line, softened by `airguidance_softening`.                                                                                                                                                                           | `airguidance_max_distance`, `airguidance_softening`                                                                      |
| Respawn    | Back on the driving line, at rest, at the first point at or after the car's position with road under it (so a car lost over a jump is put down after the gap), when further than `trackpiece_reset_distance` from it, after 2 s on terrain or props (or lying still) with no wheel on the road, or on the reset button. | `trackpiece_reset_distance`                                                                                              |

Constants that aren't from the game (acceleration time, brake rate, grip, base yaw rate, bump-stop stiffness, chassis clearance, air alignment) are named at the top of `vehicle.ts`.

## Driving line

`TrackGuide` samples the layout's spline path (see [formats/track-layout.md](../formats/track-layout.md)) into a closed polyline with forward and up vectors and lap distances. It provides spawn points, gravity when airborne, respawns, lap counting and the autopilot. Per-frame queries search a window around the previous result, so they stay cheap and don't jump to a crossing piece of track.

The spline's up vector **doesn't include the road's banking**: on Thunderhead the road surface tilts up to about 0.5 rad further than the spline's up (presumably the profile keys add roll). So grounded cars use the ray normals, never the guide's up.

Races start from grid slots behind distance 0 of the guide, the start/finish line (see [race-flow.md](race-flow.md)).

## Road edges

In the original, a car that reaches the edge of the road is caught there and grinds along it rather than falling off, but not always: a steep hit is a jolt instead, and a car arriving in the air can still go over. Every car's settings have a group of `grind_*` and `edge_impact_*` values for this (all cars share the same values), and the executable has a "Grinding" state, a grind sound and a grinding tutorial step. The names give the parts; how they combine is our reading until the executable is reverse engineered.

**Where the edges are.** The road cross-section profiles (`profile_dictionary.xds`) aren't decoded, so `measureRoadEdges` finds the edges on the baked road mesh when a track loads: from each guide sample it walks across the road surface with ray casts, following its normal (so banking and half-pipes work), steps over gaps under 1 m between road segments, and bisects the last step. The road normal at the start comes from four nearby hits, not the hit's own normal, since rays landing on a seam return the seam's normal and the road can be banked far from the spline's up. A side has no edge where the walk finds no road under the line (jumps), goes 40 m without an edge (closed tubes), or gives an implausible result (narrower than 8 m, or an edge on the wrong side: corkscrews where the spline's up is far from the road's). On all 18 layouts, 75–99% of samples get both edges, and the median width is 22.6 m, the standard road. It takes 0.1–0.7 s per layout.

**What happens there** (each step, per side, `applyRoadEdges`):

| Setting                                                                   | Our reading                                                                                                                                                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `grind_edgecatch_wall_strength`, `grind_edgecatch_damping`                | Once the car's box reaches past the edge, the edge removes this fraction of its outward speed each step, and a spring (strength ÷ mass, per metre past the edge) pushes it back inside.                 |
| `grind_critical_angle`, `edge_impact_min_impact_vel`                      | A fresh hit steeper than the critical angle (about 54°), with outward speed above the minimum, is an impact: the outward motion stops at once, with no grind that step.                                 |
| `edge_impact_decceleration`                                               | Speed lost along the edge in an impact.                                                                                                                                                                 |
| `grind_min_speed`                                                         | Above this speed along the edge, the car grinds. Slower, it's only held at the edge.                                                                                                                    |
| `grind_u_min`, `grind_u_max`                                              | Friction coefficient between the car and the edge, from min (glancing) to max (at the critical angle), against the edge's push. A harder hit loses more speed.                                          |
| `grind_slowdown_factor`                                                   | Fraction of speed lost per second while grinding.                                                                                                                                                       |
| `grind_friction_amount`, `grinding_rotation_acceleration`                 | While the nose points into the edge, the heading closes on the edge's direction at this rate (1/s), with the yaw rate changing by at most the rotation acceleration (rad/s²). The car ends up parallel. |
| `grindlock_exit_grind_acc`, `grind_powerbar_modifier`, `*grinding_damage` | Not used yet: the exit rule is unclear, and the boost bar and damage don't exist yet.                                                                                                                   |

The edge catches a car only near road height (its bottom at most 1.5 m above or below the road at the edge) and no more than 3 m past the edge. A car flying over the edge, or already fallen off, goes. Grinding continues within 1 m inside the edge, because turning parallel pulls the car's corner back from the edge; without that margin the turn would stop halfway and the car would spin across the road. The HUD shows "GRIND" while it lasts. These limits are constants at the top of `edge-grind.ts` and `road-edges.ts`.

## Validation

- Unit tests on synthetic ground (`packages/game/test/vehicle.test.ts`): the car settles on its springs at the expected height, approaches its top speed, brakes and reverses, steers the right way, and respawns after leaving the track.
- Road edges (`edge-grind.test.ts`, synthetic road): both edges of a straight road, gaps between segments, no edges without road; a glancing hit grinds along the edge, ends parallel and keeps its speed, a steep fast hit is an impact and is still held, a car flying over the edge isn't caught, and without edges the car runs off. On the game data, the edges of all 18 layouts are measured (coverage, 22.6 m median width).
- Data test (`track-drive.test.ts`): on Thunderhead's short layout, the Mach 6 at full throttle under the autopilot stays on the road for 20 s (1.2 km, top speed reached, no respawns, wheels down ≥ 95% of the time). Guides for all 18 layouts are checked for closure and smoothness. A full lap of Thunderhead with every environment collider, and a one-lap race of two cars from the grid on all 18 layouts with the road edges, must finish (see [race-flow.md](race-flow.md)). With the edges, the autopilot's respawns in that race dropped by about a quarter; most of the rest are short jump landings (the car lands on terrain below the road beyond a jump gap), where the edges don't apply.
- Visual: `pnpm web`, or headless with `PORT=5174 BUDGET=120000 tools/screenshot.sh out.png 't=t01&l=short&car=mach_6&go&at=800'`.

## Next steps

1. Reverse engineer the handling in Ghidra, starting from code that reads the vehicle XML keys (the key strings are anchors), and compare against PCSX2 and the `.rpl` replays.
2. Sliding and drifting (`slide_*`, `drift_*`), track alignment assists (`trackalign_*`) and the engine and gear model (`engine_*`). Check the grinding model against the original, and look into the jump landings that fall short.
3. Collisions between cars, and damage classes from the physics files.
