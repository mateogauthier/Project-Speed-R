# apps/viewer

Developer tool for browsing the extracted models (Vite + three.js).

```sh
pnpm extract   # once: dumps/*.iso -> extracted/assets
pnpm viewer    # http://localhost:5173
```

- Click a model to view it; **Shift-click** adds it to the scene (e.g. a track layout plus its scenery).
- **F** frames the scene. The toolbar toggles wireframe, grid and lights.
- The view is stored in the URL, so it can be shared or reproduced. Example:
  `#m=tracks/t01/geo/fwd_long.glb,tracks/t01/models/t01ggs.glb&view=iso&focus=tracks/t01/geo/fwd_long.glb`
  - `m`: comma-separated model paths
  - `view`: `iso`, `side`, `front`, `top` or `under`
  - `focus`: the loaded model to frame

The dev server listens on **localhost only** and serves `extracted/assets` at `/assets/`. The production build contains no game data. Assets load through the engine's `AssetSource` interface.

`<body data-ready="true">` is set once a view has loaded, which helps headless screenshot tools.
