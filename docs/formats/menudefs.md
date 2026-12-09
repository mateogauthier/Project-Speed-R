# Menu definitions (`ui/menudefs/*.xds`)

The original's front end is data-driven: each screen (main menu, options, championship screens, the in-game HUD, loading, credits…) is one XDS file in `ui/menudefs/`, 118 on the PS2 disc. Most screens come in a 4:3 and a 16:9 version (`_4x3`, `_16x9`). `srpupdefs.xds` in the same folder has a different root struct (72 bytes) and is not a screen; it isn't decoded yet.

Decoded by `decodeMenuDef` (`packages/formats/src/menu-defs.ts`); the extractor writes `ui/menus/<screen>.json`.

## Layout

One section of root objects (class id 12), one per **window**, in file order, parents before their children:

| Part                    | Size      | Content                                                                                                                                                                         |
| ----------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Window (root struct)    | 208 bytes | the window's path in the first 128 bytes (slash-separated, e.g. a `RootMenuWindow/<screen>Window/…` chain; one path on the disc ends in a slash), its class name in the last 80 |
| Property (array member) | 68 bytes  | the property's name in the first 64 bytes, then a pointer; its value is the element's string tail, always text (numbers, comma-separated vectors, flag lists, Lua code)         |
| Widget (array member)   | 104 bytes | the widget's type in the first 96 bytes, then its property count and a pointer; its properties are a nested property array                                                      |

A window's members are its property array and, when it draws something, its widget array; the two are told apart by element size (68 and 104).

## What the data shows

- **Window classes** (count over all screens): mostly plain labels and windows; then carousel items, help texts, arrow pairs, menu items (`SRUIMenuItem`, in list boxes), buttons, breadcrumb displays, auto-spacing containers, preview list boxes, option items, unlockable list boxes, and a few one-offs (code entry, credits, split times).
- **Widget types**: images (by far the most, `image_file` names a texture), text and text containers, time displays, 3D models (`SRUIClumpWidget`), videos, gradients, image animations and text columns.
- **Common properties**: `relative_position` / `absolute_position` (x, y[, z] in screen units; the 4:3 screens use about 640 × 448), `base_flags` (`visible`, `active`, `selectable`, `right_justify`, `poll_unlockables`…), `dimensions`, `max_widgets`, `num_display_objects` (rows shown by a list box), colours as four floats (`button_colour_dark`/`_light`, `text_colour`, `bg_colour`), `font_name`, `text` (a string id in brackets, looked up in `ui/language/`), and `unlockable` (a game-state condition that greys or locks an item).
- **Behaviour** is Lua 5.0 in properties named after events: `oncreate`, `onfocus`, `onfocuslost`, `onclick`, `onlocked`, `onunlocked`. They call engine functions (play a sound event, change screen, start a mode, read or set object parameters) and set script globals.
- The main menu: a background video, the logo, a title, a list box of seven items (single player, multiplayer, options, track editor, tutorial, replay, and a PC-only quit), a preview list box that slides in a picture for the focused item, up/down arrows bound to the list, a help line with the accept button's icon, and a mouse pointer.

## Texts and images

