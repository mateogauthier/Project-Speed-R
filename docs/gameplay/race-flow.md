# Race flow

How a race runs in the prototype: the grid, the start lights, laps, timing, standings and the end. The rules are the original's, read from the executable ([../executable/race-rules.md](../executable/race-rules.md)); the code is [`packages/game/src/circuit.ts`](../../packages/game/src/circuit.ts) and [`race.ts`](../../packages/game/src/race.ts). The game app (`apps/web`) drives it and shows the HUD and the results. Nothing here is confirmed in PCSX2 yet.

## From the original

- **The line** is at t = 0.9 of the start piece (entry 0's piece-before, our guide's last piece). Lap distance and lap fraction are measured from it; the fraction gives every piece 1/n of the lap.
- **Grid:** rows on the start piece, the front row at t = 0.85 and every 0.1 of the piece further back; rows alternate three cars (centre, 6 m left and right) and two (3 m left and right), the front row's centre is empty, and the first driver in the pool (the human) starts at the back. With one car (the prototype), that car is 6 m left of the centre line at t = 0.85.
- **Phases:** ready (0.5 s, the cars held), the lights (3 s: red at 1 s, amber at 2 s, green at 3 s), racing, race over (5 s), results. The intro (the original's 60 s glory camera) is skipped unless `intro: true`.
- **Laps:** a lap counter keeps a wrap count of the lap distance (for progress and standings) and, after the first crossing, the eighths of the lap passed in order; a crossing on the start piece past the line counts only after all 7 eighths, or when it is the first one from the grid. N laps finish on crossing N + 1; the total time runs from green, so it includes the run from the grid to the line, and lap 1 is timed from the first crossing.
- **Lap times:** current, last, best (and its lap number) and total; a one-tick pulse on a new lap record (the human's fastest-time check) and on the start of the final lap.
- **Wrong way:** moving back along the track faster than 5 m/s with the car's nose more than 120° off the track's direction, at once, only while racing.
- **Standings:** finished cars by total time, then the rest by progress (wraps + lap fraction).
- **The end:** when the car in 1st place finishes, the race is over at once if no human is still racing; otherwise the humans have 30 s. When the race is over, every car is finished; cars still racing when the humans had finished get a projected total (the rest of their current lap at their average speed, at most 5999 s).
- **Fastest times:** keyed by environment, layout, direction, class and mode; a tie counts as a new record. The prototype keeps them in `localStorage`.
- **HUD** ([hud.md](hud.md)): lap max(R, 1) / N, place / cars, the three lights, wrong way, final lap for 2.5 s and new best lap for 5 s after their pulses, then the results (each lap, the best lap, the total and the race's fastest lap) after the race-over wait.

## From the data

- **Laps:** each race in `game/champ_struct.xds` (98 races in 4 classes) has a track name, a layout, four flag bytes and an int that is 2 for every race. We read that int as the lap count (`GASetNumLaps` sets the mode's lap count from Lua); nothing else confirms it yet. Of the flag bytes, the third is set on about a third of the races (probably the reverse direction), and the fourth on exactly the Class 4 `MIRROR_n` championships (mirror mode).
- **The painted grid** (road segments with surface 2 in the `.trk` file, see [formats/trk.md](../formats/trk.md)) ends at distance 0 of our driving line on all 18 layouts, the start of entry 0's piece-after. The original's line is 0.1 of the start piece's length before that, so it sits a little inside the painted area (to check against a screenshot or PCSX2).

## Our choices

| Rule                    | Value                                                                                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Laps                    | `DEFAULT_LAPS` = 2 (see above); 1–5 in the menu.                                                                                                                                                                             |
| Intro                   | Skipped by default (the original's card lets a click skip it).                                                                                                                                                               |
| Lap length and distance | One spline per piece (the layout's branch), so the lap length is the guide's length; the original takes each piece's longest enabled lane.                                                                                   |
| The car's piece and t   | Where the car's nearest guide distance falls (`TrackGuide.place`); the original projects the car onto each enabled lane of its piece.                                                                                        |
| Last human finished     | The race is over (standing in for the original's event 5, "no human racing", whose poster isn't found).                                                                                                                      |
| After the finish        | The car coasts with no input (the original hands it to its autopilot).                                                                                                                                                       |
| Standings sort          | Stable (the original's selection sort isn't); retired and state-12 drivers aren't used.                                                                                                                                      |
| Split times             | Recorded (as the original, for every driver; the overshoot is taken off only at a signed speed > 0) but not shown.                                                                                                           |
| Respawns                | Feed the lap counter like any move (the original's respawn bookkeeping isn't read): backwards over the line only lowers the wrap count.                                                                                      |
| Debug start (`at=<m>`)  | Racing at once, seeded as if past the line (wraps 1, lap 1, the eighths behind the car), so progress is 1 + the car's fraction. The partial lap to the line counts as lap 1 but is untimed: no lap time, best lap or record. |
| Direction               | Forward only; the medium layouts of t03, t04 and t05 (backward entries) use our guide order for the fraction and the lap distance.                                                                                           |
| Wrecks                  | The original's rules: see [vehicle-physics.md](vehicle-physics.md#wrecks-and-respawn).                                                                                                                                       |

## Tests

- `packages/game/test/race.test.ts` (synthetic circle of 5 unequal pieces): the line and the lap fraction and distance, the grid table for 1, 5, 6 and 12 cars, the wrap count and the eighths, lap completion and the stats' pulses and timers, the phases and lights, the 30 s limit and the race over, the projection, standings, wrong way, the split times and the debug start (its untimed first lap).
- `packages/game/test/vehicle.test.ts`: a car placed on a piece's frame faces along the track with the offset to its right.
- `packages/game/test/track-drive.test.ts` (game data): every layout's entries chain under the append rule and our guide's pieces follow them (backward entries only in medium t03/t04/t05); a 20-car grid fits every layout's start piece (no slot clamped, cars over 5 m apart) and holds still for 2 s; two cars driven by the original's AI ([ai.md](ai.md)) race one lap from the original's grid on all 18 layouts with every environment collider, and each counts its eighths and finishes. That passes only for this exact start: see the known problem below.

## Known problems

- **A car can stop off the road for good.** The two-car race is sensitive to its starting conditions: with one extra physics step before the cars are placed (our scratch race check, 2026-12-07), the car in grid slot 1 (+6 m) on t05 medium leaves the road near 9,100 m, ends up about 15 m off the driving line at 10,313 m, resting on one wheel at 0 m/s, and stays there to the 480 s cap without finishing. The fallout test doesn't fire (a wheel is down, it is well within `trackpiece_reset_distance` and no wheel is at the road's edge) and the stuck recovery of the line follower that drove that run (`Autopilot`, before the original's AI) doesn't get it out, so nothing puts it back. On the same run t06 medium has one respawn (car 0 at 152 s, a scenery wreck at 11,593 m), within the test's limit. The earlier grid (from distance 0 of the driving line) happened not to hit this; the recovery is the gap, not the grid. Since the cars race with the original's AI (2026-12-07) the same scratch check finishes t05 medium, but in a run with slightly different AI inputs car 0 ended resting on the road's edge at 8,578 m, and the race test's own run does the same with car 1, so the test doesn't require t05 medium to finish ([ai.md](ai.md#known-problems)); with the alliance behaviour (2026-12-07) the scratch check's car 1 ends crawling and stopping near 8,190 m to the cap. **The original has no rule for this** (read, [executable/ai.md](../executable/ai.md#stopped-cars)): a wreck, the only way to a respawn, comes only from scenery contact, a wheel or contact below u 0.15 for 0.4 s, the edge catch, no health, or a fallout with no wheel down; the driver's tick has no idle timer, and the AI's stuck recovery only turns round a car whose nose points away from the track. So a car resting on its wheels clear of those stays in the original too; the gap is in how our edge and terrain physics let a car come to rest there, not in a missing rule. Nothing was added.
- **Fixed (ours, 2026-12-08):** the stuck rule in `recovery.ts` (slower than 5 m/s, up more than 60° from the track's, for over 3 s → wrecked as `stuck` and put back) covers a car left tilted against the edge. A car resting level off the road is still not put back.

## Open questions

- Backward entries and reversed racing: which piece the original's fraction and lengths use when join directions toggle.
- The line's and the grid's place against the painted grid.
- Driver states 7, 10, 11 and 12, the mode with id 8, the posters of events 5 and 0, lap bookkeeping across a respawn, and the final-stretch cue's reader.
- Mirror mode and the `rev_*` road meshes.
