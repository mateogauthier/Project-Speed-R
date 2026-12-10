# Menus

The web app draws its own front end instead of the original's screen definitions ([../formats/menudefs.md](../formats/menudefs.md)): their art is made for 4:3 at low resolution and some of it is broken once extracted. The original's pause menu, race placings and race end menu are still drawn from their definitions (`front-menu.ts`, `race-summary.ts`).

## From the original

- The items and their order, and every text the original has (menu items, titles, prompts, the stat captions, "Laps", "Num Opponents", the route lengths), from the chosen language's string table.
- The section colours: red for the home and race settings, blue for the player screens, orange for the options and green for the speed class (the original's selection box colours).
- The single race chain's order: mode, speed class, character, event (track), track (route).
- The cars' names, drivers, teams, colours and four ratings (the vehicle registry, `game/vehicles.json`).

## Ours

- The layout, shapes, icons and animation, made for any window shape (one unit is a hundredth of the widest 16:9 frame that fits).
- The fonts: Saira Condensed and Archivo (OFL, `@fontsource`), standing in for the original's Bullet and Chalet Book Bold, which ship only as bitmap atlases.
- The home screen leaves out the track editor and the tutorial (not planned) and the PC's quit. Multiplayer, replay and the championship show as coming soon.
- The options screen: the language, any of the original's ten string tables, saved in the browser (`speed-r.language`); without a choice the browser's language picks one. Confirming reloads the page in the new language, back on the options. Below it, the controls.
- The controls screen: every driving action with its binding, for the keyboard or the gamepad (left and right switch). Confirming an action waits for the next key, or pad button or stick push, and binds it in place of the action's bindings on that device (`InputManager.rebind`); Escape cancels the wait, so the pad's back button can still be bound. A last row puts the shown device's defaults back. The bindings are saved in the browser (`speed-r.bindings.v2`), shared with the race's prompts and the older controls panel the pause menu opens. The menus ignore input for 0.3 s after a binding is caught, so the same press doesn't also confirm.
- The car screen shows the car's model turning on its own small renderer, and its ratings as bars.
- The track and route screens draw the layout's driving line from above (`layoutPath`, the splines sampled) with the start line at 0.9 of the last piece, and the route's lap length.
- The race settings screen (laps 1–5, opponents 0–5, none in a time trial) replaces the old setup form, which only shows now when a track fails to load.
- The cards' descriptions, a few prompts ("Coming soon", "Change", "Start race") and the controls screen's texts and action names are ours, in English and Spanish; the other languages show the English.
- The menu music: the server operator's own songs, listed in `music/playlist.json` (file, title, artist; see [music/README.md](../../music/README.md)) and kept out of the repository with the songs. They play shuffled, in turn, while any of our menu screens shows, and fade out when a race starts; coming back to the menus picks the song up where it stopped. A "now playing" plate in the bottom right names the song and who made it: large for 6 s when a song starts, then small, with next-song and mute buttons (mute is saved in the browser, `speed-r.menu-music-muted`). Without a playlist the menus are silent. The original's menus play its own score instead (not used).
- Keyboard (arrows, Enter, Escape), mouse and gamepad (front-menu.ts's pad polling) all drive the screens. The screens listen to keys before the driving controls do, which mark their bound keys as used.

Code: `apps/web/src/menu-screens.ts` (the frame, `ListScreen`, `SettingsScreen`, home and options), `controls-screen.ts`, `menu-music.ts`, `single-player.ts` (the chain, `CarPreview`, `RouteMap`), wired in `main.ts`. `#front=<screen>` opens one for screenshots: `options`, `controls`, `single`, `speed`, `car`, `track`, `route`, `race`.
