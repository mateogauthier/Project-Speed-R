# Race HUD, pause menu and race end

The web app draws its own race HUD, pause menu, race placings and race end menu, in the menus' style ([menus.md](menus.md)), instead of the original's 640 × 480 screen definitions, whose art is low resolution and made for 4:3. The `originalhud` flag in the address draws the original's HUD from its definition instead (`original-hud.ts`), for comparison; our start lights stay.

## From the original

- What the HUD shows, from the player HUD updater (`SRHUDUpdaterPlayer`, `0x0042b540`): the place and the lap as "n/count", the speed as three digits, the boost bar's fill and the health as ratios, one mark per stored boost (up to four), the car-fu points, the split-time list with each driver's portrait (`hud_splittime_<code>`), and the wrong-way, final-lap (2.5 s), new-best-lap (5 s) and finish (2.5 s, "You Win" or "<driver> Wins") notices.
- The health colours and thresholds: green above 0.7, yellow above 0.3, red at or below, pulsing while health is low.
- The texts (Pos, Lap, Car-Fu Points, Km/h, the notices, Boost Ready!, Health Low!, the pause menu's items and Resume) from the language's string table.
- The pause menu's items: resume, restart and quit (the championship's and the editor's are left out), and the rivals' lines with their portraits (`portrait_<vehicle>`).
- The end of a race: the placings first (every driver by place, with the race time and best lap; "--" for a time not set), continue, then the end menu (view replay, restart race, main menu; the championship's next race and podium left out), with the original's texts.

## Ours

- The layout, kept to the window's corners on any shape (one unit as on the menus): standings top left (the player's highlighted row gives the place, so there is no separate place plate), the rivals' lines bottom left, lap top right, the dial bottom right (the car-fu points plate is hidden for now), the start lights top middle, the notices and car-fu popups in the middle.
- Everything is drawn in code (HTML, CSS and SVG); the only original images are the drivers' portraits, cropped to their visible part (they sit in a corner of their textures): the standings' to a square in a round frame, the rivals' lines' whole, since they come with their own frame.
- The dial (no text labels for the bars, icons instead): the engine speed round the outside, white, over a red band from the lowest up-shift speed to the engine's top speed (the fill turns red in the band and pulses at 98 %, and the gear chip's outline turns red); the speed in the middle; the gear in a chip under it (N held on the grid, R reversing); the boost bar on the left with a bolt that lights up when the bar is full, and the health on the right with a shield in the health's colour (pulsing with it when low); one bolt per stored boost along the bottom, outlined when empty, the newest popping, all glowing when the four are stored; and a note beside it for 1.2 s after a new boost ("Boost Ready!") or while health is low.
- The standings list every car (the original shows four around the player). The player's row shows its race time, a rival's row its gap at the latest split mark both passed on the same lap.
- The car-fu popups name the move (from the moves' debug names, English only) with its score, in place of the original's popup images.
- No control prompts and no debug readout during the race; the bindings are on the controls screen.
- The pause menu adds the controls screen (back returns to the pause menu). Back (Escape, the pad's back) resumes, as the pause button does; the race shows dimmed and blurred behind the menu, and the HUD hides while any of these screens shows.
- The placings show each driver's portrait and name with the car under it, and a card with the player's place (a gold, silver or bronze trophy on the podium), race time and best lap. The end menu starts on restart; replay shows as coming soon, and back returns to the placings. The pause button does nothing on these screens. With more than seven drivers the rows scroll (up and down, or the wheel), opening on the player's row.
- The rivals' lines: a rival in a car-fu hit with the player, passing or passed by the player (after 20 s of race time, as the original) or taking first says one of its lines for that event, picked at random, at most one every 4 s. The line plays its recording through the original's speech event and its text shows while it's spoken ([executable/audio.md](../executable/audio.md#speech)).

Code: `apps/web/src/race-hud.ts` (the HUD), `menu-screens.ts` (`pauseScreen`), `race-end.ts` (`PlacingsScreen`, `endMenuScreen`), wired in `main.ts` (the values each frame, the car-fu points and rivals' lines in `chatter`, the pause in `setPaused`, the end screens in `buildRaceMenus` and `showResults`). `#front=summary` shows the placings with sample rows.
