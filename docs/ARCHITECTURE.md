# Architecture (current code)

How the code that exists today fits together. The _target_ architecture (game client, physics, multiplayer server) is in [PLAN.md §4](PLAN.md#4-architecture-target). The gameplay code in `packages/game` and the camera in `packages/engine` are placeholders, to be replaced with behaviour read from the original executable ([executable/](executable/README.md)).

## Data flow

```
dumps/Speed Racer (USA).iso                     operator's own disc image
   │  ByteSource (random access; no full read)
   ▼
formats: openIso9660 ──► DATA/PS2.ZIP ──► openZip ──► entries (inflated on demand)
   │
   ├─ *.nif ─► parseNif ─► blocks (scene graph, geometry, textures, NiPS2GeometryStreamer)
   │             │
   │             └─ extractor: nifToGltf ─► .glb   (+ track road textures via trackMaterials:
   │                                                 .trk segment records + resources.xml)
   │                   ▲ optional Wii upgrade layer (wiiUpgradeLayer): Wii player car models
   │                     and matching, larger textures from the operator's Wii data archive
   ├─ *.xds ─► parseXds ─► object tree ─► extractor: .xds.json (generic) + typed JSON
   │                                                 (game/tracks.json, game/vehicles.json,
   │                                                  game/profiles.json (road profiles),
   │                                                  tracks/tNN/layout.json + layout_lines.glb,
   │                                                  physics/*.physics.json + debug .glb)
   └─ other ─► copied unchanged (.xml, .trk, .lua, …)
   ▼
extracted/assets/  + manifest.json               gitignored; served by the operator
   │  AssetSource (engine): HttpAssetSource today
   ▼
   ├──► apps/viewer (three.js)                   dev tool: browse models
   └──► apps/web (three.js + Rapier)             drivable prototype:
          layout.json + profiles.json ─► TrackGuide (driving line, track frame, road sections)
          geo/*.glb + physics/*.physics.json ─► Rapier world (static colliders)
          vehicle_settings_*.xml ─► HandlingSettings ─► Handling (the original's model)
                                                    ─► Vehicle (Rapier body, wheel rays)
          cameras.xml ─► ChaseCamera;  keyboard/gamepads ─► InputManager ─► prompts
                                       InputManager ─► HumanDriver ─► DriverControls ─► Vehicle
```

## Packages

| Package              | Role                                                                                                                                | Depends on             | Runs in                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------- |
| `@speed-r/formats`   | Parsers: ISO9660, zip, PNG encoder, NIF (+ PS2 and Wii textures, geometry streamer, track blocks), TGA/DDS/BMP, XDS, manifest types | —                      | Node and browser (no DOM/Node APIs)                                 |
| `@speed-r/extractor` | Converters (NIF → glTF, XDS → JSON, track materials), PS2 extraction, Wii upgrade layer, CLI (`pnpm extract`, `pnpm cli`)           | formats                | Node (core is browser-safe; `cli.ts` and `node-source.ts` use Node) |
| `@speed-r/engine`    | `AssetSource` / `HttpAssetSource`, input (keyboard, gamepads, rebinding), button prompts, chase camera, material extras             | formats, three         | browser (input logic testable in Node)                              |
| `@speed-r/game`      | Track guide, Rapier world and colliders, vehicle handling, fixed-step simulation, race flow, AI drivers, autopilot                  | formats, three, Rapier | Node and browser                                                    |
| `apps/viewer`        | Model browser (Vite + three.js)                                                                                                     | engine, formats        | browser; dev server on localhost                                    |
| `apps/web`           | Drivable prototype: menus, HUD, main loop                                                                                           | engine, game, formats  | browser; dev server on localhost                                    |
| `tools/`             | Inspection scripts for reverse-engineering                                                                                          | formats (by path)      | Node                                                                |

Each package exports its TypeScript source directly (`"exports": "./src/index.ts"`). There is no build step except the Vite builds of the two apps.

## Key design points

- **Streaming disc access.** `ByteSource` reads byte ranges, so a 3 GB image never has to fit in memory. The same interface can wrap a browser `File` (`blobSource`).
- **Self-validating parsers.** NIF blocks must consume their recorded size exactly. The XDS structure must consume the whole file, with array counts matching the raw structs. Unknown NIF blocks are kept raw instead of failing the file.
- **Platform variants inside the parsers.** PS2 vs generic NIF layouts (`platform` option, auto-detected per block) and little- vs big-endian XDS raw data are handled where the data is read. Converters see one model.
- **The extractor owns cross-file knowledge.** Things no single file says, such as which road texture a track segment uses, live in the extractor (`track-materials.ts`), not in the parsers.
- **Manifest as the contract.** `manifest.json` lists every output with its kind and stats. Consumers discover assets through it via `AssetSource`.
- **glTF as the interchange format.** Models leave the pipeline as standard `.glb` files, validated in tests with Khronos' `gltf-validator`, so any engine or Blender can load them.

## Where to change things

| Task                                    | Start in                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New NIF block type                      | `packages/formats/src/nif/blocks.ts` (register in `BLOCK_PARSERS`), then `pnpm tool:nif survey`                                                                                                                                                                                                                                                                                                                                    |
| Better model output (materials, LOD, …) | `packages/extractor/src/nif-to-gltf.ts`                                                                                                                                                                                                                                                                                                                                                                                            |
| Track layout logic (paths, splines)     | `packages/formats/src/xds-track.ts`; the original's track frame in `packages/formats/src/track-frame.ts` ([executable/track-frame.md](executable/track-frame.md)); outputs in `packages/extractor/src/track-layout.ts`                                                                                                                                                                                                             |
| Collision shapes                        | `packages/formats/src/xds-physics.ts`; overlays in `packages/extractor/src/physics-debug.ts`                                                                                                                                                                                                                                                                                                                                       |
| Name the fields of an XDS file          | `pnpm tool:xds tree <file>`, then a decoder in `packages/formats/src/xds-registries.ts`, wired into `XDS_DECODERS` in `packages/extractor/src/ps2.ts`                                                                                                                                                                                                                                                                              |
| New output written during extraction    | `packages/extractor/src/ps2.ts`                                                                                                                                                                                                                                                                                                                                                                                                    |
| Wii upgrades (car models, textures)     | `packages/extractor/src/wii-upgrade.ts`; decoders in `packages/formats/src/nif/gx-texture.ts` and `image-files.ts`                                                                                                                                                                                                                                                                                                                 |
| Viewer features                         | `apps/viewer/src/main.ts`                                                                                                                                                                                                                                                                                                                                                                                                          |
| Handling                                | `packages/game/src/handling/` (the original's model; keys read in `settings.ts`) and `vehicle.ts` (the adapter to Rapier); see [vehicle-physics.md](gameplay/vehicle-physics.md) and [executable/vehicle-handling.md](executable/vehicle-handling.md)                                                                                                                                                                              |
| Road edges and grinding                 | `packages/game/src/handling/edge.ts` (the original's edge code, [executable/road-edges.md](executable/road-edges.md)); its inputs from the road profiles: `packages/game/src/profile-section.ts` (edges, u, enclosed sections, respawn slots), decoded in `packages/formats/src/xds-profiles.ts` and `track-profile.ts` ([formats/track-profiles.md](formats/track-profiles.md)); `road-u.ts` (the road texture's U) as a fallback |
| Boost, health and car-fu                | `packages/game/src/handling/bars.ts` (the boost bar, boosts and health), `handling/carfu.ts` (shunt, jack jump, spins, hyperspin, torpedo, righting), `carfu-hits.ts` (car-to-car hits), wired in `vehicle.ts`; HUD bars in `apps/web`; see [executable/boost-and-car-fu.md](executable/boost-and-car-fu.md)                                                                                                                       |
| Guided jumps                            | `packages/game/src/handling/jump.ts`; jump pieces in `track-guide.ts`; see [jumps-and-respawn.md](executable/jumps-and-respawn.md)                                                                                                                                                                                                                                                                                                 |
| Wrecks and respawn                      | `packages/game/src/recovery.ts`, wired in `Vehicle.afterStep`; see [jumps-and-respawn.md](executable/jumps-and-respawn.md)                                                                                                                                                                                                                                                                                                         |
| Scenery kinds (water, concrete, …)      | `packages/game/src/scenery.ts` and `physics-world.ts`; resource list parsed in `packages/formats/src/physics-resources.ts`                                                                                                                                                                                                                                                                                                         |
| Road ends and tunnel caps               | `packages/game/src/end-caps.ts` (the original's caps, [executable/track-loading.md](executable/track-loading.md)); model names from `resources.xml` via `packages/formats/src/track-resources.ts`                                                                                                                                                                                                                                  |
| Stadium screens (`jumbotrn`)            | `packages/engine/src/jumbotron.ts` ([executable/jumbotron.md](executable/jumbotron.md)), attached and driven by `apps/web/src/main.ts`                                                                                                                                                                                                                                                                                             |
| AI drivers                              | `packages/game/src/ai/` (the original's AI: settings, records and arbitrator, drive forwards, follow spline, avoidance, alliance, `AiDriver`, the season's form); `sense.ts` builds its context from a `Vehicle` and the `Race` (`VehicleAi`); opponents in `apps/web/src/main.ts`; see [executable/ai.md](executable/ai.md) and [gameplay/ai.md](gameplay/ai.md)                                                                  |
| Demo driver                             | `packages/game/src/autopilot.ts` (`Autopilot`, a line follower with the original AI's stuck rule: the `demo` flag and comparisons)                                                                                                                                                                                                                                                                                                 |
| Race rules (grid, laps, timing, finish) | `packages/game/src/circuit.ts` (line, lap distance and fraction) and `race.ts` (lap counter, stats, phases and lights, standings, wrong way, grid); HUD and results in `apps/web/src/main.ts`; see [race-rules.md](executable/race-rules.md) and [race-flow.md](gameplay/race-flow.md)                                                                                                                                             |
| Rebuild a subsystem from the executable | Write its page in [executable/](executable/README.md), then replace the matching code above, keeping or adapting its tests                                                                                                                                                                                                                                                                                                         |
| Controls, prompts                       | `packages/engine/src/input.ts` (devices, the original's PS2 pad map and dead zones), `glyphs.ts` (prompts); `packages/game/src/player.ts` (the original's human driver: actions to the driver's inputs, fed to the handling as `DriverControls` like the AI's); see [executable/player-input.md](executable/player-input.md)                                                                                                       |
| Game client (menus, HUD, loading)       | `apps/web/src/main.ts`                                                                                                                                                                                                                                                                                                                                                                                                             |
