# Race rules: circuit, laps, grid, countdown, finish and standings

Read statically on 2026-12-07; **nothing here is confirmed in PCSX2**. Implemented in [`packages/game/src/circuit.ts`](../../packages/game/src/circuit.ts) and [`race.ts`](../../packages/game/src/race.ts), with the HUD in `apps/web`; see [In our code](#in-our-code) for what is ours and [../gameplay/race-flow.md](../gameplay/race-flow.md) for how a race runs in the prototype. Each statement is marked **read** (seen in the cited function) or **deduced**. Formulas and descriptions are ours; settings values and script literals aren't copied. Constants are the executable's own (read from `SLUS_218.12`); a value marked "in the file" sits in a writable data section and may be changed at run time.

Objects and names used on this page:

- **Mode**: the game-mode object (`SRGameMode`, `SRGameModeSingleRace`), held in the global `0x005ed7a4`. Its id is the global `0x005ed7a8` (SingleRace 3, TimeTrial 7, read from `0x00414c20` / `0x00415650`).
- **World**: global `0x005ed460`; `world+0x30` is the race object, whose `+0x68` is the **track** and `+0xb8` (= track `+0x50`) the **active circuit**; `+0x140` is the **racer pool**.
- **Driver**: the per-car race object (`SRVehicle` in the strings; `car+0x750`, the same object as in [jumps-and-respawn.md](jumps-and-respawn.md)). Fields used here: state `+0x1a8`, flags byte `+0x4b0`, stats `+0x84`, follower `+0x19c`, lap counter `+0x1a0`, progress `+0x488`, lap distance `+0x494`, lap fraction `+0x498`.
- **Stats**: the driver's race stats (`+0x84`), copied into `SRVehicleRaceStatsPool` for the results.
- **Piece**, **join**, **lane** (one of a piece's splines), **t** (driving fraction along a piece, 0 to 1 in the driving direction): as in [formats/track-layout.md](../formats/track-layout.md).

Driver flags (`+0x4b0`, read): `0x40` human; `0x02` finished (set on entering state 6, cleared by the race-start reset `0x004be770`); `0x10` final stretch (below); `0x04` set by states 9, 11 and 12 with a non-collidable period.

Driver states (`+0x1a8`) seen here: 0 wreck (see [jumps-and-respawn.md](jumps-and-respawn.md)), 1 held before the start, 2 racing, 5 intro, 6 finished, 7 out of the race (deduced: retired), 13 just reset. 3, 4, 10, 11 and 12 aren't identified; 10 skips lap counting, 7/10/11 block the finish, 11 makes a lap completion do nothing, 12 ranks behind racing cars.

## The circuit (`SRTrackCircuit`)

### Building it

- **Read** (`0x00463190`, 0x38 bytes, vtable `0x005e74f0`): a named object of type "circuit" with two growable arrays: its **entries** {join, forward byte} (`+0x18`…`+0x24`) and its **cumulative lengths** (`+0x28`…`+0x34`). `+4` is the owning track (deduced).
- **Read** (track loader `0x004fb710`, `0x004fa750`, `0x004fa7f0`): every layout record of `tNN.xds` (name, then {join name, forward byte} entries) becomes a circuit, unless a circuit of that name already exists. Each entry's join is found by name and appended.
- **Join** (`0x004643e0`, vtable `0x005e7550`, read): from-connector `+0x18`, to-connector `+0x1c`, a direction word `+0x20` (0 at load), an "in the active circuit" byte `+0x24` (1 at load). Each connector's `+4` is its piece.
- **Append rule** (`0x00462f10`, read): an entry's **piece-before** is the join's from-piece if the entry is forward, else its to-piece; its **piece-after** is the other one. The first entry is always accepted; a later one only if its piece-before is the previous entry's piece-after, otherwise it is dropped. Checked against our decoded layouts (structure only, `track-drive.test.ts`): all 18 layouts chain in their listed order, drop nothing and close. Backward entries appear only in the medium layouts of t03, t04 and t05. [formats/track-layout.md](../formats/track-layout.md) says so.
- **Start piece** (`0x00462ed0`, read): the piece-before of entry 0. In our `layoutPath` order (which starts at entry 0's piece-after) it is the **last** piece (deduced).

### Activating a layout (`0x004f95a0`; `0x004f9d60` is a near twin)

**Read.** The circuit is looked up by name and stored with a "reversed" flag (track `+0x50`, `+0x54`). Nothing else happens if it isn't found. Otherwise:

1. Every join gets its direction word = reversed and its in-circuit byte from membership (`0x00462fc0`). Every piece gets its direction = reversed (`+0x148`) and its per-lane enable mask (`+0x16c`) from membership (`0x00463020`), refined per lane for split and join pieces (`0x00462920`, deduced from `piece+0x1c`).
2. A walk over the entries from the start piece sets each join's direction word and each entered piece's direction: both start at "reversed" and toggle at pieces with byte `+0x144` and at joins whose connectors have equal bytes `+0x14` respectively. With forward entries only, nothing toggles (deduced).
3. Per-piece start distances (`+0x178`, and `+0x17c` through `0x0046bd80` with 50.0): a running sum seeded with (1 − s)·L, s = 0.9 forward or 0.1 reversed, L the start piece's lane-0 length; for the start piece, forward, the value is −0.9·L wrapped up by adding the constant at `0x005ec208` (in the file: about 80.84) until ≥ 0; reversed, every value is mirrored (final sum − value). **Who reads `+0x178`/`+0x17c` is open.**
4. The cumulative-length builder `0x00462600` runs (below), objects on disabled lanes are removed (`0x004f8990`, `0x004f8b20`), and track `+0x90` = the first piece with byte `+0x131` (the follower's fallback seed).

### Lengths, lap distance and lap fraction

- **Lengths** (read): `0x00464830` = a lane's spline length; `0x0046a500` = t × lane length (linear in t).
- **Cumulative lengths** (`0x00462600`, read): seeded with 0.1·L forward (0.9 → the seed is (1 − 0.9)·L), L = the start piece's lane-0 length. Then, entry by entry (last to first when reversed), the entry's piece-after (when its join's direction word is 0; else its piece-before) adds its **longest enabled lane**, × 0.9 for the start piece, and the running sum is pushed. Room for n + 1 values is reserved; the seed is the first value (deduced from that and from the total being the last value). **Lap length** (`0x004623f0`, read) = the last value: one full lap measured from **t = 0.9 of the start piece** (deduced).
- **Lap distance** (`0x00462410`, read; its 0.9 is the gp-pool constant at `0x005ebf94`, gp − `0x7ddc`, the same one the lap fraction uses): on the start piece with t ≥ 0.9, (t − 0.9) × that lane's length. Otherwise the value pushed before the entry whose piece-after is the car's piece, plus t × the car's lane length (0 base if not found). So the lap distance is 0 at the line and runs to the lap length (deduced). It mixes the car's lane with the longest lane, so it steps slightly at piece boundaries when the car isn't on the longest lane (deduced).
- **Lap fraction** (`0x004621c0`, read): i = the index of the entry whose **piece-before** is the car's piece (the opposite side rule; backwards when reversed); fraction = (i + t − 0.9) / n, plus 1 if negative; 0 if not found. **Every piece counts 1/n whatever its length** (deduced). With forward entries, entry 0's piece-before is the start piece, so the fraction is 0 at the line and just under 1 behind it.

## The follower (`SRCircuitTracker`, driver `+0x19c`)

`0x003ec9c0` (read):

- Seeded, when it has no piece, with the circuit's start piece, else track `+0x90` (`0x004faf80`).
- Every tick (`0x003ecc90`) the car's position is projected onto each enabled lane of the current piece (`0x0046a3d0`, working in the driving direction: 1 − t on a reversed piece), keeping the nearest: lane, t, distance. It warm-starts from a cached segment for the current piece.
- **Neighbour switch** (`0x003ecb00`): if the projection hit the piece's end (or start), the pieces linked at that end are tried; the first one with an enabled lane that is nearer replaces the current piece. No hysteresis.
- Stored: piece `+0x6c`, lane `+0x70`, t `+0x74`, distance `+0x78`, unit **track direction** `+0x7c`…`+0x84` (negated on a reversed piece, from the evaluator `0x0046a520`), a frame vector `+0x88`…`+0x90` and a position `+0x94`…`+0x9c` (which of the last two is which is open).

## Laps

### Driver race update (`0x004bce70`, read)

After the follower update, every tick:

1. Lap fraction `+0x498` and lap distance `+0x494` (both −1 without a circuit or piece).
2. If not finished and state ≠ 10: the race timers (`0x004e5c20`, below). If state ≠ 10: the lap counter (`0x004d03b0`).
3. **Progress** `+0x488` = the lap counter's wrap count + lap fraction (−1 if invalid). `+0x48c` = (progress − 1) × lap length; **distance raced** `+0x490` = max(progress − 1, 0) × lap length. These are piece-weighted, not metres; `+0x494` is metres (deduced).

### Lap counter (`SRVehicleLapCounter`, vtable `0x005ea2e0`, driver `+0x1a0`)

Constructor `0x004d0600`, reset `0x004d0580` (from the race-start reset `0x004be770`), read: wrap count 0, sector count 0, last fraction −1, crossing parameter 0.9 (`+0x10`, from `0x005ec0b0`; a separate constant from the lap distance's and lap fraction's 0.9 at `0x005ebf94`).

Update `0x004d03b0` (read), every tick:

1. **Wrap count** (`+0x24`): d = lap distance / lap length. The first time, it is only remembered. After that, a jump of d by more than +0.8 (`0x005ebf60`) takes a wrap away and a drop by more than 0.8 (`0x005ebfbc` = −0.8) adds one; never below 0.
2. **Sectors** (`+0x20`, eighths): only once the stats lap number is ≥ 1, the count moves up by one when int(lap fraction × 8) equals the count + 1, at most once per tick and up to 7.
3. **Crossing**: the car is on the start piece (or there is no circuit) and its t > 0.9. Then, if the sector count is 7, **or** the stats lap number is 0, event 2 is raised (`0x004b8db0`) and the sectors go back to 0. Otherwise nothing.

Deduced:

- The eighths are the original's **checkpoints**: after the first crossing, a lap counts only if the car went through all 7 eighths of the lap in order. They are eighths of the **piece count**, not of the distance. Driving back over the line counts nothing.
- On the grid (t = 0.85 or less on the start piece, below) the fraction is just under 1 and the wrap count 0, so progress is just under 1; crossing the line makes it 1.0. So **progress 1.0 is the line**, which fits distance raced = (progress − 1) × lap length.
- Two counters: the wrap count (geometry, for progress and standings) and the **stats lap number** (official, gated by the sectors).

### Lap completion (event 2 → `0x004e5ab0`)

Event 2 (`0x004b8db0`, jump table `0x005bfc20`, case `0x004b8ebc`) is ignored for a finished car; otherwise it runs `0x004e5ab0` on the stats and, when that returns 1 and the state isn't 10, 11 or 7, sets **state 6** and, for a human, sends HUD message 5 (read).

`0x004e5ab0` (read), with N = mode `+0x98` (the lap count, set by `GASetNumLaps`) and R = the stats lap number (`+0x20`):

1. State 11: return 0, nothing else.
2. If R > 0 (a timed lap ends): if the current lap time (`+0x10`) is below the best lap (`+0x14`) or there is no best yet (negative), it becomes the best, and `+0x24` = R. For a human, the time-table check (`SRFastestTime`, below) sets `+0x29`, and the sound `Game/LapRecord` plays **on every personal best**, whatever the table says.
3. If N ≥ 1 and R ≥ N: return 1 (**finished**); the last-lap time `+0x18` isn't updated.
4. Otherwise: if N ≥ 1, R = N − 1 and human, `Game/FinalLapBell` plays. Then R += 1, last lap `+0x18` = current, current = 0, `+0x2c` = 0. If R = N, `+0x2b` = 1 (final lap). Return 0. With N < 1 the race never ends.

Deduced: the first crossing from the grid takes R from 0 to 1 and times nothing; a race of N laps ends on the crossing **after** R reaches N, so N timed laps and N + 1 crossings. The bell and the final-lap flag come on the same crossing.

### Race timers (`0x004e5c20`, read)

Only while the car hasn't finished (and the caller skips state 10):

- While mode `+0x79` is set (set when the green light comes on, cleared by the reset): total `+0x1c` += dt, and the current lap `+0x10` += dt only when R > 0. So the total includes the run from the grid to the first crossing; lap 1's time doesn't.
- One-tick pulses: `+0x28` = `+0x29` (new best) and `+0x2a` = `+0x2b` (final lap), then the sources are cleared. They are visible the tick after the event.
- `+0x2c` = max(`+0x2c`, lap distance): the furthest point of this lap.

### Final stretch (`0x004d1490`, read)

margin = 0.8 if mode `+0x58` = 0 (short circuit, see the options) else 0.9 (`0x005ec0b0`). For every driver, human or not, with N > 0, progress > N + margin, more than 2 sectors and bit `0x10` clear: bit `0x10` is set and `0x004f79c0` re-arms a shared world cue (`0x003eefc0`: 20.0 s, kind 2; its reader isn't found). Deduced: a presentation cue (music or camera) for the last part of the last lap. **It doesn't finish the car.**

## Wrong way (`0x004bbef0`, read)

The car is going the wrong way when **both** hold, with D the follower's track direction:

- (car velocity, `car+0x1a0`) · D < −5.0;
- (car forward axis, `car+0x190`) · D < −0.5 (more than 120° off, deduced; `+0x190` as the forward axis comes from [vehicle-handling.md](vehicle-handling.md)).

No timer, no hysteresis. The HUD (`0x0042b540`) shows `/WrongWay` on every tick where this holds **and** the driver is in state 2.

## Race phases (mode `+0x40`)

`0x0040bab0` sets the phase (it clears the timer-running byte, stores the phase, calls the phase-changed hook with the old one, and sets a "just entered" byte). The per-tick update `0x004150e0` runs the base update `0x0040bb00`, then the current phase. Read unless marked:

| Phase | Function               | On entry                                                                                                                                                     | Exit                                                                                                          |
| ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| 1     | `0x0040b860`           | intro camera (`glory_cam`) on every local view, `GameGloryCamPanWindow`, event 9 (drivers → state 5), timer 60 s. A button switches a view to `heli_camera`. | timer → phase 2. The Lua card calls `GABeginRace` on its own timeout or a click (deduced: skips to the race). |
| 2     | `0x0040b730`           | timer 0.5 s, event 10 (drivers → state 1), race clock stopped, a music cue (deduced)                                                                         | timer → phase 3                                                                                               |
| 3     | `0x0040b640`           | event 11 (drivers stay in state 1), light time = 0, timer 3.0 s                                                                                              | timer → green light, phase 4, mode `+0x79` = 1                                                                |
| 4     | `0x00414dc0`           | the drivers' controllers to mode 1 (`0x004d19d0`), replay recording starts (deduced), event 12 (drivers → state 2, racing), race clock runs                  | none timed                                                                                                    |
| 5     | `0x0040b4e0`           | clock stopped, timer 1.0 s (who enters it is open)                                                                                                           | timer → phase 7                                                                                               |
| 6     | `0x00414e50`           | race over: see below; timer 5.0 s                                                                                                                            | timer → phase 8                                                                                               |
| 7     | `0x0040b470`           | hands over to the flow node                                                                                                                                  | —                                                                                                             |
| 8     | inline in `0x004150e0` | replay recording stops; the results snapshot (`0x004d1290`); `BonusPointsWindow` (or the multiplayer one)                                                    | —                                                                                                             |
| 9     | `0x00414cd0`           | replay playback, looping                                                                                                                                     | —                                                                                                             |

**Start lights** (`0x003f5af0`, `0x003f5b90`, `0x003f5c00`, read): during phase 3 a light clock advances by a fixed step per tick (global `0x005ecbf0`, 0 in the file, so set at run time). From 1 s light A is shown, from 2 s A is hidden and B shown; when the 3.0 s timer runs out, A and B are hidden and C shown. A, B, C are red, amber and green (deduced from the loader `0x003f5dd0`'s order). So: nothing, red at 1 s, amber at 2 s, green and go at 3 s, after the 0.5 s of phase 2. The light clock and the phase timer advance separately and may drift (deduced).

**Base update** (`0x0040bb00`, read): the phase timer counts down by dt / `0x005ec3c4` (1.0 in the file); the race clock `+0xd0` counts up by dt while running; the split times are recorded; and, while the **time limit** is armed, `+0x74` counts down from 30.0 and on expiry posts event 14, enters phase 6 and disarms.

**Driver listener** (`0x004b8fc0`, read): mode events 9, 10, 11 and 12 set the driver states 5, 1, 1 and 2; ignored in states 9, 10 and 11.

### The start boost (read)

In driver states 5 (intro) and 1 (held) the state change (`0x004b9630`) puts the engine's clutch out (`car+0x8b4` `+0x18` = 0), keeps the engine running and disables the car's body (`0x004d88e0`), so nothing moves it. State 1 also sets the controls bit, so every input but the boost is read ([player-input.md](player-input.md)); with the clutch out the throttle only revs the engine, by twice `engine_rev_loss_per_sec` a second less the loss ([vehicle-handling.md](vehicle-handling.md#engine-and-gears)), up to `engine_max_rpm`, and it falls by the loss when released.

On entering state 2 the clutch goes in and the body is enabled; coming from state 1, `0x004d84f0` checks the engine: within 1000 of 6000 rpm (5000 to 7000, both constants in the code), the car gets a speed-up (`0x004d8710`, the speed-up pad's push with the boost's opening kick, [vehicle-handling.md](vehicle-handling.md#boost)), and a human's view gets a world effect (`0x0044c290`, kind 6; not read). With the game's rates (6000 to 12000 rpm a second, 8000 at most) a throttle held through the lights ends at the limiter and misses; the player has to rev to the window and hold it there by pulsing the throttle. The AI takes its own start boost by a roll ([ai.md](ai.md)).

A tutorial lesson (`0x004758d0`, named `start_boost`; its update `0x00475740`) gives the player half a bar and passes when the boost level is 1 to 3 at a check it makes; what it checks isn't read.

### Ending the race

- **Event 6** (`0x00414ff0`, read) is posted by `0x004b9630` when a driver enters state 6 for the first time and is in **1st place** (stats `+0x34` = 1), or is human while the mode id global `0x005ed7a8` is 8 (a mode not identified). Then: if no human is still racing (state 2), phase 6 at once; otherwise the **30 s time limit** is armed. Deduced: once the winner finishes, the humans still racing have 30 s.
- **Event 5**: if no human is racing, phase 6. **Event 0**: a human in some state (lost in the decompile) → phase 6. Their posters aren't found.
- **Phase 6 entry** (`0x00414e50`, read): "the humans finished" = racer 0's finished bit (with two humans, racers 0 and 1 together). Every unfinished driver gets stats flag `+4` bit 0 if the humans finished, else bit 1; then every driver is put in state 6 and the clock stops.
- **Entering state 6** (`0x004b9630`, read, first time only): the finished bit is set, the car is handed to the autopilot (`0x004b89f0`), the winner's cheer (`CHARWINS`) as above, `Game/FinishRace` for a human. With stats flag bit 0 (set by phase 6, so for cars still racing when the humans finished) the total time is **projected**: T + (L − d) / (D / T), T the total, d the lap distance, D the distance raced, L the lap length, capped at 5999 s. Read literally, this adds only the rest of the **current lap** at the car's average speed (deduced). After it, best lap = min(best, total − best), which looks wrong but is what the code does.

## Start grid

**Order** (load+start `0x004152a0`, read): every driver in pool order is placed (`0x004fbc50`), set up and reset (`0x004be770`: stats reset, place −1, state 13). The humans come first in the pool (the creation loop marks slot < humans as human, `0x0040b020`).

**Slot** (`0x004fbc50`, read): slot = driver count − pool index, so **racer 0 (the first human) starts at the back** and slot 0 is unused. Then:

- row = 2 · (slot div 5) + (1 if slot mod 5 > 2);
- sideways offset by slot mod 5: 0 → 0, 1 → −6, 2 → +6, 3 → −3, 4 → +3 (along the frame's local X);
- **t = 0.85 − 0.1 · row** (`0x005ec210` = 0.85, `0x005ebe3c` = 0.1) on the **start piece**, clamped to [0, 1], through the piece's keyed frame (`0x004693d0`, the frame our `TrackGuide.pieceFrameAt` already follows); a reversed piece uses 1 − t and flips the frame's X and Z rows;
- the frame is turned by π about Y (`0x005ec1c4`).

So rows alternate three cars (centre, ±6) and two (±3), every 0.1 of the start piece's length; the front row has its centre empty (slot 5 is the first centre car, in row 2). All rows are on the start piece, the first at t = 0.85, just behind the line at 0.9 (deduced). Without a start piece nothing is placed.

## Standings (`0x004d15a0`, read)

Every tick (from `0x004fe500`, after `0x004d11d0` and before the final-stretch check), the pool's driver list is sorted (`0x004d23a0`: quicksort with a median-of-three pivot, selection sort below 21 elements, so only the selection sort runs with real grids; unstable) and driver i gets place i + 1 (stats `+0x34`).

**x ranks ahead of y** (comparator `0x004d3ab0`, read):

1. A driver in state 7 ranks behind everyone, even if finished.
2. Both finished: the smaller total time.
3. Only one finished: that one.
4. Neither finished: a driver in state 12 ranks behind; otherwise the greater **progress** (`+0x488`, wraps + piece fraction).

Whether the drivers' updates run before or after the sort in a tick is open. Overtake speech (`OTSPLAY`, `OTBYPLAY`) is triggered here for a human in state 2 after 20 s of race time, skipped between drivers marked as allies in a relation table (`0x003ccc70`, deduced).

**Results** (`0x004d1290`, read): in phase 8 the pool's results (`SRVehicleRaceStatsPool`, pool `+0x40`) are cleared and each driver's stats copied in standings order. The race's **fastest lap** (`0x004d17d0`) is the driver with the smallest best lap > 0.

## Split times (read)

- Set-up `0x0040aa40`: marks every 30 length units along the lap: count = int(lap length) / 30 + 1, per driver a table of times (0.0) and a last mark −1.
- Recording `0x0040a8f0`, every tick: with d = lap distance ≥ 0 and k = int(d) / 30, when k changes and is in range, table[k] = max(total − (d − 30k) / speed, 0) (the time the mark was passed, corrected for the overshoot; the speed is driver `+0x78`).
- Gap `0x0040a560` and lap difference `0x0040a7f0`: the HUD's gap to each other car, from the other car's table at the same mark, with a reference speed per class (85, 97, 110) when the table is empty; whole laps behind when the progress gap exceeds a lap. The sign of the overshoot term differs from the recording's (open).

## Options, set from Lua (read)

- `GASetNumLaps` → mode `+0x98` (N). `GASetNumOpponents` → `+0x60`. `GASetSpeedClass` → `+0x70` (1–4) and byte `+0x44` = (class 4). `GASetTrackEnvironment` → `+0xbc` (T01…T06). `GASetTrackCircuit` → `+0x48` (layout name) and `+0x58` = 0/1/2 for short/medium/long. `GASetTrackDirection` → `+0x5c` (forward 0, reverse 1).
- The single-race menu (`pregame_speed_selection`) sets an opponent count per class and one lap count for every class; championships take theirs from the championship data. The menus gate classes, tracks and layouts by unlock flags.
- Set-up (`0x0040bc90` → `0x004ff110`) loads the layout named by `+0x48` with direction `+0x5c`.

## Fastest times (`SRFastestTime`, read)

- Key (`0x003ff6e0`): environment (`+0xbc`), layout (`+0x48`), "Fowards" (sic) or "Reverse", `class<n>`, and "TimeTrial" for mode id 7 or "Racing" otherwise, joined by underscores.
- Check (`0x003ff5f0` → `0x003ff450`): a new time replaces the stored one when it is **not slower** (ties count) and is stored with the car's name; returns whether it did. The table lives in the profile object (deduced: the save). The pre-race card shows the stored time (`0x003ff360`; a default record when there is none).
- No default times were found on the disc (deduced: the table starts empty).

## HUD (`0x0042b540`, read)

- `/LapCounter`: "lap / N" with lap = max(R, 1); without a lap count (N < 1), only the lap. A fill shows the car's share of the lap.
- `/Pos3`: place / number of drivers. `/FinalLap`: shown from the final-lap pulse (`+0x2a`) for 2.5 s. Best-lap glyph: 5.0 s from the new-best pulse (`+0x28`).
- `/WrongWay`: as above. `/TimeTrial` (mode 7): last lap, best lap and total.

## In our code

`circuit.ts` has the circuit geometry, `race.ts` the rest; each constant is named with its address. Our `layoutPath` order starts at entry 0's piece-after, so guide piece k is entry k's piece-after, entry k's piece-before is our piece k − 1 (mod n) and the start piece is our **last** piece.

| Original                                      | Ours                                                                                                                                                       |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lap length: each piece's longest enabled lane | `lapLength`: the guide's length (one spline per piece, the layout's branch; the same when that branch is the longest)                                      |
| Lap distance `0x00462410`                     | `lapDistance`: guide distance + 0.1 × the start piece's length, wrapped                                                                                    |
| Lap fraction `0x004621c0`                     | `lapFraction`: ((piece + 1) mod n + t − 0.9) / n, wrapped                                                                                                  |
| The follower's piece and t (`0x003ecc90`)     | `TrackGuide.place` of the car's nearest guide distance (one lane; no per-lane projection)                                                                  |
| Lap counter `0x004d03b0`                      | `LapCounter`, as read                                                                                                                                      |
| Stats `0x004e5ab0`, `0x004e5c20`              | `RaceStats`, as read, plus a list of every timed lap for the results                                                                                       |
| Phases 1, 2, 3, 4, 6, 8 and the lights        | `Race.phase` and `Race.light`; the intro (phase 1) is skipped unless asked for (`intro: true`), as a click on the original's card does                     |
| Event 6, the 30 s limit, phase 6's projection | As read; the best-lap quirk after a projection too                                                                                                         |
| Event 5 (poster not found)                    | Ours: when a human finishes and no human is still racing, the race is over                                                                                 |
| The autopilot after state 6                   | Ours: the car coasts with no input                                                                                                                         |
| Standings `0x004d15a0`                        | `Race.standings`, the same order with a stable sort; states 7 and 12 aren't used                                                                           |
| Wrong way `0x004bbef0`                        | `wrongWay`: the car's velocity and −Z axis against the guide's forward at the car                                                                          |
| Grid `0x004fbc50`                             | `gridSlot(guide, index, count)` and `Vehicle`'s `startPiece`: the piece frame (`TrackGuide.pieceFrameAt`), the offset to the car's right, facing along it  |
| Split times `0x0040a8f0`                      | `Racer.splits`, as read (every driver, the correction only at a signed speed > 0, our `VehicleState.speed`); the HUD's gaps aren't shown                   |
| Fastest times `SRFastestTime`                 | `apps/web`: in `localStorage` under the original's key; the race takes the check as `record`                                                               |
| The HUD `0x0042b540`                          | `apps/web`: lap max(R, 1)/N, place/count, the three lights, `WRONG WAY`, `FINAL LAP` for 2.5 s, `LAP RECORD` for 5 s, then the results after phase 6's 5 s |

Deviations and limits:

- **Backward entries** (medium t03, t04, t05): the fraction and the lap distance use our guide order, which is right if the join direction words don't change which piece each entry contributes there (not read, see below). Races on those layouts run and count laps.
- **Reversed racing** isn't supported: the guide is built forwards only.
- A respawn feeds the counter like any move: backwards over the line it only lowers the wrap count, and official laps stay behind the eighths (the original's `+0x460`…`+0x468` aren't read).
- Compared with the prototype before: the line moved from distance 0 of the driving line (where the painted grid ends) to t = 0.9 of the start piece, 0.1 of that piece's length earlier; the grid went from two columns with pole first to the original's rows of 3 and 2 cars with the human at the back; laps went from a continuous distance to the wrap count and the eighths; wrong way from 3 m/s for 1 s to the original's two tests at once; the end from "every car finished" to the winner, the 30 s limit and phase 6.

## Open questions

- Backward entries (medium t03/t04/t05): how the join direction words and the `+0x144` toggling change which piece the fraction and the cumulative lengths use (needs `+0x144` decoded, `0x004657a0`/`0x004658d0`, or PCSX2).
- Reversed racing: the cumulative lengths seed 0.1·L but the piece start distances seed 0.9·L; where the line is in reverse, and who reads `+0x178`/`+0x17c`.
- Which of follower `+0x88` and `+0x94` is the position.
- States 3, 4, 7, 10, 11, 12; mode id 8 (global `0x005ed7a8`); byte `+0x44` (class 4; set-up passes it to the world, `world+0x148`); the posters of events 5 and 0; who enters phase 5.
- The final-stretch cue's reader; the results-points rules (`GACalculateChampionshipPoints` `0x00406e60`, not read).
- Driver lap bookkeeping across a respawn (`+0x460`…`+0x468` in `0x004bdd00`).
- The car definitions excluded from the opponents (their `+0x84` string equal to "CH", `0x005b15fe`); AI forms (`form_range_low`/`form_range_high`) and the start boost by placing.
- In PCSX2: the line position, grid order and spacing, light timing, the eighths gate, the 30 s limit and the 5 s wait.
