# Open work

What's known to be missing or wrong in the prototype, with where to look. Written on 2026-12-09 after playtesting; nothing here is confirmed in PCSX2. Each item points to the page with the details; addresses are the executable's.

## Driving and road edges

- **Cars still catch on the road's edge.** A car that hits the edge can stay sliding against it: the drift rule restarts the slide every tick while it's pressed against the edge at an angle, its thrust follows its motion along the edge and its tyres don't grip. `handling.ts` now holds the slide off after 0.5 s against the edge (`edgeEscape`, ours), which frees it in about 2 s. The underlying difference: the original's edge catch (`0x004df420`) keeps a car 0.7 inside the edge point, but our road shape (`road-shape.ts`) lets the body reach the edge's rising part (contact `u` about 0.24, just inside the grind strip's 0.17–0.23), where no edge rule runs. To check: the capsules' contacts with the outline near points 1 and 7, and whether the original's capsules reach that part at all. See [executable/road-edges.md](executable/road-edges.md), [executable/vehicle-handling.md](executable/vehicle-handling.md#slide-state-0x004d9130).
- **Handling feel** needs tuning against the original in play (players report it as close but not right).
- **The original's speed-up pad trigger** isn't read: ours is the pad's grid with a 2 m height (`speedup-pads.ts`). Candidates `0x0045ce30`, `0x0045d1d0`, `0x004d8710` (the last keeps a per-car list of used pads, so each pad pushes once).

## AI

- **Cars fall off at loop entrances.** In two-car AI races about one car in five is wrecked by the edge catch (`edge-catch`), all at loop entrances (t03 short at 1698 and 2717 m, t05 short at 1540 and 2005 m): the car goes airborne at the entrance, slides, loses its speed on the wall (56 to 17 m/s in 2 s) and falls. To check: what launches it, and the original's loop handling. The two-car race harness is the one in `packages/game/test/track-drive.test.ts`.
- **The AI's throttle** in those races is 0.7 (the arbitrator's scale, `0x004f1c10`: class 1's `speed_scale` 0.9, the form and the track length); in a race with a human, the alliance pacing changes it.
- Not built: avoiding obstacles (the AI cars drive into them, breaking them above 20 m/s and losing health) and steering for speed-up pads (`0x003db890`), `post_race_braking`. See [executable/ai.md](executable/ai.md).

## Visuals

- **Scenery across the road**: a start-gate building filled the road on t05 medium; `road-blockers.ts` hides scenery the driving line meets at a car's height (ours). Reported still visible in play once: unconfirmed whether it's that mesh or another object above 3 m or beside the road.
- **Dark panels floating in the sky** on t05 (seen in play): not identified. Candidates: the `corona_cards` and `billboards` groups (glow cards drawn as opaque quads?), or level-of-detail models placed wrong.
- **The boost flame**: the engine trail is read (`0x004c5bf0`, [executable/car-effects.md](executable/car-effects.md)), but the long flame only with a boost is ours; the original's boost effect is probably one of the car objects at `+0x1b8` to `+0x1c0` (`+0x1b4` is the tyre trails, whose flame row shows under the wheels with a boost).
- **The track's light coronas** (`0x003f2850`, `0x003f21d0`): what enables them isn't found. The sun's lens flare (`0x00431660`) needs a `sun_disc` node no PS2 track has.
- **The menus' background video** (`greyscale_loop.bik`) is imitated with CSS; playing it needs the Bink videos converted at extraction.
- **HUD**: the countdown (`GOTIMER`, a model clump), the help texts ("Press B for Boost"), the MPH option (`speed_units_mph`, `0x0042c3d0`), the time-trial HUD. When the original shows `PlayerWins` (events 6 and 0xE of `0x0042ad90`) isn't read. See [formats/menudefs.md](formats/menudefs.md#the-race-hud).
- **The car-fu popups, points and the rivals' speech** use rules of ours (when, how long, where), apart from the overtaking lines' 20 s of race time; the original's (the HUD updaters and the speech manager) aren't read. The lines play their recordings ([executable/audio.md](executable/audio.md#speech)).
- **The results table** shows car names; whether the original's `[ID_NAME]` column is the driver or the car isn't known.

## Other

- Championship and profile data (`SRPlayerProfile`, `SRChampionshipVehicle`, points `0x00406e60`), replays, cheats.
- **The zone**: its look in PCSX2 (the particles' depth settings and the flashes' node are deduced, [executable/car-effects.md](executable/car-effects.md#the-zone)).
- **The Wii's screen filter**: the grade over the whole picture through the road and car mask is read but not built ([executable/post-effects.md](executable/post-effects.md#the-wii)); whether to offer it as an option is open.
- A history rewrite of four early `re/tooling` commits that carried machine-specific settings (`ba37d91`, `ab2085f`, `76958cb`, `b6aa59f`) was left for the end.
