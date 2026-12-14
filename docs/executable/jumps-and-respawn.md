# Guided jumps, wrecks and respawn

Read statically on 2026-12-06; **nothing here is confirmed in PCSX2**. Each statement is marked **read** (seen in the cited function) or **deduced**. Formulas and descriptions are ours; settings values aren't copied.

Objects: `car` is the handling object, `driver = car+0x750`, the driver's track follower is `driver+0x19c`, and `driver+0x80` is a per-driver track position (piece `+0x40`, spline `+0x44`, parameter `+0x48`). `dt` is the tick length.

`+0x494` means two different things: on the car it is the guided-jump flag (a byte); on the driver it is a float, the lap distance (written every tick by `0x004bce70`, set to −1 by `0x004be770` and the driver's constructor `0x004c0780`, read by the lap counter `0x004d03b0`). The car-side users of the jump flag are `0x004d98f0`, `0x004db5e0`, `0x004dc220`, `0x004e0450`, `0x004e23f0` and `0x004bbf90`.

## Guided jumps

### The jump piece

- **Read** (`0x004fb150`, the track loader, and `0x00465b80`): byte 81 of a layout piece in `tNN.xds` marks a **jump piece** (see [formats/track-layout.md](../formats/track-layout.md#piece-100-bytes)). The loader stores it on the runtime piece (`+0x132`). Byte 80 goes to `+0x131`; bytes 82 and 83 go to the piece's constructor `0x0046b410`. None of the three is identified.
- **Read** (`0x00465b80`), once at load: a jump piece drops two objects it holds (`+0x180`, `+0x184`; deduced: its road surface, since jump pieces are gaps) and samples its first spline at t = 0, 0.05, …, 1 for the **highest point**: apex position `+0x134` and apex parameter `+0x140`.
- So **the jump's path is the jump piece's own spline**, which spans the gap (deduced). The car is on a jump piece when its follower's current piece (`car+0x1d0`) is one.
- A piece driven backwards (`+0x148`) is sampled at 1 − t, with the tangent negated (read, `0x0046a520`, `0x0046a640`).

### Start (`0x004d98f0`)

Called every tick from the state update `0x004da120`. **Read.** On a jump piece, not already jumping, and with the "refused" latch `+0x49d` clear:

1. If the car's direction of motion · track direction < **0.6** (`0x005ebe04`): no jump; the latch is set.
2. Records the jump: piece, spline, elapsed time t = 0, progress p = 0, **take-off speed v0** = the car's speed, the start, apex and end heights, the apex parameter, and the spline's **length L**.
3. **Minimum speed** vmin = min(0.4 · L, 60) (`0x005ebf18` = 0.4).
4. **Duration** T = L / ((v0 + √(v0² − 2kL)) / 2), the time to cover L while slowing down at k = `friction_linear_friction_factor`. There is no guard for v0² < 2kL. The code also scales the time before and after the apex for a car at or under vmin (by 0.1, `0x005ebe3c`), but such a car is then refused (step 5), so a jump that starts always takes plain T.
5. A car at or under vmin: no jump; the latch is set.
6. Otherwise the jump starts: the previous up is set to the track's up, **`car+0x494` = 1**, and the first progress step runs.

At the end of every call, a car on the ground (body contact, edge lock or any wheel) has the latch cleared; `0x004db5e0` also clears it off jump pieces. While the latch is set, curvature following is skipped (`0x004e23f0`) and gravity is plain world down (deduced: a refused jump is a free fall until landing).

### During

With `car+0x494` set, the handling update (`0x004e23f0`) runs `0x004e0450`, `0x004e0230` and `0x004dfa80` and **nothing else**: no gravity, engine, steering, friction or edge code (read). The car's motion is prescribed.

- **Progress** (`0x004db5e0`, read): t += dt; p += |velocity| · dt / L, kept in [0, 1]. The path is sampled at p: point P, unit tangent D (flipped on a reversed piece) and the piece's up U from its orientation keys. Roll and pitch angles add up ω · forward and ω · left over the jump. The track frame (`0x004dc220`) follows p too.
- **Velocity** (`0x004e0450`, read; sets the body's velocity): v = v0 − k · t, along D. If v < vmin · (1 − p) the jump is **aborted**: the latch is set, the flag cleared, and the car falls. With R = T − `jumps_time_pad` − t left, while R > 0.2 (`0x005ebe90`) a velocity of ((5 − h) / R) · U is added, h being the car's height above P along U. So the car is brought to ride **5 above the path** as R runs out. Nothing corrects a sideways offset (deduced: the car keeps its offset from the path).
- **Attitude** (`0x004e0230`, read): the rotation that takes the previous up to U is applied to the car's orientation and its angular velocity; then the previous up = U. The car pitches and banks with the path and keeps its own spin.
- **Spin** (`0x004dfa80` with `0x004dfd70`, read): while R ≥ 0.01 (`0x005ebea8`), about D (roll) and D × U (pitch), with ω the spin about that axis and θ the car's angle from U about it: by default the spin is stopped by the end (α = −ω / R); if |ω| ≥ 0.5 and R ≥ 0.1, the target is the **nearest whole turn** to θ + ω · R / 2, and α = 2 · (target − θ − ω · R) / R², the steady acceleration that reaches it as R runs out. The torque is the body's inertia applied to that acceleration (deduced). A spinning car lands upright after a whole number of turns.

### End

- **Read** (`0x004d98f0`): on a tick where the car's piece isn't a jump piece any more, the flag is cleared. A roll or pitch of more than 3π/2 (**270°**, `0x005ebf9c`) then gives the car a **speed-up** (`0x004d8710`, [vehicle-handling.md](vehicle-handling.md#boost); `jumpStartOrEnd` calls `Handling.speedup`), and both angles are zeroed.
- The piece changes when the follower relocates the car (`0x003ec9c0`, every tick); how it picks the piece isn't read.
- After landing, the normal handling runs again, including the slide rule for a hard landing ([vehicle-handling.md](vehicle-handling.md#slide-state-0x004d9130)).

## Wrecks

**Driver state 0** is the wreck, and the only way to a respawn (read, `0x004bce70`). Entering it (`0x004b9630`) stops the engine, sets the car flag `+0x498` (on the ground, the handling then brakes the car to a halt with a force of −m · velocity) and starts a countdown of **1.8 s** (`0x005ec18c`, set by the driver's constructor; the health path can set 0.5 s). When the countdown runs out, the car is put back (`0x004bdd00`).

| Cause           | Where                                  | Rule                                                                                                                                                                                                        |
| --------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fallout         | `0x004bbf90`, through states 3 and 1   | below                                                                                                                                                                                                       |
| Off the edge    | `0x004da120`                           | a wheel at u < 0.15 (the road's cross-section, 0 to 2) for more than 0.4 s (`0x005ebf18`)                                                                                                                   |
| Scenery         | contact callback `0x0043ae70`          | touching scenery of category `0x40000000`: plain props and terrain ([vehicle-handling.md](vehicle-handling.md#contacts-0x0043ae70), [formats/physics.md](../formats/physics.md#how-the-original-uses-them)) |
| Road-edge catch | `0x004df420`                           | crossing the edge line by more than 10 (not read in detail)                                                                                                                                                 |
| Destroyed       | `0x004e4f10` (health), through state 4 | no health left: state 4 waits half the countdown, then state 0 ([boost-and-car-fu.md](boost-and-car-fu.md#setting-the-fill-and-the-health))                                                                 |

The first four don't apply in driver states 10 and 11 (not identified).

**Fallout** (`0x004bbf90`, read). Runs in driver states 2 and 6 on every 4th tick (the driver's tick counter starts at its index, so cars are staggered). A wheel on the ground or a guided jump resets its timer. Otherwise the timer runs while one of these holds, and is reset when none does:

- the car is under the track point on a right-way-up road and moving away from it (travel direction · track up < −0.1), or under it on an upside-down road and moving away (> 0.1);
- the follower is further from the track than `trackpiece_reset_distance`;
- something touches the car's roof (`car+0x4a7`, set in `0x004db200` for a contact above the capsules: 0.8 radii above their axis).

The timer gains one dt per check, so it runs at a quarter of real time (deduced). At `fallout_duration` the car is wrecked.

A human driver whose car stands still on its wheels is never respawned: every rule above needs no wheel down, a wheel past the edge, a scenery contact or no health (read). AI drivers have a stuck rule but no teleport (see [AI](#ai-drivers-that-are-stuck)); nothing else catches a car at rest, see [ai.md](ai.md#stopped-cars).

## Respawn

Two functions put a car on the track (read):

- `0x004be770`: the **race-start reset**, called by the game modes' race-start methods (`0x004107f0` and the same slot in `0x0040df90`, `0x004152a0`, `0x00415b00`, `0x004177e0`) and `0x004d1c40`. It places the car at the driver's stored transform (the grid slot, deduced from `0x004107f0`), sets driver state 13 and resets the car.
- `0x004bdd00`: the **mid-race respawn**, called only by the driver's update when the wreck countdown runs out.

### `0x004bdd00` (read)

1. The respawn point and frame come from `0x004bc330` (below).
2. The follower goes to the stored piece; driver state 8.
3. The car is placed **0.6 above** the point along the frame's up (`0x005ebe04`; ×1.5 with the `cheat_monsta_trucks` cheat), facing along the track, **at rest** (no velocity, force or torque), and reset (`0x004d73b0`: every handling flag, the jump state; the engine restarts).
4. For **3 s** the car doesn't collide with other cars (`0x004d8910` clears its collision word; `0x004da120` restores it; deduced: a ghost period). Steering authority starts at 0 and comes back over 3 s ([vehicle-handling.md](vehicle-handling.md#steering-0x004dff60)).
5. Driver state 2 (racing), or 6 when a driver flag is set. Lap bookkeeping (`+0x460`…`+0x468`) isn't read in detail.

### Where the car is put (`0x004bc330`, read)

The driver keeps a **stored track position** (`+0x454` piece, `+0x458` spline, `+0x45c` parameter). `0x004bc280` updates it every tick in driver states 2, 3, 4, 6 and 7: always on a jump piece, otherwise only where the road is **valid** (`0x004bcc20`): banked at most 40°, climbing less than 20° and falling less than 60° (angles of the frame's axes against world up). Without a stored position, the follower's current one is used.

- **Stored on a jump piece** (the car fell during or after a jump): the car goes to the first piece after the jump pieces, **two car lengths** (`physics_shape_box_length`) into it. A car that falls in a gap is never sent back before the ramp.
- **Otherwise**: looking ahead in steps of 10, `dj` is the distance to the next jump piece within 150 (else 150) and `ds` to the next point within 80 that climbs more than 20° (else 80). The search then walks **back** in steps of 10, adding 10 to both, until `dj` ≥ 150 and `ds` ≥ 80: an invalid point sets `ds` to 0; the search stops at a jump piece or the start of the track, and at an invalid point met after a valid one (then the last valid point is used). So a car gets **a run-up of 150 before a jump and 80 before a steep climb or bad road**, where the track allows.
- **Obstacle shift**: an item of type 6 (an obstacle, [track-loading.md](track-loading.md#obstacles)) on the piece near the point moves the point 4 car lengths past it, or before it if that would land on a jump piece.
- **Lateral slot**: the frame is taken at a point of the road's cross-section profile (`0x00461900`), trying indices 4, 3, 5, 2, 6 (table `0x005bfbf0`; deduced: the centre, then alternate sides), skipping one with another car 0–300 behind within 2 sideways; index 4 if none is free.

## AI drivers that are stuck

`0x003f80a0` (the AI controller's update; `stuck_speed`, `stuck_time` and `stuck_cone` loaded by `0x003f7c80`) (read): while the car is slower than `stuck_speed`, a timer runs. Past `stuck_time`, a car pointing away from the track direction (outside `stuck_cone`) starts a recovery: full steering and full throttle or reverse, signs from its side of the road and where its nose points (which sign means what is deduced), held for up to `stuck_time` while it still points away. A slow car that points along the track just has its throttle request weighted 1.5. There is no teleport.

## In the prototype

- **Jumps** (`packages/game/src/handling/jump.ts`): start, progress, velocity, attitude and spin as above. The jump piece's path comes from `TrackGuide.pathAt`; the track frame follows the jump's progress until it ends (`Vehicle.trackFrame`). The piece change is ours: the jump ends once its progress reaches 1 and the driving line's nearest sample is off the jump piece. Speed-ups don't exist yet, so a 270° trick only clears the angles.
- **Wrecks and respawn** (`packages/game/src/recovery.ts`, `Vehicle.afterStep`): the 1.8 s countdown, the fallout test with its timer as above, the scenery contact (`WreckCause` `"scenery"`, see `scenery.ts`; the terrain only touches a car with no wheel on the road, ours, see [gameplay/vehicle-physics.md](../gameplay/vehicle-physics.md#scenery)), the stored point with the bank and slope rules, the jump-gap and run-up rules, 0.6 above the road, at rest, steering authority from 0 and the 3 s ghost period.
- **Applied since 2026-12-07**: the off-edge rule and the road-edge catch's wreck, with the original's edge code ([road-edges.md](road-edges.md)), and the lateral slot (`Vehicle.respawnSlot`, `slotFrame`): points 4, 3, 5, 2, 6 of the profiles, skipping one with another car 0–300 behind within 2 across. Ours there: the cars' lap distances stand in for the race distances (driver `+0x80` `+0x50`) and their offsets from the driving line for `+0xc0`. **Not applied yet**: health, the obstacle shift, and driver states 10 and 11.
- **The road's frame** for the bank and slope rules is the original's rolled track frame (`TrackGuide.frameAt`, [track-frame.md](track-frame.md)).
- A respawn feeds the race's lap counter like any move: back over the line it only lowers the wrap count, and official laps stay behind the eighths ([race-rules.md](race-rules.md#in-our-code)); the original's respawn lap bookkeeping (`+0x460`…`+0x468`) isn't read.
- Tests: `jump.test.ts` (a fast car jumps a synthetic gap and lands; a slow one falls, is wrecked and reappears after the gap), `recovery.test.ts` (the road rules, the stored point, the fallout timing), `vehicle.test.ts` (a car that falls off is put back 1.8 s after the wreck), `scenery.test.ts`, and `track-drive.test.ts` (two cars race every layout with game data).

## Open questions

- How the follower (`0x003ec9c0`, `0x003ecc90`) picks its piece, so exactly when a jump ends.
- Runtime piece `+0x1c` (the jump set-up needs it to be zero), layout bytes 80, 82 and 83, the car state `+0x486` (it interacts oddly with the jump start), and `+0x3ac` (atan2(5, L), no reader found).
- What the ride height of 5 is measured from, and what adds spin during a jump (car-fu, collisions).
- Driver states 3, 4, 6, 8, 10, 11 and 13; the lap bookkeeping in `0x004bdd00`; `0x004d8710` in full.
- The profile point indices in the obstacle shift.
- In PCSX2: the 1.8 s countdown, the fallout timer's quarter speed, the jump's minimum speed and the ride height.
