# Project Speed-R — Plan

Goal: play _Speed Racer: The Videogame_ (2008, PS2/Wii) in a web browser, with online multiplayer, better graphics, and button prompts that match the player's controller.

Ground rule: the repository never contains game data. Whoever runs the server supplies their own disc images. The server extracts the assets and serves them to the friends it invites, who just open the link.

**Current focus (2026-12-06): rebuilding the gameplay from the original executable** with Ghidra. See [Phase 2.5](#phase-25--gameplay-from-the-executable-current-focus), [executable/](executable/README.md) and the decision log in [decisions.md](decisions.md).

---

## 1. What the discs contain (recon, 2026-12-05)

This section comes from inspecting the PS2 disc (`SLUS_218.12`, v1.02, NTSC-U). The Wii disc was surveyed later; see [formats/disc-layout.md](formats/disc-layout.md).

| Content         | Format                                                                                                                                       | Notes                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engine          | **Gamebryo**, NIF version **20.3.0.9**                                                                                                       | All 856 models, textures, track pieces and effects are `.nif` files. The format is well documented by the community (NifSkope, nif.xml from niftools). Blocks seen include NiTriStrips, NiSourceTexture, NiPixelData + NiPalette (paletted PS2 textures), and NiTransformController. |
| Game data       | `DATA/PS2.ZIP`, an ordinary uncompressed zip (63 MB, 1,326 files)                                                                            | Readable with any zip library.                                                                                                                                                                                                                                                       |
| Gameplay tuning | **Plain XML**                                                                                                                                | One `vehicle_settings_<car>.xml` per car (25 cars), plus AI settings for each class, cameras, roadbuilder and championship unlocks. Physics, boost and health values can be read directly from these files.                                                                          |
| Engine data     | `.xds` (starts with `XDS!`, contains the string `MabStream`)                                                                                 | A binary serialization format specific to this game. Used for registries, track definitions and physics props. **Needs reverse engineering.**                                                                                                                                        |
| Tracks          | 6 tracks (Thunderhead, Occasus, Fuji, Aurora, Grand Prix, Skorost). Each has forward and reverse layouts in short, medium and long variants. | `.trk` files are NIF containers with custom blocks (`SRTrackPieceSaveData`, `SRTrackGeometry`). Each track also ships its collision (`*_colr.nif`) and physics props.                                                                                                                |
| Scripts         | Lua 5.0, with **source code included** (`common.lua` next to `common.luc`)                                                                   |                                                                                                                                                                                                                                                                                      |
| Audio           | FMOD Ex (`.fsb` sound banks, `.fev` event file)                                                                                              | Existing community tools decode these (e.g. vgmstream).                                                                                                                                                                                                                              |
| Video           | Bink 1 (`.bik`), in 4:3 and 16:9 versions                                                                                                    | FFmpeg can decode Bink.                                                                                                                                                                                                                                                              |
| Replays         | `.rpl` attract-mode replays for 5 tracks                                                                                                     | Could be useful as reference recordings when testing physics.                                                                                                                                                                                                                        |
| Executable      | MIPS ELF, **stripped (no symbols)**, C++                                                                                                     | The string "Failed to create Gamebryo D3D renderer" suggests the PC/Xbox and console versions share a codebase.                                                                                                                                                                      |

**Takeaway:** most of the game is data-driven and stored in known or easy formats. The hard parts are the custom XDS/TRK blocks and the **driving and combat logic that lives in the stripped executable**.

---

## 2. Feasibility

There are three ways to get this game running in a browser:

| Approach                                                  | What it means                                                                                                                                                                                                       | Verdict                                                                                                                                                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Emulate in the browser**                             | Run a PS2 or Wii emulator compiled to WebAssembly                                                                                                                                                                   | ❌ Too slow for a 3D racer. It also rules out better graphics and multiplayer.                                                                                                                            |
| **B. Decompile or statically recompile, then port**       | Rebuild the original C++ code from MIPS or PowerPC machine code, as the SM64 and Zelda decompilations did, then compile it to WASM                                                                                  | ❌ for now. The executable is 5.3 MB of stripped C++ with no symbols. Matching decompilations of games like this take a community several years. PS2 static recompilers exist but are still experimental. |
| **C. Reimplement the engine, reuse the original data** ✅ | Write a new web engine that loads the original NIF models, XML tuning and audio. Recreate the gameplay from the data plus targeted reverse engineering. Same model as OpenMW, OpenLara and OpenRCT2-style projects. | ✅ **Recommended.** The browser, multiplayer and better graphics are all natural in this approach, and the data formats are friendly.                                                                     |

Feasibility of each goal under approach C:

| Goal                                                   | Feasibility                | Why                                                                                                                                                                                        |
| ------------------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Extract and view every car and track in a browser      | **High**                   | Gamebryo NIF is documented, and the containers are a standard ISO and zip.                                                                                                                 |
| Drive a car around a track                             | **High**                   | Track and collision meshes, plus tuning values in XML.                                                                                                                                     |
| Handling that **feels like the original**              | **Medium**                 | The XML gives us the parameters but not the formulas. The physics code has to be studied in Ghidra and compared against the emulator. This is now the current focus (Phase 2.5).           |
| Full game: car-fu combat, AI, championship, menus, HUD | **Medium–Low** (long-term) | Large amount of work, but mostly ordinary game programming. The AI parameters, unlock tables and UI images come from the data.                                                             |
| Online multiplayer                                     | **Medium**                 | All new code, since the original has local split-screen only. Racing tolerates latency well. Collisions in car combat are the hard part.                                                   |
| Better graphics                                        | **High**                   | We own the renderer: native resolution, 60+ fps, anti-aliasing, modern lighting and post-processing. Original texture resolution is the ceiling unless players load texture packs locally. |
| Prompts that match the controller                      | **High**                   | The browser Gamepad API identifies the controller (Xbox, PlayStation, Switch, keyboard). Glyphs come from a CC0 icon pack such as Kenney Input Prompts, not from the game discs.           |

### PS2 or Wii?

> **Update (Phase 0 results):** measured in [formats/disc-layout.md](formats/disc-layout.md). The Wii has higher-resolution textures (up to 1024²) and about 2× denser car models. Only the PS2 has baked road geometry and the sixth track (Skorost); the Wii generates its roads at runtime. **Decided: PS2 base plus a Wii upgrade layer.** The notes below are the original pre-survey expectations.

- **Start with the PS2 disc.** It's a plain ISO9660 image, the data is unencrypted and in a zip, its files use little-endian byte order (easy for JavaScript), and it's already inspected.
- **Add the Wii disc as a second source** once Phase 0 confirms it. Expected differences, not yet verified:
  - Wii discs are encrypted, and `.rvz` is a Dolphin-specific compressed format, so the browser can't open them directly.
  - Wii files are big-endian, and its textures use GameCube/Wii (GX) formats instead of PS2 palettes.
  - The Wii has about 2.7× the PS2's RAM, so higher-resolution textures and denser meshes are plausible. **Measure this instead of assuming.**
- The engine is the same, so the NIF parser can support both with per-platform texture decoding. Long-term, players pick their source, and the Wii version is preferred for asset quality if it turns out better.

---

## 3. Legal and distribution model

- "Abandonware" isn't a legal status. The game and the Speed Racer IP remain copyrighted (Warner Bros. / Speed Racer Enterprises), so the project must behave as if the rights holders are watching.
- **The repository never contains**:
  - disc images
  - extracted or converted assets (models, textures, audio, video, XML/Lua copied from the disc)
  - texture packs derived from the original assets
  - console encryption keys

  It holds only original code, tools, documentation, and assets we create or that are under free licenses (glyphs, fonts, placeholder art).

**Current model: private, operator-hosted (decided 2026-12-05).** The project is for personal use with a few invited friends.

- The **operator** (whoever runs the server) puts their own dumps in `dumps/`. The extractor runs on the server and writes to `extracted/`.
- The server serves those assets to **authenticated** players only, behind an invite code or password. There's no public, unauthenticated asset URL, and no indexing.
- Friends open the link and play. They don't upload anything or need a disc.

**If the project ever goes public**, this model has to change. Serving the assets to the public is distribution. At that point we'd switch to extraction in each player's browser. Keep that option cheap:

- `packages/formats` and `packages/extractor` stay runnable in both Node and the browser.
- The game loads assets through an `AssetSource` interface (`HttpAssetSource` now, `LocalAssetSource` using OPFS later). It never hard-codes server URLs.

Avoid the official logo and trade dress in the project's own branding.

---

## 4. Architecture (target)

```
 ── operator's machine ──────────────────────────────────────────────
  dumps/  (operator's own PS2 .iso / Wii disc)
     │
     ▼
 ┌─────────────────────────┐   shared TypeScript; Node CLI today,
 │  extractor              │   also runnable in a browser later
 │  ISO9660 → zip → NIF/   │
 │  XDS/TRK/FSB parsers    │
 └──────────┬──────────────┘
            ▼  normalized assets: glTF, PNG/KTX2, JSON tuning, Opus/OGG
  extracted/  (gitignored)
            │
 ┌──────────▼──────────────────────────────┐
 │  server                                 │
 │  • serves the web app                   │
 │  • serves extracted/ to invited players │  ← invite code / password
 │  • lobbies + authoritative race state   │
 └──────────┬──────────────────────────────┘
 ───────────┼────────────────────────────────────────────────────────
            │ HTTPS (assets, cached by the browser) + WebSocket/WebRTC (game)
            ▼
 ┌─────────────────────────┐
 │  game client (friends'  │  loads assets through AssetSource
 │  browsers)              │  (HttpAssetSource now, LocalAssetSource
 │  renderer · physics ·   │   later if we go public)
 │  input+glyphs · audio · │
 │  UI · game rules        │
 └─────────────────────────┘
```

Proposed stack (to confirm during Phase 1):

- **TypeScript + Vite**, in a monorepo (pnpm workspaces).
- **Renderer:** Three.js (WebGL2 now, WebGPU when ready). Babylon.js is an alternative.
- **Physics:** Rapier (WASM). It has a cross-platform deterministic build, which helps with multiplayer.
- **Networking:** a Node server over WebSocket first (Colyseus or hand-rolled), with WebRTC data channels later if latency requires it.
- **Audio:** WebAudio. FSB is decoded to PCM/Opus during extraction.
- **Video (optional):** Bink transcoded with ffmpeg.wasm during extraction. Low priority.

The repository layout is in the [README](../README.md#repository-layout), and the current code map in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## 5. Roadmap

Each phase ends with a demo you can check.

### Phase 0 — Groundwork & recon

- [x] Add a `.gitignore` covering `dumps/*` (except `warning.md`), `extracted/`, disc images and raw asset formats.
- [x] Install Dolphin (Flatpak) for `dolphin-tool`. The other tools in §6 aren't needed until Phase 1–2.
- [x] Extract both discs to `extracted/ps2-raw` and `extracted/wii-raw`.
- [x] Write [docs/formats/disc-layout.md](formats/disc-layout.md) comparing the two discs.
- [x] Decide the primary asset source. **Decided (2026-12-05): PS2 base plus a Wii upgrade layer.** The PS2 dump is required and supplies the complete game. The Wii dump is optional and, when present, replaces textures and car models matched by asset name. Reason: only the PS2 has baked road geometry and the sixth track.
- **Demo:** a written comparison of PS2 and Wii assets, with numbers.

### Phase 1 — Asset pipeline & viewer

- [x] Set up the TypeScript workspace: pnpm, Vitest, Prettier, `tsx`. Every source file carries an SPDX header (MIT since 2026-12-06; GPL-3.0-or-later before).
- [x] `formats`: ISO9660 reader and zip reader, streaming over a `ByteSource`, so a 3 GB file never has to fit in memory.
- [x] `formats`: NIF 20.3.0.9 parser for the scene graph, geometry, properties, textures and extra data. Block sizes are validated, and all PS2 files parse.
- [x] Texture decoding: PS2 paletted (swizzle, CSM1, alpha) and RGB(A). All 1,202 PS2 textures decode. See [formats/nif.md](formats/nif.md).
- [x] NIF → glTF export, validated with Khronos' `gltf-validator`.
- [x] Extractor CLI: `pnpm extract` turns `dumps/*.iso` into `extracted/assets/` plus `manifest.json`. It takes about 1 s.
- [x] Decode `NiPS2GeometryStreamer` (PS2 vertex data: positions, UVs, normals, colours, strips). All tracks, props and cars now export with geometry, about 4 M triangles in total.
- [x] Bind road textures to track geometry. The `.trk` segment records give each segment's surface (road, start grid, tunnel) and V repeat factor, and `resources.xml` maps surfaces to textures. See [formats/trk.md](formats/trk.md). The UV scales are derived visually; confirm them against PCSX2.
- [x] XDS: header and object structure decoded for every file, PS2 and Wii (struct sizes inferred). Typed decoders for the track and vehicle registries, and a generic JSON view of every file. See [formats/xds.md](formats/xds.md).
- [x] Track layouts (`tNN.xds`): spline pieces, joins, short/medium/long loops, scenery placement. Every layout resolves to a closed driving path. See [formats/track-layout.md](formats/track-layout.md).
- [x] Environment physics: boxes, capsules, spheres, convex hulls and terrain heightfields, with debug overlays. See [formats/physics.md](formats/physics.md).
- [ ] Remaining: road profiles (`profile_dictionary.xds`), start/finish and grid positions.
- [x] `apps/viewer`: browse and orbit any car, track or scenery model from `extracted/assets/` (Vite + three.js, through `AssetSource`). Views are stored in the URL.
- [x] Material fidelity: Gamebryo vertex-colour modes (pre-lit vs lit) and sRGB→linear colours in the glTF export.
- **Demo:** ✅ the Mach 6 and the Thunderhead track rendered in a browser, served from `extracted/assets/`.
- Remaining polish: scenery props placed by XDS data aren't positioned yet (needs the XDS field work above). The speckled backdrop edges reported earlier are probably fixed by the PS2 alpha-range fix (alpha sat at the 0.5 cut-off); check in the viewer.

### Phase 2 — Drivable prototype

- [x] Load the track visuals and collision: the baked road mesh (`geo/*.nif`) plus the environment physics shapes. (The `*_colr.nif` files contain no geometry.)
- [x] Build the car physics in Rapier, seeded from `vehicle_settings_*.xml`: ray-cast suspension, road-following gravity, speed-dependent steering, air guidance, respawn. It's our own approximation; see [vehicle-physics.md](gameplay/vehicle-physics.md).
- [x] Add a chase camera driven by `cameras.xml` (offsets, per-axis lag, boost FOV). See [formats/settings-xml.md](formats/settings-xml.md).
- [x] Add an input layer: keyboard plus Gamepad API, controller detection (Xbox, PlayStation, Switch, generic), button prompts and rebinding saved in the browser. Prompts are text labels for now; CC0 icon glyphs can replace them.
- [x] Car colours: they're in each car's own textures (no runtime tint; the Mach 6 is white). Fixed along the way: all 24 car models are selectable (the Mach 7 has no PS2 model), PS2 texture alpha is decoded in the PS2 range for every texture, and additive glows render as glows.
- [x] Car decals and reflections: number roundels (decal slot, UV set 1) and the sphere-mapped environment map on the body and windscreen. See [formats/nif.md](formats/nif.md).
- [x] Start line and grid positions: the painted grid ends at the start of each layout's first piece; since replaced by the original's line (t = 0.9 of the start piece) and grid ([executable/race-rules.md](executable/race-rules.md)). See [race-flow.md](gameplay/race-flow.md).
- [x] Road edges: cars are caught at the edge and grind along it (or hit it, if steep), from the `grind_*` settings. Since replaced by the original's edge code on the road profiles ([executable/road-edges.md](executable/road-edges.md), [formats/track-profiles.md](formats/track-profiles.md)); the first version measured the edges on the road mesh. See [vehicle-physics.md](gameplay/vehicle-physics.md#road-edges).
- [ ] Remaining: test with physical controllers. (Sliding and drifting move to Phase 2.5.)
- **Demo:** drive any car around any track in the browser, with correct prompts on an Xbox, PlayStation or Switch controller. ✅ Playable with `pnpm web` (handling still approximate; controller prompts not yet tested on hardware).

### Phase 2.5 — Gameplay from the executable (current focus)

Rebuild the gameplay from the original's logic, read with Ghidra and checked in PCSX2 (decided 2026-12-06, see [decisions.md](decisions.md)). Each step ends with a page in [executable/](executable/README.md), our implementation replacing the prototype's approximation, and tests. Decompiled code never enters the repository.

- [ ] Tooling: Ghidra with the Emotion Engine extension, a headless analysis kept in `re-workspace/`, an export script in `tools/`, and the linked libraries (ODE, Lua, FMOD, libpng, Gamebryo) identified and labelled. Done except the labelling: Ghidra 12.2 + extension, `tools/ghidra/export.sh`, the `pnpm re` loop and `pnpm guard` (2026-12-06). Library code is only skipped by a string heuristic (`tools/re/index.ts`), not labelled.
- [ ] Camera (pilot): `SRVehicleCameraUpdater` and its config against `cameras.xml`. Replaces `ChaseCamera`'s model. Follow, focus offset, ground clearance and field of view done from [executable/camera.md](executable/camera.md); still to do: the live ideal pose (unread helpers), look back, shake, events, and confirming in PCSX2.
- [ ] Vehicle handling: the code behind the `vehicle_settings` keys (suspension, gravity, drive, steering, sliding and drifting, air control, track alignment), and how it uses ODE. Then decide ODE or Rapier (see [decisions.md](decisions.md#ode-or-rapier-for-the-car-physics)).
- [x] Road edges and grinding: the `grind_*` and `edge_impact_*` logic, and how the game defines the edge ([executable/road-edges.md](executable/road-edges.md)); the road profiles are still to decode.
- [x] Race rules: the circuit, the lap counter and its eighths, lap times, phases and start lights, the end of the race, the grid, standings and wrong way ([executable/race-rules.md](executable/race-rules.md)). Open: backward entries, reversed racing, lap bookkeeping across a respawn.
- [ ] A way to compare against the original: per-frame recordings of the car's state in PCSX2, replayed in our engine.
- **Demo:** the same input in PCSX2 and in our engine gives closely matching driving, and the camera and grinding look the same side by side.

### Phase 3 — The game

- [x] Race flow: grid start, start lights, laps and timing, wrong-way warning, finish and results; cars stranded off the road are put back. The original's rules since 2026-12-07; see [race-flow.md](gameplay/race-flow.md). Known gap: a car resting off the road on one wheel can stay there for good (race-flow.md, known problems).
- [ ] Reverse layouts and mirror mode (race rules themselves come from Phase 2.5).
- [ ] Boost bar, health bar, and the car-fu moves (spins, side attacks, torpedo), from the executable and the settings XML.
- [ ] AI opponents from the executable (`SRAIDriver`, its behaviours and arbitrator) and `ai_settings_*.xml`. Drive forwards, follow spline, avoidance (cars), the arbitrator and the form are in `packages/game/src/ai/` and race in `apps/web` ([executable/ai.md](executable/ai.md), [gameplay/ai.md](gameplay/ai.md)); still to do: the alliance behaviour (car-fu, rivals, player attraction), obstacles and speed-up squares, and the track position's writer. Known gap: the AI's cars wreck at the road's edges far more often than the old line follower (39 respawns against 1 over the 18 layouts).
- [ ] HUD and menus built from the disc's UI images, rebuilt in HTML/canvas for any aspect ratio.
- [ ] Audio: engines, effects, music and speech from the FSB banks. FEV event mapping as needed.
- [ ] Championship and unlocks (`champ_struct.xds`, `action_unlock.xml`), saved locally.
- **Demo:** a full single-player race weekend against AI.

### Phase 4 — Multiplayer

- [ ] Lobby and room server, with invite codes. The same invite or password also gates asset downloads.
- [ ] Netcode: start with a server-authoritative design plus client prediction and interpolation. Evaluate rollback for car-on-car combat.
- [ ] Sync and anti-cheat basics: server-side validation of lap and checkpoint progress.
- [ ] Local split-screen, which the original had and is cheap once input is abstracted.
- **Demo:** 2–6 players racing online from different browsers.

### Phase 5 — Visual upgrade

- [ ] Render at native resolution, uncapped frame rate, with MSAA/TAA and anisotropic filtering.
- [ ] Modern lighting: real-time shadows, bloom, motion blur, and the original's colour grading (`grading.nif`, `post_settings.xml`).
- [ ] Optional local texture-pack loading (packs the player made themselves; never distributed by us).
- [ ] Graphics settings menu with presets for low-end and high-end machines.

### Phase 6 — Polish & release

- [ ] Operator setup: one command to extract, then start the server (e.g. `pnpm extract && pnpm serve`). Document hosting on a home PC or small VPS.
- [ ] Friend's first visit: enter the invite, assets download with a progress bar, and the browser caches them so later visits load instantly.
- [ ] Performance budget testing (desktop and laptop GPUs; mobile is a stretch goal).
- [x] Wii texture upgrade layer: matching, larger Wii textures replace PS2 ones when their layout matches (car bodies and wheels, track scenery). See [formats/wii-textures.md](formats/wii-textures.md).
- [x] Wii car models: the player models come from the Wii when present (23 of 25 cars), with their own UVs, textures, gloss and glow maps. See [formats/wii-textures.md](formats/wii-textures.md#car-models).
- [ ] `SRWiiDisplayList` geometry (car debris, `a` models, track props).
- [ ] _Only if going public:_ in-browser extraction (`LocalAssetSource`), so each player supplies their own disc.

---

## 6. What we need (tools)

| Tool                                                                                                                                                              | Purpose                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Dolphin** (includes `dolphin-tool`)                                                                                                                             | Convert or extract the `.rvz`, play the Wii version for reference, debugger, texture dumping    |
| **PCSX2** (with debugger)                                                                                                                                         | Play the PS2 version for reference, breakpoints and memory inspection while reverse engineering |
| **Ghidra** + the [ghidra-emotionengine-reloaded](https://github.com/chaoticgd/ghidra-emotionengine-reloaded) extension (PS2) and a Gekko/Broadway extension (Wii) | Reverse engineering the gameplay code; setup in [executable/](executable/README.md#tooling)     |
| **NifSkope** + niftools `nif.xml`                                                                                                                                 | Inspecting NIF files, reference for the parser                                                  |
| **ImHex**                                                                                                                                                         | Hex editor with a pattern language. Good for working out XDS and TRK layouts                    |
| **Blender**                                                                                                                                                       | Checking exported glTF files                                                                    |
| **vgmstream** / **FFmpeg**                                                                                                                                        | Checking FSB audio and Bink video decoding                                                      |
| Node.js (installed), pnpm                                                                                                                                         | Build tooling                                                                                   |
| A few controllers (Xbox, DualShock/DualSense, Switch Pro)                                                                                                         | Testing glyph detection                                                                         |

---

## 7. Open questions

1. Is Wii asset quality better enough to justify Wii-first? This is answered in Phase 0.
2. ~~How closely should handling match the original?~~ Decided (2026-12-06): reproduce the original's behaviour, read from the executable (see [decisions.md](decisions.md)).
3. ~~Multiplayer scope~~: decided. Private, with invited friends (see §3).
4. Which car-combat rules does online play use? Original rules, or adjusted for latency?
5. Does the Wii version have content the PS2 version lacks (tracks, cars, modes)? If so, do we support mixing the two?

## 8. Risks

| Risk                                | Mitigation                                                                                                                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Handling never feels right          | Read the original's logic from the executable (Phase 2.5) instead of guessing, and record the emulator's state each frame to compare against.                                      |
| Decompiled code leaks into the repo | Decompiler output stays in the gitignored `re-workspace/`; only descriptions in our own words are committed. CI rejects Ghidra project files.                                      |
| XDS/TRK formats are hard to crack   | Many have XML counterparts or neighbours on the disc (e.g. `track_registry.xds` beside `track-list.xml`). Use those as references, along with the loader code in Ghidra.           |
| Combat netcode feels poor online    | Prototype netcode early with simple shapes, before the game is complete.                                                                                                           |
| Takedown request                    | No game data in the repo, no keys, original branding. Assets are served only to invited players, never on a public URL. Switch to in-browser extraction before any public release. |
| Scope creep                         | Each phase ends with a demo; don't start Phase N+1 until Phase N's demo works.                                                                                                     |
