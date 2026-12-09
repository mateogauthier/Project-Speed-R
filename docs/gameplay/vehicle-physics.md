# Vehicle physics

How the game moves a car: which parts follow the original's code, which values come from the game data, and which parts are still our own.

The handling is rebuilt from the original executable. [executable/vehicle-handling.md](../executable/vehicle-handling.md) describes what the original does, function by function, and `packages/game/src/handling/` implements it. That page was read statically and **isn't confirmed against the running game yet**, so expect corrections. So is the road edge ([executable/road-edges.md](../executable/road-edges.md), `handling/edge.ts`), fed with the road profiles ([formats/track-profiles.md](../formats/track-profiles.md)), and the track frame ([executable/track-frame.md](../executable/track-frame.md)).

Code:

- [`packages/game/src/handling/`](../../packages/game/src/handling/): the original's model, with no physics engine in it. `settings.ts` reads the XML keys (scaled by `magical_scale`, as the original's loader does), `engine.ts` is the engine and gearbox, `body.ts` is the rigid body as the handling sees it, `state.ts` is what it keeps between ticks, `forces.ts` has one function per force of the original, `edge.ts` the road edge, and `handling.ts` runs a tick in the original's order.
- [`vehicle.ts`](../../packages/game/src/vehicle.ts): the adapter to the physics engine, Rapier (`@dimforge/rapier3d-compat`, Apache-2.0).
- [`profile-section.ts`](../../packages/game/src/profile-section.ts) (the road's cross-section from the profiles: edges, u, the enclosed test, the respawn slots), [`road-u.ts`](../../packages/game/src/road-u.ts) (the position across the road from the mesh's texture U, a fallback and cross-check, ours), [`track-guide.ts`](../../packages/game/src/track-guide.ts) (driving line and the original's track frame) and [`physics-world.ts`](../../packages/game/src/physics-world.ts) (colliders).

## World

- **No global gravity.** Each car applies its own, as in the original, so it can follow banking, loops and corkscrews.
- **Road:** the cars touch the road's shape as the original does ([executable/road-contact.md](../executable/road-contact.md), `road-shape.ts`): the cross-section at the car from the profiles, swept along the track, with soft frictionless contacts solved as ODE's QuickStep would and applied as impulses before Rapier's step. The baked road mesh (`tracks/tNN/geo/fwd_<layout>.glb`) is also a static trimesh, with Rapier's internal-edge fix: the cars fall back on it where there's no shape (no profiles, jump pieces).
- **Scenery:** every shape of the files the track's `physics_resources.xml` names (boxes, capsules, spheres, convex hulls, and heightfields built as trimeshes), each treated as its file's kind; see [Scenery](#scenery) and [formats/physics.md](../formats/physics.md).
- Fixed 60 Hz steps (`Simulation`), up to 5 per frame. The car is drawn between its last two physics poses (`Vehicle.interpolatedPose`, with the step fraction `Simulation.advance` returns), so it moves smoothly at any display rate. The original has no fixed step (its tick is the frame), and two of its rules count ticks, not seconds. 1/60 s is our assumption until the original's frame rate is measured.

## Car

One dynamic rigid body per car. Each step, `Vehicle.update` gives the handling the body's pose and velocities, the four wheel rays and the track's frame; the handling returns a force, a torque and, sometimes, a velocity to set. The car faces −Z.

| Part                     | What it does                                                                                                                                                                                                                                                                                                                                                                                     | From                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Body                     | Mass `vehicle_mass` and the inertia of the box `physics_shape_box_*`. The shapes add no mass.                                                                                                                                                                                                                                                                                                    | the original                                                                      |
| Shapes                   | Two capsules along the car (`physics_shape_sphere_radius`, `_y_offset`), and two across its ends for the player's car: they touch the road's shape (Rapier's mesh only where there's none) and other cars. Two spheres of the same radius on the centre line touch the scenery only. No friction and no bounce: in the original a car slides on the road, and all grip is a force.               | the original; the length of the capsules across is ours                           |
| Wheel rays               | Four rays from the wheel anchors along the car's down axis, `suspension_length` + `wheel_rays_extra_length` long, against the road's shape (the mesh where there's none).                                                                                                                                                                                                                        | the original                                                                      |
| Position across the road | `u`, 0 to 2 around the road's cross-section, for every wheel hit and road contact: from the road's profiles at the car ([Road edges](#road-edges)), as the original takes it from its collision geom; the outline between two different profiles is ours. The handling uses it for the grind strip, the side of the road and the off-road timer.                                                 | the original's profiles, checked against the texture                              |
| Track frame              | The original's frame (point, direction, rolled up) at the car's distance along the driving line and some distance ahead (`TrackGuide.frameAt`). The distance stands in for the original's track follower.                                                                                                                                                                                        | the original's frame; the follower ours                                           |
| Forces                   | Gravity, suspension, downforce, brake, friction, steering, engine and gears, nose alignment, damping, side grip, drift, slide, track curvature and boost.                                                                                                                                                                                                                                        | the original: [executable/vehicle-handling.md](../executable/vehicle-handling.md) |
| Applying them            | A velocity the handling sets takes effect at once; the force and the torque act over the step, as in ODE.                                                                                                                                                                                                                                                                                        | the original                                                                      |
| Controls                 | The driver's `DriverControls`: one throttle axis (below zero it brakes, then reverses), steering, strafe and a boost request. The player's car fills them as the original's human driver does ([player-input.md](../executable/player-input.md)): throttle all or nothing, accelerate winning over brake; steering from the stick or ±1 from keys; the d-pad (Q/E) strafes; one boost per press. | the original                                                                      |
| Car model                | Drawn at the car's `magical_scale`, its origin `MODEL_DROP` (0.6 model units) below the body's centre. Each visible wheel drops to where its ray met the road, points where it's going (the front ones also turn with the steering below 5 m/s) and rolls by the distance travelled. See [After the step](../executable/vehicle-handling.md#after-the-step-0x004e1350).                          | the original; the wheels are updated every step for every car                     |
| Road edges               | The edge catch, the edge impact, the edge lock ("grind lock") and its exit; see [Road edges](#road-edges).                                                                                                                                                                                                                                                                                       | the original, on the profiles                                                     |
| Wrecks and respawn       | A car that falls out of the track, or whose scenery spheres touch wrecking scenery, is wrecked: no control and braked to a halt; 1.8 s later it is put back at rest above the driving line, behind where it was lost to give it a run-up, or past a jump's gap; see [Wrecks and respawn](#wrecks-and-respawn).                                                                                   | the original, but on the driving line rather than the road profile's centre       |

What to expect when driving, all of it from the original's rules and the game's values:

- The top speed isn't a setting. The car stops accelerating where the engine's pull falls to the friction, a little above the class's `max_speed_N`.
- The steering sets how fast the car turns, whatever its speed. The tyres hold a fixed sideways force, so at high speed a full turn asks for more than they have: the car **drifts**, and a drift that grows too wide becomes a **slide**.
- In a slide the car keeps going along the road whichever way it points, at a reduced speed, and turns slowly back in line. It ends when the nose is back in line, or when the car slows below `slide_min_speed`. The HUD shows `DRIFT` and `SLIDE`.
- Boosts come from a bar that fills at speed and from car-fu (below). The HUD shows how many are in hand.

Not there yet: speed-up pads (so a 270° trick in a jump earns nothing), the slipstream, the second body, and damage from scenery and obstacles. Car-fu, contacts between cars and the health are in [Boost, health and car-fu](#boost-health-and-car-fu).

Constants that aren't from the game are named where they are used: the spawn and wheel constants at the top of `vehicle.ts`, the terrain rule in `Vehicle.setTerrainContact`, and the fallbacks for missing keys in `handling/settings.ts`. Constants in `forces.ts` and `handling.ts` are the original's, from the executable.

## Driving line

`TrackGuide` samples the layout's spline path (see [formats/track-layout.md](../formats/track-layout.md)) by arc length into a closed polyline with the original's track frame (forward and rolled up) and lap distances. It provides spawn points, gravity when airborne, respawns, lap counting and the autopilot, and the original's frame at any distance (`frameAt`, through the piece and its fraction). Per-frame queries search a window around the previous result, so they stay cheap and don't jump to a crossing piece of track.

### Track up

The spline's up vector doesn't include all the road's banking: the original turns it about the track direction by the **roll** of the piece's profile keys, blended with a cosine ease between keys ([executable/track-frame.md](../executable/track-frame.md)). The guide, the handling's track frame (`trackUp`, gravity, curvature following, the jump attitude) and the respawn rules all use this rolled up since 2026-12-07. On all 18 layouts, the baked road's normal under the line is a median 1.3° from it (worst 17°, t06 long); the spline's own up was up to 90° off (corkscrews, Fuji's inverted stretch). Grounded wheels still use their ray normals: they are the road surface, not the frame.

Races start from grid slots behind distance 0 of the guide, the start/finish line (see [race-flow.md](race-flow.md)).

## Road edges

The original's edge code is described in [executable/road-edges.md](../executable/road-edges.md) and implemented in `handling/edge.ts`: the grind strip (`grind_u_min` < folded u < `grind_u_max`), the **edge catch** (a centre past an edge line is put back on it; past 10 the car is wrecked), the **edge impact** (moving towards its edge in the strip, a car bounces back at half its sideways speed, and above 60 loses 2.5 % of the excess speed a tick), the **edge lock** (a car that lands in the strip is held on a line 0.7 beyond the edge, sliding, until the throttle with the nose turned back to the road frees it) and the **exit push** for up to 1 s after. The HUD shows "GRIND" while a wheel or contact is in the strip on the ground (`VehicleState.grinding`, the original's grinding).

The edge code reads the road's cross-section from the profiles (`profile-section.ts`, [formats/track-profiles.md](../formats/track-profiles.md)); details and deviations in [In the prototype](../executable/road-edges.md#in-the-prototype):

- **Where the edges are.** Points 1 and 7 of the profiles of the two keys around the car, lerped by its place between them, in the original's track frame (x = row 0, the track's left): edge 1 is the right edge, edge 7 the left (swapped and mirrored on a piece driven backwards, as the original does). Every piece driven has keys, so every section has edges, tubes and half-pipes included (their edges are the top of the walls).
- **Where the car is across the road (u).** The profile's u at a wheel hit or contact: the point in the section's axes, then the nearest segment of the profile's outline (lerped between the two keys' profiles when they differ, ours). It runs 0 to 2 around the profile, 1 on the driving line. It equals 2 − the road texture's U on every layout (median difference 0.001); `RoadSurface` (`road-u.ts`) keeps the texture's U as a fallback for guides without profiles and as a cross-check in the data tests.

The off-road rule is on: a wheel or contact below u 0.15 for 0.4 s wrecks the car. Over a jump's gap (the guided jump) the edge code doesn't run. With the autopilot the edge code rarely acts (it keeps to the line); on the 18 layouts it wrecks five cars in all (once on t01 long, four times on t05's banked bends).

## Boost, health and car-fu

The original's bars and car-fu are described in [executable/boost-and-car-fu.md](../executable/boost-and-car-fu.md) and implemented in `handling/bars.ts`, `handling/carfu.ts` and `carfu-hits.ts`:

- **Bars.** The boost bar fills from speed (above 55), a shunt (0.1), the landing after a jack jump (0.1) and car-fu hits given; a fill of 1 becomes a boost, up to `boostbar_max_boosts`. Grinding drains it. The health starts at `healthbar_start_level`, regains 0.005 a second while racing, loses to hits, knocks between cars and the edge lock (each loss × the car's `strength_damage_multiply`), and at 0 the driver is destroyed: no controls but life support for half a wreck's countdown (0.9 s), then wrecked (cause `"health"`, 1.8 s). After a crushing hit both are shorter (0.25 s and 0.5 s), for that car's later wrecks too until the race restarts. Life support (L1) turns the bar's fill, or a boost, into health, and saves a destroyed car. A respawn restores the health.
- **Moves.** The shunt (square and circle) dashes sideways; the jack jumps (the right stick and R3) kick the car up at two or four wheels, the side ones also throw it sideways, and for 0.1 s after a jump there are no driving forces; the spin (cross) turns the car through half a turn; a boost press during a spin makes a hyperspin (a boost spent, 3 s of spinning); a boost press while rolling in the air after a jack jump makes a torpedo (a boost spent, a rolling flight 4 above the track that homes on the car ahead).
- **Hits.** When two cars touch, the moves they're making are scored against each other and the best one hits: the victim loses health and is stunned (no driving forces, braked, for 1 s or 3 s), spun or thrown; the attacker's bar fills. A car in the zone can't be hit. Without a hit, the car that closed less loses a little health.

Ours: the roof doesn't start the self-righting (our roof contacts also come from walls beside upright cars, and it left cars stuck), the righting aims at the road's normal instead of the track's up, and the targets come from lap distances. The two-car races were unchanged by all this (the 18 layouts gave the same results as before). The AI asks for car-fu since its alliance behaviour ([ai.md](ai.md)), only with a human near, so the two-car races of AI cars have none.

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
- **Put back** 1.8 s later, at rest, 0.6 above the road at one of the profile's slots (the centre, then ±0.35 and ±0.7 of the half-width, skipping one that a car up to 300 m behind is about to drive through), steering coming back over 3 s, and passing through other cars for 3 s. Where: the last point where the car was on road it may be put back on (banked at most 40°, climbing under 20°, falling under 60°, judged with the rolled track frame), moved back to leave 150 m before the next jump and 80 m before the next steep climb; a car lost in a jump's gap goes two car lengths into the landing piece.
- The off-edge rule (a wheel or contact at the very edge, u below 0.15, for 0.4 s) and the edge catch's limit (a correction over 10) wreck the car; see [Road edges](#road-edges). Not applied yet: damage.

## Validation

- The handling alone (`packages/game/test/handling.test.ts`, invented settings, a flat road and a simple integrator): it rests where the four springs carry the standard gravity, drives through the gears to a steady top speed, turns at the rate the steering sets and grips while the tyres can, slides when it lands sideways and recovers when it slows, and spends a boost.
- In the Rapier world (`vehicle.test.ts`, synthetic ground): the car settles at its computed height with the model and its wheels where the original puts them, turns its front wheels with the steering only at low speed, reaches a steady top speed in the last gear, brakes and reverses, steers the right way, and respawns after leaving the track.
- Road edges: `edge.test.ts` checks each edge function on its own (strip and u, the lock's start, spring and releases, the cooldown and exit push, the catch, the impact and bleed, the boost bar's cost); `profile-section.test.ts` builds the cross-section from a made-up profile (frame, edges, u, slots, the enclosed test) and, in the Rapier world: a car heading for the edge bounces back, a centre past the catch's limit is put back on it, a car landing in the strip is locked, held 0.7 inside the edge and freed by the throttle, without the spring going unstable, and two cars wrecked together are put back in different slots. On the game data (`track-drive.test.ts`), on all 18 layouts: the rolled up meets the baked road square, the profile edges lie on the road's edges, and the profile's u matches the texture's.
- Jumps, wrecks and scenery (`jump.test.ts`, `recovery.test.ts`, `scenery.test.ts`, synthetic): a fast car is carried over a gap and lands upright, a slow one falls and is put back past the gap; the road rules for a respawn point and the fallout timing; water lets a car through, `concrete` and `nohurt` stop it, plain scenery wrecks it.
- Data tests (`track-drive.test.ts`): on Thunderhead's short layout, the Mach 6 at full throttle under the autopilot stays on the road for 20 s, and completes a lap with the track's scenery. Guides for all 18 layouts are checked for closure and smoothness. A one-lap race of two cars from the grid on all 18 layouts with the road profiles must finish (see [race-flow.md](race-flow.md)).
- Visual: `pnpm web`, or headless with `PORT=5174 BUDGET=120000 tools/screenshot.sh out.png 't=t01&l=short&car=mach_6&go&at=800'` (software WebGL often doesn't get as far as drawing the car).

None of this says the car feels like the original: that needs the comparison in PCSX2.

## Next steps

1. Compare with the original in PCSX2: the frame rate, top speeds, how a drift and a slide start and end.
2. Confirm the road edge and the track frame in PCSX2; the along-track direction at the car's u (`+0x2b0`) with its roll correction.
3. The terrain across the road at Fuji and Skorost.
4. Speed-up pads and obstacles; the AI's car-fu (the alliance behaviour).
5. Confirm the car-fu moves and hits in PCSX2.

## Speed-up pads

The track layout's SPEEDUP items (`SRTrackAttachedObjectPhysicsSpeedup`), each a strip of about 90 m along the track in one of five lanes, are the pads (`packages/game/src/speedup-pads.ts`, `VehicleOptions.speedupPads`). A grounded car whose point is within `PAD_RADIUS` (2 m, ours: the original's touch test isn't read) of a strip's line gets `speedup_square_duration` seconds of the pad's push, renewed while it stays on: m · `speedup_square_acceleration` · f along the thrust direction and `speedup_extra_max_speed` more on the push's speed limit, as read in [executable/vehicle-handling.md](../executable/vehicle-handling.md#boost). The pads aren't drawn yet (their visual part, `SRTrackAttachedObjectVisualSpeedup`, isn't read).

The web app draws the pads on the layout being raced (`apps/web/src/pad-meshes.ts`) as glowing strips of chevrons lying on the road, turned by the track frame's up. That look is ours: how the original draws them (`SRTrackAttachedObjectVisualSpeedup`) is not read. `&nopads` hides them.
