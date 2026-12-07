# Race flow

How a race runs in the prototype: the start grid, the countdown, laps, timing and the finish. The code is `Race` and `gridSlot` in [`packages/game/src/race.ts`](../../packages/game/src/race.ts). The game app (`apps/web`) drives it and shows the HUD and the results.

What comes from the game's data, and what is our own choice, is marked below. The original's race rules live in the executable and haven't been reverse engineered yet. Every value we chose is a named constant in `race.ts`.

## From the data

- **Start/finish line: distance 0 of the layout's driving line**, i.e. the start of the layout's first piece (see [formats/track-layout.md](../formats/track-layout.md)). On all 18 forward layouts, the front edge of the painted start grid (road segments with surface 2 in the `.trk` file, see [formats/trk.md](../formats/trk.md)) projects onto the driving line exactly there.
- **Grid length:** the painted grid runs 120–349 m back from the line (Grand Prix shortest, Thunderhead longest), across the full road width (22.6 m).
- **Laps:** each race in `game/champ_struct.xds` (98 races in 4 classes) has a track name, a layout, four flag bytes and an int that is 2 for every race. The executable has `GASetNumLaps` and a lap counter, so we read that int as the lap count, but nothing else confirms it yet. Of the flag bytes, the third is set on about a third of the races (probably the reverse direction: the executable passes a "forward" or "reverse" direction in from Lua), and the fourth on exactly the Class 4 `MIRROR_n` championships (mirror mode).
- The executable's strings also name a countdown mode, a final-lap bell, lap records and missed checkpoints, so the original has all of these, but their rules are unknown.

## Our choices

| Rule             | Value                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grid slots       | Two staggered columns 4 m either side of the driving line, pole on the left, 6 m behind the line, then every 7.5 m. 7.5 m is one repeat of the painted grid texture (V repeat 13.333 per 100 m), which shows two staggered rows of boxes per repeat.                                                                                                                                                                               |
| Countdown        | 3 s; the cars get no input until it ends.                                                                                                                                                                                                                                                                                                                                                                                          |
| Laps             | 2 by default (see above); 1–5 in the menu.                                                                                                                                                                                                                                                                                                                                                                                         |
| Lap counting     | On a continuous race distance, from the furthest point reached, so backing over the line can't count a lap and driving back and forth doesn't either. After a respawn (put back for a run-up, or past a jump's gap) the distance carries on from the respawn point, on the lap of the furthest point reached; other jumps of more than 50 m between steps (the guide snapping elsewhere) carry on from the furthest point reached. |
| Wrong way        | Moving backwards along the track faster than 3 m/s for 1 s.                                                                                                                                                                                                                                                                                                                                                                        |
| After the finish | The car coasts with no input; the results show each lap, the best lap and the total.                                                                                                                                                                                                                                                                                                                                               |
| Wrecks           | The original's rules: see [vehicle-physics.md](vehicle-physics.md#wrecks-and-respawn).                                                                                                                                                                                                                                                                                                                                             |

There are no checkpoint objects: the continuous race distance along the driving line plays their role. The `.trk` files may hold the original's checkpoints; `SRGbRangeLODData` and `SRTrackPieceSaveData` aren't fully decoded.

## Tests

- `packages/game/test/race.test.ts`: grid slots, the countdown, lap counting and timing, the finish, backing over the line, teleports, wrong way and standings, on a synthetic track.
- `packages/game/test/track-drive.test.ts` (game data): two cars race one lap from the grid on all 18 layouts, with every environment collider, and both finish.

## Open questions

- The real lap count, grid size and slot positions, countdown length and finish rules.
- Reverse layouts (the `rev_*` road meshes) and mirror mode.