- **Texts**: `ui/language/<language>.xds` (and the tutorial, tip, speech and subtitle files there) are string tables: one object per string, an id then its text (Latin-1). A menu's `[ID_<id>]` looks up `<id>` (`decodeStringTable`, `menuText`); the extractor writes `ui/language/<file>.strings.json`. Eleven files in that folder have another shape and are skipped. Languages include `spanishamerican`.
- **Images**: a widget's `image_file` is a texture name; the resource sets (`resourcesets/ntsc4x3/*.xml`, `ntsc16x9/`) map each name to a NIF under `ui/images/`, which holds only the texture. The extractor writes those NIFs as PNG too and the maps as `ui/menus/textures-4x3.json` / `-16x9.json` (name -> PNG). 235 of the 244 names resolve; the tutorial help images don't decode yet, and a few names the menus use (e.g. the main menu's up arrow) are in no resource set of those folders.

Read from the data only; how the engine lays out and animates these (the classes above in the executable) is in the RE loop's notes for the `ui` subsystem.

## In the port

`apps/web/src/front-menu.ts` builds the main menu from `ui/menus/main_menu.json`: positions on the 640 × 480 screen (the background video panel is 480 high), images through the texture map, texts in Latin American Spanish for Spanish browsers (else American), the items' light/dark swap on focus and the preview pictures. Single player opens the race setup and options the controls; the rest show in the grey of locked items. Ours: CSS fonts instead of the font atlases, the row pitch, and a tinted panel where the video plays. To confirm in PCSX2: the logo overlaps the list as drawn here, so the original may draw it smaller.

The single race chain in the port: main menu → single player (single race, time trial) → speed class (`pregame_speed_selection`, a list) → character (`pregame_character_selection_4x3`, a carousel of the 25 drivers whose items are the vehicle ids) → track (`pregame_track_env_selection_4x3`, a carousel: focused item at the container's position, neighbours `custom_separation` to each side at `first_degree_scale`, wrapping) → track type (`pregame_track_type_selection_4x3`; reverse types grey, forward racing only) → our race setup (laps, opponents) with the class, car, track and layout picked. The original chains its screens through a script (`MODE_MENU_FLOW`, not read), so this order is ours. The character screen's stat bars show the vehicle registry's four ratings, in the bars' order (speed, acceleration, handling, strength: deduced from their count and order), each bar cut to its value (ours: how the original fills them isn't read). Help prompts: an auto-spacing container lays them out in a row, otherwise each sits at its own offset (right-justified ones end there). To confirm in PCSX2: the white splash of the track screens' background tiles, and the translucent box behind some driver portraits.

Gamepad (ours; the original's front-end action map isn't read): on the standard mapping, the d-pad or left stick moves (held directions repeat after 0.4 s, then every 0.12 s), the bottom face button accepts and the right one goes back; on our race setup, accept starts the race and back returns to the track type screen. Not yet tried with a real pad. The help prompts show the keys of the device last used: Enter and Esc on the keyboard, the pad's own buttons (A/B, ✕/○, B/A on Nintendo pads; the engine's glyph table and family detection) after a pad input.

The pause menu (`pause_menu`) has no background, so it is drawn over the race; resume, restart and quit work, and the championship and editor items (modes the port doesn't have) are left out. It has no back action: the pause button closes it.

The end of a race: the placings (`singlerace_summary` with its row template `singlerace_summary_labeltemplate`: bands, title, column headers, one row per driver at the list box's pitch, its height over its rows) and then the race end menu (`game_end_menu`: restart and main menu work; replay grey; the championship's next race and podium left out). Ours: "--" for a time a driver didn't set, and the player's row in the accent colour.

## The race HUD

`game_hud_4x3` is the race HUD. The web app draws its position box (`Pos3`), lap counter (`LapCounter`) and speedometer (`Speedo3`) with `apps/web/src/original-hud.ts`, filled as the player HUD updater (`SRHUDUpdaterPlayer`) fills them: place and racer count, lap and laps, the speed as a three-figure number, the boost and health curves, one glyph per stored boost, the low-health and boost glyphs, and the new-best-lap note. Ours: the fonts (CSS, drawn at 0.72 of the size in the font name), how much of a curve shows for a ratio, the speed arc against the class top speed, and the gear under the units. `&ourhud` shows our old HUD instead.

It also draws the wrong-way and final-lap notices (`WrongWay`, `FinalLap`, with the language's texts) and the split-time list (`SplitTimes`, an `SRUISplitTimeContainer`): its row template (`SplitTimes/1`) repeated every `vertical_spacing` (40) down, the player's row on `hud_splittime_player` tinted by `colour_player_first` or `colour_player_not_first`, the others on `hud_splittime_other`. Each row has the driver's portrait (`hud_splittime_<code>`, the vehicle registry's two-letter `code`; 27 of them in the texture map) and name (the registry's `driver`), the place and a time: the player's race time, or a rival's gap at the latest 30 m split mark both have passed on the same lap. Ours: which four drivers (by place around the player), the gap's sign and no gap across laps. The finish notice also takes the winner's driver name.

Read in the player updater (`0x0042b540`): the health curve (`Speedo3` widget 3) is tinted each frame by the health ratio, green (30, 169, 44) above 0.7, yellow (255, 246, 47) above 0.3, red (227, 0, 0) at or below; the boost curve isn't tinted. With low health, the health curve and the low-health glyph pulse (`0x00489910`, a sine through the fast approximation `0x0048ad20`: period 0.5 s, from 0.25 to 1); the port pulses their opacity, which is ours (what the pulsed value drives, `0x0048a800`, isn't read). The new-best-lap note lasts 5 s. The boost glyph is steady and pulses the same way for 1 s after the bar becomes a boost (the bars' `+0x60` flag; the port sees it as the boost count going up). The finish notice (`PlayerWins`, owned by the game updater `0x0042a7a0`, text set by `0x0042a950`) shows [ID_YOU_WIN], [ID_XXX_WINS] with the winner's name, or [ID_YOU_LOSE], hidden 2.5 s later (`hide_playerwins`, `0x0042ad90`); the port shows it when the player finishes, which is ours (the triggering events aren't read). Not done: the countdown (`GOTIMER`, a model clump) and the "press B for boost" help texts.
