# apps/web

The playable site. For now it's the Phase 2 drivable prototype: pick a track, layout, car and class, then drive with keyboard or gamepad.

```sh
pnpm extract   # once, from your own disc image
pnpm web       # https://localhost:5174
```

- Controls can be rebound on the controls screen (options, or the pause menu; saved in the browser). A gamepad uses the original's PS2 layout (R2 accelerate, R1 brake, left stick steer, d-pad strafe while sliding, L2 boost, L1 life support, square/circle shunt, cross spin, the right stick and R3 jack jumps, select camera, start pause; holding the right stick cuts the throttle as in the original; [docs/executable/boost-and-car-fu.md](../../docs/executable/boost-and-car-fu.md)); the keyboard is the fallback. See [docs/executable/player-input.md](../../docs/executable/player-input.md).
- The HUD ([docs/gameplay/hud.md](../../docs/gameplay/hud.md)) shows the place and standings, the lap, the car-fu points and a dial with the speed, gear, boosts in hand, the boost bar's fill and the health. `originalhud` in the address draws the original's HUD instead.
- The URL hash holds the setup, e.g. `#t=t01&l=short&car=mach_6&class=1&go`. Debug options: `demo` (the car drives itself), `at=<metres>` (start part-way round the lap) and `telemetry` (logs kicks to the player's car to the console, and records its last 30 s: F9 saves them as a JSON trace, see `packages/game/src/trace.ts`).
- Assets are loaded only through the engine's `AssetSource` interface (`HttpAssetSource` for now), never through hard-coded URLs. The dev server serves `extracted/assets/` on localhost only. Serving invited players will be the server's job, behind authentication.
