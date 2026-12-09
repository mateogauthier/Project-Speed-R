# Road contact (`SRTrackSplineGeom`)

How the original's cars touch the road, read from `SLUS_218.12` (statically, not yet confirmed in PCSX2). The cars don't collide with the drawn road mesh. Each car has a custom ODE geom, `SRTrackSplineGeom`, and the geom is the road's cross-section at the car, swept along the track. The wheel rays and the car's capsules are tested against it, and a capsule's contacts are soft and frictionless. Implemented in [`packages/game/src/road-shape.ts`](../../packages/game/src/road-shape.ts), used by `vehicle.ts`.

## The tick

In the collision pass of each tick (`0x0043a3d0`, step 2 of [the physics tick](vehicle-handling.md#the-physics-tick)), for every car:

1. Each capsule is collided through ODE with the shape of the follower's piece (piece `+0x188`, category `0x20000`, `0x0045cc10`), and with the next or previous piece's near its ends, through the generic callback `0x0043ae70`. What that shape is isn't read: it's an ODE box (class 1) whose contact decider (`0x0045dd50`) can set the car's body-contact flag `+0x4aa`.
2. Each capsule is collided with the car's spline geom (`0x004730b0`), with the callback `0x00439a80`.
3. The four wheel rays are collided with the spline geom. Each fills the wheel's hit distance, ground normal (`+0xd + 4i` words) and `u` (`+0x5 + i`).

`0x004730b0` does nothing on a **jump piece** (piece `+0x132`). Otherwise it dispatches on the other geom's class: ray (5) to `0x004725b0`, sphere (0) to `0x00471f00` (not read), capsule (2) to `0x00472950`.

## The geom's cross-section (`0x004731a0`)

Rebuilt when the geom's place (piece `+0x14`, t `+0x1c`, direction `+0x18`) has changed:

- **Frame** (`+0x94`): the track frame at the place (`0x004693d0`), multiplied by a mirror in x when the piece's flag `+0x148` is 1, so the frame's x is the profile's x. Its inverse goes to `+0xd4`.
- **Outline** (`+0x114`, count `+0x11c`): LOD 0 of the main profiles of the two keys around t. The same profile is used as it is; two different ones are merged by `u` and lerped by the key fraction (`0x00448890`, `0x004488b0`; see [track-profiles.md](../formats/track-profiles.md#how-pieces-use-the-keys)).
- **Roof** (`+0x134`, count `+0x13c`): the keys' second profiles, built the same way, only when both keys have one; else none.
- **Frame ahead** (`+0x16c`): the frame 1.0 further along the track (`0x00464bb0` with the float at gp − 0x74cc), relative to this one. It's used to turn the normals (below).
- Two clip planes across the track (`+0x14c`, `+0x15c`, used when `+0x1ac` is set) start at ∓FLT_MAX, so they clip nothing; where `+0x1ac` gets set isn't read.

Each outline vertex is 48 bytes (position, normal, `u` at float 6). Both tests below use only the segments between vertex 3 and vertex n − 4: they leave out three vertices at each end, the underside and the outer walls. So only the top of the road (its kerbs and driving surface) and a tube's inside are solid.

## A wheel ray (`0x004725b0`, `0x00471820`)

- The ray's start and end go into the frame. Only their x and y count: the test is in the cross-section's plane.
- `0x00471820` crosses that 2D segment with each outline segment in range (both within their bounds, with a slack of 1e-6) and keeps the crossing nearest the start. Its normal is the segment's perpendicular, turned to face the ray's start. Its `u` is lerped along the segment.
- The roof is tested the same way, and the nearer hit of the two wins.
- Distance: √(dx² + dy² + (dy · dir_z / dir_y)²) in the frame, so the depth along the track grows with the ray's slope along the track.
- The normal is turned to follow the track (below) at the **ray's start**, then put in the world with the frame.

## A capsule (`0x00472950`, `0x004708d0`, `0x00472240`)

- The capsule's two axis ends (centre ± axis · length / 2) go into the frame.
- `0x004708d0` tests the 2D segment between their x and y against the outline's segments in range. Each capsule end keeps its best contact over all segments, so there are at most two per outline (and two more with the roof):
  - Where the 2D segment **crosses** an outline segment, the crossing is a contact for the nearer end. It is as deep as the radius, has the segment's perpendicular as its normal, and nothing beats it.
  - Otherwise the code projects each segment's ends onto the other segment. If any projection lands inside, every such pair (a point and its foot) is a candidate; if none does, one pair of ends is. A candidate counts when it is closer than the radius and no farther than the end's best so far.
  - Its normal is the pair's direction, signed to the outline segment's outer side (the left of the outline's direction: up on the road, down under a roof). Its depth is |distance along that normal − radius|. That gives radius − height for an axis above the surface, and radius + depth for one below it.
  - The contact's point is the outline's point. Its z is lerped along the capsule. Its `u` is lerped along the segment, by the squared fraction for a crossing.
  - When the two ends' x and y are exactly equal (`0x00471c30`), the nearest outline point within the radius gives one contact, copied to both ends with their own z, at depth radius − distance.
- `0x00472240` applies the clip planes, turns each contact's normal to follow the track (below) at the contact's point, and drops it if its depth falls below 0. It then puts the point and the normal in the world and passes the contact to the callback.

## Following the track (`0x00472470`)

For a local point p and normal n:

1. d = (frame ahead)·p − p, which is how p moves from this cross-section to the next one.
2. n becomes d × (n × d), normalised: the normal keeps only its part across the track's direction **at that point**.
3. The depth loses p.z · n.z, since the outline lies in the frame's plane and the point may be ahead of or behind it.

So the road is smooth along the track: on a crest, a dip or a banked turn, the normal leans with the road's curve where the contact is, instead of jumping at triangle seams.

## The contact (`0x00439a80`)

- The surface mode is 0x18: ODE's soft ERP and soft CFM flags. ERP is 0.3 (gp − 0x7f10 = `0x005ebe60`) and CFM 1e-6 (gp − 0x7f7c = `0x005ebdf4`).
- μ is 0: no friction.
- The joint is attached between the car's body and the static world.
- The contact is recorded for the handling (`0x004d3f10`, at most 8 a tick; [vehicle-handling.md](vehicle-handling.md)).
- An impact event fires when the speed into the road / 50 is over 0.35, after a cooldown (not implemented).

The world is stepped with QuickStep: 10 iterations, over-relaxation 1.3, contact surface layer 0.0001 ([vehicle-handling.md](vehicle-handling.md#world-set-up-0x0043ab00)).

## In the prototype

`road-shape.ts` follows the reading above, with these differences (all ours):

- **Blended outline.** Between two different profiles, the outline is `blendedOutline` from `profile-section.ts`: both profiles sampled at every vertex `u` of either. The original merges the vertex lists (nA + nB − 2 vertices), so the three vertices skipped at each end can differ there.
- **No crossing and no projection inside.** The fallback pair is the nearest pair of segment ends; the original picks it by a different measure.
- **Exactly aligned capsule.** A capsule whose ends share x and y goes through the general test (the projections), not a separate point test.
- **Applying the push.** Rapier can't take custom contacts, so `solveRoadContacts` solves the car's road contacts the way QuickStep solves soft contact rows. For each contact, an impulse λ ≥ 0 along the normal satisfies (J M⁻¹ Jᵀ + CFM/h) λ = min(ERP · max(depth − layer, 0)/h, 1 m/s) − J v. It is found by 10 projected Gauss–Seidel sweeps with over-relaxation 1.3, against the velocities the step's forces have just given (Rapier applies impulses at once). The impulse goes on the body before Rapier's step.
- **The push-out cap.** ODE's maximum correcting velocity is set to 1 m/s (`MAX_CORRECTING_SPEED`); the original leaves it unlimited (`0x0043ab00` sets offsets 0x3c, 0x40 and 0x48 of the world, not the cap at 0x44). Without it a capsule that lands 0.4 m deep was thrown out at 7 m/s, which launched the car after landings and slams; the contact still stops the car going further in.
- **Where there's no shape.** The capsules collide with the road mesh, and the wheel rays use it, wherever the shape is missing: a guide without profiles, or a jump piece. The original has no road contact on a jump piece apart from the piece shape above, which isn't read.
- **The piece shape.** Step 1 of the tick is left out: what the piece's box is isn't known.
- **Place.** The geom's place is the car's lap distance along the guide, moved along the track frame's direction by the car's offset from it (twice), so the section's plane goes through the car, as the original's follower projects the car onto the track. Our guide's distance runs about a metre off the frame's, and the depth correction (`0x00472470`) grows with the distance from the plane.

**Checks:**

- **Data test** (`track-drive.test.ts`, 2026-12-08): on all 18 layouts the shape meets the baked road wherever the mesh does, within 2–7 cm (median) and 0.58 m at worst.
- **Diagnostic** (autopilot Mach 6 on t01 short, t03, t05 and t06 long): the body's rocking against the track was 7–13°/s on flat road, 24–34°/s on gentle curves and about 65°/s on strong curves with the capsules on the mesh. With the shape it is 2–8°/s everywhere.
- **Capsule contact:** the capsules touch the road on 1–15% of steps, down from 20–55%.
- **Fuji short and medium** (the same diagnostic): on their steep climbs and dips the springs bottom out, and the rocking on curves is 12–16°/s (47–92°/s on the mesh).
- **Rough driving** (a scripted driver that weaves, strafes and boosts, on every short layout): with the cap, the remaining kicks of over 4 m/s are the contact stopping a car that slams into the road at 17 m/s (after landings), and crashes off the road's edge.
- **Kicks in play:** the web app's `telemetry` flag logs each step that changes the player's car's speed along the track's up by more than 1.5 m/s, with its parts (`Vehicle.telemetry`: the handling, the road shape's push, Rapier's step) and where it happened, to the console and `window.speedrKicks`. It also records the car's last 30 s (`TraceRecorder`, `trace.ts`): each tick's pose, controls, wheels, edge flags, gravity blend and the velocity change by stage, with a handling snapshot every second; F9 saves it as JSON.
