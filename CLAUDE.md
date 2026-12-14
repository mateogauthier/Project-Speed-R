# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A browser-based engine for _Speed Racer: The Videogame_ (2008, PS2/Wii). It is **not an emulator**: it's a new TypeScript engine (renderer, physics, input, game rules, multiplayer) that loads the original game's data, which is extracted from the server operator's own disc. Roadmap and rationale are in [docs/PLAN.md](docs/PLAN.md), decisions in [docs/decisions.md](docs/decisions.md), and a docs index in [docs/README.md](docs/README.md). Licence: MIT.

**Distribution model (user's decision, for private use with friends):** the server runs the extractor on `dumps/` → `extracted/` and serves those assets to authenticated (invited) players. Friends never upload anything. Keep asset serving behind auth. The client loads assets only through an `AssetSource` abstraction, and `formats`/`extractor` stay browser-compatible, so the project can move to in-browser extraction if it ever goes public. Don't re-argue this model unless public release comes up.

**Status:** Phase 1 (asset pipeline) is mostly done, and Phase 2 has a prototype that races any car on any track. `packages/formats`, `packages/extractor`, `packages/engine` (assets, input, prompts, chase camera), `packages/game` (driving line, Rapier world, handling with the road edge, race flow, the original's AI) and `apps/viewer` / `apps/web` (racing AI opponents) exist; `packages/server` runs online races (`RaceSim`, game) over a WebSocket: players in the first seats, bots in the rest, browsers correcting their copy to its snapshots and running the player's own car ahead (`prediction.ts`), with a lobby of rooms that players create, set up and join from the web app's Multiplayer menu ([docs/gameplay/online.md](docs/gameplay/online.md)).

**Current focus (decided 2026-12-06): Phase 2.5, rebuilding the gameplay from the original executable** with Ghidra (camera first as the pilot, then handling, grinding, race rules, AI). The camera, the handling, jumps and respawn, the road edge, the race rules, the AI (with its alliance behaviour: car-fu, pacing and the player attraction; without the few parts listed in docs/executable/ai.md), the player's input mapping (docs/executable/player-input.md) and the bars and car-fu (docs/executable/boost-and-car-fu.md) are rebuilt (read statically, not yet confirmed in PCSX2); the AI's track sense follows the original's writer `0x004e8110` where our guide and profiles allow. Rules, known facts, tooling and order of work are in [docs/executable/README.md](docs/executable/README.md). Open question: ODE or Rapier for the cars ([docs/decisions.md](docs/decisions.md#open)).

## Commands

pnpm workspace, Node ≥ 22, TypeScript run directly via `tsx`/Vitest (packages export `src/index.ts`, so there is no build step).

```sh
pnpm install
pnpm test                      # all tests (Vitest)
pnpm vitest run packages/formats/test/nif.test.ts   # one test file
pnpm vitest run -t "CSM1"      # tests whose name matches
pnpm typecheck                 # tsc --noEmit over all packages
pnpm format                    # Prettier (format:check in CI)
pnpm extract                   # dumps/*.iso -> extracted/assets (+ manifest.json)
pnpm cli ls <disc.iso|x.zip>   # list a disc image or zip
pnpm cli nif2glb <in.nif> <out.glb>
pnpm viewer                    # asset viewer on http://localhost:5173 (needs pnpm extract)
pnpm web                       # drivable prototype on https://localhost:5174 (needs pnpm extract; certificate below)
pnpm server                    # race server on port 5180, reached through pnpm web at /race (wss); #server=<host:port> for another
pnpm cli verify                # hash the PS2 image against the known dump
pnpm tool:nif survey|tree|block|textures ...   # NIF inspection (tools/)
pnpm tool:xds survey|tree ...                  # XDS inspection (tools/)
```

Visual checks: run `pnpm viewer`, then `tools/screenshot.sh out.png 'm=<model.glb>&view=iso'` (headless Chromium). For the game (HTTPS): `pnpm web`, then `PORT=5174 BUDGET=120000 tools/screenshot.sh out.png 't=t01&l=short&car=mach_6&go&at=800'`. Software WebGL manages only a few frames, so use the data tests for driving behaviour.

`pnpm web` serves HTTPS with a self-signed certificate (`@vitejs/plugin-basic-ssl`), or with `certs/dev.pem` and `certs/dev-key.pem` if present (e.g. from mkcert; `certs/`, `*.pem` and `*.key` are gitignored, never commit them).

CI (`.github/workflows/ci.yml`) runs typecheck, format check, tests (without game data), the viewer build and a no-game-data guard. Human-facing rules and workflow are in [CONTRIBUTING.md](CONTRIBUTING.md); the code map is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Keep both current when conventions or structure change.

Tests that need real game data (in `extracted/ps2-raw/`) skip themselves when it is absent, so the suite also passes in CI without any game files. Exported glTF is checked with Khronos' `gltf-validator` in tests.

Every source file starts with:

```ts
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors
```

## Layout

`packages/` holds the libraries: `formats` → `extractor` → `engine` → `game`, plus `server`. `apps/` holds `web` (the game) and `viewer` (the asset browser). Each folder's README states its purpose.

- `packages/formats` must stay free of DOM and Node APIs, so the parsers can run in Node (server-side extraction, now) and in the browser (if the project goes public).
- Data-format findings go in `docs/formats/<format>.md`, indexed in [docs/formats/README.md](docs/formats/README.md). Findings from the executable go in `docs/executable/<subsystem>.md`. How the prototype's gameplay currently works is in `docs/gameplay/`.

## Reverse engineering rules (critical)

- **Never commit, stage or paste decompiler output, disassembly listings or Ghidra projects.** They're the original's copyrighted code. Keep them in `re-workspace/` (gitignored) or the scratchpad.
- Commit only descriptions in our own words (prose, formulas, tables, pseudocode with our own structure), citing function addresses, constants and setting names, and then our own implementation written from them.
- Confirm behaviour in PCSX2 where possible before building on it, and record what's confirmed and what's only read in each page.

## Game data rules (critical)

- **Never commit, stage or paste game data:** disc images, extracted files, or verbatim XML/Lua copied from the disc. Describe structures instead. `.gitignore` blocks `dumps/*` (except `warning.md`), `extracted/`, disc images and raw asset extensions, but still check what you stage.
- `dumps/` holds the user's own copies: `Speed Racer PS2.zip` / `Speed Racer Wii.zip` (torrentzip backups), plus the unpacked `.iso` (PS2, `SLUS_218.12`) and `.rvz` (Wii) as working copies. Don't unpack the multi-GB images inside the repo without asking. Ad-hoc inspection goes in a scratch location, and pipeline output goes in `extracted/`.
- Never embed console encryption keys in the repo.

## PS2 disc facts (verified)

- Game data is in `DATA/PS2.ZIP` (deflate zip). Inside it, `ps2_ps2/` has these subfolders: `game/`, `tracks/t01`–`t06`, `ui/`, `scripts/`, `resourcesets/`, `replays/`.
- Models, textures and track pieces are Gamebryo NIF **20.3.0.9**. `.trk` files are NIF containers with custom `SR*` blocks.
- Tuning values (vehicle, AI, cameras) are plain XML. `.xds` is the game's binary data format ("MabStream"): raw C++ structs plus string/array tails, with struct sizes _inferred_ by `parseXds`. See [docs/formats/xds.md](docs/formats/xds.md). The extractor writes `<file>.xds.json` (generic view with guessed fields) and typed `game/tracks.json` / `game/vehicles.json`. Add new typed decoders in `xds-registries.ts`.
- Lua 5.0 scripts ship with their source code. Audio is FMOD Ex: loose `DATA/PS2_PS2/SOUNDS/*.fsb` banks (PS-ADPCM; Wii DSP-ADPCM) that the extractor decodes to `sounds/<bank>/*.opus` (via `ffmpeg` when installed, else `.wav`) + `sounds/<bank>.json`, and one `.fev` event file (FMOD Designer: events by path, layers, parameters such as the engine's `rpm`), decoded by `parseFev` and written as `sounds/sraudio.json` with each sample linked to its asset ([docs/formats/fsb.md](docs/formats/fsb.md)). The web app plays the original's engine sound (`engine-sound.ts` in game: `rpm` = clamp(0.8 · rpm / `engine_max_rpm`, 0, 0.95), `002b` for humans, `002` at 0.7 for the AI; `music.ts` in game: the original's playlist of the `Music` group, the track's name as the theme, each track fading in over 2 s, the music category at half the option; `car-sounds.ts`: the human's skid and scrape, and `Game/Impact` from concrete, car contacts and edge impacts with one shared wait, and the boost, shunt, jack jump, speed-up, health refill, lap record, final lap and finish sounds from one-tick pulses (`HandlingState.sounds`, `VehicleState.sounds`, `RaceStats.personalBest`); `GameAudio` in engine plays the events with WebAudio, music streamed; [docs/executable/audio.md](docs/executable/audio.md)). Video is Bink 1.
- The executable (`SLUS_218.12`) is stripped, statically linked MIPS C++ (no symbols). Use Ghidra with ghidra-emotionengine-reloaded. About 185 `SR*`/`Mab*` class names and every settings key survive as strings, and they're the way in. ODE, Lua 5.0, FMOD, Gamebryo and libpng are linked in; identify and skip them. See [docs/executable/README.md](docs/executable/README.md).
- NIF details are in [docs/formats/nif.md](docs/formats/nif.md). In short:
  - The header's first fields are always little-endian.
  - PS2 `TexDesc` has extra `PS2 L`/`PS2 K` fields.
  - Texture format bit `0x10000` means GS-swizzled pixels and a CSM1 palette. **All** PS2 textures, flagged or not, use 0x80-based alpha (`alphaRange: "ps2"`).
  - `NiAlphaProperty` destination factor ONE means additive blending (glows, screens). It's exported as material `extras.blend = "additive"` and applied by `applyMaterialExtras` (engine).
  - Car decals (number roundels) use UV set 1 and are exported as a second blended primitive (`extras.layer = "decal"`). Sphere-mapped `NiTextureEffect` reflections apply to the nodes whose `effects` list names them (`carbody_ref`, windscreen) and are exported as `extras.envMap`.
  - Car colours are baked into each car's textures (no runtime tint). Player models are `game/models/vNN_<name>/vNNg<code>p.nif`; use `findCarModel`.
  - PS2 vertex data (positions, UVs, normals, colours) lives in `NiPS2GeometryStreamer`, decoded in `ps2-geometry.ts`.
  - Assets are Y-up (exported from Maya), so no axis conversion is needed for glTF.
  - Animation (34 files: the obstacle's glows, the scenery's scrolling textures, the countdown): controllers are parsed in `animation.ts`, written as node `extras.animations` and played by `NifAnimator` (engine) on the race's time. Euler keys turn X, then Y, then Z; quadratic tangents are in, then out ([nif.md](docs/formats/nif.md#animation)).
  - Material colour follows the NiVertexColorProperty modes. Most scenery is pre-lit (emissive-only, vertex colours × texture), so material diffuse is ignored there. Colours are written to glTF as linear.
- Track road meshes (`tracks/tNN/geo/*.nif`) carry no materials. Textures come from the matching `.trk` segment records and the track's `resources.xml`; see [docs/formats/trk.md](docs/formats/trk.md). Note that `NiLODNode` there means road _segment_, not level of detail.
- Track layouts (`tNN.xds`, see [docs/formats/track-layout.md](docs/formats/track-layout.md)): Hermite spline pieces + joins. Use `layoutPath` for a layout's driving order. Its join order comes from the data, but spline/direction come from geometry because join connector numbers aren't branch indices. Each baked `geo/*.nif` holds most of the network, not just its layout: it leaves out only the forks and jumps the layout doesn't use, and the original draws the rest (other routes included) and caps the open ends ([docs/executable/track-loading.md](docs/executable/track-loading.md), `end-caps.ts`).
- Environment physics (`physics/*.xds`, see [docs/formats/physics.md](docs/formats/physics.md)): one 100-byte shape struct for all types. Heightfield samples are **signed** int16; rotations apply X then Y then Z; boxes store their **full size**; capsules lie along local **Z**; a heightfield's rotation turns its position too (world = R · (position + local)). These were derived by keeping every layout's driving line clear and matching the terrain to the scenery; recheck with those tests if collision changes.
- Settings XML (`vehicle_settings_*.xml`, `cameras.xml`; see [docs/formats/settings-xml.md](docs/formats/settings-xml.md)): flat, attribute-free XML, parsed without a DOM. `world_settings.xml` shows the original uses ODE. The handling follows the original ([docs/executable/vehicle-handling.md](docs/executable/vehicle-handling.md)): `packages/game/src/handling/` is the model, with no physics engine in it, and `vehicle.ts` adapts it to Rapier ([docs/gameplay/vehicle-physics.md](docs/gameplay/vehicle-physics.md)). Constants in `handling/` are the original's; name every constant of ours and say that it's ours. Cars face −Z.
- Road profiles (`game/profile_dictionary.xds`, in `game/`, not `tracks/`; see [docs/formats/track-profiles.md](docs/formats/track-profiles.md)): class-17 NURBS outlines, decoded by `decodeProfileSplines` and built as the game builds them by `buildTrackProfile` (extractor output `game/profiles.json`). Profile x runs along the track frame's row 0 (the left), so point 1 is the right edge; profile u = 2 − the road texture's U.
- Road edges ([docs/executable/road-edges.md](docs/executable/road-edges.md)): the original's grind strip, edge catch, impact and edge lock, in `handling/edge.ts`, fed by `profile-section.ts` (points 1 and 7 of the two keys' profiles, and `u`, at the car). Pass the profiles to `TrackGuide.fromLayout`; without them no edge code runs.
- Race rules ([docs/executable/race-rules.md](docs/executable/race-rules.md), [docs/gameplay/race-flow.md](docs/gameplay/race-flow.md)): the original's, in `circuit.ts` and `race.ts`. The layout's entries chain in listed order, so the original's start piece is the guide's **last** piece and the line is at t = 0.9 of it; laps count by a wrap count plus 7 eighths of the piece-weighted lap fraction; the grid is rows of 3 and 2 on the start piece, human at the back; held there the clutch is out (`Vehicle.held`), so the throttle only revs the engine, and an engine at 5000–7000 rpm at green earns the start boost (`Handling.speedup`, the original's speed-up `0x004d8710`, also used by the AI's rolled start boost and a jump's whole turn). Forward racing only; medium t03/t04/t05 have backward entries whose join handling isn't read.
- AI ([docs/executable/ai.md](docs/executable/ai.md), [docs/gameplay/ai.md](docs/gameplay/ai.md)): `packages/game/src/ai/` is the original's AI, with no physics engine in it; `VehicleAi` (`ai/sense.ts`, the track sense made like the original's writer `0x004e8110` where our guide and profiles allow) drives a `Vehicle` through `DriverControls`, the handling's own inputs (throttle with no upper limit, steering positive left, a boost request per tick, the car-fu fields). Settings are read at runtime from `ai_settings_class<c>_class<c>.xml`. The alliance behaviour (`ai/alliance.ts`) asks for car-fu only when a human is near, and pulls cars towards the nearest human whenever one is racing (outside the race's last `end_of_race_disable_catchup_zone`), also from far behind; a car driven by `VehicleAi` never counts as human for it (ours), so races of AI cars only get just its pacing. Single races have no allies or rivals (the original reads them only in the championship). The original has no rule that respawns a car resting on its wheels (docs/executable/ai.md#stopped-cars); ours (`recovery.ts`, cause `stuck`) puts back a car slower than 5 m/s tilted more than 60° from the track's up for 3 s (a car climbing the edge's wall). `Autopilot` stays for the `demo` flag and comparisons.
- Boost, health and car-fu ([docs/executable/boost-and-car-fu.md](docs/executable/boost-and-car-fu.md)): the bars live in the handling's state (`handling/bars.ts`: fill, boosts, health; a respawn restores the health; at 0 the driver is destroyed, driver state 4 in `Recovery`: half a wreck's countdown with only life support, which can save it, then wrecked), the moves in `handling/carfu.ts` (inputs in `HandlingInput.carfu`, targets in `Handling.targets` from `Vehicle`), and car-to-car hits in `carfu-hits.ts`, judged by `Vehicle.afterStep` on the step's contacts. The zone (boost level 4) also has the player's `ZoneMode` camera, zone song (`ZoneMusic`) and particle cloud 95 m ahead (`zone-effect.ts` in game and web; [docs/executable/car-effects.md](docs/executable/car-effects.md#the-zone)). Ours: the roof doesn't start the self-righting (`ROOF_RIGHTING`), and the righting aims at the road normal; both kept cars from getting stuck in the two-car races.
- Player input ([docs/executable/player-input.md](docs/executable/player-input.md)): the human car also drives through `DriverControls` (`player.ts`, the original's `0x0042cf40`; `HumanDriver` gives each press to one physics tick). Pad defaults are the original's PS2 action map (`resourcesets/sr_default_action_map_ps2.xds`) on the standard mapping, with its dead zones (left stick 1/4, right stick 1/2, not rescaled). On a pad the d-pad strafes (not steers) and the right stick is car-fu (jack jumps), which zeroes throttle and steering while held; the keyboard bindings are ours, laid out like the pad (W A S D drive as the left stick, the arrows are the jack jumps as the right stick, every action has a key, no Ctrl since Ctrl+W closes the tab).
- Track frame ([docs/executable/track-frame.md](docs/executable/track-frame.md)): the original's up is the spline's up turned by the profile keys' **roll** (key offset 72, half-turns, cosine-blended, never wrapped), with the spline evaluated by **arc length** (`pieceFrame`, `TrackGuide.frameAt`). The spline's own up misses the banking (up to 90°). Grounded wheels still use ray-cast road normals.
- Road contact ([docs/executable/road-contact.md](docs/executable/road-contact.md)): the cars don't touch the drawn road mesh; the wheel rays and capsules meet the road's cross-section at the car (the keys' profiles in the track frame, swept along the track, three outline vertices skipped at each end), each normal turned to follow the track where it lies, with soft frictionless contacts (ERP 0.3, CFM 1e-6) solved like QuickStep, with the push-out speed capped at 1 m/s (ours; the original's is unlimited), and applied as impulses before Rapier's step (`road-shape.ts`). The `telemetry` flag logs kicks to the player's car and records its last 30 s (`trace.ts`; F9 saves a JSON trace to study or replay). The mesh is the fallback where there's no shape (no profiles, jump pieces).
- Screen filter ([docs/executable/post-effects.md](docs/executable/post-effects.md)): each track's `post_settings.xml` and `grading.nif` (extracted as `grading.png`) drive the original's glow, colour grade (it tints the glow only), burn-in and trails, in `packages/engine/src/post-effects.ts`, on 8-bit screen values, with buffers that grow with the screen by default (ours; `ps2post` for the original's 128/64). The palette's index channel (green) is ours until checked in PCSX2. The player car's boost, zone, speed and jump effects on it (rows 8–15 of the grading texture, more tint, glow, trails and blur, the zone's `pyros` emblem) are `CarScreenEffect` (`screen-effect.ts` in game) through `PostEffects.setCarEffects`; the pre-capture isn't done. The Wii's filter (grade over the whole picture through a road/car mask, `track_mask_fade`, `vehicle_mask_fade`) is read but not built.
- NIF parsers must consume each block exactly (block sizes are in the header). A size mismatch means a wrong field layout; fix it, don't loosen the check.

## Asset sources (decided)

**PS2 is the base, Wii is an optional upgrade layer.** The PS2 dump is required and supplies everything: all 6 tracks, pre-baked road meshes in `tracks/tNN/geo/`, the newer tuning XML and the Lua source. When the Wii data is present, its textures replace the PS2 ones (`wii-upgrade.ts`, see [docs/formats/wii-textures.md](docs/formats/wii-textures.md)): matched by NIF path and texture name (names repeat across files), and only when larger and the layout matches (luminance correlation ≥ 0.9), since some Wii textures are redrawn atlases. The Wii player car models (`vNNg<code>p.nif`) replace the PS2 ones whole (23 of 25 cars; their visible meshes are plain `NiTriStripsData`), bringing gloss maps (exported as `extras.envMap.mask`) and glow maps (`emissiveTexture`). The extractor reads the Wii data archive (`wii_wiics.zip`, which the operator extracts with Dolphin), never the encrypted disc. The pipeline must work with the PS2 dump alone. The Wii has no baked road geometry (it builds roads at runtime) and no Skorost track. Its NIFs are big-endian and use a custom `SRWiiDisplayList` geometry block (not decoded; car debris, `a` models, track props). Details are in [docs/formats/disc-layout.md](docs/formats/disc-layout.md).

Extraction for development: PS2 with `7z`. For the Wii, use `dolphin-tool` via Flatpak (`flatpak run --filesystem="$PWD" --command=dolphin-tool org.DolphinEmu.dolphin-emu extract -g ...`). Output goes to `extracted/ps2-raw` and `extracted/wii-raw`.
