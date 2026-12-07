# Vehicle physics

How the game moves a car: which parts follow the original's code, which values come from the game data, and which parts are still our own.

The handling is rebuilt from the original executable. [executable/vehicle-handling.md](../executable/vehicle-handling.md) describes what the original does, function by function, and `packages/game/src/handling/` implements it. That page was read statically and **isn't confirmed against the running game yet**, so expect corrections. So is the road edge ([executable/road-edges.md](../executable/road-edges.md), `handling/edge.ts`), fed with stand-ins for the road profiles, which aren't decoded.

Code:

- [`packages/game/src/handling/`](../../packages/game/src/handling/): the original's model, with no physics engine in it. `settings.ts` reads the XML keys (scaled by `magical_scale`, as the original's loader does), `engine.ts` is the engine and gearbox, `body.ts` is the rigid body as the handling sees it, `state.ts` is what it keeps between ticks, `forces.ts` has one function per force of the original, `edge.ts` the road edge, and `handling.ts` runs a tick in the original's order.
- [`vehicle.ts`](../../packages/game/src/vehicle.ts): the adapter to the physics engine, Rapier (`@dimforge/rapier3d-compat`, Apache-2.0).
- [`road-edges.ts`](../../packages/game/src/road-edges.ts) (edges measured on the road mesh, and the cross-section the edge code reads) and [`road-u.ts`](../../packages/game/src/road-u.ts) (the position across the road from the mesh's texture U): the stand-ins for the road profiles, ours. [`track-guide.ts`](../../packages/game/src/track-guide.ts) (driving line) and [`physics-world.ts`](../../packages/game/src/physics-world.ts) (colliders).

## World

- **No global gravity.** Each car applies its own, as in the original, so it can follow banking, loops and corkscrews.
- **Road:** the baked road mesh (`tracks/tNN/geo/fwd_<layout>.glb`) as one static trimesh, with Rapier's internal-edge fix. Without the fix, a car scraping the road snags on triangle seams between segments.
- **Scenery:** every shape of the files the track's `physics_resources.xml` names (boxes, capsules, spheres, convex hulls, and heightfields built as trimeshes), each treated as its file's kind; see [Scenery](#scenery) and [formats/physics.md](../formats/physics.md).
- Fixed 60 Hz steps (`Simulation`), up to 5 per frame. The car is drawn between its last two physics poses (`Vehicle.interpolatedPose`, with the step fraction `Simulation.advance` returns), so it moves smoothly at any display rate. The original has no fixed step (its tick is the frame), and two of its rules count ticks, not seconds. 1/60 s is our assumption until the original's frame rate is measured.

## Car

One dynamic rigid body per car. Each step, `Vehicle.update` gives the handling the body's pose and velocities, the four wheel rays and the track's frame; the handling returns a force, a torque and, sometimes, a velocity to set. The car faces −Z.

| Part                     | What it does                                                                                                                                                                                                                                                                                                                                                            | From                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Body                     | Mass `vehicle_mass` and the inertia of the box `physics_shape_box_*`. The shapes add no mass.                                                                                                                                                                                                                                                                           | the original                                                                      |
| Shapes                   | Two capsules along the car (`physics_shape_sphere_radius`, `_y_offset`), and two across its ends for the player's car: they touch the road and other cars. Two spheres of the same radius on the centre line touch the scenery only. No friction and no bounce: in the original a car slides on the road, and all grip is a force.                                      | the original; the length of the capsules across is ours                           |
| Wheel rays               | Four rays from the wheel anchors along the car's down axis, `suspension_length` + `wheel_rays_extra_length` long, against the road only.                                                                                                                                                                                                                                | the original                                                                      |
| Position across the road | `u`, 0 to 2 around the road's cross-section, for every wheel hit and road contact: from the road mesh's texture U, mirrored ([Road edges](#road-edges)). The original takes it from the profile, which isn't decoded. The handling uses it for the grind strip, the side of the road and the off-road timer.                                                            | ours, checked on the data                                                         |
| Track frame              | The nearest point of the driving line with its direction and up, and the line some distance ahead (`TrackGuide.at`). It stands in for the original's track follower.                                                                                                                                                                                                    | ours                                                                              |
| Forces                   | Gravity, suspension, downforce, brake, friction, steering, engine and gears, nose alignment, damping, side grip, drift, slide, track curvature and boost.                                                                                                                                                                                                               | the original: [executable/vehicle-handling.md](../executable/vehicle-handling.md) |
| Applying them            | A velocity the handling sets takes effect at once; the force and the torque act over the step, as in ODE.                                                                                                                                                                                                                                                               | the original                                                                      |
| Controls                 | Throttle minus brake (the original has one axis: below zero it brakes, then reverses). Steering as given. The boost button asks for one boost per press.                                                                                                                                                                                                                | the original                                                                      |
| Car model                | Drawn at the car's `magical_scale`, its origin `MODEL_DROP` (0.6 model units) below the body's centre. Each visible wheel drops to where its ray met the road, points where it's going (the front ones also turn with the steering below 5 m/s) and rolls by the distance travelled. See [After the step](../executable/vehicle-handling.md#after-the-step-0x004e1350). | the original; the wheels are updated every step for every car                     |
| Road edges               | The edge catch, the edge impact, the edge lock ("grind lock") and its exit; see [Road edges](#road-edges).                                                                                                                                                                                                                                                              | the original, on measured edges                                                   |
| Wrecks and respawn       | A car that falls out of the track, or whose scenery spheres touch wrecking scenery, is wrecked: no control and braked to a halt; 1.8 s later it is put back at rest above the driving line, behind where it was lost to give it a run-up, or past a jump's gap; see [Wrecks and respawn](#wrecks-and-respawn).                                                          | the original, but on the driving line rather than the road profile's centre       |

What to expect when driving, all of it from the original's rules and the game's values:

- The top speed isn't a setting. The car stops accelerating where the engine's pull falls to the friction, a little above the class's `max_speed_N`.
- The steering sets how fast the car turns, whatever its speed. The tyres hold a fixed sideways force, so at high speed a full turn asks for more than they have: the car **drifts**, and a drift that grows too wide becomes a **slide**.
- In a slide the car keeps going along the road whichever way it points, at a reduced speed, and turns slowly back in line. It ends when the nose is back in line, or when the car slows below `slide_min_speed`. The HUD shows `DRIFT` and `SLIDE`.
- Boosts come from a bar that fills slowly at speed (the original's other sources, the car-fu moves, don't exist yet). The HUD shows how many are in hand.

Not there yet: car-fu, speed-up pads (so a 270° trick in a jump earns nothing), the slipstream, contacts between cars (and the second body), damage (the edge lock wears a `health` value nothing reads).

Constants that aren't from the game are named where they are used: the spawn and wheel constants at the top of `vehicle.ts`, the terrain rule in `Vehicle.setTerrainContact`, and the fallbacks for missing keys in `handling/settings.ts`. Constants in `forces.ts` and `handling.ts` are the original's, from the executable.

## Driving line

`TrackGuide` samples the layout's spline path (see [formats/track-layout.md](../formats/track-layout.md)) into a closed polyline with forward and up vectors and lap distances. It provides spawn points, gravity when airborne, respawns, lap counting and the autopilot. Per-frame queries search a window around the previous result, so they stay cheap and don't jump to a crossing piece of track.

### Track up

The spline's up vector **doesn't include the road's banking**: on Thunderhead the road surface tilts up to about 0.5 rad further than the spline's up (presumably the profile keys add roll), and in Onuris's corkscrew (t02 medium, piece 56) the baked road's normal is 17–70° from the spline's up, which never turns over there. So grounded cars use the ray normals, never the guide's up, and the respawn rules judge the road by its **measured normal** under the line (`RoadEdges.up`, `Vehicle.roadFrame`). The handling's track frame still uses the spline's up, so its gravity and curvature following pull towards the wrong side in the corkscrew; where the original's track frame takes its roll from isn't known yet. Since the original's road edge (2026-12-07), the cars of the race check get through it (the edge code reads its own frame, built on the measured normal), but it remains a deviation.

Races start from grid slots behind distance 0 of the guide, the start/finish line (see [race-flow.md](race-flow.md)).

## Road edges

The original's edge code is described in [executable/road-edges.md](../executable/road-edges.md) and implemented in `handling/edge.ts`: the grind strip (`grind_u_min` < folded u < `grind_u_max`), the **edge catch** (a centre past an edge line is put back on it; past 10 the car is wrecked), the **edge impact** (moving towards its edge in the strip, a car bounces back at half its sideways speed, and above 60 loses 2.5 % of the excess speed a tick), the **edge lock** (a car that lands in the strip is held on a line 0.7 beyond the edge, sliding, until the throttle with the nose turned back to the road frees it) and the **exit push** for up to 1 s after. The HUD shows "GRIND" while a wheel or contact is in the strip on the ground (`VehicleState.grinding`, the original's grinding).

The edge code reads two things the road profiles would give, which we stand in for (ours; details in [In the prototype](../executable/road-edges.md#in-the-prototype)):

- **Where the edges are.** `measureRoadEdges` finds them on the baked road mesh when a track loads: from each guide sample it walks across the road surface with ray casts, following its normal (so banking and half-pipes work), steps over gaps under 1 m between road segments, and bisects the last step. The road normal at the start comes from four nearby hits, not the hit's own normal, since rays landing on a seam return the seam's normal and the road can be banked far from the spline's up. A side has no edge where the walk finds no road under the line (jumps), goes 40 m without an edge (closed tubes), or gives an implausible result (narrower than 8 m, or an edge on the wrong side: corkscrews where the spline's up is far from the road's). On all 18 layouts, 75–99% of samples get both edges, and the median width is 22.6 m, the standard road. It takes 0.1–0.7 s per layout. `crossSection` then gives the handling the edges at the car, interpolated between samples, in a frame across the road (x = `forward × road normal`, the right): edge 1 is the right edge, edge 7 the left. It drops edges that look like failed measurements (within 4 m of the line, which also keeps the road at least 8 m wide, or jumping more than 2 m between samples); that side then has no catch and no lock.
- **Where the car is across the road (u).** The road mesh keeps each vertex's texture U, which runs around the same profile: 1 on the driving line, 0.19 just inside the edges on every layout. `RoadSurface` (`road-u.ts`) finds the road triangle under a wheel hit or a contact (in a grid of the mesh's triangles: Rapier 0.12 doesn't report the triangle a ray hits) and interpolates it. The texture runs the other way from the original's u, so u = 2 − U (deduced: only then do the catch, impact, lock and exit push agree). Roads without texture coordinates (tests) get u linear between the measured edges (`sectionU`).

The off-road rule is on: a wheel or contact below u 0.15 for 0.4 s wrecks the car. Where no edges are measured (tubes, corkscrews, jump gaps) only the strip, the impact and the off-road rule act, from u. With the autopilot, the edge code rarely acts (it keeps to the line), and no car is wrecked by it on the 18 layouts.

## Scenery

Each scenery file is built as the original's loader and contact callback treat its resource name (`sceneryFromResources`, `createTrackWorld`; [formats/physics.md](../formats/physics.md#how-the-original-uses-them)):

| Kind       | Files                    | Here                                                                                    |
| ---------- | ------------------------ | --------------------------------------------------------------------------------------- |
| `water`    | Fuji's `splash`          | a sensor: nothing touches it                                                            |
| `concrete` | `props_nokill`           | solid, no friction, bounce 0.5                                                          |
| `nohurt`   | `props_nodmg`            | solid, no friction (the original's contact is soft; Rapier has no per-contact softness) |
| `wreck`    | plain props, the terrain | solid, no friction, bounce 0.5; touching it wrecks the car                              |

Only the car's two scenery spheres touch the scenery, as in the original. **A car with a wheel on the road doesn't touch the terrain** (`Vehicle.setTerrainContact`, ours): our terrain stands at road level on the driving line at two places (Fuji short and medium at about (−196, 6, −422), Skorost medium and long at about (−255, 47, 934)), where a cell with one corner 60 m above the others slices the road. With the original's rule every car was wrecked there, and put back into it endlessly; the original can't have that, so our terrain differs there in some detail not found yet. Off the road the terrain is solid and wrecks the car, as in the original: without that, a car thrown onto the terrain beside the road would sit there for good, since the fallout rule doesn't cover a car standing still near the road.

## Wrecks and respawn

The original's rules ([executable/jumps-and-respawn.md](../executable/jumps-and-respawn.md)), in `recovery.ts` and `Vehicle.afterStep`:

- **Wrecked** when the car falls out of the track (no wheel down, and falling away under the road, further than `trackpiece_reset_distance` from it, or lying on its roof, for `fallout_duration`, counted on every 4th step) or touches wrecking scenery. `VehicleState.wreckCause` says which. A wrecked car gets no input and is braked to a halt.
- **Put back** 1.8 s later, at rest, 0.6 above the driving line (the original uses the road profile's centre, which isn't decoded), steering coming back over 3 s, and passing through other cars for 3 s. Where: the last point where the car was on road it may be put back on (banked at most 40°, climbing under 20°, falling under 60°, judged with the road's measured normal), moved back to leave 150 m before the next jump and 80 m before the next steep climb; a car lost in a jump's gap goes two car lengths into the landing piece.
- The off-edge rule (a wheel or contact at the very edge, u below 0.15, for 0.4 s) and the edge catch's limit (a correction over 10) wreck the car; see [Road edges](#road-edges). Not applied yet: damage.

## Validation

- The handling alone (`packages/game/test/handling.test.ts`, invented settings, a flat road and a simple integrator): it rests where the four springs carry the standard gravity, drives through the gears to a steady top speed, turns at the rate the steering sets and grips while the tyres can, slides when it lands sideways and recovers when it slows, and spends a boost.
- In the Rapier world (`vehicle.test.ts`, synthetic ground): the car settles at its computed height with the model and its wheels where the original puts them, turns its front wheels with the steering only at low speed, reaches a steady top speed in the last gear, brakes and reverses, steers the right way, and respawns after leaving the track.
- Road edges: `edge.test.ts` checks each edge function on its own (strip and u, the lock's start, spring and releases, the cooldown and exit push, the catch, the impact and bleed, the boost bar's cost); `road-edges.test.ts` measures the edges of synthetic roads, the cross-section and u, and in the Rapier world: a car heading for the edge bounces back, a centre past the edge is put back on it, and a car landing in the strip is locked, held 0.7 past the edge and freed by the throttle, without the spring going unstable. On the game data, the edges of all 18 layouts are measured (coverage, 22.6 m median width) and their u checked (1 on the line, 0.19 at the edges, the side per piece direction).
- Jumps, wrecks and scenery (`jump.test.ts`, `recovery.test.ts`, `scenery.test.ts`, synthetic): a fast car is carried over a gap and lands upright, a slow one falls and is put back past the gap; the road rules for a respawn point and the fallout timing; water lets a car through, `concrete` and `nohurt` stop it, plain scenery wrecks it.
- Data tests (`track-drive.test.ts`): on Thunderhead's short layout, the Mach 6 at full throttle under the autopilot stays on the road for 20 s, and completes a lap with the track's scenery. Guides for all 18 layouts are checked for closure and smoothness. A one-lap race of two cars from the grid on all 18 layouts with the road edges must finish (see [race-flow.md](race-flow.md)).
- Visual: `pnpm web`, or headless with `PORT=5174 BUDGET=120000 tools/screenshot.sh out.png 't=t01&l=short&car=mach_6&go&at=800'` (software WebGL often doesn't get as far as drawing the car).

None of this says the car feels like the original: that needs the comparison in PCSX2.

## Next steps

1. Compare with the original in PCSX2: the frame rate, top speeds, how a drift and a slide start and end.
2. The road profiles (`profile_dictionary.xds`), to replace the measured edges and the texture U, and confirm the road edge in PCSX2.
3. The track frame's roll in corkscrews, and the terrain across the road at Fuji and Skorost.
4. Car-fu, speed-up pads and the rest of the boost bar.
5. Collisions between cars, and damage.
