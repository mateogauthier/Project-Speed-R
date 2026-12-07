# apps/web

The playable site. For now it's the Phase 2 drivable prototype: pick a track, layout, car and class, then drive with keyboard or gamepad.

```sh
pnpm extract   # once, from your own disc image
pnpm web       # http://localhost:5174
```

- Controls are shown on screen for the device in use and can be rebound (saved in the browser). A gamepad uses the original's PS2 layout (R2 accelerate, R1 brake, left stick steer, d-pad strafe while sliding, L2 boost, select camera, start pause; the car-fu buttons and the right stick are read but do nothing yet, and holding the right stick cuts the throttle as in the original); the keyboard is the fallback. See [docs/executable/player-input.md](../../docs/executable/player-input.md).
- The URL hash holds the setup, e.g. `#t=t01&l=short&car=mach_6&class=1&go`. Debug options: `demo` (the car drives itself) and `at=<metres>` (start part-way round the lap).
- Assets are loaded only through the engine's `AssetSource` interface (`HttpAssetSource` for now), never through hard-coded URLs. The dev server serves `extracted/assets/` on localhost only. Serving invited players will be the server's job, behind authentication.
