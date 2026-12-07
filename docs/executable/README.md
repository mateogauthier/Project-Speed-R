# The executable (reverse engineering)

The project's gameplay will be rebuilt from the original game's own logic, read from the PS2 executable with Ghidra. That covers driving, grinding, the camera, race rules, AI and car-fu. This folder holds what we learn: one page per subsystem, describing the behaviour in our own words. The TypeScript in `packages/game` and `packages/engine` is then written from those pages. See [../decisions.md](../decisions.md) (2026-12-06) for why.

**Status:** tooling in place (2026-12-06): headless analysis, a full export and a local-model loop that annotates functions and drafts pages (see [Tooling](#tooling)). Pages: [camera.md](camera.md) (pilot, implemented) [vehicle-handling.md](vehicle-handling.md) (the normal driving path is read, described and implemented in `packages/game/src/handling/`) [jumps-and-respawn.md](jumps-and-respawn.md) (guided jumps, wrecks and the respawn, read and implemented; the scenery's kinds from [formats/physics.md](../formats/physics.md#how-the-original-uses-them)) [road-edges.md](road-edges.md) (the grind strip, edge catch, edge impact and edge lock, read and implemented in `handling/edge.ts` on the decoded road profiles) [track-frame.md](track-frame.md) (the track frame: the spline by arc length and the profile keys' roll, read, checked on the data and implemented in `packages/formats/src/track-frame.ts`) and [race-rules.md](race-rules.md) (the circuit, lap counter and its eighths, lap times, phases and start lights, the end of the race, the grid, standings and wrong way, read and implemented in `packages/game/src/circuit.ts` and `race.ts`). This page records what we know so far, the rules, the tooling and the order of work.

## Rules

Decompiled and disassembled code is the original's copyrighted code, just as the game data is.

- **Never commit decompiler output, disassembly listings, or Ghidra projects and exports.** Keep them in `re-workspace/` at the repository root (gitignored) or outside the repository. `pnpm guard` (CI, and the pre-commit hook in `.githooks/`) rejects Ghidra files and text that carries the decompiler's placeholder names, pointer casts or disassembly.
- **Commit descriptions, not code.** A subsystem page states what the code does, as prose, formulas, tables and pseudocode in our own words and structure. It names each function by its address (for example `FUN_0012ab40`) and records the constants and settings it uses. Then we write our own implementation from the page.
- Short facts are fine: addresses, struct offsets and sizes, constant values, and string names such as setting keys and class names.
- The game-data rules still apply ([../../CONTRIBUTING.md](../../CONTRIBUTING.md)).

## What we know about the executable

| Fact                       | Detail                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File                       | `SLUS_218.12` in the PS2 image's root: ELF 32-bit little-endian MIPS (Emotion Engine, R5900), statically linked, stripped, about 5.3 MB                                                                                                                                                                                                                                                         |
| Libraries linked in        | Gamebryo (NIF engine), **ODE** (physics; `ODE INTERNAL ERROR` and the source file name `collision_trimesh.cpp` appear), Lua 5.0, FMOD Ex, libpng. These are known code: identify and skip them rather than reverse engineering them.                                                                                                                                                            |
| Framework                  | Sidhe's "Mab" framework (`MabCoreLib`, `MabLuaLib` and `MabNetLib` version strings). It provides objects, resources, streams (`MabStream`, the XDS format), UI and input.                                                                                                                                                                                                                       |
| Class names                | About 185 `SR*` (game) and `Mab*` (framework) type names survive as strings, presumably from the framework's type registry. They lead to vtables and methods.                                                                                                                                                                                                                                   |
| Settings keys              | Every key of the settings XML (`vehicle_settings_*.xml`, `cameras.xml`, `ai_settings_*.xml`, `world_settings.xml`, …) appears as a string. The code that reads a key is the way into the code that uses it.                                                                                                                                                                                     |
| Physics world              | `world_settings.xml` configures ODE: `gravity`, `global_erp` and `global_cfm` are read (`0x0043ab00`). Its `quickstep_iterations` and `quickstep_over_relaxation` aren't: the executable has no such strings and sets its own constants. Each car is one ODE body that the game pushes with its own forces, and the world steps once per frame; see [vehicle-handling.md](vehicle-handling.md). |
| Possible field-name source | `MabCentral*` strings (type database, type schema, object serialisation, a network protocol version) suggest a runtime type system with field descriptions. If its tables are in the executable, they could name struct fields, XDS included.                                                                                                                                                   |
| Scripts                    | The Lua scripts ship as source on the disc (`scripts/`), so game-mode logic written in Lua can be read directly.                                                                                                                                                                                                                                                                                |

Class names by area, the likely starting points:

| Area           | Classes                                                                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera         | `SRVehicleCameraUpdater`, `SRVehicleCameraUpdaterConfig`, `SRInGameCameraUpdater`, `SRFreeFlyCameraUpdater`, `MabCameraUpdater`                                                                                                                                   |
| Drivers and AI | `SRIDriver`, `SRHumanDriver`, `SRAIDriver`; behaviours `SRFollowSplineBehaviour`, `SRAvoidanceBehaviour`, `SRAllianceBehaviour` (with `SRAllianceState`), `SRDriveForwardsBehaviour`; `SRIBehaviourModule`, `SRIArbitrationModule`, `SRWeightedAverageArbitrator` |
| Race and modes | `SRGameMode` and `SRGameModeSingleRace`, `…Championship`, `…TimeTrial`, `…Tutorial`, `…Attract`; `SRVehicleLapCounter`, `SRCircuitTracker`, `SRTrackCircuit`, `SRVehicleRaceStatsPool`, `SRFastestTime`                                                           |
| Track          | `SRTrackPiece`, `SRTrackJoin`, `SRTrackComponent`, `SRTrackAttachedObject…` (physics: obstacle, speedup, static box), `MabNURBSSpline`                                                                                                                            |
| HUD            | `SRHUDUpdater`, `SRHUDUpdaterGame`, `SRHUDUpdaterPlayer`, `SRHUDUpdaterPortraits`                                                                                                                                                                                 |

No vehicle class name stands out, so the vehicle code is best found through the `vehicle_settings` keys.

## Tooling

| Tool                                                                                        | Use                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Ghidra](https://ghidra-sre.org/) 12.2 (needs JDK 25+)                                      | Disassembly and decompilation, headless. The project lives in `re-workspace/ghidra/`.                                                                                                                                                                               |
| [ghidra-emotionengine-reloaded](https://github.com/chaoticgd/ghidra-emotionengine-reloaded) | Emotion Engine support (R5900, including the VU0 macro instructions). v2.1.39 has a build for 12.2; unzip it into Ghidra's user `Extensions` folder.                                                                                                                |
| `tools/ghidra/export.sh`                                                                    | `import` analyses `SLUS_218.12` (about 1.5 min); `vtables` finds the virtual-method tables and creates the methods the analysis missed; `export` writes every function (callers, callees, strings, decompiled C) to `re-workspace/export/`. Run them in that order. |
| `pnpm re` (`tools/re/`)                                                                     | The loop that has a local model study the export: `survey`, `annotate`, `page`, `status`. See below.                                                                                                                                                                |
| ODE source (versions from 2006–2008, 0.8 / 0.9)                                             | Identify the linked ODE functions (by strings, then by structure) so they can be labelled and skipped, and read how ODE itself behaves.                                                                                                                             |
| [PCSX2](https://pcsx2.net/) with its debugger                                               | Check the behaviour at runtime: breakpoints, memory reads, and recordings of the car's state each frame to compare with our engine. Needs your own BIOS.                                                                                                            |

Measured on the first run (2026-12-06): 14,508 functions, 14,389 decompiled without failures; the median function is 24 decompiled lines, 99 % are under 370.

**Virtual methods.** Ghidra's analysis misses methods that are only reached through a class's virtual-method table, since nothing calls them directly. On this compiler a table is two zero words followed by method pointers (zero for an empty slot), and constructors and destructors store its address in the object's first word. `FindVtables.java` scans for such tables (a code-referenced address holding two zeros and then code pointers), creates a function at each method not yet covered, and writes `vtables.jsonl` (methods by slot, and the functions that use the table). On 2026-12-06 it found 1,061 tables with two or more slots and created 3,045 functions, so the export grew to 17,598. Before that, about 3,200 method pointers led to code that no function covered. The loop then takes a subsystem's class methods from the tables its entry functions belong to (skipping base-class methods shared by more than three tables) and tells the model each function's slot and sibling methods.

### The loop (`pnpm re`)

A local model (any OpenAI-compatible endpoint; `RE_MODEL_URL`, `RE_MODEL`) does the bulk reading, text in and text out. It gets no tools: the loop reads and writes the files, all inside `re-workspace/loop/`.

1. **`survey <subsystem>`** lists the entry points (functions using the subsystem's class names or settings keys, plus the methods of their classes' virtual-method tables; without `vtables.jsonl`, the uncalled functions next to them, which are likely virtual methods) and the functions to study, leaves first. Library code and helpers called from many places are skipped. Subsystems are defined in `tools/re/subsystems.ts`. With `fieldEntries`, the functions that read the fields a settings loader fills count as entry points too, which is how the handling code is found ([vehicle-handling.md](vehicle-handling.md#how-the-code-was-found)).
2. **`annotate <subsystem>`** sends one decompiled function per call and gets back a structured note in our own words (name, summary, fields, constants, settings, steps, confidence, open questions). Notes that carry decompiler names are sent back with the problems listed. Callers see their callees' notes, so later notes build on earlier ones.
3. **`page <subsystem>`** drafts the subsystem page **from the notes only**, never from the code.
4. A reviewer checks the draft against the export, fixes it and commits it; the implementation is then written from the page. Code drafted by the model is only run inside `tools/re/sandbox.ts` (bubblewrap: no network, read-only system, a throwaway copy of the repository).

Every call is bounded (prompt budget, `max_tokens`, medium reasoning effort) and logged in `re-workspace/loop/calls.jsonl`. A `STOP` or `PAUSE` file in `re-workspace/loop/`, a GPU above 83 °C or a new NVIDIA Xid error stops or holds the loop. On a 27B model, a function takes about 10 s.

## Order of work

Each step ends with a subsystem page here, our implementation replacing the approximation, and tests.

1. **Tooling:** Ghidra and the Emotion Engine extension, a headless analysis, the export script, and labels for the library code (ODE, Lua, FMOD, libpng, Gamebryo).
2. **Camera, as the pilot:** `SRVehicleCameraUpdater` and its config, against the `cameras.xml` keys. It's self-contained, and it's one of the biggest differences players notice. It also shows the real cost per subsystem.
3. **Vehicle handling:** start from the code that reads the `vehicle_settings` keys. Work out what the car does each step and how it uses ODE (bodies, forces, contacts, joints), then settle the ODE question (see [../decisions.md](../decisions.md), "Open").
4. **Jumps, wrecks and respawn:** done, see [jumps-and-respawn.md](jumps-and-respawn.md).
5. **Road edges and grinding:** done, see [road-edges.md](road-edges.md). The edge is two points of the road's cross-section profile and `u` comes from the road's collision geom; the profiles are decoded ([../formats/track-profiles.md](../formats/track-profiles.md)) and the track frame read ([track-frame.md](track-frame.md)).
6. **Race rules:** done, see [race-rules.md](race-rules.md). Open there: backward entries and reversed racing, the line's place against the painted grid (PCSX2), and states 7/10/11/12.
7. **AI:** `SRAIDriver`, its behaviours and the weighted arbitrator, against the `ai_settings_*.xml` keys.
8. **Boost, health and car-fu.**

## Verification

The pages are checked against the running game, not only against the decompilation:

- PCSX2 breakpoints and memory reads confirm values and call order.
- A recording of the car's state each frame (position, velocity, inputs) in the emulator, replayed in our engine, shows how close the port is.
- The `.rpl` attract-mode replays on the disc may serve as reference input.
