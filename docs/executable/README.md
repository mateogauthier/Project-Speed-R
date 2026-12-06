# The executable (reverse engineering)

The project's gameplay will be rebuilt from the original game's own logic, read from the PS2 executable with Ghidra. That covers driving, grinding, the camera, race rules, AI and car-fu. This folder holds what we learn: one page per subsystem, describing the behaviour in our own words. The TypeScript in `packages/game` and `packages/engine` is then written from those pages. See [../decisions.md](../decisions.md) (2026-12-06) for why.

**Status:** not started. Nothing has been decompiled yet. This page records what we know so far, the rules, the tooling and the order of work.

## Rules

Decompiled and disassembled code is the original's copyrighted code, just as the game data is.

- **Never commit decompiler output, disassembly listings, or Ghidra projects and exports.** Keep them in `re-workspace/` at the repository root (gitignored) or outside the repository. CI rejects Ghidra project files.
- **Commit descriptions, not code.** A subsystem page states what the code does, as prose, formulas, tables and pseudocode in our own words and structure. It names each function by its address (for example `FUN_0012ab40`) and records the constants and settings it uses. Then we write our own implementation from the page.
- Short facts are fine: addresses, struct offsets and sizes, constant values, and string names such as setting keys and class names.
- The game-data rules still apply ([../../CONTRIBUTING.md](../../CONTRIBUTING.md)).

## What we know about the executable

| Fact                       | Detail                                                                                                                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File                       | `SLUS_218.12` in the PS2 image's root: ELF 32-bit little-endian MIPS (Emotion Engine, R5900), statically linked, stripped, about 5.3 MB                                                                                                       |
| Libraries linked in        | Gamebryo (NIF engine), **ODE** (physics; `ODE INTERNAL ERROR` and the source file name `collision_trimesh.cpp` appear), Lua 5.0, FMOD Ex, libpng. These are known code: identify and skip them rather than reverse engineering them.          |
| Framework                  | Sidhe's "Mab" framework (`MabCoreLib`, `MabLuaLib` and `MabNetLib` version strings). It provides objects, resources, streams (`MabStream`, the XDS format), UI and input.                                                                     |
| Class names                | About 185 `SR*` (game) and `Mab*` (framework) type names survive as strings, presumably from the framework's type registry. They lead to vtables and methods.                                                                                 |
| Settings keys              | Every key of the settings XML (`vehicle_settings_*.xml`, `cameras.xml`, `ai_settings_*.xml`, `world_settings.xml`, …) appears as a string. The code that reads a key is the way into the code that uses it.                                   |
| Physics world              | `world_settings.xml` configures ODE: `gravity`, `global_erp`, `global_cfm`, `quickstep_iterations`, `quickstep_over_relaxation`. So the cars run on ODE's QuickStep solver.                                                                   |
| Possible field-name source | `MabCentral*` strings (type database, type schema, object serialisation, a network protocol version) suggest a runtime type system with field descriptions. If its tables are in the executable, they could name struct fields, XDS included. |
| Scripts                    | The Lua scripts ship as source on the disc (`scripts/`), so game-mode logic written in Lua can be read directly.                                                                                                                              |

Class names by area, the likely starting points:

| Area           | Classes                                                                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera         | `SRVehicleCameraUpdater`, `SRVehicleCameraUpdaterConfig`, `SRInGameCameraUpdater`, `SRFreeFlyCameraUpdater`, `MabCameraUpdater`                                                                                                                                   |
| Drivers and AI | `SRIDriver`, `SRHumanDriver`, `SRAIDriver`; behaviours `SRFollowSplineBehaviour`, `SRAvoidanceBehaviour`, `SRAllianceBehaviour` (with `SRAllianceState`), `SRDriveForwardsBehaviour`; `SRIBehaviourModule`, `SRIArbitrationModule`, `SRWeightedAverageArbitrator` |
| Race and modes | `SRGameMode` and `SRGameModeSingleRace`, `…Championship`, `…TimeTrial`, `…Tutorial`, `…Attract`; `SRVehicleLapCounter`, `SRCircuitTracker`, `SRTrackCircuit`, `SRVehicleRaceStatsPool`, `SRFastestTime`                                                           |
| Track          | `SRTrackPiece`, `SRTrackJoin`, `SRTrackComponent`, `SRTrackAttachedObject…` (physics: obstacle, speedup, static box), `MabNURBSSpline`                                                                                                                            |
| HUD            | `SRHUDUpdater`, `SRHUDUpdaterGame`, `SRHUDUpdaterPlayer`, `SRHUDUpdaterPortraits`                                                                                                                                                                                 |

No vehicle class name stands out, so the vehicle code is best found through the `vehicle_settings` keys.

## Tooling (to set up)

| Tool                                                                                        | Use                                                                                                                                                            |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Ghidra](https://ghidra-sre.org/) (needs a JDK; 21+ works)                                  | Disassembly and decompilation. Run the analysis headless once and keep the project in `re-workspace/`.                                                         |
| [ghidra-emotionengine-reloaded](https://github.com/chaoticgd/ghidra-emotionengine-reloaded) | Emotion Engine support: the R5900 instructions, including the VU0 macro instructions used for vector maths. Use the release built for your Ghidra version.     |
| ODE source (versions from 2006–2008, 0.8 / 0.9)                                             | Identify the linked ODE functions (by strings, then by structure) so they can be labelled and skipped, and read how ODE itself behaves.                        |
| [PCSX2](https://pcsx2.net/) with its debugger                                               | Check the behaviour at runtime: breakpoints, memory reads, and recordings of the car's state each frame to compare with our engine.                            |
| A headless export script (to write, in `tools/`)                                            | Export the decompilation of one function, or of every function that references a string or class, into `re-workspace/`, so a session reads only what it needs. |

The analysis itself runs locally and is cheap. Reading decompiled functions is what costs time and tokens, roughly 2–10 k tokens a function. Scripts that export only what's needed keep that down.

## Order of work

Each step ends with a subsystem page here, our implementation replacing the approximation, and tests.

1. **Tooling:** Ghidra and the Emotion Engine extension, a headless analysis, the export script, and labels for the library code (ODE, Lua, FMOD, libpng, Gamebryo).
2. **Camera, as the pilot:** `SRVehicleCameraUpdater` and its config, against the `cameras.xml` keys. It's self-contained, and it's one of the biggest differences players notice. It also shows the real cost per subsystem.
3. **Vehicle handling:** start from the code that reads the `vehicle_settings` keys. Work out what the car does each step and how it uses ODE (bodies, forces, contacts, joints), then settle the ODE question (see [../decisions.md](../decisions.md), "Open").
4. **Road edges and grinding:** the `grind_*` and `edge_impact_*` keys, and how the game defines the edge (road profiles, splines or collision).
5. **Race rules:** lap counting, checkpoints, grid and countdown (`SRVehicleLapCounter`, `SRCircuitTracker`, `SRGameModeSingleRace`, the Lua scripts).
6. **AI:** `SRAIDriver`, its behaviours and the weighted arbitrator, against the `ai_settings_*.xml` keys.
7. **Boost, health and car-fu.**

## Verification

The pages are checked against the running game, not only against the decompilation:

- PCSX2 breakpoints and memory reads confirm values and call order.
- A recording of the car's state each frame (position, velocity, inputs) in the emulator, replayed in our engine, shows how close the port is.
- The `.rpl` attract-mode replays on the disc may serve as reference input.
