# Menus

The web app draws its own front end instead of the original's screen definitions ([../formats/menudefs.md](../formats/menudefs.md)): their art is made for 4:3 at low resolution and some of it is broken once extracted. The race HUD, pause menu, placings and race end menu are ours too ([hud.md](hud.md)).

## From the original

- The items and their order, and every text the original has (menu items, titles, prompts, the stat captions, "Laps", the route lengths), from the chosen language's string table.
- The section colours: red for the home and race settings, blue for the player screens, orange for the options and green for the speed class (the original's selection box colours).
- The single race chain's order: mode, speed class, character, event (track), track (route).
- The cars' names, drivers, teams, colours and four ratings (the vehicle registry, `game/vehicles.json`).

## Ours

- The layout, shapes, icons and animation, made for any window shape (one unit is a hundredth of the widest 16:9 frame that fits).
- The fonts: Saira Condensed and Archivo (OFL, `@fontsource`), standing in for the original's Bullet and Chalet Book Bold, which ship only as bitmap atlases.
- The home screen shows the project's own wordmark, "Project Speed-R" (the original's logo art isn't used). It leaves out the track editor and the tutorial (not planned) and the PC's quit. Replay and the championship show as coming soon; Multiplayer opens the online lobby ([online.md](online.md)). In place of the other screens' prompts, it has two icon links (their names as tooltips): the GitHub mark to the project's repository and an issue mark to its issues page.
- The options screen: the language, any of the original's ten string tables, saved in the browser (`speed-r.language`); without a choice the browser's language picks one. Confirming reloads the page in the new language, back on the options. Below it, the graphics, the controls and the player's name in online matches.
- The graphics screen (ours, `graphics.ts`): resolution (50 to 200 % of the screen's own), anisotropic filtering (off to 16×), antialiasing (off to 8× MSAA) and the tracks' screen filter (full, PS2, off). Anisotropy and antialiasing offer only what the GPU supports. Changes apply at once and are saved in the browser (`speed-r.graphics`); the canvas's own antialiasing, used without the screen filter, applies after a reload. It's on the options only, not the pause menu.
- The controls screen: every driving action with its binding, for the keyboard or the gamepad (left and right switch). Confirming an action waits for the next key, or pad button or stick push, and binds it in place of the action's bindings on that device (`InputManager.rebind`); Escape cancels the wait, so the pad's back button can still be bound. A last row puts the shown device's defaults back. The bindings are saved in the browser (`speed-r.bindings.v2`), shared with the older controls panel of the fallback setup form. The pause menu opens the same screen. The menus ignore input for 0.3 s after a binding is caught, so the same press doesn't also confirm.
- The car screen shows the car's model turning on its own small renderer, and its ratings as bars.
- The track and route screens draw the layout's driving line from above (`layoutPath`, the splines sampled) with the start line at 0.9 of the last piece, and the route's lap length.
- The race settings screen (laps 1–5; a race always has 20 cars, the player and 19 AI rivals, and a time trial none) replaces the old setup form, which only shows now when a track fails to load.
- The cards' descriptions, a few prompts ("Coming soon", "Change", "Start race") and the controls screen's texts and action names are ours, in English and Spanish; the other languages show the English.
- The menu music: freely licensed songs (Pixabay) in `music/`, listed in `music/playlist.json` (file, title, artist) and credited in [music/README.md](../../music/README.md). They play shuffled, in turn, while any of our menu screens shows, and fade out when a race starts; coming back to the menus picks the song up where it stopped. A "now playing" plate names the song and who made it, with next-song and mute buttons. It's docked at the window's right edge with only a tab (the bars) showing, so it covers nothing; it slides out for 4 s when a song starts, on hover or keyboard focus, or while a click on the tab pins it open (mute is saved in the browser, `speed-r.menu-music-muted`). Without a playlist the menus are silent. The original's menus play its own score instead (not used).
- Keyboard (arrows, Enter, Escape), mouse and gamepad (front-menu.ts's pad polling) all drive the screens. The screens listen to keys before the driving controls do, which mark their bound keys as used.

Code: `apps/web/src/menu-screens.ts` (the frame, `ListScreen`, `SettingsScreen`, home, options and graphics), `graphics.ts` (the graphics settings), `controls-screen.ts`, `menu-music.ts`, `single-player.ts` (the chain, `CarPreview`, `RouteMap`), wired in `main.ts`. `#front=<screen>` opens one for screenshots: `options`, `graphics`, `controls`, `single`, `speed`, `car`, `track`, `route`, `race`.
