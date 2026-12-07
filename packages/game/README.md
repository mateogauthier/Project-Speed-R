# @speed-r/game

Speed Racer–specific gameplay. Tuning values come from the player's own extracted data (`vehicle_settings_*.xml`, `ai_settings_*.xml`, …), never from this repository.

- **Now (Phase 2 prototype):** `TrackGuide` (a layout's driving line), `createTrackWorld` (Rapier world with the road and environment colliders), `Handling` (the original's handling model, rebuilt from the executable: `src/handling/`) and `Vehicle` (its adapter to the Rapier world; see [docs/gameplay/vehicle-physics.md](../../docs/gameplay/vehicle-physics.md)), `measureRoadEdges` and `applyRoadEdges` (the road-edge catch and grinding), `Simulation` (fixed 60 Hz steps, with interpolated poses for rendering), `Race` and `gridSlot` (race flow, see [docs/gameplay/race-flow.md](../../docs/gameplay/race-flow.md)), `autopilotSteer` (a simple line follower for demos and tests) and `findCarModel` (a car's player model among the extracted assets).
- **Planned:** boost and health, car-fu combat, AI opponents, HUD, menus, championship and unlocks.

Runs in Node and the browser, so the simulation can also run on the multiplayer server.
