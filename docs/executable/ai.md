# AI drivers

How the original's computer-controlled racers drive, read from `SLUS_218.12`: the driver object and its update, the four behaviours (drive forwards, follow the spline, avoidance, alliance/car-fu), the arbitrator that turns their wishes into the car's controls, and the difficulty and catch-up terms. Settings: the keys of `game/ai_settings_*.xml` (named only here; see [Settings](#settings)). Implemented in `packages/game/src/ai/` (see [Implementation](#implementation) and [../gameplay/ai.md](../gameplay/ai.md)).

## Status

Read statically on 2026-12-07, and read again while implementing it the same day (see [Corrections](#corrections-to-earlier-notes)); **nothing here is confirmed in PCSX2**. Each statement is marked **read** (seen in the cited function) or **deduced**. Formulas and descriptions are ours; settings values aren't copied. Constants written as numbers are the code's own (gp pool with `gp` = `0x005f3d70`, or initialised data), not settings.

Implemented: the settings, the records and the arbitrator, drive forwards, follow spline and avoidance (cars only), and the season's form. Not implemented: the alliance behaviour (car-fu, rivals, the player attraction), obstacles and speed-up squares in the avoidance, the start boost's push, the mercy timer, drive forwards' slow branch (its `tp+0xd8` isn't identified, so it never fires: `UNKNOWN_SLOW`), and anything after the finish (`post_race_braking` is loaded but its reader isn't traced; our AI runs only while the driver is racing, not in driver states 6 and 7). The track position the behaviours read is ours (see [Implementation](#implementation)).

Objects and names:

- `car` is the handling object; `driver = car+0x750` is the per-racer object that holds the inputs (throttle `+0x440`, steering `+0x444`, …, see [vehicle-handling.md](vehicle-handling.md)) and the state `+0x1a8` (2 = racing, deduced). Its `+0x7c` points back to the car.
- `driver+0x80` is the **track position** `tp` (piece `+0x40`, spline `+0x44`, parameter `+0x48`, race distance `+0x50`; see [jumps-and-respawn.md](jumps-and-respawn.md)). `driver+0x19c` is the spline follower (piece `+0x6c`, branch `+0x70`, t `+0x74`). `driver+0x84` → `+0x1c` is the race clock (deduced), `driver+0x78` the speed (a copy of the car's `+0x15c`, read in `0x004bac80`), `driver+0x60` the velocity (a copy of the car's `+0x1a0`), `driver+0x1a4` the boost/car-fu bar.
- The **AI object** (an `SRAIDriver`) is a different object, stored at `car+0x44`. It owns the behaviour and arbitrator lists. Below, "AI" means this object; "driver" always means `car+0x750`.
- A behaviour's `+0x18` is its owner (the AI), `+0x1c` the driver, byte `+0x24` its enable flag, and `+0x08` its list of output records.

## In short

- Every racer has an AI object built from a fixed config string: four behaviours in this order, **DriveForwards, FollowSpline, Avoidance, Alliance**, and one arbitrator, **WeightedAverage** (read, string at `0x005ae6ce`).
- Each tick each behaviour clears and refills a list of **records** `{channel, weight, value, lock}`. The arbitrator sums `weight·value` per channel over all behaviours, in list order; a record with the lock flag replaces the channel's sum and makes later records on that channel ignored. Channel 9 is a priority pick, not a sum. Despite the name it is a weighted **sum**, never divided by the weights (read).
- The sums become the driver's inputs, the same fields the human player's input writes: throttle, steering, boost, forced slide, and the car-fu moves (read).
- **The racing line is the layout's own spline**, the branch the racer's follower is on, sampled ahead at 10 points (deduced from the follow-spline scan; there is no separate racing-line data). Before a bend the steering is shifted to one side of the road by a term scaled by `corner_deviation_dampen` (read).
- Difficulty: each AI has a **form** (spread between `form_range_low` and `form_range_high` at the season start, shuffled across the AIs, adjusted between races by the `form_per_race_*` keys) that multiplies its positive throttle, together with `speed_scale`, `spread`, a lap-count term and a track-length term (read). Inside a race the only catch-up is the alliance behaviour's **player attraction** (throttle added or removed by the gap to the nearest player) and its rival pacing (read).
- There is no teleport in the AI: a stuck car reverses and steers out (read; the respawn is the car's, [jumps-and-respawn.md](jumps-and-respawn.md)).

## Construction

Read.

- `0x003f9190` asks `0x003f91b0` for an AI with class name `SRAIDriver` and the fixed config. `0x003f91b0` appends `|vehicle_idx=%d` (the car's index in the racer list, from `0x004d1ce0`), creates the object through the class factory (`*(0x005ed460)+0x2a8`, method `+0xc`, context `*0x005ed65c`), checks its type, and either appends it to the race's driver lists (`0x005ed65c+4`, then `+0x14` or `+0x24` depending on two type checks) or replaces a given older driver in place. It stores the AI at `car+0x44`.
- Constructor `0x003c8820` (vtable `0x005e54b0`): `+0x08` = the driver, byte `+0x1c` = 1 (enabled), `+0x18` = 1.0 (a throttle multiplier, no writer found), `+0x40`/`+0x44`/`+0x48` = 0.75 each (no writer found; `+0x40` is drive forwards' throttle weight and `+0x48` scales `max_turning_angle`, `+0x44` has no reader found), **`+0x4c` = 1.0, the form**, `+0x50` = 0.5 (default of `post_race_braking`), `+0x54`/`+0x58` = 0 (skipped-time accumulators). Behaviour list at `+0x20` (count `+0x28`, data `+0x2c`), arbitrator list at `+0x30` (count `+0x38`, data `+0x3c`).
- The config is split on `|`, then the `behaviours` and `arbitrators` values on `,`. Each name is created through the factory and type-checked; behaviours are attached to the driver (their `+0x44`), arbitrators get the AI (`+0x48`) and the driver (`+0x4c`). **The list order is the string's order**, and it matters because the first locked record on a channel wins.
- `0x003f9630` registers the class names. Base classes: the driver interface (vtable `0x005e69f0`), the behaviour interface (`0x005e69a0`) and the arbitration interface (`0x005e6940`). The human counterpart's update is `0x0042cf40`.

Vtable slots (read): AI `+0x3c` = update `0x003c8350`, `+0x40` = load settings `0x003c79a0`. Behaviours: `+0x3c` enabled getter, `+0x44` attach, `+0x48` update, `+0x4c` load settings. Arbitrator (`0x005ea460`): `+0x3c`/`+0x40` get/set enabled (byte `+0xc`), `+0x44` arbitrate `0x004f1f20`, `+0x48`/`+0x4c` set AI/driver, `+0x50` load settings `0x004f19d0`.

## The update

Read (`0x003c8350`, arguments: dt, the AI, run-behaviours flag, run-arbitrators flag).

- Runs only with a driver, the enabled byte set, and the driver state 2, 6 or 7 (6 and 7 not identified).
- The **car-fu mercy timer** (`0x0042e560`): when byte `(car)+0x485` is set it is reloaded with `carfu_mercy_time` (AI `+0x0c`) into `+0x10`, which then counts down to 0. Who reads `+0x10` isn't traced.
- If the behaviours flag is clear, dt is added to `+0x54`; otherwise each enabled behaviour is updated with dt plus that accumulation and `+0x54` is cleared. The arbitrators work the same way with `+0x58`. So skipped ticks are made up for with a longer dt (read); whether the caller ever skips is open (deduced: it may alternate the two flags to spread the cost).

## Arbitration

Read (`0x004f1f20`; constructor `0x004f20a0`).

- 10 slots `{index, priority, result, lock}`, cleared every call. Each behaviour's records are visited in list order; the slot is chosen by the record's channel with no range check. A record whose slot is locked is skipped.
- Channels 0–8: an unlocked record adds `weight·value` to the slot; a locking record replaces it with `weight·value`. The slot's lock becomes the record's lock flag.
- Channel 9: a record wins if its weight ≥ the slot's priority, or if it locks; the winner's weight becomes the priority and its value the result. Ties go to the later record.

### Controls

Read (`0x004f1c10`). The slots are written to the driver:

| Channel | Driver field        | How                                                                    | Meaning                                                                                                                                                                                                  |
| ------- | ------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0       | `+0x440` throttle   | lower clamp −1, **no upper clamp**; a positive value is scaled (below) | throttle / brake                                                                                                                                                                                         |
| 1       | `+0x444` steering   | clamp to [−1, 1]                                                       | steering, positive left                                                                                                                                                                                  |
| 2       | `+0x4b1` bit `0x08` | slot > 1e-6 (`0x005ebdf4`)                                             | boost request                                                                                                                                                                                            |
| 3       | `+0x4b1` bit `0x80` | slot > 0.5                                                             | forced slide                                                                                                                                                                                             |
| 4       | `+0x49c`            | sign, 1e-6 dead zone                                                   | shunt (side bash), from the debug string `%s shunt %f`                                                                                                                                                   |
| 5       | `+0x4b1` bit `0x40` | slot ≠ 0                                                               | the torpedo request (`0x004d8000`, [boost-and-car-fu.md](boost-and-car-fu.md#torpedo-0x004d8000-0x004dcd20-0x004e0860)); alliance emits it after a side jack jump, which starts the roll a torpedo needs |
| 6       | `+0x4a0`            | raw                                                                    | hyper spin (debug string)                                                                                                                                                                                |
| 7       | `+0x4a4`            | raw                                                                    | 180 spin (debug string)                                                                                                                                                                                  |
| 8       | `+0x4ac`            | raw                                                                    | 360 spin (debug string)                                                                                                                                                                                  |
| 9       | `+0x450`            | the winner's value if its priority ≠ 0, else 0                         | jack jump: 1 front, 2 back, 3 left, 4 right, 5 all (debug string table in `0x003c9a60`)                                                                                                                  |

The meanings of channels 4 and 6–9 come from the format strings the alliance behaviour prints when it emits them (read); channel 0–3 meanings from the human writer `0x0042cf40` and [vehicle-handling.md](vehicle-handling.md) (read). The AI never writes the strafe `+0x448` or bits `0x10`/`0x20` of `+0x4b1` (read).

**Positive throttle scaling** (read): with t the channel-0 sum,

- p = clamp((L − 4000) / 24000, 0, 1), L being the last entry of a float array reached from `driver+0x80` (`0x004b87b0`, `0x004623f0`; deduced: the lap length, so p is a per-track factor). 4000 and 24000 are code constants (`0x005bfc10`, `0x005bfc18`).
- s = 1 + `laps_speed_scale`·(laps − 1) + p·(`race_distance_speed_scale` − 1), laps being the race's lap total (`race+0x98`, race = `0x005ed7a4`).
- While racing: s = 1 before `race_start_control_timer`, then a linear blend to s over the next `race_start_control_timer` seconds. (The 1s in these formulas are `gp-0x72e0` and `gp-0x72dc`, both 1.0.)
- f = form / `spread` if form < 1, else form · `spread` (deduced: `spread` > 1 pushes the forms away from 1).
- throttle = t · s · `speed_scale` · f · AI`+0x18`.

`min_throttle_speed`, `min_throttle_percent` (arbitrator `+0x34`, `+0x38`) and the arbitrator's unnamed `+0x3c` (80) and `+0x40` (1.0) are loaded but not read here (read).

Deduced: the driver fields `+0x49c`, `+0x4a4` and `+0x4ac` are **not** the car fields of the same offsets in [road-edges.md](road-edges.md) (edges armed, side-kick gate) and [vehicle-handling.md](vehicle-handling.md) (`+0x4ac` cleared per tick): those are on the car, these on `car+0x750`.

## Behaviours

All four share the frame above: clear the record list (`0x003c8c20`), append with `0x003cbdf0`. Shorthand: F = the car's forward axis (`car+0x190`), left = `car+0x180`, T = the track direction at `tp+0x6c`, Lt = `tp+0x78` (a sideways track vector: the track's left, deduced, since with it the stuck recovery steers a car back towards the road), h = F·T; "sliding" = car `+0x48e` set and boost level (`+0x41c`) ≠ 4 (4 = the zone). The cones are stored through `0x003af1d8`, which is cosf (its kernel split matches; deduced), and `0x003af510` is sinf.

### Drive forwards: throttle cones, stuck recovery, race start

Read (loader `0x003f7c80`, update `0x003f80a0`, vtable `0x005e5ba0`).

- Loads `stuck_time`, `stuck_speed`, `stuck_cone` (stored as its cosine), `boost_when_slow_speed`, `full_throttle_cone`, `half_throttle_cone`, `zero_throttle_cone` (cosines), `race_start_boost_by_placing`, `fish_tail_dampen`, `boost_start_probability`; rolls once whether to take the start boost (rand/2³¹ ≤ `boost_start_probability`). **Then overwrites the stuck speed with 40.0**, so `stuck_speed` is not used. `zero_throttle_cone` is not used by this behaviour.
- **Throttle by heading**, with weight AI`+0x40` (0.75): not sliding and not recovering: h > cos(`full_throttle_cone`) → throttle 1; else h > cos(`half_throttle_cone`) → 0.5; else no throttle record. Sliding: h < sin(`reverse_angle`) (`0x005eda08`) → steer `left·T` with weight 1 (clears the track position's `+0xf0`/`+0xf4`); else throttle 1.
- **Stuck**: below 40 (the car's speed) a timer runs. Past `stuck_time`, if h < cos(`stuck_cone`), a recovery starts: steer ±1 toward the side of the road the car is on (`tp+0xc0` sign), throttle −1 if the nose points toward that side, else +1; held (locked) while h stays outside the cone, for at most `stuck_time`. Every record of the behaviour locks while a recovery runs, and on the tick it ends. Past `stuck_time` but inside the cone, the throttle weight is raised to 1.5 (every slow tick). A car that faces along the track but can't move (resting on the road's edge) is never recovered here.
- **Fast**: below `boost_when_slow_speed` (compared with `tp+0xd8`, not identified) while racing, a locked full throttle, plus a boost request if the bar has a charge.
- **Fish-tail damping**: while `tp+0xf4` (a timer set elsewhere) is running, the steering gets − `tp+0xc8`·`fish_tail_dampen` with weight equal to the timer.
- **Race start**: in the first `race_start_control_timer` seconds, with full throttle, an extra throttle (weight 1) of `race_start_boost_by_placing`·(N − (place − 1))/N (N = number of racers, the two driver lists' counts; place = `tp+0xdc`, deduced 1-based, which gives the leader the most). Since there is no upper clamp this pushes the throttle past 1.
- **Start boost**: once, if the roll passed, `0x004d8710(car, 1, 0)`: the speed-up-square push (not a recovery).

### Follow spline: the line, cornering, slides, boosts

Read (vtable `0x005e5df0`, constructor `0x00401700`, loader `0x004002d0`, update `0x00400720`, boost timer `0x004015a0`).

Settings: `min_turning_angle`, `max_turning_angle`, `sliding_distance`, `sliding_angle_initiate`, `corner_deviation_dampen`, `max_slide_steer`, `max_boosts`, `boost_wait_min`, `boost_wait_max`, `boost_probability`, `tunnel_roll_chance`, `exit_slide_steer_exclusive`; plus the globals `race_start_control_timer`, `slide_exit_time`, `slide_exit_cone`, `out_of_control_spin_speed`, `reverse_angle`, `max_speed_percent` loaded by `0x0042de00`. `sliding_distance` and `tunnel_roll_chance` are not read by this behaviour.

Update, in order:

1. **Facing backwards**: if F·T ≤ sin(`reverse_angle`), no records at all.
2. **Slide exit / grind strip**: in the grind strip (car `+0x48a`) the car pulses the throttle with period `slide_exit_time` and steers to the track direction, pushed 0.2 away from its lateral offset's side; full throttle once the heading error exceeds `slide_exit_cone`. During a slide exit (timer `tp+0xf0`) it steers to the track direction and cuts the throttle while outside `slide_exit_cone`. These records lock; in the strip the update stops here.
3. **Scan ahead**: 10 samples (N = 10, initialised data `0x005c2950`) along the follower's spline, from 10 ahead in steps of clamp(speed/4, 1, 30), walking into the next pieces (`0x00464bb0`, walker `0x004faa80`). Each stores the point, frame, and a running average of the **signed bend angle** in degrees (from the track's side vector against the sample's tangent). It sticks to the follower's branch, or adopts the first branch found.
4. **Turning limit**: speedFrac = min(speed / (`max_speed_percent` · car max speed), 1); limit = lerp from `max_turning_angle`·(AI`+0x48`) at rest to `min_turning_angle` at full speed. The **corner index** is the first sample whose bend exceeds the limit, or where the bend changes sign by more than 5°.
5. **Aim**: steer toward sample j = int(9 · speedFrac) (faster = further ahead): steer += normalise(point − car)·left. While sliding this is scaled by how sideways the corner sample is. In the first `race_start_control_timer` seconds steering is scaled by (clock/timer)²; afterwards, if the target is within 6° of the nose (cos 6° computed at start-up), steering is zeroed.
6. **Corner shift**: not sliding and a corner found: steer += (ratio of two per-side track-position values `+0xb0`/`+0xa0` or `+0xb4`/`+0xa4`) · (index/N) · `corner_deviation_dampen`, toward one side chosen by the sign of the bend at sample min(j + 1, N − 1), j being the aim's target of step 5 (not the corner index; only the slide's counter-steer of step 7 uses the sample after the corner), flipped when the corner is in the near half (index < N/2). Before the flip, a bend to the left picks the right-hand values and steers right (−), and the reverse. Deduced: setting up wide before a bend.
7. **Slides**: a slide starts (channel 3, +1) when racing, not sliding, fast (speedFrac > 0.75 + 0.2·(1 − car`+0x8f4`/4)), the bend ahead exceeds `sliding_angle_initiate`, and the corner is in the near half. While sliding and not spinning out (`tp+0xc8` < `out_of_control_spin_speed`): before the exit, counter-steer by `max_slide_steer` toward the bend; once the corner is in the far half the exit timer starts (`slide_exit_time`), channel 3 gets −1, and the steering weight fades with the timer.
8. **Boost** (`0x004015a0`, while racing): a random wait between `boost_wait_min` and `boost_wait_max`, then a `boost_probability` roll (skipped while already boosting, levels 1–3; a failed roll draws a new wait), then, while the bar has a charge, `max_boosts` requests (channel 2) on **consecutive ticks** (the wait is set to −1e-6, `gp-0x7ab0`, between them). Since each request raises the boost level by one, a burst of 2 takes the car to level 2. `max_boosts` = 0 turns AI boosting off.
9. **Steering record**: below speed 150 the steering is scaled down toward 0 the more the car is aligned with the track. Weight 1 (or the exit fade).

### Avoidance: obstacles, other cars, track sides

Read (loader `0x003db640`, update `0x003db890`, vtable `0x005e56b0`).

Settings: `max_seek_distance`, `obstacle_avoid_cone` (cosine), `collision_distance`, `min_obstacle_steer`, `track_side_avoidance_dampen`, `speedup_attraction`.

- Below speed 0.5 it does nothing. k = min(1, speed / (`max_speed_percent` · car max speed)), the same speed share as the follow spline's (the global `gp-0x75bc` = `0x005ec7b4`, written by `0x0042de00`; 0.75 is only its value before the settings load).
- **Candidates**, sorted by distance in a tree (`0x003dcc70`, `0x003dcbf0`): objects attached to the current and next piece of kind 6 (deduced: obstacles) or, while racing, kind 7 (deduced: speed-up squares), within `max_seek_distance`; and other racers ahead in race distance (`tp+0x50`) within `max_seek_distance`. Squares closer than 5 to another square merge, keeping the more central one.
- At most 4 candidates, nearest first:
  - **Square**: steer toward it, scaled by `speedup_attraction` and sin(0.6π·d/`max_seek_distance`)·d; weight 0.8.
  - **Car or obstacle**: weight falls from 1 at `collision_distance` to 0 at `max_seek_distance` (a cubed cosine). Inside the `obstacle_avoid_cone` and closer than `collision_distance`·(1 + car`+0x8f4`/4), and closing faster than −0.5: a **brake** record (negative throttle, at most 0.5, faded in during the race start). Steering away from it by the lateral difference, limited by the free room on that side (`tp+0xb8`/`+0xbc` against `tp+0xa8`/`+0xac`), at least `min_obstacle_steer`, faded below speed 150 like the follow-spline's. A car not closing is ignored inside the cone. A sliding car that would hit starts a slide exit of `slide_exit_time` (`gp-0x75c4`, 0.5 before the settings load) instead. Cars are candidates by race distance: the direction to one is gap·T + (its `+0xc0` − mine)·Lt.
  - Later candidates are weighted down by how much their direction overlaps the first one's.
- **Track sides**: unless the two road-profile entries at the follower (`0x00465120`) both have `+0xc` set, a push away from the nearer side growing as the free room shrinks, times `track_side_avoidance_dampen`, emitted only when the car is moving toward that side.

### Alliance: allies, rivals, car-fu, player attraction

Read (constructor `0x003cb9f0`, loader `0x003c8c40`, update `0x003c9d30`, gate `0x003cb390`, relation table `SRAllianceState` at `gp-0x6960`).

- **Relations**: a table of racers by name, value 1 = ally, 2 = rival (deduced). Each AI keeps an ally list and a rival list (`0x003c96a0`) and listens for changes (`0x003c9870`). Lists are used only when `gp-0x65c8` == 2 (a game mode, not identified). A racer is a rival if listed, or if it is a rival of one of my allies (`0x003cb550`).
- **Gate** (`0x003cb390`): a wait timer of `carfu_wait_min_time` + `carfu_wait_length`·rand, counting faster by `neutral_wait_time_multiplier` for non-rival targets; when it expires the attack happens with probability `ai_vs_player_probability` or `ai_vs_ai_probability`, times `neutral_carfu_probability` for a target that is neither ally nor rival. `carfu_reset_wait` re-arms it when no target was tried.
- **Target choice**: the nearest rival within `rival_range` (not a player who is ahead), else the nearest non-ally player within `car_fu_effect_range`, else the nearest neutral within it, else a player ahead within car`+0x688` (50.0, a code constant). No car-fu during the race start, below `min_car_fu_speed`, close before a jump (`car_fu_jump_disable_range`), or while already busy.
- **Moves** (target within `car_fu_effect_range`, gate passed): by where the target is (ahead/behind within 25° of the axis, beside within 45°) and a random pick: jack jump front/back/left/right, shunt toward it, hyper spin, 180 or 360 spin. Farther targets ahead, past `jack_jump_corner_distance` from the next corner: a side jack jump. A 180 spin enters a state that holds full brake (locked) until the car has turned to face the target or 1 s passes.
- **Pacing when car-fu is blocked**: toward the target, a throttle term up to `rival_speedup` (if ahead) or −`rival_slowdown`, by the gap relative to `rival_range`. The `ally_*` keys are loaded but not read here.
- **Player attraction** (the catch-up), outside the last `end_of_race_disable_catchup_zone` of the race: a throttle record (weight 1) chosen from the gap to the nearest player: `player_attraction_weight_inner_fwd`/`_beh` inside `player_attraction_zone_inner`, blending to the `_outer_` weights at `player_attraction_zone_outer` (no cutoff beyond it), `fwd`/`beh` by whether the player is ahead or behind. Times `rival_catch_up_weight` if the player is my rival. A negative weight is not applied below +`0xdc` (80, code constant) and halved below `min_throttle_speed`.
- **Spin-out detection**: fast, sliding and turned away more than about 30° for over 1 s, the alliance state skips car-fu until it recovers.
- **Cheats**: `cheat_aggressive_ai` zeroes the waits, sets both probabilities to 1 and changes the attraction weights; `cheat_no_carfu` zeroes the probabilities.

## Difficulty and form

Read.

- `0x0040bdc0` picks the settings file: `game/ai_settings_class%d_c%dr%d` (class, then deduced cup and race, from the series object's `+0x26c`/`+0x270`) if present, else `game/ai_settings_class%d_class%d`. One set per race, held at `race+0x8c`.
- `0x003c79a0` loads, when the set exists and the driver state is 13 (set by the race-start reset): the globals (`0x0042de00`: `race_start_control_timer`, `slide_exit_time`, `slide_exit_cone`, `out_of_control_spin_speed`, `reverse_angle`, `max_speed_percent`, `form_per_race_*`), then each behaviour's and arbitrator's settings, then `post_race_braking`. Deduced: the globals are shared by all AIs, which is harmless since they all load the same file. A missing key stores an uninitialised value (no default).
- **Season start** (`0x0040acc0`): N forms evenly spaced in (`form_range_low`, `form_range_high`], Fisher–Yates shuffled (`0x0040cc20`), and handed to the non-player racers in list order (AI `+0x4c`).
- **Between races** (`0x0040ed70`): points added; for each AI, a top-5 place adds `form_per_race_win` − `form_per_race_win_decrement`·(place − 1); the second-to-last place loses `form_per_race_win_decrement` (places are the stats' `+0x34`, 1-based: the standings give driver i place i + 1); then `form_per_race_gain` is added and the form is clamped to [0, 2]. `form_per_race_lose` has no reader found.
- The shuffle (`0x0040cc20` picks the index) runs from the front: each place swaps with a random one at or after it.

## Settings

Which object reads each key (read). Offsets are of the reading object.

| Reader                        | Keys                                                                                                                                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Globals `0x0042de00`          | `race_start_control_timer` (`0x005ec7a8`), `slide_exit_time`, `slide_exit_cone` (stored as sin), `out_of_control_spin_speed`, `reverse_angle` (stored as sin), `max_speed_percent`, `form_per_race_win`, `form_per_race_win_decrement`, `form_per_race_lose`, `form_per_race_gain` |
| AI `0x003c79a0`, `0x0042e4c0` | `post_race_braking`, `carfu_mercy_time`                                                                                                                                                                                                                                            |
| Arbitrator `0x004f19d0`       | `speed_scale`, `race_distance_speed_scale`, `laps_speed_scale`, `spread`, `min_throttle_speed`, `min_throttle_percent`                                                                                                                                                             |
| Drive forwards `0x003f7c80`   | `stuck_*`, `boost_when_slow_speed`, `*_throttle_cone`, `race_start_boost_by_placing`, `fish_tail_dampen`, `boost_start_probability`                                                                                                                                                |
| Follow spline `0x004002d0`    | `min/max_turning_angle`, `sliding_*`, `corner_deviation_dampen`, `max_slide_steer`, `max_boosts`, `boost_wait_*`, `boost_probability`, `tunnel_roll_chance`, `exit_slide_steer_exclusive`                                                                                          |
| Avoidance `0x003db640`        | `max_seek_distance`, `obstacle_avoid_cone`, `collision_distance`, `min_obstacle_steer`, `track_side_avoidance_dampen`, `speedup_attraction`                                                                                                                                        |
| Alliance `0x003c8c40`         | `car_fu_*`, `carfu_wait_*`, `carfu_reset_wait`, `rival_*`, `ally_*`, `jack_jump_corner_distance`, `min_car_fu_speed`, `player_attraction_*`, `neutral_*`, `ai_vs_*_probability`, `rival_catch_up_weight`, `end_of_race_disable_catchup_zone`, `min_throttle_speed`                 |
| Series `0x0040acc0`           | `form_range_low`, `form_range_high`                                                                                                                                                                                                                                                |

No string reference: `crash_slowdown`, `min_throttle_percent_low`, `min_throttle_speed_low` (read: not in the executable's strings; possibly unused).

## Corrections to earlier notes

Found while implementing (2026-12-07, read):

- AI `+0x40` and `+0x48` do have readers: drive forwards' throttle records are weighted by `+0x40` (0.75), and follow spline's `max_turning_angle` is scaled by `+0x48` (0.75).
- The boost bursts ask on consecutive ticks and skip only the probability roll while boosting (not the whole burst).
- Drive forwards' "sliding backwards" test is against sin(`reverse_angle`), not 0; avoidance's slide exit lasts `slide_exit_time`, not a fixed 0.5 s.
- `driver+0x78` is the car's speed `+0x15c`, in world units per second, so the follow spline's and avoidance's steering fade below 150 nearly always applies (the Mach 6's class 1 boost speeds, × 0.75, are all below it). Checked again against a doubt about units (read): `0x004dc500` sets `+0x15c` to the length of the body's linear velocity `+0x1a0`; `0x004ba5b0` and `0x004bac80` copy it to `driver+0x78`; the fades compare that copy with the literal 150.0 (`0x00400720` at its end, `0x003db890`), and the loader `0x003f7c80` stores the literal 40.0 as the stuck speed; `+0x590` is `max_speed_<class>` × `magical_scale` (`0x004d4a10`), and the body's position is the model's (plus a fixed offset, [vehicle-handling.md](vehicle-handling.md)), so there is no second scale between the physics and the world. With the Mach 6 in class 1 (about 59 units/s) the original's AI too has its steering faded and its stuck timer running in slow corners; what the original does with those constants isn't a units mismatch of ours. Our cars' speeds are of the same size (the race check's laps average about 60 m/s on t01). Not confirmed in PCSX2.

Earlier:

- The race-start checks compare the race clock with `race_start_control_timer` (`0x005ec7a8`), not a literal 10 (read, `0x003f80a0`, `0x003db890`, `0x003c9d30`); 10 is only the global's initial value.
- `0x004d8710` is the start speed-up, not a stuck recovery; the stuck threshold is a hard-coded 40, not `stuck_speed`; nothing teleports.
- The arbitrator has no upper clamp on the throttle (read in `0x004f1c10`).
- Channels 4 and 6–8 are shunt, hyper spin, 180 spin and 360 spin (debug strings), not a strafe.

## Implementation

`packages/game/src/ai/` mirrors the original's objects, each a pure function of a context (`context.ts`) so the tests run without physics; [../gameplay/ai.md](../gameplay/ai.md) says how the prototype uses it and what is ours.

| Original                                       | Ours                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Settings loaders (table above)                 | `settings.ts`: `parseAiSettings`, `aiSettingsPath` (`0x0040bdc0`), `AI_CODE_DEFAULTS`      |
| Records, arbitrator `0x004f1f20`, `0x004f1c10` | `records.ts`, `arbitrator.ts`: `arbitrate`, `driverInputs`, `throttleScale`                |
| Drive forwards `0x003f80a0`                    | `drive-forwards.ts` (the start boost's push isn't applied: there is no speed-up push yet)  |
| Follow spline `0x00400720`, `0x004015a0`       | `follow-spline.ts`                                                                         |
| Avoidance `0x003db890`                         | `avoidance.ts`, cars only                                                                  |
| AI update `0x003c8350`                         | `driver.ts`: `AiDriver` (both run flags every tick)                                        |
| Season `0x0040acc0`, `0x0040ed70`              | `season.ts`: `seasonForms`, `formAfterRace`                                                |
| Track position `driver+0x80` (writer not read) | `sense.ts`: ours, from our guide and the road profiles (one width/room pair for both)      |
| Car-fu channels 4–9                            | `sense.ts` passes them to the handling (`DriverControls.carfu`); nothing asks for them yet |

## Open questions

- Who calls the AI update `0x003c8350`, and whether the two run flags alternate.
- What the track position's `+0xa0`/`+0xa4`, `+0xa8`/`+0xac`, `+0xb0`/`+0xb4`, `+0xb8`/`+0xbc` (deduced widths and free room per side), `+0xc0`/`+0xc4` (actual and target lateral offset?), `+0xc8`, `+0xd8`, `+0xdc`, `+0xf0`/`+0xf4` are; the sign of `+0x78`. Needs the writer of `driver+0x80`.
- Car `+0x8f4` (0..4, set through `0x004b8c60` from `0x004d1e20`): it widens the collision distance and lowers the slide-start speed.
- The AI's `+0x18` and `+0x40`…`+0x48`; the arbitrator's `+0x34`…`+0x40`; the owner's `+0x48` that scales `max_turning_angle`.
- Channel 5; driver states 6, 7 and 13; car `+0x485`, `+0x491`, `+0x45c`; which game mode `gp-0x65c8` == 2 is.
- Kinds 6 and 7 of attached objects; the profile entries' `+0xc`.
- Whether places are 0- or 1-based in the form update; readers of `form_per_race_lose`, `ally_*`, `sliding_distance`, `tunnel_roll_chance`, `zero_throttle_cone`, `min_throttle_percent`.
- Whether `0x003af1d8` is cosf (so the cones are stored as sines); check with a known input.
- All of it in PCSX2: a race against AI cars with a memory watch on `car+0x750` `+0x440`/`+0x444`/`+0x4b1` and `car+0x44` `+0x4c`.
