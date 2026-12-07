# @speed-r/game

Speed Racer–specific gameplay. Tuning values come from the player's own extracted data (`vehicle_settings_*.xml`, `ai_settings_*.xml`, …), never from this repository.

- **Now (Phase 2 prototype):** `TrackGuide` (a layout's driving line, with the original's rolled track frame: `frameAt`), `createTrackWorld` (Rapier world with the road and the scenery, each file treated as its kind: `sceneryFromResources`), `Handling` (the original's handling model, rebuilt from the executable: `src/handling/`) and `Vehicle` (its adapter to the Rapier world, with guided jumps and the wreck and respawn rules of `Recovery`; see [docs/gameplay/vehicle-physics.md](../../docs/gameplay/vehicle-physics.md)), the original's road edge (`handling/edge.ts`: grind strip, edge catch, impact and lock) with its inputs from the road profiles (`profileSection`, `enclosedAt`, `slotFrame`; `RoadSurface`, the road texture's U, as a fallback), `Simulation` (fixed 60 Hz steps, with interpolated poses for rendering), `Race` and `gridSlot` (race flow, see [docs/gameplay/race-flow.md](../../docs/gameplay/race-flow.md)), `autopilotSteer` and `Autopilot` (a simple line follower for demos and tests, with the original AI's stuck recovery) and `findCarModel` (a car's player model among the extracted assets).
- **Planned:** boost and health, car-fu combat, AI opponents, HUD, menus, championship and unlocks.

Runs in Node and the browser, so the simulation can also run on the multiplayer server.
