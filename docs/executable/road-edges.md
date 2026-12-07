# Road edges and grinding

How the original keeps cars at the road's edge, read from `SLUS_218.12`: where the edge is, the grind strip, the edge catch, edge impacts, and the edge lock ("grind lock") with its exit. Settings: the `grind_*`, `grindlock_*` and `edge_impact_*` keys of `vehicle_settings_<car>.xml` (offsets in [vehicle-handling.md](vehicle-handling.md#settings-in-the-car-object)). How the prototype implements it, and where it deviates, is in [In the prototype](#in-the-prototype); the adapter to our physics is in [../gameplay/vehicle-physics.md](../gameplay/vehicle-physics.md#road-edges).

## Status

Read statically on 2026-12-07 and implemented in `packages/game/src/handling/edge.ts` the same day; **nothing here is confirmed in PCSX2**. Each statement is marked **read** (seen in the cited function) or **deduced**. Formulas and descriptions are ours; settings values aren't copied. Constants written as numbers are the code's own (from the gp pool, `gp` = `0x005f3d70`, or the data section), not settings.

Objects and names: `car` is the handling object, `driver = car+0x750`, the ODE body is `car+0x754`, m = `vehicle_mass` (`+0x570`), `dt` is the tick length (the frame, see [vehicle-handling.md](vehicle-handling.md#the-tick-length)). Car axes, velocity and the track frame are as in [vehicle-handling.md](vehicle-handling.md#conventions). "Grounded" is the usual test: body contact `+0x4aa`, **or the edge lock `+0x48b`**, or a wheel on the ground. "Grounded on the previous tick" uses the previous tick's wheel flags (`+0x7a8`…`+0x7ab`) with the current `+0x4aa` and `+0x48b`.

## In short

- **The edge isn't measured on the road mesh.** Each tick the car interpolates two vertices (1 and 7) of the road's cross-section profile between the two key frames around it (`0x004dac50`). Those are the edges.
- **The position across the road, `u`,** comes from the road's collision geom (`SRTrackSplineGeom`) for every wheel ray and body contact. It runs 0 to 2 across the profile and is folded to the distance from the nearer edge (0 to 1). A wheel or contact with `grind_u_min` < folded u < `grind_u_max` is **in the grind strip**.
- Four things happen at the edge:
  1. **Edge catch** (`0x004df420`): a car whose centre is past an edge line is put back on it, and its outward speed and force are cancelled. A correction of more than 10 wrecks the car.
  2. **Edge impact** (`0x004dd830`): in the strip, a car moving towards its edge has its sideways speed turned into a bounce of half the size; above 60 the speed is also bled.
  3. **Edge lock** (`+0x48b`): a car that lands in the strip from the air is locked to the edge. A spring holds its centre on a line just beyond the edge vertex, levels it, forces a slide and costs health. Throttle, leaving the strip, low speed, distance and a few events release it.
  4. **Exit** (`0x004df0b0`): after most voluntary releases, a cooldown of up to 1 s pushes the car sideways with `grindlock_exit_grind_acc` and blocks a new lock.
- A fifth, smaller one sits at the end of the shunt function: the [side kick](#side-kick-0x004ddab0) takes a quarter off a fast sideways motion towards the edge when the car's average u is near either edge.
- **Feedback** (sparks, the grind sound, the boost bar's grinding cost and the tutorial's "Grinding" step) keys on the strip flag, not on the lock.
- Five grind settings have no reader outside the loader: `grind_powerbar_modifier`, `grind_critical_angle`, `grinding_rotation_acceleration`, `grind_friction_amount`, `grind_slowdown_factor` (read: searched across the whole export by offset). They look unused in the PS2 build.

## Order in the tick

Read. The handling update `0x004e23f0` first calls `0x004dc7d0`, then the state update `0x004da120`, then the forces, and the edge block comes last.

`0x004dc7d0`, in order:

1. `0x004dc500` (car axes, velocity), `0x004dc220` (track frame), `0x004dbbf0` (look-ahead; can [release the lock](#release-ahead-0x004dbbf0)), `0x004db7e0` ([wheels](#the-wheels-0x004db7e0)).
2. `+0x160`: the speed used for the engine (deduced). Grounded with no car-fu (`+0x490`), no slide (`+0x48e`) and `+0x53c` ≤ 0: the full speed `+0x15c`. Otherwise |velocity · track direction|.
3. `0x004db200` ([body contacts](#body-contacts-0x004db200)).
4. **Side flag** `+0x488` = (average unfolded u `+0x2bc` > 1), inverted on a piece driven backwards (piece `+0x148` == 1).
5. `0x004dac50` ([edge points](#the-edge-points-0x004dac50)).
6. Side vector `+0x298` = normalise(`+0x2b0` × ground normal `+0x280`).
7. `0x004db5e0` (jump progress), and `0x004dbfc0` every third call.

`0x004da120` then runs the [lock rules](#the-edge-lock), `0x004d9cd0` and the slide state `0x004d9130`.

## Where the car is across the road

### The wheels (`0x004db7e0`)

Read. Per wheel i (anchors as in [vehicle-handling.md](vehicle-handling.md#wheel-rays-0x004e1a70-0x004db7e0)), with d the hit distance `+0x4+4i` and u the wheel's u `+0x14+4i` (filled by the collision `0x0043a3d0`):

1. The on-ground flag is copied to the previous tick's (`+0x7a8+i`).
2. **Off the ground** (not 0 < d < `suspension_length`): strip flag `+0x7a0+i` = 0, and u is set to the largest float.
3. **On the ground:**
   1. The wheel's normal is added to the ground normal's sum.
   2. Folded uf = u, or 2 − u when u > 1.
   3. Strip flag = `grind_u_min` < uf < `grind_u_max` (both strict). If uf < 0.15, the off-road flag `+0x4ab` is set.
   4. The unfolded u and the world contact point are added to two sums.
   5. If uf < `grind_u_min`, the on-ground flag is cleared. **The wheel stays in the sums.**
4. After the four wheels:
   - ground normal `+0x280` = normalise(old value + the sum) (a smoothed average);
   - n = the number of on-ground flags still set. If n > 0: average u `+0x2bc` = Σu / n and average contact point `+0x28c` = Σpoints / n. Both sums include the wheels dropped in step 3.5, so the division is by fewer wheels than were added (read as written; a bug or not is open). With n = 0 both keep their old values;
   - strip flag `+0x48a` = any wheel's strip flag.

So a wheel past `grind_u_min` towards the edge is neither on the ground nor in the strip, and a wheel under 0.15 also starts the off-road timer (0.4 s wrecks the car, [jumps-and-respawn.md](jumps-and-respawn.md#wrecks)).

### Body contacts (`0x004db200`)

Read. The road's contact callback adds up to **8** body contacts per tick (`0x004d3f10`: u at `+0x78+4k`, point `+0x98+12k`, normal `+0xf8+12k`, count `+0x158`; a ninth is dropped). Who calls `0x004d3f10` is known only as a pointer. `0x004db200`:

1. Clears `+0x48d` and the roof flag `+0x4a7`. With no wheel on the ground and some contacts, the average point `+0x28c` is zeroed.
2. For each contact k:
   - its unfolded u is added to a sum;
   - its point, in body axes, is classed against the capsules (r = `physics_shape_sphere_radius`, y0 = `physics_shape_sphere_y_offset`, L = `physics_shape_box_length`): **above** if y > y0 + 0.8r, below if y < y0 − 0.8r, then rear or front past ±(L − r)/2, otherwise side. Only "above" is used: it sets the roof flag;
   - with no wheel on the ground, its normal is added to the ground normal and its point to `+0x28c`;
   - folded u in the strip sets `+0x48a` and `+0x48d`; folded u < 0.15 sets `+0x4ab`.
3. With m > 0 contacts: no wheel on the ground: `+0x2bc` = Σu / m, the normal is normalised and `+0x28c` /= m. Otherwise `+0x2bc` = (`+0x2bc` · n + Σu) / (n + m), the wheels' and contacts' u together.

Deduced: `+0x48d` marks "in the strip through the body"; downforce also runs in the state `+0x48d` without a roof contact ([vehicle-handling.md](vehicle-handling.md#downforce-0x004df890)).

### What `u` is

Read: u is a parameter of the profile's points (the 0x30-byte points, parameter at `+0x18`; `0x0046e140` interpolates a point from it). Deduced: it is the same 0-to-2 coordinate around the closed profile as the road texture's U ([formats/trk.md](../formats/trk.md#uv-mapping): 0.25 to 1.75 is the driving surface), which fits the 0.15 off-road limit.

Checked on the baked road meshes of all 18 layouts (2026-12-07, `track-drive.test.ts`): the texture U (the exported value ÷ 0.5) is 1.00 on the driving line and 0.19 (folded) on the road surface 0.1 m inside each measured edge; the measured edge point itself lies on the outer slope, at about 0.14. The grind strip of the shipped settings then covers roughly the outer 0.05 to 0.9 m of the road. **But the texture runs the other way from what the edge code needs**: on pieces driven forwards, U is below 1 on the left of the driving direction on 96–100 % of the samples (one layout, t03 medium, 90 %), and above 1 on pieces driven backwards. The catch, the impact, the lock target and the exit push all agree only if u is below 1 on the side of profile vertex 1, the +x side of the track frame, which is the track's right (`direction × up` in these right-handed coordinates). So either the texture is mirrored against the profile's u, or row 0 of the frame is the track's left, and the second makes the catch's limits cross (every car would be caught). Deduced: **profile u = 2 − texture U**. The backwards-piece inversion of the side flag then puts the side flag clear on the right on every piece, as the catch needs.

## The edge points (`0x004dac50`)

Read.

- **Key frames** (`0x00465120`): a piece holds a list of key frames, each with a parameter t (`+0x4`), a profile (`+0x8`), a flag (`+0xc`) and a twist (`+0x10`). For the car's parameter (1 − t on a backwards piece) it finds the key frames A and B around it on the car's spline; key frames of spline 0 also count at the start or end of a split piece.
- **Edges**: with s = the car's position between A.t and B.t (0 to 1), edge 1 `+0x2c0` = lerp(A.vertex[1], B.vertex[1], s) and edge 7 `+0x2cc` = lerp(A.vertex[7], B.vertex[7], s), from a 12-byte vector array of each profile (`0x0046e280`). On a backwards piece the two are swapped and their x negated. They are in the cross-section's own axes (deduced): x across, y up, z along the track.
- **Direction at the car's u** `+0x2b0`: when A ≠ B and the car is grounded, it is the direction from the profile point at u (`+0x2bc`) on A to the point a tenth of the way towards the same u on B (moved along by the spline length times the t difference), turned about the track direction when the twists differ, and put in world axes by the track frame. Then, whenever A ≠ B, it is averaged with the track direction one tick ahead. With A == B it is the track direction. This direction feeds the side vector `+0x298` used by the impact and the slide forces.
- The track frame `+0x200` (rows at `+0x200`, `+0x210`, `+0x220`, origin `+0x230`) maps cross-section axes to the world. Whether row 0 is the track's right or left isn't read.
- The edge points are **not** reset by the reset `0x004d73b0`.

## Edge catch (`0x004df420`)

Read. Runs when the car isn't locked and the edges are armed (`+0x49c`), and `+0x48c` is clear (it always is, see [flags](#flags)).

1. f = gravity up `+0x46c` · track up. The gravity up is (0, 1, 0) + a · (track up − (0, 1, 0)) from the gravity function `0x004e0a70` (read there). **If f < 0.7, nothing happens.** So the catch works only where gravity has turned towards the track's down.
2. n = normalise(track direction × track up): across the track, in the road's plane. Deduced: to the right for a car facing −Z.
3. s = n · (car position − track point): how far the car's **centre** is across the road.
4. Limits, with G = 0.35 and R the track frame's rotation: hi = n · R(edge 1 + (G, 0, 0)) − G and lo = n · R(edge 7 − (G, 0, 0)) + G. Deduced: if row 0 of R is n, hi and lo are simply the x of edge 1 and edge 7 and the margins cancel; if it is −n they move 2G inwards.
5. The caught flag `+0x4a9` = s > hi or s < lo. It is cleared and set only here, after the f gate (and at reset, `0x004d73b0`): on a tick where the catch doesn't run, or stops at f < 0.7, the flag keeps its last value. Curvature following (`0x004e0ff0`) does nothing while it is set; it runs before the edge block, so it sees the flag from the catch's last run.
6. When caught: target = hi if s > 0, else lo; d = target − s; continue only if s · d < 0 (the centre is past the limit on its own side).
   - If |d| > 10 and the driver isn't in state 10 or 11, the driver goes to **state 0: the car is wrecked**. The rest still runs.
   - vn = velocity · n. A sign test F = f · (k · d − 2c · vn · √(k / m)), with k = `grind_edgecatch_wall_strength` and c = `grind_edgecatch_damping`. F is never applied; only its sign is used.
   - If −f · (accumulated force · n) has the sign of F, that much is added along n: the outward part of the forces so far is cancelled (scaled by f).
   - If −f · m · vn / dt has the sign of F, it is added along n: the outward velocity is cancelled over the tick (scaled by f).
   - **The body is moved** to the car's position + d · n: back onto the limit, at once, whatever f is.

Deduced: outward motion is always cancelled; inward motion is cancelled only when it is fast compared with the distance (|vn| > |d| · √(k · m) / (2c)). There is no spring force: the wall is a position clamp, and the two settings only shape the sign gate. The units of the gate look inconsistent (√(k/m) where a damper would use √(k·m)).

## Edge impact (`0x004dd830`) and the speed bleed

Read. Runs when not locked, armed, **in the strip** (`+0x48a`) and **outside the cooldown** (`+0x495`).

1. Return 0 if not armed, in the hit state (`+0x486`), or slower than 2.
2. us = side vector `+0x298` · (velocity + dt · accumulated force / m): the sideways speed after this tick.
3. Continue only if the car moves towards its own half's edge: (side flag set and us < 0) or (side flag clear and us ≥ 0). Which physical side that is is deduced only.
4. Add −1.5 · m · us / dt along the side vector. Deduced: the sideways speed becomes about −0.5 · us, a bounce.
5. Store the impact: `+0x928` = 1 (cleared each tick by `0x004e1a70`, read by `0x0047b290`) and `+0x92c` = |us|.
6. If |us| > `edge_impact_min_impact_vel`: add (m / dt) · `edge_impact_decceleration` · velocity (deduced: the speed is scaled by 1 + the setting; it has no effect with the shipped vehicle files), and, for a driver with the sound bit (`driver+0x4b2` bit 0) faster than 20 (`driver+0x78`), play `Game/Impact` at the car.
7. Return 1; the caller zeroes `+0x4e0` (no reader found).

Then, in the strip outside the cooldown **whatever the impact returned**: if speed ≥ 60, add m · (−0.025 · (speed − 60)) / dt along the direction of motion. Deduced: 2.5 % of the speed above 60 is lost per tick, so the bleed depends on the frame rate.

There is no minimum sideways speed for the bounce, only the speed-2 gate; `edge_impact_min_impact_vel` gates only the deceleration and the sound.

## Side kick (`0x004ddab0`)

Read. The tail of the shunt function, which runs on the normal handling path right after the strafe (not in the hit state, outside car-fu states), with or without any car-fu input. Its first part (the shunt itself, started by car-fu) isn't read here.

1. Nothing if the flag `+0x4a4` (not identified) is set, if in the hit state `+0x486` (the caller already excludes it), or if not grounded (the lock counts).
2. Nothing if the average unfolded u `+0x2bc` lies in [0.47, 1.53] (`0x005ebfd0`, `0x005ebfd4`): only a car whose wheels and contacts average near either edge is concerned.
3. us = side vector `+0x298` · velocity (no accumulated force, unlike the impact). Continue only if |us| > 30 and the car moves towards its own half's edge (side flag `+0x488` == (us < 0), the impact's test).
4. Add −0.25 · m · us / dt along the side vector. Deduced: a quarter of the sideways speed is taken off in the tick, a second, weaker edge bounce for fast sideways hits that needs neither the strip nor the edges to be armed.

The same function also clears the lock `+0x48b` on every tick a shunt runs (its timer `+0x538` > 0).

## The edge lock

### Flags

| Field              | Meaning                                  | Writers (read)                                                                                                                                       |
| ------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `+0x48a`           | in the strip                             | `0x004db7e0` each tick, `0x004db200`                                                                                                                 |
| `+0x48b`           | locked to the edge                       | see below                                                                                                                                            |
| `+0x488`           | side: average u > 1, inverted backwards  | `0x004dc7d0`                                                                                                                                         |
| `+0x49c`           | edges armed (catch, impact, lock spring) | reset sets it; `0x004d8930` clears it when the car is in the strip or locked; `0x004da120` sets it again when grounded and out of the strip          |
| `+0x495`, `+0x54c` | cooldown after a release, and its timer  | set by the throttle releases in `0x004d9130`, by `0x004dbbf0` and by `0x004d7eb0`; cleared by `0x004d9cd0`                                           |
| `+0x4c0`           | time out of the strip                    | `0x004d9cd0`                                                                                                                                         |
| `+0x486`, `+0x4c8` | hit state and its timer (deduced name)   | `0x004d8930` sets it with 1 s (player, `driver+0x4b0` bit `0x40`) or 3 s (others); `0x004da120` counts down                                          |
| `+0x48c`           | skips the edge catch                     | `0x004d9cd0` sets it while locked and clears it in the same call whenever grounded, and a lock counts as grounded: **it always ends at 0** (deduced) |
| `+0x48e`           | sliding                                  | many                                                                                                                                                 |

`0x004d8930` (callers in `0x003e6660`…`0x003e6d70`, not identified) also zeroes the boost level `+0x41c` and some car-fu state, and clears the lock if the car was in the strip or locked.

### Engage

Read (`0x004d9cd0`, `0x004da120`).

- **From the air**: no cooldown (as it stood before this tick's timer update), in the strip, and on the previous tick no wheel on the ground, no body contact and no lock. There is no speed, angle or "wheel now on the ground" condition, but the strip flag comes only from grounded wheels or body contacts, so in practice the car has just touched the strip. Deduced: **a car that drives into the strip on its wheels is never locked; one that lands in it is.**
- **Forced**: in the hit state and in the strip, the lock is set every tick, ignoring the cooldown; the player's hit state then ends at once. Since `0x004d8930` disarms the edges in the strip, a forced lock usually runs **without the spring** (below).

### While locked

Read, unless marked.

- The car is **sliding** (`0x004d9cd0` sets it every tick), and counts as grounded everywhere: no fake gravity, no downforce (`0x004df890` skips a locked car), no strafe, no speed-based boost gain, no edge catch and no edge impact.
- The slide state's wide window is rewritten (`0x004d9130`): from the track direction a quarter turn towards the look-ahead target's side, stretched to the target if it lies beyond. So the "nose aligned" test passes for any heading between the track and the target's side.
- **The spring** (`0x004e23f0`, only when armed):
  1. Target in cross-section axes: edge 1 + (0.7, 0, 0) when the side flag is clear, edge 7 − (0.7, 0, 0) when set; its y is raised by `physics_shape_sphere_radius` − `physics_shape_sphere_y_offset` (the capsules' rest height, deduced). It is put in the world with the full track frame.
  2. D = target − position; vd = velocity · D (D not yet normalised); L = |D|; D̂ = D / L.
  3. **Released** if L > 10, else if speed < 2 · `grind_min_speed`. Neither starts the cooldown.
  4. Otherwise a force (20000 · L − 2 · √(20000 / m) · vd) · D̂. The stiffness isn't multiplied by the mass and the damping uses the unnormalised D (read as written; whether this exact form runs is open).
  5. Levelling torques (deduced to be springs): about local Z, 5000 · asin(left · track up) + 4 · √(5000 / I_roll) · (ω · forward); about local X, 5000 · (−asin(forward · track up)) + 4 · √(5000 / I_pitch) · (ω · left), with the inertias I at `+0x8e8` and `+0x8f0` (the code divides by I and multiplies by it again, which cancels).
  6. **Health**: −0.02 · dt per tick through `0x004e4df0`, which multiplies a loss by `strength_damage_multiply` and does nothing in driver states 10 and 11.
- Deduced: whether the target 0.7 beyond the edge vertex is outside or inside the road depends on the frame's handedness. Under the reading that row 0 is n, edge 1 is on the +n side, the side flag is clear for u < 1 there, the target is 0.7 outward of edge 1, and the exit push points back inwards: everything agrees. This is the reading the prototype should start from.

### Release

Read. The lock is cleared by:

| Rule                                                                                                       | Where        | Cooldown |
| ---------------------------------------------------------------------------------------------------------- | ------------ | -------- |
| throttle > 0 with the nose in the wide window (also with the throttle-release slide exit or a boost start) | `0x004d9130` | yes      |
| 0.3 s out of the strip                                                                                     | `0x004d9cd0` | no       |
| car up · track up < 0.6 (about 53°)                                                                        | `0x004d9cd0` | no       |
| car-fu (`+0x490`) or torpedo (`+0x4a3`)                                                                    | `0x004d9cd0` | no       |
| spring distance > 10, or speed < 2 · `grind_min_speed`                                                     | `0x004e23f0` | no       |
| [ahead, at key frames with the `+0xc` flag](#release-ahead-0x004dbbf0)                                     | `0x004dbbf0` | yes      |
| the car becoming a car-fu victim (tail toss, hyperspin; deduced)                                           | `0x004d7eb0` | yes      |
| the hit state starting in the strip or locked                                                              | `0x004d8930` | no       |
| the player's `cheat_monsta_trucks` (every tick)                                                            | `0x004e23f0` | no       |
| a shunt running (`+0x538` > 0)                                                                             | `0x004ddab0` | no       |

The throttle release in `0x004d9130`, in order: inside the wide window, (a) if the throttle was released and pressed again, or a boost started: the slide ends, and a lock without the hit state is released with the cooldown; (b) then, if the throttle is > 0 and the car is still locked: released with the cooldown, slide ended, even in the hit state. Deduced: **pressing the throttle with the nose roughly along the track ends a grind**; holding it from the landing ends it on the first tick the nose is inside the window.

### Release ahead (`0x004dbbf0`)

Read. While the car is within `trackalign_max_distance` of the track and moving forward along it, after the look-ahead target is found: if locked and both key frames around the target have the flag `+0xc` set, the lock is released with the cooldown and the exit push is applied twice at once. Deduced: the flag marks an enclosed section (a tube or tunnel; it is also read by a sound global in `0x004bd420` and a state byte in `0x004e38f0`), so a grind ends before one.

### Cooldown and the exit push (`0x004df0b0`)

Read.

- During the cooldown no normal lock starts, the edge impact and the speed bleed are skipped, and sliding is cleared each tick (`0x004d9cd0`).
- It ends after 1 s (`+0x54c` > 1), or as soon as three or more wheels are on the ground out of the strip.
- Every tick of it, on the normal handling path (not in the hit state), `0x004df0b0` adds the force `grindlock_exit_grind_acc` · m · p with p = track up × track direction (the track's left, [vehicle-handling.md](vehicle-handling.md#track-frame-0x004dc220-0x004dac50-0x004dbbf0)), negated when the side flag is set. p isn't normalised (deduced: about unit length).

### Lifecycle

Deduced from the above: drive along the road, jump or fall onto the strip → locked; the spring holds the car on a line just past the edge vertex, level, sliding, losing health slowly; steer the nose along the track and press the throttle → released, pushed back towards the road for up to a second; or slow down, leave the strip, get knocked off, or reach an enclosed section.

## Feedback

Read, meanings partly deduced.

- **Boost bar cost** (`0x004e1350`, after the step): for each wheel on the ground and in the strip (hit distance ≤ 1000), operation 4 of the bar (`0x004e4a50`) with dt · f, f = clamp(speed / `max_speed_<class>`, 0, 1). Operation 4 acts only in driver state 2 (deduced: racing) and **adds −dt · f · `boostbar_max_grinding_damage`** to the fill, clamped to [0, `boostbar_max_level`]. So grinding drains the boost fill, up to four times over with four wheels in the strip (if the setting is positive; not checked). `grind_powerbar_modifier` isn't used.
- **Sparks**: the same wheels start sparks at their contact point with strength f; body contacts start sparks of strength 1 when fewer than two wheels are down or the contact's normal speed is over 5.
- **Sound** (`0x004bd420`, player only): `Game/Scrape_001` plays while (roof contact `+0x4a7` or in the strip) and faster than 20; `Game/Impact` on an edge impact (above).
- **Tutorial "Grinding"** (`0x00477da0`, `0x00477bf0`): counts the time with the player's strip flag set; a stretch longer than `min_grind_time` (config key) is a success, within `time_limit`. Deduced: in the game's own terms, **grinding is being in the strip**; the lock is the "grind lock".

## Settings

| Setting                                                                                                                               | Used by                    | How                                               |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------- |
| `grind_u_min`, `grind_u_max`                                                                                                          | `0x004db7e0`, `0x004db200` | the strip in folded u; below the min, no ground   |
| `grind_min_speed` (× `magical_scale`)                                                                                                 | `0x004e23f0`               | lock released below twice this                    |
| `grind_edgecatch_wall_strength`, `grind_edgecatch_damping`                                                                            | `0x004df420`               | sign gate of the catch only                       |
| `grindlock_exit_grind_acc`                                                                                                            | `0x004df0b0`               | sideways acceleration during the cooldown         |
| `edge_impact_min_impact_vel`, `edge_impact_decceleration`                                                                             | `0x004dd830`               | gate and size of the speed change on an impact    |
| `boostbar_max_grinding_damage`                                                                                                        | `0x004e4a50` op 4          | boost fill lost per second per wheel in the strip |
| `strength_damage_multiply`                                                                                                            | `0x004e4df0`               | multiplies the lock's health loss                 |
| `grind_powerbar_modifier`, `grind_critical_angle`, `grinding_rotation_acceleration`, `grind_friction_amount`, `grind_slowdown_factor` | none (loader only)         | unused                                            |

## Read and deduced

- **Read**: every formula, comparison, constant, offset and call order above; the writers of the flags in the table; the gravity-up source of f; the writers of `+0x4a9` (only `0x004df420` and the reset).
- **Deduced**: the side each edge vertex is on and the direction of n, the exit push and the lock target (the [consistent reading](#while-locked)); u as the texture's U; `+0x486` as a hit state, `+0x64` of the bar as health, driver states 2 (racing), 0 (wreck); the key-frame flag `+0xc` as an enclosed section; the twist's units; the 2.5 %-per-tick bleed; the impact as a half-size bounce; that the catch's sign gate has odd units.

## In the prototype

Implemented in `packages/game/src/handling/edge.ts` (2026-12-07), one function per original function, run in the original's order inside `Handling.update`: `releaseAhead` (`0x004dbbf0`, inside the look-ahead, before the wheels, so its pushes use the previous tick's side flag), `readWheels` (`0x004db7e0`), `readContacts` (`0x004db200`), `readEdges` (side flag and edge points), `hitStateAndArming` and `lockState` (`0x004da120`, `0x004d9cd0`), the lock's changes to the slide state (`0x004d9130`, in `handling.ts`), `exitPush` (`0x004df0b0`), `sideKick` (`0x004ddab0`'s tail, after the strafe), and `edgeBlock` last: `edgeCatch` (`0x004df420`), `edgeImpact` (`0x004dd830`), `speedBleed` and `lockSpring` (`0x004e23f0`). The caught flag (`edgeCaught`) keeps its value between the catch's runs and switches curvature following off, as `+0x4a9` does. `grindingBoostCost` (`0x004e1350`) runs after the physics step. The flags that count as grounded include the lock everywhere the original's do (gravity's fake term, downforce, strafe, boost fill from speed). Tests: `edge.test.ts` (the functions on their own), `road-edges.test.ts` (in the Rapier world: impact, catch, a lock held and freed by the throttle), `track-drive.test.ts` (u on the game data).

What we substitute, because the data isn't decoded (all named constants or functions of ours):

| Original                                                | Ours                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| u from `SRTrackSplineGeom` for each ray and contact     | `RoadSurface` (`road-u.ts`): the triangle under the point in a grid of the road mesh (Rapier 0.12's ray hits carry no triangle), and its texture U interpolated and mirrored (`profileU`). Contacts use the road's contact point, searched up to 0.5 m. Without texture coordinates (synthetic roads in tests), u is linear between the measured edges, `MEASURED_EDGE_U` = 0.19 at each (`sectionU`), inverted on backwards pieces.                                 |
| Profile vertices 1 and 7 between two key frames         | The edges measured on the road mesh (`measureRoadEdges`), interpolated between guide samples, in a frame whose x is `forward × measured road normal` (`crossSection`): vertex 1 the right edge, vertex 7 the left. A side has no edge where it isn't measured, lies closer than 4 m to the line (so the road is always at least 8 m wide), or jumps more than 2 m between samples (`MAX_EDGE_STEP`); without its edge, a side has no catch limit and no lock target. |
| The catch's n and the frame `+0x200` are one frame      | Both come from the cross-section (its x and origin). The rest of the handling keeps the spline's up as the track up, so using it for n would compare positions across two frames that differ by up to 50–70° in corkscrews.                                                                                                                                                                                                                                          |
| Key-frame flag `+0xc` ahead (`0x004dbbf0`)              | `ENCLOSED_AHEAD`: the look-ahead sample has road under the line and no measured edge on either side (`enclosedAt`): tubes and corkscrews.                                                                                                                                                                                                                                                                                                                            |
| The direction at the car's u (`+0x2b0`), with the twist | The track's direction (what the original uses when one key frame covers the car).                                                                                                                                                                                                                                                                                                                                                                                    |
| Health (`0x004e4df0`)                                   | `HandlingState.health`, from 1, read by nothing yet.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Driver states 2, 10, 11; the hit state's callers        | Racing = not wrecked, for the boost bar's cost; no states 10 and 11; `startHitState` exists but nothing calls it (the race events `0x003e6660`… aren't read). Not modelled: the boost-start release (`+0x4a5`), the car-fu and torpedo releases (`0x004d9cd0`), the car-fu-victim release (`0x004d7eb0`), the shunt's (`0x004ddab0`, `+0x538`), the `cheat_monsta_trucks` release (`0x004e23f0`), and the side kick's `+0x4a4` gate (taken as clear).                |
| Sparks, `Game/Scrape_001`, `Game/Impact`, tutorial      | Not built; `VehicleState.grinding` (in the strip and grounded), `edgeLocked` and `edgeImpact` are there for them. The HUD's "GRIND" uses `grinding`.                                                                                                                                                                                                                                                                                                                 |
| The roof flag `+0x4a7`                                  | Computed from the road contacts (`readContacts`), used by downforce. The respawn's roof test (`Recovery`) still uses every contact of the capsules, other cars included.                                                                                                                                                                                                                                                                                             |

Everything else follows the page as read, including what looks odd (the average u divided by fewer wheels than were summed, the catch's sign gate, the spring's stiffness not scaled by the mass, per-tick bleed and bounce). The off-road timer is on: 0.4 s with a wheel or contact below u 0.15 wrecks the car (`Recovery`, cause `edge`); a catch over 10 wrecks it at once (cause `edge-catch`).

Measured with the two-car races on all 18 layouts (autopilot, `mach_6`): all 36 cars finish (Onuris medium included, which never did before), with 51 respawns in all (107 before, with our earlier guess). 35 of them are one car on Fuji long (t03): it falls out of the inverted stretch near 16,560 m, and the respawn puts it back at 16,635 m at rest on a section banked almost vertical, where it slides off again (the off-road timer) several times before it gets through. That spot is chaotic, not caused by the edge code: with the edge code as it stood before the side kick, the caught flag and the look-ahead order, moving one car 1–10 mm sideways at the start gives the same loop in 5 of 6 runs (one car didn't finish). An earlier run without those changes had 6 respawns. The autopilot keeps to the line, so the edge code rarely acts: on t04 long, 47 impact ticks and 117 catch ticks in 37,642 car-ticks, and no lock. The lock is exercised by the Rapier test.

## Open questions

- **Handedness of the track frame** `+0x200`: is row 0 the track's right (n)? Which physical edge is profile vertex 1? The prototype takes row 0 as the right and the texture as mirrored against u ([What u is](#what-u-is)); confirm in PCSX2 (which side a grind locks to, and where the exit push goes). Why up to 10 % of a layout's samples have the texture the other way round is open.
- **The profiles** (`profile_dictionary.xds`, not decoded): the 12-byte vertex array (edges at 1 and 7) and the 0x30-byte points with the u parameter; the ray test skips the first three and last three points (walls or skirts?). And the key frames' flag `+0xc` and twist `+0x10`.
- Which key frame `0x00465120` starts from when none lies at or after the query (first or last).
- The bias in `0x004db7e0`: wheels past `grind_u_min` count in the sums but not in the count. The prototype copies it.
- The contact callback `0x00439a80` (not defined in Ghidra): its closing-speed term after `0x004d3f10`; which car shapes make road contacts; who calls `0x004d3f10`; whether `+0x158` is cleared each tick.
- The wheel ray's default distance: 1,000,000 ([vehicle-handling.md](vehicle-handling.md#wheel-rays-0x004e1a70-0x004db7e0)) or the largest float as `0x0043a3d0` starts it.
- When `+0x4aa` is set relative to the lock test (world step, `0x004bda60`, `0x004e23f0`): can a body contact ever block the engagement?
- `+0x48c` is always 0 as read: a leftover, or a writer the export misses?
- The lock spring's literal form (stiffness not scaled by mass, damping on the unnormalised offset): confirm by recording the force in PCSX2.
- Can a locked car's wheels or contacts reach folded u < 0.15, which would start the off-road wreck timer? The timer isn't gated by the lock.
- `+0x53c`, `+0x54c`'s other users, `+0x2d8`, `+0x2e0`, `+0x4e0`, `+0x92c`'s reader, `driver+0x78`, `driver+0x4b2` bit 0, driver states 10 and 11, and the bar's `+0x80`.
- Who else clears `+0x49c` (`0x004dd830`, `0x004ddab0`, `0x004b8bb0`, `0x004bed10`, `0x0042cf40`, `0x004f1c10` reference it), and which race events call `0x004d8930`.
- Is `boostbar_max_grinding_damage` positive, and is `boostbar_max_level` 1 (a fill of 1 becomes a boost)?
- In PCSX2: a landing in the strip locks and a drive-in doesn't; the throttle releases; the 1 s cooldown and the push; the impact bounce; the catch's snap and the wreck past 10; the frame rate (the bleed and the impact are per tick).
