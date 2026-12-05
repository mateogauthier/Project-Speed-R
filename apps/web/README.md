# apps/web

The playable site. For now it's the Phase 2 drivable prototype: pick a track, layout, car and class, then drive with keyboard or gamepad.

```sh
pnpm extract   # once, from your own disc image
pnpm web       # http://localhost:5174
```

- Controls are shown on screen for the device in use and can be rebound (saved in the browser).
- The URL hash holds the setup, e.g. `#t=t01&l=short&car=mach_6&class=1&go`. Debug options: `demo` (the car drives itself) and `at=<metres>` (start part-way round the lap).
- Assets are loaded only through the engine's `AssetSource` interface (`HttpAssetSource` for now), never through hard-coded URLs. The dev server serves `extracted/assets/` on localhost only. Serving invited players will be the server's job, behind authentication.
